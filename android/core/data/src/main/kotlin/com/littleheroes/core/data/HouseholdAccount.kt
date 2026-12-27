package com.littleheroes.core.data

import com.google.firebase.auth.FirebaseAuthInvalidUserException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Instant

private val codePattern = Regex("^[A-Z0-9_-]{4,32}$")

/** The demo household every early install shared. The server refuses it. */
private const val RETIRED_CODE = "HERO-8842"

internal fun usableHouseholdCode(raw: String?): String? =
    raw?.filterNot(Char::isWhitespace)?.uppercase()?.takeIf { codePattern.matches(it) && it != RETIRED_CODE }

/** Signs in, finds the household and joins it again on every start, as the web app does. */
internal class HouseholdAccount(
    private val signIn: SignIn,
    private val ledger: Ledger,
    private val documents: Documents,
    private val device: DeviceStore,
    scope: CoroutineScope,
    private val now: () -> Instant,
) : AccountRepository {
    override val account = MutableStateFlow<Account>(Account.Loading)

    private val guard = Any()
    private var finding: Job? = null

    init {
        scope.launch {
            signIn.user.distinctUntilChanged().collect { user ->
                synchronized(guard) {
                    finding?.cancel()
                    // Its own job, so that joining by hand can stop it.
                    finding = user?.let { launch { findHousehold(it) } }
                    if (user == null) account.value = Account.SignedOut
                }
            }
        }
        // Logged out from another device: ask the server again instead of showing old lists.
        scope.launch {
            documents.refusals.collect {
                synchronized(guard) {
                    val user = signIn.currentUser()
                    if (user != null && account.value is Account.Ready && finding?.isActive != true) finding = launch { findHousehold(user) }
                }
            }
        }
    }

    private suspend fun findHousehold(user: User) {
        val job = currentCoroutineContext().job
        fun publish(new: Account) = synchronized(guard) { if (job.isActive) account.value = new }

        val saved = device.membership?.takeIf { it.uid == user.uid }
        publish(if (saved == null) Account.Loading else user.ready(saved))

        var wait = 2_000L
        while (true) {
            try {
                val codes = listOfNotNull(linkedCode(user), saved?.householdCode).distinct()
                var refusal: HeroException? = null
                for (code in codes) {
                    try {
                        val joined = join(user, code, null)
                        synchronized(guard) { if (job.isActive) accept(user, joined) }
                        saveLink(user, code)
                        return
                    } catch (e: HeroException) {
                        if (e.isTemporary) throw e
                        refusal = e
                    }
                }
                // Refused for another reason than "not a member", such as a paused ledger: keep what we have.
                if (saved != null && refusal?.reason == Reason.Refused) return
                synchronized(guard) { if (job.isActive) device.membership = null }
                publish(Account.NoHousehold(user.email))
                return
            } catch (e: HeroException) {
                if (saved == null) publish(Account.CantLoad(e.reason))
                delay(wait)
                // With nothing to show meanwhile, the parent is watching.
                wait = (wait * 2).coerceAtMost(if (saved == null) 15_000 else 60_000)
            }
        }
    }

    private val HeroException.isTemporary
        get() = reason == Reason.Offline || reason == Reason.TooManyTries || reason == Reason.Unknown

    /** The household saved for this account, or failing that for its email. */
    private suspend fun linkedCode(user: User): String? =
        linkAt(user.uid) ?: user.email?.let { linkAt("email_" + it.lowercase().replace(Regex("[^a-z0-9]"), "_")) }

    private suspend fun linkAt(id: String): String? = try {
        usableHouseholdCode(heroErrors { documents.get("user_households/$id") }?.text("householdCode"))
    } catch (e: HeroException) {
        // The rules refuse a link that isn't there or isn't ours.
        if (e.reason == Reason.NotAllowed) null else throw e
    }

    private suspend fun join(user: User, code: String, pairingToken: String?): Membership {
        // The code is shown in groups of four. Its case matters.
        val token = pairingToken?.filterNot(Char::isWhitespace)?.ifEmpty { null }
        val result = ledger.run(code, "joinHousehold", "deviceLabel" to device.deviceLabel, "inviteToken" to token)
        return Membership(user.uid, code, isParent = result.text("role") == "parent")
    }

    private fun accept(user: User, membership: Membership) {
        device.membership = membership
        account.value = user.ready(membership)
    }

    private fun User.ready(membership: Membership) =
        Account.Ready(membership.householdCode, uid, email, membership.isParent)

    /** So the next device this parent signs in on finds the household by itself. */
    private suspend fun saveLink(user: User, code: String) {
        val link = mapOf(
            "userId" to user.uid,
            "householdCode" to code,
            "email" to user.email.orEmpty(),
            "updatedAt" to now().toString(),
        )
        try {
            // Without a connection the write waits on the device, and so would we.
            withTimeoutOrNull(5_000) { heroErrors { documents.merge("user_households/${user.uid}", link) } }
        } catch (_: HeroException) {
            // This device has joined and remembers it. The next start saves the link again.
        }
    }

    override suspend fun signInWithEmail(email: String, password: String) {
        if (email.isBlank() || password.isEmpty()) throw HeroException(Reason.WrongSecret)
        heroErrors { signIn.withEmail(email.trim(), password) }
    }

    override suspend fun signInWithGoogle(idToken: String) = heroErrors { signIn.withGoogle(idToken) }

    override suspend fun sendPasswordReset(email: String) {
        if (email.isBlank()) throw HeroException(Reason.WrongSecret)
        heroErrors {
            try {
                signIn.sendPasswordReset(email.trim())
            } catch (_: FirebaseAuthInvalidUserException) {
                // Don't reveal who has an account.
            }
        }
    }

    override suspend fun joinHousehold(code: String, pairingToken: String?) {
        val user = signIn.currentUser() ?: throw HeroException(Reason.NotAllowed)
        val usable = usableHouseholdCode(code) ?: throw HeroException(Reason.WrongSecret)
        val joined = try {
            join(user, usable, pairingToken)
        } catch (e: HeroException) {
            throw if (e.reason == Reason.NoLongerThere) HeroException(Reason.WrongSecret, e.serverMessage, e) else e
        }
        synchronized(guard) {
            if (signIn.currentUser()?.uid != user.uid) throw HeroException(Reason.Cancelled)
            finding?.cancel()
            accept(user, joined)
        }
        saveLink(user, usable)
    }

    override suspend fun joinAsKid(code: String, pairingToken: String?) {
        // Before making an account, which a mistyped code would leave behind.
        if (usableHouseholdCode(code) == null) throw HeroException(Reason.WrongSecret)
        if (signIn.currentUser() == null) heroErrors { signIn.anonymously() }
        joinHousehold(code, pairingToken)
    }

    override suspend fun signOut() {
        synchronized(guard) {
            finding?.cancel()
            device.membership = null
            device.kidId = null
            account.value = Account.SignedOut
        }
        heroErrors { signIn.signOut() }
        try {
            heroErrors { documents.forget() }
        } catch (_: HeroException) {
            // Signed out all the same. The copy stays in the app's own folder, which other apps can't read.
        }
    }
}

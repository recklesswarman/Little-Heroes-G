package com.littleheroes.core.data

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant

/** Passkeys belong to the web app's address, so the same ones work in both. */
internal const val PASSKEY_SITE = "littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app"

/**
 * The server's parent session as this device knows it. Actions go through [withParent], which asks
 * for the PIN when needed. The server has the last word; the expiry kept here only saves a refusal.
 */
internal class ParentSession(
    private val ledger: Ledger,
    private val documents: Documents,
    private val account: StateFlow<Account>,
    private val device: DeviceStore,
    private val passkeyOrigin: () -> String,
    scope: CoroutineScope,
    private val now: () -> Instant,
) : ParentUnlock {
    /** What waiting actions wait on: true once unlocked, false when the parent closed the screen. */
    private class Gate {
        val answer = CompletableDeferred<Boolean>()
        var waiting = 0
    }

    private val guard = Any()
    private var gate: Gate? = null
    private var unlocks = 0

    override val unlockedUntil = MutableStateFlow<Instant?>(null)
    override val unlockWanted = MutableStateFlow(false)

    init {
        scope.launch {
            account.map { it as? Account.Ready }
                .distinctUntilChanged { old, new -> old?.uid == new?.uid && old?.householdCode == new?.householdCode }
                .collectLatest { ready ->
                    synchronized(guard) {
                        unlockedUntil.value = null
                        openGate(false)
                    }
                    if (ready != null) {
                        readServerSession(ready)
                    }
                }
        }
        scope.launch {
            unlockedUntil.collectLatest { end ->
                while (end != null) {
                    val left = Duration.between(now(), end).toMillis()
                    if (left <= 0) {
                        unlockedUntil.compareAndSet(end, null)
                        break
                    }
                    // Short steps, because a sleeping phone stops this clock but not the server's.
                    delay(left.coerceAtMost(15_000))
                }
            }
        }
    }

    /** Runs [action] in a parent session, asking for one first and once more if the server says it ended. */
    suspend fun <T> withParent(action: suspend () -> T): T {
        awaitUnlock()
        val seen = synchronized(guard) { unlocks }
        try {
            return action()
        } catch (e: HeroException) {
            if (!e.isSessionEnded) throw e
        }
        synchronized(guard) {
            // Another action may have had the session renewed while this one was refused.
            if (unlocks == seen) unlockedUntil.value = null
        }
        awaitUnlock()
        return action()
    }

    private suspend fun awaitUnlock() {
        val mine = synchronized(guard) {
            if (unlockedUntil.value?.isAfter(now()) == true) return
            val shared = gate ?: Gate().also { gate = it }
            shared.waiting++
            unlockWanted.value = true
            shared
        }
        val unlocked = try {
            mine.answer.await()
        } finally {
            synchronized(guard) {
                // The last screen that was waiting has gone, so nobody needs the PIN any more.
                if (--mine.waiting == 0 && gate === mine) openGate(false)
            }
        }
        if (!unlocked) throw HeroException(Reason.Cancelled)
    }

    private fun openGate(unlocked: Boolean) {
        val waiting = gate
        gate = null
        unlockWanted.value = false
        waiting?.answer?.complete(unlocked)
    }

    private fun unlocked(until: Instant) {
        unlocks++
        unlockedUntil.value = until
        openGate(true)
    }

    /** Carries on with a session from before the app was closed, unless the parent locked it. */
    private suspend fun readServerSession(ready: Account.Ready) {
        val saved = try {
            heroErrors { documents.get("households/${ready.householdCode}/parent_sessions/${ready.uid}") }
        } catch (_: HeroException) {
            return // The parent enters the PIN again.
        }
        val expiresAt = saved?.time("expiresAt") ?: return
        synchronized(guard) {
            if (!device.locked && unlockedUntil.value == null && expiresAt.isAfter(now())) unlocked(expiresAt)
        }
    }

    /** The parent proved who they are on this device, and [result] is the server's new session. */
    fun opened(result: Fields) = synchronized(guard) {
        device.locked = false
        unlocked(result.time("expiresAtMs") ?: result.time("expiresAt") ?: now().plusSeconds(SESSION_SECONDS))
    }

    override suspend fun isPinSet(): Boolean =
        ledger.run(account.ready().householdCode, "getParentPinStatus")["pinConfigured"] == true

    override suspend fun unlockWithPin(pin: String) {
        opened(ledger.run(account.ready().householdCode, "verifyParentPin", "pin" to pin))
    }

    override suspend fun passkeyRequestJson(): String = try {
        passkeyOptions("passkeyAuthBegin")
    } catch (e: HeroException) {
        val noneSaved = e.reason == Reason.Refused && e.serverMessage?.startsWith("No passkeys registered") == true
        throw if (noneSaved) HeroException(Reason.NoLongerThere, e.serverMessage, e) else e
    }

    suspend fun passkeyOptions(action: String): String {
        val result = ledger.run(account.ready().householdCode, action, "rpId" to PASSKEY_SITE, "origin" to passkeyOrigin())
        return toJson(result["options"].asFields() ?: throw HeroException(Reason.Unknown)).toString()
    }

    override suspend fun unlockWithPasskey(responseJson: String) {
        opened(passkeyResponse("passkeyAuthFinish", responseJson))
    }

    suspend fun passkeyResponse(action: String, responseJson: String, vararg more: Pair<String, Any?>): Fields {
        val response = parseJsonObject(responseJson) ?: throw HeroException(Reason.Unknown)
        return ledger.run(
            account.ready().householdCode, action,
            "rpId" to PASSKEY_SITE, "origin" to passkeyOrigin(), "response" to response, *more,
        )
    }

    override fun cancelUnlock() = synchronized(guard) { openGate(false) }

    override fun lock() = synchronized(guard) {
        // Only the server can end its session, so remember here not to use it again.
        device.locked = true
        unlockedUntil.value = null
    }

    private companion object {
        const val SESSION_SECONDS = 20 * 60L
    }
}

internal fun StateFlow<Account>.ready(): Account.Ready =
    value as? Account.Ready ?: throw HeroException(Reason.NotAllowed)

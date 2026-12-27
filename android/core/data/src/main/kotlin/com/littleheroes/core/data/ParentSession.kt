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
 *
 * The app always starts locked. The server keeps one session per account, so an open one can come
 * from another device, and says nothing about who holds this one.
 */
internal class ParentSession(
    private val ledger: Ledger,
    private val account: StateFlow<Account>,
    private val device: DeviceStore,
    private val passkeyOrigin: () -> String,
    scope: CoroutineScope,
    private val now: () -> Instant,
) : ParentUnlock {
    /** What waiting actions wait on: true once unlocked, false when the parent closed the screen. */
    private class Gate {
        val answer = CompletableDeferred<Boolean>()
        val waiting = mutableListOf<WaitingTask>()
    }

    private val guard = Any()
    private var gate: Gate? = null
    private var unlocks = 0

    override val unlockedUntil = MutableStateFlow<Instant?>(null)
    override val unlockWanted = MutableStateFlow(false)
    override val waitingTasks = MutableStateFlow<List<WaitingTask>>(emptyList())

    init {
        scope.launch {
            account.map { it as? Account.Ready }
                .distinctUntilChanged { old, new -> old?.uid == new?.uid && old?.householdCode == new?.householdCode }
                .collect {
                    synchronized(guard) {
                        unlockedUntil.value = null
                        openGate(false)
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
    suspend fun <T> withParent(task: WaitingTask, action: suspend () -> T): T {
        awaitUnlock(task)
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
        awaitUnlock(task)
        return action()
    }

    override suspend fun askForParent(task: WaitingTask) {
        lock()
        awaitUnlock(task)
    }

    private suspend fun awaitUnlock(task: WaitingTask) {
        val mine = synchronized(guard) {
            if (unlockedUntil.value?.isAfter(now()) == true) return
            val shared = gate ?: Gate().also { gate = it }
            shared.waiting += task
            waitingTasks.value = shared.waiting.toList()
            unlockWanted.value = true
            shared
        }
        val unlocked = try {
            mine.answer.await()
        } finally {
            synchronized(guard) {
                mine.waiting -= task
                if (gate === mine) {
                    waitingTasks.value = mine.waiting.toList()
                    // The last screen that was waiting has gone, so nobody needs the PIN any more.
                    if (mine.waiting.isEmpty()) openGate(false)
                }
            }
        }
        if (!unlocked) throw HeroException(Reason.Cancelled)
    }

    private fun openGate(unlocked: Boolean) {
        val waiting = gate
        gate = null
        unlockWanted.value = false
        waitingTasks.value = emptyList()
        waiting?.answer?.complete(unlocked)
    }

    private fun unlocked(until: Instant) {
        unlocks++
        unlockedUntil.value = until
        openGate(true)
    }

    /** The parent proved who they are on this device, and [result] is the server's new session. */
    fun opened(result: Fields) = synchronized(guard) {
        device.wrongPins = WrongPins()
        unlocked(result.time("expiresAtMs") ?: result.time("expiresAt") ?: now().plusSeconds(SESSION_SECONDS))
    }

    override suspend fun isPinSet(): Boolean =
        ledger.run(account.ready().householdCode, "getParentPinStatus")["pinConfigured"] == true

    override suspend fun unlockWithPin(pin: String) {
        val home = account.ready().householdCode
        // The server never locks a parent's own account out, or a kid's guesses could lock out the
        // parent's other devices too. So this device makes a guesser wait.
        waitLeft()?.let { throw HeroException(Reason.TooManyTries, waitMinutes = it) }
        try {
            opened(ledger.run(home, "verifyParentPin", "pin" to pin))
        } catch (e: HeroException) {
            if (e.reason == Reason.WrongSecret) {
                device.wrongPins = WrongPins(device.wrongPins.count + 1, now())
                waitLeft()?.let { throw HeroException(Reason.TooManyTries, waitMinutes = it) }
            }
            throw e
        }
    }

    /** Whole minutes until the next PIN may be tried, or null. */
    private fun waitLeft(): Int? {
        val wrong = device.wrongPins
        val wait = WAITS.getOrNull(wrong.count - FREE_TRIES) ?: if (wrong.count < FREE_TRIES) return null else WAITS.last()
        // A clock that was set back would never reach the end, so the wait starts again from now.
        val last = minOf(wrong.lastAt, now())
        if (last != wrong.lastAt) device.wrongPins = wrong.copy(lastAt = last)
        return wait.minus(Duration.between(last, now())).takeIf { it > Duration.ZERO }?.let { ((it.toMillis() + 59_999) / 60_000).toInt() }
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
        unlockedUntil.value = null
    }

    private companion object {
        const val SESSION_SECONDS = 20 * 60L
        const val FREE_TRIES = 5

        /** After the fifth wrong PIN in a row, the sixth, and every later one. */
        val WAITS: List<Duration> = listOf(Duration.ofMinutes(1), Duration.ofMinutes(5), Duration.ofMinutes(15))
    }
}

internal fun StateFlow<Account>.ready(): Account.Ready =
    value as? Account.Ready ?: throw HeroException(Reason.NotAllowed)

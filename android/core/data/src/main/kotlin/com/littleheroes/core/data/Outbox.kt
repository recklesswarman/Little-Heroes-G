package com.littleheroes.core.data

import android.util.AtomicFile
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.SerializationException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.io.File
import java.io.IOException
import java.time.Instant
import java.time.format.DateTimeParseException
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.CoroutineContext

/** One call that has to reach the server. The same [args] go out every time, so it can't pay twice. */
@Serializable
internal data class OutboxEntry(
    val key: String,
    val householdCode: String,
    val kidId: String,
    val type: String,
    val id: String,
    val title: String,
    val args: JsonObject,
    /** Times the server answered with an error of its own. */
    val tries: Int = 0,
    val failed: Boolean = false,
)

internal interface OutboxStore {
    fun load(): List<OutboxEntry>

    /** Returns once it is safely stored. */
    fun save(entries: List<OutboxEntry>)
}

/** A short list in one file, replaced as a whole, so a crash leaves either the old or the new one. */
internal class OutboxFile(file: File) : OutboxStore {
    private val file = AtomicFile(file)
    private val json = Json { ignoreUnknownKeys = true }

    override fun load(): List<OutboxEntry> = try {
        json.decodeFromString(this.file.readFully().decodeToString())
    } catch (_: IOException) {
        emptyList() // Nothing saved yet.
    } catch (_: SerializationException) {
        emptyList()
    }

    override fun save(entries: List<OutboxEntry>) {
        val stream = file.startWrite()
        try {
            stream.write(json.encodeToString(entries).toByteArray())
            file.finishWrite(stream)
        } catch (e: IOException) {
            file.failWrite(stream)
            throw e
        }
    }
}

internal class MemoryOutbox(var saved: List<OutboxEntry> = emptyList()) : OutboxStore {
    override fun load() = saved
    override fun save(entries: List<OutboxEntry>) {
        saved = entries
    }
}

private fun OutboxEntry.arg(name: String) = (args[name] as? JsonPrimitive)?.contentOrNull

private fun instant(text: String): Instant? = try {
    Instant.parse(text)
} catch (_: DateTimeParseException) {
    null
}

/** Sends in the order things were done, one at a time for each kid. */
internal class Outbox(
    private val store: OutboxStore,
    private val ledger: Ledger,
    private val account: StateFlow<Account>,
    online: StateFlow<Boolean>,
    private val scope: CoroutineScope,
    private val disk: CoroutineContext,
    /** Called while something waits, so that it is also sent if the app closes now. */
    private val sendLater: () -> Unit = {},
) {
    private val entries = MutableStateFlow(store.load())
    private val sending = ConcurrentHashMap<String, Mutex>()

    /** Someone is looking at the screen and wants to know. Null means "not yet". */
    private val listeners = ConcurrentHashMap<String, CompletableDeferred<Fields?>>()

    val unsent: Flow<List<UnsentActivity>> = combine(entries, account) { all, now ->
        val home = (now as? Account.Ready)?.householdCode
        all.filter { it.householdCode == home }.map {
            UnsentActivity(it.key, it.kidId, it.type, it.id, it.title, it.failed, it.arg("taskId"), it.arg("occurredAt")?.let(::instant))
        }
    }.distinctUntilChanged()

    private val reporting = Mutex()

    init {
        // A refused chore goes to the household, so a parent hears of it on any phone. Tried again
        // when the connection returns and when the app next starts, also for one kept before.
        scope.launch {
            combine(account, online, entries) { now, on, all ->
                val home = (now as? Account.Ready)?.householdCode.takeIf { on }
                home?.let { it to all.refusedIn(it).map(OutboxEntry::key).toSet() }
            }.distinctUntilChanged().collect { waiting ->
                if (waiting != null && waiting.second.isNotEmpty()) report(waiting.first)
            }
        }
        scope.launch {
            combine(account, online, entries) { now, on, all ->
                val home = (now as? Account.Ready)?.householdCode.takeIf { on }
                home?.let { it to all.waitingIn(it).map(OutboxEntry::kidId).toSet() }
            }.distinctUntilChanged().collectLatest { waiting ->
                val (home, kids) = waiting ?: return@collectLatest
                while (kids.isNotEmpty()) {
                    kids.forEach { scope.launch { flush(home, it) } }
                    sendLater()
                    delay(TRY_AGAIN_MS)
                }
            }
        }
    }

    private fun List<OutboxEntry>.waitingIn(home: String) = filter { it.householdCode == home && !it.failed }

    private fun List<OutboxEntry>.refusedIn(home: String) = filter { it.householdCode == home && it.failed }

    /** The copy here is dropped only once the server has it. An older server doesn't know the action. */
    private suspend fun report(home: String) = reporting.withLock {
        for (entry in entries.value.refusedIn(home)) {
            try {
                val call = fromJson(entry.args).asFields().orEmpty()
                val answer = ledger.run(home, "reportMissedChore", "key" to entry.key, "call" to call)
                if (answer["reported"] == true) change { all -> all.filterNot { it.key == entry.key } }
            } catch (e: HeroException) {
                if (e.reason == Reason.Offline || e.reason == Reason.NotAllowed) break
            }
        }
    }

    /** Null when the server hasn't answered yet; it is sent later. */
    suspend fun send(entry: OutboxEntry): Fields? {
        val answer = CompletableDeferred<Fields?>()
        listeners[entry.key] = answer
        try {
            withContext(disk) { change { it + entry } }
            sendLater()
            // Not tied to the screen, so leaving it doesn't stop the call.
            scope.launch { flush(entry.householdCode, entry.kidId) }
            return withTimeoutOrNull(PATIENCE_MS) { answer.await() }
        } catch (e: IOException) {
            throw HeroException(Reason.Unknown, cause = e)
        } finally {
            listeners.remove(entry.key)
        }
    }

    /** Sends all there is, without a screen. False when it has to be tried again later. */
    suspend fun sendAll(): Boolean {
        val home = when (val now = account.first { it != Account.Loading }) {
            is Account.Ready -> now.householdCode
            is Account.CantLoad -> return false
            // It waits until this tablet is in its household again. Trying before that is no use.
            else -> return true
        }
        entries.value.waitingIn(home).map(OutboxEntry::kidId).distinct().forEach { flush(home, it) }
        report(home)
        return entries.value.waitingIn(home).isEmpty()
    }

    fun dismiss(key: String) {
        scope.launch { change { all -> all.filterNot { it.key == key && it.failed } } }
    }

    private suspend fun flush(home: String, kidId: String) = sending.getOrPut(kidId) { Mutex() }.withLock {
        for (entry in entries.value.waitingIn(home).filter { it.kidId == kidId }) {
            if ((account.value as? Account.Ready)?.householdCode != home) break
            try {
                val result = ledger.run(home, "recordActivity", *fromJson(entry.args).asFields().orEmpty().toList().toTypedArray())
                change { all -> all.filterNot { it.key == entry.key } }
                listeners[entry.key]?.complete(result)
            } catch (e: HeroException) {
                when (e.reason) {
                    // NotAllowed too: a device that was logged out asks to join again, and a kid's chore
                    // must not be lost over that. The rest would fail in the same way.
                    Reason.Offline, Reason.TooManyTries, Reason.NotAllowed -> break
                    // The server stumbled over this one. It mustn't hold up the others.
                    Reason.Unknown -> put(entry.copy(tries = entry.tries + 1, failed = entry.tries + 1 >= MAX_TRIES))
                    else -> refused(entry, e)
                }
            }
        }
        // Whoever still waits hears that it takes longer.
        entries.value.filter { it.kidId == kidId }.forEach { listeners[it.key]?.complete(null) }
    }

    /** The kid hears it when they are still looking. Otherwise a parent has to see it. */
    private fun refused(entry: OutboxEntry, why: HeroException) {
        val listener = listeners[entry.key]
        if (listener?.completeExceptionally(why) == true) {
            change { all -> all.filterNot { it.key == entry.key } }
        } else {
            put(entry.copy(failed = true))
        }
    }

    private fun put(entry: OutboxEntry) = change { all -> all.map { if (it.key == entry.key) entry else it } }

    private fun change(edit: (List<OutboxEntry>) -> List<OutboxEntry>) = synchronized(store) {
        val after = edit(entries.value)
        store.save(after)
        entries.value = after
    }

    private companion object {
        /** How long a kid waits for the server before the screen says it is on its way. */
        const val PATIENCE_MS = 8_000L
        const val TRY_AGAIN_MS = 60_000L
        const val MAX_TRIES = 5
    }
}

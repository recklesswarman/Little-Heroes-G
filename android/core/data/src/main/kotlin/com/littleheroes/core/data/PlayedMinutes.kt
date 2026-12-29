package com.littleheroes.core.data

import android.util.AtomicFile
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import java.io.File
import java.io.IOException
import java.time.DateTimeException
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID
import kotlin.coroutines.CoroutineContext

/** Everything this device counted for one kid on one day, and how much of it the server has. */
@Serializable
internal data class PlayedDay(val kidId: String, val day: String, val total: Int, val sent: Int = 0)

/** This device's own count for one household. The server adds up the [counter]s of all devices. */
@Serializable
internal data class PlayedHere(val counter: String = UUID.randomUUID().toString(), val days: List<PlayedDay> = emptyList())

internal interface PlayedStore {
    /** By household code. */
    fun load(): Map<String, PlayedHere>
    fun save(played: Map<String, PlayedHere>)
}

internal class PlayedFile(file: File) : PlayedStore {
    private val file = AtomicFile(file)
    private val json = Json { ignoreUnknownKeys = true }

    override fun load(): Map<String, PlayedHere> = try {
        json.decodeFromString(file.readFully().decodeToString())
    } catch (_: IOException) {
        emptyMap() // Nothing saved yet.
    } catch (_: SerializationException) {
        emptyMap()
    }

    override fun save(played: Map<String, PlayedHere>) {
        val stream = file.startWrite()
        try {
            stream.write(json.encodeToString(played).toByteArray())
            file.finishWrite(stream)
        } catch (e: IOException) {
            file.failWrite(stream)
            throw e
        }
    }
}

internal class MemoryPlayed(var saved: Map<String, PlayedHere> = emptyMap()) : PlayedStore {
    override fun load() = saved
    override fun save(played: Map<String, PlayedHere>) {
        saved = played
    }
}

/**
 * The minutes played on this device, by kid and day, for the family's record that Progress shows.
 * It always sends a day's whole total, so sending twice or days late counts once. The daily limit
 * and the minutes a kid has left are [HouseholdPlayTime]'s.
 */
internal class PlayedMinutes(
    private val store: PlayedStore,
    private val ledger: Ledger,
    private val account: StateFlow<Account>,
    online: StateFlow<Boolean>,
    private val scope: CoroutineScope,
    private val disk: CoroutineContext,
    private val now: () -> Instant,
    /** Called when something waits, so that it is also sent if the app closes now. */
    private val sendLater: () -> Unit,
) {
    private val played = MutableStateFlow(store.load())
    private val sending = Mutex()

    @Volatile private var lastSent: Instant? = null

    init {
        scope.launch {
            combine(account, online, played) { _, on, _ -> on && unsent().isNotEmpty() }.distinctUntilChanged().collectLatest { waits ->
                if (!waits) return@collectLatest
                delay(untilNextSend())
                while (true) {
                    // Not stopped halfway when the last minute is sent.
                    scope.launch { send() }.join()
                    delay(SEND_EVERY.toMillis())
                }
            }
        }
    }

    fun add(kidId: String, minutes: Int) {
        val code = account.ready().householdCode
        val today = now().atZone(ZoneId.systemDefault()).toLocalDate()
        scope.launch {
            change(code) { here ->
                val before = here.days.find { it.kidId == kidId && it.day == today.toString() } ?: PlayedDay(kidId, today.toString(), 0)
                val oldest = today.minusDays(KEEP_DAYS).toString()
                here.copy(days = here.days.filter { it != before && it.day >= oldest } + before.copy(total = before.total + minutes))
            }
            sendLater()
        }
    }

    /** For work without a screen. False when it has to be tried again later. */
    suspend fun sendWaiting(): Boolean {
        if (unsent().isEmpty()) return true
        // The open app does it by itself in a few minutes.
        if (untilNextSend() > 0) return false
        return send()
    }

    /** False when there is no connection. Whatever else goes wrong is tried again with the next minutes. */
    private suspend fun send(): Boolean = sending.withLock {
        val code = home() ?: return true
        lastSent = now()
        try {
            var here = played.value[code] ?: return true
            while (here.unsent().isNotEmpty()) {
                val days = here.unsent().take(MAX_ENTRIES)
                ledger.run(
                    code, "saveScreenMinutes",
                    "counter" to here.counter,
                    "days" to days.map { mapOf("heroId" to it.kidId, "day" to it.day, "minutes" to it.total.coerceAtMost(DAY_MINUTES)) },
                )
                // Also what the server refused, such as a removed kid's: it won't take that later either.
                change(code) { all ->
                    all.copy(
                        days = all.days.map { day ->
                            val sent = days.find { it.kidId == day.kidId && it.day == day.day } ?: return@map day
                            day.copy(sent = maxOf(day.sent, sent.total))
                        },
                    )
                }
                here = played.value.getValue(code)
            }
            true
        } catch (e: HeroException) {
            if (e.reason == Reason.Offline) lastSent = null
            e.reason != Reason.Offline
        }
    }

    private fun home() = (account.value as? Account.Ready)?.householdCode

    private fun PlayedHere.unsent() = days.filter { it.total > it.sent }

    private fun unsent() = played.value[home()]?.unsent().orEmpty()

    private fun untilNextSend(): Long {
        val since = lastSent?.let { Duration.between(it, now()) } ?: return 0
        return if (since.isNegative) 0 else (SEND_EVERY - since).toMillis().coerceAtLeast(0)
    }

    private suspend fun change(code: String, edit: (PlayedHere) -> PlayedHere) = withContext(disk) {
        synchronized(store) {
            val after = played.value + (code to edit(played.value[code] ?: PlayedHere()))
            played.value = after
            try {
                store.save(after)
            } catch (_: IOException) {
                // Still counted while the app runs, and saved with the next minute.
            }
        }
    }

    private companion object {
        val SEND_EVERY: Duration = Duration.ofMinutes(5)

        /** As long as the server keeps a day (functions-ledger/src/screenMinutes.ts). */
        const val KEEP_DAYS = 35L
        const val MAX_ENTRIES = 100
        const val DAY_MINUTES = 24 * 60
    }
}

/** One kid's part of `ledger_config/screenMinutes`: what all devices counted, from the first full day it was kept. */
internal class MinutesRecord(val since: LocalDate, val byDay: Map<LocalDate, Int>)

internal fun Fields?.toMinutesRecords(): Map<String, MinutesRecord> = this?.get("kids").asFields().orEmpty().mapNotNull { (kidId, saved) ->
    val kid = saved.asFields() ?: return@mapNotNull null
    val since = kid.text("from")?.let(::dayOrNull) ?: return@mapNotNull null
    val byDay = kid["days"].asFields().orEmpty().mapNotNull { (day, counters) ->
        dayOrNull(day)?.let { it to counters.asFields().orEmpty().values.sumOf { count -> (count as? Number)?.toInt() ?: 0 } }
    }.toMap()
    kidId to MinutesRecord(since, byDay)
}.toMap()

private fun dayOrNull(text: String): LocalDate? = try {
    LocalDate.parse(text)
} catch (_: DateTimeException) {
    null
}

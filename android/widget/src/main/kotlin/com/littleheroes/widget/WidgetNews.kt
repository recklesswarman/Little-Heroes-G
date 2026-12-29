package com.littleheroes.widget

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit
import com.littleheroes.core.data.ApprovalRequest
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.KidToday
import com.littleheroes.core.data.RequestKind
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.SerializationException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/** What a kid's widget shows, as the app last knew it. */
@Serializable
internal data class KidNews(
    val name: String,
    /** The address of the kid's picture. */
    val picture: String?,
    val day: String,
    val zone: String,
    val quests: Int,
    val questsLeft: Int,
    val goldPoints: Long,
    val brushingDays: Int,
    val seenAt: Long,
) {
    /** False once a new day has begun for the family. Yesterday's quests are never shown as today's. */
    fun isToday(now: Instant): Boolean = day == now.atZone(ZoneId.of(zone)).toLocalDate().toString()

    fun dayEnds(): Instant = ZoneId.of(zone).let { LocalDate.parse(day).plusDays(1).atStartOfDay(it).toInstant() }
}

internal fun KidToday.toNews(now: Instant) =
    KidNews(kid.name, kid.avatarUrl, day.toString(), zone.id, quests, questsLeft, goldPoints, brushingDays, now.toEpochMilli())

/** A waiting request on the parent's widget. */
@Serializable
internal data class RequestNews(val id: String, val title: String, val kid: String?, /** Below 0 for a reward. */ val points: Long)

internal fun ApprovalRequest.toNews(kids: List<Kid>) =
    RequestNews(id, title, kids.find { it.id == heroId }?.name, if (kind == RequestKind.Chore) goldPoints else -goldPoints)

@Serializable
internal data class ParentNews(val requests: List<RequestNews>, val seenAt: Long)

/** Everything the widgets know. It stays on this device and is deleted on signing out. */
@Serializable
internal data class WidgetNews(
    /** Which account and family it is about, so another family's numbers are never mixed in. Not readable. */
    val family: String? = null,
    /** False on a kids' tablet, and on a parent's phone while a kid has it. */
    val isParentDevice: Boolean = false,
    /** The kid of each widget, by the widget's ID. */
    val chosen: Map<Int, String> = emptyMap(),
    val kids: Map<String, KidNews> = emptyMap(),
    val parent: ParentNews? = null,
    val fridge: FridgeNews? = null,
    /** False without a connection. The widgets then say when they were updated. */
    val isLive: Boolean = false,
) {
    val isSignedIn get() = family != null

    fun allKids(): List<KidNews> = kids.values + listOfNotNull(fridge?.kid)
}

/** After this long a widget says how old its numbers are, whatever the connection was. */
internal val OLD: Duration = Duration.ofHours(3)

internal fun WidgetNews.isOld(seenAt: Long, now: Instant) = !isLive || Duration.between(Instant.ofEpochMilli(seenAt), now) > OLD

/** The one place the widgets read from. A small file, so they can draw without waiting for anything. */
internal class WidgetStore(private val saved: SharedPreferences) {
    private val current = MutableStateFlow(load())
    val news: StateFlow<WidgetNews> = current.asStateFlow()

    private fun load(): WidgetNews = try {
        saved.getString(KEY, null)?.let { json.decodeFromString<WidgetNews>(it) }
    } catch (_: SerializationException) {
        null // An older app's file. It is filled again at once.
    } ?: WidgetNews()

    @Synchronized
    fun change(how: (WidgetNews) -> WidgetNews) {
        val next = how(current.value)
        if (next == current.value) return
        saved.edit { if (next == WidgetNews()) clear() else putString(KEY, json.encodeToString(next)) }
        current.value = next
    }

    companion object {
        private const val KEY = "news"
        private val json = Json { ignoreUnknownKeys = true }

        @Volatile
        private var one: WidgetStore? = null

        fun of(context: Context): WidgetStore = one ?: synchronized(this) {
            one ?: WidgetStore(context.applicationContext.getSharedPreferences("widgets", Context.MODE_PRIVATE)).also { one = it }
        }
    }
}

package com.littleheroes.core.data

import android.util.AtomicFile
import com.littleheroes.core.contract.BrushingRules
import com.littleheroes.core.contract.FoodGroup
import com.littleheroes.core.contract.Meal
import com.littleheroes.core.contract.MealDay
import com.littleheroes.core.contract.MealPlan
import com.littleheroes.core.contract.MealRules
import com.littleheroes.core.contract.SchoolDay
import com.littleheroes.core.contract.SchoolMeal
import com.littleheroes.core.contract.SchoolMenu
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.SerializationException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.time.DateTimeException
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import kotlin.coroutines.CoroutineContext

internal const val CALENDAR_PATH = "/api/calendar/plan"

@Serializable
internal data class SavedEvent(val day: String, val time: String?, val title: String, val emoji: String, val isForEveryone: Boolean, val isNoSchool: Boolean)

@Serializable
internal data class SavedForecast(val day: String, val label: String, val emoji: String, val high: Int?, val low: Int?, val rainChance: Int)

@Serializable
internal data class SavedSchoolMeal(val main: List<String>, val extras: List<Pair<FoodGroup, String>>)

@Serializable
internal data class SavedSchoolDay(val day: String, val breakfast: SavedSchoolMeal?, val lunch: SavedSchoolMeal?)

@Serializable
internal data class SavedMenu(val slug: String, val from: String, val cameAt: Long, val days: List<SavedSchoolDay>)

/** One kid's own things. Nothing of the other kids gets in here. Times are in milliseconds. */
@Serializable
internal data class SavedKidFridge(
    /** Also when nothing came back. */
    val calendarAskedAt: Long = 0,
    val calendarCameAt: Long? = null,
    val events: List<SavedEvent>? = null,
    val now: Int? = null,
    val forecast: List<SavedForecast> = emptyList(),
    val menuAskedAt: Long = 0,
    val menu: SavedMenu? = null,
)

@Serializable
internal data class SavedFridge(val uid: String, val householdCode: String, val kids: Map<String, SavedKidFridge> = emptyMap())

internal interface FridgeStore {
    fun load(): SavedFridge?

    /** Null deletes it. */
    fun save(fridge: SavedFridge?)
}

internal class MemoryFridge(var saved: SavedFridge? = null) : FridgeStore {
    override fun load() = saved
    override fun save(fridge: SavedFridge?) {
        saved = fridge
    }
}

internal class FridgeFile(file: File) : FridgeStore {
    private val file = AtomicFile(file)
    private val json = Json { ignoreUnknownKeys = true }

    override fun load(): SavedFridge? = try {
        json.decodeFromString<SavedFridge>(file.readFully().decodeToString())
    } catch (_: IOException) {
        null // Nothing saved yet.
    } catch (_: SerializationException) {
        null
    }

    override fun save(fridge: SavedFridge?) {
        if (fridge == null) return file.delete()
        try {
            val stream = file.startWrite()
            try {
                stream.write(json.encodeToString(fridge).toByteArray())
                file.finishWrite(stream)
            } catch (_: IOException) {
                file.failWrite(stream)
            }
        } catch (_: IOException) {
            // It is asked again next time.
        }
    }
}

/**
 * The calendar and the weather come from the same address as on the web. The server checks the sign-in
 * and that this account is still in the household, and asks the family's Pi.
 */
internal class HouseholdFridge(
    private val documents: Documents,
    private val account: StateFlow<Account>,
    private val streams: HouseholdStreams,
    private val meals: MealsRepository,
    private val server: HomeServer,
    private val idToken: suspend () -> String?,
    private val online: StateFlow<Boolean>,
    private val store: FridgeStore,
    private val disk: CoroutineContext,
    private val now: () -> Instant,
    scope: CoroutineScope,
) : FridgeRepository {
    /** Held while the copy is read or written. */
    private val file = Mutex()

    /** Held while asking, so that two widgets don't ask for the same thing twice. */
    private val asking = Mutex()

    init {
        scope.launch {
            account.collect {
                val isElsewhere = it is Account.SignedOut || it is Account.NoHousehold || it is Account.Ready
                if (isElsewhere) file.withLock { withContext(disk) { if (store.load()?.isOf(it) == false) store.save(null) } }
            }
        }
    }

    override suspend fun look(kidId: String, mayAsk: Boolean): Fridge? {
        val home = withTimeoutOrNull(PATIENCE) { account.first { it !is Account.Loading } } as? Account.Ready ?: return null
        val path = "households/${home.householdCode}"
        val kids = soon(
            combine(documents.watchAll("$path/heroes"), streams.removedKids(home)) { all, removed ->
                Seen(all.value.filter { it.id !in removed.value }, all.fromCache || removed.fromCache)
            }.list { it },
        )
        if (kids != null && kids.none { it.id == kidId }) {
            change(home) { it - kidId }
            return null
        }
        val zone = familyZone(soon(documents.watch("$path/ledger_config/household", "timeZone"))?.value?.text("timeZone"))
        val today = now().atZone(zone).toLocalDate()
        val plan = soon(meals.plan)?.let { all -> all.copy(meals = all.meals.filter { it.isFor(kidId) }) }

        if (mayAsk && online.value) {
            asking.withLock {
                // Without the other kids' names the server can't say whose an event is.
                if (kids != null) askCalendar(home, kidId, kids)
                if (plan?.settings?.showSchoolMenu == true) askSchool(home, kidId, plan.settings.schoolSlug, MealRules.weekOf(today))
            }
        }
        if (!isStill(home)) return null
        return (saved(home, kidId) ?: SavedKidFridge()).toFridge(today, plan)
    }

    private suspend fun askCalendar(home: Account.Ready, kidId: String, kids: List<Doc>) {
        val kept = saved(home, kidId) ?: SavedKidFridge()
        if (!isOld(kept.calendarAskedAt, ASK_EVERY)) return
        val token = try {
            heroErrors { idToken() }
        } catch (_: HeroException) {
            null
        } ?: return
        val askedAt = now()
        update(home, kidId) { it.copy(calendarAskedAt = askedAt.toEpochMilli()) }
        val body = toJson(mapOf("householdCode" to home.householdCode, "days" to DAYS, "heroes" to kids.filterNot { it.isParent() }.map { it.forCalendar() })).toString()
        val answer = try {
            server.send(CALENDAR_PATH, mapOf("Authorization" to "Bearer $token"), body)
        } catch (_: IOException) {
            return
        }
        val plan = parseJsonObject(answer.body.decodeToString())
        when {
            // Not in this household any more.
            answer.status == HttpURLConnection.HTTP_FORBIDDEN -> update(home, kidId) { it.withoutCalendar() }
            answer.status != HttpURLConnection.HTTP_OK || plan == null -> Unit
            plan["configured"] != true -> update(home, kidId) { it.withoutCalendar() }
            else -> {
                val weather = plan["weather"].asFields()
                val everyone = kids.filterNot { it.isParent() }.mapTo(mutableSetOf()) { it.id }
                update(home, kidId) {
                    it.copy(
                        calendarCameAt = askedAt.toEpochMilli(),
                        events = plan.list("events").mapNotNull { event -> event.toEvent(kidId, everyone) }.take(MAX_EVENTS),
                        now = weather?.get("current").asFields()?.number("temp")?.toInt(),
                        forecast = weather?.list("days").orEmpty().mapNotNull { day -> day.toForecast() },
                    )
                }
            }
        }
    }

    private suspend fun askSchool(home: Account.Ready, kidId: String, slug: String, week: LocalDate) {
        val kept = saved(home, kidId) ?: SavedKidFridge()
        val isSame = kept.menu?.slug == slug && kept.menu.from == week.toString()
        // A week's menu is large and hardly changes. Another school or week doesn't wait.
        if (isSame && !isOld(kept.menu.cameAt, MENU_EVERY)) return
        if ((isSame || kept.menu == null) && !isOld(kept.menuAskedAt, ASK_EVERY)) return
        val askedAt = now().toEpochMilli()
        val menu = meals.schoolMenu(slug, week)
        update(home, kidId) { it.copy(menuAskedAt = askedAt, menu = menu?.toSaved(slug, week, askedAt) ?: it.menu.takeIf { isSame }) }
    }

    /** False also for a time in the future, after the clock was set back. */
    private fun isOld(at: Long, most: Duration) = Duration.between(Instant.ofEpochMilli(at), now()).let { it.isNegative || it >= most }

    private suspend fun saved(home: Account.Ready, kidId: String): SavedKidFridge? =
        file.withLock { withContext(disk) { store.load() } }?.takeIf { it.isOf(home) }?.kids?.get(kidId)

    private suspend fun update(home: Account.Ready, kidId: String, change: (SavedKidFridge) -> SavedKidFridge) =
        change(home) { it + (kidId to change(it[kidId] ?: SavedKidFridge())) }

    /** Does nothing after signing out, so an answer that comes late isn't kept. */
    private suspend fun change(home: Account.Ready, change: (Map<String, SavedKidFridge>) -> Map<String, SavedKidFridge>) = file.withLock {
        withContext(disk) {
            val before = store.load()?.takeIf { it.isOf(home) } ?: SavedFridge(home.uid, home.householdCode)
            val after = before.copy(kids = change(before.kids))
            if (isStill(home) && after != before) store.save(after)
        }
    }

    private fun isStill(home: Account.Ready) = (account.value as? Account.Ready)?.let { it.uid == home.uid && it.householdCode == home.householdCode } == true

    /** The first of it, or null when it doesn't come: without a connection some of it never does. */
    private suspend fun <T> soon(flow: Flow<T>): T? = try {
        withTimeoutOrNull(PATIENCE) { heroErrors { flow.first() } }
    } catch (_: HeroException) {
        null
    }

    private fun SavedKidFridge.toFridge(today: LocalDate, plan: MealPlan?): Fridge {
        val coming = events?.mapNotNull { event -> dayOf(event.day)?.takeIf { it >= today }?.let { FridgeEvent(it, event.time, event.title, event.emoji, event.isForEveryone, event.isNoSchool) } }
        val isRecent = calendarCameAt != null && !isOld(calendarCameAt, FORECAST_LASTS)
        fun forecast(day: LocalDate) = forecast.find { isRecent && it.day == day.toString() }?.let { FridgeForecast(it.label, it.emoji, it.high, it.low, it.rainChance) }
        val week = BrushingRules.weeklyChallenge(now().atZone(ZoneOffset.UTC).toLocalDate())
        return Fridge(
            day = today,
            events = coming,
            weather = forecast(today)?.let { FridgeWeather(now.takeIf { calendarCameAt != null && !isOld(calendarCameAt, NOW_LASTS) }, it, forecast(today.plusDays(1))) },
            meals = plan?.let { mealsOf(it, today) },
            challenge = FridgeChallenge(week.title, week.description),
            updatedAt = calendarCameAt?.let(Instant::ofEpochMilli),
        )
    }

    private fun SavedKidFridge.mealsOf(plan: MealPlan, today: LocalDate): List<MealDay> =
        MealRules.days(plan, menu?.takeIf { it.slug == plan.settings.schoolSlug }?.toMenu(), today, 2).filter { it.meals.isNotEmpty() }

    private companion object {
        const val PATIENCE = 10_000L
        const val DAYS = 7
        const val MAX_EVENTS = 12
        val ASK_EVERY: Duration = Duration.ofHours(1)
        val MENU_EVERY: Duration = Duration.ofHours(6)
        val NOW_LASTS: Duration = Duration.ofHours(3)
        val FORECAST_LASTS: Duration = Duration.ofHours(24)
    }
}

private fun SavedFridge.isOf(account: Account) = account is Account.Ready && account.uid == uid && account.householdCode == householdCode

private fun SavedKidFridge.withoutCalendar() = copy(calendarCameAt = null, events = null, now = null, forecast = emptyList())

private fun Meal.isFor(kidId: String) = heroIds.isEmpty() || kidId in heroIds

private fun Doc.isParent() = fields.text("role") == "parent" || fields["isParent"] == true

/** The same as `heroesForRequest` in src/services/familyCalendarService.js. */
private fun Doc.forCalendar() = mapOf(
    "id" to id,
    "name" to fields.text("name").orEmpty(),
    "gameDifficulty" to (fields.text("gameDifficulty") ?: fields.text("difficulty")).orEmpty(),
    "age" to fields.number("age"),
    "schoolGroup" to fields.text("schoolGroup").orEmpty(),
)

/**
 * Null unless it is for this kid. The server lists the kids of each event. An empty list means every kid
 * on a day without school and in the family's shared calendar, but otherwise it is an event that names
 * no kid, such as a parent's own appointment (`requireMention` in shared/calendarPrep.js).
 */
private fun Fields.toEvent(kidId: String, everyone: Set<String>): SavedEvent? {
    val isNoSchool = this["school"] == true
    val kids = (this["heroIds"] as? List<*> ?: return null).toSet()
    val isForEveryone = if (kids.isEmpty()) isNoSchool || this["isFamily"] == true else kids.containsAll(everyone)
    if (!isForEveryone && kidId !in kids) return null
    return SavedEvent(
        day = dayOf(text("day"))?.toString() ?: return null,
        time = text("time")?.take(12),
        title = text("title")?.take(60) ?: return null,
        emoji = text("emoji") ?: "📅",
        isForEveryone = isForEveryone,
        isNoSchool = isNoSchool,
    )
}

private fun Fields.toForecast(): SavedForecast? = SavedForecast(
    day = dayOf(text("date"))?.toString() ?: return null,
    label = text("label")?.take(20) ?: return null,
    emoji = text("emoji") ?: "🌤️",
    high = number("high")?.toInt(),
    low = number("low")?.toInt(),
    rainChance = (number("rainChance") ?: 0).coerceIn(0, 100).toInt(),
)

private fun Fields.list(key: String): List<Fields> = (this[key] as? List<*>).orEmpty().mapNotNull { it.asFields() }

private fun SchoolMenu.toSaved(slug: String, from: LocalDate, cameAt: Long): SavedMenu {
    fun SchoolMeal.toSaved() = SavedSchoolMeal(main, extras)
    return SavedMenu(slug, from.toString(), cameAt, days.map { SavedSchoolDay(it.date.toString(), it.breakfast?.toSaved(), it.lunch?.toSaved()) })
}

private fun SavedMenu.toMenu(): SchoolMenu {
    fun SavedSchoolMeal.toMeal() = SchoolMeal(main, extras)
    return SchoolMenu(slug, days.mapNotNull { day -> dayOf(day.day)?.let { SchoolDay(it, day.breakfast?.toMeal(), day.lunch?.toMeal()) } })
}

private fun dayOf(saved: String?): LocalDate? = try {
    saved?.let(LocalDate::parse)
} catch (_: DateTimeException) {
    null
}

private fun familyZone(name: String?): ZoneId = try {
    ZoneId.of(name ?: "America/New_York") // The server's default.
} catch (_: DateTimeException) {
    ZoneId.systemDefault()
}

package com.littleheroes.core.contract

import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.time.DateTimeException
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.temporal.ChronoUnit
import kotlin.random.Random

enum class MealType(val key: String, val isAtSchool: Boolean) {
    Breakfast("breakfast", true), Lunch("lunch", true), Dinner("dinner", false), Snack("snack", false);

    companion object {
        fun of(key: Any?) = entries.find { it.key == key }
    }
}

/** A meal the family planned. */
data class Meal(
    val id: String,
    val date: LocalDate,
    val type: MealType,
    val title: String,
    val notes: String = "",
    val items: List<String> = emptyList(),
    /** Empty means everyone. */
    val heroIds: List<String> = emptyList(),
    /** Such as a packed lunch. */
    val replacesSchool: Boolean = false,
    val emoji: String = "",
    val recipeId: String = "",
    val recipeUrl: String = "",
    /** `app`, or the name of the app that added it. */
    val source: String = MealRules.OWN,
    val updatedAt: Long = 0,
)

data class MealSettings(
    val showSchoolMenu: Boolean,
    /** Sides, fruit, milk and sauces too, not only the main dishes. */
    val showAllSchoolItems: Boolean,
    val schoolSlug: String,
    val schoolName: String,
    val tomorrowLunchAlert: Boolean,
    val updatedAt: Long = 0,
)

data class MealPlan(val settings: MealSettings, val meals: List<Meal>)

/** What the family has on one day, next to the school's menu. */
data class MealDay(val date: LocalDate, val isNoSchool: Boolean, val meals: List<DayMeal>)

data class DayMeal(val type: MealType, val school: SchoolMeal?, val family: List<Meal>)

/**
 * The family meal planner, stored in the household's `stateSnapshot.mealPlan`. Port of
 * shared/mealPlan.js. The web, the fridge display, recipe apps and this app all write it, so each meal
 * says when it was changed, and a removed one leaves a mark behind for a month.
 */
object MealRules {
    const val OWN = "app"
    const val MAX_TITLE = 80
    const val MAX_NOTES = 300
    private const val KEEP_DAYS = 60L
    private const val KEEP_REMOVED_DAYS = 30L

    private val maxMeals by lazy { WebData.load("meal_limit").jsonPrimitive.content.toInt() }
    private val emoji by lazy { WebData.load("meal_emoji").jsonObject.mapValues { it.value.jsonPrimitive.content } }
    private val ID = Regex("[A-Za-z0-9_.:-]{1,80}")
    private val LINK = Regex("https://[^\\s\"'<>]+", RegexOption.IGNORE_CASE)

    fun newId(date: LocalDate, type: MealType, random: Random = Random.Default): String =
        "$date-${type.key}-${random.nextLong(2_176_782_336).toString(36).padStart(6, '0')}"

    fun read(saved: Any?, now: Instant): MealPlan {
        val entries = clean(saved, now)
        return MealPlan(settings(saved.at("settings")), entries.values.mapNotNull { it as? Meal }.sortedWith(compareBy({ it.date }, { it.type })))
    }

    /** The plan with [meal] added, or in place of the one with its ID. */
    fun withMeal(saved: Any?, meal: Meal, now: Instant): Map<String, Any?> {
        val entries = clean(saved, now)
        val stamped = meal(meal.toSaved() + ("updatedAt" to after(entries[meal.id], now)), meal.id)
        return plan(settings(saved.at("settings")), entries + (meal.id to requireNotNull(stamped) { "title is required" }), now)
    }

    fun withoutMeal(saved: Any?, id: String, now: Instant): Map<String, Any?> {
        val entries = clean(saved, now)
        val gone = if (entries[id] is Meal) mapOf(id to Removed(id, after(entries[id], now))) else emptyMap()
        return plan(settings(saved.at("settings")), entries + gone, now)
    }

    fun withSettings(saved: Any?, now: Instant, change: MealSettings.() -> MealSettings): Map<String, Any?> {
        val before = settings(saved.at("settings"))
        val changed = before.change()
        require(SchoolMenus.isSlug(changed.schoolSlug)) { "Not a school" }
        // Its real name comes with its menu.
        val name = if (changed.schoolSlug != before.schoolSlug) changed.schoolSlug else changed.schoolName
        return plan(changed.copy(schoolName = name, updatedAt = maxOf(now.toEpochMilli(), before.updatedAt + 1)), clean(saved, now), now)
    }

    /** Saturday and Sunday are left out when nothing is planned on them. */
    fun days(plan: MealPlan, school: SchoolMenu?, from: LocalDate, count: Int = 7): List<MealDay> = (0L until count).mapNotNull { i ->
        val date = from.plusDays(i)
        val isWeekend = date.dayOfWeek == DayOfWeek.SATURDAY || date.dayOfWeek == DayOfWeek.SUNDAY
        val planned = plan.meals.filter { it.date == date }
        if (isWeekend && planned.isEmpty()) return@mapNotNull null
        val menu = school?.days?.find { it.date == date }.takeIf { plan.settings.showSchoolMenu }
        val meals = MealType.entries.mapNotNull { type ->
            val family = planned.filter { it.type == type }
            val atSchool = when (type) { MealType.Breakfast -> menu?.breakfast; MealType.Lunch -> menu?.lunch; else -> null }
                ?.takeIf { family.none(Meal::replacesSchool) }
                ?.let { if (plan.settings.showAllSchoolItems) it else it.copy(extras = emptyList()) }
            if (atSchool == null && family.isEmpty()) null else DayMeal(type, atSchool, family)
        }
        MealDay(date, menu?.isNoSchool == true && !isWeekend, meals)
    }

    /** Monday of the week with this [day]. On a weekend that is the week that comes. */
    fun weekOf(day: LocalDate): LocalDate = when (day.dayOfWeek) {
        DayOfWeek.SATURDAY -> day.plusDays(2)
        DayOfWeek.SUNDAY -> day.plusDays(1)
        else -> day.with(DayOfWeek.MONDAY)
    }

    private data class Removed(val id: String, val updatedAt: Long)

    private fun after(before: Any?, now: Instant) = maxOf(now.toEpochMilli(), (before?.let(::changed) ?: 0) + 1)
    private fun changed(entry: Any): Long = if (entry is Meal) entry.updatedAt else (entry as Removed).updatedAt

    /** [Meal]s and [Removed] marks by ID, without what is too old. */
    private fun clean(saved: Any?, now: Instant): Map<String, Any> {
        val oldest = now.minus(KEEP_DAYS, ChronoUnit.DAYS).atZone(ZoneOffset.UTC).toLocalDate()
        return (saved.at("entries") as? Map<*, *>).orEmpty().entries.mapNotNull { (key, value) -> entry(value, key as? String) }
            .filter { if (it is Meal) it.date >= oldest else now.toEpochMilli() - changed(it) < KEEP_REMOVED_DAYS * 86_400_000 }
            .newest()
    }

    private fun List<Any>.newest() = sortedByDescending(::changed).take(maxMeals).associateBy { if (it is Meal) it.id else (it as Removed).id }

    private fun plan(settings: MealSettings, entries: Map<String, Any>, now: Instant): Map<String, Any?> {
        val kept = entries.values.toList().newest()
        val saved = mapOf("entries" to kept.mapValues { (_, entry) -> if (entry is Meal) entry.toSaved() else (entry as Removed).let { mapOf("id" to it.id, "deleted" to true, "updatedAt" to it.updatedAt) } })
        // Cleaned again, for a new meal that is already too old.
        val clean = clean(saved, now)
        return mapOf("version" to 1L, "settings" to settings.toSaved(), "entries" to (saved.getValue("entries") as Map<*, *>).filterKeys { it in clean })
    }

    private fun entry(saved: Any?, key: String?): Any? {
        if (saved !is Map<*, *>) return null
        val id = listOf(saved["id"], key).firstOrNull { it is String && ID.matches(it) } as? String ?: return null
        return if (saved["deleted"] == true) Removed(id, stamp(saved["updatedAt"])) else meal(saved, id)
    }

    private fun meal(saved: Map<*, *>, id: String): Meal? {
        val date = day(saved["date"]) ?: return null
        val type = MealType.of(saved["mealType"]) ?: return null
        val title = text(saved["title"], MAX_TITLE).ifEmpty { return null }
        fun list(key: String, count: Int) = (saved[key] as? List<*>).orEmpty().map { text(it, 60) }.filter { it.isNotEmpty() }.take(count)
        return Meal(
            id, date, type, title,
            notes = text(saved["notes"], MAX_NOTES), items = list("items", 20), heroIds = list("heroIds", 10),
            replacesSchool = saved["replacesSchool"] == true && type.isAtSchool,
            emoji = text(saved["emoji"], 4).ifEmpty { emoji.getValue(type.key) },
            recipeId = text(saved["recipeId"], 100),
            recipeUrl = (saved["recipeUrl"] as? String)?.trim()?.takeIf { it.length <= 500 && LINK.matches(it) }.orEmpty(),
            source = text(saved["source"], 40).ifEmpty { OWN },
            updatedAt = stamp(saved["updatedAt"]),
        )
    }

    private fun Meal.toSaved(): Map<String, Any?> = mapOf(
        "id" to id, "date" to date.toString(), "mealType" to type.key, "title" to title, "notes" to notes, "items" to items, "heroIds" to heroIds,
        "replacesSchool" to replacesSchool, "emoji" to emoji, "recipeId" to recipeId, "recipeUrl" to recipeUrl, "source" to source, "updatedAt" to updatedAt,
    )

    private fun settings(saved: Any?): MealSettings {
        val slug = (saved.at("schoolSlug") as? String)?.takeIf(SchoolMenus::isSlug)
        val usual = SchoolMenus.usual
        fun switch(key: String, usually: Boolean) = saved.at(key) as? Boolean ?: usually
        return MealSettings(
            showSchoolMenu = switch("showSchoolMenu", true), showAllSchoolItems = switch("showAllSchoolItems", false),
            schoolSlug = slug ?: usual.first,
            schoolName = text(saved.at("schoolName"), 80).ifEmpty { slug?.takeIf { it != usual.first } ?: usual.second },
            tomorrowLunchAlert = switch("tomorrowLunchAlert", true), updatedAt = stamp(saved.at("updatedAt")),
        )
    }

    private fun MealSettings.toSaved(): Map<String, Any?> = mapOf(
        "showSchoolMenu" to showSchoolMenu, "showAllSchoolItems" to showAllSchoolItems, "schoolSlug" to schoolSlug, "schoolName" to schoolName,
        "tomorrowLunchAlert" to tomorrowLunchAlert, "updatedAt" to updatedAt,
    )

    private fun Any?.at(key: String): Any? = (this as? Map<*, *>)?.get(key)
    private fun stamp(value: Any?): Long = (value as? Number)?.toLong()?.coerceAtLeast(0) ?: 0

    private val CONTROL = Regex("\\p{Cc}")
    internal val SPACES = Regex("[\\s\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]+")

    private fun text(value: Any?, most: Int): String =
        if (value is String) value.replace(CONTROL, " ").replace(SPACES, " ").trim(' ').take(most) else ""

    internal fun day(value: Any?): LocalDate? = try {
        (value as? String)?.takeIf { it.length == 10 }?.let(LocalDate::parse)
    } catch (_: DateTimeException) {
        null
    }
}

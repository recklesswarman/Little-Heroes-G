package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/** What stands beside the main dishes, in the web's order. */
enum class FoodGroup(val key: String) { Side("side"), Veggie("veggie"), Fruit("fruit"), Milk("milk"), Sauce("sauce"), Snack("snack") }

data class SchoolMeal(val main: List<String>, val extras: List<Pair<FoodGroup, String>>)
data class SchoolDay(val date: LocalDate, val breakfast: SchoolMeal?, val lunch: SchoolMeal?) {
    /** Holidays and weekends look the same in MealViewer. */
    val isNoSchool get() = breakfast == null && lunch == null
}
data class SchoolMenu(val school: String, val days: List<SchoolDay>)

/** School breakfast and lunch from MealViewer, a public site without a key. Port of shared/schoolMenu.js. */
object SchoolMenus {
    private const val MAX_MAIN = 12
    private const val MAX_EXTRAS = 30
    private val SLUG = Regex("[A-Za-z0-9][A-Za-z0-9-]{2,79}")
    private val LINK = Regex("mealviewer\\.com/school/([A-Za-z0-9-]+)", RegexOption.IGNORE_CASE)
    private val URL_DAY = DateTimeFormatter.ofPattern("MM-dd-yyyy", Locale.ROOT)

    /** The school of a family that didn't pick one: its slug and its name. */
    internal val usual by lazy {
        WebData.load("meal_school").jsonObject.let { it.getValue("slug").jsonPrimitive.content to it.getValue("name").jsonPrimitive.content }
    }
    private val address by lazy { WebData.load("meal_viewer").jsonPrimitive.content }

    fun isSlug(slug: String) = SLUG.matches(slug)

    /** A link to the school's menu, or its name there. Null when it is neither. */
    fun slugIn(typed: String): String? {
        val slug = LINK.find(typed)?.groupValues?.get(1) ?: typed.replace(MealRules.SPACES, "")
        return slug.takeIf(::isSlug)
    }

    fun address(slug: String, from: LocalDate, to: LocalDate): String {
        require(isSlug(slug)) { "Invalid school name" }
        return "$address/$slug/${URL_DAY.format(from)}/${URL_DAY.format(to)}/0"
    }

    /** MealViewer's own answer. */
    fun fromMealViewer(answer: JsonElement): SchoolMenu {
        val days = sortedMapOf<LocalDate, MutableMap<String, MutableMeal>>()
        for (schedule in answer.at("menuSchedules").list()) {
            val date = MealRules.day(schedule.at("dateInformation").at("dateFull").text()?.take(10)) ?: continue
            val day = days.getOrPut(date) { mutableMapOf() }
            for (block in schedule.at("menuBlocks").list()) {
                val meal = day.getOrPut(mealOf(block.at("blockName").text().orEmpty()) ?: continue) { MutableMeal() }
                for (line in block.at("cafeteriaLineList").at("data").list()) for (item in line.at("foodItemList").at("data").list()) {
                    meal.add(item.at("item_Name").text().orEmpty(), item.at("item_Type").text().orEmpty())
                }
            }
        }
        val school = answer.at("physicalLocation").at("name").text().orEmpty().trim().take(80)
        return SchoolMenu(school, days.map { (date, meals) -> SchoolDay(date, meals["breakfast"]?.done(), meals["lunch"]?.done()) })
    }

    /** The same menu as the web app's own server passes it on. */
    fun fromServer(answer: JsonElement): SchoolMenu {
        fun meal(saved: JsonElement?): SchoolMeal? {
            val main = saved.at("main").list().take(MAX_MAIN).map { cleanName(it.at("name").text().orEmpty()) }.filter { it.isNotEmpty() }
            val extras = saved.at("extras").list().take(MAX_EXTRAS).map { item ->
                (FoodGroup.entries.find { it.key == item.at("group").text() } ?: FoodGroup.Side) to cleanName(item.at("name").text().orEmpty())
            }.filter { it.second.isNotEmpty() }
            return if (main.isEmpty() && extras.isEmpty()) null else SchoolMeal(main, extras)
        }
        val days = answer.at("days").list().mapNotNull { day -> MealRules.day(day.at("date").text())?.let { SchoolDay(it, meal(day.at("breakfast")), meal(day.at("lunch"))) } }
        return SchoolMenu(answer.at("school").text().orEmpty().take(80), days.take(62))
    }

    private class MutableMeal {
        val main = mutableListOf<String>()
        val extras = mutableListOf<Pair<FoodGroup, String>>()

        fun add(rawName: String, kind: String) {
            val name = cleanName(rawName).ifEmpty { return }
            if ((main + extras.map { it.second }).any { it.lowercase(Locale.ROOT) == name.lowercase(Locale.ROOT) }) return
            val type = kind.trim().uppercase(Locale.ROOT)
            if (type == "ENTREES" || type == "BREAKFAST") {
                if (main.size < MAX_MAIN) main += name
            } else if (extras.size < MAX_EXTRAS) {
                extras += (GROUPS[type] ?: FoodGroup.Side) to name
            }
        }

        fun done() = if (main.isEmpty() && extras.isEmpty()) null else SchoolMeal(main.toList(), extras.sortedBy { it.first })
    }

    private val GROUPS = mapOf(
        "VEGETABLES" to FoodGroup.Veggie, "FRUIT" to FoodGroup.Fruit, "MILK" to FoodGroup.Milk, "SAUCE" to FoodGroup.Sauce, "SNACKS" to FoodGroup.Snack,
    )
    private val AFTER_SCHOOL = Regex("after\\s*school|supper|snack|dinner")

    private fun mealOf(block: String): String? {
        val name = block.lowercase(Locale.ROOT)
        return if (AFTER_SCHOOL.containsMatchIn(name)) null else listOf("breakfast", "lunch").find { it in name }
    }

    /** The kitchen's own codes, which mean nothing to a family. */
    private val CODES = listOf("\\bWPS\\s*\\d+\\b", "\\bUSDA\\s+Bean\\b", "\\(ED\\)", "\\bUSDA\\b", "\\bCACFP\\b").map { Regex(it, RegexOption.IGNORE_CASE) } +
        Regex("\\bIW\\b") + Regex("\\bSEC\\b", RegexOption.IGNORE_CASE) + Regex("\\bEle\\b") + Regex("\\bBulk\\b", RegexOption.IGNORE_CASE)
    private val GRAIN = Regex("^\\s*(WG|LF)\\s+", RegexOption.IGNORE_CASE)
    private val MUSTARD = Regex("\\bMustart\\b", RegexOption.IGNORE_CASE)
    private val WORD_START = Regex("(^|[\\s(/&-])([a-z])")

    /** "APPLES,RAW,WITH SKIN - WPS26" becomes "Apples", and "WG Trix Cereal" becomes "Trix Cereal". */
    internal fun cleanName(raw: String): String {
        var name = CODES.fold(raw.replace(Regex("\\p{Cc}"), " ")) { text, code -> text.replace(code, " ") }.substringBefore(',')
        name = name.replace(GRAIN, "").replace(MUSTARD, "Mustard").replace(Regex("\\s+-\\s*$"), "").replace(MealRules.SPACES, " ").trim()
        if (name == name.uppercase(Locale.ROOT) && Regex("[A-Z]{3}").containsMatchIn(name)) {
            name = name.lowercase(Locale.ROOT).replace(WORD_START) { it.groupValues[1] + it.groupValues[2].uppercase(Locale.ROOT) }
        }
        return name.take(60)
    }

    private fun JsonElement?.at(key: String): JsonElement? = (this as? JsonObject)?.get(key)
    private fun JsonElement?.list(): List<JsonElement> = (this as? JsonArray).orEmpty()
    private fun JsonElement?.text(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
}

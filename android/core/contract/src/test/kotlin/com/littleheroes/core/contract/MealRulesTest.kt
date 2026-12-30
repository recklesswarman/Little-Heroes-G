package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.LocalDate

class MealRulesTest {
    private fun JsonElement.plain(): Any? = when (this) {
        is JsonNull -> null
        is JsonObject -> mapValues { it.value.plain() }
        is JsonArray -> map { it.plain() }
        is JsonPrimitive -> if (isString) content else booleanOrNull ?: longOrNull ?: content.toDouble()
    }

    private fun json(value: Any?): JsonElement = when (value) {
        null -> JsonNull
        is Map<*, *> -> JsonObject(value.entries.associate { it.key as String to json(it.value) })
        is List<*> -> JsonArray(value.map(::json))
        is Boolean -> JsonPrimitive(value)
        is Number -> JsonPrimitive(value)
        else -> JsonPrimitive(value.toString())
    }

    private fun JsonElement.text() = jsonPrimitive.content
    private fun now(args: JsonArray) = Instant.ofEpochMilli(args.last().jsonObject.getValue("now").jsonPrimitive.content.toLong())

    @Test
    fun `the plan is cleaned and changed as on the web`() = assertMatchesWeb("meals") { fn, args ->
        val saved = args[0].plain()
        val now = now(args)
        json(
            when (fn) {
                // Removing nothing writes the cleaned plan.
                "normalizeMealPlan" -> MealRules.withoutMeal(saved, "", now)
                "upsertMealEntry" -> args[1].jsonObject.let { meal ->
                    fun text(key: String) = meal[key]?.text().orEmpty()
                    MealRules.withMeal(
                        saved,
                        Meal(text("id"), LocalDate.parse(text("date")), MealType.of(text("mealType"))!!, text("title"), text("notes"), replacesSchool = text("replacesSchool") == "true"),
                        now,
                    )
                }
                "removeMealEntry" -> MealRules.withoutMeal(saved, args[1].text(), now)
                else -> args[1].jsonObject.let { patch ->
                    fun switch(key: String, old: Boolean) = patch[key]?.jsonPrimitive?.booleanOrNull ?: old
                    MealRules.withSettings(saved, now) {
                        copy(
                            showSchoolMenu = switch("showSchoolMenu", showSchoolMenu), showAllSchoolItems = switch("showAllSchoolItems", showAllSchoolItems),
                            tomorrowLunchAlert = switch("tomorrowLunchAlert", tomorrowLunchAlert), schoolSlug = patch["schoolSlug"]?.text() ?: schoolSlug,
                        )
                    }
                }
            },
        )
    }

    @Test
    fun `a week shows the school's and the family's meals`() = assertMatchesWeb("meal_days") { _, (saved, answer, from) ->
        val plan = MealRules.read(saved.plain(), Instant.parse("2026-12-28T15:00:00Z"))
        json(
            MealRules.days(plan, SchoolMenus.fromMealViewer(answer), LocalDate.parse(from.text())).map { day ->
                mapOf(
                    "date" to day.date, "noSchool" to day.isNoSchool,
                    "meals" to day.meals.map { meal -> listOf(meal.type.key, meal.school?.let { it.main + it.extras.map { extra -> extra.second } }, meal.family.map { it.id }) },
                )
            },
        )
    }

    private fun SchoolMeal?.saved() = this?.let { meal ->
        mapOf("main" to meal.main, "extras" to meal.extras.map { mapOf("name" to it.second, "group" to it.first.key) })
    }

    private fun SchoolMenu.saved() = mapOf(
        "school" to school,
        "days" to days.map { mapOf("date" to it.date, "breakfast" to it.breakfast.saved(), "lunch" to it.lunch.saved(), "noSchool" to it.isNoSchool) },
    )

    @Test
    fun `school menus read as on the web`() = assertMatchesWeb("school_menus") { fn, args ->
        json(
            when (fn) {
                "parseMealViewer" -> SchoolMenus.fromMealViewer(args[0]).saved()
                "sanitizeSchoolMenu" -> SchoolMenus.fromServer(args[0]).saved()
                "schoolSlugFrom" -> SchoolMenus.slugIn(args[0].text())
                else -> SchoolMenus.address(args[0].text(), LocalDate.parse(args[1].text()), LocalDate.parse(args[2].text()))
            },
        )
    }

    /** As `weekStart` in src/services/schoolMenuService.js. */
    @Test
    fun `on a weekend the coming week counts`() {
        val weeks = listOf("2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28", "2027-01-03").map { MealRules.weekOf(LocalDate.parse(it)).toString() }
        assertEquals(listOf("2026-12-21", "2026-12-28", "2026-12-28", "2026-12-28", "2027-01-04"), weeks)
    }

    @Test
    fun `a new meal gets an ID like the web's`() {
        val id = MealRules.newId(LocalDate.parse("2026-12-28"), MealType.Dinner)
        assertTrue(id, Regex("2026-12-28-dinner-[0-9a-z]{6}").matches(id))
        assertEquals(36L * 36 * 36 * 36 * 36 * 36, 2_176_782_336)
    }
}

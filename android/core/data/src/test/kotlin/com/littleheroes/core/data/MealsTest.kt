package com.littleheroes.core.data

import com.littleheroes.core.contract.Meal
import com.littleheroes.core.contract.MealType
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.IOException
import java.time.LocalDate
import java.time.ZoneOffset
import kotlin.time.Duration.Companion.hours

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class MealsTest {
    private val today: LocalDate = START.atZone(ZoneOffset.UTC).toLocalDate()
    private val soup = Meal("soup", today, MealType.Dinner, "Soup")
    private val tacos = mapOf("id" to "tacos", "date" to "$today", "mealType" to "dinner", "title" to "Tacos", "updatedAt" to 5L)

    private fun TestScope.home(web: PublicWeb = PublicWeb { throw IOException("offline") }) = Setup(this, web = web).apply {
        documents.put(HOME, "stateSnapshot" to mapOf("mealPlan" to mapOf("entries" to mapOf("tacos" to tacos)), "other" to 1L))
    }

    private fun Setup.snapshot() = documents.saved.value.getValue(HOME)["stateSnapshot"].asFields().orEmpty()

    @Test
    fun `meals are kept where the web keeps them, and nothing else changes`() = runTest {
        val setup = home()
        val meals = setup.services.meals
        meals.addMeal(soup)
        runCurrent()
        // Trying again adds nothing.
        meals.addMeal(soup)
        runCurrent()
        assertEquals(listOf("Soup", "Tacos"), meals.plan.first().meals.map { it.title }.sorted())
        assertEquals(1L, setup.snapshot()["other"])
        meals.removeMeal("tacos")
        runCurrent()
        assertEquals(listOf("Soup"), meals.plan.first().meals.map { it.title })
        val entries = setup.snapshot()["mealPlan"].asFields()?.get("entries").asFields().orEmpty()
        assertEquals("others must hear that it is gone", true, entries["tacos"].asFields()?.get("deleted"))
        meals.changeSettings { copy(tomorrowLunchAlert = false) }
        runCurrent()
        assertEquals(false, meals.plan.first().settings.tomorrowLunchAlert)
        assertTrue("no PIN and no wallet", setup.server.actions().isEmpty())
    }

    @Test
    fun `a family without a plan can start one`() = runTest {
        val setup = Setup(this).apply { documents.put(HOME, "householdName" to "Test") }
        assertEquals(emptyList<Meal>(), setup.services.meals.plan.first().meals)
        setup.services.meals.addMeal(soup)
        runCurrent()
        assertEquals(listOf("Soup"), setup.services.meals.plan.first().meals.map { it.title })
    }

    private val answer = """{"physicalLocation":{"name":"Maple"},"menuSchedules":[{"dateInformation":{"dateFull":"2026-12-28T00:00:00"},"menuBlocks":[{"blockName":"Lunch",
        "cafeteriaLineList":{"data":[{"foodItemList":{"data":[{"item_Name":"Pizza","item_Type":"ENTREES"}]}}]}}]}]}"""
    private val monday = LocalDate.parse("2026-12-28")

    @Test
    fun `the school's menu is asked once in three hours`() = runTest {
        val asked = mutableListOf<String>()
        var isUp = true
        val meals = home { address ->
            asked += address
            if (isUp) WebAnswer(200, answer) else throw IOException("offline")
        }.services.meals
        assertEquals(listOf("Pizza"), meals.schoolMenu("Maple", monday)?.days?.single()?.lunch?.main)
        meals.schoolMenu("Maple", monday)
        assertEquals(listOf("https://api.mealviewer.com/api/v4/school/Maple/12-28-2026/01-03-2027/0"), asked)
        meals.schoolMenu("Maple", monday, isFresh = true)
        assertEquals(2, asked.size)
        isUp = false
        advanceTimeBy(4.hours)
        assertEquals("the last one is better than none", "Maple", meals.schoolMenu("Maple", monday)?.school)
        assertEquals(4, asked.size)
    }

    @Test
    fun `the family's own server helps out`() = runTest {
        val meals = home { address ->
            if ("mealviewer" in address) WebAnswer(200, "<html>") else WebAnswer(200, """{"school":"Maple","days":[{"date":"2026-12-28","lunch":{"main":[{"name":"Pasta"}]}}]}""")
        }.services.meals
        assertEquals(listOf("Pasta"), meals.schoolMenu("Maple", monday)?.days?.single()?.lunch?.main)
        assertNull(home().services.meals.schoolMenu("Maple", monday))
        assertNull(meals.schoolMenu("../else", monday))
    }
}

package com.littleheroes.core.data

import com.google.firebase.functions.FirebaseFunctionsException.Code
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalTime

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class HouseholdWeeklyItemsTest {
    private val week = LocalDate.of(2026, 12, 26)
    private val config = "$HOME/ledger_config/weekly_items"
    private val blaster = mapOf(
        "part" to "weapon", "status" to "waiting", "name" to "Moon Foam Blaster", "desc" to "Shoots soft moon foam.", "price" to 140L, "form" to null,
        "bonus" to mapOf("type" to "damage_boost", "amount" to 10L, "label" to "+10% Sugar Bug Damage"), "remakesLeft" to 3L, "picture" to "data:image/webp;base64,AAAA",
    )
    private val item = WeeklyItem(ShopPart.Weapon, ItemAnswer.Waiting, "Moon Foam Blaster", "Shoots soft moon foam.", 140, ItemBonus(ItemHelp.Battle, 10), 3, "data:image/webp;base64,AAAA")

    @Test
    fun `it is off with the usual times until a parent turns it on`() = runTest {
        val family = Setup(this)
        assertEquals(WeeklyOverview(), family.services.weeklyItems.overview.first())
        assertFalse(WeeklySettings().on)
        family.documents.put(
            config, "weeklyItemsOn" to true, "askAt" to mapOf("day" to 0L, "minute" to 510L), "makeAt" to mapOf("day" to 9L), "parts" to listOf("loot", "weapon", "music"), "maxPrice" to 5L,
        )
        runCurrent()
        assertEquals(
            WeeklySettings(on = true, askAt = WeekTime(DayOfWeek.SUNDAY, LocalTime.of(8, 30)), parts = setOf(ShopPart.Weapon, ShopPart.Loot)),
            family.services.weeklyItems.overview.first().settings,
        )
    }

    @Test
    fun `only an open question and items to check are for the inbox`() = runTest {
        val family = Setup(this)
        fun week(stage: String, waiting: Long = 0) = mapOf("stage" to stage, "waiting" to waiting, "trying" to 2L, "leftOut" to 1L)
        family.documents.put(
            config, "weeklyItemsOn" to true,
            "weeks" to mapOf("2026-12-26" to week("ready", 8), "2026-12-19" to week("ready"), "2027-01-02" to week("ask"), "2027-01-09" to week("set"), "soon" to week("ask"), "2027-01-16" to week("?")),
        )
        val overview = family.services.weeklyItems.overview.first()
        assertEquals(4, overview.series.size)
        assertEquals(listOf(SeriesGlance(week, SeriesStage.Ready, 8, 2, 1), SeriesGlance(LocalDate.of(2027, 1, 2), SeriesStage.Ask, 0, 2, 1)), overview.forInbox)
        // Turning it off takes the question away, and leaves what is made.
        assertEquals(listOf(8), overview.copy(settings = WeeklySettings()).forInbox.map { it.waiting })
    }

    @Test
    fun `the times need an hour to four days between them`() {
        fun fits(day: DayOfWeek, hour: Int) = WeeklySettings(makeAt = WeekTime(day, LocalTime.of(hour, 30))).timesFit
        assertTrue(WeeklySettings().timesFit)
        assertTrue(fits(DayOfWeek.SATURDAY, 22))
        assertFalse(fits(DayOfWeek.SATURDAY, 21))
        assertFalse(fits(DayOfWeek.SATURDAY, 20))
        assertTrue(fits(DayOfWeek.WEDNESDAY, 21))
        assertFalse(fits(DayOfWeek.WEDNESDAY, 22))
    }

    @Test
    fun `only what changed is saved, after the PIN`() = runTest {
        val family = Setup(this).unlocked()
        val before = WeeklySettings()
        family.services.weeklyItems.save(before, before.copy(on = true, makeAt = WeekTime(DayOfWeek.SUNDAY, LocalTime.of(18, 0)), parts = setOf(ShopPart.Loot, ShopPart.Weapon)))
        assertEquals(
            mapOf("on" to true, "makeAt" to mapOf("day" to 0, "minute" to 1080), "parts" to listOf("weapon", "loot"), "deviceId" to "dev_this"),
            family.server.last("saveWeeklyItems").args,
        )
        family.services.weeklyItems.setTheme(week, "Space")
        assertEquals(mapOf("week" to "2026-12-26", "theme" to "Space", "deviceId" to "dev_this"), family.server.last("setWeeklyTheme").args)
        family.services.weeklyItems.setTheme(week, null)
        assertEquals(mapOf("week" to "2026-12-26", "surprise" to true, "deviceId" to "dev_this"), family.server.last("setWeeklyTheme").args)
    }

    @Test
    fun `a parent sees, changes and answers the items`() = runTest {
        val family = Setup(this).unlocked { call ->
            when (call.action) {
                "getWeeklySeries" -> mapOf("theme" to "Space", "isSurprise" to true, "trying" to 1L, "leftOut" to 2L, "items" to listOf(blaster, mapOf("part" to "music"), blaster + ("part" to "loot") + ("bonus" to null) + ("picture" to "https://example.com/a.png")))
                "answerWeeklyItems" -> mapOf("answers" to mapOf("weapon" to "denied"))
                else -> mapOf("item" to blaster + ("price" to 150L) - "picture")
            }
        }
        val series = family.services.weeklyItems.series(week)
        assertEquals(ItemSeries(week, "Space", true, 1, 2, listOf(item, item.copy(part = ShopPart.Loot, bonus = null, picture = null))), series)

        val changed = family.services.weeklyItems.change(week, item, item.name, item.story, 150)
        assertEquals(150, changed.price)
        assertNull(changed.picture)
        assertEquals(mapOf("week" to "2026-12-26", "part" to "weapon", "price" to 150, "deviceId" to "dev_this"), family.server.last("changeWeeklyItem").args)

        family.services.weeklyItems.makeAgain(week, item)
        assertEquals("weapon", family.server.last("remakeWeeklyItem").args["part"])
        // Another parent was first, and that answer counts.
        assertEquals(mapOf(ShopPart.Weapon to ItemAnswer.Denied), family.services.weeklyItems.answer(week, listOf(item), approve = true))
        assertEquals(true, family.server.last("answerWeeklyItems").args["approve"])
    }

    @Test
    fun `the reason of a picture that didn't work out is one to show`() = runTest {
        val family = Setup(this).unlocked { throw refusal(Code.FAILED_PRECONDITION, "The new picture didn't work out. The old one is still there.") }
        try {
            family.services.weeklyItems.makeAgain(week, item)
            error("It worked")
        } catch (e: HeroException) {
            assertEquals(Reason.Refused to "The new picture didn't work out. The old one is still there.", e.reason to e.serverMessage)
        }
    }
}

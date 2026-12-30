package com.littleheroes.core.data

import com.google.firebase.functions.FirebaseFunctionsException.Code
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class KidHqTest {
    private val hero = "$HOME/heroes/hero_1"

    private fun Setup.family(vararg profile: Pair<String, Any?>) = apply {
        documents.put(HOME, "digitalGear" to null)
        documents.put(hero, "id" to "hero_1", "name" to "Juniper", "activePetId" to "1", *profile)
        documents.put("$HOME/wallets/hero_1", "heroLevel" to 2L, "balances" to mapOf("HABIT_TOKENS" to 85L))
        for ((id, cost) in listOf("starship_sleep_pod" to 80L, "superhero_signal_beacon" to 190L, "classic_bunk_bed" to 70L)) {
            documents.put("$HOME/catalog/hq_furniture:$id", "kind" to "hq_furniture", "itemId" to id, "costCoins" to cost)
        }
    }

    private suspend fun Setup.hq() = services.kidHq.hq("hero_1").first()
    private suspend fun Setup.item(id: String) = hq().furniture.single { it.id == id }
    private val Setup.saved get() = documents.saved.value.getValue(hero)["hq"].asFields()!!

    @Test
    fun `a new kid has a furnished room and one trophy`() = runTest {
        val hq = Setup(this).family().hq()
        assertEquals("dino_treehouse", hq.roomId)
        assertEquals(5, hq.rooms.size)
        assertTrue(HqSpot.entries.all { hq.placed(it) != null })
        assertEquals(listOf("rookie_hero_crest"), hq.trophies.map { it.id })
        assertEquals(listOf("rookie_hero_crest", null, null, null), hq.shelf)
        assertEquals(14, hq.villains.size)
        assertTrue(hq.villains.all { it.timesCleaned == 0 && it.picture.startsWith(WEB_ORIGIN) })
        assertEquals("Sugar Bandit King", hq.villains.first().name)
        assertEquals(listOf("enamel_guardian"), hq.badges.filter { it.isEarned }.map { it.id })
        assertEquals(4, hq.treasures.size)
        assertTrue("kenney pictures are the web's own", hq.furniture.single { it.id == "classic_bunk_bed" }.picture!!.endsWith("/seed/models/kenney/furniture/bedBunk.webp"))
    }

    @Test
    fun `every goal of the web is known`() = runTest {
        val goals = Setup(this).family().hq().furniture.filter { it.goal != null }
        assertEquals(20, goals.size)
        assertEquals(HqGoal.entries.toSet(), goals.mapTo(mutableSetOf()) { it.goal })
        val pod = goals.single { it.id == "starship_sleep_pod" }
        assertEquals(HqGoal.BrushingDays to 3, pod.goal to pod.goalCount)
    }

    @Test
    fun `cleaning up villains wins trophies, and the Cavity Knight the spotlight`() = runTest {
        val setup = Setup(this).family(
            "cleanseAlbum" to mapOf("cavity_knight" to mapOf("cleansedCount" to 2L, "bestSpeedScrubMs" to 9_432L)),
            "brushStreakData" to mapOf("count" to 4L),
        )
        val hq = setup.hq()
        val knight = hq.villains.single { it.id == "cavity_knight" }
        assertEquals(listOf("Enamel Paladin", 2, 94L), listOf(knight.name, knight.timesCleaned, knight.bestTenths))
        assertEquals(setOf("rookie_hero_crest", "trophy_cavity_knight", "trophy_habit_flame"), hq.trophies.mapTo(mutableSetOf()) { it.id })
        assertTrue(setup.item("superhero_signal_beacon").isWon)
        assertTrue(setup.item("starship_sleep_pod").isWon)

        setup.services.kidHq.take("hero_1", setup.item("superhero_signal_beacon"))
        val args = setup.server.last("grantItem").args
        assertEquals("hq_milestone", args["reason"])
        assertEquals("hq_milestone_hero_1_superhero_signal_beacon", args["uniqueSuffix"])
        assertEquals("superhero_signal_beacon", setup.saved["placedFurniture"].asFields()!!["decor"])
    }

    @Test
    fun `only this kid's quests and dances count`() = runTest {
        val setup = Setup(this).family()
        fun done(id: String, kid: String, task: String) =
            setup.documents.put("$HOME/task_logs/$id", "heroId" to kid, "taskId" to task, "completedAt" to "2026-12-25T10:00:00Z$id")
        done("a", "hero_1", "make_bed")
        done("b", "hero_1", "trex_run")
        done("c", "hero_2", "make_bed")
        val hq = setup.hq()
        assertEquals(2, hq.questsDone)
        assertEquals(1, hq.trophies.single { it.id == "trophy_dance_star" }.count)
    }

    @Test
    fun `buying pays once and puts it in the room`() = runTest {
        val setup = Setup(this).family()
        val bed = setup.item("classic_bunk_bed")
        assertEquals(70L, bed.costCoins)
        setup.services.kidHq.buy("hero_1", bed, "try-1")
        assertEquals("try-1", setup.server.last("purchase").args["clientUuid"])
        assertFalse("not before the server says so", setup.item("classic_bunk_bed").isPlaced)
        setup.documents.put("$HOME/inventory/hero_1__classic_bunk_bed", "ownerId" to "hero_1", "itemId" to "classic_bunk_bed", "kind" to "hq_furniture", "qty" to 1L)
        assertTrue(setup.item("classic_bunk_bed").isPlaced)
        assertFalse(setup.item("dino_leaf_canopy").isPlaced)

        setup.server.answer = { throw refusal(Code.FAILED_PRECONDITION, "Not enough Habit Tokens") }
        assertEquals(Reason.Refused, reasonOf { setup.services.kidHq.buy("hero_1", setup.item("starship_sleep_pod"), "try-2") })
        assertTrue(setup.item("classic_bunk_bed").isPlaced)
    }

    @Test
    fun `a trophy stands in one place, and other settings stay`() = runTest {
        val setup = Setup(this).family()
        setup.services.kidHq.setNight("hero_1", true)
        setup.services.kidHq.moveTo("hero_1", setup.hq().rooms.last())
        setup.services.kidHq.show("hero_1", "rookie_hero_crest", 2)
        val hq = setup.hq()
        assertEquals(listOf(null, null, "rookie_hero_crest", null), hq.shelf)
        assertTrue(hq.isNight)
        assertEquals("superhero_neon", hq.roomId)
    }

    @Test
    fun `a badge from the shop stands on the shelf`() = runTest {
        val setup = Setup(this).family()
        for (id in listOf("mint_knight_badge", "star_trophy", "goggles_aviator")) {
            setup.documents.put("$HOME/catalog/digital_gear:$id", "kind" to "digital_gear", "itemId" to id, "costCoins" to 10L)
        }
        assertEquals(emptyList<Trophy>(), setup.hq().collection)
        for (id in listOf("mint_knight_badge", "goggles_aviator")) {
            setup.documents.put("$HOME/inventory/hero_1__$id", "ownerId" to "hero_1", "itemId" to id, "kind" to "digital_gear", "qty" to 1L)
        }
        val badge = setup.hq().collection.single()
        assertEquals("mint_knight_badge", badge.id)
        assertTrue(badge.title!!.isNotEmpty() && badge.picture.isNotEmpty())
        setup.services.kidHq.show("hero_1", badge.id, 1)
        setup.services.kidHq.show("hero_1", "star_trophy", 2)
        assertEquals("only what the kid has", listOf("rookie_hero_crest", "mint_knight_badge", null, null), setup.hq().shelf)
    }

    @Test
    fun `resting pays until the day's limit`() = runTest {
        val setup = Setup(this).family()
        val bed = setup.hq().placed(HqSpot.Bed)!!
        assertEquals(17L, bed.restXp)
        assertTrue(setup.services.kidHq.rest("hero_1", "1", bed, "try-1"))
        val args = setup.server.last("recordActivity").args
        assertEquals(listOf("bonus_xp", 17), listOf(args["activityType"], args["requestedXp"]))
        setup.server.answer = { mapOf("alreadyDone" to true, "alreadyPaidToday" to true) }
        assertFalse(setup.services.kidHq.rest("hero_1", "1", bed, "try-2"))
        assertNull(setup.documents.saved.value.getValue(hero)["coins"])
    }
}

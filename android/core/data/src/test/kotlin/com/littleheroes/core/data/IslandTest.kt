package com.littleheroes.core.data

import com.google.firebase.functions.FirebaseFunctionsException.Code
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** START is December 25, so it is winter. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class IslandTest {
    private val hero = "$HOME/heroes/hero_1"

    private fun family(vararg profile: Pair<String, Any?>) = FakeDocuments().apply {
        put(
            HOME, "worldAdventureMap" to mapOf(
                "parentHiddenChests" to listOf(
                    mapOf("id" to "chest_a", "title" to "Movie box", "rewardCoins" to 100L, "requiredStreak" to 3L, "unlocked" to true, "coordinates" to mapOf("x" to -8L, "z" to -14.5)),
                    mapOf("id" to "chest_otis", "title" to "Otis only", "targetChildProfile" to "hero_2"),
                ),
                "customLandmarks" to listOf(mapOf("id" to "cabin", "name" to "Pancake Cabin", "type" to "hearth_cabin", "voiceLine" to "Come in!", "rewardCoins" to 35L)),
            ),
        )
        put(hero, "id" to "hero_1", "name" to "Juniper", "activePetId" to "1", *profile)
        put("$HOME/wallets/hero_1", "balances" to mapOf("HABIT_TOKENS" to 5L))
        put("$HOME/ledger_config/household", "timeZone" to "America/New_York")
        put("$HOME/reward_rules/world_chest", "activityType" to "world_chest", "tokens" to 50L, "sparks" to 50L, "points" to 25L, "active" to true)
        put("$HOME/reward_rules/world_secret:shrine_orchard", "activityType" to "world_secret", "activityId" to "shrine_orchard", "tokens" to 40L, "sparks" to 10L, "points" to 20L)
        put("$HOME/reward_rules/world_secret", "activityType" to "world_secret", "tokens" to 35L, "sparks" to 15L, "points" to 18L, "active" to false)
    }

    private fun TestScope.plays(documents: FakeDocuments, server: FakeServer = FakeServer()) =
        Setup(this, documents, server, FakeDevice().apply { kidId = "hero_1" }).apply {
            services.kid
            runCurrent()
        }

    private suspend fun Setup.island() = services.kid.island.island.first()
    private suspend fun Setup.place(id: String) = island().places.first { it.id == id }
    private fun FakeDocuments.progress() = saved.value.getValue(hero)["worldMapProgress"].asFields().orEmpty()

    @Test
    fun `shows this season's secrets and what is for this kid, at the server's prices`() = runTest {
        val setup = plays(family("worldMapProgress" to mapOf("discoveredSecrets" to listOf("shrine_anvil"))))
        val island = setup.island()
        assertEquals(Season.Winter, island.season)
        val secrets = island.places.filter { it.kind == PlaceKind.Secret }
        assertEquals(13, secrets.size)
        assertTrue("shrine_frozen_aurora" in secrets.map { it.id })
        assertEquals(listOf("shrine_anvil"), secrets.filter { it.isFound }.map { it.id })
        assertEquals(listOf("chest_a", "cabin"), island.places.drop(13).map { it.id })

        val orchard = setup.place("shrine_orchard")
        assertEquals(listOf(40L, 10L, 20L), listOf(orchard.coins, orchard.sparks, orchard.goldPoints))
        // Its rule is off, so the web's own numbers.
        assertEquals(listOf(45L, 20L, 23L), setup.place("shrine_waterfall").let { listOf(it.coins, it.sparks, it.goldPoints) })
        val chest = setup.place("chest_a")
        assertEquals(listOf(50L, 50L, 25L), listOf(chest.coins, chest.sparks, chest.goldPoints))
        assertEquals(listOf(-8f, -14.5f), listOf(chest.east, chest.north))
        assertEquals(3, chest.daysNeeded)
        assertFalse(chest.isFound)
        assertEquals("hearth_cabin", setup.place("cabin").look)
    }

    /** What `upsertRewardRules` saves for a parent: everything but the item's own ID. */
    @Test
    fun `a chest shows the amount its parent chose, and only that chest`() = runTest {
        val documents = family()
        documents.put(
            "$HOME/reward_rules/world_chest:chest_b", "ruleId" to "world_chest:chest_b", "activityType" to "world_chest", "tokens" to 120L, "xp" to 0L,
            "sparks" to 40L, "petXp" to 0L, "points" to 60L, "dailyCap" to 10L, "maxBuffPercent" to 50L, "approvalGated" to true, "active" to true, "source" to "parent",
        )
        val chests = listOf("chest_a", "chest_b").map { mapOf("id" to it, "title" to it, "rewardCoins" to 500L) }
        documents.put(HOME, "worldAdventureMap" to mapOf("parentHiddenChests" to chests))
        val setup = plays(documents)
        assertEquals(listOf(50L, 50L, 25L), setup.place("chest_a").let { listOf(it.coins, it.sparks, it.goldPoints) })
        assertEquals(listOf(120L, 40L, 60L), setup.place("chest_b").let { listOf(it.coins, it.sparks, it.goldPoints) })
    }

    @Test
    fun `finding pays once and stays found`() = runTest {
        val server = FakeServer().apply { answer = { mapOf("txnDoc" to mapOf("delta" to mapOf("HABIT_TOKENS" to 40L, "PET_SPARKS" to 10L))) } }
        val documents = family("worldMapProgress" to mapOf("discoveredSecrets" to listOf("shrine_anvil")))
        val setup = plays(documents, server)
        assertEquals(Recorded.Saved(coins = 40, sparks = 10), setup.services.kid.island.find(setup.place("shrine_orchard")))
        runCurrent()
        val args = server.last("recordActivity").args
        assertEquals(
            listOf("world_secret", "shrine_orchard", "shrine_orchard", "2026-12-25", "hero_1", "1"),
            listOf("activityType", "activityId", "taskId", "cycleId", "heroId", "petId").map { args[it] },
        )
        assertTrue(setup.place("shrine_orchard").isFound)
        assertEquals(listOf("shrine_anvil", "shrine_orchard"), documents.progress()["discoveredSecrets"])
        val log = documents.saved.value.entries.single { "/task_logs/" in it.key }.value
        assertEquals(listOf<Any?>("World Map Secrets", 40L, 20L), listOf(log["zone"], log["coinsAwarded"], log["pointsAwarded"]))
    }

    @Test
    fun `a refused find stays hidden`() = runTest {
        val server = FakeServer().apply { answer = { if (it.action == "recordActivity") throw refusal(Code.FAILED_PRECONDITION, "daily cap reached for world_secret (20/day)") else null } }
        val setup = plays(family(), server)
        val error = runCatching { setup.services.kid.island.find(setup.place("shrine_orchard")) }.exceptionOrNull()
        assertTrue(error is HeroException)
        runCurrent()
        assertFalse(setup.place("shrine_orchard").isFound)
    }

    @Test
    fun `without a connection a find waits on the tablet and is found all the same`() = runTest {
        val server = FakeServer().apply { answer = { throw refusal(Code.UNAVAILABLE, "UNAVAILABLE") } }
        val setup = plays(family(), server)
        assertEquals(Recorded.Waiting, setup.services.kid.island.find(setup.place("cabin")))
        runCurrent()
        assertTrue(setup.place("cabin").isFound)
    }

    @Test
    fun `what the household had found before kids had their own list still counts`() = runTest {
        val documents = family()
        val setup = plays(documents)
        assertTrue(setup.place("chest_a").isFound)
        setup.services.kid.island.find(setup.place("shrine_orchard"))
        runCurrent()
        assertEquals(mapOf("discoveredSecrets" to listOf("shrine_orchard"), "unlockedChestIds" to listOf("chest_a")), documents.progress())
        assertTrue(setup.place("chest_a").isFound)
    }

    @Test
    fun `toys count, and only apples pay, up to the day's limit`() = runTest {
        val server = FakeServer()
        val documents = family()
        val setup = plays(documents, server)
        val island = setup.services.kid.island
        IslandToy.entries.forEach(island::play)
        island.play(IslandToy.Tree)
        runCurrent()
        assertEquals(mapOf(IslandToy.Tree to 2L, IslandToy.Falls to 1L, IslandToy.Chimes to 1L), setup.island().toys)
        val calls = server.calls.filter { it.action == "recordActivity" }
        assertEquals(listOf("toy_box" to "apple", "toy_box" to "apple"), calls.map { it.args["activityType"] to it.args["activityId"] })
        assertEquals(2, calls.map { it.args["cycleId"] }.toSet().size)

        documents.put("$HOME/wallets/hero_1", "balances" to emptyMap<String, Any>(), "activityCounts" to mapOf("toy_box" to mapOf("day" to "2026-12-25", "count" to 30L)))
        runCurrent()
        island.play(IslandToy.Tree)
        runCurrent()
        assertEquals(2, server.calls.count { it.action == "recordActivity" })
        assertEquals(3L, setup.island().toys[IslandToy.Tree])
    }

    @Test
    fun `the kid picks the season, and chests go by the web's streak`() = runTest {
        val setup = plays(family("streak" to 2L, "brushStreakData" to mapOf("count" to 4L)))
        assertEquals(2, setup.island().days)
        setup.services.kid.island.changeSeason(Season.Winter.next)
        runCurrent()
        val island = setup.island()
        assertEquals(Season.Spring, island.season)
        assertTrue(island.places.any { it.id == "shrine_blossom_ring" } && island.places.none { it.id == "shrine_frozen_aurora" })
    }
}

package com.littleheroes.core.data

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class StudioTest {
    private val saber = mapOf("id" to "saber", "name" to "Star Saber", "deliveryMethod" to "hero_shop", "costCoins" to 90L, "targetChildProfile" to "all", "createdAt" to "2026-12-20T10:00:00Z")
    private val visor = mapOf("id" to "visor", "name" to "Visor", "deliveryMethod" to "instant_gift", "targetChildProfile" to "hero_1", "createdAt" to "2026-12-21T10:00:00Z")
    private val king = mapOf("id" to "king", "name" to "Plaque King", "rewardCoins" to 65L)
    private fun crate(item: Fields, vararg opened: String) = mapOf("id" to "crate_1", "item" to item, "targetChildProfile" to "all", "openedByHeroIds" to opened.toList())

    private suspend fun TestScope.home(vararg crates: Fields) = Setup(this).apply {
        documents.put(
            HOME,
            "digitalGear" to listOf(saber, visor, mapOf("id" to "built_in")),
            "stateSnapshot" to mapOf(
                "parentCustomWeapons" to listOf(saber, mapOf("id" to "old", "name" to "Old", "deliveryMethod" to "taken_back")),
                "parentCustomGear" to listOf(visor), "parentCustomBosses" to listOf(king), "pendingGiftCrates" to crates.toList(), "other" to 1L,
            ),
        )
        unlocked()
    }

    private fun Setup.owns(kid: String, item: String) = documents.put("$HOME/inventory/${kid}__$item", "ownerId" to kid, "itemId" to item, "qty" to 1L)
    private fun Setup.snapshot() = documents.saved.value.getValue(HOME)["stateSnapshot"].asFields().orEmpty()
    private fun Setup.list(name: String) = (snapshot()[name] as List<*>).map { it.asFields().orEmpty() }
    private fun Setup.gear() = (documents.saved.value.getValue(HOME)["digitalGear"] as List<*>).map { it.asFields().orEmpty() }
    private suspend fun Setup.thing(id: String) = services.studio.things.first().first { it.id == id }

    @Test
    fun `shows what parents made, newest first`() = runTest {
        val things = home().services.studio.things.first()
        assertEquals(listOf("visor", "saber", "king"), things.map { it.id })
        assertEquals(listOf(StudioWay.Gift, StudioWay.Shop, null), things.map { it.way })
        assertEquals(listOf("hero_1", null, null), things.map { it.heroId })
        assertEquals(listOf(90L, 65L), things.drop(1).map { it.coins })
    }

    @Test
    fun `what nobody has is gone`() = runTest {
        val setup = home()
        setup.services.studio.takeBack(setup.thing("saber"))
        runCurrent()
        val sale = setup.server.last("upsertCatalog").args
        assertEquals(listOf("digital_gear", "saber", false), listOf(sale["kind"], sale["itemId"], sale["active"]))
        assertEquals(listOf("old"), setup.list("parentCustomWeapons").map { it["id"] })
        assertEquals(listOf("visor", "built_in"), setup.gear().map { it["id"] })
        assertEquals(listOf("saber"), setup.documents.saved.value.getValue(HOME)["deletedCustomItemIds"])
        assertEquals(1L, setup.snapshot()["other"])
        assertEquals(listOf("visor", "king"), setup.services.studio.things.first().map { it.id })
    }

    @Test
    fun `kids keep what they have`() = runTest {
        val setup = home()
        setup.owns("hero_1", "saber")
        setup.services.studio.takeBack(setup.thing("saber"))
        runCurrent()
        assertTrue("revokeItem" !in setup.server.actions())
        assertEquals("taken_back", setup.list("parentCustomWeapons").first()["deliveryMethod"])
        assertEquals("taken_back", setup.gear().first()["deliveryMethod"])
        assertEquals(listOf("visor", "king"), setup.services.studio.things.first().map { it.id })
    }

    @Test
    fun `a gift goes back only while it is wrapped`() = runTest {
        val setup = home(crate(visor, "hero_2"))
        setup.owns("hero_1", "visor")
        setup.owns("hero_2", "visor")
        setup.services.studio.takeBack(setup.thing("visor"))
        assertEquals(listOf("hero_1"), setup.server.calls.filter { it.action == "revokeItem" }.map { it.args["heroId"] })
        assertTrue(setup.list("pendingGiftCrates").isEmpty())
        assertEquals("the other kid unwrapped it", "taken_back", setup.list("parentCustomGear").single()["deliveryMethod"])
    }

    @Test
    fun `a villain has nothing to sell`() = runTest {
        val setup = home()
        setup.services.studio.takeBack(setup.thing("king"))
        assertTrue("upsertCatalog" !in setup.server.actions())
        assertTrue(setup.list("parentCustomBosses").isEmpty())
    }

    private val blade = NewThing(
        "parent_weapon_1", StudioKind.Weapon, " Comet  Blade ", "It shines.", "Zap! Ready for a super-fast adventure!", "", "/assets/x.webp", StudioWay.Shop, coins = 120, heroId = null,
    )

    private suspend fun Setup.reasonFor(thing: NewThing) = try {
        services.studio.give(thing)
        null
    } catch (e: HeroException) {
        e.reason
    }

    @Test
    fun `something for the shop is sold at the parent's price`() = runTest {
        val setup = home()
        setup.services.studio.give(blade.copy(heroId = "hero_1"))
        // Trying again changes nothing.
        setup.services.studio.give(blade.copy(heroId = "hero_1"))
        val sale = setup.server.last("upsertCatalog").args
        assertEquals(listOf("digital_gear", "parent_weapon_1", " Comet  Blade ", 120, listOf("hero_1")), listOf("kind", "itemId", "title", "costCoins", "heroIds").map { sale[it] })
        assertTrue("grantItem" !in setup.server.actions())
        val saved = setup.list("parentCustomWeapons").single { it["id"] == "parent_weapon_1" }
        assertEquals(listOf("Comet Blade", "hero_shop", 120L, "Weapons", "hero_1", "Mom & Dad"), listOf("name", "deliveryMethod", "costCoins", "category", "targetChildProfile", "craftedBy").map { saved[it] })
        assertEquals(1, setup.gear().count { it["id"] == "parent_weapon_1" })
        assertTrue(setup.list("pendingGiftCrates").isEmpty())
    }

    @Test
    fun `a gift is given at once and waits in a box`() = runTest {
        val setup = home()
        val bed = blade.copy(id = "bed", kind = StudioKind.Furniture, way = StudioWay.Gift, heroId = "hero_2", hqPlace = HqPlace.PetLounge)
        setup.services.studio.give(bed)
        val grant = setup.server.last("grantItem").args
        assertEquals(listOf("hero_2", "hq_furniture", "bed", "parent_gift", "gift_hero_2_bed"), listOf("heroId", "kind", "itemId", "reason", "uniqueSuffix").map { grant[it] })
        assertTrue("a gift is not for sale", "upsertCatalog" !in setup.server.actions())
        val box = setup.list("pendingGiftCrates").single()
        assertEquals(listOf("hero_2", "furniture", emptyList<Any>()), listOf("targetChildProfile", "category", "openedByHeroIds").map { box[it] })
        assertTrue("furniture isn't in the shop's list", setup.gear().none { it["id"] == "bed" })
        assertEquals("petLounge", setup.list("parentCustomFurniture").single()["slot"])
    }

    @Test
    fun `words that kids shouldn't see stay out`() = runTest {
        val setup = home()
        setup.documents.saved.value.getValue(HOME).let { setup.documents.put(HOME, *(it + ("parentSettings" to mapOf("restrictedTopics" to listOf("Spiders")))).toList().toTypedArray()) }
        runCurrent()
        assertEquals(listOf("spiders"), setup.services.studio.blockedTopics.first())
        val bad = listOf(
            blade.copy(name = "Monster Blade"), blade.copy(story = "Full of spiders."), blade.copy(voice = "Zap"), blade.copy(coins = 0),
            blade.copy(way = StudioWay.Goal), blade.copy(kind = StudioKind.Toy),
        )
        assertEquals(bad.map { Reason.Refused }, bad.map { setup.reasonFor(it) })
        assertTrue(setup.server.actions().none { it == "upsertCatalog" || it == "grantItem" })
    }
}

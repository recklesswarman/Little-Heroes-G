package com.littleheroes.core.data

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

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class GiftsTest {
    private val visor = mapOf(
        "id" to "visor", "name" to "Star Visor", "desc" to "It shines.", "category" to "Pet Gear", "socket" to "head", "targetPetSocket" to "head",
        "petVoiceLine" to "Wow, look at me!", "craftedBy" to "Mom", "deliveryMethod" to "instant_gift", "targetChildProfile" to "all",
    )
    private val bed = mapOf("id" to "bed", "name" to "Moon Bed", "slot" to "bed", "targetChildProfile" to "hero_1", "deliveryMethod" to "instant_gift")

    private fun crate(item: Fields, vararg more: Pair<String, Any?>) =
        mapOf("id" to "crate_${item["id"]}", "item" to item, "category" to if (item === bed) "furniture" else "gear", "targetChildProfile" to item["targetChildProfile"], "openedByHeroIds" to emptyList<String>(), *more)

    private fun TestScope.home(vararg crates: Fields) = Setup(this).apply {
        documents.put(
            HOME, "digitalGear" to listOf(visor),
            "stateSnapshot" to mapOf("pendingGiftCrates" to crates.toList(), "parentCustomGear" to listOf(visor), "parentCustomFurniture" to listOf(bed), "other" to 1L),
        )
        for (kid in listOf("hero_1", "hero_2")) {
            documents.put("$HOME/heroes/$kid", "id" to kid, "name" to kid, "activePetId" to "1")
            documents.put("$HOME/wallets/$kid", "TOKENS" to 0L)
            documents.put("$HOME/inventory/${kid}__visor", "ownerId" to kid, "itemId" to "visor", "kind" to "studio_item", "qty" to 1L)
        }
        documents.put("$HOME/inventory/hero_1__bed", "ownerId" to "hero_1", "itemId" to "bed", "kind" to "hq_furniture", "qty" to 1L)
        documents.put("$HOME/catalog/studio_item:visor", "kind" to "studio_item", "itemId" to "visor", "costCoins" to 0L, "active" to true)
        runCurrent()
    }

    private fun Setup.crates() = listOfFields(documents.saved.value.getValue(HOME)["stateSnapshot"].asFields()!!["pendingGiftCrates"])
    private suspend fun Setup.waiting(kid: String) = services.gifts.gifts(kid).first()
    private suspend fun Setup.sees(kid: String) = services.kidShop.shop(kid).first().items.any { it.id == "visor" && it.isOwned }

    @Test
    fun `a gift stays a secret until its box is open`() = runTest {
        val setup = home(crate(bed), crate(visor))
        assertEquals("the first one made is the first one opened", listOf("visor", "bed"), setup.waiting("hero_1").map { it.itemId })
        assertEquals(listOf(StudioKind.PetGear, StudioKind.Furniture), setup.waiting("hero_1").map { it.kind })
        assertEquals(listOf("visor"), setup.waiting("hero_2").map { it.itemId })
        assertFalse(setup.sees("hero_1"))
        assertFalse(setup.services.kidPets.pets("hero_1").first().gear.any { it.id == "visor" })
        assertFalse(setup.services.kidHq.hq("hero_1").first().furniture.any { it.id == "bed" && it.isOwned })

        val gift = setup.waiting("hero_1").first()
        assertEquals(listOf("Star Visor", "It shines.", "Wow, look at me!", "Mom"), listOf(gift.name, gift.story, gift.voice, gift.madeBy))
        setup.services.gifts.open("hero_1", gift)
        setup.services.gifts.open("hero_1", gift)
        runCurrent()
        assertTrue(setup.sees("hero_1"))
        assertTrue(setup.services.kidPets.pets("hero_1").first().gear.single { it.id == "visor" }.isWorn)
        assertFalse("the other kid's box is still closed", setup.sees("hero_2"))
        assertEquals(listOf(listOf("hero_1"), false), setup.crates().single { it["id"] == "crate_visor" }.let { listOf(it["openedByHeroIds"], it["unboxed"]) })
        assertTrue("the kid had it already", "grantItem" !in setup.server.actions())
        assertEquals(1L, setup.documents.saved.value.getValue(HOME)["stateSnapshot"].asFields()!!["other"])

        setup.services.gifts.open("hero_2", setup.waiting("hero_2").single())
        assertEquals("everyone opened it", true, setup.crates().single { it["id"] == "crate_visor" }["unboxed"])
        setup.services.gifts.open("hero_1", setup.waiting("hero_1").single())
        assertTrue(setup.services.kidHq.hq("hero_1").first().furniture.single { it.id == "bed" }.isOwned)
    }

    @Test
    fun `an old box with nothing the kid has isn't shown`() = runTest {
        val setup = home(crate(visor + ("id" to "older")), crate(visor, "openedByHeroIds" to null, "unboxed" to true))
        assertTrue(setup.waiting("hero_1").isEmpty())
        assertTrue(setup.sees("hero_1"))
    }

    @Test
    fun `a kid who came later sees no box for a gift they don't have`() = runTest {
        val setup = home(crate(visor))
        setup.documents.put("$HOME/heroes/hero_3", "id" to "hero_3", "name" to "New")
        setup.documents.put("$HOME/wallets/hero_3", "TOKENS" to 0L)
        assertTrue(setup.waiting("hero_3").isEmpty())
        assertFalse(setup.sees("hero_3"))
        for (kid in listOf("hero_1", "hero_2")) setup.services.gifts.open(kid, setup.waiting(kid).single())
        runCurrent()
        assertTrue(setup.waiting("hero_1").isEmpty() && setup.sees("hero_1") && setup.sees("hero_2"))
        assertTrue("still nothing to open", setup.waiting("hero_3").isEmpty())
        // The box stays in the list for the third kid. Nobody waits for it: each kid's own mark decides.
        assertEquals(false, setup.crates().single()["unboxed"])
    }

    @Test
    fun `words a kid shouldn't hear are left out`() = runTest {
        val setup = home(crate(visor + ("petVoiceLine" to "What a scary monster!")))
        assertEquals("", setup.waiting("hero_1").single().voice)
    }

    @Test
    fun `a kid keeps what a parent took back`() = runTest {
        val setup = home()
        setup.documents.put("$HOME/catalog/studio_item:visor", "kind" to "studio_item", "itemId" to "visor", "costCoins" to 0L, "active" to false)
        assertTrue(setup.sees("hero_1"))
        setup.documents.put("$HOME/inventory/hero_1__visor", "ownerId" to "hero_1", "itemId" to "visor", "qty" to 0L)
        assertFalse(setup.sees("hero_1"))
    }

    @Test
    fun `an egg can't hatch a pet the kid has`() = runTest {
        val setup = home()
        val comet = mapOf("id" to "pet_9", "name" to "Comet", "isCustom" to true)
        setup.documents.put(HOME, "stateSnapshot" to mapOf("customPets" to listOf(comet)))
        setup.documents.put("$HOME/inventory/hero_1__egg", "ownerId" to "hero_1", "itemId" to "egg_pet_9", "kind" to "egg", "qty" to 1L)
        assertEquals(listOf(MagicEgg("egg_pet_9", "pet_9")), setup.services.kidPets.pets("hero_1").first().eggs)
        setup.documents.put("$HOME/inventory/hero_1__pet", "ownerId" to "hero_1", "itemId" to "pet_9", "kind" to "pet", "qty" to 1L)
        val pets = setup.services.kidPets.pets("hero_1").first()
        assertTrue(pets.eggs.isEmpty())
        assertTrue(pets.pets.single { it.id == "pet_9" }.isOwned)
    }
}

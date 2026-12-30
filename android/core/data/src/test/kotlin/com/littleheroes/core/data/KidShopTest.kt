package com.littleheroes.core.data

import com.google.firebase.functions.FirebaseFunctionsException.Code
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class KidShopTest {
    private val hero = "$HOME/heroes/hero_1"

    private fun Setup.family(vararg profile: Pair<String, Any?>) = apply {
        documents.put(HOME, "realLifeRewards" to null)
        documents.put(hero, "id" to "hero_1", "name" to "Juniper", "activePetId" to "9", *profile)
        documents.put(
            "$HOME/wallets/hero_1",
            "balances" to mapOf("GOLD_POINTS" to 140L, "HABIT_TOKENS" to 85L), "held" to mapOf("GOLD_POINTS" to 30L),
            "pets" to mapOf("9" to mapOf("PET_SPARKS" to 12L), "1" to mapOf("PET_SPARKS" to 99L)),
        )
        sells("reward", "park_trip", "costPoints" to 110L)
    }

    private fun Setup.sells(kind: String, id: String, vararg price: Pair<String, Any?>) =
        documents.put("$HOME/catalog/$kind:$id", "kind" to kind, "itemId" to id, *price)

    private fun Setup.owns(id: String, vararg fields: Pair<String, Any?>) =
        documents.put("$HOME/inventory/hero_1__$id", "ownerId" to "hero_1", "itemId" to id, "qty" to 1L, *fields)

    private suspend fun Setup.shop() = services.kidShop.shop("hero_1").first()
    private suspend fun Setup.item(id: String) = shop().items.single { it.id == id }

    @Test
    fun `what the kid can spend leaves out points set aside`() = runTest {
        val shop = Setup(this).family().shop()
        assertEquals(110L, shop.points)
        assertEquals(85L, shop.coins)
        assertEquals("the sparks of the pet that is with the kid", 12L, shop.sparks)
        assertEquals("Sparky", shop.petName)
    }

    @Test
    fun `treats cost what the server charges, and show who is waiting`() = runTest {
        val setup = Setup(this).family()
        setup.documents.put(
            "$HOME/approval_requests/r1",
            "kind" to "reward", "status" to "pending", "heroId" to "hero_1", "rewardId" to "special_treat",
        )
        setup.documents.put(
            "$HOME/approval_requests/r2",
            "kind" to "reward", "status" to "pending", "heroId" to "hero_2", "rewardId" to "park_trip",
        )
        val treats = setup.shop().treats.associateBy { it.id }
        assertEquals(5, treats.size)
        assertEquals(110L, treats.getValue("park_trip").costPoints)
        assertEquals("the family's list, when the server has no price", 50L, treats.getValue("screen_time_30").costPoints)
        assertTrue(treats.getValue("special_treat").isWaiting)
        assertFalse("another kid's request", treats.getValue("park_trip").isWaiting)
    }

    @Test
    fun `treats for another kid and treats that were turned off are left out`() = runTest {
        val setup = Setup(this).family()
        setup.documents.put(
            HOME,
            "realLifeRewards" to listOf(
                mapOf("id" to "a", "title" to "For Otis", "costPoints" to 10L, "heroIds" to listOf("hero_2")),
                mapOf("id" to "b", "title" to "For Juniper", "costPoints" to 10L, "heroIds" to listOf("hero_1")),
                mapOf("id" to "c", "title" to "Gone", "costPoints" to 10L),
            ),
        )
        setup.sells("reward", "c", "costPoints" to 10L, "active" to false)
        assertEquals(listOf("b"), setup.shop().treats.map { it.id })
    }

    @Test
    fun `items need a price from the server, except what every kid starts with`() = runTest {
        val setup = Setup(this).family()
        setup.sells("digital_gear", "sparkle_wand", "costCoins" to 77L)
        setup.sells("digital_gear", "hero_cape", "costCoins" to 220L, "active" to false)
        setup.sells("digital_gear", "laser_toothbrush", "costCoins" to 150L)
        setup.sells("digital_gear", "minty_frost_brush", "costCoins" to 180L, "costSparks" to 15L)
        setup.sells("pet_gear", "cape_classic", "costCoins" to 50L)
        val items = setup.shop().items.associateBy { it.id }
        assertEquals(setOf("sparkle_wand", "laser_toothbrush", "minty_frost_brush"), items.keys)
        assertEquals(77L, items.getValue("sparkle_wand").costCoins)
        assertFalse(items.getValue("sparkle_wand").isOwned)
        assertTrue(items.getValue("laser_toothbrush").isOwned)
        assertEquals(15L, items.getValue("minty_frost_brush").costSparks)
        assertEquals(ItemUse.Shield, items.getValue("minty_frost_brush").use)
    }

    @Test
    fun `every built-in item gets a group, a use and a picture`() = runTest {
        val setup = Setup(this).family()
        builtInGear.keys.forEach { setup.sells("digital_gear", it, "costCoins" to 10L) }
        val items = setup.shop().items
        assertEquals(builtInGear.size, items.size)
        // The older ones. The new ones (src/data/toyItems.js) come in groups and have their own test on the web.
        val older = items.filterNot { it.id.startsWith("toy3d_") }
        val byGroup = older.groupingBy { it.group }.eachCount()
        assertEquals(17, byGroup[ItemGroup.Battle])
        assertEquals(14, byGroup[ItemGroup.Snacks])
        assertEquals(31, byGroup[ItemGroup.Collectibles])
        assertEquals(29, byGroup[ItemGroup.HeroAndPet])
        assertTrue(items.all { it.picture!!.startsWith("$WEB_ORIGIN/assets/") })
        assertEquals(10, older.count { it.use == ItemUse.PetWears })
        assertEquals(ItemUse.Music, items.single { it.id == "turbo_groove_track" }.use)
    }

    @Test
    fun `a look for another season shows only to a kid who has it`() = runTest {
        // It is December.
        val setup = Setup(this).family()
        for (look in listOf("theme_frostpeak_guardian", "theme_solstice_surf_hero", "theme_dragon_emerald")) {
            setup.sells("theme", look, "costCoins" to 280L)
        }
        val shop = setup.shop().items.associateBy { it.id }
        assertEquals(setOf("theme_frostpeak_guardian", "theme_dragon_emerald"), shop.keys)
        assertTrue(shop.getValue("theme_frostpeak_guardian").isNew)
        assertTrue("every kid starts with it", shop.getValue("theme_dragon_emerald").isInUse)
        setup.owns("theme_solstice_surf_hero", "kind" to "theme")
        assertTrue(setup.item("theme_solstice_surf_hero").isOwned)
        setup.documents.put(hero, "id" to "hero_1", "worldMapProgress" to mapOf("season" to "summer"))
        assertTrue(setup.item("theme_solstice_surf_hero").let { it.isOwned && !it.isNew })
    }

    @Test
    fun `what a parent made shows only in the shop, and only to the kid it is for`() = runTest {
        val setup = Setup(this).family()
        fun made(id: String, vararg more: Pair<String, Any?>) =
            mapOf("id" to id, "title" to id, "category" to "Weapons", "isParentCrafted" to true, "craftedBy" to "Mom & Dad", *more)
        setup.documents.put(
            HOME,
            "digitalGear" to listOf(
                made("mine", "targetChildProfile" to "hero_1", "deliveryMethod" to "hero_shop"),
                made("all", "targetChildProfile" to "all"),
                made("crate", "deliveryMethod" to "gift_crate"),
                made("theirs", "targetChildProfile" to "hero_2"),
            ),
        )
        for (id in listOf("mine", "all", "crate", "theirs")) setup.sells("digital_gear", id, "costCoins" to 20L)
        assertEquals(setOf("mine", "all"), setup.shop().items.mapTo(mutableSetOf()) { it.id })
        assertEquals("Mom & Dad", setup.item("mine").madeBy)
        setup.owns("crate")
        assertTrue(setup.item("crate").isOwned)
    }

    @Test
    fun `asking, buying and trying again`() = runTest {
        val setup = Setup(this).family()
        setup.sells("digital_gear", "sparkle_wand", "costCoins" to 77L)
        val shop = setup.shop()
        setup.services.kidShop.ask("hero_1", shop.treats.first { it.id == "park_trip" }, "try-1")
        val device = "deviceId" to "dev_this"
        assertEquals(
            mapOf("heroId" to "hero_1", "rewardId" to "park_trip", "requestId" to "hold_reward_try-1", "title" to "Adventure Park Outing", device),
            setup.server.last("requestReward").args,
        )
        setup.services.kidShop.buy("hero_1", shop.items.single(), "try-2")
        assertEquals(
            mapOf("heroId" to "hero_1", "kind" to "digital_gear", "itemId" to "sparkle_wand", "petId" to "9", "clientUuid" to "try-2", device),
            setup.server.last("purchase").args,
        )
        var message = "already owns one-time item: sparkle_wand"
        setup.server.answer = { throw refusal(Code.FAILED_PRECONDITION, message) }
        assertNull("bought on another tablet", reasonOf { setup.services.kidShop.buy("hero_1", shop.items.single(), "try-3") })
        message = "Not enough Habit Tokens (need 77, have 5)"
        assertEquals(Reason.Refused, reasonOf { setup.services.kidShop.buy("hero_1", shop.items.single(), "try-4") })
    }

    @Test
    fun `using something changes only its own place`() = runTest {
        val setup = Setup(this).family(
            "equippedGear" to mapOf("shield" to "minty_frost_brush"),
            "equippedPetGearMap" to mapOf("1" to mapOf("masks" to "cowl"), "9" to mapOf("capes" to "cape_classic")),
        )
        for (id in listOf("sparkle_wand", "turbo_groove_track", "goggles_aviator", "wizard_hat")) {
            setup.sells("digital_gear", id, "costCoins" to 10L)
            setup.owns(id)
        }
        for (id in listOf("sparkle_wand", "turbo_groove_track", "goggles_aviator", "wizard_hat")) {
            assertFalse(id, setup.item(id).isInUse)
            setup.services.kidShop.use("hero_1", setup.item(id), "try")
            assertTrue(id, setup.item(id).isInUse)
        }
        val saved = setup.documents.saved.value.getValue(hero)
        assertEquals(mapOf("shield" to "minty_frost_brush", "music" to "turbo_groove_track"), saved["equippedGear"])
        assertEquals(
            mapOf(
                "1" to mapOf("masks" to "cowl"),
                "9" to mapOf("capes" to "cape_classic", "masks" to "goggles_aviator", "head" to "goggles_aviator"),
            ),
            saved["equippedPetGearMap"],
        )
        assertEquals("the server owns the kid's things, so the app never writes them", emptyList<String>(), saved.keys.filter { it in listOf("inventory", "coins", "unlockedThemes") })
    }

    @Test
    fun `feeding uses one up and fills the pet that is with the kid`() = runTest {
        val setup = Setup(this).family("petSanctuary" to mapOf("petNeedsMap" to mapOf("9" to mapOf("hunger" to 40L, "hygiene" to 50L, "joy" to 90L, "energy" to 20L)), "mine" to true))
        setup.sells("digital_gear", "jungle_honey_comb", "costCoins" to 25L)
        assertTrue(setup.item("jungle_honey_comb").let { it.canBuy && !it.isOwned && it.left == 0 })
        setup.owns("jungle_honey_comb", "servingsRemaining" to 2L)
        val snack = setup.item("jungle_honey_comb")
        assertTrue(snack.canBuy && snack.isOwned && snack.left == 2)

        setup.services.kidShop.use("hero_1", snack, "try-5")
        assertEquals("9", setup.server.last("consume").args["petId"])
        assertEquals("try-5", setup.server.last("consume").args["clientUuid"])
        val saved = setup.documents.saved.value.getValue(hero)
        // 35 tummy, 20 joy and 15 energy as from every snack, and the 50 energy on its card.
        val needs = mapOf("hunger" to 75L, "hygiene" to 50L, "joy" to 100L, "energy" to 85L)
        val sanctuary = saved["petSanctuary"].asFields()!!
        assertEquals(needs, sanctuary["petNeedsMap"].asFields()!!["9"])
        assertEquals(true, sanctuary["mine"])
        assertEquals(setup.now().toEpochMilli(), sanctuary["needsLastTendedAt"].asFields()!!["9"])
        assertEquals(needs, saved["petStatsMap"].asFields()!!["9"])
    }

    @Test
    fun `a snack gives what its card says on top`() = runTest {
        val setup = Setup(this).family()
        val gives = mapOf(
            "seed26_snacks_banana" to PetNeeds(tummy = 35, clean = 0, happy = 50, energy = 15),
            "seed26_snacks_melon_moon" to PetNeeds(tummy = 35, clean = 0, happy = 20, energy = 45),
            "mega_bubble_soap" to PetNeeds(tummy = 35, clean = 45, happy = 20, energy = 15),
        )
        for (id in gives.keys) setup.sells("digital_gear", id, "costCoins" to 25L)
        assertEquals(gives, gives.keys.associateWith { setup.item(it).snackGives })
        setup.sells("digital_gear", "goggles_aviator", "costCoins" to 25L)
        assertEquals("only snacks", null, setup.item("goggles_aviator").snackGives)
    }

    @Test
    fun `a snack the server sells once goes away when it is eaten`() = runTest {
        val setup = Setup(this).family()
        setup.documents.put(HOME, "digitalGear" to listOf(mapOf("id" to "ai_food_1", "title" to "Moon soup", "category" to "Snacks")))
        setup.sells("digital_gear", "ai_food_1", "costCoins" to 5L)
        assertTrue(setup.item("ai_food_1").canBuy)
        setup.owns("ai_food_1")
        assertTrue(setup.item("ai_food_1").let { it.left == 1 && !it.canBuy })
        setup.owns("ai_food_1", "servingsRemaining" to 0L)
        assertEquals(emptyList<String>(), setup.shop().items.map { it.id })
        setup.sells("digital_gear", "ai_food_1", "costCoins" to 5L, "servingsPerPurchase" to 3L)
        assertTrue(setup.item("ai_food_1").let { it.left == 0 && it.canBuy && it.perBuy == 3 })
    }

    @Test
    fun `a refused snack doesn't fill the pet`() = runTest {
        val setup = Setup(this).family()
        setup.sells("digital_gear", "jungle_honey_comb", "costCoins" to 25L)
        setup.owns("jungle_honey_comb")
        val snack = setup.item("jungle_honey_comb")
        setup.server.answer = { throw refusal(Code.FAILED_PRECONDITION, "no servings remaining") }
        assertEquals(Reason.Refused, reasonOf { setup.services.kidShop.use("hero_1", snack, "try") })
        assertNull(setup.documents.saved.value.getValue(hero)["petSanctuary"])
    }
}

package com.littleheroes.core.data

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File

/**
 * Every item that the shop sells has a picture of its own and does something in the app (#1035).
 * What fails today is on a list with the reason. An item that is mended has to leave the list, and a new item may not join it.
 * That the pictures can be read is tested in `core:pictures`.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class ShopItemsTest {
    private val hero = "$HOME/heroes/hero_1"

    /** Only for looks: a kid can wear it, and it promises nothing (the owner's decision: only the new gear has a bonus). */
    private val forLooks = mapOf(
        "PetWears" to setOf(
            "armor_obsidian_plate", "boots_rocket_jump", "cape_meteor_blaze", "cape_shadow_wing", "seed26_petgear_brick_jetpack",
            "seed26_petgear_leaf_crown", "seed26_petgear_ocean_scarf",
        ),
        "HeroWears" to setOf(
            "astro_belt", "cosmic_compass", "cowl_hero", "ember_ridge_helm", "golden_dragon_armor", "hero_cape", "neon_stride_boots",
            "phoenix_ember_wings", "scout_headband", "seed26_acc_compass_clip", "seed26_acc_hero_watch", "seed26_acc_sun_visor",
            "seed26_gear_explorer_cap", "seed26_gear_rocket_backpack", "seed26_gear_star_boots", "wizard_hat",
        ),
    )

    private fun TestScope.shop() = Setup(this).apply {
        documents.put(HOME, "realLifeRewards" to null)
        documents.put(hero, "id" to "hero_1", "name" to "Juniper", "activePetId" to "9")
        documents.put("$HOME/wallets/hero_1", "balances" to mapOf("HABIT_TOKENS" to 85L))
        for (id in builtInGear.keys) documents.put("$HOME/catalog/digital_gear:$id", "kind" to "digital_gear", "itemId" to id, "costCoins" to 10L)
    }

    private val public = generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "public/assets/rewards") }.first { it.exists() }
        .parentFile.parentFile

    @Test
    fun `every item has a picture of its own`() = runTest {
        val items = shop().services.kidShop.shop("hero_1").first().items
        assertEquals(builtInGear.keys, items.mapTo(mutableSetOf()) { it.id })
        val missing = items.filterNot { File(public, it.picture!!.removePrefix("$WEB_ORIGIN/")).isFile }
        assertEquals("the file isn't there", emptyList<String>(), missing.map { "${it.id}: ${it.picture}" })
        // An item with nothing of its own shows the picture of its category.
        val spare = items.filter { item -> builtInGear.getValue(item.id).let { it + ("id" to "unknown") }.itemPicture() != item.picture }
        assertEquals("only a spare picture", emptyList<String>(), spare.map { it.id })
        val shared = items.groupBy({ it.picture }, { it.id }).values.filter { it.size > 1 }
        assertEquals("the same picture twice", emptyList<List<String>>(), shared)
    }

    @Test
    fun `every item does something`() = runTest {
        val setup = shop()
        val items = setup.services.kidShop.shop("hero_1").first().items
        val idle = items.filterNot { setup.works(it) }.groupBy({ it.use.name }, { it.id }).mapValues { it.value.toSet() }
        assertEquals(forLooks, idle)
        assertTrue("some do", items.size > idle.values.sumOf { it.size })
    }

    @Test
    fun `an item without an effect promises nothing`() = runTest {
        val setup = shop()
        // What a family saved while the older gear still had its promises.
        val old = mapOf("statBonusType" to "speed_boost", "statBonusPercent" to 20L, "statBonusLabel" to "+20% Hero Speed")
        val looks = forLooks.values.flatten()
        for (saved in listOf(emptyList(), (looks + "seed26_badges_brick_builder").map { mapOf("id" to it) + old })) {
            setup.documents.put(HOME, "realLifeRewards" to null, "digitalGear" to saved)
            val promises = setup.services.kidShop.shop("hero_1").first().items.filter { it.bonus.isNotEmpty() }
            assertEquals(emptyList<String>(), promises.filter { it.id in looks || it.use == ItemUse.Collect }.map { it.id })
            assertTrue("the others keep theirs", promises.size > 50)
            val forParents = setup.services.rewards.shopItems.first().associateBy { it.id }
            assertEquals(emptyList<String>(), looks.filter { forParents.getValue(it).bonus != null })
        }
        // A bonus that works stays, also when a parent chose it.
        setup.documents.put(HOME, "digitalGear" to listOf(mapOf("id" to "cape_shadow_wing", "statBonusType" to "coin_boost", "statBonusPercent" to 20L, "statBonusLabel" to "+20% Habit Coins")))
        assertEquals("+20% Habit Coins", setup.services.kidShop.shop("hero_1").first().items.first { it.id == "cape_shadow_wing" }.bonus)
    }

    private suspend fun Setup.works(item: KidItem): Boolean = when (item.use) {
        ItemUse.Battle -> battleWith("equippedWeapon" to item.id).hitBonus > 0
        ItemUse.Shield -> battleWith("equippedGear" to mapOf("shield" to item.id)).shieldBonus > 0
        ItemUse.Feed -> item.perBuy > 0
        // What the pet's clothes add to chores, habits and the battle.
        ItemUse.PetWears -> builtInGear.getValue(item.id).let {
            it.text("statBonusType") in setOf("coin_boost", "xp_boost", "damage_boost") && (it.number("statBonusPercent") ?: 0) > 0
        }
        // XP for the hero who wears it, and the profile says the same number.
        ItemUse.HeroWears -> heroGearXp(mapOf("equippedPetGear" to item.id), emptyMap()).also { assertEquals(item.id, it, item.xpPercent) } > 0
        ItemUse.Toy, ItemUse.Look -> true
        ItemUse.Music -> battleWith("equippedGear" to mapOf("music" to item.id)).tune == item.id && File(public, "assets/music/${item.id}.webm").isFile
        // The kid can put it on the shelf in Hero HQ.
        ItemUse.Collect -> {
            documents.put("$HOME/inventory/hero_1__${item.id}", "ownerId" to "hero_1", "itemId" to item.id, "kind" to "digital_gear", "qty" to 1L)
            services.kidHq.show("hero_1", item.id, 1)
            services.kidHq.hq("hero_1").first().let { hq -> hq.shelf[1] == item.id && hq.collection.any { it.id == item.id && it.picture == item.picture } }
        }
    }

    private suspend fun Setup.battleWith(vararg worn: Pair<String, Any?>): BrushingSetup {
        documents.put(hero, "id" to "hero_1", "name" to "Juniper", "activePetId" to "9", *worn)
        return services.kid.brushing.setup.first()
    }
}

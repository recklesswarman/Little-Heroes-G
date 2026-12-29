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

    /** The shop has a use for it, but nothing in the app is different afterwards. */
    private val withoutEffect = mapOf(
        // Only coins, XP and hits count. Speed, defense, joy, energy and cleanliness are words.
        "PetWears" to setOf(
            "armor_obsidian_plate", "boots_rocket_jump", "cape_meteor_blaze", "cape_shadow_wing", "seed26_petgear_brick_jetpack",
            "seed26_petgear_leaf_crown", "seed26_petgear_ocean_scarf",
        ),
        // The older hero gear: the profile keeps what is worn, but nothing shows it or counts its bonus.
        "HeroWears" to setOf(
            "astro_belt", "cosmic_compass", "cowl_hero", "ember_ridge_helm", "golden_dragon_armor", "hero_cape", "neon_stride_boots",
            "phoenix_ember_wings", "scout_headband", "seed26_acc_compass_clip", "seed26_acc_hero_watch", "seed26_acc_sun_visor",
            "seed26_gear_explorer_cap", "seed26_gear_rocket_backpack", "seed26_gear_star_boots", "wizard_hat",
        ),
        // The battle doesn't play it.
        "Music" to setOf(
            "starlight_serenade_track", "turbo_groove_track",
        ),
        // It is kept and shows "Yours" in the shop. The shelf in Hero HQ has only trophies that were won.
        "Collect" to setOf(
            "aqua_bubble_sticker", "bedtime_bravery_badge", "cosmic_explorer_badge", "cosmic_rocket", "emerald_streak_medal", "gem_trove",
            "golden_champion_cup", "golden_dino_relic", "mint_knight_badge", "radiant_energy_orb", "rocket_badge", "rocket_speed_trophy",
            "seed26_badges_brick_builder", "seed26_badges_model_maker", "seed26_badges_snack_scientist", "seed26_loot_mystery_brick_box",
            "seed26_loot_starlight_toy_chest", "seed26_loot_treasure_food_crate", "seed26_stickers_brave_dragon",
            "seed26_stickers_cuddle_turtle", "seed26_stickers_happy_dino", "seed26_trophies_golden_brick_tower",
            "seed26_trophies_pet_parade", "seed26_trophies_toy_car_cup", "solar_ember_sticker", "star_crystal_crate", "star_trophy",
            "starlight_dino", "trophy_plaque_phantom", "trophy_sugar_bandit", "trophy_sugarfang",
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
        assertEquals(withoutEffect, idle)
        assertTrue("some do", items.size > idle.values.sumOf { it.size })
    }

    private suspend fun Setup.works(item: KidItem): Boolean = when (item.use) {
        ItemUse.Battle -> battleWith("equippedWeapon" to item.id).hitBonus > 0
        ItemUse.Shield -> battleWith("equippedGear" to mapOf("shield" to item.id)).shieldBonus > 0
        ItemUse.Feed -> item.perBuy > 0
        // What the pet's clothes add to chores, habits and the battle.
        ItemUse.PetWears -> builtInGear.getValue(item.id).let {
            it.text("statBonusType") in setOf("coin_boost", "xp_boost", "damage_boost") && (it.number("statBonusPercent") ?: 0) > 0
        }
        // XP for the hero who wears it.
        ItemUse.HeroWears -> heroGearXp(mapOf("equippedPetGear" to item.id), emptyMap()) > 0
        ItemUse.Toy, ItemUse.Look -> true
        // Nothing in the app asks for these yet. Test the effect here when something does.
        ItemUse.Music, ItemUse.Collect -> false
    }

    private suspend fun Setup.battleWith(vararg worn: Pair<String, Any?>): BrushingSetup {
        documents.put(hero, "id" to "hero_1", "name" to "Juniper", "activePetId" to "9", *worn)
        return services.kid.brushing.setup.first()
    }
}

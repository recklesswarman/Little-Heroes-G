package com.littleheroes.core.testing

import com.littleheroes.core.data.ItemGroup
import com.littleheroes.core.data.ItemUse
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.KidItem
import com.littleheroes.core.data.KidShop
import com.littleheroes.core.data.KidShopRepository
import com.littleheroes.core.data.Treat
import com.littleheroes.core.data.WEB_ORIGIN
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update

/** A made-up kid's shop that pays, sets points aside and marks things as used, like the server. */
class FakeKidShop(private val record: (String) -> Unit) : KidShopRepository {
    val shop = MutableStateFlow(
        KidShop(
            kid = Kid("hero_1", "Juniper"), points = 140, coins = 85, sparks = 10, petName = "Rex",
            treats = listOf(
                Treat("screen_time_30", "30 minutes of screen", "Extra tablet or video game time.", 50, "tv"),
                Treat("movie_night_choice", "Pick the movie", "You choose the family movie, and there is popcorn.", 100, "movie"),
                Treat("park_trip", "Trip to the park", "Swings, slides and bikes with your family.", 120, "park"),
                Treat("special_treat", "Ice cream", "Pick your favorite ice cream or smoothie.", 60, "icecream"),
                Treat("late_bedtime", "Stay up late", "30 more minutes on Friday or Saturday night.", 80, "hotel"),
                Treat("reward_1", "Bake together", "Make your favorite cookies with a parent.", 160, "cookie", isNew = true),
            ),
            items = listOf(
                item("weapon_hydro_blaster", ItemUse.Battle, "Turbo Hydro Blaster", 50, "Rapid stream water blaster dissolving tartar villains in AR battles!", "+20% Hydro Blast Damage"),
                item("goggles_aviator", ItemUse.PetWears, "Sky-Captain Goggles", 180, "Brass steampunk aviator goggles.", "+15% Quest XP"),
                item("jungle_honey_comb", ItemUse.Feed, "Wild Amber Honeycomb", 25, "Golden wild honey treat.", "+50 Instant Energy"),
                item("cowl_hero", ItemUse.HeroWears, "Hero Guardian Cowl", 120, "Aerodynamic hero mask.", "+20% Defense & Focus").copy(isOwned = true),
                item("aqua_bubble_sticker", ItemUse.Collect, "Splash Kingdom Bubble Sticker", 35, "Sparkling holographic bubble sticker."),
                KidItem(
                    "theme_dragon_emerald", ItemGroup.Looks, ItemUse.Look, "Emerald Dragon Guardian",
                    "Lush dragon scales and glowing emerald borders.", null, 250, color = "#2ecc71",
                    isOwned = true, isInUse = true, ledgerKind = "theme",
                ),
                item("turbo_groove_track", ItemUse.Music, "Turbo Groove", 80, "A punchy battle beat."),
                item("minty_frost_brush", ItemUse.Shield, "Minty Frost Guard Brush", 60, "Your Minty Shield lasts 2 seconds longer.", "+2s Minty Shield Duration").copy(costSparks = 15),
                item("theme_frostpeak_guardian", ItemUse.Look, "Frostpeak Guardian", 280, "Glacial silver-blue armor.").copy(picture = null, color = "#3498db", isNew = true),
            ),
        ),
    )

    override fun shop(heroId: String) = shop

    override suspend fun ask(heroId: String, treat: Treat, tryId: String) {
        record("ask $heroId ${treat.id} $tryId")
        shop.update { now ->
            now.copy(
                points = now.points - treat.costPoints,
                treats = now.treats.map { if (it.id == treat.id) it.copy(isWaiting = true) else it },
            )
        }
    }

    override suspend fun buy(heroId: String, item: KidItem, tryId: String) {
        record("buy $heroId ${item.id} $tryId")
        shop.update { it.copy(coins = it.coins - item.costCoins, sparks = it.sparks - item.costSparks) }
        change(item.id) { it.copy(isOwned = true, left = if (it.use == ItemUse.Feed) it.left + it.perBuy else 0) }
    }

    override suspend fun use(heroId: String, item: KidItem, tryId: String) {
        record("use $heroId ${item.id}")
        if (item.use == ItemUse.Feed) return change(item.id) { it.copy(left = it.left - 1, isOwned = it.left > 1) }
        shop.update { now -> now.copy(items = now.items.map { if (it.use == item.use) it.copy(isInUse = it.id == item.id) else it }) }
    }

    private fun change(id: String, to: (KidItem) -> KidItem) =
        shop.update { now -> now.copy(items = now.items.map { if (it.id == id) to(it) else it }) }

    private fun item(id: String, use: ItemUse, title: String, cost: Long, description: String, bonus: String = "") = KidItem(
        id = id,
        group = when (use) {
            ItemUse.Battle, ItemUse.Music -> ItemGroup.Battle
            ItemUse.Feed -> ItemGroup.Snacks
            ItemUse.Collect -> ItemGroup.Collectibles
            ItemUse.Look -> ItemGroup.Looks
            else -> ItemGroup.HeroAndPet
        },
        use = use, title = title, description = description, picture = "$WEB_ORIGIN/assets/rewards/$id.svg",
        costCoins = cost, bonus = bonus, perBuy = if (use == ItemUse.Feed) 1 else 0, ledgerKind = "digital_gear",
    )
}

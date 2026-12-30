package com.littleheroes.core.testing

import com.littleheroes.core.data.BrushingBadge
import com.littleheroes.core.data.Furniture
import com.littleheroes.core.data.GearPart
import com.littleheroes.core.data.HqGoal
import com.littleheroes.core.data.HqRoom
import com.littleheroes.core.data.HqSpot
import com.littleheroes.core.data.ItemGroup
import com.littleheroes.core.data.ItemUse
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.KidHq
import com.littleheroes.core.data.KidHqRepository
import com.littleheroes.core.data.KidItem
import com.littleheroes.core.data.Pet
import com.littleheroes.core.data.Treasure
import com.littleheroes.core.data.Trophy
import com.littleheroes.core.data.Villain
import com.littleheroes.core.data.WEB_ORIGIN
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update

/** A made-up kid's room that keeps what is put in it. */
class FakeKidHq(buddy: Pet, private val record: (String) -> Unit) : KidHqRepository {
    /** False once resting paid enough for the day. */
    var restPays = true

    val hq = MutableStateFlow(
        KidHq(
            kid = Kid("hero_1", "Juniper"), coins = 85, buddy = buddy,
            wearing = mapOf(GearPart.Head to 2, GearPart.Back to 1, GearPart.Feet to 1),
            rooms = listOf(
                HqRoom("dino_treehouse", "Dino Treehouse", ""), HqRoom("galactic_starship", "Starship Command", ""),
                HqRoom("coral_grotto", "Coral Grotto", ""), HqRoom("wizard_spire", "Wizard Spire", ""),
                HqRoom("superhero_neon", "Hero Hideout", ""),
            ),
            roomId = "dino_treehouse", isNight = false,
            furniture = listOf(
                thing("dino_leaf_canopy", HqSpot.Bed, "Dino Leaf Canopy Bed", 0).copy(isOwned = true, isPlaced = true),
                thing("starship_sleep_pod", HqSpot.Bed, "Galactic Cryo-Pod", 80, HqGoal.BrushingDays, 3).copy(isWon = true),
                thing("coral_shell_hammock", HqSpot.Bed, "Pearl Oyster Shell Bed", 120).copy(isOwned = true),
                thing("wizard_cloud_futon", HqSpot.Bed, "Floating Arcane Cloud Bed", 150, HqGoal.LearningStars, 3),
                thing("classic_bunk_bed", HqSpot.Bed, "Cozy Bunk Bed", 70)
                    .copy(picture = "$WEB_ORIGIN/assets/rewards/seed/models/kenney/furniture/bedBunk.webp"),
                thing("giant_beanbag", HqSpot.PetSpot, "Cozy Superhero Beanbag", 0).copy(isOwned = true, isPlaced = true),
                thing("mini_trampoline", HqSpot.PetSpot, "Super Boing Trampoline", 90).copy(isOwned = true, isBouncy = true),
                thing("wizard_hover_cushion", HqSpot.PetSpot, "Levitating Velvet Pillow", 140, HqGoal.MathGame, 1),
                thing("hologram_mission_table", HqSpot.Desk, "Hero Mission Desk", 0).copy(isOwned = true, isPlaced = true),
                thing("starlight_projector_lamp", HqSpot.Light, "Cosmic Starlight Projector", 0).copy(isOwned = true, isPlaced = true),
                thing("superhero_signal_beacon", HqSpot.Light, "Skyline Signal Spotlight", 190, HqGoal.CavityKnight),
                thing("hero_road_rug", HqSpot.Rug, "Hero City Play Mat", 0).copy(isOwned = true, isPlaced = true),
            ),
            shelf = listOf("rookie_hero_crest", "trophy_sugar_bandit", "trophy_habit_flame", null),
            trophies = listOf(
                Trophy("rookie_hero_crest", ""), Trophy("trophy_sugar_bandit", "", villainId = "sugar_bandit"),
                Trophy("trophy_dance_star", "", 1), Trophy("trophy_habit_flame", "", 4), Trophy("trophy_chore_shield", "", 7),
            ),
            collection = listOf(
                Trophy("aqua_bubble_sticker", "$WEB_ORIGIN/assets/rewards/aqua_bubble_sticker.svg", title = "Splash Kingdom Bubble Sticker", description = "Sparkling holographic bubble sticker."),
            ),
            treasures = listOf(
                Treasure("forest_amber", "Ancient Forest Amber", "Rare", "fern_woods", "Whispering Fern Woods", true),
                Treasure("amethyst_geode", "Prismatic Amethyst Geode", "Epic", "geode_cavern", "Crystal Geode Cavern", false),
                Treasure("star_coral", "Luminescent Star Coral", "Rare", "coral_reef", "Starlight Coral Reef", false),
                Treasure("phoenix_feather", "Golden Phoenix Feather", "Legendary", "sunfire_summit", "Sunfire Summit", false),
            ),
            badges = listOf(
                BrushingBadge("enamel_guardian", "Enamel Guardian", "Brush for the whole battle.", true),
                BrushingBadge("plaque_buster", "Plaque Buster", "Clean up the Plaque Kraken.", false),
            ),
            villains = listOf(
                Villain("sugar_bandit", "Minty Sugar Buddy", "$WEB_ORIGIN/assets/bosses/sugar_bandit_cleansed.webp", 2, 94),
                Villain("plaque_kraken", "Plaque Kraken", "$WEB_ORIGIN/assets/bosses/plaque_kraken.webp", 0),
                Villain("cavity_knight", "Cavity Knight", "$WEB_ORIGIN/assets/bosses/cavity_knight.webp", 0),
            ),
            weapons = listOf(
                weapon("laser_toothbrush", "Laser Toothbrush Sword", 150).copy(isOwned = true, isInUse = true),
                weapon("weapon_hydro_blaster", "Turbo Hydro Blaster", 50), weapon("sonic_foam_cannon", "Sonic Foam Cannon", 360),
            ),
            brushingDays = 4, questsDone = 7,
        ),
    )

    override fun hq(heroId: String) = hq

    override suspend fun moveTo(heroId: String, room: HqRoom) {
        record("moveTo $heroId ${room.id}")
        hq.update { it.copy(roomId = room.id) }
    }

    override suspend fun setNight(heroId: String, isNight: Boolean) {
        record("setNight $heroId $isNight")
        hq.update { it.copy(isNight = isNight) }
    }

    override suspend fun place(heroId: String, furniture: Furniture) {
        record("place $heroId ${furniture.id}")
        put(furniture)
    }

    override suspend fun buy(heroId: String, furniture: Furniture, tryId: String) {
        record("buyFurniture $heroId ${furniture.id} $tryId")
        hq.update { it.copy(coins = it.coins - furniture.costCoins) }
        put(furniture)
    }

    override suspend fun take(heroId: String, furniture: Furniture) {
        record("take $heroId ${furniture.id}")
        put(furniture)
    }

    override suspend fun show(heroId: String, trophyId: String, place: Int) {
        record("show $heroId $trophyId $place")
        hq.update { now -> now.copy(shelf = now.shelf.mapIndexed { i, id -> if (i == place) trophyId else id?.takeIf { it != trophyId } }) }
    }

    override suspend fun rest(heroId: String, petId: String, furniture: Furniture, tryId: String): Boolean {
        record("rest $heroId $petId ${furniture.id} $tryId")
        return restPays
    }

    private fun put(furniture: Furniture) = hq.update { now ->
        now.copy(
            furniture = now.furniture.map {
                if (it.id == furniture.id) it.copy(isOwned = true, isPlaced = true, isWon = false)
                else if (it.spot == furniture.spot) it.copy(isPlaced = false) else it
            },
        )
    }

    private fun thing(id: String, spot: HqSpot, name: String, cost: Long, goal: HqGoal? = null, count: Int = 0) =
        Furniture(id, spot, name, "", null, cost, isOwned = false, isPlaced = false, goal = goal, goalCount = count)

    private fun weapon(id: String, name: String, cost: Long) = KidItem(
        id = id, group = ItemGroup.Battle, use = ItemUse.Battle, title = name, description = "It splashes the sugar bugs away.",
        picture = "$WEB_ORIGIN/assets/rewards/$id.svg", costCoins = cost, ledgerKind = "digital_gear",
    )
}

package com.littleheroes.core.data

import kotlinx.coroutines.flow.Flow

/** The shop as one kid sees it. */
data class KidShop(
    val kid: Kid,
    /** Gold points the kid can still spend: those set aside for a waiting treat are left out. */
    val points: Long,
    val coins: Long,
    /** Sparks of the pet that is with the kid. A few items cost sparks too. */
    val sparks: Long,
    /** What the kid calls their pet, such as "Rex". */
    val petName: String,
    val treats: List<Treat>,
    val items: List<KidItem>,
)

/** A real-life reward. A parent has to say yes first. */
data class Treat(
    val id: String,
    val title: String,
    val description: String,
    val costPoints: Long,
    /** Material Symbols name, as on the web. */
    val icon: String,
    /** A picture the parent chose, when there is one. */
    val picture: String? = null,
    /** The kid asked for it and nobody has answered yet. */
    val isWaiting: Boolean = false,
    val isNew: Boolean = false,
)

/** The groups a kid can filter by. */
enum class ItemGroup { Battle, HeroAndPet, Snacks, Collectibles, Looks }

/** What a kid does with an item after getting it. */
enum class ItemUse {
    /** Used in the next brushing battle, one at a time. */
    Battle,

    /** Makes every Minty Shield last longer, without choosing it. */
    Shield,

    /** Plays during battles, one at a time. */
    Music,

    /** Worn by the pet. */
    PetWears,

    /** Worn by the kid's hero. */
    HeroWears,

    /** Eaten by the pet. Can be bought again and again. */
    Feed,

    /** Styles the kid's own page, one at a time. */
    Look,

    /** A toy that waits in the pets' playground. */
    Toy,

    /** Only to have: badges, trophies, stickers and treasure. */
    Collect,
}

/** Something a kid gets with coins right away, without asking. */
data class KidItem(
    val id: String,
    val group: ItemGroup,
    val use: ItemUse,
    val title: String,
    val description: String,
    /** Null for a look, which is drawn in its [color]. */
    val picture: String?,
    val costCoins: Long,
    val costSparks: Long = 0,
    /** What it improves, in words, such as "+20% Hydro Blast Damage". */
    val bonus: String = "",
    /** The XP percent that hero gear really gives. 0 for older gear, whose [bonus] is only words. */
    val xpPercent: Int = 0,
    /** Main color of a look, as `#rrggbb`. */
    val color: String? = null,
    /** Who made it, when a parent did. */
    val madeBy: String? = null,
    val isOwned: Boolean = false,
    val isInUse: Boolean = false,
    /** Snacks left to feed. */
    val left: Int = 0,
    /** Snacks one buy gives. 0 for things that aren't eaten. */
    val perBuy: Int = 0,
    val isNew: Boolean = false,
    /** What the server's catalog calls this kind of item. */
    val ledgerKind: String,
    /** Where the pet wears it: `masks`, `capes`, `armor` or `boots`. */
    val petSlot: String? = null,
    /** What one bite of a snack gives the pet. */
    val snackGives: PetNeeds? = null,
) {
    /** Snacks can be bought again. Everything else is bought once. */
    val canBuy: Boolean get() = perBuy > 0 || !isOwned
}

interface KidShopRepository {
    fun shop(heroId: String): Flow<KidShop>

    /**
     * Asks a parent for a treat. Its points are set aside until the answer.
     * Retry with the same [tryId], so it isn't asked for twice.
     */
    suspend fun ask(heroId: String, treat: Treat, tryId: String)

    /** Pays for an item. Retry with the same [tryId], so it isn't paid for twice. */
    suspend fun buy(heroId: String, item: KidItem, tryId: String)

    /** Wears, plays, feeds or shows an item the kid has. Feeding uses one up, so it needs a [tryId] too. */
    suspend fun use(heroId: String, item: KidItem, tryId: String)
}

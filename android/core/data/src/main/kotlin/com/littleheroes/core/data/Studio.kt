package com.littleheroes.core.data

import kotlinx.coroutines.flow.Flow

/** What a parent can make for the kids. [list] is where the household keeps them, and [soldAs] how the shop sells them. */
enum class StudioKind(internal val list: String, internal val soldAs: String?) {
    Weapon("parentCustomWeapons", "digital_gear"),
    PetGear("parentCustomGear", "digital_gear"),
    Furniture("parentCustomFurniture", "hq_furniture"),
    Toy("parentCustomToys", "digital_gear"),
    Snack("parentCustomFood", "digital_gear"),
    Villain("parentCustomBosses", null),
}

/** How the kids get it. */
enum class StudioWay(internal val key: String) { Gift("instant_gift"), Shop("hero_shop"), Goal("habit_bounty") }

/** Something a parent made. */
data class StudioThing(
    val id: String,
    val kind: StudioKind,
    val name: String,
    val picture: String,
    /** Null for a villain, who just joins the brushing battle. */
    val way: StudioWay?,
    /** What it costs in the shop, or what beating a villain pays. */
    val coins: Long,
    /** The kid it is for, or null for all of them. */
    val heroId: String? = null,
)

interface StudioRepository {
    /** Newest first. Without what was taken back. */
    val things: Flow<List<StudioThing>>

    /** Nobody can get it any more. Kids keep what they have, and a gift that is still wrapped goes back. */
    suspend fun takeBack(thing: StudioThing)
}

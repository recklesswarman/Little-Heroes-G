package com.littleheroes.feature.map

import androidx.compose.ui.geometry.Offset
import com.littleheroes.core.data.IslandPlace
import com.littleheroes.core.data.IslandToy
import com.littleheroes.core.data.PlaceKind
import kotlin.math.cos
import kotlin.math.sin

/** Where the approved sketch has each toy and secret, and its picture in assets/map. */
internal val toySpots = mapOf(IslandToy.Tree to Offset(100f, 408f), IslandToy.Falls to Offset(636f, 352f), IslandToy.Chimes to Offset(522f, 92f))
private val secretSpots = mapOf(
    "shrine_orchard" to Offset(182f, 384f), "shrine_waterfall" to Offset(560f, 392f), "shrine_anvil" to Offset(330f, 140f),
    "shrine_rune_circle" to Offset(498f, 216f), "shrine_birdsong_glade" to Offset(96f, 506f), "shrine_rabbit_burrow" to Offset(196f, 470f),
    "shrine_coral_reef" to Offset(492f, 470f), "shrine_message_bottle" to Offset(600f, 506f), "shrine_lava_geode" to Offset(230f, 268f),
    "shrine_dragon_roost" to Offset(112f, 232f), "shrine_aurora_pool" to Offset(590f, 244f), "shrine_comet_shard" to Offset(430f, 150f),
    "shrine_blossom_ring" to Offset(290f, 410f), "shrine_sunbeam_tidepool" to Offset(690f, 470f), "shrine_harvest_ember" to Offset(320f, 272f),
    "shrine_frozen_aurora" to Offset(706f, 238f),
)

internal val IslandToy.picture get() = "file:///android_asset/map/${name.lowercase()}.svg"

/** Null for a secret that is newer than this app. */
internal val IslandPlace.picture: String? get() = when (kind) {
    PlaceKind.Secret -> id.takeIf { it in secretSpots }?.let { "file:///android_asset/map/${it.removePrefix("shrine_")}.svg" }
    PlaceKind.Chest -> "file:///android_asset/map/chest.svg"
    PlaceKind.Landmark -> "file:///android_asset/map/${if (look == "hearth_cabin") "cabin" else "landmark"}.svg"
}

/**
 * Where each place is on the flat island. The web's 3D island tells where a parent put something; it moves aside
 * for whatever is already there. Without room anywhere it isn't shown, which takes dozens of gifts.
 */
internal fun spotsFor(places: List<IslandPlace>): Map<IslandPlace, Offset> {
    val spots = LinkedHashMap<IslandPlace, Offset>()
    for (place in places) secretSpots[place.id]?.let { spots[place] = it }
    // Also clear of other seasons' secrets, so that gifts stay put all year.
    val taken = (toySpots.values + secretSpots.values).toMutableList()
    for (place in places) {
        if (place in spots) continue
        val spot = freeSpot(Offset((387f + place.east * 7f).coerceIn(WEST, EAST), (305f - place.north * 5.2f).coerceIn(NORTH, SOUTH)), taken) ?: continue
        spots[place] = spot
        taken += spot
    }
    return spots
}

/** The nearest one, looking in wider and wider circles. */
private fun freeSpot(wish: Offset, taken: List<Offset>): Offset? {
    for (ring in 0..90) for (turn in 0 until 16) {
        val angle = turn * Math.PI / 8
        val spot = wish + Offset((cos(angle) * ring * 8).toFloat(), (sin(angle) * ring * 8).toFloat())
        if (spot.x in WEST..EAST && spot.y in NORTH..SOUTH && taken.none { (it - spot).getDistance() < ROOM }) return spot
    }
    return null
}

private const val WEST = 90f
private const val EAST = 690f
private const val NORTH = 100f
private const val SOUTH = 530f

/** Between the middles of two places, so that no two lie on each other, and a tap finds the nearest on a phone too. */
internal const val ROOM = 74f

package com.littleheroes.core.pictures

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.min
import com.littleheroes.core.data.GearPart
import com.littleheroes.core.data.PetGear

/** The app's own drawings, for gear the web has only a sign for. */
private val drawnGear = setOf(
    "cowl_hero", "crown_golden_horn", "goggles_aviator", "tiara_phoenix", "visor_cyber_tech",
    "cape_classic", "wings_meteor", "jetpack_boosters", "cloak_moonlight",
    "collar_titan", "plate_golden_crest", "harness_power_gem", "exosuit_cyber_plate",
    "boots_speed_neon", "bands_sparkle_ankle", "pads_lava_stomp", "boots_quantum_striders",
)

fun gearPicture(gear: PetGear): String = if (gear.id in drawnGear) "file:///android_asset/pets/${gear.id}.svg" else gear.picture

/** What a pet has on, by part. */
fun List<PetGear>.worn(): Map<GearPart, String> = filter { it.isWorn }.associate { it.part to gearPicture(it) }

/** The middle of a thing and its width, in parts of the pet's picture. */
internal data class Spot(val x: Float, val y: Float, val width: Float)

internal data class Fit(val head: Spot, val back: Spot, val chest: Spot, val feet: Spot)

private fun fit(headX: Float, headY: Float, backX: Float, backY: Float, chestX: Float, chestY: Float, feetX: Float, feetY: Float = 0.9f) =
    Fit(Spot(headX, headY + 0.03f, 0.26f), Spot(backX, backY, 0.42f), Spot(chestX, chestY, 0.24f), Spot(feetX, feetY, 0.3f))

/** Set by eye on each pet's picture. */
internal val petFits = mapOf(
    "aero" to fit(.45f, .15f, .70f, .48f, .42f, .52f, .45f),
    "barnaby" to fit(.50f, .07f, .68f, .47f, .50f, .53f, .52f),
    "blaze" to fit(.37f, .22f, .66f, .52f, .35f, .68f, .48f),
    "boulder" to fit(.57f, .08f, .74f, .30f, .57f, .40f, .54f),
    "brachio" to fit(.28f, .07f, .54f, .62f, .33f, .68f, .45f),
    "chomper" to fit(.53f, .07f, .30f, .50f, .50f, .47f, .46f),
    "cosmo" to fit(.72f, .07f, .36f, .36f, .66f, .46f, .55f),
    "dippy" to fit(.78f, .07f, .33f, .52f, .75f, .60f, .55f),
    "fang" to fit(.49f, .09f, .72f, .58f, .45f, .58f, .47f),
    "gnasher" to fit(.38f, .09f, .68f, .50f, .38f, .58f, .38f),
    "hydra" to fit(.50f, .07f, .72f, .65f, .52f, .66f, .50f),
    "kira" to fit(.63f, .10f, .33f, .58f, .70f, .67f, .58f),
    "leo" to fit(.42f, .05f, .66f, .58f, .38f, .62f, .48f),
    "luna" to fit(.55f, .10f, .33f, .50f, .58f, .65f, .45f, .86f),
    "ollie" to fit(.46f, .07f, .68f, .55f, .45f, .50f, .47f),
    "pterry" to fit(.25f, .18f, .68f, .40f, .35f, .62f, .35f),
    "raptor" to fit(.28f, .09f, .62f, .40f, .42f, .62f, .60f, .86f),
    "rex" to fit(.63f, .07f, .33f, .48f, .60f, .53f, .48f, .86f),
    "scout" to fit(.50f, .07f, .72f, .58f, .50f, .60f, .50f),
    "shadow" to fit(.50f, .07f, .68f, .58f, .50f, .52f, .50f),
    "sparky" to fit(.50f, .10f, .28f, .55f, .55f, .60f, .50f),
    "spino" to fit(.22f, .24f, .64f, .38f, .33f, .65f, .45f),
    "stego" to fit(.22f, .48f, .55f, .28f, .35f, .70f, .48f),
    "stripe" to fit(.50f, .07f, .70f, .58f, .50f, .60f, .50f),
)

/** For a pet that parents made, which has no places of its own. */
private val anyPet = fit(.50f, .10f, .70f, .50f, .50f, .60f, .50f)

internal fun fitOf(picture: String) = petFits[picture.substringAfterLast('/').substringBeforeLast('.')] ?: anyPet

/** A pet in what it wears. What is on its back shows from behind it. */
@Composable
fun DressedPet(picture: String, wears: Map<GearPart, String>, modifier: Modifier = Modifier) {
    if (wears.isEmpty()) return PetPicture(picture, modifier)
    val fit = fitOf(picture)
    BoxWithConstraints(modifier, Alignment.Center) {
        val side = min(maxWidth, maxHeight)
        Box(Modifier.size(side)) {
            @Composable
            fun on(part: GearPart, spot: Spot) {
                val thing = wears[part] ?: return
                WebPicture(thing, null, Modifier.offset(side * (spot.x - spot.width / 2), side * (spot.y - spot.width / 2)).size(side * spot.width))
            }
            on(GearPart.Back, fit.back)
            PetPicture(picture, Modifier.fillMaxSize())
            on(GearPart.Chest, fit.chest)
            on(GearPart.Feet, fit.feet)
            on(GearPart.Head, fit.head)
        }
    }
}

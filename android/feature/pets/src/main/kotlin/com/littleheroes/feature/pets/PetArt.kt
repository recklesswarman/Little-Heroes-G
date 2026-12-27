package com.littleheroes.feature.pets

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.MagicEgg
import com.littleheroes.core.data.Pet
import com.littleheroes.core.data.PetGear
import com.littleheroes.core.data.PetSnack
import com.littleheroes.core.data.PetToy
import com.littleheroes.core.pictures.KidColors
import com.littleheroes.core.pictures.WebPicture

/** Behind a pet's picture, which has a dark edge of its own. */
private val petBack = Color(0xFF0D1826)

/** What a card or the panel shows. */
internal sealed interface Art {
    data class Animal(val picture: String) : Art
    data class Thing(val picture: String) : Art
    data class Land(val id: String) : Art
}

private fun drawn(name: String) = "file:///android_asset/pets/$name.svg"

internal fun Pet.art() = Art.Animal(picture)
internal fun MagicEgg.art(tapsLeft: Int) = Art.Thing(drawn("egg_${tapsLeft.coerceIn(1, TAPS)}"))
internal val sponge = Art.Thing(drawn("sponge"))
internal fun PetToy.art() = Art.Thing(picture)

/** The app's own drawings, for things the web has only a sign for. */
private val drawnSnacks = setOf("glacier_mint_pop", "forge_pretzel", "dune_date_cluster", "moonlit_pear")
private val drawnGear = setOf(
    "cowl_hero", "crown_golden_horn", "goggles_aviator", "tiara_phoenix", "visor_cyber_tech",
    "cape_classic", "wings_meteor", "jetpack_boosters", "cloak_moonlight",
    "collar_titan", "plate_golden_crest", "harness_power_gem", "exosuit_cyber_plate",
    "boots_speed_neon", "bands_sparkle_ankle", "pads_lava_stomp", "boots_quantum_striders",
)

internal fun PetSnack.art() = Art.Thing(if (id in drawnSnacks) drawn(id) else picture)
internal fun PetGear.art() = Art.Thing(if (id in drawnGear) drawn(id) else picture)

/** The words beside it say what it is. */
@Composable
internal fun ArtBox(art: Art, modifier: Modifier = Modifier, space: Dp = 10.dp) {
    when (art) {
        is Art.Animal -> Box(modifier.background(petBack), Alignment.Center) { PetPicture(art.picture, Modifier.fillMaxSize()) }
        is Art.Thing -> Box(modifier.background(KidColors.pictureBack).padding(space), Alignment.Center) {
            WebPicture(art.picture, null, Modifier.fillMaxSize())
        }
        is Art.Land -> Box(modifier.background(KidColors.pictureBack).clipToBounds()) {
            WebPicture(drawn(art.id), null, Modifier.fillMaxSize(), ContentScale.Crop)
        }
    }
}

/** A pet without the corners of its picture, so it stands in the scene behind it. */
@Composable
internal fun PetPicture(picture: String, modifier: Modifier = Modifier) {
    Box(modifier, Alignment.Center) {
        WebPicture(
            picture, null,
            Modifier.aspectRatio(1f, matchHeightConstraintsFirst = true)
                .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
                .drawWithContent {
                    drawContent()
                    drawRect(
                        Brush.radialGradient(0.66f to Color.Black, 0.98f to Color.Transparent, center = center, radius = size.minDimension / 2),
                        blendMode = BlendMode.DstIn,
                    )
                },
        )
    }
}

/** A field at night, and the dark the pet's picture fades into. */
@Composable
internal fun BoxScope.NightField() {
    Canvas(Modifier.matchParentSize()) {
        drawRect(Color(0xFF12304A))
        // Drawn on a sheet of 774 by 396 that fills the whole scene.
        val unit = maxOf(size.width / 774, size.height / 396)
        val left = (size.width - 774 * unit) / 2
        val top = (size.height - 396 * unit) / 2
        fun at(x: Float, y: Float) = Offset(left + x * unit, top + y * unit)
        drawCircle(Color(0xFFFFE9B8), 26 * unit, at(292f, 40f))
        for ((x, y) in listOf(330f to 100f, 470f to 34f, 600f to 60f, 262f to 130f, 560f to 130f)) drawCircle(Color(0xFFCFE6FF), 3 * unit, at(x, y))
        fun hill(color: Color, start: Float, a: Offset, b: Offset, top: Offset, c: Offset, end: Offset) = drawPath(
            Path().apply {
                at(0f, start).let { moveTo(it.x, it.y) }
                cubicTo(at(a.x, a.y).x, at(a.x, a.y).y, at(b.x, b.y).x, at(b.x, b.y).y, at(top.x, top.y).x, at(top.x, top.y).y)
                quadraticTo(at(c.x, c.y).x, at(c.x, c.y).y, at(end.x, end.y).x, at(end.x, end.y).y)
                lineTo(size.width, size.height)
                lineTo(0f, size.height)
                close()
            },
            color,
        )
        hill(Color(0xFF17513F), 250f, Offset(120f, 190f), Offset(230f, 240f), Offset(380f, 216f), Offset(640f, 170f), Offset(774f, 216f))
        hill(Color(0xFF1F6B4C), 304f, Offset(160f, 264f), Offset(320f, 320f), Offset(480f, 294f), Offset(690f, 274f), Offset(774f, 294f))
    }
}

/** Night around the pet, a little larger than its picture. */
internal fun Modifier.petShade(): Modifier = drawWithContent {
    drawCircle(
        Brush.radialGradient(0.56f to Color(0xFF0B1422), 1f to Color.Transparent, center = center, radius = size.minDimension * 0.56f),
        radius = size.minDimension * 0.56f,
    )
    drawContent()
}

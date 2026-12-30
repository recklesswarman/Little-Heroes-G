package com.littleheroes.feature.pets

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.MagicEgg
import com.littleheroes.core.data.Pet
import com.littleheroes.core.data.PetGear
import com.littleheroes.core.data.PetSnack
import com.littleheroes.core.data.PetToy
import com.littleheroes.core.pictures.KidColors
import com.littleheroes.core.pictures.PetPicture
import com.littleheroes.core.pictures.groundShadow
import com.littleheroes.core.pictures.isCutOut
import com.littleheroes.core.pictures.WebPicture
import com.littleheroes.core.pictures.gearPicture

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

/** The app's own drawings, for snacks the web has only a sign for. */
private val drawnSnacks = setOf("glacier_mint_pop", "forge_pretzel", "dune_date_cluster", "moonlit_pear")
internal fun PetSnack.art() = Art.Thing(if (id in drawnSnacks) drawn(id) else picture)
internal fun PetGear.art() = Art.Thing(gearPicture(this))

/** The words beside it say what it is. */
@Composable
internal fun ArtBox(art: Art, modifier: Modifier = Modifier, space: Dp = 10.dp) {
    when (art) {
        is Art.Animal -> Box(modifier.background(if (isCutOut(art.picture)) KidColors.pictureBack else petBack), Alignment.Center) {
            PetPicture(art.picture, Modifier.fillMaxSize().padding(if (isCutOut(art.picture)) space else 0.dp))
        }
        is Art.Thing -> Box(modifier.background(KidColors.pictureBack).padding(space), Alignment.Center) {
            WebPicture(art.picture, null, Modifier.fillMaxSize())
        }
        is Art.Land -> Box(modifier.background(KidColors.pictureBack).clipToBounds()) {
            WebPicture(drawn(art.id), null, Modifier.fillMaxSize(), ContentScale.Crop)
        }
    }
}

/** Where the pet stands. A pet that parents made has a picture with a back of its own, so it gets [petShade]. */
@Composable
internal fun Modifier.petGround(picture: String, space: Dp): Modifier =
    if (isCutOut(picture)) padding(space).groundShadow() else petShade()

/** Night around the pet, a little larger than its picture. */
private fun Modifier.petShade(): Modifier = drawWithContent {
    drawCircle(
        Brush.radialGradient(0.56f to Color(0xFF0B1422), 1f to Color.Transparent, center = center, radius = size.minDimension * 0.56f),
        radius = size.minDimension * 0.56f,
    )
    drawContent()
}

package com.littleheroes.core.pictures

import android.content.Context
import android.content.res.AssetManager
import android.graphics.Bitmap
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import java.io.IOException

/**
 * A pet that stands in the scene behind it, with its feet on the lower edge. A pet that parents
 * made has no cut-out, so its picture loses its corners instead.
 */
@Composable
fun PetPicture(picture: String, modifier: Modifier = Modifier) {
    val cutout = rememberCutout(picture)
    Box(modifier, Alignment.Center) {
        if (cutout != null) WebPicture(cutout, null, Modifier.fillMaxSize())
        else WebPicture(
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

/** False for a pet that parents made. Its picture has a back of its own, which needs a frame or a shade. */
@Composable
fun isCutOut(picture: String): Boolean = rememberCutout(picture) != null

/** The pet as points in memory, for a game that draws each frame itself. Null when it can't be read. */
suspend fun loadPetPicture(context: Context, picture: String, size: Int): Bitmap? =
    loadWebPicture(context, cutoutOf(context.assets, picture) ?: picture, size)

@Composable
private fun rememberCutout(picture: String): String? {
    val assets = LocalContext.current.assets
    return remember(assets, picture) { cutoutOf(assets, picture) }
}

/** The web's own pets are in `assets/cutouts`, under the same name. */
internal fun cutoutOf(assets: AssetManager, picture: String): String? {
    val source = pictureSource(assets, picture)
    val pets = "file:///android_asset/web/assets/pets/"
    if (!source.startsWith(pets)) return null
    val path = "cutouts/${source.removePrefix(pets)}"
    return try {
        assets.open(path).close()
        "file:///android_asset/$path"
    } catch (_: IOException) {
        null
    }
}

/** A soft shadow on the ground, for something that stands on the lower edge. */
fun Modifier.groundShadow(): Modifier = drawBehind {
    val ground = Offset(size.width / 2, size.height * 0.97f)
    val radius = size.width * 0.44f
    scale(1f, 0.16f, ground) {
        drawOval(
            Brush.radialGradient(0.3f to Color(0x80000000), 1f to Color.Transparent, center = ground, radius = radius),
            Offset(ground.x - radius, ground.y - radius), Size(radius * 2, radius * 2),
        )
    }
}

package com.littleheroes.feature.shop

import androidx.annotation.DrawableRes
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.KidItem
import com.littleheroes.core.data.Treat
import com.littleheroes.core.pictures.KidColors
import com.littleheroes.core.pictures.WebPicture

/** The picture for one of the web's icon names. A name without its own picture is a present. */
@DrawableRes
internal fun treatPicture(icon: String, title: String): Int = when (icon) {
    "tv", "sports_esports", "videogame_asset", "tablet", "smartphone" -> R.drawable.shop_treat_screen
    "movie", "theaters", "local_movies" -> R.drawable.shop_treat_movie
    "park", "forest", "attractions" -> R.drawable.shop_treat_park
    "icecream" -> R.drawable.shop_treat_icecream
    "hotel", "bed", "bedtime", "nightlight" -> R.drawable.shop_treat_night
    "local_pizza", "restaurant", "fastfood" -> R.drawable.shop_treat_pizza
    "stars", "star" -> R.drawable.shop_treat_star
    "cookie", "cake", "bakery_dining" -> R.drawable.shop_treat_bake
    // The parent's list of icons has none for baking.
    else -> if (Regex("""\bbak(e|ing)\b""", RegexOption.IGNORE_CASE).containsMatchIn(title)) R.drawable.shop_treat_bake else R.drawable.shop_treat_gift
}

@Composable
internal fun TreatPicture(treat: Treat, modifier: Modifier = Modifier) {
    val drawn = @Composable { Image(painterResource(treatPicture(treat.icon, treat.title)), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
    Box(modifier) {
        // Under a parent's own picture, so there is something to see while it loads.
        drawn()
        treat.picture?.let { WebPicture(it, null, Modifier.fillMaxSize(), ContentScale.Crop) }
    }
}

@Composable
internal fun ItemPicture(item: KidItem, modifier: Modifier = Modifier) {
    Box(modifier.background(KidColors.pictureBack).padding(8.dp), contentAlignment = Alignment.Center) {
        val picture = item.picture
        if (picture != null) WebPicture(picture, null, Modifier.fillMaxSize()) else LookPicture(lookColor(item.color), Modifier.fillMaxSize())
    }
}

internal fun lookColor(hex: String?): Color = hex?.removePrefix("#")?.toLongOrNull(16)?.let { Color(0xFF000000 or it) } ?: Color(0xFF2ECC71)

/** A little page in the look's own color. */
@Composable
private fun LookPicture(color: Color, modifier: Modifier) {
    Box(modifier, contentAlignment = Alignment.Center) {
        Canvas(Modifier.aspectRatio(1f, matchHeightConstraintsFirst = true)) {
            // Drawn on a 100 by 100 sheet.
            val unit = size.minDimension / 100
            fun box(x: Float, y: Float, w: Float, h: Float, round: Float, fill: Color) =
                drawRoundRect(fill, Offset(x * unit, y * unit), Size(w * unit, h * unit), CornerRadius(round * unit))
            box(6f, 14f, 88f, 72f, 9f, lerp(color, Color.Black, 0.82f))
            drawRoundRect(color, Offset(6 * unit, 14 * unit), Size(88 * unit, 72 * unit), CornerRadius(9 * unit), Stroke(3 * unit))
            drawCircle(lerp(color, Color.White, 0.2f), 11 * unit, Offset(29 * unit, 39 * unit))
            box(48f, 32f, 34f, 6f, 3f, lerp(color, Color.White, 0.2f))
            box(48f, 43f, 22f, 6f, 3f, color)
            box(18f, 62f, 28f, 13f, 5f, color)
            box(54f, 62f, 28f, 13f, 5f, color.copy(alpha = 0.55f))
        }
    }
}

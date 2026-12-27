package com.littleheroes.feature.arcade

import android.content.Context
import android.content.res.AssetManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.RadialGradient
import android.graphics.Rect
import android.graphics.Shader
import androidx.annotation.DrawableRes
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.core.graphics.createBitmap
import androidx.core.graphics.drawable.toBitmap
import com.littleheroes.core.pictures.kidTitle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.IOException
import kotlin.math.PI
import kotlin.math.max
import kotlin.math.sin

/** Colors that only the arcade's sketches use. */
internal object ArcadeColors {
    val best = Color(0xFFFFC145)
    val second = Color(0xFFCFD8E4)
    val third = Color(0xFFD98A58)
    val spark = Color(0xFFE6B3FF)
    val heart = Color(0xFFFF7A7A)
    val lostHeart = Color(0xFF33424F)
    val scoreBack = Color(0xFF0D1C2A)
    val glass = Color(0xDB09141E)
    val say = Color.White
    val sayInk = Color(0xFF12202C)
    val card = Color(0xFF2B4F74)
    val key = Color(0xFF24425E)
    val red = Color(0xFFEF4444)
    val blue = Color(0xFF2F86C8)
    val yellow = Color(0xFFF1C40F)
    val green = Color(0xFF2ECC71)
    val night = Color(0xFF0D1C33)
}

/** A round 48dp or larger button with one picture. */
@Composable
internal fun RoundButton(
    @DrawableRes icon: Int,
    description: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    size: Dp = 56.dp,
    shape: Shape = CircleShape,
    color: Color = MaterialTheme.colorScheme.surfaceContainer,
    ink: Color = MaterialTheme.colorScheme.onSurface,
    iconSize: Dp = 26.dp,
) {
    Surface(onClick, modifier.size(size).semantics { contentDescription = description }, shape = shape, color = color, contentColor = ink) {
        Box(contentAlignment = Alignment.Center) { Icon(painterResource(icon), null, Modifier.size(iconSize)) }
    }
}

/** A dark rounded box in the bar above a game. */
@Composable
internal fun Badge(description: String, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Row(
        modifier.clearAndSetSemantics { contentDescription = description }
            .background(MaterialTheme.colorScheme.surfaceContainer, RoundedCornerShape(28.dp))
            .heightIn(min = 56.dp).padding(horizontal = 18.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) { content() }
}

/** An amount with its picture, such as "5 to 15" coins. */
@Composable
internal fun Amount(@DrawableRes icon: Int, text: String, spoken: String, ink: Color, size: TextUnit = 18.sp) {
    Row(
        Modifier.clearAndSetSemantics { contentDescription = spoken },
        horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(painterResource(icon), null, Modifier.size((size.value * 1.15f).dp), tint = ink)
        Text(text, color = ink, style = kidTitle(size))
    }
}

/** A white bubble with a hint. TalkBack reads it when it changes. */
@Composable
internal fun Say(text: String, modifier: Modifier = Modifier, size: TextUnit = 19.sp) {
    Text(
        text,
        modifier.semantics { liveRegion = LiveRegionMode.Polite }
            .background(ArcadeColors.say, RoundedCornerShape(26.dp)).padding(horizontal = 22.dp, vertical = 12.dp),
        color = ArcadeColors.sayInk, textAlign = TextAlign.Center, style = kidTitle(size),
    )
}

@Composable
internal fun Bar(part: Float, color: Color, modifier: Modifier = Modifier, height: Dp = 16.dp) {
    val shape = RoundedCornerShape(height / 2)
    Box(modifier.fillMaxWidth().height(height).clip(shape).background(MaterialTheme.colorScheme.surfaceContainerHighest)) {
        Box(Modifier.fillMaxHeight().fillMaxWidth(part.coerceIn(0f, 1f)).background(color, shape))
    }
}

/** The best three scores in gold, silver and bronze. */
@Composable
internal fun BestScores(title: String, scores: List<Int>, modifier: Modifier = Modifier) {
    val inks = listOf(ArcadeColors.best, ArcadeColors.second, ArcadeColors.third)
    val spoken = "$title: ${scores.joinToString()}"
    Row(
        modifier.clearAndSetSemantics { contentDescription = spoken },
        horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(title, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyLarge)
        scores.zip(inks).forEach { (score, ink) ->
            Text(
                score.toString(), Modifier.background(ArcadeColors.scoreBack, RoundedCornerShape(16.dp)).padding(horizontal = 12.dp, vertical = 5.dp),
                color = ink, style = kidTitle(17.sp),
            )
        }
    }
}

/** How the pet moves for a moment. */
internal enum class Pose { Up, Spin, Side, Grow }

internal class Poser {
    var pose = Pose.Up
        private set
    var count by mutableIntStateOf(0)
        private set

    fun strike(next: Pose) {
        pose = next
        count++
    }
}

/** Plays the pose once. Android's "remove animations" setting makes it end at once. */
@Composable
internal fun Modifier.posed(poser: Poser): Modifier {
    val progress = remember { Animatable(0f) }
    LaunchedEffect(poser.count) {
        if (poser.count == 0) return@LaunchedEffect
        progress.snapTo(0f)
        progress.animateTo(1f, tween(650))
    }
    return graphicsLayer {
        val swing = sin(progress.value * PI).toFloat()
        when (poser.pose) {
            Pose.Up -> translationY = -36.dp.toPx() * swing
            Pose.Spin -> rotationZ = 360f * progress.value
            Pose.Side -> {
                translationX = 24.dp.toPx() * swing
                rotationZ = 8f * swing
            }
            Pose.Grow -> {
                scaleX = 1f + 0.14f * swing
                scaleY = scaleX
                rotationZ = -6f * swing
            }
        }
    }
}

/** One of the arcade's drawings as a finished picture, so that a game frame only has to copy it. */
@Composable
internal fun rememberSprite(@DrawableRes id: Int, size: Dp): ImageBitmap {
    val context = LocalContext.current
    val pixels = with(LocalDensity.current) { size.roundToPx() }
    return remember(id, pixels) { sprite(context, id, pixels) }
}

private fun sprite(context: Context, @DrawableRes id: Int, pixels: Int): ImageBitmap {
    val drawing = checkNotNull(ContextCompat.getDrawable(context, id))
    return drawing.toBitmap(max(1, pixels), max(1, pixels * drawing.intrinsicHeight / drawing.intrinsicWidth)).asImageBitmap()
}

/** The pet, fading out at the edges of its photo. Null for the moment it takes to load. */
@Composable
internal fun rememberPet(pet: ArcadePet, size: Dp): ImageBitmap? {
    val assets = LocalContext.current.assets
    val pixels = with(LocalDensity.current) { size.roundToPx() }
    val picture by produceState<ImageBitmap?>(null, pet, pixels) {
        value = withContext(Dispatchers.Default) { petPicture(assets, pet.picture, pixels) }
    }
    return picture
}

@Composable
internal fun PetPicture(pet: ArcadePet, size: Dp, modifier: Modifier = Modifier) {
    val picture = rememberPet(pet, size)
    Box(modifier.size(size)) {
        if (picture != null) androidx.compose.foundation.Image(picture, null, Modifier.size(size), contentScale = ContentScale.Fit)
    }
}

private fun petPicture(assets: AssetManager, path: String, pixels: Int): ImageBitmap? = try {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    assets.open("web/$path").use { BitmapFactory.decodeStream(it, null, bounds) }
    val options = BitmapFactory.Options().apply {
        inSampleSize = Integer.highestOneBit(max(1, bounds.outWidth / max(1, pixels)))
    }
    assets.open("web/$path").use { BitmapFactory.decodeStream(it, null, options) }?.let { faded(it, pixels).asImageBitmap() }
} catch (_: IOException) {
    null
}

private fun faded(photo: Bitmap, pixels: Int): Bitmap {
    val out = createBitmap(pixels, pixels)
    val half = pixels / 2f
    Canvas(out).apply {
        drawBitmap(photo, null, Rect(0, 0, pixels, pixels), Paint(Paint.FILTER_BITMAP_FLAG))
        val fade = Paint().apply {
            shader = RadialGradient(
                half, half, half, intArrayOf(android.graphics.Color.BLACK, android.graphics.Color.BLACK, android.graphics.Color.TRANSPARENT),
                floatArrayOf(0f, 0.66f, 0.98f), Shader.TileMode.CLAMP,
            )
            xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_IN)
        }
        drawRect(0f, 0f, pixels.toFloat(), pixels.toFloat(), fade)
    }
    return out
}

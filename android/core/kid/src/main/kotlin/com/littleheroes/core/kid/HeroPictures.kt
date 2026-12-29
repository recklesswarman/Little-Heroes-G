package com.littleheroes.core.kid

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.layout.ContentScale
import androidx.core.graphics.createBitmap
import com.littleheroes.core.data.WEB_ORIGIN
import com.littleheroes.core.pictures.WebPicture
import com.littleheroes.core.pictures.loadWebPicture

/**
 * One of the web's own hero pictures (`KID_AVATARS` in src/data/kidAvatars.js, kept in step by
 * scratch/verify_android_faces.mjs). [url] is what the profile saves. The picture itself is inside the app.
 */
class HeroPictureChoice internal constructor(val name: String, val url: String, internal val inside: String, internal val back: Color? = null)

private const val EMOJI = "https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72"
private const val ASSETS = "file:///android_asset/avatars"

val readyMadePictures: List<HeroPictureChoice> = listOf(
    HeroPictureChoice("Dragon Explorer", "assets/avatars/dragon-explorer.svg", "$WEB_ORIGIN/assets/avatars/dragon-explorer.svg"),
    HeroPictureChoice("Cyber Scout", "assets/avatars/cyber-scout.svg", "$WEB_ORIGIN/assets/avatars/cyber-scout.svg"),
    HeroPictureChoice("Super Pup", "assets/avatars/super-pup.svg", "$WEB_ORIGIN/assets/avatars/super-pup.svg"),
    HeroPictureChoice(
        "Knight Adventurer",
        "https://lh3.googleusercontent.com/aida-public/AB6AXuAUTWERGwaJXM82ZeJ0adcNsuOm_cR4z5CXAleJ2oKcekqKsuaZZD315RkB188DDt6fevx8guS2V20knvs93SzLKjox7deSVry-" +
            "v8kiyTM-H0Kg5vmB8inoBoKz2SqYnVzUKVk9uulAHGfsUmnIs4VI7GkWcmmfE2gvPnoehqZqjhxHZuHz9Tqs_Omja5bwoX9aPmW8Xf63V9KIQsux3ucTJHZBdI2U8eRyOy7bO0XQMqe2BNGXc3SoWg",
        "$ASSETS/knight.webp",
    ),
    HeroPictureChoice("Shadow Ninja Scout", "$EMOJI/1f977.png", "$ASSETS/1f977.svg", Color(0xFF5F86A8)),
    HeroPictureChoice("Mystic Spell Sage", "$EMOJI/1f9d9.png", "$ASSETS/1f9d9.svg", Color(0xFF3F6D8F)),
    HeroPictureChoice("Turbo Robot Guardian", "$EMOJI/1f916.png", "$ASSETS/1f916.svg", Color(0xFFFFD9A0)),
    HeroPictureChoice("Brave Lion Champion", "$EMOJI/1f981.png", "$ASSETS/1f981.svg", Color(0xFF7FC6A0)),
    HeroPictureChoice("Soaring Falcon Ranger", "$EMOJI/1f985.png", "$ASSETS/1f985.svg", Color(0xFF4F9FC9)),
)

/** The ready-made picture at this address, if it is one. Web addresses can be whole or start at the site. */
fun readyMadePicture(url: String?): HeroPictureChoice? = readyMadePictures.find { it.url == url || "$WEB_ORIGIN/${it.url}" == url }

/** Whatever picture a kid has: a photo, a drawn face or a ready-made one. Clip it to the shape you need. */
@Composable
fun HeroPicture(url: String, modifier: Modifier = Modifier) {
    val ready = readyMadePicture(url)
    if (ready?.back == null) {
        WebPicture(ready?.inside ?: url, null, modifier, ContentScale.Crop)
    } else {
        // An emoji has no back of its own.
        Box(modifier.background(ready.back), Alignment.Center) { WebPicture(ready.inside, null, Modifier.fillMaxSize(0.76f)) }
    }
}

/** The same picture as a square of [side] points, for places without Compose. Null when it can't be read. */
suspend fun loadHeroPicture(context: Context, url: String, side: Int): Bitmap? {
    val ready = readyMadePicture(url)
    val part = if (ready?.back == null) 1f else 0.76f
    val picture = loadWebPicture(context, ready?.inside ?: url, side) ?: return null
    val square = createBitmap(side, side)
    val canvas = Canvas(square)
    ready?.back?.let { canvas.drawColor(it.toArgb()) }
    // Fills the square, or that part of it, and cuts off what sticks out.
    val scale = side * part / minOf(picture.width, picture.height)
    val width = picture.width * scale
    val height = picture.height * scale
    val place = RectF((side - width) / 2, (side - height) / 2, (side + width) / 2, (side + height) / 2)
    canvas.drawBitmap(picture, null, place, Paint(Paint.FILTER_BITMAP_FLAG))
    return square
}

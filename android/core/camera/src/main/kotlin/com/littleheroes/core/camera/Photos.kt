package com.littleheroes.core.camera

import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import androidx.core.graphics.scale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.util.Base64
import kotlin.math.roundToInt

/** The web's size in `compressImage` (src/services/aiVisionChoreService.js). */
private const val LONGEST_SIDE = 1024
private const val QUALITY = 82
private const val HERO_SIDE = 256
private const val HERO_QUALITY = 85

/** A picked photo, upright and no larger than needed. Fails with an [IOException] when it can't be read. */
suspend fun loadPhoto(context: Context, uri: Uri): Bitmap = withContext(Dispatchers.IO) {
    try {
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, info, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            val (width, height) = fitted(info.size.width, info.size.height)
            decoder.setTargetSize(width, height)
        }
    } catch (e: SecurityException) {
        throw IOException(e)
    }
}

fun Bitmap.fitted(): Bitmap {
    val (width, height) = fitted(width, height)
    return if (width == this.width && height == this.height) this else scale(width, height)
}

/** Encoded again, so nothing the camera wrote into the file, such as the place, goes along. */
suspend fun Bitmap.toJpeg(): ByteArray = withContext(Dispatchers.Default) {
    ByteArrayOutputStream().also { fitted().compress(Bitmap.CompressFormat.JPEG, QUALITY, it) }.toByteArray()
}

/** The middle of the photo as a hero picture, small enough to keep in the profile: `processProfilePhoto` in src/utils/photoUploader.js. */
suspend fun Bitmap.toHeroPicture(): String = withContext(Dispatchers.Default) {
    val side = minOf(width, height)
    val square = Bitmap.createBitmap(this@toHeroPicture, (width - side) / 2, (height - side) / 2, side, side).scale(HERO_SIDE, HERO_SIDE)
    val jpeg = ByteArrayOutputStream().also { square.compress(Bitmap.CompressFormat.JPEG, HERO_QUALITY, it) }.toByteArray()
    "data:image/jpeg;base64," + Base64.getEncoder().encodeToString(jpeg)
}

private fun fitted(width: Int, height: Int): Pair<Int, Int> {
    val scale = minOf(1f, LONGEST_SIDE.toFloat() / maxOf(width, height))
    return (width * scale).roundToInt().coerceAtLeast(1) to (height * scale).roundToInt().coerceAtLeast(1)
}

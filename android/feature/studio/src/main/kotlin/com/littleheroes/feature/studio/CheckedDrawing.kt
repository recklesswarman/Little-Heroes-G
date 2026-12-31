package com.littleheroes.feature.studio

import android.graphics.Bitmap
import androidx.core.graphics.createBitmap
import androidx.core.graphics.scale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import kotlin.math.roundToInt

/** A drawing that passed the check: without its paper as a PNG, and with it as a small JPEG for the server. */
internal class CheckedDrawing(val cut: ByteArray, val sheet: ByteArray)

/** Null when it doesn't look like a drawing, and also when that can't be told. Both pictures are encoded anew, without the camera's data. */
internal suspend fun checkedDrawing(part: Bitmap): CheckedDrawing? = withContext(Dispatchers.Default) {
    try {
        val points = IntArray(part.width * part.height).also { part.getPixels(it, 0, part.width, 0, 0, part.width, part.height) }
        if (!looksLikeDrawing(points, part.width, part.height)) return@withContext null
        val cut = createBitmap(part.width, part.height)
        cut.setPixels(withoutPaper(points, part.width, part.height) ?: return@withContext null, 0, part.width, 0, 0, part.width, part.height)
        val scale = minOf(1f, SENT_SIDE / maxOf(part.width, part.height))
        val small = part.scale((part.width * scale).roundToInt().coerceAtLeast(1), (part.height * scale).roundToInt().coerceAtLeast(1))
        CheckedDrawing(cut.bytes(Bitmap.CompressFormat.PNG), small.bytes(Bitmap.CompressFormat.JPEG))
    } catch (_: RuntimeException) {
        null
    } catch (_: OutOfMemoryError) {
        null
    }
}

private fun Bitmap.bytes(format: Bitmap.CompressFormat) = ByteArrayOutputStream().also { compress(format, 88, it) }.toByteArray()

/** The picture service takes less than 512. */
private const val SENT_SIDE = 508f

package com.littleheroes.core.data

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import androidx.core.graphics.createBitmap
import androidx.core.graphics.scale
import java.io.ByteArrayOutputStream
import java.util.Base64

/** Every chapter has two pictures. [key] is the web's name for it, [field] where a saved story keeps it. */
enum class StoryScene(internal val key: String, internal val field: String) {
    Journey("scene_a", "imageUrl"),
    BigMoment("scene_b", "imageUrlB"),
}

internal const val PAINT_PATH = "/api/story/illustration"
internal const val STUDIO_PICTURE_PATH = "/api/studio/picture"

/** The web's limit for one document is 900,000. This leaves room for the words. */
internal const val MAX_PICTURES_LENGTH = 780_000

/** What the server needs to paint [scene]. No names: the prompt describes how everyone looks. */
internal fun paintingOf(story: Fields, act: Fields, scene: StoryScene, seed: Int): Fields {
    val plan = act["scenePlan"].asFields()
    val planned = (plan?.get("scenes") as? List<*>).orEmpty().mapNotNull { it.asFields() }.find { it.text("id") == scene.key }
    val prompt = (planned?.text("detailedPrompt") ?: planned?.text("prompt")).orEmpty().replace(Regex("[\\p{Cc}<>{}`]"), " ").replace(Regex("\\s+"), " ").trim().take(1_900)
    return mapOf(
        "sessionId" to story["id"], "chapterNumber" to act["chapterNumber"], "chapterIndex" to act["chapterIndex"], "sceneType" to scene.key,
        "realmId" to story["realmId"], "realmName" to story["realmName"], "prompt" to prompt.takeIf { it.isNotEmpty() },
        // The server finds the moment to paint in the words when there is no plan.
        "chapterText" to act["text"].takeIf { prompt.isEmpty() }, "seed" to (plan?.number("seed") ?: seed.toLong()),
    ).filterValues { it != null }
}

private val inlinePicture = Regex("^data:image/(?:jpeg|png|webp);base64,(.+)$", RegexOption.DOT_MATCHES_ALL)

/** The bytes of a painted picture. Null for a drawn stand-in, because the app has better ones. */
internal fun paintedBytes(url: String?): ByteArray? = url?.let(inlinePicture::matchEntire)?.let {
    try {
        Base64.getDecoder().decode(it.groupValues[1].trim())
    } catch (_: IllegalArgumentException) {
        null
    }
}

/** A picture of at most `side` pixels, with only the upper `part` of it. Null when it isn't a picture. */
internal typealias Shrink = (bytes: ByteArray, side: Int, part: Float) -> String?

/** Small enough that a story's eight pictures fit in one document. */
internal const val PAGE_SIDE = 768

internal fun shrinkPicture(bytes: ByteArray, side: Int, part: Float): String? {
    val whole = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return null
    val picture = if (part < 1f) Bitmap.createBitmap(whole, 0, 0, whole.width, (whole.height * part).toInt().coerceAtLeast(1)) else whole
    val size = minOf(1f, side.toFloat() / maxOf(picture.width, picture.height))
    val small = if (size < 1f) picture.scale((picture.width * size).toInt().coerceAtLeast(1), (picture.height * size).toInt().coerceAtLeast(1)) else picture
    val out = ByteArrayOutputStream()
    small.compress(Bitmap.CompressFormat.JPEG, QUALITY, out)
    return "data:image/jpeg;base64," + Base64.getEncoder().encodeToString(out.toByteArray())
}

private const val QUALITY = 75

internal const val WEBP = "data:image/webp;base64,"

/**
 * A thing that a parent made. The server cuts it out of its background, and it stays see-through here: a square of [side],
 * with the thing as large as it fits, standing on a margin. When it couldn't be cut out, all of the picture is used. Null
 * when there is nothing to see.
 */
internal fun thingPicture(bytes: ByteArray, side: Int, shrink: Shrink): String? {
    val whole = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return null
    if (!whole.hasAlpha()) return shrink(bytes, side, 1f)
    val seen = whole.visiblePart() ?: return null
    // A square, so that nothing is cut off where the app shows pictures in squares.
    val margin = side * THING_MARGIN / THING_DRAWN_AT
    val size = (side - 2 * margin) / maxOf(seen.width(), seen.height())
    val square = createBitmap(side, side)
    val width = seen.width() * size
    val height = seen.height() * size
    val place = RectF((side - width) / 2, side - margin - height, (side + width) / 2, side - margin)
    Canvas(square).drawBitmap(whole, seen, place, Paint(Paint.FILTER_BITMAP_FLAG))
    val out = ByteArrayOutputStream()
    square.compress(Bitmap.CompressFormat.WEBP_LOSSY, THING_QUALITY, out)
    return WEBP + Base64.getEncoder().encodeToString(out.toByteArray())
}

/** Where something is drawn. */
private fun Bitmap.visiblePart(): Rect? {
    val seen = Rect(width, height, 0, 0)
    val row = IntArray(width)
    for (y in 0 until height) {
        getPixels(row, 0, width, 0, y, width, 1)
        val first = row.indexOfFirst { it ushr 24 > BARELY_THERE }
        if (first < 0) continue
        seen.left = minOf(seen.left, first)
        seen.right = maxOf(seen.right, row.indexOfLast { it ushr 24 > BARELY_THERE } + 1)
        seen.top = minOf(seen.top, y)
        seen.bottom = y + 1
    }
    return seen.takeUnless { it.isEmpty }
}

/** 28 pixels in a picture of 512. */
private const val THING_MARGIN = 28f
private const val THING_DRAWN_AT = 512
private const val THING_QUALITY = 85
private const val BARELY_THERE = 16

/** [story] with its [pictures] by chapter, as many as fit. */
internal fun withPictures(story: Fields, pictures: Map<Pair<Int, StoryScene>, String>): Fields {
    if (pictures.isEmpty()) return story
    var room = MAX_PICTURES_LENGTH
    val fitting = pictures.entries.sortedWith(compareBy({ it.key.first }, { it.key.second })).filter { (_, url) ->
        (url.length <= room).also { if (it) room -= url.length }
    }
    return story + ("acts" to (story["acts"] as? List<*>).orEmpty().mapIndexed { index, act ->
        act.asFields().orEmpty() + fitting.filter { it.key.first == index }.associate { it.key.second.field to it.value }
    })
}

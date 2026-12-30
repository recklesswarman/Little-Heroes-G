package com.littleheroes.feature.brushing.battle

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.fonts.Font
import android.graphics.fonts.FontFamily
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.core.graphics.createBitmap
import com.littleheroes.core.design.R
import com.littleheroes.core.pictures.loadWebPicture
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The battle's pictures, read from inside the app the first time each is needed. */
internal class AssetArt(private val context: Context, private val scope: CoroutineScope) : Art {
    private val pictures = mutableMapOf<String, Loading>()
    private var gold: Pair<Picture, Loading>? = null

    private val typeface = battleTypeface(context)

    /** Goes up when a picture has been read, for a page that draws the stage only once. */
    var loaded by mutableIntStateOf(0)
        private set

    private inner class Loading : BitmapPicture() {
        fun set(ready: Bitmap?) {
            bitmap = ready
            loaded++
        }
    }

    override fun picture(file: String): Picture = pictures.getOrPut(file) {
        Loading().also { scope.launch { it.set(loadWebPicture(context, "/assets/battle/$file", if (file.endsWith(".svg")) DRAWN else null)) } }
    }

    override fun web(url: String): Picture = pictures.getOrPut(url) {
        Loading().also {
            scope.launch {
                val read = loadWebPicture(context, url, DRAWN)
                // A weapon is sized by what can be seen of it, not by the empty room around it.
                it.set(read?.let { whole -> withContext(Dispatchers.Default) { trimmed(whole) } })
            }
        }
    }

    /** [whole] without its see-through edges. */
    private fun trimmed(whole: Bitmap): Bitmap {
        val row = IntArray(whole.width)
        var left = whole.width
        var top = whole.height
        var right = -1
        var bottom = -1
        for (y in 0 until whole.height) {
            whole.getPixels(row, 0, whole.width, 0, y, whole.width, 1)
            for (x in row.indices) {
                if (row[x] ushr 24 > FAINT) {
                    left = minOf(left, x)
                    right = maxOf(right, x)
                    top = minOf(top, y)
                    bottom = y
                }
            }
        }
        return if (right < left) whole else Bitmap.createBitmap(whole, left, top, right - left + 1, bottom - top + 1)
    }

    override fun sheet(looks: List<String>): Picture = pictures.getOrPut(looks.joinToString(" ")) {
        Loading().also { sheet ->
            scope.launch {
                val four = looks.mapNotNull { loadWebPicture(context, it, CELL) }
                // One that can't be read, and the drawn villain stays.
                if (four.size == looks.size) sheet.set(withContext(Dispatchers.Default) { twoByTwo(four) })
            }
        }
    }

    private fun twoByTwo(four: List<Bitmap>): Bitmap {
        val sheet = createBitmap(CELL * 2, CELL * 2)
        val canvas = Canvas(sheet)
        four.forEachIndexed { at, look ->
            val size = minOf(CELL.toFloat() / look.width, CELL.toFloat() / look.height)
            val left = at % 2 * CELL + (CELL - look.width * size) / 2
            val top = at / 2 * CELL + (CELL - look.height * size) / 2
            canvas.drawBitmap(look, null, RectF(left, top, left + look.width * size, top + look.height * size), Paint(Paint.FILTER_BITMAP_FLAG))
        }
        return sheet
    }

    override fun golden(picture: Picture): Picture {
        val made = gold
        if (made?.first === picture) return if (made.second.ok) made.second else picture
        val plain = (picture as BitmapPicture).bitmap ?: return picture
        val ready = Loading()
        gold = picture to ready
        scope.launch { ready.set(withContext(Dispatchers.Default) { golden(plain) }) }
        return picture
    }

    /** Whether the graphics chip draws the stage. The page says so before each frame. */
    var hasChip = false

    override fun layer(): Layer = BitmapLayer(typeface)
    override fun movingLayer(): Layer = MovingLayer(typeface) { hasChip }

    private companion object {
        /** How sharp the candy and the helpers are, in points. */
        const val DRAWN = 300
        /** A drawn villain's four pictures are each this large on the stage. */
        const val CELL = 600
        /** A dot this see-through, of 255, counts as empty. */
        const val FAINT = 24
    }
}

internal fun battleTypeface(context: Context): Typeface {
    val font = Font.Builder(context.resources, R.font.plus_jakarta_sans).setFontVariationSettings("'wght' 800").setWeight(800).build()
    return Typeface.CustomFallbackBuilder(FontFamily.Builder(font).build()).build()
}

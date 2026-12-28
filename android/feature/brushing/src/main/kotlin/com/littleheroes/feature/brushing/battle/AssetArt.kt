package com.littleheroes.feature.brushing.battle

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Typeface
import android.graphics.fonts.Font
import android.graphics.fonts.FontFamily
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

    private class Loading : BitmapPicture() {
        fun set(ready: Bitmap?) {
            bitmap = ready
        }
    }

    override fun picture(file: String): Picture = pictures.getOrPut(file) {
        Loading().also { scope.launch { it.set(loadWebPicture(context, "/assets/battle/$file", if (file.endsWith(".svg")) DRAWN else null)) } }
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
    }
}

internal fun battleTypeface(context: Context): Typeface {
    val font = Font.Builder(context.resources, R.font.plus_jakarta_sans).setFontVariationSettings("'wght' 800").setWeight(800).build()
    return Typeface.CustomFallbackBuilder(FontFamily.Builder(font).build()).build()
}

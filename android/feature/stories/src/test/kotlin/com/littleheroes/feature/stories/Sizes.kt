package com.littleheroes.feature.stories

import android.graphics.Bitmap
import java.nio.ByteBuffer

/** The room beside, or above, the kids' main navigation on a 1280 by 800 tablet. */
internal const val WIDE = "w1172dp-h800dp-land-mdpi"
internal const val TALL = "w800dp-h1180dp-port-mdpi"

/**
 * Starts the graphics library on the test's own thread. Pictures load on another one, and when that
 * is the first to need it, the whole test process can stop.
 */
internal fun startGraphics() = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).copyPixelsToBuffer(ByteBuffer.allocate(4))

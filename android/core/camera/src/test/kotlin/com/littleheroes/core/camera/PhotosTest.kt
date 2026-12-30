package com.littleheroes.core.camera

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36])
class PhotosTest {
    private fun photo(width: Int, height: Int) = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)

    @Test
    fun largePhotosShrinkAndKeepTheirShape() {
        val small = photo(4000, 3000).fitted()
        assertEquals(1024 to 768, small.width to small.height)
        val tall = photo(1000, 5000).fitted()
        assertEquals(205 to 1024, tall.width to tall.height)
        val fine = photo(640, 480)
        assertSame(fine, fine.fitted())
    }

    @Test
    fun theFileIsASmallJpeg() = runBlocking {
        val file = photo(4000, 3000).toJpeg()
        val read = BitmapFactory.Options().also { BitmapFactory.decodeByteArray(file, 0, file.size, it) }
        assertEquals("image/jpeg", read.outMimeType)
        assertEquals(1024, read.outWidth)
    }
}

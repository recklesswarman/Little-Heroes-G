package com.littleheroes.core.pictures

import android.content.res.AssetManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import coil3.decode.ImageSource
import coil3.request.Options
import coil3.size.Size
import coil3.svg.SvgDecoder
import coil3.toBitmap
import kotlinx.coroutines.runBlocking
import okio.FileSystem
import okio.buffer
import okio.source
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The pictures of shop items that are inside the app can be read, and are more than one flat color (#1035). */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36])
class ShopPicturesDecodeTest {
    private val context = RuntimeEnvironment.getApplication()

    @Test
    fun `every picture of the shop can be read`() {
        val pictures = listOf("web/assets/rewards", "web/assets/icons").flatMap { context.assets.filesIn(it) }
            .filter { it.endsWith(".svg") || it.endsWith(".webp") }
        assertTrue("only ${pictures.size} pictures", pictures.size > 150)
        val bad = pictures.mapNotNull { path -> problem(path)?.let { "$path: $it" } }
        assertEquals(emptyList<String>(), bad)
    }

    private fun problem(path: String): String? {
        val picture = try {
            read(path)
        } catch (e: Exception) {
            return e.toString()
        } ?: return "can't be read"
        val size = 32
        val small = Bitmap.createScaledBitmap(picture, size, size, true)
        val colors = IntArray(size * size).also { small.getPixels(it, 0, size, 0, 0, size, size) }.toSet()
        return if (colors.size < 3) "one flat color" else null
    }

    private fun read(path: String): Bitmap? = context.assets.open(path).use { file ->
        if (path.endsWith(".webp")) return BitmapFactory.decodeStream(file)
        val options = Options(context, size = Size(128, 128))
        runBlocking { SvgDecoder(ImageSource(file.source().buffer(), FileSystem.SYSTEM), options, scaleToDensity = false).decode() }.image.toBitmap()
    }

    private fun AssetManager.filesIn(folder: String): List<String> =
        list(folder).orEmpty().flatMap { name -> "$folder/$name".let { path -> filesIn(path).ifEmpty { listOf(path) } } }
}

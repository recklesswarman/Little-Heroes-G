package com.littleheroes.feature.brushing.battle

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.HardwareRenderer
import android.graphics.PixelFormat
import android.graphics.RenderNode
import android.media.ImageReader
import androidx.core.graphics.createBitmap
import androidx.test.core.app.ApplicationProvider
import com.littleheroes.core.pictures.loadWebPicture
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Draws battles with the real pictures. Set BATTLE_PICTURES to a folder to look at them. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BattlePicturesTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()

    /** Every picture is there at once, so each run draws the same. */
    private inner class ReadyArt(private val hasChip: Boolean) : Art {
        private val pictures = mutableMapOf<String, Picture>()
        val typeface = battleTypeface(context)
        override fun picture(file: String) = pictures.getOrPut(file) {
            BitmapPicture(requireNotNull(runBlocking { loadWebPicture(context, "/assets/battle/$file", if (file.endsWith(".svg")) 300 else null) }) { file })
        }

        override fun web(url: String) = picture(BattleData.villains[0].pic)
        override fun sheet(looks: List<String>) = picture(BattleData.villains[0].pic)
        override fun golden(picture: Picture) = pictures.getOrPut("golden") { BitmapPicture(golden((picture as BitmapPicture).bitmap!!)) }
        override fun layer() = BitmapLayer(typeface)
        override fun movingLayer() = MovingLayer(typeface) { hasChip }
    }

    /** Draws as a tablet does: the stage is written down, and the graphics chip, or what stands in for it here, paints it. */
    private class Chip(private val wide: Int, private val high: Int) : AutoCloseable {
        private val stage = RenderNode("stage").apply { setPosition(0, 0, wide, high) }
        private val paper = ImageReader.newInstance(wide, high, PixelFormat.RGBA_8888, 1)
        private val renderer = HardwareRenderer().apply {
            setSurface(paper.surface)
            setContentRoot(stage)
        }

        // In these tests the picture is there before it is painted.
        private val painted = paper.acquireNextImage()

        fun paint(onto: Bitmap, draw: (Canvas) -> Unit) {
            draw(stage.beginRecording())
            stage.endRecording()
            renderer.createRenderRequest().syncAndDraw()
            onto.copyPixelsFromBuffer(painted.planes[0].buffer.apply { rewind() })
        }

        override fun close() {
            renderer.destroy()
            painted.close()
            paper.close()
        }
    }

    private fun picture(
        name: String, boss: Int, seconds: Double, wide: Int = 1280, high: Int = 800, golden: Boolean = false, night: Boolean = false, onChip: Boolean = false,
    ): Bitmap {
        val art = ReadyArt(onChip)
        val random = Seeded(boss + 1)
        val engine = BattleEngine(
            art = art, sound = Silent, state = BattleState(boss = boss, hero = "Ace", mate = "Bo"), golden = golden, night = night, chance = random::next,
        )
        engine.fit(wide.toDouble(), high.toDouble())
        val bitmap = createBitmap(engine.W.toInt(), engine.H.toInt())
        val pen = CanvasPen(art.typeface)
        val canvas = Canvas(bitmap)
        val chip = if (onChip) Chip(bitmap.width, bitmap.height) else null
        engine.tick(1.0 / 30)
        engine.begin(60)
        for (i in 1..(seconds * 30).toInt()) {
            if (i % 30 == 0) engine.setClock((60 - i / 30).coerceAtLeast(0))
            engine.tick(1.0 / 30)
            if (i % 5 == 0) {
                val draw = { onto: Canvas ->
                    pen.start(onto)
                    engine.draw(pen)
                    pen.end()
                }
                if (chip == null) draw(canvas) else chip.paint(bitmap, draw)
            }
        }
        chip?.close()
        System.getenv("BATTLE_PICTURES")?.let { folder ->
            File(folder, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
        return bitmap
    }

    @Test
    fun drawsTheVillainAndTheWarriors() {
        for ((name, bitmap) in listOf(
            "wide" to picture("wide", boss = 0, seconds = 12.0),
            "tall" to picture("tall", boss = 5, seconds = 20.0, wide = 800, high = 1280),
            "golden" to picture("golden", boss = 3, seconds = 9.0, golden = true),
            "night" to picture("night", boss = 9, seconds = 25.0, night = true),
            "party" to picture("party", boss = 12, seconds = 68.0),
        )) {
            val points = IntArray(bitmap.width * bitmap.height).also { bitmap.getPixels(it, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height) }
            assertTrue("$name has holes", points.all { it ushr 24 == 255 })
            assertTrue("$name is nearly empty", points.distinct().size > 2000)
        }
    }

    @Test
    fun theGraphicsChipDrawsTheSameVillain() {
        for ((boss, golden) in listOf(0 to false, 3 to true)) {
            val (memory, chip) = listOf(false, true).map { onChip ->
                val bitmap = picture(if (onChip) "chip-$boss" else "memory-$boss", boss, seconds = 4.0, golden = golden, onChip = onChip)
                IntArray(bitmap.width * bitmap.height).also { bitmap.getPixels(it, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height) }
            }
            // Only along edges may a point come out a little lighter or darker.
            val others = memory.indices.count { at ->
                listOf(0, 8, 16).any { kotlin.math.abs((memory[at] ushr it and 0xFF) - (chip[at] ushr it and 0xFF)) > 24 }
            }
            assertTrue("$others of ${memory.size} points differ with villain $boss", others < memory.size / 100)
        }
    }

    @Test
    fun aGoldenVillainKeepsItsShape() {
        val plain = runBlocking { loadWebPicture(context, "/assets/battle/villain-sugar-bandit.webp") }!!
        val gold = golden(plain)
        val middle = plain.width / 4
        assertNotEquals(plain.getPixel(middle, middle), gold.getPixel(middle, middle))
        for (x in 0 until plain.width step 37) for (y in 0 until plain.height step 41) {
            assertTrue(kotlin.math.abs((plain.getPixel(x, y) ushr 24) - (gold.getPixel(x, y) ushr 24)) <= 2)
        }
    }
}

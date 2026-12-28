package com.littleheroes.feature.brushing.battle

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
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
    private inner class ReadyArt : Art {
        private val pictures = mutableMapOf<String, Picture>()
        val typeface = battleTypeface(context)
        override fun picture(file: String) = pictures.getOrPut(file) {
            BitmapPicture(requireNotNull(runBlocking { loadWebPicture(context, "/assets/battle/$file", if (file.endsWith(".svg")) 300 else null) }) { file })
        }

        override fun golden(picture: Picture) = pictures.getOrPut("golden") { BitmapPicture(golden((picture as BitmapPicture).bitmap!!)) }
        override fun layer() = BitmapLayer(typeface)
    }

    private fun picture(name: String, boss: Int, seconds: Double, wide: Int = 1280, high: Int = 800, golden: Boolean = false, night: Boolean = false): Bitmap {
        val art = ReadyArt()
        val random = Seeded(boss + 1)
        val engine = BattleEngine(
            art = art, sound = Silent, state = BattleState(boss = boss, hero = "Ace", mate = "Bo"), golden = golden, night = night, chance = random::next,
        )
        engine.fit(wide.toDouble(), high.toDouble())
        val bitmap = createBitmap(engine.W.toInt(), engine.H.toInt())
        val pen = CanvasPen(art.typeface)
        val canvas = Canvas(bitmap)
        engine.tick(1.0 / 30)
        engine.begin(60)
        for (i in 1..(seconds * 30).toInt()) {
            if (i % 30 == 0) engine.setClock((60 - i / 30).coerceAtLeast(0))
            engine.tick(1.0 / 30)
            if (i % 5 == 0) {
                pen.start(canvas)
                engine.draw(pen)
                pen.end()
            }
        }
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

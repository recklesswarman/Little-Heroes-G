package com.littleheroes.feature.studio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.hypot

class PaperCutTest {
    private val side = 400

    /** A blue ring on paper that gets darker to the right, with a gap at the top. */
    private fun ring(gap: Int): IntArray = IntArray(side * side) { at ->
        val x = at % side
        val y = at / side
        val light = 1 - 0.3 * x / side
        val isLine = hypot(x - 200.0, y - 200.0) in 95.0..107.0 && !(y < 200 && x in 200 - gap / 2 until 200 + gap / 2)
        val (red, green, blue) = if (isLine) Triple(42, 111, 219) else Triple(246, 243, 235)
        (0xff shl 24) or ((red * light).toInt() shl 16) or ((green * light).toInt() shl 8) or (blue * light).toInt()
    }

    private fun IntArray.seen(x: Int, y: Int) = this[y * side + x] ushr 24

    @Test
    fun `the paper around the drawing goes, and what is inside it stays white`() {
        for (gap in listOf(0, 6)) {
            val cut = withoutPaper(ring(gap), side, side)!!
            for ((x, y) in listOf(3 to 3, 396 to 3, 3 to 396, 396 to 396, 200 to 60, 340 to 200)) assertEquals("$x $y", 0, cut.seen(x, y))
            for ((x, y) in listOf(101 to 200, 299 to 200, 200 to 200)) assertEquals("$x $y", 255, cut.seen(x, y))
            val inside = cut[200 * side + 200]
            assertTrue(listOf(16, 8, 0).all { inside shr it and 0xff >= 245 })
        }
    }

    @Test
    fun `a shape that is wide open loses its paper too`() = assertEquals(0, withoutPaper(ring(90), side, side)!!.seen(200, 200))

    @Test
    fun `a dark picture has no paper`() = assertNull(withoutPaper(IntArray(side * side) { 0xff202020.toInt() }, side, side))
}

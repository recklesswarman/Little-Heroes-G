package com.littleheroes.feature.studio

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.hypot
import kotlin.random.Random

/** Made-up pictures only: no photo of a person belongs in this repository. */
class DrawingCheckTest {
    private val side = 400
    private val random = Random(7)

    private class Colour(val red: Double, val green: Double, val blue: Double) {
        operator fun times(light: Double) = Colour(red * light, green * light, blue * light)
    }

    private val paper = Colour(246.0, 243.0, 235.0)
    private val red = Colour(227.0, 51.0, 46.0)
    private val blue = Colour(42.0, 111.0, 219.0)
    private val black = Colour(29.0, 29.0, 29.0)
    private val skins = listOf(Colour(236.0, 188.0, 160.0), Colour(198.0, 134.0, 96.0), Colour(110.0, 72.0, 52.0))

    /** A picture with [light] falling on it, 1 at full light. */
    private fun picture(light: (Double, Double) -> Double = { _, _ -> 1.0 }, at: (Double, Double) -> Colour): Boolean {
        val points = IntArray(side * side) { i ->
            val x = (i % side) / side.toDouble()
            val y = (i / side) / side.toDouble()
            val seen = at(x, y) * light(x, y)
            fun part(value: Double) = (value + random.nextDouble(-3.0, 3.0)).toInt().coerceIn(0, 255)
            (0xff shl 24) or (part(seen.red) shl 16) or (part(seen.green) shl 8) or part(seen.blue)
        }
        return looksLikeDrawing(points, side, side)
    }

    /** A ring, two eyes and two legs. */
    private fun buddy(x: Double, y: Double, fill: Colour = paper): Colour {
        val far = hypot(x - 0.5, y - 0.45)
        return when {
            far in 0.23..0.25 -> blue
            hypot(x - 0.42, y - 0.4) < 0.012 || hypot(x - 0.58, y - 0.4) < 0.012 -> black
            y in 0.7..0.88 && (x in 0.42..0.435 || x in 0.565..0.58) -> black
            far < 0.23 -> fill
            else -> paper
        }
    }

    private fun person(x: Double, y: Double, skin: Colour, size: Double, wall: Colour = paper): Colour {
        val face = hypot((x - 0.5) / size, (y - 0.4) / (size * 1.25))
        return when {
            face < 1 && y < 0.4 - size * 0.7 -> Colour(60.0, 42.0, 30.0)
            // Light from one side, as in a photo.
            face < 1 -> skin * (1.05 - 0.35 * (x - 0.5 + size) / (2 * size))
            else -> wall
        }
    }

    @Test
    fun `lines on paper are a drawing`() = assertTrue(picture { x, y -> buddy(x, y) })

    @Test
    fun `a drawing in uneven and in weak light is still one`() {
        assertTrue(picture({ x, y -> 1 - 0.35 * x - 0.1 * y }) { x, y -> buddy(x, y) })
        assertTrue(picture({ _, _ -> 0.55 }) { x, y -> buddy(x, y) })
    }

    @Test
    fun `an area filled with one strong colour is a drawing`() {
        assertTrue(picture { x, y -> buddy(x, y, red) })
        assertTrue(picture { x, y -> buddy(x, y, blue) })
    }

    @Test
    fun `a face before a white wall is no drawing, in any skin and size`() {
        for (skin in skins) for (size in listOf(0.1, 0.2, 0.35)) assertFalse("$size", picture { x, y -> person(x, y, skin, size) })
    }

    @Test
    fun `a black and white photo of a person is no drawing`() {
        val grey = Colour(170.0, 170.0, 170.0)
        assertFalse(picture { x, y -> person(x, y, grey, 0.2) })
    }

    @Test
    fun `a person in a room is no drawing`() =
        assertFalse(picture { x, y -> person(x, y, skins[0], 0.2, wall = if (x < 0.4) Colour(120.0, 140.0, 120.0) else Colour(180.0, 160.0, 130.0)) })

    @Test
    fun `a face drawn on paper beside a real one is no drawing`() =
        assertFalse(picture { x, y -> if (x < 0.7) buddy(x, y) else person((x - 0.7) * 2, y, skins[1], 0.3) })

    @Test
    fun `an empty sheet, a dark picture and a tiny one are no drawing`() {
        assertFalse(picture { _, _ -> paper })
        assertFalse(picture({ _, _ -> 0.2 }) { x, y -> buddy(x, y) })
        assertFalse(looksLikeDrawing(IntArray(20 * 20) { -1 }, 20, 20))
    }

    @Test
    fun `a drawing with the table around it has to be cropped first`() =
        assertFalse(picture { x, y -> if (x in 0.12..0.88 && y in 0.12..0.88) buddy(x, y) else Colour(120.0, 80.0, 50.0) })
}

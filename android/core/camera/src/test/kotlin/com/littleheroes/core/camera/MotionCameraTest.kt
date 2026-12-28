package com.littleheroes.core.camera

import org.junit.Assert.assertEquals
import org.junit.Test
import java.nio.ByteBuffer

class MotionCameraTest {
    /** Four by two blocks of ten dots, each block with a red of its own, and some bytes after each row. */
    private val stride = 40 * 4 + 12
    private val picture = ByteBuffer.allocate(stride * 20).apply {
        for (y in 0 until 20) for (x in 0 until 40) put(y * stride + x * 4, (y / 10 * 4 + x / 10 + 1).toByte())
    }

    private fun reds(degrees: Int, width: Int, height: Int) =
        shrink(picture, stride, 4, 40, 20, degrees, width, height).filterIndexed { i, _ -> i % 3 == 0 }.map { it.toInt() }

    @Test
    fun `it stands upright however the tablet is held`() {
        assertEquals(listOf(1, 2, 3, 4, 5, 6, 7, 8), reds(0, 4, 2))
        assertEquals(listOf(5, 1, 6, 2, 7, 3, 8, 4), reds(90, 2, 4))
        assertEquals(listOf(8, 7, 6, 5, 4, 3, 2, 1), reds(180, 4, 2))
        assertEquals(listOf(4, 8, 3, 7, 2, 6, 1, 5), reds(270, 2, 4))
    }

    @Test
    fun `bright dots don't turn negative`() {
        val white = ByteBuffer.wrap(ByteArray(16 * 16 * 4) { -1 })
        assertEquals(listOf(255, 255, 255), shrink(white, 64, 4, 16, 16, 0, 1, 1).map { it.toInt() and 0xFF })
    }
}

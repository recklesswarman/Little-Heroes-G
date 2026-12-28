package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertFalse
import org.junit.Test

class MotionRulesTest {
    /** The export script makes the same pictures: gray, and lighter by some steps inside each box. */
    @Test
    fun seesTheSameBrushingAsTheWeb() = assertMatchesWeb("motion") { _, args ->
        val before = ByteArray(MotionRules.WIDTH * MotionRules.HEIGHT * 3) { 100 }
        val now = before.copyOf()
        for (box in args[0].jsonArray) {
            val (left, top, width, height, lighter) = box.jsonArray.map { it.jsonPrimitive.int }
            for (y in top until top + height) for (x in left until left + width) for (color in 0 until 3) {
                now[(y * MotionRules.WIDTH + x) * 3 + color] = (100 + lighter).toByte()
            }
        }
        JsonPrimitive(MotionRules.hasMoved(before, now, args[1].jsonPrimitive.content))
    }

    @Test
    fun aPictureThatIsCutOffCountsAsNothing() = assertFalse(MotionRules.hasMoved(ByteArray(3), ByteArray(3), "high"))
}

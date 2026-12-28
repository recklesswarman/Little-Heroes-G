package com.littleheroes.core.contract

import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.math.abs

/**
 * Tells from two tiny pictures whether a kid is brushing. Port of `analyzeFrameDelta` in
 * src/services/brushVisionTracker.js, without what only the web's own screens use.
 */
object MotionRules {
    const val WIDTH = 64
    const val HEIGHT = 48

    private class Preset(val pixel: Double, val whole: Double, val part: Double)
    private class Part(val left: Int, val right: Int, val top: Int, val bottom: Int)

    private val presets by lazy {
        WebData.load("motion_presets").jsonObject.mapValues { (_, saved) ->
            fun number(key: String) = saved.jsonObject.getValue(key).jsonPrimitive.content.toDouble()
            Preset(number("pixelDiffThreshold"), number("motionRatioThreshold"), number("roiRatioThreshold"))
        }
    }

    /** Where the brush may be in the picture. */
    private val parts by lazy {
        WebData.load("brushing_zones").jsonArray.map { zone ->
            val place = zone.jsonObject.getValue("roi").jsonObject
            fun edge(key: String) = place.getValue(key).jsonPrimitive.content.toInt()
            Part(edge("minX"), edge("maxX"), edge("minY"), edge("maxY"))
        }
    }

    /**
     * Each picture is [WIDTH] by [HEIGHT] with three bytes (red, green, blue) for each dot, row by row.
     * [sensitivity] is the parent's choice: `low`, `medium` or `high`.
     */
    fun hasMoved(before: ByteArray, now: ByteArray, sensitivity: String): Boolean {
        val size = WIDTH * HEIGHT * 3
        if (before.size < size || now.size < size) return false
        val preset = presets[sensitivity] ?: presets.getValue("medium")
        val changed = BooleanArray(WIDTH * HEIGHT) { dot ->
            (0 until 3).sumOf { abs((now[dot * 3 + it].toInt() and 0xFF) - (before[dot * 3 + it].toInt() and 0xFF)) } / 3.0 > preset.pixel
        }
        if (changed.count { it }.toDouble() / changed.size >= preset.whole) return true
        return parts.any { part ->
            val count = (part.top until part.bottom).sumOf { y -> (part.left until part.right).count { x -> changed[y * WIDTH + x] } }
            count.toDouble() / ((part.bottom - part.top) * (part.right - part.left)) >= preset.part
        }
    }
}

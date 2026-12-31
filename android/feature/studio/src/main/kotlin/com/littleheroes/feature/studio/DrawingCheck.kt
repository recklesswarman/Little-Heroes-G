package com.littleheroes.feature.studio

import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Whether a picture looks like a drawing on light paper, and not like a photo. It runs on the device before anything is
 * sent (docs/sketches/ai-studio/HANDOFF.md, section 7), and in doubt it says no.
 *
 * It looks for the sheet first: light, of one tint, with light that changes only gently. What isn't sheet has to be lines,
 * or areas filled with one strong colour. Skin, hair and most clothes are neither. It can't be certain: a very small
 * or overexposed person on a white wall may pass, so the parent also confirms it.
 *
 * [points] are ARGB, row after row.
 */
internal fun looksLikeDrawing(points: IntArray, width: Int, height: Int): Boolean {
    if (width < SMALLEST || height < SMALLEST) return false
    val picture = Reduced.of(points, width, height)
    val sheet = Sheet.of(picture) ?: return false
    val w = picture.width
    val h = picture.height
    val isPaper = BooleanArray(w * h)
    val isDoubtful = BooleanArray(w * h)
    for (y in 0 until h) for (x in 0 until w) {
        val at = y * w + x
        val cell = sheet.cell(x, y)
        // Without the light on the sheet, paper is 1 in each colour.
        val red = (picture.red[at] / sheet.red[cell]).coerceAtMost(LIGHTEST)
        val green = (picture.green[at] / sheet.green[cell]).coerceAtMost(LIGHTEST)
        val blue = (picture.blue[at] / sheet.blue[cell]).coerceAtMost(LIGHTEST)
        val most = maxOf(red, green, blue)
        val colour = most - minOf(red, green, blue)
        isPaper[at] = lightOf(red, green, blue) >= PAPER_LIGHT && colour <= PAPER_COLOUR
        val isSkin = red >= green && green >= blue * 0.9f && colour < SKIN_COLOUR * most && red - green < SKIN_RED * red
        isDoubtful[at] = !isPaper[at] && (colour < STRONG_COLOUR || isSkin)
    }
    val paper = isPaper.count { it }.toFloat() / isPaper.size
    if (paper < PAPER_PART || 1 - paper < DRAWN_PART) return false
    // The parent has cropped to the sheet, so there is paper all around.
    var edge = 0
    var edgePaper = 0
    for (y in 0 until h) for (x in 0 until w) {
        if (x >= EDGE && y >= EDGE && x < w - EDGE && y < h - EDGE) continue
        edge++
        if (isPaper[y * w + x]) edgePaper++
    }
    if (edgePaper < edge * EDGE_PART) return false
    return areas(isDoubtful, w, h) <= isPaper.size * DOUBT_PART
}

/** How many points are in areas wider than a line. */
private fun areas(mask: BooleanArray, width: Int, height: Int): Int {
    fun sums(of: BooleanArray): IntArray {
        val sums = IntArray((width + 1) * (height + 1))
        for (y in 0 until height) {
            var row = 0
            for (x in 0 until width) {
                if (of[y * width + x]) row++
                sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1] + row
            }
        }
        return sums
    }

    /** Points of the square around a place, and how many of them are set. */
    fun around(sums: IntArray, x: Int, y: Int): Pair<Int, Int> {
        val left = (x - LINE).coerceAtLeast(0)
        val right = (x + LINE + 1).coerceAtMost(width)
        val top = (y - LINE).coerceAtLeast(0)
        val bottom = (y + LINE + 1).coerceAtMost(height)
        val set = sums[bottom * (width + 1) + right] - sums[top * (width + 1) + right] - sums[bottom * (width + 1) + left] + sums[top * (width + 1) + left]
        return (right - left) * (bottom - top) to set
    }

    val all = sums(mask)
    val inner = BooleanArray(mask.size) { at -> around(all, at % width, at / width).let { (size, set) -> size == set } }
    val inners = sums(inner)
    return mask.indices.count { at -> mask[at] && around(inners, at % width, at / width).second > 0 }
}

/** The picture at the size that it is checked in. */
internal class Reduced(val width: Int, val height: Int) {
    val red = FloatArray(width * height)
    val green = FloatArray(width * height)
    val blue = FloatArray(width * height)

    companion object {
        fun of(points: IntArray, width: Int, height: Int): Reduced {
            val scale = SIDE.toFloat() / maxOf(width, height)
            val small = Reduced((width * scale).roundToInt().coerceAtLeast(1), (height * scale).roundToInt().coerceAtLeast(1))
            for (y in 0 until small.height) for (x in 0 until small.width) {
                val left = (x.toLong() * width / small.width).toInt()
                val right = ((x + 1L) * width / small.width).toInt().coerceAtLeast(left + 1)
                val top = (y.toLong() * height / small.height).toInt()
                val bottom = ((y + 1L) * height / small.height).toInt().coerceAtLeast(top + 1)
                var red = 0L
                var green = 0L
                var blue = 0L
                for (v in top until bottom) for (u in left until right) {
                    val point = points[v * width + u]
                    red += point shr 16 and 0xff
                    green += point shr 8 and 0xff
                    blue += point and 0xff
                }
                val count = (right - left) * (bottom - top)
                val at = y * small.width + x
                small.red[at] = red.toFloat() / count
                small.green[at] = green.toFloat() / count
                small.blue[at] = blue.toFloat() / count
            }
            return small
        }
    }
}

/** The colour of the empty sheet in each cell of the picture, which has the light that falls on it. */
internal class Sheet(private val across: Int, val red: FloatArray, val green: FloatArray, val blue: FloatArray) {
    fun cell(x: Int, y: Int) = y / CELL * across + x / CELL

    companion object {
        /** Null when it is too dark, or nothing looks like a sheet. */
        fun of(picture: Reduced): Sheet? {
            val across = (picture.width + CELL - 1) / CELL
            val down = (picture.height + CELL - 1) / CELL
            val colours = Array(3) { FloatArray(across * down) }
            for (cell in 0 until across * down) {
                val x = cell % across * CELL
                val y = cell / across * CELL
                val points = (y until minOf(y + CELL, picture.height)).flatMap { v -> (x until minOf(x + CELL, picture.width)).map { u -> v * picture.width + u } }
                // The lighter part, so that a line doesn't count as sheet.
                val light = points.sortedBy { lightOf(picture.red[it], picture.green[it], picture.blue[it]) }.drop((points.size * 0.6f).toInt())
                listOf(picture.red, picture.green, picture.blue).forEachIndexed { at, from -> colours[at][cell] = light.map { from[it] }.average().toFloat() }
            }
            val (red, green, blue) = colours
            val light = FloatArray(red.size) { lightOf(red[it], green[it], blue[it]) }
            val top = light.sorted()[(light.size * 0.75f).toInt()]
            if (top < DARKEST_SHEET) return null
            val lightest = light.indices.filter { abs(light[it] - top) <= 0.05f * top }
            val tint = colours.map { colour -> lightest.map { colour[it] }.sorted()[lightest.size / 2] }
            val tintSum = tint.sum()

            fun isTinted(cell: Int, most: Float): Boolean {
                val sum = red[cell] + green[cell] + blue[cell]
                return sum > 0 && colours.indices.all { abs(colours[it][cell] / sum - tint[it] / tintSum) <= most }
            }

            fun beside(cell: Int) = listOfNotNull(
                (cell - across).takeIf { it >= 0 }, (cell + across).takeIf { it < red.size },
                (cell - 1).takeIf { cell % across > 0 }, (cell + 1).takeIf { cell % across < across - 1 },
            )

            // From the lightest cells on, over gentle changes of light.
            val isSheet = BooleanArray(red.size)
            val open = ArrayDeque(lightest.filter { isTinted(it, 0.025f) })
            if (open.isEmpty()) return null
            open.forEach { isSheet[it] = true }
            while (open.isNotEmpty()) {
                val cell = open.removeFirst()
                for (next in beside(cell)) {
                    if (isSheet[next] || abs(light[next] - light[cell]) > 0.07f * light[cell] || light[next] < 0.45f * top || !isTinted(next, 0.03f)) continue
                    isSheet[next] = true
                    open.addLast(next)
                }
            }
            // Below a drawn part, the sheet is as it is beside it.
            var known = isSheet
            while (known.any { !it }) {
                val now = known.copyOf()
                for (cell in known.indices) {
                    if (known[cell]) continue
                    val from = beside(cell).filter { known[it] }
                    if (from.isEmpty()) continue
                    colours.forEach { colour -> colour[cell] = from.map { colour[it] }.average().toFloat() }
                    now[cell] = true
                }
                known = now
            }
            colours.forEach { colour -> colour.indices.forEach { colour[it] = colour[it].coerceAtLeast(1f) } }
            return Sheet(across, red, green, blue)
        }
    }
}

internal fun lightOf(red: Float, green: Float, blue: Float) = 0.2126f * red + 0.7152f * green + 0.0722f * blue

// The numbers were tried on made-up drawings in different light and on photos of people and things.
private const val SMALLEST = 64
private const val SIDE = 256
internal const val CELL = 8

/** Of 255. */
private const val DARKEST_SHEET = 90f
private const val LIGHTEST = 1.2f
internal const val PAPER_LIGHT = 0.86f
internal const val PAPER_COLOUR = 0.12f
internal const val PAPER_PART = 0.45f
private const val DRAWN_PART = 0.01f
private const val EDGE = 6
private const val EDGE_PART = 0.8f

/** Crayons and markers are stronger than this. */
private const val STRONG_COLOUR = 0.38f
private const val SKIN_COLOUR = 0.68f
private const val SKIN_RED = 0.45f

/** A line is at most twice this wide. */
private const val LINE = 3
private const val DOUBT_PART = 0.002f

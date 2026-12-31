package com.littleheroes.feature.studio

/**
 * The drawing without the paper around it, for "Use as it is". It is made on the device, so this way nothing is sent.
 * Paper inside a closed shape stays, white and evenly lit, and a small gap in the outline counts as closed.
 *
 * [points] are ARGB, row after row. Null when there is no sheet to take away.
 */
internal fun withoutPaper(points: IntArray, width: Int, height: Int): IntArray? {
    val small = Reduced.of(points, width, height)
    val sheet = Sheet.of(small) ?: return null
    val isInk = strokes(small, sheet)
    val isOutside = grown(outside(grown(isInk, small.width, GAP), small.width), small.width, GAP)
    val isNearInk = grown(isInk, small.width, 1)
    return IntArray(points.size) { at ->
        val x = ((at % width).toLong() * small.width / width).toInt()
        val y = ((at / width).toLong() * small.height / height).toInt()
        val cell = sheet.cell(x, y)
        val point = points[at]
        val red = (point shr 16 and 0xff) / sheet.red[cell]
        val green = (point shr 8 and 0xff) / sheet.green[cell]
        val blue = (point and 0xff) / sheet.blue[cell]
        val place = y * small.width + x
        val seen = if (!isOutside[place]) 1f else if (isNearInk[place]) inkOf(red, green, blue) else 0f
        ((seen * 255).toInt() shl 24) or (part(red) shl 16) or (part(green) shl 8) or part(blue)
    }
}

/** Paper is a little under 1 in places, so it is lifted to white. */
private fun part(value: Float) = (value * 262).toInt().coerceIn(0, 255)

/** 0 for paper and 1 for a full stroke. */
private fun inkOf(red: Float, green: Float, blue: Float): Float {
    val colour = maxOf(red, green, blue) - minOf(red, green, blue)
    return maxOf((PAPER_LIGHT - lightOf(red, green, blue)) / FADE, (colour - PAPER_COLOUR) / FADE).coerceIn(0f, 1f)
}

/** Where something is drawn. Each point is seen with those around it, or a dim photo would be full of ink. */
private fun strokes(small: Reduced, sheet: Sheet): BooleanArray {
    val isInk = BooleanArray(small.width * small.height) { at ->
        val cell = sheet.cell(at % small.width, at / small.width)
        val around = (maxOf(0, at / small.width - 1)..minOf(small.height - 1, at / small.width + 1)).flatMap { y ->
            (maxOf(0, at % small.width - 1)..minOf(small.width - 1, at % small.width + 1)).map { y * small.width + it }
        }
        fun mean(of: FloatArray) = around.sumOf { of[it].toDouble() }.toFloat() / around.size
        inkOf(mean(small.red) / sheet.red[cell], mean(small.green) / sheet.green[cell], mean(small.blue) / sheet.blue[cell]) > 0
    }
    val isSeen = BooleanArray(isInk.size)
    for (start in isInk.indices) {
        if (!isInk[start] || isSeen[start]) continue
        val piece = mutableListOf(start)
        isSeen[start] = true
        var next = 0
        while (next < piece.size) {
            val at = piece[next++]
            for (y in maxOf(0, at / small.width - 1)..minOf(small.height - 1, at / small.width + 1)) {
                for (x in maxOf(0, at % small.width - 1)..minOf(small.width - 1, at % small.width + 1)) {
                    val other = y * small.width + x
                    if (!isInk[other] || isSeen[other]) continue
                    isSeen[other] = true
                    piece += other
                }
            }
        }
        if (piece.size <= SPECK) piece.forEach { isInk[it] = false }
    }
    return isInk
}

/** What can be reached from the edges without crossing the drawing. */
private fun outside(isInk: BooleanArray, width: Int): BooleanArray {
    val height = isInk.size / width
    val isOutside = BooleanArray(isInk.size)
    val open = ArrayDeque<Int>()
    fun reach(at: Int) {
        if (isInk[at] || isOutside[at]) return
        isOutside[at] = true
        open.addLast(at)
    }
    for (x in 0 until width) { reach(x); reach((height - 1) * width + x) }
    for (y in 0 until height) { reach(y * width); reach(y * width + width - 1) }
    while (open.isNotEmpty()) {
        val at = open.removeFirst()
        if (at % width > 0) reach(at - 1)
        if (at % width < width - 1) reach(at + 1)
        if (at >= width) reach(at - width)
        if (at < isInk.size - width) reach(at + width)
    }
    return isOutside
}

/** Every set point with the square of [by] around it. */
private fun grown(mask: BooleanArray, width: Int, by: Int): BooleanArray {
    val height = mask.size / width
    val across = BooleanArray(mask.size) { at -> (maxOf(0, at % width - by)..minOf(width - 1, at % width + by)).any { mask[at / width * width + it] } }
    return BooleanArray(mask.size) { at -> (maxOf(0, at / width - by)..minOf(height - 1, at / width + by)).any { across[it * width + at % width] } }
}

private const val FADE = 0.16f

/** Strokes have more points than this. Less is a speck of the camera or of the paper, and goes with the paper. */
private const val SPECK = 15

/** Outlines with a gap of up to twice this are closed, of 256 across the picture. */
private const val GAP = 3

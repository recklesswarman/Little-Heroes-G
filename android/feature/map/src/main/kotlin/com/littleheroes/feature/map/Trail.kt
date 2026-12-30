package com.littleheroes.feature.map

import com.littleheroes.core.contract.DayPart

/** The island in the approved sketch is this large. Everything on it is placed by these numbers. */
internal const val ISLAND_WIDTH = 774
internal const val ISLAND_HEIGHT = 610

/** The path over the island, from the beach to the castle. */
internal const val TRAIL =
    "M60 540C90 520 110 490 150 478C210 462 230 430 296 424C370 418 390 500 466 500C520 500 560 480 590 440C620 380 560 350 470 352" +
        "C390 354 310 320 262 240C320 216 370 250 430 244C490 238 510 200 560 196C620 190 640 160 664 132"

/** Where on the trail each part of the day lies, from 0 at its start to 1 at its end. */
private val lands = mapOf(
    DayPart.Morning to 0.075f..0.2f,
    DayPart.Afternoon to 0.31f..0.42f,
    DayPart.Evening to 0.645f..0.76f,
    DayPart.Bedtime to 0.88f..0.95f,
)

/** As many stops as fit side by side with their names. */
internal const val STOPS_ON_THE_MAP = 8
private const val FIRST = 0.06f
private const val LAST = 0.95f

/**
 * A place on the trail for each stop, in order. Stops stay in the land of their part of the day while there is
 * room. When a land is full, they move on along the trail, so that no two stand on top of each other.
 */
internal fun placesOnTrail(parts: List<DayPart>): List<Float> {
    if (parts.isEmpty()) return emptyList()
    val places = parts.mapIndexed { i, part ->
        val land = lands.getValue(part)
        val before = parts.take(i).count { it == part }
        val all = parts.count { it == part }
        land.start + (land.endInclusive - land.start) * (if (all == 1) 0.5f else before / (all - 1f))
    }.toFloatArray()
    val gap = minOf(MOST_ROOM, (LAST - FIRST) / (parts.size - 1).coerceAtLeast(1))
    for (i in places.indices) places[i] = maxOf(places[i], if (i == 0) FIRST else places[i - 1] + gap)
    for (i in places.indices.reversed()) places[i] = minOf(places[i], if (i == places.lastIndex) LAST else places[i + 1] - gap)
    return places.toList()
}

private const val MOST_ROOM = 0.125f

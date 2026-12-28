package com.littleheroes.feature.brushing

import com.littleheroes.core.design.kidIcon

/** The web's battle icons (SHAPES in src/battle/battleHud.js) that no other area has. */
internal object BattleIcons {
    private fun circle(x: Double, y: Double, r: Double) = "M${x - r} ${y}a$r $r 0 1 0 ${2 * r} 0a$r $r 0 1 0 ${-2 * r} 0"

    val Flame by lazy { kidIcon(filled = listOf("M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-4 2.500-7C10 8 11 9 11 10c1-2 1.500-5 1-8z")) }
    val Note by lazy { kidIcon("M9 18V6l10-2v12", circle(6.5, 18.0, 2.5), circle(16.5, 16.0, 2.5)) }
    val Close by lazy { kidIcon("M6 6l12 12M18 6L6 18", stroke = 3f) }
    val Options by lazy { kidIcon("M4 7h9M17 7h3M4 17h3M11 17h9", circle(15.0, 7.0, 2.0), circle(9.0, 17.0, 2.0)) }
    val Pause by lazy { kidIcon("M8 5v14M16 5v14", stroke = 4f) }
    val Play by lazy { kidIcon(filled = listOf("M7 4l13 8-13 8z")) }
    val Drop by lazy { kidIcon("M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z") }
    val Shield by lazy { kidIcon("M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z") }
    val Next by lazy { kidIcon("M5 12h13M13 6l6 6-6 6", stroke = 3f) }
    val Pair by lazy { kidIcon(circle(8.0, 8.0, 3.5), circle(17.0, 9.0, 2.8), "M2 20c0-4 2.500-6 6-6s6 2 6 6M16 14.500c3.500 0 5.500 1.700 5.500 5") }
    val Again by lazy { kidIcon("M19 12a7 7 0 1 1-2-5M19 4v4h-4") }
    val Flip by lazy { kidIcon("M5 9a7.500 7.500 0 0 1 13-2l2 2M20 4v5h-5M19 15a7.500 7.500 0 0 1-13 2l-2-2M4 20v-5h5") }
    val Sound by lazy { kidIcon("M4 10v4h4l5 4V6L8 10zM16.500 9a4 4 0 0 1 0 6") }
    val SoundOff by lazy { kidIcon("M4 10v4h4l5 4V6L8 10zM16 9l5 6M21 9l-5 6") }
    val Drum by lazy { kidIcon("M4 8a8 3.500 0 1 0 16 0a8 3.500 0 1 0-16 0", "M4 8v8c0 2 3.500 3.500 8 3.500s8-1.500 8-3.500V8M5 3l5 4M19 3l-5 4") }
    val Bolt by lazy { kidIcon(filled = listOf("M13 2L5 14h6l-1 8 9-13h-6z")) }
    val Spark by lazy { kidIcon(filled = listOf("M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z")) }
    val Trophy by lazy { kidIcon("M7 4h10v6a5 5 0 0 1-10 0zM7 6H4c0 3 1 5 3 5M17 6h3c0 3-1 5-3 5M12 15v4M8 20h8") }
    val Moon by lazy { kidIcon("M19 14.500A8 8 0 0 1 9.500 5 8 8 0 1 0 19 14.500z") }
}

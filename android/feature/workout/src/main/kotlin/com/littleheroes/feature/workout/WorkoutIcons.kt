package com.littleheroes.feature.workout

import com.littleheroes.core.design.kidIcon

internal object WorkoutIcons {
    private const val NOTE = "M9 18V6l10-2v12M4 18a2.500 2.500 0 1 0 5 0a2.500 2.500 0 1 0-5 0M14 16a2.500 2.500 0 1 0 5 0a2.500 2.500 0 1 0-5 0"
    private const val FACE = "M5.500 8a3.500 3.500 0 1 0 7 0a3.500 3.500 0 1 0-7 0M3 20c0-4 2.500-6.500 6-6.500s6 2.500 6 6.500"
    private const val OFF = "M4 4l16 16"

    val Close by lazy { kidIcon("M6 6l12 12M18 6L6 18", stroke = 3f) }
    val Music by lazy { kidIcon(NOTE) }
    val MusicOff by lazy { kidIcon(NOTE, OFF) }
    val Talk by lazy { kidIcon(FACE, "M17 6c1.500 2 1.500 4 0 6M20 4c2.500 3 2.500 7 0 10") }
    val TalkOff by lazy { kidIcon(FACE, OFF) }
    val Pause by lazy { kidIcon("M8 5v14M16 5v14", stroke = 4f) }
    val Play by lazy { kidIcon(filled = listOf("M7 4l13 8-13 8z")) }
    val Again by lazy { kidIcon("M19 12a7 7 0 1 1-2-5M19 4v4h-4") }
    val Skip by lazy { kidIcon(filled = listOf("M5 5l10 7-10 7zM17 5h3v14h-3z")) }
    val Flip by lazy { kidIcon("M5 9a7.500 7.500 0 0 1 13-2l2 2M20 4v5h-5M19 15a7.500 7.500 0 0 1-13 2l-2-2M4 20v-5h5") }
    val Fire by lazy { kidIcon(filled = listOf("M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-4 2.500-7C10 8 11 9 11 10c1-2 1.500-5 1-8z")) }
    val Spark by lazy { kidIcon(filled = listOf("M12 3c1 5 4 8 9 9-5 1-8 4-9 9-1-5-4-8-9-9 5-1 8-4 9-9z")) }
    val Bolt by lazy { kidIcon(filled = listOf("M13 3L5 14h6l-1 7 8-11h-6z")) }
}

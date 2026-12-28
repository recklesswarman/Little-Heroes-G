package com.littleheroes.feature.profile

import com.littleheroes.core.design.kidIcon

internal object ProfileIcons {
    val Palette by lazy { kidIcon("M12 3.5a8.5 8.500 0 0 0 0 17c1.500 0 2-1 1.500-2.200-.6-1.500.3-2.800 2-2.800H18a3 3 0 0 0 2.500-3.500A8.500 8.500 0 0 0 12 3.500z", "M8 12h.01M9.500 8h.01M14 7.500h.01M17 10.500h.01") }
    val Grid by lazy { kidIcon("M4.500 7.500a3 3 0 1 0 6 0a3 3 0 1 0-6 0M13.500 7.500a3 3 0 1 0 6 0a3 3 0 1 0-6 0M4.500 16.500a3 3 0 1 0 6 0a3 3 0 1 0-6 0M13.500 16.500a3 3 0 1 0 6 0a3 3 0 1 0-6 0") }
    val Dice by lazy { kidIcon("M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z", "M8.500 8.500h.01M12 12h.01M15.500 15.500h.01") }
    val Swap by lazy { kidIcon("M4 9h15M16 6l3 3-3 3M20 15H5M8 12l-3 3 3 3") }
    val Picture by lazy { kidIcon("M6 4h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z", "M3.500 17l5-5 4 4 3-3 5 5M15 9h.01") }
    val Drop by lazy { kidIcon(filled = listOf("M12 4c3 4 5 6.500 5 9.500a5 5 0 0 1-10 0C7 10.500 9 8 12 4z")) }
    val Medal by lazy { kidIcon("M8 14.500a4 4 0 1 0 8 0a4 4 0 1 0-8 0M8 4l3 6.500M16 4l-3 6.500") }
}

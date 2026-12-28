package com.littleheroes.feature.brushing

import com.littleheroes.core.kid.KidEntry

/**
 * The brushing battle. The detail is the quest it is for, or the ID of a villain to meet again.
 * Without one, the next villain comes.
 */
val brushingEntry = KidEntry(ready = true, fullScreen = { true }) { scope, detail -> BrushingScreen(scope, detail) }

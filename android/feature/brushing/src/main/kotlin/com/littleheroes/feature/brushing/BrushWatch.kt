package com.littleheroes.feature.brushing

import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.contract.MotionRules

/**
 * Has the kid stopped brushing? Port of `watchBrushing` in src/views/BattleView.js. The tooth
 * warriors shoot the whole time. Only when the camera sees no brushing for a while do they stop, for
 * a few seconds at most. After each stop it waits longer, in case it just can't see the brush well.
 */
internal class BrushWatch(private val now: () -> Long) {
    private var patience = 0L
    private var lastBrushing = 0L
    private var lastMove: Long? = null
    private var stoppedAt: Long? = null
    private var before: ByteArray? = null
    private val stops = mutableSetOf<Int>()

    /** Quarters of the battle without a stop. The last few seconds are for the tongue and don't count. */
    val cleanQuarters get() = 4 - stops.count { it < 4 }

    fun start(level: LearningLevel) {
        patience = if (level == LearningLevel.Easy) 7_000 else 5_000
        stops.clear()
        stoppedAt = null
        lastBrushing = now()
        forget()
    }

    /** Counts from now on, such as after a pause. True when that ends a stop. */
    fun hold(): Boolean {
        lastBrushing = now()
        return (stoppedAt != null).also { stoppedAt = null }
    }

    /** Another camera sees something else, and that isn't brushing. */
    fun forget() {
        before = null
        lastMove = null
    }

    fun see(picture: ByteArray, sensitivity: String) {
        val old = before
        before = picture
        if (old != null && MotionRules.hasMoved(old, picture, sensitivity)) lastMove = now()
        // A brush stands still for a moment when it turns around.
        if (lastMove?.let { now() - it <= STILL_BRUSHING } == true) lastBrushing = now()
    }

    /** Once a second. False when the kid has stopped, true when they go on, and null when nothing changes. */
    fun check(seconds: Int, total: Int): Boolean? {
        val stopped = stoppedAt
        if (stopped != null) {
            val isOver = now() - stopped >= STOP_LASTS
            if (isOver) patience = (patience * 1.6).toLong()
            return if (isOver || lastBrushing > stopped) true.also { hold() } else null
        }
        if (total - seconds < 8 || seconds < 4 || now() - lastBrushing < patience) return null
        stoppedAt = now()
        stops += quarter(seconds.toFloat() / total)
        return false
    }

    private companion object {
        const val STOP_LASTS = 9_000L
        const val STILL_BRUSHING = 650L
    }
}

/** Where to brush with this [part] of the time left: four quarters of the mouth, then the tongue. */
internal fun quarter(part: Float): Int = when {
    part > 0.75 -> 0
    part > 0.5 -> 1
    part > 0.25 -> 2
    part > 0.083 -> 3
    else -> 4
}

package com.littleheroes.app

import android.os.SystemClock
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.ParentTask
import com.littleheroes.core.data.ParentUnlock
import com.littleheroes.core.data.WaitingTask
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** Locks the parent session after 10 minutes without a touch, like the web, and when the app closes. */
class IdleLock(private val unlock: ParentUnlock) : ViewModel() {
    // Counts time asleep too, unlike uptime.
    private var lastTouch = SystemClock.elapsedRealtime()
    private val idleLocks = MutableStateFlow(0)

    /** Goes up each time idling locked the session. */
    val timesLocked: StateFlow<Int> = idleLocks.asStateFlow()

    private val visit = MutableStateFlow(false)

    /** A parent came over from the kids' side. Over as soon as the session is locked. */
    val visiting: StateFlow<Boolean> = visit.asStateFlow()

    private var kidToShow: String? = null

    /** The kid whose page the parent came for, once. */
    fun takeKidToShow(): String? = kidToShow.also { kidToShow = null }

    /** Asks for the PIN, and then shows [kidId]'s page. Here and not in a screen, so turning the tablet doesn't close the question. */
    fun startVisit(kidId: String? = null) {
        if (unlock.unlockWanted.value) return
        viewModelScope.launch {
            try {
                unlock.askForParent(WaitingTask(ParentTask.OpenParentSide))
                kidToShow = kidId
                visit.value = true
            } catch (_: HeroException) {
                // Closed again.
            }
        }
    }

    /** Back to the kids. */
    fun endVisit() {
        visit.value = false
        unlock.lock()
    }

    init {
        viewModelScope.launch {
            unlock.unlockedUntil.map { it != null }.distinctUntilChanged().collectLatest { unlocked ->
                if (!unlocked) {
                    visit.value = false
                    return@collectLatest
                }
                lastTouch = SystemClock.elapsedRealtime()
                while (!lockIfIdle()) delay(timeLeft())
            }
        }
    }

    fun touched() {
        // A touch that wakes the app must not save a session that is already too old.
        if (!lockIfIdle()) lastTouch = SystemClock.elapsedRealtime()
    }

    fun lockIfIdle(): Boolean {
        if (timeLeft() > 0 || unlock.unlockedUntil.value == null) return false
        unlock.lock()
        idleLocks.update { it + 1 }
        return true
    }

    private var leftAt: Long? = null

    fun left() {
        leftAt = SystemClock.elapsedRealtime()
    }

    /**
     * An action that still waits for the PIN may be someone else's tap, so it doesn't wait for long.
     * Not at once: a password manager can cover the app while it asks for the fingerprint.
     */
    fun cameBack() {
        lockIfIdle()
        val left = leftAt ?: return
        leftAt = null
        if (SystemClock.elapsedRealtime() - left < AWAY_MS) return
        unlock.cancelUnlock()
        // A kid may have picked up the tablet.
        if (visit.value) unlock.lock()
    }

    private fun timeLeft() = lastTouch + IDLE_MS - SystemClock.elapsedRealtime()

    override fun onCleared() = unlock.lock()

    companion object {
        const val IDLE_MS = 10 * 60 * 1000L
        const val AWAY_MS = 60 * 1000L
    }
}

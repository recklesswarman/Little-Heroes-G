package com.littleheroes.feature.updates

import androidx.annotation.StringRes
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.UpdatesRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

internal data class LookState(val isLooking: Boolean = false, @param:StringRes val problem: Int? = null)

/** Looks for a new version when the page opens. The download itself belongs to the app, so that it goes on without the page. */
internal class UpdatesViewModel(private val updates: UpdatesRepository) : ViewModel() {
    private val _look = MutableStateFlow(LookState())
    val look = _look.asStateFlow()

    init {
        look()
    }

    fun look() {
        if (_look.value.isLooking) return
        _look.value = LookState(isLooking = true)
        viewModelScope.launch {
            val problem = try {
                updates.look()
                null
            } catch (e: HeroException) {
                when (e.reason) {
                    Reason.Offline -> R.string.updates_look_offline
                    Reason.Cancelled -> R.string.updates_look_locked
                    else -> R.string.updates_look_no_answer
                }
            }
            _look.value = LookState(problem = problem)
        }
    }
}

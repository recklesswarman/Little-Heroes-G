package com.littleheroes.feature.settings

import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.isListFull
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.scan
import kotlin.time.Duration.Companion.seconds

/** What a page tells the parent after an action. [name] goes into [text]. */
internal data class Note(@param:StringRes val text: Int, val name: String? = null, val isError: Boolean = false)

@Composable
internal fun Note.words(): String = if (name == null) stringResource(text) else stringResource(text, name)

internal fun problem(@StringRes text: Int) = Note(text, isError = true)

internal fun HeroException.toNote(): Note = problem(
    if (isListFull) R.string.settings_problem_full else when (reason) {
        Reason.Offline -> R.string.settings_problem_offline
        Reason.TooManyTries -> R.string.settings_problem_many
        Reason.Cancelled -> R.string.settings_problem_locked
        Reason.NotAllowed -> R.string.settings_problem_not_allowed
        Reason.NoLongerThere -> R.string.settings_problem_gone
        Reason.Refused, Reason.WrongSecret, Reason.Unknown -> R.string.settings_problem_unknown
    },
)

internal sealed interface Load<out T> {
    data object Loading : Load<Nothing>

    /** Nothing has come yet. Without a connection the data layer may simply stay quiet. */
    data object Offline : Load<Nothing>
    data class Ready<T>(val value: T) : Load<T>
}

internal val <T> Load<T>.value: T? get() = (this as? Load.Ready)?.value

/** Watches this again for every change of [tries]. */
@OptIn(ExperimentalCoroutinesApi::class)
internal fun <T> Flow<T>.load(tries: Flow<Int>): Flow<Load<T>> = tries.flatMapLatest {
    val values: Flow<Load<T>> = map<T, Load<T>> { Load.Ready(it) }.catch { emit(Load.Offline) }
    val slow: Flow<Load<T>> = flow {
        delay(10.seconds)
        emit(Load.Offline)
    }
    merge(values, slow)
        .scan<Load<T>, Load<T>>(Load.Loading) { old, new -> if (new is Load.Offline && old is Load.Ready) old else new }
        .distinctUntilChanged()
}

package com.littleheroes.feature.security

import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.Reason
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

/** What the page tells the parent after an action. */
internal data class Note(
    @param:StringRes val text: Int,
    val name: String? = null,
    /** Why it failed, put into [text]. */
    val because: Note? = null,
    /** Shown instead of [text]. */
    val serverText: String? = null,
    val isError: Boolean = false,
)

@Composable
internal fun Note.words(): String {
    val reason = because
    return when {
        serverText != null -> serverText
        reason != null -> stringResource(text, reason.words())
        name != null -> stringResource(text, name)
        else -> stringResource(text)
    }
}

internal fun problem(@StringRes text: Int) = Note(text, isError = true)

internal fun HeroException.toNote(): Note = when (reason) {
    Reason.Offline -> problem(R.string.security_problem_offline)
    Reason.TooManyTries -> problem(R.string.security_problem_many)
    Reason.Cancelled -> problem(R.string.security_problem_locked)
    Reason.NotAllowed -> problem(R.string.security_problem_not_allowed)
    Reason.NoLongerThere -> problem(R.string.security_problem_gone)
    Reason.Refused -> problem(R.string.security_problem_unknown).copy(serverText = serverMessage)
    Reason.WrongSecret, Reason.Unknown -> problem(R.string.security_problem_unknown)
}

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

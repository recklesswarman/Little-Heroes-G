package com.littleheroes.feature.signin

import androidx.annotation.StringRes
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.Reason
import com.littleheroes.core.design.Notice

/** What to tell the parent. [serverText] is used instead of [text] when the server explains itself. */
internal data class Problem(@param:StringRes val text: Int, val serverText: String? = null)

/** The words for a failure: [specific] first, then what is the same everywhere. */
internal fun HeroException.toProblem(specific: (Reason) -> Int?): Problem = when {
    reason == Reason.Refused && !serverMessage.isNullOrBlank() -> Problem(R.string.problem_other, serverMessage)
    else -> Problem(
        specific(reason) ?: if (reason == Reason.Offline) R.string.problem_offline else R.string.problem_other,
    )
}

/** Shows a problem and scrolls to it, since the button that caused it can be further down. */
@Composable
internal fun ProblemNotice(problem: Problem?) {
    if (problem == null) return
    val place = remember { BringIntoViewRequester() }
    LaunchedEffect(problem) { place.bringIntoView() }
    Notice(
        problem.serverText ?: stringResource(problem.text),
        Modifier.bringIntoViewRequester(place),
        isError = true,
    )
}

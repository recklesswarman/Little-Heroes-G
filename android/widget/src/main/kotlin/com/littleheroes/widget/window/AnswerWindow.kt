package com.littleheroes.widget.window

import androidx.annotation.PluralsRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.RequestKind
import com.littleheroes.widget.R
import java.text.NumberFormat
import java.time.Duration
import java.time.Instant

/** Approve, Approve all or Reject. [onFinished] gets the words for what was done. */
@Composable
internal fun AnswerWindow(model: AnswerModel, onClose: () -> Unit, onOpenApp: () -> Unit, onFinished: (String) -> Unit, now: Instant = Instant.now()) {
    val asks = model.step == Step.Ask
    val count = model.lines.size
    val approve = if (model.isAll && count > 1) stringResource(R.string.widget_approve_all_button, count) else stringResource(R.string.widget_approve_button)
    when (model.step) {
        Step.Loading -> LoadingWindow(onClose)
        Step.Finished -> {
            val words = finishedWords(model)
            LaunchedEffect(Unit) { onFinished(words) }
        }
        Step.Gone -> PlainWindow(
            stringResource(R.string.widget_gone_title), stringResource(if (model.isAll) R.string.widget_gone_all else R.string.widget_gone_one), onClose,
        )
        Step.NotAllowed -> PlainWindow(stringResource(R.string.widget_not_allowed_title), stringResource(R.string.widget_not_allowed), onClose, onOpenApp)
        Step.NoPin -> PlainWindow(stringResource(R.string.widget_no_pin_title), stringResource(R.string.widget_no_pin), onClose, onOpenApp)
        Step.Ask, Step.NoConnection -> WindowFrame(
            title = when {
                !asks -> stringResource(R.string.widget_offline_title)
                !model.needsPin -> stringResource(R.string.widget_reject_title)
                model.isAll && count > 1 -> stringResource(R.string.widget_approve_all_title, count)
                else -> stringResource(R.string.widget_approve_title)
            },
            onClose = onClose,
            busy = model.busy,
            buttons = {
                CloseButton(onClose, enabled = !model.busy)
                when {
                    !asks -> DoButton(stringResource(R.string.widget_try_again), model::tryAgain)
                    model.needsPin -> DoButton(approve, model::answer, enabled = model.canAnswer, busy = model.busy)
                    else -> DoButton(
                        stringResource(R.string.widget_reject_button), model::answer, busy = model.busy,
                        color = MaterialTheme.colorScheme.error, ink = MaterialTheme.colorScheme.onError,
                    )
                }
            },
            side = if (asks && model.needsPin) {
                {
                    PinPad(model.pin.length, !model.busy, model::type, model::deleteLast, model::answer) { model.trouble?.let { TroubleText(words(it)) } }
                }
            } else {
                null
            },
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { model.lines.forEach { RequestLine(it, if (model.isAll) null else now) } }
            if (model.done > 0) Text(pluralStringResource(R.plurals.widget_some_done, model.done, model.done), style = MaterialTheme.typography.bodyLarge)
            when {
                !asks -> Text(offlineWords(model), style = MaterialTheme.typography.bodyLarge)
                !model.isAll || count == 1 -> model.lines.firstOrNull()?.let { Text(meaning(it, model.needsPin), style = MaterialTheme.typography.bodyLarge) }
            }
            if (asks && !model.needsPin) model.trouble?.let { TroubleText(words(it)) }
        }
    }
}

@Composable
private fun offlineWords(model: AnswerModel): String {
    val next = stringResource(if (model.needsPin) R.string.widget_offline_pin else R.string.widget_offline_reject)
    // After a part of the list went through, "nothing was changed" would be wrong.
    return if (model.done > 0) next else stringResource(R.string.widget_nothing_changed, next)
}

@Composable
private fun finishedWords(model: AnswerModel): String = when {
    model.done > 1 -> pluralStringResource(R.plurals.widget_some_done, model.done, model.done)
    model.needsPin -> stringResource(R.string.widget_approved)
    else -> stringResource(R.string.widget_rejected)
}

@Composable
private fun RequestLine(line: Line, now: Instant?) {
    val name = line.kid ?: stringResource(R.string.widget_a_kid)
    Surface(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.surfaceContainerHigh) {
        Row(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(line.request.title, style = MaterialTheme.typography.titleMedium)
                Text(
                    if (now == null) name else stringResource(R.string.widget_kid_and_time, name, timeAgo(line.request.createdAt, now)),
                    style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            val amount = NumberFormat.getIntegerInstance().format(line.request.goldPoints)
            val signed = stringResource(if (line.request.kind == RequestKind.Chore) R.string.widget_plus else R.string.widget_minus, amount)
            val spoken = stringResource(R.string.widget_points_spoken, signed)
            Text(signed, Modifier.semantics { contentDescription = spoken }, color = MaterialTheme.colorScheme.secondary, style = MaterialTheme.typography.titleMedium)
        }
    }
}

/** What the answer does to the kid's points. */
@Composable
private fun meaning(line: Line, approve: Boolean): String {
    val points = line.request.goldPoints
    val words = when (line.request.kind) {
        RequestKind.Chore -> if (approve) R.plurals.widget_gets else R.plurals.widget_gets_not
        RequestKind.Reward -> if (approve) R.plurals.widget_pays else R.plurals.widget_keeps
    }
    return pluralStringResource(words, points.toInt(), line.kid ?: stringResource(R.string.widget_a_kid), NumberFormat.getIntegerInstance().format(points))
}

@Composable
private fun timeAgo(at: Instant, now: Instant): String {
    val passed = Duration.between(at, now)

    @Composable
    fun count(@PluralsRes words: Int, number: Long) = pluralStringResource(words, number.toInt(), number.toInt())
    return when {
        passed.toMinutes() < 1 -> stringResource(R.string.widget_just_now)
        passed.toHours() < 1 -> count(R.plurals.widget_minutes_ago, passed.toMinutes())
        passed.toDays() < 1 -> count(R.plurals.widget_hours_ago, passed.toHours())
        else -> count(R.plurals.widget_days_ago, passed.toDays())
    }
}

@Composable
internal fun words(trouble: Trouble): String = when {
    trouble.serverText != null -> trouble.serverText
    trouble.reason == Reason.WrongSecret -> stringResource(R.string.widget_wrong_pin)
    trouble.reason == Reason.TooManyTries && trouble.minutes != null -> pluralStringResource(R.plurals.widget_wait, trouble.minutes, trouble.minutes)
    trouble.reason == Reason.TooManyTries -> stringResource(R.string.widget_too_many)
    trouble.reason == Reason.Offline -> stringResource(R.string.widget_no_connection)
    trouble.reason == Reason.NotAllowed -> stringResource(R.string.widget_not_allowed)
    trouble.reason == Reason.NoLongerThere -> stringResource(R.string.widget_kid_gone)
    else -> stringResource(R.string.widget_failed)
}

@Composable
internal fun LoadingWindow(onClose: () -> Unit) {
    val working = stringResource(R.string.widget_window_working)
    WindowFrame(stringResource(R.string.widget_loading_title), onClose, buttons = { CloseButton(onClose) }) {
        CircularProgressIndicator(Modifier.align(Alignment.CenterHorizontally).semantics { contentDescription = working })
    }
}

/** Something that can't be done here, with the way into the app when that helps. */
@Composable
internal fun PlainWindow(title: String, detail: String, onClose: () -> Unit, onOpenApp: (() -> Unit)? = null) = WindowFrame(
    title, onClose,
    buttons = {
        CloseButton(onClose)
        if (onOpenApp != null) DoButton(stringResource(R.string.widget_open_app), onOpenApp)
    },
) { Text(detail, style = MaterialTheme.typography.bodyLarge) }

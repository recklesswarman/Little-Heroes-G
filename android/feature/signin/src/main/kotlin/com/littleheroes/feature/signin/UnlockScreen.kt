package com.littleheroes.feature.signin

import androidx.activity.compose.LocalActivity
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.key.utf16CodePoint
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.ParentTask
import com.littleheroes.core.data.WaitingTask
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.SideButton

/**
 * Asks for the parent's PIN or fingerprint whenever an action waits for it. It is a window of
 * its own, so it also covers sheets and dialogs, and Android keeps it out of screenshots.
 */
@Composable
fun UnlockScreen(services: HeroServices, sheet: CredentialSheet = AndroidCredentialSheet) {
    val wanted by services.unlock.unlockWanted.collectAsStateWithLifecycle()
    val model = viewModel { UnlockModel(services, sheet) }
    LaunchedEffect(wanted) { if (wanted) model.open() else model.closed() }
    if (!wanted) return

    Dialog(
        onDismissRequest = model::cancel,
        properties = DialogProperties(
            dismissOnClickOutside = false,
            securePolicy = SecureFlagPolicy.SecureOn,
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false,
        ),
    ) {
        val tasks by services.unlock.waitingTasks.collectAsStateWithLifecycle()
        UnlockPage(model, tasks)
    }
}

@Composable
private fun UnlockPage(model: UnlockModel, tasks: List<WaitingTask>) {
    val title = stringResource(model.title())
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    Surface(
        Modifier
            .fillMaxSize()
            .semantics { paneTitle = title }
            .onKeyEvent { model.onKey(it) }
            .focusRequester(focus)
            .focusable(),
    ) {
        Column(Modifier.safeDrawingPadding()) {
            TextButton(
                onClick = model::cancel,
                modifier = Modifier.align(Alignment.End).padding(horizontal = 8.dp).heightIn(min = 48.dp),
            ) { Text(stringResource(R.string.unlock_close)) }
            BoxWithConstraints(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                val page = Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp)
                // A phone on its side is too short for everything in one column.
                if (maxWidth >= 560.dp && maxHeight < 560.dp) {
                    Row(page, Arrangement.spacedBy(32.dp), Alignment.CenterVertically) {
                        Column(Modifier.widthIn(max = 360.dp).weight(1f, fill = false)) {
                            Prompt(model, title, tasks)
                            Buttons(model)
                        }
                        Pad(model, Modifier.widthIn(max = 320.dp).weight(1f, fill = false))
                    }
                } else {
                    Column(page.widthIn(max = 320.dp)) {
                        Prompt(model, title, tasks)
                        Pad(model)
                        Buttons(model)
                    }
                }
            }
        }
    }
}

@Composable
private fun Prompt(model: UnlockModel, title: String, tasks: List<WaitingTask>) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall, textAlign = TextAlign.Center)
        // So nobody lets something through that someone else tapped on this phone.
        tasks.firstOrNull()?.let { first ->
            Text(first.words(), style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
            val more = tasks.sumOf { it.more + 1 } - 1
            if (more > 0) {
                Text(pluralStringResource(R.plurals.unlock_more, more, more), style = MaterialTheme.typography.bodyLarge, textAlign = TextAlign.Center)
            }
        }
        Text(
            stringResource(model.detail()),
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
        Dots(model.pin.length)
        ProblemNotice(model.problem)
    }
}

/** One dot per digit. TalkBack hears how many, never which. */
@Composable
private fun Dots(count: Int) {
    val spoken = pluralStringResource(R.plurals.unlock_digits, count, count)
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.padding(top = 4.dp, bottom = 12.dp).clearAndSetSemantics {
            contentDescription = spoken
            liveRegion = LiveRegionMode.Polite
        },
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        repeat(maxOf(count, UnlockModel.MIN_PIN)) { index ->
            Box(Modifier.size(16.dp).background(if (index < count) colors.primary else colors.outline, CircleShape))
        }
    }
}

@Composable
private fun Pad(model: UnlockModel, modifier: Modifier = Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        listOf("123", "456", "789").forEach { row ->
            PadRow { row.forEach { DigitKey(it, model, Modifier.weight(1f)) } }
        }
        PadRow {
            Box(Modifier.weight(1f))
            DigitKey('0', model, Modifier.weight(1f))
            TextButton(
                onClick = model::deleteLast,
                modifier = Modifier.weight(1f).heightIn(min = 56.dp),
                enabled = model.pin.isNotEmpty() && !model.busy,
            ) { Icon(painterResource(R.drawable.ic_backspace), stringResource(R.string.unlock_delete)) }
        }
    }
}

@Composable
private fun Buttons(model: UnlockModel) {
    Column(Modifier.padding(top = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        MainButton(
            stringResource(model.button()),
            model::submit,
            Modifier.fillMaxWidth(),
            enabled = model.pinIsLongEnough,
            busy = model.busy,
        )
        val activity = LocalActivity.current
        if (model.step == PinStep.Enter && activity != null) {
            SideButton(
                stringResource(R.string.unlock_fingerprint),
                onClick = { model.useFingerprint(activity) },
                modifier = Modifier.fillMaxWidth(),
                enabled = !model.busy,
            )
        }
    }
}

@Composable
private fun PadRow(content: @Composable RowScope.() -> Unit) {
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically, content)
}

@Composable
private fun DigitKey(digit: Char, model: UnlockModel, modifier: Modifier) {
    FilledTonalButton(
        onClick = { model.type(digit) },
        modifier = modifier.heightIn(min = 56.dp),
        enabled = !model.busy,
        shape = MaterialTheme.shapes.medium,
        colors = ButtonDefaults.filledTonalButtonColors(
            containerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
            contentColor = MaterialTheme.colorScheme.onSurface,
        ),
    ) { Text(digit.toString(), style = MaterialTheme.typography.headlineSmall) }
}

/** For tablets with a keyboard. */
private fun UnlockModel.onKey(event: KeyEvent): Boolean {
    if (event.type != KeyEventType.KeyDown) return false
    val typed = event.utf16CodePoint.toChar()
    when {
        typed in '0'..'9' -> type(typed)
        event.key == Key.Backspace -> deleteLast()
        event.key == Key.Enter || event.key == Key.NumPadEnter -> submit()
        else -> return false
    }
    return true
}

@Composable
private fun WaitingTask.words(): String = when (task) {
    ParentTask.SendMessage -> stringResource(R.string.unlock_for_message)
    ParentTask.HearMessage -> stringResource(R.string.unlock_for_hearing)
    ParentTask.DeleteMessage -> stringResource(R.string.unlock_for_message_removal)
    ParentTask.SetBedtime -> stringResource(R.string.unlock_for_bedtime)
    ParentTask.ChangeSongs -> stringResource(R.string.unlock_for_songs)
    ParentTask.ChangeScreenTime -> named(R.string.unlock_for_screen_time)
    ParentTask.TabletInternet -> stringResource(R.string.unlock_for_internet)
    ParentTask.SendReport -> stringResource(R.string.unlock_for_report)
    ParentTask.ChangeStories -> stringResource(R.string.unlock_for_stories)
    ParentTask.ChangeRex -> stringResource(R.string.unlock_for_rex)
    ParentTask.ChangeSpelling -> named(R.string.unlock_for_spelling)
    ParentTask.ChangeWeeklyItems -> stringResource(R.string.unlock_for_weekly_items)
    ParentTask.PickTheme -> stringResource(R.string.unlock_for_theme)
    ParentTask.CheckNewItems -> stringResource(R.string.unlock_for_new_items)
    ParentTask.UpdateApp -> stringResource(R.string.unlock_for_update)
    ParentTask.ChangePin -> stringResource(R.string.unlock_for_pin)
    ParentTask.Pair -> stringResource(R.string.unlock_for_pair)
    ParentTask.AddPasskey -> stringResource(R.string.unlock_for_passkey)
    ParentTask.RemovePasskey -> stringResource(R.string.unlock_for_passkey_removal)
    ParentTask.AddParent -> named(R.string.unlock_for_add_parent)
    ParentTask.RemoveParent -> named(R.string.unlock_for_remove_parent)
    ParentTask.RemoveKid -> named(R.string.unlock_for_remove_kid)
    ParentTask.ChangeBalance -> named(R.string.unlock_for_balance)
    ParentTask.AddKid -> named(R.string.unlock_for_add_kid)
    ParentTask.ChangeKid -> named(R.string.unlock_for_kid)
    ParentTask.ChangeChore -> named(R.string.unlock_for_chore)
    ParentTask.RemoveChore -> named(R.string.unlock_for_chore_removal)
    ParentTask.ChangeRoutines -> stringResource(R.string.unlock_for_routines)
    ParentTask.OpenParentSide -> stringResource(R.string.unlock_for_parent_side)
    ParentTask.Approve -> named(R.string.unlock_for_approve)
    ParentTask.Reject -> named(R.string.unlock_for_reject)
    ParentTask.AddReward -> named(R.string.unlock_for_new_reward)
    ParentTask.GiveThing -> named(R.string.unlock_for_thing)
    ParentTask.GiveAgain -> named(R.string.unlock_for_gift_again)
    ParentTask.RemoveReward, ParentTask.TakeBack -> named(R.string.unlock_for_removal)
    ParentTask.ChangeLevel -> named(R.string.unlock_for_level)
    ParentTask.ChangeStoryVoice -> named(R.string.unlock_for_story_voice)
    ParentTask.ChangeKidStories -> named(R.string.unlock_for_kid_stories)
    ParentTask.LogOutDevice -> named(R.string.unlock_for_device)
    ParentTask.ChangeReward, ParentTask.ChangeShopItem, ParentTask.ChangeGearBonus -> named(R.string.unlock_for_change)
}

@Composable
private fun WaitingTask.named(@StringRes words: Int): String =
    name?.let { stringResource(words, it) } ?: stringResource(R.string.unlock_for_other)

private fun UnlockModel.title() = when (step) {
    PinStep.Enter -> R.string.unlock_title
    PinStep.Choose -> R.string.unlock_choose_title
    PinStep.Repeat -> R.string.unlock_repeat_title
}

private fun UnlockModel.detail() = when (step) {
    PinStep.Enter -> R.string.unlock_detail
    PinStep.Choose -> R.string.unlock_choose_detail
    PinStep.Repeat -> R.string.unlock_repeat_detail
}

private fun UnlockModel.button() = when (step) {
    PinStep.Enter -> R.string.unlock_button
    PinStep.Choose -> R.string.unlock_next
    PinStep.Repeat -> R.string.unlock_save
}

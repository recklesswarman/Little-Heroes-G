package com.littleheroes.feature.quests

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.littleheroes.core.data.GoalHabit
import com.littleheroes.core.data.KidGoal
import com.littleheroes.core.design.KidIconButton
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.ReadAloudButton
import com.littleheroes.core.pictures.WebPicture
import com.littleheroes.feature.gifts.R as GiftsR

/** The goal to look at first, beside the tabs. Boards 405, 406 and 408 of docs/sketches/habit-goals. */
@Composable
internal fun GoalCard(goal: KidGoal, onOpen: () -> Unit, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    val isReached = goal.gift != null
    val ink = if (isReached) colors.onSecondary else colors.onSurface
    val won = stringResource(R.string.goal_won)
    val spoken = if (isReached) won else stringResource(R.string.goal_spoken, goal.title, goal.daysLabel)
    Row(
        modifier.clip(RoundedCornerShape(20.dp)).background(if (isReached) colors.secondary else colors.surfaceContainer)
            .clickable(role = Role.Button, onClick = onOpen).semantics { contentDescription = spoken }.heightIn(min = 56.dp).padding(8.dp),
        Arrangement.spacedBy(10.dp), Alignment.CenterVertically,
    ) {
        Prize(goal.picture, 40.dp)
        if (isReached) {
            Text(won, Modifier.weight(1f).clearAndSetSemantics {}, color = ink, style = KidType.card.copy(fontSize = 17.sp, lineHeight = 21.sp))
            Icon(painterResource(GiftsR.drawable.gifts_box), null, Modifier.size(26.dp), tint = ink)
        } else {
            Column(Modifier.weight(1f).clearAndSetSemantics {}, Arrangement.spacedBy(6.dp)) {
                val words = KidType.card.copy(fontSize = 16.sp, lineHeight = 20.sp)
                FlowRow(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
                    Text(goal.title, Modifier.padding(end = 10.dp), style = words)
                    Text(goal.daysLabel, color = colors.primary, style = words, softWrap = false)
                }
                // Large text needs the room more than the bars do.
                if (LocalDensity.current.fontScale < 1.5f) {
                    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(4.dp)) {
                        repeat(goal.targetDays) { day ->
                            Box(Modifier.weight(1f).height(6.dp).background(if (day < goal.days) colors.primary else colors.surfaceContainerHighest, RoundedCornerShape(3.dp)))
                        }
                    }
                }
            }
            Icon(KidIcons.Back, null, Modifier.size(22.dp).rotate(180f), tint = colors.onSurfaceVariant)
        }
    }
}

/** Every open goal of the kid. Boards 407 and 409. */
@Composable
internal fun MyGoals(goals: List<KidGoal>, onOpenGift: (KidGoal) -> Unit, onClose: () -> Unit) {
    val voice = LocalReadAloud.current
    val title = stringResource(R.string.goal_mine)
    val close = {
        voice.stop()
        onClose()
    }
    Dialog(close, DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(
            Modifier.padding(16.dp).widthIn(max = 560.dp).fillMaxWidth().semantics { paneTitle = title },
            shape = MaterialTheme.shapes.extraLarge, color = MaterialTheme.colorScheme.surfaceContainer,
        ) {
            Column(Modifier.verticalScroll(rememberScrollState()).padding(18.dp), Arrangement.spacedBy(14.dp)) {
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    Text(title, Modifier.weight(1f).semantics { heading() }, style = KidType.title.copy(fontSize = 24.sp, lineHeight = 30.sp))
                    KidIconButton(KidIcons.Close, stringResource(R.string.goal_close), close, background = MaterialTheme.colorScheme.surfaceContainerHighest)
                }
                goals.forEach { goal -> Goal(goal) { voice.stop(); onOpenGift(goal) } }
            }
        }
    }
}

@Composable
private fun Goal(goal: KidGoal, onOpenGift: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val sentence = goal.sentence
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(colors.surfaceContainerHigh).padding(14.dp),
        Arrangement.spacedBy(14.dp),
    ) {
        Prize(goal.picture, 64.dp)
        Column(Modifier.weight(1f), Arrangement.spacedBy(10.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                    Text(goal.title, Modifier.semantics { heading() }, style = KidType.card)
                    Text(sentence, style = KidType.body)
                }
                ReadAloudButton("${goal.title}. $sentence", label = stringResource(R.string.goal_hear, goal.title))
            }
            if (goal.gift != null) {
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(colors.secondary).clickable(role = Role.Button, onClick = onOpenGift)
                        .heightIn(min = 52.dp).padding(horizontal = 12.dp, vertical = 8.dp),
                    Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally), Alignment.CenterVertically,
                ) {
                    Icon(painterResource(GiftsR.drawable.gifts_box), null, Modifier.size(24.dp), tint = colors.onSecondary)
                    Text(stringResource(R.string.goal_open_gift), color = colors.onSecondary, style = KidType.card)
                }
            } else {
                val label = goal.daysLabel
                Row(Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = label }, Arrangement.spacedBy(6.dp)) {
                    repeat(goal.targetDays) { day ->
                        val isDone = day < goal.days
                        Box(
                            Modifier.weight(1f).height(30.dp).background(if (isDone) colors.primary else colors.surfaceContainerHighest, RoundedCornerShape(9.dp)),
                            Alignment.Center,
                        ) { if (isDone) Icon(KidIcons.Check, null, Modifier.size(16.dp), tint = colors.onPrimary) }
                    }
                }
            }
        }
    }
}

@Composable
private fun Prize(picture: String, size: Dp) {
    Box(Modifier.size(size).clip(RoundedCornerShape(size / 4)).background(MaterialTheme.colorScheme.surfaceContainerLowest), Alignment.Center) {
        WebPicture(picture, null, Modifier.fillMaxSize().padding(size / 16))
    }
}

private val KidGoal.title: String
    @Composable get() = stringResource(
        when (habit) {
            GoalHabit.BrushTeeth -> R.string.goal_brush_teeth
            GoalHabit.DrinkWater -> R.string.goal_drink_water
            GoalHabit.TidyToys -> R.string.goal_tidy_toys
            GoalHabit.HealthySnack -> R.string.goal_healthy_snack
            GoalHabit.MakeBed -> R.string.goal_make_bed
            GoalHabit.Any -> R.string.goal_any
            null -> R.string.goal_habit
        },
    )

private val KidGoal.daysLabel: String
    @Composable get() = pluralStringResource(R.plurals.goal_days, targetDays, days, targetDays)

/** What is left to do, in words a kid hears. Never a sad one. */
private val KidGoal.sentence: String
    @Composable get() {
        val prize = if (hasArticle.containsMatchIn(prize)) prize else stringResource(R.string.goal_the, prize)
        if (gift != null) return stringResource(R.string.goal_open, prize)
        val left = targetDays - days
        val todo = pluralStringResource(if (days > 0) R.plurals.goal_left_more else R.plurals.goal_left, left, left, prize)
        return if (isNewStart) stringResource(R.string.goal_new_start, todo) else todo
    }

private val hasArticle = Regex("^(the|a|an|my|your)\\s", RegexOption.IGNORE_CASE)

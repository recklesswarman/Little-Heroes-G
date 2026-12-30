package com.littleheroes.feature.settings

import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.design.Panel

/** One learning level per kid. */
@Composable
fun LearningLevelPage(services: HeroServices, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val model = viewModel { LevelsViewModel(services) }
    val state by model.state.collectAsStateWithLifecycle()
    SettingsPage(stringResource(R.string.level_title), onBack, modifier) {
        Hint(stringResource(R.string.level_detail))
        val kids = state.shown
        if (kids == null) {
            Panel { NotReady(state.saved, model::retry) }
        } else {
            kids.forEachIndexed { index, kid ->
                KidPanel(kid, index, saving = kid.kid.id in state.saving, state.notes[kid.kid.id]) { model.pick(kid.kid, it) }
            }
            Hint(stringResource(R.string.level_always_wins))
        }
    }
}

@Composable
private fun KidPanel(shown: KidLevel, index: Int, saving: Boolean, note: Note?, onPick: (LearningLevel) -> Unit) = Panel {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        KidLetter(shown.kid.name, index)
        Text(shown.kid.name, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleLarge.copy(fontSize = 18.sp, lineHeight = 24.sp))
    }
    LevelButtons(shown, saving, onPick)
    if (note != null) Message(note)
    val words = shown.level.words
    Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
        Effect(R.string.level_battle, words.battle)
        Effect(R.string.level_workout, words.workout)
        Effect(R.string.level_games, words.games)
    }
}

@Composable
private fun LevelButtons(shown: KidLevel, saving: Boolean, onPick: (LearningLevel) -> Unit) {
    val group = stringResource(R.string.level_for, shown.kid.name)
    BoxWithConstraints(Modifier.selectableGroup().semantics { contentDescription = group }) {
        val button = @Composable { level: LearningLevel, modifier: Modifier ->
            LevelButton(level, isOn = level == shown.level, enabled = !saving, modifier) { onPick(level) }
        }
        if (maxWidth / LocalDensity.current.fontScale < 280.dp) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                LearningLevel.entries.forEach { button(it, Modifier.fillMaxWidth()) }
            }
        } else {
            Row(Modifier.height(IntrinsicSize.Max), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                LearningLevel.entries.forEach { button(it, Modifier.weight(1f).fillMaxHeight()) }
            }
        }
    }
}

@Composable
private fun LevelButton(level: LearningLevel, isOn: Boolean, enabled: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val ink = if (isOn) colors.onPrimary else colors.onSurface
    Column(
        modifier.heightIn(min = 60.dp)
            .clip(MaterialTheme.shapes.medium)
            .background(if (isOn) colors.primary else colors.surfaceContainerHighest)
            .selectable(isOn, enabled = enabled, role = Role.RadioButton, onClick = onClick)
            .padding(horizontal = 2.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(stringResource(level.words.name), color = ink, style = RowTitle)
        Text(stringResource(level.words.grade), color = ink, style = MaterialTheme.typography.titleSmall, textAlign = TextAlign.Center)
    }
}

@Composable
private fun Effect(@StringRes what: Int, @StringRes how: Int) {
    val title = @Composable { modifier: Modifier ->
        Text(stringResource(what), modifier, style = MaterialTheme.typography.titleLarge.copy(fontSize = 14.sp, lineHeight = 19.sp))
    }
    val detail = @Composable { modifier: Modifier ->
        Text(stringResource(how), modifier, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    val together = Modifier.semantics(mergeDescendants = true) {}
    // Large text doesn't fit the narrow first column without breaking words.
    if (LocalDensity.current.fontScale > 1.3f) {
        Column(together) {
            title(Modifier)
            detail(Modifier)
        }
    } else {
        Row(together, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            title(Modifier.width(104.dp))
            detail(Modifier.weight(1f))
        }
    }
}

private class LevelWords(
    @param:StringRes val name: Int,
    @param:StringRes val grade: Int,
    @param:StringRes val battle: Int,
    @param:StringRes val workout: Int,
    @param:StringRes val games: Int,
)

private val easy = LevelWords(R.string.level_easy, R.string.level_easy_grade, R.string.level_easy_battle, R.string.level_easy_workout, R.string.level_easy_games)
private val medium =
    LevelWords(R.string.level_medium, R.string.level_medium_grade, R.string.level_medium_battle, R.string.level_medium_workout, R.string.level_medium_games)
private val hard = LevelWords(R.string.level_hard, R.string.level_hard_grade, R.string.level_hard_battle, R.string.level_hard_workout, R.string.level_hard_games)

private val LearningLevel.words
    get() = when (this) {
        LearningLevel.Easy -> easy
        LearningLevel.Medium -> medium
        LearningLevel.Hard -> hard
    }

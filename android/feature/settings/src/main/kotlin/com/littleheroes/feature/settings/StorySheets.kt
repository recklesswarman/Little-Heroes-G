package com.littleheroes.feature.settings

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.littleheroes.core.contract.Pronouns
import com.littleheroes.core.contract.StoryAge
import com.littleheroes.core.contract.StoryMood
import com.littleheroes.core.contract.StoryProfile
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.StoryProfileChange
import com.littleheroes.core.design.MainButton

/** Choices are only sent with Done. The PIN page couldn't show above an open sheet. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ProfileSheet(sheet: StorySheet, kid: Kid, profile: StoryProfile, onClose: () -> Unit, onDone: (StoryProfileChange) -> Unit) {
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
    ) {
        ProfileChoices(sheet, kid, profile, onDone)
    }
}

@Composable
private fun ProfileChoices(sheet: StorySheet, kid: Kid, profile: StoryProfile, onDone: (StoryProfileChange) -> Unit) {
    var age by rememberSaveable { mutableStateOf(profile.age) }
    var mood by rememberSaveable { mutableStateOf(profile.mood) }
    var forKid by rememberSaveable { mutableStateOf(profile.kid) }
    var forPet by rememberSaveable { mutableStateOf(profile.pet) }
    Column(
        Modifier.verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        when (sheet) {
            StorySheet.Age -> {
                Title(stringResource(R.string.stories_age_for, kid.name), stringResource(R.string.stories_age_detail))
                Options(stringResource(R.string.stories_age), StoryAge.entries, age, { it.words }) { age = it }
            }
            StorySheet.Mood -> {
                Title(stringResource(R.string.stories_mood_for, kid.name), stringResource(R.string.stories_mood_detail))
                Options(stringResource(R.string.stories_mood), StoryMood.entries, mood, { it.words }) { mood = it }
            }
            StorySheet.Pronouns -> {
                Title(stringResource(R.string.stories_pronouns), stringResource(R.string.stories_pronouns_sheet_detail))
                PronounGrid(kid.name, Pronouns.entries - Pronouns.It, forKid) { forKid = it }
                PronounGrid(stringResource(R.string.stories_pet_of, kid.name), Pronouns.entries, forPet) { forPet = it }
            }
        }
        MainButton(
            stringResource(R.string.stories_done),
            onClick = {
                onDone(
                    StoryProfileChange(
                        age.takeIf { it != profile.age }, mood.takeIf { it != profile.mood },
                        forKid.takeIf { it != profile.kid }, forPet.takeIf { it != profile.pet },
                    ),
                )
            },
            modifier = Modifier.fillMaxWidth().padding(top = 6.dp),
        )
    }
}

@Composable
private fun Title(title: String, detail: String) {
    Heading(title)
    Hint(detail)
}

@Composable
private fun <T> Options(label: String, all: List<T>, picked: T, words: (T) -> ChoiceWords, onPick: (T) -> Unit) {
    Column(Modifier.selectableGroup().semantics { contentDescription = label }, Arrangement.spacedBy(8.dp)) {
        all.forEach { each ->
            PickSurface(each == picked, Modifier.fillMaxWidth(), { onPick(each) }, MaterialTheme.colorScheme.surfaceContainerLowest) {
                PickedRow(each == picked) {
                    Text(stringResource(words(each).name), style = RowTitle)
                    Text(
                        stringResource(words(each).detail),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
}

@Composable
private fun PronounGrid(whose: String, all: List<Pronouns>, picked: Pronouns, onPick: (Pronouns) -> Unit) {
    Text(whose, Modifier.padding(horizontal = 4.dp), style = RowTitle)
    Column(Modifier.selectableGroup().semantics { contentDescription = whose }, Arrangement.spacedBy(8.dp)) {
        all.chunked(2).forEach { pair ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                pair.forEach { each ->
                    PickSurface(each == picked, Modifier.weight(1f), { onPick(each) }, MaterialTheme.colorScheme.surfaceContainerLowest) {
                        PickedRow(each == picked) { Text(stringResource(each.words), style = RowTitle) }
                    }
                }
                if (pair.size == 1) Column(Modifier.weight(1f)) {}
            }
        }
    }
}

@Composable
private fun PickedRow(isOn: Boolean, words: @Composable () -> Unit) {
    Row(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) { words() }
        if (isOn) Icon(painterResource(R.drawable.settings_check), null, Modifier.size(24.dp), tint = MaterialTheme.colorScheme.secondary)
    }
}

internal class ChoiceWords(@param:StringRes val name: Int, @param:StringRes val detail: Int)

internal val StoryAge.words
    get() = when (this) {
        StoryAge.Threes -> ChoiceWords(R.string.age_threes, R.string.age_threes_line)
        StoryAge.Fives -> ChoiceWords(R.string.age_fives, R.string.age_fives_line)
        StoryAge.Sevens -> ChoiceWords(R.string.age_sevens, R.string.age_sevens_line)
    }

internal val StoryMood.words
    get() = when (this) {
        StoryMood.Calm -> ChoiceWords(R.string.mood_calm, R.string.mood_calm_line)
        StoryMood.Cozy -> ChoiceWords(R.string.mood_cozy, R.string.mood_cozy_line)
        StoryMood.Silly -> ChoiceWords(R.string.mood_silly, R.string.mood_silly_line)
        StoryMood.Adventure -> ChoiceWords(R.string.mood_adventure, R.string.mood_adventure_line)
    }

internal val Pronouns.words
    @StringRes get() = when (this) {
        Pronouns.They -> R.string.pronouns_they
        Pronouns.It -> R.string.pronouns_it
        Pronouns.She -> R.string.pronouns_she
        Pronouns.He -> R.string.pronouns_he
    }

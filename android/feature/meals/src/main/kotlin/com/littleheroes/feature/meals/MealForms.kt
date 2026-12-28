package com.littleheroes.feature.meals

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.littleheroes.core.contract.MealRules
import com.littleheroes.core.contract.MealType
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.SideButton
import java.time.format.TextStyle

@Composable
internal fun AddMealPage(state: MealsState, draft: Draft, model: MealsViewModel, modifier: Modifier) = MealsFrame(
    stringResource(R.string.meals_add), model::dropMeal, modifier.imePadding(),
    foot = {
        SideButton(stringResource(R.string.meals_cancel), model::dropMeal, Modifier.weight(1f).heightIn(min = 56.dp), enabled = !state.isBusy)
        MainButton(stringResource(R.string.meals_add_done), model::addMeal, Modifier.weight(1f), busy = state.isBusy)
    },
) {
    val days = (0L..6L).map(state.week::plusDays)
    Choices(R.string.meals_day, 4, days, { it == draft.date }, { it.weekday(TextStyle.SHORT) }, { it.weekday(TextStyle.FULL) }) { model.edit { copy(date = it) } }
    Choices(R.string.meals_meal, 2, MealType.entries, { it == draft.type }, { stringResource(it.words) }) { model.edit { copy(type = it) } }
    Field(R.string.meals_what, draft.title, R.string.meals_what_example, R.string.meals_what_missing.takeIf { state.isTitleMissing }) {
        model.edit { copy(title = it.take(MealRules.MAX_TITLE)) }
    }
    Field(R.string.meals_note, draft.notes, R.string.meals_note_example, isLast = true) { model.edit { copy(notes = it.take(MealRules.MAX_NOTES)) } }
    if (draft.type.isAtSchool) {
        Switches { SwitchRow(R.drawable.meals_fork, R.string.meals_replace, R.string.meals_replace_how, draft.replacesSchool) { model.edit { copy(replacesSchool = it) } } }
    }
    Said(state.note)
}

@Composable
internal fun MealSettingsPage(state: MealsState, model: MealsViewModel, onBack: () -> Unit, modifier: Modifier) = MealsFrame(
    stringResource(R.string.meals_settings), onBack, modifier.imePadding(),
) {
    val settings = state.settings ?: return@MealsFrame
    val isFree = !state.isBusy
    Switches {
        SwitchRow(R.drawable.meals_fork, R.string.meals_show_school, R.string.meals_show_school_how, settings.showSchoolMenu, isFree) { model.change { copy(showSchoolMenu = it) } }
        HorizontalDivider(color = MaterialTheme.colorScheme.surfaceContainerHighest)
        SwitchRow(R.drawable.meals_list, R.string.meals_show_all, R.string.meals_show_all_how, settings.showAllSchoolItems, isFree) { model.change { copy(showAllSchoolItems = it) } }
        HorizontalDivider(color = MaterialTheme.colorScheme.surfaceContainerHighest)
        SwitchRow(R.drawable.meals_bell, R.string.meals_alert, R.string.meals_alert_how, settings.tomorrowLunchAlert, isFree) { model.change { copy(tomorrowLunchAlert = it) } }
    }
    Heading(R.string.meals_school)
    Panel {
        Column {
            Text(state.school, style = RowTitle)
            Quiet(stringResource(R.string.meals_school_from))
        }
        var link by rememberSaveable { mutableStateOf("") }
        var round by rememberSaveable { mutableIntStateOf(0) }
        val save = {
            if (isFree && model.saveSchool(link)) {
                link = ""
                round++
            }
        }
        // A new, empty field after each school.
        key(round) {
            Field(R.string.meals_school_link, link, R.string.meals_school_example, R.string.meals_school_wrong.takeIf { state.isSchoolWrong }, isLast = true, isLink = true, onDone = save) {
                link = it.take(MAX_LINK)
                model.forgetNote()
            }
        }
        SideButton(stringResource(R.string.meals_school_save), save, Modifier.fillMaxWidth(), enabled = isFree && link.isNotBlank())
    }
    Said(state.note)
    Quiet(stringResource(R.string.meals_apps), Modifier.padding(horizontal = 4.dp))
}

private const val MAX_LINK = 200

@Composable
private fun Heading(@StringRes text: Int) =
    Text(stringResource(text), Modifier.padding(horizontal = 4.dp).semantics { heading() }, style = MaterialTheme.typography.titleLarge.copy(fontSize = 18.sp))

@Composable
private fun <T> Choices(
    @StringRes title: Int, columns: Int, all: List<T>, isOn: (T) -> Boolean, text: @Composable (T) -> String, spoken: @Composable (T) -> String = text, onPick: (T) -> Unit,
) {
    val name = stringResource(title)
    val colors = MaterialTheme.colorScheme
    Heading(title)
    Column(Modifier.selectableGroup().semantics { contentDescription = name }, Arrangement.spacedBy(8.dp)) {
        all.chunked(columns).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                row.forEach { one ->
                    val words = spoken(one)
                    val on = isOn(one)
                    Box(
                        Modifier.weight(1f).heightIn(min = 48.dp).clip(MaterialTheme.shapes.medium).background(if (on) colors.tertiary else colors.surfaceContainerHighest)
                            .selectable(on, role = Role.RadioButton) { onPick(one) }.semantics { contentDescription = words }.padding(6.dp),
                        Alignment.Center,
                    ) { Text(text(one), color = if (on) colors.onTertiary else colors.onSurface, style = RowTitle) }
                }
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

/** Keeps its own text, because a fast keyboard would lose letters on the way through the view model. */
@Composable
private fun Field(
    @StringRes label: Int, value: String, @StringRes example: Int, @StringRes problem: Int? = null, isLast: Boolean = false, isLink: Boolean = false,
    onDone: () -> Unit = {}, onType: (String) -> Unit,
) {
    var text by rememberSaveable { mutableStateOf(value) }
    val name = stringResource(label)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(name, Modifier.padding(horizontal = 4.dp), style = RowTitle)
        OutlinedTextField(
            text,
            {
                text = it
                onType(it)
            },
            Modifier.fillMaxWidth().semantics { contentDescription = name },
            placeholder = { Text(stringResource(example), maxLines = 1) },
            isError = problem != null, supportingText = problem?.let { { Text(stringResource(it)) } },
            keyboardOptions = KeyboardOptions(
                if (isLink) KeyboardCapitalization.None else KeyboardCapitalization.Sentences, keyboardType = if (isLink) KeyboardType.Uri else KeyboardType.Text,
                imeAction = if (isLast) ImeAction.Done else ImeAction.Next,
            ),
            keyboardActions = if (isLink) KeyboardActions(onDone = { onDone() }) else KeyboardActions.Default,
            singleLine = true, shape = MaterialTheme.shapes.medium,
        )
    }
}

@Composable
private fun Switches(content: @Composable () -> Unit) = Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer) {
    Column(Modifier.padding(horizontal = 16.dp)) { content() }
}

@Composable
private fun SwitchRow(@DrawableRes icon: Int, @StringRes title: Int, @StringRes text: Int, isOn: Boolean, isEnabled: Boolean = true, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().toggleable(isOn, enabled = isEnabled, role = Role.Switch, onValueChange = onChange).heightIn(min = 60.dp).padding(vertical = 8.dp),
        Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
    ) {
        Icon(painterResource(icon), null, Modifier.size(24.dp), tint = MaterialTheme.colorScheme.tertiary)
        Column(Modifier.weight(1f)) {
            Text(stringResource(title), style = RowTitle)
            Quiet(stringResource(text))
        }
        Switch(isOn, onCheckedChange = null, enabled = isEnabled)
    }
}

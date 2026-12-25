package com.littleheroes.feature.rewards

import androidx.activity.compose.BackHandler
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.Kid
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.ScrollingPage

@Composable
internal fun AddRewardPage(
    state: AddRewardUiState,
    form: AddRewardViewModel,
    /** Called with the reward's name once it is added, or null when the parent gives up. */
    onLeave: (String?) -> Unit,
    modifier: Modifier = Modifier,
) {
    var isAskingToLeave by rememberSaveable { mutableStateOf(false) }
    val nameFocus = remember { FocusRequester() }
    val priceFocus = remember { FocusRequester() }
    val descriptionFocus = remember { FocusRequester() }
    val draft = state.draft

    LaunchedEffect(state.addedName) { state.addedName?.let(onLeave) }

    val back = {
        when {
            // The answer is on its way. Leaving now would hide whether it worked.
            state.saving -> Unit
            draft != Draft() -> isAskingToLeave = true
            else -> onLeave(null)
        }
    }
    BackHandler(onBack = back)

    ScrollingPage(modifier.imePadding()) {
        PageHeader(stringResource(R.string.rewards_add), onBack = back)
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Panel {
                Field(
                    value = draft.name,
                    onValue = { text -> form.edit { it.copy(name = text) } },
                    label = R.string.rewards_name,
                    focus = nameFocus,
                    problem = when {
                        !state.showChecks -> null
                        draft.nameIsMissing -> stringResource(R.string.rewards_name_missing)
                        draft.nameIsTooLong -> pluralStringResource(R.plurals.rewards_too_long, MAX_NAME, MAX_NAME)
                        else -> null
                    },
                    example = stringResource(R.string.rewards_name_example),
                )
                Field(
                    value = draft.price,
                    onValue = { text -> form.edit { it.copy(price = text) } },
                    label = R.string.rewards_price_points,
                    focus = priceFocus,
                    problem = stringResource(R.string.rewards_price_check, MAX_PRICE).takeIf { state.showChecks && draft.priceIsWrong },
                    keyboard = KeyboardType.Number,
                )
                Field(
                    value = draft.description,
                    onValue = { text -> form.edit { it.copy(description = text) } },
                    label = R.string.rewards_description,
                    focus = descriptionFocus,
                    problem = pluralStringResource(R.plurals.rewards_too_long, MAX_DESCRIPTION, MAX_DESCRIPTION)
                        .takeIf { state.showChecks && draft.descriptionIsTooLong },
                    isLast = true,
                )
            }
            Panel {
                Question(R.string.rewards_who)
                KidChips(state.kids, draft.heroIds, onAll = form::chooseAllKids, onKid = form::toggleKid)
                Question(R.string.rewards_category)
                Categories(draft.category) { category -> form.edit { it.copy(category = category) } }
                Question(R.string.rewards_icon)
                Icons(draft.icon) { icon -> form.edit { it.copy(icon = icon) } }
            }
            state.problem?.let { Notice(it.text(), isError = true) }
            MainButton(
                stringResource(R.string.rewards_add),
                onClick = {
                    if (!form.add()) {
                        when {
                            draft.nameIsMissing || draft.nameIsTooLong -> nameFocus
                            draft.priceIsWrong -> priceFocus
                            else -> descriptionFocus
                        }.requestFocus()
                    }
                },
                modifier = Modifier.fillMaxWidth(),
                busy = state.saving,
            )
        }
    }

    if (isAskingToLeave) {
        AlertDialog(
            onDismissRequest = { isAskingToLeave = false },
            title = { Text(stringResource(R.string.rewards_leave_title)) },
            text = { Text(stringResource(R.string.rewards_leave_detail), style = MaterialTheme.typography.bodyLarge) },
            confirmButton = {
                TextButton({ onLeave(null) }, Modifier.heightIn(min = 48.dp)) { Text(stringResource(R.string.rewards_leave_yes)) }
            },
            dismissButton = {
                TextButton({ isAskingToLeave = false }, Modifier.heightIn(min = 48.dp)) {
                    Text(stringResource(R.string.rewards_leave_no))
                }
            },
        )
    }
}

@Composable
private fun Field(
    value: String,
    onValue: (String) -> Unit,
    @StringRes label: Int,
    focus: FocusRequester,
    problem: String?,
    example: String? = null,
    keyboard: KeyboardType = KeyboardType.Text,
    isLast: Boolean = false,
) {
    OutlinedTextField(
        value = value,
        onValueChange = onValue,
        modifier = Modifier.fillMaxWidth().focusRequester(focus),
        label = { Text(stringResource(label)) },
        placeholder = example?.let { { Text(it) } },
        isError = problem != null,
        supportingText = problem?.let { { Text(it) } },
        keyboardOptions = KeyboardOptions(
            capitalization = KeyboardCapitalization.Sentences,
            keyboardType = keyboard,
            imeAction = if (isLast) ImeAction.Done else ImeAction.Next,
        ),
        singleLine = !isLast,
        shape = MaterialTheme.shapes.medium,
    )
}

@Composable
private fun Question(@StringRes text: Int) =
    Text(stringResource(text), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)

@Composable
private fun KidChips(kids: List<Kid>, chosen: Set<String>, onAll: () -> Unit, onKid: (String) -> Unit) {
    val isAll = kids.none { it.id in chosen }
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Choice(stringResource(R.string.rewards_all_kids), isAll, onAll)
        // With one kid there is nothing to choose.
        if (kids.size > 1) kids.forEach { kid -> Choice(kid.name, kid.id in chosen, { onKid(kid.id) }) }
    }
}

@Composable
private fun Categories(chosen: RewardCategory, onChoose: (RewardCategory) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        RewardCategory.entries.forEach { category ->
            val label = when (category) {
                RewardCategory.Experience -> R.string.rewards_category_experience
                RewardCategory.Outing -> R.string.rewards_category_outing
                RewardCategory.Treat -> R.string.rewards_category_treat
                RewardCategory.Privilege -> R.string.rewards_category_privilege
            }
            Choice(stringResource(label), category == chosen, { onChoose(category) })
        }
    }
}

@Composable
private fun Choice(text: String, isOn: Boolean, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    FilterChip(
        selected = isOn,
        onClick = onClick,
        label = { Text(text, Modifier.padding(vertical = 8.dp), style = MaterialTheme.typography.titleSmall) },
        leadingIcon = if (isOn) {
            { Icon(painterResource(R.drawable.rewards_check), contentDescription = null, modifier = Modifier.size(18.dp)) }
        } else {
            null
        },
        shape = MaterialTheme.shapes.small,
        colors = FilterChipDefaults.filterChipColors(
            selectedContainerColor = colors.secondary,
            selectedLabelColor = colors.onSecondary,
            selectedLeadingIconColor = colors.onSecondary,
        ),
    )
}

@Composable
private fun Icons(chosen: String, onChoose: (String) -> Unit) {
    val colors = MaterialTheme.colorScheme
    FlowRow(
        Modifier.selectableGroup(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        maxItemsInEachRow = 4,
    ) {
        RewardIcon.entries.forEach { icon ->
            val isOn = icon.webName == chosen
            Box(
                Modifier.size(56.dp)
                    .clip(MaterialTheme.shapes.medium)
                    .background(if (isOn) colors.secondary else colors.surfaceContainerHighest)
                    .selectable(selected = isOn, role = Role.RadioButton, onClick = { onChoose(icon.webName) }),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    painterResource(icon.drawable),
                    contentDescription = stringResource(icon.label),
                    modifier = Modifier.size(28.dp),
                    tint = if (isOn) colors.onSecondary else colors.onSurface,
                )
            }
        }
    }
}

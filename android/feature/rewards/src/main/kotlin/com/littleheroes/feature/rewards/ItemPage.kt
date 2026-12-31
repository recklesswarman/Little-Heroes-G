package com.littleheroes.feature.rewards

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.GearBonusKind
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.ScrollingPage

@Composable
internal fun ItemPage(
    state: ItemUiState,
    actions: ItemViewModel,
    onBack: () -> Unit,
    onDone: () -> Unit,
    /** Called with the name, when it is known. */
    onGone: (String?) -> Unit,
    modifier: Modifier = Modifier,
) {
    var title by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(state.row, state.gone) {
        state.row?.let { title = it.item.title }
        if (state.gone) onGone(title)
    }

    val row = state.row
    ScrollingPage(modifier.imePadding()) {
        PageHeader(row?.item?.title.orEmpty(), onBack = onBack)
        if (row == null) {
            Loading()
            return@ScrollingPage
        }
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Panel {
                if (row.item is Priced.Reward) About(row.item) else Text(row.who(), style = MaterialTheme.typography.bodyLarge)
                TypedField(
                    value = state.priceText,
                    onValue = actions::typePrice,
                    label = stringResource(if (row.item is Priced.Reward) R.string.rewards_price_points else R.string.rewards_price_coins),
                    problem = stringResource(R.string.rewards_price_check, row.item.maxPrice).takeIf { state.priceIsWrong },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { onDone() }),
                )
                SaveStatus(row, Field.Price)
            }
            // With one kid there is nothing to choose.
            if (row.item is Priced.Reward && state.kids.size > 1) {
                Panel {
                    Question(R.string.rewards_who)
                    KidChips(state.kids, row.heroIds, onAll = actions::chooseAllKids, onKid = actions::chooseKid)
                    SaveStatus(row, Field.Kids)
                }
            }
            row.bonus?.let { bonus ->
                Panel {
                    Question(R.string.rewards_bonus)
                    TypedField(
                        value = state.bonusText,
                        onValue = actions::typeBonus,
                        label = stringResource(R.string.rewards_bonus_percent),
                        problem = stringResource(R.string.rewards_bonus_check, MAX_BONUS).takeIf { state.bonusIsWrong },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = { onDone() }),
                    )
                    BonusKinds((row.item as? Priced.Shop)?.item?.category.orEmpty(), bonus.kind, actions::chooseBonus)
                    SaveStatus(row, Field.Bonus)
                }
            }
            MainButton(stringResource(R.string.rewards_done), onDone, Modifier.fillMaxWidth())
            if (row.item is Priced.Reward) {
                TextButton(
                    onClick = actions::askToRemove,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error),
                ) { Text(stringResource(R.string.rewards_remove), style = MaterialTheme.typography.titleMedium) }
            }
        }
    }

    if (row != null && (state.removal == Removal.Asking || state.removal == Removal.Working)) {
        RemoveDialog(row.item.title, state, onRemove = actions::remove, onKeep = actions::keep)
    }
}

@Composable
private fun About(item: Priced.Reward) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Icon(
            painterResource(RewardIcon.named(item.reward.icon).drawable),
            contentDescription = null,
            modifier = Modifier.size(32.dp),
            tint = MaterialTheme.colorScheme.secondary,
        )
        if (item.reward.description.isNotBlank()) {
            Text(item.reward.description, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
        }
    }
}

private val petClothes = setOf("pet gear", "masks", "capes", "armor", "boots")

/**
 * The kinds the web offers for this item, as bonusChoices in src/data/gearBonus.js does. The one it has now is always
 * there, so an older item still says what it gives.
 */
internal fun bonusChoices(category: String, chosen: GearBonusKind): List<GearBonusKind> {
    val offered = when (category.lowercase()) {
        in petClothes -> listOf(GearBonusKind.Coins, GearBonusKind.Xp, GearBonusKind.Damage)
        "weapons" -> listOf(GearBonusKind.Damage)
        else -> emptyList()
    }
    return (offered + chosen).distinct()
}

@Composable
private fun BonusKinds(category: String, chosen: GearBonusKind, onChoose: (GearBonusKind) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        bonusChoices(category, chosen).forEach { kind ->
            val label = when (kind) {
                GearBonusKind.Coins -> R.string.rewards_bonus_coins
                GearBonusKind.Xp -> R.string.rewards_bonus_xp
                GearBonusKind.Defense -> R.string.rewards_bonus_defense
                GearBonusKind.Damage -> R.string.rewards_bonus_damage
                GearBonusKind.Speed -> R.string.rewards_bonus_speed
                GearBonusKind.Joy -> R.string.rewards_bonus_joy
                GearBonusKind.Energy -> R.string.rewards_bonus_energy
                GearBonusKind.Hygiene -> R.string.rewards_bonus_hygiene
            }
            Choice(stringResource(label), kind == chosen, { onChoose(kind) })
        }
    }
}

@Composable
private fun RemoveDialog(title: String, state: ItemUiState, onRemove: () -> Unit, onKeep: () -> Unit) {
    val isWorking = state.removal == Removal.Working
    AlertDialog(
        onDismissRequest = onKeep,
        title = { Text(stringResource(R.string.rewards_remove_title, title)) },
        text = {
            // A long name and large text can fill a small screen.
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(stringResource(R.string.rewards_remove_detail), style = MaterialTheme.typography.bodyLarge)
                state.removeProblem?.let { Notice(it.text(), isError = true) }
            }
        },
        confirmButton = {
            TextButton(
                onClick = onRemove,
                modifier = Modifier.heightIn(min = 48.dp),
                enabled = !isWorking,
                colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error),
            ) { Text(stringResource(if (isWorking) R.string.rewards_removing else R.string.rewards_remove_yes)) }
        },
        dismissButton = {
            TextButton(onKeep, Modifier.heightIn(min = 48.dp), enabled = !isWorking) {
                Text(stringResource(R.string.rewards_remove_no))
            }
        },
    )
}

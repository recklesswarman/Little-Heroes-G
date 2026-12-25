package com.littleheroes.feature.rewards

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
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
import androidx.compose.material3.OutlinedTextField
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
                if (row.item is Priced.Reward) About(row) else Text(row.who(), style = MaterialTheme.typography.bodyLarge)
                OutlinedTextField(
                    value = state.priceText,
                    onValueChange = actions::type,
                    modifier = Modifier.fillMaxWidth(),
                    label = {
                        Text(stringResource(if (row.item is Priced.Reward) R.string.rewards_price_points else R.string.rewards_price_coins))
                    },
                    isError = state.priceIsWrong,
                    supportingText = if (state.priceIsWrong) {
                        { Text(stringResource(R.string.rewards_price_check, row.item.maxPrice)) }
                    } else {
                        null
                    },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { onDone() }),
                    singleLine = true,
                    shape = MaterialTheme.shapes.medium,
                )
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
private fun About(row: PriceRow) {
    val reward = (row.item as Priced.Reward).reward
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Icon(
            painterResource(RewardIcon.named(reward.icon).drawable),
            contentDescription = null,
            modifier = Modifier.size(32.dp),
            tint = MaterialTheme.colorScheme.secondary,
        )
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (reward.description.isNotBlank()) Text(reward.description, style = MaterialTheme.typography.bodyLarge)
            Text(
                stringResource(R.string.rewards_for, row.who()),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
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

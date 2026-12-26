package com.littleheroes.feature.rewards

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.Kid

@Composable
internal fun Question(@StringRes text: Int) =
    Text(stringResource(text), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)

@Composable
internal fun KidChips(kids: List<Kid>, chosen: Set<String>, onAll: () -> Unit, onKid: (String) -> Unit) {
    val isAll = kids.none { it.id in chosen }
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Choice(stringResource(R.string.rewards_all_kids), isAll, onAll)
        // With one kid there is nothing to choose.
        if (kids.size > 1) kids.forEach { kid -> Choice(kid.name, kid.id in chosen, { onKid(kid.id) }) }
    }
}

@Composable
internal fun Choice(text: String, isOn: Boolean, onClick: () -> Unit) {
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

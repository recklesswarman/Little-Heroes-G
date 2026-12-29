package com.littleheroes.feature.inbox

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.MissedChore
import com.littleheroes.core.data.MissedReason
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.SideButton
import java.text.NumberFormat
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** A chore the server refused: what, who, when and why, and what a parent can do. */
@Composable
internal fun MissedCard(
    chore: MissedChore,
    kids: List<Kid>,
    /** Another one of this chore is waiting for an answer, so this one can't be counted yet. */
    blocked: Boolean,
    busy: Boolean,
    onCount: () -> Unit,
    onRemove: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val kid = kids.named(chore.heroId)
    val name = kidName(kid)
    var asking by rememberSaveable { mutableStateOf(false) }
    Panel(modifier) {
        Column(Modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                KidBadge(kid, kids, Modifier.align(Alignment.Top))
                Column(Modifier.weight(1f)) {
                    Text(
                        stringResource(R.string.inbox_missed_who_when, name, doneWhen(chore.doneAt)),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Text(chore.title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                }
            }
            Text(why(chore, name), style = MaterialTheme.typography.bodyLarge)
            pays(chore)?.let {
                Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (chore.alsoThatDay) Note(stringResource(R.string.inbox_missed_also))
            if (blocked) Note(stringResource(R.string.inbox_missed_answer_first))
        }
        val countLabel = stringResource(R.string.inbox_missed_count_label, chore.title, name)
        val removeLabel = stringResource(R.string.inbox_missed_remove_label, chore.title, name)
        // A chore that is gone has no reward to work out.
        val canCount = chore.reason != MissedReason.Gone
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val stacked = maxWidth / LocalDensity.current.fontScale < 220.dp
            val remove = @Composable { size: Modifier ->
                SideButton(
                    stringResource(R.string.inbox_missed_remove),
                    { asking = true },
                    size.heightIn(min = 56.dp).semantics { contentDescription = removeLabel },
                    enabled = !busy,
                )
            }
            val count = @Composable { size: Modifier ->
                MainButton(
                    stringResource(R.string.inbox_missed_count),
                    onCount,
                    size.semantics { contentDescription = countLabel },
                    enabled = !blocked,
                    busy = busy,
                )
            }
            when {
                !canCount -> remove(Modifier.fillMaxWidth())
                stacked -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    count(Modifier.fillMaxWidth())
                    remove(Modifier.fillMaxWidth())
                }
                else -> Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    remove(Modifier.widthIn(min = 104.dp))
                    count(Modifier.weight(1f))
                }
            }
        }
    }
    if (asking) {
        AlertDialog(
            onDismissRequest = { asking = false },
            title = { Text(stringResource(R.string.inbox_missed_remove_ask, chore.title)) },
            text = { Text(stringResource(R.string.inbox_missed_remove_detail, name)) },
            confirmButton = {
                TextButton({
                    asking = false
                    onRemove()
                }) { Text(stringResource(R.string.inbox_missed_remove)) }
            },
            dismissButton = { TextButton({ asking = false }) { Text(stringResource(R.string.inbox_missed_keep)) } },
        )
    }
}

@Composable
private fun Note(text: String) = Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.secondary)

@Composable
private fun why(chore: MissedChore, name: String) = when (chore.reason) {
    MissedReason.Late -> stringResource(R.string.inbox_missed_late)
    MissedReason.DayLimit -> stringResource(R.string.inbox_missed_limit, name)
    MissedReason.Waiting -> stringResource(R.string.inbox_missed_waiting, chore.title, name)
    MissedReason.Gone -> stringResource(R.string.inbox_missed_gone)
    MissedReason.Error -> stringResource(R.string.inbox_missed_error)
}

/** What counting it gives, going by the reward when it was refused. */
@Composable
private fun pays(chore: MissedChore): String? {
    if (chore.reason == MissedReason.Gone) return null
    val format = NumberFormat.getIntegerInstance()
    val coins = pluralStringResource(R.plurals.inbox_missed_coins, chore.coins.toInt(), format.format(chore.coins))
    val points = pluralStringResource(R.plurals.inbox_missed_points, chore.goldPoints.toInt(), format.format(chore.goldPoints))
    return when {
        chore.coins > 0 && chore.goldPoints > 0 -> stringResource(R.string.inbox_missed_gives_both, coins, points)
        chore.coins > 0 -> stringResource(R.string.inbox_missed_gives, coins)
        chore.goldPoints > 0 -> stringResource(R.string.inbox_missed_gives, points)
        else -> null
    }
}

/** "Saturday 4:10 PM" within the week, "Dec 3" before that. */
@Composable
private fun doneWhen(at: Instant): String {
    val here = at.atZone(ZoneId.systemDefault())
    val locale = LocalConfiguration.current.locales[0]
    return if (Duration.between(at, LocalNow.current).toDays() < 6) {
        "${DateTimeFormatter.ofPattern("EEEE", locale).format(here)} ${clockTime(here.toLocalTime())}"
    } else {
        DateTimeFormatter.ofPattern("MMM d", locale).format(here)
    }
}

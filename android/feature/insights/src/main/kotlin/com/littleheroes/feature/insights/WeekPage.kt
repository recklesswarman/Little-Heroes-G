package com.littleheroes.feature.insights

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.KidWeek
import com.littleheroes.core.data.Reason
import com.littleheroes.core.design.EmptyState
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.Panel
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.launch

/** What the Sunday report will say, and sending it now. */
@Composable
fun SundayReportPage(services: HeroServices, onBack: () -> Unit, modifier: Modifier = Modifier, onFridgeDisplay: (() -> Unit)? = null) {
    val weeks by remember(services) { services.weeklyReport.weeks.catch { } }.collectAsStateWithLifecycle(null)
    var sending by remember { mutableStateOf(false) }
    var noBrowser by remember { mutableStateOf(false) }
    var note by remember { mutableStateOf<Pair<Int, Boolean>?>(null) }
    val scope = rememberCoroutineScope()
    InsightPage(stringResource(R.string.week_title), onBack, modifier) {
        Quiet(stringResource(R.string.week_intro))
        val all = weeks
        if (all == null) {
            NotReady(offline = false, onRetry = {})
            return@InsightPage
        }
        if (all.isEmpty()) {
            EmptyState(stringResource(R.string.insight_no_kids), stringResource(R.string.insight_no_kids_detail))
            return@InsightPage
        }
        all.forEach { Week(it) }
        note?.let { (text, isError) -> Notice(stringResource(text), isError = isError) }
        MainButton(
            stringResource(R.string.week_send),
            {
                sending = true
                note = null
                scope.launch {
                    note = try {
                        services.weeklyReport.send()
                        R.string.week_sent to false
                    } catch (e: HeroException) {
                        val words = when (e.reason) {
                            Reason.Offline -> R.string.week_offline
                            Reason.TooManyTries -> R.string.week_many
                            Reason.Cancelled -> R.string.week_locked
                            else -> R.string.week_failed
                        }
                        words to true
                    }
                    sending = false
                }
            },
            Modifier.fillMaxWidth(),
            busy = sending,
        )
        if (onFridgeDisplay != null) {
            val onWeb = stringResource(R.string.week_on_web)
            Panel {
                Column(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp)
                        .clickable(role = Role.Button) {
                            noBrowser = try {
                                onFridgeDisplay()
                                false
                            } catch (_: IllegalArgumentException) {
                                true
                            }
                        }
                        .semantics { stateDescription = onWeb },
                    Arrangement.Center,
                ) {
                    Text(stringResource(R.string.week_fridge), style = MaterialTheme.typography.titleLarge.copy(fontSize = 16.sp, lineHeight = 21.sp))
                    Quiet(stringResource(R.string.week_fridge_detail))
                }
            }
            if (noBrowser) Notice(stringResource(R.string.week_no_browser), isError = true)
        }
    }
}

@Composable
private fun Week(week: KidWeek) = Panel {
    val colors = MaterialTheme.colorScheme
    Column {
        Text(week.kid.name, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge.copy(fontSize = 18.sp, lineHeight = 23.sp))
        val waiting = listOfNotNull(
            week.choresWaiting.takeIf { it > 0 }?.let { pluralStringResource(R.plurals.week_chores_waiting, it, it) },
            week.rewardsWaiting.takeIf { it.isNotEmpty() }?.let { stringResource(R.string.week_rewards_waiting, it.joinToString()) },
        )
        Quiet(if (waiting.isEmpty()) stringResource(R.string.week_nothing_waits) else waiting.joinToString("\n"))
    }
    val numbers = listOf(
        week.chores.toLong() to R.string.week_chores,
        week.activeDays.toLong() to R.string.week_active_days,
        week.reading.toLong() to R.string.week_reading,
        week.brushing.toLong() to R.string.week_brushing,
        week.workouts.toLong() to R.string.week_workouts,
        week.points to R.string.week_points,
    )
    val columns = if (isCramped()) 2 else 3
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        numbers.chunked(columns).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                row.forEach { (value, label) ->
                    Column(
                        Modifier.weight(1f).clip(MaterialTheme.shapes.medium).background(colors.surfaceContainerLow)
                            .semantics(mergeDescendants = true) {}.padding(vertical = 10.dp, horizontal = 4.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text(value.toString(), style = MaterialTheme.typography.titleLarge)
                        Quiet(stringResource(label))
                    }
                }
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

package com.littleheroes.feature.inbox

import androidx.compose.foundation.BorderStroke
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.littleheroes.core.data.ApprovalRequest
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.MissedChore
import com.littleheroes.core.data.MissedReason
import com.littleheroes.core.data.RequestKind
import com.littleheroes.core.design.EmptyState
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.SideButton
import java.text.NumberFormat
import java.time.LocalDate

@Composable
internal fun InboxPage(
    viewModel: InboxViewModel,
    listState: LazyListState,
    onOpenRequest: (ApprovalRequest) -> Unit,
    onOpenMessage: () -> Unit,
    onOpenWeekly: (LocalDate, WeeklyStart) -> Unit,
    modifier: Modifier = Modifier,
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val online by rememberOnline()
    val undoMillis = undoMillis()
    val requests = state.requests.orEmpty()
    val approveAll = @Composable { width: Modifier ->
        ApproveAllButton(requests.size, { viewModel.decide(requests, true, undoMillis) }, width)
    }

    BoxWithConstraints(modifier.fillMaxSize()) {
        // Large text makes a screen as good as lower: a fixed bar would cover what is under it.
        val short = isShort(maxHeight / LocalDensity.current.fontScale.coerceAtLeast(1f))
        val wide = !short && maxWidth / LocalDensity.current.fontScale.coerceAtLeast(1f) >= 840.dp &&
            requests.isNotEmpty() && state.missed.isNotEmpty()
        val requestCard: @Composable (ApprovalRequest, Modifier) -> Unit = { request, width ->
            RequestCard(
                request = request,
                kids = state.kids,
                onOpen = { onOpenRequest(request) },
                onDecide = { approve -> viewModel.decide(listOf(request), approve, undoMillis) },
                modifier = width,
            )
        }
        val missedCard: @Composable (MissedChore, Modifier) -> Unit = { chore, width ->
            MissedCard(
                chore = chore,
                kids = state.kids,
                blocked = chore.reason == MissedReason.Waiting &&
                    requests.any { it.heroId == chore.heroId && it.title == chore.title },
                busy = chore.id in state.answering,
                onCount = { viewModel.count(chore) },
                onRemove = { viewModel.remove(chore) },
                modifier = width,
            )
        }
        Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
            val width = Modifier.widthIn(max = PageWidth).fillMaxWidth()
            val rowWidth = width.padding(horizontal = 16.dp)
            LazyColumn(
                Modifier.weight(1f).fillMaxWidth(),
                state = listState,
                contentPadding = PaddingValues(bottom = 16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                item(key = "header") { Header(state.requests?.size, state.weekly.forInbox.size, state.newMessages, onOpenMessage, width) }
                if (!online && requests.isNotEmpty()) {
                    item(key = "offline") { Notice(stringResource(R.string.inbox_offline_banner), rowWidth) }
                }
                items(state.weekly.forInbox, key = { "weekly ${it.week}" }) { glance ->
                    WeeklyCard(glance, state.weekly.settings, state.newItems[glance.week], { onOpenWeekly(glance.week, it) }, rowWidth)
                }
                // A wide screen puts the two lists side by side.
                if (wide) {
                    item(key = "columns") {
                        Row(
                            Modifier.widthIn(max = PageWidth * 2).fillMaxWidth().padding(horizontal = 16.dp),
                            horizontalArrangement = Arrangement.spacedBy(16.dp),
                        ) {
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                ListTitle(stringResource(R.string.inbox_waiting_title))
                                requests.forEach { key(it.id) { requestCard(it, Modifier.fillMaxWidth()) } }
                            }
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                ListTitle(stringResource(R.string.inbox_missed_title))
                                state.missed.forEach { key(it.id) { missedCard(it, Modifier.fillMaxWidth()) } }
                            }
                        }
                    }
                } else {
                    items(requests, key = { "request ${it.id}" }) { requestCard(it, rowWidth) }
                    if (state.missed.isNotEmpty()) {
                        item(key = "missed") { ListTitle(stringResource(R.string.inbox_missed_title), rowWidth.padding(top = 8.dp)) }
                    }
                    items(state.missed, key = { "missed ${it.id}" }) { missedCard(it, rowWidth) }
                }
                if (state.isNothing) item(key = "nothing") { NothingToShow(state, online, width) }
                if (short && requests.size > 1) item(key = "all") { approveAll(rowWidth) }
            }
            Notices(state, viewModel, rowWidth.padding(bottom = if (!short && requests.size > 1) 8.dp else 16.dp))
            if (!short && requests.size > 1) approveAll(rowWidth.padding(top = 4.dp, bottom = 16.dp))
        }
    }
}

@Composable
private fun ListTitle(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.secondary)
}

@Composable
private fun Header(count: Int?, others: Int, newMessages: Int, onOpenMessage: () -> Unit, modifier: Modifier) {
    val messageLabel = if (newMessages == 0) {
        stringResource(R.string.inbox_message_label)
    } else {
        pluralStringResource(R.plurals.inbox_message_new_label, newMessages, newMessages)
    }
    PageHeader(
        title = stringResource(R.string.inbox_title),
        modifier = modifier,
        detail = when {
            count == null -> null
            others > 0 -> pluralStringResource(R.plurals.weekly_things_waiting, count + others, count + others)
            count == 0 -> stringResource(R.string.inbox_nothing_waiting)
            else -> pluralStringResource(R.plurals.inbox_waiting, count, count)
        },
    ) {
        Box {
            SideButton(stringResource(R.string.inbox_message), onOpenMessage, spoken = messageLabel, icon = R.drawable.inbox_send)
            if (newMessages > 0) NewCount(newMessages, Modifier.align(Alignment.TopEnd))
        }
    }
}

/** On the corner of the Message button, which says the same to TalkBack. */
@Composable
private fun NewCount(count: Int, modifier: Modifier) {
    val colors = MaterialTheme.colorScheme
    Box(
        modifier.offset(x = 6.dp, y = (-6).dp).defaultMinSize(minWidth = 26.dp, minHeight = 26.dp)
            .background(colors.surface, CircleShape).padding(2.dp).background(colors.secondary, CircleShape).padding(horizontal = 6.dp)
            .clearAndSetSemantics {},
        contentAlignment = Alignment.Center,
    ) {
        Text(if (count > 99) "99+" else count.toString(), style = MaterialTheme.typography.labelLarge, color = colors.onSecondary)
    }
}

@Composable
private fun RequestCard(
    request: ApprovalRequest,
    kids: List<Kid>,
    onOpen: () -> Unit,
    onDecide: (approve: Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    val kid = kids.named(request.heroId)
    val name = kidName(kid)
    val isReward = request.kind == RequestKind.Reward
    Panel(modifier) {
        BoxWithConstraints(Modifier.semantics(mergeDescendants = true) {}) {
            // Large text on a small phone leaves no room for the points beside the title.
            val narrow = maxWidth / LocalDensity.current.fontScale < 220.dp
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                KidBadge(kid, kids, Modifier.align(Alignment.Top))
                Column(Modifier.weight(1f)) {
                    Text(
                        if (isReward) {
                            stringResource(R.string.inbox_wants_to_spend, name)
                        } else {
                            stringResource(R.string.inbox_who_when, name, timeAgo(request.doneAt ?: request.createdAt, short = true))
                        },
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Text(request.title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                    if (narrow) Points(request)
                }
                if (!narrow) Points(request)
            }
        }
        if (request.photo != null) PhotoLink(stringResource(R.string.inbox_see_photo_label, request.title, name), onOpen)
        DecisionButtons(
            request = request,
            kid = kid,
            approveText = stringResource(if (isReward) R.string.inbox_approve_reward else R.string.inbox_approve),
            onDecide = onDecide,
        )
    }
}

@Composable
private fun Points(request: ApprovalRequest) {
    val spoken = pluralStringResource(
        if (request.kind == RequestKind.Reward) R.plurals.inbox_costs else R.plurals.inbox_earns,
        request.goldPoints.toInt(),
        NumberFormat.getIntegerInstance().format(request.goldPoints),
    )
    Surface(color = MaterialTheme.colorScheme.surfaceContainer, contentColor = MaterialTheme.colorScheme.secondary) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(signedPoints(request), Modifier.semantics { contentDescription = spoken }, style = MaterialTheme.typography.titleLarge)
            Picture(R.drawable.inbox_star, Modifier.size(18.dp))
        }
    }
}

@Composable
private fun PhotoLink(label: String, onClick: () -> Unit) {
    Surface(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth().semantics { contentDescription = label },
        shape = MaterialTheme.shapes.medium,
        color = MaterialTheme.colorScheme.surfaceContainerHigh,
        contentColor = MaterialTheme.colorScheme.tertiary,
    ) {
        Row(
            Modifier.heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Picture(R.drawable.inbox_camera)
            Text(stringResource(R.string.inbox_see_photo), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
            Picture(R.drawable.inbox_open, Modifier.size(18.dp))
        }
    }
}

@Composable
private fun NothingToShow(state: InboxState, online: Boolean, modifier: Modifier) {
    when {
        !online -> EmptyState(stringResource(R.string.inbox_offline), stringResource(R.string.inbox_offline_detail), modifier)
        state.requests != null -> Column(modifier.padding(top = 48.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Badge(MaterialTheme.colorScheme.primary, size = 72.dp) {
                Surface(color = MaterialTheme.colorScheme.primary) { Picture(R.drawable.inbox_check, Modifier.size(36.dp)) }
            }
            EmptyState(stringResource(R.string.inbox_caught_up), stringResource(R.string.inbox_caught_up_detail))
        }
        state.trouble != null -> EmptyState(stringResource(R.string.inbox_cant_load), whyText(state.trouble), modifier)
        else -> Loading(stringResource(R.string.inbox_loading), modifier)
    }
}

@Composable
private fun Notices(state: InboxState, viewModel: InboxViewModel, modifier: Modifier) {
    state.missedProblem?.let { (reason, message) ->
        Notice(
            text = stringResource(R.string.inbox_missed_not_sent, whyText(reason, message)),
            modifier = modifier,
            isError = true,
        ) { NoticeAction(stringResource(R.string.inbox_ok), viewModel::dismissMissedProblem, MaterialTheme.colorScheme.onErrorContainer) }
    }
    state.problem?.let { problem ->
        val why = whyText(problem.reason, problem.serverMessage)
        val count = problem.requests.size
        Notice(
            text = if (count == 1) {
                stringResource(R.string.inbox_back_in_list, problem.requests.first().title, why)
            } else {
                pluralStringResource(R.plurals.inbox_back_in_list_many, count, count, why)
            },
            modifier = modifier,
            isError = true,
        ) { NoticeAction(stringResource(R.string.inbox_ok), viewModel::dismissProblem, MaterialTheme.colorScheme.onErrorContainer) }
    }
    if (state.tooLate.isNotEmpty()) {
        val count = state.tooLate.size
        Notice(
            text = if (count == 1) {
                stringResource(R.string.inbox_too_late, state.tooLate.first().title)
            } else {
                pluralStringResource(R.plurals.inbox_too_late_many, count, count)
            },
            modifier = modifier,
            isError = true,
        ) { NoticeAction(stringResource(R.string.inbox_ok), viewModel::dismissProblem, MaterialTheme.colorScheme.onErrorContainer) }
    }
    state.waiting?.let { decision ->
        val count = decision.requests.size
        Notice(
            text = when {
                !decision.approve -> stringResource(
                    if (decision.requests.first().kind == RequestKind.Chore) R.string.inbox_rejected else R.string.inbox_rejected_reward,
                )
                count == 1 -> stringResource(R.string.inbox_approved_for, kidName(state.kids.named(decision.requests.first().heroId)))
                else -> stringResource(R.string.inbox_approved_all, count)
            },
            modifier = modifier,
        ) { NoticeAction(stringResource(R.string.inbox_undo), viewModel::undo, MaterialTheme.colorScheme.onTertiaryContainer) }
    }
}

@Composable
private fun ApproveAllButton(count: Int, onClick: () -> Unit, modifier: Modifier) {
    val green = MaterialTheme.colorScheme.primary
    OutlinedButton(
        onClick = onClick,
        modifier = modifier.heightIn(min = 52.dp),
        shape = MaterialTheme.shapes.medium,
        colors = ButtonDefaults.outlinedButtonColors(contentColor = green),
        border = BorderStroke(2.dp, green),
    ) { Text(stringResource(R.string.inbox_approve_all, count), style = MaterialTheme.typography.titleMedium) }
}

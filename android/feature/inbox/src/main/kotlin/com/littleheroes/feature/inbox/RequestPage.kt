package com.littleheroes.feature.inbox

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.coerceIn
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.littleheroes.core.data.ApprovalRequest
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.PhotoProof
import com.littleheroes.core.data.RequestKind
import com.littleheroes.core.design.EmptyState
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.ScrollingPage
import java.text.NumberFormat

@Composable
internal fun RequestPage(viewModel: RequestViewModel, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val undoMillis = undoMillis()
    val request = state.request
    val buttons = @Composable { shown: ApprovalRequest, width: Modifier ->
        DecisionButtons(
            request = shown,
            kid = state.kids.named(shown.heroId),
            approveText = stringResource(R.string.request_approve_points, signedPoints(shown)),
            onDecide = { approve ->
                viewModel.decide(shown, approve, undoMillis)
                onBack()
            },
            modifier = width,
        )
    }

    BoxWithConstraints(modifier.fillMaxSize()) {
        val short = isShort(maxHeight)
        val photoHeight = (minOf(maxWidth, PageWidth) * 0.65f).coerceIn(120.dp, (maxHeight * 0.55f).coerceAtLeast(120.dp))
        Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
            ScrollingPage(Modifier.weight(1f)) {
                PageHeader(request?.title ?: stringResource(R.string.request_title), onBack = onBack)
                when {
                    request != null -> Details(request, state.kids.named(request.heroId), photoHeight)
                    !state.loading -> EmptyState(stringResource(R.string.request_gone), stringResource(R.string.request_gone_detail))
                    state.trouble != null -> EmptyState(stringResource(R.string.inbox_cant_load), whyText(state.trouble!!))
                    else -> Loading(stringResource(R.string.inbox_loading))
                }
                if (short && request != null) buttons(request, Modifier.padding(16.dp))
            }
            if (!short && request != null) {
                buttons(request, Modifier.widthIn(max = PageWidth).padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 16.dp))
            }
        }
    }
}

@Composable
private fun Details(request: ApprovalRequest, kid: Kid?, photoHeight: Dp) {
    val name = kidName(kid)
    val photo = request.photo
    Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        if (photo != null) {
            Photo(photo.url, stringResource(R.string.request_photo_label, request.title, name), Modifier.fillMaxWidth().height(photoHeight))
        }
        Column {
            Text(
                stringResource(if (request.kind == RequestKind.Reward) R.string.request_wants else R.string.request_done, name),
                style = MaterialTheme.typography.titleLarge,
            )
            Text(
                stringResource(if (photo != null) R.string.request_sent_photo else R.string.request_sent, timeAgo(request.createdAt)),
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            request.doneAt?.let {
                Text(
                    stringResource(R.string.request_done_earlier, timeAgo(it)),
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        if (photo != null) PhotoCheck(photo)
        Panel {
            Fact(stringResource(R.string.request_points), signedPoints(request), MaterialTheme.colorScheme.secondary)
            if (request.coinsAlreadyPaid > 0) {
                HorizontalDivider()
                val coins = NumberFormat.getIntegerInstance().format(request.coinsAlreadyPaid)
                Fact(stringResource(R.string.request_coins), stringResource(R.string.inbox_plus, coins), MaterialTheme.colorScheme.onSurface)
            }
        }
    }
}

/** Advice only. It never decides, so it always ends by saying who does. */
@Composable
private fun PhotoCheck(photo: PhotoProof) {
    val sure = photo.confidence
    if (sure == null && photo.feedback.isBlank()) return
    val result = if (sure != null) stringResource(R.string.request_check, sure) else stringResource(R.string.request_check_unsure)
    val youDecide = stringResource(R.string.request_you_decide)
    Tip(R.drawable.inbox_spark) {
        Text(
            buildAnnotatedString {
                withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(result) }
                if (sure == null) append(":")
                if (photo.feedback.isNotBlank()) append(" ${photo.feedback.trim()}")
                append(" $youDecide")
            },
            style = MaterialTheme.typography.bodyLarge,
        )
    }
}

@Composable
private fun Fact(label: String, value: String, color: Color) {
    Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
        Text(value, color = color, style = MaterialTheme.typography.titleMedium)
    }
}

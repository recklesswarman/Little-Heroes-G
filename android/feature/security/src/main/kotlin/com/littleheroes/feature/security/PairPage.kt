package com.littleheroes.feature.security

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.PersistableBundle
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.isSensitiveData
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import com.littleheroes.core.design.EmptyState
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.SideButton

@Composable
internal fun PairPage(model: PairViewModel, onBack: () -> Unit, modifier: Modifier = Modifier) {
    KeepOffScreenshots()
    val shown by model.state.collectAsStateWithLifecycle()
    val lifecycle = LocalLifecycleOwner.current
    LaunchedEffect(model, lifecycle) { lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) { model.countDown() } }

    NotedPage(
        note = null,
        onCloseNote = {},
        modifier = modifier,
        header = { PageHeader(stringResource(R.string.security_pair), onBack = onBack) },
    ) {
        when (val state = shown) {
            PairState.Loading -> Panel { Loading() }
            is PairState.Code -> Codes(state)
            PairState.RanOut -> NoCode(
                stringResource(R.string.security_code_ran_out),
                stringResource(R.string.security_code_ran_out_detail),
                model,
            )
            is PairState.Failed -> NoCode(stringResource(R.string.security_code_failed), state.note.words(), model)
        }
    }
}

@Composable
private fun NoCode(title: String, detail: String, model: PairViewModel) {
    EmptyState(title, detail, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
    MainButton(stringResource(R.string.security_code_new), { model.newCode() }, Modifier.fillMaxWidth())
}

@Composable
private fun Codes(state: PairState.Code) {
    Text(stringResource(R.string.security_pair_how), style = MaterialTheme.typography.bodyLarge)
    Panel { Code(stringResource(R.string.security_household_code), state.householdCode, stringResource(R.string.security_copy_household)) }
    Panel {
        Code(stringResource(R.string.security_one_time_code), state.token, stringResource(R.string.security_copy_one_time))
        SmallPrint(stringResource(R.string.security_code_case))
        TimeLeft(state.secondsLeft)
    }
    if (state.replacesOld) {
        Text(
            stringResource(R.string.security_code_replaced),
            Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            style = MaterialTheme.typography.bodyLarge,
        )
    }
}

/** Large, in letters where l, I, 0 and O look different. A long code is shown in groups of four. */
@Composable
private fun Code(label: String, code: String, copyLabel: String) {
    val context = LocalContext.current
    val spoken = stringResource(R.string.security_code_spoken, label, code.toList().joinToString(" "))
    Text(label, Modifier.clearAndSetSemantics {}, style = RowTitle)
    FlowRow(
        // Screen readers say it; other accessibility services don't get it.
        Modifier.fillMaxWidth().clearAndSetSemantics {
            contentDescription = spoken
            isSensitiveData = true
        },
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        itemVerticalAlignment = Alignment.CenterVertically,
    ) {
        code.chunked(if (code.length > 12) 4 else 12).forEach {
            Text(it, style = MaterialTheme.typography.headlineMedium.copy(fontFamily = FontFamily.Monospace))
        }
    }
    SideButton(stringResource(R.string.security_copy), { copySecret(context, label, code) }, spoken = copyLabel)
}

@Composable
private fun TimeLeft(seconds: Long) {
    val minutes = (seconds / 60).toInt()
    // Rounded for TalkBack, which would otherwise have a new text every second.
    val spoken = if (minutes == 0) {
        stringResource(R.string.security_code_left_seconds)
    } else {
        pluralStringResource(R.plurals.security_code_left_minutes, minutes, minutes)
    }
    Text(
        stringResource(R.string.security_code_left, "%d:%02d".format(minutes, seconds % 60)),
        Modifier.clearAndSetSemantics { contentDescription = spoken },
        style = MaterialTheme.typography.titleMedium,
        color = MaterialTheme.colorScheme.secondary,
    )
}

/** Marked as sensitive, so the keyboard and Android's copy preview don't show it. */
internal fun copySecret(context: Context, label: String, secret: String) {
    val clip = ClipData.newPlainText(label, secret)
    // ClipDescription.EXTRA_IS_SENSITIVE, which has its own name only from Android 13.
    clip.description.extras = PersistableBundle().apply { putBoolean("android.content.extra.IS_SENSITIVE", true) }
    context.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
}

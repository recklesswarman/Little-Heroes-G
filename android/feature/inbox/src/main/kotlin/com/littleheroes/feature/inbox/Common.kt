package com.littleheroes.feature.inbox

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.text.format.DateFormat
import android.view.accessibility.AccessibilityManager
import androidx.annotation.DrawableRes
import androidx.annotation.PluralsRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.ApprovalRequest
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.RequestKind
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.SideButton
import kotlinx.coroutines.delay
import java.text.NumberFormat
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.time.LocalTime
import java.time.format.DateTimeFormatter

internal val PageWidth = 640.dp

internal val LocalNow = compositionLocalOf<Instant> { error("InboxTab provides the time") }

/** Moves on by itself, so "5 min ago" stays true while a page is open. */
@Composable
internal fun rememberNow(clock: Clock): Instant {
    val now by produceState(clock.instant(), clock) {
        while (true) {
            value = clock.instant()
            delay(30_000)
        }
    }
    return now
}

@Composable
internal fun timeAgo(at: Instant, short: Boolean = false): String {
    val passed = Duration.between(at, LocalNow.current)
    @Composable
    fun count(@PluralsRes words: Int, number: Long) = pluralStringResource(words, number.toInt(), number.toInt())
    return when {
        passed.toMinutes() < 1 -> stringResource(R.string.inbox_just_now)
        passed.toHours() < 1 -> count(if (short) R.plurals.inbox_minutes_ago_short else R.plurals.inbox_minutes_ago, passed.toMinutes())
        passed.toDays() < 1 -> count(R.plurals.inbox_hours_ago, passed.toHours())
        else -> count(R.plurals.inbox_days_ago, passed.toDays())
    }
}

/** "7 AM", "7:30 AM" or "07:00", as the phone is set. */
@Composable
internal fun clockTime(time: LocalTime): String {
    val context = LocalContext.current
    val locale = LocalConfiguration.current.locales[0]
    val parts = if (DateFormat.is24HourFormat(context)) "Hm" else if (time.minute == 0) "h" else "hm"
    return DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, parts), locale).format(time)
}

@Composable
internal fun kidName(kid: Kid?): String = kid?.name ?: stringResource(R.string.inbox_a_kid)

internal fun List<Kid>.named(heroId: String): Kid? = firstOrNull { it.id == heroId }

@Composable
internal fun whyText(reason: Reason, serverMessage: String? = null): String = when (reason) {
    Reason.Offline -> stringResource(R.string.inbox_why_offline)
    Reason.Cancelled -> stringResource(R.string.inbox_why_cancelled)
    Reason.NotAllowed -> stringResource(R.string.inbox_why_not_allowed)
    Reason.TooManyTries -> stringResource(R.string.inbox_why_too_many)
    Reason.Refused -> serverMessage ?: stringResource(R.string.inbox_why_unknown)
    Reason.WrongSecret, Reason.NoLongerThere, Reason.Unknown -> stringResource(R.string.inbox_why_unknown)
}

/** "+20" for a chore, "−50" for a reward. */
@Composable
internal fun signedPoints(request: ApprovalRequest): String = stringResource(
    if (request.kind == RequestKind.Chore) R.string.inbox_plus else R.string.inbox_minus,
    NumberFormat.getIntegerInstance().format(request.goldPoints),
)

/** The first letter in the kid's own color, by their place in the family. */
@Composable
internal fun KidBadge(kid: Kid?, kids: List<Kid>, modifier: Modifier = Modifier, size: Dp = 44.dp) {
    val colors = MaterialTheme.colorScheme
    val tints = listOf(colors.tertiary, colors.secondary, colors.primary, colors.error)
    Badge(tints[kids.indexOf(kid).coerceAtLeast(0) % tints.size], modifier, size) {
        // Follows the circle, not the text size, so a large font still fits.
        val letter = with(LocalDensity.current) { (size * 0.42f).toSp() }
        Text(
            kidName(kid).take(1).uppercase(),
            color = colors.surface,
            style = MaterialTheme.typography.titleLarge.copy(fontSize = letter, lineHeight = letter),
        )
    }
}

/** A circle for looks only. The words next to it say the same. */
@Composable
internal fun Badge(color: Color, modifier: Modifier = Modifier, size: Dp = 44.dp, content: @Composable () -> Unit) {
    Box(
        modifier.size(size).background(color, CircleShape).clearAndSetSemantics {},
        contentAlignment = Alignment.Center,
    ) { content() }
}

@Composable
internal fun Picture(@DrawableRes id: Int, modifier: Modifier = Modifier) =
    Icon(painterResource(id), contentDescription = null, modifier)

/** Blue box for advice and tips. */
@Composable
internal fun Tip(@DrawableRes icon: Int, content: @Composable () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.medium, color = colors.onTertiary, contentColor = colors.tertiary) {
        Row(Modifier.padding(16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Picture(icon)
            content()
        }
    }
}

@Composable
internal fun NoticeAction(text: String, onClick: () -> Unit, color: Color) {
    TextButton(onClick, Modifier.heightIn(min = 48.dp), colors = ButtonDefaults.textButtonColors(contentColor = color)) {
        Text(text, style = MaterialTheme.typography.titleSmall)
    }
}

@Composable
internal fun Loading(label: String, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().padding(48.dp), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(Modifier.semantics { contentDescription = label })
    }
}

/** The shared side button in the sketches' dark gray. Its own orange would outshine Approve. */
@Composable
internal fun QuietButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    val quiet = colors.copy(secondaryContainer = colors.surfaceContainerHighest, onSecondaryContainer = colors.onSurface)
    MaterialTheme(colorScheme = quiet) { SideButton(text, onClick, modifier) }
}

/** Too low for a bar that stays in place, such as a phone on its side or with its keyboard open. */
internal fun isShort(height: Dp) = height < 480.dp

/** Reject and Approve. They stack when large text leaves no room side by side. */
@Composable
internal fun DecisionButtons(
    request: ApprovalRequest,
    kid: Kid?,
    approveText: String,
    onDecide: (approve: Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    val name = kidName(kid)
    val approveLabel = stringResource(
        if (request.kind == RequestKind.Reward) R.string.inbox_approve_reward_label else R.string.inbox_approve_label,
        request.title,
        name,
    )
    val rejectLabel = stringResource(R.string.inbox_reject_label, request.title, name)
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val stacked = maxWidth / LocalDensity.current.fontScale < 220.dp
        val reject = @Composable { size: Modifier ->
            QuietButton(stringResource(R.string.inbox_reject), { onDecide(false) }, size.heightIn(min = 56.dp).semantics { contentDescription = rejectLabel })
        }
        val approve = @Composable { size: Modifier ->
            MainButton(approveText, { onDecide(true) }, size.semantics { contentDescription = approveLabel })
        }
        if (stacked) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                approve(Modifier.fillMaxWidth())
                reject(Modifier.fillMaxWidth())
            }
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                reject(Modifier.widthIn(min = 104.dp))
                approve(Modifier.weight(1f))
            }
        }
    }
}

/** How long Undo stays. Longer when the phone is set to give more time, or reads the screen aloud. */
@Composable
internal fun undoMillis(): Long {
    val context = LocalContext.current
    val manager = remember(context) { context.getSystemService(AccessibilityManager::class.java) }
    val wanted = if (manager.isTouchExplorationEnabled) SPOKEN_UNDO_MILLIS else UNDO_MILLIS
    val flags = AccessibilityManager.FLAG_CONTENT_CONTROLS or AccessibilityManager.FLAG_CONTENT_TEXT
    return manager.getRecommendedTimeoutMillis(wanted, flags).toLong()
}

internal const val UNDO_MILLIS = 6_000
internal const val SPOKEN_UNDO_MILLIS = 20_000

/** Whether the phone has a network at all. The server may still be out of reach. */
@Composable
internal fun rememberOnline(): State<Boolean> {
    val context = LocalContext.current
    val online = remember { mutableStateOf(true) }
    DisposableEffect(context) {
        val manager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        online.value = manager.activeNetwork != null
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                online.value = true
            }

            override fun onLost(network: Network) {
                online.value = false
            }
        }
        manager.registerDefaultNetworkCallback(callback)
        onDispose { manager.unregisterNetworkCallback(callback) }
    }
    return online
}

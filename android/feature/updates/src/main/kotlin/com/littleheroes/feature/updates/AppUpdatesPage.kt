package com.littleheroes.feature.updates

import androidx.annotation.DrawableRes
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLocale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.AppRelease
import com.littleheroes.core.data.AppUpdate
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.InstallPermission
import com.littleheroes.core.data.UpdateProblem
import com.littleheroes.core.data.UpdateStep
import com.littleheroes.core.data.UpdatesRepository
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.ScrollingPage
import com.littleheroes.core.design.SideButton
import java.text.NumberFormat
import kotlin.math.roundToLong

private val RowTitle: TextStyle
    @Composable get() = MaterialTheme.typography.titleLarge.copy(fontSize = 16.sp, lineHeight = 21.sp)

/** Under the row in More: the version on this device, and whether it is the newest as far as we know. */
@Composable
fun versionWords(update: AppUpdate): String = when {
    update.isNewer -> stringResource(R.string.updates_ready, number(update.newest?.version ?: 0))
    update.checkedAt != null -> stringResource(R.string.updates_version_current, number(update.installed))
    else -> stringResource(R.string.updates_version, number(update.installed))
}

/** At the top of More, only while there is a newer version. */
@Composable
fun NewVersionCard(update: AppUpdate, onOpen: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).clickable(role = Role.Button, onClick = onOpen),
        shape = MaterialTheme.shapes.large, color = colors.onTertiary.copy(alpha = 0.75f).compositeOver(colors.surfaceContainer), contentColor = colors.onSurface,
    ) {
        Row(Modifier.padding(16.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
            Sign(R.drawable.updates_download, colors.tertiary, colors.onTertiary, small = true)
            Column(Modifier.weight(1f)) {
                Text(versionWords(update), style = RowTitle)
                Text(stringResource(R.string.updates_ready_detail), style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
            }
            Icon(painterResource(R.drawable.updates_next), null, Modifier.size(20.dp), tint = colors.onSurfaceVariant)
        }
    }
}

/** The version on this device, and getting a newer one. */
@Composable
fun AppUpdatesPage(services: HeroServices, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val updates = services.updates
    val model = viewModel { UpdatesViewModel(updates) }
    val look by model.look.collectAsStateWithLifecycle()
    val update by updates.update.collectAsStateWithLifecycle()
    var permission by remember { mutableStateOf(updates.permission()) }
    LifecycleResumeEffect(updates) {
        // The parent may come back from Android's settings.
        permission = updates.permission()
        onPauseOrDispose { }
    }
    ScrollingPage(modifier.fillMaxSize()) {
        Header(onBack)
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(14.dp)) {
            val newest = update.newest
            when (val step = update.step) {
                is UpdateStep.Downloading -> Downloading(newest, step.bytes, updates::cancel)
                is UpdateStep.Stopped -> Stopped(step.why, updates::download)
                else -> when {
                    newest == null || !update.isNewer -> UpToDate(update, look, model::look)
                    step == UpdateStep.None -> New(newest, look, updates::download)
                    permission == InstallPermission.NotYet -> Allow(onBack)
                    permission == InstallPermission.Blocked -> Blocked(onBack)
                    else -> Ready(newest, step == UpdateStep.Installing, updates, onBack)
                }
            }
            Here(update.installed)
            hint(update, permission)?.let {
                Text(it, Modifier.padding(horizontal = 4.dp), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun hint(update: AppUpdate, permission: InstallPermission): String? {
    val newest = update.newest
    return when {
        update.step is UpdateStep.Downloading || update.step is UpdateStep.Stopped -> null
        newest == null || !update.isNewer -> if (update.checkedAt == null) null else stringResource(R.string.updates_more_tells)
        update.step == UpdateStep.None -> stringResource(R.string.updates_stays, megabytes(newest.sizeBytes))
        permission == InstallPermission.Given -> stringResource(R.string.updates_android_asks)
        else -> stringResource(R.string.updates_waits, number(newest.version))
    }
}

@Composable
private fun Header(onBack: () -> Unit) {
    val title = stringResource(R.string.updates_title)
    Row(
        // TalkBack says the title when the page opens.
        Modifier.semantics { paneTitle = title }.fillMaxWidth().padding(horizontal = 8.dp, vertical = 8.dp),
        Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
    ) {
        IconButton(onBack, Modifier.size(48.dp)) { Icon(painterResource(R.drawable.updates_back), stringResource(R.string.updates_back)) }
        Text(title, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleLarge.copy(fontSize = 22.sp, lineHeight = 28.sp))
    }
}

@Composable
private fun New(release: AppRelease, look: LookState, onDownload: () -> Unit) = Panel {
    Top(
        R.drawable.updates_download, stringResource(R.string.updates_ready, number(release.version)),
        stringResource(R.string.updates_date_and_size, day(release.builtAt), megabytes(release.sizeBytes)),
    )
    WhatsNew(release)
    look.problem?.let { Notice(stringResource(it), isError = true) }
    MainButton(stringResource(R.string.updates_download), onDownload, Modifier.fillMaxWidth())
}

@Composable
private fun Downloading(release: AppRelease?, bytes: Long, onCancel: () -> Unit) = Panel {
    val share = if (release == null) 0f else (bytes.toFloat() / release.sizeBytes).coerceIn(0f, 1f)
    Top(R.drawable.updates_download, stringResource(R.string.updates_getting, number(release?.version ?: 0)), stringResource(R.string.updates_getting_detail))
    LinearProgressIndicator(
        { share },
        // The words below say the same.
        Modifier.fillMaxWidth().height(12.dp).clip(CircleShape).clearAndSetSemantics { },
        color = MaterialTheme.colorScheme.primary,
        trackColor = MaterialTheme.colorScheme.surfaceContainerHighest,
        gapSize = 0.dp,
        drawStopIndicator = {},
    )
    if (release != null) {
        FlowRow(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { }, Arrangement.SpaceBetween) {
            Soft(stringResource(R.string.updates_part, number((bytes / MEGABYTE).toLong()), megabytes(release.sizeBytes)))
            // Not 100% before it is checked.
            Soft(NumberFormat.getPercentInstance(LocalLocale.current.platformLocale).format((share * 100).toInt() / 100.0))
        }
    }
    SideButton(stringResource(R.string.updates_cancel), onCancel, Modifier.fillMaxWidth().heightIn(min = 56.dp))
}

@Composable
private fun Allow(onBack: () -> Unit) = Panel {
    val context = LocalContext.current
    var problem by remember { mutableStateOf(false) }
    Top(
        R.drawable.updates_lock, stringResource(R.string.updates_allow), stringResource(R.string.updates_allow_detail),
        MaterialTheme.colorScheme.secondary, MaterialTheme.colorScheme.onSecondary,
    )
    Steps(R.string.updates_allow_1, R.string.updates_allow_2, R.string.updates_allow_3)
    if (problem) Notice(stringResource(R.string.updates_allow_no_settings), isError = true)
    MainButton(stringResource(R.string.updates_allow_open), { problem = !context.openInstallSettings() }, Modifier.fillMaxWidth())
    SideButton(stringResource(R.string.updates_not_now), onBack, Modifier.fillMaxWidth().heightIn(min = 56.dp))
}

/** A child's account in Family Link, or a phone from work. Only the parent can change that, and not from here. */
@Composable
private fun Blocked(onBack: () -> Unit) = Panel {
    Top(
        R.drawable.updates_lock, stringResource(R.string.updates_blocked), stringResource(R.string.updates_blocked_detail),
        MaterialTheme.colorScheme.secondary, MaterialTheme.colorScheme.onSecondary,
    )
    Steps(R.string.updates_blocked_1, R.string.updates_blocked_2, R.string.updates_allow_3)
    SideButton(stringResource(R.string.updates_not_now), onBack, Modifier.fillMaxWidth().heightIn(min = 56.dp))
}

@Composable
private fun Ready(release: AppRelease, isInstalling: Boolean, updates: UpdatesRepository, onBack: () -> Unit) = Panel {
    Top(
        R.drawable.updates_check, stringResource(R.string.updates_install_title), stringResource(R.string.updates_install_detail, number(release.version)),
        MaterialTheme.colorScheme.primary, MaterialTheme.colorScheme.onPrimary,
    )
    Text(stringResource(R.string.updates_install_closes), style = MaterialTheme.typography.bodyLarge)
    MainButton(stringResource(R.string.updates_install), updates::install, Modifier.fillMaxWidth(), busy = isInstalling)
    SideButton(stringResource(R.string.updates_later), onBack, Modifier.fillMaxWidth().heightIn(min = 56.dp), enabled = !isInstalling)
}

/** Also while looking for the first time, and when that didn't work. */
@Composable
private fun UpToDate(update: AppUpdate, look: LookState, onLook: () -> Unit) = Panel {
    val problem = look.problem
    when {
        problem != null -> Top(
            R.drawable.updates_warning, stringResource(R.string.updates_look_failed), stringResource(problem),
            MaterialTheme.colorScheme.secondary, MaterialTheme.colorScheme.onSecondary,
        )
        look.isLooking || update.checkedAt == null -> Top(R.drawable.updates_download, stringResource(R.string.updates_looking), null)
        else -> {
            Top(
                R.drawable.updates_check, stringResource(R.string.updates_newest), stringResource(R.string.updates_checked),
                MaterialTheme.colorScheme.primary, MaterialTheme.colorScheme.onPrimary,
            )
            update.newest?.takeIf { it.version == update.installed }?.let { WhatsNew(it) }
        }
    }
    SideButton(stringResource(R.string.updates_check_again), onLook, Modifier.fillMaxWidth().heightIn(min = 56.dp), enabled = !look.isLooking)
}

@Composable
private fun Stopped(why: UpdateProblem, onAgain: () -> Unit) = Panel {
    val isInstall = why == UpdateProblem.NotInstalled
    Top(
        R.drawable.updates_warning, stringResource(if (isInstall) R.string.updates_not_installed else R.string.updates_stopped),
        stringResource(
            when (why) {
                UpdateProblem.ConnectionLost -> R.string.updates_stopped_connection
                UpdateProblem.NoAnswer -> R.string.updates_stopped_no_answer
                UpdateProblem.NoRoom -> R.string.updates_stopped_no_room
                UpdateProblem.CheckFailed -> R.string.updates_stopped_check
                UpdateProblem.NotInstalled -> R.string.updates_not_installed_detail
            },
        ),
        MaterialTheme.colorScheme.secondary, MaterialTheme.colorScheme.onSecondary,
    )
    Text(stringResource(R.string.updates_unchanged), style = MaterialTheme.typography.bodyLarge)
    MainButton(stringResource(R.string.updates_try_again), onAgain, Modifier.fillMaxWidth())
}

@Composable
private fun Here(installed: Long) = Surface(
    Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer,
) {
    Row(
        Modifier.semantics(mergeDescendants = true) { }.heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 8.dp),
        Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
    ) {
        Icon(painterResource(R.drawable.updates_device), null, Modifier.size(24.dp), tint = MaterialTheme.colorScheme.tertiary)
        FlowRow(Modifier.weight(1f), Arrangement.SpaceBetween, itemVerticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.updates_here), style = RowTitle)
            Soft(stringResource(R.string.updates_version, number(installed)))
        }
    }
}

/** The sign and what is going on. TalkBack says it when it changes. */
@Composable
private fun Top(
    @DrawableRes icon: Int,
    title: String,
    detail: String?,
    color: Color = MaterialTheme.colorScheme.tertiary,
    ink: Color = MaterialTheme.colorScheme.onTertiary,
) = Row(
    Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
    Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
) {
    Sign(icon, color, ink)
    Column(Modifier.weight(1f)) {
        Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge.copy(fontSize = 20.sp, lineHeight = 26.sp))
        if (detail != null) Soft(detail)
    }
}

@Composable
private fun Sign(@DrawableRes icon: Int, color: Color, ink: Color, small: Boolean = false) =
    Surface(Modifier.size(if (small) 44.dp else 56.dp), shape = CircleShape, color = color, contentColor = ink) {
        Box(contentAlignment = Alignment.Center) { Icon(painterResource(icon), null, Modifier.size(if (small) 24.dp else 28.dp)) }
    }

@Composable
private fun ColumnScope.WhatsNew(release: AppRelease) {
    if (release.whatsNew.isEmpty()) return
    Text(stringResource(R.string.updates_whats_new), Modifier.semantics { heading() }, style = RowTitle)
    release.whatsNew.forEach { line ->
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Icon(painterResource(R.drawable.updates_check), null, Modifier.size(22.dp), tint = MaterialTheme.colorScheme.primary)
            Text(line, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
        }
    }
}

@Composable
private fun Steps(vararg words: Int) = words.forEachIndexed { index, step ->
    Row(Modifier.semantics(mergeDescendants = true) { }, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Surface(Modifier.size(28.dp), shape = CircleShape, color = MaterialTheme.colorScheme.tertiary, contentColor = MaterialTheme.colorScheme.onTertiary) {
            Box(contentAlignment = Alignment.Center) { Text(number(index + 1L), style = MaterialTheme.typography.titleSmall) }
        }
        Text(stringResource(step), Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
    }
}

@Composable
private fun Soft(text: String) = Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)

private const val MEGABYTE = 1_000_000.0

/** As phones count them, and never 0. */
@Composable
private fun megabytes(bytes: Long): String = number((bytes / MEGABYTE).roundToLong().coerceAtLeast(1))

@Composable
private fun number(value: Long): String = NumberFormat.getIntegerInstance(LocalLocale.current.platformLocale).format(value)

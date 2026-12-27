package com.littleheroes.app

import androidx.annotation.StringRes
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Reason
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.ScrollingPage
import com.littleheroes.core.design.SideButton
import com.littleheroes.feature.signin.signOut
import kotlinx.coroutines.launch

/** The web app's one address, from CLAUDE.md. */
private const val PARENT_PORTAL_URL =
    "https://littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app/parent-portal"

private val WEB_ONLY = listOf(
    R.string.more_family to listOf(R.string.more_kids, R.string.more_tasks, R.string.more_meals),
    R.string.more_safety to listOf(R.string.more_screen_time, R.string.more_rex, R.string.more_story),
    R.string.more_insights to
        listOf(R.string.more_progress, R.string.more_standards, R.string.more_activity, R.string.more_reports),
)

/** What the app doesn't have yet, the way to the kids' side, and signing out. */
@Composable
fun MoreTab(services: HeroServices, email: String?, onOpenKids: () -> Unit, modifier: Modifier = Modifier) {
    val browser = LocalUriHandler.current
    var noBrowser by remember { mutableStateOf(false) }
    ScrollingPage(modifier.fillMaxSize()) {
        PageHeader(stringResource(R.string.tab_more), detail = stringResource(R.string.more_detail))
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(12.dp)) {
            MainButton(
                stringResource(R.string.more_open_web),
                onClick = {
                    noBrowser = try {
                        browser.openUri(PARENT_PORTAL_URL)
                        false
                    } catch (_: IllegalArgumentException) {
                        true
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            )
            if (noBrowser) Notice(stringResource(R.string.more_no_browser), isError = true)
            WEB_ONLY.forEach { (title, rows) ->
                SectionTitle(title)
                Panel { rows.forEach { Text(stringResource(it), style = MaterialTheme.typography.bodyLarge) } }
            }
            SectionTitle(R.string.more_kid_side)
            SideButton(stringResource(R.string.more_open_kid_side), onOpenKids, Modifier.fillMaxWidth())
            SectionTitle(R.string.more_account)
            SignOutPart(services, email)
        }
    }
}

/** A signed-in account that the household didn't make a parent. */
@Composable
fun NotParentScreen(services: HeroServices, email: String?) {
    ScrollingPage(Modifier.fillMaxSize().safeDrawingPadding()) {
        PageHeader(stringResource(R.string.not_parent_title), detail = stringResource(R.string.not_parent_detail))
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(12.dp)) {
            SignOutPart(services, email)
        }
    }
}

/** Signed in, but the household hasn't loaded on this device before. The app keeps trying. */
@Composable
fun CantLoadScreen(services: HeroServices, reason: Reason) {
    val detail = if (reason == Reason.Offline) R.string.cant_load_offline else R.string.cant_load_other
    ScrollingPage(Modifier.fillMaxSize().safeDrawingPadding()) {
        PageHeader(stringResource(R.string.cant_load), detail = stringResource(detail))
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(12.dp)) {
            SignOutPart(services, email = null)
        }
    }
}

@Composable
private fun SignOutPart(services: HeroServices, email: String?) {
    var asking by rememberSaveable { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<Int?>(null) }
    val scope = rememberCoroutineScope()
    val activity = LocalActivity.current

    if (email != null) {
        Text(
            stringResource(R.string.signed_in_as, email),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
    problem?.let { Notice(stringResource(it), isError = true) }
    SideButton(stringResource(R.string.sign_out), { asking = true }, Modifier.fillMaxWidth(), enabled = !busy)

    if (asking) {
        SignOutQuestion(
            onStay = { asking = false },
            onSignOut = {
                asking = false
                busy = true
                scope.launch {
                    problem = try {
                        signOut(services, activity)
                        null
                    } catch (e: HeroException) {
                        if (e.reason == Reason.Offline) R.string.sign_out_offline else R.string.sign_out_failed
                    }
                    busy = false
                }
            },
        )
    }
}

@Composable
private fun SignOutQuestion(onStay: () -> Unit, onSignOut: () -> Unit) {
    AlertDialog(
        onDismissRequest = onStay,
        title = { Text(stringResource(R.string.sign_out_question)) },
        text = { Text(stringResource(R.string.sign_out_detail), style = MaterialTheme.typography.bodyLarge) },
        confirmButton = { TextButton(onSignOut) { Text(stringResource(R.string.sign_out)) } },
        dismissButton = { TextButton(onStay) { Text(stringResource(R.string.sign_out_cancel)) } },
    )
}

@Composable
private fun SectionTitle(@StringRes text: Int) {
    Text(
        stringResource(text),
        Modifier.padding(start = 4.dp, top = 8.dp).semantics { heading() },
        style = MaterialTheme.typography.titleLarge,
    )
}

package com.littleheroes.app

import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Reason
import com.littleheroes.core.push.PushRegistry
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.ScrollingPage
import com.littleheroes.core.design.SideButton
import com.littleheroes.feature.inbox.WeeklyItemsPage
import com.littleheroes.feature.insights.ActivityPage
import com.littleheroes.feature.insights.AskPage
import com.littleheroes.feature.insights.CoachingPage
import com.littleheroes.feature.insights.LearningSkillsPage
import com.littleheroes.feature.insights.ProgressPage
import com.littleheroes.feature.insights.SundayReportPage
import com.littleheroes.feature.meals.MealPlannerPage
import com.littleheroes.feature.rex.RexPage
import com.littleheroes.feature.screentime.ScreenTimePage
import com.littleheroes.feature.screentime.TabletInternetPage
import com.littleheroes.feature.security.BedtimePage
import com.littleheroes.feature.settings.BrushingSongsPage
import com.littleheroes.feature.settings.KidsPage
import com.littleheroes.feature.settings.LearningLevelPage
import com.littleheroes.feature.settings.StoryControlsPage
import com.littleheroes.feature.settings.TasksPage
import com.littleheroes.feature.signin.signOut
import com.littleheroes.feature.spelling.SpellingPage
import com.littleheroes.feature.studio.RewardStudioPage
import com.littleheroes.feature.updates.AppUpdatesPage
import com.littleheroes.feature.updates.NewVersionCard
import com.littleheroes.feature.updates.versionWords
import kotlinx.coroutines.launch

/** The family board stays on the website: its one address from CLAUDE.md, and the `fridge` route in src/routing/routeManifest.js. */
private const val FRIDGE_URL = "https://littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app/fridge"

private enum class MorePage { Kids, Tasks, LearningLevel, BrushingSongs, Meals, RewardStudio, WeeklyItems, ScreenTime, Bedtime, TabletInternet, StoryControls, Progress, Skills, Activity, Coaching, Ask, SundayReport, Rex, Spelling, AppUpdates }

private class MoreRow(@param:StringRes val name: Int, @param:DrawableRes val icon: Int, val page: MorePage)

private val SECTIONS = listOf(
    R.string.more_family to listOf(
        MoreRow(R.string.more_kids, R.drawable.ic_more_kids, MorePage.Kids),
        MoreRow(R.string.more_level, R.drawable.ic_more_kids, MorePage.LearningLevel),
        MoreRow(R.string.more_spelling, R.drawable.ic_more_spelling, MorePage.Spelling),
        MoreRow(R.string.more_tasks, R.drawable.ic_more_tasks, MorePage.Tasks),
        MoreRow(R.string.more_songs, R.drawable.ic_more_songs, MorePage.BrushingSongs),
        MoreRow(R.string.more_meals, R.drawable.ic_more_meals, MorePage.Meals),
        MoreRow(R.string.more_studio, R.drawable.ic_more_studio, MorePage.RewardStudio),
        MoreRow(R.string.more_new_items, R.drawable.ic_more_new_items, MorePage.WeeklyItems),
    ),
    R.string.more_safety to listOf(
        MoreRow(R.string.more_screen_time, R.drawable.ic_more_time, MorePage.ScreenTime),
        MoreRow(R.string.more_rex, R.drawable.ic_more_rex, MorePage.Rex),
        MoreRow(R.string.more_story, R.drawable.ic_more_story, MorePage.StoryControls),
    ),
    R.string.more_insights to listOf(
        MoreRow(R.string.more_progress, R.drawable.ic_more_progress, MorePage.Progress),
        MoreRow(R.string.more_standards, R.drawable.ic_more_standards, MorePage.Skills),
        MoreRow(R.string.more_activity, R.drawable.ic_more_activity, MorePage.Activity),
        MoreRow(R.string.more_reports, R.drawable.ic_more_reports, MorePage.Coaching),
        MoreRow(R.string.more_week, R.drawable.ic_more_week, MorePage.SundayReport),
    ),
    R.string.more_this_app to listOf(
        MoreRow(R.string.more_updates, R.drawable.ic_more_update, MorePage.AppUpdates),
    ),
)

/**
 * Every other section of the parent panel, the way to the kids' side, and signing out. Handles its own Back.
 * Starts with [kidId]'s page when there is one. [toSpelling] or [toUpdates] is true when a tapped alert asks for that page.
 */
@Composable
fun MoreTab(
    services: HeroServices,
    email: String?,
    onOpenKids: () -> Unit,
    modifier: Modifier = Modifier,
    kidId: String? = null,
    toSpelling: Boolean = false,
    toUpdates: Boolean = false,
    onAlertShown: () -> Unit = {},
) {
    // The pages that are open, each from the one before it.
    var trail by rememberSaveable { mutableStateOf(if (kidId == null) emptyList() else listOf(MorePage.Kids)) }
    // Outside the pages, so the list is where the parent left it.
    val scroll = rememberScrollState()
    val open = { page: MorePage -> trail = trail + page }
    // Only the first time: from the list, Kids and household opens as usual.
    var firstKid by rememberSaveable { mutableStateOf(kidId) }
    val back = {
        trail = trail.dropLast(1)
        firstKid = null
    }
    LaunchedEffect(toSpelling, toUpdates) {
        val page = if (toSpelling) MorePage.Spelling else if (toUpdates) MorePage.AppUpdates else return@LaunchedEffect
        trail = listOf(page)
        onAlertShown()
    }
    BackHandler(enabled = trail.isNotEmpty(), onBack = back)
    when (trail.lastOrNull()) {
        null -> MoreList(services, email, scroll, open, onOpenKids, modifier)
        MorePage.Kids -> KidsPage(services, back, modifier, firstKid)
        MorePage.Tasks -> TasksPage(services, back, { open(MorePage.BrushingSongs) }, modifier)
        MorePage.LearningLevel -> LearningLevelPage(services, back, modifier)
        MorePage.Spelling -> SpellingPage(services, back, modifier)
        MorePage.BrushingSongs -> BrushingSongsPage(services, back, modifier)
        MorePage.Meals -> MealPlannerPage(services, back, modifier)
        MorePage.RewardStudio -> RewardStudioPage(services, back, modifier)
        MorePage.WeeklyItems -> WeeklyItemsPage(services, back, modifier)
        MorePage.ScreenTime -> ScreenTimePage(
            services,
            back,
            modifier,
            onBedtime = { open(MorePage.Bedtime) },
            onTabletInternet = { open(MorePage.TabletInternet) },
            onRexBedtime = { open(MorePage.Rex) },
        )
        MorePage.Bedtime -> BedtimePage(services, back, modifier)
        MorePage.TabletInternet -> TabletInternetPage(services, back, modifier)
        MorePage.StoryControls -> StoryControlsPage(services, back, modifier)
        MorePage.Rex -> RexPage(services, back, modifier, onBlockedTopics = { open(MorePage.StoryControls) })
        MorePage.Progress -> ProgressPage(
            services,
            back,
            modifier,
            onActivity = { open(MorePage.Activity) },
            onCoaching = { open(MorePage.Coaching) },
        )
        MorePage.Skills -> LearningSkillsPage(services, back, modifier)
        MorePage.Activity -> ActivityPage(services, back, modifier)
        MorePage.Coaching -> CoachingPage(services, back, modifier, onAsk = { open(MorePage.Ask) }, onKidSettings = { open(MorePage.Kids) })
        MorePage.AppUpdates -> AppUpdatesPage(services, back, modifier)
        MorePage.Ask -> AskPage(services, back, modifier)
        MorePage.SundayReport -> {
            val browser = LocalUriHandler.current
            SundayReportPage(services, back, modifier, onFridgeDisplay = { browser.openUri(FRIDGE_URL) })
        }
    }
}

@Composable
private fun MoreList(
    services: HeroServices,
    email: String?,
    scroll: ScrollState,
    onOpen: (MorePage) -> Unit,
    onOpenKids: () -> Unit,
    modifier: Modifier,
) {
    val update by services.updates.update.collectAsStateWithLifecycle()
    val unlockedUntil by services.unlock.unlockedUntil.collectAsStateWithLifecycle()
    LaunchedEffect(unlockedUntil != null) { services.updates.lookIfUnlocked() }
    ScrollingPage(modifier.fillMaxSize(), scroll) {
        PageHeader(stringResource(R.string.tab_more))
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(12.dp)) {
            if (update.isNewer) NewVersionCard(update) { onOpen(MorePage.AppUpdates) }
            SECTIONS.forEach { (title, rows) ->
                SectionTitle(title)
                Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer) {
                    Column(Modifier.padding(horizontal = 16.dp, vertical = 2.dp)) {
                        rows.forEachIndexed { index, row ->
                            if (index > 0) HorizontalDivider(color = MaterialTheme.colorScheme.surfaceContainerHighest)
                            RowButton(row, if (row.page == MorePage.AppUpdates) versionWords(update) else null) { onOpen(row.page) }
                        }
                    }
                }
            }
            SectionTitle(R.string.more_kid_side)
            SideButton(stringResource(R.string.more_open_kid_side), onOpenKids, Modifier.fillMaxWidth())
            SectionTitle(R.string.more_account)
            SignOutPart(services, email)
        }
    }
}

@Composable
private fun RowButton(row: MoreRow, detail: String?, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth()
            .clickable(role = Role.Button, onClick = onClick)
            .heightIn(min = 52.dp).padding(vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(painterResource(row.icon), null, Modifier.size(24.dp), tint = colors.tertiary)
        Column(Modifier.weight(1f)) {
            Text(stringResource(row.name), style = MaterialTheme.typography.titleLarge.copy(fontSize = 16.sp, lineHeight = 21.sp))
            if (detail != null) Text(detail, style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
        }
        Icon(
            painterResource(R.drawable.ic_more_next),
            null,
            Modifier.size(20.dp),
            tint = colors.onSurfaceVariant,
        )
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
    val context = LocalContext.current.applicationContext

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
                        PushRegistry.unregisterBeforeSignOut(context, services)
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

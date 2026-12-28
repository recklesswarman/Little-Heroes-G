package com.littleheroes.app

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.NavigationRailItemDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.navigation3.rememberViewModelStoreNavEntryDecorator
import androidx.navigation3.runtime.NavEntry
import androidx.navigation3.runtime.NavKey
import androidx.navigation3.runtime.rememberDecoratedNavEntries
import androidx.navigation3.runtime.rememberSaveableStateHolderNavEntryDecorator
import androidx.navigation3.ui.NavDisplay
import com.littleheroes.core.data.Account
import com.littleheroes.core.data.HeroServices
import com.littleheroes.feature.inbox.InboxTab
import com.littleheroes.feature.rewards.RewardsTab
import com.littleheroes.feature.security.SecurityTab

enum class ParentTab(@param:StringRes val label: Int, @param:DrawableRes val icon: Int) {
    Inbox(R.string.tab_inbox, R.drawable.ic_tab_inbox),
    Rewards(R.string.tab_rewards, R.drawable.ic_tab_rewards),
    Security(R.string.tab_security, R.drawable.ic_tab_security),
    More(R.string.tab_more, R.drawable.ic_tab_more),
}

/** A new [visit] starts the tab over. [owner] keeps one account's screens away from the next one. */
private data class TabKey(val tab: ParentTab, val owner: String, val visit: Int = 0) : NavKey

@Composable
fun ParentTabs(
    services: HeroServices,
    account: Account.Ready,
    idleLock: IdleLock,
    onOpenKids: () -> Unit,
    toInbox: Boolean = false,
    onInboxShown: () -> Unit = {},
) {
    val timesLocked by idleLock.timesLocked.collectAsStateWithLifecycle()
    val kid by rememberSaveable { mutableStateOf(idleLock.takeKidToShow()) }
    TabFrame(
        owner = account.uid,
        securityVisit = timesLocked,
        first = if (kid == null) ParentTab.Inbox else ParentTab.More,
        toInbox = toInbox,
        onInboxShown = onInboxShown,
    ) { tab ->
        when (tab) {
            ParentTab.Inbox -> InboxTab(services)
            ParentTab.Rewards -> RewardsTab(services)
            ParentTab.Security -> SecurityTab(services)
            ParentTab.More -> MoreTab(services, account.email, onOpenKids, kidId = kid)
        }
    }
}

/**
 * Tabs that each keep their place. Back goes to Inbox first, then leaves the app.
 * [toInbox] is true when a tapped alert asks for it. A higher [securityVisit] starts Security over, so a pairing code doesn't stay on show after locking.
 */
@Composable
internal fun TabFrame(
    owner: String,
    securityVisit: Int,
    first: ParentTab = ParentTab.Inbox,
    toInbox: Boolean = false,
    onInboxShown: () -> Unit = {},
    content: @Composable (ParentTab) -> Unit,
) {
    var tab by rememberSaveable { mutableStateOf(first) }
    LaunchedEffect(toInbox) {
        if (toInbox) {
            tab = ParentTab.Inbox
            onInboxShown()
        }
    }
    val currentContent by rememberUpdatedState(content)
    val entries = ParentTab.entries.associateWith { each ->
        rememberDecoratedNavEntries(
            backStack = listOf(TabKey(each, owner, if (each == ParentTab.Security) securityVisit else 0)),
            entryDecorators = listOf(
                rememberSaveableStateHolderNavEntryDecorator(),
                rememberViewModelStoreNavEntryDecorator(),
            ),
            entryProvider = { key -> NavEntry(key) { currentContent(it.tab) } },
        )
    }
    val wide = LocalWindowInfo.current.containerDpSize.width >= 600.dp
    // The bar makes room for the keyboard, and returns only once the keyboard is fully gone.
    // Showing both would push pages up twice: by the bar, and by their own imePadding.
    val ime = WindowInsets.ime
    val density = LocalDensity.current
    val typing by remember(ime, density) { derivedStateOf { ime.getBottom(density) > 0 } }
    val showBar = !wide && !typing
    val open = listOf(ParentTab.Inbox, tab).distinct()

    Row(Modifier.fillMaxSize()) {
        if (wide) SideRail(tab) { tab = it }
        Column(Modifier.weight(1f)) {
            // The rail and the bar already keep clear of the edge they stand on.
            var sides = WindowInsetsSides.Top + WindowInsetsSides.End
            if (!wide) sides += WindowInsetsSides.Start
            if (!showBar) sides += WindowInsetsSides.Bottom
            NavDisplay(
                entries = open.flatMap { entries.getValue(it) },
                modifier = Modifier.weight(1f).windowInsetsPadding(WindowInsets.safeDrawing.only(sides)),
                transitionSpec = { quickFade() },
                popTransitionSpec = { quickFade() },
                predictivePopTransitionSpec = { quickFade() },
                onBack = { tab = ParentTab.Inbox },
            )
            if (showBar) BottomBar(tab) { tab = it }
        }
    }
}

internal fun quickFade(): ContentTransform = fadeIn(tween(150)) togetherWith fadeOut(tween(150))

@Composable
private fun BottomBar(current: ParentTab, onPick: (ParentTab) -> Unit) {
    val colors = MaterialTheme.colorScheme
    NavigationBar(containerColor = colors.surfaceContainerLow) {
        ParentTab.entries.forEach { tab ->
            NavigationBarItem(
                selected = tab == current,
                onClick = { onPick(tab) },
                icon = { TabIcon(tab) },
                label = { TabLabel(tab) },
                colors = NavigationBarItemDefaults.colors(
                    indicatorColor = colors.secondary,
                    selectedIconColor = colors.onSecondary,
                    selectedTextColor = colors.onSurface,
                ),
            )
        }
    }
}

@Composable
private fun SideRail(current: ParentTab, onPick: (ParentTab) -> Unit) {
    val colors = MaterialTheme.colorScheme
    NavigationRail(containerColor = colors.surfaceContainerLow) {
        // Scrolls when a phone lies on its side.
        Column(Modifier.verticalScroll(rememberScrollState())) {
            ParentTab.entries.forEach { tab ->
                NavigationRailItem(
                    selected = tab == current,
                    onClick = { onPick(tab) },
                    icon = { TabIcon(tab) },
                    label = { TabLabel(tab) },
                    colors = NavigationRailItemDefaults.colors(
                        indicatorColor = colors.secondary,
                        selectedIconColor = colors.onSecondary,
                        selectedTextColor = colors.onSurface,
                    ),
                )
            }
        }
    }
}

/** The label next to it says the same, so TalkBack skips the picture. */
@Composable
private fun TabIcon(tab: ParentTab) = Icon(painterResource(tab.icon), contentDescription = null)

/** Shrinks a little when large text meets a small phone, but stays readable. */
@Composable
private fun TabLabel(tab: ParentTab) = Text(
    stringResource(tab.label),
    maxLines = 1,
    autoSize = TextAutoSize.StepBased(minFontSize = 11.sp, maxFontSize = LocalTextStyle.current.fontSize, stepSize = 0.5.sp),
)

package com.littleheroes.app

import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.navigation3.rememberViewModelStoreNavEntryDecorator
import androidx.navigation3.runtime.NavEntry
import androidx.navigation3.runtime.rememberDecoratedNavEntries
import androidx.navigation3.runtime.rememberSaveableStateHolderNavEntryDecorator
import androidx.navigation3.ui.NavDisplay
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.KidProfile
import com.littleheroes.core.design.KidEmpty
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.KidSound
import com.littleheroes.core.design.LocalKidSounds
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.OfflineNote
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidEntry
import com.littleheroes.core.kid.KidHomeHeader
import com.littleheroes.core.kid.KidNavigator
import com.littleheroes.core.kid.KidPage
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.push.PushDestination
import com.littleheroes.feature.gifts.GiftNote

/** Where a kid is. The daily screen is always at the bottom, so Back ends there and then leaves the app. */
@Stable
internal class KidPath(start: List<KidPlace> = listOf(home)) {
    var places by mutableStateOf(start)
        private set

    fun open(place: KidPlace) {
        places = when {
            place == home -> listOf(home)
            place.area.isTab -> listOf(home, place)
            place == places.last() -> places
            else -> places + place
        }
    }

    fun back() {
        if (places.size > 1) places = places.dropLast(1)
    }

    companion object {
        private val home = KidPlace(KidArea.Quests)

        val Saver = listSaver<KidPath, String?>(
            save = { path -> path.places.flatMap { listOf(it.area.name, it.detail) } },
            restore = { saved -> KidPath(saved.chunked(2) { (area, detail) -> KidPlace(KidArea.valueOf(area!!), detail) }) },
        )
    }
}

/** The main navigation around the areas: beside them on a wide window, below them on a tall one. */
@Composable
internal fun KidFrame(
    services: HeroServices,
    kid: KidProfile,
    openParents: (kidId: String?) -> Unit,
    areas: (KidArea) -> KidEntry = ::kidEntry,
    pushDestination: PushDestination? = null,
    onConsumePush: () -> Unit = {},
) {
    val path = rememberSaveable(saver = KidPath.Saver) { KidPath() }
    val switches by services.switches.switches.collectAsStateWithLifecycle()
    var resting by rememberSaveable { mutableStateOf(switches.restingAreas) }
    // The daily screen has the way to the parent's side, so it never rests.
    fun rests(area: KidArea) = area != KidArea.Quests && area.name.lowercase() in resting
    fun entryOf(area: KidArea) = areas(area).let { if (rests(area)) KidEntry(ready = false, content = it.content) else it }
    // An alert for another kid waits for that kid's own frame.
    LaunchedEffect(pushDestination) {
        val (area, heroId) = when (pushDestination) {
            is PushDestination.KidShop -> KidArea.Shop to pushDestination.heroId
            is PushDestination.KidQuests -> KidArea.Quests to pushDestination.heroId
            is PushDestination.ParentInbox, null -> return@LaunchedEffect
        }
        if (heroId == null || heroId == kid.id) {
            path.open(KidPlace(area))
            onConsumePush()
        }
    }
    val parents by rememberUpdatedState(openParents)
    val nav = remember(path, kid.id) {
        object : KidNavigator {
            override fun open(place: KidPlace) = path.open(place)
            override fun back() = path.back()
            override fun isReady(area: KidArea) = entryOf(area).ready
            override fun openParents() = parents(null)
            override fun openMyDetails() = parents(kid.id)
        }
    }
    val scope = remember(services, kid, nav) { KidScope(services, kid, nav) }
    val here = path.places.last()

    val voice = LocalReadAloud.current
    LaunchedEffect(here) { voice.stop() }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { voice.stop() }

    val currentScope by rememberUpdatedState(scope)
    val entries = rememberDecoratedNavEntries(
        backStack = path.places,
        entryDecorators = listOf(rememberSaveableStateHolderNavEntryDecorator(), rememberViewModelStoreNavEntryDecorator()),
        // The kid's ID keeps one kid's screens away from the next one.
        entryProvider = { place ->
            NavEntry(place, contentKey = "${kid.id} $place") {
                val entry = entryOf(it.area)
                if (entry.ready) entry.content(currentScope, it.detail) else NotReady(currentScope, it.area, rests(it.area))
            }
        },
    )
    val fullScreen = entryOf(here.area).let { it.ready && it.fullScreen(here.detail) }
    // A game, a battle or a story that is going on may end first.
    LaunchedEffect(switches, fullScreen) { if (!fullScreen) resting = switches.restingAreas }
    val window = LocalWindowInfo.current.containerDpSize
    val wide = window.width > window.height
    val online by services.kid.online.collectAsStateWithLifecycle()

    Row(Modifier.fillMaxSize()) {
        if (wide && !fullScreen) SideNavigation(here.area.tab, path::open)
        Column(Modifier.weight(1f)) {
            var sides = WindowInsetsSides.Top + WindowInsetsSides.End
            sides += if (wide) WindowInsetsSides.Bottom else WindowInsetsSides.Start
            // A full-screen area draws up to the edges and keeps clear of them itself.
            Column(Modifier.weight(1f).then(if (fullScreen) Modifier else Modifier.windowInsetsPadding(WindowInsets.safeDrawing.only(sides)))) {
                if (!online && !fullScreen) OfflineNote()
                if (here.area.isTab && !fullScreen) GiftNote(scope)
                NavDisplay(
                    entries = entries,
                    modifier = Modifier.weight(1f),
                    transitionSpec = { quickFade() },
                    popTransitionSpec = { quickFade() },
                    predictivePopTransitionSpec = { quickFade() },
                    onBack = path::back,
                )
            }
            if (!wide && !fullScreen) BottomNavigation(here.area.tab, path::open)
        }
    }
}

@Composable
private fun NotReady(scope: KidScope, area: KidArea, rests: Boolean) {
    val title = if (rests) R.string.kid_resting else R.string.kid_not_ready
    val detail = if (rests) R.string.kid_resting_detail else R.string.kid_not_ready_detail
    val words: @Composable () -> Unit = {
        KidEmpty(stringResource(title), stringResource(detail), Modifier.fillMaxSize().verticalScroll(rememberScrollState()))
    }
    // The daily screen has the way to the parent's side, so it keeps its header.
    if (area == KidArea.Quests) {
        Column(Modifier.fillMaxSize().padding(24.dp)) {
            KidHomeHeader(scope)
            words()
        }
    } else {
        KidPage(scope, stringResource(area.label)) { words() }
    }
}

@get:StringRes
private val KidArea.label
    get() = when (this) {
        KidArea.Quests -> R.string.area_quests
        KidArea.Map -> R.string.area_map
        KidArea.Pets -> R.string.area_pets
        KidArea.Shop -> R.string.area_shop
        KidArea.Arcade -> R.string.area_arcade
        KidArea.Learning -> R.string.area_learning
        KidArea.Stories -> R.string.area_stories
        KidArea.Profile -> R.string.area_profile
        KidArea.HeroHq -> R.string.area_hero_hq
        KidArea.Brushing -> R.string.area_brushing
    }

private class Tab(val area: KidArea, val icon: ImageVector, val color: Color)

@Composable
private fun tabs(): List<Tab> {
    val colors = MaterialTheme.colorScheme
    return listOf(
        Tab(KidArea.Quests, KidIcons.Quests, colors.primary),
        Tab(KidArea.Map, KidIcons.Map, colors.secondary),
        Tab(KidArea.Pets, KidIcons.Pets, colors.tertiary),
        Tab(KidArea.Shop, KidIcons.Shop, colors.secondary),
        Tab(KidArea.Arcade, KidIcons.Arcade, colors.primary),
    )
}

@Composable
private fun SideNavigation(current: KidArea?, onPick: (KidPlace) -> Unit) {
    Column(
        Modifier.fillMaxHeight().background(MaterialTheme.colorScheme.surfaceContainerLow)
            .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Start + WindowInsetsSides.Vertical))
            .widthIn(min = 108.dp)
            // Scrolls when a phone lies on its side.
            .verticalScroll(rememberScrollState())
            .selectableGroup(),
        verticalArrangement = Arrangement.spacedBy(18.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        tabs().forEach { TabButton(it, it.area == current, onPick) }
    }
}

@Composable
private fun BottomNavigation(current: KidArea?, onPick: (KidPlace) -> Unit) {
    Row(
        Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainerLow)
            .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom))
            .padding(vertical = 8.dp)
            .selectableGroup(),
        Arrangement.SpaceEvenly,
    ) {
        tabs().forEach { TabButton(it, it.area == current, onPick, Modifier.weight(1f)) }
    }
}

@Composable
private fun TabButton(tab: Tab, on: Boolean, onPick: (KidPlace) -> Unit, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    val sounds = LocalKidSounds.current
    Column(
        modifier.clip(MaterialTheme.shapes.medium)
            .selectable(on, role = Role.Tab) {
                sounds.play(KidSound.Tap)
                onPick(KidPlace(tab.area))
            }
            .padding(4.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            Modifier.size(width = 68.dp, height = 52.dp).clip(CircleShape).background(if (on) colors.primary else Color.Transparent),
            contentAlignment = Alignment.Center,
        ) { Icon(tab.icon, null, Modifier.size(30.dp), tint = if (on) colors.onPrimary else tab.color) }
        Text(
            stringResource(tab.area.label),
            style = MaterialTheme.typography.titleMedium.copy(letterSpacing = 0.sp, fontWeight = FontWeight.Bold),
            maxLines = 1,
            autoSize = TextAutoSize.StepBased(minFontSize = 11.sp, maxFontSize = 16.sp, stepSize = 0.5.sp),
        )
    }
}

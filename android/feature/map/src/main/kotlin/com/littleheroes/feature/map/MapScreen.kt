package com.littleheroes.feature.map

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.contract.DayPart
import com.littleheroes.core.data.MapStop
import com.littleheroes.core.data.QuestState
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.ReadAloudButton
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidPage
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.kid.QuestPicture
import com.littleheroes.core.kid.petOf
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.KidQuietButton
import com.littleheroes.core.pictures.KidTab
import com.littleheroes.core.pictures.KidTabs
import com.littleheroes.core.pictures.KidTone
import com.littleheroes.core.pictures.Money
import com.littleheroes.core.pictures.Price

/** Pages of the map. */
private enum class MapTab(val words: Int, val icon: Int) {
    Today(R.string.map_today, R.drawable.map_today),
    Explore(R.string.map_explore, R.drawable.map_explore),
    Learn(R.string.map_learn, R.drawable.map_learn),
}

/** The island with today's stops, what there is to find on it, and the learning games. */
@Composable
internal fun MapScreen(scope: KidScope) {
    var tab by rememberSaveable { mutableStateOf(MapTab.Today) }
    val tabs: @Composable () -> Unit = {
        KidTabs(MapTab.entries.map { KidTab(it, stringResource(it.words), it.icon) }, tab, { tab = it }, Modifier.width(424.dp))
    }
    when (tab) {
        MapTab.Today -> TodayPage(scope, tabs)
        MapTab.Explore -> ExplorePage(scope, tabs)
        MapTab.Learn -> LearnPage(scope, tabs)
    }
}

/** Boards 20 and 21: today's quests as stops on the island, done in any order. */
@Composable
private fun TodayPage(scope: KidScope, tabs: @Composable () -> Unit) {
    val model = viewModel { MapViewModel(scope.services.kid) }
    val loaded by model.stops.collectAsStateWithLifecycle(null)
    val stops = loaded.orEmpty()
    val picked = stops.find { it.quest.id == model.picked } ?: stops.find { !it.isDone } ?: stops.lastOrNull()
    // On a long day the island shows the part of the list with the picked stop.
    val page = (stops.indexOf(picked).coerceAtLeast(0)) / STOPS_ON_THE_MAP
    val pages = stops.chunked(STOPS_ON_THE_MAP)
    val done = stops.count { it.isDone }
    val subtitle = when {
        loaded == null -> null
        stops.isEmpty() -> stringResource(R.string.map_no_stops)
        done == stops.size -> stringResource(R.string.map_all_done)
        else -> pluralStringResource(R.plurals.map_done, stops.size, done, stops.size)
    }
    MapPage(
        scope, subtitle, isLoading = loaded == null, top = { tabs() },
        island = { modifier ->
            Box(modifier) {
                IslandMap(pages.getOrElse(page) { emptyList() }, page * STOPS_ON_THE_MAP + 1, picked, model::pick, petOf(scope.kid.activePetId).picture, Modifier.fillMaxSize())
                if (pages.size > 1) {
                    Row(Modifier.align(Alignment.TopEnd).padding(12.dp).width(200.dp)) {
                        KidQuietButton(stringResource(R.string.map_more), { model.pick(pages[(page + 1) % pages.size].first()) })
                    }
                }
            }
        },
        panel = picked?.let { stop ->
            PanelParts({ StopPicture(stop, it) }, { StopWords(stop, model) }, { StopActions(stop, model, scope) })
        },
    )
}

/** What is beside or below the island: something of the picked place, from top to bottom. */
internal class PanelParts(
    val picture: @Composable (Modifier) -> Unit,
    val words: @Composable () -> Unit,
    val actions: @Composable () -> Unit,
)

/** The frame of every page of the map, for wide, tall and small windows. [top] goes above the island. */
@Composable
internal fun MapPage(
    scope: KidScope, subtitle: String?, isLoading: Boolean, top: @Composable () -> Unit, island: @Composable (Modifier) -> Unit, panel: PanelParts?,
) {
    KidPage(scope, stringResource(R.string.map_title), onBack = null, subtitle = subtitle) {
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
            val map: @Composable (Modifier) -> Unit = { modifier ->
                Box(modifier) {
                    island(Modifier.fillMaxSize())
                    if (isLoading) {
                        val words = stringResource(R.string.map_loading)
                        CircularProgressIndicator(Modifier.align(Alignment.Center).semantics { contentDescription = words })
                    }
                }
            }
            when {
                maxWidth >= 900.dp && maxHeight >= 480.dp -> Row(Modifier.fillMaxSize(), Arrangement.spacedBy(20.dp)) {
                    Column(Modifier.weight(1f).fillMaxHeight(), Arrangement.spacedBy(14.dp)) {
                        top()
                        map(Modifier.weight(1f).fillMaxWidth())
                    }
                    if (panel != null) Panel(Modifier.width(330.dp).fillMaxHeight()) { Standing(panel) }
                }
                maxHeight >= 700.dp -> Column(Modifier.fillMaxSize(), Arrangement.spacedBy(16.dp)) {
                    top()
                    map(Modifier.weight(1f).fillMaxWidth())
                    if (panel != null) Panel(Modifier.fillMaxWidth()) { Lying(panel) }
                }
                else -> Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()), Arrangement.spacedBy(16.dp)) {
                    top()
                    map(Modifier.fillMaxWidth().height(this@BoxWithConstraints.maxHeight.coerceIn(280.dp, 480.dp)))
                    if (panel != null) Panel(Modifier.fillMaxWidth()) { Standing(panel) }
                }
            }
        }
    }
}

@Composable
private fun Panel(modifier: Modifier, content: @Composable ColumnScope.() -> Unit) = Column(
    modifier.clip(RoundedCornerShape(28.dp)).background(MaterialTheme.colorScheme.surfaceContainer).padding(14.dp),
    Arrangement.SpaceBetween,
    content = content,
)

@Composable
private fun ColumnScope.Standing(parts: PanelParts) {
    Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()), Arrangement.spacedBy(14.dp)) {
        parts.picture(Modifier.fillMaxWidth().height(210.dp))
        parts.words()
    }
    Box(Modifier.padding(top = 14.dp)) { parts.actions() }
}

@Composable
private fun Lying(parts: PanelParts) {
    Row(Modifier.heightIn(min = 300.dp).height(IntrinsicSize.Min), Arrangement.spacedBy(20.dp)) {
        parts.picture(Modifier.weight(0.9f).fillMaxHeight())
        Column(Modifier.weight(1f).fillMaxHeight(), Arrangement.spacedBy(14.dp)) {
            parts.words()
            Box(Modifier.weight(1f))
            parts.actions()
        }
    }
}

/** The name of what was picked, with a small line above it and a button that reads [aloud]. */
@Composable
internal fun PanelTitle(above: String, title: String, aloud: String, hear: String) = Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
    Column(Modifier.weight(1f)) {
        Text(above, style = KidType.body.copy(fontSize = 16.sp), color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(title, Modifier.semantics { heading() }, style = KidType.title.copy(fontSize = 25.sp, lineHeight = 30.sp))
    }
    ReadAloudButton(aloud, label = hear)
}

@Composable
internal fun PanelText(text: String) = Text(text, style = KidType.body.copy(fontSize = 18.sp, lineHeight = 25.sp))

/** Something that just changed. TalkBack says it by itself. */
@Composable
internal fun PanelNews(text: String) =
    Text(text, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = KidType.body, color = MaterialTheme.colorScheme.onSurfaceVariant)

@Composable
private fun StopPicture(stop: MapStop, modifier: Modifier) =
    Image(QuestPicture.of(stop.quest.id, stop.quest.title).image, null, modifier.clip(RoundedCornerShape(22.dp)), contentScale = ContentScale.Crop)

@Composable
private fun StopWords(stop: MapStop, model: MapViewModel) {
    val quest = stop.quest
    PanelTitle(
        stringResource(stop.part.land), quest.title,
        listOf(quest.title, quest.description).filter { it.isNotEmpty() }.joinToString(". "), stringResource(R.string.map_hear, quest.title),
    )
    Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        if (quest.goldPoints > 0) Price(quest.goldPoints, Money.Points, 22.sp)
        if (quest.coins > 0) Price(quest.coins, Money.Coins, 22.sp)
    }
    if (quest.description.isNotEmpty()) PanelText(quest.description)
    val note = when {
        model.failed == quest.id -> R.string.map_failed
        quest.state == QuestState.TryAgain -> R.string.map_try_again
        else -> null
    }
    if (note != null) PanelNews(stringResource(note))
}

@Composable
private fun StopActions(stop: MapStop, model: MapViewModel, scope: KidScope) {
    val quest = stop.quest
    val busy = model.finishing == quest.id
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        when {
            quest.state == QuestState.Waiting -> Note(stringResource(R.string.map_waiting), KidIcons.Clock)
            quest.state == QuestState.Sending -> Note(stringResource(R.string.map_sending), KidIcons.Message)
            !quest.canFinish -> Note(stringResource(R.string.map_done_today), KidIcons.Check)
            quest.isBrushing -> KidButton(stringResource(R.string.map_battle), { scope.nav.open(KidPlace(KidArea.Brushing, quest.id)) }, tone = KidTone.Blue, icon = KidIcons.Quests)
            else -> {
                if (stop.isBedtimeStory && scope.nav.isReady(KidArea.Stories)) {
                    KidButton(stringResource(R.string.map_story), { scope.nav.open(KidArea.Stories) }, tone = KidTone.Blue)
                }
                KidButton(
                    stringResource(if (quest.state == QuestState.Done) R.string.map_again else R.string.map_did_it),
                    { model.finish(stop) }, busy = busy, icon = KidIcons.Check,
                )
                KidQuietButton(stringResource(R.string.map_photo), { scope.nav.open(KidPlace(KidArea.Quests, quest.id)) }, enabled = !busy)
            }
        }
    }
}

@Composable
internal fun Note(text: String, icon: ImageVector) = Row(
    Modifier.fillMaxWidth().heightIn(min = 64.dp).clip(RoundedCornerShape(20.dp)).background(MaterialTheme.colorScheme.surfaceContainerHighest).padding(12.dp),
    Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
    Alignment.CenterVertically,
) {
    Icon(icon, null, Modifier.size(24.dp))
    Text(text, style = KidType.card)
}

private val DayPart.land get() = when (this) {
    DayPart.Morning -> R.string.map_meadow
    DayPart.Afternoon -> R.string.map_lagoon
    DayPart.Evening -> R.string.map_volcano
    DayPart.Bedtime -> R.string.map_peak
}

package com.littleheroes.feature.quests

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.camera.PhotoCamera
import com.littleheroes.core.camera.TabletCamera
import com.littleheroes.core.data.Gift
import com.littleheroes.core.data.Quest
import com.littleheroes.core.data.QuestState
import com.littleheroes.core.design.KidEmpty
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.KidSound
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.LocalKidSounds
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.ReadAloudButton
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidHomeHeader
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
import com.littleheroes.core.pictures.PetPicture
import com.littleheroes.core.pictures.Price
import com.littleheroes.core.pictures.groundShadow
import com.littleheroes.core.pictures.softEnd
import com.littleheroes.core.voice.VoiceTools
import com.littleheroes.feature.gifts.GiftBox
import kotlinx.coroutines.flow.catch

/** Boards 9 and 10. Wide: the pet and the parent's message stand beside the list. Tall: above it. */
@Composable
internal fun QuestsScreen(scope: KidScope, photoOf: String? = null, camera: PhotoCamera? = null, tools: VoiceTools? = null) {
    val model = viewModel { QuestsViewModel(scope.services.kid) }
    val context = LocalContext.current
    // Of this kid alone: what one kid said never goes out under another kid's name.
    val talk = viewModel(key = "talk ${scope.kid.id}") { TalkModel(scope.services.kid.parentTalk, tools ?: VoiceTools.of(context.applicationContext)) }
    QuietWhenAway(talk)
    val say = rememberTalk(talk)
    // Kept here, so the list is where it was after a photo.
    val place = rememberLazyGridState()
    val today by model.quests.collectAsStateWithLifecycle(null)
    val extra by model.extra.collectAsStateWithLifecycle(null)
    val quests = if (model.isExtraOpen) extra else today
    // Once: going back leads to the list.
    var isAskedFor by rememberSaveable { mutableStateOf(photoOf != null) }
    if (isAskedFor) {
        LaunchedEffect(photoOf, today) {
            val quest = today?.find { it.id == photoOf }
            if (quest != null) model.openPhoto(quest)
            if (today != null) isAskedFor = false
        }
    }
    val sounds = LocalKidSounds.current
    LaunchedEffect(model.moment) { if (model.moment is Moment.Finished) sounds.play(KidSound.Place) }

    val photographed = today?.find { it.id == model.photoOf }
    // A parent took the quest off the list: its photo goes too.
    val isGone = today != null && model.photoOf != null && photographed == null
    LaunchedEffect(isGone) { if (isGone) model.closePhoto() }
    if (photographed != null) {
        PhotoPage(scope, photographed, model, camera ?: remember { TabletCamera(context) })
        return
    }

    TalkBox(talk, say)
    val isPhone = isPhoneWindow()
    val edge = if (isPhone) 16.dp else 24.dp
    Column(Modifier.fillMaxSize().padding(start = edge, top = if (isPhone) 10.dp else 24.dp, end = edge), Arrangement.spacedBy(if (isPhone) 10.dp else 16.dp)) {
        KidHomeHeader(scope)
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
            if (maxWidth >= 840.dp && maxHeight >= 440.dp * LocalDensity.current.fontScale) {
                Row(horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                    Column(Modifier.weight(1f), Arrangement.spacedBy(14.dp)) {
                        MissedStrip(model)
                        NewsStrip(model)
                        TabsAndGoal(model, scope, isWide = true)
                        QuestGrid(quests, model, scope, place, GridCells.Adaptive(230.dp), pictureHeight = 158)
                    }
                    // On a low screen the cards need all the room, so they scroll and the pet comes last.
                    val isLow = this@BoxWithConstraints.maxHeight < 600.dp * LocalDensity.current.fontScale
                    val side = Modifier.width(284.dp).fillMaxHeight()
                    Column(if (isLow) side.verticalScroll(rememberScrollState()).padding(bottom = 20.dp) else side.padding(bottom = 20.dp), Arrangement.spacedBy(14.dp)) {
                        if (!isLow) PetCard(scope, Modifier.fillMaxWidth().weight(1f, fill = false).height(424.dp))
                        MessageCard(model, talk, isWide = false, onTalk = say)
                        TalkCard(talk) { say(null) }
                        BrushingDays(model)
                        if (isLow) PetCard(scope, Modifier.fillMaxWidth().height(200.dp))
                    }
                }
            } else {
                val columns = if (maxWidth >= 520.dp) 2 else 1
                QuestGrid(quests, model, scope, place, GridCells.Fixed(columns), pictureHeight = 120) {
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                            MissedStrip(model)
                            Row(Modifier.height(IntrinsicSize.Min), Arrangement.spacedBy(16.dp)) {
                                if (columns > 1) PetCard(scope, Modifier.width(200.dp).heightIn(min = 190.dp).fillMaxHeight())
                                Column(Modifier.weight(1f), Arrangement.spacedBy(16.dp)) {
                                    MessageCard(model, talk, isWide = columns > 1, onTalk = say)
                                    TalkCard(talk) { say(null) }
                                    BrushingDays(model)
                                }
                            }
                            NewsStrip(model)
                            TabsAndGoal(model, scope, isWide = false)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun QuestGrid(
    quests: List<Quest>?,
    model: QuestsViewModel,
    scope: KidScope,
    place: LazyGridState,
    columns: GridCells,
    pictureHeight: Int,
    above: LazyGridScope.() -> Unit = {},
) {
    LazyVerticalGrid(
        columns,
        if (isPhoneWindow()) Modifier.softEnd(place) else Modifier,
        state = place,
        contentPadding = PaddingValues(bottom = 20.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        above()
        when {
            quests == null -> item(span = { GridItemSpan(maxLineSpan) }) {
                val loading = stringResource(R.string.quests_loading)
                Box(Modifier.fillMaxWidth().padding(48.dp), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(Modifier.semantics { contentDescription = loading })
                }
            }
            model.isExtraOpen -> {
                item(key = "ask", span = { GridItemSpan(maxLineSpan) }) { AskForExtra(model, quests) }
                items(quests, key = { it.id }) { quest -> QuestCard(quest, quest.id in model.finishing, pictureHeight, model, scope) }
            }
            quests.isEmpty() -> item(span = { GridItemSpan(maxLineSpan) }) {
                KidEmpty(stringResource(R.string.quests_none), stringResource(R.string.quests_none_detail), icon = KidIcons.Points)
            }
            else -> items(quests, key = { it.id }) { quest -> QuestCard(quest, quest.id in model.finishing, pictureHeight, model, scope) }
        }
    }
}

@Composable
private fun QuestCard(quest: Quest, isFinishing: Boolean, pictureHeight: Int, model: QuestsViewModel, scope: KidScope) {
    val colors = MaterialTheme.colorScheme
    val voice = LocalReadAloud.current
    val words = listOf(quest.title, quest.description).filter { it.isNotEmpty() }.joinToString(". ")
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(28.dp)).background(colors.surfaceContainer).padding(start = 10.dp, top = 10.dp, end = 10.dp, bottom = 16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        // Anywhere on the picture reads it aloud. TalkBack uses the button on it.
        Box(Modifier.fillMaxWidth().height(pictureHeight.dp).clip(RoundedCornerShape(20.dp))) {
            Image(
                QuestPicture.of(quest.id, quest.title).image, null,
                Modifier.fillMaxSize().clickable { voice.speak(words) }.semantics { hideFromAccessibility() },
                contentScale = ContentScale.Crop,
            )
            ReadAloudButton(words, Modifier.align(Alignment.BottomEnd).padding(6.dp), stringResource(R.string.quests_hear, quest.title))
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
            Text(quest.title, Modifier.weight(1f).semantics { heading() }, style = KidType.card, maxLines = 2, minLines = 1, overflow = TextOverflow.Ellipsis)
            if (quest.goldPoints > 0) Price(quest.goldPoints, Money.Points, 19.sp)
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), Arrangement.spacedBy(10.dp)) {
            Box(Modifier.weight(1f)) { QuestAction(quest, isFinishing, model::finish, scope) }
            if (quest.canFinish && !quest.isBrushing && !quest.isExtra) {
                PhotoButton(stringResource(R.string.photo_button, quest.title), enabled = !isFinishing) { model.openPhoto(quest) }
            }
        }
    }
}

@Composable
private fun QuestAction(quest: Quest, isFinishing: Boolean, onFinish: (Quest) -> Unit, scope: KidScope) {
    val wide = Modifier.fillMaxWidth()
    when {
        quest.state == QuestState.Waiting -> QuestNote(stringResource(R.string.quests_waiting), KidIcons.Clock)
        quest.state == QuestState.Sending -> QuestNote(stringResource(R.string.quests_sending), KidIcons.Message)
        !quest.canFinish -> QuestNote(stringResource(R.string.quests_done_today), KidIcons.Check)
        quest.isBrushing -> KidButton(
            stringResource(R.string.quests_battle), { scope.nav.open(KidPlace(KidArea.Brushing, quest.id)) }, wide,
            tone = KidTone.Blue, icon = KidIcons.Quests, spoken = stringResource(R.string.quests_battle_spoken, quest.title),
        )
        quest.state == QuestState.Done -> KidQuietButton(
            stringResource(R.string.quests_again), { onFinish(quest) }, wide.padding(bottom = 5.dp),
            busy = isFinishing, spoken = stringResource(R.string.quests_again_spoken, quest.title),
        )
        quest.state == QuestState.TryAgain -> KidButton(
            stringResource(R.string.quests_try_again), { onFinish(quest) }, wide,
            busy = isFinishing, icon = KidIcons.TryAgain, spoken = stringResource(R.string.quests_try_again_spoken, quest.title),
        )
        else -> KidButton(
            stringResource(R.string.quests_finish), { onFinish(quest) }, wide,
            busy = isFinishing, icon = KidIcons.Check, spoken = stringResource(R.string.quests_finish_spoken, quest.title),
        )
    }
}

@Composable
private fun Tabs(model: QuestsViewModel, modifier: Modifier) = KidTabs(
    listOf(KidTab(false, stringResource(R.string.quests_tab_today)), KidTab(true, stringResource(R.string.quests_tab_extra))),
    model.isExtraOpen, model::openTab, modifier,
)

/** The kid's goal for days in a row stands beside the tabs, or below them on a phone. Without a goal there are only the tabs. */
@Composable
private fun TabsAndGoal(model: QuestsViewModel, scope: KidScope, isWide: Boolean) {
    val goals by remember(scope) { scope.services.gifts.goals(scope.kid.id).catch { emit(emptyList()) } }.collectAsStateWithLifecycle(emptyList())
    var areOpen by rememberSaveable(scope.kid.id) { mutableStateOf(false) }
    // Stays while its box is open, also after the goal has left the list.
    var gift by remember(scope) { mutableStateOf<Gift?>(null) }
    val first = goals.firstOrNull()
    if (first == null) {
        Tabs(model, if (isWide) Modifier.width(372.dp) else Modifier.fillMaxWidth())
    } else {
        val open = { if (first.gift != null) gift = first.gift else areOpen = true }
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            if (maxWidth >= 540.dp * LocalDensity.current.fontScale) {
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
                    Tabs(model, if (this@BoxWithConstraints.maxWidth >= 720.dp) Modifier.width(372.dp) else Modifier.weight(1f))
                    GoalCard(first, open, Modifier.weight(1f))
                }
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Tabs(model, Modifier.fillMaxWidth())
                    GoalCard(first, open, Modifier.fillMaxWidth())
                }
            }
        }
        if (areOpen) {
            MyGoals(goals, onOpenGift = {
                areOpen = false
                gift = it.gift
            }) { areOpen = false }
        }
    }
    gift?.let { GiftBox(scope, it) { gift = null } }
}

/** New ideas for today: when there are none yet, and again later. */
@Composable
private fun AskForExtra(model: QuestsViewModel, quests: List<Quest>) {
    val words = stringResource(
        when {
            model.isAsking -> R.string.extra_asking
            quests.isEmpty() -> R.string.extra_none
            quests.all { !it.canFinish } -> R.string.extra_all_done
            else -> R.string.extra_some
        },
    )
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(28.dp)).background(MaterialTheme.colorScheme.surfaceContainer).padding(20.dp),
        Arrangement.spacedBy(14.dp),
        Alignment.CenterHorizontally,
    ) {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Text(words, Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite }, style = KidType.section)
            ReadAloudButton(words)
        }
        val ask = Modifier.widthIn(max = 420.dp)
        if (quests.any { it.canFinish }) {
            KidQuietButton(stringResource(R.string.extra_ask_other), model::askForExtra, ask, busy = model.isAsking)
        } else {
            KidButton(stringResource(R.string.extra_ask), model::askForExtra, ask, busy = model.isAsking, icon = KidIcons.Points)
        }
    }
}

/** A photo is a kid's own choice, with every quest but brushing. */
@Composable
private fun PhotoButton(label: String, enabled: Boolean, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Box(
        Modifier.size(64.dp).clip(RoundedCornerShape(20.dp)).background(colors.secondary)
            .clickable(enabled, role = Role.Button, onClick = onClick).semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { Icon(KidIcons.Camera, null, Modifier.size(30.dp), tint = colors.onSecondary) }
}

@Composable
private fun QuestNote(text: String, icon: ImageVector) {
    Row(
        Modifier.fillMaxWidth().padding(bottom = 5.dp).heightIn(min = 64.dp).clip(RoundedCornerShape(16.dp))
            .background(MaterialTheme.colorScheme.surfaceContainerHighest).padding(horizontal = 12.dp),
        Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
        Alignment.CenterVertically,
    ) {
        Icon(icon, null, Modifier.size(22.dp))
        Text(text, style = KidType.card.copy(fontSize = KidType.body.fontSize))
    }
}

/** The pet that comes along today. */
@Composable
private fun PetCard(scope: KidScope, modifier: Modifier) {
    val pet = petOf(scope.kid.activePetId)
    val words = stringResource(R.string.quests_visit_pet, pet.name)
    Box(
        modifier.clip(RoundedCornerShape(28.dp)).background(MaterialTheme.colorScheme.surfaceContainer)
            .clickable(role = Role.Button) { scope.nav.open(KidArea.Pets) }.semantics { contentDescription = words },
        Alignment.Center,
    ) { PetPicture("/${pet.picture}", Modifier.padding(16.dp).aspectRatio(1f).groundShadow()) }
}

@Composable
private fun BrushingDays(model: QuestsViewModel) {
    val days by model.brushingDays.collectAsStateWithLifecycle(0)
    val colors = MaterialTheme.colorScheme
    // The boxes start over each week.
    val filled = if (days == 0) 0 else (days - 1) % 7 + 1
    val words = if (days == 0) stringResource(R.string.quests_brushing_start) else pluralStringResource(R.plurals.quests_brushing, days, days)
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(colors.surfaceContainer).padding(horizontal = 18.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(words, style = KidType.card)
        Row(Modifier.fillMaxWidth().clearAndSetSemantics {}, Arrangement.spacedBy(6.dp)) {
            repeat(7) { box ->
                Box(
                    Modifier.weight(1f).height(26.dp).clip(RoundedCornerShape(9.dp)).background(if (box < filled) colors.primary else colors.surfaceContainerHighest),
                    contentAlignment = Alignment.Center,
                ) { if (box < filled) Icon(KidIcons.Check, null, Modifier.size(16.dp), tint = colors.onPrimary) }
            }
        }
    }
}

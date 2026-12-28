package com.littleheroes.feature.stories

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.littleheroes.core.data.NewStory
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.Recorded
import com.littleheroes.core.data.StoryScene
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.kidIcon
import com.littleheroes.core.design.rememberReducedMotion
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.KidQuietButton
import com.littleheroes.core.pictures.Money
import com.littleheroes.core.pictures.Price

private val turnAround by lazy { kidIcon("M19 12a7 7 0 1 1-2-5M19 4v5h-5") }

/** Tonight's story while it is told: one page at a time, the next one written when it is needed. */
@Composable
internal fun TellStoryScreen(scope: KidScope) {
    val model = storyModel(scope)
    val book = scope.services.kid.storybook
    val reader by remember(book) { book.reader }.collectAsStateWithLifecycle(null)
    // Past the page where it was made.
    val leave = {
        model.close()
        repeat(2) { scope.nav.back() }
    }
    LifecycleResumeEffect(model) { onPauseOrDispose { model.stopReading() } }
    val view = LocalView.current
    DisposableEffect(view, model.isReading) {
        view.keepScreenOn = model.isReading
        onDispose { view.keepScreenOn = false }
    }
    val pet = reader?.petName.orEmpty()
    val story = model.story
    when {
        story != null -> Page(scope, model, story, pet, leave)
        model.isWriting || model.problem != null -> Opening(model, pet, leave)
        // The app was closed in between. What was written is on the shelf.
        else -> LaunchedEffect(Unit) { leave() }
    }
}

@Composable
private fun Opening(model: StoryModel, pet: String, onLeave: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Box(Modifier.fillMaxSize(), Alignment.Center) {
        Scene(model.draft.place, Modifier.fillMaxSize())
        Box(Modifier.fillMaxSize().background(colors.surface.copy(alpha = 0.72f)))
        Column(
            Modifier.safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp).widthIn(max = 640.dp),
            Arrangement.spacedBy(16.dp), Alignment.CenterHorizontally,
        ) {
            val problem = model.problem
            Text(
                stringResource(if (problem == null) R.string.tell_opening else R.string.tell_not_open, pet),
                Modifier.semantics { heading() }, style = KidType.title.copy(fontSize = 36.sp, lineHeight = 44.sp), textAlign = TextAlign.Center,
            )
            Text(
                if (problem == null) stringResource(R.string.tell_opening_detail) else problemWords(problem, pet),
                Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = KidType.body.copy(fontSize = 22.sp, lineHeight = 30.sp), textAlign = TextAlign.Center,
            )
            if (problem == null) {
                if (!rememberReducedMotion()) LinearProgressIndicator(Modifier.width(320.dp), color = colors.tertiary, trackColor = colors.surfaceContainerHighest)
                SmallButton(stringResource(R.string.tell_not_now), onLeave)
            } else {
                Row(Modifier.widthIn(max = 440.dp), Arrangement.spacedBy(12.dp)) {
                    KidButton(stringResource(R.string.book_try_again), model::write, Modifier.weight(1f))
                    KidQuietButton(stringResource(R.string.tell_back), onLeave, Modifier.weight(1f))
                }
            }
        }
    }
}

@Composable
private fun problemWords(problem: Reason, pet: String): String = when (problem) {
    Reason.Offline -> stringResource(R.string.tell_offline)
    else -> stringResource(R.string.tell_stopped, pet)
}

@Composable
private fun Page(scope: KidScope, model: StoryModel, story: NewStory, pet: String, onLeave: () -> Unit) {
    val at = story.chapters.lastIndex
    val chapter = story.chapters.last()
    val place = StoryPlace.of(story.placeId)
    val voice = LocalReadAloud.current
    val isLargeText = LocalDensity.current.fontScale > 1.3f
    StoryPage(
        title = stringResource(place.title),
        detail = stringResource(R.string.tell_chapter, at + 1, NewStory.CHAPTERS, lessonTitle(story.lessonId).replaceFirstChar { it.lowercase() }),
        at = at,
        chapters = NewStory.CHAPTERS,
        onBack = onLeave,
        actions = {
            if (!model.draft.grownUpReads) TurnsByItself(model)
            LullabyButton(isQuiet = model.isReading)
        },
        scene = {
            val shown = model.pictures[model.scene]
            val first = (model.pictures[StoryScene.Journey] as? Painted.Ready)?.url
            Scene(place, Modifier.fillMaxSize(), (shown as? Painted.Ready)?.url ?: first)
            if (model.isReading) SceneLabel(stringResource(R.string.tell_reading, pet), Modifier.padding(14.dp))
            TapStars()
            if (shown == Painted.Missing) MissingPicture(if (model.scene == StoryScene.Journey || first == null) R.string.scene_missing else R.string.scene_missing_big, model::paintAgain, Modifier.align(Alignment.TopCenter).padding(start = 14.dp, top = 62.dp, end = 14.dp))
            ScenePicker(model.scene, { model.scene = it }, Modifier.align(Alignment.BottomCenter).padding(14.dp))
        },
        words = {
            key(at) {
                Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), Arrangement.spacedBy(14.dp)) {
                    FlowRow(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                        Text(
                            chapter.title.ifEmpty { stringResource(R.string.reading_chapter_name, at + 1) },
                            Modifier.padding(end = 12.dp).semantics { heading() }, style = KidType.title.copy(fontSize = 25.sp, lineHeight = 31.sp),
                        )
                        SmallButton(
                            stringResource(if (model.isReading) R.string.reading_stop else if (model.draft.grownUpReads) R.string.tell_hear else R.string.tell_hear_again),
                            { if (model.isReading) model.stopReading() else model.read() }, icon = KidIcons.Speaker,
                        )
                    }
                    StoryWords(chapter, model.tapped) { word ->
                        model.tapped = word
                        if (!model.isReading) voice.speak(word)
                    }
                    // With large text the two don't fit under each other.
                    if (story.isDone && isLargeText) Finished(scope, model, story, onLeave)
                }
            }
            model.tapped?.let { word -> WordCard(word, isName(word, scope.kid.name, pet), scope.services.kid.words) { model.tapped = null } }
            if (model.hasNoVoice) Note(stringResource(R.string.reading_no_voice))
            val problem = model.problem
            when {
                problem != null -> Problem(problemWords(problem, pet), model::write, onLeave)
                story.isDone -> if (!isLargeText) Finished(scope, model, story, onLeave)
                else -> KidButton(stringResource(if (model.isWriting) R.string.tell_writing else R.string.tell_turn, pet), model::write, busy = model.isWriting)
            }
        },
    )
}

@Composable
private fun Note(text: String) =
    Text(text, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = KidType.body, color = MaterialTheme.colorScheme.secondary)

@Composable
private fun TurnsByItself(model: StoryModel) {
    val colors = MaterialTheme.colorScheme
    val isOn = model.turnsByItself
    Surface(
        checked = isOn, onCheckedChange = { model.turnsByItself = it }, shape = RoundedCornerShape(24.dp),
        color = if (isOn) colors.tertiary else colors.surfaceContainerHighest, contentColor = if (isOn) colors.onTertiary else colors.onSurface,
    ) {
        Row(Modifier.heightIn(min = 56.dp).padding(horizontal = 18.dp), Arrangement.spacedBy(9.dp), Alignment.CenterVertically) {
            Icon(turnAround, null, Modifier.size(22.dp))
            Text(stringResource(if (isOn) R.string.tell_by_itself else R.string.tell_by_hand), style = KidType.card.copy(fontSize = 17.sp))
        }
    }
}

@Composable
private fun Problem(words: String, onAgain: () -> Unit, onLeave: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Note(words)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            KidButton(stringResource(R.string.book_try_again), onAgain, Modifier.weight(1f))
            KidQuietButton(stringResource(R.string.tell_back), onLeave, Modifier.weight(1f))
        }
    }
}

/** What the story brought. A kid can leave without waiting for anything. */
@Composable
private fun Finished(scope: KidScope, model: StoryModel, story: NewStory, onLeave: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val evening by remember(scope) { scope.services.kid.storybook.evening }.collectAsStateWithLifecycle(null)
    Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.large, color = colors.surfaceContainerLowest, contentColor = colors.onSurface) {
        Column(Modifier.padding(16.dp), Arrangement.spacedBy(10.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(story.sticker.emoji, fontSize = 48.sp, lineHeight = 60.sp)
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(stringResource(R.string.tell_sticker), style = KidType.body.copy(fontSize = 16.sp), color = colors.onSurfaceVariant)
                    Text(story.sticker.name, style = KidType.section)
                    when (val reward = story.reward) {
                        is Recorded.Saved -> if (!reward.alreadyPaid) {
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                                if (reward.coins > 0) Price(reward.coins, Money.Coins, 18.sp)
                                if (reward.sparks > 0) Price(reward.sparks, Money.Sparks, 18.sp)
                                if (reward.xp > 0) Text(stringResource(R.string.tell_xp, reward.xp), style = KidType.card.copy(fontSize = 18.sp), color = colors.primary)
                            }
                        }
                        Recorded.Waiting -> Note(stringResource(R.string.tell_later))
                        null -> Unit
                    }
                }
            }
            val points = evening?.story?.pay?.goldPoints ?: 0
            if (points > 0 && (story.reward as? Recorded.Saved)?.alreadyPaid == false) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Price(points, Money.Points, 17.sp)
                    Text(stringResource(R.string.tonight_points_later), style = KidType.body, color = colors.secondary)
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                KidQuietButton(stringResource(R.string.tell_shelf), { model.tab = StoriesTab.Saved; onLeave() }, Modifier.weight(1f))
                KidButton(stringResource(R.string.tell_good_night), onLeave, Modifier.weight(1f))
            }
        }
    }
}

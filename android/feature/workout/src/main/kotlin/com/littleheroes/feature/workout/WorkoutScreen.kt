package com.littleheroes.feature.workout

import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.design.KidIconButton
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.LocalKidSounds
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.core.sound.Speaker
import java.time.LocalDate
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay

/** A move that was picked somewhere else, or all eight in a row without one, for that many [seconds] each. */
data class WorkoutStart(val moveId: String?, val seconds: Int)

/**
 * Dino Workout, for the whole screen. Never locked: moving is good at any time.
 * With a [start] it begins right away instead of asking what to do.
 */
@Composable
fun WorkoutScreen(scope: KidScope, start: WorkoutStart? = null, onClose: () -> Unit = scope.nav::back) {
    val context = LocalContext.current
    val voice = LocalReadAloud.current
    val isQuiet = LocalKidSounds.current.muted
    val model = viewModel {
        val speaker = Speaker(context)
        val sounds = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        val sound = SpeakerSound(speaker, sounds, voice::speak).apply { isMusicOn = !isQuiet }
        WorkoutViewModel(scope.services.kid, loadMoves(LocalDate.now()), sound) {
            sounds.cancel()
            speaker.close()
        }.apply { if (start != null) begin(start) }
    }
    WorkoutPages(model, scope.kid.name, onClose)
}

/** What the drawing needs to know about each move besides its data. */
internal class MoveLook(val how: String, val tip: String, val ground: Color)

private val grounds = longArrayOf(
    0xFF7A2F22, 0xFF5F5316, 0xFF17507A, 0xFF1F5F38, 0xFF17605C, 0xFF34506E, 0xFF7A4319, 0xFF73293A,
).map { Color(it) }

@Composable
internal fun WorkoutPages(model: WorkoutViewModel, kidName: String, onClose: () -> Unit) {
    val session = model.session
    val state = session.state
    val isBusy = state.stage == Stage.Ready || state.stage == Stage.Go || state.stage == Stage.Water

    val owner = LocalLifecycleOwner.current
    LaunchedEffect(model) {
        owner.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                delay(1000)
                session.tick()
            }
        }
    }
    LifecycleResumeEffect(model) { onPauseOrDispose { session.leave() } }
    val view = LocalView.current
    DisposableEffect(isBusy) {
        view.keepScreenOn = isBusy
        onDispose { view.keepScreenOn = false }
    }

    val how = stringArrayResource(R.array.workout_how)
    val tips = stringArrayResource(R.array.workout_tip)
    val looks = remember(how, tips) { how.indices.map { MoveLook(how[it], tips[it], grounds[it]) } }
    val title = stringResource(R.string.workout_title)
    Surface(Modifier.fillMaxSize().semantics { paneTitle = title }) {
        val isPhone = isPhoneWindow()
        BoxWithConstraints(Modifier.safeDrawingPadding().padding(if (isPhone) PaddingValues(horizontal = 16.dp, vertical = 10.dp) else PaddingValues(24.dp))) {
            val isWide = maxWidth > maxHeight
            Column(Modifier.fillMaxSize(), Arrangement.spacedBy(if (isPhone) 10.dp else 18.dp)) {
                Top(model, if (isWide || !(isBusy && state.isAll)) title else null, isBusy, onClose)
                val pages = Pages(model, state, looks, kidName, isWide, isPhone)
                with(pages) {
                    when (state.stage) {
                        Stage.Start -> Start()
                        Stage.Ready, Stage.Go -> Moving()
                        Stage.Water -> Water()
                        Stage.Done -> Done()
                        Stage.Trophy -> Trophy(onClose)
                    }
                }
            }
        }
    }
}

@Composable
private fun Top(model: WorkoutViewModel, title: String?, isBusy: Boolean, onClose: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val isPhone = isPhoneWindow()
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(if (isPhone) 8.dp else 14.dp), Alignment.CenterVertically) {
        KidIconButton(WorkoutIcons.Close, stringResource(R.string.workout_close), onClose, Modifier.size(if (isPhone) 48.dp else 60.dp), colors.onSurface, colors.surfaceContainerHighest)
        Text(title.orEmpty(), Modifier.weight(1f).semantics { if (title != null) heading() }, style = kidTitle(if (isPhone) 21.sp else 28.sp), maxLines = if (isPhone) 2 else 1)
        if (isBusy && model.session.state.isAll) Steps(model.session.state.move, model.moves.size, model.session.state.stage == Stage.Water)
        Toggle(WorkoutIcons.Music, WorkoutIcons.MusicOff, model.sound.isMusicOn, R.string.workout_music_on, R.string.workout_music_off) { model.sound.isMusicOn = it }
        Toggle(WorkoutIcons.Talk, WorkoutIcons.TalkOff, model.sound.isVoiceOn, R.string.workout_voice_on, R.string.workout_voice_off) { model.sound.isVoiceOn = it }
    }
}

/** Which of the eight it is. */
@Composable
private fun Steps(move: Int, count: Int, isMoveDone: Boolean) {
    val colors = MaterialTheme.colorScheme
    val spoken = stringResource(R.string.workout_step, move + 1, count)
    val window = LocalWindowInfo.current.containerDpSize
    // Eight circles have no room between the buttons of an upright phone.
    if (isPhoneWindow() && window.width < window.height) {
        Text(
            stringResource(R.string.workout_step_short, move + 1, count),
            Modifier.clearAndSetSemantics { contentDescription = spoken }.background(colors.secondary, CircleShape).padding(horizontal = 14.dp, vertical = 8.dp),
            color = colors.onSecondary, style = kidTitle(17.sp), maxLines = 1,
        )
        return
    }
    val size = if (isPhoneWindow()) 32.dp else 40.dp
    Row(Modifier.clearAndSetSemantics { contentDescription = spoken }, Arrangement.spacedBy(7.dp)) {
        for (i in 0 until count) {
            val isDone = i < move || (i == move && isMoveDone)
            val (back, ink) = when {
                isDone -> colors.primary to colors.onPrimary
                i == move -> colors.secondary to colors.onSecondary
                else -> colors.surfaceContainerHighest to colors.onSurface
            }
            Box(Modifier.size(size).clip(CircleShape).background(back), Alignment.Center) {
                if (isDone) Icon(KidIcons.Check, null, Modifier.size(22.dp), tint = ink) else Text("${i + 1}", color = ink, style = kidTitle(18.sp))
            }
        }
    }
}

/** The picture beside the words, or above them on an upright tablet. The words are at least as tall as their part, and can scroll. */
@Composable
internal fun ColumnScope.TwoParts(isWide: Boolean, tallPicture: Int, picture: @Composable (Modifier) -> Unit, words: @Composable (Modifier) -> Unit) {
    val body: @Composable (Modifier) -> Unit = { modifier ->
        BoxWithConstraints(modifier) {
            val all = maxHeight
            Box(Modifier.verticalScroll(rememberScrollState())) { words(Modifier.fillMaxWidth().heightIn(min = all)) }
        }
    }
    val isPhone = isPhoneWindow()
    if (isWide) {
        Row(Modifier.weight(1f), Arrangement.spacedBy(if (isPhone) 12.dp else 18.dp)) {
            picture(Modifier.weight(1f).fillMaxHeight())
            body((if (isPhone) Modifier.weight(1f) else Modifier.width(420.dp)).fillMaxHeight())
        }
    } else {
        // A part of the height, so that it also fits a shorter window.
        picture(Modifier.fillMaxWidth().weight(tallPicture / 1000f))
        body(Modifier.fillMaxWidth().weight(1 - tallPicture / 1000f))
    }
}

@Composable
private fun Toggle(
    on: ImageVector,
    off: ImageVector,
    isOn: Boolean,
    @StringRes onWords: Int,
    @StringRes offWords: Int,
    change: (Boolean) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    KidIconButton(
        if (isOn) on else off, stringResource(if (isOn) onWords else offWords), { change(!isOn) }, Modifier.size(if (isPhoneWindow()) 48.dp else 60.dp),
        if (isOn) colors.primary else colors.outline, colors.surfaceContainerHighest,
    )
}

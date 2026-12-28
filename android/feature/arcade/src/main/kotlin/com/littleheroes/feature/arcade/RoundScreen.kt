package com.littleheroes.feature.arcade

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.withInfiniteAnimationFrameNanos
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.LongState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.KidProfile
import com.littleheroes.core.design.LocalKidSounds
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.KidQuietButton
import com.littleheroes.core.pictures.kidText
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.feature.arcade.game.BerryGame
import com.littleheroes.feature.arcade.game.CannonGame
import com.littleheroes.feature.arcade.game.ColorGame
import com.littleheroes.feature.arcade.game.DiscoGame
import com.littleheroes.feature.arcade.game.EchoGame
import com.littleheroes.feature.arcade.game.GermGame
import com.littleheroes.feature.arcade.game.MazeGame
import com.littleheroes.feature.arcade.game.MemoryGame
import com.littleheroes.feature.arcade.game.RunnerGame
import com.littleheroes.core.pictures.R as Parts

/** One game or dance on the whole screen, from the first tap to the coins. */
@Composable
internal fun RoundScreen(scope: KidScope, playing: Playing, onClose: () -> Unit) {
    val model = viewModel { RoundViewModel(playing, scope.services.kid) }
    RoundPage(model, playing, scope.kid, onClose, Modifier.safeDrawingPadding())
}

@Composable
internal fun RoundPage(model: RoundViewModel, playing: Playing, kid: KidProfile, onClose: () -> Unit, modifier: Modifier = Modifier) {
    val pet = remember(kid.activePetId) { ArcadePet.of(kid.activePetId) }
    val kidName = kid.name
    val kidSounds = LocalKidSounds.current
    val voice = LocalReadAloud.current
    val soundOn = !kidSounds.muted
    val sounds = remember { GameSounds() }
    DisposableEffect(sounds) { onDispose { sounds.close() } }
    val say: (String) -> Unit = { if (!kidSounds.muted) voice.speak(it) }
    val toggleSound = {
        kidSounds.muted = soundOn
        if (soundOn) voice.stop()
    }
    val leave = { if (model.stop()) onClose() }

    LifecycleEventEffect(Lifecycle.Event.ON_PAUSE) { model.pause() }
    BackHandler { if (model.phase is Phase.On) model.pause() else leave() }
    DisposableEffect(model, soundOn) {
        model.onCue = { if (soundOn) sounds.play(it) }
        onDispose { model.onCue = {} }
    }
    val frame = remember { mutableLongStateOf(0L) }
    val isOn = model.phase is Phase.On
    LaunchedEffect(model, isOn) {
        if (!isOn) return@LaunchedEffect
        var last = 0L
        while (true) withInfiniteAnimationFrameNanos { time ->
            if (last != 0L) model.step((time - last) / 1_000_000_000f)
            last = time
            frame.longValue = time
        }
    }

    val title = stringResource(if (playing is Playing.Game) playing.game.title else (playing as Playing.Dancing).dance.title)
    BoxWithConstraints(modifier.fillMaxSize().semantics { paneTitle = title }) {
        val isWide = maxWidth > maxHeight && maxWidth >= 720.dp
        val isPhone = isPhoneWindow()
        Column(
            if (isPhone) Modifier.padding(horizontal = 12.dp, vertical = 8.dp) else Modifier.padding(start = 24.dp, end = 24.dp, top = 20.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(if (isPhone) 8.dp else 14.dp),
        ) {
            Header(model, playing, title, isWide, soundOn, toggleSound, leave)
            Box(Modifier.weight(1f).fillMaxWidth().clip(RoundedCornerShape(28.dp))) {
                val stage = Stage(model, pet, isWide, frame, say, sounds, soundOn)
                // TalkBack must not find the game under a dialog either.
                Box(if (isOn) Modifier else Modifier.clearAndSetSemantics {}) {
                    when (val round = model.round) {
                        is Round.Big -> when (val game = round.game) {
                            is RunnerGame -> RunnerStage(game, stage)
                            is GermGame -> GermStage(game, stage)
                            is CannonGame -> CannonStage(game, stage)
                            is MazeGame -> MazeStage(game, stage)
                        }
                        is Round.Quick -> when (val game = round.game) {
                            is BerryGame -> BerryStage(game, stage)
                            is MemoryGame -> MemoryStage(game, stage)
                            is DiscoGame -> DiscoStage(game, stage)
                            is ColorGame -> ColorStage(game, stage)
                            is EchoGame -> EchoStage(game, stage)
                        }
                        is Round.Moves -> DanceStage(round.dance, (playing as Playing.Dancing).dance, stage)
                    }
                }
                Overlay(model, playing, kidName, pet, say, leave, onClose)
            }
        }
    }
}

/** What every game's page gets. */
internal class Stage(
    val model: RoundViewModel,
    val pet: ArcadePet,
    val isWide: Boolean,
    /** Changes on every frame. Read it only while drawing. */
    val frame: LongState,
    val say: (String) -> Unit,
    val sounds: GameSounds,
    val soundOn: Boolean,
)

@Composable
private fun Header(
    model: RoundViewModel, playing: Playing, title: String, isWide: Boolean, soundOn: Boolean, onSound: () -> Unit, onLeave: () -> Unit,
) {
    val isPhone = isPhoneWindow()
    val gap = if (isPhone) 8.dp else 12.dp
    val button = if (isPhone) 48.dp else 56.dp
    Column(verticalArrangement = Arrangement.spacedBy(gap)) {
        Row(horizontalArrangement = Arrangement.spacedBy(gap), verticalAlignment = Alignment.CenterVertically) {
            RoundButton(
                R.drawable.arcade_ic_close,
                stringResource(if (playing is Playing.Game) R.string.round_leave else R.string.round_leave_dance), onLeave, size = button,
            )
            Column(Modifier.weight(1f)) {
                Text(title, Modifier.semantics { heading() }, style = kidTitle(if (isPhone) 18.sp else 24.sp), maxLines = if (isPhone) 2 else 1, overflow = TextOverflow.Ellipsis)
                Text(under(model, playing), color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(16.sp), maxLines = 1)
            }
            if (isWide) Numbers(model)
            if (isWide) Level(model, playing)
            RoundButton(
                if (soundOn) R.drawable.arcade_ic_sound else R.drawable.arcade_ic_sound_off,
                stringResource(if (soundOn) R.string.round_sound_off else R.string.round_sound_on), onSound, size = button,
            )
            RoundButton(R.drawable.arcade_ic_pause, stringResource(R.string.round_pause), model::pause, size = button)
        }
        if (!isWide) {
            FlowRow(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Arrangement.spacedBy(gap)) {
                Numbers(model)
                Level(model, playing)
            }
        }
    }
}

@Composable
private fun under(model: RoundViewModel, playing: Playing): String {
    val round = model.round
    if (round is Round.Moves) return stringResource(R.string.move_number, round.dance.move + 1, round.dance.moves)
    val game = (playing as Playing.Game).game
    val best = model.bestScores.firstOrNull()
    val berries = (round as? Round.Quick)?.game as? BerryGame
    return when {
        berries != null -> pluralStringResource(R.plurals.berry_seconds, berries.roundSeconds, berries.roundSeconds)
        best != null -> stringResource(R.string.arcade_best, best)
        else -> stringResource(game.kind)
    }
}

@Composable
private fun Level(model: RoundViewModel, playing: Playing) {
    if (playing !is Playing.Game) return
    val name = stringResource(model.level.words)
    val spoken = stringResource(R.string.round_change_level, name)
    Surface(
        model::nextLevel, Modifier.semantics { contentDescription = spoken },
        shape = RoundedCornerShape(28.dp), color = MaterialTheme.colorScheme.surfaceContainer,
    ) {
        val isPhone = isPhoneWindow()
        Box(Modifier.heightIn(min = if (isPhone) 48.dp else 56.dp).padding(horizontal = if (isPhone) 14.dp else 18.dp), Alignment.Center) {
            Text(name, style = kidTitle(17.sp), maxLines = 1, softWrap = false)
        }
    }
}

/** Points, hearts and seconds. */
@Composable
private fun Numbers(model: RoundViewModel) {
    Row(horizontalArrangement = Arrangement.spacedBy(if (isPhoneWindow()) 8.dp else 12.dp)) {
        when (val round = model.round) {
            is Round.Big -> {
                Points(model.score.toString())
                when (val game = round.game) {
                    is RunnerGame -> Hearts(game, model)
                    is GermGame -> Seconds(model.secondsShown)
                }
            }
            is Round.Quick -> when (val game = round.game) {
                is BerryGame -> {
                    Points(game.score.toString())
                    Seconds(game.clock.seconds)
                }
                is MemoryGame -> Points(stringResource(R.string.round_count, game.found.size, game.pairs))
                is DiscoGame -> {
                    Points(stringResource(R.string.round_count, game.hits, game.goal))
                    Seconds(game.clock.seconds)
                }
                is ColorGame -> {
                    Points(stringResource(R.string.round_count, game.right, game.rounds))
                    Seconds(game.clock.seconds)
                }
                is EchoGame -> Points(pluralStringResource(R.plurals.round_notes, game.tune.size, game.tune.size))
            }
            is Round.Moves -> Seconds(round.dance.clock.seconds)
        }
    }
}

@Composable
private fun Points(text: String) = Badge(stringResource(R.string.round_score, text)) {
    Icon(painterResource(R.drawable.arcade_ic_star), null, Modifier.size(22.dp), tint = ArcadeColors.best)
    Text(text, color = ArcadeColors.best, style = kidTitle(20.sp))
}

@Composable
private fun Seconds(seconds: Int) = Badge(pluralStringResource(R.plurals.round_seconds, seconds, seconds), Modifier.widthIn(min = if (isPhoneWindow()) 80.dp else 96.dp)) {
    Icon(painterResource(R.drawable.arcade_ic_clock), null, Modifier.size(22.dp), tint = MaterialTheme.colorScheme.onSurface)
    Text(seconds.toString(), color = MaterialTheme.colorScheme.onSurface, style = kidTitle(20.sp))
}

@Composable
private fun Hearts(game: RunnerGame, model: RoundViewModel) {
    val left = if (game.endless) 3 else model.heartsShown
    Badge(pluralStringResource(R.plurals.round_hearts, left, left)) {
        repeat(3) {
            Icon(painterResource(R.drawable.arcade_ic_heart), null, Modifier.size(24.dp), tint = if (it < left) ArcadeColors.heart else ArcadeColors.lostHeart)
        }
    }
}

@Composable
private fun Overlay(
    model: RoundViewModel, playing: Playing, kidName: String, pet: ArcadePet, say: (String) -> Unit, leave: () -> Unit, onClose: () -> Unit,
) {
    val isDance = playing is Playing.Dancing
    when (val phase = model.phase) {
        Phase.On -> Unit
        Phase.Paused -> Dialog(stringResource(R.string.round_paused)) {
            KidButton(stringResource(R.string.round_keep_playing), model::resume)
            val stop = if (model.hasPointsToPay) R.string.round_stop_and_pay else if (isDance) R.string.round_stop_dance else R.string.round_stop
            KidQuietButton(stringResource(stop), leave)
        }
        Phase.Paying -> Dialog(stringResource(R.string.round_paying)) { CircularProgressIndicator(Modifier.padding(16.dp).size(48.dp)) }
        Phase.NotPaid -> Dialog(stringResource(R.string.round_not_paid), stringResource(R.string.round_not_paid_text)) {
            KidButton(stringResource(R.string.arcade_try_again), model::pay)
            KidQuietButton(stringResource(R.string.round_leave_unpaid), onClose)
        }
        is Phase.Locked -> {
            val lock = model.lock
            Dialog(
                lock?.let { stringResource(it.titles.second) }.orEmpty(), lock?.let { stringResource(it.titles.first) }, R.drawable.arcade_scene_moon,
            ) {
                val kept = phase.kept
                val words = if (kept.onItsWay) stringResource(R.string.lock_kept_later) else if (kept.coins > 0) pluralStringResource(R.plurals.lock_kept, kept.coins, kept.coins) else null
                if (words != null) Text(words, color = MaterialTheme.colorScheme.secondary, style = kidTitle(20.sp), textAlign = TextAlign.Center)
                KidButton(stringResource(R.string.lock_close), onClose)
            }
        }
        is Phase.Done -> DoneDialog(phase, model, playing, kidName, pet, say, onClose)
    }
}

@Composable
private fun DoneDialog(
    done: Phase.Done, model: RoundViewModel, playing: Playing, kidName: String, pet: ArcadePet, say: (String) -> Unit, onClose: () -> Unit,
) {
    val isDance = playing is Playing.Dancing
    val round = model.round
    val title = stringResource(
        when {
            done.isBest -> R.string.round_new_best
            round is Round.Big -> R.string.round_done
            done.won -> R.string.round_won
            else -> R.string.round_good_try
        },
    )
    val line = resultLine(round, done, model.score, kidName, pet)
    LaunchedEffect(done) { say("$title $line") }
    val earned = done.earned
    Dialog(title, line, R.drawable.arcade_cup.takeIf { done.won }) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp, Alignment.CenterHorizontally)) {
            val colors = MaterialTheme.colorScheme
            if (earned.coins > 0 || done.coinsUsedUp) {
                Amount(R.drawable.arcade_ic_coin, "+${earned.coins}", stringResource(R.string.arcade_coins_spoken, earned.coins.toString()), colors.tertiary)
            }
            if (earned.sparks > 0) {
                Amount(R.drawable.arcade_ic_bolt, "+${earned.sparks}", stringResource(R.string.arcade_sparks_spoken, earned.sparks.toString()), ArcadeColors.spark)
            }
            if (earned.heroXp > 0) stringResource(R.string.arcade_xp, "+${earned.heroXp}").let { Amount(R.drawable.arcade_ic_up, it, it, colors.primary) }
            // With sparks, the pet's XP is only a part of them.
            if (earned.petXp > 0 && earned.sparks == 0) {
                stringResource(R.string.arcade_pet_xp, "+${earned.petXp}", pet.name).let { Amount(R.drawable.arcade_ic_up, it, it, colors.primary) }
            }
        }
        if (earned.pointsWaiting > 0) {
            Row(horizontalArrangement = Arrangement.spacedBy(7.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(painterResource(Parts.drawable.kid_star), null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.secondary)
                Text(pluralStringResource(R.plurals.round_points_wait, earned.pointsWaiting, earned.pointsWaiting), color = MaterialTheme.colorScheme.secondary, style = kidText(17.sp))
            }
        }
        val note = when {
            earned.onItsWay -> R.string.round_on_its_way
            earned.waitsForParent -> R.string.round_dance_waits
            done.coinsUsedUp -> R.string.round_coins_used_up
            else -> null
        }
        if (note != null) Text(stringResource(note), color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(17.sp), textAlign = TextAlign.Center)
        if (done.top.isNotEmpty()) BestScores(stringResource(R.string.arcade_best_scores), done.top)
        KidButton(stringResource(if (isDance) R.string.round_dance_again else R.string.round_again), model::again)
        KidQuietButton(stringResource(if (isDance) R.string.round_back_dances else R.string.round_back), onClose)
    }
}

@Composable
private fun resultLine(round: Round, done: Phase.Done, score: Int, kidName: String, pet: ArcadePet): String = when (round) {
    is Round.Big -> stringResource(R.string.round_score_line, score)
    is Round.Moves -> stringResource(R.string.round_dance_line, kidName, pet.name)
    is Round.Quick -> when (val game = round.game) {
        is BerryGame -> pluralStringResource(R.plurals.round_berries, game.popped, game.popped, pet.name)
        is MemoryGame -> stringResource(R.string.round_pairs_line)
        is DiscoGame -> pluralStringResource(R.plurals.round_moves_line, game.goal, game.hits, game.goal)
        is ColorGame -> pluralStringResource(R.plurals.round_colors_line, game.rounds, game.right, game.rounds)
        is EchoGame -> pluralStringResource(if (done.won) R.plurals.round_notes_line else R.plurals.round_notes_lost, game.tune.size, game.tune.size)
        else -> ""
    }
}

/** Covers the game, so that nothing behind it can be tapped. */
@Composable
private fun Dialog(title: String, line: String? = null, picture: Int? = null, content: @Composable ColumnScope.() -> Unit) {
    Box(
        // Any pointerInput on top keeps taps away from the game below.
        Modifier.fillMaxSize().background(Color(0xC7050C14)).pointerInput(Unit) {},
        Alignment.Center,
    ) {
        Surface(
            Modifier.padding(16.dp).widthIn(max = 460.dp).fillMaxWidth().semantics { paneTitle = title },
            shape = RoundedCornerShape(32.dp), color = MaterialTheme.colorScheme.surfaceContainer,
        ) {
            Column(
                Modifier.verticalScroll(rememberScrollState()).padding(if (isPhoneWindow()) 20.dp else 28.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp), horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                if (picture != null) Image(painterResource(picture), null, Modifier.size(110.dp))
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(title, Modifier.semantics { heading() }, style = kidTitle(32.sp), textAlign = TextAlign.Center)
                    if (line != null) Text(line, style = kidText(20.sp), textAlign = TextAlign.Center)
                }
                content()
            }
        }
    }
}


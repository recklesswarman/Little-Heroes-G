package com.littleheroes.feature.brushing

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.withInfiniteAnimationFrameNanos
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.pointer.changedToDown
import androidx.compose.ui.input.pointer.changedToUp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.lerp
import androidx.compose.ui.unit.max
import androidx.compose.ui.unit.min
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import androidx.core.graphics.withScale
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.camera.MotionCamera
import com.littleheroes.core.camera.TabletMotionCamera
import com.littleheroes.core.contract.MotionRules
import com.littleheroes.core.data.Brush
import com.littleheroes.core.design.LocalKidSounds
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.design.rememberReducedMotion
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.sound.Speaker
import com.littleheroes.feature.brushing.battle.AssetArt
import com.littleheroes.feature.brushing.battle.BattleEngine
import com.littleheroes.feature.brushing.battle.CanvasPen
import com.littleheroes.feature.brushing.battle.Spot
import com.littleheroes.feature.brushing.battle.Stage
import com.littleheroes.feature.brushing.battle.battleTypeface
import com.littleheroes.feature.brushing.battle.draw
import com.littleheroes.feature.brushing.battle.heard
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay

/** The brushing battle, for the whole screen. Never locked: teeth come first. */
@Composable
internal fun BrushingScreen(scope: KidScope, detail: String?) {
    val context = LocalContext.current
    val voice = LocalReadAloud.current
    val isQuiet = LocalKidSounds.current.muted
    val isCalm = rememberReducedMotion()
    val model = viewModel {
        val speaker = Speaker(context)
        val work = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        val art = AssetArt(context, work)
        val sound = BattleSpeaker(speaker, work, voice::speak)
        BrushingViewModel(
            scope.services.kid, detail, SavedChoices(context), isQuiet,
            hush = { if (it) speaker.pause() else speaker.resume() },
            onClose = {
                work.cancel()
                speaker.close()
            },
            hasCamera = context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY),
        ) { onPartyOver ->
            BattleEngine(art, sound, isCalm, onPartyOver = onPartyOver).also { sound.onHeard = it::heard }
        }
    }
    val ask = rememberLauncherForActivityResult(RequestPermission(), model::cameraAllowed)
    val camera = remember(context) { TabletMotionCamera(context, MotionRules.WIDTH, MotionRules.HEIGHT) }
    val nav = scope.nav
    val ways = Ways(
        back = nav::back,
        backText = stringResource(if (model.isForVillain) R.string.brushing_back_hq else R.string.brushing_back_quests),
        trophy = if (!nav.isReady(KidArea.HeroHq)) null else ({ if (!model.isForVillain) nav.back(); nav.open(KidArea.HeroHq) }),
        story = if (model.isForVillain || !nav.isReady(KidArea.Stories)) null else ({ nav.back(); nav.open(KidArea.Stories) }),
    )
    BrushingPages(
        model, ways, isCalm, camera,
        askCamera = {
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) model.cameraAllowed(true) else ask.launch(Manifest.permission.CAMERA)
        },
    )
}

/** Where a kid can go from here. */
internal class Ways(val back: () -> Unit, val backText: String, val trophy: (() -> Unit)? = null, val story: (() -> Unit)? = null)

/** Kept on this tablet for the next battles. */
private class SavedChoices(context: Context) : SoundChoices {
    private val saved = context.getSharedPreferences("brushing", Context.MODE_PRIVATE)
    override var voice: Int
        get() = saved.getInt("voice", 2).coerceIn(0, 2)
        set(value) = saved.edit { putInt("voice", value) }
    override var loud: Int
        get() = saved.getInt("loud", 2).coerceIn(0, 2)
        set(value) = saved.edit { putInt("loud", value) }
    override var beat: Boolean
        get() = saved.getBoolean("beat", true)
        set(value) = saved.edit { putBoolean("beat", value) }
    override var songVolume: Int
        get() = saved.getInt("songVolume", 100).coerceIn(0, 100)
        set(value) = saved.edit { putInt("songVolume", value) }
    override var lastSong: String?
        get() = saved.getString("lastSong", null)
        set(value) = saved.edit { putString("lastSong", value) }
}

/** The web draws no more often than this either. */
private const val FRAME_NANOS = 30_000_000L

@Composable
internal fun BrushingPages(
    model: BrushingViewModel, ways: Ways, isCalm: Boolean = false, camera: MotionCamera? = null, askCamera: () -> Unit = {},
    song: @Composable (id: String, isWanted: Boolean, volume: Int, events: SongEvents) -> Unit = { id, isWanted, volume, events ->
        SongVideo(id, isWanted, volume, events, Modifier.fillMaxSize())
    },
) {
    val owner = LocalLifecycleOwner.current
    LaunchedEffect(model) {
        owner.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                delay(1000)
                model.second()
            }
        }
    }
    LifecycleResumeEffect(model) {
        model.comeBack()
        onPauseOrDispose { model.leave() }
    }
    val view = LocalView.current
    DisposableEffect(model.isBusy) {
        view.keepScreenOn = model.isBusy
        onDispose { view.keepScreenOn = false }
    }
    val leave = { if (!model.stop()) ways.back() }
    BackHandler(onBack = leave)

    val title = stringResource(R.string.brushing_title)
    BoxWithConstraints(Modifier.fillMaxSize().background(Color(0xFF09141E)).semantics { paneTitle = title }) {
        val stage = remember(maxWidth, maxHeight) { Stage.of(maxWidth.value.toDouble(), maxHeight.value.toDouble()) }
        val isPhone = isPhoneWindow()
        val edges = WindowInsets.safeDrawing.asPaddingValues()
        val unit = (maxWidth.value / stage.W).toFloat()
        val top = if (isPhone) edges.calculateTopPadding() else 0.dp
        val right = if (isPhone) edges.calculateRightPadding(LocalLayoutDirection.current) else 0.dp
        // A phone keeps its video's sizes, so only a tablet has a place of its own for the small one.
        val small = if (model.isSongSmall && !isPhone && model.songId != null) smallSong(maxWidth, stage, unit) else null
        val units = Units(unit, stage.isWide, isPhone, top, right, beside = small?.let { it.x - 18.dp })
        // Below Rex's words, the song and the star, and above the villain's face.
        val isSongShown = model.songId != null && model.isSongOn
        LaunchedEffect(model.engine, units, small, model.screen, isSongShown) {
            // Power buttons stand in the bottom corners, so the names stay in from them.
            val side = max(edges.calculateLeftPadding(LayoutDirection.Ltr), edges.calculateRightPadding(LayoutDirection.Ltr))
            model.engine.buttonsEdge = (side + units.of(20, 12) + units.of(138, 88) + 8.dp).value / unit.toDouble()
            model.engine.bubbleTop = when {
                // On a tablet on its side the villain's words go under the video's sound button.
                !isPhone && stage.isWide && small == null && isSongShown -> {
                    val video = max((stage.songSmall.y * unit).dp, 64.dp + units.top)
                    (video + songSize(stage, units, isBig = false).height + 6.dp + units.of(64, 48) + 10.dp).value / unit.toDouble()
                }
                !isPhone -> null
                // On its side, the villain's words stay above the warriors and the Skip button.
                stage.isWide && model.screen == Screen.Opening -> (units.top.value + 70) / unit.toDouble()
                small != null && !stage.isWide -> (small.y + SMALL_SONG + 6.dp).value / unit.toDouble()
                else -> (units.top.value + if (stage.isWide) 214 else 230) / unit.toDouble()
            }
            model.engine.bubbleRight = when {
                small != null && stage.isWide -> (small.x - 64.dp).value / unit.toDouble()
                // A phone on its side has its video in the corner while the villain talks, so the words stop before it.
                isPhone && stage.isWide && model.screen == Screen.Opening && isSongShown ->
                    stage.songSmall.x - (units.right.value + 8) / unit.toDouble()
                else -> null
            }
            model.engine.aside = when {
                small == null -> Spot(0.0, 0.0)
                !stage.isWide -> Spot(0.0, 60.0)
                else -> Spot(0.0, 0.0)
            }
        }
        CompositionLocalProvider(LocalUnits provides units) {
            BattlePicture(model, maxWidth.value.toDouble(), maxHeight.value.toDouble())
            if (model.screen == Screen.Opening) TapToSkip(model)
            SongPlace(model, stage, isCalm, small, song)
            // Draws nothing: nobody has to see themselves brush.
            if (model.screen == Screen.Play && model.isCameraOn) camera?.Watch(model.isFront, model::cameraIs, model::see)
            when (model.screen) {
                Screen.Ready -> if (model.setup != null && model.villain != null) ReadyPage(model, ways.backText, ways.back, askCamera)
                Screen.Song -> SongPage(model, stage, ways.back)
                Screen.Opening -> OpeningPage(model, ways.back)
                Screen.Play -> if (model.isOptionsOpen) OptionsPage(model, askCamera) else PlayPage(model, leave)
                Screen.Ending -> Unit
                Screen.Win -> WinPage(model, ways)
                Screen.Away -> AwayPage(model, ways)
            }
        }
    }
}

/** The battle itself. Everything on it can also be done with the buttons, or by brushing. */
@Composable
private fun BattlePicture(model: BrushingViewModel, width: Double, height: Double) {
    val engine = model.engine
    val context = LocalContext.current
    val pen = remember(context) { CanvasPen(battleTypeface(context)) }
    DisposableEffect(engine, width, height) {
        engine.fit(width, height)
        onDispose {}
    }
    LaunchedEffect(engine) {
        var last = 0L
        while (true) {
            withInfiniteAnimationFrameNanos { now ->
                if (last != 0L && now - last < FRAME_NANOS) return@withInfiniteAnimationFrameNanos
                if (last != 0L) engine.tick(((now - last) / 1e9).coerceAtMost(0.5))
                last = now
                model.look()
            }
        }
    }
    Canvas(
        Modifier.fillMaxSize().clearAndSetSemantics {}.pointerInput(engine) {
            awaitPointerEventScope {
                while (true) {
                    for (touch in awaitPointerEvent().changes) {
                        val place = Spot(touch.position.x * engine.W / size.width, touch.position.y * engine.H / size.height)
                        when {
                            touch.changedToDown() -> engine.down(touch.id.value, place)
                            touch.changedToUp() || !touch.pressed -> engine.lift(touch.id.value)
                            else -> engine.move(touch.id.value, place)
                        }
                    }
                }
            }
        },
    ) {
        if (model.frame < 0) return@Canvas // Reading it is what draws the next frame.
        val scale = (size.width / engine.W).toFloat()
        drawIntoCanvas {
            (engine.art as? AssetArt)?.hasChip = it.nativeCanvas.isHardwareAccelerated
            it.nativeCanvas.withScale(scale, scale) {
                pen.start(this)
                engine.draw(pen)
                pen.end()
            }
        }
    }
}

/** The smallest a YouTube player may be is 200 by 200, and it has a white edge around that. */
private val SMALL_SONG_EDGE = 4.dp
internal val SMALL_SONG = 200.dp + SMALL_SONG_EDGE * 2

internal data class Corner(val x: Dp, val y: Dp)

/** The small video's place: the top right corner, under the buttons. */
private fun smallSong(width: Dp, stage: Stage, unit: Float) = Corner(width - SMALL_SONG - 24.dp, max((96 * unit).dp, 100.dp))

/**
 * How large the video is, before the battle and during it. A phone keeps the web's sizes, which the
 * parents chose although YouTube asks for 200 by 200. On a tablet it takes less room than on the web.
 */
internal fun songSize(stage: Stage, u: Units, isBig: Boolean): DpSize {
    val area = if (isBig) stage.songBig else stage.songSmall
    val asDrawn = DpSize((area.width * u.unit).dp, (area.height * u.unit).dp)
    if (u.isPhone) return asDrawn
    val most = if (isBig) TABLET_SONG_BIG else TABLET_SONG_CORNER
    return DpSize(min(asDrawn.width, most.width), min(asDrawn.height, most.height))
}

private val TABLET_SONG_BIG = DpSize(400.dp, 225.dp)
private val TABLET_SONG_CORNER = DpSize(280.dp, 200.dp)

/** Big before the battle, and in the corner during it. */
@Composable
private fun SongPlace(model: BrushingViewModel, stage: Stage, isCalm: Boolean, corner: Corner?, song: @Composable (String, Boolean, Int, SongEvents) -> Unit) {
    val id = model.songId ?: return
    val u = LocalUnits.current
    val unit = u.unit
    val part by animateFloatAsState(if (model.screen == Screen.Song) 0f else 1f, if (isCalm) snap() else tween(700), label = "song")
    val big = stage.songBig
    val small = stage.songSmall
    fun between(a: Double, b: Double) = lerp((a * unit).dp, (b * unit).dp, part)
    val bigSize = songSize(stage, u, isBig = true)
    val smallSize = songSize(stage, u, isBig = false)
    // Big it stands in the middle, and small against the same right edge as ever.
    val bigX = ((big.x + big.width / 2) * unit).dp - bigSize.width / 2
    val smallX = ((small.x + small.width) * unit).dp - smallSize.width
    val wide = lerp(bigSize.width, smallSize.width, part)
    val isShown = !model.isOptionsOpen && model.isSongOn
    val shape = RoundedCornerShape((20 * unit).dp)
    val events = remember(model) {
        object : SongEvents {
            override fun loads() = model.songLoads()
            override fun plays(on: Boolean) = model.songPlays(on)
            override fun failed() = model.songFailed()
            override fun ended() = model.songEnded()
        }
    }
    if (corner != null) {
        // Square edges and nothing on top: all of the player can be seen.
        Box(
            Modifier.offset(corner.x, corner.y).size(SMALL_SONG).alpha(if (isShown) 1f else 0f)
                .background(Color.White).padding(SMALL_SONG_EDGE).background(Color.Black).clearAndSetSemantics {},
        ) {
            song(id, model.isSongWanted, model.songLoudness, events)
        }
        if (isShown) {
            Box(Modifier.offset(corner.x, corner.y + SMALL_SONG + 6.dp).width(SMALL_SONG), Alignment.CenterEnd) { SongMute(model) }
        }
        return
    }
    val place = if (u.isPhone && u.isWide) songBeside(stage, u) else null
    val x = if (place == null) lerp(bigX, smallX, part) - lerp(0.dp, u.right, part) else lerp(place.first, smallX - u.right, part)
    val y = max(between(big.y, small.y), 64.dp + u.top)
    val high = lerp(bigSize.height, smallSize.height, part)
    Box(
        Modifier.offset(x, y).size(wide, high).alpha(if (isShown) 1f else 0f)
            .clip(shape).background(Color.Black).border(4.dp, Color.White, shape).clearAndSetSemantics {},
    ) {
        song(id, model.isSongWanted, model.songLoudness, events)
    }
    if (isShown) {
        val isBeside = place != null && model.screen == Screen.Song
        val under = Modifier.offset(x, y + high + 6.dp).width(wide)
        Row(
            if (place != null && isBeside) Modifier.offset(place.second, y).width(BESIDE) else under,
            // On a phone the mute button keeps to the side, away from the villain's face.
            if (u.isPhone && !isBeside) Arrangement.spacedBy(8.dp, Alignment.End) else Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
        ) {
            SongMute(model)
            // During the battle it is in the options.
            if (model.screen == Screen.Song) SongVolume(model, Modifier.weight(1f), Inks.glass)
        }
    }
}

/** On a phone's side the buttons stand beside the song, not on the warriors. Where the song starts, and where they do. */
internal fun songBeside(stage: Stage, u: Units): Pair<Dp, Dp> {
    val wide = songSize(stage, u, isBig = true).width
    val start = ((stage.W * u.unit).dp - wide - 12.dp - BESIDE) / 2
    return start to start + wide + 12.dp
}

internal val BESIDE = 330.dp

/** Bedtime in the web's battle: the next thing is a story. */
internal val BrushingViewModel.isEvening get() = brush == Brush.Bedtime

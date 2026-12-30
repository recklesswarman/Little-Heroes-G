package com.littleheroes.feature.arcade

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.design.rememberReducedMotion
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.kidText
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.feature.arcade.game.BerryGame
import com.littleheroes.feature.arcade.game.ColorGame
import com.littleheroes.feature.arcade.game.DiscoGame
import com.littleheroes.feature.arcade.game.EchoGame
import com.littleheroes.feature.arcade.game.MemoryGame
import com.littleheroes.feature.arcade.game.PlayColor
import kotlinx.coroutines.delay

/** Places for berries, in hundredths of the free room. */
private val spots = listOf(8 to 12, 30 to 6, 54 to 14, 76 to 8, 18 to 36, 42 to 34, 66 to 38, 84 to 34, 6 to 56, 30 to 58, 78 to 60)

@Composable
internal fun BerryStage(game: BerryGame, stage: Stage) {
    val poser = remember(game) { Poser() }
    Scene(R.drawable.arcade_scene_glade, Alignment.BottomCenter)
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val isPhone = isPhoneWindow()
        val petSize = if (isPhone) (if (stage.isWide) 170.dp else 230.dp) else if (stage.isWide) 290.dp else 380.dp
        PetPicture(stage.pet, petSize, Modifier.align(Alignment.BottomCenter).padding(bottom = 44.dp).posed(poser))
        val bubble = if (isPhone) 92.dp else 122.dp
        val words = stringResource(R.string.berry_bubble)
        game.berries.forEachIndexed { i, spot ->
            val (x, y) = spots[spot]
            Image(
                painterResource(R.drawable.arcade_card_berry), null,
                Modifier.offset((maxWidth - bubble) * (x / 90f), maxHeight * (y / 100f)).size(bubble)
                    .semantics { contentDescription = words }
                    .plainClick {
                        game.pop(i)
                        poser.strike(Pose.Grow)
                    },
            )
        }
        Say(stringResource(if (game.popped == 0) R.string.berry_hint else R.string.berry_yum), Modifier.align(Alignment.BottomCenter).padding(bottom = 20.dp))
    }
}

@Composable
internal fun MemoryStage(game: MemoryGame, stage: Stage) {
    Scene(R.drawable.arcade_scene_night)
    val count = game.cards.size
    val columns = if (stage.isWide) (if (count == 6) 3 else 4) else (if (count == 12) 3 else 2)
    Column(Modifier.fillMaxSize().padding(start = edge(), end = edge(), top = 88.dp, bottom = edge()), Arrangement.spacedBy(16.dp)) {
        game.cards.indices.chunked(columns).forEach { row ->
            Row(Modifier.weight(1f), Arrangement.spacedBy(16.dp)) {
                row.forEach { Card(game, it, Modifier.weight(1f).fillMaxHeight()) }
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
    Box(Modifier.fillMaxSize()) {
        TopHint(
            stringResource(
                when {
                    game.notAPair -> R.string.memory_no_pair
                    game.up.isEmpty() && game.found.isNotEmpty() -> R.string.memory_pair
                    else -> R.string.memory_hint
                },
            ),
        )
    }
}

@Composable
private fun Card(game: MemoryGame, index: Int, modifier: Modifier) {
    val pet = ArcadePet.of(game.cards[index])
    val isFound = game.cards[index] in game.found
    val isUp = game.isUp(index)
    val spoken = if (isUp) pet.name else stringResource(R.string.memory_hidden, index + 1)
    val edge = if (isFound) MaterialTheme.colorScheme.primary else if (isUp) MaterialTheme.colorScheme.secondary else Color.Transparent
    Surface(
        { game.turn(index) }, modifier.semantics { contentDescription = spoken },
        shape = RoundedCornerShape(28.dp), color = ArcadeColors.card, border = BorderStroke(5.dp, edge),
    ) {
        if (isUp) {
            Column(Modifier.padding(8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                BoxWithConstraints(Modifier.weight(1f), Alignment.Center) { PetPicture(pet, minOf(maxWidth, maxHeight)) }
                Text(pet.name, style = kidTitle(20.sp))
            }
        } else {
            Box(contentAlignment = Alignment.Center) { Icon(painterResource(R.drawable.arcade_ic_paw), null, Modifier.size(96.dp), tint = Color(0xFF86B4E0)) }
        }
    }
}

private class Pad(val word: Int, val colorWord: Int, val color: Color, val ink: Color, val pose: Pose)

private val discoPads = listOf(
    Pad(R.string.disco_jump, R.string.color_green, ArcadeColors.green, Color(0xFF003919), Pose.Up),
    Pad(R.string.disco_spin, R.string.color_blue, ArcadeColors.blue, Color.White, Pose.Spin),
    Pad(R.string.disco_shine, R.string.color_yellow, ArcadeColors.yellow, Color(0xFF3A2D00), Pose.Grow),
)

@Composable
internal fun DiscoStage(game: DiscoGame, stage: Stage) {
    val poser = remember(game) { Poser() }
    var music by remember { mutableStateOf(false) }
    var blasts by remember { mutableIntStateOf(0) }
    var party by remember { mutableStateOf(false) }
    Music(stage, DISCO_BEAT, isOn = music)
    val call = stringResource(R.string.disco_hit, stringResource(discoPads[game.wanted].colorWord).lowercase())
    LaunchedEffect(game.wanted, game) { stage.say(call) }
    LaunchedEffect(blasts) {
        party = blasts > 0
        delay(2_500)
        party = false
    }
    Scene(R.drawable.arcade_scene_disco)
    Column(Modifier.fillMaxSize().padding(edge()), Arrangement.spacedBy(14.dp), Alignment.CenterHorizontally) {
        val isOnItsSide = stage.isWide && isPhoneWindow()
        // On a phone's side the pet stands between the two buttons above.
        BoxWithConstraints(Modifier.weight(1f).padding(top = if (isOnItsSide) 0.dp else 60.dp), Alignment.Center) {
            PetPicture(stage.pet, minOf(maxWidth, maxHeight, 460.dp), Modifier.posed(poser))
        }
        Say(call)
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(if (isPhoneWindow()) 8.dp else 16.dp)) {
            discoPads.forEachIndexed { i, pad ->
                ColorPad(stringResource(pad.word), pad.color, pad.ink, game.wanted == i, { game.hit(i); poser.strike(pad.pose) }, Modifier.weight(1f).heightIn(min = if (isOnItsSide) 72.dp else 150.dp))
            }
        }
    }
    if (party && !rememberReducedMotion()) Confetti()
    Row(Modifier.fillMaxWidth().padding(horizontal = edge(), vertical = 20.dp), Arrangement.SpaceBetween) {
        GlassButton(stringResource(if (music) R.string.disco_stop_music else R.string.disco_play_music)) { music = !music }
        val coins = stage.model.confettiCoins
        GlassButton(if (coins > 0) pluralStringResource(R.plurals.disco_confetti_pays, coins, coins) else stringResource(R.string.disco_confetti)) {
            blasts++
            stage.model.confetti()
        }
    }
}

internal const val DISCO_BEAT = 122

/** Plays the dance music while the round goes on and the sound is on. */
@Composable
internal fun Music(stage: Stage, beatsAMinute: Int, isOn: Boolean) {
    val plays = isOn && stage.soundOn && stage.model.phase is Phase.On
    DisposableEffect(plays, beatsAMinute) {
        if (plays) stage.sounds.startMusic(beatsAMinute)
        onDispose { stage.sounds.stopMusic() }
    }
}

@Composable
private fun Confetti() {
    val colors = listOf(Color(0xFF54E98A), Color(0xFFFFB961), Color(0xFFA3D3FF), Color(0xFFFF7A7A), Color(0xFFFFD45C))
    Canvas(Modifier.fillMaxSize()) {
        for (i in 0 until 36) {
            val at = Offset(size.width * ((i * 37) % 100) / 100f, size.height * ((i * 23) % 78) / 100f)
            rotate(i * 41f, at) { drawRoundRect(colors[i % 5], at, Size(14.dp.toPx(), 22.dp.toPx()), CornerRadius(4.dp.toPx())) }
        }
    }
}

@Composable
internal fun GlassButton(text: String, modifier: Modifier = Modifier, color: Color = ArcadeColors.glass, ink: Color = MaterialTheme.colorScheme.onSurface, onClick: () -> Unit) {
    Surface(onClick, modifier, shape = RoundedCornerShape(28.dp), color = color, contentColor = ink) {
        Box(Modifier.heightIn(min = 56.dp).padding(horizontal = 22.dp), Alignment.Center) { Text(text, style = kidTitle(18.sp), textAlign = TextAlign.Center) }
    }
}

/** A big colored button. [isLit] draws a white edge around it. */
@Composable
internal fun ColorPad(
    text: String, color: Color, ink: Color, isLit: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, shape: Int? = null,
) {
    Surface(
        onClick, modifier, enabled, RoundedCornerShape(28.dp), color, ink, border = BorderStroke(7.dp, if (isLit) Color.White else Color.Transparent),
    ) {
        BoxWithConstraints(contentAlignment = Alignment.Center) {
            val picture: Dp = minOf(96.dp, maxHeight * 0.45f)
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (shape != null) Image(painterResource(shape), null, Modifier.size(picture))
                Text(text, style = kidTitle(26.sp), maxLines = 1, softWrap = false, autoSize = TextAutoSize.StepBased(10.sp, 26.sp, 0.5.sp))
            }
        }
    }
}

internal class Paint(val word: Int, val color: Color, val ink: Color, val shape: Int)

internal val PlayColor.paint: Paint
    get() = when (this) {
        PlayColor.Red -> Paint(R.string.color_red, ArcadeColors.red, Color.White, R.drawable.arcade_shape_red)
        PlayColor.Blue -> Paint(R.string.color_blue, ArcadeColors.blue, Color.White, R.drawable.arcade_shape_blue)
        PlayColor.Yellow -> Paint(R.string.color_yellow, ArcadeColors.yellow, Color(0xFF14202A), R.drawable.arcade_shape_yellow)
        PlayColor.Green -> Paint(R.string.color_green, ArcadeColors.green, Color(0xFF14202A), R.drawable.arcade_shape_green)
        PlayColor.Cyan -> Paint(R.string.color_cyan, Color(0xFF00D2D3), Color(0xFF14202A), R.drawable.arcade_shape_cyan)
        PlayColor.Orange -> Paint(R.string.color_orange, Color(0xFFF97316), Color(0xFF14202A), R.drawable.arcade_shape_orange)
        PlayColor.Amber -> Paint(R.string.color_amber, Color(0xFFFFB961), Color(0xFF14202A), R.drawable.arcade_shape_amber)
    }

@Composable
internal fun ColorStage(game: ColorGame, stage: Stage) {
    val find = stringResource(R.string.color_find, stringResource(game.wanted.paint.word))
    LaunchedEffect(game.round, game) { stage.say(find) }
    Scene(R.drawable.arcade_scene_night)
    val card = @Composable { at: Modifier ->
        val isPhone = isPhoneWindow()
        val air = if (isPhone) 16.dp else 28.dp
        Column(
            at.background(MaterialTheme.colorScheme.surfaceContainer, RoundedCornerShape(28.dp)).padding(start = air, end = air, top = 18.dp, bottom = 22.dp),
            Arrangement.spacedBy(14.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(stringResource(R.string.color_round, game.round, game.rounds), color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(17.sp))
                    Text(find, style = kidTitle(if (isPhone) 30.sp else 46.sp))
                }
                Box(Modifier.size(if (isPhone) 76.dp else 92.dp).background(game.wanted.paint.color, RoundedCornerShape(26.dp)).padding(12.dp)) {
                    Image(painterResource(game.wanted.paint.shape), null, Modifier.fillMaxSize())
                }
            }
            Bar(game.clock.seconds.toFloat() / game.roundSeconds, MaterialTheme.colorScheme.secondary)
        }
    }
    val pads = @Composable { columns: Int, at: Modifier ->
        PadGrid(game.choices, columns, at) { color, pad ->
            ColorPad(stringResource(color.paint.word), color.paint.color, color.paint.ink, false, { game.tap(color) }, pad, shape = color.paint.shape)
        }
    }
    if (stage.isWide && isPhoneWindow()) {
        Row(Modifier.fillMaxSize().padding(start = 12.dp, end = 12.dp, top = 60.dp, bottom = 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            card(Modifier.weight(0.8f))
            pads(if (game.choices.size > 4) 3 else 2, Modifier.weight(1f).fillMaxHeight())
        }
    } else {
        Column(Modifier.fillMaxSize().padding(start = edge(), end = edge(), top = 88.dp, bottom = edge()), Arrangement.spacedBy(24.dp), Alignment.CenterHorizontally) {
            card(Modifier.widthIn(max = 760.dp).fillMaxWidth())
            pads(if (stage.isWide) (if (game.choices.size > 5) 4 else game.choices.size) else 2, Modifier.weight(1f))
        }
    }
    Box(Modifier.fillMaxSize()) {
        TopHint(stringResource(when (game.lastWasRight) { null -> R.string.color_hint; true -> R.string.color_yes; false -> R.string.color_no }))
    }
}

@Composable
private fun PadGrid(colors: List<PlayColor>, columns: Int, modifier: Modifier, pad: @Composable (PlayColor, Modifier) -> Unit) {
    Column(modifier.fillMaxWidth(), Arrangement.spacedBy(16.dp)) {
        colors.chunked(columns).forEach { row ->
            Row(Modifier.weight(1f), Arrangement.spacedBy(16.dp)) {
                row.forEach { pad(it, Modifier.weight(1f).fillMaxHeight()) }
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
internal fun EchoStage(game: EchoGame, stage: Stage) {
    DisposableEffect(game, stage.soundOn) {
        game.onNote = { if (stage.soundOn) stage.sounds.note(it) }
        onDispose { game.onNote = {} }
    }
    Scene(R.drawable.arcade_scene_night)
    val pads = @Composable { columns: Int, area: Modifier ->
        PadGrid(game.pads, columns, area) { color, at ->
            val isLit = game.lit == color
            val grown by animateFloatAsState(if (isLit) 1.03f else 1f, label = "lit")
            val isAwake = isLit || game.turn == EchoGame.Turn.Play || game.turn == EchoGame.Turn.Ready
            ColorPad(
                stringResource(color.paint.word), color.paint.color, color.paint.ink, isLit, { game.press(color) },
                at.alpha(if (isAwake) 1f else 0.5f).graphicsLayer { scaleX = grown; scaleY = grown }, shape = color.paint.shape,
            )
        }
    }
    val listen = @Composable { at: Modifier ->
        Box(at.heightIn(min = 72.dp), Alignment.Center) {
            if (game.turn == EchoGame.Turn.Ready) KidButton(stringResource(R.string.echo_play_tune), game::listen)
        }
    }
    if (stage.isWide && isPhoneWindow()) {
        Row(Modifier.fillMaxSize().padding(start = 12.dp, end = 12.dp, top = 60.dp, bottom = 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            pads(if (game.pads.size == 3) 3 else 2, Modifier.weight(1f).fillMaxHeight())
            listen(Modifier.width(210.dp))
        }
    } else {
        Column(Modifier.fillMaxSize().padding(start = edge(), end = edge(), top = 88.dp, bottom = edge()), Arrangement.spacedBy(20.dp), Alignment.CenterHorizontally) {
            pads(if (stage.isWide && game.pads.size == 3) 3 else 2, Modifier.weight(1f).widthIn(max = 860.dp))
            listen(Modifier.widthIn(max = 340.dp).fillMaxWidth())
        }
    }
    Box(Modifier.fillMaxSize()) {
        TopHint(
            stringResource(
                when (game.turn) {
                    EchoGame.Turn.Ready -> R.string.echo_hint
                    EchoGame.Turn.Watch -> R.string.echo_watch
                    EchoGame.Turn.Play -> R.string.echo_turn
                    EchoGame.Turn.NextUp -> R.string.echo_more
                },
            ),
        )
    }
}

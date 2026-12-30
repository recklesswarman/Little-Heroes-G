package com.littleheroes.feature.arcade

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.feature.arcade.game.CannonGame
import com.littleheroes.feature.arcade.game.Germ
import com.littleheroes.feature.arcade.game.GermGame
import com.littleheroes.feature.arcade.game.MazeGame
import com.littleheroes.feature.arcade.game.RunnerGame
import com.littleheroes.feature.arcade.game.Sparks
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlinx.coroutines.delay

/*
 * The big games. Each frame redraws one canvas from pictures that are already finished, and
 * nothing is composed again: only the drawing reads Stage.frame.
 */

private fun DrawScope.picture(bitmap: ImageBitmap, left: Float, top: Float, width: Float, height: Float = width) =
    drawImage(bitmap, dstOffset = IntOffset(left.roundToInt(), top.roundToInt()), dstSize = IntSize(width.roundToInt(), height.roundToInt()))

private fun DrawScope.sparks(sparks: Sparks, scale: Float, left: Float = 0f, top: Float = 0f) {
    for (i in 0 until Sparks.MOST) {
        if (sparks.life[i] <= 0f) continue
        drawCircle(Color(sparks.color[i]), sparks.size[i] * scale, Offset(left + sparks.x[i] * scale, top + sparks.y[i] * scale), alpha = sparks.alpha(i))
    }
}

@Composable
internal fun Scene(picture: Int, alignment: Alignment = Alignment.Center) =
    Image(painterResource(picture), null, Modifier.fillMaxSize(), alignment, ContentScale.Crop)

@Composable
internal fun BoxScope.TopHint(text: String?) {
    if (text == null) return
    if (isPhoneWindow()) Say(text, Modifier.align(Alignment.TopCenter).padding(horizontal = 12.dp, vertical = 10.dp), 16.sp)
    else Say(text, Modifier.align(Alignment.TopCenter).padding(start = 16.dp, end = 16.dp, top = 20.dp))
}

@Composable
internal fun RunnerStage(game: RunnerGame, stage: Stage) {
    val model = stage.model
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val density = LocalDensity.current
        // The path in view is long enough to see a log in time, also on an upright tablet or a phone.
        val unit: Dp = (maxWidth / 560f).coerceIn(if (isPhoneWindow()) 1.1.dp else 1.9.dp, 2.4.dp)
        val scale = with(density) { unit.toPx() }
        val widePixels = constraints.maxWidth.toFloat()
        SideEffect { game.width = widePixels / scale }
        // The meadow in the picture, which is 1232 by 686 and keeps its lower edge.
        val pictureScale = max(constraints.maxWidth / 1232f, constraints.maxHeight / 686f)
        val ground = constraints.maxHeight - 158f * pictureScale

        val runner = rememberPet(stage.pet, unit * PET_SIZE)
        val blocks = listOf(R.drawable.arcade_block_log, R.drawable.arcade_block_crystal, R.drawable.arcade_block_puddle).map { rememberSprite(it, unit * BLOCK_SIZE) }
        val fruits = listOf(R.drawable.arcade_star, R.drawable.arcade_fruit_melon, R.drawable.arcade_fruit_gem, R.drawable.arcade_bubble_kiwi).map { rememberSprite(it, unit * FRUIT_SIZE) }
        val jump = {
            model.begin()
            if (model.phase is Phase.On) game.jump()
        }
        Scene(R.drawable.arcade_scene_glade, Alignment.BottomCenter)
        Canvas(Modifier.fillMaxSize().pointerInput(game) { detectTapGestures(onPress = { jump() }) }) {
            stage.frame.longValue
            for (i in game.fruitKind.indices) {
                val kind = game.fruitKind[i]
                if (kind != RunnerGame.NONE) {
                    val size = FRUIT_SIZE * scale
                    picture(fruits[kind], game.fruitX[i] * scale - size / 2, ground + game.fruitY[i] * scale - size / 2, size)
                }
            }
            for (i in game.blockKind.indices) {
                val kind = game.blockKind[i]
                if (kind != RunnerGame.NONE) {
                    val size = BLOCK_SIZE * scale
                    val center = game.blockX[i] + RunnerGame.BLOCK_WIDTH[kind] / 2
                    // The drawings stand on the lower edge of their square, with a little air.
                    picture(blocks[kind], center * scale - size / 2, ground - size * 0.92f, size)
                }
            }
            if (runner != null) {
                val size = PET_SIZE * scale
                val centerX = (RunnerGame.RUNNER_X + RunnerGame.SIZE / 2) * scale
                val centerY = ground + (game.runnerY + RunnerGame.SIZE / 2) * scale
                val blinks = game.safe > 0f && (game.safe * 8).toInt() % 2 == 0
                if (!blinks) {
                    rotate(game.turn + if (game.stumble > 0f) -14f else 0f, Offset(centerX, centerY)) {
                        picture(runner, centerX - size / 2, centerY + RunnerGame.SIZE / 2 * scale - size, size)
                    }
                }
            }
            sparks(game.sparks, scale, top = ground)
        }
        TopHint(if (model.started) null else stringResource(R.string.runner_hint))
        KidButton(
            stringResource(R.string.runner_jump), jump,
            Modifier.align(Alignment.BottomCenter).padding(horizontal = edge()).padding(bottom = edge()).widthIn(max = 340.dp),
        )
    }
}

// In the web's pixels.
private const val PET_SIZE = 80f
private const val BLOCK_SIZE = 52f
private const val FRUIT_SIZE = 38f

@Composable
internal fun GermStage(game: GermGame, stage: Stage) {
    Scene(R.drawable.arcade_scene_mouth)
    Column(
        Modifier.fillMaxSize().padding(start = 24.dp, end = 24.dp, top = 84.dp, bottom = 20.dp),
        Arrangement.spacedBy(14.dp), Alignment.CenterHorizontally,
    ) {
        (0 until GermGame.TEETH).chunked(if (stage.isWide) 3 else 2).forEach { teeth ->
            Row(Modifier.weight(1f).widthIn(max = 1060.dp).fillMaxWidth(), Arrangement.spacedBy(14.dp)) {
                teeth.forEach { Tooth(game, it, stage, Modifier.weight(1f).fillMaxHeight()) }
            }
        }
    }
    Box(Modifier.fillMaxSize()) { TopHint(if (stage.model.started) null else stringResource(R.string.germs_hint)) }
}

@Composable
private fun Tooth(game: GermGame, tooth: Int, stage: Stage, modifier: Modifier) {
    // Looked at on every frame, but only a new germ draws the tooth anew.
    val germ by remember(game, tooth) {
        derivedStateOf {
            stage.frame.longValue
            game.germs[tooth]
        }
    }
    var cleaned by remember(game) { mutableIntStateOf(0) }
    var showsClean by remember(game) { mutableStateOf(false) }
    LaunchedEffect(cleaned) {
        if (cleaned == 0) return@LaunchedEffect
        showsClean = true
        delay(600)
        showsClean = false
    }
    val spoken = stringResource(
        when (germ) {
            Germ.Tartar -> R.string.germs_tartar
            Germ.Cavity -> R.string.germs_cavity
            Germ.Golden -> R.string.germs_golden
            null -> R.string.germs_empty
        },
    )
    BoxWithConstraints(
        modifier.semantics { contentDescription = spoken }.clickable(remember { MutableInteractionSource() }, null) {
            stage.model.begin()
            if (stage.model.phase is Phase.On && game.tap(tooth) != null) cleaned++
        },
        Alignment.TopCenter,
    ) {
        Image(painterResource(R.drawable.arcade_tooth), null, Modifier.fillMaxSize())
        val size = minOf(maxWidth * 0.56f, maxHeight * 0.56f)
        germ?.let {
            val picture = when (it) {
                Germ.Tartar -> R.drawable.arcade_germ_tartar
                Germ.Cavity -> R.drawable.arcade_germ_cavity
                Germ.Golden -> R.drawable.arcade_germ_golden
            }
            Image(
                painterResource(picture), null,
                Modifier.padding(top = maxHeight * 0.02f).size(size).graphicsLayer {
                    stage.frame.longValue
                    val out = game.out[tooth]
                    alpha = min(1f, out * 2f)
                    scaleX = 0.4f + 0.6f * out
                    scaleY = scaleX
                    translationY = (1f - out) * size.toPx() * 0.55f
                },
            )
        }
        if (showsClean) {
            Text(
                stringResource(R.string.germs_clean),
                Modifier.align(Alignment.Center).background(Color(0xFFA3D3FF), RoundedCornerShape(20.dp)).padding(horizontal = 18.dp, vertical = 6.dp),
                color = Color(0xFF0B2A42), style = kidTitle(22.sp),
            )
        }
    }
}

@Composable
internal fun CannonStage(game: CannonGame, stage: Stage) {
    val model = stage.model
    val shoot = {
        model.begin()
        if (model.phase is Phase.On) game.shoot()
    }
    val turn = { radians: Float ->
        model.begin()
        if (model.phase is Phase.On) game.turnBy(radians)
    }
    Scene(R.drawable.arcade_scene_night)
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val isWide = stage.isWide
        val field = if (isWide) Modifier.align(Alignment.TopCenter).padding(top = 18.dp, bottom = 12.dp) else Modifier.align(Alignment.TopCenter).padding(top = 92.dp, start = 24.dp, end = 24.dp, bottom = 130.dp)
        BoxWithConstraints(field) {
            val unit = minOf(maxWidth / CannonGame.WIDTH, maxHeight / CannonGame.HEIGHT)
            Field(game, unit, shoot, model, stage)
        }
        val next by remember(game) {
            derivedStateOf {
                stage.frame.longValue
                game.next
            }
        }
        Column(
            Modifier.align(Alignment.BottomEnd).padding(end = if (isWide) 60.dp else 24.dp, bottom = if (isWide) 34.dp else 124.dp),
            Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally,
        ) {
            Box(Modifier.size(56.dp).background(Color(CannonGame.COLOR_VALUES[next]), RoundedCornerShape(28.dp)).padding(9.dp)) {
                Image(painterResource(bubblePictures[next]), null, Modifier.fillMaxSize())
            }
            Text(stringResource(R.string.cannon_next), color = Color.White, style = kidTitle(18.sp))
        }
        val key = if (isWide && isPhoneWindow()) 64.dp else 80.dp
        val left = @Composable { at: Modifier -> KeyButton(R.drawable.arcade_ic_left, R.string.cannon_left, key, at) { turn(-AIM_STEP) } }
        val right = @Composable { at: Modifier -> KeyButton(R.drawable.arcade_ic_right, R.string.cannon_right, key, at) { turn(AIM_STEP) } }
        val words = stringResource(R.string.cannon_shoot)
        if (isWide) {
            val isPhone = isPhoneWindow()
            val corner = if (isPhone) Modifier.padding(start = 16.dp, bottom = 12.dp) else Modifier.padding(start = 40.dp, bottom = 30.dp)
            Column(Modifier.align(Alignment.BottomStart).then(corner).width(174.dp), Arrangement.spacedBy(if (isPhone) 8.dp else 14.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    left(Modifier)
                    right(Modifier)
                }
                KidButton(words, shoot)
            }
            val hint = stringResource(R.string.cannon_hint)
            if (!model.started) if (isPhone) Say(hint, Modifier.padding(12.dp).width(210.dp), 16.sp) else Say(hint, Modifier.padding(30.dp).width(270.dp))
        } else {
            Row(
                Modifier.align(Alignment.BottomCenter).widthIn(max = 472.dp).padding(horizontal = edge()).padding(bottom = 22.dp),
                Arrangement.spacedBy(if (isPhoneWindow()) 8.dp else 16.dp), Alignment.CenterVertically,
            ) {
                left(Modifier)
                KidButton(words, shoot, Modifier.weight(1f))
                right(Modifier)
            }
            TopHint(if (model.started) null else stringResource(R.string.cannon_hint))
        }
    }
}

private const val AIM_STEP = 0.12f
private val bubblePictures = listOf(
    R.drawable.arcade_bubble_kiwi, R.drawable.arcade_bubble_wave, R.drawable.arcade_star, R.drawable.arcade_bubble_honey, R.drawable.arcade_bubble_grapes,
)

@Composable
private fun Field(game: CannonGame, unit: Dp, shoot: () -> Unit, model: RoundViewModel, stage: Stage) {
    val pictures = bubblePictures.map { rememberSprite(it, unit * 24f) }
    val colors = remember { CannonGame.COLOR_VALUES.map { Color(it) } }
    val scale = with(LocalDensity.current) { unit.toPx() }
    val spoken = stringResource(R.string.cannon_sky)
    Canvas(
        Modifier.size(unit * CannonGame.WIDTH, unit * CannonGame.HEIGHT).semantics { contentDescription = spoken }.pointerInput(game, scale) {
            awaitEachGesture {
                var finger = awaitFirstDown()
                while (finger.pressed) {
                    model.begin()
                    if (model.phase is Phase.On) game.aimToward(finger.position.x / scale, finger.position.y / scale)
                    finger.consume()
                    finger = awaitPointerEvent().changes.firstOrNull { it.id == finger.id } ?: return@awaitEachGesture
                }
                if (!finger.isConsumed) shoot()
            }
        },
    ) {
        stage.frame.longValue
        val radius = CannonGame.RADIUS * scale
        fun bubble(color: Int, x: Float, y: Float) {
            drawCircle(colors[color], radius * 0.94f, Offset(x, y))
            picture(pictures[color], x - 12 * scale, y - 12 * scale, 24 * scale)
        }
        for (i in game.field.indices) {
            if (game.field[i] != CannonGame.NONE) bubble(game.field[i], CannonGame.centerX(i) * scale, CannonGame.centerY(i) * scale)
        }
        guide(game, scale)
        val x = CannonGame.CANNON_X * scale
        val y = CannonGame.CANNON_Y * scale
        rotate(Math.toDegrees(game.aim.toDouble()).toFloat() + 90f, Offset(x, y)) {
            drawRoundRect(BARREL, Offset(x - 14 * scale, y - 36 * scale), Size(28 * scale, 36 * scale), CornerRadius(8 * scale))
        }
        drawCircle(BASE, radius * 1.22f, Offset(x, y))
        bubble(game.loaded, x, y)
        if (game.flying != CannonGame.NONE) bubble(game.flying, game.flyX * scale, game.flyY * scale)
        sparks(game.sparks, scale)
    }
}

private val BARREL = Color(0xFF8FA3B5)
private val BASE = Color(0xFF5B7184)

/** Dots along the way the bubble will fly. */
private fun DrawScope.guide(game: CannonGame, scale: Float) {
    if (game.flying != CannonGame.NONE) return
    var x = CannonGame.CANNON_X
    var y = CannonGame.CANNON_Y
    var stepX = cos(game.aim) * GUIDE_STEP
    val stepY = sin(game.aim) * GUIDE_STEP
    var length = 0f
    while (length < game.guideLength) {
        x += stepX
        y += stepY
        length += GUIDE_STEP
        if (x < CannonGame.RADIUS || x > CannonGame.WIDTH - CannonGame.RADIUS) {
            if (!game.guideBounces) return
            stepX = -stepX
        }
        if (y < CannonGame.RADIUS) return
        for (i in game.field.indices) {
            if (game.field[i] == CannonGame.NONE) continue
            val dx = x - CannonGame.centerX(i)
            val dy = y - CannonGame.centerY(i)
            if (dx * dx + dy * dy < CannonGame.RADIUS * CannonGame.RADIUS * 3.4f) {
                drawCircle(Color(CannonGame.COLOR_VALUES[game.loaded]), 15 * scale, Offset(x * scale, y * scale), style = GHOST)
                return
            }
        }
        if (length > 44f) drawCircle(Color.White, 1.7f * scale, Offset(x * scale, y * scale), alpha = 0.6f)
    }
}

private const val GUIDE_STEP = 8f
private val GHOST = Stroke(4f, pathEffect = PathEffect.dashPathEffect(floatArrayOf(12f, 9f)))

/** A square button for the maze and the cannon. */
@Composable
private fun KeyButton(icon: Int, description: Int, size: Dp, modifier: Modifier = Modifier, onClick: () -> Unit) = RoundButton(
    icon, stringResource(description), onClick, modifier, size, RoundedCornerShape(24.dp), ArcadeColors.key, iconSize = 36.dp,
)

@Composable
internal fun MazeStage(game: MazeGame, stage: Stage) {
    val model = stage.model
    val move = { columns: Int, rows: Int ->
        model.begin()
        if (model.phase is Phase.On) game.moveBy(columns, rows)
    }
    Scene(R.drawable.arcade_scene_night)
    val hint = if (model.started) null else stringResource(if (game.showsWay) R.string.maze_hint_easy else R.string.maze_hint)
    val isOnItsSide = stage.isWide && isPhoneWindow()
    val key = if (isOnItsSide) 56.dp else 88.dp
    val pad = @Composable { at: Modifier ->
        Column(at, Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
            KeyButton(R.drawable.arcade_ic_up, R.string.maze_up, key) { move(0, -1) }
            Row(horizontalArrangement = Arrangement.spacedBy(key + 16.dp)) {
                KeyButton(R.drawable.arcade_ic_left, R.string.maze_left, key) { move(-1, 0) }
                KeyButton(R.drawable.arcade_ic_right, R.string.maze_right, key) { move(1, 0) }
            }
            KeyButton(R.drawable.arcade_ic_down, R.string.maze_down, key) { move(0, 1) }
        }
    }
    if (stage.isWide) {
        val air = if (isOnItsSide) Modifier.padding(12.dp) else Modifier.padding(start = 26.dp, end = 36.dp, top = 26.dp, bottom = 26.dp)
        Row(Modifier.fillMaxSize().then(air), Arrangement.spacedBy(30.dp)) {
            Box(Modifier.weight(1f).fillMaxHeight(), Alignment.CenterStart) { Maze(game, stage) }
            Column(Modifier.width(320.dp).fillMaxHeight(), Arrangement.SpaceBetween, Alignment.CenterHorizontally) {
                Box { if (hint != null) Say(hint, Modifier.fillMaxWidth(), if (isOnItsSide) 16.sp else 19.sp) }
                pad(Modifier)
            }
        }
    } else {
        Column(Modifier.fillMaxSize().padding(horizontal = 12.dp), Arrangement.SpaceBetween, Alignment.CenterHorizontally) {
            Box(Modifier.weight(1f).padding(top = 88.dp, bottom = 16.dp), Alignment.TopCenter) { Maze(game, stage) }
            pad(Modifier.padding(bottom = 28.dp))
        }
        Box(Modifier.fillMaxSize()) { TopHint(hint) }
    }
}

@Composable
private fun Maze(game: MazeGame, stage: Stage) {
    val model = stage.model
    val step by remember(game) {
        derivedStateOf {
            stage.frame.longValue
            game.at to game.columns
        }
    }
    val spoken = stringResource(R.string.maze_where, step.first / step.second + 1, game.rows, step.first % step.second + 1, step.second)
    BoxWithConstraints(Modifier.aspectRatio(step.second.toFloat() / game.rows)) {
        val cell = maxWidth / step.second
        val pixels = with(LocalDensity.current) { cell.toPx() }
        val star = rememberSprite(R.drawable.arcade_star, cell * 0.6f)
        val cup = rememberSprite(R.drawable.arcade_cup, cell * 0.84f)
        val hero = rememberPet(stage.pet, cell * 0.7f)
        Canvas(
            Modifier.fillMaxSize().clip(RoundedCornerShape(22.dp)).semantics { contentDescription = spoken }.pointerInput(game, pixels) {
                awaitEachGesture {
                    // A tap moves one step that way, and a drag one step for every part of a cell.
                    var from = awaitFirstDown().position
                    model.begin()
                    if (model.phase is Phase.On) game.moveToward(cellAt(from, pixels, game))
                    while (true) {
                        val finger = awaitPointerEvent().changes.firstOrNull { it.pressed } ?: break
                        val way = finger.position - from
                        if (max(abs(way.x), abs(way.y)) > pixels * 0.6f && model.phase is Phase.On) {
                            if (abs(way.x) > abs(way.y)) game.moveBy(if (way.x > 0) 1 else -1, 0)
                            else game.moveBy(0, if (way.y > 0) 1 else -1)
                            from = finger.position
                        }
                        finger.consume()
                    }
                }
            },
        ) {
            stage.frame.longValue
            drawRect(PATH)
            val corner = CornerRadius(pixels * 0.11f)
            for (i in game.walls.indices) {
                val x = i % game.columns * pixels
                val y = i / game.columns * pixels
                when {
                    game.walls[i] -> drawRoundRect(WALL, Offset(x, y), Size(pixels + 1, pixels + 1), corner)
                    game.visited[i] -> drawRect(TRAIL, Offset(x, y), Size(pixels + 1, pixels + 1))
                }
            }
            if (game.showsWay) {
                for (k in 1 until game.way.size - 1) {
                    val i = game.way[k]
                    if (!game.stars[i]) drawCircle(GREEN_DOT, pixels * 0.09f, Offset((i % game.columns + 0.5f) * pixels, (i / game.columns + 0.5f) * pixels))
                }
            }
            for (i in game.stars.indices) {
                if (game.stars[i]) picture(star, (i % game.columns + 0.2f) * pixels, (i / game.columns + 0.2f) * pixels, pixels * 0.6f)
            }
            picture(cup, (game.goal % game.columns + 0.08f) * pixels, (game.goal / game.columns + 0.08f) * pixels, pixels * 0.84f)
            val center = Offset((game.heroColumn + 0.5f) * pixels, (game.heroRow + 0.5f) * pixels)
            drawCircle(HERO_BACK, pixels * 0.48f, center)
            if (hero != null) picture(hero, (game.heroColumn + 0.15f) * pixels, (game.heroRow + 0.13f) * pixels, pixels * 0.7f)
            drawCircle(GREEN_DOT, pixels * 0.48f, center, style = Stroke(pixels * 0.045f, cap = StrokeCap.Round))
            drawRoundRect(WALL, size = size, cornerRadius = CornerRadius(22.dp.toPx()), style = Stroke(12.dp.toPx()))
            sparksInCells(game.sparks, pixels)
        }
    }
}

/** The maze throws its sparks in cells, but they fly in the web's pixels. */
private fun DrawScope.sparksInCells(sparks: Sparks, cell: Float) {
    for (i in 0 until Sparks.MOST) {
        if (sparks.life[i] > 0f) drawCircle(Color(sparks.color[i]), sparks.size[i], Offset(sparks.x[i] * cell, sparks.y[i] * cell), alpha = sparks.alpha(i))
    }
}

private fun cellAt(at: Offset, cell: Float, game: MazeGame): Int {
    val column = (at.x / cell).toInt().coerceIn(0, game.columns - 1)
    val row = (at.y / cell).toInt().coerceIn(0, game.rows - 1)
    return row * game.columns + column
}

private val PATH = Color(0xFF0D1C2A)
private val WALL = Color(0xFF2F6F8C)
private val TRAIL = Color(0xFF1E4A55)
private val HERO_BACK = Color(0xFF0B1422)
private val GREEN_DOT = Color(0xFF54E98A)

package com.littleheroes.feature.map

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.littleheroes.core.data.MapStop
import com.littleheroes.core.data.QuestState
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.KidType
import com.littleheroes.core.pictures.PetPicture
import com.littleheroes.core.pictures.WebPicture

/** The island's own colors. They are part of its picture. */
private object Ink {
    val sea = Color(0xFF0E3850)
    val night = Color(0x80071430)
    val trail = Color(0xFFF6E2B6)
    val trailEdge = Color(0x595B3B1F)
    val walked = Color(0xFF1CA35A)
    val stop = Color(0xFF22384C)
    val doneEdge = Color(0xFF9FF5C0)
    val next = Color(0xFFFFB961)
    val nextInk = Color(0xFF3A2200)
    val shade = Color(0xFF1A2430)
    val buddy = Color(0xFF12233A)
}

private class Trail {
    val path: Path = PathParser().parsePathString(TRAIL).toPath()
    private val measure = PathMeasure().apply { setPath(path, false) }

    fun at(place: Float): Offset = measure.getPosition(measure.length * place)

    fun until(place: Float): Path = Path().also { measure.getSegment(0f, measure.length * place, it, true) }
}

/**
 * The flat island. It fills the room it gets. On a small screen it stays large enough to tap, and scrolls instead,
 * to [lookAt] first. [content] gets the size of one step on the island.
 */
@Composable
internal fun Island(lookAt: Offset?, modifier: Modifier = Modifier, isNight: Boolean = false, content: @Composable BoxScope.(scale: Float) -> Unit) {
    BoxWithConstraints(modifier.clip(RoundedCornerShape(28.dp)).background(if (isNight) Ink.night.compositeOver(Ink.sea) else Ink.sea), contentAlignment = Alignment.Center) {
        val scale = minOf(maxWidth / ISLAND_WIDTH.dp, maxHeight / ISLAND_HEIGHT.dp).coerceIn(SMALLEST, LARGEST)
        val across = rememberScrollState()
        val down = rememberScrollState()
        val density = LocalDensity.current
        LaunchedEffect(lookAt, scale, maxWidth, maxHeight) {
            if (lookAt != null) with(density) {
                across.scrollTo((lookAt.x.dp * scale - maxWidth / 2).roundToPx().coerceAtLeast(0))
                down.scrollTo((lookAt.y.dp * scale - maxHeight / 2).roundToPx().coerceAtLeast(0))
            }
        }
        Box(Modifier.horizontalScroll(across).verticalScroll(down)) {
            Box(Modifier.size(ISLAND_WIDTH.dp * scale, ISLAND_HEIGHT.dp * scale)) {
                WebPicture("file:///android_asset/map/island.svg", null, Modifier.fillMaxSize(), ContentScale.FillBounds)
                if (isNight) Box(Modifier.fillMaxSize().background(Ink.night))
                content(scale)
            }
        }
    }
}

/** The path over the island, green up to [walked]. */
@Composable
private fun TrailPicture(trail: Trail, walked: Float?, modifier: Modifier = Modifier) = Canvas(modifier.fillMaxSize()) {
    scale(size.width / ISLAND_WIDTH, size.height / ISLAND_HEIGHT, Offset.Zero) {
        translate(top = 4f) { drawPath(trail.path, Ink.trailEdge, style = Stroke(20f, cap = StrokeCap.Round)) }
        drawPath(trail.path, Ink.trail, style = Stroke(16f, cap = StrokeCap.Round))
        if (walked != null) drawPath(trail.until(walked), Ink.walked, style = Stroke(16f, cap = StrokeCap.Round))
    }
}

/** The path, for when the way isn't what matters. */
@Composable
internal fun QuietTrail(strength: Float) {
    val trail = remember { Trail() }
    TrailPicture(trail, null, Modifier.graphicsLayer { alpha = strength })
}

/** The island with today's stops. [firstNumber] is the number of the first stop here. */
@Composable
internal fun IslandMap(stops: List<MapStop>, firstNumber: Int, picked: MapStop?, onPick: (MapStop) -> Unit, petPicture: String, modifier: Modifier = Modifier) {
    val trail = remember { Trail() }
    val places = remember(stops.map { it.part }) { placesOnTrail(stops.map { it.part }) }
    val pickedAt = stops.indexOf(picked).takeIf { it >= 0 }?.let { trail.at(places[it]) }
    Island(pickedAt, modifier) { scale ->
        val walked = places.zip(stops).takeWhile { (_, stop) -> stop.isDone }.lastOrNull()?.first
            ?.let { last -> places.getOrNull(places.indexOf(last) + 1) ?: 1f }
        TrailPicture(trail, walked)
        stops.forEachIndexed { i, stop ->
            StopButton(stop, firstNumber + i, stop == picked, trail.at(places[i]), scale) { onPick(stop) }
        }
        if (pickedAt != null) {
            PetPicture(
                "/$petPicture",
                Modifier.at(pickedAt, scale, BUDDY, BUDDY, up = 72.dp).size(BUDDY).clip(CircleShape).background(Ink.buddy)
                    .border(4.dp, Ink.next, CircleShape).padding(8.dp).clearAndSetSemantics {},
            )
        }
    }
}

/** Puts something of this size with its middle at [spot] on the island. */
internal fun Modifier.at(spot: Offset, scale: Float, width: Dp, height: Dp, up: Dp = 0.dp) =
    offset(spot.x.dp * scale - width / 2, (spot.y.dp * scale - height / 2 - up).coerceAtLeast(0.dp))

@Composable
private fun StopButton(stop: MapStop, number: Int, isPicked: Boolean, spot: Offset, scale: Float, onPick: () -> Unit) {
    val quest = stop.quest
    val words = stringResource(
        when {
            stop.isDone -> R.string.map_stop_done
            quest.state == QuestState.TryAgain -> R.string.map_stop_again
            else -> R.string.map_stop
        },
        number, quest.title,
    )
    val room = STOP_ROOM * LocalDensity.current.fontScale.coerceIn(1f, 1.4f)
    val (face, ink, edge) = when {
        stop.isDone -> Triple(Ink.walked, Color.White, if (isPicked) Color.White else Ink.doneEdge)
        isPicked -> Triple(Ink.next, Ink.nextInk, Color.White)
        else -> Triple(Ink.stop, Color(0xFFFFDBA8), Ink.trail)
    }
    Column(
        Modifier.at(spot, scale, room, STOP).width(room),
        Arrangement.spacedBy(4.dp),
        Alignment.CenterHorizontally,
    ) {
        Box(
            Modifier.size(STOP, STOP + 5.dp).background(Ink.shade, CircleShape).padding(bottom = 5.dp)
                .clip(CircleShape).background(face).border(5.dp, edge, CircleShape)
                .selectable(isPicked, role = Role.Button, onClick = onPick).semantics { contentDescription = words },
            contentAlignment = Alignment.Center,
        ) {
            when {
                stop.isDone -> Icon(KidIcons.Check, null, Modifier.size(32.dp), tint = ink)
                quest.state == QuestState.TryAgain -> Icon(KidIcons.TryAgain, null, Modifier.size(32.dp), tint = ink)
                else -> Text(number.toString(), Modifier.clearAndSetSemantics {}, color = ink, style = KidType.title)
            }
        }
        Text(
            quest.title,
            Modifier.clip(RoundedCornerShape(14.dp)).background(MaterialTheme.colorScheme.background).padding(horizontal = 12.dp, vertical = 4.dp)
                .clearAndSetSemantics {},
            style = KidType.card.copy(fontSize = 16.sp, lineHeight = 20.sp), maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
    }
}

private val STOP = 64.dp
private val STOP_ROOM = 180.dp
private val BUDDY = 72.dp
private const val SMALLEST = 0.8f
private const val LARGEST = 1.6f

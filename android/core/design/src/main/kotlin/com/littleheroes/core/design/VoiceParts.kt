package com.littleheroes.core.design

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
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
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

/** "0:07" */
fun voiceLength(seconds: Int): String = "%d:%02d".format(seconds / 60, seconds % 60)

/** The round button that plays a recording, and stops it when it is pressed again. [label] is what TalkBack says. */
@Composable
fun PlayButton(
    label: String,
    isPlaying: Boolean,
    isLoading: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    size: Dp = 48.dp,
    color: Color = MaterialTheme.colorScheme.onTertiary,
    background: Color = MaterialTheme.colorScheme.tertiary,
) = Box(
    modifier.size(size).clip(CircleShape).background(background).clickable(role = Role.Button, onClick = onClick).semantics { contentDescription = label },
    contentAlignment = Alignment.Center,
) {
    if (isLoading) {
        CircularProgressIndicator(Modifier.size(size / 2).clearAndSetSemantics {}, color = color, strokeWidth = 3.dp)
    } else {
        Icon(if (isPlaying) KidIcons.Stop else KidIcons.Play, null, Modifier.size(size / 2), tint = color)
    }
}

/** A recording with its play button and length. The bars fill up while it plays. */
@Composable
fun VoiceBar(seconds: Int, isPlaying: Boolean, isLoading: Boolean, playLabel: String, stopLabel: String, onToggle: () -> Unit, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    val played = remember { Animatable(0f) }
    LaunchedEffect(isPlaying) {
        played.snapTo(0f)
        if (isPlaying) played.animateTo(1f, tween(seconds * 1000, easing = LinearEasing))
    }
    Row(
        modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium).background(colors.surfaceContainerHigh).padding(start = 8.dp, top = 8.dp, end = 14.dp, bottom = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PlayButton(if (isPlaying || isLoading) stopLabel else playLabel, isPlaying, isLoading, onToggle)
        val ink = colors.tertiary
        Canvas(Modifier.weight(1f).height(30.dp)) {
            val step = 7.dp.toPx()
            val count = (size.width / step).toInt()
            repeat(count) { bar ->
                // The same made-up shape for every message: it is only for looks.
                val tall = size.height * (0.2f + 0.8f * abs(sin(bar * 1.7f) * cos(bar * 0.6f)))
                val x = step * (bar + 0.5f)
                val isPast = bar < played.value * count
                drawLine(
                    ink.copy(alpha = if (isPast) 1f else 0.4f), Offset(x, (size.height - tall) / 2), Offset(x, (size.height + tall) / 2),
                    strokeWidth = 4.dp.toPx(), cap = StrokeCap.Round,
                )
            }
        }
        Text(voiceLength(seconds), style = MaterialTheme.typography.bodyMedium)
    }
}

/** The microphone in a ring that fills up while somebody talks. [words] is what TalkBack says. */
@Composable
fun RecordingRing(seconds: Int, max: Int, inside: String, words: String, modifier: Modifier = Modifier, size: Dp = 190.dp) {
    val colors = MaterialTheme.colorScheme
    Box(modifier.size(size).clearAndSetSemantics { contentDescription = words }, contentAlignment = Alignment.Center) {
        Canvas(Modifier.fillMaxSize()) {
            val line = 16.dp.toPx()
            val area = Size(this.size.width - line, this.size.height - line)
            val corner = Offset(line / 2, line / 2)
            drawArc(colors.surfaceContainerHighest, 0f, 360f, false, corner, area, style = Stroke(line))
            drawArc(colors.secondary, -90f, 360f * seconds / max, false, corner, area, style = Stroke(line))
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(KidIcons.Microphone, null, Modifier.size(size / 4), tint = colors.secondary)
            Text(inside, style = MaterialTheme.typography.headlineMedium, color = colors.secondary)
        }
    }
}

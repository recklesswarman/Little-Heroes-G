package com.littleheroes.feature.learning.read

import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.KidQuietButton
import com.littleheroes.core.pictures.kidText
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.core.voice.Ears
import com.littleheroes.core.voice.TabletEars
import com.littleheroes.feature.learning.Panel
import com.littleheroes.feature.learning.R
import com.littleheroes.feature.learning.answerBack
import com.littleheroes.feature.learning.read.ReadingTry.Step
import com.littleheroes.feature.learning.rest
import com.littleheroes.feature.learning.wrongBack
import kotlinx.coroutines.delay

/** Null: the tablet's own. Tests give their own ears. */
internal val LocalEars = staticCompositionLocalOf<Ears?> { null }

@Composable
internal fun rememberReadingTry(key: Any, sentence: String, isDone: Boolean, onMiss: () -> Unit, onGood: () -> Unit): ReadingTry {
    val context = LocalContext.current.applicationContext
    val ears = LocalEars.current ?: remember(context) { TabletEars(context) }
    val reading = remember(key, ears) { ReadingTry(sentence, ears, isDone, onMiss, onGood) }
    DisposableEffect(reading) { onDispose { reading.leave() } }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { reading.leave() }
    return reading
}

/** What the pet says about it. */
@Composable
internal fun ReadingTry.says(): String = when (step) {
    Step.Listening -> stringResource(R.string.read_say_listening)
    Step.MayI -> stringResource(R.string.read_say_may_i)
    Step.MicrophoneOff -> stringResource(R.string.read_say_off)
    Step.Tapping -> stringResource(if (cantListen) R.string.read_say_cant else R.string.read_say_tapping)
    Step.Good -> stringResource(R.string.read_say_good)
    Step.Ready -> when {
        heardNothing -> stringResource(R.string.read_say_nothing)
        missed.size == 1 -> stringResource(R.string.read_say_one, missed.single().trim { !it.isLetterOrDigit() })
        missed.isNotEmpty() -> stringResource(R.string.read_say_more)
        else -> stringResource(R.string.read_say_ready)
    }
}

/** As long as on the web: RECORD_SECONDS in src/views/readAlongPanel.js. */
private val LearningLevel.seconds get() = when (this) {
    LearningLevel.Easy -> 6
    LearningLevel.Medium -> 8
    LearningLevel.Hard -> 10
}

@Composable
internal fun ColumnScope.ReadOutLoud(reading: ReadingTry, level: LearningLevel, pet: String, onNext: () -> Unit) {
    val voice = LocalReadAloud.current
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission(), reading::microphoneAnswered)
    val askForMicrophone = { ask.launch(Manifest.permission.RECORD_AUDIO) }
    if (reading.step == Step.Listening) {
        LaunchedEffect(reading) {
            delay(level.seconds * 1_000L)
            reading.done()
        }
    }
    when (reading.step) {
        Step.MayI -> Question(
            R.drawable.learning_ic_mic, MaterialTheme.colorScheme.primary, stringResource(R.string.read_may_i, pet), stringResource(R.string.read_may_i_text, pet),
        ) {
            KidButton(stringResource(R.string.read_turn_on), askForMicrophone)
            KidQuietButton(stringResource(R.string.read_tap_instead), { reading.tapInstead() }, icon = R.drawable.learning_ic_tap)
        }
        Step.MicrophoneOff -> Question(
            R.drawable.learning_ic_mic_off, MaterialTheme.colorScheme.secondary, stringResource(R.string.read_off), stringResource(R.string.read_off_text),
        ) {
            KidButton(stringResource(R.string.read_tap_instead), { reading.tapInstead() })
            KidQuietButton(stringResource(R.string.learning_try_again), askForMicrophone, icon = R.drawable.learning_ic_again)
        }
        else -> {
            val isPhone = isPhoneWindow()
            val gap = if (isPhone) 8.dp else 14.dp
            Panel(Modifier.rest(this), Arrangement.spacedBy(if (isPhone) 16.dp else 30.dp, Alignment.CenterVertically)) {
                Text(stringResource(R.string.read_this, pet), Modifier.semantics { heading() }, color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidTitle(if (isPhone) 19.sp else 24.sp), textAlign = TextAlign.Center)
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(gap, Alignment.CenterHorizontally), verticalArrangement = Arrangement.spacedBy(gap),
                ) {
                    reading.words.forEachIndexed { i, word ->
                        Word(word, reading.marks[i]) {
                            if (reading.step == Step.Tapping) reading.tapped(i)
                            else if (reading.step == Step.Ready) voice.speak(word.trim { !it.isLetterOrDigit() })
                        }
                    }
                }
                if (reading.step == Step.Listening) Listening()
            }
            Buttons(reading, pet, onRead = { voice.stop(); reading.read() }, onHear = { voice.speak(reading.sentence) }, onNext)
        }
    }
}

@Composable
private fun Word(word: String, mark: Mark, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val spoken = when (mark) {
        Mark.None -> null
        Mark.Heard -> stringResource(R.string.read_word_heard)
        Mark.Missed -> stringResource(R.string.read_word_missed)
    }
    val dash = Modifier.drawBehind {
        val edge = 3.dp.toPx()
        drawRoundRect(
            colors.secondary, Offset(edge / 2, edge / 2), Size(size.width - edge, size.height - edge), CornerRadius(24.dp.toPx()),
            style = Stroke(edge, pathEffect = PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 5.dp.toPx()))),
        )
    }
    val isPhone = isPhoneWindow()
    Surface(
        onClick, Modifier.semantics { if (spoken != null) stateDescription = spoken }, shape = RoundedCornerShape(24.dp),
        color = when (mark) { Mark.None -> answerBack; Mark.Heard -> colors.primary; Mark.Missed -> wrongBack },
        contentColor = when (mark) { Mark.None -> Color.White; Mark.Heard -> colors.onPrimary; Mark.Missed -> colors.secondary },
    ) {
        Row(
            Modifier.then(if (mark == Mark.Missed) dash else Modifier).heightIn(min = if (isPhone) 56.dp else 84.dp).padding(horizontal = if (isPhone) 14.dp else 24.dp),
            Arrangement.spacedBy(10.dp), Alignment.CenterVertically,
        ) {
            Text(word, style = kidTitle(if (isPhone) 28.sp else 40.sp))
            if (mark == Mark.Heard) Icon(KidIcons.Check, null, Modifier.size(26.dp))
            if (mark == Mark.Missed) Icon(KidIcons.Speaker, null, Modifier.size(28.dp))
        }
    }
}

@Composable
private fun Listening() {
    val blue = MaterialTheme.colorScheme.tertiary
    Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.border(12.dp, blue.copy(alpha = 0.22f), CircleShape).padding(12.dp).size(64.dp).background(blue, CircleShape), Alignment.Center) {
            Icon(painterResource(R.drawable.learning_ic_mic), null, Modifier.size(34.dp), tint = Color(0xFF0B2338))
        }
        Text(stringResource(R.string.read_listening), color = blue, style = kidTitle(22.sp))
    }
}

@Composable
private fun Buttons(reading: ReadingTry, pet: String, onRead: () -> Unit, onHear: () -> Unit, onNext: () -> Unit) {
    when (reading.step) {
        Step.Listening -> Surface(
            reading::done, Modifier.fillMaxWidth(), shape = RoundedCornerShape(24.dp),
            color = MaterialTheme.colorScheme.secondary, contentColor = MaterialTheme.colorScheme.onSecondary,
        ) {
            Row(Modifier.heightIn(min = if (isPhoneWindow()) 64.dp else 84.dp), Arrangement.spacedBy(9.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
                Icon(KidIcons.Check, null, Modifier.size(30.dp))
                Text(stringResource(R.string.read_done), style = kidTitle(if (isPhoneWindow()) 22.sp else 27.sp))
            }
        }
        Step.Good -> KidButton(stringResource(R.string.read_next), onNext)
        else -> Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
            KidQuietButton(stringResource(R.string.read_hear, pet), onHear, Modifier.weight(1f))
            if (reading.step == Step.Tapping) KidQuietButton(stringResource(R.string.read_start_over), reading::startOver, Modifier.weight(1f))
            else KidButton(stringResource(if (reading.hasTried) R.string.read_again else R.string.read_it), onRead, Modifier.weight(1.4f))
        }
    }
}

@Composable
private fun ColumnScope.Question(icon: Int, color: Color, title: String, text: String, buttons: @Composable ColumnScope.() -> Unit) {
    val isPhone = isPhoneWindow()
    Panel(Modifier.rest(this), Arrangement.spacedBy(if (isPhone) 12.dp else 20.dp, Alignment.CenterVertically), 34.dp) {
        Box(Modifier.size(if (isPhone) 72.dp else 116.dp).background(color, CircleShape), Alignment.Center) {
            Icon(painterResource(icon), null, Modifier.size(if (isPhone) 38.dp else 60.dp), tint = Color(0xFF10202C))
        }
        Text(title, Modifier.semantics { heading() }, style = kidTitle(if (isPhone) 24.sp else 34.sp), textAlign = TextAlign.Center)
        Text(text, Modifier.widthIn(max = 540.dp), style = kidText(if (isPhone) 18.sp else 21.sp), textAlign = TextAlign.Center)
        Column(Modifier.widthIn(max = 460.dp), Arrangement.spacedBy(14.dp), content = buttons)
    }
}

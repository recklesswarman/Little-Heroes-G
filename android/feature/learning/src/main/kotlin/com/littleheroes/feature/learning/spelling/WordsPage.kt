package com.littleheroes.feature.learning.spelling

import android.text.format.DateFormat
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLocale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.littleheroes.core.contract.SpellingGame
import com.littleheroes.core.data.SpellingWeek
import com.littleheroes.core.data.SpellingWord
import com.littleheroes.core.data.WordState
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.ReadAloud
import com.littleheroes.core.kid.KidPage
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.pictures.KidBar
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.KidQuietButton
import com.littleheroes.core.pictures.kidText
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.feature.learning.Panel
import com.littleheroes.feature.learning.R
import com.littleheroes.feature.learning.Waiting
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** With the parent's hint after it, which tells "their" from "there". */
internal fun ReadAloud.say(word: SpellingWord, slowly: Boolean = false) = when {
    slowly -> speakSlowly(word.text)
    word.hint.isEmpty() -> speak(word.text)
    else -> speak("${word.text}. ${word.hint}")
}

/** Boards 355, 356, 377 and 378: the words of a week, and the games to play with them. */
@Composable
internal fun WordsPage(scope: KidScope, model: SpellingHomeViewModel, isOld: Boolean, onPlay: (SpellingGame) -> Unit, onPast: () -> Unit) {
    val home by model.home.collectAsStateWithLifecycle()
    val week = home?.week
    val title = if (isOld && week != null) stringResource(R.string.learning_spelling_words_from, day(week.startedAt)) else stringResource(R.string.learning_spelling_title)
    KidPage(scope, title, Modifier.safeDrawingPadding()) {
        val now = home ?: return@KidPage Waiting(stringResource(R.string.learning_loading))
        val hasPast = !isOld && now.spelling.settings.pastWeeks && now.spelling.past.isNotEmpty()
        if (week == null || week.words.isEmpty()) {
            Frame(scope, stringResource(R.string.learning_spelling_say_none), Modifier.weight(1f)) { room ->
                Nothing(R.string.learning_spelling_none, R.string.learning_spelling_none_text, room) {
                    if (hasPast) KidButton(stringResource(R.string.learning_spelling_review), onPast, Modifier.widthIn(max = 460.dp))
                    KidQuietButton(stringResource(R.string.learning_spelling_other_game), scope.nav::back, Modifier.widthIn(max = 460.dp))
                }
            }
            return@KidPage
        }
        Frame(scope, stringResource(if (isOld) R.string.learning_spelling_say_old else R.string.learning_spelling_say_pick, scope.kid.name), Modifier.weight(1f)) { room ->
            Words(week, isOld, room)
            val isLarge = LocalDensity.current.fontScale > 1.2f
            val across = if (room.isTall) (if (isLarge && room.isPhone) 1 else 2) else if (isLarge && !room.isPhone) 2 else 3
            now.games.chunked(across).forEach { row ->
                Row(Modifier.fillsPage().fillMaxWidth().height(IntrinsicSize.Min), Arrangement.spacedBy(room.gap)) {
                    row.forEach { GameCard(it, room, Modifier.weight(1f).fillMaxHeight()) { onPlay(it) } }
                    // A game that is off leaves its place empty.
                    repeat(across - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
            if (hasPast) KidQuietButton(stringResource(R.string.learning_spelling_review), onPast, icon = R.drawable.learning_ic_past)
        }
    }
}

@Composable
private fun Words(week: SpellingWeek, isOld: Boolean, room: Room) {
    val colors = MaterialTheme.colorScheme
    val voice = LocalReadAloud.current
    val known = stringResource(R.string.learning_spelling_known)
    Column(
        Modifier.fillMaxWidth().background(colors.surfaceContainer, RoundedCornerShape(28.dp)).padding(if (room.isPhone) 14.dp else 20.dp),
        Arrangement.spacedBy(if (room.isPhone) 8.dp else 12.dp),
    ) {
        FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Arrangement.spacedBy(2.dp), Alignment.CenterVertically) {
            if (!isOld) Text(stringResource(R.string.learning_spelling_this_week), Modifier.semantics { heading() }, style = kidTitle(if (room.isPhone) 18.sp else 21.sp))
            Text(stringResource(R.string.learning_spelling_know, week.known, week.words.size), color = colors.primary, style = kidText(if (room.isPhone) 16.sp else 18.sp))
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            week.words.forEach { word ->
                val isKnown = word.state == WordState.Knows
                val hear = stringResource(R.string.learning_spelling_hear_word, word.text)
                Surface(
                    { voice.say(word) },
                    Modifier.semantics {
                        contentDescription = hear
                        if (isKnown) stateDescription = known
                    },
                    shape = CircleShape, color = if (isKnown) Color(0xFF17402A) else colors.surfaceContainerHighest, contentColor = if (isKnown) Color(0xFF9CF5BC) else Color.White,
                ) {
                    Row(Modifier.heightIn(min = 48.dp).padding(horizontal = if (room.isPhone) 14.dp else 18.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                        if (isKnown) Icon(KidIcons.Check, null, Modifier.size(18.dp))
                        WholeWord(word.text, if (room.isPhone) 18 else 21, room.width - 90.dp)
                    }
                }
            }
        }
    }
}

/** On one line, in smaller letters when the word is long. A word is never cut or broken. */
@Composable
internal fun WholeWord(word: String, size: Int, width: Dp, modifier: Modifier = Modifier, spacing: Float = 0f) {
    // Wide letters take about seven tenths of their size.
    val room = with(LocalDensity.current) { width.toSp().value } / (word.length * (0.7f + spacing))
    val fits = minOf(size.toFloat(), room).coerceAtLeast(10f)
    Text(word, modifier, style = kidTitle(fits.sp).copy(letterSpacing = (fits * spacing).sp), maxLines = 1, softWrap = false)
}

@Composable
private fun GameCard(game: SpellingGame, room: Room, modifier: Modifier, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(onClick, modifier, shape = RoundedCornerShape(28.dp), color = if (game == SpellingGame.Test) Color(0xFF3B2D1A) else colors.surfaceContainer, contentColor = Color.White) {
        val name = @Composable { align: TextAlign ->
            Text(stringResource(game.words), style = kidTitle(if (room.isPhone) 16.sp else 21.sp), textAlign = align)
            Text(stringResource(game.does), color = colors.onSurfaceVariant, style = kidText(if (room.isPhone) 14.sp else 17.sp), textAlign = align)
        }
        Column(
            Modifier.heightIn(min = if (room.isPhone) 104.dp else 140.dp).padding(horizontal = if (room.isPhone) 6.dp else 12.dp, vertical = if (room.isPhone) 8.dp else 14.dp),
            Arrangement.Center, Alignment.CenterHorizontally,
        ) {
            GameIcon(game, if (room.isPhone) 38.dp else 54.dp)
            Spacer(Modifier.size(if (room.isPhone) 6.dp else 10.dp))
            name(TextAlign.Center)
        }
    }
}

@Composable
private fun GameIcon(game: SpellingGame, size: Dp) = Round(game.color, size) { modifier ->
    val drawing = game.icon
    if (drawing != null) Icon(painterResource(drawing), null, modifier)
    else Icon(if (game == SpellingGame.Hear) KidIcons.Speaker else KidIcons.Check, null, modifier)
}

@Composable
private fun Round(color: Color, size: Dp, icon: @Composable (Modifier) -> Unit) = Surface(shape = CircleShape, color = color, contentColor = Color(0xFF10202C)) {
    Box(Modifier.size(size), Alignment.Center) { icon(Modifier.size(size * 0.5f)) }
}

/** Boards 377 and 378. */
@Composable
internal fun Nothing(title: Int, text: Int, room: Room, ways: @Composable ColumnScope.() -> Unit) {
    Panel(Modifier.fillsPage().fillMaxWidth(), Arrangement.spacedBy(if (room.isPhone) 10.dp else 18.dp, Alignment.CenterVertically)) {
        if (!room.isLow) Round(Color(0xFFFFB95F), if (room.isPhone) 72.dp else 110.dp) { Icon(painterResource(R.drawable.learning_ic_test), null, it) }
        Text(stringResource(title), Modifier.semantics { heading() }, style = kidTitle(if (room.isPhone) 24.sp else 32.sp), textAlign = TextAlign.Center)
        Text(stringResource(text), Modifier.widthIn(max = 480.dp), style = kidText(if (room.isPhone) 17.sp else 20.sp), textAlign = TextAlign.Center)
        ways()
    }
}

/** Boards 375 and 376. */
@Composable
internal fun PastWeeksPage(scope: KidScope, model: SpellingHomeViewModel, onOpen: (SpellingWeek) -> Unit) {
    val home by model.home.collectAsStateWithLifecycle()
    KidPage(scope, stringResource(R.string.learning_spelling_past), Modifier.safeDrawingPadding()) {
        val past = home?.spelling?.past ?: return@KidPage Waiting(stringResource(R.string.learning_loading))
        Frame(scope, stringResource(if (past.isEmpty()) R.string.learning_spelling_say_none else R.string.learning_spelling_say_old), Modifier.weight(1f)) { room ->
            if (past.isEmpty()) Nothing(R.string.learning_spelling_none_past, R.string.learning_spelling_none_past_text, room) {}
            past.forEach { week -> WeekCard(week, room) { onOpen(week) } }
        }
    }
}

@Composable
private fun WeekCard(week: SpellingWeek, room: Room, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val isLarge = LocalDensity.current.fontScale > 1.2f
    Surface(onClick, Modifier.fillMaxWidth(), shape = RoundedCornerShape(28.dp), color = colors.surfaceContainer, contentColor = Color.White) {
        Row(Modifier.padding(if (room.isPhone) 14.dp else 22.dp), Arrangement.spacedBy(if (room.isPhone) 12.dp else 20.dp), Alignment.CenterVertically) {
            if (!(room.isPhone && isLarge)) Round(Color(0xFFA0D2FF), if (room.isPhone) 44.dp else 62.dp) { Icon(painterResource(R.drawable.learning_ic_past), null, it) }
            Column(Modifier.weight(1f), Arrangement.spacedBy(6.dp)) {
                Text(day(week.startedAt), style = kidTitle(if (room.isPhone) 19.sp else 23.sp))
                Text(
                    week.words.joinToString { it.text }, color = colors.onSurfaceVariant, style = kidText(if (room.isPhone) 15.sp else 18.sp), maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                KidBar(week.known.toFloat() / week.words.size.coerceAtLeast(1), colors.primary, 12.dp)
            }
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Text(stringResource(R.string.learning_spelling_past_know), color = Color(0xFF9CF5BC), style = kidText(if (room.isPhone) 14.sp else 17.sp))
                Text(stringResource(R.string.learning_spelling_past_of, week.known, week.words.size), color = Color(0xFF9CF5BC), style = kidTitle(if (room.isPhone) 17.sp else 21.sp))
            }
            Icon(painterResource(R.drawable.learning_ic_next), null, Modifier.size(26.dp))
        }
    }
}

/** "December 14". */
@Composable
internal fun day(at: Instant): String {
    val locale = LocalLocale.current.platformLocale
    return DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, "MMMMd"), locale).format(at.atZone(ZoneId.systemDefault()))
}

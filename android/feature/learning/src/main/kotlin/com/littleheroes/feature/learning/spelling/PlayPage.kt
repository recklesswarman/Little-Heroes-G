package com.littleheroes.feature.learning.spelling

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.min
import androidx.compose.ui.unit.sp
import com.littleheroes.core.contract.SpellingGame
import com.littleheroes.core.data.SpellingWord
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.kid.KidPage
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.KidQuietButton
import com.littleheroes.core.pictures.kidText
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.feature.learning.Earnings
import com.littleheroes.feature.learning.NotPaid
import com.littleheroes.feature.learning.Panel
import com.littleheroes.feature.learning.R
import com.littleheroes.feature.learning.Stars
import com.littleheroes.feature.learning.Steps
import com.littleheroes.feature.learning.Waiting
import com.littleheroes.feature.learning.answerBack
import com.littleheroes.feature.learning.wrongBack

/** Boards 357 to 374: one round of a game, or the practice test, and its end. */
@Composable
internal fun PlayPage(scope: KidScope, model: SpellingViewModel) {
    val state = model.state
    val game = model.game
    val voice = LocalReadAloud.current
    if (state is SpellingState.Playing) {
        // Said when it comes up, and again when it is covered.
        LaunchedEffect(game, state.asking.at, state.asking.isLooking) { voice.say(state.asking.word) }
    }
    val title = if (state is SpellingState.Done && game != SpellingGame.Test) R.string.learning_spelling_title else game.words
    KidPage(
        scope, stringResource(title), Modifier.safeDrawingPadding(),
        actions = {
            // A practice test has all the words, too many for dots.
            if (state is SpellingState.Playing) if (game == SpellingGame.Test) Count(state.asking) else Steps(state.asking.at, state.asking.total, state.asking.isRight)
        },
    ) {
        when (state) {
            SpellingState.Loading -> Waiting(stringResource(R.string.learning_loading))
            SpellingState.Paying -> Waiting(stringResource(R.string.learning_paying))
            SpellingState.NotPaid -> NotPaid(stringResource(R.string.learning_spelling_pick_another), model::pay, scope.nav::back)
            SpellingState.NoWords -> Frame(scope, stringResource(R.string.learning_spelling_say_none), Modifier.weight(1f)) { room ->
                Nothing(R.string.learning_spelling_none, R.string.learning_spelling_none_text, room) {
                    KidQuietButton(stringResource(R.string.learning_spelling_pick_another), scope.nav::back, Modifier.widthIn(max = 460.dp))
                }
            }
            is SpellingState.Playing -> Frame(scope, petSays(game, state.asking), Modifier.weight(1f)) { room ->
                val asking = state.asking
                when {
                    asking.isLooking -> Look(asking, room, model)
                    game == SpellingGame.Missing -> Missing(asking, room, model)
                    game == SpellingGame.Pick -> Pick(asking, room, model)
                    game == SpellingGame.Mix -> Mixed(asking, room, model)
                    else -> Typing(asking, room, model)
                }
            }
            is SpellingState.Done -> Frame(scope, stringResource(cheers.getValue(state.round.stars), scope.kid.name), Modifier.weight(1f)) { room ->
                Finished(state, room, isTest = game == SpellingGame.Test, model, scope.nav::back)
            }
        }
    }
}

@Composable
private fun Count(asking: Asking) {
    val spoken = stringResource(R.string.learning_question_spoken, asking.at + 1, asking.total)
    Text(
        stringResource(R.string.learning_step, asking.at + 1, asking.total), Modifier.clearAndSetSemantics { contentDescription = spoken },
        color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(18.sp), maxLines = 1,
    )
}

private val cheers = mapOf(1 to R.string.learning_spelling_cheer_1, 2 to R.string.learning_spelling_cheer_2, 3 to R.string.learning_spelling_cheer_3)
private val yes = listOf(R.string.learning_spelling_yes_1, R.string.learning_spelling_yes_2, R.string.learning_spelling_yes_3)

@Composable
private fun petSays(game: SpellingGame, asking: Asking): String = stringResource(
    when {
        asking.isRight && asking.misses > 0 -> R.string.learning_yes_after
        asking.isRight -> yes[asking.at % yes.size]
        game == SpellingGame.Test -> R.string.learning_spelling_say_test
        asking.wrong.isNotEmpty() -> if (game == SpellingGame.Missing) R.string.learning_spelling_say_not_letter else R.string.learning_spelling_say_not_word
        asking.misses >= 2 -> R.string.learning_spelling_say_tricky
        asking.misses > 0 && asking.rightLetters == 0 -> R.string.learning_spelling_say_again
        asking.misses > 0 -> R.string.learning_spelling_say_close
        asking.isBack -> R.string.learning_spelling_say_back
        asking.isLooking -> R.string.learning_spelling_say_look
        else -> when (game) {
            SpellingGame.Missing -> R.string.learning_spelling_say_missing
            SpellingGame.Mix -> R.string.learning_spelling_say_mix
            SpellingGame.Pick -> R.string.learning_spelling_say_which
            SpellingGame.Cover -> R.string.learning_spelling_say_covered
            SpellingGame.Hear, SpellingGame.Test -> R.string.learning_spelling_say_hear
        }
    },
)

/** The part with the word: how to hear it, and what is there of it. */
@Composable
private fun WordPanel(word: SpellingWord, room: Room, heading: (@Composable () -> Unit)? = null, content: (@Composable () -> Unit)? = null) {
    val isLarge = LocalDensity.current.fontScale > 1.2f
    if (room.isLow) {
        Panel(Modifier.fillsPage().fillMaxWidth(), Arrangement.Center) {
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
                HearIt(word, room)
                Box(Modifier.weight(1f), Alignment.Center) { (content ?: heading)?.invoke() }
            }
        }
        return
    }
    Panel(Modifier.fillsPage().fillMaxWidth(), Arrangement.spacedBy(if (room.isPhone || room.isSnug || isLarge) 12.dp else 20.dp, Alignment.CenterVertically), if (room.isSnug) 14.dp else 26.dp) {
        heading?.invoke()
        HearIt(word, room)
        content?.invoke()
    }
}

@Composable
private fun HearIt(word: SpellingWord, room: Room) {
    val voice = LocalReadAloud.current
    val height = if (room.isLow) 48.dp else if (room.isPhone || room.isSnug) 54.dp else 68.dp
    val text = if (room.isLow) 16.sp else if (room.isPhone) 19.sp else 23.sp
    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Surface({ voice.say(word) }, shape = RoundedCornerShape(20.dp), color = Color(0xFFA0D2FF), contentColor = Color(0xFF0B2A44)) {
            Row(Modifier.heightIn(min = height).padding(horizontal = if (room.isLow) 12.dp else 24.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                Icon(KidIcons.Speaker, null, Modifier.size(24.dp))
                Text(stringResource(R.string.learning_hear), style = kidTitle(text))
            }
        }
        Surface({ voice.say(word, slowly = true) }, shape = RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.surfaceContainerHighest) {
            Box(Modifier.heightIn(min = height).padding(horizontal = if (room.isLow) 12.dp else 20.dp), Alignment.Center) { Text(stringResource(R.string.learning_spelling_slowly), style = kidTitle(text)) }
        }
    }
}

private enum class TileLook { Plain, Right, Wrong, Next, Empty }

/** One letter of the word, or its place. [mark] is an apostrophe or hyphen that stands before it. */
private class Tile(val letter: String, val look: TileLook, val mark: String = "", val spoken: String? = null, val onClick: (() -> Unit)? = null)

/** [spoken] tells TalkBack all letters at once. Without it each tile speaks for itself. */
@Composable
private fun Tiles(tiles: List<Tile>, room: Room, spoken: String?) {
    val isPhone = room.isPhone
    val inside = room.width - if (room.isLow) 250.dp else if (isPhone) 34.dp else 60.dp
    val gap = if (isPhone) 5.dp else 8.dp
    val marks = tiles.count { it.mark.isNotEmpty() }
    val (across, size) = squares(inside - 16.dp * marks, tiles.size, if (isPhone) 30.dp else 44.dp, if (room.isLow) 46.dp else if (isPhone || room.isSnug) 54.dp else 80.dp, gap)
    val whole = if (spoken == null) Modifier else Modifier.clearAndSetSemantics {
        contentDescription = spoken
        liveRegion = LiveRegionMode.Polite
    }
    Column(whole, Arrangement.spacedBy(gap), Alignment.CenterHorizontally) {
        tiles.chunked(across).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(gap), verticalAlignment = Alignment.CenterVertically) {
                row.forEach { tile ->
                    if (tile.mark.isNotEmpty()) Text(tile.mark, Modifier.width(11.dp).clearAndSetSemantics {}, style = kidTitle(26.sp), textAlign = TextAlign.Center, softWrap = false)
                    OneTile(tile, size)
                }
            }
        }
    }
}

@Composable
private fun OneTile(tile: Tile, size: Dp) {
    val colors = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(min(size / 4, 18.dp))
    val (back, ink, edge) = when (tile.look) {
        TileLook.Plain -> Triple(answerBack, Color.White, Color.Transparent)
        TileLook.Right -> Triple(colors.primary, colors.onPrimary, Color.Transparent)
        TileLook.Wrong -> Triple(wrongBack, colors.secondary, colors.secondary)
        TileLook.Next, TileLook.Empty -> Triple(Color(0xFF0F1C28), Color.White, if (tile.look == TileLook.Next) Color(0xFFA0D2FF) else Color(0xFF3B4854))
    }
    // The letter grows with its tile, not with the text size of the device: it is big already.
    val text = with(LocalDensity.current) { (size * 0.58f).toSp() }
    val box = Modifier.size(size, size * 1.15f).let { if (tile.spoken == null) it else it.semantics { contentDescription = tile.spoken } }
    val letter = @Composable { Box(contentAlignment = Alignment.Center) { Text(tile.letter, style = kidTitle(text), maxLines = 1, softWrap = false) } }
    if (tile.onClick == null) Surface(box, shape, back, ink, border = BorderStroke(3.dp, edge), content = letter)
    else Surface(tile.onClick, box, shape = shape, color = back, contentColor = ink, border = BorderStroke(3.dp, edge), content = letter)
}

/** What was typed, with an open place behind it. How long the word is stays a secret. */
@Composable
private fun Typed(asking: Asking, room: Room) {
    val letters = lettersOf(asking.word.text)
    val tiles = asking.typed.mapIndexed { i, key ->
        val own = letters.getOrNull(i)
        val isWrong = asking.rightLetters?.let { i >= it } == true
        val look = if (asking.isRight || (asking.rightLetters != null && !isWrong)) TileLook.Right else if (isWrong) TileLook.Wrong else TileLook.Plain
        Tile(if (own?.key == key) own.text else key, look, own?.markBefore.orEmpty())
    }
    val open = if (asking.isRight || asking.rightLetters != null || asking.isFull) emptyList() else listOf(Tile("", TileLook.Next))
    Tiles(tiles + open, room, spokenLetters(tiles, asking.rightLetters))
}

@Composable
private fun spokenLetters(tiles: List<Tile>, right: Int?): String {
    val letters = tiles.joinToString { it.letter }
    return if (tiles.isEmpty()) stringResource(R.string.learning_spelling_nothing_yet)
    else if (right == null) stringResource(R.string.learning_spelling_letters, letters)
    else stringResource(R.string.learning_spelling_letters_right, letters, right)
}

@Composable
private fun BigWord(word: String, room: Room, size: Int) = WholeWord(word, size, room.width - if (room.isLow) 260.dp else 60.dp, Modifier.semantics { heading() }, spacing = 0.04f)

@Composable
private fun Typing(asking: Asking, room: Room, model: SpellingViewModel) {
    val isTest = model.game == SpellingGame.Test
    WordPanel(asking.word, room) {
        Column(verticalArrangement = Arrangement.spacedBy(if (room.isLow) 4.dp else 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            if (asking.showsWord) BigWord(asking.word.text, room, if (room.isLow) 24 else if (room.isPhone || room.isSnug) 34 else 46)
            Typed(asking, room)
        }
    }
    val canCheck = asking.typed.isNotEmpty() && asking.rightLetters == null && !asking.isRight
    val check = @Composable { modifier: Modifier ->
        KidButton(stringResource(if (isTest) R.string.learning_spelling_next else R.string.learning_spelling_check), model::check, modifier.alpha(if (canCheck) 1f else 0.5f), enabled = canCheck)
    }
    val again = @Composable { modifier: Modifier ->
        if (model.game == SpellingGame.Cover) KidQuietButton(stringResource(R.string.learning_spelling_look_again), model::lookAgain, modifier, enabled = !asking.isRight)
    }
    if (room.isLow) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.Bottom) {
            Keyboard(model.extraKeys, 44.dp, 5.dp, model, Modifier.weight(1f))
            Column(Modifier.width(118.dp), Arrangement.spacedBy(8.dp)) {
                again(Modifier)
                check(Modifier)
            }
        }
        return
    }
    Keyboard(model.extraKeys, if (room.isPhone || room.isSnug) 50.dp else if (room.isTall) 74.dp else 54.dp, if (room.isPhone) 5.dp else if (room.isSnug) 7.dp else 10.dp, model, Modifier.fillMaxWidth())
    if (model.game == SpellingGame.Cover) {
        Row(horizontalArrangement = Arrangement.spacedBy(room.gap)) {
            again(Modifier.weight(1f))
            check(Modifier.weight(1f))
        }
    } else {
        check(Modifier)
    }
}

private val rows = ('a'..'z').map { it.toString() }.chunked(9)

/** The letters in the order of the alphabet, and the key to delete at the end. */
@Composable
private fun Keyboard(extra: List<String>, height: Dp, gap: Dp, model: SpellingViewModel, modifier: Modifier) {
    Column(modifier, Arrangement.spacedBy(gap)) {
        (rows + extra.chunked(9)).forEachIndexed { i, row ->
            Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                row.forEach { key -> Key(answerBack, height, Modifier.weight(1f), { model.type(key) }) { Letter(key, height) } }
                if (i == rows.lastIndex) {
                    val delete = stringResource(R.string.learning_spelling_delete)
                    Key(Color(0xFF4A3010), height, Modifier.weight(1f).semantics { contentDescription = delete }, model::delete) {
                        Icon(painterResource(R.drawable.learning_ic_delete), null, Modifier.size(24.dp), tint = MaterialTheme.colorScheme.secondary)
                    }
                } else {
                    repeat(9 - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

@Composable
private fun Letter(key: String, height: Dp) = Text(key, style = kidTitle(with(LocalDensity.current) { min(height * 0.46f, 30.dp).toSp() }), maxLines = 1, softWrap = false)

@Composable
private fun Key(back: Color, height: Dp, modifier: Modifier, onClick: () -> Unit, content: @Composable () -> Unit) =
    Surface(onClick, modifier.height(height), shape = RoundedCornerShape(if (height < 52.dp) 12.dp else 18.dp), color = back, contentColor = Color.White) {
        Box(contentAlignment = Alignment.Center) { content() }
    }

/** Boards 365 and 366. */
@Composable
private fun Look(asking: Asking, room: Room, model: SpellingViewModel) {
    Panel(Modifier.fillsPage().fillMaxWidth(), Arrangement.spacedBy(if (room.isPhone) 14.dp else 24.dp, Alignment.CenterVertically)) {
        WholeWord(asking.word.text, if (room.isPhone) 52 else 84, room.width - 60.dp, Modifier.semantics { heading() }, spacing = 0.04f)
        HearIt(asking.word, room)
    }
    KidButton(stringResource(R.string.learning_spelling_cover_it), model::cover)
}

/** Boards 361 and 362. */
@Composable
private fun Missing(asking: Asking, room: Room, model: SpellingViewModel) {
    val gap = stringResource(R.string.learning_spelling_gap)
    WordPanel(asking.word, room) {
        val letters = lettersOf(asking.word.text)
        val tiles = letters.mapIndexed { i, letter ->
            when {
                i != asking.missingAt -> Tile(letter.text, if (asking.isRight) TileLook.Right else TileLook.Plain, letter.markBefore)
                asking.isRight -> Tile(letter.text, TileLook.Right, letter.markBefore)
                else -> Tile("", TileLook.Next, letter.markBefore)
            }
        }
        Tiles(tiles, room, tiles.joinToString { it.letter.ifEmpty { gap } })
    }
    Row(horizontalArrangement = Arrangement.spacedBy(room.gap)) {
        asking.answers.forEach { Answer(it, asking, letterOf(asking), room, if (room.isPhone) 34 else 52, Modifier.weight(1f)) { model.pick(it) } }
    }
}

private fun letterOf(asking: Asking) = lettersOf(asking.word.text)[asking.missingAt].text

/** Boards 367 and 368. */
@Composable
private fun Pick(asking: Asking, room: Room, model: SpellingViewModel) {
    WordPanel(asking.word, room, heading = {
        Text(stringResource(R.string.learning_spelling_which), Modifier.semantics { heading() }, style = kidTitle(if (room.isPhone) 20.sp else 28.sp), textAlign = TextAlign.Center)
    })
    Column(verticalArrangement = Arrangement.spacedBy(if (room.isPhone) 8.dp else 14.dp)) {
        asking.answers.forEach { Answer(it, asking, asking.word.text, room, if (room.isPhone) 26 else 36, Modifier.fillMaxWidth()) { model.pick(it) } }
    }
}

@Composable
private fun Answer(answer: String, asking: Asking, right: String, room: Room, size: Int, modifier: Modifier, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val isWrong = answer in asking.wrong
    val isRight = asking.isRight && answer == right
    val notThis = stringResource(R.string.learning_not_this)
    val yes = stringResource(R.string.learning_right)
    Surface(
        onClick,
        modifier.semantics {
            if (isWrong) {
                stateDescription = notThis
                disabled()
            } else if (isRight) {
                stateDescription = yes
            }
        },
        enabled = !isWrong, shape = RoundedCornerShape(26.dp),
        color = if (isRight) colors.primary else if (isWrong) wrongBack else answerBack,
        contentColor = if (isRight) colors.onPrimary else if (isWrong) colors.secondary else Color.White,
        border = BorderStroke(3.dp, if (isWrong) colors.secondary else Color.Transparent),
    ) {
        Box(Modifier.heightIn(min = if (room.isLow) 52.dp else if (room.isPhone) 62.dp else if (room.isSnug) 74.dp else if (answer.length == 1) 116.dp else 84.dp).padding(horizontal = 12.dp), Alignment.Center) {
            WholeWord(answer, size, room.width - 40.dp)
        }
    }
}

/** Boards 363 and 364. */
@Composable
private fun Mixed(asking: Asking, room: Room, model: SpellingViewModel) {
    WordPanel(asking.word, room) {
        Column(verticalArrangement = Arrangement.spacedBy(if (room.isLow) 4.dp else 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            if (asking.showsWord) BigWord(asking.word.text, room, if (room.isLow) 24 else if (room.isPhone || room.isSnug) 34 else 46)
            val tiles = lettersOf(asking.word.text).mapIndexed { i, own ->
                val placed = asking.used.getOrNull(i)?.let { asking.mixed[it] }
                val isWrong = asking.rightLetters?.let { i >= it } == true
                val look = when {
                    placed == null -> TileLook.Next
                    asking.isRight || (asking.rightLetters != null && !isWrong) -> TileLook.Right
                    isWrong -> TileLook.Wrong
                    else -> TileLook.Plain
                }
                if (placed == null) Tile("", look, own.markBefore)
                else Tile(placed.text, look, own.markBefore, stringResource(R.string.learning_spelling_take_back, placed.text)) { model.takeBack(i) }
            }
            Tiles(tiles, room, spoken = null)
        }
    }
    val free = asking.mixed.indices - asking.used.take(asking.rightLetters ?: asking.used.size).toSet()
    val gap = if (room.isPhone) 6.dp else 12.dp
    val (_, size) = squares(room.width - if (room.isPhone) 28.dp else 48.dp, asking.mixed.size, if (room.isPhone) 48.dp else 58.dp, if (room.isPhone) 54.dp else 80.dp, gap)
    Box(
        Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainer, RoundedCornerShape(28.dp)).heightIn(min = size * 1.15f + 28.dp).padding(if (room.isPhone) 14.dp else 24.dp),
        Alignment.Center,
    ) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(gap, Alignment.CenterHorizontally), verticalArrangement = Arrangement.spacedBy(gap)) {
            free.forEach { i ->
                Surface(
                    { model.place(i) }, Modifier.size(size, size * 1.15f), enabled = !asking.isRight,
                    shape = RoundedCornerShape(size / 4), color = Color(0xFFE6B3FF), contentColor = Color(0xFF2E0A45),
                ) {
                    Box(contentAlignment = Alignment.Center) { Text(asking.mixed[i].text, style = kidTitle(with(LocalDensity.current) { (size * 0.58f).toSp() }), maxLines = 1, softWrap = false) }
                }
            }
        }
    }
    KidQuietButton(stringResource(R.string.learning_spelling_start_over), model::startOver, enabled = !asking.isRight, icon = R.drawable.learning_ic_again)
}

/** Boards 369, 370, 373 and 374. */
@Composable
private fun Finished(done: SpellingState.Done, room: Room, isTest: Boolean, model: SpellingViewModel, onBack: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val isSmall = room.isPhone || room.isSnug
    Panel(Modifier.fillsPage().fillMaxWidth(), Arrangement.spacedBy(if (isSmall) 8.dp else 14.dp, Alignment.CenterVertically), if (isSmall) 14.dp else 26.dp) {
        Stars(done.round.stars, if (isSmall) 0.5f else 0.8f)
        val title = if (isTest) stringResource(R.string.learning_spelling_score, done.round.right, done.round.questions) else stringResource(R.string.learning_finished)
        Text(title, Modifier.semantics { heading() }, style = kidTitle(if (isSmall) 26.sp else 34.sp), textAlign = TextAlign.Center)
        if (!isTest) Text(stringResource(R.string.learning_first_try, done.round.right, done.round.questions), style = kidText(if (room.isPhone) 18.sp else 20.sp), textAlign = TextAlign.Center)
        if (done.toPractice.isNotEmpty()) {
            Text(stringResource(if (isTest) R.string.learning_spelling_practice_these else R.string.learning_spelling_to_practice), color = colors.onSurfaceVariant, style = kidTitle(18.sp), textAlign = TextAlign.Center)
            if (isTest) done.toPractice.forEach { Missed(it, done.wrote[it.id].orEmpty(), room) } else WordsToPractice(done.toPractice, room)
        }
        val note = if (done.earned.onItsWay) R.string.learning_on_its_way else R.string.learning_used_up.takeIf { done.earned.coins == 0 }
        if (note != null) Text(stringResource(note), color = colors.onSurfaceVariant, style = kidText(18.sp), textAlign = TextAlign.Center)
    }
    if (done.earned.coins > 0) Earnings(done.earned)
    when {
        !isTest -> Two(
            room,
            { KidQuietButton(stringResource(R.string.learning_play_again), model::start, it) }, { KidButton(stringResource(R.string.learning_spelling_pick_another), onBack, it) },
        )
        done.practiceIn != null -> Two(
            room,
            { KidButton(stringResource(R.string.learning_spelling_practice_now), model::practice, it) }, { KidQuietButton(stringResource(R.string.learning_spelling_all_done), onBack, it) },
        )
        else -> KidButton(stringResource(R.string.learning_spelling_all_done), onBack)
    }
}

/** Two buttons beside each other, or below each other on an upright phone. */
@Composable
private fun Two(room: Room, first: @Composable (Modifier) -> Unit, second: @Composable (Modifier) -> Unit) {
    if (room.isPhone && room.isTall) {
        first(Modifier)
        second(Modifier)
    } else {
        Row(horizontalArrangement = Arrangement.spacedBy(room.gap)) {
            first(Modifier.weight(1f))
            second(Modifier.weight(1f))
        }
    }
}

@Composable
private fun WordsToPractice(words: List<SpellingWord>, room: Room) {
    val voice = LocalReadAloud.current
    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        words.forEach { word ->
            val hear = stringResource(R.string.learning_spelling_hear_word, word.text)
            Surface(
                { voice.say(word) }, Modifier.semantics { contentDescription = hear }, shape = RoundedCornerShape(24.dp),
                color = Color(0xFF3B2D1A), contentColor = MaterialTheme.colorScheme.secondary,
            ) {
                Row(Modifier.heightIn(min = 48.dp).padding(horizontal = 18.dp), Arrangement.spacedBy(9.dp), Alignment.CenterVertically) {
                    Icon(KidIcons.Speaker, null, Modifier.size(20.dp))
                    WholeWord(word.text, 21, room.width - 130.dp)
                }
            }
        }
    }
}

/** A word that went wrong in the test, and what the kid wrote. */
@Composable
private fun Missed(word: SpellingWord, wrote: String, room: Room) {
    val voice = LocalReadAloud.current
    val hear = stringResource(R.string.learning_spelling_hear_word, word.text)
    Row(
        Modifier.fillMaxWidth().background(answerBack, RoundedCornerShape(20.dp)).padding(start = 18.dp, end = 8.dp, top = 6.dp, bottom = 6.dp),
        Arrangement.spacedBy(10.dp), Alignment.CenterVertically,
    ) {
        FlowRow(Modifier.weight(1f), Arrangement.SpaceBetween, itemVerticalAlignment = Alignment.CenterVertically) {
            WholeWord(word.text, if (room.isPhone) 21 else 26, room.width - 150.dp, Modifier.padding(end = 12.dp))
            Text(stringResource(R.string.learning_spelling_wrote, wrote), color = MaterialTheme.colorScheme.secondary, style = kidText(if (room.isPhone) 16.sp else 19.sp))
        }
        Surface({ voice.say(word) }, Modifier.semantics { contentDescription = hear }, shape = RoundedCornerShape(24.dp), color = MaterialTheme.colorScheme.surfaceContainerHighest) {
            Box(Modifier.size(48.dp), Alignment.Center) { Icon(KidIcons.Speaker, null, Modifier.size(22.dp)) }
        }
    }
}

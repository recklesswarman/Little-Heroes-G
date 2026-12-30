package com.littleheroes.feature.learning

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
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
import androidx.compose.ui.unit.sp
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.Earned
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.kid.KidPage
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.KidQuietButton
import com.littleheroes.core.pictures.kidText
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.core.pictures.softEnd
import com.littleheroes.feature.learning.quiz.LearningGame
import com.littleheroes.feature.learning.quiz.Turn
import com.littleheroes.feature.learning.read.ReadOutLoud
import com.littleheroes.feature.learning.read.rememberReadingTry
import com.littleheroes.feature.learning.read.says

/** One round of a learning game: questions, hints, and stars at the end. */
@Composable
internal fun QuizScreen(scope: KidScope, game: LearningGame, onNext: (LearningGame) -> Unit) {
    val pet = remember(scope.kid.activePetId) { LearningPet.of(scope.kid.activePetId) }
    val model = viewModel(key = game.id) { QuizViewModel(game, pet.name, scope.services.kid) }
    QuizPage(scope, game, pet, model, onNext)
}

@Composable
internal fun QuizPage(scope: KidScope, game: LearningGame, pet: LearningPet, model: QuizViewModel, onNext: (LearningGame) -> Unit) {
    val state = model.state
    KidPage(scope, game.titleFor(pet.name), Modifier.safeDrawingPadding(), actions = { if (state is QuizState.Asking) Steps(state.at, state.total, state.isAnswered) }) {
        when (state) {
            QuizState.Loading -> Waiting(stringResource(R.string.learning_loading))
            QuizState.Paying -> Waiting(stringResource(R.string.learning_paying))
            QuizState.NotPaid -> NotPaid(stringResource(R.string.learning_to_map), model::pay, scope.nav::back)
            is QuizState.Asking -> if (game.readsAloud) {
                val reading = rememberReadingTry(state.at, state.asked.question.sentence.orEmpty(), state.isAnswered, model::misread, model::readWell)
                Page(game.scene, pet, reading.says(), Modifier.weight(1f)) { ReadOutLoud(reading, state.asked.level, pet.name, model::goOn) }
            } else {
                Page(game.scene, pet, whatPetSays(state, scope.kid.name), Modifier.weight(1f)) { Ask(state, model::answer) }
            }
            is QuizState.Done -> Page(game.scene, pet, stringResource(cheers.getValue(state.round.stars), scope.kid.name), Modifier.weight(1f)) {
                Result(state, pet, game.next(), model::start, scope.nav::back, onNext)
            }
        }
    }
}

private val cheers = mapOf(1 to R.string.learning_cheer_1, 2 to R.string.learning_cheer_2, 3 to R.string.learning_cheer_3)

@Composable
internal fun ColumnScope.NotPaid(back: String, onTryAgain: () -> Unit, onBack: () -> Unit) =
    Column(Modifier.weight(1f).fillMaxWidth(), Arrangement.spacedBy(16.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
        Text(stringResource(R.string.learning_not_paid), Modifier.semantics { heading() }, style = kidTitle(32.sp), textAlign = TextAlign.Center)
        Text(stringResource(R.string.learning_not_paid_text), style = kidText(20.sp), textAlign = TextAlign.Center)
        KidButton(stringResource(R.string.learning_try_again), onTryAgain, Modifier.width(340.dp))
        KidQuietButton(back, onBack, Modifier.width(340.dp))
    }

@Composable
internal fun ColumnScope.Waiting(words: String) = Box(Modifier.weight(1f).fillMaxWidth(), Alignment.Center) {
    CircularProgressIndicator(Modifier.semantics { contentDescription = words })
}

@Composable
private fun whatPetSays(state: QuizState.Asking, kid: String): String = when {
    state.isAnswered && state.wrong.isNotEmpty() -> stringResource(R.string.learning_yes_after)
    state.isAnswered -> stringResource(listOf(R.string.learning_yes_1, R.string.learning_yes_2, R.string.learning_yes_3)[state.at % 3])
    state.wrong.isNotEmpty() && state.asked.question.hint.isNotBlank() -> state.asked.question.hint
    else -> stringResource(R.string.learning_start_say, kid)
}

/** One dot for each question. A long round gets smaller ones. */
@Composable
internal fun Steps(at: Int, total: Int, isAnswered: Boolean) {
    val spoken = stringResource(R.string.learning_question_spoken, at + 1, total)
    val dot = if (total <= 8) 16.dp else if (isPhoneWindow()) 6.dp else 10.dp
    val colors = MaterialTheme.colorScheme
    Row(Modifier.clearAndSetSemantics { contentDescription = spoken }, Arrangement.spacedBy(dot / 2), Alignment.CenterVertically) {
        repeat(total) { i ->
            val isDone = i < at || (i == at && isAnswered)
            Box(
                Modifier.size(if (i == at) dot * 2 else dot, dot)
                    .background(if (isDone) colors.primary else if (i == at) colors.onSurface else Color(0xFF3B4854), CircleShape),
            )
        }
        Text(stringResource(R.string.learning_step, at + 1, total), Modifier.padding(start = 6.dp), color = colors.onSurfaceVariant, style = kidText(18.sp), maxLines = 1)
    }
}

/** The pet with its speech bubble beside or above the rest. */
@Composable
private fun Page(scene: Int, pet: LearningPet, says: String, modifier: Modifier, content: @Composable ColumnScope.() -> Unit) {
    if (isPhoneWindow()) return PhonePage(scene, pet, says, modifier, content)
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val isWide = maxWidth > maxHeight && maxWidth >= 720.dp
        // Large text scrolls instead of squeezing the question.
        val room = Modifier.fillMaxWidth().verticalScroll(rememberScrollState())
            .height(maxOf(maxHeight, (if (isWide) 560.dp else 820.dp) * LocalDensity.current.fontScale.coerceAtLeast(1f)))
        if (isWide) {
            Row(room, Arrangement.spacedBy(20.dp)) {
                Scene(scene, Modifier.width(minOf(390.dp, this@BoxWithConstraints.maxWidth * 0.34f)).fillMaxHeight()) {
                    PetPicture(pet, 380.dp, Modifier.align(Alignment.BottomCenter).offset(y = 20.dp))
                    Bubble(says, Modifier.padding(22.dp).fillMaxWidth())
                }
                Column(Modifier.weight(1f).fillMaxHeight(), Arrangement.spacedBy(18.dp), content = content)
            }
        } else {
            Column(room, Arrangement.spacedBy(18.dp)) {
                Scene(scene, Modifier.fillMaxWidth().height(260.dp)) {
                    PetPicture(pet, 280.dp, Modifier.align(Alignment.BottomStart).offset(y = 14.dp))
                    Bubble(says, Modifier.align(Alignment.TopEnd).padding(24.dp).fillMaxWidth(0.58f))
                }
                Column(Modifier.weight(1f), Arrangement.spacedBy(18.dp), content = content)
            }
        }
    }
}

/** One page: what the pet says stands beside it, or above it on a phone's side, and never over its face. */
@Composable
private fun PhonePage(scene: Int, pet: LearningPet, says: String, modifier: Modifier, content: @Composable ColumnScope.() -> Unit) {
    val scroll = rememberScrollState()
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val page = Modifier.fillMaxSize().softEnd(scroll).verticalScroll(scroll)
        // Large text needs the whole width.
        if (maxWidth > maxHeight && LocalDensity.current.fontScale <= 1.2f) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Scene(scene, Modifier.width(200.dp).fillMaxHeight()) {
                    Column(Modifier.fillMaxSize().padding(10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        Bubble(says, Modifier.fillMaxWidth())
                        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth(), Alignment.BottomCenter) { PetPicture(pet, minOf(maxWidth, maxHeight)) }
                    }
                }
                Column(page.weight(1f), Arrangement.spacedBy(10.dp), content = content)
            }
        } else {
            Column(page, Arrangement.spacedBy(12.dp)) {
                Scene(scene, Modifier.fillMaxWidth()) {
                    Row(Modifier.padding(10.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                        PetPicture(pet, 100.dp)
                        Bubble(says, Modifier.weight(1f))
                    }
                }
                content()
            }
        }
    }
}

/** The part that takes the room that is left. On a phone the page scrolls instead. */
@Composable
internal fun Modifier.rest(page: ColumnScope): Modifier = with(page) { if (isPhoneWindow()) heightIn(min = 130.dp) else weight(1f) }.fillMaxWidth()

@Composable
internal fun Scene(picture: Int, modifier: Modifier, isDim: Boolean = true, content: @Composable BoxScope.() -> Unit) {
    Box(modifier.clip(RoundedCornerShape(28.dp))) {
        Image(painterResource(picture), null, Modifier.matchParentSize(), contentScale = ContentScale.Crop)
        if (isDim) Box(Modifier.matchParentSize().background(Color(0x80061420)))
        content()
    }
}

@Composable
internal fun Bubble(text: String, modifier: Modifier) = Text(
    text,
    modifier.semantics { liveRegion = LiveRegionMode.Polite }
        .background(Color.White, RoundedCornerShape(24.dp, 24.dp, 24.dp, 4.dp)).padding(horizontal = if (isPhoneWindow()) 14.dp else 20.dp, vertical = if (isPhoneWindow()) 10.dp else 18.dp),
    color = Color(0xFF12202C), style = kidTitle(if (isPhoneWindow()) 18.sp else 22.sp),
)

@Composable
private fun ColumnScope.Ask(state: QuizState.Asking, onAnswer: (Int) -> Unit) {
    val question = state.asked.question
    val voice = LocalReadAloud.current
    val isPhone = isPhoneWindow()
    Panel(Modifier.rest(this), Arrangement.spacedBy(if (isPhone) 12.dp else 22.dp, Alignment.CenterVertically)) {
        val colors = MaterialTheme.colorScheme
        when (state.asked.turn) {
            Turn.Normal -> Unit
            Turn.Again -> Tag(R.string.learning_again, colors.secondary)
            Turn.WarmUp -> Tag(R.string.learning_warm_up, colors.primary)
            Turn.Challenge -> Tag(R.string.learning_challenge, colors.tertiary)
        }
        val size = if (question.picture != null) 34 else if (question.text.length > 58) 36 else 44
        Text(question.text, Modifier.semantics { heading() }, style = kidTitle(if (isPhone) (size * 0.64f).sp else size.sp), textAlign = TextAlign.Center)
        if (question.picture != null) MathPictureView(question.picture, if (isPhone) Modifier else Modifier.weight(1f, fill = false))
        PillButton(stringResource(R.string.learning_hear)) { voice.speak(question.text) }
    }
    val window = LocalWindowInfo.current.containerDpSize
    // Two beside each other on a phone's side, so that more of them are in sight.
    val across = if (isPhone && window.width > window.height && LocalDensity.current.fontScale <= 1.2f) 2 else 1
    Column(verticalArrangement = Arrangement.spacedBy(if (isPhone) 10.dp else 14.dp)) {
        question.answers.withIndex().chunked(across).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                for ((i, answer) in row) {
                    Answer("ABCDE"[i], answer, isRight = state.isAnswered && i == question.right, isWrong = i in state.wrong, Modifier.weight(1f)) { onAnswer(i) }
                }
                if (row.size < across) Spacer(Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun Tag(words: Int, color: Color) = Text(
    stringResource(words), Modifier.background(color, CircleShape).padding(horizontal = 16.dp, vertical = 7.dp), color = Color(0xFF10202C), style = kidTitle(17.sp),
)

@Composable
private fun Answer(letter: Char, answer: String, isRight: Boolean, isWrong: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val isPhone = isPhoneWindow()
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
        enabled = !isWrong,
        shape = RoundedCornerShape(26.dp),
        color = if (isRight) colors.primary else if (isWrong) wrongBack else answerBack,
        contentColor = if (isRight) colors.onPrimary else if (isWrong) colors.secondary else Color.White,
        border = BorderStroke(3.dp, if (isWrong) colors.secondary else Color.Transparent),
    ) {
        Row(
            Modifier.heightIn(min = if (isPhone) 60.dp else 84.dp).padding(start = if (isPhone) 12.dp else 18.dp, end = if (isPhone) 14.dp else 22.dp, top = 8.dp, bottom = 8.dp),
            Arrangement.spacedBy(if (isPhone) 12.dp else 18.dp), Alignment.CenterVertically,
        ) {
            Box(Modifier.clearAndSetSemantics {}.size(if (isPhone) 36.dp else 46.dp).background(if (isRight) Color(0x22003919) else Color(0xFF0F1C28), CircleShape), Alignment.Center) {
                Text(letter.toString(), style = kidTitle(20.sp))
            }
            Text(answer, Modifier.weight(1f), style = kidTitle(if (isPhone) 20.sp else 25.sp))
            if (isRight) Icon(KidIcons.Check, null, Modifier.size(32.dp))
            if (isWrong) Text(notThis, Modifier.clearAndSetSemantics {}, style = kidTitle(if (isPhone) 15.sp else 18.sp))
        }
    }
}

@Composable
private fun ColumnScope.Result(
    done: QuizState.Done, pet: LearningPet, next: LearningGame, onAgain: () -> Unit, onBack: () -> Unit, onNext: (LearningGame) -> Unit,
) {
    val isPhone = isPhoneWindow()
    val part = if (isPhone) 0.6f else 1f
    Panel(Modifier.rest(this), Arrangement.spacedBy(if (isPhone) 10.dp else 18.dp, Alignment.CenterVertically)) {
        Stars(done.round.stars, part)
        Text(stringResource(R.string.learning_finished), Modifier.semantics { heading() }, style = kidTitle(if (isPhone) 26.sp else 36.sp), textAlign = TextAlign.Center)
        Text(stringResource(R.string.learning_first_try, done.round.right, done.round.questions), style = kidText(21.sp), textAlign = TextAlign.Center)
        val note = if (done.earned.onItsWay) R.string.learning_on_its_way else R.string.learning_used_up.takeIf { done.earned.coins == 0 }
        if (note != null) Text(stringResource(note), color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(18.sp), textAlign = TextAlign.Center)
    }
    if (done.earned.coins > 0) Earnings(done.earned)
    Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        KidQuietButton(stringResource(R.string.learning_play_again), onAgain, Modifier.weight(1f))
        KidQuietButton(stringResource(R.string.learning_to_map), onBack, Modifier.weight(1f))
    }
    KidButton(stringResource(R.string.learning_next, next.titleFor(pet.name)), { onNext(next) })
}

/** Three big stars. [part] makes them smaller. */
@Composable
internal fun Stars(stars: Int, part: Float) {
    val spoken = stringResource(R.string.learning_stars, stars)
    Row(Modifier.height(140.dp * part).clearAndSetSemantics { contentDescription = spoken }, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        for (star in 1..3) {
            Icon(
                painterResource(R.drawable.learning_ic_star), null,
                Modifier.offset(y = (if (star == 2) (-14).dp else 10.dp) * part).size((if (star == 2) 118.dp else 92.dp) * part),
                tint = if (star <= stars) MaterialTheme.colorScheme.secondary else Color(0xFF3B4854),
            )
        }
    }
}

@Composable
internal fun Earnings(earned: Earned) {
    val colors = MaterialTheme.colorScheme
    Row(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
        Earning(earned.coins, R.string.learning_coins, colors.tertiary, Modifier.weight(1f)) { Icon(KidIcons.Coins, null, it) }
        Earning(earned.heroXp, R.string.learning_xp, Color(0xFFE6B3FF), Modifier.weight(1f)) { Icon(painterResource(R.drawable.learning_ic_bolt), null, it) }
    }
}

@Composable
private fun Earning(amount: Int, words: Int, ink: Color, modifier: Modifier, icon: @Composable (Modifier) -> Unit) {
    Surface(modifier.semantics(mergeDescendants = true) {}, shape = RoundedCornerShape(28.dp), color = MaterialTheme.colorScheme.surfaceContainer, contentColor = ink) {
        Row(Modifier.padding(if (isPhoneWindow()) 12.dp else 18.dp), Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
            icon(Modifier.size(38.dp))
            Column {
                Text("+$amount", style = kidTitle(26.sp))
                Text(stringResource(words), color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(17.sp))
            }
        }
    }
}

internal val answerBack = Color(0xFF22303D)
internal val wrongBack = Color(0xFF2B2415)

@Composable
internal fun Panel(modifier: Modifier, arrangement: Arrangement.Vertical, padding: Dp = 26.dp, content: @Composable ColumnScope.() -> Unit) = Column(
    modifier.background(MaterialTheme.colorScheme.surfaceContainer, RoundedCornerShape(28.dp)).padding(if (isPhoneWindow()) 16.dp else padding), arrangement, Alignment.CenterHorizontally, content,
)

@Composable
internal fun PillButton(text: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Surface(onClick, modifier, shape = RoundedCornerShape(24.dp), color = MaterialTheme.colorScheme.surfaceContainerHighest) {
        Row(Modifier.heightIn(min = 52.dp).padding(horizontal = 20.dp), Arrangement.spacedBy(9.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
            Icon(KidIcons.Speaker, null, Modifier.size(22.dp))
            Text(text, style = kidTitle(17.sp))
        }
    }
}

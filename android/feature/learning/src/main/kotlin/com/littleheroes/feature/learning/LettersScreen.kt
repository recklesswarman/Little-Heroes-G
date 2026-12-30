package com.littleheroes.feature.learning

import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.kid.KidPage
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.kidText
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.core.pictures.softEnd
import com.littleheroes.feature.learning.quiz.LetterSound

/** The 26 letters with their sounds, and a small check. */
@Composable
internal fun LettersScreen(scope: KidScope, onQuiz: () -> Unit) {
    val model = viewModel { LettersViewModel(scope.services.kid.learning) }
    val known by model.known.collectAsStateWithLifecycle()
    val voice = LocalReadAloud.current
    val speeches = LetterSound.all.associateWith { stringResource(R.string.letters_speech, it.letter, it.say, it.word) }
    val pick = { letter: LetterSound ->
        model.pick(letter)
        voice.speak(speeches.getValue(letter))
    }
    KidPage(scope, stringResource(R.string.letters_title), Modifier.safeDrawingPadding()) {
        val isPhone = isPhoneWindow()
        val intro = @Composable {
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
                val count = stringResource(R.string.letters_count, known.size)
                val words = stringResource(R.string.letters_tap, scope.kid.name, count)
                Text(
                    buildAnnotatedString {
                        append(words)
                        val at = words.lastIndexOf(count)
                        addStyle(SpanStyle(MaterialTheme.colorScheme.primary, fontWeight = FontWeight.ExtraBold), at, at + count.length)
                    },
                    Modifier.weight(1f), style = kidText(if (isPhone) 17.sp else 20.sp),
                )
                Surface(onQuiz, shape = RoundedCornerShape(24.dp), color = MaterialTheme.colorScheme.secondary, contentColor = MaterialTheme.colorScheme.onSecondary) {
                    Row(Modifier.heightIn(min = 56.dp).padding(horizontal = 20.dp), Arrangement.spacedBy(9.dp), Alignment.CenterVertically) {
                        Text(stringResource(R.string.letters_quiz), style = kidTitle(17.sp))
                        Icon(painterResource(R.drawable.learning_ic_next), null, Modifier.size(24.dp))
                    }
                }
            }
        }
        if (isPhone) {
            val scroll = rememberScrollState()
            BoxWithConstraints(Modifier.weight(1f)) {
                val isOnItsSide = maxWidth > maxHeight
                val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
                Column(Modifier.fillMaxSize().softEnd(scroll).verticalScroll(scroll), Arrangement.spacedBy(12.dp)) {
                    intro()
                    val rowHeight = 88.dp * scale
                    if (isOnItsSide) {
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            ThisLetter(model.picked, { pick(model.picked) }, Modifier.weight(1f))
                            Check(model, Modifier.weight(1f))
                        }
                        Letters(if (scale > 1.2f) 5 else 7, known, model.picked, pick, Modifier, rowHeight)
                    } else {
                        ThisLetter(model.picked, { pick(model.picked) }, Modifier.fillMaxWidth())
                        Letters(if (scale > 1.2f) 3 else 4, known, model.picked, pick, Modifier, rowHeight)
                        Check(model, Modifier.fillMaxWidth())
                    }
                }
            }
            return@KidPage
        }
        intro()
        BoxWithConstraints(Modifier.weight(1f)) {
            val isWide = maxWidth > maxHeight && maxWidth >= 900.dp
            val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
            val room = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).height(maxOf(maxHeight, (if (isWide) 560.dp else 940.dp) * scale))
            if (isWide) {
                Row(room, Arrangement.spacedBy(18.dp)) {
                    Letters(7, known, model.picked, pick, Modifier.weight(1f).fillMaxHeight())
                    Column(Modifier.width(372.dp).fillMaxHeight(), Arrangement.spacedBy(16.dp)) {
                        ThisLetter(model.picked, { pick(model.picked) }, Modifier.fillMaxWidth())
                        Check(model, Modifier.weight(1f).fillMaxWidth())
                    }
                }
            } else {
                Column(room, Arrangement.spacedBy(16.dp)) {
                    Row(Modifier.height(310.dp * scale), Arrangement.spacedBy(16.dp)) {
                        ThisLetter(model.picked, { pick(model.picked) }, Modifier.weight(1f).fillMaxHeight())
                        Check(model, Modifier.weight(1f).fillMaxHeight())
                    }
                    Letters(if (this@BoxWithConstraints.maxWidth < 560.dp) 4 else 6, known, model.picked, pick, Modifier.weight(1f))
                }
            }
        }
    }
}

@Composable
private fun Letters(columns: Int, known: Set<String>, picked: LetterSound, onPick: (LetterSound) -> Unit, modifier: Modifier, rowHeight: Dp? = null) {
    Column(modifier.selectableGroup(), Arrangement.spacedBy(10.dp)) {
        LetterSound.all.chunked(columns).forEach { row ->
            Row(if (rowHeight != null) Modifier.height(rowHeight) else Modifier.weight(1f), Arrangement.spacedBy(10.dp)) {
                row.forEach { Letter(it, it.letter in known, it == picked, { onPick(it) }, Modifier.weight(1f).fillMaxHeight()) }
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun Letter(card: LetterSound, isKnown: Boolean, isPicked: Boolean, onClick: () -> Unit, modifier: Modifier) {
    val spoken = stringResource(R.string.letters_card, card.letter, card.word)
    val knownWords = stringResource(R.string.letters_known)
    val colors = MaterialTheme.colorScheme
    val isPhone = isPhoneWindow()
    Surface(
        isPicked, onClick,
        modifier.semantics {
            contentDescription = spoken
            if (isKnown) stateDescription = knownWords
        },
        shape = RoundedCornerShape(22.dp), color = colors.surfaceContainer, contentColor = Color.White,
        border = BorderStroke(3.dp, if (isPicked) colors.primary else Color.Transparent),
    ) {
        Box {
            Column(Modifier.fillMaxSize().padding(4.dp), Arrangement.spacedBy(3.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
                Text(if (isPhone) card.big(19) else card.big(27), style = kidTitle(if (isPhone) 22.sp else 32.sp), maxLines = 1)
                Image(painterResource(card.drawing), null, Modifier.weight(1f, fill = false).size(if (isPhone) 34.dp else 44.dp))
                Text(
                    card.word, color = colors.onSurface, style = kidText(if (isPhone) 14.sp else 16.sp), maxLines = 1,
                    // The longest words get a little smaller in a narrow card.
                    autoSize = TextAutoSize.StepBased(minFontSize = 9.sp, maxFontSize = if (isPhone) 14.sp else 16.sp, stepSize = 0.5.sp),
                )
            }
            if (isKnown) {
                Box(Modifier.align(Alignment.TopEnd).padding(if (isPhone) 4.dp else 6.dp).size(if (isPhone) 16.dp else 24.dp).background(colors.primary, CircleShape), Alignment.Center) {
                    Icon(KidIcons.Check, null, Modifier.size(if (isPhone) 11.dp else 16.dp), tint = colors.onPrimary)
                }
            }
        }
    }
}

/** "Mm", with the small letter a little smaller. */
private fun LetterSound.big(small: Int) = buildAnnotatedString {
    append(letter)
    withStyle(SpanStyle(fontSize = small.sp)) { append(letter.lowercase()) }
}

@Composable
private fun ThisLetter(card: LetterSound, onHear: () -> Unit, modifier: Modifier) {
    val isPhone = isPhoneWindow()
    Column(modifier.background(MaterialTheme.colorScheme.surfaceContainer, RoundedCornerShape(28.dp)).padding(if (isPhone) 14.dp else 20.dp), Arrangement.spacedBy(if (isPhone) 8.dp else 14.dp)) {
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
            Text(card.pair, Modifier.semantics { heading() }, color = Color.White, style = if (isPhone) kidTitle(52.sp).copy(lineHeight = 56.sp) else kidTitle(84.sp).copy(lineHeight = 88.sp), maxLines = 1)
            Image(painterResource(card.drawing), null, Modifier.size(if (isPhone) 60.dp else 92.dp))
        }
        val words = stringResource(R.string.letters_says, card.letter, card.say, card.word)
        Text(
            buildAnnotatedString {
                append(words)
                addStyle(SpanStyle(MaterialTheme.colorScheme.secondary, fontWeight = FontWeight.ExtraBold), 0, 1)
            },
            style = kidText(if (isPhone) 18.sp else 21.sp),
        )
        KidButton(stringResource(R.string.letters_hear), onHear)
    }
}

@Composable
private fun Check(model: LettersViewModel, modifier: Modifier) {
    val check = model.check
    val target = check.target
    val voice = LocalReadAloud.current
    val colors = MaterialTheme.colorScheme
    val isPhone = isPhoneWindow()
    Column(modifier.background(colors.surfaceContainer, RoundedCornerShape(28.dp)).padding(if (isPhone) 14.dp else 20.dp), Arrangement.spacedBy(if (isPhone) 10.dp else 14.dp)) {
        val question = if (check.asksSound) stringResource(R.string.letters_which, target.say, target.word)
        else stringResource(R.string.letters_find, "${target.letter} ${target.letter.lowercase()}", target.word)
        Text(question, Modifier.semantics { heading() }, style = kidTitle(if (isPhone) 19.sp else 22.sp))
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) {
            check.answers.forEach { answer ->
                val isRight = model.isFound && answer == target
                val isWrong = answer in model.wrong
                val notThis = stringResource(R.string.learning_not_this)
                Surface(
                    { model.answer(answer) }, Modifier.weight(1f).semantics { if (isWrong) stateDescription = notThis }, shape = RoundedCornerShape(20.dp),
                    color = if (isRight) colors.primary else if (isWrong) wrongBack else answerBack,
                    contentColor = if (isRight) colors.onPrimary else if (isWrong) colors.secondary else Color.White,
                    border = BorderStroke(3.dp, if (isWrong) colors.secondary else Color.Transparent),
                ) {
                    Box(Modifier.heightIn(min = 66.dp), Alignment.Center) { Text("${answer.letter} ${answer.letter.lowercase()}", style = kidTitle(26.sp), maxLines = 1) }
                }
            }
        }
        val word = target.word.replaceFirstChar { it.uppercase() }
        val feedback = when {
            model.isFound -> stringResource(R.string.letters_yes, word, target.letter)
            model.wrong.isNotEmpty() -> stringResource(R.string.letters_no, word, target.letter)
            else -> ""
        }
        // On a phone it takes no room before there is something to say.
        if (!isPhone || feedback.isNotEmpty()) Text(
            feedback, (if (isPhone) Modifier else Modifier.weight(1f)).semantics { liveRegion = LiveRegionMode.Polite },
            color = if (model.isFound) colors.primary else colors.secondary, style = kidText(18.sp),
        )
        if (model.isFound) {
            KidButton(stringResource(R.string.letters_next), model::nextCheck)
        } else {
            val clue = stringResource(R.string.letters_clue_speech, target.say, target.word)
            PillButton(stringResource(R.string.letters_clue), Modifier.fillMaxWidth()) { voice.speak(clue) }
        }
    }
}

private val LetterSound.drawing: Int get() = drawings.getValue(letter)

private val drawings = mapOf(
    "A" to R.drawable.learning_letter_a, "B" to R.drawable.learning_letter_b, "C" to R.drawable.learning_letter_c, "D" to R.drawable.learning_letter_d,
    "E" to R.drawable.learning_letter_e, "F" to R.drawable.learning_letter_f, "G" to R.drawable.learning_letter_g, "H" to R.drawable.learning_letter_h,
    "I" to R.drawable.learning_letter_i, "J" to R.drawable.learning_letter_j, "K" to R.drawable.learning_letter_k, "L" to R.drawable.learning_letter_l,
    "M" to R.drawable.learning_letter_m, "N" to R.drawable.learning_letter_n, "O" to R.drawable.learning_letter_o, "P" to R.drawable.learning_letter_p,
    "Q" to R.drawable.learning_letter_q, "R" to R.drawable.learning_letter_r, "S" to R.drawable.learning_letter_s, "T" to R.drawable.learning_letter_t,
    "U" to R.drawable.learning_letter_u, "V" to R.drawable.learning_letter_v, "W" to R.drawable.learning_letter_w, "X" to R.drawable.learning_letter_x,
    "Y" to R.drawable.learning_letter_y, "Z" to R.drawable.learning_letter_z,
)

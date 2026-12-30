package com.littleheroes.feature.learning.math

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.LearningRepository
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.kid.KidPage
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.KidCards
import com.littleheroes.core.pictures.kidText
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.core.pictures.softEnd
import com.littleheroes.feature.learning.LearningPet
import com.littleheroes.feature.learning.R
import com.littleheroes.feature.learning.answerBack
import com.littleheroes.feature.learning.quiz.Question
import com.littleheroes.feature.learning.quiz.withPet
import com.littleheroes.feature.learning.wrongBack
import java.time.Instant
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/** The games to pick from, and one quick question at a time. */
internal class MathLabViewModel(private val learning: LearningRepository, pet: String, now: Instant = Instant.now()) : ViewModel() {
    var best by mutableStateOf<MathSim?>(null)
        private set
    var toPractice by mutableStateOf(emptySet<MathSim>())
        private set
    private var questions = emptyList<Question>()
    private var at = 0
    var question by mutableStateOf<Question?>(null)
        private set
    var wrong by mutableStateOf(emptySet<Int>())
        private set
    var isRight by mutableStateOf(false)
        private set

    init {
        viewModelScope.launch {
            val learner = learning.learner.first()
            best = MathSim.best(learner, now)
            toPractice = MathSim.entries.filter { learner.adapts && it.needsPractice(learner, now) }.toSet()
            questions = quickQuestions(best ?: MathSim.NumberPlay, learner, pet, now)
            question = questions.first()
        }
    }

    fun answer(answer: Int) {
        val asked = question ?: return
        if (isRight || answer in wrong) return
        val skill = asked.standard
        if (answer == asked.right) {
            isRight = true
            if (wrong.isEmpty() && skill != null) learning.answered(skill, firstTry = true)
        } else {
            wrong = wrong + answer
            if (skill != null) learning.answered(skill, firstTry = false)
        }
    }

    fun next() {
        at = (at + 1) % questions.size
        question = questions[at]
        wrong = emptySet()
        isRight = false
    }
}

@Composable
internal fun MathLabScreen(scope: KidScope, onOpen: (MathSim) -> Unit, onRace: () -> Unit) {
    val pet = remember(scope.kid.activePetId) { LearningPet.of(scope.kid.activePetId).name }
    MathLabPage(scope, pet, viewModel { MathLabViewModel(scope.services.kid.learning, pet) }, onOpen, onRace)
}

@Composable
internal fun MathLabPage(scope: KidScope, pet: String, model: MathLabViewModel, onOpen: (MathSim) -> Unit, onRace: () -> Unit) {
    KidPage(scope, stringResource(R.string.math_title), Modifier.safeDrawingPadding()) {
        if (isPhoneWindow()) return@KidPage PhoneLab(model, pet, onOpen, onRace)
        Text(stringResource(R.string.math_intro, pet), style = kidText(20.sp))
        BoxWithConstraints(Modifier.weight(1f)) {
            val isWide = maxWidth > maxHeight && maxWidth >= 900.dp
            val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
            val room = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).height(maxOf(maxHeight, (if (isWide) 560.dp else 1000.dp) * scale))
            val games = @Composable { at: Modifier ->
                Column(at, Arrangement.spacedBy(16.dp)) {
                    MathSim.entries.chunked(2).forEach { pair ->
                        Row(Modifier.weight(1f), Arrangement.spacedBy(16.dp)) {
                            pair.forEach { sim ->
                                Game(sim, model.tag(sim), { onOpen(sim) }, Modifier.weight(1f).fillMaxHeight())
                            }
                        }
                    }
                }
            }
            if (isWide) {
                Row(room, Arrangement.spacedBy(18.dp)) {
                    games(Modifier.weight(1f).fillMaxHeight())
                    Column(Modifier.width(372.dp).fillMaxHeight(), Arrangement.spacedBy(16.dp)) {
                        QuickQuestion(model, Modifier.weight(1f).fillMaxWidth())
                        Race(pet, onRace, Modifier.fillMaxWidth())
                    }
                }
            } else {
                Column(room, Arrangement.spacedBy(16.dp)) {
                    games(Modifier.weight(1f).fillMaxWidth())
                    Row(Modifier.height(390.dp * scale), Arrangement.spacedBy(16.dp)) {
                        QuickQuestion(model, Modifier.weight(1f).fillMaxHeight())
                        Race(pet, onRace, Modifier.weight(1f).fillMaxHeight())
                    }
                }
            }
        }
        Text(stringResource(R.string.math_credit), color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(16.sp))
    }
}

private fun MathLabViewModel.tag(sim: MathSim) = if (sim in toPractice) R.string.math_practice else R.string.math_good_next.takeIf { sim == best }

/** One page on a phone: the games two by two, or all in a row on its side. */
@Composable
private fun ColumnScope.PhoneLab(model: MathLabViewModel, pet: String, onOpen: (MathSim) -> Unit, onRace: () -> Unit) = BoxWithConstraints(Modifier.weight(1f)) {
    val scroll = rememberScrollState()
    val isOnItsSide = maxWidth > maxHeight
    val scale = LocalDensity.current.fontScale
    Column(Modifier.fillMaxSize().softEnd(scroll).verticalScroll(scroll), Arrangement.spacedBy(12.dp)) {
        Text(stringResource(R.string.math_intro, pet), style = kidText(17.sp))
        KidCards(MathSim.entries, 165.dp * scale, gap = 12.dp) { sim -> Game(sim, model.tag(sim), { onOpen(sim) }, Modifier.fillMaxWidth()) }
        if (isOnItsSide) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                QuickQuestion(model, Modifier.weight(1f))
                Race(pet, onRace, Modifier.weight(1f))
            }
        } else {
            QuickQuestion(model, Modifier.fillMaxWidth())
            Race(pet, onRace, Modifier.fillMaxWidth())
        }
        Text(stringResource(R.string.math_credit), color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(15.sp))
    }
}

@Composable
private fun Game(sim: MathSim, tag: Int?, onClick: () -> Unit, modifier: Modifier) {
    val colors = MaterialTheme.colorScheme
    val isPhone = isPhoneWindow()
    Surface(onClick, modifier, shape = RoundedCornerShape(26.dp), color = colors.surfaceContainer) {
        Box {
            Column {
                Image(painterResource(sim.picture), null, (if (isPhone) Modifier.height(92.dp) else Modifier.weight(1f)).fillMaxWidth().background(sim.back), contentScale = ContentScale.Fit)
                Column(if (isPhone) Modifier.padding(12.dp) else Modifier.padding(start = 18.dp, end = 18.dp, top = 14.dp, bottom = 16.dp)) {
                    Text(stringResource(sim.title), style = kidTitle(if (isPhone) 18.sp else 23.sp))
                    Text(stringResource(sim.text), style = kidText(if (isPhone) 15.sp else 17.sp))
                    Text(stringResource(sim.grade), color = colors.onSurfaceVariant, style = kidText(if (isPhone) 14.sp else 16.sp))
                }
            }
            if (tag != null) {
                Text(
                    stringResource(tag), Modifier.padding(if (isPhone) 8.dp else 12.dp).background(colors.secondary, CircleShape).padding(horizontal = if (isPhone) 10.dp else 14.dp, vertical = if (isPhone) 4.dp else 6.dp),
                    color = colors.onSecondary, style = kidTitle(if (isPhone) 13.sp else 16.sp),
                )
            }
        }
    }
}

@Composable
private fun QuickQuestion(model: MathLabViewModel, modifier: Modifier) {
    val colors = MaterialTheme.colorScheme
    Column(modifier.background(colors.surfaceContainer, RoundedCornerShape(28.dp)).padding(horizontal = 20.dp, vertical = 16.dp), Arrangement.spacedBy(12.dp)) {
        val question = model.question
        if (question == null) {
            val words = stringResource(R.string.learning_loading)
            CircularProgressIndicator(Modifier.semantics { contentDescription = words })
            return@Column
        }
        val isShort = question.answers.all { it.length <= 4 }
        // It scrolls for the longest questions and for large text. On a phone the whole page does.
        Column(if (isPhoneWindow()) Modifier else Modifier.weight(1f).verticalScroll(rememberScrollState()), Arrangement.spacedBy(if (isShort) 14.dp else 10.dp)) {
            Text(question.text, Modifier.semantics { heading() }, style = kidTitle(if (isShort) 22.sp else 20.sp))
            if (isShort) {
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) {
                    question.answers.forEachIndexed { i, answer -> QuickAnswer(answer, model.isRight && i == question.right, i in model.wrong, 26, { model.answer(i) }, Modifier.weight(1f)) }
                }
            } else {
                question.answers.forEachIndexed { i, answer ->
                    // The others make room for the button once it is right.
                    if (!model.isRight || i == question.right) QuickAnswer(answer, model.isRight, i in model.wrong, 19, { model.answer(i) }, Modifier.fillMaxWidth())
                }
            }
            val feedback = if (model.isRight) stringResource(R.string.math_right) else question.hint.takeIf { model.wrong.isNotEmpty() }.orEmpty()
            Text(
                feedback, Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                color = if (model.isRight) colors.primary else colors.secondary, style = kidText(18.sp),
            )
        }
        if (model.isRight) KidButton(stringResource(R.string.math_next), model::next)
    }
}

@Composable
private fun QuickAnswer(answer: String, isRight: Boolean, isWrong: Boolean, size: Int, onClick: () -> Unit, modifier: Modifier) {
    val colors = MaterialTheme.colorScheme
    val notThis = stringResource(R.string.learning_not_this)
    Surface(
        onClick, modifier.semantics { if (isWrong) stateDescription = notThis }, shape = RoundedCornerShape(20.dp),
        color = if (isRight) colors.primary else if (isWrong) wrongBack else answerBack,
        contentColor = if (isRight) colors.onPrimary else if (isWrong) colors.secondary else Color.White,
        border = BorderStroke(3.dp, if (isWrong) colors.secondary else Color.Transparent),
    ) { Box(Modifier.heightIn(min = if (size > 20) 66.dp else 48.dp), Alignment.Center) { Text(answer, style = kidTitle(size.sp), maxLines = if (isPhoneWindow()) Int.MAX_VALUE else 1, textAlign = TextAlign.Center) } }
}

@Composable
private fun Race(pet: String, onRace: () -> Unit, modifier: Modifier) {
    Column(modifier.background(Color(0xFF7A4A10), RoundedCornerShape(28.dp)).padding(20.dp), Arrangement.spacedBy(14.dp, Alignment.CenterVertically)) {
        Text(stringResource(R.string.math_race), Modifier.semantics { heading() }, color = Color.White, style = kidTitle(24.sp))
        Text(stringResource(R.string.math_race_text, "{{companionPossessive}}".withPet(pet)), color = Color(0xFFFFE7C4), style = kidText(18.sp))
        Surface(onRace, shape = RoundedCornerShape(24.dp), color = MaterialTheme.colorScheme.secondary, contentColor = MaterialTheme.colorScheme.onSecondary) {
            Row(Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(horizontal = 12.dp), Arrangement.spacedBy(9.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
                Icon(painterResource(R.drawable.learning_ic_bolt), null, Modifier.size(24.dp))
                Text(stringResource(R.string.math_race_button), style = kidTitle(20.sp))
            }
        }
    }
}

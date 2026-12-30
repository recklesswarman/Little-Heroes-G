package com.littleheroes.feature.stories

import androidx.annotation.StringRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.coerceAtLeast
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.max
import androidx.compose.ui.unit.sp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.Evening
import com.littleheroes.core.data.EveningStep
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.Recorded
import com.littleheroes.core.data.StepPay
import com.littleheroes.core.data.StoryMakerRepository
import com.littleheroes.core.data.StorybookRepository
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.design.readAloud
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.Money
import com.littleheroes.core.pictures.PetPicture
import com.littleheroes.core.pictures.Price
import com.littleheroes.core.pictures.WebPicture
import com.littleheroes.core.pictures.softEnd
import java.time.LocalDate
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

internal enum class LookOffer { Asking, Painting, Busy }

internal class EveningModel(private val book: StorybookRepository) : ViewModel() {
    /** Tapped, and the list doesn't show it yet. */
    var isSaving by mutableStateOf(false)
        private set
    var didNotWork by mutableStateOf(false)
        private set

    /** The server has this evening's pajamas already. Then the kid is cozy, whatever the list says. */
    var countedBefore by mutableStateOf<LocalDate?>(null)
        private set

    var look by mutableStateOf(LookOffer.Asking)
        private set

    fun paintLook(maker: StoryMakerRepository) {
        if (look == LookOffer.Painting) return
        look = LookOffer.Painting
        viewModelScope.launch { look = if (maker.paintLookAgain()) LookOffer.Asking else LookOffer.Busy }
    }

    fun keepLook(maker: StoryMakerRepository) {
        viewModelScope.launch { maker.keepLook() }
    }

    fun finishPajamas(evening: Evening) {
        if (isSaving) return
        isSaving = true
        didNotWork = false
        viewModelScope.launch {
            try {
                val done = book.finishPajamas(evening)
                if ((done as? Recorded.Saved)?.alreadyPaid == true) countedBefore = evening.day
                withTimeoutOrNull(CATCH_UP_MS) { book.evening.first { it.pajamas.isDone } }
            } catch (_: HeroException) {
                didNotWork = true
            } finally {
                isSaving = false
            }
        }
    }

    private companion object {
        const val CATCH_UP_MS = 5_000L
    }
}

/** The three steps to bed. They can be done in any order, and a story never waits for the others. */
@Composable
internal fun TonightPage(scope: KidScope) {
    val book = scope.services.kid.storybook
    val model = viewModel(key = "evening ${scope.kid.id}") { EveningModel(book) }
    val known by remember(book) { book.evening }.collectAsStateWithLifecycle(null)
    val reader by remember(book) { book.reader }.collectAsStateWithLifecycle(null)
    val evening = known?.let { if (it.day == model.countedBefore) it.copy(pajamas = it.pajamas.copy(isDone = true)) else it }
    if (evening == null) return Loading()
    val needsLook by remember(book) { scope.services.kid.storyMaker.lookNeedsAnother }.collectAsStateWithLifecycle(false)
    val pet = reader?.petName.orEmpty()
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val height = maxHeight
        val steps = @Composable { stepHeight: Dp ->
            Step(1, R.string.tonight_teeth, stringResource(R.string.tonight_teeth_detail, pet), R.string.tonight_teeth_done, evening.teeth, stepHeight) {
                KidButton(stringResource(R.string.tonight_brush), { scope.nav.open(KidPlace(KidArea.Brushing, "bedtime_brush")) })
            }
            Step(2, R.string.tonight_pajamas, stringResource(R.string.tonight_pajamas_detail), R.string.tonight_cozy, evening.pajamas, stepHeight) {
                KidButton(stringResource(R.string.tonight_cozy), { model.finishPajamas(evening) }, busy = model.isSaving)
            }
            Step(3, R.string.tonight_story, stringResource(R.string.tonight_story_detail), R.string.tonight_story_done, evening.story, stepHeight, showsHeld = false) {
                KidButton(stringResource(R.string.tonight_pick), { scope.nav.open(makePlace) })
            }
            if (needsLook || model.look == LookOffer.Painting) LookBanner(model, scope.services.kid.storyMaker)
            if (model.didNotWork) {
                Text(stringResource(R.string.tonight_did_not_work), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = KidType.body, color = MaterialTheme.colorScheme.secondary)
            }
        }
        if (maxWidth > maxHeight) {
            Row(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                // A phone's side has no room for the words above the pet's face.
                val isPhone = isPhoneWindow()
                val scroll = rememberScrollState()
                Bed(scope.kid.name, evening.next, pet, reader?.petPicture, Modifier.weight(0.59f).fillMaxHeight(), hasWords = !isPhone)
                Column(Modifier.weight(1f).then(if (isPhone) Modifier.softEnd(scroll) else Modifier).verticalScroll(scroll), Arrangement.spacedBy(14.dp)) {
                    if (isPhone) Hello(scope.kid.name, evening.next, Modifier.fillMaxWidth())
                    steps((height - 28.dp - (if (needsLook) 90.dp else 0.dp)) / 3)
                }
            }
        } else {
            val isPhone = isPhoneWindow()
            val scroll = rememberScrollState()
            Column((if (isPhone) Modifier.softEnd(scroll) else Modifier).verticalScroll(scroll), Arrangement.spacedBy(14.dp)) {
                val picture = (height * 0.5f).coerceAtLeast(if (isPhone) 300.dp else 260.dp)
                Bed(scope.kid.name, evening.next, pet, reader?.petPicture, Modifier.fillMaxWidth().height(picture))
                steps(((height - picture - 42.dp) / 3).coerceAtLeast(0.dp))
            }
        }
    }
}

/** The picture of the kid and the pet that the story pictures follow came out wrong. */
@Composable
private fun LookBanner(model: EveningModel, maker: StoryMakerRepository) {
    val colors = MaterialTheme.colorScheme
    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(24.dp), color = colors.surfaceContainer, border = BorderStroke(2.dp, colors.secondary.copy(alpha = 0.5f))) {
        FlowRow(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), Arrangement.SpaceBetween, Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
            val words = when (model.look) {
                LookOffer.Asking -> R.string.look_offer
                LookOffer.Painting -> R.string.look_painting
                LookOffer.Busy -> R.string.look_busy
            }
            Text(stringResource(words), Modifier.widthIn(max = 330.dp).padding(end = 10.dp).semantics { liveRegion = LiveRegionMode.Polite }, style = KidType.body)
            if (model.look != LookOffer.Painting) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Surface(onClick = { model.paintLook(maker) }, shape = CircleShape, color = colors.secondary, contentColor = colors.onSecondary) {
                        Box(Modifier.heightIn(min = 48.dp).padding(horizontal = 20.dp), Alignment.Center) { Text(stringResource(R.string.look_again), style = KidType.card.copy(fontSize = 17.sp)) }
                    }
                    SmallButton(stringResource(R.string.tell_not_now), { model.keepLook(maker) })
                }
            }
        }
    }
}

@Composable
private fun Step(number: Int, @StringRes title: Int, detail: String, @StringRes doneWords: Int, step: EveningStep, minHeight: Dp, showsHeld: Boolean = true, action: @Composable () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.large, color = colors.surfaceContainer) {
        val isPhone = isPhoneWindow()
        Row(Modifier.heightIn(min = minHeight).padding(horizontal = if (isPhone) 14.dp else 20.dp, vertical = if (isPhone) 12.dp else 14.dp), Arrangement.spacedBy(if (isPhone) 12.dp else 16.dp), Alignment.CenterVertically) {
            Box(Modifier.size(if (isPhone) 40.dp else 52.dp).clip(CircleShape).background(if (step.isDone) colors.primary else colors.surfaceContainerHighest), Alignment.Center) {
                if (step.isDone) Icon(KidIcons.Check, null, Modifier.size(28.dp), tint = colors.onPrimary) else Text(number.toString(), style = KidType.number.copy(fontSize = 24.sp))
            }
            // The button goes below the words when both don't fit beside each other.
            FlowRow(Modifier.weight(1f), Arrangement.SpaceBetween, Arrangement.spacedBy(10.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.padding(end = 12.dp)) {
                    Text(stringResource(title), Modifier.semantics { heading() }, style = KidType.section.copy(fontSize = 21.sp))
                    Text(detail, style = KidType.body, color = colors.onSurfaceVariant)
                    if (!step.isDone) step.pay?.let { Pay(it) }
                }
                when {
                    step.isDone -> Text(stringResource(doneWords), style = KidType.card.copy(fontSize = 17.sp), color = colors.primary)
                    step.isHeld && showsHeld -> Text(stringResource(R.string.tonight_held), Modifier.widthIn(max = 220.dp), style = KidType.body, color = colors.secondary)
                    else -> Box(Modifier.width(IntrinsicSize.Max)) { action() }
                }
            }
        }
    }
}

@Composable
private fun Pay(pay: StepPay) {
    FlowRow(Modifier.padding(top = 4.dp), Arrangement.spacedBy(14.dp)) {
        if (pay.coins > 0) Price(pay.coins, Money.Coins, 18.sp)
        if (pay.sparks > 0) Price(pay.sparks, Money.Sparks, 18.sp)
        if (pay.goldPoints > 0) {
            Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
                Price(pay.goldPoints, Money.Points, 18.sp)
                Text(stringResource(R.string.tonight_points_later), style = KidType.card.copy(fontSize = 18.sp), color = MaterialTheme.colorScheme.secondary)
            }
        }
    }
}

/** The sketch's room is 560 by 620. Everything in it is placed on that grid, and it fills the box like a photo. */
@Composable
private fun Bed(kid: String, next: Evening.Next, pet: String, petPicture: String?, modifier: Modifier, hasWords: Boolean = true) {
    val words = stringResource(R.string.tonight_in_bed, pet)
    BoxWithConstraints(modifier.clip(MaterialTheme.shapes.large).semantics { if (petPicture != null) contentDescription = words }) {
        val unit = max(maxWidth / 560, maxHeight / 620)
        Box(Modifier.align(Alignment.Center).requiredSize(unit * 560, unit * 620)) {
            WebPicture("file:///android_asset/bed/room.svg", null, Modifier.fillMaxSize(), ContentScale.FillBounds)
            // The blanket covers a cut-out's feet. A pet the family made has no picture here.
            if (petPicture != null) PetPicture("/$petPicture", Modifier.offset(unit * 153, unit * 238).size(unit * 254))
            WebPicture("file:///android_asset/bed/blanket.svg", null, Modifier.offset(unit * 37, unit * 391).size(unit * 486, unit * 203), ContentScale.FillBounds)
        }
        if (hasWords) Hello(kid, next, Modifier.padding(18.dp))
    }
}

@Composable
private fun Hello(kid: String, next: Evening.Next, modifier: Modifier) {
    val hello = stringResource(R.string.tonight_hello, kid)
    val line = stringResource(
        when (next) {
            Evening.Next.Teeth -> R.string.tonight_next_teeth
            Evening.Next.Pajamas -> R.string.tonight_next_pajamas
            Evening.Next.Story -> R.string.tonight_next_story
            Evening.Next.Sleep -> R.string.tonight_next_sleep
        },
    )
    Column(
        modifier.clip(RoundedCornerShape(20.dp, 20.dp, 20.dp, 4.dp)).background(Color.White).readAloud("$hello $line").padding(horizontal = 18.dp, vertical = 12.dp),
    ) {
        Text(hello, style = KidType.number, color = bubbleInk)
        Text(line, style = KidType.body, color = bubbleInk)
    }
}

private val bubbleInk = Color(0xFF12202C)

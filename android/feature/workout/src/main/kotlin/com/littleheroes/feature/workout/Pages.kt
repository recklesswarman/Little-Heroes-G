package com.littleheroes.feature.workout

import androidx.annotation.StringRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.KidColors
import com.littleheroes.core.pictures.KidQuietButton
import com.littleheroes.core.pictures.KidTab
import com.littleheroes.core.pictures.KidTabs
import com.littleheroes.core.pictures.PetPicture
import com.littleheroes.core.pictures.WebPicture
import com.littleheroes.core.pictures.groundShadow
import com.littleheroes.core.pictures.kidText
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.core.pictures.softEnd

private val label = Color(0xFF09141E)
private val waterBlue = Color(0xFF12456B)
private val meadow = Color(0xFF1F5F38)
private val speechInk = Color(0xFF12202C)
private val speechGreen = Color(0xFF1C8F4D)
private val fire = Color(0xFFFF8A5C)

private val big = RoundedCornerShape(30.dp)
private val medium = RoundedCornerShape(24.dp)

@get:StringRes
private val Pace.title
    get() = when (this) {
        Pace.Short -> R.string.workout_short
        Pace.Middle -> R.string.workout_middle
        Pace.Long -> R.string.workout_long
    }

/** The pages in the order a kid sees them. */
internal class Pages(
    private val model: WorkoutViewModel,
    private val state: WorkoutState,
    private val looks: List<MoveLook>,
    private val kidName: String,
    private val isWide: Boolean,
    private val isPhone: Boolean,
) {
    private val session = model.session
    private val moves = model.moves
    private val move = moves[state.move]
    private val look = looks[state.move]

    private fun dp(tablet: Int, phone: Int) = (if (isPhone) phone else tablet).dp
    private fun sp(tablet: Int, phone: Int) = (if (isPhone) phone else tablet).sp

    // Before

    @Composable
    fun ColumnScope.Start() = if (isPhone) PhoneStart() else BigStart()

    /** One page. The button stays in sight, but on a phone's side it would take too much of the page and stands at the end. */
    @Composable
    private fun ColumnScope.PhoneStart() {
        val scroll = rememberScrollState()
        val across = if (isWide) 4 else 2
        Column(Modifier.weight(1f).softEnd(scroll).verticalScroll(scroll), Arrangement.spacedBy(12.dp)) {
            Choices()
            Column(Modifier.selectableGroup(), Arrangement.spacedBy(10.dp)) {
                for (row in moves.chunked(across)) {
                    Row(Modifier.height(150.dp * LocalDensity.current.fontScale.coerceAtLeast(1f)), Arrangement.spacedBy(10.dp)) { for (each in row) Card(each) }
                }
            }
            Pays()
            HowMuch()
            if (isWide) Begin()
        }
        if (!isWide) Begin()
    }

    @Composable
    private fun Begin() = KidButton(
        if (state.isAll && state.move > 0) stringResource(R.string.workout_start_at, state.move + 1) else stringResource(R.string.workout_start),
        model::begin,
    )

    @Composable
    private fun HowMuch() {
        val seconds = state.pace.seconds
        Text(
            if (state.isAll) {
                val count = moves.size - state.move
                val minutes = ((count * seconds + (count - 1) * WorkoutSession.BREAK_SECONDS + 30) / 60).coerceAtLeast(1)
                pluralStringResource(R.plurals.workout_minutes, minutes, minutes)
            } else {
                pluralStringResource(R.plurals.workout_with, seconds, seconds, move.coach)
            },
            style = kidText(17.sp),
        )
    }

    @Composable
    private fun ColumnScope.BigStart() = TwoParts(isWide, 440, { Cards(it) }) {
        Column(it, Arrangement.SpaceBetween) {
            Choices()
            Column(Modifier.padding(top = 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
                Pays()
                Begin()
                HowMuch()
            }
        }
    }

    @Composable
    private fun Cards(modifier: Modifier) = Column(modifier.selectableGroup(), Arrangement.spacedBy(12.dp)) {
        for (row in moves.chunked(4)) {
            Row(Modifier.weight(1f), Arrangement.spacedBy(12.dp)) { for (each in row) Card(each) }
        }
    }

    @Composable
    private fun RowScope.Card(each: Move) {
        val colors = MaterialTheme.colorScheme
        val isDone = each.id in model.day.done
        val spoken = stringResource(if (isDone) R.string.workout_card_done else R.string.workout_card, each.index + 1, each.name)
        val isChosen = each.index == state.move
        Surface(
            selected = isChosen,
            onClick = { session.chooseMove(each.index) },
            modifier = Modifier.weight(1f).fillMaxHeight().semantics { contentDescription = spoken },
            shape = RoundedCornerShape(26.dp),
            color = colors.surfaceContainer,
            border = if (isChosen) BorderStroke(4.dp, colors.primary) else null,
        ) {
            Column(Modifier.clearAndSetSemantics {}) {
                Box(Modifier.weight(1f).fillMaxWidth().background(looks[each.index].ground)) {
                    Coach(each, Modifier.align(Alignment.BottomCenter).padding(start = 8.dp, top = 30.dp, end = 8.dp, bottom = 8.dp))
                    Mark(Modifier.padding(10.dp)) { Text("${each.index + 1}", color = Color.White, style = kidTitle(18.sp)) }
                    when {
                        isDone -> Mark(Modifier.align(Alignment.TopEnd).padding(10.dp), colors.primary) {
                            Icon(KidIcons.Check, null, Modifier.size(22.dp), tint = colors.onPrimary)
                        }
                        // On a phone it is low enough to stay above the coach's head.
                        each.isOfTheDay -> Mark(Modifier.align(Alignment.TopEnd).padding(dp(10, 6)), colors.secondary, dp(36, 24)) {
                            Text(stringResource(R.string.workout_today), Modifier.padding(horizontal = dp(12, 10)), color = colors.onSecondary, style = kidTitle(sp(16, 14)))
                        }
                    }
                }
                Text(each.name, Modifier.padding(horizontal = 12.dp, vertical = 9.dp), color = Color.White, style = kidTitle(sp(17, 16)), minLines = 2, maxLines = 2)
            }
        }
    }

    @Composable
    private fun Mark(modifier: Modifier, color: Color = label, least: Dp = 36.dp, content: @Composable () -> Unit) =
        Box(modifier.defaultMinSize(least, least).clip(CircleShape).background(color), Alignment.Center) { content() }

    @Composable
    private fun Choices() = Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        KidTabs(
            listOf(KidTab(true, stringResource(R.string.workout_all)), KidTab(false, stringResource(R.string.workout_one))),
            state.isAll, session::chooseAll, Modifier.fillMaxWidth(),
        )
        if (state.isAll) RexAsks() else OneMove()
        Text(stringResource(R.string.workout_how_long), Modifier.semantics { heading() }, style = kidTitle(19.sp))
        Row(Modifier.selectableGroup(), Arrangement.spacedBy(9.dp)) { for (pace in Pace.entries) PaceButton(pace) }
        if (state.pace == Pace.forLevel(model.day.level)) {
            Text(
                stringResource(R.string.workout_picked, stringResource(state.pace.title), kidName),
                color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(16.sp),
            )
        }
    }

    @Composable
    private fun RexAsks() = Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
        WebPicture("/assets/battle/rex-tip.webp", null, Modifier.size(92.dp, 104.dp))
        Text(
            stringResource(R.string.workout_ready_question, kidName),
            Modifier.background(Color.White, RoundedCornerShape(22.dp, 22.dp, 22.dp, 4.dp)).padding(18.dp, 14.dp),
            color = speechInk, style = kidTitle(20.sp),
        )
    }

    @Composable
    private fun OneMove() {
        val words: @Composable (Modifier) -> Unit = {
            Column(it, Arrangement.spacedBy(4.dp)) {
                Text(move.name, style = kidTitle(23.sp))
                Text(look.how, style = kidText(17.sp))
            }
        }
        val figure: @Composable (Modifier) -> Unit = {
            HeroFigure(poses[move.index], true, stringResource(R.string.workout_how_to, move.name), it.clip(medium).background(look.ground))
        }
        if (isWide && !isPhone) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                figure(Modifier.fillMaxWidth().height(108.dp))
                words(Modifier)
            }
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                figure(Modifier.size(dp(300, 120), dp(160, 120)))
                words(Modifier.weight(1f))
            }
        }
    }

    @Composable
    private fun RowScope.PaceButton(pace: Pace) {
        val colors = MaterialTheme.colorScheme
        val isOn = pace == state.pace
        Surface(
            selected = isOn,
            onClick = { model.choosePace(pace) },
            modifier = Modifier.weight(1f),
            shape = RoundedCornerShape(22.dp),
            color = if (isOn) colors.primary else colors.surfaceContainerHighest,
            contentColor = if (isOn) colors.onPrimary else colors.onSurface,
        ) {
            Column(Modifier.heightIn(min = 64.dp).padding(4.dp), Arrangement.Center, Alignment.CenterHorizontally) {
                Text(stringResource(pace.title), style = kidTitle(19.sp))
                Text(pluralStringResource(R.plurals.workout_seconds, pace.seconds, pace.seconds), style = kidText(16.sp))
            }
        }
    }

    /** What is still to earn today. */
    @Composable
    private fun Pays() = Panel(Modifier.fillMaxWidth()) {
        val toPay = if (state.isAll) moves.drop(state.move).filter { it.id !in model.day.done } else listOf(move).filter { it.id !in model.day.done }
        if (toPay.isEmpty()) {
            Text(stringResource(if (state.isAll) R.string.workout_paid_all else R.string.workout_paid), style = kidText(18.sp))
            return@Panel
        }
        Text(
            if (state.isAll) pluralStringResource(R.plurals.workout_left_to_earn, toPay.size, toPay.size) else stringResource(R.string.workout_you_earn),
            style = kidText(17.sp),
        )
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
            for (prize in prizes(state.pace.coins * toPay.size, state.pace.sparks * toPay.size, toPay.sumOf { state.pace.petXp(it, !state.isAll) })) {
                Row(Modifier.spoken(prize), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                    Icon(prize.icon, null, Modifier.size(28.dp), tint = prize.color)
                    Column {
                        Text(stringResource(R.string.workout_plus, prize.amount), color = prize.color, style = kidTitle(21.sp))
                        Text(stringResource(prize.name), style = kidText(16.sp))
                    }
                }
            }
        }
    }

    // During

    private val isHalf = state.stage == Stage.Go && state.left <= (state.pace.seconds + 1) / 2
    private val isOtherSide = isHalf && move.index == DIPLODOCUS

    @Composable
    fun ColumnScope.Moving() = TwoParts(isWide, if (isPhone) 440 else 530, {
        Column(it, Arrangement.spacedBy(dp(16, 8))) {
            Box(Modifier.weight(1f)) {
                CoachAndKid(isMoving = state.isRunning)
                Over()
            }
            Caption()
        }
    }) {
        Panel(it, Arrangement.SpaceBetween) {
            Column(verticalArrangement = Arrangement.spacedBy(dp(8, 2))) {
                Text(move.name, Modifier.semantics { heading() }, style = kidTitle(sp(30, 21)))
                Text(look.how, style = kidText(sp(19, 16)))
            }
            Clock()
            // On a phone's side the buttons come first, so that they are in sight.
            if (!(isPhone && isWide)) Tip()
            Row(Modifier.padding(top = dp(0, 8)), Arrangement.spacedBy(dp(10, 8))) {
                if (state.isRunning) Control(WorkoutIcons.Pause, R.string.workout_pause, session::pauseOrPlay) else Control(WorkoutIcons.Play, R.string.workout_play, session::pauseOrPlay)
                Control(WorkoutIcons.Again, R.string.workout_again, session::begin)
                if (state.isAll) Control(WorkoutIcons.Skip, R.string.workout_skip, session::skip)
            }
            if (isPhone && isWide) Tip()
        }
    }

    @Composable
    private fun Tip() = Row(Modifier.padding(top = dp(0, 8)), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Icon(KidIcons.Points, null, Modifier.size(dp(28, 22)), tint = MaterialTheme.colorScheme.secondary)
        Text(look.tip, style = kidText(sp(18, 15)))
    }

    @Composable
    private fun CoachAndKid(isMoving: Boolean) = Row(Modifier.fillMaxSize(), Arrangement.spacedBy(dp(14, 8))) {
        val coach = stringResource(R.string.workout_coach, move.coach)
        Box(Modifier.weight(1f).fillMaxHeight().clip(big).background(look.ground), BiasAlignment(0f, 0.3f)) {
            Coach(move, Modifier.padding(8.dp))
            NameTag(coach)
        }
        Box(Modifier.weight(1f).fillMaxHeight().clip(big).background(look.ground), Alignment.Center) {
            HeroFigure(
                if (isOtherSide) otherSide else poses[move.index], isMoving, stringResource(R.string.workout_how_to, move.name),
                Modifier.fillMaxSize().padding(16.dp),
            )
            NameTag(stringResource(R.string.workout_you))
        }
    }

    /** The dinosaur that shows the move, standing on the ground of its card. */
    @Composable
    private fun Coach(move: Move, modifier: Modifier) = PetPicture(move.picture, modifier.aspectRatio(1f).groundShadow())

    @Composable
    private fun BoxScope.NameTag(text: String) = Text(
        text, Modifier.align(Alignment.BottomStart).padding(dp(14, 6)).background(label, CircleShape).padding(dp(16, 10), dp(9, 4)),
        color = MaterialTheme.colorScheme.onSurface, style = kidTitle(sp(18, 14)),
    )

    /** What lies over the pictures: a wait for the coach, the countdown, or the other side. */
    @Composable
    private fun BoxScope.Over() {
        when {
            state.stage == Stage.Ready && state.count > 3 -> Banner(WorkoutIcons.Talk, R.string.workout_listen)
            state.stage == Stage.Ready -> Box(Modifier.matchParentSize().clip(big).background(Color(0x9E050F18)), Alignment.Center) {
                Text(
                    if (state.count > 0) "${state.count}" else stringResource(R.string.workout_go),
                    Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
                    color = MaterialTheme.colorScheme.secondary, style = kidTitle(sp(200, 110)), maxLines = 1,
                )
            }
            isOtherSide && state.left > (state.pace.seconds + 1) / 2 - 6 -> Banner(WorkoutIcons.Flip, R.string.workout_switch)
        }
    }

    @Composable
    private fun BoxScope.Banner(icon: ImageVector, @StringRes words: Int) {
        val colors = MaterialTheme.colorScheme
        Row(
            Modifier.align(Alignment.TopCenter).padding(dp(18, 8)).background(colors.secondary, CircleShape).padding(dp(28, 16), dp(14, 6))
                .semantics { liveRegion = LiveRegionMode.Polite },
            Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
        ) {
            Icon(icon, null, Modifier.size(dp(34, 22)), tint = colors.onSecondary)
            Text(stringResource(words), color = colors.onSecondary, style = kidTitle(sp(27, 17)))
        }
    }

    /** What the coach says, to read along or hear again. */
    @Composable
    private fun Caption() {
        val again = stringResource(R.string.workout_hear_again)
        Surface(
            onClick = session::repeatLast,
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(26.dp), color = Color.White, contentColor = speechInk,
        ) {
            Row(Modifier.heightIn(min = dp(98, 56)).padding(dp(24, 14), dp(14, 6)), Arrangement.spacedBy(dp(16, 10)), Alignment.CenterVertically) {
                Icon(WorkoutIcons.Talk, again, Modifier.size(dp(38, 26)), tint = speechGreen)
                Text(state.caption?.text.orEmpty(), style = kidTitle(sp(26, 16)))
            }
        }
    }

    @Composable
    private fun Clock() = Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        val colors = MaterialTheme.colorScheme
        val seconds = state.pace.seconds
        val size = if (isPhone) (if (isWide) 48.sp else 72.sp) else if (isWide) 150.sp else 120.sp
        Text("${state.left}", color = Color.White, style = kidTitle(size).copy(lineHeight = size), maxLines = 1)
        Text(
            stringResource(
                when {
                    !state.isRunning -> R.string.workout_paused
                    state.stage == Stage.Ready -> R.string.workout_get_ready
                    state.left <= 5 -> R.string.workout_almost
                    isOtherSide -> R.string.workout_other_side
                    isHalf -> R.string.workout_halfway
                    else -> R.string.workout_going
                },
            ),
            color = if (isOtherSide) colors.secondary else colors.onSurface, style = kidTitle(sp(22, 16)),
        )
        Box(Modifier.padding(top = dp(14, 4)).fillMaxWidth().height(dp(18, 10)).clip(CircleShape).background(colors.surfaceContainerHighest)) {
            Box(Modifier.fillMaxHeight().fillMaxWidth(state.left.toFloat() / seconds).background(colors.primary, CircleShape))
        }
    }

    @Composable
    private fun RowScope.Control(icon: ImageVector, @StringRes words: Int, onClick: () -> Unit) = Surface(
        onClick = onClick,
        modifier = Modifier.weight(1f),
        shape = RoundedCornerShape(26.dp),
        color = MaterialTheme.colorScheme.surfaceContainerHighest,
    ) {
        Column(Modifier.heightIn(min = dp(92, 60)).padding(4.dp, dp(8, 4)), Arrangement.spacedBy(dp(6, 2), Alignment.CenterVertically), Alignment.CenterHorizontally) {
            Icon(icon, null, Modifier.size(dp(32, 24)))
            Text(stringResource(words), style = kidTitle(sp(17, 15)), textAlign = TextAlign.Center)
        }
    }

    // Between

    @Composable
    fun ColumnScope.Water() = TwoParts(isWide, 450, {
        Column(
            it.clip(big).background(waterBlue).padding(dp(24, 12)), Arrangement.spacedBy(dp(16, 6), Alignment.CenterVertically), Alignment.CenterHorizontally,
        ) {
            Glass(if (isPhone) 0.42f else 1f)
            Text(stringResource(R.string.workout_water), Modifier.semantics { heading() }, color = Color.White, style = kidTitle(sp(40, 24)))
            Text(stringResource(R.string.workout_water_how), color = Color.White, style = kidText(sp(22, 16)), textAlign = TextAlign.Center)
            Text("${state.left}", color = Color.White, style = kidTitle(sp(120, 56)).let { if (isPhone) it.copy(lineHeight = 60.sp) else it }, maxLines = 1)
        }
    }) {
        val next = moves[state.move + 1]
        val nextLook = looks[next.index]
        Panel(it, Arrangement.SpaceBetween) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(stringResource(R.string.workout_next_up), style = kidText(sp(19, 16)))
                Text(next.name, Modifier.semantics { heading() }, style = kidTitle(sp(30, 21)))
            }
            Row(Modifier.padding(vertical = dp(0, 8)).fillMaxWidth().height(if (isPhone) (if (isWide) 78.dp else 140.dp) else if (isWide) 230.dp else 260.dp), Arrangement.spacedBy(12.dp)) {
                Box(Modifier.weight(1f).fillMaxHeight().clip(medium).background(nextLook.ground), Alignment.Center) { Coach(next, Modifier.padding(8.dp)) }
                HeroFigure(
                    poses[next.index], true, stringResource(R.string.workout_how_to, next.name),
                    Modifier.weight(1f).fillMaxHeight().clip(medium).background(nextLook.ground).padding(8.dp),
                )
            }
            Text(nextLook.how, style = kidText(sp(20, 16)))
            KidButton(stringResource(R.string.workout_im_ready), session::next, Modifier.padding(top = dp(0, 8)))
        }
    }

    // After

    @Composable
    fun ColumnScope.Done() = TwoParts(isWide, if (isPhone) 300 else 450, { Box(it) { CoachAndKid(isMoving = true) } }) {
        Ending(it, stringResource(R.string.workout_done), move.cheer.text.orEmpty()) {
            KidButton(stringResource(R.string.workout_another), { session.toStart((state.move + 1) % moves.size) })
            KidQuietButton(stringResource(R.string.workout_repeat), model::begin)
        }
    }

    @Composable
    fun ColumnScope.Trophy(onClose: () -> Unit) = TwoParts(isWide, if (isPhone) 380 else 480, { modifier ->
        Column(modifier.clip(big).background(meadow).padding(dp(20, 10)), Arrangement.spacedBy(dp(12, 6), Alignment.CenterVertically), Alignment.CenterHorizontally) {
            WebPicture(
                "/assets/icons/openmoji/1F3C6.svg", stringResource(R.string.workout_trophy_picture),
                Modifier.weight(1f, fill = false).heightIn(max = 230.dp).aspectRatio(1f),
            )
            for (row in moves.chunked(4)) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    for (each in row) {
                        Box(
                            (if (isPhone) Modifier.size(if (isWide) 48.dp else 56.dp) else Modifier.weight(1f).aspectRatio(1f)).clip(CircleShape).background(looks[each.index].ground)
                                .border(dp(5, 3), MaterialTheme.colorScheme.secondary, CircleShape),
                            Alignment.Center,
                        ) { Coach(each, Modifier.fillMaxSize(0.74f)) }
                    }
                }
            }
        }
    }) {
        Ending(it, stringResource(R.string.workout_trophy), stringResource(R.string.workout_trophy_how, kidName)) {
            KidButton(stringResource(R.string.workout_all_done), onClose)
            KidQuietButton(stringResource(R.string.workout_more), { session.toStart(0) })
        }
    }

    @Composable
    private fun Ending(modifier: Modifier, title: String, words: String, buttons: @Composable () -> Unit) =
        Column(modifier, Arrangement.spacedBy(dp(20, 12), Alignment.CenterVertically)) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(title, Modifier.semantics { heading() }, color = Color.White, style = kidTitle(sp(42, 26)))
                Text(words, style = kidText(sp(22, 17)))
            }
            EarnedNow()
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(54.dp).background(fire, CircleShape), Alignment.Center) { Icon(WorkoutIcons.Fire, null, Modifier.size(30.dp), tint = Color(0xFF3A1400)) }
                Column {
                    val days = model.day.daysInARow.coerceAtLeast(1)
                    Text(pluralStringResource(R.plurals.workout_row, days, days), style = kidTitle(21.sp))
                    Text(stringResource(R.string.workout_pet_happy), color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(17.sp))
                }
            }
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) { buttons() }
        }

    @Composable
    private fun EarnedNow() {
        val earned = model.earned
        if (!earned.isNothing) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                for (prize in prizes(earned.coins, earned.sparks, earned.petXp)) {
                    Panel(Modifier.weight(1f).spoken(prize)) {
                        Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(dp(4, 0)), Alignment.CenterHorizontally) {
                            Icon(prize.icon, null, Modifier.size(dp(38, 26)), tint = prize.color)
                            Text(stringResource(R.string.workout_plus, prize.amount), color = prize.color, style = kidTitle(sp(28, 21)))
                            Text(stringResource(prize.name), style = kidText(sp(17, 15)))
                        }
                    }
                }
            }
        }
        val note = when {
            earned.open > 0 -> R.string.workout_adding
            earned.hasFailed -> R.string.workout_failed
            earned.isWaiting -> R.string.workout_waiting
            earned.isNothing -> if (state.isAll) R.string.workout_paid_all else R.string.workout_paid
            else -> null
        }
        if (note != null) {
            Panel(Modifier.fillMaxWidth()) { Text(stringResource(note), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = kidText(20.sp)) }
        }
    }

    private companion object {
        /** The one move with two sides. */
        const val DIPLODOCUS = 6
    }
}

private class Prize(val amount: Long, val icon: ImageVector, val color: Color, @param:StringRes val name: Int)

@Composable
private fun prizes(coins: Long, sparks: Long, petXp: Long) = listOf(
    Prize(coins, KidIcons.Coins, MaterialTheme.colorScheme.tertiary, R.string.workout_coins),
    Prize(sparks, WorkoutIcons.Spark, MaterialTheme.colorScheme.secondary, R.string.workout_sparks),
    Prize(petXp, WorkoutIcons.Bolt, KidColors.spark, R.string.workout_pet_xp),
)

@Composable
private fun Modifier.spoken(prize: Prize): Modifier {
    val words = stringResource(R.string.workout_amount, prize.amount, stringResource(prize.name))
    return clearAndSetSemantics { contentDescription = words }
}

@Composable
private fun Panel(modifier: Modifier, arrangement: Arrangement.Vertical = Arrangement.spacedBy(14.dp), content: @Composable ColumnScope.() -> Unit) =
    Surface(modifier, shape = RoundedCornerShape(28.dp), color = MaterialTheme.colorScheme.surfaceContainer) {
        Column(if (isPhoneWindow()) Modifier.padding(14.dp, 12.dp) else Modifier.padding(20.dp, 18.dp), arrangement, content = content)
    }

private const val GLASS = "M22 12h76l-9 116H31z"

@Composable
private fun Glass(part: Float) = Canvas(Modifier.size(130.dp * part, 150.dp * part)) {
    fun path(data: String): Path = PathParser().parsePathString(data).toPath()
    scale(size.width / 120, size.height / 140, Offset.Zero) {
        drawPath(path(GLASS), Color(0xFFD6F0FF), alpha = 0.35f)
        drawPath(path("M27 52q16-12 33 0t33 0l-6 72H33z"), Color(0xFF5FBAFF))
        drawPath(path(GLASS), Color(0xFFE8F6FF), style = Stroke(6f, join = StrokeJoin.Round))
    }
}

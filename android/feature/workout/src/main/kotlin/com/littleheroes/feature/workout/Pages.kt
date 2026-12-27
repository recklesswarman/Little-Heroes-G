package com.littleheroes.feature.workout

import androidx.annotation.StringRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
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
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.KidColors
import com.littleheroes.core.pictures.KidQuietButton
import com.littleheroes.core.pictures.KidTab
import com.littleheroes.core.pictures.KidTabs
import com.littleheroes.core.pictures.WebPicture
import com.littleheroes.core.pictures.kidText
import com.littleheroes.core.pictures.kidTitle

private val night = Color(0xFF0A1420)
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
) {
    private val session = model.session
    private val moves = model.moves
    private val move = moves[state.move]
    private val look = looks[state.move]

    // Before

    @Composable
    fun ColumnScope.Start() = TwoParts(isWide, 440, { Cards(it) }) {
        Column(it, Arrangement.SpaceBetween) {
            Choices()
            Column(Modifier.padding(top = 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
                Pays()
                KidButton(
                    if (state.isAll && state.move > 0) stringResource(R.string.workout_start_at, state.move + 1) else stringResource(R.string.workout_start),
                    model::begin,
                )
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
                Box(Modifier.weight(1f).fillMaxWidth().clipToBounds().background(night)) {
                    // A little larger, because some pictures have light corners.
                    WebPicture(each.picture, null, Modifier.fillMaxSize().scale(1.1f), ContentScale.Crop)
                    Mark(Modifier.padding(10.dp)) { Text("${each.index + 1}", color = Color.White, style = kidTitle(18.sp)) }
                    when {
                        isDone -> Mark(Modifier.align(Alignment.TopEnd).padding(10.dp), colors.primary) {
                            Icon(KidIcons.Check, null, Modifier.size(22.dp), tint = colors.onPrimary)
                        }
                        each.isOfTheDay -> Mark(Modifier.align(Alignment.TopEnd).padding(10.dp), colors.secondary) {
                            Text(stringResource(R.string.workout_today), Modifier.padding(horizontal = 12.dp), color = colors.onSecondary, style = kidTitle(16.sp))
                        }
                    }
                }
                Text(each.name, Modifier.padding(horizontal = 12.dp, vertical = 9.dp), color = Color.White, style = kidTitle(17.sp), minLines = 2, maxLines = 2)
            }
        }
    }

    @Composable
    private fun Mark(modifier: Modifier, color: Color = label, content: @Composable () -> Unit) =
        Box(modifier.defaultMinSize(36.dp, 36.dp).clip(CircleShape).background(color), Alignment.Center) { content() }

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
        if (isWide) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                figure(Modifier.fillMaxWidth().height(108.dp))
                words(Modifier)
            }
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                figure(Modifier.size(300.dp, 160.dp))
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
    fun ColumnScope.Moving() = TwoParts(isWide, 530, {
        Column(it, Arrangement.spacedBy(16.dp)) {
            Box(Modifier.weight(1f)) {
                CoachAndKid(isMoving = state.isRunning)
                Over()
            }
            Caption()
        }
    }) {
        Panel(it, Arrangement.SpaceBetween) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(move.name, Modifier.semantics { heading() }, style = kidTitle(30.sp))
                Text(look.how, style = kidText(19.sp))
            }
            Clock()
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(KidIcons.Points, null, Modifier.size(28.dp), tint = MaterialTheme.colorScheme.secondary)
                Text(look.tip, style = kidText(18.sp))
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (state.isRunning) Control(WorkoutIcons.Pause, R.string.workout_pause, session::pauseOrPlay) else Control(WorkoutIcons.Play, R.string.workout_play, session::pauseOrPlay)
                Control(WorkoutIcons.Again, R.string.workout_again, session::begin)
                if (state.isAll) Control(WorkoutIcons.Skip, R.string.workout_skip, session::skip)
            }
        }
    }

    @Composable
    private fun CoachAndKid(isMoving: Boolean) = Row(Modifier.fillMaxSize(), Arrangement.spacedBy(14.dp)) {
        val coach = stringResource(R.string.workout_coach, move.coach)
        BoxWithConstraints(Modifier.weight(1f).fillMaxHeight().clip(big).background(night), Alignment.Center) {
            // Larger than its half, so the dinosaur is as tall as the kid.
            WebPicture(move.picture, null, Modifier.requiredSize(maxOf(maxWidth * 1.28f, maxHeight)), ContentScale.Crop)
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

    @Composable
    private fun BoxScope.NameTag(text: String) = Text(
        text, Modifier.align(Alignment.BottomStart).padding(14.dp).background(label, CircleShape).padding(16.dp, 9.dp),
        color = MaterialTheme.colorScheme.onSurface, style = kidTitle(18.sp),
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
                    color = MaterialTheme.colorScheme.secondary, style = kidTitle(200.sp), maxLines = 1,
                )
            }
            isOtherSide && state.left > (state.pace.seconds + 1) / 2 - 6 -> Banner(WorkoutIcons.Flip, R.string.workout_switch)
        }
    }

    @Composable
    private fun BoxScope.Banner(icon: ImageVector, @StringRes words: Int) {
        val colors = MaterialTheme.colorScheme
        Row(
            Modifier.align(Alignment.TopCenter).padding(18.dp).background(colors.secondary, CircleShape).padding(28.dp, 14.dp)
                .semantics { liveRegion = LiveRegionMode.Polite },
            Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
        ) {
            Icon(icon, null, Modifier.size(34.dp), tint = colors.onSecondary)
            Text(stringResource(words), color = colors.onSecondary, style = kidTitle(27.sp))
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
            Row(Modifier.heightIn(min = 98.dp).padding(24.dp, 14.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
                Icon(WorkoutIcons.Talk, again, Modifier.size(38.dp), tint = speechGreen)
                Text(state.caption?.text.orEmpty(), style = kidTitle(26.sp))
            }
        }
    }

    @Composable
    private fun Clock() = Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        val colors = MaterialTheme.colorScheme
        val seconds = state.pace.seconds
        Text("${state.left}", color = Color.White, style = kidTitle(if (isWide) 150.sp else 120.sp).copy(lineHeight = if (isWide) 150.sp else 120.sp), maxLines = 1)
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
            color = if (isOtherSide) colors.secondary else colors.onSurface, style = kidTitle(22.sp),
        )
        Box(Modifier.padding(top = 14.dp).fillMaxWidth().height(18.dp).clip(CircleShape).background(colors.surfaceContainerHighest)) {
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
        Column(Modifier.heightIn(min = 92.dp).padding(4.dp, 8.dp), Arrangement.spacedBy(6.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
            Icon(icon, null, Modifier.size(32.dp))
            Text(stringResource(words), style = kidTitle(17.sp), textAlign = TextAlign.Center)
        }
    }

    // Between

    @Composable
    fun ColumnScope.Water() = TwoParts(isWide, 450, {
        Column(
            it.clip(big).background(waterBlue).padding(24.dp), Arrangement.spacedBy(16.dp, Alignment.CenterVertically), Alignment.CenterHorizontally,
        ) {
            Glass()
            Text(stringResource(R.string.workout_water), Modifier.semantics { heading() }, color = Color.White, style = kidTitle(40.sp))
            Text(stringResource(R.string.workout_water_how), color = Color.White, style = kidText(22.sp), textAlign = TextAlign.Center)
            Text("${state.left}", color = Color.White, style = kidTitle(120.sp), maxLines = 1)
        }
    }) {
        val next = moves[state.move + 1]
        val nextLook = looks[next.index]
        Panel(it, Arrangement.SpaceBetween) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(stringResource(R.string.workout_next_up), style = kidText(19.sp))
                Text(next.name, Modifier.semantics { heading() }, style = kidTitle(30.sp))
            }
            Row(Modifier.fillMaxWidth().height(if (isWide) 230.dp else 260.dp), Arrangement.spacedBy(12.dp)) {
                WebPicture(next.picture, null, Modifier.weight(1f).fillMaxHeight().clip(medium).background(night), ContentScale.Crop)
                HeroFigure(
                    poses[next.index], true, stringResource(R.string.workout_how_to, next.name),
                    Modifier.weight(1f).fillMaxHeight().clip(medium).background(nextLook.ground).padding(8.dp),
                )
            }
            Text(nextLook.how, style = kidText(20.sp))
            KidButton(stringResource(R.string.workout_im_ready), session::next)
        }
    }

    // After

    @Composable
    fun ColumnScope.Done() = TwoParts(isWide, 450, { Box(it) { CoachAndKid(isMoving = true) } }) {
        Ending(it, stringResource(R.string.workout_done), move.cheer.text.orEmpty()) {
            KidButton(stringResource(R.string.workout_another), { session.toStart((state.move + 1) % moves.size) })
            KidQuietButton(stringResource(R.string.workout_repeat), model::begin)
        }
    }

    @Composable
    fun ColumnScope.Trophy(onClose: () -> Unit) = TwoParts(isWide, 480, { modifier ->
        Column(modifier.clip(big).background(meadow).padding(20.dp), Arrangement.spacedBy(12.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
            WebPicture(
                "/assets/icons/openmoji/1F3C6.svg", stringResource(R.string.workout_trophy_picture),
                Modifier.weight(1f, fill = false).heightIn(max = 230.dp).aspectRatio(1f),
            )
            for (row in moves.chunked(4)) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    for (each in row) {
                        WebPicture(
                            each.picture, null,
                            Modifier.weight(1f).aspectRatio(1f).clip(CircleShape).border(5.dp, MaterialTheme.colorScheme.secondary, CircleShape),
                            ContentScale.Crop,
                        )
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
        Column(modifier, Arrangement.spacedBy(20.dp, Alignment.CenterVertically)) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(title, Modifier.semantics { heading() }, color = Color.White, style = kidTitle(42.sp))
                Text(words, style = kidText(22.sp))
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
                        Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(4.dp), Alignment.CenterHorizontally) {
                            Icon(prize.icon, null, Modifier.size(38.dp), tint = prize.color)
                            Text(stringResource(R.string.workout_plus, prize.amount), color = prize.color, style = kidTitle(28.sp))
                            Text(stringResource(prize.name), style = kidText(17.sp))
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
        Column(Modifier.padding(20.dp, 18.dp), arrangement, content = content)
    }

private const val GLASS = "M22 12h76l-9 116H31z"

@Composable
private fun Glass() = Canvas(Modifier.size(130.dp, 150.dp)) {
    fun path(data: String): Path = PathParser().parsePathString(data).toPath()
    scale(size.width / 120, size.height / 140, Offset.Zero) {
        drawPath(path(GLASS), Color(0xFFD6F0FF), alpha = 0.35f)
        drawPath(path("M27 52q16-12 33 0t33 0l-6 72H33z"), Color(0xFF5FBAFF))
        drawPath(path(GLASS), Color(0xFFE8F6FF), style = Stroke(6f, join = StrokeJoin.Round))
    }
}

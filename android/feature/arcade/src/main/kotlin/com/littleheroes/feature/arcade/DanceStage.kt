package com.littleheroes.feature.arcade

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.kidText
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.feature.arcade.game.DanceRound

@Composable
internal fun Modifier.plainClick(onClick: () -> Unit): Modifier =
    clickable(remember { MutableInteractionSource() }, null, role = Role.Button, onClick = onClick)

@Composable
internal fun DanceStage(round: DanceRound, dance: Dance, stage: Stage) {
    val model = stage.model
    val move = dance.moves[round.move]
    val poser = remember(round) { Poser() }
    // The clock starts by itself: a dance has nothing to tap first.
    LaunchedEffect(round) { model.begin() }
    val name = stringResource(move.title)
    val text = stringResource(move.text)
    val frozen = stringResource(R.string.move_frozen)
    LaunchedEffect(round, round.move, round.frozen) { stage.say(if (round.frozen) frozen else "$name. $text") }
    Music(stage, dance.beat, isOn = !round.frozen)

    val isPhone = isPhoneWindow()
    Scene(R.drawable.arcade_scene_dance)
    val card = @Composable { at: Modifier ->
        Column(
            at.background(ArcadeColors.glass, RoundedCornerShape(28.dp))
                .then(if (isPhone) Modifier.padding(horizontal = 16.dp, vertical = if (stage.isWide) 8.dp else 16.dp) else Modifier.padding(start = 28.dp, end = 28.dp, top = 24.dp, bottom = 28.dp)),
            Arrangement.spacedBy(if (isPhone) 6.dp else 14.dp),
        ) {
            Column(Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(if (isPhone) 4.dp else 10.dp)) {
                Text(name, style = kidTitle(if (isPhone) 26.sp else 38.sp))
                Text(text, style = kidText(if (isPhone) 18.sp else 22.sp))
                Text(stringResource(move.power), color = MaterialTheme.colorScheme.secondary, style = kidTitle(18.sp))
            }
            Bar(round.clock.seconds.toFloat() / round.moveSeconds, MaterialTheme.colorScheme.tertiary)
        }
    }
    val groove = @Composable { at: Modifier ->
        Row(
            at.background(ArcadeColors.glass, RoundedCornerShape(28.dp)).padding(horizontal = if (isPhone) 14.dp else 20.dp, vertical = if (isPhone) 8.dp else 16.dp),
            Arrangement.spacedBy(if (isPhone) 12.dp else 20.dp), Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f), Arrangement.spacedBy(7.dp)) {
                Text(
                    if (round.superReady) stringResource(R.string.move_super_groove) else stringResource(R.string.move_groove, round.groove),
                    style = kidTitle(19.sp),
                )
                Bar(round.groove / 100f, ArcadeColors.spark, height = 20.dp)
            }
            val isLast = round.move == round.moves - 1
            GlassButton(stringResource(if (isLast) R.string.move_finish else R.string.move_next), color = Color.White, ink = ArcadeColors.sayInk, onClick = round::next)
        }
    }
    Column(Modifier.fillMaxSize().padding(edge()), Arrangement.spacedBy(if (isPhone) 8.dp else 16.dp)) {
        if (stage.isWide) {
            Row(Modifier.weight(1f), Arrangement.spacedBy(24.dp)) {
                BoxWithConstraints(Modifier.weight(1f).fillMaxHeight(), Alignment.Center) {
                    PetPicture(stage.pet, minOf(maxWidth, maxHeight, 440.dp), Modifier.posed(poser))
                }
                Column(Modifier.weight(1.05f).fillMaxHeight().then(if (isPhone) Modifier else Modifier.padding(top = 16.dp, end = 16.dp)), Arrangement.SpaceBetween) {
                    card(Modifier.fillMaxWidth())
                    groove(Modifier.fillMaxWidth())
                }
            }
        } else {
            card(Modifier.fillMaxWidth())
            BoxWithConstraints(Modifier.weight(1f).fillMaxWidth(), Alignment.Center) {
                PetPicture(stage.pet, minOf(maxWidth, maxHeight, 560.dp), Modifier.posed(poser))
            }
            groove(Modifier.fillMaxWidth())
        }
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(if (isPhone) 8.dp else 16.dp)) {
            val at = Modifier.weight(1f).heightIn(min = if (isPhone && stage.isWide) 52.dp else if (isPhone) 72.dp else 104.dp)
            val beat = { pose: Pose ->
                round.beat()
                poser.strike(pose)
            }
            ColorPad(stringResource(R.string.move_bounce), ArcadeColors.green, Color(0xFF003919), false, { beat(Pose.Up) }, at)
            ColorPad(stringResource(R.string.move_twirl), ArcadeColors.blue, Color.White, false, { beat(Pose.Spin) }, at)
            ColorPad(stringResource(R.string.move_strike), ArcadeColors.yellow, Color(0xFF3A2D00), false, { beat(Pose.Grow) }, at)
            ColorPad(
                stringResource(R.string.move_super),
                if (round.superReady) ArcadeColors.spark else MaterialTheme.colorScheme.surfaceContainerHighest,
                if (round.superReady) Color(0xFF3A1A52) else Color(0xFF93A3B0), false,
                { round.superMove(); poser.strike(Pose.Spin) }, at, enabled = round.superReady,
            )
        }
    }
    if (round.frozen) {
        Column(Modifier.fillMaxSize().background(Color(0xED1C5C86)).pointerInput(Unit) {}, Arrangement.spacedBy(22.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
            BoxWithConstraints(Modifier.weight(1f, fill = false)) { PetPicture(stage.pet, minOf(maxHeight, 300.dp)) }
            Text(frozen, color = Color.White, style = kidTitle(if (isPhone) 38.sp else 54.sp), textAlign = TextAlign.Center)
            Text(stringResource(R.string.move_hold), color = Color.White, style = kidText(22.sp), textAlign = TextAlign.Center)
            KidButton(stringResource(R.string.move_go), round::unfreeze, Modifier.width(300.dp))
        }
    }
}


package com.littleheroes.feature.brushing

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberSliderState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.max
import com.littleheroes.core.data.BrushingReward
import com.littleheroes.core.data.BrushingReward.Pay
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.rememberReducedMotion
import com.littleheroes.core.pictures.WebPicture
import com.littleheroes.feature.brushing.battle.BattleData
import com.littleheroes.feature.brushing.battle.Stage
import java.util.Locale
import kotlin.math.roundToInt

// Before

@Composable
internal fun BoxScope.ReadyPage(model: BrushingViewModel, backText: String, onBack: () -> Unit, askCamera: () -> Unit) {
    val setup = model.setup ?: return
    val villain = model.villain ?: return
    val u = LocalUnits.current
    Box(Modifier.safeDrawingPadding().padding(u.of(20, 10), u.of(18, 10))) { RoundButton(KidIcons.Back, backText, onBack) }
    if (model.isCameraRefused) {
        Panel(stringResource(R.string.brushing_camera_refused)) {
            Words(stringResource(R.string.brushing_camera_refused_how))
            WideButton(stringResource(R.string.brushing_play_without), model::startWithoutCamera, Modifier.fillMaxWidth(), BattleIcons.Play, Tone.Go, true)
            WideButton(stringResource(R.string.brushing_camera_again), askCamera, Modifier.fillMaxWidth(), KidIcons.Camera)
        }
        return
    }
    Panel(stringResource(R.string.brushing_beat, villain.name)) {
        Words(stringResource(R.string.brushing_how))
        if (setup.floss) Words(stringResource(R.string.brushing_floss_first), Inks.gold)
        if (model.isPicking) {
            Villains(model)
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(u.of(12, 8))) {
                if (model.hasCamera) Choice(KidIcons.Camera, stringResource(R.string.brushing_with_camera), stringResource(R.string.brushing_with_camera_how), Tone.Go, askCamera)
                Choice(
                    BattleIcons.Play, stringResource(if (model.hasCamera) R.string.brushing_without_camera else R.string.brushing_start), stringResource(R.string.brushing_start_how),
                    if (model.hasCamera) Tone.Plain else Tone.Go, model::startWithoutCamera,
                )
                val isTogether = model.mateId != null
                Choice(
                    BattleIcons.Pair,
                    if (isTogether) stringResource(R.string.brushing_both, setup.kid.name, model.mateName ?: stringResource(R.string.brushing_guest_short)) else stringResource(R.string.brushing_together),
                    stringResource(if (isTogether) R.string.brushing_both_how else R.string.brushing_together_how),
                    if (isTogether) Tone.Gold else Tone.Plain, model::toggleMate, isTogether,
                )
            }
            if (model.mateId != null) Mates(model)
        }
        WideButton(stringResource(if (model.isPicking) R.string.brushing_picked else R.string.brushing_pick), { model.isPicking = !model.isPicking }, Modifier.fillMaxWidth())
    }
}

@Composable
private fun Mates(model: BrushingViewModel) {
    val u = LocalUnits.current
    FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(u.of(10, 6)), Arrangement.spacedBy(u.of(10, 6)), Alignment.CenterVertically) {
        Text(stringResource(R.string.brushing_who), Modifier.padding(end = 8.dp), Color.White, style = title(18, 15))
        val people = model.setup?.others.orEmpty().map { it.id to it.name } + (GUEST to stringResource(R.string.brushing_guest))
        for ((id, name) in people) {
            val isOn = id == model.mateId
            Box(
                Modifier.clip(CircleShape).background(if (isOn) Inks.gold else Inks.plain)
                    .selectable(isOn, role = Role.RadioButton) { model.chooseMate(id) }.heightIn(min = u.of(56, 48)).padding(horizontal = u.of(24, 16)),
                Alignment.Center,
            ) { Text(name, color = if (isOn) Inks.onGold else Color.White, style = title(18, 15)) }
        }
    }
}

@Composable
private fun Villains(model: BrushingViewModel) {
    val gap = LocalUnits.current.of(9, 6)
    Column(verticalArrangement = Arrangement.spacedBy(gap)) {
        val across = if (LocalUnits.current.isPhone) 3 else 4 // So that no name is broken.
        for (row in model.setup?.villains.orEmpty().chunked(across)) {
            Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                for (one in row) VillainButton(BattleData.villains[one.index].pic, one.picture, one.name, one.id == model.villain?.id) { model.pick(one) }
                repeat(across - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

// The villain opens the battle

/** Under the song video, so nothing of it is over the player. A tap anywhere skips. */
@Composable
internal fun TapToSkip(model: BrushingViewModel) {
    Box(Modifier.fillMaxSize().pointerInput(model) { detectTapGestures { model.startBattle() } })
}

@Composable
internal fun BoxScope.OpeningPage(model: BrushingViewModel, onStop: () -> Unit) {
    val u = LocalUnits.current
    Box(Modifier.align(Alignment.TopStart).safeDrawingPadding().padding(u.of(20, 10), u.of(18, 10))) {
        RoundButton(BattleIcons.Close, stringResource(R.string.brushing_stop), onStop)
    }
    // On a wide screen it stands aside, so it covers no warrior.
    Box(Modifier.align(if (u.isWide) Alignment.BottomEnd else Alignment.BottomCenter).safeDrawingPadding().padding(u.of(20, 12))) {
        WideButton(stringResource(R.string.brushing_skip), model::startBattle, icon = BattleIcons.Next, tone = Tone.Go, isBig = true)
    }
}

// The song before the battle

@Composable
internal fun BoxScope.SongPage(model: BrushingViewModel, stage: Stage, onStop: () -> Unit) {
    val u = LocalUnits.current
    Row(Modifier.align(Alignment.TopCenter).safeDrawingPadding().fillMaxWidth().padding(u.of(20, 10), u.of(18, 10)), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        RoundButton(BattleIcons.Close, stringResource(R.string.brushing_stop_song), onStop)
        Text(stringResource(R.string.brushing_get_ready), Modifier.weight(1f).padding(end = u.of(64, 48)).semantics { heading() }, Color.White, style = title(38, 20), textAlign = TextAlign.Center)
    }
    val top = max((stage.songBig.y * u.unit).dp, 64.dp + u.top)
    val end = top + songSize(stage, u, isBig = true).height + 60.dp
    Row(
        (
            if (u.isPhone && u.isWide) {
                Modifier.align(Alignment.TopStart).offset(songBeside(stage, u).second, top + 60.dp).width(BESIDE)
            } else {
                Modifier.align(Alignment.TopCenter).offset(y = end).padding(horizontal = 10.dp).widthIn(max = u.of(620, 330)).fillMaxWidth()
            }
        )
            .clip(CircleShape).background(Inks.glass).heightIn(min = u.of(84, 56)).padding(start = u.of(26, 16), end = u.of(14, 8), top = 6.dp, bottom = 6.dp),
        Arrangement.spacedBy(u.of(18, 10)), Alignment.CenterVertically,
    ) {
        Text(stringResource(R.string.brushing_battle_in, model.introLeft), color = Color.White, style = title(26, 16), maxLines = 1)
        Track(1f - model.introLeft.toFloat() / model.introTotal, Inks.gold, Modifier.weight(1f))
        WideButton(stringResource(R.string.brushing_skip), model::startBattle, icon = BattleIcons.Next, tone = Tone.Go)
    }
}

@Composable
internal fun SongMute(model: BrushingViewModel) {
    val isOff = model.isSongMuted
    RoundButton(
        if (isOff) BattleIcons.SoundOff else BattleIcons.Sound, stringResource(if (isOff) R.string.brushing_song_loud else R.string.brushing_song_mute),
        model::muteSong,
    )
}

/** How loud the song is, in steps of 5. */
@Composable
internal fun SongVolume(model: BrushingViewModel, modifier: Modifier, back: Color) {
    val u = LocalUnits.current
    val name = stringResource(R.string.brushing_song_volume)
    val slider = rememberSliderState(model.songVolume.toFloat(), trackRange = 0f..100f)
    // The mute button moves it too.
    LaunchedEffect(model.songVolume) { slider.value = model.songVolume.toFloat() }
    Row(
        modifier.clip(CircleShape).background(back).heightIn(min = u.of(62, 48)).padding(horizontal = u.of(20, 14)),
        Arrangement.spacedBy(u.of(12, 8)), Alignment.CenterVertically,
    ) {
        Text(name, Modifier.clearAndSetSemantics {}, Color.White, style = title(17, 13), maxLines = 1)
        Slider(
            slider,
            {
                model.turnSong((it / 5).roundToInt() * 5)
                slider.value = model.songVolume.toFloat()
            },
            Modifier.weight(1f).semantics { contentDescription = name },
            colors = SliderDefaults.colors(thumbColor = Inks.go, activeTrackColor = Inks.go, inactiveTrackColor = Color(0xFF4A5865)),
        )
        Text(
            stringResource(R.string.brushing_percent, model.songVolume), Modifier.widthIn(min = u.of(56, 38)).clearAndSetSemantics {}, Color.White,
            style = title(17, 13).copy(fontFeatureSettings = "tnum"), textAlign = TextAlign.End, maxLines = 1,
        )
    }
}

// During

@Composable
internal fun BoxScope.PlayPage(model: BrushingViewModel, onStop: () -> Unit) {
    val u = LocalUnits.current
    val hud = model.hud
    Column(Modifier.safeDrawingPadding().padding(horizontal = u.of(20, 10)).padding(top = u.of(18, 10))) {
        TopRow(model, onStop)
        // On an upright phone they keep to the room that the song leaves.
        Row(Modifier.padding(top = u.of(14, 8)).width(if (u.isNarrow) u.beside ?: ((424 * u.unit).dp - 18.dp) else u.of(330, 210)), Arrangement.spacedBy(u.of(8, 4))) {
            if (!u.isNarrow) WebPicture("/assets/battle/rex-tip.webp", null, Modifier.width(u.of(76, 42)))
            Column(Modifier.padding(top = if (u.isNarrow) 0.dp else u.of(8, 4)), Arrangement.spacedBy(u.of(8, 5))) {
                if (u.isNarrow) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Clock(model, 38.dp)
                        WebPicture("/assets/battle/rex-tip.webp", null, Modifier.height(38.dp))
                    }
                }
                val round = u.of(22, 14)
                Text(
                    tip(model),
                    Modifier.background(if (!hud.isBrushing && !model.isPaused) Inks.warn else Color.White, RoundedCornerShape(4.dp, round, round, round))
                        .padding(u.of(17, 10), u.of(12, 7)).semantics { liveRegion = LiveRegionMode.Polite },
                    Color(0xFF12202C), style = title(20, 13),
                )
                if (u.isPhone && hud.starSeconds > 0) {
                    StarBox(hud, Modifier.fillMaxWidth())
                } else if (hud.combo > 4 && !model.isFlossing) {
                    Row(
                        Modifier.clip(CircleShape).background(Inks.glass).heightIn(min = u.of(44, 30)).padding(horizontal = u.of(14, 9)),
                        Arrangement.spacedBy(6.dp), Alignment.CenterVertically,
                    ) {
                        Icon(BattleIcons.Flame, null, Modifier.size(u.of(30, 22)), Inks.warn)
                        Text(pluralStringResource(R.plurals.brushing_combo, hud.combo, hud.combo), color = Inks.warn, style = title(21, 14))
                    }
                } else {
                    // Until a combo takes its place.
                    model.setup?.weaponName?.let { name ->
                        Text(
                            stringResource(R.string.brushing_your_weapon, name),
                            Modifier.clip(CircleShape).background(Inks.glass).padding(horizontal = u.of(14, 9), vertical = u.of(8, 5)),
                            Color.White, style = title(21, 14), maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }
    }
    if (hud.starSeconds > 0 && !u.isPhone) StarBox(hud, Modifier.align(Alignment.TopCenter).safeDrawingPadding().offset(if (u.isWide) -u.of(60, 40) else 0.dp, if (u.isWide) u.of(96, 72) else u.of(312, 190)).width(u.of(380, 250)))
    Row(
        Modifier.align(Alignment.BottomCenter).safeDrawingPadding().fillMaxWidth().padding(u.of(20, 12)),
        if (model.isFlossing) Arrangement.End else Arrangement.SpaceBetween,
    ) {
        if (model.isFlossing) {
            WideButton(stringResource(R.string.brushing_flossed), model::doneFlossing, icon = KidIcons.Check, tone = Tone.Go, isBig = true)
        } else {
            val isReady = hud.blast >= 100
            PowerButton(
                BattleIcons.Drop, stringResource(R.string.brushing_blast),
                if (isReady) stringResource(R.string.brushing_blast_ready) else stringResource(R.string.brushing_blast_part, hud.blast),
                hud.blast / 100f, if (isReady) Color.White else Color(0xFF5FBAFF), if (isReady) Color(0xFF5FBAFF) else Color(0xFF12283A),
                if (isReady) Color(0xFF00263D) else Color.White, model::blast,
            )
            val isUp = hud.shieldUp > 0
            PowerButton(
                BattleIcons.Shield, if (isUp) hud.shieldUp.toString() else stringResource(R.string.brushing_shield),
                when {
                    isUp -> stringResource(R.string.brushing_shield_up, hud.shieldUp)
                    hud.shield >= 40 -> stringResource(R.string.brushing_shield_ready)
                    else -> stringResource(R.string.brushing_shield_part, hud.shield)
                },
                if (isUp) hud.shieldPart else hud.shield / 100f, Color(0xFF8FF0B0),
                if (isUp) Color(0xFFE8F6FF) else if (hud.shield >= 40) Color(0xFF1C7A43) else Color(0xFF12283A),
                if (isUp) Color(0xFF0B2338) else Color.White, model::shield,
            )
        }
    }
}

@Composable
private fun TopRow(model: BrushingViewModel, onStop: () -> Unit) {
    val u = LocalUnits.current
    val high = u.of(64, 48)
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(u.of(10, 6)), Alignment.CenterVertically) {
        RoundButton(BattleIcons.Close, stringResource(R.string.brushing_stop), onStop)
        val part = if (model.isFlossing) model.seconds.toFloat() / model.total else model.hud.hp
        val percent = (part * 100).roundToInt()
        val name = when {
            model.isFlossing -> stringResource(R.string.brushing_bugs)
            model.isGolden -> stringResource(R.string.brushing_golden, model.villain?.name.orEmpty())
            else -> model.villain?.name.orEmpty()
        }
        val spoken = stringResource(R.string.brushing_left, name, percent)
        Column(
            Modifier.weight(1f).height(high).clip(CircleShape).background(Inks.glass).padding(horizontal = u.of(22, 14)).clearAndSetSemantics { contentDescription = spoken },
            Arrangement.spacedBy(u.of(5, 3), Alignment.CenterVertically),
        ) {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
                Text(name, Modifier.weight(1f), Color.White, style = title(18, 13), maxLines = 1, overflow = TextOverflow.Ellipsis)
                // The bar says it too, and an upright phone needs the room for the name.
                if (!u.isNarrow) Text(stringResource(R.string.brushing_percent, percent), color = Color.White, style = title(18, 13))
            }
            Track(part, if (part > 0.5) Color(0xFFFF7A6B) else if (part > 0.2) Inks.warn else Inks.go)
        }
        if (!u.isNarrow) Clock(model, high)
        RoundButton(BattleIcons.Options, stringResource(R.string.brushing_options), { model.openOptions(true) })
        RoundButton(
            if (model.isPaused) BattleIcons.Play else BattleIcons.Pause, stringResource(if (model.isPaused) R.string.brushing_play else R.string.brushing_pause),
            { model.pause(!model.isPaused) },
        )
    }
}

@Composable
private fun Clock(model: BrushingViewModel, high: Dp) {
    Box(Modifier.height(high).clip(CircleShape).background(Inks.glass).padding(horizontal = LocalUnits.current.of(22, 12)), Alignment.Center) {
        Text(String.format(Locale.ROOT, "%d:%02d", model.seconds / 60, model.seconds % 60), color = Color.White, style = title(40, 22).copy(fontFeatureSettings = "tnum"), maxLines = 1)
    }
}

/** What Rex says, or else where to brush now. */
@Composable
private fun tip(model: BrushingViewModel): String {
    val hud = model.hud
    val part = model.seconds.toFloat() / model.total
    val places = stringArrayResource(R.array.brushing_places)
    return when {
        model.isPaused -> stringResource(R.string.brushing_paused)
        hud.caption.isNotEmpty() -> hud.caption
        model.isFlossing -> stringResource(if (part > 0.5) R.string.brushing_floss_start else R.string.brushing_floss_half)
        !hud.isBrushing -> stringResource(R.string.brushing_keep_on)
        part > 0.75 -> places[0]
        part > 0.5 -> places[1]
        part > 0.25 -> places[2]
        part > 0.083 -> places[3]
        else -> places[4]
    }
}

@Composable
private fun StarBox(hud: Hud, modifier: Modifier) {
    val u = LocalUnits.current
    Row(
        modifier.clip(RoundedCornerShape(u.of(26, 18))).background(Inks.gold).padding(u.of(18, 12), u.of(12, 8)),
        Arrangement.spacedBy(u.of(14, 8)), Alignment.CenterVertically,
    ) {
        if (!u.isPhone) Icon(KidIcons.Points, null, Modifier.size(u.of(30, 22)), Inks.onGold)
        Column(Modifier.weight(1f), Arrangement.spacedBy(6.dp)) {
            Text(stringResource(R.string.brushing_star), color = Inks.onGold, style = title(22, 15))
            Track(hud.starHits / 8f, Color(0xFF1C8F4D), back = Color(0x473A2400))
        }
        Text(hud.starSeconds.toString(), color = Inks.onGold, style = title(37, 25))
    }
}

@Composable
internal fun BoxScope.OptionsPage(model: BrushingViewModel, askCamera: () -> Unit) {
    Panel(
        stringResource(R.string.brushing_options),
        corner = { RoundButton(BattleIcons.Close, stringResource(R.string.brushing_close_options), { model.openOptions(false) }, back = Inks.plain) },
    ) {
        val gap = Arrangement.spacedBy(LocalUnits.current.of(10, 6))
        SmallTitle(stringResource(R.string.brushing_song_and_sounds))
        if (model.hasSongs) Row { Toggle(BattleIcons.Note, stringResource(if (model.isSongOn) R.string.brushing_song_on else R.string.brushing_song_off), model.isSongOn, onClick = model::toggleSong) }
        if (model.hasSongs && model.isSongOn) SongVolume(model, Modifier.fillMaxWidth(), Inks.plain)
        Row(Modifier.fillMaxWidth(), gap) {
            Loudness(R.array.brushing_voices, model.voice, model::nextVoice)
            Loudness(R.array.brushing_sounds, model.loud, model::nextLoud)
            Toggle(BattleIcons.Drum, stringResource(if (model.hasBeat) R.string.brushing_beat_on else R.string.brushing_beat_off), model.hasBeat, onClick = model::toggleBeat)
        }
        if (model.hasCamera) {
            SmallTitle(stringResource(R.string.brushing_camera))
            Row(Modifier.fillMaxWidth(), gap) {
                val isOn = model.isCameraOn
                Toggle(KidIcons.Camera, stringResource(if (isOn) R.string.brushing_camera_on else R.string.brushing_camera_off), isOn, onClick = if (isOn) model::stopCamera else askCamera)
                if (model.canFlip) Toggle(BattleIcons.Flip, stringResource(if (model.isFront) R.string.brushing_front else R.string.brushing_back), false, onClick = model::flipCamera)
            }
            if (model.isCameraRefused) Words(stringResource(R.string.brushing_camera_refused_how))
        }
        SmallTitle(stringResource(R.string.brushing_switch))
        Villains(model)
    }
}

@Composable
private fun RowScope.Loudness(names: Int, level: Int, onClick: () -> Unit) =
    Toggle(if (level == 0) BattleIcons.SoundOff else BattleIcons.Sound, stringArrayResource(names)[level], level > 0, level == 1, onClick)

// After

@Composable
internal fun BoxScope.WinPage(model: BrushingViewModel, ways: Ways) {
    val setup = model.setup ?: return
    val u = LocalUnits.current
    val isTogether = model.mateId != null
    Panel(
        stringResource(if (isTogether) R.string.brushing_won_both else R.string.brushing_won),
        foot = {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(u.of(10, 6))) {
                WideButton(stringResource(R.string.brushing_fight_again), model::again, Modifier.weight(1f), BattleIcons.Again)
                if (ways.trophy != null) WideButton(stringResource(R.string.brushing_my_trophy), ways.trophy, Modifier.weight(1f), BattleIcons.Trophy)
            }
            val story = ways.story?.takeIf { model.isEvening }
            if (story != null) {
                WideButton(stringResource(R.string.brushing_story), story, Modifier.fillMaxWidth(), BattleIcons.Moon, Tone.Go, true)
            } else {
                WideButton(ways.backText, ways.back, Modifier.fillMaxWidth(), BattleIcons.Next, Tone.Go, true)
            }
        },
    ) {
        // The battle behind this panel shows the drawn one, also when there is no picture of its own.
        rememberOwnPicture(model.villain?.picture)?.let {
            Image(it, null, Modifier.align(Alignment.CenterHorizontally).height(u.of(170, 96)).clip(RoundedCornerShape(u.of(22, 14))).testTag(OWN_PICTURE), contentScale = ContentScale.Fit)
        }
        Words(stringResource(R.string.brushing_clean, model.villain?.name.orEmpty()))
        val rewards = model.rewards
        val mine = rewards?.firstOrNull()
        if (mine == null) {
            Words(stringResource(R.string.brushing_counting), Inks.gold)
        } else {
            Prizes(mine)
        }
        if (setup.rinse) Rinse(setup.hasRinsed, model::rinsed)
        if (mine != null) News(mine, rewards.getOrNull(1), isTogether, model.isGolden)
    }
}

@Composable
private fun Prizes(mine: BrushingReward) {
    val u = LocalUnits.current
    when (mine.pay) {
        Pay.Paid -> Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(u.of(12, 6))) {
            Prize(KidIcons.Coins, Inks.coin, mine.coins, R.plurals.brushing_coins, countsUp = true)
            Prize(BattleIcons.Bolt, Inks.xp, mine.xp, R.plurals.brushing_xp)
            Prize(BattleIcons.Spark, Inks.warn, mine.sparks, R.plurals.brushing_sparks)
        }
        Pay.Waiting -> Words(stringResource(R.string.brushing_pay_later), Inks.gold)
        Pay.AlreadyPaid -> Words(stringResource(R.string.brushing_pay_done), Inks.gold)
        Pay.WaitsForParent -> Words(stringResource(R.string.brushing_pay_parent), Inks.gold)
        Pay.Failed -> Words(stringResource(R.string.brushing_pay_failed), Inks.gold)
    }
}

@Composable
private fun RowScope.Prize(icon: ImageVector, color: Color, amount: Long, name: Int, countsUp: Boolean = false) {
    val u = LocalUnits.current
    val isCalm = rememberReducedMotion()
    val shown = remember { Animatable(if (countsUp && !isCalm) 0f else amount.toFloat()) }
    LaunchedEffect(amount) { shown.animateTo(amount.toFloat(), tween(900)) }
    Row(
        Modifier.weight(1f).clip(RoundedCornerShape(u.of(28, 18))).background(Color(0xFF16212B)).padding(6.dp, u.of(14, 9)).semantics(mergeDescendants = true) {},
        Arrangement.spacedBy(u.of(10, 5), Alignment.CenterHorizontally), Alignment.CenterVertically,
    ) {
        Icon(icon, null, Modifier.size(u.of(30, 22)), color)
        Column {
            Text(stringResource(R.string.brushing_plus, shown.value.roundToInt()), color = color, style = title(25, 18), maxLines = 1)
            Text(pluralStringResource(name, amount.toInt()), color = Inks.onPlain, style = words(16, 13))
        }
    }
}

@Composable
private fun Rinse(isDone: Boolean, onRinsed: () -> Unit) {
    val u = LocalUnits.current
    val ink = Color(0xFFCCE5FF)
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(u.of(24, 18))).background(Color(0xFF003351))
            .toggleable(isDone, role = Role.Checkbox) { if (!isDone) onRinsed() }.heightIn(min = u.of(62, 48)).padding(horizontal = u.of(22, 14)),
        Arrangement.spacedBy(u.of(14, 9)), Alignment.CenterVertically,
    ) {
        Icon(BattleIcons.Drop, null, Modifier.size(u.of(30, 22)), ink)
        Text(stringResource(if (isDone) R.string.brushing_rinsed else R.string.brushing_rinse), Modifier.weight(1f), ink, style = title(20, 15))
        if (isDone) Icon(KidIcons.Check, null, Modifier.size(u.of(30, 22)), ink)
    }
}

@Composable
private fun News(mine: BrushingReward, mate: BrushingReward?, isTogether: Boolean, isGolden: Boolean) {
    Column(verticalArrangement = Arrangement.spacedBy(LocalUnits.current.of(11, 7))) {
        if (mine.goldPoints > 0) {
            NewsLine(KidIcons.Points, Inks.warn, Color(0xFF472A00), pluralStringResource(R.plurals.brushing_points, mine.goldPoints.toInt(), mine.goldPoints.toInt()), stringResource(R.string.brushing_points_wait))
        }
        if (mine.goldenCoins > 0) {
            NewsLine(KidIcons.Coins, Inks.gold, Inks.onGold, pluralStringResource(R.plurals.brushing_golden_bonus, mine.goldenCoins.toInt(), mine.goldenCoins.toInt()), stringResource(R.string.brushing_golden_rare))
        }
        val trophy = if (isGolden) stringResource(R.string.brushing_in_gold, mine.trophy) else mine.trophy
        NewsLine(BattleIcons.Trophy, Inks.go, Inks.onGo, if (mine.isNewTrophy) stringResource(R.string.brushing_new_trophy, trophy) else trophy, stringResource(R.string.brushing_trophy_place))
        Levels(mine, mate)
        if (isTogether) NewsLine(BattleIcons.Pair, Color(0xFF8FD0FF), Color(0xFF0B2338), mateTitle(mate), mateText(mate))
        Streak(mine)
        if (mine.badges.isNotEmpty()) {
            NewsLine(BattleIcons.Shield, Inks.coin, Color(0xFF0B2338), pluralStringResource(R.plurals.brushing_badges, mine.badges.size, mine.badges.size), mine.badges.joinToString())
        }
    }
}

@Composable
private fun Levels(mine: BrushingReward, mate: BrushingReward?) {
    val up = listOfNotNull(mine, mate).filter { it.newLevel != null }
    val first = up.firstOrNull() ?: return
    val title = if (up.size > 1) stringResource(R.string.brushing_levels) else stringResource(R.string.brushing_level, first.kidName, first.newLevel ?: 0)
    NewsLine(BattleIcons.Bolt, Inks.xp, Color(0xFF2D0050), title, if (first.levelCoins > 0) pluralStringResource(R.plurals.brushing_bonus, first.levelCoins.toInt(), first.levelCoins.toInt()) else "")
}

@Composable
private fun mateTitle(mate: BrushingReward?) = stringResource(R.string.brushing_mate, mate?.kidName ?: stringResource(R.string.brushing_guest))

@Composable
private fun mateText(mate: BrushingReward?) = when (mate?.pay) {
    null -> stringResource(R.string.brushing_teamwork)
    Pay.Paid -> stringResource(R.string.brushing_mate_won, mate.kidName, mate.coins.toInt(), mate.goldPoints.toInt())
    Pay.AlreadyPaid -> stringResource(R.string.brushing_mate_done, mate.kidName)
    Pay.Waiting -> stringResource(R.string.brushing_mate_later, mate.kidName)
    Pay.WaitsForParent -> stringResource(R.string.brushing_mate_parent, mate.kidName)
    Pay.Failed -> stringResource(R.string.brushing_mate_failed, mate.kidName)
}

@Composable
private fun Streak(mine: BrushingReward) {
    val days = mine.daysInARow ?: return
    val next = mine.nextStreak
    val title = if (days <= 1) stringResource(R.string.brushing_streak_first) else pluralStringResource(R.plurals.brushing_streak, days, days)
    val text = when {
        mine.streakCoins > 0 -> pluralStringResource(R.plurals.brushing_bonus, mine.streakCoins.toInt(), mine.streakCoins.toInt())
        next != null -> (next.first - days).let { pluralStringResource(R.plurals.brushing_streak_next, it, it, next.second.toInt()) }
        else -> stringResource(R.string.brushing_streak_hero)
    }
    NewsLine(BattleIcons.Flame, Color(0xFFFF8A5C), Color(0xFF3A1400), title, text)
}

@Composable
private fun NewsLine(icon: ImageVector, back: Color, ink: Color, title: String, text: String) {
    val u = LocalUnits.current
    Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, Arrangement.spacedBy(u.of(14, 9)), Alignment.CenterVertically) {
        Box(Modifier.size(u.of(52, 38)).background(back, CircleShape), Alignment.Center) { Icon(icon, null, Modifier.size(u.of(30, 22)), ink) }
        Column(Modifier.weight(1f)) {
            Text(title, color = Color.White, style = title(20, 15))
            if (text.isNotEmpty()) Text(text, color = Inks.quiet, style = words(16, 13))
        }
    }
}

@Composable
internal fun BoxScope.AwayPage(model: BrushingViewModel, ways: Ways) {
    Panel(stringResource(R.string.brushing_away)) {
        Words(stringResource(R.string.brushing_away_how))
        WideButton(stringResource(R.string.brushing_try_again), model::again, Modifier.fillMaxWidth(), BattleIcons.Again, Tone.Go, true)
        WideButton(ways.backText, ways.back, Modifier.fillMaxWidth())
    }
}

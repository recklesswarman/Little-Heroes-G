package com.littleheroes.feature.arcade

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.data.PlayLock
import com.littleheroes.core.data.gameCoinsADay
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.ReadAloudButton
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.kid.KidPage
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.KidCards
import com.littleheroes.core.pictures.KidColors
import com.littleheroes.core.pictures.KidTab
import com.littleheroes.core.pictures.KidTabs
import com.littleheroes.core.pictures.kidText
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.core.pictures.softEnd
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import com.littleheroes.core.pictures.R as Parts

/** The arcade's shelf: nine games and four dances. [start] is what lies open at first. */
@Composable
internal fun ArcadeScreen(scope: KidScope, start: Choices, onPlay: (Playing) -> Unit, onWorkout: () -> Unit) {
    val model = viewModel { ArcadeViewModel(scope.services.kid, start) }
    val shelf by model.shelf.collectAsStateWithLifecycle()
    val pet = remember(scope.kid.activePetId) { ArcadePet.of(scope.kid.activePetId) }
    KidPage(scope, stringResource(R.string.arcade_title), onBack = null, subtitle = shelf?.let { subtitle(it, pet) }) {
        when (val open = shelf) {
            null -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                val words = stringResource(R.string.arcade_loading)
                CircularProgressIndicator(Modifier.semantics { contentDescription = words })
            }
            else -> Shelf(open, pet, scope.kid.name, model, onPlay, onWorkout, Modifier.weight(1f))
        }
    }
}

@Composable
private fun subtitle(open: Shelf, pet: ArcadePet): String = when {
    open.side == ArcadeSide.Dance -> stringResource(R.string.arcade_dance_subtitle, pet.name)
    open.lock == PlayLock.Bedtime -> open.time.bedtimeEnds?.let { stringResource(R.string.arcade_asleep_until, it.words()) } ?: stringResource(R.string.lock_bedtime)
    open.lock != null -> stringResource(R.string.arcade_closed)
    else -> open.time.minutesLeft.let { pluralStringResource(R.plurals.arcade_minutes_left, it, it) }
}

private fun LocalTime.words(): String = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).format(this)

@Composable
private fun Shelf(
    open: Shelf, pet: ArcadePet, kidName: String, model: ArcadeViewModel,
    onPlay: (Playing) -> Unit, onWorkout: () -> Unit, modifier: Modifier,
) {
    if (isPhoneWindow()) return PhoneShelf(open, pet, kidName, model, onPlay, onWorkout, modifier)
    BoxWithConstraints(modifier.fillMaxSize()) {
        val isWide = maxWidth > maxHeight && maxWidth >= 720.dp
        // A short window scrolls instead of squeezing the cards.
        val least = if (isWide) 560.dp else 900.dp
        val room = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).height(maxOf(maxHeight, least * LocalDensity.current.fontScale.coerceAtLeast(1f)))
        val left = @Composable { at: Modifier ->
            Column(at, verticalArrangement = Arrangement.spacedBy(14.dp)) {
                TopRow(open, model)
                if (open.side == ArcadeSide.Games) Games(open, pet, model, Modifier.weight(1f))
                else Dances(open, pet, kidName, model, isWide, onWorkout, Modifier.weight(1f))
            }
        }
        if (isWide) {
            // Only the shelf scrolls: what the kid picked stays beside it, with its button in sight.
            Row(horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                Box(Modifier.weight(1f)) { left(room) }
                Picked(open, pet, model, onPlay, isWide = true, Modifier.width(330.dp).fillMaxHeight())
            }
        } else {
            Column(room, verticalArrangement = Arrangement.spacedBy(14.dp)) {
                left(Modifier.weight(1.85f).fillMaxWidth())
                Picked(open, pet, model, onPlay, isWide = false, Modifier.weight(1f).fillMaxWidth())
            }
        }
    }
}

/** One page from the shelf down to what the kid picked. A pick brings its panel into sight. */
@Composable
private fun PhoneShelf(
    open: Shelf, pet: ArcadePet, kidName: String, model: ArcadeViewModel, onPlay: (Playing) -> Unit, onWorkout: () -> Unit, modifier: Modifier,
) {
    val scroll = rememberScrollState()
    val panel = remember { BringIntoViewRequester() }
    val button = remember { BringIntoViewRequester() }
    var picks by remember { mutableIntStateOf(0) }
    LaunchedEffect(picks) {
        if (picks == 0) return@LaunchedEffect
        panel.bringIntoView()
        // On a phone on its side the panel can be higher than the page: then its button counts.
        button.bringIntoView()
    }
    LaunchedEffect(open.side) { if (picks == 0) scroll.scrollTo(0) }
    Column(modifier.fillMaxSize().softEnd(scroll).verticalScroll(scroll), Arrangement.spacedBy(12.dp)) {
        Sides(open, model, Modifier.fillMaxWidth())
        if (open.side == ArcadeSide.Games) {
            CoinsToday(open, Modifier.fillMaxWidth())
            PhoneGames(open, pet) { model.pick(it); picks++ }
        } else {
            PhoneDances(open, pet, kidName, onWorkout) { model.pick(it); picks++ }
        }
        PhonePicked(open, pet, model, onPlay, button, Modifier.bringIntoViewRequester(panel))
    }
}

@Composable
private fun Sides(open: Shelf, model: ArcadeViewModel, modifier: Modifier) = KidTabs(
    listOf(
        KidTab(ArcadeSide.Games, stringResource(R.string.arcade_side_games), R.drawable.arcade_ic_games),
        KidTab(ArcadeSide.Dance, stringResource(R.string.arcade_side_dance), R.drawable.arcade_ic_dance),
    ),
    open.side, model::show, modifier,
)

@Composable
private fun CoinsToday(open: Shelf, modifier: Modifier) {
    val coins = open.coinsToday
    val label = stringResource(R.string.arcade_coins_today)
    val count = stringResource(R.string.arcade_coins_of, coins, gameCoinsADay)
    Column(modifier.clearAndSetSemantics { contentDescription = "$label: $count" }, verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
            // The count is measured first, so large text wraps the words and never the number.
            Text(label, Modifier.weight(1f).padding(end = 8.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(16.sp))
            Text(count, color = MaterialTheme.colorScheme.tertiary, style = kidTitle(16.sp))
        }
        Bar(coins.toFloat() / gameCoinsADay, MaterialTheme.colorScheme.tertiary, height = 10.dp)
    }
}

@Composable
private fun TopRow(open: Shelf, model: ArcadeViewModel) {
    FlowRow(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        Sides(open, model, Modifier.widthIn(max = 352.dp))
        if (open.side == ArcadeSide.Games) CoinsToday(open, Modifier.widthIn(max = 260.dp))
    }
}

/** Large text gets fewer cards beside each other, so that no word breaks. */
@Composable
private fun cardWidth(width: Dp) = width * LocalDensity.current.fontScale.coerceAtLeast(1f)

@Composable
private fun PhoneGames(open: Shelf, pet: ArcadePet, onPick: (ArcadeGame) -> Unit) {
    val isLocked = open.lock != null
    val asleep = stringResource(R.string.arcade_asleep).takeIf { isLocked }
    KidCards(ArcadeGame.entries.filter { it.isBig }, 150.dp, gap = 10.dp) { game ->
        CardFrame(open.game == game && !isLocked, 3, 24, asleep, { onPick(game) }, Modifier.fillMaxWidth()) {
            Column {
                Box(Modifier.fillMaxWidth().height(96.dp)) {
                    Image(painterResource(game.picture), null, Modifier.fillMaxSize().alpha(if (isLocked) 0.45f else 1f), contentScale = ContentScale.Crop)
                    if (game == ArcadeGame.Runner && !isLocked) PetPicture(pet, 92.dp, Modifier.align(Alignment.BottomCenter))
                    if (isLocked) Moon(Modifier.align(Alignment.TopEnd).padding(8.dp))
                }
                Column(Modifier.padding(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 10.dp)) {
                    Text(stringResource(game.title), style = kidTitle(16.sp), minLines = 2)
                    Text(stringResource(game.kind), color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(15.sp))
                    open.kid.bestScores[game.key]?.firstOrNull()?.let { Text(stringResource(R.string.arcade_best, it), color = ArcadeColors.best, style = kidText(15.sp)) }
                }
            }
        }
    }
    KidCards(ArcadeGame.entries.filterNot { it.isBig }, cardWidth(100.dp), gap = 10.dp) { game ->
        QuickCard(game, open, { onPick(game) }, Modifier.fillMaxWidth(), Modifier.height(72.dp), lines = 2)
    }
}

@Composable
private fun PhoneDances(open: Shelf, pet: ArcadePet, kidName: String, onWorkout: () -> Unit, onPick: (Dance) -> Unit) {
    PhoneWarmUp(pet, kidName)
    KidCards(Dance.entries, 140.dp, gap = 10.dp) { dance ->
        CardFrame(open.dance == dance, 3, 24, null, { onPick(dance) }, Modifier.fillMaxWidth()) {
            Column(Modifier.padding(10.dp), Arrangement.spacedBy(8.dp)) {
                Box(Modifier.fillMaxWidth().height(84.dp).background(KidColors.pictureBack, RoundedCornerShape(16.dp)).padding(8.dp)) {
                    Image(painterResource(dance.picture), null, Modifier.fillMaxSize())
                }
                Column(Modifier.padding(horizontal = 4.dp)) {
                    Text(stringResource(dance.title), style = kidTitle(16.sp), minLines = 2)
                    MoveCount(dance)
                }
            }
        }
    }
    Workouts(onWorkout) { Column(Modifier.weight(1f)) { WorkoutWords(Modifier) } }
}

/** Nothing lies over the pet: its words stand above it, and the three moves in a row under it. */
@Composable
private fun PhoneWarmUp(pet: ArcadePet, kidName: String) {
    val poser = remember { Poser() }
    val voice = LocalReadAloud.current
    val hello = stringResource(R.string.dance_hello, kidName)
    var said by remember(hello) { mutableStateOf(hello) }
    val words = @Composable {
        Text(stringResource(R.string.dance_warm_up, pet.name), Modifier.semantics { heading() }, style = kidTitle(20.sp))
        Say(said, Modifier.fillMaxWidth(), 16.sp, lines = 2)
    }
    val scene = @Composable { at: Modifier ->
        BoxWithConstraints(at.height(190.dp).clip(RoundedCornerShape(24.dp)), Alignment.Center) {
            Image(painterResource(R.drawable.arcade_scene_dance), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            PetPicture(pet, minOf(maxHeight, maxWidth), Modifier.posed(poser))
        }
    }
    val moves = @Composable {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val strike = { pose: Pose, line: String -> poser.strike(pose); said = line; voice.speak(line) }
            SmallWarmUpButton(R.drawable.arcade_ic_up, R.string.dance_stretch, R.string.dance_stretch_say, Modifier.weight(1f)) { strike(Pose.Up, it) }
            SmallWarmUpButton(R.drawable.arcade_ic_spin, R.string.dance_spin, R.string.dance_spin_say, Modifier.weight(1f)) { strike(Pose.Spin, it) }
            SmallWarmUpButton(R.drawable.arcade_ic_paw, R.string.dance_five, R.string.dance_five_say, Modifier.weight(1f)) { strike(Pose.Side, it) }
        }
    }
    BoxWithConstraints {
        if (maxWidth >= 560.dp) {
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
                scene(Modifier.weight(1f))
                Column(Modifier.weight(1f), Arrangement.spacedBy(10.dp)) { words(); moves() }
            }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { words(); scene(Modifier.fillMaxWidth()); moves() }
        }
    }
}

/** The picture above the word: three fit beside each other. */
@Composable
private fun SmallWarmUpButton(icon: Int, text: Int, says: Int, modifier: Modifier, onSay: (String) -> Unit) {
    val words = stringResource(says)
    Surface({ onSay(words) }, modifier, shape = RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.surfaceContainer) {
        Column(Modifier.heightIn(min = 64.dp).padding(horizontal = 4.dp, vertical = 8.dp), Arrangement.spacedBy(4.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
            Icon(painterResource(icon), null, Modifier.size(24.dp))
            Text(stringResource(text), style = kidTitle(16.sp), textAlign = TextAlign.Center)
        }
    }
}

@Composable
private fun Games(open: Shelf, pet: ArcadePet, model: ArcadeViewModel, modifier: Modifier) {
    Column(modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        ArcadeGame.entries.filter { it.isBig }.chunked(2).forEach { pair ->
            Row(Modifier.weight(1.1f), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                pair.forEach { BigCard(it, open, pet, { model.pick(it) }, Modifier.weight(1f).fillMaxHeight()) }
            }
        }
        ArcadeGame.entries.filterNot { it.isBig }.chunked(5).forEach { row ->
            Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                row.forEach { QuickCard(it, open, { model.pick(it) }, Modifier.weight(1f).fillMaxHeight()) }
            }
        }
    }
}

@Composable
private fun CardFrame(isOn: Boolean, edge: Int, corner: Int, state: String?, onClick: () -> Unit, modifier: Modifier, content: @Composable () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        selected = isOn, onClick = onClick,
        modifier = modifier.semantics { if (state != null) stateDescription = state },
        shape = RoundedCornerShape(corner.dp), color = colors.surfaceContainer, contentColor = colors.onSurface,
        border = BorderStroke(edge.dp, if (isOn) colors.primary else Color.Transparent), content = content,
    )
}

@Composable
private fun BigCard(game: ArcadeGame, open: Shelf, pet: ArcadePet, onClick: () -> Unit, modifier: Modifier) {
    val isLocked = open.lock != null
    val asleep = stringResource(R.string.arcade_asleep).takeIf { isLocked }
    CardFrame(open.game == game && !isLocked, 4, 28, asleep, onClick, modifier) {
        Box {
            Image(painterResource(game.picture), null, Modifier.fillMaxSize().alpha(if (isLocked) 0.45f else 1f), contentScale = ContentScale.Crop)
            if (game == ArcadeGame.Runner && !isLocked) PetPicture(pet, 156.dp, Modifier.offset(34.dp, (-8).dp))
            Column(Modifier.align(Alignment.BottomStart).fillMaxWidth().background(ArcadeColors.glass).padding(start = 14.dp, end = 14.dp, top = 8.dp, bottom = 9.dp)) {
                Text(stringResource(game.title), color = Color.White, style = kidTitle(18.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                FlowRow(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
                    Text(stringResource(game.kind), color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(16.sp))
                    open.kid.bestScores[game.key]?.firstOrNull()?.let {
                        Text(stringResource(R.string.arcade_best, it), color = ArcadeColors.best, style = kidText(16.sp))
                    }
                }
            }
            if (isLocked) Moon(Modifier.align(Alignment.TopEnd).padding(12.dp))
        }
    }
}

@Composable
private fun Moon(modifier: Modifier) = Box(modifier.size(44.dp).background(Color(0xFF2A2F63), CircleShape), Alignment.Center) {
    Icon(painterResource(R.drawable.arcade_ic_moon), null, Modifier.size(24.dp), tint = Color(0xFFFFE9B8))
}

@Composable
private fun QuickCard(game: ArcadeGame, open: Shelf, onClick: () -> Unit, modifier: Modifier, picture: Modifier? = null, lines: Int = 1) {
    val isLocked = open.lock != null
    val asleep = stringResource(R.string.arcade_asleep).takeIf { isLocked }
    CardFrame(open.game == game && !isLocked, 3, 24, asleep, onClick, modifier) {
        Column(Modifier.padding(start = 4.dp, end = 4.dp, top = 9.dp, bottom = 10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Image(painterResource(game.picture), null, (picture ?: Modifier.weight(1f)).fillMaxWidth().alpha(if (isLocked) 0.45f else 1f))
            Text(
                stringResource(game.title), Modifier.padding(top = 7.dp),
                style = kidTitle(16.sp), textAlign = TextAlign.Center, minLines = lines, maxLines = 2, overflow = TextOverflow.Ellipsis,
            )
            val coins = words(game.coins(open.level))
            Amount(R.drawable.arcade_ic_coin, coins, stringResource(R.string.arcade_coins_spoken, coins), MaterialTheme.colorScheme.tertiary, 15.sp)
        }
    }
}

@Composable
private fun words(range: Range): String = when (range.to) {
    null -> stringResource(R.string.arcade_or_more, range.from)
    range.from -> range.from.toString()
    else -> stringResource(R.string.arcade_from_to, range.from, range.to)
}

@Composable
private fun Dances(
    open: Shelf, pet: ArcadePet, kidName: String, model: ArcadeViewModel, isWide: Boolean, onWorkout: () -> Unit, modifier: Modifier,
) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(14.dp)) {
        WarmUp(pet, kidName, Modifier.weight(if (isWide) 1.35f else 1.2f))
        Column(Modifier.weight(1f).selectableGroup(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Dance.entries.chunked(2).forEach { pair ->
                Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    pair.forEach { dance ->
                        CardFrame(open.dance == dance, 3, 24, null, { model.pick(dance) }, Modifier.weight(1f).fillMaxHeight()) {
                            Row(Modifier.padding(start = 8.dp, end = 14.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
                                Box(Modifier.size(78.dp).background(KidColors.pictureBack, RoundedCornerShape(18.dp)).padding(9.dp)) {
                                    Image(painterResource(dance.picture), null, Modifier.fillMaxSize())
                                }
                                Column {
                                    Text(stringResource(dance.title), style = kidTitle(18.sp))
                                    MoveCount(dance)
                                }
                            }
                        }
                    }
                }
            }
        }
        Workouts(onWorkout) { WorkoutWords(Modifier.weight(1f)) }
    }
}

@Composable
private fun MoveCount(dance: Dance) = Text(
    pluralStringResource(R.plurals.dance_moves, dance.pay.moves, dance.pay.moves), color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(16.sp),
)

@Composable
private fun Workouts(onWorkout: () -> Unit, words: @Composable RowScope.() -> Unit) {
    Surface(onWorkout, Modifier.fillMaxWidth(), shape = RoundedCornerShape(24.dp), color = MaterialTheme.colorScheme.surfaceContainer) {
        Row(Modifier.heightIn(min = 60.dp).padding(horizontal = 20.dp, vertical = 6.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            words()
            Icon(painterResource(R.drawable.arcade_ic_right), null, Modifier.size(22.dp))
        }
    }
}

@Composable
private fun WorkoutWords(modifier: Modifier) {
    Text(stringResource(R.string.dance_workouts), style = kidTitle(18.sp))
    Text(stringResource(R.string.dance_workouts_about), modifier, color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(16.sp))
}

@Composable
private fun WarmUp(pet: ArcadePet, kidName: String, modifier: Modifier) {
    val poser = remember { Poser() }
    val voice = LocalReadAloud.current
    val hello = stringResource(R.string.dance_hello, kidName)
    var said by remember(hello) { mutableStateOf(hello) }
    BoxWithConstraints(modifier.fillMaxWidth().clip(RoundedCornerShape(28.dp))) {
        Image(painterResource(R.drawable.arcade_scene_dance), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        PetPicture(pet, minOf(maxHeight - 8.dp, 282.dp), Modifier.align(Alignment.Center).posed(poser))
        Text(
            stringResource(R.string.dance_warm_up, pet.name),
            Modifier.padding(14.dp).width(186.dp).background(ArcadeColors.glass, RoundedCornerShape(20.dp)).padding(horizontal = 14.dp, vertical = 12.dp),
            style = kidTitle(20.sp),
        )
        Say(said, Modifier.align(Alignment.BottomStart).padding(14.dp).width(200.dp), 16.sp)
        Column(Modifier.align(Alignment.CenterEnd).padding(end = 14.dp).width(164.dp), Arrangement.spacedBy(12.dp)) {
            WarmUpButton(R.drawable.arcade_ic_up, R.string.dance_stretch, R.string.dance_stretch_say) {
                poser.strike(Pose.Up); said = it; voice.speak(it)
            }
            WarmUpButton(R.drawable.arcade_ic_spin, R.string.dance_spin, R.string.dance_spin_say) {
                poser.strike(Pose.Spin); said = it; voice.speak(it)
            }
            WarmUpButton(R.drawable.arcade_ic_paw, R.string.dance_five, R.string.dance_five_say) {
                poser.strike(Pose.Side); said = it; voice.speak(it)
            }
        }
    }
}

@Composable
private fun WarmUpButton(icon: Int, text: Int, says: Int, onSay: (String) -> Unit) {
    val words = stringResource(says)
    Surface({ onSay(words) }, Modifier.fillMaxWidth(), shape = RoundedCornerShape(26.dp), color = MaterialTheme.colorScheme.surfaceContainer) {
        Row(Modifier.heightIn(min = 52.dp).padding(horizontal = 18.dp), Arrangement.spacedBy(9.dp), Alignment.CenterVertically) {
            Icon(painterResource(icon), null, Modifier.size(22.dp))
            Text(stringResource(text), style = kidTitle(17.sp))
        }
    }
}

/** What the panel beside the shelf shows. */
private class Pick(
    val picture: Int, val where: String, val title: String, val text: String, val act: String, val onAct: () -> Unit,
    val isScene: Boolean, val note: String? = null,
)

@Composable
private fun pick(open: Shelf, pet: ArcadePet, model: ArcadeViewModel, onPlay: (Playing) -> Unit, showsTip: Boolean): Pick {
    val lock = open.lock.takeIf { open.side == ArcadeSide.Games }
    return when {
        lock != null -> lockPick(lock, open, model)
        open.side == ArcadeSide.Games -> Pick(
            open.game.picture, stringResource(open.game.kind), stringResource(open.game.title), stringResource(open.game.text),
            stringResource(R.string.arcade_play), { onPlay(Playing.Game(open.game, open.level)) }, isScene = open.game.isBig,
        )
        else -> Pick(
            open.dance.picture, pluralStringResource(R.plurals.dance_moves_with, open.dance.pay.moves, open.dance.pay.moves, pet.name), stringResource(open.dance.title),
            stringResource(if (showsTip) open.dance.tip else open.dance.text), stringResource(R.string.dance_start),
            { onPlay(Playing.Dancing(open.dance, open.level)) }, isScene = false,
            note = if (showsTip) null else stringResource(R.string.dance_end, moveNames(open.dance)),
        )
    }
}

@Composable
private fun PhonePicked(
    open: Shelf, pet: ArcadePet, model: ArcadeViewModel, onPlay: (Playing) -> Unit, button: BringIntoViewRequester, modifier: Modifier,
) {
    var showsTip by remember(open.dance, open.side) { mutableStateOf(false) }
    val lock = open.lock.takeIf { open.side == ArcadeSide.Games }
    val pick = pick(open, pet, model, onPlay, showsTip)
    Surface(modifier.fillMaxWidth(), RoundedCornerShape(24.dp), MaterialTheme.colorScheme.surfaceContainer) {
        Column(Modifier.padding(14.dp), Arrangement.spacedBy(12.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(88.dp).clip(RoundedCornerShape(18.dp)).background(KidColors.pictureBack), Alignment.Center) {
                    Image(painterResource(pick.picture), null, Modifier.fillMaxSize(if (pick.isScene) 1f else 0.8f), contentScale = if (pick.isScene) ContentScale.Crop else ContentScale.Fit)
                    if (lock == null && open.side == ArcadeSide.Games && open.game == ArcadeGame.Runner) PetPicture(pet, 84.dp)
                }
                Column {
                    Text(pick.where, color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(16.sp))
                    Text(pick.title, Modifier.semantics { heading() }, style = kidTitle(22.sp))
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) { if (lock == null) Pay(open, pet) }
                if (open.side == ArcadeSide.Dance) TipButton(showsTip) { showsTip = !showsTip }
                ReadAloudButton("${pick.title}. ${pick.text}", label = stringResource(R.string.arcade_hear, pick.title))
            }
            About(pick, showsTip)
            if (lock == null && open.side == ArcadeSide.Games) HowHard(open, model)
            KidButton(pick.act, pick.onAct, Modifier.bringIntoViewRequester(button))
        }
    }
}

@Composable
private fun TipButton(isOn: Boolean, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    RoundButton(
        R.drawable.arcade_ic_info, stringResource(R.string.dance_tip), onClick, size = 48.dp,
        color = if (isOn) colors.secondary else colors.surfaceContainerHighest, ink = if (isOn) colors.onSecondary else colors.onSurface,
    )
}

@Composable
private fun About(pick: Pick, showsTip: Boolean) {
    if (showsTip) Text(stringResource(R.string.dance_for_parents), color = MaterialTheme.colorScheme.secondary, style = kidTitle(16.sp))
    Text(pick.text, style = kidText(18.sp))
    if (pick.note != null) Text(pick.note, color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(16.sp))
}

/** The best scores so far, and the three levels. */
@Composable
private fun HowHard(open: Shelf, model: ArcadeViewModel) {
    Best(open)
    Levels(open, model)
}

@Composable
private fun Best(open: Shelf) {
    open.kid.bestScores[open.game.key]?.let { BestScores(stringResource(R.string.arcade_best_scores), it) }
}

@Composable
private fun Levels(open: Shelf, model: ArcadeViewModel) {
    KidTabs(LearningLevel.entries.map { KidTab(it, stringResource(it.words)) }, open.level, model::setLevel)
}

@Composable
private fun Picked(
    open: Shelf, pet: ArcadePet, model: ArcadeViewModel, onPlay: (Playing) -> Unit,
    isWide: Boolean, modifier: Modifier,
) {
    var showsTip by remember(open.dance, open.side) { mutableStateOf(false) }
    val lock = open.lock.takeIf { open.side == ArcadeSide.Games }
    val pick = pick(open, pet, model, onPlay, showsTip)
    val picture = @Composable { at: Modifier ->
        BoxWithConstraints(at.clip(RoundedCornerShape(22.dp)).background(KidColors.pictureBack), Alignment.Center) {
            if (pick.isScene) Image(painterResource(pick.picture), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            else Image(painterResource(pick.picture), null, Modifier.fillMaxSize(0.78f))
            if (lock == null && open.side == ArcadeSide.Games && open.game == ArcadeGame.Runner) {
                // A low picture shows the whole pet. In a high one the pet runs in from the edge.
                val isLow = maxHeight < 150.dp
                val at = if (isLow) DpOffset(20.dp, (-2).dp) else DpOffset((-14).dp, (-10).dp)
                PetPicture(pet, if (isLow) maxHeight - 4.dp else minOf(176.dp, maxHeight * 0.84f), Modifier.align(Alignment.BottomStart).offset(at.x, at.y))
            }
        }
    }
    val words = @Composable { at: Modifier, isShort: Boolean ->
        val hasLevels = lock == null && open.side == ArcadeSide.Games
        Column(at, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            // The title stays in sight too, and a long text scrolls under it.
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
                Column(Modifier.weight(1f)) {
                    Text(pick.where, color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(16.sp))
                    Text(pick.title, Modifier.semantics { heading() }, style = kidTitle(23.sp))
                }
                if (open.side == ArcadeSide.Dance) TipButton(showsTip) { showsTip = !showsTip }
                ReadAloudButton("${pick.title}. ${pick.text}", label = stringResource(R.string.arcade_hear, pick.title))
            }
            val scroll = rememberScrollState()
            Column(Modifier.weight(1f).softEnd(scroll, MaterialTheme.colorScheme.surfaceContainer).verticalScroll(scroll), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (lock == null) Pay(open, pet)
                About(pick, showsTip)
                // Where room is short, what the game is about comes before the best scores.
                if (hasLevels && isShort) Best(open)
            }
            if (hasLevels) if (isShort) Levels(open, model) else HowHard(open, model)
            KidButton(pick.act, pick.onAct)
        }
    }
    Surface(modifier, shape = RoundedCornerShape(28.dp), color = MaterialTheme.colorScheme.surfaceContainer) {
        if (isWide) {
            BoxWithConstraints {
                // On a small tablet the words come first, and the picture gets what is left.
                val high = (maxHeight - 390.dp * LocalDensity.current.fontScale).coerceIn(72.dp, 210.dp)
                Column(Modifier.padding(start = 14.dp, end = 14.dp, top = 14.dp, bottom = 16.dp), Arrangement.spacedBy(12.dp)) {
                    picture(Modifier.fillMaxWidth().height(high))
                    words(Modifier.weight(1f), high < 210.dp)
                }
            }
        } else {
            Row(Modifier.padding(14.dp), Arrangement.spacedBy(20.dp)) {
                picture(Modifier.weight(0.76f).fillMaxHeight())
                words(Modifier.weight(1f).fillMaxHeight().padding(end = 8.dp), false)
            }
        }
    }
}

internal val LearningLevel.words: Int
    get() = when (this) {
        LearningLevel.Easy -> R.string.arcade_easy
        LearningLevel.Medium -> R.string.arcade_medium
        LearningLevel.Hard -> R.string.arcade_hard
    }

@Composable
private fun moveNames(dance: Dance): String {
    var names = ""
    for (move in dance.moves) {
        val name = stringResource(move.title)
        names = if (names.isEmpty()) name else stringResource(R.string.dance_and, names, name)
    }
    return names
}

@Composable
private fun lockPick(lock: PlayLock, open: Shelf, model: ArcadeViewModel): Pick {
    val dance = if (lock == PlayLock.Bedtime) Dance.Bedtime else Dance.Morning
    val (where, title, text) = lockWords(lock, open)
    return Pick(
        R.drawable.arcade_scene_moon, where, title, text,
        stringResource(if (lock == PlayLock.Bedtime) R.string.lock_bedtime_act else R.string.lock_dance_act), { model.pick(dance) }, isScene = true,
    )
}

/** Where, title and text. The parent's own words come first when they wrote some. */
@Composable
private fun lockWords(lock: PlayLock, open: Shelf): Triple<String, String, String> {
    val (where, title) = lock.titles
    val text = open.time.lockMessage ?: when (lock) {
        PlayLock.Bedtime -> stringResource(R.string.lock_bedtime_text, (open.time.bedtimeEnds ?: LocalTime.of(7, 0)).words())
        PlayLock.Paused -> stringResource(R.string.lock_paused_text)
        PlayLock.DailyLimit -> stringResource(R.string.lock_time_text)
        PlayLock.NoMinutesLeft -> stringResource(R.string.lock_minutes_text)
    }
    return Triple(stringResource(where), stringResource(title), text)
}

internal val PlayLock.titles: Pair<Int, Int>
    get() = when (this) {
        PlayLock.Bedtime -> R.string.lock_bedtime_where to R.string.lock_bedtime
        PlayLock.Paused -> R.string.lock_paused_where to R.string.lock_paused
        PlayLock.DailyLimit -> R.string.lock_time_where to R.string.lock_time
        PlayLock.NoMinutesLeft -> R.string.lock_minutes_where to R.string.lock_minutes
    }

@Composable
private fun Pay(open: Shelf, pet: ArcadePet) {
    val colors = MaterialTheme.colorScheme
    FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        val coins = when {
            open.side == ArcadeSide.Dance -> open.dance.pay.coins.toString()
            open.time.gameCoinsLeft <= 0 -> "0"
            else -> words(open.game.coins(open.level))
        }
        Amount(R.drawable.arcade_ic_coin, coins, stringResource(R.string.arcade_coins_spoken, coins), colors.tertiary)
        if (open.side == ArcadeSide.Dance || open.game.isBig) {
            val sparks = if (open.side == ArcadeSide.Dance) open.dance.pay.sparks.toString() else words(Range(5, 10))
            Amount(R.drawable.arcade_ic_bolt, sparks, stringResource(R.string.arcade_sparks_spoken, sparks), ArcadeColors.spark)
        } else {
            val xp = stringResource(R.string.arcade_pet_xp, words(open.game.petXp(open.level)), pet.name)
            Amount(R.drawable.arcade_ic_up, xp, xp, colors.primary)
        }
        if (open.side == ArcadeSide.Dance) {
            val xp = stringResource(R.string.arcade_xp, open.dance.pay.heroXp.toString())
            Amount(R.drawable.arcade_ic_up, xp, xp, colors.primary)
            Amount(
                Parts.drawable.kid_star, stringResource(R.string.arcade_points_later, dancePoints),
                stringResource(R.string.arcade_points_spoken, dancePoints.toString()), colors.secondary,
            )
        }
    }
}

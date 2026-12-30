package com.littleheroes.feature.herohq

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.littleheroes.core.data.Furniture
import com.littleheroes.core.data.HqGoal
import com.littleheroes.core.data.HqRoom
import com.littleheroes.core.data.HqSpot
import com.littleheroes.core.data.KidItem
import com.littleheroes.core.data.Trophy
import com.littleheroes.core.data.Villain
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.KidColors
import com.littleheroes.core.pictures.KidQuietButton
import com.littleheroes.core.pictures.KidTab
import com.littleheroes.core.pictures.KidTabs
import com.littleheroes.core.pictures.Money
import com.littleheroes.core.pictures.PetPicture
import com.littleheroes.core.pictures.Price
import com.littleheroes.core.pictures.SpeakButton
import com.littleheroes.core.pictures.WebPicture
import com.littleheroes.core.pictures.kidText
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.core.pictures.softEnd
import com.littleheroes.core.pictures.R as Parts

/** The app's own words, or the ones that came with it. */
@Composable
private fun about(id: String, otherwise: String): String = aboutWords[id]?.let { stringResource(it) } ?: otherwise

/** "brush 3 days in a row", after "or" or "Win it for free:". */
@Composable
private fun goalWords(furniture: Furniture): String? {
    val count = furniture.goalCount
    val counted = when (furniture.goal ?: return null) {
        HqGoal.BrushingDays -> R.plurals.hq_goal_brush
        HqGoal.Quests -> R.plurals.hq_goal_quests
        HqGoal.Dances -> R.plurals.hq_goal_dances
        HqGoal.PetTrips -> R.plurals.hq_goal_trips
        HqGoal.LearningStars -> R.plurals.hq_goal_stars
        HqGoal.Villains -> R.plurals.hq_goal_villains
        HqGoal.HeroLevel -> return stringResource(R.string.hq_goal_level, count)
        HqGoal.MathGame -> return stringResource(R.string.hq_goal_math)
        HqGoal.ScienceGame -> return stringResource(R.string.hq_goal_science)
        HqGoal.CavityKnight -> return stringResource(R.string.hq_goal_knight)
    }
    return pluralStringResource(counted, count, count)
}

@Composable
private fun Card(isOn: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, edge: Color = MaterialTheme.colorScheme.primary, content: @Composable ColumnScope.() -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        selected = isOn, onClick = onClick, modifier = modifier, shape = RoundedCornerShape(28.dp), color = colors.surfaceContainer,
        contentColor = colors.onSurface, border = BorderStroke(3.dp, if (isOn) edge else Color.Transparent),
    ) { Column(content = content) }
}

@Composable
private fun Hint(words: String) = Text(words, color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(17.sp))

/** Cards in rows. On a phone [top] scrolls away with them, because the page has no room to keep it. */
@Composable
private fun ColumnScope.Grid(least: Dp, top: @Composable ColumnScope.() -> Unit = {}, content: LazyGridScope.() -> Unit) {
    val isPhone = isPhoneWindow()
    val scroll = rememberLazyGridState()
    if (!isPhone) top()
    val gap = Arrangement.spacedBy(if (isPhone) 10.dp else 14.dp)
    LazyVerticalGrid(
        // Two cards always fit beside each other.
        if (isPhone) GridCells.Adaptive(150.dp) else GridCells.Adaptive(least), Modifier.fillMaxSize().then(if (isPhone) Modifier.softEnd(scroll) else Modifier).selectableGroup(), scroll,
        horizontalArrangement = gap, verticalArrangement = gap,
    ) {
        if (isPhone) item(span = { GridItemSpan(maxLineSpan) }) { Column(verticalArrangement = Arrangement.spacedBy(12.dp), content = top) }
        content()
    }
}

private val spots = listOf(
    null to R.string.hq_rooms, HqSpot.Bed to R.string.hq_beds, HqSpot.PetSpot to R.string.hq_pet_spots,
    HqSpot.Desk to R.string.hq_desks, HqSpot.Light to R.string.hq_lights, HqSpot.Rug to R.string.hq_rugs,
)

@Composable
internal fun DecoratePage(state: HqUiState.Open, model: HqViewModel, isWide: Boolean) {
    val side = @Composable { at: Modifier ->
        Column(at, Arrangement.spacedBy(16.dp)) {
            val words = stringResource(R.string.hq_your_room)
            val isPhone = isPhoneWindow()
            Room(state, null, isWide = true, Modifier.fillMaxWidth().aspectRatio(520f / 272).semantics { contentDescription = words })
            Column(Modifier.selectableGroup(), Arrangement.spacedBy(10.dp)) {
                // Large text gets fewer beside each other, so that no word breaks.
                val across = if (isWide && !isPhone || isPhone && LocalDensity.current.fontScale > 1.2f) 2 else 3
                for (row in spots.chunked(across)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        for ((spot, name) in row) SpotButton(stringResource(name), state.choices.spot == spot, Modifier.weight(1f)) { model.choose { it.copy(spot = spot) } }
                    }
                }
            }
            Hint(stringResource(if (state.choices.spot == null) R.string.hq_rooms_hint else R.string.hq_furniture_hint))
        }
    }
    val choices: @Composable ColumnScope.(@Composable ColumnScope.() -> Unit) -> Unit = { top ->
        val spot = state.choices.spot
        Grid(if (isWide) 260.dp else 300.dp, top) {
            if (spot == null) items(state.hq.rooms, key = { it.id }) { room -> RoomCard(room, room.id == state.hq.roomId) { model.moveTo(room) } }
            else items(state.hq.furniture.filter { it.spot == spot }, key = { it.id }) { thing -> FurnitureCard(thing) { model.pick(thing) } }
        }
    }
    if (isPhoneWindow()) {
        Column { choices { side(Modifier.fillMaxWidth()) } }
    } else if (isWide) {
        Row(horizontalArrangement = Arrangement.spacedBy(20.dp)) {
            side(Modifier.weight(0.47f).verticalScroll(rememberScrollState()))
            Column(Modifier.weight(0.53f)) { choices {} }
        }
    } else {
        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            side(Modifier.weight(1.45f, fill = false).verticalScroll(rememberScrollState()))
            Column(Modifier.weight(1f)) { choices {} }
        }
    }
}

@Composable
private fun SpotButton(words: String, isOn: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        selected = isOn, onClick = onClick, modifier = modifier, shape = RoundedCornerShape(22.dp),
        color = if (isOn) colors.primary else colors.surfaceContainer, contentColor = if (isOn) colors.onPrimary else colors.onSurface,
    ) {
        Box(Modifier.heightIn(min = 64.dp).padding(horizontal = 6.dp), Alignment.Center) { Text(words, style = kidTitle(18.sp), textAlign = TextAlign.Center) }
    }
}

@Composable
private fun RoomCard(room: HqRoom, isOn: Boolean, onClick: () -> Unit) {
    Card(isOn, { if (!isOn) onClick() }) {
        Column(Modifier.padding(11.dp), Arrangement.spacedBy(8.dp)) {
            WebPicture(drawing("room_${room.id}"), null, Modifier.fillMaxWidth().height(if (isPhoneWindow()) 84.dp else 126.dp).clip(RoundedCornerShape(20.dp)), ContentScale.Crop)
            Row(Modifier.padding(horizontal = 6.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(room.name, style = kidTitle(18.sp))
                    Text(about(room.id, room.description), color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(15.sp))
                }
                if (isOn) Icon(painterResource(Parts.drawable.kid_check), null, Modifier.size(24.dp), tint = MaterialTheme.colorScheme.primary)
            }
        }
    }
}

@Composable
private fun FurnitureCard(thing: Furniture, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Card(thing.isPlaced, onClick) {
        val words = @Composable {
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(thing.name, style = kidTitle(17.sp))
                when {
                    thing.isPlaced -> Text(stringResource(R.string.hq_in_room), color = colors.primary, style = kidText(16.sp))
                    thing.isOwned -> Text(stringResource(R.string.hq_yours_tap), color = colors.onSurfaceVariant, style = kidText(16.sp))
                    thing.isWon -> Text(stringResource(R.string.hq_you_won), color = colors.secondary, style = kidText(16.sp))
                    else -> {
                        if (thing.costCoins > 0) Price(thing.costCoins, Money.Coins, 18.sp)
                        goalWords(thing)?.let { Text(stringResource(R.string.hq_or_goal, it), color = colors.onSurfaceVariant, style = kidText(15.sp)) }
                    }
                }
            }
        }
        if (isPhoneWindow()) {
            Column(Modifier.heightIn(min = 190.dp).padding(12.dp), Arrangement.spacedBy(8.dp)) {
                WebPicture(thing.art(), null, Modifier.size(88.dp).align(Alignment.CenterHorizontally))
                words()
            }
        } else {
            Row(Modifier.heightIn(min = 140.dp).padding(14.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
                WebPicture(thing.art(), null, Modifier.size(100.dp))
                words()
            }
        }
    }
}

@Composable
internal fun trophyName(trophy: Trophy): String = trophy.title ?: trophyWords[trophy.id]?.let { stringResource(it.name) } ?: stringResource(R.string.hq_trophies)

@Composable
private fun trophyHow(trophy: Trophy): String {
    if (trophy.title != null) return stringResource(R.string.hq_got_in_shop)
    countedTrophies[trophy.id]?.let { return pluralStringResource(it, trophy.count, trophy.count) }
    return trophyWords[trophy.id]?.how?.let { stringResource(it) }.orEmpty()
}

@Composable
internal fun ColumnScope.TrophyPage(state: HqUiState.Open, model: HqViewModel, go: (HqExit) -> Unit, canBattle: Boolean) {
    val hq = state.hq
    val tab = state.choices.tab
    val place = state.choices.shelfPlace
    val top: @Composable ColumnScope.() -> Unit = {
        KidTabs(
            listOf(
                KidTab(TrophyTab.Trophies, stringResource(R.string.hq_trophies)), KidTab(TrophyTab.Shop, stringResource(if (isPhoneWindow()) R.string.hq_shop_short else R.string.hq_from_shop)),
                KidTab(TrophyTab.Treasures, stringResource(R.string.hq_treasures)),
                KidTab(TrophyTab.Badges, stringResource(R.string.hq_badges)), KidTab(TrophyTab.Villains, stringResource(R.string.hq_villains)),
            ),
            tab, { picked -> model.choose { it.copy(tab = picked, shelfPlace = it.shelfPlace.takeIf { picked == TrophyTab.Trophies || picked == TrophyTab.Shop }) } }, Modifier.fillMaxWidth(),
        )
        Hint(
            when (tab) {
                TrophyTab.Trophies ->
                    if (place != null) stringResource(R.string.hq_pick_for_shelf, place + 1)
                    else pluralStringResource(R.plurals.hq_have_trophies, hq.trophies.size, hq.trophies.size)
                TrophyTab.Shop -> when {
                    hq.collection.isEmpty() -> stringResource(R.string.hq_nothing_from_shop)
                    place != null -> stringResource(R.string.hq_pick_for_shelf, place + 1)
                    else -> stringResource(R.string.hq_have_from_shop)
                }
                TrophyTab.Treasures -> stringResource(R.string.hq_found_treasures, hq.treasures.count { it.isFound }, hq.treasures.size)
                TrophyTab.Badges -> stringResource(R.string.hq_have_badges, hq.badges.count { it.isEarned }, hq.badges.size)
                TrophyTab.Villains -> stringResource(R.string.hq_cleaned_villains, hq.villains.count { it.timesCleaned > 0 }, hq.villains.size)
            },
        )
    }
    when (tab) {
        TrophyTab.Trophies, TrophyTab.Shop -> Grid(195.dp, top) {
            items(if (tab == TrophyTab.Shop) hq.collection else hq.trophies, key = { it.id }) { trophy ->
                Card(trophy.id in hq.shelf, { if (place != null) model.show(trophy.id, place) else model.choose { it.copy(trophyId = trophy.id) } }, edge = MaterialTheme.colorScheme.secondary) {
                    Tile(trophy.art(), trophyName(trophy), 278.dp, 104.dp) { Quiet(trophyHow(trophy)) }
                }
            }
        }
        TrophyTab.Treasures -> Grid(240.dp, top) {
            items(hq.treasures, key = { it.id }) { treasure ->
                Plain {
                    Tile(drawing(treasure.id), if (treasure.isFound) treasure.name else stringResource(R.string.hq_hidden), 380.dp, 130.dp, treasure.isFound) {
                        val (words, color) = when (treasure.rarity) {
                            "Legendary" -> R.string.hq_legendary to MaterialTheme.colorScheme.secondary
                            "Epic" -> R.string.hq_epic to KidColors.spark
                            else -> R.string.hq_rare to MaterialTheme.colorScheme.tertiary
                        }
                        Text(stringResource(words), color = color, style = kidText(17.sp))
                        if (treasure.isFound) {
                            Middle(about(treasure.id, ""))
                            Quiet(stringResource(R.string.hq_found_in, treasure.landName))
                        } else {
                            Middle(stringResource(R.string.hq_send_to, treasure.landName))
                            val colors = MaterialTheme.colorScheme
                            Pill(stringResource(R.string.hq_pet_trips), null, colors.surfaceContainerHighest, colors.onSurface) { go(HqExit.PetTrips) }
                        }
                    }
                }
            }
        }
        TrophyTab.Badges -> Grid(240.dp, top) {
            items(hq.badges, key = { it.id }) { badge ->
                Plain {
                    Tile(drawing(badge.id), badge.name, 278.dp, 96.dp, badge.isEarned) {
                        Middle(badge.description)
                        val colors = MaterialTheme.colorScheme
                        Text(stringResource(if (badge.isEarned) R.string.hq_did_it else R.string.hq_not_yet), color = if (badge.isEarned) colors.primary else colors.onSurfaceVariant, style = kidTitle(16.sp))
                    }
                }
            }
        }
        TrophyTab.Villains -> Grid(148.dp, top) { items(hq.villains, key = { it.id }) { VillainCard(it, if (canBattle) ({ go(HqExit.Battle(it.id)) }) else null) } }
    }
}

@Composable
private fun Plain(content: @Composable () -> Unit) =
    Surface(shape = RoundedCornerShape(28.dp), color = MaterialTheme.colorScheme.surfaceContainer) { content() }

/** What the kid doesn't have yet is dim. The words say it too. */
@Composable
private fun Tile(picture: String, name: String, least: Dp, size: Dp, isBright: Boolean = true, isBesideButton: Boolean = false, more: @Composable () -> Unit) {
    val isPhone = isPhoneWindow()
    Column(Modifier.fillMaxWidth().heightIn(min = if (isPhone) least * 0.7f else least).padding(if (isPhone) 12.dp else 14.dp), Arrangement.spacedBy(6.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
        // A narrow card has its button in the corner, so the picture moves aside.
        val aside = if (isPhone && isBesideButton) Modifier.align(Alignment.Start) else Modifier
        WebPicture(picture, null, aside.size(if (isPhone) minOf(size, 88.dp) else size).clip(RoundedCornerShape(20.dp)).alpha(if (isBright) 1f else 0.3f))
        Text(name, style = kidTitle(18.sp), textAlign = TextAlign.Center)
        more()
    }
}

@Composable
private fun Quiet(words: String) = Text(words, color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(16.sp), textAlign = TextAlign.Center)

@Composable
private fun Middle(words: String) = Text(words, style = kidText(16.sp), textAlign = TextAlign.Center)

@Composable
private fun VillainCard(villain: Villain, onBattle: (() -> Unit)?) {
    Plain {
        Column(Modifier.fillMaxWidth().padding(8.dp), Arrangement.spacedBy(4.dp), Alignment.CenterHorizontally) {
            WebPicture(villain.picture, null, Modifier.fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(22.dp)), ContentScale.Crop)
            Text(villain.name, style = kidTitle(16.sp), textAlign = TextAlign.Center, minLines = 2)
            val times = villain.timesCleaned
            val cleaned = when (times) {
                0 -> stringResource(R.string.hq_not_cleaned)
                1 -> stringResource(R.string.hq_cleaned_once)
                2 -> stringResource(R.string.hq_cleaned_twice)
                else -> pluralStringResource(R.plurals.hq_cleaned_times, times, times)
            }
            val best = villain.bestTenths
            Text(
                if (times > 0 && best != null) stringResource(R.string.hq_best_time, cleaned, "${best / 10}.${best % 10}") else cleaned,
                color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(15.sp), textAlign = TextAlign.Center, minLines = 2,
            )
            val colors = MaterialTheme.colorScheme
            if (onBattle != null) Pill(
                stringResource(if (times > 0) R.string.hq_battle_again else R.string.hq_battle), null, colors.tertiary, colors.onTertiary,
                spoken = stringResource(R.string.hq_battle_the, villain.name), side = 10.dp, onClick = onBattle,
            )
        }
    }
}

@Composable
internal fun ColumnScope.GearPage(state: HqUiState.Open, model: HqViewModel, speak: (String) -> Unit) {
    Grid(195.dp, { Hint(stringResource(R.string.hq_gear_hint)) }) { items(state.hq.weapons, key = { it.id }) { WeaponCard(it, model, speak) } }
}

@Composable
private fun WeaponCard(weapon: KidItem, model: HqViewModel, speak: (String) -> Unit) {
    val colors = MaterialTheme.colorScheme
    Box {
        Card(weapon.isInUse, { model.pick(weapon) }) {
            Tile(weapon.picture.orEmpty(), weapon.title, 206.dp, 84.dp, isBesideButton = true) {
                when {
                    weapon.isInUse -> Text(stringResource(R.string.hq_ready), color = colors.primary, style = kidText(16.sp))
                    weapon.isOwned -> Quiet(stringResource(R.string.hq_yours_tap))
                    else -> Price(weapon.costCoins, Money.Coins, 18.sp)
                }
            }
        }
        val isPhone = isPhoneWindow()
        SpeakButton(
            stringResource(R.string.hq_hear, weapon.title), { speak("${weapon.title}. ${weapon.description}") },
            Modifier.align(Alignment.TopEnd).padding(if (isPhone) 4.dp else 9.dp),
        )
    }
}

@Composable
private fun Window(onClose: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    Dialog(onClose, DialogProperties(usePlatformDefaultWidth = false)) {
        val isPhone = isPhoneWindow()
        Surface(Modifier.padding(if (isPhone) 12.dp else 20.dp).widthIn(max = 600.dp).fillMaxWidth(), RoundedCornerShape(32.dp), MaterialTheme.colorScheme.surfaceContainer) {
            Column(Modifier.verticalScroll(rememberScrollState()).padding(if (isPhone) 16.dp else 26.dp), Arrangement.spacedBy(if (isPhone) 12.dp else 16.dp), content = content)
        }
    }
}

/** The price of furniture or battle gear, and how else to get it. */
@Composable
internal fun GetWindow(state: HqUiState.Open, model: HqViewModel, go: (HqExit) -> Unit) {
    val furniture = state.wantedFurniture
    val weapon = state.wantedWeapon
    if (furniture == null && weapon == null) return
    val colors = MaterialTheme.colorScheme
    val cost = furniture?.costCoins ?: weapon!!.costCoins
    val free = furniture?.let { goalWords(it) }
    val isPhone = isPhoneWindow()
    Window(model::close) {
        Row(horizontalArrangement = Arrangement.spacedBy(if (isPhone) 12.dp else 22.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(0.42f).aspectRatio(1.1f).background(Color(0xFF0D1826), RoundedCornerShape(24.dp)).padding(14.dp)) {
                WebPicture(furniture?.art() ?: weapon!!.picture.orEmpty(), null, Modifier.fillMaxSize())
            }
            Column(Modifier.weight(0.58f), Arrangement.spacedBy(8.dp)) {
                Text(furniture?.name ?: weapon!!.title, Modifier.semantics { heading() }, style = kidTitle(if (isPhone) 21.sp else 26.sp))
                Text(furniture?.let { about(it.id, it.description) } ?: weapon!!.description, style = kidText(17.sp))
                if (cost > 0) Price(cost, Money.Coins, 25.sp)
            }
        }
        if (free != null) {
            Text(
                stringResource(R.string.hq_win_free, free),
                Modifier.fillMaxWidth().background(colors.surfaceContainerHigh, RoundedCornerShape(18.dp)).padding(horizontal = 16.dp, vertical = 12.dp), style = kidText(17.sp),
            )
        }
        Note(state)
        val short = (cost - state.hq.coins).coerceIn(0, Int.MAX_VALUE.toLong()).toInt()
        if (short > 0) {
            Text(pluralStringResource(R.plurals.hq_more_coins, short, short), Modifier.fillMaxWidth(), color = colors.secondary, style = kidText(18.sp), textAlign = TextAlign.Center)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            KidQuietButton(stringResource(R.string.hq_not_now), model::close, Modifier.weight(1f), enabled = !state.choices.isBusy)
            if (short > 0 || cost <= 0) {
                KidButton(stringResource(R.string.hq_earn_coins), { model.close(); go(HqExit.Quests) }, Modifier.weight(1f))
            } else {
                KidButton(stringResource(R.string.hq_get_it), { if (furniture != null) model.buy(furniture) else model.buy(weapon!!) }, Modifier.weight(1f), busy = state.choices.isBusy)
            }
        }
    }
}

@Composable
internal fun TrophyWindow(state: HqUiState.Open, model: HqViewModel, speak: (String) -> Unit) {
    val trophy = state.trophy ?: return
    val colors = MaterialTheme.colorScheme
    val words = if (trophy.title == null) trophyWords[trophy.id] else null
    val isPhone = isPhoneWindow()
    Window(model::close) {
        val about = @Composable {
            Text(trophyHow(trophy), color = colors.secondary, style = kidText(17.sp))
            val more = words?.let { stringResource(it.about) } ?: trophy.description
            if (more.isNotEmpty()) Text(more, style = kidText(17.sp))
        }
        Row(horizontalArrangement = Arrangement.spacedBy(if (isPhone) 12.dp else 20.dp)) {
            WebPicture(trophy.art(), null, Modifier.size(if (isPhone) 84.dp else 140.dp).clip(RoundedCornerShape(24.dp)))
            Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
                Text(trophyName(trophy), Modifier.semantics { heading() }, style = kidTitle(if (isPhone) 21.sp else 25.sp))
                if (!isPhone) about()
            }
            RoundButton(R.drawable.hq_close, stringResource(R.string.hq_close), Modifier.size(52.dp), onClick = model::close)
        }
        if (isPhone) about()
        if (words != null) {
            val praise = stringResource(words.praise)
            Row(
                Modifier.fillMaxWidth().background(colors.surfaceContainerHigh, RoundedCornerShape(24.dp)).padding(14.dp),
                Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
            ) {
                PetPicture(state.hq.buddy.picture, Modifier.size(66.dp).background(KidColors.pictureBack, RoundedCornerShape(33.dp)).padding(8.dp))
                Text(praise, Modifier.weight(1f), style = kidText(17.sp))
                SpeakButton(stringResource(R.string.hq_hear_pet, state.hq.buddy.name), { speak(praise) })
            }
        }
        Text(stringResource(R.string.hq_shelf), style = kidTitle(20.sp))
        Note(state)
        Row(Modifier.selectableGroup(), Arrangement.spacedBy(10.dp)) {
            state.hq.shelf.forEachIndexed { i, id ->
                val isOn = id == trophy.id
                val spoken = stringResource(R.string.hq_shelf_spot, i + 1)
                Surface(
                    selected = isOn, onClick = { if (!isOn) model.show(trophy.id, i) }, modifier = Modifier.weight(1f).semantics { contentDescription = spoken },
                    enabled = !state.choices.isBusy, shape = RoundedCornerShape(22.dp), color = colors.surfaceContainerHigh,
                    border = BorderStroke(3.dp, if (isOn) colors.primary else Color.Transparent),
                ) {
                    val place = @Composable {
                        Text("${i + 1}", style = kidTitle(22.sp))
                        Box(Modifier.size(42.dp)) {
                            state.hq.shown(id)?.let { WebPicture(it.art(), null, Modifier.fillMaxSize().clip(RoundedCornerShape(10.dp))) }
                        }
                    }
                    if (isPhone) Column(Modifier.padding(6.dp), Arrangement.spacedBy(2.dp), Alignment.CenterHorizontally) { place() }
                    else Row(Modifier.heightIn(min = 76.dp).padding(8.dp), Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) { place() }
                }
            }
        }
    }
}

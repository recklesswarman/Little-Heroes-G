package com.littleheroes.feature.pets

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.littleheroes.core.data.GearPart
import com.littleheroes.core.data.MagicEgg
import com.littleheroes.core.data.Pet
import com.littleheroes.core.data.PetGear
import com.littleheroes.core.data.PetKind
import com.littleheroes.core.data.PetMove
import com.littleheroes.core.data.PetMoves
import com.littleheroes.core.data.TripLand
import com.littleheroes.core.design.EmptyState
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.pictures.NightField
import com.littleheroes.core.pictures.KidCards
import com.littleheroes.core.pictures.KidColors
import com.littleheroes.core.pictures.KidPill
import com.littleheroes.core.pictures.KidTab
import com.littleheroes.core.pictures.KidTabs
import com.littleheroes.core.pictures.Money
import com.littleheroes.core.pictures.DressedPet
import com.littleheroes.core.pictures.worn
import com.littleheroes.core.pictures.Price
import com.littleheroes.core.pictures.WebPicture
import com.littleheroes.core.pictures.kidText
import com.littleheroes.core.pictures.kidTitle
import java.time.DayOfWeek
import java.time.format.TextStyle

internal val GearPart.words: Int
    get() = when (this) {
        GearPart.Head -> R.string.pets_head
        GearPart.Back -> R.string.pets_back
        GearPart.Chest -> R.string.pets_chest
        GearPart.Feet -> R.string.pets_feet
    }

@Composable
internal fun DressTab(state: PetsUiState.Open, model: PetsViewModel) {
    if (isPhoneWindow()) return PhoneDress(state, model)
    Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        BoxWithConstraints(Modifier.weight(0.35f)) {
            val side = maxWidth
            Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(14.dp)) {
                Box(Modifier.fillMaxWidth().height(minOf(side, 262.dp)).clip(RoundedCornerShape(28.dp))) {
                    NightField()
                    DressedPet(state.buddy.picture, state.page.gear.worn(), Modifier.matchParentSize().petGround(state.buddy.picture, 20.dp))
                    WearsIt(state)
                }
                Column(Modifier.selectableGroup(), Arrangement.spacedBy(10.dp)) {
                    for (parts in GearPart.entries.chunked(if (side < 210.dp) 1 else 2)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            for (part in parts) PartCard(part, state, model, Modifier.weight(1f))
                        }
                    }
                }
            }
        }
        LazyVerticalGrid(
            GridCells.Adaptive(190.dp), Modifier.weight(0.65f).selectableGroup(),
            horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            items(state.gearOfPart, key = { it.id }) { gear -> GearCard(gear, gear.id == state.gear?.id) { model.pick(gear) } }
        }
    }
}

@Composable
private fun PhoneDress(state: PetsUiState.Open, model: PetsViewModel) = Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
    Box(Modifier.fillMaxWidth().height(170.dp).clip(RoundedCornerShape(28.dp))) {
        NightField()
        DressedPet(state.buddy.picture, state.page.gear.worn(), Modifier.matchParentSize().petGround(state.buddy.picture, 12.dp))
        WearsIt(state)
    }
    Row(Modifier.selectableGroup(), Arrangement.spacedBy(8.dp)) {
        for (part in GearPart.entries) SmallPartCard(part, state, model, Modifier.weight(1f))
    }
    KidCards(state.gearOfPart, 140.dp) { gear -> GearCard(gear, gear.id == state.gear?.id) { model.pick(gear) } }
}

/** Says so when the pet wears something in the chosen place. */
@Composable
private fun BoxScope.WearsIt(state: PetsUiState.Open) {
    if (state.page.gear.none { it.part == state.choices.part && it.isWorn }) return
    Text(
        stringResource(R.string.pets_wears_it, state.buddy.name),
        Modifier.align(Alignment.BottomStart).padding(10.dp).background(Color(0xD609141E), RoundedCornerShape(50)).padding(horizontal = 14.dp, vertical = 6.dp),
        Color.White, style = kidTitle(14.sp), maxLines = 1, overflow = TextOverflow.Ellipsis,
    )
}

/** What the pet wears there. Its name is for TalkBack; it is also on the card below. */
@Composable
private fun SmallPartCard(part: GearPart, state: PetsUiState.Open, model: PetsViewModel, modifier: Modifier) {
    val worn = state.page.gear.find { it.part == part && it.isWorn }
    val words = stringResource(part.words)
    PickCard(state.choices.part == part, { model.part(part) }, modifier, "$words: ${worn?.name ?: stringResource(R.string.pets_nothing_yet)}") {
        Column(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 8.dp), Arrangement.spacedBy(4.dp), Alignment.CenterHorizontally) {
            Text(
                words, Modifier.clearAndSetSemantics {}, style = kidTitle(16.sp), maxLines = 1, softWrap = false,
                autoSize = TextAutoSize.StepBased(minFontSize = 8.sp, maxFontSize = 16.sp, stepSize = 0.5.sp),
            )
            Box(Modifier.size(44.dp), Alignment.Center) {
                if (worn != null) WebPicture(worn.art().picture, null, Modifier.fillMaxSize())
                else Icon(painterResource(R.drawable.pets_plus), null, Modifier.size(32.dp), tint = Color(0xFF5B7184))
            }
        }
    }
}

@Composable
private fun PartCard(part: GearPart, state: PetsUiState.Open, model: PetsViewModel, modifier: Modifier) {
    val worn = state.page.gear.find { it.part == part && it.isWorn }
    val name = worn?.name ?: stringResource(R.string.pets_nothing_yet)
    PickCard(state.choices.part == part, { model.part(part) }, modifier) {
        Column(Modifier.fillMaxWidth().heightIn(min = 160.dp).padding(horizontal = 10.dp, vertical = 9.dp), Arrangement.SpaceBetween, Alignment.CenterHorizontally) {
            Text(stringResource(part.words), style = kidTitle(17.sp))
            Box(Modifier.padding(vertical = 6.dp).size(66.dp), Alignment.Center) {
                if (worn != null) WebPicture(worn.art().picture, null, Modifier.fillMaxSize())
                else Icon(painterResource(R.drawable.pets_plus), null, Modifier.size(46.dp), tint = Color(0xFF5B7184))
            }
            Text(name, color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(15.sp), textAlign = TextAlign.Center, minLines = 2, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun GearCard(gear: PetGear, isOn: Boolean, onClick: () -> Unit) {
    PictureCard(gear.art(), gear.name, isOn, 112.dp, onClick) {
        val green = MaterialTheme.colorScheme.primary
        when {
            gear.isWorn -> Line(stringResource(R.string.pets_wearing), green, checkSign)
            gear.isOwned -> Line(stringResource(R.string.pets_yours), green, checkSign)
            else -> Price(gear.costCoins, Money.Coins, 16.sp)
        }
    }
}

@Composable
private fun PictureCard(art: Art, name: String, isOn: Boolean, height: Dp, onClick: () -> Unit, tag: String? = null, line: @Composable () -> Unit) {
    PickCard(isOn, onClick) {
        Box {
            Column(Modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, top = 10.dp, bottom = 13.dp), Arrangement.spacedBy(6.dp)) {
                ArtBox(art, Modifier.fillMaxWidth().height(height).clip(RoundedCornerShape(16.dp)))
                Column(Modifier.padding(horizontal = 5.dp), Arrangement.spacedBy(3.dp)) {
                    Text(name, style = kidTitle(17.sp), maxLines = 2, overflow = TextOverflow.Ellipsis)
                    line()
                }
            }
            if (tag != null) {
                val colors = MaterialTheme.colorScheme
                Surface(Modifier.padding(17.dp), RoundedCornerShape(14.dp), colors.secondary, colors.onSecondary) {
                    Text(tag, Modifier.padding(horizontal = 11.dp, vertical = 4.dp), style = kidTitle(15.sp))
                }
            }
        }
    }
}

@Composable
internal fun TripsTab(state: PetsUiState.Open, model: PetsViewModel) {
    if (state.page.lands.isEmpty()) {
        return EmptyState(stringResource(R.string.pets_no_trips), stringResource(R.string.pets_no_trips_detail))
    }
    val isPhone = isPhoneWindow()
    Column(if (isPhone) Modifier else Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(14.dp)) {
        if (isPhone) Column(Modifier.selectableGroup(), Arrangement.spacedBy(10.dp)) { Away(state, model, Modifier) }
        else Row(Modifier.selectableGroup(), Arrangement.spacedBy(14.dp)) { Away(state, model, Modifier.weight(1f)) }
        Column(Modifier.selectableGroup(), Arrangement.spacedBy(14.dp)) {
            for (row in state.page.lands.chunked(2)) {
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    for (land in row) LandCard(land, state, model, Modifier.weight(1f))
                    if (row.size == 1) Box(Modifier.weight(1f))
                }
            }
        }
        Row(Modifier.selectableGroup(), Arrangement.spacedBy(14.dp)) {
            val names = listOf(R.string.pets_quick_look, R.string.pets_long_walk, R.string.pets_big_trip)
            state.page.tripLengths.forEachIndexed { i, length ->
                PickCard(length.minutes == state.length.minutes, { model.choose { it.copy(minutes = length.minutes, tripId = null) } }, Modifier.weight(1f)) {
                    Column(Modifier.fillMaxWidth().heightIn(min = 72.dp).padding(6.dp), Arrangement.Center, Alignment.CenterHorizontally) {
                        Text(timeWords(length.minutes), style = kidTitle(19.sp), textAlign = TextAlign.Center)
                        names.getOrNull(i)?.let { Text(stringResource(it), color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(16.sp), textAlign = TextAlign.Center) }
                    }
                }
            }
        }
        state.page.tripSnackPrice?.let { PackSnack(it, state, model) }
    }
}

@Composable
private fun Away(state: PetsUiState.Open, model: PetsViewModel, modifier: Modifier) {
    val page = state.page
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    for (trip in page.trips) {
        val pet = page.pets.find { it.id == trip.petId }
        val isBack = trip.isBack(state.now)
        AwayCard(
            pet?.art(), stringResource(if (isBack) R.string.pets_is_back else R.string.pets_is_exploring, trip.petName),
            if (isBack) stringResource(R.string.pets_open_postcard) else timeLeft(state.now, trip.endsAt),
            if (isBack) MaterialTheme.colorScheme.secondary else quiet,
            state.choices.tripId == trip.id, modifier,
        ) { model.choose { it.copy(tripId = trip.id) } }
    }
    val plan = { model.choose { it.copy(tripId = null) } }
    if (state.hasTripPlace) {
        AwayCard(
            null, stringResource(if (page.trips.isEmpty()) R.string.pets_a_pet_can_go else R.string.pets_one_more_can_go),
            stringResource(R.string.pets_plan_below), quiet, state.trip == null, modifier, plan,
        )
    }
    if (page.trips.size + (if (state.hasTripPlace) 1 else 0) < 2) {
        AwayCard(
            null, stringResource(R.string.pets_and_one_more),
            stringResource(if (page.tripPlaces >= 2) R.string.pets_two_at_once else R.string.pets_later_two), quiet, false, modifier, plan,
        )
    }
}

@Composable
private fun AwayCard(art: Art?, name: String, line: String, lineColor: Color, isOn: Boolean, modifier: Modifier, onClick: () -> Unit) {
    PickCard(isOn, onClick, modifier) {
        Row(Modifier.fillMaxWidth().heightIn(min = 84.dp).padding(start = 8.dp, top = 8.dp, bottom = 8.dp, end = 14.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            val at = Modifier.size(68.dp).clip(RoundedCornerShape(16.dp))
            if (art != null) ArtBox(art, at)
            else Box(at.background(KidColors.pictureBack), Alignment.Center) { Icon(painterResource(R.drawable.pets_plus), null, Modifier.size(40.dp), tint = Color(0xFF5B7184)) }
            Column {
                Text(name, style = kidTitle(18.sp))
                Text(line, color = lineColor, style = kidText(16.sp))
            }
        }
    }
}

@Composable
private fun LandCard(land: TripLand, state: PetsUiState.Open, model: PetsViewModel, modifier: Modifier) {
    val isLoved = land.id in state.buddy.lovedLands
    val loves = stringResource(R.string.pets_loves_it_spoken, state.buddy.name)
    val isOn = land.id == state.land?.id
    Surface(
        selected = isOn,
        onClick = { model.choose { it.copy(landId = land.id, tripId = null) } },
        modifier = modifier.semantics { if (isLoved) stateDescription = loves },
        shape = RoundedCornerShape(28.dp),
        border = BorderStroke(4.dp, if (isOn) Color.White else Color.Transparent),
    ) {
        Box(Modifier.height(171.dp)) {
            ArtBox(Art.Land(land.id), Modifier.matchParentSize())
            if (isLoved) {
                Row(
                    Modifier.align(Alignment.TopEnd).padding(14.dp).background(MaterialTheme.colorScheme.secondary, RoundedCornerShape(16.dp))
                        .padding(horizontal = 12.dp, vertical = 5.dp).clearAndSetSemantics {},
                    Arrangement.spacedBy(5.dp), Alignment.CenterVertically,
                ) {
                    val ink = MaterialTheme.colorScheme.onSecondary
                    Icon(painterResource(R.drawable.pets_heart), null, Modifier.size(16.dp), tint = ink)
                    Text(stringResource(R.string.pets_loves_it), color = ink, style = kidTitle(15.sp))
                }
            }
            Text(
                land.name, Modifier.align(Alignment.BottomStart).fillMaxWidth().background(Color(0xD609141E)).padding(start = 18.dp, end = 14.dp, top = 9.dp, bottom = 14.dp),
                color = Color.White, style = kidTitle(18.sp),
            )
        }
    }
}

@Composable
private fun PackSnack(price: Long, state: PetsUiState.Open, model: PetsViewModel) {
    val colors = MaterialTheme.colorScheme
    val isOn = state.hasSnack
    Surface(
        checked = isOn,
        onCheckedChange = { on -> model.choose { it.copy(hasSnack = on, tripId = null) } },
        modifier = Modifier.fillMaxWidth(),
        enabled = state.canPack,
        shape = RoundedCornerShape(20.dp),
        color = colors.surfaceContainer,
        contentColor = colors.onSurface,
        border = BorderStroke(3.dp, if (isOn) colors.primary else Color.Transparent),
    ) {
        Row(Modifier.heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            state.page.snacks.firstOrNull { it.isFree }?.let { WebPicture(it.art().picture, null, Modifier.size(34.dp)) }
            Text(stringResource(R.string.pets_pack), Modifier.weight(1f), style = kidTitle(17.sp))
            if (isOn) Line(stringResource(R.string.pets_packed), colors.primary, checkSign) else Price(price, Money.Coins, 17.sp)
        }
    }
}

@Composable
internal fun MovesTab(state: PetsUiState.Open, model: PetsViewModel) {
    val moves = state.moves ?: return
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Streak(moves, state, model)
        if (isPhoneWindow()) return@Column KidCards(moves.moves, 140.dp) { move -> MoveCard(move, move.id == state.move?.id) { model.choose { it.copy(moveId = move.id) } } }
        LazyVerticalGrid(
            GridCells.Adaptive(165.dp), Modifier.fillMaxWidth().selectableGroup(),
            horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            items(moves.moves, key = { it.id }) { move -> MoveCard(move, move.id == state.move?.id) { model.choose { it.copy(moveId = move.id) } } }
        }
    }
}

@Composable
private fun MoveCard(move: PetMove, isOn: Boolean, onClick: () -> Unit) {
    val name = moveNames[move.id]?.let { stringResource(it) } ?: move.id
    PictureCard(move.coach.art(), name, isOn, 148.dp, onClick, stringResource(R.string.pets_today).takeIf { move.isTodaysCoach }) {
        val colors = MaterialTheme.colorScheme
        Text(
            if (move.isDoneToday) stringResource(R.string.pets_done_today) else stringResource(R.string.pets_with, move.coach.name),
            color = if (move.isDoneToday) colors.primary else colors.onSurfaceVariant, style = kidText(15.sp),
        )
    }
}

@Composable
private fun Streak(moves: PetMoves, state: PetsUiState.Open, model: PetsViewModel) {
    val colors = MaterialTheme.colorScheme
    val words = pluralStringResource(R.plurals.pets_streak, moves.daysInARow, moves.daysInARow)
    BoxWithConstraints(Modifier.background(colors.surfaceContainer, RoundedCornerShape(24.dp)).padding(horizontal = 16.dp, vertical = 14.dp)) {
        val title = @Composable { at: Modifier -> Text(words, at, style = kidTitle(18.sp)) }
        val days = @Composable { Week(moves) }
        val lengths = @Composable { at: Modifier ->
            KidTabs(
                listOf(30 to R.string.pets_seconds_30, 45 to R.string.pets_seconds_45, 60 to R.string.pets_seconds_60).map { KidTab(it.first, stringResource(it.second)) },
                state.choices.seconds, { seconds -> model.choose { it.copy(seconds = seconds) } }, at,
            )
        }
        if (maxWidth >= 660.dp) {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
                title(Modifier.weight(1f))
                days()
                lengths(Modifier.width(272.dp))
            }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                title(Modifier)
                days()
                lengths(Modifier.fillMaxWidth())
            }
        }
    }
}

/** The streak's words say it for TalkBack. */
@Composable
private fun Week(moves: PetMoves) {
    val colors = MaterialTheme.colorScheme
    val locale = LocalConfiguration.current.locales[0]
    Row(Modifier.clearAndSetSemantics {}, Arrangement.spacedBy(if (isPhoneWindow()) 3.dp else 6.dp)) {
        for (day in listOf(DayOfWeek.SUNDAY) + DayOfWeek.entries.dropLast(1)) {
            val isDone = day in moves.days
            Column(Modifier.width(38.dp), Arrangement.spacedBy(3.dp), Alignment.CenterHorizontally) {
                val edge = if (isDone) colors.primary else if (day == moves.today) colors.secondary else Color(0xFF3B4854)
                Box(
                    Modifier.size(36.dp).background(if (isDone) colors.primary else Color.Transparent, CircleShape).border(3.dp, edge, CircleShape),
                    Alignment.Center,
                ) { if (isDone) Icon(painterResource(checkSign), null, Modifier.size(20.dp), tint = colors.onPrimary) }
                Text(day.getDisplayName(TextStyle.SHORT, locale), style = kidText(15.sp), maxLines = 1, softWrap = false)
            }
        }
    }
}

@Composable
internal fun AllTab(state: PetsUiState.Open, model: PetsViewModel) {
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        FlowRow(Modifier.fillMaxWidth().selectableGroup(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp)) {
            KidPill(stringResource(R.string.pets_kind_all), state.choices.kind == null, { model.choose { it.copy(kind = null) } })
            PetKind.entries.forEach { kind -> KidPill(stringResource(kind.words), state.choices.kind == kind, { model.choose { it.copy(kind = kind) } }) }
        }
        if (state.friends.isEmpty() && state.eggs.isEmpty()) {
            EmptyState(stringResource(R.string.pets_no_kind), stringResource(R.string.pets_no_kind_detail))
        } else {
            val (mine, others) = state.friends.partition { it.isOwned }
            if (isPhoneWindow()) return@Column KidCards(mine + state.eggs + others, 140.dp) { friend ->
                if (friend is Pet) FriendCard(friend, state, model) else if (friend is MagicEgg) EggCard(friend, state, model)
            }
            LazyVerticalGrid(
                GridCells.Adaptive(165.dp), Modifier.fillMaxSize().selectableGroup(),
                horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                items(mine, key = { it.id }) { pet -> FriendCard(pet, state, model) }
                items(state.eggs, key = { "egg " + it.id }) { egg -> EggCard(egg, state, model) }
                items(others, key = { it.id }) { pet -> FriendCard(pet, state, model) }
            }
        }
    }
}

@Composable
private fun EggCard(egg: MagicEgg, state: PetsUiState.Open, model: PetsViewModel) {
    val left = state.tapsLeft(egg)
    PictureCard(egg.art(left), stringResource(R.string.pets_egg), egg.id == state.egg?.id, 118.dp, { model.choose { it.copy(friendId = egg.id) } }) {
        Line(pluralStringResource(R.plurals.pets_taps, left, left), KidColors.spark)
    }
}

@Composable
private fun FriendCard(pet: Pet, state: PetsUiState.Open, model: PetsViewModel) {
    PictureCard(pet.art(), pet.name, pet.id == state.friend?.id, 118.dp, { model.choose { it.copy(friendId = pet.id) } }) {
        val colors = MaterialTheme.colorScheme
        when {
            pet.isOwned && pet.id == state.buddy.id -> Line(stringResource(R.string.pets_with_you), colors.primary, checkSign)
            pet.isOwned -> Line(stringResource(R.string.pets_level, pet.level), colors.onSurface)
            pet.price == 0L -> Line(stringResource(R.string.pets_free), colors.primary)
            else -> Price(pet.price ?: 0, Money.Coins, 16.sp)
        }
    }
}

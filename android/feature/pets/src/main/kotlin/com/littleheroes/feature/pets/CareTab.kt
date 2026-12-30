package com.littleheroes.feature.pets

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.littleheroes.core.data.MagicEgg
import com.littleheroes.core.data.GearPart
import com.littleheroes.core.data.Pet
import com.littleheroes.core.data.PetNeeds
import com.littleheroes.core.data.PetSnack
import com.littleheroes.core.data.PetToy
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.design.readAloud
import com.littleheroes.core.pictures.NightField
import com.littleheroes.core.pictures.KidBar
import com.littleheroes.core.pictures.KidCards
import com.littleheroes.core.pictures.KidColors
import com.littleheroes.core.pictures.KidPill
import com.littleheroes.core.pictures.Money
import com.littleheroes.core.pictures.DressedPet
import com.littleheroes.core.pictures.worn
import com.littleheroes.core.pictures.Price
import com.littleheroes.core.pictures.WebPicture
import com.littleheroes.core.pictures.kidText
import com.littleheroes.core.pictures.kidTitle
import kotlinx.coroutines.delay

private val glass = Color(0xD609141E)

@Composable
internal fun CareTab(state: PetsUiState.Open, model: PetsViewModel) {
    val isPhone = isPhoneWindow()
    Column(if (isPhone) Modifier else Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(if (isPhone) 12.dp else 14.dp)) {
        if (isPhone) PhoneScene(state, model) else Scene(state, model)
        FlowRow(Modifier.fillMaxWidth().selectableGroup(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp)) {
            for ((way, words) in listOf(CareWay.Snacks to R.string.pets_snacks, CareWay.Bath to R.string.pets_bath, CareWay.Toys to R.string.pets_toys)) {
                KidPill(stringResource(words), state.choices.way == way, { model.choose { it.copy(way = way) } })
            }
        }
        if (isPhone) PhoneShelf(state, model) else Shelf(state, model)
    }
}

@Composable
private fun Scene(state: PetsUiState.Open, model: PetsViewModel) {
    val pet = state.buddy
    BoxWithConstraints(Modifier.fillMaxWidth().clip(RoundedCornerShape(28.dp))) {
        val isNarrow = maxWidth < 640.dp
        Box(Modifier.heightIn(min = 396.dp).height(IntrinsicSize.Min)) {
            NightField()
            Animal(pet, state.page.gear.worn(), state.choices, 340.dp, Modifier.align(Alignment.TopCenter).offset(x = (-25).dp))
            Column(Modifier.fillMaxWidth().padding(14.dp), Arrangement.spacedBy(14.dp)) {
                Row(Modifier.weight(1f)) {
                    Column(Modifier.width(if (isNarrow) 180.dp else 212.dp), Arrangement.SpaceBetween) {
                        Column(Modifier.padding(bottom = 14.dp), Arrangement.spacedBy(14.dp)) {
                            About(pet)
                            if (isNarrow) Bubble(state)
                        }
                        state.page.eggs.firstOrNull()?.let { egg -> EggButton(egg, state, model) }
                    }
                    Spacer(Modifier.weight(1f))
                    if (!isNarrow) Bubble(state)
                    Spacer(Modifier.width(8.dp))
                    Tricks(pet, model)
                }
                Needs(pet.needs)
            }
        }
    }
}

/** The whole pet with what it says beside its head, and everything else under it. */
@Composable
private fun PhoneScene(state: PetsUiState.Open, model: PetsViewModel) {
    val pet = state.buddy
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        BoxWithConstraints(Modifier.fillMaxWidth().clip(RoundedCornerShape(28.dp))) {
            // The pet gets what the words leave, so they never lie over its face.
            val words = minOf(maxWidth * (0.36f * LocalDensity.current.fontScale).coerceIn(0.36f, 0.46f), 180.dp)
            // On a phone's side there is only room for a smaller one.
            val size = minOf(maxWidth - words, if (maxWidth > 480.dp) 165.dp else 230.dp)
            NightField()
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), Arrangement.Center) {
                Column(Modifier.width(words).fillMaxHeight().padding(start = 10.dp, top = 14.dp, bottom = 10.dp), Arrangement.SpaceBetween) {
                    Bubble(state)
                    Row(Modifier.padding(top = 10.dp), Arrangement.spacedBy(8.dp)) {
                        Turn(stringResource(R.string.pets_turn_left), R.drawable.pets_left, Modifier) { model.turn(left = true) }
                        Turn(stringResource(R.string.pets_turn_right), R.drawable.pets_right, Modifier) { model.turn(left = false) }
                    }
                }
                Animal(pet, state.page.gear.worn(), state.choices, size, Modifier.align(Alignment.Bottom))
            }
        }
        FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp)) {
            Trick(stringResource(R.string.pets_pat), R.drawable.pets_heart) { model.pat(pet) }
            Trick(stringResource(R.string.pets_tickle), R.drawable.pets_smile) { model.play(PetMood.Tickle) }
            Trick(stringResource(R.string.pets_whistle), R.drawable.pets_whistle) { model.play(PetMood.Whistle) }
        }
        state.page.eggs.firstOrNull()?.let { egg -> EggButton(egg, state, model, Modifier.fillMaxWidth(), MaterialTheme.colorScheme.surfaceContainer) }
        Column(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainer, RoundedCornerShape(24.dp)).padding(14.dp), Arrangement.spacedBy(10.dp)) {
            PetName(pet)
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                PetLevel(pet, Modifier.weight(1f))
                PetFriendship(pet, Modifier.weight(1f))
            }
            if (pet.hasSparklyTeeth) SparklyTeeth()
            PhoneNeeds(pet.needs)
        }
    }
}

/** The pet leans, rolls or hops for a moment. With animations off it changes at once. */
@Composable
private fun Animal(pet: Pet, wears: Map<GearPart, String>, choices: Choices, size: Dp, modifier: Modifier) {
    var isMoving by remember { mutableStateOf(false) }
    LaunchedEffect(choices.moodCount) {
        if (choices.moodCount == 0) return@LaunchedEffect
        isMoving = true
        delay(1_100)
        isMoving = false
    }
    val mood = choices.mood.takeIf { isMoving }
    val turn by animateFloatAsState(if (mood == PetMood.Tickle) 170f else if (mood == PetMood.Pat) -5f else if (mood == PetMood.Play) 6f else 0f, spring(0.6f, 200f), label = "turn")
    val up by animateFloatAsState(if (mood == PetMood.Whistle || mood == PetMood.New) -22f else 0f, spring(0.4f, 400f), label = "up")
    val side by animateFloatAsState(if (mood == PetMood.Play) 26f else 0f, spring(0.5f, 300f), label = "side")
    Box(modifier.size(size).petGround(pet.picture, size / 10)) {
        DressedPet(
            pet.picture, wears,
            Modifier.matchParentSize().graphicsLayer {
                translationX = side.dp.toPx()
                translationY = up.dp.toPx()
                rotationZ = turn
                scaleX = if (choices.looksLeft) -1f else 1f
            },
        )
        if (mood == PetMood.Bubbles) Suds()
    }
}

@Composable
private fun BoxScope.Suds() = Canvas(Modifier.matchParentSize()) {
    repeat(16) { i ->
        drawCircle(
            Color(0xD9E2F7FF), (8 + i * 13 % 34 / 2f).dp.toPx(),
            Offset(size.width * (0.1f + i * 71 % 250 / 310f), size.height * (0.18f + i * 47 % 230 / 340f)),
        )
    }
}

@Composable
private fun About(pet: Pet) {
    Column(Modifier.fillMaxWidth().background(glass, RoundedCornerShape(20.dp)).padding(horizontal = 14.dp, vertical = 12.dp), Arrangement.spacedBy(8.dp)) {
        PetName(pet)
        PetLevel(pet)
        PetFriendship(pet)
        if (pet.hasSparklyTeeth) SparklyTeeth()
    }
}

@Composable
private fun PetName(pet: Pet) = Text(pet.name, Modifier.semantics { heading() }, style = kidTitle(24.sp), maxLines = 2, overflow = TextOverflow.Ellipsis)

@Composable
private fun PetLevel(pet: Pet, modifier: Modifier = Modifier) = Column(modifier, Arrangement.spacedBy(5.dp)) {
    Text(stringResource(R.string.pets_level, pet.level), style = kidText(16.sp))
    KidBar(pet.levelPart, MaterialTheme.colorScheme.primary, 10.dp)
}

@Composable
private fun PetFriendship(pet: Pet, modifier: Modifier = Modifier) = Column(modifier, Arrangement.spacedBy(5.dp)) {
    Text(stringResource(R.string.pets_friendship, pet.friendship), style = kidText(16.sp))
    KidBar(pet.friendshipPart, MaterialTheme.colorScheme.secondary, 10.dp)
}

@Composable
private fun SparklyTeeth() = Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
    val color = MaterialTheme.colorScheme.tertiary
    Icon(painterResource(R.drawable.pets_sparkle), null, Modifier.size(18.dp), tint = color)
    Text(stringResource(R.string.pets_sparkly), color = color, style = kidText(16.sp))
}

@Composable
private fun EggButton(egg: MagicEgg, state: PetsUiState.Open, model: PetsViewModel, modifier: Modifier = Modifier, color: Color = glass) {
    Surface(
        onClick = { model.tap(egg, state.page.hasRoom) },
        modifier = modifier,
        enabled = !state.choices.isBusy,
        shape = RoundedCornerShape(20.dp),
        color = color,
        contentColor = MaterialTheme.colorScheme.onSurface,
    ) {
        Row(Modifier.padding(start = 6.dp, top = 6.dp, bottom = 6.dp, end = 14.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
            val left = state.tapsLeft(egg)
            WebPicture(egg.art(left).picture, null, Modifier.size(84.dp, 92.dp))
            Column(Modifier.weight(1f, fill = false)) {
                Text(stringResource(R.string.pets_egg_here), style = kidTitle(17.sp))
                Text(pluralStringResource(R.plurals.pets_taps, left, left), color = KidColors.spark, style = kidTitle(16.sp))
            }
        }
    }
}

@Composable
private fun Bubble(state: PetsUiState.Open) {
    val words = said(state)
    Surface(
        Modifier.widthIn(max = 134.dp), RoundedCornerShape(topStart = 18.dp, topEnd = 18.dp, bottomEnd = 18.dp, bottomStart = 4.dp),
        Color.White, Color(0xFF12202C),
    ) { Text(words, Modifier.padding(horizontal = 12.dp, vertical = 10.dp).readAloud(words), style = kidTitle(16.sp)) }
}

/** What the pet says to the kid. */
@Composable
private fun said(state: PetsUiState.Open): String {
    val needs = state.buddy.needs
    val kid = state.page.kid.name
    return when (state.choices.mood) {
        PetMood.Hello -> {
            val lowest = listOf(needs.tummy to R.string.pets_say_hungry, needs.clean to R.string.pets_say_dirty, needs.happy to R.string.pets_say_bored, needs.energy to R.string.pets_say_tired)
                .minBy { it.first }
            stringResource(if (lowest.first < 70) lowest.second else R.string.pets_say_hello, kid)
        }
        PetMood.Pat -> stringResource(R.string.pets_say_pat)
        PetMood.Tickle -> stringResource(R.string.pets_say_tickle)
        PetMood.Whistle -> stringResource(R.string.pets_say_whistle)
        PetMood.Yum -> stringResource(if (needs.tummy >= 100) R.string.pets_say_full else R.string.pets_say_yum)
        PetMood.Bubbles -> stringResource(if (needs.clean >= 100) R.string.pets_say_sparkly else R.string.pets_say_bubbles)
        PetMood.Play -> stringResource(R.string.pets_say_play)
        PetMood.New -> stringResource(R.string.pets_say_new, state.buddy.name)
    }
}

@Composable
private fun Tricks(pet: Pet, model: PetsViewModel) {
    Column(Modifier.width(IntrinsicSize.Max).widthIn(min = 116.dp), Arrangement.spacedBy(8.dp)) {
        Trick(stringResource(R.string.pets_pat), R.drawable.pets_heart, Modifier.fillMaxWidth()) { model.pat(pet) }
        Trick(stringResource(R.string.pets_tickle), R.drawable.pets_smile, Modifier.fillMaxWidth()) { model.play(PetMood.Tickle) }
        Trick(stringResource(R.string.pets_whistle), R.drawable.pets_whistle, Modifier.fillMaxWidth()) { model.play(PetMood.Whistle) }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Turn(stringResource(R.string.pets_turn_left), R.drawable.pets_left, Modifier.weight(1f)) { model.turn(left = true) }
            Turn(stringResource(R.string.pets_turn_right), R.drawable.pets_right, Modifier.weight(1f)) { model.turn(left = false) }
        }
    }
}

@Composable
private fun Trick(words: String, icon: Int, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Surface(onClick, modifier, shape = RoundedCornerShape(24.dp), color = MaterialTheme.colorScheme.surfaceContainer) {
        Row(Modifier.heightIn(min = 48.dp).padding(horizontal = 13.dp), Arrangement.spacedBy(7.dp), Alignment.CenterVertically) {
            Icon(painterResource(icon), null, Modifier.size(20.dp))
            Text(words, style = kidTitle(16.sp))
        }
    }
}

@Composable
private fun Turn(words: String, icon: Int, modifier: Modifier, onClick: () -> Unit) {
    Surface(onClick, modifier.semantics { contentDescription = words }, shape = RoundedCornerShape(24.dp), color = MaterialTheme.colorScheme.surfaceContainer) {
        Box(Modifier.heightIn(min = 48.dp).widthIn(min = 48.dp), Alignment.Center) { Icon(painterResource(icon), null, Modifier.size(22.dp)) }
    }
}

@Composable
private fun Needs(needs: PetNeeds) {
    val colors = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().background(glass, RoundedCornerShape(18.dp)).padding(start = 16.dp, end = 16.dp, top = 9.dp, bottom = 11.dp), Arrangement.spacedBy(20.dp)) {
        Need(R.string.pets_tummy, needs.tummy, colors.secondary, Modifier.weight(1f))
        Need(R.string.pets_clean, needs.clean, colors.tertiary, Modifier.weight(1f))
        Need(R.string.pets_happy, needs.happy, colors.primary, Modifier.weight(1f))
        Need(R.string.pets_energy, needs.energy, KidColors.spark, Modifier.weight(1f))
    }
}

@Composable
private fun PhoneNeeds(needs: PetNeeds) {
    val colors = MaterialTheme.colorScheme
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        Need(R.string.pets_tummy, needs.tummy, colors.secondary, Modifier.weight(1f))
        Need(R.string.pets_clean, needs.clean, colors.tertiary, Modifier.weight(1f))
    }
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        Need(R.string.pets_happy, needs.happy, colors.primary, Modifier.weight(1f))
        Need(R.string.pets_energy, needs.energy, KidColors.spark, Modifier.weight(1f))
    }
}

@Composable
private fun Need(name: Int, value: Int, color: Color, modifier: Modifier) {
    val words = stringResource(name)
    val spoken = stringResource(R.string.pets_need_spoken, words, value)
    Column(modifier.clearAndSetSemantics { contentDescription = spoken }, Arrangement.spacedBy(5.dp)) {
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
            Text(words, Modifier.weight(1f, fill = false), style = kidText(16.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(value.toString(), style = kidText(16.sp))
        }
        val part by animateFloatAsState(value / 100f, label = words)
        KidBar(part, color, 10.dp)
    }
}

@Composable
private fun Shelf(state: PetsUiState.Open, model: PetsViewModel) {
    val at = Modifier.width(124.dp)
    LazyRow(Modifier.fillMaxWidth().selectableGroup(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        when (state.choices.way) {
            CareWay.Snacks -> items(state.page.snacks, key = { it.id }) { SnackCard(it, state, model, at) }
            CareWay.Bath -> item { SpongeCard(at) }
            CareWay.Toys -> items(state.page.toys, key = { it.id }) { ToyCard(it, state, model, at) }
        }
    }
}

@Composable
private fun PhoneShelf(state: PetsUiState.Open, model: PetsViewModel) {
    val at = Modifier.fillMaxWidth()
    when (state.choices.way) {
        CareWay.Snacks -> KidCards(state.page.snacks, 100.dp, gap = 10.dp) { SnackCard(it, state, model, at) }
        CareWay.Bath -> SpongeCard(Modifier.width(124.dp))
        CareWay.Toys -> KidCards(state.page.toys, 100.dp, gap = 10.dp) { ToyCard(it, state, model, at) }
    }
}

@Composable
private fun SnackCard(snack: PetSnack, state: PetsUiState.Open, model: PetsViewModel, modifier: Modifier) {
    val green = MaterialTheme.colorScheme.primary
    val name = shortSnackNames[snack.id]?.let { stringResource(it) } ?: snack.name
    ShelfCard(snack.art(), name, snack.id == state.snack?.id, modifier, { model.choose { it.copy(snackId = snack.id) } }) {
        when {
            snack.isFree -> Line(stringResource(R.string.pets_free), green)
            snack.left > 0 -> Line(pluralStringResource(R.plurals.pets_left, snack.left, snack.left), green)
            else -> Price(snack.costCoins, Money.Coins, 16.sp)
        }
    }
}

@Composable
private fun SpongeCard(modifier: Modifier) =
    ShelfCard(sponge, stringResource(R.string.pets_sponge), true, modifier, {}) { Line(stringResource(R.string.pets_free), MaterialTheme.colorScheme.primary) }

@Composable
private fun ToyCard(toy: PetToy, state: PetsUiState.Open, model: PetsViewModel, modifier: Modifier) =
    ShelfCard(toy.art(), toy.name, toy.id == state.toy?.id, modifier, { model.choose { it.copy(toyId = toy.id) } }) {
        Line(stringResource(R.string.pets_yours), MaterialTheme.colorScheme.primary)
    }

@Composable
private fun ShelfCard(art: Art, name: String, isOn: Boolean, modifier: Modifier, onClick: () -> Unit, line: @Composable () -> Unit) {
    PickCard(isOn, onClick, modifier) {
        Column(Modifier.fillMaxWidth().padding(start = 9.dp, end = 9.dp, top = 9.dp, bottom = 9.dp), Arrangement.spacedBy(2.dp), Alignment.CenterHorizontally) {
            ArtBox(art, Modifier.fillMaxWidth().height(72.dp).clip(RoundedCornerShape(16.dp)), 7.dp)
            // The cards are narrower on a phone: a long name takes a second line there, and each card in a row keeps its height.
            val lines = if (isPhoneWindow()) 2 else 1
            Text(name, Modifier.padding(top = 3.dp), style = kidText(15.sp), textAlign = TextAlign.Center, minLines = lines, maxLines = lines, overflow = TextOverflow.Ellipsis)
            line()
        }
    }
}

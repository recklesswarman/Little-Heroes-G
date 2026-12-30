package com.littleheroes.feature.herohq

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.littleheroes.core.data.Furniture
import com.littleheroes.core.data.GearPart
import com.littleheroes.core.data.HqSpot
import com.littleheroes.core.data.Trophy
import com.littleheroes.core.data.WEB_ORIGIN
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.design.readAloud
import com.littleheroes.core.pictures.KidCards
import com.littleheroes.core.pictures.DressedPet
import com.littleheroes.core.pictures.worn
import com.littleheroes.core.pictures.WebPicture
import com.littleheroes.core.pictures.groundShadow
import com.littleheroes.core.pictures.isCutOut
import com.littleheroes.core.pictures.kidText
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.core.pictures.softEnd
import com.littleheroes.core.pictures.R as Parts

private val glass = Color(0x6B060E16)
private val sky = Color(0xFF5FD4EC)

internal fun drawing(name: String) = "file:///android_asset/hq/$name.svg"
internal fun Furniture.art() = if (id in drawnFurniture) drawing(id) else picture.orEmpty()
/** Something from the shop has its own picture, also when a villain's trophy has the same id. */
internal fun Trophy.art() = if (title == null && id in drawnTrophies) drawing(id) else picture

/** A place in the room, on the sheet it was drawn on. */
private class Place(val x: Int, val y: Int, val width: Int, val height: Int)

/** Where everything stands, on a tablet on its side and upright. */
private class Plan(
    val width: Int, val height: Int, val name: String, val things: Map<HqSpot, Place>, val pet: Place, val napping: Place, val hopping: Place,
    val shelf: Place, val prize: Int, val firstPrize: Int, val step: Int, val prizeTop: Int, val glow: Place, val bubble: Place,
)

private val wide = Plan(
    1124, 588, "",
    mapOf(
        HqSpot.Rug to Place(322, 424, 480, 164), HqSpot.Bed to Place(20, 268, 330, 253), HqSpot.Light to Place(664, 206, 176, 136),
        HqSpot.Desk to Place(816, 226, 288, 221), HqSpot.PetSpot to Place(846, 432, 240, 152),
    ),
    pet = Place(432, 236, 260, 260), napping = Place(80, 280, 190, 190), hopping = Place(872, 270, 190, 190),
    shelf = Place(266, 134, 592, 13), prize = 100, firstPrize = 280, step = 116, prizeTop = 30,
    glow = Place(574, 116, 356, 276), bubble = Place(332, 156, 460, 80),
)
private val tall = Plan(
    752, 862, "_tall",
    mapOf(
        HqSpot.Rug to Place(146, 680, 460, 157), HqSpot.Bed to Place(10, 336, 326, 250), HqSpot.Light to Place(552, 584, 190, 146),
        HqSpot.Desk to Place(456, 322, 286, 219), HqSpot.PetSpot to Place(2, 680, 228, 174),
    ),
    pet = Place(246, 470, 260, 260), napping = Place(70, 348, 190, 190), hopping = Place(20, 510, 190, 190),
    shelf = Place(186, 160, 558, 13), prize = 98, firstPrize = 200, step = 108, prizeTop = 58,
    glow = Place(462, 494, 370, 286), bubble = Place(146, 386, 460, 80),
)

/** One new piece in its place in a plain room, with [pet] beside it, to show it before the kids get it. */
@Composable
fun FurnitureInRoom(spot: HqSpot, picture: String, pet: String?, modifier: Modifier = Modifier) {
    val plan = tall
    BoxWithConstraints(modifier.aspectRatio(plan.width.toFloat() / plan.height), Alignment.BottomCenter) {
        WebPicture(drawing("room_dino_treehouse${plan.name}"), null, Modifier.matchParentSize(), ContentScale.Crop)
        val scale = minOf(maxWidth / plan.width, maxHeight / plan.height)
        Box(Modifier.size(scale * plan.width, scale * plan.height)) {
            // The pet first, so that the new piece is in front of it.
            if (pet != null) DressedPet(pet, emptyMap(), Modifier.at(plan.pet, scale))
            WebPicture(picture, null, Modifier.at(plan.things.getValue(spot), scale))
        }
    }
}

/** The room as the kid furnished it. Without [model] it is only a picture. */
@Composable
internal fun Room(state: HqUiState.Open, model: HqViewModel?, isWide: Boolean, modifier: Modifier) {
    val hq = state.hq
    val plan = if (isWide) wide else tall
    BoxWithConstraints(modifier.clip(RoundedCornerShape(if (model == null) 28.dp else 32.dp)), Alignment.BottomCenter) {
        WebPicture(drawing("room_${hq.roomId}${plan.name}"), null, Modifier.matchParentSize(), ContentScale.Crop)
        if (hq.isNight) WebPicture(drawing("night${plan.name}"), null, Modifier.matchParentSize(), ContentScale.Crop)
        val scale = minOf(maxWidth / plan.width, maxHeight / plan.height)
        val beside = (maxWidth - scale * plan.width) / 2
        Box(Modifier.size(scale * plan.width, scale * plan.height)) {
            if (hq.isNight) {
                Box(Modifier.at(plan.glow, scale).background(Brush.radialGradient(listOf(Color(0x80FFE296), Color.Transparent))))
            }
            Shelf(state, model, plan, scale)
            for (spot in listOf(HqSpot.Rug, HqSpot.Light, HqSpot.Bed, HqSpot.Desk, HqSpot.PetSpot)) {
                val thing = hq.placed(spot) ?: continue
                val place = Modifier.at(plan.things.getValue(spot), scale)
                val picture = @Composable { WebPicture(thing.art(), null, Modifier.fillMaxSize()) }
                if (model == null) Box(place) { picture() }
                else Box(place.press(spokenFor(thing, hq.buddy.name)) { use(thing, state, model) }) { picture() }
            }
            Buddy(state, model, plan, scale, beside)
        }
    }
}

private fun use(thing: Furniture, state: HqUiState.Open, model: HqViewModel) = when (thing.spot) {
    HqSpot.Desk -> model.choose { it.copy(hasMissions = !it.hasMissions) }
    HqSpot.Light -> model.setNight(!state.hq.isNight)
    else -> model.rest(thing, state.hq.buddy.id)
}

@Composable
private fun spokenFor(thing: Furniture, pet: String) = when (thing.spot) {
    HqSpot.Bed -> stringResource(R.string.hq_nap_on, thing.name)
    HqSpot.PetSpot -> stringResource(R.string.hq_play_on, thing.name, pet)
    HqSpot.Desk -> stringResource(R.string.hq_see_missions, thing.name)
    HqSpot.Light -> stringResource(R.string.hq_change_lights, thing.name)
    HqSpot.Rug -> stringResource(R.string.hq_hop_on, thing.name)
}

private fun Modifier.at(place: Place, scale: Dp) = offset(scale * place.x, scale * place.y).size(scale * place.width, scale * place.height)

private fun Modifier.press(words: String, onClick: () -> Unit) =
    clip(RoundedCornerShape(26.dp)).clickable(role = Role.Button, onClick = onClick).semantics { contentDescription = words }

@Composable
private fun Shelf(state: HqUiState.Open, model: HqViewModel?, plan: Plan, scale: Dp) {
    val hq = state.hq
    fun spot(i: Int) = Modifier.at(Place(plan.firstPrize + i * plan.step, plan.prizeTop, plan.prize, plan.prize), scale)
    val shape = RoundedCornerShape(scale * 26)
    hq.shelf.forEachIndexed { i, id ->
        val trophy = hq.shown(id)
        val words = if (trophy == null) stringResource(R.string.hq_put_trophy) else trophyName(trophy)
        if (trophy == null && model == null) return@forEachIndexed
        val press = if (model == null) Modifier else Modifier.press(words) {
            if (trophy == null) model.open(HqPage.Trophies, i) else model.choose { it.copy(trophyId = trophy.id) }
        }
        Box(spot(i).then(press).background(glass, shape), Alignment.Center) {
            if (trophy != null) {
                WebPicture(trophy.art(), null, Modifier.fillMaxSize().padding(scale * 8).clip(RoundedCornerShape(scale * 18)))
            } else {
                Canvas(Modifier.fillMaxSize().padding(2.dp)) {
                    drawRoundRect(
                        Color.White.copy(alpha = 0.7f), cornerRadius = CornerRadius((scale * 24).toPx()),
                        style = Stroke(3.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 4.dp.toPx()))),
                    )
                }
                Icon(painterResource(R.drawable.hq_plus), null, Modifier.size(scale * 40), tint = Color.White)
            }
        }
    }
    val weapon = state.weapon
    val words = stringResource(R.string.hq_gear_named, weapon?.title ?: stringResource(R.string.hq_no_battle_gear))
    val press = if (model == null) Modifier else Modifier.press(words) { model.open(HqPage.Gear) }
    Box(spot(SHELF_PLACES).then(press).background(glass, shape).border(3.dp, sky, shape).padding(scale * 9)) {
        weapon?.picture?.let { WebPicture(it, null, Modifier.fillMaxSize()) }
    }
    Box(Modifier.at(Place(plan.shelf.x, plan.shelf.y + 5, plan.shelf.width, plan.shelf.height), scale).background(Color(0xFF8F5C2C), RoundedCornerShape(6.dp)))
    Box(Modifier.at(plan.shelf, scale).background(Color(0xFFC98A4B), RoundedCornerShape(6.dp)))
}

private const val SHELF_PLACES = 4

private fun isWide(plan: Plan) = plan === wide

@Composable
private fun Buddy(state: HqUiState.Open, model: HqViewModel?, plan: Plan, scale: Dp, beside: Dp) {
    val hq = state.hq
    val play = state.choices.play
    val place = when (play) {
        HqPlay.Nap -> plan.napping
        HqPlay.Bounce, HqPlay.Comfy -> plan.hopping
        else -> plan.pet
    }
    val turn by animateFloatAsState(if (play == HqPlay.Nap) -78f else 0f, label = "nap")
    val press = if (model == null) Modifier else Modifier.press(stringResource(R.string.hq_hug, hq.buddy.name), model::hug)
    // A pet that parents made has a picture with a back of its own, so it looks out of a round frame.
    val look = if (isCutOut(hq.buddy.picture)) {
        if (play == HqPlay.Nap) Modifier else Modifier.groundShadow()
    } else {
        Modifier.background(Color(0xFF0D1826), CircleShape).border(scale * 6, Color(0xFFC98A4B), CircleShape).clip(CircleShape)
    }
    Box(Modifier.at(place, scale).then(press).then(look), Alignment.Center) {
        DressedPet(hq.buddy.picture, hq.wears.worn(), Modifier.fillMaxSize().rotate(turn))
    }
    if (model == null) return
    val isPhone = isPhoneWindow()
    // On a phone it stands outside the room, where it hides nothing.
    if (!state.choices.hasMissions && !isPhone) {
        if (isWide(plan) && scale < 0.7.dp * LocalDensity.current.fontScale) {
            // In a low room the words don't fit over the pet's head, so they stand left of it, over the bed.
            Row(
                Modifier.offset(-beside, scale * (plan.shelf.y + 24)).width(beside + scale * plan.pet.x).padding(start = 16.dp),
                Arrangement.spacedBy(6.dp, Alignment.End), Alignment.CenterVertically,
            ) { Bubble(state, Modifier.weight(1f, fill = false)) }
        } else {
            Column(Modifier.offset(scale * plan.bubble.x, scale * plan.bubble.y).width(scale * plan.bubble.width), Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally) { Bubble(state, Modifier) }
        }
    }
    val below = plan.pet
    Box(Modifier.offset(scale * (below.x - 60), scale * (below.y + below.height + 8)).width(scale * (below.width + 120)), Alignment.TopCenter) {
        Text(
            stringResource(R.string.hq_pet_level, hq.buddy.name, hq.buddy.level),
            Modifier.background(Color(0xC7060E16), RoundedCornerShape(18.dp)).padding(horizontal = if (isPhone) 10.dp else 16.dp, vertical = if (isPhone) 3.dp else 6.dp), color = Color.White, style = kidTitle(if (isPhone) 14.sp else 17.sp),
        )
    }
}

/** What the pet says, and the XP that a rest just paid. */
@Composable
private fun Bubble(state: HqUiState.Open, modifier: Modifier) {
    val words = said(state)
    Surface(modifier, RoundedCornerShape(22.dp), Color.White, Color(0xFF12202C)) {
        Text(words, Modifier.padding(horizontal = 18.dp, vertical = 10.dp).readAloud(words), style = kidTitle(18.sp), textAlign = TextAlign.Center)
    }
    if (state.choices.xp > 0) {
        val colors = MaterialTheme.colorScheme
        Surface(shape = RoundedCornerShape(16.dp), color = colors.primary, contentColor = colors.onPrimary) {
            Text(stringResource(R.string.hq_plus_xp, state.choices.xp.toInt()), Modifier.padding(horizontal = 14.dp, vertical = 5.dp), style = kidTitle(17.sp))
        }
    }
}

@Composable
private fun said(state: HqUiState.Open): String = when (state.choices.play) {
    HqPlay.Nap -> stringResource(R.string.hq_say_nap)
    HqPlay.Bounce -> stringResource(R.string.hq_say_bounce)
    HqPlay.Comfy -> stringResource(R.string.hq_say_comfy)
    HqPlay.Rug -> stringResource(R.string.hq_say_rug)
    HqPlay.Hug -> stringResource(R.string.hq_say_hug)
    null -> stringResource(if (state.hq.isNight) R.string.hq_say_night else R.string.hq_say_welcome, state.hq.kid.name)
}

@Composable
internal fun HomePage(state: HqUiState.Open, model: HqViewModel, go: (HqExit) -> Unit, isWide: Boolean) {
    if (isPhoneWindow()) return PhoneHome(state, model, go)
    BoxWithConstraints {
        // A small tablet: the gear and the doors share less than what they need at full size.
        val isSmall = isWide && maxWidth < 1000.dp
        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Box(Modifier.weight(1f)) {
                Room(state, model, isWide, Modifier.fillMaxSize())
                if (state.choices.hasMissions) Missions(state, model, Modifier.align(Alignment.TopEnd).padding(20.dp))
            }
            val gear = @Composable { at: Modifier -> PetGear(state, isWide, at, isSmall) { go(HqExit.DressUp) } }
            val doors = @Composable { at: Modifier ->
                Row(at, Arrangement.spacedBy(14.dp)) { Doors(state, model, Modifier.weight(1f), isSmall) }
            }
            if (isWide) {
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    gear(Modifier.widthIn(max = 520.dp))
                    doors(Modifier.weight(1f))
                }
            } else {
                gear(Modifier.fillMaxWidth())
                doors(Modifier.fillMaxWidth())
            }
        }
    }
}

@Composable
private fun Doors(state: HqUiState.Open, model: HqViewModel, modifier: Modifier, isSmall: Boolean = false) {
    Door("$WEB_ORIGIN/assets/rewards/golden_champion_cup.webp", stringResource(R.string.hq_trophy_room), stringResource(R.string.hq_trophy_room_detail), modifier, isSmall) { model.open(HqPage.Trophies) }
    Door(state.weapon?.picture, stringResource(R.string.hq_battle_gear), state.weapon?.title ?: stringResource(R.string.hq_no_battle_gear), modifier, isSmall) { model.open(HqPage.Gear) }
}

/** One page: what the pet says stands beside the room and never over a face, and the gear and the doors stand below. */
@Composable
private fun PhoneHome(state: HqUiState.Open, model: HqViewModel, go: (HqExit) -> Unit) {
    val scroll = rememberScrollState()
    // The desk opens the missions above the room.
    LaunchedEffect(state.choices.hasMissions) { if (state.choices.hasMissions) scroll.animateScrollTo(0) }
    val words = @Composable { at: Modifier ->
        if (state.choices.hasMissions) Missions(state, model, at)
        else Column(at, Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally) { Bubble(state, Modifier.fillMaxWidth()) }
    }
    BoxWithConstraints {
        val isOnItsSide = maxWidth > maxHeight
        val roomHeight = maxHeight - 8.dp
        Column(Modifier.fillMaxSize().softEnd(scroll).verticalScroll(scroll), Arrangement.spacedBy(12.dp)) {
            if (isOnItsSide) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Room(state, model, isWide = true, Modifier.weight(1f).heightIn(max = roomHeight).aspectRatio(wide.width.toFloat() / wide.height))
                    words(Modifier.width(220.dp))
                }
                PetGear(state, isWide = true, Modifier.fillMaxWidth()) { go(HqExit.DressUp) }
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { Doors(state, model, Modifier.weight(1f)) }
            } else {
                words(Modifier.fillMaxWidth())
                Room(state, model, isWide = false, Modifier.fillMaxWidth().aspectRatio(tall.width.toFloat() / tall.height))
                PetGear(state, isWide = false, Modifier.fillMaxWidth()) { go(HqExit.DressUp) }
                Doors(state, model, Modifier.fillMaxWidth())
            }
        }
    }
}

@Composable
private fun PetGear(state: HqUiState.Open, isWide: Boolean, modifier: Modifier, isSmall: Boolean = false, onClick: () -> Unit) {
    if (isPhoneWindow()) {
        Column(modifier.background(MaterialTheme.colorScheme.surfaceContainer, RoundedCornerShape(24.dp)).padding(12.dp), Arrangement.spacedBy(8.dp)) {
            Text(stringResource(R.string.hq_pet_gear, state.hq.buddy.name), Modifier.padding(start = 4.dp), style = kidTitle(18.sp))
            KidCards(gearParts, (if (isWide) 140.dp else 66.dp) * LocalDensity.current.fontScale, gap = 8.dp) { part -> GearButton(part, state, hasDetail = true, Modifier.fillMaxWidth(), onClick) }
        }
        return
    }
    val colors = MaterialTheme.colorScheme
    Row(modifier.background(colors.surfaceContainer, RoundedCornerShape(28.dp)).padding(10.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        Text(stringResource(R.string.hq_pet_gear, state.hq.buddy.name), Modifier.padding(start = 8.dp).widthIn(max = if (isSmall) 56.dp * LocalDensity.current.fontScale else if (isWide) 84.dp else 130.dp), style = kidTitle(18.sp))
        for (part in gearParts) GearButton(part, state, hasDetail = !isWide, if (isWide) Modifier.width(if (isSmall) 72.dp else 92.dp) else Modifier.weight(1f), onClick)
    }
}

private val gearParts = listOf(
    Triple(GearPart.Head, R.string.hq_mask, R.drawable.hq_mask), Triple(GearPart.Back, R.string.hq_cape, R.drawable.hq_cape),
    Triple(GearPart.Chest, R.string.hq_armor, R.drawable.hq_armor), Triple(GearPart.Feet, R.string.hq_boots, R.drawable.hq_boots),
)

@Composable
private fun GearButton(gear: Triple<GearPart, Int, Int>, state: HqUiState.Open, hasDetail: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val (part, words, icon) = gear
    val colors = MaterialTheme.colorScheme
    val level = state.hq.wearing[part]
    val name = stringResource(words)
    val detail = if (level == null) stringResource(R.string.hq_none_yet) else stringResource(R.string.hq_gear_level, level)
    val spoken = stringResource(R.string.hq_gear_spoken, name, detail)
    Surface(onClick, modifier.semantics { contentDescription = spoken }, shape = RoundedCornerShape(20.dp), color = colors.surfaceContainerHigh) {
        Column(Modifier.heightIn(min = 68.dp).padding(4.dp), Arrangement.Center, Alignment.CenterHorizontally) {
            Icon(painterResource(icon), null, Modifier.size(24.dp), tint = if (level == null) colors.onSurfaceVariant else colors.primary)
            Text(name, color = if (level == null) colors.onSurfaceVariant else colors.onSurface, style = kidTitle(16.sp))
            if (hasDetail) Text(detail, color = colors.onSurfaceVariant, style = kidText(15.sp))
        }
    }
}

@Composable
private fun Door(picture: String?, title: String, detail: String, modifier: Modifier, isSmall: Boolean, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(onClick, modifier, shape = RoundedCornerShape(28.dp), color = colors.surfaceContainer) {
        Row(Modifier.heightIn(min = 88.dp).padding(horizontal = if (isSmall) 12.dp else 16.dp, vertical = 8.dp), Arrangement.spacedBy(if (isSmall) 10.dp else 14.dp), Alignment.CenterVertically) {
            Box(Modifier.size(if (isSmall) 44.dp else 56.dp)) {
                if (picture != null) WebPicture(picture, null, Modifier.fillMaxSize())
            }
            Column {
                Text(title, style = kidTitle(if (isSmall) 18.sp else 20.sp))
                Text(detail, color = colors.onSurfaceVariant, style = kidText(16.sp))
            }
        }
    }
}

@Composable
private fun Missions(state: HqUiState.Open, model: HqViewModel, modifier: Modifier) {
    val hq = state.hq
    Surface(modifier.widthIn(max = 330.dp), RoundedCornerShape(26.dp), Color(0xFF0D2B3A), Color.White, border = BorderStroke(3.dp, sky)) {
        Column(Modifier.padding(start = 18.dp, end = 18.dp, top = 14.dp, bottom = 18.dp), Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(R.string.hq_missions), Modifier.weight(1f).semantics { heading() }, style = kidTitle(24.sp))
                RoundButton(R.drawable.hq_close, stringResource(R.string.hq_close_missions), Modifier.size(48.dp), Color(0xFF1C4557)) { model.choose { it.copy(hasMissions = false) } }
            }
            val colors = MaterialTheme.colorScheme
            Count(R.drawable.hq_flame, colors.secondary, R.string.hq_days_brushing, hq.brushingDays.toLong())
            Count(Parts.drawable.kid_check, colors.primary, R.string.hq_quests_done, hq.questsDone.toLong())
            Count(R.drawable.hq_cup, Color(0xFFFFD45C), R.string.hq_trophies, hq.trophies.size.toLong())
            Count(Parts.drawable.kid_coin, colors.tertiary, R.string.hq_coins, hq.coins)
            Text(stringResource(R.string.hq_great_work, hq.kid.name), color = Color(0xFFC6EEFA), style = kidText(17.sp))
        }
    }
}

@Composable
private fun Count(icon: Int, color: Color, words: Int, count: Long) {
    Row(Modifier.semantics(mergeDescendants = true) {}, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Icon(painterResource(icon), null, Modifier.size(24.dp), tint = color)
        Text(stringResource(words), Modifier.weight(1f), style = kidText(18.sp))
        Text(count.toString(), style = kidTitle(22.sp))
    }
}

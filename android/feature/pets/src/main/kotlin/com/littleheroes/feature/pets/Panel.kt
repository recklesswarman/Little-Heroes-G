package com.littleheroes.feature.pets

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.littleheroes.core.data.MagicEgg
import com.littleheroes.core.data.Pet
import com.littleheroes.core.data.PetGear
import com.littleheroes.core.data.PetKind
import com.littleheroes.core.data.PetTrip
import com.littleheroes.core.data.TripPay
import com.littleheroes.core.data.pays
import com.littleheroes.core.design.readAloud
import com.littleheroes.core.kid.petHelp
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.KidColors
import com.littleheroes.core.pictures.KidQuietButton
import com.littleheroes.core.pictures.KidSaving
import com.littleheroes.core.pictures.Money
import com.littleheroes.core.pictures.Price
import com.littleheroes.core.pictures.SpeakButton
import com.littleheroes.core.pictures.kidText
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.core.pictures.R as Parts
import java.time.Duration
import java.time.Instant

/** A short fact with a color of its own, such as "+25 tummy". Coins have their own look. */
internal data class Chip(val words: String, val color: Color, val icon: Int? = null, val coins: Long? = null, val sparks: Long? = null)

internal class Press(val words: String, val onClick: () -> Unit)

/** What the kid picked, large, and what to do with it. */
internal class Detail(
    val art: Art,
    val where: String,
    val title: String,
    val text: String,
    val chips: List<Chip> = emptyList(),
    val small: String = "",
    /** Something to wait for, or something that is done. */
    val waiting: String? = null,
    val done: String? = null,
    /** What it costs, when the kid can't pay for it yet. */
    val saveFor: Long? = null,
    val action: Press? = null,
    val second: Press? = null,
)

/** With enough coins there is a button, and otherwise a bar that shows how far it is. */
private fun Detail.toPay(cost: Long, state: PetsUiState.Open, words: String, onClick: () -> Unit) =
    if (state.page.coins >= cost) with(action = Press(words, onClick)) else with(saveFor = cost)

private fun Detail.with(
    waiting: String? = this.waiting, done: String? = this.done, saveFor: Long? = this.saveFor, action: Press? = this.action, second: Press? = this.second,
) = Detail(art, where, title, text, chips, small, waiting, done, saveFor, action, second)

@Composable
internal fun detailOf(state: PetsUiState.Open, model: PetsViewModel, startMoves: (String?, Int) -> Unit): Detail? = when (state.choices.tab) {
    PetsTab.Care -> when (state.choices.way) {
        CareWay.Snacks -> snackDetail(state, model)
        CareWay.Bath -> bathDetail(state, model)
        CareWay.Toys -> toyDetail(state, model)
    }
    PetsTab.Dress -> state.gear?.let { gearDetail(it, state, model) }
    PetsTab.Trips -> state.trip?.let { tripDetail(it, state, model) } ?: planDetail(state, model)
    PetsTab.Moves -> moveDetail(state, startMoves)
    PetsTab.All -> state.egg?.let { eggDetail(it, state, model) } ?: state.friend?.let { petDetail(it, state, model) }
}

/** The app's own words, or the ones that came with it. */
@Composable
private fun about(id: String, otherwise: String): String = aboutWords[id]?.let { stringResource(it) } ?: otherwise

@Composable
private fun snackDetail(state: PetsUiState.Open, model: PetsViewModel): Detail? {
    val snack = state.snack ?: return null
    val pet = state.buddy
    val detail = Detail(
        snack.art(),
        where = when {
            snack.isFree -> stringResource(R.string.pets_always_free)
            snack.left > 0 -> pluralStringResource(R.plurals.pets_left, snack.left, snack.left)
            else -> pluralStringResource(R.plurals.pets_pack_of, snack.perBuy, snack.perBuy, snack.costCoins.toInt())
        },
        title = snack.name,
        text = about(snack.id, snack.description),
        chips = fills(snack.tummy, 0, snack.happy, snack.energy),
    )
    val get = stringResource(R.string.pets_get_snacks, snack.perBuy, snack.costCoins.toInt())
    if (!snack.isFree && snack.left == 0) return detail.toPay(snack.costCoins, state, get) { model.buySnack(snack) }
    val canGetMore = snack.perBuy > 0 && !snack.isFree && state.page.coins >= snack.costCoins
    return detail.with(
        action = Press(stringResource(R.string.pets_feed, pet.name)) { model.feed(snack, pet) },
        second = if (canGetMore) Press(get) { model.buySnack(snack) } else null,
    )
}

@Composable
private fun fills(tummy: Int, clean: Int, happy: Int, energy: Int): List<Chip> {
    val colors = MaterialTheme.colorScheme
    return listOf(
        Triple(tummy, R.string.pets_more_tummy, colors.secondary), Triple(clean, R.string.pets_more_clean, colors.tertiary),
        Triple(happy, R.string.pets_more_happy, colors.primary), Triple(energy, R.string.pets_more_energy, KidColors.spark),
    ).filter { it.first > 0 }.map { (much, words, color) -> Chip(stringResource(words, much), color) }
}

@Composable
private fun bathDetail(state: PetsUiState.Open, model: PetsViewModel): Detail {
    val pet = state.buddy
    val isClean = pet.needs.clean >= 100
    return Detail(
        sponge, stringResource(R.string.pets_always_free), stringResource(R.string.pets_bubble_bath),
        stringResource(R.string.pets_bath_text, pet.name), fills(0, 25, 0, 0),
        done = if (isClean) stringResource(R.string.pets_all_clean, pet.name) else null,
        action = if (isClean) null else Press(stringResource(R.string.pets_scrub)) { model.scrub(pet) },
    )
}

@Composable
private fun toyDetail(state: PetsUiState.Open, model: PetsViewModel): Detail? {
    val toy = state.toy ?: return null
    return Detail(
        toy.art(), stringResource(R.string.pets_your_toy), toy.name, toy.description, fills(toy.tummy, toy.clean, toy.happy, toy.energy),
        action = Press(stringResource(R.string.pets_play)) { model.play(toy, state.buddy) },
    )
}

private val rarity = listOf(R.string.pets_common, R.string.pets_uncommon, R.string.pets_rare, R.string.pets_epic, R.string.pets_legendary)

@Composable
private fun gearDetail(gear: PetGear, state: PetsUiState.Open, model: PetsViewModel): Detail {
    val pet = state.buddy
    val colors = MaterialTheme.colorScheme
    val bonus = bonusWords[gear.bonusKind]?.takeIf { gear.bonusPercent > 0 }?.let { Chip(stringResource(it, gear.bonusPercent), colors.primary) }
    val hasIt = gear.isOwned || gear.isWorn
    val detail = Detail(
        gear.art(), stringResource(rarity[gear.level - 1]), gear.name, about(gear.id, gear.description),
        listOfNotNull(Chip("", colors.tertiary, coins = gear.costCoins).takeIf { !hasIt }, bonus),
    )
    return when {
        gear.isWorn -> detail.with(
            done = stringResource(R.string.pets_is_wearing, pet.name),
            second = Press(stringResource(R.string.pets_take_off)) { model.wear(gear, pet, isOn = false) },
        )
        gear.isOwned -> detail.with(action = Press(stringResource(R.string.pets_put_on, pet.name)) { model.wear(gear, pet, isOn = true) })
        else -> detail.toPay(gear.costCoins, state, stringResource(R.string.pets_get)) { model.buy(gear, pet) }
    }
}

@Composable
private fun payChips(pay: TripPay, pet: String?): List<Chip> {
    val colors = MaterialTheme.colorScheme
    return listOfNotNull(
        Chip("", colors.tertiary, coins = pay.coins),
        Chip(stringResource(R.string.pets_xp, pay.xp.toInt()), colors.primary, R.drawable.pets_up),
        pet?.takeIf { pay.petXp > 0 }?.let { Chip(stringResource(R.string.pets_xp_for, pay.petXp.toInt(), it), KidColors.spark, R.drawable.pets_up) },
    )
}

@Composable
private fun tripDetail(trip: PetTrip, state: PetsUiState.Open, model: PetsViewModel): Detail? {
    val land = state.page.lands.find { it.id == trip.landId } ?: return null
    val chips = payChips(trip.pay, trip.petName)
    if (!trip.isBack(state.now)) {
        return Detail(
            Art.Land(land.id), stringResource(R.string.pets_is_exploring, trip.petName), land.name,
            stringResource(R.string.pets_quest_helps, trip.petName), chips, waiting = timeLeft(state.now, trip.endsAt),
        )
    }
    val found = listOfNotNull(
        trip.treasure?.let { stringResource(R.string.pets_treasure_found, it) },
        trip.gear?.let { stringResource(R.string.pets_gear_found, it) },
    )
    return Detail(
        Art.Land(land.id), stringResource(R.string.pets_postcard_from, trip.petName), land.name,
        stories[land.id]?.getOrNull(trip.story)?.let { stringResource(it, trip.petName) } ?: about(land.id, ""),
        chips, found.joinToString("\n"),
        action = Press(stringResource(R.string.pets_open_prizes)) { model.openPrizes(trip) },
    )
}

@Composable
private fun planDetail(state: PetsUiState.Open, model: PetsViewModel): Detail? {
    val land = state.land ?: return null
    val pet = state.buddy
    val length = state.length
    val won = state.choices.won?.let { trip ->
        stringResource(if (trip.treasure == null && trip.gear == null) R.string.pets_got_prizes else R.string.pets_got_treasure, trip.pay.coins.toInt())
    }
    val isAway = state.isAway(pet)
    val canGo = state.hasTripPlace && !isAway && pet.isOwned
    val detail = Detail(
        Art.Land(land.id), stringResource(R.string.pets_trip_for, timeWords(length.minutes), pet.name), land.name, about(land.id, ""),
        payChips(land.pays(length, land.id in pet.lovedLands, state.hasSnack), pet.name),
        small = if (canGo) stringResource(R.string.pets_chances, length.treasure, length.gear) else "",
        done = won,
    )
    return when {
        canGo -> detail.with(action = Press(stringResource(R.string.pets_send, pet.name)) { model.send(pet, land, length, state.hasSnack) })
        !state.hasTripPlace -> if (won != null) detail else detail.with(waiting = stringResource(R.string.pets_all_away))
        else -> {
            val other = state.page.pets.find { it.isOwned && !state.isAway(it) }
            detail.with(
                waiting = if (isAway) stringResource(R.string.pets_is_away, pet.name) else null,
                action = if (other != null || !pet.isOwned) Press(stringResource(R.string.pets_pick_another)) { model.look((other ?: pet).id) } else null,
            )
        }
    }
}

@Composable
private fun moveDetail(state: PetsUiState.Open, startMoves: (String?, Int) -> Unit): Detail? {
    val move = state.move ?: return null
    val isAllDone = state.moves?.moves?.all { it.isDoneToday } == true
    val seconds = state.choices.seconds
    val colors = MaterialTheme.colorScheme
    // A move pays once a day.
    val pay = state.moves?.lengths?.find { it.seconds == seconds }?.takeIf { !move.isDoneToday }
    return Detail(
        move.coach.art(),
        if (move.isTodaysCoach) stringResource(R.string.pets_todays_coach) else stringResource(R.string.pets_coach, move.coach.name),
        moveNames[move.id]?.let { stringResource(it) } ?: move.id, about(move.id, ""),
        chips = if (pay == null) emptyList() else listOf(
            Chip("", colors.tertiary, coins = pay.coins), Chip("", KidColors.spark, sparks = pay.sparks),
            Chip(stringResource(R.string.pets_xp, pay.xpWith(move).toInt()), colors.primary, R.drawable.pets_up),
        ),
        done = if (!move.isDoneToday) null else stringResource(if (isAllDone) R.string.pets_all_done else R.string.pets_done_until_tomorrow),
        action = Press(stringResource(if (move.isDoneToday) R.string.pets_do_again else R.string.pets_start)) { startMoves(move.id, seconds) },
        second = if (move.isDoneToday) null else Press(stringResource(R.string.pets_all_in_a_row)) { startMoves(null, seconds) },
    )
}

/** A new friend needs a place to live before it can come. */
@Composable
private fun Detail.needsRoom(state: PetsUiState.Open, model: PetsViewModel): Detail {
    val price = state.page.roomPrice ?: return with(waiting = stringResource(R.string.pets_no_room))
    return with(waiting = stringResource(R.string.pets_no_room_price, price.toInt())).toPay(price, state, stringResource(R.string.pets_make_room, price.toInt())) { model.buyRoom() }
}

@Composable
private fun eggDetail(egg: MagicEgg, state: PetsUiState.Open, model: PetsViewModel): Detail {
    val left = state.tapsLeft(egg)
    val detail = Detail(
        egg.art(left), stringResource(R.string.pets_egg_from), stringResource(R.string.pets_egg), stringResource(R.string.pets_egg_text),
        small = pluralStringResource(R.plurals.pets_taps, left, left),
    )
    return if (state.page.hasRoom) detail.with(action = Press(stringResource(R.string.pets_egg_tap)) { model.tap(egg, hasRoom = true) })
    else detail.needsRoom(state, model)
}

@Composable
private fun petDetail(pet: Pet, state: PetsUiState.Open, model: PetsViewModel): Detail {
    val colors = MaterialTheme.colorScheme
    val price = pet.price ?: 0
    val kind = if (pet.kind == PetKind.FromParents) stringResource(R.string.pets_made_for_you) else pet.species.ifEmpty { stringResource(pet.kind.words) }
    val detail = Detail(
        pet.art(), if (pet.isOwned) stringResource(R.string.pets_species_level, kind, pet.level) else kind, pet.name, about(pet.id, pet.description),
        listOfNotNull(
            Chip("", colors.tertiary, coins = price).takeIf { !pet.isOwned && price > 0 },
            petHelp[pet.id]?.let { Chip(stringResource(it, pet.help), colors.primary) },
        ),
    )
    return when {
        pet.isOwned && pet.id == state.buddy.id -> detail.with(done = stringResource(R.string.pets_is_with_you, pet.name))
        pet.isOwned -> detail.with(action = Press(stringResource(R.string.pets_pick, pet.name)) { model.pick(pet) })
        state.page.picksFirst -> detail.with(
            done = stringResource(R.string.pets_first_free),
            action = Press(stringResource(R.string.pets_choose, pet.name)) { model.pickFirst(pet) },
        )
        !state.page.hasRoom -> detail.needsRoom(state, model)
        else -> detail.toPay(price, state, stringResource(R.string.pets_get_pet, pet.name)) { model.buy(pet) }
    }
}

@Composable
internal fun timeWords(minutes: Int): String {
    val hours = minutes / 60
    val rest = minutes % 60
    val restWords = pluralStringResource(R.plurals.pets_minutes, rest, rest)
    if (hours == 0) return restWords
    val hourWords = pluralStringResource(R.plurals.pets_hours, hours, hours)
    return if (rest == 0) hourWords else stringResource(R.string.pets_hours_and_minutes, hourWords, restWords)
}

@Composable
internal fun timeLeft(now: Instant, until: Instant): String {
    val minutes = ((Duration.between(now, until).seconds + 59) / 60).coerceIn(1, 24 * 60L).toInt()
    return stringResource(R.string.pets_time_left, timeWords(minutes))
}

@Composable
internal fun Panel(detail: Detail, state: PetsUiState.Open, speak: (String) -> Unit, isWide: Boolean, modifier: Modifier) {
    Surface(modifier, RoundedCornerShape(28.dp), MaterialTheme.colorScheme.surfaceContainer) {
        val picture = @Composable { at: Modifier -> ArtBox(detail.art, at.clip(RoundedCornerShape(22.dp)), 26.dp) }
        val words = @Composable { at: Modifier ->
            Column(at, Arrangement.spacedBy(12.dp)) {
                // The buttons stay in sight; a long text scrolls above them.
                key(detail.title) {
                    Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), Arrangement.spacedBy(10.dp)) { About(detail, speak) }
                }
                Actions(detail, state)
            }
        }
        if (isWide) {
            Column(Modifier.padding(start = 14.dp, end = 14.dp, top = 14.dp, bottom = 16.dp), Arrangement.spacedBy(12.dp)) {
                picture(Modifier.fillMaxWidth().height(226.dp))
                words(Modifier.weight(1f))
            }
        } else {
            Row(Modifier.padding(14.dp), Arrangement.spacedBy(20.dp)) {
                picture(Modifier.weight(0.76f).fillMaxHeight())
                words(Modifier.weight(1f).fillMaxHeight().padding(top = 6.dp, end = 8.dp))
            }
        }
    }
}

/** On a phone the page scrolls, so the panel is as long as its words. */
@Composable
internal fun PhonePanel(detail: Detail, state: PetsUiState.Open, speak: (String) -> Unit, modifier: Modifier) {
    Surface(modifier, RoundedCornerShape(28.dp), MaterialTheme.colorScheme.surfaceContainer) {
        Column(Modifier.padding(14.dp), Arrangement.spacedBy(12.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                ArtBox(detail.art, Modifier.size(76.dp).clip(RoundedCornerShape(18.dp)), 8.dp)
                Column(Modifier.weight(1f), Arrangement.spacedBy(8.dp)) { About(detail, speak) }
            }
            Actions(detail, state)
        }
    }
}

@Composable
private fun About(detail: Detail, speak: (String) -> Unit) {
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Column(Modifier.weight(1f)) {
            Text(detail.where, color = quiet, style = kidText(16.sp))
            Text(detail.title, Modifier.semantics { heading() }, style = kidTitle(24.sp))
        }
        val hear = listOf(detail.title, detail.text, detail.small).filter { it.isNotEmpty() }.joinToString(". ").replace("..", ".").replace("!.", "!")
        SpeakButton(stringResource(R.string.pets_hear, detail.title), { speak(hear) })
    }
    if (detail.chips.isNotEmpty()) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            for (chip in detail.chips) {
                if (chip.coins != null) Price(chip.coins, Money.Coins, 18.sp)
                else if (chip.sparks != null) Price(chip.sparks, Money.Sparks, 18.sp)
                else Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (chip.icon != null) Icon(painterResource(chip.icon), null, Modifier.size(19.dp), tint = chip.color)
                    Text(chip.words, color = chip.color, style = kidTitle(18.sp))
                }
            }
        }
    }
    if (detail.text.isNotEmpty()) Text(detail.text, style = kidText(18.sp))
    if (detail.small.isNotEmpty()) Text(detail.small, color = quiet, style = kidText(16.sp))
}

@Composable
private fun Actions(detail: Detail, state: PetsUiState.Open) {
    val colors = MaterialTheme.colorScheme
    val note = when (state.choices.note) {
        null -> null
        PetsNote.NoConnection -> R.string.pets_no_connection
        PetsNote.Problem -> R.string.pets_problem
        PetsNote.ProblemCoins -> R.string.pets_problem_coins
        PetsNote.ProblemPrizes -> R.string.pets_problem_prizes
    }?.let { stringResource(it) }
    if (note != null) Text(note, Modifier.readAloud(note), color = colors.secondary, style = kidTitle(18.sp))
    detail.waiting?.let { Said(it, Parts.drawable.kid_clock, colors.onSurface) }
    detail.done?.let { Said(it, checkSign, colors.primary) }
    detail.saveFor?.let { cost ->
        val short = (cost - state.page.coins).coerceIn(0, Int.MAX_VALUE.toLong()).toInt()
        KidSaving(state.page.coins, cost, pluralStringResource(R.plurals.pets_short, short, short), Money.Coins.color)
    }
    val isBusy = state.choices.isBusy
    detail.second?.let { KidQuietButton(it.words, it.onClick, enabled = !isBusy, busy = isBusy && detail.action == null) }
    detail.action?.let { KidButton(it.words, it.onClick, busy = isBusy) }
}

@Composable
private fun Said(words: String, icon: Int, color: Color) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(painterResource(icon), null, Modifier.size(24.dp), tint = color)
        Text(words, Modifier.readAloud(words), color = color, style = kidTitle(19.sp))
    }
}

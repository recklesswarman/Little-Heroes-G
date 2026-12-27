package com.littleheroes.feature.pets

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.littleheroes.core.data.GearPart
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.KidPets
import com.littleheroes.core.data.KidPetsRepository
import com.littleheroes.core.data.MagicEgg
import com.littleheroes.core.data.Pet
import com.littleheroes.core.data.PetGear
import com.littleheroes.core.data.PetKind
import com.littleheroes.core.data.PetMoves
import com.littleheroes.core.data.PetSnack
import com.littleheroes.core.data.PetToy
import com.littleheroes.core.data.PetTrip
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.TripLand
import com.littleheroes.core.data.TripLength
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Instant
import java.util.UUID

internal enum class PetsTab { Care, Dress, Trips, Moves, All }

internal enum class CareWay { Snacks, Bath, Toys }

/** What the pet just did because of the kid. */
internal enum class PetMood { Hello, Pat, Tickle, Whistle, Yum, Bubbles, Play, New }

/** Something short to say in the panel, until the kid does something else. */
internal enum class PetsNote { NoConnection, Problem, ProblemCoins, ProblemPrizes }

/** What the kid picked on each tab. It stays while the page is open. */
internal data class Choices(
    val tab: PetsTab = PetsTab.Care,
    val way: CareWay = CareWay.Snacks,
    val snackId: String? = null,
    val toyId: String? = null,
    val part: GearPart = GearPart.Head,
    val gearIds: Map<GearPart, String> = emptyMap(),
    /** The trip whose postcard or time is shown. Null while planning one. */
    val tripId: String? = null,
    val landId: String? = null,
    val minutes: Int? = null,
    val hasSnack: Boolean = false,
    val moveId: String? = null,
    val seconds: Int = 45,
    val kind: PetKind? = null,
    /** A pet or an egg. */
    val friendId: String? = null,
    val taps: Map<String, Int> = emptyMap(),
    val mood: PetMood = PetMood.Hello,
    /** Goes up each time, so the same mood twice is shown twice. */
    val moodCount: Int = 0,
    val looksLeft: Boolean = false,
    /** What the pet that came back brought. */
    val won: PetTrip? = null,
    val isBusy: Boolean = false,
    val note: PetsNote? = null,
)

internal sealed interface PetsUiState {
    data object Loading : PetsUiState
    data object CantOpen : PetsUiState
    data class Open(val page: KidPets, val moves: PetMoves?, val choices: Choices, val now: Instant) : PetsUiState {
        val buddy get() = page.buddy
        val snack get() = page.snacks.find { it.id == choices.snackId } ?: page.snacks.firstOrNull()
        val toy get() = page.toys.find { it.id == choices.toyId } ?: page.toys.firstOrNull()
        val gearOfPart get() = page.gear.filter { it.part == choices.part }
        val gear get() = gearOfPart.let { all -> all.find { it.id == choices.gearIds[choices.part] } ?: all.find { it.isWorn } ?: all.firstOrNull() }
        val trip get() = page.trips.find { it.id == choices.tripId }
        val land get() = page.lands.find { it.id == choices.landId } ?: page.lands.firstOrNull()
        val length get() = page.tripLengths.find { it.minutes == choices.minutes } ?: page.tripLengths.first()
        val hasTripPlace get() = page.trips.size < page.tripPlaces
        val canPack get() = page.tripSnackPrice?.let { it <= page.coins } == true
        val hasSnack get() = choices.hasSnack && canPack
        val move get() = moves?.moves?.let { all -> all.find { it.id == choices.moveId } ?: all.find { it.isTodaysCoach } ?: all.firstOrNull() }
        val eggs get() = page.eggs.takeIf { choices.kind == null || choices.kind == PetKind.FromParents }.orEmpty()
        val friends get() = page.pets.filter { choices.kind == null || it.kind == choices.kind }
        val egg get() = eggs.find { it.id == choices.friendId } ?: eggs.firstOrNull().takeIf { friends.isEmpty() }
        val friend get() = if (egg != null) null else friends.find { it.id == choices.friendId } ?: friends.find { it.id == buddy.id } ?: friends.firstOrNull()
        fun tapsLeft(egg: MagicEgg) = TAPS - (choices.taps[egg.id] ?: 0)
        fun isAway(pet: Pet) = page.trips.any { it.petId == pet.id }
    }
}

internal const val TAPS = 3

@OptIn(ExperimentalCoroutinesApi::class)
internal class PetsViewModel(
    private val heroId: String, private val repository: KidPetsRepository, private val clock: () -> Instant,
) : ViewModel() {
    private val choices = MutableStateFlow(Choices())
    private val opened = MutableStateFlow(0)

    /** Null while loading. */
    private val page: StateFlow<Result<KidPets>?> = opened.flatMapLatest {
        repository.pets(heroId).map { Result.success(it) as Result<KidPets>? }
            .onStart { emit(null) }
            .catch { e -> if (e is HeroException) emit(Result.failure(e)) else throw e }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    private val moves = opened.flatMapLatest {
        repository.moves(heroId).map { it as PetMoves? }.onStart { emit(null) }
            .catch { e -> if (e is HeroException) emit(null) else throw e }
    }

    /** Trips count down in minutes. */
    private val time = flow {
        while (true) {
            emit(clock())
            delay(10_000)
        }
    }

    val state: StateFlow<PetsUiState> = combine(page, moves, choices, time) { result, moves, choices, now ->
        when {
            result == null -> PetsUiState.Loading
            result.isFailure -> PetsUiState.CantOpen
            else -> PetsUiState.Open(result.getOrThrow(), moves, choices, now)
        }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), PetsUiState.Loading)

    fun tryAgain() = opened.update { it + 1 }

    /** Anything the kid picks takes the last message away. */
    fun choose(change: (Choices) -> Choices) = choices.update { change(it).copy(note = null, won = null) }

    fun show(tab: PetsTab) = choose { it.copy(tab = tab) }

    fun part(part: GearPart) = choose { it.copy(part = part) }

    fun pick(gear: PetGear) = choose { it.copy(gearIds = it.gearIds + (gear.part to gear.id)) }

    fun look(petOrEggId: String) = choose { it.copy(tab = PetsTab.All, kind = null, friendId = petOrEggId) }

    private fun Choices.feeling(mood: PetMood) = copy(mood = mood, moodCount = moodCount + 1)

    fun play(mood: PetMood) = choices.update { it.feeling(mood) }

    fun turn(left: Boolean) = choices.update { it.copy(looksLeft = left) }

    private var pats = 0
    private var saving: Job? = null

    /** Many quick pats are saved as one. */
    fun pat(pet: Pet) {
        play(PetMood.Pat)
        pats++
        saving?.cancel()
        saving = viewModelScope.launch {
            delay(800)
            val times = pats
            pats = 0
            try {
                repository.pat(heroId, pet.id, times)
            } catch (_: HeroException) {
                // The pet still liked it. Friendship grows with the next one.
            }
        }
    }

    fun feed(snack: PetSnack, pet: Pet) = act("feed ${snack.id}", then = { it.feeling(PetMood.Yum) }, isDone = { now ->
        snack.isFree || now.snacks.find { it.id == snack.id }?.left != snack.left
    }) { repository.feed(heroId, pet.id, snack, it) }

    fun buySnack(snack: PetSnack) = act("snack ${snack.id}", PetsNote.ProblemCoins, isDone = { now ->
        now.snacks.find { it.id == snack.id }?.left != snack.left
    }) { repository.buySnack(heroId, snack, it) }

    fun scrub(pet: Pet) = act("scrub", then = { it.feeling(PetMood.Bubbles) }) { repository.scrub(heroId, pet.id) }

    fun play(toy: PetToy, pet: Pet) = act("play", then = { it.feeling(PetMood.Play) }) { repository.play(heroId, pet.id, toy) }

    fun buy(gear: PetGear, pet: Pet) = act("gear ${gear.id}", PetsNote.ProblemCoins, isDone = { it.isWorn(gear) }) {
        repository.buyGear(heroId, pet.id, gear, it)
    }

    fun wear(gear: PetGear, pet: Pet, isOn: Boolean) = act("wear", isDone = { it.isWorn(gear) == isOn }) {
        repository.wear(heroId, pet.id, gear.part, gear.takeIf { isOn })
    }

    private fun KidPets.isWorn(item: PetGear) = gear.any { it.id == item.id && it.isWorn }

    fun send(pet: Pet, land: TripLand, length: TripLength, hasSnack: Boolean) = act(
        "send ${pet.id} ${land.id} ${length.minutes} $hasSnack", isDone = { now -> now.trips.any { it.petId == pet.id } },
        // Then show how long it takes.
        then = { now -> now.copy(hasSnack = false, tripId = page.value?.getOrNull()?.trips?.find { it.petId == pet.id }?.id) },
    ) { repository.send(heroId, pet, land, length, hasSnack, it) }

    fun openPrizes(trip: PetTrip) = act(
        "prizes ${trip.id}", PetsNote.ProblemPrizes, isDone = { now -> now.trips.none { it.id == trip.id } },
        then = { it.copy(won = trip, tripId = null) },
    ) { repository.openPrizes(heroId, trip) }

    fun pick(pet: Pet) = act("pick", isDone = { it.buddy.id == pet.id }, then = { it.feeling(PetMood.New) }) { repository.pick(heroId, pet.id) }

    fun buy(pet: Pet) = act("pet ${pet.id}", PetsNote.ProblemCoins, isDone = { now -> now.buddy.id == pet.id && now.buddy.isOwned }, then = { it.feeling(PetMood.New) }) {
        repository.buyPet(heroId, pet.id, it)
    }

    fun pickFirst(pet: Pet) = act("first ${pet.id}", isDone = { !it.picksFirst }, then = { it.feeling(PetMood.New) }) { repository.pickFirst(heroId, pet.id) }

    fun buyRoom() = act("room", PetsNote.ProblemCoins, isDone = { it.hasRoom }) { repository.buyRoom(heroId, it) }

    /** The third tap opens it. Without room for the pet, the egg waits and the panel says why. */
    fun tap(egg: MagicEgg, hasRoom: Boolean) {
        if (choices.value.isBusy) return
        if (!hasRoom) return look(egg.id)
        val taps = (choices.value.taps[egg.id] ?: 0) + 1
        choose { it.copy(taps = it.taps + (egg.id to minOf(taps, TAPS - 1))) }
        if (taps < TAPS) return
        act("hatch ${egg.id}", isDone = { now -> now.eggs.none { it.id == egg.id } && now.buddy.id == egg.petId }, then = { it.feeling(PetMood.New).copy(friendId = egg.petId) }) {
            repository.hatch(heroId, egg)
        }
    }

    /** One ID per thing the kid is trying to do. It is kept while the server may already have it, so nothing is paid twice. */
    private val tries = mutableMapOf<String, String>()

    private fun act(
        name: String, failed: PetsNote = PetsNote.Problem, isDone: (KidPets) -> Boolean = { true },
        then: (Choices) -> Choices = { it }, action: suspend (tryId: String) -> Unit,
    ) {
        // A second tap can arrive before the button is redrawn.
        if (choices.value.isBusy) return
        choices.update { it.copy(isBusy = true, note = null, won = null) }
        viewModelScope.launch {
            try {
                action(tries.getOrPut(name) { UUID.randomUUID().toString() })
                tries.remove(name)
                // Until the news is here, the button would offer the same thing again.
                withTimeoutOrNull(5_000) { page.first { it?.getOrNull()?.let(isDone) == true } }
                choices.update { then(it).copy(isBusy = false) }
            } catch (e: HeroException) {
                if (e.reason != Reason.Offline && e.reason != Reason.Unknown) tries.remove(name)
                // Only the daily limit has its own words. Any other trouble with prizes is said plainly.
                val note = when {
                    e.reason == Reason.Offline -> PetsNote.NoConnection
                    failed == PetsNote.ProblemPrizes && e.serverMessage?.contains("daily cap") != true -> PetsNote.Problem
                    else -> failed
                }
                choices.update { it.copy(isBusy = false, note = note) }
            }
        }
    }

    companion object {
        fun factory(heroId: String, repository: KidPetsRepository, clock: () -> Instant): ViewModelProvider.Factory = viewModelFactory {
            initializer { PetsViewModel(heroId, repository, clock) }
        }
    }
}

package com.littleheroes.feature.herohq

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.littleheroes.core.data.Furniture
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HqRoom
import com.littleheroes.core.data.HqSpot
import com.littleheroes.core.data.KidHq
import com.littleheroes.core.data.KidHqRepository
import com.littleheroes.core.data.KidItem
import com.littleheroes.core.data.KidShopRepository
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.Tries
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
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

internal enum class HqPage { Home, Decorate, Trophies, Gear }

internal enum class TrophyTab { Trophies, Shop, Treasures, Badges, Villains }

/** What the pet is doing because of the kid. */
internal enum class HqPlay { Nap, Bounce, Comfy, Rug, Hug }

internal enum class HqNote { NoConnection, Problem, ProblemCoins }

/** What the kid picked. */
internal data class HqChoices(
    val page: HqPage = HqPage.Home,
    /** Null shows the rooms. */
    val spot: HqSpot? = HqSpot.Bed,
    val tab: TrophyTab = TrophyTab.Trophies,
    /** The shelf place that waits for a trophy. */
    val shelfPlace: Int? = null,
    val trophyId: String? = null,
    /** The furniture or battle gear the kid may get. */
    val wantedId: String? = null,
    val hasMissions: Boolean = false,
    val play: HqPlay? = null,
    val xp: Long = 0,
    val isBusy: Boolean = false,
    val note: HqNote? = null,
)

/** Something that can stand on the shelf. */
internal fun KidHq.shown(id: String?) = trophies.find { it.id == id } ?: collection.find { it.id == id }

internal sealed interface HqUiState {
    data object Loading : HqUiState
    data object CantOpen : HqUiState
    data class Open(val hq: KidHq, val choices: HqChoices) : HqUiState {
        val trophy get() = hq.shown(choices.trophyId)
        val wantedFurniture get() = hq.furniture.find { it.id == choices.wantedId && !it.isOwned }
        val wantedWeapon get() = hq.weapons.find { it.id == choices.wantedId && !it.isOwned }
        val weapon get() = hq.weapons.find { it.isInUse }
    }
}

@OptIn(ExperimentalCoroutinesApi::class)
internal class HqViewModel(
    private val heroId: String, private val repository: KidHqRepository, private val shop: KidShopRepository,
) : ViewModel() {
    private val choices = MutableStateFlow(HqChoices())
    private val opened = MutableStateFlow(0)

    /** Null while loading. */
    private val hq: StateFlow<Result<KidHq>?> = opened.flatMapLatest {
        repository.hq(heroId).map { Result.success(it) as Result<KidHq>? }
            .onStart { emit(null) }
            .catch { e -> if (e is HeroException) emit(Result.failure(e)) else throw e }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    val state: StateFlow<HqUiState> = combine(hq, choices) { result, now ->
        when {
            result == null -> HqUiState.Loading
            result.isFailure -> HqUiState.CantOpen
            else -> HqUiState.Open(result.getOrThrow(), now)
        }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), HqUiState.Loading)

    fun tryAgain() = opened.update { it + 1 }

    fun choose(change: (HqChoices) -> HqChoices) = choices.update { change(it).copy(note = null) }

    fun open(page: HqPage, shelfPlace: Int? = null) = choose {
        it.copy(page = page, shelfPlace = shelfPlace, tab = if (page == HqPage.Trophies) TrophyTab.Trophies else it.tab, play = null, hasMissions = false)
    }

    fun close() = choose { it.copy(trophyId = null, wantedId = null) }

    private var playing: Job? = null

    private fun show(play: HqPlay) {
        playing?.cancel()
        choices.update { it.copy(play = play, xp = 0, hasMissions = false, note = null) }
        playing = viewModelScope.launch {
            delay(3_200)
            choices.update { it.copy(play = null, xp = 0) }
        }
    }

    fun hug() = show(HqPlay.Hug)

    private val tries = Tries()
    private var isResting = false

    /** The pet uses the furniture. The fun starts at once, and the XP shows when the server paid it. */
    fun rest(furniture: Furniture, petId: String) {
        show(
            when {
                furniture.isBouncy -> HqPlay.Bounce
                furniture.spot == HqSpot.Bed -> HqPlay.Nap
                furniture.spot == HqSpot.Rug -> HqPlay.Rug
                else -> HqPlay.Comfy
            },
        )
        if (isResting) return
        isResting = true
        viewModelScope.launch {
            try {
                val isPaid = tries.run("rest ${furniture.id}") { repository.rest(heroId, petId, furniture, it) }
                if (isPaid) choices.update { if (it.play == null) it else it.copy(xp = furniture.restXp) }
            } catch (_: HeroException) {
                // It was still fun. The next rest pays again.
            }
            isResting = false
        }
    }

    fun setNight(isNight: Boolean) = act("night", isDone = { it.isNight == isNight }) { repository.setNight(heroId, isNight) }

    fun moveTo(room: HqRoom) = act("room", isDone = { it.roomId == room.id }) { repository.moveTo(heroId, room) }

    /** Something the kid has goes into the room, something won is taken for free, and the rest opens its price. */
    fun pick(furniture: Furniture) = when {
        furniture.isPlaced -> Unit
        furniture.isOwned -> act("place", isDone = { it.isPlaced(furniture) }) { repository.place(heroId, furniture) }
        furniture.isWon -> act("take ${furniture.id}", isDone = { it.isPlaced(furniture) }) { repository.take(heroId, furniture) }
        else -> choose { it.copy(wantedId = furniture.id) }
    }

    fun pick(weapon: KidItem) = when {
        weapon.isInUse -> Unit
        weapon.isOwned -> act("use", isDone = { it.isInUse(weapon) }) { shop.use(heroId, weapon, it) }
        else -> choose { it.copy(wantedId = weapon.id) }
    }

    fun buy(furniture: Furniture) = act("buy ${furniture.id}", HqNote.ProblemCoins, { it.isPlaced(furniture) }) { repository.buy(heroId, furniture, it) }

    /** New battle gear is ready for the next battle at once. */
    fun buy(weapon: KidItem) = act("buy ${weapon.id}", HqNote.ProblemCoins, { it.isInUse(weapon) }) {
        shop.buy(heroId, weapon, it)
        shop.use(heroId, weapon, it)
    }

    fun show(trophyId: String, place: Int) = act("shelf", isDone = { it.shelf[place] == trophyId }) {
        repository.show(heroId, trophyId, place)
        choices.update { now -> if (now.shelfPlace == null) now else now.copy(page = HqPage.Home, shelfPlace = null) }
    }

    private fun KidHq.isPlaced(item: Furniture) = furniture.any { it.id == item.id && it.isPlaced }
    private fun KidHq.isInUse(item: KidItem) = weapons.any { it.id == item.id && it.isInUse }

    private fun act(name: String, failed: HqNote = HqNote.Problem, isDone: (KidHq) -> Boolean, action: suspend (tryId: String) -> Unit) {
        // A second tap can arrive before the button is redrawn.
        if (choices.value.isBusy) return
        choices.update { it.copy(isBusy = true, note = null) }
        viewModelScope.launch {
            try {
                tries.run(name, action)
                // Until the news is here, the button would offer the same thing again.
                withTimeoutOrNull(5_000) { hq.first { it?.getOrNull()?.let(isDone) == true } }
                choices.update { it.copy(isBusy = false, wantedId = null, trophyId = null) }
            } catch (e: HeroException) {
                choices.update { it.copy(isBusy = false, note = if (e.reason == Reason.Offline) HqNote.NoConnection else failed) }
            }
        }
    }

    companion object {
        fun factory(heroId: String, hq: KidHqRepository, shop: KidShopRepository): ViewModelProvider.Factory = viewModelFactory {
            initializer { HqViewModel(heroId, hq, shop) }
        }
    }
}

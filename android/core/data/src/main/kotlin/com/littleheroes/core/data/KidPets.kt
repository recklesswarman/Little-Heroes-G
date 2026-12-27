package com.littleheroes.core.data

import com.littleheroes.core.contract.LevelCurves
import kotlinx.coroutines.flow.Flow
import java.time.DayOfWeek
import java.time.Instant
import kotlin.math.roundToLong

/** The pets page as one kid sees it. */
data class KidPets(
    val kid: Kid,
    val coins: Long,
    /** The pet that is with the kid. It is one of [pets], or the one every kid starts next to. */
    val buddy: Pet,
    /** The kid's own pets first, then the ones to get. */
    val pets: List<Pet>,
    /** From a parent, with a pet inside. */
    val eggs: List<MagicEgg>,
    /** False when every place is taken. The server then won't add a pet, bought or hatched. */
    val hasRoom: Boolean,
    /** What one more place costs. Null when it can't be bought. */
    val roomPrice: Long?,
    val snacks: List<PetSnack>,
    val toys: List<PetToy>,
    /** What a pet can wear, a part at a time. */
    val gear: List<PetGear>,
    val trips: List<PetTrip>,
    /** How many pets can be away at once. */
    val tripPlaces: Int,
    val lands: List<TripLand>,
    val tripLengths: List<TripLength>,
    /** Null when a snack for the way can't be bought. */
    val tripSnackPrice: Long?,
) {
    /** A kid without a pet picks the first one for free. */
    val picksFirst: Boolean get() = pets.none { it.isOwned }
}

enum class PetKind { Dino, Magic, Animal, Water, Robot, FromParents }

data class Pet(
    val id: String,
    /** "Rex", not "Rex the T-Rex". */
    val name: String,
    /** "T-Rex". Empty when its name doesn't say. */
    val species: String,
    val kind: PetKind,
    val picture: String,
    /** For a pet a parent made. The app has its own words for the others. */
    val description: String = "",
    /** The web's number for how much it helps with a habit, in coins, XP or percent. */
    val help: Int = 0,
    val isOwned: Boolean = false,
    /** In coins. Null when it can't be bought. */
    val price: Long? = null,
    val level: Int = 1,
    /** How far it is to the next level, 0 to 1. */
    val levelPart: Float = 0f,
    val friendship: Int = 1,
    val friendshipPart: Float = 0f,
    val needs: PetNeeds = PetNeeds(75, 80, 85, 90),
    /** The kid brushed their teeth in the last day. */
    val hasSparklyTeeth: Boolean = false,
    /** Ids of the lands where it finds more. */
    val lovedLands: Set<String> = emptySet(),
)

data class MagicEgg(val id: String, val petId: String)

data class PetSnack(
    val id: String,
    val name: String,
    val description: String,
    val picture: String,
    val tummy: Int,
    val happy: Int,
    val energy: Int,
    /** 0 for the snack that is always free. */
    val costCoins: Long,
    val perBuy: Int,
    val left: Int,
) {
    val isFree: Boolean get() = costCoins == 0L
}

data class PetToy(
    val id: String, val name: String, val description: String, val picture: String,
    val tummy: Int = 0, val clean: Int = 0, val happy: Int = 0, val energy: Int = 0,
)

enum class GearPart(internal val slot: String) { Head("masks"), Back("capes"), Chest("armor"), Feet("boots") }

data class PetGear(
    val id: String,
    val part: GearPart,
    val name: String,
    val description: String,
    val picture: String,
    /** What it improves and by how much, such as `coin_boost` and 20. */
    val bonusKind: String,
    val bonusPercent: Int,
    /** 1 is common, 5 is legendary. */
    val level: Int,
    val costCoins: Long,
    val isOwned: Boolean,
    /** The pet that is with the kid is wearing it. */
    val isWorn: Boolean,
    val ledgerKind: String,
)

/** Where pets go. The amounts are the server's, for the shortest trip. */
data class TripLand(
    val id: String, val name: String, val coins: Long, val xp: Long, val petXp: Long,
    /** The most a long trip, a loved land and a snack can add. */
    val mostExtraPercent: Long = 150,
)

data class TripLength(
    val minutes: Int, val times: Double,
    /** Chances in percent. */
    val treasure: Int, val gear: Int,
)

data class TripPay(val coins: Long, val xp: Long, val petXp: Long)

/** What the server pays for a trip. A pet's own XP is the same for every trip to a land. */
fun TripLand.pays(length: TripLength, isLoved: Boolean, hasSnack: Boolean): TripPay {
    val asked = asks(length, isLoved, hasSnack)
    fun paid(amount: Long, asked: Long) = LevelCurves.applyBuffPercent(
        amount, LevelCurves.buffPercentFromObserved(amount, asked, mostExtraPercent), mostExtraPercent,
    )
    return TripPay(paid(coins, asked.coins), paid(xp, asked.xp), petXp)
}

/** Port of previewExpeditionRewards in src/data/petExpeditionsData.js. */
internal fun TripLand.asks(length: TripLength, isLoved: Boolean, hasSnack: Boolean): TripPay {
    val times = length.times * (if (isLoved) LOVED else 1.0) * (if (hasSnack) SNACK else 1.0)
    return TripPay((coins * times).roundToLong(), (xp * times).roundToLong(), petXp)
}

private const val LOVED = 1.35
private const val SNACK = 1.2

/** A pet that is away, or back with prizes. */
data class PetTrip(
    val id: String, val petId: String, val petName: String, val landId: String, val minutes: Int,
    val endsAt: Instant, val pay: TripPay,
    /** Which of the land's stories the postcard tells. */
    val story: Int,
    /** A treasure's or a piece of gear's name, when the pet found one. */
    val treasure: String?, val gear: String?,
    /** What the app asks the server for. The server rounds it down to [pay]. */
    internal val asked: TripPay = pay,
) {
    fun isBack(now: Instant): Boolean = !endsAt.isAfter(now)
}

/** The exercises with a dinosaur coach. */
data class PetMoves(
    val daysInARow: Int,
    /** The days of this week the kid moved. The week starts on Sunday. */
    val days: Set<DayOfWeek>,
    val today: DayOfWeek,
    val moves: List<PetMove>,
    /** How long a move can take, and what each length pays. */
    val lengths: List<MoveLength>,
)

data class MoveLength(val seconds: Int, val coins: Long, val sparks: Long, val xp: Long) {
    /** Today's coach gives the pet a quarter more XP. */
    fun xpWith(move: PetMove): Long = if (move.isTodaysCoach) Math.round(xp * 1.25) else xp
}

data class PetMove(val id: String, val coach: Pet, val isTodaysCoach: Boolean, val isDoneToday: Boolean)

interface KidPetsRepository {
    fun pets(heroId: String): Flow<KidPets>

    fun moves(heroId: String): Flow<PetMoves>

    /** Retry with the same [tryId], so the snack isn't eaten twice. */
    suspend fun feed(heroId: String, petId: String, snack: PetSnack, tryId: String)

    suspend fun scrub(heroId: String, petId: String)

    suspend fun play(heroId: String, petId: String, toy: PetToy)

    /** The kid patted the pet this many [times]. */
    suspend fun pat(heroId: String, petId: String, times: Int)

    suspend fun buySnack(heroId: String, snack: PetSnack, tryId: String)

    /** Pays for a piece of gear and puts it on the pet. */
    suspend fun buyGear(heroId: String, petId: String, gear: PetGear, tryId: String)

    /** Puts [gear] on the pet, or takes everything off that [part] when it is null. */
    suspend fun wear(heroId: String, petId: String, part: GearPart, gear: PetGear?)

    /** Goes along with the kid from now on. */
    suspend fun pick(heroId: String, petId: String)

    /** Pays for a pet, which then goes along with the kid. */
    suspend fun buyPet(heroId: String, petId: String, tryId: String)

    /** The kid's very first pet is free. */
    suspend fun pickFirst(heroId: String, petId: String)

    suspend fun buyRoom(heroId: String, tryId: String)

    suspend fun hatch(heroId: String, egg: MagicEgg)

    suspend fun send(heroId: String, pet: Pet, land: TripLand, length: TripLength, hasSnack: Boolean, tryId: String)

    /** Pays out what a pet brought back. */
    suspend fun openPrizes(heroId: String, trip: PetTrip)

    /** A finished quest brings every pet home a little sooner. */
    suspend fun hurryTrips(heroId: String)
}

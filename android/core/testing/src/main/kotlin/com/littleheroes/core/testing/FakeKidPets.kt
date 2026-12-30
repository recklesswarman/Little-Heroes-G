package com.littleheroes.core.testing

import com.littleheroes.core.data.GearPart
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.KidPets
import com.littleheroes.core.data.KidPetsRepository
import com.littleheroes.core.data.MagicEgg
import com.littleheroes.core.data.MoveLength
import com.littleheroes.core.data.Pet
import com.littleheroes.core.data.PetGear
import com.littleheroes.core.data.PetKind
import com.littleheroes.core.data.PetMove
import com.littleheroes.core.data.PetMoves
import com.littleheroes.core.data.PetNeeds
import com.littleheroes.core.data.PetSnack
import com.littleheroes.core.data.PetToy
import com.littleheroes.core.data.PetTrip
import com.littleheroes.core.data.TripLand
import com.littleheroes.core.data.TripLength
import com.littleheroes.core.data.WEB_ORIGIN
import com.littleheroes.core.data.pays
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import java.time.DayOfWeek
import java.time.Instant

/** Made-up pets that get fed, dressed and sent on trips, like the server and the profile do. */
class FakeKidPets(private val now: () -> Instant, private val record: (String) -> Unit) : KidPetsRepository {
    private val rex = pet("1", "Rex", "T-Rex", PetKind.Dino, 20, level = 7).copy(
        levelPart = 0.6f, friendship = 4, friendshipPart = 0.45f, needs = PetNeeds(60, 55, 75, 70), hasSparklyTeeth = true,
        lovedLands = setOf("fern_woods", "geode_cavern"),
    )
    private val sparky = pet("9", "Sparky", "Dragon", PetKind.Magic, 30, level = 5)
    private val lands = listOf(
        TripLand("fern_woods", "Whispering Fern Woods", 35, 45, 20),
        TripLand("geode_cavern", "Crystal Geode Cavern", 45, 55, 30),
        TripLand("coral_reef", "Starlight Coral Reef", 40, 50, 24),
        TripLand("sunfire_summit", "Sunfire Summit", 50, 65, 36),
    )
    private val lengths = listOf(TripLength(15, 1.0, 15, 11), TripLength(45, 1.5, 35, 24), TripLength(120, 2.2, 70, 49))

    val pets = MutableStateFlow(
        KidPets(
            kid = Kid("hero_1", "Juniper"), coins = 85, buddy = rex,
            pets = listOf(
                rex, sparky,
                pet("13", "Luna", "Unicorn", PetKind.Magic, 25, level = 2),
                pet("16", "Cosmo", "Cyber Mech", PetKind.Robot, 35, level = 2),
                pet("17", "Leo", "Lion", PetKind.Animal, 20, level = 3),
                pet("24", "Ollie", "Otter", PetKind.Water, 25, level = 1),
                pet("2", "Raptor", "Velociraptor", PetKind.Dino, 15),
                pet("3", "Stego", "Stegosaurus", PetKind.Dino, 25),
                pet("4", "Pterry", "Pterodactyl", PetKind.Dino, 30),
                pet("5", "Chomper", "Compsognathus", PetKind.Dino, 30),
                pet("6", "Brachio", "Brachiosaurus", PetKind.Dino, 20),
                pet("12", "Hydra", "Sea Serpent", PetKind.Water, 15),
            ),
            eggs = listOf(MagicEgg("egg_1", "ai_pet_1")), hasRoom = true, roomPrice = 250,
            snacks = listOf(
                snack("crunchy_apple", "Crunchy Orchard Apple", "openmoji/1F34E", 25, 10, 15, 0),
                snack("star_berry", "Cosmic Starberry", "openmoji/1F353", 35, 20, 25, 10).copy(left = 2),
                snack("honey_crunch", "Golden Honey Crunch", "openmoji/1F36F", 45, 25, 30, 15),
                snack("super_carrot", "Heroic Mega Carrot", "openmoji/1F955", 50, 30, 40, 20),
                snack("glacier_mint_pop", "Glacier Mint Pop", "openmoji/1F366", 30, 25, 50, 15),
                snack("thunder_kiwi", "Thunder Kiwi Slice", "openmoji/1F95D", 30, 45, 20, 15),
                snack("forge_pretzel", "Forge-Baked Pretzel", "openmoji/1F968", 60, 20, 35, 90),
            ),
            toys = listOf(
                toy("starter_toy_racer", "Zoom Racer", "craft_racer"), toy("starter_toy_speeder_a", "Orange Speeder", "craft_speederA"),
                toy("starter_toy_speeder_c", "Star Speeder", "craft_speederC"), toy("starter_toy_rover", "Moon Rover", "rover"),
            ),
            gear = listOf(
                gear("cowl_hero", GearPart.Head, "Hero Cowl", "damage_boost", 15, 1, 50).copy(isOwned = true, isWorn = true),
                gear("crown_golden_horn", GearPart.Head, "Golden Horn Crown", "coin_boost", 20, 3, 240),
                gear("goggles_aviator", GearPart.Head, "Sky-Captain Goggles", "xp_boost", 15, 2, 180),
                gear("tiara_phoenix", GearPart.Head, "Phoenix Fire Tiara", "damage_boost", 25, 4, 320),
                gear("visor_cyber_tech", GearPart.Head, "Cyber Sentinel Visor", "speed_boost", 30, 5, 250),
                gear("cape_classic", GearPart.Back, "Fluttering Hero Cape", "speed_boost", 15, 1, 50),
                gear("collar_titan", GearPart.Chest, "Titan Spiked Collar", "defense_boost", 20, 1, 50),
                gear("boots_speed_neon", GearPart.Feet, "Neon Speed Boots", "speed_boost", 25, 1, 50).copy(isOwned = true, isWorn = true),
            ),
            trips = listOf(
                PetTrip(
                    "exp_1", "9", "Sparky", "coral_reef", 45, now().minusSeconds(60),
                    lands[2].pays(lengths[1], isLoved = false, hasSnack = false), 0, "Luminescent Star Coral", null,
                ),
            ),
            tripPlaces = 2, lands = lands, tripLengths = lengths, tripSnackPrice = 5,
        ),
    )

    val moves = MutableStateFlow(
        PetMoves(
            3, setOf(DayOfWeek.WEDNESDAY, DayOfWeek.THURSDAY, DayOfWeek.FRIDAY), DayOfWeek.SATURDAY,
            listOf(
                move("trex_run", rex).copy(isTodaysCoach = true),
                move("velociraptor_run", coach("2", "Raptor")), move("stegosaurus_walks", coach("3", "Stego")),
                move("pterodactyl_takeoff", coach("4", "Pterry")), move("compsognathus_prance", coach("5", "Chomper")),
                move("brachiosaurus_stretch", coach("6", "Brachio")), move("diplodocus", coach("7", "Dippy")),
                move("spinosaurus_stretch", coach("8", "Spino")).copy(isDoneToday = true),
            ),
            listOf(MoveLength(30, 40, 10, 45), MoveLength(45, 50, 15, 60), MoveLength(60, 70, 20, 80)),
        ),
    )

    override fun pets(heroId: String) = pets
    override fun moves(heroId: String) = moves

    override suspend fun feed(heroId: String, petId: String, snack: PetSnack, tryId: String) {
        record("feed $heroId $petId ${snack.id} $tryId")
        care(petId) { it.plus(tummy = snack.tummy, happy = snack.happy, energy = snack.energy) }
        if (!snack.isFree) snackLeft(snack, -1)
    }

    override suspend fun scrub(heroId: String, petId: String) {
        record("scrub $heroId $petId")
        care(petId) { it.plus(clean = 25) }
    }

    override suspend fun play(heroId: String, petId: String, toy: PetToy) {
        record("play $heroId $petId ${toy.id}")
        care(petId) { it.plus(happy = toy.happy) }
    }

    override suspend fun pat(heroId: String, petId: String, times: Int) = record("pat $heroId $petId $times")

    override suspend fun buySnack(heroId: String, snack: PetSnack, tryId: String) {
        record("buySnack $heroId ${snack.id} $tryId")
        pay(snack.costCoins)
        snackLeft(snack, snack.perBuy)
    }

    override suspend fun buyGear(heroId: String, petId: String, gear: PetGear, tryId: String) {
        record("buyGear $heroId ${gear.id} $tryId")
        pay(gear.costCoins)
        pets.update { now -> now.copy(gear = now.gear.map { if (it.id == gear.id) it.copy(isOwned = true) else it }) }
        wearing(gear.part, gear)
    }

    override suspend fun wear(heroId: String, petId: String, part: GearPart, gear: PetGear?) {
        record("wear $heroId $petId $part ${gear?.id}")
        wearing(part, gear)
    }

    override suspend fun pick(heroId: String, petId: String) {
        record("pick $heroId $petId")
        with(petId)
    }

    override suspend fun buyPet(heroId: String, petId: String, tryId: String) {
        record("buyPet $heroId $petId $tryId")
        pay(pets.value.pets.first { it.id == petId }.price ?: 0)
        with(petId)
    }

    override suspend fun pickFirst(heroId: String, petId: String) {
        record("pickFirst $heroId $petId")
        with(petId)
    }

    override suspend fun buyRoom(heroId: String, tryId: String) {
        record("buyRoom $heroId $tryId")
        pay(pets.value.roomPrice ?: 0)
        pets.update { it.copy(hasRoom = true) }
    }

    override suspend fun hatch(heroId: String, egg: MagicEgg) {
        record("hatch $heroId ${egg.id}")
        val pip = pet(egg.petId, "Pip", "", PetKind.FromParents, 25, level = 1)
            .copy(picture = "$WEB_ORIGIN/assets/pets/ollie.webp", description = "Your parents made Pip just for you. Pip loves bubbles.")
        pets.update { it.copy(eggs = it.eggs - egg, pets = it.pets + pip) }
        with(egg.petId)
    }

    override suspend fun send(heroId: String, pet: Pet, land: TripLand, length: TripLength, hasSnack: Boolean, tryId: String) {
        record("send $heroId ${pet.id} ${land.id} ${length.minutes} $hasSnack $tryId")
        val trip = PetTrip(
            "exp_$tryId", pet.id, pet.name, land.id, length.minutes, now().plusSeconds(length.minutes * 60L),
            land.pays(length, land.id in pet.lovedLands, hasSnack), 0, null, null,
        )
        if (hasSnack) pay(pets.value.tripSnackPrice ?: 0)
        pets.update { it.copy(trips = it.trips + trip) }
    }

    override suspend fun openPrizes(heroId: String, trip: PetTrip) {
        record("openPrizes $heroId ${trip.id}")
        pets.update { it.copy(coins = it.coins + trip.pay.coins, trips = it.trips - trip) }
    }

    override suspend fun hurryTrips(heroId: String) {
        record("hurryTrips $heroId")
        pets.update { now -> now.copy(trips = now.trips.map { it.copy(endsAt = it.endsAt.minusSeconds(900)) }) }
    }

    private fun pay(coins: Long) = pets.update { it.copy(coins = it.coins - coins) }

    private fun change(petId: String, to: (Pet) -> Pet) = pets.update { now ->
        val all = now.pets.map { if (it.id == petId) to(it) else it }
        now.copy(pets = all, buddy = all.first { it.id == now.buddy.id })
    }

    private fun care(petId: String, to: (PetNeeds) -> PetNeeds) = change(petId) { it.copy(needs = to(it.needs)) }

    private fun with(petId: String) {
        change(petId) { it.copy(isOwned = true) }
        pets.update { now -> now.copy(buddy = now.pets.first { it.id == petId }) }
    }

    private fun wearing(part: GearPart, gear: PetGear?) =
        pets.update { now -> now.copy(gear = now.gear.map { if (it.part == part) it.copy(isWorn = it.id == gear?.id) else it }) }

    private fun snackLeft(snack: PetSnack, more: Int) =
        pets.update { now -> now.copy(snacks = now.snacks.map { if (it.id == snack.id) it.copy(left = it.left + more) else it }) }

    private fun coach(id: String, name: String) = pet(id, name, "", PetKind.Dino, 20)

    private fun move(id: String, coach: Pet) = PetMove(id, coach, isTodaysCoach = false, isDoneToday = false)

    private fun pet(id: String, name: String, species: String, kind: PetKind, help: Int, level: Int? = null) = Pet(
        id = id, name = name, species = species, kind = kind, picture = "$WEB_ORIGIN/assets/pets/${name.lowercase()}.webp",
        help = help, isOwned = level != null, price = 150, level = level ?: 1,
    )

    private fun snack(id: String, name: String, picture: String, tummy: Int, happy: Int, energy: Int, cost: Long) =
        PetSnack(id, name, "", "$WEB_ORIGIN/assets/icons/$picture.svg", tummy, happy, energy, cost, if (cost == 0L) 0 else 3, 0)

    private fun toy(id: String, name: String, picture: String) =
        PetToy(id, name, "A little toy that zooms around the pen.", "$WEB_ORIGIN/assets/rewards/seed/models/kenney/space/$picture.webp", happy = 20)

    private fun gear(id: String, part: GearPart, name: String, bonus: String, percent: Int, level: Int, cost: Long) =
        PetGear(id, part, name, "", "$WEB_ORIGIN/assets/rewards/$id.svg", bonus, percent, level, cost, isOwned = false, isWorn = false, "pet_gear")
}

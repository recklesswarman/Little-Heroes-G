package com.littleheroes.core.data

import com.google.firebase.functions.FirebaseFunctionsException.Code
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.DayOfWeek

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class KidPetsTest {
    private val hero = "$HOME/heroes/hero_1"

    private fun Setup.family(vararg profile: Pair<String, Any?>, level: Long = 1) = apply {
        documents.put(HOME, "digitalGear" to null)
        documents.put(hero, "id" to "hero_1", "name" to "Juniper", "activePetId" to "1", *profile)
        documents.put(
            "$HOME/wallets/hero_1", "heroLevel" to level, "balances" to mapOf("HABIT_TOKENS" to 85L),
            "pets" to mapOf("1" to mapOf("PET_XP" to 160L)),
        )
        sells("pet", "2", "costCoins" to 170L)
        sells("habitat_slot", "habitat_slot", "costCoins" to 250L)
        sells("fee", "expedition_snack", "costCoins" to 5L)
        owns("1", "pet")
        documents.put(
            "$HOME/reward_rules/expedition", "activityType" to "expedition", "tokens" to 35L, "xp" to 45L, "sparks" to 10L, "maxBuffPercent" to 150L,
        )
    }

    private fun Setup.sells(kind: String, id: String, vararg price: Pair<String, Any?>) =
        documents.put("$HOME/catalog/$kind:$id", "kind" to kind, "itemId" to id, *price)

    private fun Setup.owns(id: String, kind: String, vararg fields: Pair<String, Any?>) =
        documents.put("$HOME/inventory/hero_1__$id", "ownerId" to "hero_1", "itemId" to id, "kind" to kind, "qty" to 1L, *fields)

    private suspend fun Setup.page() = services.kidPets.pets("hero_1").first()
    private val Setup.profile get() = documents.saved.value.getValue(hero)
    private val Setup.sanctuary get() = profile["petSanctuary"].asFields()!!
    private val Setup.trips get() = (profile["activeExpeditions"] as List<*>).map { it.asFields()!! }

    @Test
    fun `pets show their level, and what the server asks for the others`() = runTest {
        val page = Setup(this).family().page()
        assertEquals("Rex", page.buddy.name)
        assertEquals("T-Rex", page.buddy.species)
        assertEquals("100 XP is level 2, and the next one is 200 further", 2, page.buddy.level)
        assertEquals(0.3f, page.buddy.levelPart, 0.001f)
        assertEquals("only pets the server sells", listOf("1", "2"), page.pets.map { it.id })
        assertEquals(170L, page.pets.last().price)
        assertFalse("one pet, one place", page.hasRoom)
        assertEquals(250L, page.roomPrice)
        assertEquals(setOf("fern_woods", "geode_cavern"), page.buddy.lovedLands)
    }

    @Test
    fun `one more place makes room`() = runTest {
        val setup = Setup(this).family()
        setup.owns("habitat_slot", "habitat_slot")
        assertTrue(setup.page().hasRoom)
        setup.services.kidPets.buyPet("hero_1", "2", "try-1")
        assertEquals("pet", setup.server.last("purchase").args["kind"])
        assertEquals("2", setup.profile["activePetId"])
    }

    @Test
    fun `a pet the server refuses doesn't come along`() = runTest {
        val setup = Setup(this).family()
        setup.server.answer = { throw refusal(Code.FAILED_PRECONDITION, "habitat slot limit reached (1/1)") }
        assertEquals(Reason.Refused, reasonOf { setup.services.kidPets.buyPet("hero_1", "2", "try-1") })
        assertEquals("1", setup.profile["activePetId"])
    }

    @Test
    fun `the first pet is free`() = runTest {
        val setup = Setup(this).family()
        setup.documents.saved.value -= "$HOME/inventory/hero_1__1"
        val page = setup.page()
        assertTrue(page.picksFirst && page.hasRoom)
        assertEquals(setOf("1", "9", "13", "16", "17", "24"), page.pets.mapTo(mutableSetOf()) { it.id })
        setup.services.kidPets.pickFirst("hero_1", "9")
        val args = setup.server.last("grantItem").args
        assertEquals("starter_pet", args["reason"])
        assertEquals("starter_pet_hero_1_starter_9", args["uniqueSuffix"])
        assertEquals("9", setup.profile["activePetId"])
    }

    @Test
    fun `pets slowly get hungry, and never feel really bad`() = runTest {
        val setup = Setup(this).family()
        val tended = setup.now().minusSeconds(10 * 3600).toEpochMilli()
        val sanctuary = mapOf(
            "petNeedsMap" to mapOf("1" to PetNeeds(80, 80, 80, 40).toFields()),
            "needsLastTendedAt" to mapOf("1" to tended),
        )
        setup.documents.put(hero, "id" to "hero_1", "activePetId" to "1", "petSanctuary" to sanctuary)
        assertEquals(PetNeeds(65, 75, 73, 35), setup.page().buddy.needs)
        setup.services.kidPets.scrub("hero_1", "1")
        assertEquals("a bath doesn't feed a pet", PetNeeds(65, 100, 73, 35).toFields(), setup.sanctuary["petNeedsMap"].asFields()!!["1"])
        assertEquals(PetNeeds(65, 100, 73, 35), setup.page().buddy.needs)
    }

    @Test
    fun `the free apple isn't counted, and friends grow closer`() = runTest {
        val bond = mapOf("level" to 1L, "xp" to 90L, "pearlyGleamUntil" to START.plusSeconds(3600).toEpochMilli())
        val setup = Setup(this).family("petSanctuary" to mapOf("petBondMap" to mapOf("1" to bond), "mine" to true))
        assertTrue(setup.page().buddy.hasSparklyTeeth)
        val apple = setup.page().snacks.single()
        assertTrue("it is the only one that needs no price", apple.isFree && apple.id == "crunchy_apple")
        setup.services.kidPets.feed("hero_1", "1", apple, "try-1")
        assertEquals(emptyList<String>(), setup.server.actions())
        val buddy = setup.page().buddy
        assertEquals(2, buddy.friendship)
        assertEquals(0.05f, buddy.friendshipPart, 0.001f)
        assertEquals(PetNeeds(100, 80, 95, 100), buddy.needs)
        assertEquals("the rest stays", true, setup.sanctuary["mine"])
        assertEquals(100L, setup.profile["petStatsMap"].asFields()!!["1"].asFields()!!["hunger"])
        setup.services.kidPets.pat("hero_1", "1", 3)
        assertEquals(0.125f, setup.page().buddy.friendshipPart, 0.001f)
    }

    @Test
    fun `bought snacks come in packs and are used up`() = runTest {
        val setup = Setup(this).family()
        setup.sells("treat", "star_berry", "costCoins" to 12L, "servingsPerPurchase" to 3L)
        val berry = setup.page().snacks.last()
        assertEquals(listOf(12L, 3L, 0L), listOf(berry.costCoins, berry.perBuy.toLong(), berry.left.toLong()))
        setup.services.kidPets.buySnack("hero_1", berry, "try-1")
        assertEquals("treat", setup.server.last("purchase").args["kind"])
        setup.owns("star_berry", "treat", "servingsRemaining" to 3L)
        assertEquals(3, setup.page().snacks.last().left)
        setup.services.kidPets.feed("hero_1", "1", berry, "try-2")
        assertEquals("try-2", setup.server.last("consume").args["clientUuid"])
        setup.server.answer = { throw refusal(Code.FAILED_PRECONDITION, "no servings remaining") }
        val before = setup.profile
        assertEquals(Reason.Refused, reasonOf { setup.services.kidPets.feed("hero_1", "1", berry, "try-3") })
        assertEquals(before, setup.profile)
    }

    @Test
    fun `what a parent made shows to the kid it is for`() = runTest {
        val setup = Setup(this).family()
        fun made(id: String, vararg more: Pair<String, Any?>) = mapOf("id" to id, "name" to id, "costCoins" to 5L, "hungerFill" to 9L, *more)
        setup.documents.put(
            HOME,
            SNAPSHOT to mapOf(
                "parentCustomFood" to listOf(made("soup"), made("cake", "targetChildProfile" to "hero_2")),
                "parentCustomToys" to listOf(made("ball", "statRefillType" to "energy", "statRefillAmount" to 30L), made("kite", "deliveryMethod" to "instant_gift")),
            ),
        )
        setup.sells("treat", "soup", "costCoins" to 5L)
        setup.sells("treat", "cake", "costCoins" to 5L)
        val page = setup.page()
        assertEquals(listOf("crunchy_apple", "soup"), page.snacks.map { it.id })
        assertEquals(5, page.toys.size)
        assertEquals(30, page.toys.last().energy)
        setup.owns("kite", "studio_item")
        assertEquals("kite", setup.page().toys.last().id)
    }

    @Test
    fun `gear costs what the shop asks, and goes on under both of its names`() = runTest {
        val setup = Setup(this).family()
        setup.sells("pet_gear", "crown_golden_horn", "costCoins" to 150L)
        setup.sells("digital_gear", "crown_golden_horn", "costCoins" to 240L)
        setup.sells("pet_gear", "cape_classic", "costCoins" to 50L)
        setup.sells("digital_gear", "boots_rocket_jump", "costCoins" to 200L)
        val gear = setup.page().gear
        assertEquals(listOf("crown_golden_horn", "cape_classic", "boots_rocket_jump"), gear.map { it.id })
        assertEquals(listOf("digital_gear", "pet_gear", "digital_gear"), gear.map { it.ledgerKind })
        assertEquals(240L, gear.first().costCoins)
        assertEquals(listOf(GearPart.Head, GearPart.Back, GearPart.Feet), gear.map { it.part })
        assertTrue(gear.all { it.picture.startsWith(WEB_ORIGIN) })

        setup.services.kidPets.buyGear("hero_1", "1", gear.first(), "try-1")
        val worn = setup.profile["equippedPetGearMap"].asFields()!!["1"].asFields()!!
        assertEquals("crown_golden_horn", worn["masks"])
        assertEquals("crown_golden_horn", worn["head"])
        assertTrue(setup.page().gear.first().isWorn)
        setup.services.kidPets.wear("hero_1", "1", GearPart.Head, null)
        assertFalse(setup.page().gear.first().isWorn)
    }

    @Test
    fun `a magic egg hatches into the pet that is inside`() = runTest {
        val egg = mapOf("id" to "egg_7", "petId" to "ai_pet_7")
        val setup = Setup(this).family("petSanctuary" to mapOf("unhatchedEggs" to listOf(egg)))
        assertEquals("the server doesn't know this egg", emptyList<MagicEgg>(), setup.page().eggs)
        setup.owns("egg_7", "egg")
        val found = setup.page().eggs.single()
        setup.services.kidPets.hatch("hero_1", found)
        val args = setup.server.last("grantItem").args
        assertEquals(listOf("ai_pet_7", "egg_hatch", "egg_7"), listOf(args["itemId"], args["reason"], args["eggItemId"]))
        assertEquals("ai_pet_7", setup.profile["activePetId"])
        assertEquals(emptyList<Any>(), setup.sanctuary["unhatchedEggs"])
        setup.documents.put(HOME, SNAPSHOT to mapOf("customPets" to listOf(mapOf("id" to "ai_pet_7", "name" to "Pip the Otter", "backstory" to "Loves bubbles.", "isCustom" to true))))
        setup.owns("ai_pet_7", "pet")
        val pip = setup.page().buddy
        assertEquals(listOf("Pip", PetKind.FromParents, "Loves bubbles."), listOf(pip.name, pip.kind, pip.description))
    }

    @Test
    fun `trips show what the server will pay`() = runTest {
        val page = Setup(this).family().page()
        val fern = page.lands.first()
        fun pay(length: Int, loved: Boolean = false, snack: Boolean = false) = fern.pays(page.tripLengths[length], loved, snack)
        assertEquals(TripPay(35, 45, 20), pay(0))
        assertEquals(TripPay(47, 61, 20), pay(0, loved = true))
        assertEquals("never more than two and a half times", TripPay(88, 113, 20), pay(2, loved = true, snack = true))
        assertEquals(listOf(15 to 11, 35 to 24, 70 to 49), page.tripLengths.map { it.treasure to it.gear })
    }

    @Test
    fun `a land's own rule wins, and a land that pays nothing isn't offered`() = runTest {
        val setup = Setup(this).family()
        setup.documents.put(
            "$HOME/reward_rules/reef", "activityType" to "expedition", "activityId" to "expedition_coral_reef", "tokens" to 40L, "xp" to 50L, "sparks" to 12L,
        )
        setup.documents.put(
            "$HOME/reward_rules/fern", "activityType" to "expedition", "activityId" to "expedition_fern_woods", "tokens" to 40L, "active" to false,
        )
        val lands = setup.page().lands.associateBy { it.id }
        assertEquals(setOf("geode_cavern", "coral_reef", "sunfire_summit"), lands.keys)
        assertEquals(24L, lands.getValue("coral_reef").petXp)
        assertEquals("a rule without a limit", 50L, lands.getValue("coral_reef").mostExtraPercent)
    }

    @Test
    fun `a pet goes on a trip once, also after a retry`() = runTest {
        val setup = Setup(this).family()
        val page = setup.page()
        assertEquals(1, page.tripPlaces)
        val tryId = "0aa1b2c3-1111-4222-8333-0123456789ab"
        repeat(2) { setup.services.kidPets.send("hero_1", page.buddy, page.lands.first(), page.tripLengths[1], hasSnack = true, tryId) }
        assertEquals(listOf("purchase"), setup.server.actions())
        assertEquals("expedition_snack", setup.server.last("purchase").args["itemId"])
        val saved = setup.trips.single()
        assertEquals(1L, saved["petId"])
        assertEquals("fern_woods", saved["biomeId"])
        assertEquals(true, saved["affinityBonus"])
        assertEquals(45 * 60_000L, (saved["endTime"] as Long) - (saved["startTime"] as Long))
        assertEquals("1", setup.sanctuary["expedition"].asFields()!!["petId"])
        val trip = setup.page().trips.single()
        assertFalse(trip.isBack(setup.now()))
        assertEquals("the same pet can't go twice", Reason.Refused, reasonOf {
            setup.services.kidPets.send("hero_1", page.buddy, page.lands.last(), page.tripLengths[0], hasSnack = false, "another-try")
        })
        setup.services.kidPets.hurryTrips("hero_1")
        assertEquals(30 * 60_000L, (setup.trips.single()["endTime"] as Long) - setup.now().toEpochMilli())
        advanceTimeBy(30 * 60_000L)
        assertTrue(setup.page().trips.single().isBack(setup.now()))
        assertEquals(2, Setup(this).family(level = 3).page().tripPlaces)
    }

    private fun trip(id: String) = mapOf(
        "id" to id, "petId" to 1L, "biomeId" to "coral_reef", "durationMinutes" to 120L, "startTime" to 0L, "endTime" to 1L,
        "snackPacked" to false, "affinityBonus" to false,
    )

    @Test
    fun `prizes are paid once and stay the same until they are opened`() = runTest {
        // Half the long trips bring gear, so one of these does, with a treasure too.
        val setup = Setup(this).family()
        val lucky = (1..99).map { "exp_$it" }.first { id ->
            setup.documents.put(hero, "id" to "hero_1", "activePetId" to "1", "activeExpeditions" to listOf(trip(id)))
            setup.page().trips.single().let { it.gear != null && it.treasure != null }
        }
        val trip = setup.page().trips.single()
        assertEquals(trip, setup.page().trips.single())
        assertEquals("Sea Bubble Crown", trip.gear)
        assertEquals("Luminescent Star Coral", trip.treasure)

        setup.server.answer = { if (it.action == "grantItem") throw refusal(Code.UNAVAILABLE, "busy") else emptyMap<String, Any?>() }
        assertEquals(Reason.Offline, reasonOf { setup.services.kidPets.openPrizes("hero_1", trip) })
        assertEquals("still there for another try", 1, setup.trips.size)

        setup.server.answer = { emptyMap<String, Any?>() }
        setup.services.kidPets.openPrizes("hero_1", trip)
        val paid = setup.server.calls.filter { it.action == "recordActivity" }
        assertEquals("the server pays the same trip once", listOf(lucky, lucky), paid.map { it.args["cycleId"] })
        assertEquals("expedition_coral_reef", paid.last().args["activityId"])
        assertEquals("the app asks for the exact amount", listOf(77, 99), listOf(paid.last().args["observedTokens"], paid.last().args["observedXp"]))
        assertEquals("Sea Bubble Crown", setup.server.last("grantItem").args["itemId"])
        assertEquals(emptyList<Any>(), setup.trips)
        assertEquals(false, setup.sanctuary["expedition"].asFields()!!["active"])
        val found = (setup.profile["unlockedArtifacts"] as List<*>).single().asFields()!!
        assertEquals("star_coral", found["id"])
        val card = (setup.profile["expeditionHistory"] as List<*>).single().asFields()!!
        assertTrue(card["postcard"].asFields()!!["story"].toString().startsWith("Rex "))
        val calls = setup.server.calls.size
        setup.services.kidPets.openPrizes("hero_1", trip)
        assertEquals("nothing more after that", calls, setup.server.calls.size)
    }

    @Test
    fun `moves show the days in a row and what was paid today`() = runTest {
        // START is a Friday. The household is in New York.
        val streak = mapOf("currentStreak" to 9L, "lastDate" to "2026-12-24")
        val setup = Setup(this).family("workoutStreakData" to streak)
        setup.documents.put("$HOME/ledger_transactions/act_hero_1_dino_workout_trex_run_2026-12-25", "heroId" to "hero_1")
        val moves = setup.services.kidPets.moves("hero_1").first()
        assertEquals(9, moves.daysInARow)
        assertEquals(listOf(30, 45, 60), moves.lengths.map { it.seconds })
        assertTrue(moves.lengths.all { it.coins > 0 && it.sparks > 0 && it.xp > 0 })
        assertEquals(DayOfWeek.FRIDAY, moves.today)
        assertEquals(setOf(DayOfWeek.SUNDAY, DayOfWeek.MONDAY, DayOfWeek.TUESDAY, DayOfWeek.WEDNESDAY, DayOfWeek.THURSDAY), moves.days)
        assertEquals((1..8).map { "$it" }, moves.moves.map { it.coach.id })
        assertEquals(listOf("trex_run"), moves.moves.filter { it.isDoneToday }.map { it.id })
        assertEquals("the 359th day of the year", "8", moves.moves.single { it.isTodaysCoach }.coach.id)

        setup.documents.put(hero, "id" to "hero_1", "workoutStreakData" to streak + ("lastDate" to "2026-12-23"))
        val late = setup.services.kidPets.moves("hero_1").first()
        assertEquals("a day was missed", 0, late.daysInARow)
    }
}

package com.littleheroes.core.data

import com.google.firebase.functions.FirebaseFunctionsException.Code
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.contract.WebData
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.jsonArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.ZoneId
import kotlin.random.Random

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class BrushingTest {
    private val here = START.atZone(ZoneId.systemDefault()).toLocalDate()
    private val villain = BrushingVillain("sugar_bandit", "Sugar Bandit King", 0)

    private fun receipt(coins: Long = 65, xp: Long = 75, sparks: Long = 15) = mapOf(
        "txnId" to "t1", "txnDoc" to mapOf("delta" to mapOf("HABIT_TOKENS" to coins, "HERO_XP" to xp, "PET_SPARKS" to sparks)),
    )

    private fun TestScope.setup(
        vararg juniper: Pair<String, Any?>,
        household: Map<String, Any?> = emptyMap(),
        server: FakeServer = FakeServer().apply { answer = { receipt() } },
    ) = Setup(
        this,
        FakeDocuments().apply {
            put(HOME, *household.toList().toTypedArray())
            put("$HOME/heroes/hero_1", "id" to "hero_1", "name" to "Juniper", "activePetId" to 2L, *juniper)
            put("$HOME/heroes/hero_2", "id" to "hero_2", "name" to "Otis", "gameDifficulty" to "hard")
            for (kid in listOf("hero_1", "hero_2")) put("$HOME/wallets/$kid", "balances" to mapOf("HABIT_TOKENS" to 85L))
            put("$HOME/ledger_config/household", "timeZone" to "America/New_York")
        },
        server,
        FakeDevice().apply { kidId = "hero_1" },
    )

    private fun Setup.hero(id: String = "hero_1") = documents.saved.value.getValue("$HOME/heroes/$id")
    private val Setup.brushing get() = services.kid.brushing
    private fun win(brush: Brush = Brush.Morning, seconds: Int = 120, mate: String? = null) =
        BrushingWin(villain, brush, seconds, isGolden = false, mateId = mate)

    @Test
    fun `the setup follows the parent panel`() = runTest {
        val today = webDate(START)
        val setup = setup(
            household = mapOf(
                "parentSettings" to mapOf(
                    "arBattleDuration" to 60L, "battleVideoEnabled" to false, "motionSensitivity" to "high",
                    "hygieneReminderDates" to mapOf("hero_1" to mapOf("floss" to today, "mouthwash" to today)),
                ),
                SNAPSHOT to mapOf(
                    "hygieneReminders" to mapOf("hero_1" to mapOf("mouthwashAckDate" to today)),
                    "parentCustomBosses" to listOf(
                        mapOf("id" to "ai_boss_1", "name" to "The Crumb Goblin", "targetChildProfile" to "hero_1", "battleDurationSec" to 90L, "image" to "https://example.com/goblin.png"),
                        mapOf("id" to "ai_boss_3", "name" to "No Picture"),
                        mapOf("id" to "ai_boss_4", "name" to "Bad Picture", "image" to "javascript:alert(1)"),
                        mapOf("id" to "ai_boss_2", "name" to "Not for Juniper", "targetChildProfile" to "hero_2"),
                    ),
                ),
            ),
        )
        val now = setup.brushing.setup.first()
        assertEquals(BrushingKid("hero_1", "Juniper", LearningLevel.Medium), now.kid)
        assertEquals(listOf(BrushingKid("hero_2", "Otis", LearningLevel.Hard)), now.others)
        assertEquals(60, now.seconds)
        assertEquals("high", now.sensitivity)
        assertFalse(now.songs.showVideo)
        assertEquals(WebData.load("bosses").jsonArray.size + 3, now.villains.size)
        val own = now.villains.first { it.id == "ai_boss_1" }
        assertEquals(listOf(own), now.villains.filter { it.picture != null })
        assertEquals("https://example.com/goblin.png", own.picture)
        assertEquals("Crumb Goblin" to 90, own.name to own.seconds)
        assertTrue(own.isOwn)
        assertEquals(listOf(true, true, true), listOf(now.floss, now.rinse, now.hasRinsed))

        setup.brushing.flossed()
        runCurrent()
        assertFalse(setup.brushing.setup.first().floss)
    }

    @Test
    fun `the weapon in use hits harder and pays nothing extra`() = runTest {
        suspend fun hits(weapon: String?, vararg household: Pair<String, Any?>) =
            setup("equippedWeapon" to weapon, household = mapOf(*household)).brushing.setup.first().hitBonus

        assertEquals(0, hits(null))
        assertEquals(0, hits("not_in_the_shop"))
        assertEquals(20, hits("seed26_weapons_brick_saber"))
        assertEquals(20, hits("Brick Saber"))
        // A bubble shield makes the shield longer, not the hits harder.
        assertEquals(0, hits("minty_frost_brush"))
        // The parent changed it, or made the weapon.
        assertEquals(35, hits("seed26_weapons_brick_saber", "digitalGear" to listOf(mapOf("id" to "seed26_weapons_brick_saber", "statBonusPercent" to 35L))))
        val made = mapOf("id" to "custom_1", "name" to "Foam Fan", "statBonusType" to "damage_boost", "statBonusPercent" to 900L)
        assertEquals(100, hits("custom_1", "parentCustomWeapons" to listOf(made)))

        val plain = setup().apply { brushing.won(win()) }
        val armed = setup("equippedWeapon" to "seed26_weapons_brick_saber").apply { brushing.won(win()) }
        fun Setup.asked() = server.calls.mapNotNull { it.args["observedTokens"] }.also { assertEquals(1, it.size) }
        assertEquals(plain.asked(), armed.asked())
    }

    @Test
    fun `the weapon in use has a picture for the battle`() = runTest {
        suspend fun held(weapon: String?, vararg household: Pair<String, Any?>) =
            setup("equippedWeapon" to weapon, household = mapOf(*household)).brushing.setup.first().weapon

        assertNull(held(null))
        assertNull("they hold toothbrushes anyway", held("laser_toothbrush"))
        assertNull(held("not_in_the_shop"))
        assertTrue(held("seed26_weapons_brick_saber")!!.startsWith("https://"))
        val made = mapOf("id" to "custom_1", "name" to "Foam Fan", "image" to "https://example.com/fan.webp")
        assertEquals("https://example.com/fan.webp", held("custom_1", "parentCustomWeapons" to listOf(made)))
        val setup = setup("equippedWeapon" to "custom_1", household = mapOf("parentCustomWeapons" to listOf(made)))
        assertEquals("Foam Fan", setup.brushing.setup.first().weaponName)
    }

    @Test
    fun `every villain comes once before one comes back`() {
        val all = listOf("a", "b", "c", "d")
        val random = Random(7)
        var bag = emptyList<String>()
        var last: String? = null
        val met = List(40) {
            val (next, rest) = nextInBag(all, bag, last, random)
            assertNotEquals(last, next)
            bag = rest
            last = next
            next
        }
        met.chunked(4).forEach { assertEquals(all, it.sorted()) }
        assertEquals("a", nextInBag(listOf("a"), listOf("gone"), "a", random).first)
        assertEquals("b" to listOf("a"), nextInBag(all, listOf("a", "b"), "a", random))
    }

    @Test
    fun `the drawn villains keep their picture and a parent's own always gets the same`() {
        assertEquals(0, villainIndex("sugar_boss"))
        assertEquals(villainIndex("ai_boss_1"), villainIndex("ai_boss_1"))
        assertTrue(villainIndex("ai_boss_1") in 0..13)
    }

    @Test
    fun `the quest or the time of day says which brush it is`() = runTest {
        val brushing = setup().brushing
        assertEquals(Brush.Morning, brushing.brushFor("brush_teeth_am"))
        assertEquals(Brush.Bedtime, brushing.brushFor("brush_teeth_pm"))
        assertEquals(Brush.Bedtime, brushing.brushFor(null, isBedtime = true))
    }

    @Test
    fun `a win is sent for the brush and pays what the server says`() = runTest {
        val setup = setup("brushStreakData" to mapOf("count" to 2L, "lastDate" to here.minusDays(1).toString()))
        val reward = setup.brushing.won(win()).single()
        runCurrent()
        val sent = setup.server.last("recordActivity").args
        assertEquals("toothbrush_battle", sent["activityType"])
        assertEquals("morning_brush", sent["taskId"])
        assertEquals("sugar_bandit", sent["activityId"])
        assertEquals("sugar_bandit", sent["metadata"].asFields()!!["bossId"])
        assertTrue((sent["observedTokens"] as Number).toInt() > 50)
        assertEquals(BrushingReward.Pay.Paid, reward.pay)
        assertEquals(listOf(65L, 75L, 15L, 15L), listOf(reward.coins, reward.xp, reward.sparks, reward.goldPoints))
        assertEquals(3, reward.daysInARow)
        assertEquals(25L, reward.streakCoins)
        assertEquals(7 to 60L, reward.nextStreak)
        assertTrue(reward.isNewTrophy)

        val hero = setup.hero()
        val streak = hero["brushStreakData"].asFields()!!
        assertEquals(listOf(3L, here.toString(), here.toString()), listOf(streak["count"], streak["lastDate"], streak["morningDate"]))
        assertEquals(webDate(START), hero["lastBrushedMorning"])
        assertEquals(100L, hero["petSanctuary"].asFields()!!["petNeedsMap"].asFields()!!["2"].asFields()!!["hygiene"])
        assertEquals(1L, hero["cleanseAlbum"].asFields()!!["sugar_bandit"].asFields()!!["cleansedCount"])
        assertEquals("sugar_bandit", (hero["dentalBattleHistory"] as List<*>).single().asFields()!!["bossId"])
    }

    @Test
    fun `hero gear asks for more XP, and the same coins`() = runTest {
        suspend fun asked(worn: String?) = setup("equippedPetGear" to worn, "equippedPetGearMap" to mapOf("2" to emptyMap<String, Any?>())).let {
            it.brushing.won(win())
            runCurrent()
            val sent = it.server.last("recordActivity").args
            (sent["observedTokens"] as Number).toLong() to (sent["observedXp"] as Number).toLong()
        }
        val (coins, xp) = asked(null)
        val (sameCoins, more) = asked("Butterfly Wings")
        assertEquals(coins, sameCoins)
        // 8 percent of the villain's 75 is 6, and the kid's streak and brush raise it a little.
        assertTrue("$xp to $more", more - xp in 6..9)
        assertEquals("an old one gives nothing", coins to xp, asked("Wizard Hat"))
    }

    @Test
    fun `a brush that was paid already keeps the streak and pays nothing`() = runTest {
        val setup = setup(
            "brushStreakData" to mapOf("count" to 4L, "lastDate" to here.toString()), "streak" to 9L,
            server = FakeServer().apply { answer = { mapOf("alreadyDone" to true, "alreadyPaidToday" to true) } },
        )
        val reward = setup.brushing.won(win()).single()
        runCurrent()
        assertEquals(BrushingReward.Pay.AlreadyPaid, reward.pay)
        assertEquals(listOf(0L, 0L, 0L), listOf(reward.coins, reward.goldPoints, reward.streakCoins))
        assertNull(reward.daysInARow)
        assertEquals(9L, setup.hero()["streak"])
        assertEquals(4L, setup.hero()["brushStreakData"].asFields()!!["count"])
    }

    @Test
    fun `the second brush of a day is paid but makes no second streak day`() = runTest {
        val setup = setup("brushStreakData" to mapOf("count" to 3L, "lastDate" to here.toString()), "streak" to 7L)
        setup.brushing.won(win()).single()
        runCurrent()
        assertEquals(7L, setup.hero()["streak"])
        assertEquals(3L, setup.hero()["brushStreakData"].asFields()!!["count"])
    }

    @Test
    fun `a brush on a new day adds one to the streak, missed days or not`() = runTest {
        val setup = setup("brushStreakData" to mapOf("count" to 3L, "lastDate" to here.minusDays(4).toString()), "streak" to 7L)
        setup.brushing.won(win()).single()
        runCurrent()
        assertEquals(8L, setup.hero()["streak"])
    }

    @Test
    fun `without a connection the win waits, and counts once`() = runTest {
        val setup = setup(server = FakeServer().apply { answer = { throw refusal(Code.UNAVAILABLE, "UNAVAILABLE") } })
        assertEquals(BrushingReward.Pay.Waiting, setup.brushing.won(win()).single().pay)
        runCurrent()
        assertEquals(BrushingReward.Pay.AlreadyPaid, setup.brushing.won(win()).single().pay)
        runCurrent()
        assertEquals(1L, setup.hero()["streak"])
        assertFalse(setup.brushing.isGolden(Brush.Morning))
    }

    @Test
    fun `both kids win when they brush together`() = runTest {
        val setup = setup()
        val rewards = setup.brushing.won(win(mate = "hero_2"))
        runCurrent()
        assertEquals(listOf("Juniper", "Otis"), rewards.map { it.kidName })
        assertEquals(setOf("hero_1", "hero_2"), setup.server.calls.filter { it.action == "recordActivity" }.mapTo(mutableSetOf()) { it.args["heroId"] })
        for (kid in listOf("hero_1", "hero_2")) assertEquals(1L, setup.hero(kid)["brushStreak"])
        assertNull(setup.hero("hero_2")["bossRotationQueue"])
    }

    @Test
    fun `the week's challenge needs a minute of brushing`() = runTest {
        val short = setup()
        short.brushing.won(win(seconds = 45))
        runCurrent()
        assertNull(short.hero()["weeklyChallenges"])
        val long = setup()
        long.brushing.won(win())
        runCurrent()
        assertEquals(true, long.hero()["weeklyChallenges"].asFields()!!.values.single().asFields()!!["completed"])
    }

    @Test
    fun `the bedtime brush makes the pet shine for a day`() = runTest {
        val setup = setup()
        setup.brushing.won(win(Brush.Bedtime))
        runCurrent()
        val friend = setup.hero()["petSanctuary"].asFields()!!["petBondMap"].asFields()!!["2"].asFields()!!
        assertEquals(START.plusSeconds(86_400).toEpochMilli(), friend["pearlyGleamUntil"])
        assertEquals("bedtime_brush", setup.server.last("recordActivity").args["taskId"])
    }
}

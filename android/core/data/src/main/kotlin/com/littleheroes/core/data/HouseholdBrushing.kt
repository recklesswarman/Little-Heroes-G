package com.littleheroes.core.data

import com.littleheroes.core.contract.BattleTunes
import com.littleheroes.core.contract.BrushingRules
import com.littleheroes.core.contract.LedgerIds
import com.littleheroes.core.contract.WebData
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNot
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.withTimeoutOrNull
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.UUID
import kotlin.math.ceil
import kotlin.math.roundToLong
import kotlin.random.Random

/*
 * Port of src/state/workflows/battleWorkflow.js. The server decides what a battle pays. What is
 * written to the kid's profile here is what the web keeps there: streak, trophies, badges, history.
 */

/** Bonus coins on the day a streak first reaches each length (BRUSH_STREAK_BONUSES). */
private val streakBonuses = sortedMapOf(3L to 25L, 7L to 60L, 14L to 125L, 30L to 300L)

private val builtIn: List<Fields> by lazy { list("bosses") }
private val drawn: List<Fields> by lazy { (fromJson(WebData.load("battle")).asFields()?.get("VILLAINS") as List<*>).mapNotNull { it.asFields() } }
private val badgeNames: Map<String, String> by lazy { list("dental_badges").associate { it.text("id").orEmpty() to (it.text("title") ?: it.text("name").orEmpty()) } }
private val shopGear: List<Fields> by lazy { list("rewards") }

private fun list(name: String) = (fromJson(WebData.load(name)) as List<*>).mapNotNull { it.asFields() }

/** What a pet wears until a kid changes it, as on the web. */
private val firstClothes = mapOf("masks" to "crown_golden_horn", "capes" to "cape_classic", "armor" to "collar_titan", "boots" to "boots_speed_neon")

private const val LASER = "laser_toothbrush"
private const val SUGAR_BOSS = "sugar_boss"
private const val CREST = "rookie_hero_crest"
private const val FIRST_WEAPON = "laser_toothbrush"
private const val HISTORY = 100
private const val USUAL_POINTS = 15L

/** getVillainIndex in src/views/BattleView.js. A parent's own villain always gets the same picture. */
internal fun villainIndex(id: String): Int {
    val own = drawn.indexOfFirst { it.text("id") == id }
    if (own >= 0) return own
    if (id == SUGAR_BOSS) return 0
    return id.codePoints().toArray().fold(0) { sum, code -> (sum * 31 + Character.toChars(code)[0].code) % 9973 } % drawn.size
}

private fun Fields.toVillain(): BrushingVillain? {
    val id = text("id") ?: return null
    val index = villainIndex(id)
    val isDrawn = drawn[index].text("id") == id
    val name = if (isDrawn) drawn[index].text("name") else text("name")?.replace(Regex("^The\\s+", RegexOption.IGNORE_CASE), "")
    return BrushingVillain(
        id, name ?: "villain", index, isOwn = !isDrawn, seconds = number("battleDurationSec")?.takeIf { it > 0 }?.coerceAtMost(600)?.toInt(),
        picture = if (isDrawn) null else picture("image"),
        looks = if (isDrawn) emptyList() else looks(),
    )
}

/** All four or none. */
private fun Fields.looks(): List<String> =
    (this["looks"] as? List<*>).orEmpty().mapNotNull { mapOf("look" to it).picture("look") }.takeIf { it.size == VILLAIN_LOOKS }.orEmpty()

internal fun villainsFor(household: Fields, kidId: String): List<BrushingVillain> {
    val own = (household["parentCustomBosses"] as? List<*>).orEmpty().mapNotNull { it.asFields() }
    return (builtIn + own).filter { it.text("targetChildProfile") in setOf(null, "all", kidId) }.mapNotNull { it.toVillain() }.distinctBy { it.id }
}

/** drawNextHygieneBossId in src/state/store.js: a shuffled bag, and never the same villain twice in a row. */
internal fun nextInBag(villains: List<String>, saved: List<String>, last: String?, random: Random): Pair<String, List<String>> {
    fun freshBag() = villains.shuffled(random).let { if (it.size > 1 && it[0] == last) listOf(it[1], it[0]) + it.drop(2) else it }
    var bag = saved.filter { it in villains }.distinct().ifEmpty { freshBag() }
    if (bag.first() == last) {
        val other = bag.indexOfFirst { it != last }
        bag = if (other > 0) listOf(bag[other]) + bag.toMutableList().apply { this[other] = bag[0] }.drop(1) else freshBag()
    }
    return bag.first() to bag.drop(1)
}

internal class HouseholdBrushing(
    private val home: KidHome,
    private val activities: HouseholdActivities,
    private val quests: HouseholdQuests,
    private val random: Random = Random.Default,
) : BrushingRepository {
    private val household: Flow<Fields> = home.forPlayer { path, _ ->
        home.documents.watchHousehold(path, "parentSettings", "parentCustomBosses", "digitalGear", "parentCustomWeapons", "hygieneReminders")
            .filterNot { it.value == null && it.fromCache }.map { it.value.orEmpty() }
    }

    override val setup: Flow<BrushingSetup> = combine(home.hero, household, home.kids, owned(null)) { hero, household, kids, owned ->
        val kid = hero.text("id").orEmpty()
        val settings = household["parentSettings"].asFields().orEmpty()
        BrushingSetup(
            kid = BrushingKid(kid, hero.text("name") ?: "Hero", Doc(kid, hero).level()),
            others = kids.filter { it.id != kid }.map { other ->
                BrushingKid(other.id, other.name, Doc(other.id, home.kid(other.id)?.fields.orEmpty()).level())
            },
            villains = villainsFor(household, kid),
            seconds = settings.number("arBattleDuration")?.takeIf { it in 30..600 }?.toInt() ?: 120,
            songs = settings.toSongSettings(),
            sensitivity = settings.text("motionSensitivity") ?: "medium",
            shieldBonus = shieldBonus(hero, owned, household),
            hitBonus = hitBonus(hero, household),
            weapon = weaponPicture(hero, household),
            weaponName = weaponPicture(hero, household)?.let { weaponOf(hero, household).run { text("title") ?: text("name") } },
            tune = hero["equippedGear"].asFields()?.text("music")?.takeIf { it in BattleTunes.rounds },
            floss = household.asks(kid, "floss") && !household.did(kid, "floss"),
            rinse = household.asks(kid, "mouthwash"),
            hasRinsed = household.did(kid, "mouthwash"),
        )
    }.distinctUntilChanged()

    /** What a kid has from the shop, or the kid who is playing. */
    private fun owned(kidId: String?): Flow<Set<String>> = home.forPlayer { path, playing ->
        val kid = kidId ?: playing
        combine(home.documents.watchAll("$path/inventory", "ownerId" to kid), home.documents.watchHousehold(path, CRATES)) { seen, household ->
            seen.value.unwrapped(kid, household.value?.get(CRATES)).filter { (it.fields.number("qty") ?: 0) > 0 }.mapNotNullTo(mutableSetOf()) { it.fields.text("itemId") }
        }
    }

    private fun Fields.asks(kid: String, what: String): Boolean {
        val chosen = this["parentSettings"].asFields()?.get("hygieneReminderDates").asFields()?.get(kid).asFields()
        val day = if (chosen != null && what in chosen) chosen.text(what) else reminders(kid)?.text("${what}Date")
        return day == webDate(home.now())
    }

    private fun Fields.did(kid: String, what: String) = reminders(kid)?.text("${what}AckDate") == webDate(home.now())
    private fun Fields.reminders(kid: String) = this["hygieneReminders"].asFields()?.get(kid).asFields()

    override fun flossed() = did("floss")
    override fun rinsed() = did("mouthwash")

    private fun did(what: String) {
        home.update("", mapOf("$SNAPSHOT.hygieneReminders.${home.playingKid().id}.${what}AckDate" to webDate(home.now())))
    }

    override fun brushFor(questId: String?, isBedtime: Boolean): Brush {
        val chore = questId?.let(LedgerIds::canonicalTaskId)
        val hour = home.now().atZone(ZoneId.systemDefault()).hour
        return Brush.entries.find { it.chore == chore } ?: if (isBedtime || hour >= EVENING || hour < MORNING) Brush.Bedtime else Brush.Morning
    }

    override suspend fun isGolden(brush: Brush): Boolean = BrushingRules.isGolden(today(), brush.chore) && isOpen(brush)

    private suspend fun today(): LocalDate = home.now().atZone(home.clock.first().zone).toLocalDate()

    private suspend fun isOpen(brush: Brush) = quests.stateOf(brush.chore).first() in setOf(QuestState.ToDo, QuestState.TryAgain)

    override suspend fun nextVillain(): BrushingVillain {
        val hero = home.hero.first()
        val villains = villainsFor(household.first(), hero.text("id").orEmpty())
        val saved = (hero["bossRotationQueue"] as? List<*>).orEmpty().filterIsInstance<String>()
        val (next, bag) = nextInBag(villains.map { it.id }, saved, hero.text("lastBossId"), random)
        home.updateHero(mapOf("bossRotationQueue" to bag, "lastBossId" to next))
        return villains.first { it.id == next }
    }

    override suspend fun won(win: BrushingWin): List<BrushingReward> {
        home.hero.first() // Until the family has loaded nobody is playing.
        val kids = listOfNotNull(home.playingKid(), win.mateId?.let(home::kid)).distinctBy { it.id }
        // Not tied to the screen: a kid who closes the tablet has still won.
        return kids.map { kid -> home.scope.async { won(win, kid) } }.map { it.await() }
    }

    private suspend fun won(win: BrushingWin, kid: Doc): BrushingReward {
        val household = household.first()
        val boss = (villainFields(household, win.villain.id) ?: builtIn.first())
        val battle = Battle(win, kid, boss, household, withTimeoutOrNull(CACHE_MS) { owned(kid.id).first() }.orEmpty())
        // Another kid's quests aren't loaded here, but their profile says when they brushed.
        val before = when {
            kid.id == home.playingKid().id -> quests.stateOf(win.brush.chore).first()
            battle.hasBrushed -> QuestState.Done
            else -> QuestState.ToDo
        }
        val recorded = try {
            activities.record(battle.activity, kid, battle.forServer, battle.forReports)
        } catch (_: HeroException) {
            null
        }
        val pay = when {
            recorded == null -> if (before == QuestState.Waiting) BrushingReward.Pay.WaitsForParent else BrushingReward.Pay.Failed
            recorded is Recorded.Saved -> if (recorded.alreadyPaid) BrushingReward.Pay.AlreadyPaid else BrushingReward.Pay.Paid
            before == QuestState.ToDo || before == QuestState.TryAgain -> BrushingReward.Pay.Waiting
            else -> BrushingReward.Pay.AlreadyPaid
        }
        val saved = recorded as? Recorded.Saved ?: Recorded.Saved()
        val counts = pay == BrushingReward.Pay.Paid || pay == BrushingReward.Pay.Waiting
        val badges = battle.newBadges()
        home.updateHero(battle.profile(saved, counts, badges), kidId = kid.id)
        return BrushingReward(
            kidName = kid.fields.text("name") ?: "Hero",
            pay = pay,
            coins = saved.coins - saved.levelCoins, xp = saved.xp, sparks = saved.sparks,
            goldPoints = if (counts) points(win.villain.id) else 0,
            goldenCoins = if (counts && battle.isGolden) BrushingRules.goldenCoins else 0,
            newLevel = saved.newLevel, levelCoins = saved.levelCoins,
            daysInARow = battle.days.toInt().takeIf { counts },
            streakCoins = if (counts) battle.streakCoins else 0,
            nextStreak = streakBonuses.entries.find { it.key > battle.days }?.let { it.key.toInt() to it.value },
            trophy = drawn[win.villain.index].text("trophy").orEmpty(),
            isNewTrophy = battle.trophy !in battle.trophies,
            badges = badges.map { badgeNames[it] ?: it },
        )
    }

    /** What the server asks a parent for. */
    private suspend fun points(villain: String): Long {
        val rules = "households/${home.account.ready().householdCode}/reward_rules/$TOOTHBRUSH_BATTLE"
        return try {
            heroErrors { home.documents.get("$rules:${LedgerIds.sanitizeIdSegment(villain)}") ?: home.documents.get(rules) }?.number("points")
        } catch (_: HeroException) {
            null
        } ?: USUAL_POINTS
    }

    private fun villainFields(household: Fields, id: String): Fields? =
        ((household["parentCustomBosses"] as? List<*>).orEmpty().mapNotNull { it.asFields() } + builtIn).find { it.text("id") == id }

    /** One kid's side of a battle that was won. */
    private inner class Battle(private val win: BrushingWin, kid: Doc, private val boss: Fields, household: Fields, owned: Set<String>) {
        private val hero = kid.fields
        private val now = home.now()
        private val here = now.atZone(ZoneId.systemDefault())
        private val day = here.toLocalDate()
        private val petId = hero.text("activePetId") ?: FIRST_PET
        private val name = boss.text("name").orEmpty()
        private val isMorning = win.brush == Brush.Morning
        val trophy = boss.text("trophyRelicId") ?: "trophy_sugar_bandit"
        val trophies = (listOf(CREST) + hero.names("unlockedTrophyIds")).distinct()

        private val streak = hero["brushStreakData"].asFields().orEmpty()
        private val isNewDay = streak.text("lastDate") != day.toString()
        val days: Long = run {
            val before = (streak.number("count") ?: hero.number("brushStreak") ?: 0).coerceAtLeast(1)
            when (streak.text("lastDate")) {
                day.toString() -> before
                day.minusDays(1).toString() -> before + 1
                else -> 1
            }
        }
        val streakCoins = if (isNewDay) streakBonuses[days] ?: 0 else 0

        private val week = BrushingRules.weeklyChallenge(now.atZone(ZoneOffset.UTC).toLocalDate())
        private val weeks = hero["weeklyChallenges"].asFields().orEmpty()
        private val winsWeek = win.seconds >= 60 && weeks[week.week].asFields()?.get("completed") != true
        val isGolden = win.isGolden

        // The server turns what the app worked out into a bonus on its own amount, up to its limit.
        private val times = (if (LASER in owned || LASER in hero.wears()) 1.3 else 1.0) * (1 + minOf(0.5, (days - 1) * 0.1))
        private val clothes = petBonus(hero, petId, household)
        private fun asked(base: Long, percent: Long) = ((base + ceil(base * percent / 100.0)) * times).roundToLong()
        private val coins = asked(boss.number("rewardCoins") ?: 50, clothes["damage_boost"] ?: 0) + streakCoins +
            (if (winsWeek) week.coins else 0) + (if (isGolden) BrushingRules.goldenCoins else 0)
        private val xp = asked(boss.number("rewardXP") ?: 75, (clothes["xp_boost"] ?: 0) + heroGearXp(hero, household)) + if (winsWeek) week.xp else 0

        val activity = Activity(
            TOOTHBRUSH_BATTLE, win.villain.id, if (isMorning) "Morning Toothbrush Battle" else "Evening Toothbrush Battle",
            cycleId = "${day}_${if (isMorning) "am" else "pm"}", taskId = win.brush.chore,
        )

        val forServer: Fields = mapOf(
            "petId" to petId,
            "observedTokens" to coins,
            "observedXp" to xp,
            "metadata" to mapOf(
                "bossId" to win.villain.id, "durationSec" to win.seconds, "avgCadence" to CADENCE,
                "combatStats" to mapOf(
                    "goldenVillain" to isGolden, "spritesSpawned" to win.stars, "shellShatteredBeforeRecharge" to win.brokeArmor,
                    "mintyShieldFullBattleUptime" to hasShields, "victoryBurstOnPhaseShift" to win.quickBlast, "flawlessZones" to win.cleanQuarters,
                ),
            ),
        )
        private val hasShields get() = win.shields >= 3

        /** The web's names for the two brushes in its reports. */
        val forReports: Fields = mapOf(
            "taskId" to if (isMorning) "morning_brush" else "brush_teeth_pm",
            "taskTitle" to "Toothbrush AR Battle: Defeated $name",
            "zone" to "Hygiene AR Battle", "category" to "hygiene",
            "durationMinutes" to (win.seconds / 60.0).roundToLong(), "durationSec" to win.seconds.toLong(), "avgCadence" to CADENCE,
            "bossId" to win.villain.id, "petId" to petId,
        )

        private val webDay = webDate(now)
        private val habits = hero["dentalHabits"].asFields().orEmpty()
        val hasBrushed = hero.text(if (isMorning) "lastBrushedMorning" else "lastBrushedEvening") == webDay
        private val otherBrush = hero.text(if (isMorning) "lastBrushedEvening" else "lastBrushedMorning")

        fun newBadges(): List<String> = buildList {
            if (win.seconds >= 90) add("enamel_guardian")
            if (win.villain.id == "plaque_kraken") add("plaque_buster")
            if (CADENCE >= 80) add("diamond_grin")
            if (otherBrush == webDay) add("twice_a_day")
            if (win.stars > 0) add("plaque_whisperer")
            if (win.brokeArmor) add("shell_shatter")
            if (hasShields) add("minty_master")
            if (win.quickBlast) add("perfect_synergy")
        } - hero.names("dentalBadges").ifEmpty { listOf("enamel_guardian") }.toSet()

        /** What the web keeps on the profile. [counts]: this brush wasn't paid before today. */
        fun profile(paid: Recorded.Saved, counts: Boolean, badges: List<String>): Fields = buildMap {
            if (counts) {
                val brushed = if (isMorning) "morningDate" else "eveningDate"
                put("brushStreakData", mapOf("morningDate" to null, "eveningDate" to null) + streak + mapOf("count" to days, "lastDate" to day.toString(), brushed to day.toString()))
                put("brushStreak", days)
                // A second brush on the same day does not make the streak longer.
                if (isNewDay) put("streak", (hero.number("streak") ?: 0) + 1)
                if (winsWeek) {
                    val done = mapOf("challengeId" to week.id, "progress" to week.target, "target" to week.target, "completed" to true, "completedAt" to now.toString(), "claimedAt" to now.toString())
                    put("weeklyChallenges", weeks + (week.week to done))
                }
            }
            put(if (isMorning) "lastBrushedMorning" else "lastBrushedEvening", webDay)
            put("dentalHabits", habits + ((if (isMorning) "morningBrushDate" else "bedtimeBrushDate") to webDay))
            put("dentalBadges", (listOf("enamel_guardian") + hero.names("dentalBadges") + badges).distinct())
            put("dentalBattleHistory", (listOf(record(paid, badges)) + (hero["dentalBattleHistory"] as? List<*>).orEmpty()).take(HISTORY))
            put("cleanseAlbum", album())
            put("colosseumBossesDefeated", (hero.names("colosseumBossesDefeated") + win.villain.id).distinct())
            put("unlockedTrophyIds", (trophies + trophy + listOfNotNull("trophy_flawless_zones".takeIf { win.cleanQuarters >= 1 }, "trophy_flawless_sweep".takeIf { win.cleanQuarters >= 4 })).distinct())
            put("flawlessZonesBest", maxOf(hero.number("flawlessZonesBest") ?: 0, win.cleanQuarters.toLong()))
            recent()?.let { put("recentlyUnlocked", it) }
            pet(this, counts)
        }

        private fun record(paid: Recorded.Saved, badges: List<String>): Fields = mapOf(
            "id" to "dental_${UUID.randomUUID().toString().take(8)}",
            "bossId" to win.villain.id, "bossName" to name, "bossAvatar" to boss.text("avatar"),
            "durationSec" to win.seconds.toLong(), "avgCadence" to CADENCE, "quadrantsCleaned" to 4L,
            "sparksAwarded" to paid.sparks, "coinsAwarded" to paid.coins, "xpAwarded" to paid.xp,
            "speedScrubMultiplier" to 1L, "speedScrubMs" to null, "newlyAwardedBadges" to badges,
            "timestamp" to now.toEpochMilli(), "dateIso" to now.toString(),
            "dateString" to DateTimeFormatter.ofPattern("M/d/yyyy", Locale.US).format(here),
            "timeString" to DateTimeFormatter.ofPattern("hh:mm a", Locale.US).format(here),
        )

        private fun album(): Fields {
            val all = hero["cleanseAlbum"].asFields().orEmpty()
            val before = all[win.villain.id].asFields().orEmpty()
            val page = mapOf("bestSpeedScrubMs" to null, "bestSpeedScrubMultiplier" to 1L) + before + mapOf(
                "cleansedCount" to (before.number("cleansedCount") ?: 0) + 1,
                "bestCadence" to maxOf(before.number("bestCadence") ?: 0, CADENCE),
                "flawlessCount" to (before.number("flawlessCount") ?: 0) + if (win.cleanQuarters >= 4) 1 else 0,
                "lastCleansedAt" to now.toString(),
            )
            return all + (win.villain.id to page)
        }

        /** What Hero HQ and the shop show as new. */
        private fun recent(): List<Any?>? {
            val before = (hero["recentlyUnlocked"] as? List<*>).orEmpty()
            if (before.any { it == trophy || it.asFields()?.text("id") == trophy }) return null
            val title = drawn[win.villain.index].text("trophy") ?: "$name Trophy"
            val picture = "/assets/rewards/$trophy.svg"
            return (
                listOf(mapOf("id" to trophy, "title" to title, "name" to title, "type" to "Trophy", "category" to "Trophies", "image" to picture, "assetUrl" to picture)) +
                    before
                ).take(HISTORY)
        }

        /** The pet is all clean and happier, and shines for a day after the bedtime brush. */
        private fun pet(changes: MutableMap<String, Any?>, counts: Boolean) {
            val before = needsAt(hero["petSanctuary"].asFields(), petId, now)
            val pet = before.copy(clean = 100, happy = minOf(100, before.happy + 20))
            var sanctuary = withNeeds(hero["petSanctuary"], petId, pet, now)
            if (counts && !isMorning) sanctuary = withFriendship(sanctuary, petId, 35, sparklesUntil = now.plusSeconds(86_400).toEpochMilli())
            changes["petSanctuary"] = sanctuary
            changes["petStatsMap"] = hero["petStatsMap"].asFields().orEmpty().let { all -> all + (petId to all[petId].asFields().orEmpty() + pet.toFields()) }
        }
    }

    private companion object {
        /** The web counts from 5 PM to 5 AM as the bedtime brush. */
        const val EVENING = 17
        const val MORNING = 5

        /** What the web saves when nothing measured how fast a kid brushed. */
        const val CADENCE = 85L
        const val CACHE_MS = 3_000L
    }
}

private fun Fields.names(key: String) = (this[key] as? List<*>).orEmpty().filterIsInstance<String>()

private fun Fields.wears(): Set<Any?> = when (val gear = this["equippedGear"]) {
    is List<*> -> gear.toSet()
    else -> gear.asFields().orEmpty().values.toSet()
}

private fun shieldBonus(hero: Fields, owned: Set<String>, household: Fields): Int {
    val worn = hero.wears() + hero.text("equippedWeapon")
    return ((household["digitalGear"] as? List<*>).orEmpty().mapNotNull { it.asFields() } + shopGear)
        .filter { (it.number("shieldDurationBonusSec") ?: 0) > 0 }.distinctBy { it.text("id") }
        .filter { it.text("id") in owned || it.text("id") in worn }
        .sumOf { it.number("shieldDurationBonusSec") ?: 0 }.coerceIn(0, 60).toInt()
}

/** getActiveCombatWeapon in src/views/BattleView.js. The profile has the weapon's id, or its title from older versions. */
private fun hitBonus(hero: Fields, household: Fields): Int {
    val both = weaponOf(hero, household)
    if (both.text("statBonusType") != "damage_boost") return 0
    return (both.number("statBonusPercent") ?: 0).coerceIn(0, 100).toInt()
}

private fun weaponPicture(hero: Fields, household: Fields): String? {
    if (hero.text("equippedWeapon") in setOf(null, FIRST_WEAPON)) return null
    val both = weaponOf(hero, household)
    return both.picture("assetUrl") ?: both.picture("image")
}

/** The equipped weapon, with what a parent changed. Empty when there is none. */
private fun weaponOf(hero: Fields, household: Fields): Fields {
    val weapon = hero.text("equippedWeapon") ?: return emptyMap()
    fun List<Fields>.mine() = find { it.text("id") == weapon } ?: find { weapon in setOf(it.text("title"), it.text("name")) }
    val changed = listOf("digitalGear", "parentCustomWeapons").flatMap { (household[it] as? List<*>).orEmpty() }.mapNotNull { it.asFields() }.mine()
    val known = shopGear.mine() ?: shopGear.find { it.text("id") == changed?.text("id") }
    return known.orEmpty() + changed.orEmpty().filterValues { it != null }
}

/** getHeroGearXp in src/state/store.js: the XP percent of what the hero wears. The profile has its title, as the web saves it. */
internal fun heroGearXp(hero: Fields, household: Fields): Int {
    val worn = hero.text("equippedPetGear") ?: return 0
    val known = shopGear.find { worn == it.text("id") || worn == it.text("title") }
    val made = byId(household["digitalGear"])
    // A parent can change the percent, and make gear of their own.
    val gear = known?.let { it + made[it.text("id")].orEmpty().filterValues { value -> value != null } }
        ?: made.values.find { worn == it.text("id") || worn == it.text("title") } ?: return 0
    return xpOf(gear)
}

internal fun xpOf(gear: Fields): Int = if (gear.text("statBonusType") == "hero_xp") (gear.number("statBonusPercent") ?: 0).coerceIn(0, 100).toInt() else 0

/** calculateActiveGearBuffs in src/data/petGearStudioData.js: percent by kind. */
private fun petBonus(hero: Fields, petId: String, household: Fields): Map<String, Long> {
    val worn = hero["equippedPetGearMap"].asFields()?.get(petId).asFields() ?: firstClothes
    val changed = byId(household["digitalGear"])
    return GearPart.entries.mapNotNull { part ->
        val id = worn.text(part.slot) ?: return@mapNotNull null
        petClothes.find { it.first == part && it.second.text("id") == id }?.second ?: changed[id]
    }.groupBy({ it.text("statBonusType").orEmpty() }, { it.number("statBonusPercent") ?: 0 }).mapValues { it.value.sum() }
}

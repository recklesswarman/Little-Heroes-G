package com.littleheroes.core.data

import com.littleheroes.core.contract.KidWords
import com.littleheroes.core.contract.LedgerIds
import com.littleheroes.core.contract.PictureBooks
import com.littleheroes.core.contract.RexRules
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import java.io.IOException
import java.time.Instant
import java.time.LocalTime

/**
 * Follows `talkToRexAGY` in src/services/heroAgentService.js, with the same three helpers in the same order. The
 * checks come first: a message about a topic the family blocked is never sent, and Rex's own rules hold for each helper.
 * Unlike the web, an answer never brings a habit or points by itself, and no page opens without a tap.
 */
internal class HouseholdRexTalk(
    private val home: KidHome,
    private val quests: QuestRepository,
    private val pets: KidPetsRepository,
    private val shop: KidShopRepository,
    private val wallet: Flow<KidWallet>,
    /** A kid's last seven days, in the web's own words. */
    private val weekOf: (kidId: String) -> Flow<Fields>,
    private val server: HomeServer,
    private val helpers: QuestHelpers,
    private val idToken: suspend () -> String?,
    private val online: StateFlow<Boolean>,
) : RexTalkRepository {
    private val safety = StorySafetyLog(home)

    /** `parentSettings`. */
    private val family: Flow<Fields?> = home.forPlayer { path, _ ->
        // The household always exists on the server, so nothing there means it hasn't loaded.
        home.documents.watch(path, SETTINGS).mapNotNull { seen -> seen.value }.map { it[SETTINGS].asFields() }
    }

    private val minutes = flow {
        while (true) {
            emit(Unit)
            delay(TICK_MS)
        }
    }

    override val door: Flow<RexDoor> = combine(family, home.hero, home.clock, minutes) { family, hero, clock, _ ->
        doorOf(family.toRexSettings(), hero, home.now().atZone(clock.zone).toLocalTime())
    }.distinctUntilChanged()

    /** `checkCompanionRules` in src/services/companionSafety.js. */
    private fun doorOf(rules: RexSettings, hero: Fields, time: LocalTime): RexDoor = when {
        !rules.canChat -> RexDoor.Resting
        time.hour >= rules.bedtimeHour || time.hour < WAKES_AT -> RexDoor.Asleep
        rules.chatsADay < RexRules.NO_LIMIT && talksToday(hero) >= rules.chatsADay -> RexDoor.AllUsed
        else -> RexDoor.Open
    }

    private fun talksToday(hero: Fields): Long =
        if (hero.text("companionTurnsDate") == webDate(home.now())) hero.number("companionTurnsToday") ?: 0 else 0

    private fun count(kid: Doc) = home.updateHero(
        mapOf(
            "companionTurnsToday" to if (talksToday(kid.fields) > 0) Plus(1) else 1L,
            "companionTurnsDate" to webDate(home.now()),
        ),
        stamped = setOf("companionTurnsToday", "companionTurnsDate"),
        kidId = kid.id,
    )

    override val cheers = family.map { it.toRexSettings().phrases }.distinctUntilChanged()

    private val week: Flow<Fields> = home.forPlayer { _, kid -> weekOf(kid) }

    override val facts: Flow<RexFacts> = combine(
        quests.today,
        home.forPlayer { _, kid -> shop.shop(kid) },
        // The week takes longest to load, and the rest doesn't wait for it.
        week.onStart { emit(emptyMap()) },
    ) { today, shop, week ->
        fun count(key: String) = (week.number(key) ?: 0).coerceIn(0, 9_999).toInt()
        RexFacts(today, shop.treats, shop.points, RexWeek(count("choresDone"), count("streak"), count("readingSessions"), count("workouts")))
    }.distinctUntilChanged()

    private val finishing = Mutex()

    override suspend fun finish(questId: String): Boolean = finish(questId, home.playingKid().id)

    /** What was sent and doesn't show on the kid's list yet, with the time it went. */
    private val onTheWay = mutableMapOf<Pair<String, String>, Instant>()

    /** Rex can hear "I did it" twice. The second time counts only once the first one was on the kid's list. */
    private suspend fun finish(questId: String, kidId: String): Boolean = finishing.withLock {
        val quest = find(quests.today.first(), questId) ?: return false
        val key = kidId to LedgerIds.canonicalTaskId(questId)
        if (quest.isBrushing || quest.state !in TO_DO || onTheWay[key]?.plusMillis(LOST_MS)?.isAfter(home.now()) == true) return false
        still(kidId)
        quests.finish(quest)
        onTheWay[key] = home.now()
        withTimeoutOrNull(SHOWS_MS) { quests.today.first { now -> find(now, questId)?.state !in TO_DO } }?.let { onTheWay -= key }
        true
    }

    private fun find(all: List<Quest>, id: String) = LedgerIds.canonicalTaskId(id).let { task -> all.find { LedgerIds.canonicalTaskId(it.id) == task } }

    override suspend fun ask(treat: Treat, tryId: String) = shop.ask(home.playingKid().id, treat, tryId)

    /** Another kid can have taken the tablet while Rex was thinking. */
    private fun still(kidId: String) {
        if (home.playingKid().id != kidId) throw HeroException(Reason.NotAllowed)
    }

    override fun talk(): RexTalk = Talk(home.playingKid().id)

    private inner class Talk(private val kidId: String) : RexTalk {
        private val said = ArrayDeque<Fields>()

        override suspend fun say(message: String, question: RexQuestion?): RexAnswer {
            still(kidId)
            val words = KidWords.tidy(message).take(LONGEST)
            val family = family.first()
            val topics = family.toFamilyStories().blockedTopics
            KidWords.messageProblem(words, topics)?.let {
                safety.add(MESSAGE_BLOCKED, listOf(it.reason))
                return RexAnswer.OtherTopic
            }
            val kid = home.playingKid()
            val door = doorOf(family.toRexSettings(), kid.fields, home.now().atZone(home.clock.first().zone).toLocalTime())
            if (door != RexDoor.Open) return RexAnswer.Closed(door)
            if (!online.value) throw HeroException(Reason.Offline)
            count(kid)

            val about = about(kid, family, topics)
            val answer = agent(words, about) ?: chat(words, about) ?: pet(words, about) ?: throw HeroException(Reason.Offline)
            still(kidId)
            val reply = answer.text("reply").orEmpty()
            KidWords.problem(reply, topics, isSpoken = true)?.let {
                if (it !in TECHNICAL) safety.add(REPLY_BLOCKED, listOf(it.reason))
                return RexAnswer.OtherTopic
            }
            val shown = KidWords.shortened(reply)
            remember("user", words)
            remember("model", shown)
            return RexAnswer.Said(withoutStage(shown), cardFor(words, question, answer))
        }

        private fun remember(role: String, text: String) {
            said += mapOf("role" to role, "text" to text)
            while (said.size > REMEMBERED) said.removeFirst()
        }

        private suspend fun cardFor(message: String, question: RexQuestion?, answer: Fields): RexCard? {
            val actions = (answer["actions"] as? List<*>).orEmpty().mapNotNull { it.asFields() }.take(MAX_ACTIONS)
            val cards = actions.mapNotNull { action ->
                when (action.text("type")) {
                    "submit_chore" -> action.text("choreId")?.let { sent(it) }
                    "request_reward" -> action.text("rewardId")?.let(RexCard::Reward)
                    "navigate" -> pages[action.text("view")]?.let(RexCard::Page)
                    else -> null
                }
            }
            // What was sent matters most. A page to open can also be asked for again.
            cards.minByOrNull { if (it is RexCard.Page) 1 else 0 }?.let { return it }
            answer.text("suggestedAction")?.takeIf { it.startsWith("navigate:") }?.let { pages[it.removePrefix("navigate:")] }?.let { return RexCard.Page(it) }
            return when (question) {
                RexQuestion.Left, RexQuestion.Finished -> RexCard.Quests
                RexQuestion.Reward -> RexCard.Rewards
                RexQuestion.Week -> RexCard.Week
                null -> cardFor(message, facts.first().treats)
            }
        }

        /** Null for something that isn't on the kid's list, or that only its game can finish. */
        private suspend fun sent(id: String): RexCard? {
            try {
                finish(id, kidId)
            } catch (_: HeroException) {
                // The kid can still tap "I did it!" on the list.
                still(kidId)
                return RexCard.Quests
            }
            val quest = find(quests.today.first(), id) ?: return null
            return if (quest.isBrushing) RexCard.Page(RexPage.Brushing) else RexCard.Sent(quest.id)
        }

        /** `server/rexAgentService.js`. It can look things up and say what to do, which the app then does. */
        private suspend fun agent(message: String, about: About): Fields? = post(
            "/api/rex/agent",
            mapOf(
                "message" to message, "petId" to REX, "childName" to about.name, "history" to said.toList(),
                "appState" to about.state, "agentContext" to about.context, "parentRules" to about.rules, "householdCode" to about.code,
            ),
        )

        private suspend fun chat(message: String, about: About): Fields? = post(
            "/api/rex/chat",
            mapOf(
                "message" to message, "heroId" to kidId, "childId" to kidId, "heroName" to about.name, "childName" to about.name,
                "householdId" to about.code, "petId" to REX, "appState" to about.state,
            ),
        )?.takeUnless { "error" in it.text("parentNote").orEmpty().lowercase() }

        /** `chatWithPet` in functions/src/petCompanion.ts. */
        private suspend fun pet(message: String, about: About): Fields? = try {
            withTimeoutOrNull(PATIENCE_MS) {
                heroErrors {
                    helpers.chat(
                        mapOf(
                            "householdCode" to about.code, "heroId" to kidId, "message" to message, "petId" to REX,
                            "childName" to about.name, "heroName" to about.name, "clientHour" to about.hour, "avoidTopics" to about.rules["avoidTopics"],
                            "focusHabits" to about.rules["focusHabits"], "interests" to about.rules["interests"], "readingLevel" to about.rules["readingLevel"],
                        ),
                    )
                }
            }?.takeIf { it.text("reply") != null }
        } catch (_: HeroException) {
            null
        }

        private suspend fun post(path: String, body: Fields): Fields? = try {
            val headers = heroErrors { idToken() }?.let { mapOf("Authorization" to "Bearer $it", "X-Household-Code" to home.account.ready().householdCode) }
            headers?.let {
                val answer = server.send(path, it, toJson(body).toString())
                parseJsonObject(answer.body.decodeToString())?.takeIf { answer.status in 200..299 && it.text("reply") != null }
            }
        } catch (_: IOException) {
            null
        } catch (_: HeroException) {
            null
        }
    }

    /** What the helpers get to know: `buildAppState` and `buildRexAgentContext` on the web. */
    private class About(val code: String, val name: String, val hour: Int, val state: Fields, val context: Fields, val rules: Fields)

    private suspend fun about(kid: Doc, family: Fields?, topics: List<String>): About {
        val hero = kid.fields
        val name = hero.text("name") ?: "Little Hero"
        val here = home.now().atZone(home.clock.first().zone)
        val today = quests.today.first()
        val store = shop.shop(kid.id).first()
        val mine = withTimeoutOrNull(EXTRAS_MS) { pets.pets(kid.id).first() }
        val week = withTimeoutOrNull(EXTRAS_MS) { week.first() }.orEmpty()
        val stops = withTimeoutOrNull(EXTRAS_MS) { quests.stops.first() }.orEmpty()
        val level = PictureBooks.levelFor(hero.text("gameDifficulty"), hero.text("readingLevel"), hero["storyProfile"].asFields()?.text("ageBand"))
        val settings = family.toRexSettings()
        val rules = mapOf(
            "tone" to settings.tone.key,
            "focusAreas" to focusOf(hero, settings), "focusHabits" to focusOf(hero, settings),
            "interests" to PictureBooks.interests((hero["interests"] as? List<*>).orEmpty().filterIsInstance<String>()),
            "readingLevel" to (hero.text("readingLevel") ?: levels[level - 1].first),
            "avoidTopics" to topics.take(MAX_TOPICS),
        )
        val isDone = { quest: Quest -> quest.state !in TO_DO }
        val next = stops.firstOrNull { !isDone(it.quest) }?.quest
        val progress = wallet.first().level
        val difficulty = hero.text("gameDifficulty") ?: levels[level - 1].second
        val person = mapOf(
            "id" to kid.id, "name" to name, "level" to progress.level, "points" to store.points, "coins" to store.coins,
            "streak" to (hero.number("streak") ?: 0), "gameDifficulty" to difficulty, "readingLevel" to rules["readingLevel"],
            "interests" to rules["interests"], "focusHabits" to rules["focusHabits"],
        )
        val state = mapOf(
            "hero" to person,
            "heroContext" to rules - "focusAreas" + mapOf("childName" to name, "gameDifficulty" to difficulty, "localDate" to here.toLocalDate().toString()),
            "parentRules" to rules - "interests" - "readingLevel" - "focusAreas",
            "localDate" to here.toLocalDate().toString(),
            "timezoneOffsetMinutes" to -here.offset.totalSeconds / 60,
            "activePet" to mine?.buddy?.let { mapOf("id" to it.id, "name" to it.name, "species" to it.species, "level" to it.level) },
            "petVitals" to mine?.let { all -> all.buddy.needs.toFields() + ("onExpedition" to all.trips.any { it.petId == all.buddy.id }) },
            "questProgress" to mapOf(
                "currentWaypointId" to next?.id, "currentWaypointTitle" to next?.title,
                "completedWaypointCount" to stops.count { isDone(it.quest) }, "totalWaypoints" to stops.size,
                "completedQuestIds" to stops.map { it.quest }.filter(isDone).map { it.id },
                "nextQuestTitle" to next?.title, "nextQuestDescription" to next?.description,
            ),
        ).filterValues { it != null }
        val context = mapOf(
            "chores" to today.take(MAX_LIST).map { quest ->
                mapOf(
                    "id" to quest.id, "title" to quest.title.take(50), "points" to quest.goldPoints, "needsGame" to quest.isBrushing,
                    "when" to stops.find { it.quest.id == quest.id }?.part?.name?.lowercase().orEmpty(),
                    "status" to when (quest.state) {
                        QuestState.ToDo, QuestState.TryAgain -> "to_do"
                        QuestState.Sending, QuestState.Waiting -> "waiting_for_parent"
                        QuestState.Done -> "done"
                    },
                )
            },
            "rewards" to mapOf(
                "points" to store.points, "coins" to store.coins,
                "rewards" to store.treats.take(MAX_LIST).map {
                    mapOf("id" to it.id, "title" to it.title.take(50), "costPoints" to it.costPoints, "alreadyRequested" to it.isWaiting)
                },
            ),
            "week" to week,
        )
        return About(home.account.ready().householdCode, name, here.hour, state, context, rules)
    }

    /** A kid's own habits, or the family's. */
    private fun focusOf(hero: Fields, settings: RexSettings): List<String> =
        (hero["focusHabits"] as? List<*>).orEmpty().filterIsInstance<String>().ifEmpty { settings.habits.map { it.key } }

    private companion object {
        const val SETTINGS = "parentSettings"
        const val TICK_MS = 15_000L
        const val WAKES_AT = 6

        /** The page is always Rex, whichever pet comes along. */
        const val REX = "1"
        val TO_DO = setOf(QuestState.ToDo, QuestState.TryAgain)

        /** The most that `chatWithPet` takes. */
        const val LONGEST = 500
        const val REMEMBERED = 8
        const val MAX_ACTIONS = 2
        const val MAX_LIST = 30
        const val MAX_TOPICS = 20
        const val PATIENCE_MS = 15_000L

        /** Nice for Rex to know, but a kid is waiting. */
        const val EXTRAS_MS = 1_500L
        const val SHOWS_MS = 5_000L
        const val LOST_MS = 60_000L
        const val MESSAGE_BLOCKED = "chat-message-blocked"
        const val REPLY_BLOCKED = "chat-reply-blocked"

        /** An answer that was cut off says nothing about safety, so the parent doesn't read about it. */
        val TECHNICAL = setOf(KidWords.Problem.Empty, KidWords.Problem.Unfinished)

        val levels = listOf("pre_reader" to "easy", "early" to "medium", "independent" to "hard")

        /** `ALLOWED_VIEWS` in src/services/rexAgentClient.js: kid pages, never the parent's. */
        val pages = mapOf(
            "dashboard" to RexPage.Quests, "shop" to RexPage.Shop, "pet_sanctuary" to RexPage.Pets, "quest_map" to RexPage.Map,
            "bedtime_story" to RexPage.Bedtime, "story_library" to RexPage.Books, "battle" to RexPage.Brushing, "dino_workout" to RexPage.Workout,
        )
    }
}

/** What to show beside an answer that did nothing. Rex's words can be wrong, the family's records aren't. */
internal fun cardFor(message: String, treats: List<Treat>): RexCard? {
    val words = wordsOf(message)
    val named = treats.maxByOrNull { treat -> wordsOf(treat.title).count { it in words } }
    val hits = named?.let { treat -> wordsOf(treat.title).count { it in words } } ?: 0
    fun says(vararg any: String) = any.any { it in words }
    return when {
        named != null && hits > 0 && hits >= minOf(2, wordsOf(named.title).size) -> RexCard.Reward(named.id)
        says("reward", "rewards", "prize", "prizes", "treat", "treats") -> RexCard.Rewards
        says("week", "streak") -> RexCard.Week
        says("chore", "chores", "quest", "quests", "left", "finished", "todo") || Regex("\\bto do\\b", RegexOption.IGNORE_CASE).containsMatchIn(message) -> RexCard.Quests
        else -> null
    }
}

private val small = setOf("the", "a", "an", "of", "and", "or", "my", "for", "to", "with", "choice", "mins", "minutes", "time")
private fun wordsOf(text: String): Set<String> = Regex("[\\p{L}\\p{N}]+").findAll(text.lowercase()).map { it.value }.filter { it !in small }.toSet()

/** Rex's helpers write what he does between stars, such as `*Happy hop!*`. Nobody has to read or hear that. */
internal fun withoutStage(text: String): String =
    text.replace(Regex("\\*[^*]*\\*"), " ").replace(Regex("\\s+"), " ").trim().ifEmpty { text.replace("*", "").trim() }

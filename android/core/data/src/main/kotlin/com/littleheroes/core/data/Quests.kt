package com.littleheroes.core.data

import com.littleheroes.core.contract.DayPart
import com.littleheroes.core.contract.FocusHabits
import com.littleheroes.core.contract.LedgerIds
import com.littleheroes.core.contract.MapStops
import com.littleheroes.core.contract.PetHabits
import com.littleheroes.core.contract.PictureBooks
import com.littleheroes.core.contract.SchoolDays
import com.littleheroes.core.contract.WebData
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNot
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Base64

enum class QuestState {
    ToDo,

    /** A parent looked and asks for another try today. */
    TryAgain,

    /** Done, but still on this tablet. */
    Sending,

    /** Done, and a parent hasn't answered yet. */
    Waiting,
    Done,
}

/** A habit or chore on a kid's list today. */
data class Quest(
    val id: String,
    val title: String,
    val description: String,
    val isHabit: Boolean,
    /** What a parent's yes brings. */
    val goldPoints: Long,
    /** What finishing it brings at once, before bonuses. */
    val coins: Long,
    /** Done by a brushing battle, not by a tap. */
    val isBrushing: Boolean,
    val state: QuestState,
    /** An idea for today that no parent set. Counts once. */
    val isExtra: Boolean = false,
) {
    /** Habits and brushing count once a day. Other chores can be done again after a parent's answer. */
    val canFinish: Boolean
        get() = when (state) {
            QuestState.ToDo, QuestState.TryAgain -> true
            QuestState.Sending, QuestState.Waiting -> false
            QuestState.Done -> !isHabit && !isExtra && LedgerIds.canonicalTaskId(id) !in LedgerIds.onceADayChoreKeys
        }
}

/** One of today's quests as a stop on the map. */
data class MapStop(val quest: Quest, val part: DayPart, /** Bedtime, which comes with a story. */ val isBedtimeStory: Boolean = false)

/** A parent's answer that the kid hasn't seen on this tablet. */
data class QuestNews(
    val id: String,
    val kind: Kind,
    /** Null when the quest isn't on the list any more. */
    val title: String?,
    val goldPoints: Long,
    val at: Instant,
) {
    enum class Kind { QuestYes, QuestAgain, RewardYes, RewardNo }
}

interface QuestRepository {
    /** Habits and chores for today in one list. What a parent wants the kid to work on comes first. */
    val today: Flow<List<Quest>>

    /** Today's quests in the order of the day, for the map. They can be done in any order. */
    val stops: Flow<List<MapStop>>

    /** Quests the kid asked for, besides the parent's own. */
    val extra: Flow<List<Quest>>

    /** Puts three new ones in [extra]. Without a connection they come from the app's own list. */
    suspend fun askForExtra()

    /** Oldest first. */
    val news: Flow<List<QuestNews>>
    fun seen(news: QuestNews)

    /** Newest first. */
    val messages: Flow<List<KidMessage>>

    /** One of [messageReplies]. A message takes one answer. Needs a connection. */
    suspend fun answer(message: KidMessage, reply: String)

    /** Days of brushing in a row. */
    val brushingDays: Flow<Int>

    /** Not for brushing: the battle records that itself. See [ActivityRepository.record]. */
    suspend fun finish(quest: Quest): Recorded

    /**
     * With a [jpeg] of what the kid did, for the parent. Needs a connection; without one nothing is
     * recorded, and the kid can try again or finish without the photo.
     */
    suspend fun finishWithPhoto(quest: Quest, jpeg: ByteArray): Recorded
}

/** What a kid can answer: a name such as "heart", and its emoji. */
val messageReplies: Map<String, String> by lazy {
    WebData.load("message_replies").jsonObject.mapValues { it.value.jsonPrimitive.content }
}

internal class HouseholdQuests(
    private val home: KidHome,
    private val activities: ActivityRepository,
    private val helpers: QuestHelpers,
    private val pets: KidPetsRepository,
) : QuestRepository {
    private data class Lists(val habits: List<Fields>, val chores: List<Fields>, val focusAreas: List<Any?>?)

    @OptIn(ExperimentalCoroutinesApi::class)
    private val lists: Flow<Lists> = home.forPlayer { path, _ ->
        home.documents.watch(path, MODE, HABITS, CHORES, "parentSettings").mapNotNull { it.value }.distinctUntilChanged().flatMapLatest { household ->
            val focus = household["parentSettings"].asFields()?.get("focusAreas") as? List<*>
            if (household[MODE] == "subcollections") {
                combine(
                    home.documents.watchAll("$path/habits").filterNot { it.value.isEmpty() && it.fromCache },
                    home.documents.watchAll("$path/tasks").filterNot { it.value.isEmpty() && it.fromCache },
                ) { habits, chores -> Lists(habits.value.inOrder(), chores.value.inOrder(), focus) }
            } else {
                flow { emit(Lists(household[HABITS].entries(), household[CHORES].entries(), focus)) }
            }
        }
    }

    private fun List<Doc>.inOrder() = sortedBy { it.fields.number("_sortIndex") ?: Long.MAX_VALUE }.map { it.fields + ("id" to it.id) }
    private fun Any?.entries() = (this as? List<*>).orEmpty().mapNotNull { it.asFields() }

    /** The kid's last wallet changes, newest first: what was done today, and what a parent answered. */
    internal val receipts: Flow<List<Doc>> = home.forPlayer { path, kid ->
        home.documents.watchAll("$path/ledger_transactions", "heroId" to kid, "createdAt" to true, RECEIPTS).map { it.value }
    }

    /** The family's day, which changes at midnight while the tablet lies on the table. */
    internal val day: Flow<LocalDate> = combine(
        home.clock,
        flow {
            while (true) {
                emit(home.now())
                delay(60_000)
            }
        },
    ) { clock, now -> now.atZone(clock.zone).toLocalDate() }.distinctUntilChanged()

    /**
     * Canonical IDs of the chores that wait for a parent's answer. A brush from an earlier day is left
     * out: it doesn't stand in the way of today's.
     */
    internal val waiting: Flow<Set<String>> = combine(
        home.forPlayer { path, kid ->
            home.documents.watchAll("$path/approval_requests", "status" to "pending").map { seen ->
                seen.value.filter { it.fields.text("heroId") == kid && it.fields.text("kind") == "task_points" }
            }
        },
        day,
        home.clock,
    ) { requests, today, clock ->
        requests.mapNotNullTo(mutableSetOf()) { request ->
            val task = request.fields.text("taskId")?.let(LedgerIds::canonicalTaskId) ?: return@mapNotNullTo null
            val at = request.fields.time("occurredAt") ?: request.fields.time("createdAt")
            task.takeUnless { it in DAILY_BRUSHES && at != null && at.atZone(clock.zone).toLocalDate() < today }
        }
    }.distinctUntilChanged()

    private data class Progress(val receipts: List<Doc>, val waiting: Set<String>, val unsent: List<UnsentActivity>)

    private val progress = combine(receipts, waiting, activities.unsent, ::Progress)

    override val today: Flow<List<Quest>> = combine(home.hero, lists, progress, home.clock, day) { hero, lists, progress, clock, day ->
        questsOf(hero, lists.habits, lists.chores, lists.focusAreas, day) { id -> progress.stateOf(hero.text("id").orEmpty(), id, day, clock.zone) }
    }.distinctUntilChanged()

    /** Whether the kid who is playing already did [chore] today, also when it isn't on the list. */
    fun stateOf(chore: String): Flow<QuestState> = combine(home.hero, progress, home.clock, day) { hero, progress, clock, day ->
        progress.stateOf(hero.text("id").orEmpty(), chore, day, clock.zone)
    }.distinctUntilChanged()

    override val stops: Flow<List<MapStop>> = combine(home.hero, lists, today) { hero, lists, today ->
        val quests = today.associateBy { it.id }
        val chores = (lists.chores + lists.habits).mapNotNull { chore ->
            val quest = quests[chore.text("id")] ?: return@mapNotNull null
            MapStops.Chore(
                quest.id, quest.title, chore.text("timeWindow").orEmpty(),
                isFromCalendar = chore["fromCalendar"] == true || chore.text("calendarShowOn") != null,
                isAssigned = hero.text("id") in (chore["heroIds"] as? List<*>).orEmpty(),
            )
        }
        val focus = FocusHabits.chosen(hero["focusHabits"] as? List<*>, lists.focusAreas)
        MapStops.of(chores, isEasy = hero.text("gameDifficulty") == "easy", focus).map { MapStop(quests.getValue(it.id), it.part, it.isBedtimeStory) }
    }.distinctUntilChanged()

    private fun Progress.stateOf(kidId: String, id: String, day: LocalDate, zone: ZoneId): QuestState {
        val task = LedgerIds.canonicalTaskId(id)
        if (unsent.any { it.kidId == kidId && !it.failed && it.isAbout(task) }) return QuestState.Sending
        if (task in waiting) return QuestState.Waiting
        val last = receipts.firstOrNull { it.fields.chore(kidId, it.id, day) == task || it.isRejection(task, day, zone) } ?: return QuestState.ToDo
        return if (last.fields.text("type") == REJECTED) QuestState.TryAgain else QuestState.Done
    }

    private data class Extras(val saved: List<Fields>, val goldPoints: Long)

    private val extras: Flow<Extras> = home.forPlayer { path, kid ->
        combine(
            home.documents.watch(path, EXTRAS).mapNotNull { it.value },
            // What a parent's yes is worth is up to the server, whatever the idea says.
            home.documents.watchAll("$path/reward_rules", "activityType" to EXTRA),
        ) { household, rules ->
            Extras(household[EXTRAS].asFields()?.get(kid).entries(), rules.value.firstNotNullOfOrNull { it.fields.number("points") } ?: 0)
        }
    }

    override val extra: Flow<List<Quest>> = combine(home.hero, extras, progress, day) { hero, extras, progress, day ->
        val kid = hero.text("id").orEmpty()
        extras.saved.filter { (it.text("heroId") ?: kid) == kid }.mapNotNull { idea ->
            val id = idea.text("id") ?: return@mapNotNull null
            Quest(
                id, idea.text("title") ?: return@mapNotNull null, idea.text("description").orEmpty(), isHabit = false, extras.goldPoints,
                coins = 0, isBrushing = false, state = progress.extraState(kid, id, day, idea["completed"] == true), isExtra = true,
            )
        }.distinctBy { it.id }
    }.distinctUntilChanged()

    private fun Progress.extraState(kidId: String, id: String, day: LocalDate, isCompleted: Boolean): QuestState {
        val receipt = LedgerIds.activityTxnId(kidId, EXTRA, id, day.toString())
        return when {
            unsent.any { it.kidId == kidId && !it.failed && it.type == EXTRA && it.id == id } -> QuestState.Sending
            LedgerIds.canonicalTaskId(id) in waiting -> QuestState.Waiting
            isCompleted || receipts.any { it.id == receipt } -> QuestState.Done
            else -> QuestState.ToDo
        }
    }

    override suspend fun askForExtra() {
        val code = home.account.ready().householdCode
        val kid = home.playingKid()
        val family = home.documents.watch("households/$code", "parentSettings").mapNotNull { it.value }.first()["parentSettings"].asFields()
        val topics = family.toFamilyStories().blockedTopics
        val about = aboutKid(kid, code, family, topics, today.first(), home.now().atZone(home.clock.first().zone).hour)
        val answer = try {
            withTimeoutOrNull(IDEAS_MS) { heroErrors { helpers.newQuests(about) } }
        } catch (_: HeroException) {
            null
        }
        val ideas = answer?.get("quests").entries().filter { it.text("id") != null && it.text("title") != null }
            .ifEmpty { ownIdeas(about, topics, home.now()) }
        val quests = ideas.map { it + ("heroId" to kid.id) }
        // Shows at once, and is sent when there is a connection.
        home.scope.launch { quietly { home.documents.update("households/$code", mapOf("$EXTRAS.${kid.id}" to quests)) } }
    }

    private suspend fun quietly(write: suspend () -> Unit) = try {
        heroErrors { write() }
    } catch (_: HeroException) {
        // Firestore has already put back what the server refused.
    }

    private fun UnsentActivity.isAbout(task: String) = when (type) {
        "habit", "task" -> LedgerIds.canonicalTaskId(id) == task
        TOOTHBRUSH_BATTLE -> LedgerIds.canonicalTaskId(taskId.orEmpty()) == task
        else -> false
    }

    private fun Doc.isRejection(task: String, day: LocalDate, zone: ZoneId) =
        fields.text("type") == REJECTED && fields.time("createdAt")?.atZone(zone)?.toLocalDate() == day &&
            fields["refs"].asFields()?.text("activityId")?.let(LedgerIds::canonicalTaskId) == task

    /** The chore a receipt of [day] is for, or null. The day is in its ID, also when it was sent later. */
    internal fun Fields.chore(kidId: String, receiptId: String, day: LocalDate): String? {
        if (text("type") != "EARN_ACTIVITY") return null
        val refs = this["refs"].asFields().orEmpty()
        val type = refs.text("activityType") ?: return null
        val id = refs.text("activityId") ?: return null
        if (type != "habit" && type != "task" && type != TOOTHBRUSH_BATTLE) return null
        if (!receiptId.startsWith(LedgerIds.activityTxnId(kidId, type, id, day.toString()))) return null
        return when {
            type != TOOTHBRUSH_BATTLE -> LedgerIds.canonicalTaskId(id)
            receiptId.endsWith("_bedtime_brush") -> "bedtime_brush"
            else -> "morning_brush"
        }
    }

    private val seenUntil = MutableStateFlow(emptyMap<String, Instant>())

    override val news: Flow<List<QuestNews>> = combine(home.hero, receipts, combine(lists, extras, ::Pair), seenUntil, home.clock) { hero, receipts, (lists, extras), seen, clock ->
        val kid = hero.text("id").orEmpty()
        // On a new tablet only today's answers are news.
        val from = seen[kid] ?: home.device.newsSeen(kid) ?: home.now().atZone(clock.zone).toLocalDate().atStartOfDay(clock.zone).toInstant()
        val titles = (extras.saved + lists.habits + lists.chores).associate { LedgerIds.canonicalTaskId(it.text("id").orEmpty()) to it.text("title") }
        receipts.mapNotNull { it.toNews(titles) }.filter { it.at > from }.sortedBy { it.at }
    }.distinctUntilChanged()

    private fun Doc.toNews(titles: Map<String, String?>): QuestNews? {
        val kind = when (fields.text("type")) {
            "APPROVE_TASK_POINTS" -> QuestNews.Kind.QuestYes
            REJECTED -> QuestNews.Kind.QuestAgain
            "REWARD_APPROVE_CAPTURE" -> QuestNews.Kind.RewardYes
            "REWARD_REJECT_VOID" -> QuestNews.Kind.RewardNo
            else -> return null
        }
        val task = fields["refs"].asFields()?.text("activityId")?.let(LedgerIds::canonicalTaskId)
        val points = if (kind == QuestNews.Kind.QuestYes) fields["delta"].asFields()?.number("GOLD_POINTS") ?: 0 else 0
        return QuestNews(id, kind, titles[task], points, fields.time("createdAt") ?: return null)
    }

    override fun seen(news: QuestNews) {
        val kid = home.playingKid().id
        home.device.setNewsSeen(kid, news.at)
        seenUntil.value += kid to news.at
    }

    override val messages: Flow<List<KidMessage>> = home.forPlayer { path, kid ->
        home.documents.watchAll("$path/kid_messages", "heroId" to kid, "sentAt" to true, 5)
            .map { seen -> seen.value.mapNotNull { it.toMessage(home.now()) } }
    }

    override suspend fun answer(message: KidMessage, reply: String) {
        home.run("replyToMessage", "messageId" to message.id, "reply" to reply)
    }

    override val brushingDays: Flow<Int> = home.hero.map { hero ->
        (hero["brushStreakData"].asFields()?.number("count") ?: hero.number("brushStreak") ?: 0).coerceIn(0, 9_999).toInt()
    }.distinctUntilChanged()

    override suspend fun finish(quest: Quest): Recorded = record(quest, null)

    private suspend fun record(quest: Quest, photo: PhotoProof?): Recorded {
        val kid = home.playingKid().id
        val code = home.account.ready().householdCode
        val activity = when {
            quest.isExtra -> {
                val today = home.now().atZone(home.clock.first().zone).toLocalDate()
                // The web counts an extra quest once a day too.
                Activity(EXTRA, quest.id, quest.title, cycleId = today.toString(), taskId = quest.id, goldPoints = quest.goldPoints)
            }
            quest.isHabit -> Activity.habit(quest.id, quest.title, photo, quest.goldPoints).copy(petBonus = bonusFor(quest, kid))
            else -> Activity.chore(quest.id, quest.title, photo, quest.goldPoints).copy(petBonus = bonusFor(quest, kid))
        }
        // Someone else took the tablet meanwhile. Their account must not get this quest.
        if (home.playingKid().id != kid) throw HeroException(Reason.NotAllowed)
        val recorded = activities.record(activity)
        if ((recorded as? Recorded.Saved)?.alreadyPaid != true) {
            home.scope.launch {
                quietly { pets.hurryTrips(kid) }
                if (quest.isExtra) quietly { home.documents.edit("households/$code", EXTRAS) { it.withDone(kid, quest.id) } }
            }
        }
        return recorded
    }

    private fun Any?.withDone(kid: String, quest: String): Any? {
        val all = asFields() ?: return this
        return all + (kid to all[kid].entries().map { if (it.text("id") == quest) it + ("completed" to true) else it })
    }

    /** What the pet's clothes add, and the habit that a pet from a parent helps with. */
    private suspend fun bonusFor(quest: Quest, kid: String): PetBonus = withTimeoutOrNull(BONUS_MS) {
        val mine = pets.pets(kid).first()
        val worn = mine.gear.filter { it.isWorn }.groupBy({ it.bonusKind }, { it.bonusPercent })
        val path = "households/${home.account.ready().householdCode}"
        val made = byId(homemadePetsIn(home.documents.watchHousehold(path, *HOMEMADE_PETS).mapNotNull { it.value }.first()))[mine.buddy.id]
        val helps = PetHabits.bonusPercent(made?.text("assignedHabit"), made?.text("habitBonus"), quest.id, quest.title)
        PetBonus(coins = worn["coin_boost"].orEmpty().sum() + helps, xp = worn["xp_boost"].orEmpty().sum())
    } ?: PetBonus.None

    override suspend fun finishWithPhoto(quest: Quest, jpeg: ByteArray): Recorded {
        val code = home.account.ready().householdCode
        val kid = home.playingKid()
        val chore = quest.id.replace(notInPath, "_")
        val url = heroErrors {
            // The same place and labels as `uploadChorePhotoProof` on the web.
            helpers.upload(
                "households/$code/chores/${chore}_${kid.id}_${home.now().toEpochMilli()}.jpg", jpeg,
                mapOf("householdId" to code, "heroId" to kid.id, "choreId" to chore, "category" to "chore_proof"),
            )
        }
        val proof = check(quest, code, kid, jpeg, url)
        // Someone else took the tablet meanwhile. Their account must not get this quest.
        if (home.playingKid().id != kid.id) throw HeroException(Reason.NotAllowed)
        return record(quest, proof)
    }

    /** Advice for the parent. When it can't run, the parent reads that, and the photo still goes along. */
    private suspend fun check(quest: Quest, code: String, kid: Doc, jpeg: ByteArray, url: String): PhotoProof {
        val hero = kid.fields
        val name = hero.text("name")
        val chore = mapOf(
            "householdCode" to code, "heroId" to kid.id, "heroName" to name, "childName" to name,
            "childAge" to hero.number("age")?.takeIf { it > 0 },
            "readingLevel" to hero.text("readingLevel"), "gameDifficulty" to hero.text("gameDifficulty"),
            "interests" to hero["interests"] as? List<*>, "focusHabits" to hero["focusHabits"] as? List<*>,
            "petId" to hero.text("activePetId"),
            "taskId" to quest.id, "taskTitle" to quest.title,
            "evidenceText" to "Submitted via Little Heroes Kid Camera",
            "evidenceImageBase64" to Base64.getEncoder().encodeToString(jpeg),
        ).filterValues { it != null }
        val answer = try {
            withTimeoutOrNull(CHECK_MS) { heroErrors { helpers.check(chore) } }
        } catch (_: HeroException) {
            null
        }
        return PhotoProof(
            url = url,
            confidence = answer?.number("confidenceScore")?.toInt(),
            feedback = answer?.text("parentRecommendation") ?: UNCHECKED,
            badge = answer?.text("badgeEarned").orEmpty(),
        )
    }

    private companion object {
        val DAILY_BRUSHES = setOf("morning_brush", "bedtime_brush")

        const val MODE = "domainSyncMode"
        const val HABITS = "habitIslands"
        const val CHORES = "taskForest"
        val notInPath = Regex("[^a-zA-Z0-9_-]")

        /** A kid is waiting for it. */
        const val CHECK_MS = 20_000L

        /** The web's words. */
        const val UNCHECKED = "AI verification unavailable -- please review this photo manually."
        const val EXTRAS = "heroAiQuestsMap"
        const val EXTRA = "ai_quest"
        const val IDEAS_MS = 25_000L

        /** Only until the pet has loaded. Never keeps a kid waiting for a bonus. */
        const val BONUS_MS = 1_500L
        const val REJECTED = "REJECT_TASK_CLAWBACK"

        /** Enough for a busy day with many games. */
        const val RECEIPTS = 100L
    }
}

/** The list as the web's daily screen makes it, but habits and chores together and each quest once. */
internal fun questsOf(
    hero: Fields,
    habits: List<Fields>,
    chores: List<Fields>,
    focusAreas: List<Any?>?,
    day: LocalDate,
    stateOf: (id: String) -> QuestState,
): List<Quest> {
    val focus = FocusHabits.of(hero["focusHabits"] as? List<*>, focusAreas)
    val all = (habits.map { it to true } + chores.map { it to false }).filter { (fields) -> fields.isFor(hero, day) }
        .mapNotNull { (fields, isHabit) -> fields.toQuest(isHabit, stateOf) }
    return all.distinctBy { LedgerIds.canonicalTaskId(it.id) }.sortedBy { quest ->
        FocusHabits.match(quest.id, quest.title, focus)?.let(focus::indexOf) ?: Int.MAX_VALUE
    }
}

/** `isChoreForHeroToday` in shared/familyInsights.js. */
private fun Fields.isFor(hero: Fields, day: LocalDate): Boolean {
    val kids = (this["heroIds"] as? List<*>).orEmpty()
    if (kids.isNotEmpty() && hero.text("id") !in kids) return false
    if ((text("calendarShowOn") ?: day.toString()) != day.toString()) return false
    return this["schoolDaysOnly"] != true || SchoolDays.isSchoolDay(day.toString(), hero.number("age")?.toDouble(), hero.text("schoolGroup"))
}

private fun Fields.toQuest(isHabit: Boolean, stateOf: (id: String) -> QuestState): Quest? {
    val id = text("id") ?: return null
    return Quest(
        id = id,
        title = text("title") ?: return null,
        description = text("desc") ?: text("subtitle").orEmpty(),
        isHabit = isHabit,
        goldPoints = number("points") ?: 0,
        coins = number("coins") ?: number("tokens") ?: if (isHabit) 10 else 0,
        // The web asks the same of habits and chores in isToothbrushQuestItem and isAR.
        isBrushing = this["isAR"] == true || (isHabit && "brush" in id),
        state = stateOf(id),
    )
}

private val readingLevels = listOf("pre_reader", "early", "independent")

/** `buildAiMicroQuestPayload` in src/services/journeyCoordinator.js. */
internal fun aboutKid(kid: Doc, code: String, family: Fields?, topics: List<String>, today: List<Quest>, hour: Int): Fields {
    val hero = kid.fields
    val level = PictureBooks.levelFor(hero.text("gameDifficulty"), hero.text("readingLevel"), hero["storyProfile"].asFields()?.text("ageBand"))
    val done = today.filter { it.state != QuestState.ToDo && it.state != QuestState.TryAgain }
    val focus = FocusHabits.of(hero["focusHabits"] as? List<*>, family?.get("focusAreas") as? List<*>)
    val pet = hero.text("activePetId")?.let { builtInPets[it] }
    return mapOf(
        "householdCode" to code, "heroId" to kid.id, "heroName" to hero.text("name"), "childName" to hero.text("name"),
        "childAge" to listOf(3, 6, 7)[level - 1],
        "ageTier" to if (level == 1) "toddler" else "kid",
        "readingLevel" to readingLevels[level - 1],
        "gameDifficulty" to (hero.text("gameDifficulty")?.lowercase()?.takeIf { it in listOf("easy", "medium", "hard") } ?: listOf("easy", "medium", "hard")[level - 1]),
        "interests" to PictureBooks.interests((hero["interests"] as? List<*>).orEmpty().filterIsInstance<String>()),
        "focusHabits" to focus,
        "avoidTopics" to topics,
        "petId" to hero.text("activePetId"),
        "petName" to pet?.let(::shortName),
        "petArchetype" to pet?.text("archetype"),
        "completedHabits" to done.map { it.title },
        "completedTaskIds" to done.map { it.id },
        "focusAreas" to (today.filter { it !in done }.map { it.id } + focus).distinct().take(6),
        "timePhase" to when (hour) {
            in 5..11 -> "morning"
            in 12..16 -> "afternoon"
            in 17..19 -> "evening"
            else -> "bedtime"
        },
    ).filterValues { it != null }
}

/** Three of the web's own ideas (shared/fallbackMicroQuests.js), without the parent's blocked topics and what is done. */
internal fun ownIdeas(about: Fields, topics: List<String>, now: Instant): List<Fields> {
    val all = fromJson(WebData.load("extra_quests")).asFields()?.get(about.text("readingLevel").orEmpty()).asFields()
        ?.get(about.text("timePhase").orEmpty()) as? List<*>
    val done = (about["completedTaskIds"] as? List<*>).orEmpty() + (about["completedHabits"] as? List<*>).orEmpty()
    return all.orEmpty().mapNotNull { it.asFields() }
        .filter { idea -> topics.none { topic -> idea.values.any { topic.lowercase() in it.toString().lowercase() } } }
        .sortedBy { idea -> done.any { idea.text("id").orEmpty() in it.toString().lowercase() } }
        .take(3).map { it + ("id" to "ai_quest_${it.text("id")}_${now.toEpochMilli()}") }
}

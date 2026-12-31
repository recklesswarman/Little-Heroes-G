package com.littleheroes.core.data

import com.littleheroes.core.contract.LedgerIds
import com.littleheroes.core.contract.LevelCurves
import com.littleheroes.core.contract.WebData
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.filterNot
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.shareIn
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import java.time.DateTimeException
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.UUID
import kotlin.coroutines.CoroutineContext

/**
 * The tools an area's repository is made of. Screens never see this. Everything here follows the
 * household this tablet is in and the kid who is playing.
 */
@OptIn(ExperimentalCoroutinesApi::class)
internal class KidHome(
    val documents: Documents,
    val account: StateFlow<Account>,
    private val streams: HouseholdStreams,
    val ledger: Ledger,
    val device: DeviceStore,
    val scope: CoroutineScope,
    val now: () -> Instant,
) : PlayerRepository {
    private data class Heroes(val home: String, val docs: List<Doc>)

    private val heroes: StateFlow<Heroes?> = account
        .map { it as? Account.Ready }
        .distinctUntilChanged { old, new -> old?.uid == new?.uid && old?.householdCode == new?.householdCode }
        .flatMapLatest { home ->
            // Null first, so one family's kids never show while the next one's load.
            flow {
                emit(null)
                if (home != null) kidDocs(home).collect { emit(Heroes(home.householdCode, it)) }
            }
        }
        .stateIn(scope, SharingStarted.Eagerly, null)

    private fun kidDocs(home: Account.Ready): Flow<List<Doc>> =
        combine(documents.watchAll("households/${home.householdCode}/heroes"), streams.removedKids(home)) { all, removed ->
            Seen(all.value.filter { it.id !in removed.value }, all.fromCache || removed.fromCache)
        }.list { it }

    private val chosen = MutableStateFlow(device.kidId)

    private data class Now(val home: String, val hero: Doc)

    private val current: StateFlow<Now?> = combine(heroes, chosen) { all, id ->
        val hero = all?.docs?.let { docs -> docs.find { it.id == id } ?: docs.singleOrNull() }
        if (all == null || hero == null) null else Now(all.home, hero)
    }.stateIn(scope, SharingStarted.Eagerly, null)

    /** Every kid's whole profile, in the household's own order. */
    val profiles: Flow<List<Doc>> = heroes.mapNotNull { it?.docs }.distinctUntilChanged()

    override val kids: Flow<List<KidProfile>> = heroes.mapNotNull { all -> all?.docs?.map { it.toKidProfile() } }.distinctUntilChanged()

    override val player: StateFlow<Player> = combine(heroes, current) { all, playing ->
        when {
            all == null -> Player.Loading
            playing != null && playing.home == all.home -> Player.Playing(playing.hero.toKidProfile())
            else -> Player.Nobody(all.docs.map { it.toKidProfile() })
        }
    }.stateIn(scope, SharingStarted.Eagerly, Player.Loading)

    override fun choose(kidId: String) = remember(kidId)

    override fun chooseAgain() = remember(null)

    private fun remember(kidId: String?) {
        device.kidId = kidId
        chosen.value = kidId
    }

    /** Every field of the profile of the kid who is playing. Balances aren't in it, see [KidServices.wallet]. */
    val hero: Flow<Fields> = current.mapNotNull { it?.hero?.fields }.distinctUntilChanged()

    /** Follows something of the kid who is playing. [watch] gets `households/CODE` and the kid's ID. */
    fun <T> forPlayer(watch: (home: String, kidId: String) -> Flow<T>): Flow<T> = current
        .map { it?.let { now -> now.home to now.hero.id } }
        .distinctUntilChanged()
        .flatMapLatest { it?.let { (home, kid) -> watch("households/$home", kid) } ?: emptyFlow() }
        .distinctUntilChanged()

    /** The profile of any kid of the household. */
    fun kid(kidId: String): Doc? = heroes.value?.docs?.find { it.id == kidId }

    fun playingKid(): Doc = current.value?.hero ?: throw HeroException(Reason.NotAllowed)

    /** For actions that need the server's answer, such as buying. Activities go through [ActivityRepository]. */
    suspend fun run(action: String, vararg args: Pair<String, Any?>): Fields =
        ledger.run(account.ready().householdCode, action, "heroId" to playingKid().id, *args)

    /**
     * Changes fields of the kid's profile. Shows at once and is sent when there is a connection.
     * Give the time in [stamped] for fields that the web merges by time (`HERO_PROFILE_STAMPED_FIELDS`).
     * After waiting for something, give the [kidId] it was for: another kid can be playing by now.
     */
    fun updateHero(changes: Fields, stamped: Set<String> = emptySet(), kidId: String = playingKid().id) =
        update("heroes/$kidId", changes + stamped.associate { "profileFieldStamps.$it" to now().toEpochMilli() })

    /** Changes fields of `households/CODE`, or of a document [below] it. */
    fun update(below: String, changes: Fields) {
        val path = listOf("households/${account.ready().householdCode}", below).filter { it.isNotEmpty() }.joinToString("/")
        scope.launch {
            try {
                heroErrors { documents.update(path, changes) }
            } catch (_: HeroException) {
                // Firestore has already put back what the server refused.
            }
        }
    }

    val clock: Flow<HouseholdClock> = account
        .map { (it as? Account.Ready)?.householdCode }
        .distinctUntilChanged()
        .flatMapLatest { home ->
            if (home == null) return@flatMapLatest emptyFlow()
            documents.watch("households/$home/ledger_config/household", "bedtime", "timeZone")
                .filterNot { it.value == null && it.fromCache }.map { it.value.toHouseholdClock() }
        }
        .distinctUntilChanged()
        .shareIn(scope, SharingStarted.WhileSubscribed(5_000, 0), 1)
}

/** The parts of `ledger_config/household` that decide what day and time it is for the family. */
internal data class HouseholdClock(val bedtime: Bedtime, val zone: ZoneId)

/** The same default as the server's parseTimeZoneSnapshot. */
private val defaultZone: ZoneId = ZoneId.of("America/New_York")

internal fun Fields?.toHouseholdClock() = HouseholdClock(
    toBedtime(),
    try {
        this?.text("timeZone")?.let(ZoneId::of)
    } catch (_: DateTimeException) {
        null
    } ?: defaultZone,
)

/** From the start minute up to, but not including, the end minute, as in shared/ledger/bedtime.js. */
fun Bedtime.isOn(time: LocalTime): Boolean =
    enabled && if (start < end) time >= start && time < end else time >= start || time < end

internal fun Doc.toKidProfile(): KidProfile {
    val kid = toKid()
    return KidProfile(kid.id, kid.name, kid.avatarUrl, fields.text("activePetId"))
}

internal fun Doc.toKidWallet(): KidWallet {
    val wallet = toWallet()
    return KidWallet(
        goldPoints = wallet.goldPoints,
        heldGoldPoints = wallet.heldGoldPoints,
        coins = wallet.coins,
        xp = wallet.xp,
        pets = fields["pets"].asFields().orEmpty().mapValues { (_, saved) ->
            val pet = saved.asFields().orEmpty()
            PetProgress(sparks = pet.number("PET_SPARKS") ?: 0, xp = pet.number("PET_XP") ?: 0)
        },
        needsRedo = fields["needsRedo"].asFields().orEmpty().keys,
    )
}

/** Games close by the same rules as on the web: `getScreenTimeLockReason` in src/state/store.js. */
internal class HouseholdPlayTime(
    private val home: KidHome,
    private val walletDoc: Flow<Doc>,
    private val counted: PlayedMinutes,
) : PlayTimeRepository {
    private val clock = flow {
        while (true) {
            emit(home.now())
            delay(TICK_MS)
        }
    }

    override val playTime: Flow<PlayTime> = combine(home.hero, walletDoc, home.clock, clock) { hero, wallet, settings, now ->
        playTimeOf(hero, wallet.fields, settings, now)
    }.distinctUntilChanged()

    override fun played(minutes: Int) {
        if (minutes <= 0) return
        val kid = home.playingKid()
        val hero = kid.fields
        val today = webDate(home.now())
        counted.add(kid.id, minutes)
        val bank = hero.number("screenTimeMinutes") ?: DEFAULT_BANK
        home.updateHero(
            buildMap {
                put("screenTimeMinutes", if (hero["screenTimeMinutes"] is Number) Plus(-minOf(minutes.toLong(), bank)) else (bank - minutes).coerceAtLeast(0))
                put("screenTimeUsedToday", if (hero.text("screenTimeUsageDate") == today) Plus(minutes.toLong()) else minutes.toLong())
                put("screenTimeUsageDate", today)
            },
            stamped = setOf("screenTimeUsedToday", "screenTimeUsageDate"),
        )
    }

    private companion object {
        const val TICK_MS = 15_000L
    }
}

internal const val DEFAULT_BANK = 45L
internal const val DEFAULT_DAY_LIMIT = 60L

/** What gets a line in the parent's history besides chores. */
private val LOGGED = setOf(TOOTHBRUSH_BATTLE, "pajamas_tidy", "bedtime_story", "ai_quest") + PlaceKind.entries.map { it.type }

/** The web's Date.toDateString(), on this tablet's clock. */
internal fun webDate(now: Instant, zone: ZoneId = ZoneId.systemDefault()): String =
    DateTimeFormatter.ofPattern("EEE MMM dd yyyy", Locale.US).format(now.atZone(zone))

internal fun playTimeOf(hero: Fields, wallet: Fields, settings: HouseholdClock, now: Instant): PlayTime {
    val used = if (hero.text("screenTimeUsageDate") == webDate(now)) hero.number("screenTimeUsedToday") ?: 0 else 0
    val limit = hero.number("dailyMaxScreenTime") ?: DEFAULT_DAY_LIMIT
    val bank = hero.number("screenTimeMinutes") ?: DEFAULT_BANK
    val here = now.atZone(settings.zone)
    val bedtime = settings.bedtime.isOn(here.toLocalTime())
    return PlayTime(
        minutesLeft = minOf(bank, limit - used).coerceIn(0, Int.MAX_VALUE.toLong()).toInt(),
        lock = when {
            hero["isScreenTimePaused"] == true -> PlayLock.Paused
            used >= limit -> PlayLock.DailyLimit
            bank <= 0 -> PlayLock.NoMinutesLeft
            bedtime -> PlayLock.Bedtime
            else -> null
        },
        // The web saves this text until a parent writes their own.
        lockMessage = hero.text("screenTimeLockMessage")?.takeIf { !it.startsWith("Rex says: Great job today!") },
        gameCoinsLeft = gameCoinsLeft(wallet, here.toLocalDate()),
        isBedtime = bedtime,
        bedtimeEnds = settings.bedtime.end.takeIf { bedtime },
    )
}

/** All games together pay this many coins a day. */
val gameCoinsADay: Long by lazy { WebData.load("game_coins_a_day").jsonPrimitive.long }
private val gameCoinsKey by lazy { WebData.load("game_coins_key").jsonPrimitive.content }

/** Counted in the wallet by the server (shared/ledger/playRewards.js). */
private fun gameCoinsLeft(wallet: Fields, today: LocalDate): Long {
    val pot = wallet["activityCounts"].asFields()?.get(gameCoinsKey).asFields()
    val paid = if ((pot?.text("day") ?: "") >= today.toString()) pot?.number("tokens") ?: 0 else 0
    return (gameCoinsADay - paid).coerceAtLeast(0)
}

internal class HouseholdActivities(
    private val home: KidHome,
    private val outbox: Outbox,
    private val counted: PlayedMinutes,
) : ActivityRepository {
    override val unsent = outbox.unsent

    /** What the household has, and what this tablet couldn't report yet. */
    @OptIn(ExperimentalCoroutinesApi::class)
    override val missed = combine(
        home.account.map { (it as? Account.Ready)?.householdCode }.distinctUntilChanged().flatMapLatest { code ->
            if (code == null) {
                flowOf(emptyList())
            } else {
                home.documents.watchAll("households/$code/missed_chores", "status" to "open")
                    .map { seen ->
                        seen.value.mapNotNull { doc ->
                            doc.toMissedChore(home.now())?.let { MissedNote(it.heroId, it.title, it.doneAt) }
                        }
                    }
                    // A note is extra: the page works without it.
                    .catch { if (it !is HeroException) throw it else emit(emptyList()) }
            }
        },
        outbox.unsent,
    ) { reported, waiting ->
        (reported + waiting.filter { it.failed }.map { MissedNote(it.kidId, it.title, it.doneAt) })
            .sortedBy { it.doneAt }
    }.onStart { emit(emptyList()) }

    override fun dismiss(key: String) = outbox.dismiss(key)

    override suspend fun sendWaiting(): Boolean {
        val isDone = outbox.sendAll()
        if (!counted.sendWaiting() || !isDone) return false
        // The lines for the reports, and anything else that was done without a connection.
        home.documents.waitUntilSent()
        return true
    }

    override suspend fun record(activity: Activity): Recorded = record(activity, home.playingKid())

    /** [more] goes to the server and [moreLog] into the reports, on top of what every activity has. */
    suspend fun record(activity: Activity, kid: Doc, more: Fields = emptyMap(), moreLog: Fields = emptyMap()): Recorded {
        val code = home.account.ready().householdCode
        val isChore = activity.type == "habit" || activity.type == "task"
        val key = UUID.randomUUID().toString()
        val args = mapOf(
            "heroId" to kid.id,
            "activityType" to activity.type,
            "activityId" to activity.id,
            "taskId" to activity.taskId,
            // The server keeps habits and brushing to once a day whatever this says, and a chore it lets
            // a kid repeat needs an ID of its own each time (functions-ledger/src/handler.ts).
            "cycleId" to when {
                activity.cycleId != null -> activity.cycleId
                activity.type == "habit" || (isChore && LedgerIds.canonicalTaskId(activity.id) in LedgerIds.onceADayChoreKeys) -> null
                else -> key
            },
            "title" to activity.title,
            // Sparks need a pet to go to, and every kid has the first one.
            "petId" to (kid.fields.text("activePetId") ?: FIRST_PET),
            // Always sent, also at once: a second try after midnight has to land on the same day.
            "occurredAt" to home.now().toString(),
            "requestedTokens" to activity.coins,
            "requestedXp" to activity.xp,
            "requestedSparks" to activity.sparks,
            "requestedPetXp" to activity.petXp,
            "buffPercentTokens" to activity.petBonus.coins.takeIf { it > 0 },
            "buffPercentXp" to activity.petBonus.xp.takeIf { it > 0 },
            "photoProof" to activity.photo?.let {
                mapOf(
                    "hasPhotoProof" to true, "photoUrl" to it.url, "aiConfidence" to (it.confidence ?: 0),
                    "aiFeedback" to it.feedback, "badgeEarned" to it.badge,
                )
            },
        ).plus(more).filterValues { it != null }
        val entry = OutboxEntry(key, code, kid.id, activity.type, activity.id, activity.title, toJson(args) as JsonObject)
        val result = outbox.send(entry)
        val recorded = result?.toRecorded() ?: Recorded.Waiting
        val alreadyPaid = (recorded as? Recorded.Saved)?.alreadyPaid == true
        if (!alreadyPaid && (isChore || activity.type in LOGGED)) writeLog(key, code, kid, activity, recorded, result?.text("txnId"), moreLog)
        return recorded
    }

    /**
     * The line the web's reports, streaks and "done today" read, in the web's own shape
     * (`toggleHabitIsland` in src/state/store.js). It pays nothing.
     */
    private fun writeLog(key: String, code: String, kid: Doc, activity: Activity, recorded: Recorded, txnId: String?, more: Fields) {
        val paid = recorded as? Recorded.Saved ?: Recorded.Saved()
        val now = home.now()
        val here = now.atZone(ZoneId.systemDefault())
        val id = "compl_$key"
        val log = mapOf(
            "id" to id,
            "taskId" to (activity.taskId ?: activity.id),
            "taskTitle" to activity.title,
            "zone" to when (activity.type) {
                "task" -> "Task Forest"
                "pajamas_tidy" -> "Bedtime Sanctuary"
                "bedtime_story" -> "Today's Path"
                "ai_quest" -> "AI Spark Quests"
                "world_secret" -> "World Map Secrets"
                "world_chest" -> "World Map Chests"
                "custom_landmark" -> "World Map Landmarks"
                else -> "Habit Islands"
            },
            "heroId" to kid.id,
            "heroName" to kid.fields.text("name"),
            "completedAt" to now.toString(),
            "timestamp" to now.toEpochMilli(),
            "dateString" to DateTimeFormatter.ofPattern("M/d/yyyy", Locale.US).format(here),
            "timeString" to DateTimeFormatter.ofPattern("hh:mm a", Locale.US).format(here),
            // The web leaves the coins of a story out of its log.
            "coinsAwarded" to if (activity.type == "bedtime_story") 0 else paid.coins,
            "pointsAwarded" to activity.goldPoints,
            "xpAwarded" to paid.xp,
            "sparksAwarded" to paid.sparks,
            "status" to "pending",
            "hasPhotoProof" to activity.photo?.let { true },
            "photoUrl" to activity.photo?.url,
            "aiConfidence" to activity.photo?.let { it.confidence ?: 0 },
            "aiFeedback" to activity.photo?.feedback,
            "badgeEarned" to activity.photo?.badge?.ifEmpty { null },
            "approvalRequestId" to txnId?.let { "req_$it" },
            "approvedAt" to null,
            "rejectedAt" to null,
            "_domainUpdatedAt" to now.toString(),
        ) + more
        // Not tied to the screen: without a connection this returns only once it is sent.
        home.scope.launch {
            try {
                heroErrors { home.documents.merge("households/$code/task_logs/$id", log) }
            } catch (_: HeroException) {
                // The reports miss a line. The wallet and the parent's inbox don't depend on it.
            }
        }
    }

    private fun Fields.toRecorded(): Recorded.Saved {
        if (this["alreadyDone"] == true) return Recorded.Saved(alreadyPaid = true)
        val receipt = this["txnDoc"].asFields().orEmpty()
        val added = receipt["delta"].asFields().orEmpty()
        val level = receipt.number("levelAfter")
        return Recorded.Saved(
            coins = added.number("HABIT_TOKENS") ?: 0,
            xp = added.number("HERO_XP") ?: 0,
            sparks = added.number("PET_SPARKS") ?: 0,
            petXp = added.number("PET_XP") ?: 0,
            newLevel = level?.takeIf { it > (receipt.number("levelBefore") ?: it) }?.toInt(),
            levelCoins = receipt["metadata"].asFields()?.number("levelUpBonusTokens") ?: 0,
        )
    }
}

internal class HouseholdKid(
    home: KidHome,
    helpers: QuestHelpers,
    pets: KidPetsRepository,
    outbox: OutboxStore,
    override val online: StateFlow<Boolean>,
    disk: CoroutineContext,
    server: HomeServer,
    idToken: suspend () -> String?,
    sendLater: () -> Unit,
    looks: LookStore,
    played: PlayedStore,
    shop: KidShopRepository,
    weekOf: (kidId: String) -> Flow<Fields>,
) : KidServices {
    /** Null while another kid's wallet loads, so nobody sees someone else's coins. */
    private val anyWallet: Flow<Doc?> = home.forPlayer { path, kid ->
        home.documents.watch("$path/wallets/$kid").map { seen -> seen.value?.let { Doc(kid, it) } }.onStart { emit(null) }
    }.shareIn(home.scope, SharingStarted.WhileSubscribed(5_000, 0), 1)
    private val walletDoc: Flow<Doc> = anyWallet.filterNotNull()

    override val players: PlayerRepository = home
    override val wallet: Flow<KidWallet> = walletDoc.map { it.toKidWallet() }.distinctUntilChanged()
    private val counted = PlayedMinutes(played, home.ledger, home.account, online, home.scope, disk, home.now, sendLater)
    override val playTime: PlayTimeRepository = HouseholdPlayTime(home, walletDoc, counted)
    private val recorder =
        HouseholdActivities(home, Outbox(outbox, home.ledger, home.account, online, home.scope, disk, sendLater), counted)
    override val activities: ActivityRepository = recorder
    override val workouts: WorkoutRepository = HouseholdWorkouts(home, activities)
    override val pictureBooks: PictureBooksRepository = HouseholdPictureBooks(home, server, StorySafetyLog(home))
    private val daily = HouseholdQuests(home, activities, helpers, pets)
    override val quests: QuestRepository = daily
    override val parentTalk: ParentTalkRepository = HouseholdParentTalk(home)
    override val brushing: BrushingRepository = HouseholdBrushing(home, recorder, daily)
    override val storybook: StorybookRepository = HouseholdStorybook(home, activities, daily)
    override val storyMaker: StoryMakerRepository = HouseholdStoryMaker(home, activities, daily, storybook, StorySafetyLog(home), server, idToken, lookStore = looks)
    override val words: WordHelpRepository = ServerWordHelp(home, server, idToken)
    override val arcade: ArcadeRepository = HouseholdArcade(home, activities)
    override val learning: LearningRepository = HouseholdLearning(home, activities)
    override val spelling: SpellingPractice = PlayerSpelling(home, activities)
    override val island: IslandRepository = HouseholdIsland(home, activities, walletDoc)
    override val profile: ProfileRepository = HouseholdProfile(home)
    override val rex: RexTalkRepository = HouseholdRexTalk(home, daily, pets, shop, wallet, weekOf, server, helpers, idToken, online)
}

/** The level and the way to the next one, for the header and the profile. */
val KidWallet.level get() = LevelCurves.heroLevelFromCum(xp.coerceAtLeast(0))

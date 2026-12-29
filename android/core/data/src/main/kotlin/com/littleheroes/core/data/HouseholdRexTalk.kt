package com.littleheroes.core.data

import com.littleheroes.core.contract.FamilyWeek
import com.littleheroes.core.contract.KidWords
import com.littleheroes.core.contract.RexRules
import com.littleheroes.core.contract.SafetyKind
import com.littleheroes.core.contract.StoryRules
import com.littleheroes.core.contract.WebData
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.IOException
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.concurrent.ConcurrentHashMap

private const val AGENT_PATH = "/api/rex/agent"
private const val CHAT_PATH = "/api/rex/chat"
private const val RECORDS = 200L
private const val MAX_HISTORY = 8
private const val MAX_ACTIONS = 2
private const val WAKE_HOUR = 6

internal class HouseholdRexTalk(
    private val home: KidHome,
    private val quests: QuestRepository,
    private val shop: KidShopRepository,
    private val helpers: QuestHelpers,
    private val server: HomeServer,
    private val idToken: suspend () -> String?,
    private val safety: StorySafetyLog,
    private val online: StateFlow<Boolean>,
) : RexTalk {
    private val turnsByKidDay = ConcurrentHashMap<Pair<String, LocalDate>, Int>()
    private val sentChoresByKidDay = ConcurrentHashMap.newKeySet<Triple<String, LocalDate, String>>()
    private val turnBump = MutableStateFlow(0)

    private val minutes = flow {
        while (true) {
            emit(home.now().epochSecond / 60)
            delay(60_000)
        }
    }.distinctUntilChanged()

    private val householdSettings: Flow<Fields> = home.account.sharedLive(home.scope, DEFAULT_STOP_TIMEOUT_MILLIS) { ready ->
        home.documents.watch("households/${ready.householdCode}", "parentSettings")
            .map { it.value.orEmpty() }
    }

    private val timeZone: Flow<ZoneId> = home.account.sharedLive(home.scope, DEFAULT_STOP_TIMEOUT_MILLIS) { ready ->
        home.documents.watch("households/${ready.householdCode}/ledger_config/household", "timeZone")
            .map { zoneOf(it.value?.text("timeZone")) }
    }

    override fun status(kidId: String): Flow<RexStatus> =
        combine(householdSettings, timeZone, minutes, turnBump) { household, zone, _, _ ->
            val settings = household["parentSettings"].asFields().toRexSettings()
            val instant = home.now()
            val local = instant.atZone(zone)
            val closed = gateReason(settings, kidId, local.toLocalDate(), local.hour)
            RexStatus(
                closed = closed,
                wakeHour = WAKE_HOUR,
                voice = settings.voice,
                phrases = settings.phrases,
            )
        }.distinctUntilChanged()

    override fun week(kidId: String): Flow<RexWeek> = home.account.sharedLive(home.scope, DEFAULT_STOP_TIMEOUT_MILLIS) { ready ->
        val path = "households/${ready.householdCode}"
        val household = home.documents.watch("$path/heroes/$kidId").map { it.value.orEmpty() }
        val wallet = home.documents.watch("$path/wallets/$kidId").map { it.value.orEmpty() }
        val logs = home.documents.watchAll("$path/task_logs", orderBy = "completedAt" to true, limit = RECORDS).list { it }
        val movements = home.documents.watchHousehold(path, "movementSessionHistory").map { it.value.orEmpty() }
        val requests = home.documents.watchAll("$path/approval_requests", "status" to "pending").map { it.value }
        combine(
            combine(household, wallet, timeZone, ::Triple),
            combine(logs, movements, requests, ::Triple),
        ) { (heroDoc, walletDoc, zone), (logDocs, houseDoc, reqDocs) ->
            summarizeWeek(kidId, heroDoc, walletDoc, logDocs, houseDoc, reqDocs, zone)
        }.distinctUntilChanged()
    }

    override suspend fun say(kidId: String, message: String, history: List<RexTurn>): RexAnswer {
        val code = (home.account.value as? Account.Ready)?.householdCode ?: return RexAnswer.Offline
        val household = withTimeoutOrNull(5_000) { householdSettings.first() }.orEmpty()
        val settings = household["parentSettings"].asFields().toRexSettings()
        val avoidTopics = topicsIn(household)
        val zone = withTimeoutOrNull(2_000) { timeZone.first() } ?: ZoneId.systemDefault()
        val kid = withTimeoutOrNull(2_000) { home.kids.first() }?.find { it.id == kidId }
        val childName = kid?.name?.trim()?.ifEmpty { null } ?: "Little Hero"
        val petId = kid?.activePetId ?: "1"
        val petName = petShortName(petId)
        val seed = home.now().toEpochMilli().toInt()

        // 1. Outgoing safety check before anything leaves the device.
        val outgoing = KidWords.outgoingProblem(message, avoidTopics)
        if (outgoing != null) {
            val reason = if (outgoing == KidWords.Problem.Topic) "avoid-topic" else "instruction-text"
            safety.add(SafetyKind.MessageBlocked.key, listOf(reason))
            return RexAnswer.OtherTopic(KidWords.safeLine(petName, childName, seed))
        }

        // 2. Parent's Rex rules: on/off, Rex's bedtime, and daily chats.
        val local = home.now().atZone(zone)
        val today = local.toLocalDate()
        val closed = gateReason(settings, kidId, today, local.hour)
        if (closed != null) {
            return RexAnswer.Closed(closed, closedLine(closed, petName, childName))
        }

        // 3. Offline check before consuming a turn or making network requests.
        if (!online.value) return RexAnswer.Offline

        // Count one turn now that the gate is open and we are online.
        turnsByKidDay.compute(kidId to today) { _, prev -> (prev ?: 0) + 1 }
        turnBump.update { it + 1 }

        val token = heroErrors { idToken() }
        val headers = if (token != null) {
            mapOf("Authorization" to "Bearer $token", "X-Household-Code" to code)
        } else {
            emptyMap()
        }

        val currentQuests = withTimeoutOrNull(2_000) { quests.today.first() }.orEmpty()
        val currentShop = withTimeoutOrNull(2_000) { shop.shop(kidId).first() }
        val currentWeek = withTimeoutOrNull(2_000) { week(kidId).first() } ?: RexWeek()

        // Route 0: POST /api/rex/agent
        if (token != null) {
            val agentPayload = buildAgentPayload(
                message = message,
                kidId = kidId,
                childName = childName,
                petId = petId,
                petName = petName,
                householdCode = code,
                settings = settings,
                avoidTopics = avoidTopics,
                history = history,
                quests = currentQuests,
                shop = currentShop,
                week = currentWeek,
            )
            val agentAnswer = postJson(AGENT_PATH, headers, agentPayload)
            val agentReply = agentAnswer?.text("reply")?.takeIf { it.isNotBlank() }
            if (agentReply != null) {
                val safe = checkReply(agentReply, avoidTopics, petName, childName, seed)
                if (safe.blocked) return RexAnswer.Reply(safe.text)
                val actions = applyAgentActions(agentAnswer["actions"] as? List<*>, kidId, today, currentQuests, currentShop)
                return RexAnswer.Reply(safe.text, actions)
            }
        }

        // Route 1: POST /api/rex/chat
        if (token != null) {
            val chatPayload = mapOf(
                "message" to message,
                "heroId" to kidId,
                "childId" to kidId,
                "heroName" to childName,
                "childName" to childName,
                "householdId" to code,
                "petId" to petId,
                "appState" to mapOf(
                    "hero" to mapOf("id" to kidId, "name" to childName),
                    "parentRules" to mapOf(
                        "tone" to settings.tone.key,
                        "focusHabits" to settings.habits.map { it.key },
                        "avoidTopics" to avoidTopics,
                    ),
                ),
            )
            val chatAnswer = postJson(CHAT_PATH, headers, chatPayload)
            val parentNote = chatAnswer?.text("parentNote").orEmpty()
            val chatReply = chatAnswer?.text("reply")?.takeIf { it.isNotBlank() && !parentNote.contains("error", ignoreCase = true) }
            if (chatReply != null) {
                val safe = checkReply(chatReply, avoidTopics, petName, childName, seed)
                if (safe.blocked) return RexAnswer.Reply(safe.text)
                val suggested = chatAnswer.text("suggestedAction")?.let(::parseSuggestedAction)
                return RexAnswer.Reply(safe.text, listOfNotNull(suggested))
            }
        }

        // Route 2: chatWithPet Cloud Function fallback
        val cfReply = try {
            val cfPayload = mapOf(
                "householdCode" to code,
                "heroId" to kidId,
                "message" to message,
                "petId" to petId,
                "petName" to petName,
                "childName" to childName,
                "heroName" to childName,
                "clientHour" to local.hour,
                "timezoneOffsetMinutes" to -(zone.rules.getOffset(home.now()).totalSeconds / 60),
                "focusHabits" to settings.habits.map { it.key },
            )
            val cfRes = helpers.chatWithPet(cfPayload)
            val reply = cfRes?.text("reply")?.takeIf { it.isNotBlank() }
            if (reply != null && cfRes["offline"] != true && cfRes["fallback"] != true) reply else null
        } catch (_: Throwable) {
            null
        }
        if (cfReply != null) {
            val safe = checkReply(cfReply, avoidTopics, petName, childName, seed)
            return RexAnswer.Reply(safe.text)
        }

        return RexAnswer.Offline
    }

    private fun gateReason(settings: RexSettings, kidId: String, today: LocalDate, hour: Int): RexClosedReason? = when {
        !settings.canChat -> RexClosedReason.Resting
        hour >= settings.bedtimeHour || hour < WAKE_HOUR -> RexClosedReason.Asleep
        settings.chatsADay < RexRules.NO_LIMIT && (turnsByKidDay[kidId to today] ?: 0) >= settings.chatsADay -> RexClosedReason.OutOfTalks
        else -> null
    }

    private fun closedLine(reason: RexClosedReason, petName: String, childName: String): String = when (reason) {
        RexClosedReason.Resting -> "*Shhh...* $petName is resting! Ask a grown-up to wake them up!"
        RexClosedReason.Asleep -> "*Yawn...* $petName is fast asleep for the night! See you in the morning, $childName!"
        RexClosedReason.OutOfTalks -> "*Happy wave!* We had so much fun chatting today! Let's rest our screens and play in the real world, $childName!"
    }

    private data class CheckedReply(val text: String, val blocked: Boolean)

    private suspend fun checkReply(
        raw: String,
        avoidTopics: List<String>,
        petName: String,
        childName: String,
        seed: Int,
    ): CheckedReply {
        val checked = KidWords.reply(raw, avoidTopics)
        if (checked != null) return CheckedReply(checked, blocked = false)
        val problem = KidWords.problem(raw, avoidTopics, isSpoken = true)
        val reason = when (problem) {
            KidWords.Problem.Blocked -> "blocked-term"
            KidWords.Problem.Topic -> "avoid-topic"
            KidWords.Problem.Link -> "link"
            KidWords.Problem.Instruction -> "instruction-text"
            KidWords.Problem.Empty, KidWords.Problem.Unfinished, null -> null
        }
        if (reason != null) safety.add(SafetyKind.ReplyBlocked.key, listOf(reason))
        return CheckedReply(KidWords.safeLine(petName, childName, seed), blocked = true)
    }

    private suspend fun postJson(path: String, headers: Map<String, String>, body: Fields): Fields? = try {
        val answer = server.send(path, headers, toJson(body).toString())
        if (answer.status in 200..299) {
            parseJsonObject(answer.body.decodeToString())
        } else {
            null
        }
    } catch (_: IOException) {
        null
    }

    private suspend fun applyAgentActions(
        rawActions: List<*>?,
        kidId: String,
        today: LocalDate,
        currentQuests: List<Quest>,
        currentShop: KidShop?,
    ): List<RexAction> {
        val out = mutableListOf<RexAction>()
        for (raw in rawActions.orEmpty().take(MAX_ACTIONS)) {
            val action = raw.asFields() ?: continue
            when (action.text("type")) {
                "submit_chore" -> {
                    val choreId = action.text("choreId") ?: continue
                    val quest = currentQuests.find { it.id == choreId } ?: continue
                    val key = Triple(kidId, today, quest.id)
                    if (quest.isBrushing || !quest.canFinish || key in sentChoresByKidDay) continue
                    try {
                        quests.finish(quest)
                        sentChoresByKidDay += key
                        out += RexAction.ChoreSent(quest.id, quest.title)
                    } catch (_: HeroException) {
                        // Already sent or unavailable; skip without crashing.
                    }
                }
                "request_reward" -> {
                    val rewardId = action.text("rewardId") ?: continue
                    val treat = currentShop?.treats?.find { it.id == rewardId } ?: continue
                    // Never send a reward request until the kid taps "Yes, ask!".
                    out += RexAction.AskReward(treat.id, treat.title)
                }
                "navigate" -> {
                    val view = action.text("view") ?: continue
                    val target = mapViewToTarget(view) ?: continue
                    if (out.none { it is RexAction.OpenPage }) {
                        out += RexAction.OpenPage(target)
                    }
                }
            }
        }
        return out
    }

    private fun parseSuggestedAction(raw: String): RexAction.OpenPage? {
        val parts = raw.split(':', limit = 2)
        if (parts.size != 2 || parts[0] != "navigate") return null
        return mapViewToTarget(parts[1])?.let(RexAction::OpenPage)
    }

    private fun mapViewToTarget(view: String): RexPageTarget? = when (view) {
        "dashboard" -> RexPageTarget.Quests
        "shop" -> RexPageTarget.Shop
        "pet_sanctuary", "dino_workout" -> RexPageTarget.Pets
        "quest_map" -> RexPageTarget.Map
        "bedtime_story", "story_library" -> RexPageTarget.Stories
        "battle" -> RexPageTarget.Brushing
        else -> null
    }

    private fun buildAgentPayload(
        message: String,
        kidId: String,
        childName: String,
        petId: String,
        petName: String,
        householdCode: String,
        settings: RexSettings,
        avoidTopics: List<String>,
        history: List<RexTurn>,
        quests: List<Quest>,
        shop: KidShop?,
        week: RexWeek,
    ): Fields = mapOf(
        "message" to message,
        "petId" to petId,
        "childName" to childName,
        "householdCode" to householdCode,
        "history" to history.takeLast(MAX_HISTORY).map {
            mapOf("role" to if (it.isKid) "user" else "model", "text" to it.text.take(500))
        },
        "appState" to mapOf(
            "hero" to mapOf("id" to kidId, "name" to childName),
            "activePet" to mapOf("id" to petId, "name" to petName),
        ),
        "agentContext" to mapOf(
            "chores" to quests.take(30).map { q ->
                mapOf(
                    "id" to q.id,
                    "title" to q.title,
                    "when" to "Today",
                    "points" to q.goldPoints,
                    "status" to when (q.state) {
                        QuestState.ToDo, QuestState.TryAgain -> "to_do"
                        QuestState.Sending, QuestState.Waiting -> "waiting_for_parent"
                        QuestState.Done -> "done"
                    },
                    "needsGame" to q.isBrushing,
                )
            },
            "rewards" to mapOf(
                "points" to (shop?.points ?: 0L),
                "coins" to (shop?.coins ?: 0L),
                "rewards" to shop?.treats.orEmpty().take(30).map { t ->
                    mapOf(
                        "id" to t.id,
                        "title" to t.title,
                        "costPoints" to t.costPoints,
                        "alreadyRequested" to t.isWaiting,
                    )
                },
            ),
            "week" to mapOf(
                "choresDone" to week.choresDone,
                "streak" to week.streak,
                "readingSessions" to week.readingSessions,
                "workouts" to week.workouts,
            ),
        ),
        "parentRules" to mapOf(
            "tone" to settings.tone.key,
            "focusAreas" to settings.habits.map { it.key },
            "focusHabits" to settings.habits.map { it.key },
            "avoidTopics" to avoidTopics,
        ),
    )

    private fun summarizeWeek(
        kidId: String,
        heroDoc: Fields,
        walletDoc: Fields,
        logDocs: List<Doc>,
        houseDoc: Fields,
        reqDocs: List<Doc>,
        zone: ZoneId,
    ): RexWeek {
        val state = mapOf(
            "taskCompletionLogs" to logDocs.map { it.fields + ("id" to it.id) },
            "movementSessionHistory" to (houseDoc["movementSessionHistory"] as? List<*>).orEmpty(),
            "pendingApprovals" to reqDocs.map { it.fields + ("id" to it.id) },
        )
        val profile = heroDoc + mapOf(
            "id" to kidId,
            "points" to (walletDoc.number("goldPoints") ?: 0),
            "coins" to (walletDoc.number("coins") ?: 0),
        )
        val summary = FamilyWeek.summarize(state.asJson(), profile.asJson(), home.now(), zone)
        fun intOf(key: String) = (summary[key]?.toString()?.toDoubleOrNull()?.toInt()) ?: 0
        return RexWeek(
            choresDone = intOf("choresDone"),
            streak = intOf("streak"),
            readingSessions = intOf("readingSessions"),
            workouts = intOf("workouts"),
        )
    }

    private fun petShortName(petId: String): String =
        WebData.load("pets").jsonArray
            .map { it.jsonObject }
            .find { it["id"]?.jsonPrimitive?.content == petId }
            ?.get("shortName")?.jsonPrimitive?.content
            ?: "Rex"
}

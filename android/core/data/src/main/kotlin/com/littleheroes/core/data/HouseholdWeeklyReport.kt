package com.littleheroes.core.data

import com.google.firebase.Timestamp
import com.littleheroes.core.contract.FamilyWeek
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import java.io.IOException
import java.net.HttpURLConnection
import java.time.DateTimeException
import java.time.Instant
import java.time.ZoneId

private const val REPORT_PATH = "/api/report/weekly"

/** The server's "too many requests", which HttpURLConnection has no name for. */
private const val TOO_MANY = 429

/** `LOG_LIMIT` in src/services/domainSyncService.js. */
private const val RECORDS = 200L

internal class HouseholdWeeklyReport(
    private val documents: Documents,
    private val server: HomeServer,
    private val account: StateFlow<Account>,
    private val idToken: suspend () -> String?,
    private val session: ParentSession,
    private val family: FamilyRepository,
    private val now: () -> Instant,
    scope: CoroutineScope,
    stopTimeoutMillis: Long,
) : WeeklyReportRepository {
    /** A kid's week in the web's own words, which is what the server takes. */
    internal class Counted(val kid: Kid, val profile: Fields, val summary: JsonObject)

    /** What the counting reads. */
    internal class Inputs(
        val state: JsonObject,
        val heroes: List<Doc>,
        val kids: List<Kid>,
        val wallets: Map<String, Wallet>,
        val zone: ZoneId,
        /** The parents' settings, with the topics they blocked. */
        val settings: Fields?,
    ) {
        /** Each kid's seven days up to [at]. */
        fun count(at: Instant) = kids.map { kid ->
            val profile = heroes.find { it.id == kid.id }?.fields.orEmpty() + mapOf(
                "id" to kid.id,
                "name" to kid.name,
                "points" to (wallets[kid.id]?.goldPoints ?: 0),
                "coins" to (wallets[kid.id]?.coins ?: 0),
            )
            Counted(kid, profile, FamilyWeek.summarize(state, profile.asJson(), at, zone))
        }
    }

    private val minutes = flow {
        while (true) {
            emit(now().epochSecond / 60)
            delay(60_000)
        }
    }.distinctUntilChanged()

    internal val inputs: Flow<Inputs> = account.sharedLive(scope, stopTimeoutMillis) { home ->
        val path = "households/${home.householdCode}"
        val household = documents.watchHousehold(path, "movementSessionHistory", "parentSettings").mapNotNull { it.value }
        val lists = combine(
            documents.watchAll("$path/task_logs", orderBy = "completedAt" to true, limit = RECORDS).list { it },
            documents.watchAll("$path/approval_requests", "status" to "pending").map { it.value },
            household,
        ) { logs, requests, saved -> Triple(logs, requests, saved) }
        val zone = documents.watch("$path/ledger_config/household", "timeZone").map { zoneOf(it.value?.text("timeZone")) }
        combine(
            documents.watchAll("$path/heroes").list { it },
            family.kids,
            family.wallets,
            combine(lists, zone, ::Pair),
        ) { heroes, kids, wallets, (all, timeZone) ->
            val (logs, requests, saved) = all
            val state = mapOf(
                "taskCompletionLogs" to logs.map { it.fields },
                "movementSessionHistory" to saved["movementSessionHistory"],
                "pendingApprovals" to requests.map {
                    mapOf(
                        "kidId" to it.fields.text("heroId"),
                        "type" to if (it.fields.text("kind") == "reward") "reward" else "task",
                        "title" to it.fields.text("title"),
                    )
                },
            ).asJson()
            Inputs(state, heroes, kids, wallets, timeZone, saved["parentSettings"].asFields())
        }
    }

    private val counted: Flow<List<Counted>> = combine(inputs, minutes) { saved, _ -> saved.count(now()) }

    /** One kid's week, for Rex. */
    fun weekOf(kidId: String): Flow<Fields> = counted.mapNotNull { all -> all.find { it.kid.id == kidId }?.let { fromJson(it.summary).asFields() } }.distinctUntilChanged()

    override val weeks = counted.map { all -> all.map { it.toKidWeek() } }

    override suspend fun send() {
        val home = account.ready()
        val heroes = JsonArray(counted.first().map { it.summary })
        session.withParent(WaitingTask(ParentTask.SendReport)) {
            val token = heroErrors { idToken() } ?: throw HeroException(Reason.NotAllowed)
            val body = JsonObject(mapOf("heroes" to heroes, "householdCode" to toJson(home.householdCode))).toString()
            val answer = try {
                server.send(REPORT_PATH, mapOf("Authorization" to "Bearer $token", "X-Household-Code" to home.householdCode), body)
            } catch (_: IOException) {
                throw HeroException(Reason.Offline)
            }
            val data = parseJsonObject(answer.body.decodeToString())
            if (data?.get("ok") == true && data["sent"] == true) return@withParent
            val why = data?.text("error")
            throw HeroException(
                when (answer.status) {
                    HttpURLConnection.HTTP_UNAUTHORIZED, HttpURLConnection.HTTP_FORBIDDEN -> Reason.NotAllowed
                    TOO_MANY -> Reason.TooManyTries
                    else -> Reason.Unknown
                },
                why,
            )
        }
    }

    private fun Counted.toKidWeek(): KidWeek {
        val fields = fromJson(summary).asFields().orEmpty()
        fun count(key: String) = (fields.number(key) ?: 0).coerceIn(0, Int.MAX_VALUE.toLong()).toInt()
        return KidWeek(
            kid = kid,
            chores = count("choresDone"),
            activeDays = count("activeDays"),
            reading = count("readingSessions"),
            brushing = count("brushSessions"),
            workouts = count("workouts"),
            points = fields.number("pointsEarned") ?: 0,
            choresWaiting = count("pendingChores"),
            rewardsWaiting = (fields["pendingRewards"] as? List<*>).orEmpty().filterIsInstance<String>(),
        )
    }
}

private fun zoneOf(name: String?): ZoneId = try {
    name?.let(ZoneId::of)
} catch (_: DateTimeException) {
    null
} ?: ZoneId.of("America/New_York")

/** Firestore's times as the text the web keeps. */
private fun Any?.plain(): Any? = when (this) {
    is Timestamp -> Instant.ofEpochSecond(seconds, nanoseconds.toLong()).toString()
    is Map<*, *> -> entries.associate { it.key.toString() to it.value.plain() }
    is Iterable<*> -> map { it.plain() }
    else -> this
}

private fun Map<String, Any?>.asJson() = toJson(plain()) as JsonObject

package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.DateTimeException
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZoneOffset

/**
 * One kid's last seven days, as `summarizeHeroWeek` in shared/familyInsights.js counts them, so the
 * app, the web and the Sunday report on the family Pi say the same. FamilyWeekTest compares them.
 *
 * [state] has `taskCompletionLogs`, `movementSessionHistory` and `pendingApprovals`; [hero] is the profile.
 * The answer has the web's field names, which is what the server takes to send the report.
 */
object FamilyWeek {
    private const val DAY_MS = 24 * 60 * 60 * 1000L
    private const val DAYS = 7
    private val pictureBook = Regex("picture[\\s_-]?book|storyweaver|story_library")

    fun summarize(state: JsonObject, hero: JsonObject, now: Instant, zone: ZoneId): JsonObject {
        val end = now.toEpochMilli()
        val since = end - DAYS * DAY_MS
        fun inRange(record: JsonObject) = recordTime(record)?.let { it > since && it <= end } == true
        val id = hero.text("id")
        val logs = state.records("taskCompletionLogs").filter { it.text("heroId") == id && it.text("status") != "rejected" && inRange(it) }

        val titles = linkedMapOf<String, Int>()
        val days = mutableSetOf<LocalDate>()
        var points = 0.0
        var reading = 0
        var brushed = 0
        for (log in logs) {
            days += Instant.ofEpochMilli(recordTime(log)!!).atZone(zone).toLocalDate()
            if (log.text("status") == "approved") points += log.amount("pointsAwarded")
            if (log.text("taskId") in LedgerIds.getTaskAliasGroup("homework") && !isPictureBook(log)) reading++
            val task = log.text("taskId")
            if (task in LedgerIds.getTaskAliasGroup("morning_brush") || task in LedgerIds.getTaskAliasGroup("bedtime_brush")) brushed++
            val title = clean(log.word("taskTitle") ?: log.word("title") ?: log.word("taskId"), 40)
            if (title.isNotEmpty()) titles[title] = (titles[title] ?: 0) + 1
        }

        val battles = hero.records("dentalBattleHistory").count(::inRange)
        val workouts = state.records("movementSessionHistory").filter { it.text("heroId") == id && inRange(it) }
        val library = hero["pictureBookLibrary"] as? JsonObject
        val pending = state.records("pendingApprovals").filter { it.text("kidId") == id && (it.word("status") ?: "pending") == "pending" }

        return buildJsonObject {
            put("heroId", hero["id"] ?: JsonPrimitive(""))
            put("name", clean(hero.word("name"), 30).ifEmpty { "Little Hero" })
            put("choresDone", logs.size)
            put("activeDays", days.size)
            put("readingSessions", reading)
            put("brushSessions", maxOf(brushed, battles))
            put("workouts", workouts.size)
            put("workoutMinutes", number(workouts.sumOf { it.amount("durationMinutes") }))
            put("bedtimeStories", hero.records("bedtimeHistory").count(::inRange))
            put("pictureBooksOpened", library?.records("recentlyOpened")?.count(::inRange) ?: 0)
            put("arcadeSessions", hero.records("arcadeSessionHistory").count(::inRange))
            put("pointsEarned", number(points))
            put("pointsBalance", number(hero.amount("points")))
            put("coinsBalance", number(hero.amount("coins")))
            put("streak", number(hero.amount("streak")))
            put("pendingChores", pending.count { it.text("type") != "reward" })
            put("pendingRewards", JsonArray(pending.filter { it.text("type") == "reward" }.map { clean(it.word("title"), 40) }.filter { it.isNotEmpty() }.map(::JsonPrimitive)))
            put(
                "topChores",
                buildJsonArray {
                    titles.entries.sortedByDescending { it.value }.take(3).forEach { (title, count) ->
                        add(buildJsonObject {
                            put("title", title)
                            put("count", count)
                        })
                    }
                },
            )
        }
    }

    private fun isPictureBook(log: JsonObject): Boolean {
        if (log.text("source") in setOf("storyweaver", "picture_book") || log.text("kind") == "picture_book") return true
        val words = listOf("zone", "taskTitle", "taskId").map { log.word(it) ?: (if (it == "taskTitle") log.word("title") else null).orEmpty() }
        return pictureBook.containsMatchIn(words.joinToString(" ").lowercase())
    }

    /** When a record happened, in milliseconds, or null when it doesn't say. */
    private fun recordTime(record: JsonObject): Long? {
        for (key in listOf("timestamp", "openedAt")) {
            val value = record[key] as? JsonPrimitive ?: continue
            val number = value.content.toDoubleOrNull()
            if (!value.isString && number != null && number > 1e11) return number.toLong()
        }
        return listOf("completedAt", "dateIso", "approvedAt", "openedAt", "timestamp", "date").firstNotNullOfOrNull { key ->
            record.text(key)?.let(::parsed)
        }
    }

    private fun parsed(text: String): Long? = try {
        if (text.length == 10) LocalDate.parse(text).atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli()
        else OffsetDateTime.parse(text).toInstant().toEpochMilli()
    } catch (_: DateTimeException) {
        null
    }

    private fun clean(text: String?, length: Int): String =
        text.orEmpty().replace(Regex("\\p{Cc}"), " ").replace(Regex("\\s+"), " ").trim().take(length)

    private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content

    /** A value the web would take as a word: not missing, not empty. */
    private fun JsonObject.word(key: String): String? = (this[key] as? JsonPrimitive)?.content?.takeIf { it.isNotEmpty() && it != "null" }

    private fun JsonObject.amount(key: String): Double =
        (this[key] as? JsonPrimitive)?.content?.toDoubleOrNull()?.takeIf { it.isFinite() } ?: 0.0

    /** Whole numbers are written without a point, as the web writes them. */
    private fun number(value: Double) = if (value == Math.floor(value)) JsonPrimitive(value.toLong()) else JsonPrimitive(value)

    private fun JsonObject.records(key: String): List<JsonObject> =
        (this[key] as? JsonArray)?.mapNotNull { element: JsonElement -> element as? JsonObject }.orEmpty()
}

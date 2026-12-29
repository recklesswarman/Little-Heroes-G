package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import java.time.LocalDate
import java.time.temporal.IsoFields

/** Port of shared/ledger/goldenVillain.js and src/data/weeklyChallengesData.js. The tests compare both. */
object BrushingRules {
    const val MORNING = "morning_brush"
    const val BEDTIME = "bedtime_brush"

    /** What a golden villain pays on top. */
    val goldenCoins: Long by lazy { WebData.load("golden_villain_coins").jsonPrimitive.long }

    /** About one brush in ten. The server works out the same answer. [brush] is [MORNING] or [BEDTIME]. */
    fun isGolden(day: LocalDate, brush: String): Boolean {
        var hash = 0x811c9dc5.toInt()
        for (char in "golden:$day:$brush") hash = (hash xor char.code) * 0x01000193
        hash = (hash xor (hash ushr 15)) * 0x2c1b3c6d
        hash = (hash xor (hash ushr 12)) * 0x297a2d39
        return (hash xor (hash ushr 15)).toUInt() % 10u == 0u
    }

    /** [week] is the web's name for it, such as "2026-W52". */
    data class WeeklyChallenge(val week: String, val id: String, val target: Long, val coins: Long, val xp: Long, val sparks: Long, val title: String, val description: String)

    private val challenges: List<JsonObject> by lazy { WebData.load("weekly_challenges").jsonArray.map { it.jsonObject } }

    /** [day] in UTC, as the web counts weeks. */
    fun weeklyChallenge(day: LocalDate): WeeklyChallenge {
        val year = day.get(IsoFields.WEEK_BASED_YEAR)
        val week = day.get(IsoFields.WEEK_OF_WEEK_BASED_YEAR)
        val challenge = challenges[(year * 53 + week) % challenges.size]
        fun amount(key: String) = challenge.getValue(key).jsonPrimitive.long
        fun text(key: String) = challenge.getValue(key).jsonPrimitive.content
        return WeeklyChallenge(
            "$year-W${week.toString().padStart(2, '0')}", challenge.getValue("id").jsonPrimitive.content,
            amount("targetCount"), amount("rewardCoins"), amount("rewardXp"), amount("rewardSparks"),
            text("title"), text("description"),
        )
    }
}

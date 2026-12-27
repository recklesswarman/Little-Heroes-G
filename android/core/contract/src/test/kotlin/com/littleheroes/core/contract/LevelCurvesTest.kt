package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Test

class LevelCurvesTest {
    @Test
    fun everyLevelAndBonusMatchesTheWeb() = assertMatchesWeb("curves") { fn, args ->
        val a = args.map { it.jsonPrimitive.long }
        when (fn) {
            "heroCumXpTable" -> JsonArray(LevelCurves.heroCumXpTable(a[0].toInt()).map(::JsonPrimitive))
            "heroXpNeededForLevel" -> JsonPrimitive(LevelCurves.heroXpNeededForLevel(a[0].toInt()))
            "heroLevelFromCum" -> LevelCurves.heroLevelFromCum(a[0]).toJson()
            "heroCumFrom" -> JsonPrimitive(LevelCurves.heroCumFrom(a[0].toInt(), a[1]))
            "petCumForLevel" -> JsonPrimitive(LevelCurves.petCumForLevel(a[0].toInt()))
            "petLevelFromCum" -> LevelCurves.petLevelFromCum(a[0]).toJson()
            "petCumFrom" -> JsonPrimitive(LevelCurves.petCumFrom(a[0].toInt(), a[1]))
            "applyBuffPercent" -> JsonPrimitive(LevelCurves.applyBuffPercent(a[0], a[1], a[2]))
            "buffPercentFromObserved" -> JsonPrimitive(LevelCurves.buffPercentFromObserved(a[0], a[1], a[2]))
            else -> error("No Kotlin port of $fn")
        }
    }

    @Test
    fun constantsMatchTheWeb() {
        val web = WebData.load("constants").jsonObject
        assertEquals(web.getValue("heroLevelUpBonusTokens").jsonPrimitive.int, LevelCurves.HERO_LEVEL_UP_BONUS_TOKENS)
        assertEquals(web.getValue("petMaxLevel").jsonPrimitive.int, LevelCurves.PET_MAX_LEVEL)
    }

    private fun LevelProgress.toJson(): JsonElement = JsonObject(
        mapOf(
            "level" to JsonPrimitive(level),
            "xpIntoLevel" to JsonPrimitive(xpIntoLevel),
            "xpNext" to JsonPrimitive(xpNext),
        ),
    )
}

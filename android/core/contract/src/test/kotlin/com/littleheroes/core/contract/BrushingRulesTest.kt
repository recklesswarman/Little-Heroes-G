package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.LocalDate

class BrushingRulesTest {
    @Test
    fun goldenVillainsComeOnTheSameBrushes() = assertMatchesWeb("golden") { _, args ->
        JsonPrimitive(BrushingRules.isGolden(LocalDate.parse(args[0].jsonPrimitive.content), args[1].jsonPrimitive.content))
    }

    @Test
    fun everyWeekHasTheSameChallenge() = assertMatchesWeb("weeks") { _, args ->
        val now = BrushingRules.weeklyChallenge(LocalDate.parse(args[0].jsonPrimitive.content.take(10)))
        JsonPrimitive("${now.week} ${now.id}")
    }

    @Test
    fun aGoldenVillainPaysFiftyCoins() = assertEquals(50, BrushingRules.goldenCoins)
}

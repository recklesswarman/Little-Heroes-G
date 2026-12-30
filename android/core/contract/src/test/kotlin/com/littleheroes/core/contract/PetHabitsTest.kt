package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Test

class PetHabitsTest {
    @Test
    fun aMadeUpPetHelpsWithTheSameChoresAsOnTheWeb() = assertMatchesWeb("pet_habits") { _, args ->
        val pet = args[0].jsonObject
        JsonPrimitive(
            PetHabits.bonusPercent(
                pet["assignedHabit"]?.jsonPrimitive?.contentOrNull, pet["habitBonus"]?.jsonPrimitive?.contentOrNull,
                args[1].jsonPrimitive.content, args[2].jsonPrimitive.content,
            ),
        )
    }
}

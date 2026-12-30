package com.littleheroes.core.data

import org.junit.Assert.assertEquals
import org.junit.Test

class RoutinesTest {
    private val today = "Mon Dec 28 2026"

    @Test
    fun aReminderIsOnForItsDayAndANewerChoiceBeatsTheOldOne() {
        val routines = routinesOf(
            mapOf(
                "parentSettings" to mapOf(
                    "hygieneReminderDates" to mapOf("a" to mapOf("floss" to today, "mouthwash" to null), "b" to mapOf("floss" to "Sun Dec 27 2026")),
                ),
                "hygieneReminders" to mapOf("a" to mapOf("mouthwashDate" to today), "c" to mapOf("mouthwashDate" to today)),
            ),
            today,
        )

        assertEquals(mapOf("a" to setOf(Reminder.Floss), "b" to emptySet(), "c" to setOf(Reminder.Mouthwash)), routines.reminders)
    }

    @Test
    fun aFamilyThatChoseNothingGetsTheWebsDefaults() {
        assertEquals(Routines(120, "medium", "standard", emptyMap()), routinesOf(emptyMap(), today))
    }
}

package com.littleheroes.core.contract

import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Test
import java.time.Instant
import java.time.ZoneId

class FamilyWeekTest {
    @Test
    fun aWeekIsCountedAsOnTheWeb() = assertMatchesWeb("family_week") { _, args ->
        val options = args[2].jsonObject
        FamilyWeek.summarize(
            args[0].jsonObject,
            args[1].jsonObject,
            Instant.ofEpochMilli(options.getValue("now").jsonPrimitive.long),
            ZoneId.of(options.getValue("timeZone").jsonPrimitive.content),
        )
    }
}

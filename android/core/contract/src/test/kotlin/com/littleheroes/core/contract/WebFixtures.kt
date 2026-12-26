package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue

/** Runs every recorded web call through [call] and expects the same result, or the same refusal. */
fun assertMatchesWeb(fixture: String, call: (fn: String, args: JsonArray) -> JsonElement) {
    val cases = WebData.load(fixture).jsonArray
    assertTrue("$fixture has no cases", cases.isNotEmpty())
    for (case in cases.map { it.jsonObject }) {
        val fn = case.getValue("fn").jsonPrimitive.content
        val args = case.getValue("args").jsonArray
        val actual = try {
            call(fn, args)
        } catch (_: IllegalArgumentException) {
            null
        }
        assertEquals("$fn$args", case["result"], actual)
    }
}

package com.littleheroes.core.data

import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class KidMessagesBenchmarkTest {
    @Test
    fun `bounded kid_messages query caps document count and reduces parse and sort time across 30-day fixture`() = runTest {
        val documents = FakeDocuments()
        val kids = listOf("hero_1", "hero_2", "hero_3")
        val broadcasts = 30 * 5 // 30 days * 5 messages/day = 150 broadcasts -> 450 docs
        val expireAt = START.plusSeconds(86_400L * 30).toString()

        for (broadcast in 1..broadcasts) {
            val sentAt = START.minusSeconds((broadcasts - broadcast) * 3_600L).toString()
            for (kid in kids) {
                documents.put(
                    "$HOME/kid_messages/day_${broadcast.toString().padStart(3, '0')}_$kid",
                    "heroId" to kid,
                    "text" to "Daily note $broadcast",
                    "forEveryone" to true,
                    "sentAt" to sentAt,
                    "expireAt" to expireAt,
                )
            }
        }

        val unboundedDocs = documents.watchAll("$HOME/kid_messages").first().value
        val limit = messageWindowLimit(kids.size)
        val boundedDocs = documents.watchAll("$HOME/kid_messages", orderBy = "sentAt" to true, limit = limit).first().value

        assertEquals(450, unboundedDocs.size)
        assertTrue("Expected bounded doc count <= 40, got ${boundedDocs.size}", boundedDocs.size <= 40)
        assertEquals(40, boundedDocs.size)

        fun parseAndSort(docs: List<Doc>): List<KidMessage> =
            docs.mapNotNull { it.toMessage(START) }.sortedByDescending { it.sentAt }

        val unboundedTop10 = parseAndSort(unboundedDocs).groupBy { it.sentAt to it.text }.keys.take(10)
        val boundedTop10 = parseAndSort(boundedDocs).groupBy { it.sentAt to it.text }.keys.take(10)
        assertEquals(unboundedTop10, boundedTop10)

        // Warm up JIT before measuring parse + sort runtime.
        repeat(50) {
            parseAndSort(unboundedDocs)
            parseAndSort(boundedDocs)
        }

        val iterations = 200
        val unboundedStart = System.nanoTime()
        repeat(iterations) { parseAndSort(unboundedDocs) }
        val unboundedNanos = System.nanoTime() - unboundedStart

        val boundedStart = System.nanoTime()
        repeat(iterations) { parseAndSort(boundedDocs) }
        val boundedNanos = System.nanoTime() - boundedStart

        println(
            "KidMessagesBenchmark: unbounded=${unboundedDocs.size} docs (${unboundedNanos / 1_000_000.0} ms), " +
                "bounded=${boundedDocs.size} docs (${boundedNanos / 1_000_000.0} ms)",
        )
        assertTrue(
            "Expected bounded parse+sort ($boundedNanos ns) to be faster than unbounded ($unboundedNanos ns)",
            boundedNanos < unboundedNanos,
        )
    }
}

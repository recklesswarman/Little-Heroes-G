package com.littleheroes.core.data

/** One of the report's four parts. */
data class Pillar(val kind: PillarKind, val achievement: String, val tip: String)

enum class PillarKind { Routines, Learning, Hygiene, Feelings }

/** A week written up by the server's AI. */
data class Coaching(
    val summary: String,
    val milestone: String,
    val nextWeek: String,
    val pillars: List<Pillar>,
    /** Focus habits it suggests, by the web's short names. */
    val habits: List<String>,
    /** A family reward it suggests, or empty. */
    val reward: String,
)

/**
 * The web's AI helpers for parents. Both send the family's week to the server, so they run only when
 * a parent asks. Nothing is made up on the device: without an answer they throw.
 */
interface CoachRepository {
    /** [kidId] null means all kids. [weeksAgo] 0 is the last seven days. */
    suspend fun write(kidId: String?, weeksAgo: Int): Coaching

    suspend fun ask(question: String): String

    /** Adds a focus habit to what this kid works on. Asks for the PIN. */
    suspend fun addFocusHabit(kid: Kid, habit: String)
}

package com.littleheroes.core.data

import com.littleheroes.core.contract.LearningLevel
import kotlinx.coroutines.flow.Flow
import java.time.Instant

/** What a learning game trains. Each has a level of its own that moves with the kid. */
enum class SkillArea(internal val key: String) { Math("math"), Reading("reading"), Other("general") }

/** How well a kid knows one skill, as in recordSkillAttempt of src/services/adaptiveMasteryEngine.js. */
data class Skill(
    /** 0 to 100. */
    val mastery: Int = 0,
    val tries: Int = 0,
    val right: Int = 0,
    val misses: Int = 0,
    /** Right the first time, in a row. */
    val streak: Int = 0,
    val reviewDays: Double = 1.0,
    val reviewAt: Instant? = null,
) {
    val needsWork get() = tries > 0 && (mastery < 65 || (misses > 0 && streak == 0))
    fun isDue(now: Instant) = reviewAt != null && reviewAt <= now
}

/** What learning games know about the kid who is playing. */
data class Learner(
    val levels: Map<SkillArea, LearningLevel>,
    /** The games may get harder or easier by themselves. A parent can turn this off. */
    val adapts: Boolean = true,
    /** By the standard's code, such as `RF.K.1.d`, or `realm:` and a game's ID. */
    val skills: Map<String, Skill> = emptyMap(),
    /** Letters the kid has listened to. */
    val letters: Set<String> = emptySet(),
    /** Stars from 1 to 3, by game. */
    val stars: Map<String, Int> = emptyMap(),
    /** What a parent doesn't want in stories and games. */
    val blockedTopics: List<String> = emptyList(),
    /** What the kid likes, as their parent wrote it down. */
    val interests: List<String> = emptyList(),
)

/** Learning games of the kid who is playing. They stay open at bedtime and use no play minutes. */
interface LearningRepository {
    val learner: Flow<Learner>

    /** Shows at once and is sent when there is a connection, like all of these. */
    fun answered(skill: String, firstTry: Boolean)
    fun levelMoved(area: SkillArea, level: LearningLevel)
    fun heardLetter(letter: String)

    /** A game of the Math Lab was opened. [skills] are what it trains. */
    fun openedMathGame(game: String, skills: List<String>)

    /** Keeps the stars and pays the round. [activity] is the web's name for the pay, such as `world_quiz_number_galaxy`. */
    suspend fun finish(round: LearningRound): Earned
}

data class LearningRound(
    val game: String,
    val activity: String,
    val title: String,
    /** Made once per round and kept when trying again, so it can't pay twice. */
    val roundId: String,
    /** Right the first time. */
    val right: Int,
    val questions: Int,
) {
    val stars: Int get() = starsFor(right, questions)
}

fun starsFor(right: Int, questions: Int): Int {
    val part = right.toDouble() / questions.coerceAtLeast(1)
    return if (part >= 0.9) 3 else if (part >= 0.6) 2 else 1
}

package com.littleheroes.core.data

import com.littleheroes.core.contract.LearningLevel
import kotlinx.coroutines.flow.Flow

/** What the arcade knows about the kid who is playing. */
data class ArcadeKid(
    /** How hard games are. A parent sets it. */
    val level: LearningLevel = LearningLevel.Medium,
    /** The three best scores of each big game, best first. */
    val bestScores: Map<String, List<Int>> = emptyMap(),
)

/** What really arrived in the wallet, after every limit. */
data class Earned(
    val coins: Int = 0,
    val sparks: Int = 0,
    val petXp: Int = 0,
    val heroXp: Int = 0,
    /** Gold points that wait for a parent's yes. */
    val pointsWaiting: Int = 0,
    /** The same dance still waits for a parent, so this one pays nothing. */
    val waitsForParent: Boolean = false,
    /** Safe on this tablet and sent later, so nobody knows yet how much it will be. */
    val onItsWay: Boolean = false,
)

/** One finished round of a big arcade game. */
data class BigRound(
    /** The web's name, such as `starlight_runner`. */
    val game: String,
    /** Made once per round and kept when trying again, so it can't pay twice. */
    val roundId: String,
    val score: Int,
    val level: LearningLevel,
    val cleared: Boolean,
    /** Bedtime or the end of the play minutes stopped it, so it says nothing about how hard the game was. */
    val stoppedByLock: Boolean = false,
)

/**
 * Games and dances of the kid who is playing. Whether games are open, and minutes, are in
 * [PlayTimeRepository]. Every `finish` is safe to try again with the same round.
 */
interface ArcadeRepository {
    val kid: Flow<ArcadeKid>

    /** Pays the round and keeps its score. */
    suspend fun finishBigGame(round: BigRound): Earned

    /** [game] is the web's name, such as `memory_match`. */
    suspend fun finishQuickGame(game: String, roundId: String, coins: Int, petXp: Int): Earned

    /** [dance] is the web's routine, such as `morning_wake_up`. */
    suspend fun finishDance(dance: String, title: String, roundId: String): Earned
}

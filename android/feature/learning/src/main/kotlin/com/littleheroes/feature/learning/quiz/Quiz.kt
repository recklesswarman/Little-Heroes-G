package com.littleheroes.feature.learning.quiz

import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.data.Learner
import com.littleheroes.core.data.Skill
import java.time.Instant
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.random.Random

/** Why a question is in the round. */
enum class Turn { Normal, Again, WarmUp, Challenge }

data class Asked(val question: Question, val level: LearningLevel, val skill: String, val turn: Turn = Turn.Normal)

/** What an answer changed. */
data class Answered(
    val isRight: Boolean,
    val firstTry: Boolean,
    /** The level the kid moved to, if they did. */
    val movedTo: LearningLevel? = null,
)

/**
 * One round, ported from createAdaptiveSession in src/services/adaptiveMasteryEngine.js. A missed
 * question comes back once. Three right answers in a row bring a harder question, and missing one
 * skill twice brings an easier one. The caller asks for the next question with [next].
 */
class Quiz(
    private val game: LearningGame,
    private val learner: Learner,
    private val pet: String,
    now: Instant,
    count: Int = Int.MAX_VALUE,
    private val random: Random = Random.Default,
) {
    private val start = learner.levels.getValue(game.area)
    var level = start
        private set
    var queue: List<Asked> = pick(now, count)
        private set
    var at = 0
        private set

    /** Answers that were wrong for the question now. */
    var wrong: Set<Int> = emptySet()
        private set
    var isAnswered = false
        private set
    private var streak = 0

    /** Right the first time, without the ones that came back. */
    var right = 0
        private set
    val questions = queue.size
    val now get() = queue[at]
    val isLast get() = at == queue.lastIndex
    private val used = mutableSetOf<String>()
    private val cameBack = mutableSetOf<Question>()
    private val misses = mutableMapOf<String, Int>()

    fun answer(answer: Int): Answered? {
        if (isAnswered || answer in wrong || answer !in now.question.answers.indices) return null
        return if (answer == now.question.right) passed() else {
            wrong = wrong + answer
            missed()
        }
    }

    /** Also for the Read-Along, where the answer is a sentence read out loud. */
    fun missed(): Answered {
        val asked = now
        val isFirst = !missedNow
        missedNow = true
        streak = 0
        if (isFirst && cameBack.add(asked.question)) {
            queue = queue.toMutableList().apply { add(minOf(size, at + 3), asked.copy(turn = Turn.Again)) }
        }
        val count = (misses[asked.skill] ?: 0) + 1
        misses[asked.skill] = count
        val easier = LearningLevel.entries.getOrNull(level.ordinal - 1)
        if (!learner.adapts || count < 2 || easier == null) return Answered(isRight = false, firstTry = false)
        level = easier
        bringIn(easier, Turn.WarmUp)
        return Answered(isRight = false, firstTry = false, movedTo = easier)
    }

    fun passed(): Answered {
        isAnswered = true
        val firstTry = !missedNow
        if (!firstTry) {
            streak = 0
            return Answered(isRight = true, firstTry = false)
        }
        if (now.turn != Turn.Again) right++
        streak++
        val harder = LearningLevel.entries.getOrNull(level.ordinal + 1)
        if (!learner.adapts || streak < 3 || harder == null) return Answered(isRight = true, firstTry = true)
        level = harder
        streak = 0
        bringIn(harder, Turn.Challenge)
        return Answered(isRight = true, firstTry = true, movedTo = harder)
    }

    private var missedNow = false

    /** @return false when the round is over. */
    fun next(): Boolean {
        if (isLast) return false
        at++
        wrong = emptySet()
        isAnswered = false
        missedNow = false
        return true
    }

    /** In place of the question that would come next, so a round doesn't get longer. */
    private fun bringIn(from: LearningLevel, turn: Turn) {
        if (isLast) return
        val fresh = game.questionsFor(from, learner.blockedTopics, pet).firstOrNull { it.text + it.sentence !in used } ?: return
        used += fresh.text + fresh.sentence
        queue = queue.toMutableList().also { it[at + 1] = Asked(fresh, from, game.skillOf(fresh), turn) }
    }

    /** What is hard for the kid comes first, then what is due, new or half known. One in five is already known. */
    private fun pick(now: Instant, count: Int): List<Asked> {
        val all = game.questionsFor(start, learner.blockedTopics, pet).map { Asked(it, start, game.skillOf(it)) }
        val total = count.coerceIn(1, all.size)
        fun Asked.skill() = learner.skills[skill] ?: Skill()
        val kinds = all.groupBy { asked ->
            val skill = asked.skill()
            when {
                skill.tries == 0 -> Kind.New
                skill.needsWork -> Kind.Hard
                skill.isDue(now) -> Kind.Due
                skill.mastery >= 80 -> Kind.Known
                else -> Kind.HalfKnown
            }
        }
        val known = kinds[Kind.Known].orEmpty().shuffled(random)
        val others = kinds[Kind.Hard].orEmpty().sortedBy { it.skill().mastery } +
            kinds[Kind.Due].orEmpty().sortedBy { it.skill().reviewAt } +
            kinds[Kind.New].orEmpty().shuffled(random) +
            kinds[Kind.HalfKnown].orEmpty().sortedBy { it.skill().mastery }
        val forKnown = if (known.isEmpty()) 0 else max(1, (total * 0.2).roundToInt()).coerceAtMost(known.size)
        val picked = others.take(total - forKnown)
        val filled = picked + known.take(total - picked.size)
        return filled + others.drop(picked.size).take(total - filled.size)
    }

    private enum class Kind { Hard, Due, New, HalfKnown, Known }
}

package com.littleheroes.core.testing

import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.data.Earned
import com.littleheroes.core.data.Learner
import com.littleheroes.core.data.LearningRepository
import com.littleheroes.core.data.LearningRound
import com.littleheroes.core.data.SkillArea
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update

/** A kid at the middle level who has listened to 14 letters. */
class FakeLearning(private val services: FakeKidServices, private val record: (String) -> Unit) : LearningRepository {
    override val learner = MutableStateFlow(
        Learner(SkillArea.entries.associateWith { LearningLevel.Medium }, letters = ('A'..'N').map { it.toString() }.toSet()),
    )

    /** What the next round pays. */
    var pay = Earned(coins = 25, heroXp = 20)

    override fun answered(skill: String, firstTry: Boolean) = record("answered $skill $firstTry")

    override fun levelMoved(area: SkillArea, level: LearningLevel) {
        record("levelMoved $area $level")
        learner.update { it.copy(levels = it.levels + (area to level)) }
    }

    override fun heardLetter(letter: String) {
        record("heardLetter $letter")
        learner.update { it.copy(letters = it.letters + letter) }
    }

    override fun openedMathGame(game: String, skills: List<String>) = record("openedMathGame $game")

    override suspend fun finish(round: LearningRound): Earned {
        record("finish ${round.activity} ${round.right} of ${round.questions}")
        learner.update { it.copy(stars = it.stars + (round.game to maxOf(it.stars[round.game] ?: 0, round.stars))) }
        return if (services.online.value) pay else Earned(onItsWay = true)
    }
}

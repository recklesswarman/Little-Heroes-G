package com.littleheroes.feature.learning.math

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.ui.graphics.Color
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.contract.WebData
import com.littleheroes.core.data.Learner
import com.littleheroes.core.data.Skill
import com.littleheroes.core.data.SkillArea
import com.littleheroes.feature.learning.R
import com.littleheroes.feature.learning.quiz.Question
import com.littleheroes.feature.learning.quiz.QuizSafety
import com.littleheroes.feature.learning.quiz.byLevel
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.time.Instant

/** The PhET games of shared/phetSims.js. [id] is also PhET's own name. */
internal enum class MathSim(
    val id: String,
    @param:StringRes val title: Int,
    @param:StringRes val text: Int,
    @param:StringRes val grade: Int,
    @param:DrawableRes val picture: Int,
    val back: Color,
) {
    NumberPlay("number-play", R.string.math_number_play, R.string.math_number_play_text, R.string.math_number_play_grade, R.drawable.learning_sim_number_play, Color(0xFF1D5F86)),
    MakeATen("make-a-ten", R.string.math_make_ten, R.string.math_make_ten_text, R.string.math_make_ten_grade, R.drawable.learning_sim_make_ten, Color(0xFF1C6B4A)),
    NumberCompare("number-compare", R.string.math_compare, R.string.math_compare_text, R.string.math_compare_grade, R.drawable.learning_sim_compare, Color(0xFF6B3A24)),
    Fractions("fractions-intro", R.string.math_fractions, R.string.math_fractions_text, R.string.math_fractions_grade, R.drawable.learning_sim_fractions, Color(0xFF7A4A10)),
    ;

    /** What it trains, from the web's MATH_SIM_STANDARDS. */
    val skills: List<String> get() = standards.getValue(id)

    /** Everything it needs is in one file, and nothing else may be opened. */
    val folder get() = "/sims/html/$id/"
    val address get() = "https://$HOST${folder}latest/${id}_all.html"

    private val isForSmall get() = this != Fractions

    companion object {
        const val HOST = "phet.colorado.edu"

        private val standards by lazy {
            WebData.load("math_sim_standards").jsonObject.mapValues { (_, list) -> list.jsonArray.map { it.jsonPrimitive.content } }
        }

        fun of(id: String?): MathSim? = entries.find { it.id == id }

        /** The one to try now, as in rankMathSims of adaptiveMasteryEngine.js. Null when a parent wants no advice. */
        fun best(learner: Learner, now: Instant): MathSim? {
            if (!learner.adapts) return null
            val isSmall = learner.levels[SkillArea.Math] != LearningLevel.Hard
            return entries.minWith(
                compareBy(
                    { !it.needsPractice(learner, now) },
                    { sim -> sim.skills.minOf { learner.skills[it]?.mastery ?: 0 } },
                    { sim -> sim.skills.sumOf { learner.skills[it]?.mastery ?: 0 } },
                    // Fractions are for the big ones, and so is Make a Ten.
                    { if (isSmall) !it.isForSmall else it != Fractions && it != MakeATen },
                ),
            )
        }
    }
}

internal fun MathSim.needsPractice(learner: Learner, now: Instant): Boolean =
    skills.any { code -> learner.skills[code]?.let { it.isDue(now) || (it.tries > 0 && it.mastery < 65) } == true }

private val quickChecks by lazy { WebData.load("math_quick_checks").jsonObject.mapValues { (_, levels) -> levels.jsonObject.byLevel() } }

/** The web's short questions beside [sim]: what is hard or due first, then what is new, and what is known last. */
internal fun quickQuestions(sim: MathSim, learner: Learner, pet: String, now: Instant): List<Question> {
    val level = learner.levels.getValue(SkillArea.Math)
    fun skill(question: Question) = learner.skills[question.standard] ?: Skill()
    return QuizSafety.allowed(quickChecks.getValue(sim.id).getValue(level), learner.blockedTopics, pet) { QuizSafety.neutral(SkillArea.Math, level) }
        .sortedWith(
            compareBy(
                {
                    val skill = skill(it)
                    if (skill.isDue(now) || (skill.tries > 0 && skill.mastery < 65)) 0 else if (skill.tries == 0) 1 else if (skill.mastery < 80) 2 else 3
                },
                { if (skill(it).tries > 0) skill(it).mastery else 0 },
            ),
        )
}

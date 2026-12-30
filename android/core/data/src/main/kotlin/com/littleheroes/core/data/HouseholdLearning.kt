package com.littleheroes.core.data

import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.contract.PictureBooks
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNot
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import java.time.Instant
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/**
 * Progress lives on the household, in `gameProgress` by kid, in the shape that
 * src/services/adaptiveMasteryEngine.js reads and writes.
 */
internal class HouseholdLearning(private val home: KidHome, private val activities: ActivityRepository) : LearningRepository {
    private class Saved(val kidId: String, val progress: Fields, val settings: Fields?)

    private val saved = home.forPlayer { path, kid ->
        home.documents.watch(path, PROGRESS, "parentSettings").filterNot { it.value == null && it.fromCache }
            .map { Saved(kid, it.value?.get(PROGRESS).asFields()?.get(kid).asFields().orEmpty(), it.value?.get("parentSettings").asFields()) }
    }.stateIn(home.scope, SharingStarted.WhileSubscribed(5_000, 0), null)

    override val learner: Flow<Learner> = combine(saved.filterNotNull(), home.hero) { saved, hero ->
        learnerOf(hero, saved.progress, saved.settings)
    }.distinctUntilChanged()

    /** Of the kid who plays now, or nothing when it hasn't loaded: then nothing may be written over it. */
    private fun progress(): Saved? = saved.value?.takeIf { it.kidId == home.playingKid().id }

    override fun answered(skill: String, firstTry: Boolean) {
        val saved = progress() ?: return
        val skills = saved.progress["skills"].asFields().orEmpty()
        val before = skills[skill].asFields()
        // The whole map: a skill's name has dots in it, which would lead into further maps.
        write(saved, "skills" to skills + (skill to before.toSkill().after(firstTry, home.now()).toFields(home.now())))
    }

    override fun levelMoved(area: SkillArea, level: LearningLevel) {
        val saved = progress() ?: return
        if (saved.progress["autoAdaptive"] == false) return
        write(saved, "tiers.${area.key}" to level.key, "tierStamps.${area.key}" to home.now().toEpochMilli())
    }

    override fun heardLetter(letter: String) {
        val saved = progress() ?: return
        val heard = saved.progress["labs"].asFields()?.get("letters").asFields()?.number(letter) ?: 0
        write(saved, "labs.letters.$letter" to heard + 1, "skills" to saved.met(LETTER_SKILLS, by = 3))
    }

    override fun openedMathGame(game: String, skills: List<String>) {
        val saved = progress() ?: return
        val opened = saved.progress["labs"].asFields()?.get("mathSims").asFields()?.get(game).asFields()?.number("count") ?: 0
        write(saved, "labs.mathSims.$game" to mapOf("count" to opened + 1, "lp" to home.now().toEpochMilli()), "skills" to saved.met(skills, by = 6))
    }

    /** Only listening or playing around never makes a skill look known (PRACTICE_FAMILIARITY_FLOOR). */
    private fun Saved.met(names: List<String>, by: Int): Fields {
        val skills = progress["skills"].asFields().orEmpty()
        return skills + names.associateWith { name ->
            val before = skills[name].asFields().orEmpty()
            val mastery = before.number("m") ?: 0
            before.toSkill().toFields(home.now()) + ("m" to if (mastery < MET) min(MET, mastery + by) else mastery)
        }
    }

    override suspend fun finish(round: LearningRound): Earned {
        keepStars(round)
        return activities.pay(round)
    }

    private val starred = mutableSetOf<String>()

    private fun keepStars(round: LearningRound) {
        if (!starred.add(round.roundId)) return // A second try to get paid.
        val now = home.now()
        progress()?.let { saved ->
            write(saved, "games.${round.game}" to saved.progress["games"].asFields()?.get(round.game).asFields().after(round, now))
        }
        val mastery = home.playingKid().fields["gameMasteryMap"].asFields()
        home.updateHero(mapOf("gameMasteryMap.${round.game}" to mastery?.get(round.game).asFields().after(round, now)))
    }

    private fun write(saved: Saved, vararg changes: Pair<String, Any?>) {
        val path = "households/${home.account.ready().householdCode}"
        val fields = changes.associate { (name, value) -> "$PROGRESS.${saved.kidId}.$name" to value }
        home.scope.launch {
            try {
                heroErrors { home.documents.update(path, fields) }
            } catch (_: HeroException) {
                // Firestore has already put back what the server refused. The round itself is still paid.
            }
        }
    }

    private companion object {
        const val PROGRESS = "gameProgress"
        const val MET = 20L
        val LETTER_SKILLS = listOf("RF.K.1.d", "RF.K.3.a")
    }
}

/** 25 coins and 20 XP a round, as on the web. The server pays at most 20 rounds a day, for all learning games together. */
internal suspend fun ActivityRepository.pay(round: LearningRound): Earned {
    val activity = Activity.play("world_map", round.activity, round.title, coins = 25, xp = 20, roundId = "quiz_${round.roundId}")
    return try {
        when (val answer = record(activity)) {
            is Recorded.Saved -> Earned(answer.coins.toInt(), answer.sparks.toInt(), answer.petXp.toInt(), answer.xp.toInt())
            Recorded.Waiting -> Earned(onItsWay = true)
        }
    } catch (e: HeroException) {
        if (e.serverMessage.orEmpty().startsWith("daily cap reached")) Earned() else throw e
    }
}

internal fun learnerOf(hero: Fields, progress: Fields, settings: Fields?): Learner {
    val adapts = progress["autoAdaptive"] != false
    val tiers = progress["tiers"].asFields().orEmpty()
    val general = Doc("", hero).level()
    // A level for reading alone goes before the one for all games.
    val reading = hero.text("readingLevel")?.let { LearningLevel.of(null, it, null) } ?: general
    return Learner(
        levels = SkillArea.entries.associateWith { area ->
            val set = if (area == SkillArea.Reading) reading else general
            val moved = LearningLevel.entries.find { it.key == tiers.text(area.key) }.takeIf { adapts }
            // What a parent set is the least.
            maxOf(set, moved ?: set)
        },
        adapts = adapts,
        skills = progress["skills"].asFields().orEmpty().mapValues { (_, skill) -> skill.asFields().toSkill() },
        letters = progress["labs"].asFields()?.get("letters").asFields().orEmpty().keys +
            (hero["practicedLetters"] as? List<*>).orEmpty().filterIsInstance<String>(),
        stars = progress["games"].asFields().orEmpty().mapValues { (_, game) -> game.asFields()?.number("stars")?.toInt() ?: 0 },
        blockedTopics = settings.toFamilyStories().blockedTopics,
        interests = PictureBooks.interests((hero["interests"] as? List<*>).orEmpty().filterIsInstance<String>()),
    )
}

internal fun Fields?.toSkill(): Skill {
    val saved = this.orEmpty()
    fun count(key: String) = (saved.number(key) ?: 0).coerceIn(0, Int.MAX_VALUE.toLong()).toInt()
    return Skill(
        mastery = count("m").coerceAtMost(100), tries = count("a"), right = count("c"), misses = count("ms"), streak = count("s"),
        reviewDays = ((saved["iv"] as? Number)?.toDouble() ?: 1.0).coerceAtLeast(0.25),
        reviewAt = saved.number("nr")?.takeIf { it > 0 }?.let(Instant::ofEpochMilli),
    )
}

private val REVIEW_DAYS = listOf(1.0, 2.0, 4.0, 7.0, 14.0, 30.0)
private const val DAY_MS = 86_400_000

internal fun Skill.after(firstTry: Boolean, now: Instant): Skill {
    val next = if (firstTry) {
        val gain = if (tries == 0) 75 else max(8, ((100 - mastery) * 0.38).roundToInt())
        copy(
            right = right + 1, streak = streak + 1, mastery = min(100, if (tries == 0) gain else mastery + gain),
            reviewDays = REVIEW_DAYS[streak.coerceAtMost(REVIEW_DAYS.lastIndex)],
        )
    } else {
        copy(misses = misses + 1, streak = 0, mastery = if (tries == 0) 25 else max(5, (mastery * 0.72).roundToInt()), reviewDays = 0.25)
    }
    return next.copy(tries = tries + 1, reviewAt = now.plusMillis((next.reviewDays * DAY_MS).roundToLong()))
}

internal fun Skill.toFields(now: Instant): Fields = mapOf(
    "m" to mastery.toLong(), "a" to tries.toLong(), "c" to right.toLong(), "ms" to misses.toLong(), "s" to streak.toLong(),
    "iv" to reviewDays, "nr" to (reviewAt?.toEpochMilli() ?: 0L), "lp" to now.toEpochMilli(),
)

private fun Fields?.after(round: LearningRound, now: Instant): Fields {
    val before = this.orEmpty()
    return before + mapOf(
        "stars" to max(before.number("stars") ?: 0, round.stars.toLong()),
        "completedCount" to (before.number("completedCount") ?: 0) + 1,
        "highScore" to max(before.number("highScore") ?: 0, round.right.toLong()),
        "lastScore" to round.right.toLong(),
        "lastMaxScore" to round.questions.toLong(),
        "lastPlayed" to now.toString(),
    )
}

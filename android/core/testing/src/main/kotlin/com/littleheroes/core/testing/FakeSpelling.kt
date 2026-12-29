package com.littleheroes.core.testing

import com.littleheroes.core.contract.SpellingGame
import com.littleheroes.core.contract.SpellingRules
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.KidSpelling
import com.littleheroes.core.data.Skill
import com.littleheroes.core.data.SpellingAnswer
import com.littleheroes.core.data.SpellingRepository
import com.littleheroes.core.data.SpellingSettings
import com.littleheroes.core.data.SpellingTest
import com.littleheroes.core.data.SpellingWeek
import com.littleheroes.core.data.SpellingWord
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import java.time.Instant

/** The made-up words of the sketch. */
class FakeSpelling(private val now: Instant, private val record: suspend (String) -> Unit) : SpellingRepository {
    private var ids = 0
    private fun daysAgo(days: Long) = now.minusSeconds(days * 86_400)

    private val knows = Skill(mastery = 85, tries = 2, right = 2, streak = 2)
    private val almost = Skill(mastery = 75, tries = 1, right = 1, streak = 1)
    private val tricky = Skill(mastery = 25, tries = 1, misses = 1)

    private fun words(vararg all: Pair<String, Skill>) = all.map { (text, skill) -> SpellingWord("w${++ids}", text, skill = skill) }

    private fun test(id: String, at: Instant, vararg missed: Pair<String, String>) =
        SpellingTest(id, at, thisWeek.map { SpellingAnswer(it.text, missed.toMap()[it.text] ?: it.text) })

    private val thisWeek = words(
        "because" to tricky, "friend" to almost, "they" to knows, "could" to almost, "little" to knows, "night" to knows,
        "said" to knows, "water" to knows, "again" to Skill(), "school" to tricky, "happy" to knows, "play" to knows,
    )

    override val lists = MutableStateFlow(
        mapOf(
            "hero_1" to KidSpelling(
                week = SpellingWeek("week_4", daysAgo(4), thisWeek),
                past = listOf(
                    SpellingWeek(
                        "week_3", daysAgo(11),
                        words(
                            "jump" to knows, "house" to knows, "made" to knows, "very" to tricky, "green" to knows,
                            "want" to knows, "found" to almost, "right" to knows, "stop" to knows, "when" to knows,
                        ),
                    ),
                    SpellingWeek("week_2", daysAgo(18), words("funny" to knows, "blue" to almost, "about" to knows)),
                ),
                tests = listOf(
                    test("test_3", daysAgo(1), "because" to "becuse", "school" to ""),
                    test("test_2", daysAgo(3), "because" to "becos", "friend" to "frend", "could" to "cud", "again" to "agen"),
                    test("test_1", daysAgo(14), "because" to "bcos"),
                ),
            ),
            "hero_2" to KidSpelling(),
        ),
    )

    private suspend fun change(call: String, kid: Kid, to: KidSpelling.() -> KidSpelling) {
        record(call)
        lists.update { all -> all + (kid.id to (all[kid.id] ?: KidSpelling()).to()) }
    }

    private fun SpellingWeek?.with(words: List<String>): SpellingWeek {
        val before = this?.words.orEmpty()
        val new = words.filter { text -> before.none { SpellingRules.key(it.text) == SpellingRules.key(text) } }
        return SpellingWeek(this?.id ?: "week_${++ids}", this?.startedAt ?: now, before + words(*new.map { it to Skill() }.toTypedArray()))
    }

    private fun KidSpelling.closed() = listOfNotNull(week?.takeIf { it.words.isNotEmpty() }) + past

    private fun KidSpelling.edit(week: SpellingWeek, change: (List<SpellingWord>) -> List<SpellingWord>) = copy(
        week = this.week?.let { if (it.id == week.id) it.copy(words = change(it.words)) else it },
        past = past.map { if (it.id == week.id) it.copy(words = change(it.words)) else it }.filter { it.words.isNotEmpty() },
    )

    override suspend fun addWords(kids: List<Kid>, words: List<String>) {
        record("addWords ${kids.map { it.id }} $words")
        lists.update { all -> all + kids.associate { kid -> kid.id to (all[kid.id] ?: KidSpelling()).run { copy(week = week.with(words)) } } }
    }

    override suspend fun changeWord(kid: Kid, week: SpellingWeek, word: SpellingWord, text: String, hint: String) =
        change("changeWord ${kid.id} ${week.id} ${word.text} $text $hint", kid) {
            edit(week) { words -> words.map { if (it.id == word.id) it.copy(text = text, hint = hint) else it } }
        }

    override suspend fun removeWord(kid: Kid, week: SpellingWeek, word: SpellingWord) =
        change("removeWord ${kid.id} ${week.id} ${word.text}", kid) { edit(week) { words -> words.filterNot { it.id == word.id } } }

    override suspend fun startNewWeek(kid: Kid, week: SpellingWeek, keepTricky: Boolean) =
        change("startNewWeek ${kid.id} ${week.id} $keepTricky", kid) {
            copy(week = SpellingWeek("week_${++ids}", now, if (keepTricky) week.tricky else emptyList()), past = closed())
        }

    override suspend fun useAgain(kid: Kid, week: SpellingWeek) =
        change("useAgain ${kid.id} ${week.id}", kid) { copy(week = week.copy(startedAt = now), past = closed().filterNot { it.id == week.id }) }

    override suspend fun deleteWeek(kid: Kid, week: SpellingWeek) =
        change("deleteWeek ${kid.id} ${week.id}", kid) { copy(past = past.filterNot { it.id == week.id }) }

    override suspend fun copyWords(from: Kid, to: Kid, replace: Boolean) {
        val words = lists.value.getValue(from.id).words.map { it.text }
        change("copyWords ${from.id} ${to.id} $replace", to) {
            if (replace) copy(week = null.with(words), past = closed()) else copy(week = week.with(words))
        }
    }

    private suspend fun set(call: String, kid: Kid, to: SpellingSettings.() -> SpellingSettings) = change(call, kid) { copy(settings = settings.to()) }

    override suspend fun setOn(kid: Kid, on: Boolean) = set("setSpelling ${kid.id} $on", kid) { copy(on = on) }
    override suspend fun setGame(kid: Kid, game: SpellingGame, on: Boolean) =
        set("setGame ${kid.id} $game $on", kid) { copy(games = if (on) games + game else games - game) }
    override suspend fun setRoundWords(kid: Kid, count: Int) = set("setRoundWords ${kid.id} $count", kid) { copy(roundWords = count) }
    override suspend fun setPastWeeks(kid: Kid, on: Boolean) = set("setPastWeeks ${kid.id} $on", kid) { copy(pastWeeks = on) }
    override suspend fun setNewWordsReminder(kid: Kid, on: Boolean) = set("setNewWordsReminder ${kid.id} $on", kid) { copy(newWordsReminder = on) }
}

package com.littleheroes.core.data

import com.littleheroes.core.contract.SpellingGame
import com.littleheroes.core.contract.SpellingRules
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import java.time.Instant
import java.util.UUID

enum class WordState { New, NeedsPractice, GettingThere, Knows }

/** [skill] is how well the kid knows it, from the games. */
data class SpellingWord(val id: String, val text: String, val hint: String = "", val skill: Skill = Skill()) {
    val state: WordState
        get() = when {
            skill.tries == 0 -> WordState.New
            skill.needsWork -> WordState.NeedsPractice
            skill.mastery >= KNOWN -> WordState.Knows
            else -> WordState.GettingThere
        }

    private companion object {
        /** As on the Learning skills page. */
        const val KNOWN = 80
    }
}

data class SpellingWeek(val id: String, val startedAt: Instant, val words: List<SpellingWord>) {
    val known: Int get() = words.count { it.state == WordState.Knows }
    val tricky: List<SpellingWord> get() = words.filter { it.state == WordState.NeedsPractice }
}

data class SpellingAnswer(val word: String, val wrote: String) {
    val isRight: Boolean get() = SpellingRules.isRight(wrote, word)
}

data class SpellingTest(val id: String, val at: Instant, val answers: List<SpellingAnswer>) {
    val right: Int get() = answers.count { it.isRight }
}

data class SpellingSettings(
    /** Shows Spelling Words with the learning games. */
    val on: Boolean = true,
    val games: Set<SpellingGame> = SpellingGame.entries.filter { it.startsOn }.toSet(),
    val roundWords: Int = SpellingRules.USUAL_ROUND_WORDS,
    /** Kids can play with the words of past weeks. */
    val pastWeeks: Boolean = true,
    val newWordsReminder: Boolean = false,
)

data class KidSpelling(
    val settings: SpellingSettings = SpellingSettings(),
    /** Null, or without words, until a parent adds some. */
    val week: SpellingWeek? = null,
    /** Newest first. */
    val past: List<SpellingWeek> = emptyList(),
    /** Newest first. */
    val tests: List<SpellingTest> = emptyList(),
) {
    val words: List<SpellingWord> get() = week?.words.orEmpty()
}

/**
 * Each kid's spelling words. Changes need the parent's PIN, as in [ParentUnlock], and are safe to send twice:
 * the server knows by the week and the word that it is done already.
 */
interface SpellingRepository {
    /** By the kid's ID. */
    val lists: Flow<Map<String, KidSpelling>>

    /** All kids get the words, or none does. Words that are on a list already stay as they are. */
    suspend fun addWords(kids: List<Kid>, words: List<String>)

    /** [week] may be a past one. A corrected word starts as new. */
    suspend fun changeWord(kid: Kid, week: SpellingWeek, word: SpellingWord, text: String, hint: String)
    suspend fun removeWord(kid: Kid, week: SpellingWeek, word: SpellingWord)

    /** Moves [week] to the past weeks. */
    suspend fun startNewWeek(kid: Kid, week: SpellingWeek, keepTricky: Boolean)

    /** A past week's words are this week's again, and this week's go to the past weeks. */
    suspend fun useAgain(kid: Kid, week: SpellingWeek)
    suspend fun deleteWeek(kid: Kid, week: SpellingWeek)

    /** With [replace], the other kid's own words go to their past weeks. */
    suspend fun copyWords(from: Kid, to: Kid, replace: Boolean)
    suspend fun setOn(kid: Kid, on: Boolean)
    suspend fun setGame(kid: Kid, game: SpellingGame, on: Boolean)
    suspend fun setRoundWords(kid: Kid, count: Int)
    suspend fun setPastWeeks(kid: Kid, on: Boolean)

    /** An alert for the parents, on a Monday when no words were added lately. */
    suspend fun setNewWordsReminder(kid: Kid, on: Boolean)
}

/** The words of the kid who is playing, for the games. Results show at once and are sent when there is a connection. */
interface SpellingPractice {
    val mine: Flow<KidSpelling>

    /** Call it once for each word of a round: [firstTry] is whether it was right without a miss. */
    fun answered(word: SpellingWord, firstTry: Boolean)

    /** Keeps a finished practice test, for the parent too, and what it says about each word. */
    fun tested(week: SpellingWeek, words: List<SpellingWord>, wrote: List<String>)

    /** Pays like the other learning games, and from the same rounds a day. Trying again can't pay twice. */
    suspend fun finish(round: LearningRound): Earned
}

internal class PlayerSpelling(private val home: KidHome, private val activities: ActivityRepository) : SpellingPractice {
    override val mine = home.hero.map { it.toSpelling() }.distinctUntilChanged()

    override fun answered(word: SpellingWord, firstTry: Boolean) = home.updateHero(mapOf(learned(word, firstTry)))

    override fun tested(week: SpellingWeek, words: List<SpellingWord>, wrote: List<String>) {
        val answers = words.zip(wrote).map { (word, text) -> SpellingAnswer(word.text, text) to mapOf("id" to word.id, "text" to word.text, "wrote" to text) }
        // An ID of its own for each test, so two tablets never write over each other's.
        val test = mapOf("at" to home.now().toEpochMilli(), "weekId" to week.id, "answers" to answers.map { it.second })
        home.updateHero(
            words.zip(answers).associate { (word, answer) -> learned(word, answer.first.isRight) } + ("spellingTests.${UUID.randomUUID()}" to test),
        )
    }

    /** From what is saved now: the round may have started from older results. */
    private fun learned(word: SpellingWord, firstTry: Boolean): Pair<String, Fields> {
        val before = home.playingKid().fields["spellingKnown"].asFields()?.get(word.id).asFields().toSkill()
        return "spellingKnown.${word.id}" to before.after(firstTry, home.now()).toFields(home.now())
    }

    override suspend fun finish(round: LearningRound): Earned = activities.pay(round)
}

internal class HouseholdSpelling(
    documents: Documents,
    private val account: StateFlow<Account>,
    private val ledger: Ledger,
    private val session: ParentSession,
    scope: CoroutineScope,
    stopTimeoutMillis: Long,
) : SpellingRepository {
    override val lists = account.sharedLive(scope, stopTimeoutMillis) { home ->
        documents.watchAll("households/${home.householdCode}/heroes")
            .list { docs -> docs.map { it.id to it.fields.toSpelling() } }
            .map { it.toMap() }
    }

    override suspend fun addWords(kids: List<Kid>, words: List<String>) =
        save("addWords", kids.joinToString { it.name }, "heroIds" to kids.map { it.id }, "words" to words)

    override suspend fun changeWord(kid: Kid, week: SpellingWeek, word: SpellingWord, text: String, hint: String) =
        save("changeWord", kid.name, "heroId" to kid.id, "weekId" to week.id, "wordId" to word.id, "text" to text, "hint" to hint)

    override suspend fun removeWord(kid: Kid, week: SpellingWeek, word: SpellingWord) =
        save("removeWord", kid.name, "heroId" to kid.id, "weekId" to week.id, "wordId" to word.id)

    override suspend fun startNewWeek(kid: Kid, week: SpellingWeek, keepTricky: Boolean) =
        save("startNewWeek", kid.name, "heroId" to kid.id, "weekId" to week.id, "keepTricky" to keepTricky)

    override suspend fun useAgain(kid: Kid, week: SpellingWeek) = save("restoreWeek", kid.name, "heroId" to kid.id, "weekId" to week.id)

    override suspend fun deleteWeek(kid: Kid, week: SpellingWeek) = save("deleteWeek", kid.name, "heroId" to kid.id, "weekId" to week.id)

    override suspend fun copyWords(from: Kid, to: Kid, replace: Boolean) =
        save("copyTo", to.name, "heroId" to from.id, "toHeroId" to to.id, "replace" to replace)

    // One setting at a time: another phone may have changed the others.
    override suspend fun setOn(kid: Kid, on: Boolean) = set(kid, "on", on)
    override suspend fun setGame(kid: Kid, game: SpellingGame, on: Boolean) = set(kid, "games", mapOf(game.key to on))
    override suspend fun setRoundWords(kid: Kid, count: Int) = set(kid, "roundWords", count)
    override suspend fun setPastWeeks(kid: Kid, on: Boolean) = set(kid, "pastWeeks", on)
    override suspend fun setNewWordsReminder(kid: Kid, on: Boolean) = set(kid, "newWordsReminder", on)

    private suspend fun set(kid: Kid, name: String, value: Any) =
        save("settings", kid.name, "heroId" to kid.id, "settings" to mapOf(name to value))

    private suspend fun save(op: String, names: String, vararg args: Pair<String, Any>) {
        val code = account.ready().householdCode
        session.withParent(WaitingTask(ParentTask.ChangeSpelling, names)) { ledger.run(code, "saveSpelling", "op" to op, *args) }
    }
}

/** Reads a kid's profile as `readSpelling` in shared/spelling.js does. Every device of the family can write there. */
internal fun Fields.toSpelling(): KidSpelling {
    val saved = this["spelling"].asFields().orEmpty()
    val known = this["spellingKnown"].asFields().orEmpty()
    val week = saved["week"].asFields()?.toWeek(known)
    val past = saved["past"].maps().mapNotNull { it.toWeek(known) }
        .filter { it.words.isNotEmpty() && it.id != week?.id }.distinctBy { it.id }.take(SpellingRules.MAX_PAST_WEEKS)
    val tests = this["spellingTests"].asFields().orEmpty().mapNotNull { (id, test) -> test.asFields()?.toTest(id) }
        .sortedByDescending { it.at }.take(SpellingRules.MAX_TESTS)
    return KidSpelling(saved["settings"].asFields().orEmpty().toSpellingSettings(), week, past, tests)
}

private fun Any?.maps(): List<Fields> = (this as? List<*>).orEmpty().mapNotNull { it.asFields() }

private fun Fields.toWeek(known: Fields): SpellingWeek? {
    val words = this["words"].maps().mapNotNull { word ->
        SpellingWord(
            id = word["id"] as? String ?: return@mapNotNull null,
            text = (word["text"] as? String)?.let(SpellingRules::cleanWord) ?: return@mapNotNull null,
            hint = (word["hint"] as? String)?.let(SpellingRules::cleanHint).orEmpty(),
            skill = known[word["id"]].asFields().toSkill(),
        )
    }
    return SpellingWeek(
        id = text("id") ?: return null,
        startedAt = Instant.ofEpochMilli(number("startedAt")?.coerceAtLeast(0) ?: 0),
        words = words.distinctBy { it.id }.distinctBy { SpellingRules.key(it.text) }.take(SpellingRules.MAX_WEEK_WORDS),
    )
}

private fun Fields.toTest(id: String): SpellingTest? {
    val answers = this["answers"].maps().take(SpellingRules.MAX_WEEK_WORDS).mapNotNull { answer ->
        val word = (answer["text"] as? String)?.let(SpellingRules::cleanWord) ?: return@mapNotNull null
        SpellingAnswer(word, (answer["wrote"] as? String).orEmpty().trim().take(SpellingRules.MAX_WORD_LENGTH))
    }
    val at = number("at")?.takeIf { it > 0 } ?: return null
    return if (answers.isEmpty()) null else SpellingTest(id, Instant.ofEpochMilli(at), answers)
}

private fun Fields.toSpellingSettings(): SpellingSettings {
    val usual = SpellingSettings()
    val games = this["games"].asFields().orEmpty()
    fun isOn(from: Fields, key: String, usually: Boolean) = from[key] as? Boolean ?: usually
    return SpellingSettings(
        on = isOn(this, "on", usual.on),
        games = SpellingGame.entries.filter { isOn(games, it.key, it.startsOn) }.toSet(),
        roundWords = number("roundWords")?.takeIf { it in SpellingRules.roundWords }?.toInt() ?: usual.roundWords,
        pastWeeks = isOn(this, "pastWeeks", usual.pastWeeks),
        newWordsReminder = isOn(this, "newWordsReminder", usual.newWordsReminder),
    )
}

/** From shared/spelling.js: two phones may have added words at the same time. */
val HeroException.isSpellingListFull: Boolean
    get() = reason == Reason.Refused && serverMessage?.startsWith("A week has at most") == true

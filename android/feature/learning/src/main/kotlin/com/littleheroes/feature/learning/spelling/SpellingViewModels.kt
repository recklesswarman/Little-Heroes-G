package com.littleheroes.feature.learning.spelling

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.contract.EnglishWords
import com.littleheroes.core.contract.SpellingGame
import com.littleheroes.core.contract.SpellingRules
import com.littleheroes.core.data.Earned
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.KidSpelling
import com.littleheroes.core.data.LearningRound
import com.littleheroes.core.data.SpellingPractice
import com.littleheroes.core.data.SpellingWeek
import com.littleheroes.core.data.SpellingWord
import java.time.Instant
import java.util.UUID
import kotlin.random.Random
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

internal val fromTheWordList: RealWords = { spellings -> withContext(Dispatchers.Default) { EnglishWords.among(spellings) } }

/** Null means this week. */
internal fun KidSpelling.week(id: String?): SpellingWeek? = if (id == null) week else past.find { it.id == id }

/** What the "Pick a game" page shows. [week] is null, or has no words, before a parent added some. */
internal data class SpellingHome(val spelling: KidSpelling, val week: SpellingWeek?, val games: List<SpellingGame>)

internal class SpellingHomeViewModel(spelling: SpellingPractice, weekId: String?, realWords: RealWords = fromTheWordList) : ViewModel() {
    private var lastWords: List<Pair<String, String>>? = null
    private var puzzles: Puzzles? = null

    /** Null while loading. */
    val home: StateFlow<SpellingHome?> = spelling.mine.map { mine ->
        val week = mine.week(weekId)
        val words = week?.words.orEmpty()
        // Results change often, the words themselves hardly ever.
        val texts = words.map { it.id to it.text }
        val possible = puzzles?.takeIf { texts == lastWords } ?: Puzzles.of(words, realWords)
        puzzles = possible
        lastWords = texts
        SpellingHome(mine, week, SpellingGame.entries.filter { game -> game in mine.settings.games && words.any { possible.canPlay(game, it) } })
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)
}

/** What is on the screen for one word. */
internal data class Asking(
    val word: SpellingWord,
    val isBack: Boolean,
    val at: Int,
    val total: Int,
    /** Look, Cover, Spell: the word is still in sight. */
    val isLooking: Boolean = false,
    val typed: List<String> = emptyList(),
    /** After a miss, until the next letter: how many letters are right from the start. */
    val rightLetters: Int? = null,
    val misses: Int = 0,
    val isRight: Boolean = false,
    /** Missing Letter and Which One Is Right?: the answers to choose from, and which were tried. */
    val answers: List<String> = emptyList(),
    val wrong: Set<String> = emptySet(),
    val missingAt: Int = -1,
    /** Mixed-up Letters: the letters in their new order, and the places of [typed] in it. */
    val mixed: List<Letter> = emptyList(),
    val used: List<Int> = emptyList(),
) {
    val showsWord: Boolean get() = isLooking || (misses >= 2 && !isRight)
    val isFull: Boolean get() = typed.size >= SpellingRules.MAX_WORD_LENGTH
}

internal sealed interface SpellingState {
    data object Loading : SpellingState
    data class Playing(val asking: Asking) : SpellingState
    data object Paying : SpellingState

    /** The pay was refused. Trying again can't pay twice. */
    data object NotPaid : SpellingState
    data class Done(val round: LearningRound, val earned: Earned, val toPractice: List<SpellingWord>, val wrote: Map<String, String>, val practiceIn: SpellingGame?) : SpellingState

    /** The words went away, or this game has none. */
    data object NoWords : SpellingState
}

internal class SpellingViewModel(
    private val spelling: SpellingPractice,
    game: SpellingGame,
    private val weekId: String?,
    private val titles: Map<SpellingGame, String>,
    private val realWords: RealWords = fromTheWordList,
    private val now: () -> Instant = Instant::now,
    private val random: Random = Random.Default,
) : ViewModel() {
    var game by mutableStateOf(game)
        private set
    var state by mutableStateOf<SpellingState>(SpellingState.Loading)
        private set

    /** Of all this round's words, for a keyboard that doesn't change. */
    var extraKeys by mutableStateOf(emptyList<String>())
        private set
    private lateinit var round: SpellingRound
    private lateinit var puzzles: Puzzles
    private lateinit var week: SpellingWeek
    private var games = emptySet<SpellingGame>()
    private var roundId = ""
    private val wrote = mutableListOf<Pair<SpellingWord, String>>()

    /** After a practice test: only the words that went wrong. */
    private var only: Set<String>? = null

    init {
        start()
    }

    fun start() {
        state = SpellingState.Loading
        viewModelScope.launch {
            val mine = spelling.mine.first()
            week = mine.week(weekId) ?: return@launch run { state = SpellingState.NoWords }
            games = mine.settings.games
            val words = week.words.filter { word -> only?.let { word.id in it } != false }
            puzzles = Puzzles.of(words, realWords)
            round = SpellingRound.of(game, words.filter { puzzles.canPlay(game, it) }, mine.settings.roundWords, now(), random)
            extraKeys = extraKeys(words.map { it.text })
            roundId = UUID.randomUUID().toString()
            wrote.clear()
            if (round.total == 0) state = SpellingState.NoWords else ask()
        }
    }

    /** The missed words of the practice test, in a game with help. */
    fun practice() {
        val done = state as? SpellingState.Done ?: return
        game = done.practiceIn ?: return
        only = done.toPractice.mapTo(mutableSetOf()) { it.id }
        start()
    }

    private fun ask() {
        val turn = round.now
        val word = turn.word
        val asking = Asking(word, turn.isBack, round.at, round.total)
        state = SpellingState.Playing(
            when (game) {
                SpellingGame.Hear, SpellingGame.Test -> asking
                SpellingGame.Cover -> asking.copy(isLooking = true)
                SpellingGame.Missing -> puzzles.missing(word, random).let { gone ->
                    asking.copy(missingAt = gone.at, answers = (gone.wrong + lettersOf(word.text)[gone.at].text).shuffled(random))
                }
                SpellingGame.Pick -> asking.copy(answers = (puzzles.wrong(word, random) + word.text).shuffled(random))
                SpellingGame.Mix -> asking.copy(mixed = mix(word.text))
            },
        )
    }

    private fun mix(word: String): List<Letter> {
        val letters = lettersOf(word)
        val keys = letters.map { it.key }
        return generateSequence { letters.shuffled(random) }.first { all -> all.map { it.key } != keys }
    }

    /** The word that is being played now, unless its answer was right already. */
    private inline fun change(to: Asking.() -> Asking) {
        val asking = (state as? SpellingState.Playing)?.asking ?: return
        if (!asking.isRight) state = SpellingState.Playing(asking.to())
    }

    fun cover() = change { copy(isLooking = false) }

    fun lookAgain() = change { copy(isLooking = true, typed = emptyList(), rightLetters = null) }

    /** The first letter after a miss takes the place of the wrong ones. */
    fun type(key: String) = change {
        val kept = typed.take(rightLetters ?: typed.size)
        if (kept.size >= SpellingRules.MAX_WORD_LENGTH) this else copy(typed = kept + key, rightLetters = null)
    }

    fun delete() = change { if (rightLetters == null) copy(typed = typed.dropLast(1)) else copy(typed = typed.take(rightLetters), rightLetters = null) }

    fun check() {
        val asking = (state as? SpellingState.Playing)?.asking ?: return
        if (asking.isRight || asking.typed.isEmpty() || asking.rightLetters != null) return
        val text = written(asking.word.text, asking.typed)
        val isRight = text == asking.word.text
        when {
            game == SpellingGame.Test -> {
                wrote += asking.word to text
                round.finished(firstTry = isRight)
                goOn()
            }
            isRight -> right()
            else -> missed { copy(rightLetters = rightFromStart(word.text, typed)) }
        }
    }

    /** Takes the letter at [index] of the mixed ones. */
    fun place(index: Int) {
        change {
            val kept = used.take(rightLetters ?: used.size)
            if (index in kept) this else copy(used = kept + index, typed = (kept + index).map { mixed[it].key }, rightLetters = null)
        }
        val asking = (state as? SpellingState.Playing)?.asking ?: return
        if (asking.mixed.isNotEmpty() && asking.used.size == asking.mixed.size) check()
    }

    /** Takes back the letter at [place] and those after it. */
    fun takeBack(place: Int) = change { copy(used = used.take(place), typed = typed.take(place), rightLetters = null) }

    fun startOver() = takeBack(0)

    fun pick(answer: String) {
        val asking = (state as? SpellingState.Playing)?.asking ?: return
        if (asking.isRight || answer in asking.wrong) return
        val right = if (asking.missingAt >= 0) lettersOf(asking.word.text)[asking.missingAt].text else asking.word.text
        if (answer == right) right() else missed { copy(wrong = wrong + answer) }
    }

    private fun missed(change: Asking.() -> Asking) {
        val asking = (state as SpellingState.Playing).asking
        if (asking.misses == 0 && round.now.isNew) spelling.answered(asking.word, firstTry = false)
        change { change().copy(misses = misses + 1) }
    }

    private fun right() {
        val firstTry = (state as SpellingState.Playing).asking.misses == 0
        // A second try that is right says nothing new: the miss is already counted.
        if (firstTry && round.now.isNew) spelling.answered(round.now.word, firstTry = true)
        round.finished(firstTry)
        change { copy(isRight = true, total = round.total) }
        viewModelScope.launch {
            delay(CHEER_MS)
            goOn()
        }
    }

    private fun goOn() {
        if (round.next()) return ask()
        if (game == SpellingGame.Test) spelling.tested(week, wrote.map { it.first }, wrote.map { it.second })
        pay()
    }

    fun pay() {
        val name = "spelling_${game.key}"
        val result = LearningRound(name, "world_quiz_$name", titles.getValue(game), roundId, round.right, round.questions)
        state = SpellingState.Paying
        viewModelScope.launch {
            state = try {
                val earned = spelling.finish(result)
                // A game with help that the parent has left on.
                val practiceIn = SpellingGame.entries.find { each -> each != SpellingGame.Test && each in games && round.toPractice.any { puzzles.canPlay(each, it) } }
                SpellingState.Done(result, earned, round.toPractice, wrote.associate { (word, text) -> word.id to text }, practiceIn)
            } catch (_: HeroException) {
                SpellingState.NotPaid
            }
        }
    }

    companion object {
        const val CHEER_MS = 1_400L
    }
}

package com.littleheroes.feature.studio

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.contract.KidWords
import com.littleheroes.core.data.GoalHabit
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.NewThing
import com.littleheroes.core.data.Painting
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.StudioKind
import com.littleheroes.core.data.StudioLook
import com.littleheroes.core.data.StudioPrices
import com.littleheroes.core.data.StudioWay
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

internal enum class Step { Kinds, Idea, Look, Details, Give, Things }

/** The words of a thing that a kid sees or hears. */
internal enum class Words { Idea, Name, Story, Voice, By }

internal data class StudioState(
    val step: Step = Step.Kinds,
    val draft: NewThing? = null,
    val idea: String = "",
    val kids: List<Kid> = emptyList(),
    /** What a goal can be for. */
    val habits: List<GoalHabit> = listOf(GoalHabit.BrushTeeth, GoalHabit.Any),
    val made: Int = 0,
    val isPainting: Boolean = false,
    val isBusy: Boolean = false,
    val problems: Map<Words, Note> = emptyMap(),
    val note: Note? = null,
) {
    /** Only pet gear and furniture have more to pick than the picture. */
    val hasLook get() = draft?.kind == StudioKind.PetGear || draft?.kind == StudioKind.Furniture
}

internal class StudioViewModel(private val services: HeroServices, private val now: () -> Long) : ViewModel() {
    private val _state = MutableStateFlow(StudioState())
    val state: StateFlow<StudioState> = _state.asStateFlow()
    private var blocked = emptyList<String>()
    private var painting: Job? = null

    init {
        viewModelScope.launch { services.family.kids.catch { }.collect { kids -> _state.update { it.copy(kids = kids) } } }
        viewModelScope.launch { services.studio.things.catch { }.collect { things -> _state.update { it.copy(made = things.size) } } }
        viewModelScope.launch {
            services.studio.goalHabits.catch { }.collect { habits ->
                // Never a habit that the list doesn't show any more.
                _state.update { it.copy(habits = habits, draft = it.draft?.run { if (goalHabit in habits) this else copy(goalHabit = GoalHabit.BrushTeeth) }) }
            }
        }
        viewModelScope.launch { services.studio.blockedTopics.catch { }.collect { blocked = it } }
    }

    fun start(kind: StudioKind) {
        val look = StudioLook.all.first { it.kind == kind }
        // The same when giving it is tried again.
        val id = "parent_${WEB_NAMES[kind] ?: kind.name.lowercase()}_${now()}"
        val draft = NewThing(id, kind, "", "", "", "", "", StudioWay.Gift, look.coins, heroId = null)
        _state.update { it.copy(step = Step.Idea, draft = draft.from(look).suggested(), idea = "", problems = emptyMap(), note = null) }
    }

    private fun NewThing.from(look: StudioLook) = copy(
        name = look.name, story = look.story, voice = look.voice, picture = look.picture, coins = look.coins, percent = look.percent,
        place = look.place, help = look.help, hqPlace = look.hqPlace, need = look.need, shape = look.shape, lookId = look.id,
    )

    fun pick(look: StudioLook) {
        painting?.cancel()
        _state.update { it.copy(draft = it.draft?.from(look)?.suggested(), isPainting = false, note = null) }
    }

    /** The shop's price and bonus for its kind, which the parent can still change. */
    private fun NewThing.suggested(): NewThing {
        val price = StudioPrices.price(kind) ?: return this
        val bonus = StudioPrices.bonus(kind)
        return if (kind == StudioKind.Snack) copy(coins = price, tummy = bonus ?: tummy, energy = 0, happy = 0)
        else copy(coins = price, percent = bonus ?: percent)
    }

    fun typeIdea(text: String) = _state.update { it.copy(idea = text, problems = it.problems - Words.Idea, note = null) }

    /** Only when the parent taps Make. */
    fun make() {
        val draft = _state.value.draft ?: return
        val idea = KidWords.tidy(_state.value.idea)
        if (_state.value.isPainting) return
        val problem = problem(idea)
        if (problem != null) return _state.update { it.copy(problems = it.problems + (Words.Idea to problem)) }
        _state.update { it.copy(isPainting = true, note = null) }
        painting = viewModelScope.launch {
            val painting = services.studio.paint(draft.kind, idea)
            _state.update {
                if (painting is Painting.Made) it.copy(isPainting = false, draft = it.draft?.withOwn(painting.picture, idea))
                else it.copy(isPainting = false, note = Note(painting.words, isError = true))
            }
        }
    }

    fun usePhoto(photo: ByteArray?) {
        painting?.cancel()
        painting = viewModelScope.launch {
            val picture = photo?.let { services.studio.pictureOf(it) }
            _state.update {
                if (picture == null) it.copy(isPainting = false, note = Note(R.string.studio_make_failed, isError = true))
                else it.copy(isPainting = false, note = null, draft = it.draft?.withOwn(picture, KidWords.tidy(it.idea)))
            }
        }
    }

    fun edit(words: Words? = null, change: NewThing.() -> NewThing) = _state.update {
        it.copy(draft = it.draft?.change(), problems = if (words == null) it.problems else it.problems - words, note = null)
    }

    fun next() {
        val step = _state.value.step
        if (_state.value.isPainting) return
        if (step == Step.Details && !checkWords()) return
        _state.update { it.copy(step = if (step == Step.Idea && !it.hasLook) Step.Details else Step.entries[step.ordinal + 1], note = null) }
    }

    /** False on the first page, which the whole studio closes from. */
    fun back(): Boolean {
        val step = _state.value.step
        if (step == Step.Kinds) return false
        if (_state.value.isBusy) return true
        painting?.cancel()
        _state.update {
            val before = when {
                step == Step.Things || step == Step.Idea -> Step.Kinds
                step == Step.Details && !it.hasLook -> Step.Idea
                else -> Step.entries[step.ordinal - 1]
            }
            it.copy(step = before, isPainting = false, note = null)
        }
        return true
    }

    fun openThings() = _state.update { it.copy(step = Step.Things, note = null) }

    private fun checkWords(): Boolean {
        val draft = _state.value.draft ?: return false
        val found = buildMap {
            problem(draft.name)?.let { put(Words.Name, it) }
            if (draft.story.isNotBlank()) problem(draft.story)?.let { put(Words.Story, it) }
            if (draft.voice.isNotBlank()) problem(draft.voice, isSpoken = true)?.let { put(Words.Voice, it) }
            if (draft.madeBy.isNotBlank()) problem(draft.madeBy)?.let { put(Words.By, it) }
        }
        _state.update { it.copy(problems = found) }
        return found.isEmpty()
    }

    private fun problem(text: String, isSpoken: Boolean = false): Note? = when (KidWords.problem(text, blocked, isSpoken)) {
        null -> null
        KidWords.Problem.Empty -> Note(R.string.studio_problem_name, isError = true)
        KidWords.Problem.Blocked -> Note(R.string.studio_problem_word, KidWords.blockedWord(text), isError = true)
        KidWords.Problem.Topic -> Note(R.string.studio_problem_topic, isError = true)
        KidWords.Problem.Link -> Note(R.string.studio_problem_link, isError = true)
        KidWords.Problem.Instruction -> Note(R.string.studio_problem_words, isError = true)
        KidWords.Problem.Unfinished -> Note(R.string.studio_problem_sentence, isError = true)
    }

    fun give() {
        val draft = _state.value.draft ?: return
        if (_state.value.isBusy) return
        _state.update { it.copy(isBusy = true, note = null) }
        viewModelScope.launch {
            try {
                services.studio.give(draft)
                val words = when {
                    draft.kind == StudioKind.Villain -> R.string.studio_joined
                    draft.way == StudioWay.Shop -> R.string.studio_sold
                    draft.way == StudioWay.Goal -> R.string.studio_goal_set
                    else -> R.string.studio_given
                }
                _state.update { it.copy(step = Step.Kinds, draft = null, note = Note(words, KidWords.tidy(draft.name))) }
            } catch (e: HeroException) {
                _state.update { it.copy(note = e.toNote()) }
            } finally {
                _state.update { it.copy(isBusy = false) }
            }
        }
    }

    private companion object {
        val WEB_NAMES = mapOf(StudioKind.PetGear to "gear", StudioKind.Snack to "food", StudioKind.Villain to "boss")

        /** The words of the ready-made one don't fit any more. Rex's line is the web's own, without the name, which can still change. */
        fun NewThing.withOwn(picture: String, idea: String) =
            copy(picture = picture, lookId = null, name = nameFrom(idea), story = sentence(idea), voice = if (kind == StudioKind.Villain) "No toothbrush can breach my sticky sugar shield!" else "Woohoo! Rex loves this! Super hero power!")

        /** A short name to start from. The parent sees it next and can change it. */
        fun nameFrom(idea: String) = idea.split(' ').filter { it.lowercase() !in setOf("a", "an", "the") }.take(4).joinToString(" ") { word -> word.replaceFirstChar { it.uppercase() } }.trimEnd('.', '!', ',')
        fun sentence(idea: String) = idea.replaceFirstChar { it.uppercase() }.let { if (it.isEmpty() || it.last() in ".!?") it else "$it." }
    }
}

private val Painting.words
    get() = when (this) {
        Painting.Limit -> R.string.studio_make_limit
        Painting.Offline -> R.string.studio_problem_offline
        else -> R.string.studio_make_failed
    }

internal fun HeroException.toNote() = Note(
    when (reason) {
        Reason.Offline -> R.string.studio_problem_offline
        Reason.Cancelled -> R.string.studio_problem_locked
        Reason.NotAllowed -> R.string.studio_problem_not_allowed
        else -> R.string.studio_problem_unknown
    },
    isError = true,
)

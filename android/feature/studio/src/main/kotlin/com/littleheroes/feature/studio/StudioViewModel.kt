package com.littleheroes.feature.studio

import android.graphics.Bitmap
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.contract.KidWords
import com.littleheroes.core.data.GearHelp
import com.littleheroes.core.data.GoalHabit
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.NewThing
import com.littleheroes.core.data.Painting
import com.littleheroes.core.data.Pet
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.StudioKind
import com.littleheroes.core.data.StudioLook
import com.littleheroes.core.data.StudioPrices
import com.littleheroes.core.data.StudioWay
import com.littleheroes.core.data.ThingWords
import com.littleheroes.core.data.VillainDraft
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

internal enum class Step { Kinds, Idea, Drawing, Making, Limit, Item, Change, Give, Done, Things }

/** The words of a thing that a kid sees or hears. */
internal enum class Words { Idea, Name, Story, Voice, By }

/** A kid's drawing made in 3D, and as it is. The one that shows is the one that is given. */
internal data class Versions(val solid: Painting.Made, val drawing: String)

internal data class StudioState(
    val step: Step = Step.Kinds,
    val draft: NewThing? = null,
    val idea: String = "",
    val kids: List<Kid> = emptyList(),
    /** What a goal can be for. */
    val habits: List<GoalHabit> = listOf(GoalHabit.BrushTeeth, GoalHabit.Any),
    val made: Int = 0,
    /** The picture was drawn from words, so another one can be asked for. */
    val isDrawn: Boolean = false,
    val isBusy: Boolean = false,
    val problems: Map<Words, Note> = emptyMap(),
    val note: Note? = null,
    /** Each kid's own pets, the one that is with them first. */
    val pets: Map<String, List<Pet>> = emptyMap(),
    /** The pet the new thing is tried on. */
    val petId: String? = null,
    /** The ready-made one picked when nothing more can be drawn. */
    val look: StudioLook? = null,
    /** A villain that was started and not sent yet. */
    val unfinished: VillainDraft? = null,
    /** The names the server offered for the new thing. */
    val names: List<String> = emptyList(),
    /** The photo of a drawing, to crop and check. It stays on this device. */
    val photo: Bitmap? = null,
    /** The photo doesn't look like a drawing, so it isn't used. */
    val isRefused: Boolean = false,
    val versions: Versions? = null,
) {
    /** The pets of the kid it is for, or of all kids. */
    val tryOn: List<Pet> get() = (draft?.heroId?.let { listOf(pets[it].orEmpty()) } ?: pets.values.toList()).flatten().distinctBy { it.id }
    val pet: Pet? get() = tryOn.find { it.id == petId } ?: tryOn.firstOrNull()
}

@OptIn(ExperimentalCoroutinesApi::class)
internal class StudioViewModel(private val services: HeroServices, private val now: () -> Long) : ViewModel() {
    private val _state = MutableStateFlow(StudioState())
    val state: StateFlow<StudioState> = _state.asStateFlow()
    private var blocked = emptyList<String>()
    private var painting: Job? = null

    /** The checked drawing, for a new picture of it. */
    private var sheet: ByteArray? = null

    init {
        viewModelScope.launch { services.family.kids.catch { }.collect { kids -> _state.update { it.copy(kids = kids) } } }
        viewModelScope.launch { services.studio.things.catch { }.collect { things -> _state.update { it.copy(made = things.size) } } }
        viewModelScope.launch {
            services.studio.goalHabits.catch { }.collect { habits ->
                // Never a habit that the list doesn't show any more.
                _state.update { it.copy(habits = habits, draft = it.draft?.run { if (goalHabit in habits) this else copy(goalHabit = GoalHabit.BrushTeeth) }) }
            }
        }
        viewModelScope.launch { services.studio.villainDraft.catch { }.collect { draft -> _state.update { it.copy(unfinished = draft) } } }
        viewModelScope.launch { services.studio.blockedTopics.catch { }.collect { blocked = it } }
        viewModelScope.launch {
            services.family.kids.catch { }.flatMapLatest { kids ->
                if (kids.isEmpty()) return@flatMapLatest flowOf(emptyMap<String, List<Pet>>())
                combine(kids.map { kid -> services.kidPets.pets(kid.id).map { seen -> kid.id to (listOf(seen.buddy) + seen.pets.filter { it.isOwned }).distinctBy { it.id } } }) { it.toMap() }
            }.catch { }.collect { pets -> _state.update { it.copy(pets = pets) } }
        }
    }

    fun start(kind: StudioKind) {
        val look = StudioLook.all.firstOrNull { it.kind == kind }
        // The same when giving it is tried again.
        val id = "parent_${WEB_NAMES[kind] ?: kind.name.lowercase()}_${now()}"
        val draft = NewThing(id, kind, "", "", "", "", "", StudioWay.Gift, look?.coins ?: 0, heroId = null)
        _state.update { it.copy(step = Step.Idea, draft = (look?.let { draft.from(it) } ?: draft).suggested(), idea = if (it.step == Step.Idea) it.idea else "", names = emptyList(), photo = null, isRefused = false, versions = null, isDrawn = false, problems = emptyMap(), note = null) }
    }

    private fun NewThing.from(look: StudioLook) = copy(
        name = look.name, story = look.story, voice = look.voice, picture = look.picture, coins = look.coins, percent = look.percent,
        place = look.place, help = look.help, hqPlace = look.hqPlace, need = look.need, shape = look.shape, lookId = look.id, looks = emptyList(),
    )

    /** A badge or a trophy, chosen with the idea. */
    fun switchTo(kind: StudioKind) = _state.update { it.copy(draft = it.draft?.copy(kind = kind)?.suggested()) }

    fun pick(look: StudioLook) = _state.update { it.copy(step = Step.Item, draft = it.draft?.from(look)?.suggested(), names = emptyList(), versions = null, isDrawn = false, problems = emptyMap(), note = null) }

    /** The shop's price and bonus for its kind, which the parent can still change. */
    private fun NewThing.suggested(): NewThing {
        val price = StudioPrices.price(kind) ?: return this
        val bonus = StudioPrices.bonus(kind)
        return when (kind) {
            StudioKind.Snack -> copy(coins = price, tummy = bonus ?: tummy, energy = 0, happy = 0)
            StudioKind.HeroGear -> copy(coins = price, percent = bonus ?: percent, help = GearHelp.Xp)
            else -> copy(coins = price, percent = bonus ?: percent)
        }
    }

    fun tryOn(petId: String) = _state.update { it.copy(petId = petId) }

    fun choose(look: StudioLook) = _state.update { it.copy(look = look) }

    /** Back to the idea, which is kept. */
    fun later() = _state.update { it.copy(step = Step.Idea, look = null, note = null) }

    fun typeIdea(text: String) = _state.update { it.copy(idea = text, problems = it.problems - Words.Idea, note = null) }

    /** Only when the parent taps Make it. */
    fun make() {
        val draft = _state.value.draft ?: return
        val idea = KidWords.tidy(_state.value.idea)
        if (_state.value.step != Step.Idea) return
        val problem = problem(idea)
        if (problem != null) return _state.update { it.copy(problems = it.problems + (Words.Idea to problem)) }
        sheet = null
        _state.update { it.copy(photo = null, versions = null) }
        paint(draft.kind, idea, from = Step.Idea) { made, words -> withOwn(made.picture, idea, words).copy(looks = made.looks) }
    }

    /** Draws what the started villain is missing. */
    fun goOn() {
        val unfinished = _state.value.unfinished ?: return
        typeIdea(unfinished.idea)
        make()
    }

    fun throwAway() {
        viewModelScope.launch { services.studio.dropVillainDraft() }
    }

    /** The same idea, drawn once more. The words stay as the parent left them. */
    fun newPicture() {
        val draft = _state.value.draft ?: return
        if (_state.value.step != Step.Item) return
        sheet?.let { return paintDrawing(it, from = Step.Item) }
        paint(draft.kind, KidWords.tidy(_state.value.idea), from = Step.Item) { made, _ -> copy(picture = made.picture, looks = made.looks) }
    }

    private fun paint(kind: StudioKind, idea: String, from: Step, place: NewThing.(Painting.Made, ThingWords?) -> NewThing) {
        _state.update { it.copy(step = Step.Making, note = null) }
        painting = viewModelScope.launch {
            // A new picture is asked for, so the looks kept for this idea aren't it.
            if (from == Step.Item && kind == StudioKind.Villain) services.studio.dropVillainDraft()
            // Named while it is drawn. A new picture keeps the words the parent has.
            val naming = if (from == Step.Idea) async { services.studio.words(kind, idea) } else null
            val answer = services.studio.paint(kind, idea)
            val words = if (answer is Painting.Made) naming?.await() else null.also { naming?.cancel() }
            _state.update {
                if (answer is Painting.Made) it.copy(step = Step.Item, draft = it.draft?.place(answer, words), names = words?.names ?: it.names, isDrawn = true)
                // With nothing drawn yet and no more pictures, a ready-made one is offered.
                else if (answer == Painting.Limit && from == Step.Idea) it.copy(step = Step.Limit, look = null)
                else it.copy(step = from, note = Note(answer.words, isError = true))
            }
        }
    }

    /** Stops the drawing, and keeps the idea. */
    fun cancel() {
        painting?.cancel()
        _state.update { it.copy(step = if (it.isDrawn) Step.Item else if (it.photo != null) Step.Drawing else Step.Idea, note = null) }
    }

    /** Null when the photo couldn't be read. */
    fun openPhoto(photo: Bitmap?) = _state.update {
        if (photo == null) it.copy(note = Note(R.string.drawing_not_read, isError = true)) else it.copy(step = Step.Drawing, photo = photo, isRefused = false, note = null)
    }

    /** Back to the words. */
    fun describe() = _state.update { it.copy(step = Step.Idea, photo = null, isRefused = false, note = null) }

    /**
     * [part] is what the parent kept of the photo, and said is a drawing. It is checked here first, and nothing is sent or
     * kept when it doesn't look like one. As it is, only the typed words are sent.
     */
    fun useDrawing(part: Bitmap, inThreeD: Boolean) {
        if (_state.value.step != Step.Drawing) return
        val idea = KidWords.tidy(_state.value.idea)
        val problem = if (idea.isEmpty()) null else problem(idea)
        if (problem != null) return _state.update { it.copy(step = Step.Idea, photo = null, problems = it.problems + (Words.Idea to problem)) }
        _state.update { it.copy(step = Step.Making, isDrawn = false, versions = null, note = null) }
        painting = viewModelScope.launch {
            val checked = checkedDrawing(part) ?: return@launch _state.update { it.copy(step = Step.Drawing, isRefused = true) }
            val drawing = services.studio.pictureOf(checked.cut)
                ?: return@launch _state.update { it.copy(step = Step.Drawing, note = Note(R.string.drawing_failed, isError = true)) }
            sheet = checked.sheet.takeIf { inThreeD }
            if (inThreeD) return@launch paintDrawing(checked.sheet, from = Step.Drawing, drawing)
            val kind = _state.value.draft?.kind ?: return@launch
            val words = if (idea.isEmpty()) null else services.studio.words(kind, idea)
            _state.update { it.copy(step = Step.Item, names = words?.names.orEmpty(), draft = it.draft?.withOwn(drawing, idea.ifEmpty { "My drawing" }, words)) }
        }
    }

    /** [drawing] is the picture of it as it is. Without one, the one from before stays. */
    private fun paintDrawing(sheet: ByteArray, from: Step, drawing: String? = _state.value.versions?.drawing) {
        val kind = _state.value.draft?.kind ?: return
        val idea = KidWords.tidy(_state.value.idea)
        _state.update { it.copy(step = Step.Making, note = null) }
        painting = viewModelScope.launch {
            val naming = if (from == Step.Drawing && idea.isNotEmpty()) async { services.studio.words(kind, idea) } else null
            val answer = services.studio.paintDrawing(kind, idea, sheet)
            val words = if (answer is Painting.Made) naming?.await() else null.also { naming?.cancel() }
            _state.update {
                if (answer !is Painting.Made) return@update it.copy(step = from, note = Note(if (answer == Painting.Limit) R.string.drawing_limit else answer.words, isError = true))
                val draft = if (from == Step.Drawing) it.draft?.withOwn(answer.picture, idea.ifEmpty { "My drawing" }, words) else it.draft?.copy(picture = answer.picture)
                it.copy(step = Step.Item, isDrawn = true, draft = draft?.copy(looks = answer.looks), names = words?.names ?: it.names, versions = drawing?.let { as2D -> Versions(answer, as2D) })
            }
        }
    }

    fun show(inThreeD: Boolean) = _state.update {
        val both = it.versions ?: return@update it
        it.copy(draft = it.draft?.copy(picture = if (inThreeD) both.solid.picture else both.drawing, looks = if (inThreeD) both.solid.looks else emptyList()))
    }

    fun edit(words: Words? = null, change: NewThing.() -> NewThing) = _state.update {
        it.copy(draft = it.draft?.change(), problems = if (words == null) it.problems else it.problems - words, note = null)
    }

    fun change() = _state.update { it.copy(step = Step.Change, note = null) }

    fun changed() {
        if (checkWords()) _state.update { it.copy(step = Step.Item) }
    }

    fun gift() {
        if (checkWords()) _state.update { it.copy(step = Step.Give, draft = it.draft?.copy(way = StudioWay.Gift), note = null) }
    }

    fun publish() {
        if (!checkWords()) return _state.update { it.copy(step = Step.Change) }
        edit { copy(way = StudioWay.Shop) }
        give()
    }

    /** A villain goes straight to the battle. */
    fun send() {
        if (!checkWords()) return _state.update { it.copy(step = Step.Change) }
        give()
    }

    /** Something would be lost by leaving. */
    val wouldLose get() = _state.value.run { step == Step.Item || step == Step.Making || (step == Step.Idea && idea.isNotBlank()) }

    /** To the first page, without the new thing. */
    fun leave() {
        painting?.cancel()
        _state.update { it.copy(step = Step.Kinds, draft = null, photo = null, isRefused = false, versions = null, note = null) }
        sheet = null
    }

    /** False on the first page, which the whole studio closes from. */
    fun back(): Boolean {
        val step = _state.value.step
        if (step == Step.Kinds) return false
        if (_state.value.isBusy) return true
        when (step) {
            Step.Change -> changed()
            Step.Give -> _state.update { it.copy(step = Step.Item, note = null) }
            Step.Limit -> later()
            Step.Drawing -> describe()
            else -> leave()
        }
        return true
    }

    fun openThings() = _state.update { it.copy(step = Step.Things, draft = null, note = null) }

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
                _state.update { it.copy(step = Step.Done) }
            } catch (e: HeroException) {
                _state.update { it.copy(note = e.toNote()) }
            } finally {
                _state.update { it.copy(isBusy = false) }
            }
        }
    }

    private companion object {
        val WEB_NAMES = mapOf(StudioKind.PetGear to "gear", StudioKind.HeroGear to "herogear", StudioKind.Snack to "food", StudioKind.Villain to "boss")

        /** The words of the ready-made one don't fit any more. Rex's line is the web's own, without the name, which can still change. */
        fun NewThing.withOwn(picture: String, idea: String, words: ThingWords?) = copy(
            picture = picture, looks = emptyList(), lookId = null,
            name = words?.names?.first() ?: nameFrom(idea),
            story = words?.story?.ifEmpty { null } ?: sentence(idea),
            voice = words?.voice?.ifEmpty { null } ?: if (kind == StudioKind.Villain) "No toothbrush can breach my sticky sugar shield!" else "Woohoo! Rex loves this! Super hero power!",
        )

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

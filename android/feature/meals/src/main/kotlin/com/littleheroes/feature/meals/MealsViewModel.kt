package com.littleheroes.feature.meals

import androidx.annotation.StringRes
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.contract.Meal
import com.littleheroes.core.contract.MealDay
import com.littleheroes.core.contract.MealPlan
import com.littleheroes.core.contract.MealRules
import com.littleheroes.core.contract.MealSettings
import com.littleheroes.core.contract.MealType
import com.littleheroes.core.contract.SchoolMenu
import com.littleheroes.core.contract.SchoolMenus
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.MealsRepository
import com.littleheroes.core.data.Reason
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.LocalDate

internal data class Note(@param:StringRes val text: Int, val name: String? = null, val isError: Boolean = false)

internal enum class MenuState { Off, Loading, Ready, Failed }

/** A meal that is being typed. [id] stays the same when adding it is tried again. */
internal data class Draft(
    val date: LocalDate,
    val type: MealType = MealType.Dinner,
    val title: String = "",
    val notes: String = "",
    val replacesSchool: Boolean = false,
    val id: String = MealRules.newId(date, type),
)

internal data class MealsState(
    val today: LocalDate,
    val week: LocalDate,
    val plan: MealPlan? = null,
    val isOffline: Boolean = false,
    val menu: SchoolMenu? = null,
    val menuState: MenuState = MenuState.Loading,
    val draft: Draft? = null,
    val isTitleMissing: Boolean = false,
    val isSchoolWrong: Boolean = false,
    /** Settings that are being saved. */
    val saving: MealSettings? = null,
    val isBusy: Boolean = false,
    val note: Note? = null,
) {
    val settings: MealSettings? get() = saving ?: plan?.settings
    val days: List<MealDay> get() = plan?.let { MealRules.days(it, menu, week) }.orEmpty()

    /** Weeks from now. */
    val offset: Int get() = ((week.toEpochDay() - MealRules.weekOf(today).toEpochDay()) / 7).toInt()

    /** Its own name comes with the menu. */
    val school: String get() = menu?.school?.ifEmpty { null } ?: settings?.schoolName.orEmpty()
}

internal class MealsViewModel(private val meals: MealsRepository, private val today: () -> LocalDate) : ViewModel() {
    private val _state = MutableStateFlow(today().let { MealsState(it, MealRules.weekOf(it)) })
    val state: StateFlow<MealsState> = _state.asStateFlow()
    private var watching: Job? = null
    private var asking: Job? = null

    init {
        retry()
    }

    fun retry() {
        watching?.cancel()
        _state.update { it.copy(isOffline = false) }
        watching = viewModelScope.launch {
            val slow = launch {
                delay(10_000)
                _state.update { it.copy(isOffline = it.plan == null) }
            }
            meals.plan.catch { _state.update { it.copy(isOffline = it.plan == null) } }.collect { plan ->
                slow.cancel()
                val before = _state.value.plan?.settings
                _state.update { it.copy(plan = plan, isOffline = false) }
                if (before?.schoolSlug != plan.settings.schoolSlug || before.showSchoolMenu != plan.settings.showSchoolMenu) askSchool()
            }
        }
    }

    fun askSchool(isFresh: Boolean = false) {
        asking?.cancel()
        val now = _state.value
        val settings = now.plan?.settings ?: return
        if (!settings.showSchoolMenu) return _state.update { it.copy(menu = null, menuState = MenuState.Off) }
        _state.update { it.copy(menu = null, menuState = MenuState.Loading) }
        asking = viewModelScope.launch {
            val menu = meals.schoolMenu(settings.schoolSlug, now.week, isFresh)
            _state.update { it.copy(menu = menu, menuState = if (menu == null) MenuState.Failed else MenuState.Ready) }
        }
    }

    fun turn(weeks: Int) {
        val offset = _state.value.offset + weeks
        if (offset in -MAX_WEEKS..MAX_WEEKS) show(offset)
    }

    fun showNow() = show(0)

    private fun show(offset: Int) {
        val day = today()
        _state.update { it.copy(today = day, week = MealRules.weekOf(day).plusWeeks(offset.toLong()), note = null) }
        askSchool()
    }

    fun startMeal(date: LocalDate? = null) = _state.update {
        val day = date ?: it.today.takeIf { today -> today in it.week..it.week.plusDays(6) } ?: it.week
        it.copy(draft = Draft(day), isTitleMissing = false, note = null)
    }

    fun edit(change: Draft.() -> Draft) = _state.update { it.copy(draft = it.draft?.change(), isTitleMissing = false, note = null) }

    fun dropMeal() = _state.update { if (it.isBusy) it else it.copy(draft = null, note = null) }

    fun addMeal() {
        val draft = _state.value.draft ?: return
        val title = draft.title.trim()
        if (title.isEmpty()) return _state.update { it.copy(isTitleMissing = true) }
        send({ copy(draft = null, note = Note(R.string.meals_added, title)) }) {
            addMeal(Meal(draft.id, draft.date, draft.type, title, draft.notes.trim(), replacesSchool = draft.replacesSchool && draft.type.isAtSchool))
        }
    }

    fun remove(meal: Meal) = send({ copy(note = Note(R.string.meals_removed, meal.title)) }) { removeMeal(meal.id) }

    fun change(change: MealSettings.() -> MealSettings) {
        val settings = _state.value.settings ?: return
        if (_state.value.isBusy) return
        _state.update { it.copy(saving = settings.change()) }
        send({ this }) { changeSettings(change) }
    }

    /** True when [link] is a school. */
    fun saveSchool(link: String): Boolean {
        val slug = SchoolMenus.slugIn(link)
        _state.update { it.copy(isSchoolWrong = slug == null, note = null) }
        if (slug == null) return false
        send({ copy(note = Note(R.string.meals_school_saved)) }) { changeSettings { copy(schoolSlug = slug) } }
        return true
    }

    fun forgetNote() = _state.update { it.copy(note = null, isSchoolWrong = false) }

    /** One change at a time. */
    private fun send(done: MealsState.() -> MealsState, action: suspend MealsRepository.() -> Unit) {
        if (_state.value.isBusy) return
        _state.update { it.copy(isBusy = true, note = null) }
        viewModelScope.launch {
            try {
                meals.action()
                _state.update { it.done() }
            } catch (e: HeroException) {
                val words = when (e.reason) {
                    Reason.Offline -> R.string.meals_problem_offline
                    Reason.NotAllowed -> R.string.meals_problem_not_allowed
                    else -> R.string.meals_problem_unknown
                }
                _state.update { it.copy(note = Note(words, isError = true)) }
            } finally {
                _state.update { it.copy(isBusy = false, saving = null) }
            }
        }
    }

    private companion object {
        /** As far as the web goes. */
        const val MAX_WEEKS = 8
    }
}

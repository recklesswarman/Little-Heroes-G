package com.littleheroes.feature.meals

import androidx.activity.compose.BackHandler
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.contract.DayMeal
import com.littleheroes.core.contract.FoodGroup
import com.littleheroes.core.contract.Meal
import com.littleheroes.core.contract.MealDay
import com.littleheroes.core.contract.MealType
import com.littleheroes.core.contract.SchoolMeal
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.ScrollingPage
import com.littleheroes.core.design.SideButton
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle as DateStyle

/** What the family eats this week: the school's menu and the meals the family plans. Handles its own Back inside. */
@Composable
fun MealPlannerPage(services: HeroServices, onBack: () -> Unit, modifier: Modifier = Modifier, today: () -> LocalDate = LocalDate::now) {
    val model = viewModel { MealsViewModel(services.meals, today) }
    val state by model.state.collectAsStateWithLifecycle()
    var isInSettings by rememberSaveable { mutableStateOf(false) }
    val leaveSettings = {
        model.forgetNote()
        isInSettings = false
    }
    BackHandler(enabled = isInSettings, onBack = leaveSettings)
    BackHandler(enabled = state.draft != null, onBack = model::dropMeal)
    val draft = state.draft
    when {
        draft != null -> AddMealPage(state, draft, model, modifier)
        isInSettings -> MealSettingsPage(state, model, leaveSettings, modifier)
        else -> WeekPage(state, model, onBack, { model.forgetNote(); isInSettings = true }, modifier)
    }
}

/** A page with its main button always in sight. */
@Composable
internal fun MealsFrame(
    title: String, onBack: () -> Unit, modifier: Modifier = Modifier, actions: @Composable RowScope.() -> Unit = {},
    foot: (@Composable RowScope.() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit,
) {
    Column(modifier.fillMaxSize()) {
        ScrollingPage(Modifier.weight(1f)) {
            PageHeader(title, onBack = onBack, actions = actions)
            Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 24.dp), Arrangement.spacedBy(14.dp), content = content)
        }
        if (foot != null) {
            Surface(color = MaterialTheme.colorScheme.surfaceContainerLow) {
                Box(Modifier.fillMaxWidth(), Alignment.Center) {
                    Row(Modifier.widthIn(max = 640.dp).padding(horizontal = 16.dp, vertical = 12.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically, foot)
                }
            }
        }
    }
}

/** The headline font at the size of a row. */
internal val RowTitle: TextStyle
    @Composable get() = MaterialTheme.typography.titleLarge.copy(fontSize = 16.sp, lineHeight = 21.sp)

@Composable
internal fun Quiet(text: String, modifier: Modifier = Modifier) =
    Text(text, modifier, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)

@Composable
internal fun Said(note: Note?) {
    if (note != null) Notice(if (note.name == null) stringResource(note.text) else stringResource(note.text, note.name), isError = note.isError)
}

@Composable
private fun WeekPage(state: MealsState, model: MealsViewModel, onBack: () -> Unit, onSettings: () -> Unit, modifier: Modifier) {
    var leaving by remember { mutableStateOf<Meal?>(null) }
    MealsFrame(
        stringResource(R.string.meals_title), onBack, modifier,
        actions = {
            if (state.plan != null) IconButton(onSettings) { Icon(painterResource(R.drawable.meals_gear), stringResource(R.string.meals_settings), Modifier.size(24.dp)) }
        },
        foot = if (state.plan == null) null else ({ MainButton(stringResource(R.string.meals_add), { model.startMeal() }, Modifier.weight(1f), enabled = !state.isBusy) }),
    ) {
        if (state.plan == null) {
            NotReady(state.isOffline, model::retry)
            return@MealsFrame
        }
        WeekRow(state, model)
        Said(state.note)
        when (state.menuState) {
            MenuState.Loading -> Quiet(stringResource(R.string.meals_school_loading), Modifier.semantics { liveRegion = LiveRegionMode.Polite })
            MenuState.Failed -> Notice(stringResource(R.string.meals_school_failed), isError = true) {
                TextButton({ model.askSchool(isFresh = true) }) { Text(stringResource(R.string.meals_try_again), color = MaterialTheme.colorScheme.onErrorContainer) }
            }
            else -> Unit
        }
        state.days.forEach { day -> Day(day, day.date == state.today, isEnabled = !state.isBusy, { model.startMeal(day.date) }, { leaving = it }) }
    }
    leaving?.let { meal ->
        AlertDialog(
            onDismissRequest = { leaving = null },
            title = { Text(stringResource(R.string.meals_remove_question, meal.title)) },
            text = { Text(stringResource(R.string.meals_remove_detail), style = MaterialTheme.typography.bodyLarge) },
            confirmButton = { TextButton({ leaving = null; model.remove(meal) }) { Text(stringResource(R.string.meals_remove_yes)) } },
            dismissButton = { TextButton({ leaving = null }) { Text(stringResource(R.string.meals_keep)) } },
        )
    }
}

@Composable
private fun NotReady(isOffline: Boolean, onRetry: () -> Unit) {
    if (isOffline) {
        Text(stringResource(R.string.meals_offline), style = MaterialTheme.typography.bodyLarge)
        SideButton(stringResource(R.string.meals_try_again), onRetry)
    } else {
        val words = stringResource(R.string.meals_loading)
        Box(Modifier.fillMaxWidth(), Alignment.Center) { CircularProgressIndicator(Modifier.padding(8.dp).size(32.dp).semantics { contentDescription = words }) }
    }
}

@Composable
private fun WeekRow(state: MealsState, model: MealsViewModel) {
    val name = when (state.offset) {
        -1 -> stringResource(R.string.meals_last_week)
        0 -> stringResource(R.string.meals_this_week)
        1 -> stringResource(R.string.meals_next_week)
        else -> stringResource(R.string.meals_week_of, state.week.short())
    }
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Turn(R.drawable.meals_before, R.string.meals_week_before, state.offset > -8) { model.turn(-1) }
            Text(name, Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite }, style = RowTitle.copy(fontSize = 17.sp), textAlign = TextAlign.Center)
            Turn(R.drawable.meals_after, R.string.meals_week_after, state.offset < 8) { model.turn(1) }
        }
        if (state.offset != 0) TextButton(model::showNow, Modifier.heightIn(min = 48.dp)) { Text(stringResource(R.string.meals_back_to_now)) }
    }
}

@Composable
private fun Turn(@DrawableRes icon: Int, @StringRes words: Int, isEnabled: Boolean, onClick: () -> Unit) = FilledTonalIconButton(
    onClick, Modifier.size(48.dp), isEnabled, MaterialTheme.shapes.medium,
    IconButtonDefaults.filledTonalIconButtonColors(MaterialTheme.colorScheme.surfaceContainerHighest, MaterialTheme.colorScheme.onSurface),
) { Icon(painterResource(icon), stringResource(words), Modifier.size(20.dp)) }

@Composable
private fun Day(day: MealDay, isToday: Boolean, isEnabled: Boolean, onAdd: () -> Unit, onRemove: (Meal) -> Unit) {
    val name = day.date.weekday(DateStyle.FULL)
    val title = if (isToday) stringResource(R.string.meals_today, name) else name
    Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer) {
        Column(Modifier.padding(start = 16.dp, end = 4.dp, top = 6.dp, bottom = 12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                // The date goes under the day when large text leaves no room beside it.
                FlowRow(Modifier.weight(1f), Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                    Text(title, Modifier.semantics { heading() }, style = RowTitle)
                    Quiet(day.date.short())
                }
                IconButton(onAdd, enabled = isEnabled) {
                    Icon(painterResource(R.drawable.meals_plus), stringResource(R.string.meals_add_on, title), Modifier.size(24.dp), tint = MaterialTheme.colorScheme.primary)
                }
            }
            if (day.isNoSchool) Quiet(stringResource(R.string.meals_no_school), Modifier.padding(vertical = 2.dp))
            if (day.meals.isEmpty() && !day.isNoSchool) Quiet(stringResource(R.string.meals_none), Modifier.padding(vertical = 2.dp))
            day.meals.forEach { meal -> MealRow(meal, isEnabled, onRemove) }
        }
    }
}

@Composable
private fun MealRow(meal: DayMeal, isEnabled: Boolean, onRemove: (Meal) -> Unit) {
    // With large text the meal's name goes above, so "Breakfast" doesn't break in a narrow column.
    val isStacked = LocalDensity.current.fontScale > 1.15f
    val name = @Composable { modifier: Modifier ->
        Text(stringResource(meal.type.words), modifier, color = MaterialTheme.colorScheme.tertiary, style = MaterialTheme.typography.bodyMedium)
    }
    val dishes = @Composable { modifier: Modifier ->
        Column(modifier, Arrangement.spacedBy(4.dp)) {
            meal.school?.let { FromSchool(it) }
            meal.family.forEach { FromFamily(it, isEnabled) { onRemove(it) } }
        }
    }
    if (isStacked) {
        Column(Modifier.padding(vertical = 4.dp)) {
            name(Modifier)
            dishes(Modifier.fillMaxWidth())
        }
    } else {
        Row(Modifier.padding(vertical = 4.dp), Arrangement.spacedBy(12.dp)) {
            name(Modifier.width(80.dp).padding(top = 3.dp))
            dishes(Modifier.weight(1f))
        }
    }
}

@Composable
private fun FromSchool(meal: SchoolMeal) {
    Column(Modifier.padding(end = 12.dp).semantics(mergeDescendants = true) {}) {
        val or = R.string.meals_or
        if (meal.main.isNotEmpty()) {
            val first = meal.main.dropLast(1).joinToString(", ")
            Text(if (first.isEmpty()) meal.main.last() else stringResource(or, first, meal.main.last()), style = MaterialTheme.typography.bodyLarge)
        }
        meal.extras.groupBy({ it.first }, { it.second }).forEach { (group, names) -> Quiet(stringResource(R.string.meals_group, stringResource(group.words), names.joinToString(", "))) }
        Quiet(stringResource(R.string.meals_from_school))
    }
}

@Composable
private fun FromFamily(meal: Meal, isEnabled: Boolean, onRemove: () -> Unit) {
    val browser = LocalUriHandler.current
    var noBrowser by remember { mutableStateOf(false) }
    Row {
        Column(Modifier.weight(1f)) {
            Column(Modifier.semantics(mergeDescendants = true) {}) {
                Text(meal.title, style = MaterialTheme.typography.bodyLarge)
                if (meal.replacesSchool) Quiet(stringResource(R.string.meals_instead))
                if (meal.notes.isNotEmpty()) Quiet(meal.notes)
                if (meal.source != "app") Quiet(stringResource(R.string.meals_source, meal.source))
            }
            if (meal.recipeUrl.isNotEmpty()) {
                val spoken = stringResource(R.string.meals_recipe_for, meal.title)
                TextButton(
                    {
                        noBrowser = try {
                            browser.openUri(meal.recipeUrl)
                            false
                        } catch (_: IllegalArgumentException) {
                            true
                        }
                    },
                    Modifier.heightIn(min = 48.dp).semantics { contentDescription = spoken },
                ) { Text(stringResource(R.string.meals_recipe)) }
            }
            if (noBrowser) Quiet(stringResource(R.string.meals_no_browser))
        }
        IconButton(onRemove, enabled = isEnabled) {
            Icon(painterResource(R.drawable.meals_trash), stringResource(R.string.meals_remove, meal.title), Modifier.size(22.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

internal val MealType.words
    @StringRes get() = when (this) {
        MealType.Breakfast -> R.string.meals_breakfast
        MealType.Lunch -> R.string.meals_lunch
        MealType.Dinner -> R.string.meals_dinner
        MealType.Snack -> R.string.meals_snack
    }

private val FoodGroup.words
    @StringRes get() = when (this) {
        FoodGroup.Side -> R.string.meals_side
        FoodGroup.Veggie -> R.string.meals_veggie
        FoodGroup.Fruit -> R.string.meals_fruit
        FoodGroup.Milk -> R.string.meals_milk
        FoodGroup.Sauce -> R.string.meals_sauce
        FoodGroup.Snack -> R.string.meals_snacks
    }

@Composable
internal fun LocalDate.weekday(style: DateStyle): String = dayOfWeek.getDisplayName(style, LocalConfiguration.current.locales[0])

@Composable
private fun LocalDate.short(): String = DateTimeFormatter.ofPattern("MMM d", LocalConfiguration.current.locales[0]).format(this)

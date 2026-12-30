package com.littleheroes.feature.inbox

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.rememberViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.ItemAnswer
import com.littleheroes.core.data.ShopPart
import com.littleheroes.core.data.WeeklyItem
import com.littleheroes.core.data.WeeklyItemsRepository
import com.littleheroes.core.design.EmptyState
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.ScrollingPage
import com.littleheroes.core.design.SideButton
import java.time.LocalDate

/** Where the parent comes in. */
internal enum class WeeklyStart { Theme, Surprise, ThemeSet, Check }

private enum class Step { Theme, ThemeSet, Check, Item }

private const val PRICE_STEP = 5

/** One week's new shop items: the theme, and later the items to approve. Handles its own Back. */
@Composable
internal fun WeeklyPages(services: HeroServices, week: LocalDate, start: WeeklyStart, onBack: () -> Unit, modifier: Modifier = Modifier, onOpenRewards: () -> Unit) {
    // Its own owner, so each week gets fresh pages that go away with it.
    val model = viewModel<WeeklyViewModel>(rememberViewModelStoreOwner(), factory = WeeklyViewModel.factory(services, week))
    val state by model.state.collectAsStateWithLifecycle()
    var step by rememberSaveable {
        mutableStateOf(
            when (start) {
                WeeklyStart.Theme -> Step.Theme
                WeeklyStart.Surprise, WeeklyStart.ThemeSet -> Step.ThemeSet
                WeeklyStart.Check -> Step.Check
            },
        )
    }
    var part by rememberSaveable { mutableStateOf(ShopPart.Weapon) }
    var isChanging by rememberSaveable { mutableStateOf(false) }
    var hasAsked by rememberSaveable { mutableStateOf(false) }
    val surprise = { model.setTheme(null, onCancelled = onBack) {} }
    val back = {
        model.closeProblem()
        when {
            step == Step.Item -> step = Step.Check
            step == Step.Theme && isChanging -> step = Step.ThemeSet
            else -> onBack()
        }
    }
    BackHandler(onBack = back)
    LaunchedEffect(model) {
        // After the app was away, the week is read again.
        when {
            state.series != null || start == WeeklyStart.Theme && step == Step.Theme -> Unit
            start == WeeklyStart.Surprise && !hasAsked -> {
                hasAsked = true
                surprise()
            }
            else -> model.load()
        }
    }
    // The parent closed the PIN screen, so there is nothing to see here.
    if (state.isClosed) LaunchedEffect(Unit) { onBack() }

    val item = state.series?.items?.find { it.part == part }
    when {
        step == Step.Theme -> ThemePage(state, back, modifier) { theme ->
            model.setTheme(theme) { step = Step.ThemeSet }
        }
        step == Step.ThemeSet -> ThemeSetPage(state, back, surprise, model::load, modifier) {
            isChanging = true
            step = Step.Theme
        }
        step == Step.Item && item != null -> ItemPage(item, state, model, back, modifier) { step = Step.Check }
        else -> CheckPage(state, model, back, onOpenRewards, modifier) {
            part = it.part
            step = Step.Item
        }
    }
}

@Composable
internal fun WeeklyScreen(title: String, onBack: () -> Unit, modifier: Modifier, content: @Composable ColumnScope.() -> Unit) {
    ScrollingPage(modifier.fillMaxSize().imePadding(), rememberScrollState()) {
        PageHeader(title, onBack = onBack)
        Column(Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 24.dp), Arrangement.spacedBy(12.dp), content = content)
    }
}

@Composable
internal fun Problem(problem: Trouble?, modifier: Modifier = Modifier) {
    if (problem != null) Notice(stringResource(R.string.weekly_not_saved, whyText(problem.reason, problem.serverMessage)), modifier, isError = true)
}

@Composable
private fun NotLoaded(state: WeeklyState, onRetry: () -> Unit) {
    val why = state.cantLoad
    if (why == null) {
        Loading(stringResource(R.string.weekly_loading))
    } else {
        EmptyState(stringResource(R.string.weekly_cant_load), whyText(why.reason, why.serverMessage))
        SideButton(stringResource(R.string.weekly_try_again), onRetry, Modifier.fillMaxWidth())
    }
}

// --- The theme ---

/** Null is "Surprise me". */
@Composable
private fun ThemePage(state: WeeklyState, onBack: () -> Unit, modifier: Modifier, onUse: (String?) -> Unit) {
    var theme by rememberSaveable { mutableStateOf(state.series?.theme.orEmpty()) }
    val focus = LocalFocusManager.current
    val use = { picked: String? ->
        focus.clearFocus()
        onUse(picked)
    }
    WeeklyScreen(stringResource(R.string.weekly_title), onBack, modifier) {
        Panel {
            Text(stringResource(R.string.weekly_your_theme), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
            Field(stringResource(R.string.weekly_your_theme), theme, WeeklyItemsRepository.MAX_THEME) { theme = it }
            Text(stringResource(R.string.weekly_ideas), style = RowTitle)
            FlowRow(Modifier.selectableGroup(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp)) {
                stringArrayResource(R.array.weekly_theme_ideas).forEach { idea ->
                    Choice(idea, theme.trim() == idea, Modifier.selectable(theme.trim() == idea, role = Role.RadioButton) { theme = idea })
                }
            }
            Problem(state.problem)
            MainButton(stringResource(R.string.weekly_use_theme), { use(theme.trim()) }, Modifier.fillMaxWidth(), enabled = theme.isNotBlank(), busy = state.savingTheme)
            SideButton(stringResource(R.string.weekly_surprise), { use(null) }, Modifier.fillMaxWidth().heightIn(min = 56.dp), enabled = !state.savingTheme, icon = R.drawable.inbox_spark)
        }
        val count = state.settings.parts.size
        Quiet(pluralStringResource(R.plurals.weekly_you_get, count, count, dayAtTime(state.settings.makeAt)), Modifier.padding(horizontal = 4.dp))
    }
}

/** A pill to pick. [action] makes it pressable. */
@Composable
internal fun Choice(text: String, isOn: Boolean, action: Modifier) {
    val colors = MaterialTheme.colorScheme
    Surface(
        Modifier.clip(CircleShape).then(action),
        shape = CircleShape,
        color = if (isOn) colors.primaryContainer else colors.surfaceContainer,
        contentColor = if (isOn) colors.onPrimaryContainer else colors.onSurface,
        border = BorderStroke(2.dp, if (isOn) colors.primary else colors.surfaceContainerHighest),
    ) {
        Box(Modifier.heightIn(min = 48.dp).padding(horizontal = 16.dp, vertical = 8.dp), Alignment.Center) { Text(text, style = MaterialTheme.typography.titleMedium) }
    }
}

@Composable
private fun Field(name: String, text: String, max: Int, minLines: Int = 1, onType: (String) -> Unit) = OutlinedTextField(
    value = text,
    onValueChange = { onType(it.replace('\n', ' ').take(max)) },
    modifier = Modifier.fillMaxWidth().semantics { contentDescription = name },
    textStyle = MaterialTheme.typography.bodyLarge,
    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
    minLines = minLines,
    shape = MaterialTheme.shapes.medium,
    colors = OutlinedTextFieldDefaults.colors(
        focusedContainerColor = MaterialTheme.colorScheme.surfaceContainerLowest,
        unfocusedContainerColor = MaterialTheme.colorScheme.surfaceContainerLowest,
    ),
)

@Composable
private fun ThemeSetPage(state: WeeklyState, onBack: () -> Unit, onSurprise: () -> Unit, onLoad: () -> Unit, modifier: Modifier, onChange: () -> Unit) {
    WeeklyScreen(stringResource(R.string.weekly_title), onBack, modifier) {
        val series = state.series
        if (series == null) {
            // "Surprise me" from the Inbox didn't arrive.
            if (state.problem != null) {
                Problem(state.problem)
                SideButton(stringResource(R.string.weekly_try_again), onSurprise, Modifier.fillMaxWidth())
            } else {
                NotLoaded(state, onLoad)
            }
            return@WeeklyScreen
        }
        val theme = series.theme
        Panel {
            Row(Modifier.semantics(mergeDescendants = true) {}, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                if (theme != null || series.isSurprise) IconBadge(R.drawable.inbox_check, MaterialTheme.colorScheme.primary) else IconBadge(R.drawable.inbox_spark, MaterialTheme.colorScheme.tertiary)
                Column(Modifier.weight(1f)) {
                    Quiet(stringResource(R.string.weekly_this_week))
                    Text(
                        when {
                            theme != null -> stringResource(R.string.weekly_theme_week, theme)
                            series.isSurprise -> stringResource(R.string.weekly_surprise_week)
                            else -> stringResource(R.string.weekly_no_theme)
                        },
                        Modifier.semantics { heading() },
                        style = MaterialTheme.typography.titleLarge,
                    )
                }
            }
            Text(stringResource(R.string.weekly_when_made, dayAtTime(state.settings.makeAt)), style = MaterialTheme.typography.bodyLarge)
            SideButton(stringResource(R.string.weekly_change_theme), onChange, Modifier.fillMaxWidth().heightIn(min = 56.dp))
        }
        Quiet(stringResource(R.string.weekly_season), Modifier.padding(horizontal = 4.dp))
    }
}

// --- Checking ---

@Composable
private fun CheckPage(state: WeeklyState, model: WeeklyViewModel, onBack: () -> Unit, onOpenRewards: () -> Unit, modifier: Modifier, onOpen: (WeeklyItem) -> Unit) {
    val series = state.series
    val title = series?.theme?.let { stringResource(R.string.weekly_theme_week, it) } ?: stringResource(R.string.weekly_title)
    val trying = state.glance?.trying
    LaunchedEffect(trying) {
        // More items came while the page was open.
        if (series != null && trying != null && trying < series.trying && state.busy.isEmpty()) model.load()
    }
    if (series == null) {
        WeeklyScreen(title, onBack, modifier) { NotLoaded(state, model::load) }
        return
    }
    val items = state.toCheck
    if (items.isEmpty()) {
        DonePage(title, series.items, series.trying, series.leftOut, onBack, onOpenRewards, modifier)
        return
    }
    BoxWithConstraints(modifier.fillMaxSize()) {
        val short = isShort(maxHeight / LocalDensity.current.fontScale.coerceAtLeast(1f))
        val approveAll = @Composable { width: Modifier ->
            MainButton(stringResource(R.string.weekly_approve_all, items.size), { model.answer(items, true) }, width, busy = state.busy.containsAll(items.map { it.part }))
        }
        Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
            Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()), horizontalAlignment = Alignment.CenterHorizontally) {
                Column(Modifier.widthIn(max = PageWidth)) {
                    PageHeader(title, onBack = onBack)
                    Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp), Arrangement.spacedBy(12.dp)) {
                        FlowRow(Modifier.fillMaxWidth().padding(horizontal = 4.dp), Arrangement.SpaceBetween) {
                            Quiet(pluralStringResource(R.plurals.weekly_items_to_check, items.size, items.size))
                            Quiet(stringResource(R.string.weekly_tap_one))
                        }
                        Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer) {
                            Column(Modifier.padding(horizontal = 12.dp)) {
                                items.forEachIndexed { index, item ->
                                    if (index > 0) HorizontalDivider(color = MaterialTheme.colorScheme.surfaceContainerHighest)
                                    ItemRow(item, item.part in state.busy, { onOpen(item) }) { model.answer(listOf(item), it) }
                                }
                            }
                        }
                        MissingItems(series.trying, series.leftOut, Modifier.padding(horizontal = 4.dp))
                        if (short && items.size > 1) approveAll(Modifier.fillMaxWidth())
                    }
                }
            }
            val width = Modifier.widthIn(max = PageWidth).fillMaxWidth().padding(horizontal = 16.dp)
            Problem(state.problem, width.padding(top = 8.dp))
            if (!short && items.size > 1) approveAll(width.padding(top = 8.dp, bottom = 16.dp))
        }
    }
}

@Composable
private fun ItemRow(item: WeeklyItem, busy: Boolean, onOpen: () -> Unit, onAnswer: (Boolean) -> Unit) {
    BoxWithConstraints {
        // Large text on a phone leaves no room for the buttons beside the name.
        val stacked = maxWidth / LocalDensity.current.fontScale < 280.dp
        val answers = @Composable {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilledTonalIconButton({ onAnswer(false) }, Modifier.size(48.dp), !busy) { NamedIcon(R.drawable.inbox_close, stringResource(R.string.weekly_deny_item, item.name)) }
                FilledIconButton({ onAnswer(true) }, Modifier.size(48.dp), !busy) { NamedIcon(R.drawable.inbox_check, stringResource(R.string.weekly_approve_item, item.name)) }
            }
        }
        Column(Modifier.padding(vertical = 10.dp), Arrangement.spacedBy(8.dp), Alignment.End) {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Row(
                    Modifier.weight(1f).heightIn(min = 56.dp).clip(MaterialTheme.shapes.medium).clickable(role = Role.Button, onClick = onOpen),
                    Arrangement.spacedBy(12.dp),
                    Alignment.CenterVertically,
                ) {
                    ItemPicture(item.picture, 56.dp)
                    Column(Modifier.weight(1f)) {
                        Text(item.name, style = RowTitle)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                            Quiet(partName(item.part))
                            Coins(item.price, MaterialTheme.typography.bodyMedium)
                        }
                    }
                }
                if (!stacked) answers()
            }
            if (stacked) answers()
        }
    }
}

@Composable
private fun DonePage(title: String, items: List<WeeklyItem>, trying: Int, leftOut: Int, onBack: () -> Unit, onOpenRewards: () -> Unit, modifier: Modifier) {
    val approved = items.count { it.answer == ItemAnswer.Approved }
    val denied = items.count { it.answer == ItemAnswer.Denied }
    WeeklyScreen(title, onBack, modifier) {
        Panel {
            Row(Modifier.semantics(mergeDescendants = true) {}, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                IconBadge(R.drawable.inbox_check, MaterialTheme.colorScheme.primary)
                Column(Modifier.weight(1f)) {
                    Quiet(stringResource(R.string.weekly_all_checked))
                    Text(
                        if (approved == 0) stringResource(R.string.weekly_none_in_shop) else pluralStringResource(R.plurals.weekly_in_shop, approved, approved),
                        Modifier.semantics { heading() },
                        style = MaterialTheme.typography.titleLarge,
                    )
                }
            }
            val words = listOfNotNull(
                if (approved > 0) stringResource(R.string.weekly_kids_alert) else null,
                if (approved > 0 && denied > 0) pluralStringResource(R.plurals.weekly_denied, denied, denied) else null,
            )
            if (words.isNotEmpty()) Text(words.joinToString(" "), style = MaterialTheme.typography.bodyLarge)
            MissingItems(trying, leftOut)
            if (approved > 0) MainButton(stringResource(R.string.weekly_open_rewards), onOpenRewards, Modifier.fillMaxWidth())
            SideButton(stringResource(R.string.weekly_back_to_inbox), onBack, Modifier.fillMaxWidth().heightIn(min = 56.dp))
        }
    }
}

// --- One item ---

@Composable
private fun ItemPage(item: WeeklyItem, state: WeeklyState, model: WeeklyViewModel, onBack: () -> Unit, modifier: Modifier, onAnswered: () -> Unit) {
    var isChanging by rememberSaveable { mutableStateOf(false) }
    val isWaiting = item.answer == ItemAnswer.Waiting
    // Another phone may have answered while this page was open.
    LaunchedEffect(isWaiting) { if (!isWaiting) onAnswered() }
    DisposableEffect(model) { onDispose { model.savePrice(item) } }
    val busy = item.part in state.busy || state.remaking == item.part
    val answer = { approve: Boolean ->
        model.answer(listOf(item), approve)
        onAnswered()
    }
    BoxWithConstraints(modifier.fillMaxSize()) {
        val short = isShort(maxHeight / LocalDensity.current.fontScale.coerceAtLeast(1f))
        val answers = @Composable {
            SideBySide(
                { SideButton(stringResource(R.string.weekly_deny), { answer(false) }, it.heightIn(min = 56.dp), enabled = !busy, spoken = stringResource(R.string.weekly_deny_item, item.name)) },
                { MainButton(stringResource(R.string.weekly_approve), { answer(true) }, it, enabled = !busy) },
            )
        }
        Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
            ScrollingPage(Modifier.weight(1f)) {
                PageHeader(item.name, onBack = onBack)
                Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(12.dp)) {
                    Panel {
                        BigPicture(item, state.remaking == item.part)
                        Quiet(partName(item.part))
                        Text(item.story, style = MaterialTheme.typography.bodyLarge)
                        item.bonus?.let { bonus ->
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                                Surface(color = MaterialTheme.colorScheme.surfaceContainer, contentColor = MaterialTheme.colorScheme.primary) { Picture(R.drawable.inbox_spark, Modifier.size(20.dp)) }
                                Text(bonusWords(bonus), style = MaterialTheme.typography.bodyLarge)
                            }
                        }
                        Stepper(
                            stringResource(R.string.weekly_price),
                            canLess = !busy && item.price > PRICE_STEP,
                            canMore = !busy && item.price < WeeklyItemsRepository.MAX_PRICE,
                            onTurn = { up -> model.setPrice(item, item.price + if (up) PRICE_STEP else -PRICE_STEP) },
                        ) { Coins(item.price, RowTitle, it) }
                        SideBySide(
                            { SideButton(stringResource(R.string.weekly_change), { isChanging = true }, it.heightIn(min = 56.dp), enabled = !busy, icon = R.drawable.inbox_pencil) },
                            { SideButton(stringResource(R.string.weekly_make_again), { model.makeAgain(item) }, it.heightIn(min = 56.dp), enabled = !busy && state.remaking == null && item.remakesLeft > 0, icon = R.drawable.inbox_again) },
                        )
                        if (item.remakesLeft == 0) Quiet(stringResource(R.string.weekly_no_more_tries))
                    }
                    if (!isChanging) Problem(state.problem)
                    if (short) answers()
                }
            }
            if (!short) Box(Modifier.widthIn(max = PageWidth).padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 16.dp)) { answers() }
        }
    }
    if (isChanging) ChangeWords(item, state, { isChanging = false }) { name, story -> model.setWords(item, name, story) { isChanging = false } }
}

@Composable
private fun BigPicture(item: WeeklyItem, isRemaking: Boolean) {
    Surface(Modifier.fillMaxWidth().height(208.dp), shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainerHigh) {
        Box(Modifier.fillMaxSize().padding(16.dp), Alignment.Center) {
            if (isRemaking) {
                val words = stringResource(R.string.weekly_making_again)
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    CircularProgressIndicator()
                    Centered(words)
                }
            } else {
                LoadedPicture(item.picture, Modifier.fillMaxSize())
            }
        }
    }
}

@Composable
private fun ChangeWords(item: WeeklyItem, state: WeeklyState, onClose: () -> Unit, onSave: (String, String) -> Unit) {
    var name by rememberSaveable { mutableStateOf(item.name) }
    var story by rememberSaveable { mutableStateOf(item.story) }
    // A problem from before this was opened isn't about it.
    var hasSent by remember { mutableStateOf(false) }
    val busy = item.part in state.busy
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text(stringResource(R.string.weekly_change)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) {
                Text(stringResource(R.string.weekly_name), style = RowTitle)
                Field(stringResource(R.string.weekly_name), name, WeeklyItemsRepository.MAX_NAME) { name = it }
                Text(stringResource(R.string.weekly_story), style = RowTitle)
                Field(stringResource(R.string.weekly_story), story, WeeklyItemsRepository.MAX_STORY, minLines = 2) { story = it }
                if (hasSent && !busy) Problem(state.problem)
            }
        },
        confirmButton = {
            TextButton(
                {
                    hasSent = true
                    onSave(name, story)
                },
                enabled = !busy && name.isNotBlank() && story.isNotBlank(),
            ) { Text(stringResource(R.string.weekly_save)) }
        },
        dismissButton = { TextButton(onClose) { Text(stringResource(R.string.weekly_cancel)) } },
    )
}

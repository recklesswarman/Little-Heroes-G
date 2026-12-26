package com.littleheroes.feature.rewards

import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CornerSize
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLocale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.littleheroes.core.design.EmptyState
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.SideButton
import kotlinx.coroutines.delay
import java.text.NumberFormat

private const val SLOW_MS = 8_000L

@Composable
internal fun RewardsPage(
    state: PartState,
    part: Part,
    notice: String?,
    onPart: (Part) -> Unit,
    onStep: (PriceRow, Boolean) -> Unit,
    onOpen: (PriceRow) -> Unit,
    onAdd: () -> Unit,
    onTryAgain: () -> Unit,
    onSearch: (String) -> Unit,
    onFilter: (String?) -> Unit,
    modifier: Modifier = Modifier,
) {
    BoxWithConstraints(modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        val fontScale = LocalDensity.current.fontScale
        // On a short window everything scrolls together. Otherwise the list would get a sliver.
        val isShort = maxHeight < 520.dp * fontScale
        // Three 48dp targets and their gaps sit beside the name. Without room for it, they go below.
        val isNarrow = (minOf(maxWidth, PAGE_WIDTH) - 250.dp) / fontScale < 120.dp

        val top = @Composable {
            PageHeader(stringResource(R.string.rewards_title), detail = stringResource(R.string.rewards_detail))
            PartPicker(part, onPart, Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
        }
        val add = @Composable {
            if (part == Part.Real && state is PartState.Ready) {
                MainButton(
                    stringResource(R.string.rewards_add),
                    onClick = onAdd,
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
                )
            }
        }

        // The keyboard only shrinks the list. It must not make the window count as short.
        Column(Modifier.widthIn(max = PAGE_WIDTH).fillMaxSize().imePadding()) {
            if (!isShort) top()
            key(part) {
                LazyColumn(
                    Modifier.weight(1f).fillMaxWidth(),
                    state = rememberLazyListState(),
                    contentPadding = PaddingValues(vertical = 8.dp),
                ) {
                    if (isShort) item(key = "top") { Column { top() } }
                    if (notice != null) {
                        item(key = "notice") { Notice(notice, Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp)) }
                    }
                    when (state) {
                        PartState.Loading -> item(key = "loading") { Loading() }
                        is PartState.Failed -> item(key = "failed") { Failed(state.problem, onTryAgain) }
                        is PartState.Ready -> {
                            item(key = "filters") { Filters(state, part, onSearch, onFilter) }
                            if (state.rows.isEmpty()) {
                                item(key = "empty") { Empty(state, part, onFilter) }
                            } else {
                                rows(state.rows, part, isNarrow, onStep, onOpen)
                            }
                        }
                    }
                    if (isShort) item(key = "add") { add() }
                }
            }
            if (!isShort) add()
        }
    }
}

private val PAGE_WIDTH = 640.dp

private fun LazyListScope.rows(
    rows: List<PriceRow>,
    part: Part,
    isNarrow: Boolean,
    onStep: (PriceRow, Boolean) -> Unit,
    onOpen: (PriceRow) -> Unit,
) {
    itemsIndexed(rows, key = { _, row -> row.item.key }) { index, row ->
        // One panel cut into rows, because the shop can be long and Panel draws everything at once.
        val isLast = index == rows.lastIndex
        val square = CornerSize(0.dp)
        val large = MaterialTheme.shapes.large
        val shape = large.copy(
            topStart = if (index == 0) large.topStart else square,
            topEnd = if (index == 0) large.topEnd else square,
            bottomStart = if (isLast) large.bottomStart else square,
            bottomEnd = if (isLast) large.bottomEnd else square,
        )
        Column(
            Modifier.padding(horizontal = 16.dp)
                .clip(shape)
                .background(MaterialTheme.colorScheme.surfaceContainer)
                .padding(horizontal = 16.dp),
        ) {
            Row(row, isNarrow, onStep = { up -> onStep(row, up) }, onOpen = { onOpen(row) })
            if (!isLast) HorizontalDivider(color = MaterialTheme.colorScheme.surfaceContainerHighest)
        }
    }
    item(key = "unit") {
        Column(Modifier.padding(horizontal = 20.dp, vertical = 14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            val isReal = part == Part.Real
            Detail(stringResource(if (isReal) R.string.rewards_unit_real else R.string.rewards_unit_shop))
            Detail(stringResource(if (isReal) R.string.rewards_hint_real else R.string.rewards_hint_shop))
        }
    }
}

@Composable
private fun Detail(text: String) =
    Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)

/** The headline font at the size of a row. The theme's own small titles use the body font. */
@Composable
private fun smallHeadline() = MaterialTheme.typography.titleLarge.copy(fontSize = 16.sp, lineHeight = 21.sp)

@Composable
private fun PartPicker(part: Part, onPart: (Part) -> Unit, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    Row(
        modifier.fillMaxWidth()
            .clip(MaterialTheme.shapes.medium)
            .background(colors.surfaceContainerLowest)
            .padding(4.dp)
            .selectableGroup(),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Part.entries.forEach { each ->
            val isOn = each == part
            Box(
                Modifier.weight(1f)
                    .heightIn(min = 48.dp)
                    .clip(MaterialTheme.shapes.small)
                    .background(if (isOn) colors.secondary else colors.surfaceContainerLowest)
                    .selectable(selected = isOn, role = Role.Tab, onClick = { onPart(each) })
                    .padding(horizontal = 8.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    stringResource(if (each == Part.Real) R.string.rewards_real else R.string.rewards_shop),
                    color = if (isOn) colors.onSecondary else colors.onSurfaceVariant,
                    style = smallHeadline(),
                    textAlign = TextAlign.Center,
                )
            }
        }
    }
}

@Composable
private fun Row(row: PriceRow, isNarrow: Boolean, onStep: (Boolean) -> Unit, onOpen: () -> Unit) {
    Column(Modifier.padding(vertical = 8.dp)) {
        if (isNarrow) {
            Name(row, onOpen, Modifier.fillMaxWidth())
            PriceButtons(row, onStep, onOpen, Modifier.align(Alignment.End))
        } else {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Name(row, onOpen, Modifier.weight(1f))
                PriceButtons(row, onStep, onOpen)
            }
        }
        Field.entries.forEach { SaveStatus(row, it) }
    }
}

@Composable
private fun Name(row: PriceRow, onOpen: () -> Unit, modifier: Modifier = Modifier) {
    Column(
        modifier.clip(MaterialTheme.shapes.small)
            .clickable(onClickLabel = stringResource(R.string.rewards_open), role = Role.Button, onClick = onOpen)
            .heightIn(min = 68.dp)
            .padding(vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(3.dp, Alignment.CenterVertically),
    ) {
        Text(row.item.title, style = smallHeadline())
        Detail(row.who())
    }
}

@Composable
private fun PriceButtons(row: PriceRow, onStep: (Boolean) -> Unit, onOpen: () -> Unit, modifier: Modifier = Modifier) {
    val title = row.item.title
    val words = row.priceWords()
    val typePrice = stringResource(R.string.rewards_type_price, title, words)
    val locale = LocalLocale.current.platformLocale
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        StepButton(R.drawable.rewards_minus, stringResource(R.string.rewards_lower, title, words), row.price > 1) { onStep(false) }
        Box(
            Modifier.clip(MaterialTheme.shapes.small)
                .clickable(role = Role.Button, onClick = onOpen)
                // Reads the new price after a tap on minus or plus.
                .semantics {
                    contentDescription = typePrice
                    liveRegion = LiveRegionMode.Polite
                }
                .defaultMinSize(56.dp, 48.dp)
                .padding(horizontal = 4.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                remember(locale, row.price) { NumberFormat.getIntegerInstance(locale).format(row.price) },
                style = MaterialTheme.typography.titleLarge,
                color = MaterialTheme.colorScheme.secondary,
                maxLines = 1,
            )
        }
        StepButton(R.drawable.rewards_plus, stringResource(R.string.rewards_raise, title, words), row.price < row.item.maxPrice) {
            onStep(true)
        }
    }
}

@Composable
private fun StepButton(@DrawableRes icon: Int, label: String, enabled: Boolean, onClick: () -> Unit) {
    FilledIconButton(
        onClick = onClick,
        modifier = Modifier.size(48.dp),
        enabled = enabled,
        shape = MaterialTheme.shapes.small,
        colors = IconButtonDefaults.filledIconButtonColors(
            containerColor = MaterialTheme.colorScheme.surfaceContainerHighest,
            contentColor = MaterialTheme.colorScheme.onSurface,
        ),
    ) { Icon(painterResource(icon), contentDescription = label, modifier = Modifier.size(20.dp)) }
}

@Composable
internal fun Loading(modifier: Modifier = Modifier) {
    var isSlow by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        delay(SLOW_MS)
        isSlow = true
    }
    Column(
        modifier.fillMaxWidth().padding(32.dp).semantics { liveRegion = LiveRegionMode.Polite },
        verticalArrangement = Arrangement.spacedBy(16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        CircularProgressIndicator()
        Text(
            stringResource(if (isSlow) R.string.rewards_loading_slow else R.string.rewards_loading),
            style = MaterialTheme.typography.bodyLarge,
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun Failed(problem: Problem, onTryAgain: () -> Unit) {
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        EmptyState(stringResource(R.string.rewards_failed_title), problem.text())
        SideButton(stringResource(R.string.rewards_try_again), onTryAgain)
    }
}

@Composable
private fun Filters(state: PartState.Ready, part: Part, onSearch: (String) -> Unit, onFilter: (String?) -> Unit) {
    // Nothing to look through in an empty shop.
    val canSearch = part == Part.Shop && (state.rows.isNotEmpty() || state.query.isNotEmpty())
    if (!canSearch && state.pills.isEmpty()) return
    Column(Modifier.padding(bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (canSearch) {
            TypedField(
                value = state.query,
                onValue = onSearch,
                label = stringResource(R.string.rewards_search),
                modifier = Modifier.padding(horizontal = 16.dp),
                clearLabel = stringResource(R.string.rewards_search_clear),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            )
        }
        if (state.pills.isNotEmpty()) {
            // One line that scrolls sideways, because the shop can have a dozen categories.
            LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(state.pills, key = { it.id.orEmpty() }) { pill ->
                    Choice(pill.words(part), pill.id == state.chosen, { onFilter(pill.id) })
                }
            }
        }
        if (state.query.isNotBlank() && state.rows.isNotEmpty()) {
            Text(
                pluralStringResource(R.plurals.rewards_found, state.rows.size, state.rows.size),
                Modifier.padding(horizontal = 20.dp).semantics { liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun Pill.words(part: Part, withCount: Boolean = true): String {
    val words = name ?: when (id) {
        THEMES -> stringResource(R.string.rewards_filter_themes)
        PETS -> stringResource(R.string.rewards_filter_pets)
        else -> stringResource(if (part == Part.Real) R.string.rewards_all_kids else R.string.rewards_filter_all)
    }
    return if (count == null || !withCount) words else stringResource(R.string.rewards_filter_count, words, count)
}

/** Says why there is nothing: no items at all, or none that fit the filter. */
@Composable
private fun Empty(state: PartState.Ready, part: Part, onFilter: (String?) -> Unit) {
    val chosen = state.pills.find { it.id == state.chosen && it.id != null }?.words(part = part, withCount = false)
    val query = state.query.trim()
    val anywhere = state.anywhere
    Column(
        Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite },
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        when {
            query.isNotEmpty() -> EmptyState(
                stringResource(R.string.rewards_nothing_found),
                if (chosen == null) {
                    stringResource(R.string.rewards_no_match, query)
                } else {
                    stringResource(R.string.rewards_no_match_in, query, chosen)
                },
            )
            chosen != null && part == Part.Real -> EmptyState(
                stringResource(R.string.rewards_empty_kid_title, chosen),
                pluralStringResource(R.plurals.rewards_empty_kid, anywhere, anywhere, chosen),
            )
            part == Part.Real -> EmptyState(stringResource(R.string.rewards_empty_real_title), stringResource(R.string.rewards_empty_real))
            else -> EmptyState(stringResource(R.string.rewards_empty_shop_title), stringResource(R.string.rewards_empty_shop))
        }
        if (chosen != null && anywhere > 0) {
            SideButton(
                if (part == Part.Real) {
                    stringResource(R.string.rewards_show_all_kids)
                } else {
                    pluralStringResource(R.plurals.rewards_show_matches, anywhere, anywhere)
                },
                onClick = { onFilter(null) },
            )
        }
    }
}

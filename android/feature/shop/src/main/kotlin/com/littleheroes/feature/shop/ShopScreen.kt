package com.littleheroes.feature.shop

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.ItemGroup
import com.littleheroes.core.data.ItemUse
import com.littleheroes.core.data.KidItem
import com.littleheroes.core.data.Treat
import com.littleheroes.core.design.EmptyState
import com.littleheroes.core.design.SideButton
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.pictures.KidPill
import com.littleheroes.core.pictures.KidTab
import com.littleheroes.core.pictures.KidTabs
import com.littleheroes.core.pictures.Money
import com.littleheroes.core.pictures.Price
import com.littleheroes.core.pictures.kidText
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.core.pictures.softEnd
import com.littleheroes.core.pictures.R as Parts

/**
 * The kids' shop: family treats that a parent says yes to, and digital items that are bought right
 * away. The frame around it shows the kid, the points and the coins. [speak] reads text aloud.
 */
@Composable
fun ShopScreen(services: HeroServices, heroId: String, speak: (String) -> Unit, modifier: Modifier = Modifier) {
    val model = viewModel<ShopViewModel>(key = "shop $heroId", factory = ShopViewModel.factory(heroId, services.kidShop))
    val state by model.state.collectAsStateWithLifecycle()
    when (val now = state) {
        ShopUiState.Loading -> Box(modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            val words = stringResource(R.string.shop_loading)
            CircularProgressIndicator(Modifier.semantics { contentDescription = words })
        }
        ShopUiState.CantOpen -> Column(modifier.fillMaxSize(), Arrangement.Center, Alignment.CenterHorizontally) {
            Text(stringResource(R.string.shop_cant_open), Modifier.padding(16.dp), style = kidTitle(22.sp))
            SideButton(stringResource(R.string.shop_try_again), model::tryAgain)
        }
        is ShopUiState.Open -> OpenShop(now, model, speak, modifier)
    }
}

@Composable
private fun OpenShop(state: ShopUiState.Open, model: ShopViewModel, speak: (String) -> Unit, modifier: Modifier) {
    if (isPhoneWindow()) return PhoneShop(state, model, speak, modifier)
    BoxWithConstraints(modifier.fillMaxSize()) {
        val isWide = maxWidth > maxHeight && maxWidth >= 720.dp
        val picked = @Composable { at: Modifier -> Picked(state, model, speak, isWide, at) }
        if (isWide) {
            Row(horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                Shelves(state, model, tall = false, Modifier.weight(1f).fillMaxHeight())
                picked(Modifier.width(330.dp).fillMaxHeight())
            }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Shelves(state, model, tall = true, Modifier.weight(1.6f).fillMaxWidth())
                picked(Modifier.weight(1f).fillMaxWidth())
            }
        }
    }
}

/** The things to choose from get the whole page, and what the kid picks comes up from below. */
@Composable
private fun PhoneShop(state: ShopUiState.Open, model: ShopViewModel, speak: (String) -> Unit, modifier: Modifier) {
    var isPicked by rememberSaveable { mutableStateOf(false) }
    val scroll = rememberLazyGridState()
    LaunchedEffect(state.side, state.group) { scroll.scrollToItem(0) }
    val window = LocalWindowInfo.current.containerDpSize
    LazyVerticalGrid(
        columns = if (window.width > window.height) GridCells.Adaptive(150.dp) else GridCells.Fixed(2),
        modifier = modifier.fillMaxSize().softEnd(scroll),
        state = scroll,
        contentPadding = PaddingValues(bottom = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item(span = { GridItemSpan(maxLineSpan) }) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Sides(state, model, Modifier.fillMaxWidth())
                if (state.side == ShopSide.Items) {
                    FlowRow(Modifier.selectableGroup(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp)) {
                        // Short words first: they fill one line, and the two long ones the next.
                        Filters(state, model, ItemGroup.entries.sortedBy { it == ItemGroup.HeroAndPet || it == ItemGroup.Collectibles }, 11.dp)
                    }
                }
                if (state.count == 0) NothingHere(state.side) else Count(state.count)
            }
        }
        cards(state, 104.dp, isPhone = true, isOn = { false }) { pick ->
            pick(model)
            isPicked = true
        }
    }
    if (isPicked) PickedSheet(state, model, speak, { isPicked = false })
}

private val ShopUiState.Open.count get() = if (side == ShopSide.Treats) shop.treats.size else items.size

@Composable
private fun Sides(state: ShopUiState.Open, model: ShopViewModel, modifier: Modifier) = KidTabs(
    listOf(
        KidTab(ShopSide.Treats, stringResource(R.string.shop_family_treats), Parts.drawable.kid_star),
        KidTab(ShopSide.Items, stringResource(R.string.shop_digital_items), Parts.drawable.kid_coin),
    ),
    state.side, model::show, modifier,
)

@Composable
private fun Count(count: Int, modifier: Modifier = Modifier) =
    Text(pluralStringResource(R.plurals.shop_count, count, count), modifier, color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(17.sp))

@Composable
private fun Filters(state: ShopUiState.Open, model: ShopViewModel, groups: List<ItemGroup> = ItemGroup.entries, sides: Dp = 18.dp) {
    KidPill(stringResource(R.string.shop_filter_all), state.group == null, { model.filter(null) }, sides = sides)
    groups.forEach { group -> KidPill(stringResource(group.words), state.group == group, { model.filter(group) }, sides = sides) }
}

@Composable
private fun NothingHere(side: ShopSide) =
    if (side == ShopSide.Treats) EmptyState(stringResource(R.string.shop_no_treats), stringResource(R.string.shop_no_treats_detail))
    else EmptyState(stringResource(R.string.shop_no_items), stringResource(R.string.shop_no_items_detail))

@Composable
private fun Shelves(state: ShopUiState.Open, model: ShopViewModel, tall: Boolean, modifier: Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
            Sides(state, model, Modifier.widthIn(max = 392.dp).weight(1f, fill = false))
            Count(state.count, Modifier.padding(start = 16.dp))
        }
        if (state.side == ShopSide.Items) {
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).selectableGroup(), Arrangement.spacedBy(8.dp)) { Filters(state, model) }
        }
        if (state.count == 0) NothingHere(state.side) else Grid(state, model, tall)
    }
}

@Composable
private fun Grid(state: ShopUiState.Open, model: ShopViewModel, tall: Boolean) {
    val scroll = rememberLazyGridState()
    LaunchedEffect(state.side, state.group) { scroll.scrollToItem(0) }
    LazyVerticalGrid(
        columns = GridCells.Adaptive(220.dp),
        modifier = Modifier.fillMaxSize().selectableGroup(),
        state = scroll,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        cards(state, if (tall) 166.dp else 205.dp, isPhone = false, isOn = { it == if (state.side == ShopSide.Treats) state.treat?.id else state.item?.id }) { pick -> pick(model) }
    }
}

/** A card for each thing of the open half. [isOn] gets its id, and [onPick] what tells the model about a tap. */
private fun LazyGridScope.cards(state: ShopUiState.Open, treatHeight: Dp, isPhone: Boolean, isOn: (String) -> Boolean, onPick: ((ShopViewModel) -> Unit) -> Unit) {
    if (state.side == ShopSide.Treats) {
        items(state.shop.treats, key = { it.id }) { treat -> TreatCard(treat, isOn(treat.id), treatHeight, isPhone) { onPick { it.pick(treat) } } }
    } else {
        items(state.items, key = { it.ledgerKind + it.id }) { item -> ItemCard(item, isOn(item.id), isPhone) { onPick { it.pick(item) } } }
    }
}

@Composable
private fun TreatCard(treat: Treat, isOn: Boolean, pictureHeight: Dp, isPhone: Boolean, onClick: () -> Unit) {
    Card(isOn, treat.isNew, onClick, { TreatPicture(treat, Modifier.fillMaxWidth().height(pictureHeight)) }) {
        Text(treat.title, style = kidTitle(if (isPhone) 16.sp else 18.sp), minLines = if (isPhone) 2 else 1, maxLines = if (isPhone) 3 else 2, overflow = TextOverflow.Ellipsis)
        if (treat.isWaiting) Badge(R.string.shop_waiting, Parts.drawable.kid_clock, MaterialTheme.colorScheme.onSurface)
        else Price(treat.costPoints, Money.Points, 18.sp)
    }
}

@Composable
private fun ItemCard(item: KidItem, isOn: Boolean, isPhone: Boolean, onClick: () -> Unit) {
    Card(isOn, item.isNew, onClick, { ItemPicture(item, Modifier.fillMaxWidth().height(if (isPhone) 104.dp else 130.dp)) }) {
        // Room for two lines, so prices line up.
        Text(item.title, style = kidTitle(if (isPhone) 16.sp else 18.sp), minLines = 2, maxLines = if (isPhone) 3 else 2, overflow = TextOverflow.Ellipsis)
        when {
            item.use == ItemUse.Feed && item.left > 0 -> FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(pluralStringResource(R.plurals.shop_snacks_left, item.left, item.left), color = MaterialTheme.colorScheme.primary, style = kidTitle(18.sp))
                Price(item.costCoins, Money.Coins, 18.sp)
            }
            item.isOwned -> Badge(R.string.shop_yours, Parts.drawable.kid_check, MaterialTheme.colorScheme.primary)
            else -> ItemPrice(item, 18.sp)
        }
    }
}

@Composable
private fun Card(isOn: Boolean, isNew: Boolean, onClick: () -> Unit, picture: @Composable () -> Unit, words: @Composable () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        selected = isOn,
        onClick = onClick,
        shape = RoundedCornerShape(28.dp),
        color = colors.surfaceContainer,
        contentColor = colors.onSurface,
        border = BorderStroke(3.dp, if (isOn) colors.primary else Color.Transparent),
    ) {
        Box {
            Column(Modifier.padding(start = 10.dp, end = 10.dp, top = 10.dp, bottom = 14.dp), Arrangement.spacedBy(8.dp)) {
                Box(Modifier.clip(RoundedCornerShape(19.dp))) { picture() }
                Column(Modifier.padding(horizontal = 6.dp), Arrangement.spacedBy(6.dp)) { words() }
            }
            if (isNew) NewTag(Modifier.padding(19.dp))
        }
    }
}

@Composable
private fun NewTag(modifier: Modifier) {
    val colors = MaterialTheme.colorScheme
    Surface(modifier, RoundedCornerShape(14.dp), colors.secondary, colors.onSecondary) {
        Text(stringResource(R.string.shop_new), Modifier.padding(horizontal = 12.dp, vertical = 4.dp), style = kidTitle(15.sp))
    }
}

@Composable
private fun Badge(words: Int, icon: Int, color: Color) {
    Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(painterResource(icon), null, Modifier.size(20.dp), tint = color)
        Text(stringResource(words), color = color, style = kidTitle(18.sp))
    }
}

internal val ItemGroup.words: Int
    get() = when (this) {
        ItemGroup.Battle -> R.string.shop_filter_battle
        ItemGroup.HeroAndPet -> R.string.shop_filter_hero_and_pet
        ItemGroup.Snacks -> R.string.shop_filter_snacks
        ItemGroup.Collectibles -> R.string.shop_filter_collectibles
        ItemGroup.Looks -> R.string.shop_filter_looks
    }

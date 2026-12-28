package com.littleheroes.feature.shop

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.littleheroes.core.data.ItemUse
import com.littleheroes.core.data.KidItem
import com.littleheroes.core.data.KidShop
import com.littleheroes.core.data.Treat
import com.littleheroes.core.design.readAloud
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.KidQuietButton
import com.littleheroes.core.pictures.KidSaving
import com.littleheroes.core.pictures.Money
import com.littleheroes.core.pictures.Price
import com.littleheroes.core.pictures.SpeakButton
import com.littleheroes.core.pictures.kidText
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.core.pictures.softEnd
import com.littleheroes.core.pictures.R as Parts

/** What the kid picked, large, with the one thing to do about it. */
@Composable
internal fun Picked(state: ShopUiState.Open, model: ShopViewModel, speak: (String) -> Unit, isWide: Boolean, modifier: Modifier) {
    val treat = state.treat.takeIf { state.side == ShopSide.Treats }
    val item = state.item.takeIf { state.side == ShopSide.Items }
    Surface(modifier, RoundedCornerShape(28.dp), MaterialTheme.colorScheme.surfaceContainer) {
        if (treat == null && item == null) return@Surface
        val picture = @Composable { at: Modifier ->
            Box(at.clip(RoundedCornerShape(22.dp))) {
                if (treat != null) TreatPicture(treat, Modifier.matchParentSize()) else ItemPicture(item!!, Modifier.matchParentSize())
            }
        }
        val title = treat?.title ?: item!!.title
        val description = treat?.description ?: item!!.description
        val words = @Composable { at: Modifier ->
            Column(at, Arrangement.spacedBy(12.dp)) {
                // The name, the price and the button stay in sight; a long text scrolls between them.
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
                        Text(title, Modifier.semantics { heading() }, style = kidTitle(25.sp))
                        if (treat != null) Price(treat.costPoints, Money.Points, 26.sp) else ItemPrice(item!!, 26.sp)
                    }
                    SpeakButton(stringResource(R.string.shop_hear, title), { speak("$title. $description") })
                }
                key(title) {
                    val scroll = rememberScrollState()
                    Column(Modifier.weight(1f).softEnd(scroll, MaterialTheme.colorScheme.surfaceContainer).verticalScroll(scroll), Arrangement.spacedBy(12.dp)) {
                        if (description.isNotEmpty()) Text(description, style = kidText(18.sp))
                        if (item != null) Extras(item)
                    }
                }
                if (treat != null) TreatAction(treat, state, model) else ItemAction(item!!, state, model)
            }
        }
        if (isWide) {
            BoxWithConstraints {
                // On a small tablet the words come first, and the picture gets what is left.
                val high = (maxHeight - 340.dp * LocalDensity.current.fontScale).coerceIn(72.dp, 210.dp)
                Column(Modifier.padding(start = 14.dp, end = 14.dp, top = 14.dp, bottom = 20.dp), Arrangement.spacedBy(14.dp)) {
                    picture(Modifier.fillMaxWidth().height(high))
                    words(Modifier.weight(1f))
                }
            }
        } else {
            Row(Modifier.padding(14.dp), Arrangement.spacedBy(20.dp)) {
                picture(Modifier.weight(0.95f).fillMaxHeight())
                words(Modifier.weight(1f).fillMaxHeight().padding(top = 8.dp, end = 8.dp, bottom = 4.dp))
            }
        }
    }
}

/**
 * What the kid picked on a phone, over the page from below. Back or a tap beside it closes it.
 * It is as high as its words. If they don't fit, they scroll above the button.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PickedSheet(state: ShopUiState.Open, model: ShopViewModel, speak: (String) -> Unit, onClose: () -> Unit) {
    if (state.side == ShopSide.Treats && state.treat == null || state.side == ShopSide.Items && state.item == null) return onClose()
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = MaterialTheme.colorScheme.surfaceContainer,
    ) { PickedInSheet(state, model, speak) }
}

@Composable
internal fun PickedInSheet(state: ShopUiState.Open, model: ShopViewModel, speak: (String) -> Unit) {
    val treat = state.treat.takeIf { state.side == ShopSide.Treats }
    val item = state.item.takeIf { state.side == ShopSide.Items }
    val title = treat?.title ?: item?.title ?: return
    val description = treat?.description ?: item?.description.orEmpty()
    Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp), Arrangement.spacedBy(12.dp)) {
        Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()), Arrangement.spacedBy(12.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                val picture = Modifier.size(96.dp).clip(RoundedCornerShape(20.dp))
                if (treat != null) TreatPicture(treat, picture) else ItemPicture(item!!, picture)
                Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
                    Text(title, Modifier.semantics { heading() }, style = kidTitle(22.sp))
                    if (treat != null) Price(treat.costPoints, Money.Points, 22.sp) else ItemPrice(item!!, 22.sp)
                }
                SpeakButton(stringResource(R.string.shop_hear, title), { speak("$title. $description") })
            }
            if (description.isNotEmpty()) Text(description, style = kidText(18.sp))
            if (item != null) Extras(item)
        }
        if (treat != null) TreatAction(treat, state, model) else ItemAction(item!!, state, model)
    }
}

@Composable
private fun Extras(item: KidItem) {
    val colors = MaterialTheme.colorScheme
    if (item.bonus.isNotEmpty()) Text(item.bonus, color = colors.primary, style = MaterialTheme.typography.titleSmall.copy(fontSize = 17.sp))
    item.madeBy?.let { Text(stringResource(R.string.shop_made_by, it), color = colors.secondary, style = kidText(17.sp)) }
}

@Composable
internal fun ItemPrice(item: KidItem, size: TextUnit) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        if (item.costCoins > 0 || item.costSparks == 0L) Price(item.costCoins, Money.Coins, size)
        if (item.costSparks > 0) Price(item.costSparks, Money.Sparks, size)
    }
}

@Composable
private fun ColumnScope.TreatAction(treat: Treat, state: ShopUiState.Open, model: ShopViewModel) {
    Note(state)
    val points = state.shop.points
    when {
        treat.isWaiting -> {
            Quiet(stringResource(R.string.shop_points_back))
            Status(stringResource(R.string.shop_waiting_for_yes), Parts.drawable.kid_clock)
        }
        points >= treat.costPoints -> {
            Quiet(counted(R.plurals.shop_points_after, points - treat.costPoints))
            KidButton(stringResource(R.string.shop_ask), { model.ask(treat) }, busy = state.isBusy)
        }
        else -> KidSaving(points, treat.costPoints, counted(R.plurals.shop_points_short, treat.costPoints - points), Money.Points.color)
    }
}

@Composable
private fun ColumnScope.ItemAction(item: KidItem, state: ShopUiState.Open, model: ShopViewModel) {
    Note(state)
    val shop = state.shop
    if (item.isOwned) {
        Yours()
        Use(item, shop, state, model)
        if (item.canBuy && shop.canPay(item)) KidQuietButton(stringResource(R.string.shop_get_more), { model.buy(item) }, enabled = !state.isBusy)
        return
    }
    when {
        shop.canPay(item) -> {
            Quiet(counted(R.plurals.shop_coins_after, shop.coins - item.costCoins))
            KidButton(stringResource(R.string.shop_get), { model.buy(item) }, busy = state.isBusy)
        }
        shop.coins < item.costCoins ->
            KidSaving(shop.coins, item.costCoins, counted(R.plurals.shop_coins_short, item.costCoins - shop.coins), Money.Coins.color)
        else -> KidSaving(shop.sparks, item.costSparks, counted(R.plurals.shop_sparks_short, item.costSparks - shop.sparks), Money.Sparks.color)
    }
}

private fun KidShop.canPay(item: KidItem) = coins >= item.costCoins && sparks >= item.costSparks

@Composable
private fun Yours() {
    val color = MaterialTheme.colorScheme.primary
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(painterResource(Parts.drawable.kid_check), null, Modifier.size(24.dp), tint = color)
        val words = stringResource(R.string.shop_is_yours)
        Text(words, Modifier.readAloud(words), color = color, style = kidTitle(20.sp))
    }
}

@Composable
private fun Use(item: KidItem, shop: KidShop, state: ShopUiState.Open, model: ShopViewModel) {
    val pet = shop.petName
    val using = when (item.use) {
        ItemUse.Battle -> stringResource(R.string.shop_using_battle)
        ItemUse.Shield -> stringResource(R.string.shop_using_shield)
        ItemUse.Music -> stringResource(R.string.shop_using_music)
        ItemUse.PetWears -> stringResource(R.string.shop_using_pet, pet)
        ItemUse.HeroWears -> stringResource(R.string.shop_using_hero)
        ItemUse.Look -> stringResource(R.string.shop_using_look)
        ItemUse.Toy -> return Quiet(stringResource(R.string.shop_toy))
        ItemUse.Feed, ItemUse.Collect -> null
    }
    if (item.isInUse && using != null) return Status(using)
    val use = when (item.use) {
        ItemUse.Battle -> stringResource(R.string.shop_use_battle)
        ItemUse.Music -> stringResource(R.string.shop_use_music)
        ItemUse.PetWears -> stringResource(R.string.shop_use_pet, pet)
        ItemUse.HeroWears -> stringResource(R.string.shop_use_hero)
        ItemUse.Look -> stringResource(R.string.shop_use_look)
        ItemUse.Feed -> stringResource(R.string.shop_feed, pet)
        ItemUse.Shield, ItemUse.Toy, ItemUse.Collect -> return
    }
    KidButton(use, { model.use(item) }, busy = state.isBusy)
}

/** How something went. */
@Composable
private fun Note(state: ShopUiState.Open) {
    val words = when (state.note) {
        null -> return
        ShopNote.Fed -> stringResource(R.string.shop_fed, state.shop.petName)
        ShopNote.NoConnection -> stringResource(R.string.shop_no_connection)
        ShopNote.TreatFailed -> stringResource(R.string.shop_problem_treat)
        ShopNote.ItemFailed -> stringResource(R.string.shop_problem_item)
        ShopNote.UseFailed -> stringResource(R.string.shop_problem_use)
    }
    val colors = MaterialTheme.colorScheme
    Text(words, Modifier.readAloud(words), color = if (state.note == ShopNote.Fed) colors.primary else colors.secondary, style = kidTitle(18.sp))
}

@Composable
private fun Quiet(text: String) = Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(17.sp))

/** Where the button would be, when there is nothing to press. */
@Composable
private fun Status(text: String, icon: Int? = null) {
    Row(
        Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainerHighest, RoundedCornerShape(20.dp))
            .heightIn(min = 64.dp).padding(horizontal = 16.dp, vertical = 8.dp).readAloud(text),
        horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) Icon(painterResource(icon), null, Modifier.size(24.dp))
        Text(text, style = kidTitle(22.sp))
    }
}

@Composable
private fun counted(words: Int, amount: Long): String {
    val count = amount.coerceIn(0, Int.MAX_VALUE.toLong()).toInt()
    return pluralStringResource(words, count, count)
}

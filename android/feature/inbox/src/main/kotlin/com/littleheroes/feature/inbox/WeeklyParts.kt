package com.littleheroes.feature.inbox

import androidx.annotation.DrawableRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import coil3.request.CachePolicy
import coil3.request.ImageRequest
import com.littleheroes.core.data.ItemBonus
import com.littleheroes.core.data.ItemHelp
import com.littleheroes.core.data.ItemSeries
import com.littleheroes.core.data.SeriesGlance
import com.littleheroes.core.data.SeriesStage
import com.littleheroes.core.data.ShopPart
import com.littleheroes.core.data.WeekTime
import com.littleheroes.core.data.WeeklySettings
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.SideButton
import java.text.NumberFormat
import java.time.format.TextStyle as DayStyle

/** The headline font at the size of a row. */
internal val RowTitle: TextStyle
    @Composable get() = MaterialTheme.typography.titleLarge.copy(fontSize = 16.sp, lineHeight = 21.sp)

/** The question for a theme, or the items that are ready. */
@Composable
internal fun WeeklyCard(glance: SeriesGlance, settings: WeeklySettings, items: ItemSeries?, onOpen: (WeeklyStart) -> Unit, modifier: Modifier = Modifier) {
    val isAsking = glance.stage == SeriesStage.Ask
    val colors = MaterialTheme.colorScheme
    val time = if (isAsking) settings.askAt else settings.makeAt
    Panel(modifier) {
        Row(Modifier.semantics(mergeDescendants = true) {}, Arrangement.spacedBy(12.dp)) {
            if (isAsking) IconBadge(R.drawable.inbox_spark, colors.tertiary) else IconBadge(R.drawable.inbox_bag, colors.secondary)
            Column(Modifier.weight(1f)) {
                Text(stringResource(R.string.weekly_day_time, dayName(time), clockTime(time.time)), style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
                val count = pluralStringResource(R.plurals.weekly_to_check, glance.waiting, glance.waiting)
                val theme = items?.theme
                Text(
                    when {
                        isAsking -> stringResource(R.string.weekly_ask)
                        theme == null -> count
                        else -> stringResource(R.string.weekly_theme_to_check, stringResource(R.string.weekly_theme_week, theme), count)
                    },
                    Modifier.semantics { heading() },
                    style = MaterialTheme.typography.titleLarge,
                )
            }
        }
        if (isAsking) {
            SideBySide(
                { SideButton(stringResource(R.string.weekly_surprise), { onOpen(WeeklyStart.Surprise) }, it) },
                { MainButton(stringResource(R.string.weekly_pick), { onOpen(WeeklyStart.Theme) }, it) },
            )
        } else {
            val pictures = items?.items.orEmpty().mapNotNull { it.picture }
            // The names are on the next page.
            if (pictures.isNotEmpty()) {
                FlowRow(Modifier.clearAndSetSemantics {}, horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    pictures.forEach { ItemPicture(it, 46.dp) }
                }
            }
            MissingItems(glance.trying, glance.leftOut)
            MainButton(stringResource(R.string.weekly_see), { onOpen(WeeklyStart.Check) }, Modifier.fillMaxWidth())
        }
    }
}

/** What isn't in the list, so that a parent doesn't wait for it. */
@Composable
internal fun MissingItems(trying: Int, leftOut: Int, modifier: Modifier = Modifier) {
    if (trying > 0) Quiet(pluralStringResource(R.plurals.weekly_trying, trying, trying), modifier)
    if (leftOut > 0) Quiet(pluralStringResource(R.plurals.weekly_left_out, leftOut, leftOut), modifier)
}

@Composable
internal fun Quiet(text: String, modifier: Modifier = Modifier) =
    Text(text, modifier, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)

@Composable
internal fun IconBadge(@DrawableRes icon: Int, color: Color) = Badge(color) {
    Surface(color = color, contentColor = MaterialTheme.colorScheme.surface) { Picture(icon, Modifier.size(24.dp)) }
}

/** The words next to it say what it is. */
@Composable
internal fun ItemPicture(picture: String?, size: Dp, modifier: Modifier = Modifier) {
    Surface(modifier.size(size), shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.surfaceContainerHigh) {
        LoadedPicture(picture, Modifier.fillMaxSize().padding(size * 0.08f))
    }
}

@Composable
internal fun LoadedPicture(picture: String?, modifier: Modifier) {
    if (picture == null) {
        Box(modifier)
        return
    }
    // Never saved on the phone: a denied item is gone.
    AsyncImage(
        ImageRequest.Builder(LocalContext.current).data(picture).diskCachePolicy(CachePolicy.DISABLED).build(),
        contentDescription = null,
        modifier = modifier,
    )
}

@Composable
internal fun Coins(price: Int, style: TextStyle, modifier: Modifier = Modifier) {
    val number = NumberFormat.getIntegerInstance().format(price)
    val spoken = pluralStringResource(R.plurals.weekly_coins, price, number)
    Row(modifier.clearAndSetSemantics { contentDescription = spoken }, Arrangement.spacedBy(5.dp), Alignment.CenterVertically) {
        Icon(painterResource(com.littleheroes.core.pictures.R.drawable.kid_coin), null, Modifier.size(with(LocalDensity.current) { 16.sp.toDp() }), MaterialTheme.colorScheme.tertiary)
        Text(number, style = style)
    }
}

/** The dark gray round button of the sketches. */
@Composable
internal fun quietButton() = IconButtonDefaults.filledTonalIconButtonColors(MaterialTheme.colorScheme.surfaceContainerHighest, MaterialTheme.colorScheme.onSurface)

/** A value between a − and a +. [spoken] is what TalkBack says it is. */
@Composable
internal fun Stepper(name: String, canLess: Boolean, canMore: Boolean, onTurn: (up: Boolean) -> Unit, value: @Composable (Modifier) -> Unit) {
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        Text(name, Modifier.weight(1f), style = RowTitle)
        FilledTonalIconButton({ onTurn(false) }, Modifier.size(48.dp), canLess, colors = quietButton()) { NamedIcon(R.drawable.inbox_minus, stringResource(R.string.weekly_less, name)) }
        Box(Modifier.widthIn(min = 64.dp), Alignment.Center) { value(Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
        FilledTonalIconButton({ onTurn(true) }, Modifier.size(48.dp), canMore, colors = quietButton()) { NamedIcon(R.drawable.inbox_plus, stringResource(R.string.weekly_more, name)) }
    }
}

@Composable
internal fun NamedIcon(@DrawableRes icon: Int, name: String) = Picture(icon, Modifier.size(22.dp).semantics { contentDescription = name })

/** Two side by side, or below each other when large text needs the room. */
@Composable
internal fun SideBySide(first: @Composable (Modifier) -> Unit, second: @Composable (Modifier) -> Unit) {
    val room = LocalWindowInfo.current.containerDpSize.width / LocalDensity.current.fontScale
    if (room < 300.dp) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            second(Modifier.fillMaxWidth())
            first(Modifier.fillMaxWidth())
        }
    } else {
        Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(12.dp)) {
            first(Modifier.weight(1f).fillMaxHeight())
            second(Modifier.weight(1f).fillMaxHeight())
        }
    }
}

@Composable
internal fun Centered(text: String, modifier: Modifier = Modifier) =
    Text(text, modifier.fillMaxWidth(), style = MaterialTheme.typography.bodyLarge, textAlign = TextAlign.Center)

@Composable
internal fun dayName(time: WeekTime, short: Boolean = false): String =
    time.day.getDisplayName(if (short) DayStyle.SHORT_STANDALONE else DayStyle.FULL_STANDALONE, LocalConfiguration.current.locales[0])

/** "Sunday at 9:30 PM". */
@Composable
internal fun dayAtTime(time: WeekTime): String = stringResource(R.string.weekly_day_at_time, dayName(time), clockTime(time.time))

@Composable
internal fun partName(part: ShopPart): String = stringResource(
    when (part) {
        ShopPart.Weapon -> R.string.weekly_part_weapon
        ShopPart.HeroGear -> R.string.weekly_part_hero_gear
        ShopPart.PetGear -> R.string.weekly_part_pet_gear
        ShopPart.Accessory -> R.string.weekly_part_accessory
        ShopPart.Furniture -> R.string.weekly_part_furniture
        ShopPart.PetToy -> R.string.weekly_part_pet_toy
        ShopPart.Snack -> R.string.weekly_part_snack
        ShopPart.Sticker -> R.string.weekly_part_sticker
        ShopPart.Badge -> R.string.weekly_part_badge
        ShopPart.Trophy -> R.string.weekly_part_trophy
        ShopPart.Loot -> R.string.weekly_part_loot
    },
)

@Composable
internal fun bonusWords(bonus: ItemBonus): String = when (bonus.help) {
    ItemHelp.Battle -> stringResource(R.string.weekly_bonus_battle, bonus.amount)
    ItemHelp.HeroXp, ItemHelp.Xp -> stringResource(R.string.weekly_bonus_xp, bonus.amount)
    ItemHelp.Coins -> stringResource(R.string.weekly_bonus_coins, bonus.amount)
    ItemHelp.Shield -> pluralStringResource(R.plurals.weekly_bonus_shield, bonus.amount, bonus.amount)
    ItemHelp.Joy -> stringResource(R.string.weekly_bonus_joy, bonus.amount)
    ItemHelp.Hunger -> stringResource(R.string.weekly_bonus_hunger, bonus.amount)
    ItemHelp.Energy -> stringResource(R.string.weekly_bonus_energy, bonus.amount)
}

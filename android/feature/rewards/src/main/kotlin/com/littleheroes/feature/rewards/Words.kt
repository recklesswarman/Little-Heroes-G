package com.littleheroes.feature.rewards

import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.ShopItemKind

@Composable
internal fun Problem.text(): String {
    val fromServer = serverMessage
    return if (reason == Reason.Refused && !fromServer.isNullOrBlank()) {
        fromServer
    } else {
        stringResource(
            when (reason) {
                Reason.Offline -> R.string.rewards_problem_offline
                Reason.Cancelled -> R.string.rewards_problem_cancelled
                Reason.NotAllowed -> R.string.rewards_problem_not_allowed
                Reason.NoLongerThere -> R.string.rewards_problem_gone
                Reason.TooManyTries -> R.string.rewards_problem_tries
                Reason.WrongSecret, Reason.Refused, Reason.Unknown -> R.string.rewards_problem_unknown
            },
        )
    }
}

/** The price in words, such as "50 gold points". */
@Composable
internal fun PriceRow.priceWords(): String {
    val words = if (item is Priced.Reward) R.plurals.rewards_gold_points else R.plurals.rewards_coins
    return pluralStringResource(words, price.toInt(), price)
}

/** Who a reward is for, or what kind of shop item it is. */
@Composable
internal fun PriceRow.who(): String = when (item) {
    is Priced.Reward -> when {
        kidNames == null -> stringResource(R.string.rewards_all_kids)
        kidNames.isEmpty() -> stringResource(R.string.rewards_no_kids)
        else -> kidNames.joinToString(", ")
    }
    is Priced.Shop -> stringResource(
        when (item.item.kind) {
            ShopItemKind.Gear -> R.string.rewards_kind_gear
            ShopItemKind.Theme -> R.string.rewards_kind_theme
            ShopItemKind.Pet -> R.string.rewards_kind_pet
        },
    )
}

/** Says why the last change to [field] was undone. Shows nothing when it wasn't. */
@Composable
internal fun NotSaved(row: PriceRow, field: Field) {
    val problem = row.problems[field] ?: return
    val words = when (field) {
        Field.Price -> R.string.rewards_price_not_saved
        Field.Kids -> R.string.rewards_kids_not_saved
        Field.Bonus -> R.string.rewards_bonus_not_saved
    }
    Text(
        stringResource(words, problem.text()),
        Modifier.padding(bottom = 8.dp).semantics { liveRegion = LiveRegionMode.Polite },
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.error,
    )
}

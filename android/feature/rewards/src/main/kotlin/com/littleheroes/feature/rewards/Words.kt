package com.littleheroes.feature.rewards

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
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

package com.littleheroes.feature.rewards

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes

internal const val DEFAULT_ICON = "card_giftcard"

/** Icons a parent can pick: the web's list, and a plain gift. [webName] is what gets stored. */
internal enum class RewardIcon(val webName: String, @param:DrawableRes val drawable: Int, @param:StringRes val label: Int) {
    Gift(DEFAULT_ICON, R.drawable.rewards_gift, R.string.rewards_icon_gift),
    Park("park", R.drawable.rewards_park, R.string.rewards_icon_park),
    IceCream("icecream", R.drawable.rewards_icecream, R.string.rewards_icon_icecream),
    Screen("tv", R.drawable.rewards_tv, R.string.rewards_icon_tv),
    Movie("movie", R.drawable.rewards_movie, R.string.rewards_icon_movie),
    Moon("hotel", R.drawable.rewards_moon, R.string.rewards_icon_moon),
    Pizza("local_pizza", R.drawable.rewards_pizza, R.string.rewards_icon_pizza),
    Star("stars", R.drawable.rewards_star, R.string.rewards_icon_star),
    ;

    companion object {
        /** The web has far more icons than this app draws, so unknown names get the gift. */
        fun named(webName: String) = entries.find { it.webName == webName } ?: Gift
    }
}

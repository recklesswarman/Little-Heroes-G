package com.littleheroes.core.data

import com.littleheroes.core.contract.WebData

/*
 * Which picture an item shows, in the web's own order (src/utils/rewardGraphics.js): its own
 * picture, then its emoji drawn as a picture, then a game icon, then one for its category.
 */

private val rewardPictures: Fields by lazy { fromJson(WebData.load("reward_pictures")).asFields().orEmpty() }
private val gameIcons: Fields by lazy { fromJson(WebData.load("game_icons")).asFields().orEmpty() }
private val emojiPictures: Set<Any?> by lazy { (fromJson(WebData.load("emoji_pictures")) as List<*>).toSet() }

internal fun Fields.itemPicture(): String {
    val own = picture("assetUrl") ?: picture("image")
    if (own != null) return own
    val emoji = text("emoji")?.let(::emojiCode)?.takeIf { it in emojiPictures }
    if (emoji != null) return "$WEB_ORIGIN/assets/icons/openmoji/$emoji.svg"
    val icon = text("iconId")?.let { gameIcons.text(it) }
    if (icon != null) return "$WEB_ORIGIN/assets/icons/game-icons/$icon.svg"
    val key = text("id").orEmpty().takeIf { it in rewardPictures } ?: categoryPicture(text("category").orEmpty().lowercase())
    return WEB_ORIGIN + rewardPictures.text(key).orEmpty()
}

/** "🍎" is saved as 1F34E.svg: its code points, without the invisible ones. */
internal fun emojiCode(emoji: String): String =
    emoji.codePoints().toArray().filter { it != 0xFE0F && it != 0x200D }
        .joinToString("-") { Integer.toHexString(it).uppercase() }

private fun categoryPicture(category: String) = when {
    "weapon" in category -> "laser_toothbrush"
    "snack" in category || "food" in category -> "food_starberry_bites"
    "badge" in category -> "mint_knight_badge"
    "trophy" in category -> "golden_champion_cup"
    "gear" in category -> "cowl_hero"
    "sticker" in category -> "starlight_dino"
    "loot" in category -> "gem_trove"
    else -> "reward_fallback"
}

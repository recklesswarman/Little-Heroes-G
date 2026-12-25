package com.littleheroes.feature.rewards

import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.ShopItem
import com.littleheroes.core.data.ShopItemKind

/** Same id as the web uses for the group of profile themes. */
internal const val THEMES = "themes"
internal const val PETS = "pets"

/** The web's order. Other categories follow in the order they appear. */
private val WEB_CATEGORIES = listOf(
    "Weapons", "Snacks", "Pet Gear", "Accessories", "Avatar Gear", "Trophies", "Badges", "Stickers", "Loot", "Music",
)

/** One filter button. A null [id] shows everything. */
internal data class Pill(
    val id: String?,
    /** A kid's or category's name. Null when this app has its own word for it. */
    val name: String? = null,
    val count: Int? = null,
)

/** The rewards one kid can get. A reward for nobody in particular is for every kid. */
internal fun realState(rows: List<PriceRow>, kids: List<Kid>, heroId: String?): PartState.Ready {
    val chosen = heroId.takeIf { id -> kids.any { it.id == id } }
    return PartState.Ready(
        rows = rows.filter { chosen == null || it.heroIds.isEmpty() || chosen in it.heroIds },
        // With one kid there is nothing to filter.
        pills = if (kids.size > 1) listOf(Pill(null)) + kids.map { Pill(it.id, it.name) } else emptyList(),
        chosen = chosen,
        anywhere = rows.size,
    )
}

internal fun shopState(rows: List<PriceRow>, query: String, category: String?): PartState.Ready {
    val counts = rows.groupingBy { it.shopItem.group }.eachCount()
    val ids = counts.keys.sortedBy { id ->
        when (id) {
            THEMES -> Int.MAX_VALUE
            PETS -> Int.MAX_VALUE - 1
            else -> WEB_CATEGORIES.indexOf(id).takeIf { it >= 0 } ?: WEB_CATEGORIES.size
        }
    }
    val chosen = category.takeIf { it in counts }
    val matches = rows.filter { it.shopItem.matches(query) }
    return PartState.Ready(
        rows = matches.filter { chosen == null || it.shopItem.group == chosen },
        pills = if (ids.size > 1) {
            listOf(Pill(null, count = rows.size)) +
                ids.map { id -> Pill(id, id.takeUnless { it == THEMES || it == PETS }, counts[id]) }
        } else {
            emptyList()
        },
        chosen = chosen,
        query = query,
        anywhere = matches.size,
    )
}

private val PriceRow.shopItem get() = (item as Priced.Shop).item

private val ShopItem.group
    get() = when (kind) {
        ShopItemKind.Gear -> category.ifBlank { "Gear" }
        ShopItemKind.Theme -> THEMES
        ShopItemKind.Pet -> PETS
    }

/** Searches what the web searches, except descriptions, which [ShopItem] doesn't carry. */
private fun ShopItem.matches(query: String): Boolean {
    val text = when (kind) {
        ShopItemKind.Theme -> "$title profile theme"
        ShopItemKind.Gear, ShopItemKind.Pet -> "$title $category"
    }
    return text.contains(query.trim(), ignoreCase = true)
}

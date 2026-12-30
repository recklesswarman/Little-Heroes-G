package com.littleheroes.core.data

import com.littleheroes.core.contract.WebData

/*
 * The server's catalog has what things cost. A gear item's category and bonus are only in the web
 * app's built-in list and in the household document's `digitalGear`, which holds the items a parent
 * changed. The web lays the second over the first, so an entry there may have just the changed fields.
 */

internal val builtInGear: Map<String, Fields> by lazy {
    (fromJson(WebData.load("rewards")) as List<*>).mapNotNull { it.asFields() }.associateBy { it.text("id").orEmpty() }
}

/** The web's built-in themes and their descriptions, from src/data/profileThemesData.js. */
internal val builtInThemes = mapOf(
    "theme_dragon_emerald" to
        "Lush dragon scales, glowing emerald borders, and heroic dragon flame accents.",
    "theme_cyber_knight" to
        "High-tech armor plating with electric blue circuitry and cybernetic highlights.",
    "theme_solar_titan" to
        "Radiant golden armor inspired by ancient sun temples and golden trophies.",
    "theme_cosmic_blaster" to
        "Deep space rocket armor with blazing orange thruster trails and asteroid dust.",
    "theme_shadow_ninja" to
        "Sleek dark obsidian stealth suit with sharp lime green energy trim.",
    "theme_deep_sea_diver" to
        "Deep underwater diver gear with glowing aqua bioluminescence.",
    "theme_spring_sprout_ranger" to
        "Fresh meadow-green armor dotted with budding leaves -- only grows in during Spring.",
    "theme_solstice_surf_hero" to
        "Bright sun-bleached surf armor with blazing solar trim -- only rides in during Summer.",
    "theme_harvest_ember_warden" to
        "Rugged amber-and-crimson armor wrapped in falling-leaf motifs -- only falls in during Autumn.",
    "theme_frostpeak_guardian" to
        "Glacial silver-blue plate armor rimmed with sparkling frost -- only freezes in during Winter.",
)

/** What is for sale. Gear in neither of the web's lists isn't in any kid's shop, so it is left out. */
internal fun shopItemsIn(catalog: List<Doc>, savedGear: Any?, savedThemes: Any?): List<ShopItem> {
    val gear = byId(savedGear)
    val themes = byId(savedThemes)
    return catalog.mapNotNull { it.toShopItem() }.mapNotNull { item ->
        when (item.kind) {
            ShopItemKind.Pet -> item
            ShopItemKind.Theme ->
                item.copy(description = themes[item.id]?.text("desc") ?: builtInThemes[item.id].orEmpty())
            ShopItemKind.Gear -> {
                if (item.id !in gear && item.id !in builtInGear) return@mapNotNull null
                val known = builtInGear[item.id].orEmpty() + gear[item.id].orEmpty()
                item.copy(
                    // A price change on the web can leave a catalog entry without a title.
                    title = if (item.title == item.id) known.text("title") ?: known.text("name") ?: item.id else item.title,
                    category = known.text("category").orEmpty(),
                    bonus = known.toBonus(),
                    description = known.text("desc").orEmpty(),
                )
            }
        }
    }.sortedWith(compareBy({ it.kind }, { it.title.lowercase() }))
}

internal fun byId(saved: Any?): Map<String, Fields> =
    (saved as? List<*>).orEmpty().mapNotNull { it.asFields() }.associateBy { it.text("id").orEmpty() }

/** Null for a kind this app doesn't know, rather than showing a wrong one. */
private fun Fields.toBonus(): GearBonus? {
    val type = text("statBonusType")
    val kind = if (type == null) GearBonusKind.Coins else GearBonusKind.entries.find { it.key == type } ?: return null
    return GearBonus(kind, (number("statBonusPercent") ?: 15).coerceIn(0, 200).toInt())
}

internal fun GearBonus.toFields(): Fields = mapOf(
    "statBonusType" to kind.key,
    "statBonusPercent" to percent.toLong(),
    "statBonusLabel" to "+$percent% ${kind.webName}",
)

private val GearBonusKind.webName: String
    get() = when (this) {
        GearBonusKind.Coins -> "Habit Coins"
        GearBonusKind.Xp -> "Quest XP"
        GearBonusKind.Defense -> "Pet Defense & Vitality"
        GearBonusKind.Damage -> "AR Boss Damage"
        GearBonusKind.Speed -> "Runway & Habit Speed"
        GearBonusKind.Joy -> "Happiness & Joy"
        GearBonusKind.Energy -> "Energy Regeneration"
        GearBonusKind.Hygiene -> "Cleanliness Recovery"
    }

/** Changes one item in `digitalGear` or `profileThemes`. Null when the web doesn't know the item. */
internal fun withShopItem(saved: Any?, item: ShopItem, changes: Fields): List<Any?>? {
    val list = (saved as? List<*>).orEmpty()
    if (list.any { it.hasId(item.id) }) return withFields(list, item.id, changes)
    val builtIn = if (item.kind == ShopItemKind.Theme) item.id in builtInThemes else item.id in builtInGear
    return if (builtIn) list + (mapOf("id" to item.id) + changes) else null
}

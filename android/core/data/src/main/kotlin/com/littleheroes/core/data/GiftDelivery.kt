package com.littleheroes.core.data

/** A kid who hasn't got a gift. [uniqueSuffix] is the same on every device until it arrives, so it is given once. */
internal data class GiftFor(val heroId: String, val uniqueSuffix: String)

/** Who a gift hasn't reached yet, from what the server has. Port of `kidsWithoutGift` in src/utils/giftDelivery.js. */
internal fun kidsWithoutGift(item: Fields, heroIds: List<String>, inventory: List<Fields>, entries: List<Fields>): List<GiftFor> {
    val id = item.text("id")
    if (id == null || item.text("deliveryMethod") != StudioWay.Gift.key) return emptyList()
    val target = item.text("targetChildProfile") ?: "all"
    return heroIds.filter { target == "all" || it == target }.mapNotNull { kid ->
        if (inventory.any { it.text("ownerId") == kid && it.text("itemId") == id && (it.number("qty") ?: 0) > 0 }) return@mapNotNull null
        val last = entries.filter { it.text("heroId") == kid && it["refs"].asFields()?.text("itemId") == id }.maxByOrNull { it.number("walletVersionAfter") ?: 0 }
        // Something else than going back came last: it was there, like a snack that is eaten up by now.
        if (last != null && last.text("type") != "ITEM_REVOKE") return@mapNotNull null
        val first = "gift_${kid}_$id"
        GiftFor(kid, if (last == null) first else "${first}_${last.number("walletVersionAfter")}")
    }
}

/** The boxes with this item wrapped again for these kids. Port of `wrapAgain` in src/utils/giftDelivery.js, which says more. */
internal fun wrapAgain(crates: Any?, item: Fields, category: String, heroIds: List<String>, now: String): List<Any?> {
    val list = (crates as? List<*>).orEmpty()
    fun Any?.isFor(kid: String): Boolean {
        val crate = asFields() ?: return false
        return crate["item"].asFields()?.text("id") == item.text("id") && (crate["openedByHeroIds"] is List<*> || crate["unboxed"] != true) &&
            (crate.text("targetChildProfile") ?: "all") in setOf("all", kid)
    }
    fun without(ids: Any?) = (ids as? List<*>).orEmpty().filter { it !in heroIds }
    val made = heroIds.filter { kid -> list.none { it.isFor(kid) } }.map { kid ->
        mapOf(
            "id" to "crate_${item.text("id")}_$kid", "item" to item, "category" to category, "targetChildProfile" to kid,
            "isOpened" to false, "unboxed" to false, "openedByHeroIds" to emptyList<String>(), "createdAt" to now,
        )
    }
    return made + list.map { crate ->
        if (heroIds.none { crate.isFor(it) }) crate
        else crate.asFields().orEmpty().let { it + mapOf("unboxed" to false, "openedByHeroIds" to without(it["openedByHeroIds"]), "grantedHeroIds" to without(it["grantedHeroIds"])) }
    }
}

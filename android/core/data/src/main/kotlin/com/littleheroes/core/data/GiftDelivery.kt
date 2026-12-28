package com.littleheroes.core.data

/** A kid who hasn't got a gift. [uniqueSuffix] is the same on every device until it arrives, so it is given once. */
internal data class GiftFor(val heroId: String, val uniqueSuffix: String)

/** The kids a gift is for who don't hold it now. Some may have used it up. Port of `kidsNotHolding` in src/utils/giftDelivery.js. */
internal fun kidsNotHolding(item: Fields, heroIds: List<String>, inventory: List<Fields>): List<String> {
    val id = item.text("id")
    if (id == null || item.text("deliveryMethod") != StudioWay.Gift.key) return emptyList()
    val target = item.text("targetChildProfile") ?: "all"
    return heroIds.filter { kid ->
        (target == "all" || kid == target) && inventory.none { it.isOf(kid, id) && (it.number("qty") ?: 0) > 0 }
    }
}

private fun Fields.isOf(kid: String, itemId: String) = text("ownerId") == kid && text("itemId") == itemId

/**
 * Who a gift hasn't reached yet, from what the server has. [backfills] are the BACKFILL entries: when a family's
 * older records were taken over, one for each kid. Port of `kidsWithoutGift` in src/utils/giftDelivery.js.
 */
internal fun kidsWithoutGift(item: Fields, heroIds: List<String>, inventory: List<Fields>, entries: List<Fields>, backfills: List<Fields>): List<GiftFor> {
    val id = item.text("id") ?: return emptyList()
    return kidsNotHolding(item, heroIds, inventory).mapNotNull { kid ->
        val last = entries.filter { it.text("heroId") == kid && it["refs"].asFields()?.text("itemId") == id }.maxByOrNull { it.number("walletVersionAfter") ?: 0 }
        // Something else than going back came last: it was there, like a snack that is eaten up by now.
        if (last != null && last.text("type") != "ITEM_REVOKE") return@mapNotNull null
        if (last == null && mayHaveBeenUsedUp(item, id, kid, inventory, backfills)) return@mapNotNull null
        val first = "gift_${kid}_$id"
        GiftFor(kid, if (last == null) first else "${first}_${last.number("walletVersionAfter")}")
    }
}

/** No entry says what became of it. That is only sure to mean "never arrived" when it would have been written down. */
private fun mayHaveBeenUsedUp(item: Fields, id: String, kid: String, inventory: List<Fields>, backfills: List<Fields>): Boolean {
    if (inventory.any { it.isOf(kid, id) }) return true
    // Without a backfill, everything this kid ever had is in the ledger. An unknown date counts as older.
    val start = backfills.find { it.text("heroId") == kid } ?: return false
    val given = item.time("createdAt") ?: return true
    val from = start.time("createdAt") ?: return true
    return given <= from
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

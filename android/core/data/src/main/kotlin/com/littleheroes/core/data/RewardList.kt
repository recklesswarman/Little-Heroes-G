package com.littleheroes.core.data

/*
 * The household document's `realLifeRewards` list, which every web device shows. These functions
 * change one entry and give every other entry, and every field they don't know, back untouched.
 */

/** What the web shows while a household has no saved list (src/state/catalogSerialization.js). */
private val defaultRewards: List<Fields> = listOf(
    defaultReward("screen_time_30", "30 Mins Screen Time", 50, "Experience", "Trade points for 30 minutes of tablet or video game time."),
    defaultReward("movie_night_choice", "Friday Movie Night Choice", 100, "Experience", "You get to pick the family movie and have popcorn this Friday!"),
    defaultReward("park_trip", "Adventure Park Outing", 120, "Outing", "Go play at the playground, swings, and bike paths with parents!"),
    defaultReward("special_treat", "Ice Cream / Smoothie Choice", 60, "Treat", "Pick your favorite ice cream scoop or fruit smoothie flavor."),
    defaultReward("late_bedtime", "30 Mins Weekend Late Bedtime", 80, "Privilege", "Stay up an extra 30 minutes on Friday or Saturday night."),
)

private fun defaultReward(id: String, title: String, cost: Long, category: String, description: String): Fields =
    mapOf("id" to id, "title" to title, "costPoints" to cost, "category" to category, "desc" to description)

/** The default rewards are saved without an icon, because the web draws them from its own pictures. */
private val defaultIcons = mapOf(
    "screen_time_30" to "tv",
    "movie_night_choice" to "movie",
    "park_trip" to "park",
    "special_treat" to "icecream",
    "late_bedtime" to "hotel",
)

private fun entries(saved: Any?): List<Any?> = saved as? List<*> ?: defaultRewards

internal fun rewardsIn(saved: Any?): List<FamilyReward> = entries(saved).mapNotNull { it.asFields()?.toReward() }

private fun Fields.toReward(): FamilyReward? {
    val id = text("id") ?: return null
    return FamilyReward(
        id = id,
        title = text("title") ?: return null,
        costPoints = number("costPoints") ?: 0,
        category = text("category") ?: "Experience",
        icon = text("icon") ?: defaultIcons[id] ?: "card_giftcard",
        description = text("desc").orEmpty(),
        heroIds = (this["heroIds"] as? List<*>).orEmpty().filterIsInstance<String>().toSet(),
    )
}

/** Safe to repeat: an entry that already has this ID is updated instead. */
internal fun withReward(saved: Any?, id: String, reward: NewReward): List<Any?> {
    val list = entries(saved)
    val entry = buildMap<String, Any?> {
        put("id", id)
        put("title", reward.title)
        put("costPoints", reward.costPoints)
        put("category", reward.category)
        put("icon", reward.icon)
        put("desc", reward.description)
        if (reward.heroIds.isNotEmpty()) put("heroIds", reward.heroIds.sorted())
    }
    if (list.none { it.hasId(id) }) return list + entry
    return list.map { if (it.hasId(id)) it.asFields().orEmpty() - "heroIds" + entry else it }
}

internal fun withoutReward(saved: Any?, id: String): List<Any?> = entries(saved).filterNot { it.hasId(id) }

internal fun withRewardCost(saved: Any?, id: String, costPoints: Long): List<Any?> =
    withFields(entries(saved), id, mapOf("costPoints" to costPoints))

/** For every kid the field is left out, as on the web. */
internal fun withRewardHeroes(saved: Any?, id: String, heroIds: Set<String>): List<Any?> =
    if (heroIds.isNotEmpty()) {
        withFields(entries(saved), id, mapOf("heroIds" to heroIds.sorted()))
    } else {
        entries(saved).map { if (it.hasId(id)) it.asFields().orEmpty() - "heroIds" else it }
    }

internal fun withFields(list: List<Any?>, id: String, changes: Fields): List<Any?> =
    list.map { if (it.hasId(id)) it.asFields().orEmpty() + changes else it }

internal fun Any?.hasId(id: String) = asFields()?.text("id") == id

package com.littleheroes.feature.rewards

import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.onStart

/** The kids, or nobody while they can't be read. Rewards can still be used for all of them. */
internal fun HeroServices.kidsOrNone(): Flow<List<Kid>> = family.kids
    .onStart { emit(emptyList()) }
    .catch { e -> if (e is HeroException) emit(emptyList()) else throw e }

/** Who is chosen after a tap on [id]. Same as the web: every kid, or none, is stored as an empty set. */
internal fun toggleKid(chosen: Set<String>, id: String, kids: List<Kid>): Set<String> {
    val all = kids.map { it.id }.toSet()
    val now = chosen intersect all
    val next = if (id in now) now - id else now + id
    return if (next.size == all.size) emptySet() else next
}

/** Names of the kids in [heroIds], or null for every kid. */
internal fun kidNames(heroIds: Set<String>, kids: List<Kid>): List<String>? {
    val names = kids.filter { it.id in heroIds }.map { it.name }
    return names.takeUnless { heroIds.isEmpty() || (kids.isNotEmpty() && names.size == kids.size) }
}

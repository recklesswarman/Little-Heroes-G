package com.littleheroes.core.data

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.mapNotNull

internal class HouseholdPeople(
    documents: Documents,
    private val account: StateFlow<Account>,
    streams: HouseholdStreams,
    private val ledger: Ledger,
    private val session: ParentSession,
    scope: CoroutineScope,
    stopTimeoutMillis: Long,
) : PeopleRepository {
    override val kids = account.sharedLive(scope, stopTimeoutMillis) { home ->
        combine(documents.watchAll("households/${home.householdCode}/heroes"), streams.wallets(home)) { heroes, wallets ->
            val byId = wallets.value.associateBy { it.id }
            // A removed kid keeps their profile, and only the wallet says so.
            val here = heroes.value.filter { byId[it.id]?.fields?.get("archived") != true }
            Seen(here.map { it to byId[it.id] }, heroes.fromCache || wallets.fromCache)
        }.mapNotNull { seen ->
            // An empty list that only the cache knows of means "not loaded yet".
            if (seen.value.isEmpty() && seen.fromCache) null else seen.value.map { (hero, wallet) -> hero.toFamilyKid(wallet) }
        }.distinctUntilChanged()
    }

    override val household = account.sharedLive(scope, stopTimeoutMillis) { home ->
        documents.watch("households/${home.householdCode}", PARENTS, EMAILS)
            .mapNotNull { seen -> seen.value?.let { Household(home.householdCode, it.parents()) } }
            .distinctUntilChanged()
    }

    override suspend fun addParent(email: String, name: String) =
        run(WaitingTask(ParentTask.AddParent, name.ifBlank { email }), "addParent", "email" to email.trim(), "displayName" to name.trim())

    override suspend fun removeParent(parent: Parent) =
        run(WaitingTask(ParentTask.RemoveParent, parent.name), "removeParent", "uid" to parent.uid, "email" to parent.email)

    override suspend fun removeKid(kid: Kid, clientId: String) =
        run(WaitingTask(ParentTask.RemoveKid, kid.name), "closeWallet", "heroId" to kid.id, "clientUuid" to clientId)

    override suspend fun setBalances(kid: Kid, seen: Wallet, coins: Long, points: Long, level: Int, clientId: String) {
        val task = WaitingTask(ParentTask.ChangeBalance, kid.name)
        suspend fun adjust(part: String, vararg args: Pair<String, Any?>) =
            run(task, "adjust", "heroId" to kid.id, "clientUuid" to "$clientId-$part", "memo" to "parent edit: $part", *args)

        if (coins != seen.coins) adjust("coins", "currency" to "HABIT_TOKENS", "amount" to coins - seen.coins)
        if (points != seen.goldPoints) adjust("points", "currency" to "GOLD_POINTS", "amount" to points - seen.goldPoints)
        if (level != FamilyKid(kid, "", 0, seen).level) adjust("level", "currency" to "HERO_XP", "targetLevel" to level)
    }

    private suspend fun run(task: WaitingTask, action: String, vararg args: Pair<String, Any?>) {
        val code = account.ready().householdCode
        session.withParent(task) { ledger.run(code, action, *args) }
    }

    private companion object {
        const val PARENTS = "parents"
        const val EMAILS = "parentEmails"
    }
}

private fun Doc.toFamilyKid(wallet: Doc?) = FamilyKid(
    kid = toKid(),
    title = fields.text("role").orEmpty(),
    streak = fields.number("streak") ?: 0,
    wallet = wallet?.toWallet() ?: Wallet(id, 0, 0, 0, 0),
)

/** Older households only list the parents' addresses. */
internal fun Fields.parents(): List<Parent> {
    val saved = (this["parents"] as? List<*>).orEmpty().mapNotNull { it.asFields() }.map { parent ->
        val email = parent.text("email").orEmpty()
        Parent(
            uid = parent.text("uid"),
            email = email,
            name = parent.text("displayName") ?: email.substringBefore('@'),
            isOwner = parent.text("role") == "owner",
            isPending = parent.text("status") == "pending",
        )
    }
    val listed = saved.ifEmpty {
        (this["parentEmails"] as? List<*>).orEmpty().filterIsInstance<String>()
            .map { Parent(null, it, it.substringBefore('@'), isOwner = false, isPending = false) }
    }
    return listed.sortedByDescending { it.isOwner }
}

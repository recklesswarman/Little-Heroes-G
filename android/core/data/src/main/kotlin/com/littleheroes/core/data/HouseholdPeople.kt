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
        val path = "households/${home.householdCode}"
        combine(
            documents.watchAll("$path/heroes"), streams.wallets(home), documents.watch(path, PROGRESS),
        ) { heroes, wallets, family ->
            val byId = wallets.value.associateBy { it.id }
            val progress = family.value?.get(PROGRESS).asFields().orEmpty()
            // A removed kid keeps their profile, and only the wallet says so.
            val here = heroes.value.filter { byId[it.id]?.fields?.get("archived") != true }
            val kids = here.map { it.toFamilyKid(byId[it.id], adjusts = progress[it.id].asFields()?.get("autoAdaptive") != false) }
            Seen(kids, heroes.fromCache || wallets.fromCache)
        }.mapNotNull { seen ->
            // An empty list that only the cache knows of means "not loaded yet".
            if (seen.value.isEmpty() && seen.fromCache) null else seen.value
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

    override suspend fun addKid(kid: NewKid, clientId: String) {
        val task = WaitingTask(ParentTask.AddKid, kid.name)
        val id = "hero_" + clientId.filter { it.isLetterOrDigit() }.take(40)
        val profile = mapOf("name" to kid.name, "role" to kid.title, "avatar" to kid.avatar)
        val starting = mapOf("coins" to kid.coins, "points" to kid.points, "level" to 1)
        run(task, "openWallet", "heroId" to id, "profile" to profile, "starting" to starting)
        run(task, "saveKidLearning", "heroId" to id, "gameDifficulty" to kid.level.key)
        // After the level, which would otherwise bring its own reading level.
        run(
            task, "saveKidProfile", "heroId" to id, "readingLevel" to kid.readingLevel.key,
            "interests" to kid.interests, "focusHabits" to kid.habits,
        )
    }

    override suspend fun saveProfile(kid: Kid, change: ProfileChange) {
        val args = listOf(
            "name" to change.name, "role" to change.title, "avatar" to change.avatar, "interests" to change.interests,
            "focusHabits" to change.habits, "readingLevel" to change.readingLevel?.key,
        ).filter { it.second != null }
        if (args.isEmpty()) return
        run(WaitingTask(ParentTask.ChangeKid, kid.name), "saveKidProfile", "heroId" to kid.id, *args.toTypedArray())
    }

    override suspend fun setAdjustsItself(kid: Kid, on: Boolean) =
        run(WaitingTask(ParentTask.ChangeKid, kid.name), "saveKidLearning", "heroId" to kid.id, "autoAdaptive" to on)

    override suspend fun startLearningAgain(kid: Kid) =
        run(WaitingTask(ParentTask.ChangeKid, kid.name), "saveKidLearning", "heroId" to kid.id, "resetAdaptive" to true)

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
        const val PROGRESS = "gameProgress"
        const val EMAILS = "parentEmails"
    }
}

private fun Doc.toFamilyKid(wallet: Doc?, adjusts: Boolean) = FamilyKid(
    kid = toKid(),
    title = fields.text("role").orEmpty(),
    streak = fields.number("streak") ?: 0,
    wallet = wallet?.toWallet() ?: Wallet(id, 0, 0, 0, 0),
    savedAvatar = fields.text("avatar").orEmpty(),
    interests = fields.words("interests"),
    habits = fields.words("focusHabits"),
    readingLevel = ReadingLevel.of(fields.text("readingLevel")) ?: ReadingLevel.Early,
    adjustsItself = adjusts,
)

private fun Fields.words(key: String) = (this[key] as? List<*>).orEmpty().filterIsInstance<String>()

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

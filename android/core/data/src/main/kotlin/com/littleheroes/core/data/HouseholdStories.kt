package com.littleheroes.core.data

import com.littleheroes.core.contract.SafetyEvent
import com.littleheroes.core.contract.StoryProfile
import com.littleheroes.core.contract.StoryRules
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapNotNull

/** Reads the web's `parentSettings.storyControls` and each kid's story fields. Only the server writes them for this app. */
internal class HouseholdStories(
    documents: Documents,
    private val account: StateFlow<Account>,
    private val ledger: Ledger,
    private val session: ParentSession,
    scope: CoroutineScope,
    stopTimeoutMillis: Long,
) : StoryControlsRepository {
    override val kids = account.sharedLive(scope, stopTimeoutMillis) { home ->
        documents.watchAll("households/${home.householdCode}/heroes")
            .list { docs -> docs.map { it.id to it.toKidStories() } }
            .map { it.toMap() }
    }

    override val family = account.sharedLive(scope, stopTimeoutMillis) { home ->
        documents.watch("households/${home.householdCode}", SETTINGS)
            // The household always exists on the server, so nothing there means it hasn't loaded.
            .mapNotNull { seen -> seen.value?.let { it[SETTINGS].asFields().toFamilyStories() } }
    }

    override suspend fun changeProfile(kid: Kid, change: StoryProfileChange) {
        if (change.isEmpty) return
        saveKid(
            kid, "storyProfile",
            mapOf("ageBand" to change.age?.key, "tone" to change.mood?.key, "pronouns" to change.kid?.key, "petPronouns" to change.pet?.key)
                .filterValues { it != null },
        )
    }

    // The web knows a friend by name: there is no other ID.
    override suspend fun forgetFriend(kid: Kid, friend: StoryFriend) = saveKid(kid, "storyMemory", mapOf("removeFriendId" to friend.name))

    override suspend fun clearMemory(kid: Kid) = saveKid(kid, "storyMemory", mapOf("clear" to true))

    override suspend fun blockTopic(topic: String) = change("blockedTopics", "add", topic)
    override suspend fun unblockTopic(topic: String) = change("blockedTopics", "remove", topic)
    override suspend fun addIdea(idea: String) = change("parentIdeas", "add", idea)
    override suspend fun removeIdea(idea: String) = change("parentIdeas", "remove", idea)
    override suspend fun setFreshIdeas(on: Boolean) = save("patch" to mapOf("storyControls" to mapOf("researchEnabled" to on)))
    override suspend fun clearSafetyLog() = save("ops" to listOf(mapOf("op" to "clearStorySafetyLog")))

    private suspend fun change(list: String, op: String, value: String) =
        save("ops" to listOf(mapOf("list" to list, "op" to op, "value" to value)))

    private suspend fun save(change: Pair<String, Any>) {
        val code = account.ready().householdCode
        session.withParent(WaitingTask(ParentTask.ChangeStories)) { ledger.run(code, "saveParentSettings", change) }
    }

    private suspend fun saveKid(kid: Kid, field: String, value: Fields) {
        val code = account.ready().householdCode
        session.withParent(WaitingTask(ParentTask.ChangeKidStories, kid.name)) {
            ledger.run(code, "saveKidLearning", "heroId" to kid.id, field to value)
        }
    }

    private companion object {
        const val SETTINGS = "parentSettings"
    }
}

internal fun Doc.toKidStories(): KidStories {
    val profile = fields["storyProfile"].asFields().orEmpty()
    val memory = fields["storyMemory"].asFields().orEmpty()
    val clearedAt = memory.number("clearedAt")?.coerceAtLeast(0) ?: 0
    val removed = memory["removedFriends"].asFields().orEmpty()
    val friends = StoryRules.friends(
        saved = memory.entries("recurringCharacters").map {
            StoryRules.Friend(
                it.text("name").orEmpty(), it.text("role").orEmpty(), it.text("trait").orEmpty(),
                it.number("count")?.coerceIn(0, Int.MAX_VALUE.toLong())?.toInt() ?: 0, it.number("lastSeen") ?: 0,
            )
        },
        removedAt = removed.keys.associateWith { removed.number(it) ?: 0 },
        clearedAt = clearedAt,
    ).map { StoryFriend(it.name, it.role, it.trait) }
    val hasPlots = memory.entries("ledger").any { it.text("id") != null && (clearedAt == 0L || (it.number("t") ?: 0) > clearedAt) }
    return KidStories(
        profile = StoryProfile.of(profile.text("ageBand"), profile.text("tone"), profile.text("pronouns"), profile.text("petPronouns")),
        friends = friends,
        hasMemory = friends.isNotEmpty() || hasPlots,
    )
}

internal fun Fields?.toFamilyStories(): FamilyStories {
    val saved = this.orEmpty()
    val controls = saved["storyControls"].asFields().orEmpty()
    return FamilyStories(
        // Older data blocked topics for Rex and for stories separately. The web shows both as one list.
        blockedTopics = (controls.texts("avoidTopics").take(StoryRules.MAX_TOPICS) + saved.texts("restrictedTopics"))
            .mapNotNull(StoryRules::cleanTopic).distinct(),
        ideas = controls.texts("parentIdeas").mapNotNull(StoryRules::tidyIdea).distinct().take(StoryRules.MAX_IDEAS),
        freshIdeas = controls["researchEnabled"] != false,
        safetyLog = SafetyEvent.log(
            saved.entries("storySafetyLog").map { SafetyEvent.Saved(it.number("t") ?: 0, it.text("kind"), it.text("heroId"), it.text("reason")) },
        ),
    )
}

private fun Fields.entries(key: String): List<Fields> = (this[key] as? List<*>).orEmpty().mapNotNull { it.asFields() }
private fun Fields.texts(key: String): List<String> = (this[key] as? List<*>).orEmpty().filterIsInstance<String>()

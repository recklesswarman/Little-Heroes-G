package com.littleheroes.core.data

import com.littleheroes.core.contract.Pronouns
import com.littleheroes.core.contract.SafetyEvent
import com.littleheroes.core.contract.StoryAge
import com.littleheroes.core.contract.StoryMood
import com.littleheroes.core.contract.StoryProfile
import kotlinx.coroutines.flow.Flow

/** Someone a kid met in a bedtime story. */
data class StoryFriend(val name: String, val role: String = "", val trait: String = "")

data class KidStories(
    val profile: StoryProfile = StoryProfile(),
    val friends: List<StoryFriend> = emptyList(),
    /** True when there are friends or past stories to forget. */
    val hasMemory: Boolean = false,
)

/** A pet a parent made in the web's Parent Studio. */
data class HomemadePet(
    val id: String,
    val name: String,
    val kind: String? = null,
    val pictureUrl: String? = null,
    /** Null when it is for every kid. */
    val heroId: String? = null,
)

/** Story settings that hold for every kid. */
data class FamilyStories(
    /** Also kept from Rex and the picture books. */
    val blockedTopics: List<String> = emptyList(),
    val ideas: List<String> = emptyList(),
    /** Stories may also use short ideas from the reviewed list. */
    val freshIdeas: Boolean = true,
    /** Newest first. */
    val safetyLog: List<SafetyEvent> = emptyList(),
    /** By kid ID, the pet whose voice reads to them. A kid without one hears the pet they have out. */
    val voices: Map<String, String> = emptyMap(),
    val homemadePets: List<HomemadePet> = emptyList(),
)

/** What to change. Null leaves it alone: naming a reading level also moves the kid's books to it. */
data class StoryProfileChange(
    val age: StoryAge? = null,
    val mood: StoryMood? = null,
    val kid: Pronouns? = null,
    val pet: Pronouns? = null,
) {
    val isEmpty get() = this == StoryProfileChange()
}

/** The parent's story controls. Changes need the parent's PIN, as in [ParentUnlock]. */
interface StoryControlsRepository {
    /** By kid ID. */
    val kids: Flow<Map<String, KidStories>>
    val family: Flow<FamilyStories>

    suspend fun changeProfile(kid: Kid, change: StoryProfileChange)
    suspend fun forgetFriend(kid: Kid, friend: StoryFriend)

    /** Forgets every friend and past plot. Saved stories stay. */
    suspend fun clearMemory(kid: Kid)
    suspend fun blockTopic(topic: String)
    suspend fun unblockTopic(topic: String)
    suspend fun setFreshIdeas(on: Boolean)

    /** [Reason.Refused] when the idea isn't right for a story. The server has the last word on that. */
    suspend fun addIdea(idea: String)
    suspend fun removeIdea(idea: String)
    suspend fun clearSafetyLog()

    /** [petId] null is the pet they have out. */
    suspend fun setVoice(kid: Kid, petId: String?)
}

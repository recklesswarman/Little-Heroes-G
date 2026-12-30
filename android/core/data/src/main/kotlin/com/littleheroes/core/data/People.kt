package com.littleheroes.core.data

import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.contract.LevelCurves
import kotlinx.coroutines.flow.Flow

/** A kid as the parent's list shows them. */
data class FamilyKid(
    val kid: Kid,
    /** Their hero title, such as "Dragon Explorer". */
    val title: String,
    val streak: Long,
    val wallet: Wallet,
    /** The picture as the profile saves it. [Kid.avatarUrl] is where to load it from. */
    val savedAvatar: String = "",
    val interests: List<String> = emptyList(),
    val habits: List<String> = emptyList(),
    val readingLevel: ReadingLevel = ReadingLevel.Early,
    /** Whether the games make themselves harder or easier for this kid. */
    val adjustsItself: Boolean = true,
) {
    val level: Int get() = LevelCurves.heroLevelFromCum(wallet.xp).level
}

/** Where to load a picture from that a profile saves, or null when it can't be shown. */
fun savedPictureUrl(saved: String): String? = mapOf("picture" to saved).picture("picture")

/** How a kid reads, apart from their learning level. */
enum class ReadingLevel(val key: String) {
    PreReader("pre_reader"), Early("early"), Independent("independent");

    companion object {
        fun of(key: String?) = entries.find { it.key == key }
    }
}

/** Only what isn't null is changed. */
data class ProfileChange(
    val name: String? = null,
    val title: String? = null,
    /** One of the app's pictures, or a small JPEG photo as a data URL. */
    val avatar: String? = null,
    val interests: List<String>? = null,
    val habits: List<String>? = null,
    val readingLevel: ReadingLevel? = null,
)

data class NewKid(
    val name: String,
    val title: String,
    val avatar: String,
    val level: LearningLevel,
    val readingLevel: ReadingLevel,
    val interests: List<String>,
    val habits: List<String>,
    val coins: Long,
    val points: Long,
)

data class Parent(
    val uid: String?,
    val email: String,
    val name: String,
    val isOwner: Boolean,
    /** Added, but hasn't signed in yet. */
    val isPending: Boolean,
)

data class Household(
    /** The family code another device or parent joins with. */
    val code: String,
    /** The owner first, then in the order they were added. */
    val parents: List<Parent>,
)

/** The kids and parents of the household. Every change needs the server's parent session. */
interface PeopleRepository {
    /** In the household's own order. */
    val kids: Flow<List<FamilyKid>>
    val household: Flow<Household>

    /** The server makes them a parent; they join by signing in with [email]. */
    suspend fun addParent(email: String, name: String)
    suspend fun removeParent(parent: Parent)

    /** Safe to try again with the same [clientId]: the kid is made once. */
    suspend fun addKid(kid: NewKid, clientId: String)
    suspend fun saveProfile(kid: Kid, change: ProfileChange)
    suspend fun setAdjustsItself(kid: Kid, on: Boolean)

    /** Forgets the levels the games worked out, and starts again from the parent's. */
    suspend fun startLearningAgain(kid: Kid)

    /** Their balances are closed for good and their waiting requests are turned down. */
    suspend fun removeKid(kid: Kid, clientId: String)

    /**
     * Gives [kid] these balances. The server records the difference from [seen], what the parent was
     * looking at, so anything the kid earned since stays. Retry with the same [clientId].
     */
    suspend fun setBalances(kid: Kid, seen: Wallet, coins: Long, points: Long, level: Int, clientId: String)
}

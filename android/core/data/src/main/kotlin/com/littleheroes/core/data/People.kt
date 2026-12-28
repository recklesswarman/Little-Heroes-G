package com.littleheroes.core.data

import com.littleheroes.core.contract.LevelCurves
import kotlinx.coroutines.flow.Flow

/** A kid as the parent's list shows them. */
data class FamilyKid(
    val kid: Kid,
    /** Their hero title, such as "Dragon Explorer". */
    val title: String,
    val streak: Long,
    val wallet: Wallet,
) {
    val level: Int get() = LevelCurves.heroLevelFromCum(wallet.xp).level
}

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

    /** Their balances are closed for good and their waiting requests are turned down. */
    suspend fun removeKid(kid: Kid, clientId: String)

    /**
     * Gives [kid] these balances. The server records the difference from [seen], what the parent was
     * looking at, so anything the kid earned since stays. Retry with the same [clientId].
     */
    suspend fun setBalances(kid: Kid, seen: Wallet, coins: Long, points: Long, level: Int, clientId: String)
}

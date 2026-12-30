package com.littleheroes.core.data

import kotlinx.coroutines.flow.Flow
import java.time.Instant

/*
 * The parts of Firebase the data layer uses, kept behind small interfaces so that everything
 * else is tested without a network. They may throw anything; callers wrap them in [heroErrors].
 */

internal typealias Fields = Map<String, Any?>

/** What a listener saw. [fromCache] until the server has confirmed it, and again without a connection. */
internal data class Seen<T>(val value: T, val fromCache: Boolean)

internal data class Doc(val id: String, val fields: Fields)

internal interface Documents {
    /** Null while the document doesn't exist. With [only], just those fields are read. A dot leads into a map. */
    fun watch(path: String, vararg only: String): Flow<Seen<Fields?>>

    /**
     * In document ID order unless [orderBy] is set (`field to descending`).
     * [where] keeps the documents whose field has that value, and [limit] caps how many are read.
     */
    fun watchAll(
        path: String,
        where: Pair<String, Any>? = null,
        orderBy: Pair<String, Boolean>? = null,
        limit: Long? = null,
    ): Flow<Seen<List<Doc>>>

    /** The server turned a listener down, for example because this device was logged out elsewhere. */
    val refusals: Flow<Unit>

    /** With [only], just those fields. A dot leads into a map. */
    suspend fun get(path: String, vararg only: String): Fields?

    /** Writes these fields and leaves the document's other fields alone. */
    suspend fun merge(path: String, fields: Fields)

    /**
     * Changes one field of an existing document in a transaction, so nobody else's edit is lost. A dot leads into a map.
     * [edit] may run more than once. Nothing is written when it returns its input.
     */
    suspend fun edit(path: String, field: String, edit: (Any?) -> Any?)

    /**
     * Changes several existing documents at once, in a transaction. [change] gets them as they are now and
     * returns the fields to change in each, named as for [update]. It may run more than once. Needs a connection.
     */
    suspend fun change(paths: List<String>, change: (List<Fields>) -> List<Fields>)

    /**
     * Changes fields of an existing document, also without a connection: listeners see it at once and
     * it is sent later. Returns once the server has it, which can take days. A dot in a name leads
     * into a map, [Plus] adds to a number, and [Also] to a list.
     */
    suspend fun update(path: String, fields: Fields)

    /** Returns once the server has every change made on this device so far. */
    suspend fun waitUntilSent()

    /** Deletes the copy kept on this device. */
    suspend fun forget()
}

/** The web's helpers for quests: photos of finished ones, the check a parent gets as advice, and new ideas. */
internal interface QuestHelpers {
    /** A JPEG, or a WebP when [path] ends in .webp. Returns the address a parent's device can load. */
    suspend fun upload(path: String, picture: ByteArray, labels: Map<String, String>): String

    /** `verifyChoreSubmission` in functions/src/subagents.ts. */
    suspend fun check(chore: Fields): Fields?

    /** `generateDailyMicroQuests` in functions/src/subagents.ts. It keeps to the parent's blocked topics. */
    suspend fun newQuests(about: Fields): Fields?

    /** `chatWithPet` in functions/src/petCompanion.ts. */
    suspend fun chat(message: Fields): Fields?
}

/** Adds [amount] to whatever the server has, so two devices can both count. */
internal data class Plus(val amount: Long)

/** Adds these to whatever list the server has. Nothing gets in twice. */
internal data class Also(val items: List<String>)

internal interface LedgerTransport {
    suspend fun call(payload: Fields): Any?
}

internal data class User(val uid: String, val email: String?)

internal interface SignIn {
    val user: Flow<User?>
    fun currentUser(): User?

    /** Proves to the web app's server who is asking. Null when signed out. */
    suspend fun idToken(): String?
    suspend fun withEmail(email: String, password: String)
    suspend fun withGoogle(idToken: String)

    /** An account without a name, for a kids' tablet. */
    suspend fun anonymously()
    suspend fun sendPasswordReset(email: String)
    fun signOut()
}

internal data class Membership(val uid: String, val householdCode: String, val isParent: Boolean)

/** Wrong PINs in a row on this device, and when the last one was. */
internal data class WrongPins(val count: Int = 0, val lastAt: Instant = Instant.EPOCH)

/** What this device remembers between starts. */
internal interface DeviceStore {
    val deviceId: String
    val deviceLabel: String

    /** The household this device last joined, so the app opens without a connection. */
    var membership: Membership?

    /** Kept between starts, so that closing the app doesn't give more tries. */
    var wrongPins: WrongPins

    /** The kid who plays on this tablet. */
    var kidId: String?

    /** Until when this kid has seen the news on this tablet. */
    fun newsSeen(kidId: String): Instant?
    fun setNewsSeen(kidId: String, until: Instant)
}

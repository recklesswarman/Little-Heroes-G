package com.littleheroes.core.data

import com.google.firebase.functions.FirebaseFunctionsException
import com.google.firebase.functions.FirebaseFunctionsException.Code
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.onCompletion
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import java.io.IOException
import java.time.Instant
import kotlin.coroutines.EmptyCoroutineContext

internal const val HOME = "households/TESTFAM"
internal val START: Instant = Instant.parse("2026-12-25T18:00:00Z")

/** The real exception. Its constructor is internal to the SDK, so Kotlin can't call it directly. */
internal fun refusal(code: Code, message: String, cause: Throwable? = null): FirebaseFunctionsException =
    FirebaseFunctionsException::class.java.let {
        val text = String::class.java
        if (cause == null) {
            it.getConstructor(text, Code::class.java, Any::class.java).newInstance(message, code, null)
        } else {
            it.getConstructor(text, Code::class.java, Any::class.java, Throwable::class.java).newInstance(message, code, null, cause)
        }
    }

internal fun sessionRequired() = refusal(Code.PERMISSION_DENIED, "Parent session required")

internal data class WatchAllQuery(
    val path: String,
    val where: Pair<String, Any>?,
    val orderBy: Pair<String, Boolean>?,
    val limit: Long?,
)

internal class FakeDocuments : Documents {
    val saved = MutableStateFlow<Map<String, Fields>>(emptyMap())
    val merged = mutableListOf<String>()
    var getError: ((String) -> Exception?) = { null }
    var editError: Exception? = null
    var watchError: ((String) -> Throwable?) = { null }

    private val active = mutableMapOf<String, Int>()
    private val total = mutableMapOf<String, Int>()

    fun activeListeners(path: String): Int = synchronized(active) { active[path] ?: 0 }
    fun totalListeners(path: String): Int = synchronized(total) { total[path] ?: 0 }
    fun allActiveListeners(): Map<String, Int> = synchronized(active) { active.filterValues { it > 0 } }
    fun resetListenerCounts() = synchronized(total) { total.clear() }

    fun put(path: String, vararg fields: Pair<String, Any?>) = saved.update { it + (path to mapOf(*fields)) }

    override fun watch(path: String, vararg only: String): Flow<Seen<Fields?>> = combine(saved, offline.also { WebHousehold.checkRead(path, only) }) { all, cached ->
        watchError(path)?.let { throw it }
        Seen(all[path]?.let { doc -> if (only.isEmpty()) doc else only.associateWith { doc.at(it) } }, cached)
    }.trackListener(path)

    var timesWaited = 0
    override suspend fun waitUntilSent() {
        timesWaited++
    }

    /** True until the server answers, or without a connection. */
    val offline = MutableStateFlow(false)

    val watchAllQueries = mutableListOf<WatchAllQuery>()
    val watchAllEmittedCounts = mutableMapOf<String, Int>()

    override fun watchAll(
        path: String,
        where: Pair<String, Any>?,
        orderBy: Pair<String, Boolean>?,
        limit: Long?,
    ): Flow<Seen<List<Doc>>> {
        watchAllQueries += WatchAllQuery(path, where, orderBy, limit)
        return combine(saved, offline) { all, cached ->
            watchError(path)?.let { throw it }
            val filtered = all.filterKeys { it.substringBeforeLast('/') == path }
                .map { (key, fields) -> Doc(key.substringAfterLast('/'), fields) }
                .filter { where == null || it.fields.at(where.first) == where.second }
            val ordered = if (orderBy == null) {
                filtered.sortedBy { it.id }
            } else {
                val (field, descending) = orderBy
                val comparator = Comparator<Doc> { a, b ->
                    val byField = compareFieldValues(a.fields[field], b.fields[field])
                    if (byField != 0) byField else a.id.compareTo(b.id)
                }
                filtered
                    .filter { field in it.fields }
                    .sortedWith(if (descending) comparator.reversed() else comparator)
            }
            val docs = if (limit == null) ordered else ordered.take(limit.toInt())
            watchAllEmittedCounts[path] = docs.size
            Seen(docs, cached)
        }.trackListener(path)
    }

    private fun <T> Flow<T>.trackListener(path: String): Flow<T> = onStart {
        synchronized(active) { active[path] = (active[path] ?: 0) + 1 }
        synchronized(total) { total[path] = (total[path] ?: 0) + 1 }
    }.onCompletion {
        synchronized(active) {
            val next = (active[path] ?: 1) - 1
            if (next <= 0) active.remove(path) else active[path] = next
        }
    }

    @Suppress("UNCHECKED_CAST")
    private fun compareFieldValues(a: Any?, b: Any?): Int = when {
        a == null && b == null -> 0
        a == null -> -1
        b == null -> 1
        a is Comparable<*> && a::class == b::class -> (a as Comparable<Any>).compareTo(b)
        a is Number && b is Number -> a.toDouble().compareTo(b.toDouble())
        else -> a.toString().compareTo(b.toString())
    }

    override val refusals = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    var forgotten = 0
    override suspend fun forget() {
        forgotten++
    }

    override suspend fun get(path: String, vararg only: String): Fields? {
        WebHousehold.checkRead(path, only)
        getError(path)?.let { error -> throw error }
        val doc = saved.value[path]
        return if (only.isEmpty()) doc else doc?.let { only.associateWith { name -> it.at(name) } }
    }

    override suspend fun merge(path: String, fields: Fields) {
        WebHousehold.checkWrite(path, fields.keys)
        merged += path
        saved.update { it + (path to it[path].orEmpty().mergedWith(fields)) }
    }

    /** Firestore merges maps inside maps too. */
    private fun Fields.mergedWith(changes: Fields): Fields = this + changes.mapValues { (key, value) ->
        val before = this[key].asFields()
        val after = value.asFields()
        if (before != null && after != null) before.mergedWith(after) else value
    }

    /** While set, writes wait, as they do without a connection. */
    var sent: CompletableDeferred<Unit>? = null
    var updateError: Exception? = null

    override suspend fun change(paths: List<String>, change: (List<Fields>) -> List<Fields>) {
        updateError?.let { throw it }
        val before = paths.map { saved.value[it] ?: throw HeroException(Reason.NoLongerThere) }
        paths.zip(change(before)).forEach { (path, fields) -> update(path, fields) }
    }

    override suspend fun update(path: String, fields: Fields) {
        updateError?.let { throw it }
        sent?.await()
        WebHousehold.checkWrite(path, fields.keys)
        val after = fields.entries.fold(saved.value.getValue(path)) { doc, (name, value) -> doc.with(name.split('.'), value) }
        saved.update { it + (path to after) }
    }

    private fun Fields.with(path: List<String>, value: Any?): Fields = this + (
        path[0] to when {
            path.size > 1 -> this[path[0]].asFields().orEmpty().with(path.drop(1), value)
            value is Plus -> (number(path[0]) ?: 0) + value.amount
            value is Also -> ((this[path[0]] as? List<*>).orEmpty() + value.items).distinct()
            else -> value
        }
        )

    override suspend fun edit(path: String, field: String, edit: (Any?) -> Any?) {
        WebHousehold.checkWrite(path, setOf(field))
        editError?.let { throw it }
        val before = saved.value.getValue(path)
        // Firestore runs a transaction again when someone else wrote in between.
        edit(before.at(field))
        saved.update { it + (path to before.with(field.split('.'), edit(before.at(field)))) }
    }

    private fun Fields.at(field: String): Any? = field.split('.').fold(this as Any?) { value, key -> value.asFields()?.get(key) }
}

internal data class Call(val action: String, val code: String, val args: Fields)

internal class FakeServer : LedgerTransport {
    val calls = mutableListOf<Call>()
    var answer: suspend (Call) -> Any? = { emptyMap<String, Any?>() }

    override suspend fun call(payload: Fields): Any? {
        val call = Call(payload["action"] as String, payload["code"] as String, payload["args"].asFields()!!)
        calls += call
        if (call.action == "joinHousehold") joinError()?.let { throw it }
        if (call.action == "joinHousehold") return mapOf("joined" to true, "alreadyMember" to true, "role" to role)
        return answer(call)
    }

    var joinError: () -> Exception? = { null }
    var role = "parent"

    fun actions() = calls.map { it.action }.filter { it != "joinHousehold" }
    fun last(action: String) = calls.last { it.action == action }
}

internal class FakeSignIn(start: User?) : SignIn {
    override val user = MutableStateFlow(start)
    var error: Exception? = null
    override fun currentUser() = user.value
    override suspend fun idToken() = user.value?.let { "token of ${it.uid}" }
    override suspend fun withEmail(email: String, password: String) {
        error?.let { throw it }
        user.value = User("uid_parent", email)
    }
    override suspend fun withGoogle(idToken: String) = withEmail("parent@example.com", "")
    override suspend fun anonymously() {
        error?.let { throw it }
        user.value = User("uid_tablet", null)
    }
    override suspend fun sendPasswordReset(email: String) {
        error?.let { throw it }
    }
    override fun signOut() {
        user.value = null
    }
}

internal class FakeDevice : DeviceStore {
    override val deviceId = "dev_this"
    override val deviceLabel = "Test phone"
    override var membership: Membership? = Membership("uid_parent", "TESTFAM", isParent = true)
    override var wrongPins = WrongPins()
    override var kidId: String? = null
    private val seen = mutableMapOf<String, Instant>()
    override fun newsSeen(kidId: String) = seen[kidId]
    override fun setNewsSeen(kidId: String, until: Instant) {
        seen[kidId] = until
    }
}

@OptIn(ExperimentalCoroutinesApi::class)
internal class FakeHelpers : QuestHelpers {
    val uploaded = mutableListOf<String>()
    var checked: Fields? = null
    var error: Exception? = null
    var answer: suspend () -> Fields? = { null }

    override suspend fun upload(path: String, picture: ByteArray, labels: Map<String, String>): String {
        error?.let { throw it }
        uploaded += path
        return PHOTOS + "o/1.jpg"
    }

    override suspend fun check(chore: Fields): Fields? {
        checked = chore
        return answer()
    }

    var asked: Fields? = null
    var ideas: suspend () -> Fields? = { throw IOException() }

    override suspend fun newQuests(about: Fields): Fields? {
        asked = about
        return ideas()
    }

    var chatted: Fields? = null
    var chat: suspend () -> Fields? = { throw IOException() }

    override suspend fun chat(message: Fields): Fields? {
        chatted = message
        return chat.invoke()
    }
}

internal class Setup(
    private val test: TestScope,
    val documents: FakeDocuments = FakeDocuments(),
    val server: FakeServer = FakeServer(),
    val device: FakeDevice = FakeDevice(),
    val signIn: FakeSignIn = FakeSignIn(User("uid_parent", "Parent.One@example.com")),
    stopTimeoutMillis: Long = 0L,
    web: PublicWeb = PublicWeb { throw IOException("No web in tests") },
    homeServer: HomeServer = HomeServer { _, _, _ -> throw IOException("No server in tests") },
    val outbox: MemoryOutbox = MemoryOutbox(),
    val online: MutableStateFlow<Boolean> = MutableStateFlow(true),
    val helpers: FakeHelpers = FakeHelpers(),
    val fridge: MemoryFridge = MemoryFridge(),
    updates: UpdateParts = UpdateParts(),
    val played: MemoryPlayed = MemoryPlayed(),
) {
    var timesAskedLater = 0

    val services = FirebaseHeroServices(
        signIn, documents, server, device, { "android:apk-key-hash:test" }, test.backgroundScope, helpers,
        EmptyCoroutineContext, ::now, stopTimeoutMillis, web, homeServer, outbox, online,
        sendLater = { timesAskedLater++ }, menus = web, fridgeStore = fridge, updateParts = updates, played = played,
    )

    init {
        test.runCurrent()
    }

    fun now(): Instant = START.plusMillis(test.currentTime)

    /** Answers a right PIN and lets [then] answer everything else. */
    fun serverUnlocksWith1234(then: suspend (Call) -> Any? = { emptyMap<String, Any?>() }) {
        server.answer = { call ->
            when {
                call.action != "verifyParentPin" -> then(call)
                call.args["pin"] == "1234" -> mapOf(
                    "unlocked" to true,
                    "expiresAt" to now().plusSeconds(1200).toString(),
                    "expiresAtMs" to now().plusSeconds(1200).toEpochMilli(),
                )
                else -> throw refusal(Code.PERMISSION_DENIED, "Incorrect PIN")
            }
        }
    }

    suspend fun unlocked(then: suspend (Call) -> Any? = { emptyMap<String, Any?>() }) = apply {
        serverUnlocksWith1234(then)
        services.unlock.unlockWithPin("1234")
        server.calls.clear()
    }
}

internal suspend fun reasonOf(block: suspend () -> Unit): Reason? = try {
    block()
    null
} catch (e: HeroException) {
    e.reason
}

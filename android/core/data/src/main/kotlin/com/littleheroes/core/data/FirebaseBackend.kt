package com.littleheroes.core.data

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseUser
import com.google.firebase.auth.GoogleAuthProvider
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FieldPath
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.MetadataChanges
import com.google.firebase.firestore.Query
import com.google.firebase.firestore.SetOptions
import com.google.firebase.functions.FirebaseFunctions
import com.google.firebase.storage.FirebaseStorage
import com.google.firebase.storage.StorageMetadata
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.retryWhen
import kotlinx.coroutines.tasks.await
import java.io.File
import java.security.SecureRandom
import java.time.Instant
import java.util.concurrent.TimeUnit

internal class FunctionsTransport(private val functions: FirebaseFunctions, private val name: String = "ledger", private val timeoutSeconds: Long = 70) : LedgerTransport {
    override suspend fun call(payload: Fields): Any? =
        functions.getHttpsCallable(name).withTimeout(timeoutSeconds, TimeUnit.SECONDS).call(payload).await().getData()
}

internal class CloudQuestHelpers(private val storage: FirebaseStorage, private val functions: FirebaseFunctions) : QuestHelpers {
    init {
        // A kid is waiting. The SDK would try for ten minutes.
        storage.maxUploadRetryTimeMillis = 20_000
        storage.maxOperationRetryTimeMillis = 10_000
    }

    override suspend fun upload(path: String, picture: ByteArray, labels: Map<String, String>): String {
        val about = StorageMetadata.Builder().setContentType(if (path.endsWith(".webp")) "image/webp" else "image/jpeg")
        labels.forEach { (name, value) -> about.setCustomMetadata(name, value) }
        val file = storage.reference.child(path)
        file.putBytes(picture, about.build()).await()
        return file.downloadUrl.await().toString()
    }

    override suspend fun check(chore: Fields): Fields? =
        functions.getHttpsCallable("verifyChoreSubmission").call(chore).await().getData().asFields()

    override suspend fun newQuests(about: Fields): Fields? =
        functions.getHttpsCallable("generateDailyMicroQuests").call(about).await().getData().asFields()

    override suspend fun chat(message: Fields): Fields? =
        functions.getHttpsCallable("chatWithPet").call(message).await().getData().asFields()
}

internal class FirestoreDocuments(private val open: () -> FirebaseFirestore) : Documents {
    @Volatile private var db = open()

    override val refusals = MutableSharedFlow<Unit>(extraBufferCapacity = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    override fun watch(path: String, vararg only: String): Flow<Seen<Fields?>> = callbackFlow {
        // With metadata changes, so that "nothing there" from the cache is followed by the server's answer.
        val listener = db.document(path).addSnapshotListener(MetadataChanges.INCLUDE) { snapshot, error ->
            if (snapshot != null) trySend(Seen(snapshot.read(only), snapshot.metadata.isFromCache)) else close(error)
        }
        awaitClose { listener.remove() }
    }.conflate().listenAgain { refusals.tryEmit(Unit) }

    private fun fieldPath(field: String) = FieldPath.of(*field.split('.').toTypedArray())

    /** The household document is large, so its other fields aren't unpacked. */
    private fun DocumentSnapshot.read(only: Array<out String>): Fields? = when {
        !exists() -> null
        only.isEmpty() -> data
        else -> only.associateWith { get(fieldPath(it)) }
    }

    override fun watchAll(
        path: String,
        where: Pair<String, Any>?,
        orderBy: Pair<String, Boolean>?,
        limit: Long?,
    ): Flow<Seen<List<Doc>>> = callbackFlow {
        var query: Query = db.collection(path)
        if (where != null) query = query.whereEqualTo(where.first, where.second)
        if (orderBy != null) {
            val direction = if (orderBy.second) Query.Direction.DESCENDING else Query.Direction.ASCENDING
            query = query.orderBy(orderBy.first, direction)
        }
        if (limit != null) query = query.limit(limit)
        val cache = SnapshotCache()
        val listener = query.addSnapshotListener(MetadataChanges.INCLUDE) { snapshot, error ->
            if (snapshot != null) {
                val seen = cache.read(
                    hasDocumentChanges = snapshot.documentChanges.isNotEmpty(),
                    fromCache = snapshot.metadata.isFromCache,
                ) {
                    snapshot.documents.map { Doc(it.id, it.data.orEmpty()) }
                }
                trySend(seen)
            } else {
                close(error)
            }
        }
        awaitClose { listener.remove() }
    }.conflate().listenAgain { refusals.tryEmit(Unit) }

    override suspend fun get(path: String, vararg only: String): Fields? = db.document(path).get().await().read(only)

    override suspend fun merge(path: String, fields: Fields) {
        db.document(path).set(fields, SetOptions.merge()).await()
    }

    override suspend fun edit(path: String, field: String, edit: (Any?) -> Any?) {
        val document = db.document(path)
        val fieldPath = fieldPath(field)
        db.runTransaction { transaction ->
            val before = transaction.get(document).get(fieldPath)
            val after = edit(before)
            if (after != before) transaction.update(document, fieldPath, after)
            null
        }.await()
    }

    override suspend fun change(paths: List<String>, change: (List<Fields>) -> List<Fields>) {
        val documents = paths.map(db::document)
        db.runTransaction { transaction ->
            val before = documents.map { transaction.get(it).data ?: throw HeroException(Reason.NoLongerThere) }
            documents.zip(change(before)).forEach { (document, fields) -> transaction.update(document, fields.forFirestore()) }
            null
        }.await()
    }

    override suspend fun update(path: String, fields: Fields) {
        db.document(path).update(fields.forFirestore()).await()
    }

    private fun Fields.forFirestore() = mapValues { (_, value) ->
        when (value) {
            is Plus -> FieldValue.increment(value.amount)
            is Also -> FieldValue.arrayUnion(*value.items.toTypedArray())
            else -> value
        }
    }

    override suspend fun waitUntilSent() {
        db.waitForPendingWrites().await()
    }

    override suspend fun forget() {
        val old = db
        old.terminate().await()
        // A stopped Firestore stays stopped, so the next account gets a new one, even if clearing fails.
        try {
            old.clearPersistence().await()
        } finally {
            db = open()
        }
    }
}

/**
 * Caches the last mapped document list for a collection listener so metadata-only snapshots
 * (such as cache-to-server confirmation with [MetadataChanges.INCLUDE]) reuse it instead of
 * remapping every document.
 */
internal class SnapshotCache {
    private var last: List<Doc>? = null

    fun read(hasDocumentChanges: Boolean, fromCache: Boolean, mapDocuments: () -> List<Doc>): Seen<List<Doc>> {
        val docs = if (!hasDocumentChanges && last != null) {
            last!!
        } else {
            mapDocuments().also { last = it }
        }
        return Seen(docs, fromCache)
    }
}

/** Firestore stops a listener after any error, even one that passes. */
internal fun <T> Flow<T>.listenAgain(onRefused: () -> Unit = {}): Flow<T> = retryWhen { e, attempt ->
    if (e is Exception && e.toHeroException().reason == Reason.NotAllowed) onRefused()
    delay((1_000L shl attempt.coerceAtMost(5).toInt()).coerceAtMost(30_000))
    true
}

internal class FirebaseSignIn(private val auth: FirebaseAuth) : SignIn {
    override val user: Flow<User?> = callbackFlow {
        val listener = FirebaseAuth.AuthStateListener { trySend(it.currentUser?.toUser()) }
        auth.addAuthStateListener(listener)
        awaitClose { auth.removeAuthStateListener(listener) }
    }.conflate()

    override fun currentUser(): User? = auth.currentUser?.toUser()

    override suspend fun idToken(): String? = auth.currentUser?.getIdToken(false)?.await()?.token

    private fun FirebaseUser.toUser() = User(uid, email?.ifEmpty { null })

    override suspend fun withEmail(email: String, password: String) {
        auth.signInWithEmailAndPassword(email, password).await()
    }

    override suspend fun withGoogle(idToken: String) {
        auth.signInWithCredential(GoogleAuthProvider.getCredential(idToken, null)).await()
    }

    override suspend fun anonymously() {
        auth.signInAnonymously().await()
    }

    override suspend fun sendPasswordReset(email: String) {
        auth.sendPasswordResetEmail(email).await()
    }

    override fun signOut() = auth.signOut()
}

internal class SavedDevice(context: Context) : DeviceStore {
    private val saved = context.getSharedPreferences("household", Context.MODE_PRIVATE)

    // Android never backs this folder up or copies it to a new phone, so two phones can't share an
    // ID, and a reinstalled app is a new device.
    private val idFile = File(context.noBackupFilesDir, "device_id")

    // Same shape as on the web.
    override val deviceId: String by lazy {
        idFile.takeIf { it.exists() }?.readText()?.takeIf { it.startsWith("dev_") } ?: newDeviceId().also(idFile::writeText)
    }

    private fun newDeviceId(): String {
        val random = ByteArray(16).also(SecureRandom()::nextBytes).joinToString("") { "%02x".format(it) }
        return "dev_${random}_${System.currentTimeMillis().toString(36)}"
    }

    override val deviceLabel: String = Build.MODEL.orEmpty().trim().take(80).ifEmpty { "Android phone" }

    override var membership: Membership?
        get() {
            val uid = saved.getString("uid", null) ?: return null
            val code = usableHouseholdCode(saved.getString("householdCode", null)) ?: return null
            return Membership(uid, code, saved.getBoolean("isParent", false))
        }
        set(value) = saved.edit()
            .putString("uid", value?.uid)
            .putString("householdCode", value?.householdCode)
            .putBoolean("isParent", value?.isParent == true)
            .apply()

    override var wrongPins: WrongPins
        get() = WrongPins(saved.getInt("wrongPins", 0), Instant.ofEpochMilli(saved.getLong("lastWrongPin", 0)))
        set(value) = saved.edit().putInt("wrongPins", value.count).putLong("lastWrongPin", value.lastAt.toEpochMilli()).apply()

    override var kidId: String?
        get() = saved.getString("kidId", null)
        set(value) = saved.edit().putString("kidId", value).apply()

    override fun newsSeen(kidId: String): Instant? =
        saved.getLong("newsSeen_$kidId", 0).takeIf { it > 0 }?.let(Instant::ofEpochMilli)

    override fun setNewsSeen(kidId: String, until: Instant) = saved.edit().putLong("newsSeen_$kidId", until.toEpochMilli()).apply()
}

/** Whether Android has checked that the internet works. */
internal fun onlineState(context: Context): StateFlow<Boolean> {
    val manager = context.getSystemService(ConnectivityManager::class.java)
    fun works(network: NetworkCapabilities?) = network?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
    val online = MutableStateFlow(works(manager.getNetworkCapabilities(manager.activeNetwork)))
    manager.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
        override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
            online.value = works(capabilities)
        }

        override fun onLost(network: Network) {
            online.value = false
        }
    })
    return online
}

package com.littleheroes.core.data

import android.content.Context
import android.os.Build
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseUser
import com.google.firebase.auth.GoogleAuthProvider
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FieldPath
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.MetadataChanges
import com.google.firebase.firestore.Query
import com.google.firebase.firestore.SetOptions
import com.google.firebase.functions.FirebaseFunctions
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.retryWhen
import kotlinx.coroutines.tasks.await
import java.io.File
import java.security.SecureRandom
import java.time.Instant

internal class FunctionsTransport(private val functions: FirebaseFunctions) : LedgerTransport {
    override suspend fun call(payload: Fields): Any? =
        functions.getHttpsCallable("ledger").call(payload).await().getData()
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

    /** The household document is large, so its other fields aren't unpacked. */
    private fun DocumentSnapshot.read(only: Array<out String>): Fields? = when {
        !exists() -> null
        only.isEmpty() -> data
        else -> only.associateWith { get(FieldPath.of(it)) }
    }

    override fun watchAll(path: String, where: Pair<String, Any>?): Flow<Seen<List<Doc>>> = callbackFlow {
        val all = db.collection(path)
        val query: Query = if (where == null) all else all.whereEqualTo(where.first, where.second)
        val listener = query.addSnapshotListener(MetadataChanges.INCLUDE) { snapshot, error ->
            if (snapshot != null) {
                trySend(Seen(snapshot.documents.map { Doc(it.id, it.data.orEmpty()) }, snapshot.metadata.isFromCache))
            } else {
                close(error)
            }
        }
        awaitClose { listener.remove() }
    }.conflate().listenAgain { refusals.tryEmit(Unit) }

    override suspend fun get(path: String): Fields? = db.document(path).get().await().data

    override suspend fun merge(path: String, fields: Fields) {
        db.document(path).set(fields, SetOptions.merge()).await()
    }

    override suspend fun edit(path: String, field: String, edit: (Any?) -> Any?) {
        val document = db.document(path)
        val fieldPath = FieldPath.of(field)
        db.runTransaction { transaction ->
            val before = transaction.get(document).get(fieldPath)
            val after = edit(before)
            if (after != before) transaction.update(document, fieldPath, after)
            null
        }.await()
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

    private fun FirebaseUser.toUser() = User(uid, email?.ifEmpty { null })

    override suspend fun withEmail(email: String, password: String) {
        auth.signInWithEmailAndPassword(email, password).await()
    }

    override suspend fun withGoogle(idToken: String) {
        auth.signInWithCredential(GoogleAuthProvider.getCredential(idToken, null)).await()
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
}

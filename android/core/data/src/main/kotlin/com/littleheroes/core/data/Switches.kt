package com.littleheroes.core.data

import com.google.firebase.FirebaseApp
import com.google.firebase.remoteconfig.ConfigUpdate
import com.google.firebase.remoteconfig.ConfigUpdateListener
import com.google.firebase.remoteconfig.FirebaseRemoteConfig
import com.google.firebase.remoteconfig.FirebaseRemoteConfigException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.retryWhen
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import kotlin.coroutines.cancellation.CancellationException
import kotlin.time.Duration.Companion.minutes

/** What can be changed in the Firebase console, for every device and without a new install. */
data class Switches(
    /** An app with a lower versionCode asks for an update. */
    val oldestVersion: Long = 1,
    /** Names of kid areas that rest because something in them is broken, in lowercase. */
    val restingAreas: Set<String> = emptySet(),
)

interface SwitchesRepository {
    /** The app's own values until the first answer, then the last ones that arrived, also offline. */
    val switches: StateFlow<Switches>

    /** Asks right now. False when no answer came. */
    suspend fun refresh(): Boolean
}

internal object FixedSwitches : SwitchesRepository {
    override val switches = MutableStateFlow(Switches()).asStateFlow()
    override suspend fun refresh() = false
}

/** The part of Firebase Remote Config that is used here. */
internal interface RemoteValues {
    /** Emits when values changed on the server and have arrived. */
    val changes: Flow<Unit>

    suspend fun setDefaults()
    suspend fun activate()
    suspend fun fetch(now: Boolean)
    fun long(key: String): Long
    fun text(key: String): String
}

internal class HouseholdSwitches(private val values: RemoteValues, scope: CoroutineScope) : SwitchesRepository {
    private val latest = MutableStateFlow(Switches())
    override val switches = latest.asStateFlow()

    init {
        scope.launch {
            attempt { values.setDefaults() }
            // What arrived last time counts at once, also offline.
            use()
            if (attempt { values.fetch(now = false) }) use()
            values.changes.retryWhen { _, _ ->
                delay(LISTEN_AGAIN)
                true
            }.collect { use() }
        }
    }

    override suspend fun refresh(): Boolean = attempt { values.fetch(now = true) } && use()

    private suspend fun use(): Boolean = attempt {
        values.activate()
        latest.value = Switches(
            oldestVersion = values.long(OLDEST_VERSION),
            restingAreas = values.text(RESTING_AREAS).split(',').map { it.trim().lowercase() }.filterTo(mutableSetOf()) { it.isNotEmpty() },
        )
    }

    /** These values only help the app along, so no failure of theirs may stop it. */
    private suspend fun attempt(step: suspend () -> Unit): Boolean = try {
        step()
        true
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        false
    }

    companion object {
        const val OLDEST_VERSION = "min_android_version_code"
        const val RESTING_AREAS = "android_resting_areas"
        private val LISTEN_AGAIN = 30.minutes
    }
}

internal fun FirebaseSwitches(app: FirebaseApp, scope: CoroutineScope): SwitchesRepository =
    HouseholdSwitches(FirebaseValues(FirebaseRemoteConfig.getInstance(app)), scope)

private class FirebaseValues(private val config: FirebaseRemoteConfig) : RemoteValues {
    override val changes: Flow<Unit> = callbackFlow {
        val listening = config.addOnConfigUpdateListener(object : ConfigUpdateListener {
            override fun onUpdate(configUpdate: ConfigUpdate) {
                trySend(Unit)
            }

            override fun onError(error: FirebaseRemoteConfigException) {
                close(error)
            }
        })
        awaitClose { listening.remove() }
    }

    override suspend fun setDefaults() {
        config.setDefaultsAsync(R.xml.remote_config_defaults).await()
    }

    override suspend fun activate() {
        config.activate().await()
    }

    override suspend fun fetch(now: Boolean) {
        (if (now) config.fetch(0) else config.fetch()).await()
    }

    override fun long(key: String) = config.getLong(key)
    override fun text(key: String) = config.getString(key)
}

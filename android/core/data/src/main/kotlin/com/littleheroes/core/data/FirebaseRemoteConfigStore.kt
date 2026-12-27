package com.littleheroes.core.data

import com.google.firebase.FirebaseApp
import com.google.firebase.remoteconfig.FirebaseRemoteConfig
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await

internal interface RemoteConfigClient {
    suspend fun setDefaults()
    suspend fun fetchAndActivate(): Boolean
    fun getLong(key: String): Long
    fun getBoolean(key: String): Boolean
}

internal class FirebaseRemoteConfigClient(private val config: FirebaseRemoteConfig) : RemoteConfigClient {
    override suspend fun setDefaults() {
        config.setDefaultsAsync(R.xml.remote_config_defaults).await()
    }

    override suspend fun fetchAndActivate(): Boolean = config.fetchAndActivate().await()

    override fun getLong(key: String): Long = config.getLong(key)

    override fun getBoolean(key: String): Boolean = config.getBoolean(key)
}

internal class FirebaseRemoteConfigStore(
    private val client: RemoteConfigClient,
    scope: CoroutineScope,
) : RemoteConfigRepository {
    private val _flags = MutableStateFlow(RemoteConfigFlags())
    override val flags: StateFlow<RemoteConfigFlags> = _flags.asStateFlow()

    init {
        scope.launch {
            try {
                client.setDefaults()
                publish()
                if (client.fetchAndActivate()) publish()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Keep in-app defaults / cached values when offline or before Firebase app registration.
                publish()
            }
        }
    }

    override suspend fun refresh(): Boolean = try {
        val updated = client.fetchAndActivate()
        publish()
        updated
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        false
    }

    private fun publish() {
        _flags.value = RemoteConfigFlags(
            minVersionCode = client.getLong(KEY_MIN_VERSION_CODE).coerceAtLeast(1L),
            kidModeEnabled = client.getBoolean(KEY_KID_MODE_ENABLED),
            pushEnabled = client.getBoolean(KEY_PUSH_ENABLED),
            passkeyEnabled = client.getBoolean(KEY_PASSKEY_ENABLED),
        )
    }

    companion object {
        const val KEY_MIN_VERSION_CODE = "min_android_version_code"
        const val KEY_KID_MODE_ENABLED = "android_kid_mode_enabled"
        const val KEY_PUSH_ENABLED = "android_push_enabled"
        const val KEY_PASSKEY_ENABLED = "android_passkey_enabled"

        fun from(app: FirebaseApp, scope: CoroutineScope): FirebaseRemoteConfigStore =
            FirebaseRemoteConfigStore(FirebaseRemoteConfigClient(FirebaseRemoteConfig.getInstance(app)), scope)
    }
}

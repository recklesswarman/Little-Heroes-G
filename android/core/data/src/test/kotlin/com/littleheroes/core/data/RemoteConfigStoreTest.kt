package com.littleheroes.core.data

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class RemoteConfigStoreTest {
    private class FakeClient : RemoteConfigClient {
        var longs = mutableMapOf(FirebaseRemoteConfigStore.KEY_MIN_VERSION_CODE to 1L)
        var booleans = mutableMapOf(
            FirebaseRemoteConfigStore.KEY_KID_MODE_ENABLED to false,
            FirebaseRemoteConfigStore.KEY_PUSH_ENABLED to true,
            FirebaseRemoteConfigStore.KEY_PASSKEY_ENABLED to false,
        )
        var failFetch = false
        var fetchResult = true

        override suspend fun setDefaults() = Unit

        override suspend fun fetchAndActivate(): Boolean {
            if (failFetch) throw IllegalStateException("offline")
            return fetchResult
        }

        override fun getLong(key: String): Long = longs[key] ?: 0L
        override fun getBoolean(key: String): Boolean = booleans[key] ?: false
    }

    @Test
    fun loadsAndRefreshesRemoteConfigFlags() = runTest {
        val client = FakeClient().apply {
            longs[FirebaseRemoteConfigStore.KEY_MIN_VERSION_CODE] = 4L
            booleans[FirebaseRemoteConfigStore.KEY_KID_MODE_ENABLED] = true
        }
        val store = FirebaseRemoteConfigStore(client, this)
        runCurrent()

        assertEquals(
            RemoteConfigFlags(minVersionCode = 4L, kidModeEnabled = true, pushEnabled = true, passkeyEnabled = false),
            store.flags.value,
        )

        client.booleans[FirebaseRemoteConfigStore.KEY_PASSKEY_ENABLED] = true
        assertTrue(store.refresh())
        assertTrue(store.flags.value.passkeyEnabled)
    }

    @Test
    fun offlineFetchKeepsCurrentFlagsAndReturnsFalse() = runTest {
        val client = FakeClient().apply { failFetch = true }
        val store = FirebaseRemoteConfigStore(client, this)
        runCurrent()

        assertEquals(RemoteConfigFlags(), store.flags.value)
        assertFalse(store.refresh())
    }
}

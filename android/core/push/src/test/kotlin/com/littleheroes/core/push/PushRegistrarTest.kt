package com.littleheroes.core.push

import com.littleheroes.core.data.Account
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test

private class FakePushTransport(
    var fid: String? = "fid_test_12345",
    var failNext: Boolean = false,
) : PushTransport {
    val calls = mutableListOf<String>()

    override suspend fun installationId(): String? = fid

    override suspend fun register(code: String, role: String, heroId: String?, installationId: String, appVersion: Long?) {
        if (failNext) {
            failNext = false
            throw RuntimeException("offline")
        }
        calls += "register:$code:$role:${heroId.orEmpty()}:$installationId${appVersion?.let { ":v$it" }.orEmpty()}"
    }

    override suspend fun unregister(code: String, installationId: String) {
        calls += "unregister:$code:$installationId"
    }
}

class PushRegistrarTest {
    private val parent = Account.Ready("FAM1", "uid_p", "p@example.com", isParent = true)
    private val kidAccount = Account.Ready("FAM1", "uid_k", null, isParent = false)

    @Test
    fun `parent registers only when unlocked and deduplicates`() = runTest {
        val transport = FakePushTransport()
        val registrar = PushRegistrar(transport, appVersion = 3)

        registrar.sync(parent, isParentDevice = true, unlocked = false, kidId = null)
        assertEquals(emptyList<String>(), transport.calls)

        registrar.sync(parent, isParentDevice = true, unlocked = true, kidId = null)
        registrar.sync(parent, isParentDevice = true, unlocked = true, kidId = null)
        assertEquals(listOf("register:FAM1:parent::fid_test_12345:v3"), transport.calls)
    }

    @Test
    fun `kid registers when hero is chosen and updates when hero changes`() = runTest {
        val transport = FakePushTransport()
        val registrar = PushRegistrar(transport, appVersion = 3)

        registrar.sync(kidAccount, isParentDevice = false, unlocked = false, kidId = null)
        assertEquals(emptyList<String>(), transport.calls)

        registrar.sync(kidAccount, isParentDevice = false, unlocked = false, kidId = "hero_1")
        registrar.sync(kidAccount, isParentDevice = false, unlocked = false, kidId = "hero_1")
        registrar.sync(kidAccount, isParentDevice = false, unlocked = false, kidId = "hero_2")
        assertEquals(
            listOf(
                "register:FAM1:kid:hero_1:fid_test_12345",
                "register:FAM1:kid:hero_2:fid_test_12345",
            ),
            transport.calls,
        )
    }

    @Test
    fun `unregister clears registration so signing in again registers`() = runTest {
        val transport = FakePushTransport()
        val registrar = PushRegistrar(transport, appVersion = 3)

        registrar.sync(parent, isParentDevice = true, unlocked = true, kidId = null)
        registrar.unregister(parent)
        registrar.sync(parent, isParentDevice = true, unlocked = true, kidId = null)

        assertEquals(
            listOf(
                "register:FAM1:parent::fid_test_12345:v3",
                "unregister:FAM1:fid_test_12345",
                "register:FAM1:parent::fid_test_12345:v3",
            ),
            transport.calls,
        )
    }

    @Test
    fun `failed registration is not cached and retries on next sync`() = runTest {
        val transport = FakePushTransport(failNext = true)
        val registrar = PushRegistrar(transport, appVersion = 3)

        registrar.sync(kidAccount, isParentDevice = false, unlocked = false, kidId = "hero_1")
        assertEquals(emptyList<String>(), transport.calls)

        registrar.sync(kidAccount, isParentDevice = false, unlocked = false, kidId = "hero_1")
        assertEquals(listOf("register:FAM1:kid:hero_1:fid_test_12345"), transport.calls)
    }

    @Test
    fun `a new installation ID reaches the server once`() = runTest {
        val transport = FakePushTransport()
        val registrar = PushRegistrar(transport, appVersion = 3)

        registrar.idChanged("fid_new_12345")
        assertEquals(emptyList<String>(), transport.calls)

        registrar.sync(kidAccount, isParentDevice = false, unlocked = false, kidId = "hero_1")
        registrar.idChanged("fid_test_12345")
        registrar.idChanged("fid_new_12345")
        registrar.idChanged("fid_new_12345")
        assertEquals(
            listOf("register:FAM1:kid:hero_1:fid_test_12345", "register:FAM1:kid:hero_1:fid_new_12345"),
            transport.calls,
        )
    }

    @Test
    fun `a new installation ID that was not saved is tried again`() = runTest {
        val transport = FakePushTransport()
        val registrar = PushRegistrar(transport, appVersion = 3)

        registrar.sync(kidAccount, isParentDevice = false, unlocked = false, kidId = "hero_1")
        transport.failNext = true
        transport.fid = "fid_new_12345"
        registrar.idChanged("fid_new_12345")
        registrar.sync(kidAccount, isParentDevice = false, unlocked = false, kidId = "hero_1")
        assertEquals("register:FAM1:kid:hero_1:fid_new_12345", transport.calls.last())
    }

    @Test
    fun `parent account never registers as kid even when device shows kids side`() = runTest {
        val transport = FakePushTransport()
        val registrar = PushRegistrar(transport, appVersion = 3)

        registrar.sync(parent, isParentDevice = true, unlocked = true, kidId = null)
        registrar.sync(parent, isParentDevice = false, unlocked = false, kidId = "hero_1")
        registrar.sync(parent, isParentDevice = true, unlocked = true, kidId = null)

        assertEquals(listOf("register:FAM1:parent::fid_test_12345:v3"), transport.calls)
    }

    @Test
    fun `a tablet that goes back to the kids signs up without a version`() = runTest {
        val transport = FakePushTransport()
        val registrar = PushRegistrar(transport, appVersion = 3)

        registrar.sync(parent, isParentDevice = true, unlocked = true, kidId = null)
        registrar.unregister(parent)
        registrar.sync(Account.SignedOut, isParentDevice = false, unlocked = false, kidId = null)
        registrar.sync(kidAccount, isParentDevice = false, unlocked = false, kidId = "hero_1")

        assertEquals("register:FAM1:kid:hero_1:fid_test_12345", transport.calls.last())
    }
}

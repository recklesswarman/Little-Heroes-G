package com.littleheroes.feature.security

import android.content.Context
import com.littleheroes.core.data.Bedtime
import com.littleheroes.core.data.FamilyDevice
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.PairingCode
import com.littleheroes.core.data.Passkey
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.SecurityRepository
import com.littleheroes.core.testing.FakeHeroServices
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow
import java.time.Instant

internal class FakePasskeys(var here: String? = null) : PhonePasskeys {
    /** Null is a closed sheet. The shared fake calls its first passkey "key_1". */
    var made: PhonePasskey? = PhonePasskey("key_1", "{}")
    var used: PhonePasskey? = null
    var problem: PasskeyProblem? = null
    override val phoneName = "Test phone"
    override suspend fun create(activity: Context, requestJson: String): PhonePasskey? {
        problem?.let { throw PasskeyException(it) }
        return made
    }
    override suspend fun use(activity: Context, requestJson: String) = used
    override suspend fun madeHere() = here
    override suspend fun rememberMadeHere(id: String?) {
        here = id
    }
}

/** The shared fake, with a code as long as the real one and a few things tests can swap. */
internal class TestFamily(val fake: FakeHeroServices = FakeHeroServices()) : HeroServices by fake {
    var time: Instant = fake.now
    val devices = MutableStateFlow(
        listOf(
            FamilyDevice("uid_tab", "dev_2", "Galaxy Tab S10", isParent = false, isThisDevice = false, lastSeenAt = fake.now.minusSeconds(3600)),
            FamilyDevice("uid_parent", "dev_1", "OnePlus 13", isParent = true, isThisDevice = true, lastSeenAt = fake.now),
            FamilyDevice("uid_tab2", "dev_3", "Galaxy Tab A9+", isParent = false, isThisDevice = false, lastSeenAt = fake.now),
        ),
    )
    var devicesFlow: Flow<List<FamilyDevice>> = devices
    var bedtimeFlow: Flow<Bedtime> = fake.security.bedtime
    var existing = listOf<Passkey>()
    var failAdding: Reason? = null
    var codes = 0

    override val security = object : SecurityRepository by fake.security {
        override val devices = flow { emitAll(devicesFlow) }
        override val bedtime = flow { emitAll(bedtimeFlow) }
        override suspend fun passkeys() = existing + fake.security.passkeys()
        override suspend fun addPasskey(responseJson: String, label: String) {
            failAdding?.let { throw HeroException(it) }
            fake.security.addPasskey(responseJson, label)
        }
        override suspend fun removePasskey(id: String) {
            fake.security.removePasskey(id)
            existing = existing.filterNot { it.id == id }
        }
        override suspend fun createPairingCode(): PairingCode {
            fake.security.createPairingCode()
            codes++
            return PairingCode("TESTFAM", "kJ8aZxQ0-lIwB7mR_t2V${codes.toString().padStart(2, '0')}", time.plusSeconds(15 * 60))
        }
    }
}

package com.littleheroes.core.data

import android.app.Application
import androidx.work.ListenableWorker.Result
import androidx.work.NetworkType
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.testing.TestListenableWorkerBuilder
import androidx.work.testing.WorkManagerTestInitHelper
import com.google.firebase.functions.FirebaseFunctionsException.Code
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

class OutboxApplication : Application(), HasHeroServices {
    override lateinit var services: HeroServices
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], application = OutboxApplication::class)
class OutboxWorkerTest {
    private val app get() = RuntimeEnvironment.getApplication() as OutboxApplication

    @Test
    fun `it tries again until all is sent`() = runTest {
        val family = FakeDocuments().apply {
            put("$HOME/heroes/hero_1", "name" to "Juniper")
        }
        val setup = Setup(this, family, device = FakeDevice().apply { kidId = "hero_1" })
        app.services = setup.services
        setup.services.kid
        testScheduler.runCurrent()
        setup.server.answer = { throw refusal(Code.UNAVAILABLE, "UNAVAILABLE") }
        setup.services.kid.activities.record(Activity.habit("make_bed", "Bed"))

        val worker = TestListenableWorkerBuilder<OutboxWorker>(app).build()
        assertEquals(Result.retry(), worker.doWork())
        setup.server.answer = { emptyMap<String, Any?>() }
        assertEquals(Result.success(), worker.doWork())
    }

    @Test
    fun `it is asked for once, and waits for the internet`() {
        WorkManagerTestInitHelper.initializeTestWorkManager(app)
        repeat(3) { sendOutboxLater(app) }
        val work = WorkManager.getInstance(app).getWorkInfosForUniqueWork("outbox").get().single()
        assertEquals(WorkInfo.State.ENQUEUED, work.state)
        assertEquals(NetworkType.CONNECTED, work.constraints.requiredNetworkType)
    }
}

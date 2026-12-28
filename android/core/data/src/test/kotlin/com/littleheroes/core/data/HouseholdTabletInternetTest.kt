package com.littleheroes.core.data

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.IOException
import java.time.LocalTime

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class HouseholdTabletInternetTest {
    private val sent = mutableListOf<Fields>()
    private var headers = emptyMap<String, String>()
    private var status = 200
    private var answer: String? = """{"configured":true,"piholeOk":true,"settings":{"youtube":"moderate","safeSearch":true,"alerts":false},
        "tablets":[{"id":"t1","name":"Juniper's tablet","heroId":"hero_1","client":"AA:BB:CC:00:00:01","offAt":"21:00","onAt":"07:00",
        "bedtime":true,"online":false,"reason":"parent-off","until":1000,"lastQuery":2}],
        "devices":[{"client":"AA:BB:CC:00:00:03","name":"","vendor":"Samsung","lastQuery":0}]}"""

    private val pi = HomeServer { path, with, json ->
        assertEquals("/api/netguard", path)
        headers = with
        sent += parseJsonObject(json!!)!!
        ServerAnswer(status, answer?.encodeToByteArray() ?: throw IOException("gone"))
    }

    private suspend fun TestScope.ready() = Setup(this, homeServer = pi).unlocked()

    @Test
    fun `a look sends the parent's token and reads the tablets`() = runTest {
        val answer = ready().services.tabletInternet.look(withDevices = true)
        val internet = (answer as InternetAnswer.Ready).internet
        assertEquals("status", sent.single()["action"])
        assertEquals("TESTFAM", sent.single()["householdCode"])
        assertEquals(true, sent.single()["includeDevices"])
        assertTrue(headers.getValue("X-Parent-Id-Token").isNotEmpty())
        val tablet = internet.tablets.single()
        assertEquals(InternetReason.ParentOff, tablet.reason)
        assertEquals(LocalTime.of(21, 0), tablet.offAt)
        assertEquals(false, tablet.online)
        assertEquals(InternetSettings(YouTubeFilter.Moderate, safeSearch = true, alerts = false), internet.settings)
        assertEquals("Samsung", internet.devices!!.single().name)
    }

    @Test
    fun `a save sends the whole list as the web does`() = runTest {
        val setup = ready()
        val tablet = ManagedTablet("t1", "Tablet", "hero_1", "10.0.0.9", offAt = null, onAt = LocalTime.of(6, 30))
        setup.services.tabletInternet.save(listOf(tablet), InternetSettings())
        val body = sent.single()
        assertEquals("save", body["action"])
        val saved = (body["tablets"] as List<*>).single().asFields()!!
        assertEquals("", saved["offAt"])
        assertEquals("06:30", saved["onAt"])
        assertEquals("strict", body["settings"].asFields()!!["youtube"])
    }

    @Test
    fun `no Pi, no filter and no connection are told apart`() = runTest {
        val setup = ready()
        answer = """{"configured":false}"""
        assertEquals(InternetAnswer.NotSetUp, setup.services.tabletInternet.look(false))
        status = 502
        answer = """{"configured":false,"error":"The family Pi did not answer"}"""
        assertEquals(InternetAnswer.NoAnswer, setup.services.tabletInternet.look(false))
        answer = null
        assertEquals(Reason.Offline, reasonOf { setup.services.tabletInternet.look(false) })
    }

    @Test
    fun `a filter problem keeps the tablets`() = runTest {
        status = 502
        val answer = ready().services.tabletInternet.act(TabletAction.Off, "t1")
        assertEquals(false, (answer as InternetAnswer.Ready).internet.working)
        assertEquals("off", sent.single()["action"])
    }
}

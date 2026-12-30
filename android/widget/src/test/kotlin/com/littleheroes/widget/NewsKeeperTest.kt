package com.littleheroes.widget

import android.content.Context
import com.littleheroes.core.data.Account
import com.littleheroes.core.data.ApprovalRequest
import com.littleheroes.core.data.RequestKind
import com.littleheroes.core.testing.FakeHeroServices
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import java.time.Duration
import java.time.Instant

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class NewsKeeperTest {
    private val services = FakeHeroServices()
    private val account = services.account.account as MutableStateFlow<Account>
    private val requests = services.inbox.requests as MutableStateFlow<List<ApprovalRequest>>
    private val saved = RuntimeEnvironment.getApplication().getSharedPreferences("widgets_test", Context.MODE_PRIVATE)
    private val store = WidgetStore(saved)
    private var hasParentWidget = true
    private var now: Instant = services.now

    private val news get() = store.news.value

    private fun TestScope.follow(isParentDevice: Boolean = true, chosen: Map<Int, String> = mapOf(1 to "hero_1")) {
        store.change { it.copy(isParentDevice = isParentDevice) }
        backgroundScope.launch { NewsKeeper(services, store, { hasParentWidget }, now = { now }).follow() }
        runCurrent()
        // A kid is chosen after the family is known, as on the Home screen.
        store.change { it.copy(chosen = chosen) }
        runCurrent()
    }

    @Test
    fun `the numbers come from the app, for the chosen kids only`() = runTest {
        follow()
        assertEquals(setOf("hero_1"), news.kids.keys)
        val juniper = news.kids.getValue("hero_1")
        assertEquals(listOf<Any>("Juniper", 5, 3, 140L, 5), listOf(juniper.name, juniper.quests, juniper.questsLeft, juniper.goldPoints, juniper.brushingDays))
        store.change { it.copy(chosen = mapOf(1 to "hero_1", 2 to "hero_2")) }
        runCurrent()
        assertEquals("Otis", news.kids["hero_2"]?.name)
        store.change { it.copy(chosen = mapOf(2 to "hero_2")) }
        runCurrent()
        assertEquals(setOf("hero_2"), news.kids.keys)
    }

    @Test
    fun `requests name the kid and what they cost, oldest first`() = runTest {
        follow()
        assertEquals(
            listOf("Tidy the playroom Juniper 20", "Make the bed Otis 10", "Movie night Otis -50"),
            news.parent!!.requests.map { "${it.title} ${it.kid} ${it.points}" },
        )
        requests.value += ApprovalRequest("req_4", RequestKind.Chore, "hero_9", "Feed the cat", 5, createdAt = now)
        runCurrent()
        assertNull(news.parent!!.requests.last().kid)
    }

    @Test
    fun `signing out leaves nothing about the family, also not in the file`() = runTest {
        follow()
        assertTrue("Juniper" in saved.all.toString())
        account.value = Account.SignedOut
        runCurrent()
        assertEquals(WidgetNews(isParentDevice = true), news)
        val left = saved.all.toString()
        assertFalse(left, listOf("Juniper", "Otis", "hero_", "playroom", "TESTFAM").any { it in left })
    }

    @Test
    fun `another family starts from nothing`() = runTest {
        follow()
        services.homeScreen.kids.value = emptyMap()
        requests.value = emptyList()
        account.value = Account.Ready("OTHERFAM", "uid_parent", null, isParent = true)
        runCurrent()
        assertTrue(news.isSignedIn)
        assertEquals(emptyMap<Int, String>(), news.chosen)
        assertEquals(emptyMap<String, KidNews>(), news.kids)
    }

    @Test
    fun `a kids' tablet and a kid with a parent's phone keep no requests`() = runTest {
        follow(isParentDevice = false)
        assertNull(news.parent)
        store.change { it.copy(isParentDevice = true) }
        runCurrent()
        assertEquals(3, news.parent!!.requests.size)
        store.change { it.copy(isParentDevice = false) }
        runCurrent()
        assertNull(news.parent)
    }

    @Test
    fun `an account that isn't a parent's gets no requests`() = runTest {
        account.value = Account.Ready("TESTFAM", "uid_tablet", null, isParent = false)
        follow()
        assertNull(news.parent)
        assertEquals("Juniper", news.kids["hero_1"]?.name)
    }

    @Test
    fun `without a parent's widget no requests are kept`() = runTest {
        hasParentWidget = false
        follow()
        assertNull(news.parent)
    }

    @Test
    fun `without a connection the last numbers stay, with their own time`() = runTest {
        follow()
        val seenAt = news.kids.getValue("hero_1").seenAt
        now = now.plusSeconds(600)
        services.homeScreen.online.value = false
        runCurrent()
        assertFalse(news.isLive)
        assertEquals(seenAt, news.kids.getValue("hero_1").seenAt)
        assertEquals(seenAt, news.parent!!.seenAt)
        assertTrue(news.isOld(seenAt, now))
        services.homeScreen.online.value = true
        runCurrent()
        assertFalse(news.isOld(news.kids.getValue("hero_1").seenAt, now))
        // Nobody looked for a long time.
        assertTrue(news.isOld(news.kids.getValue("hero_1").seenAt, now + Duration.ofHours(4)))
    }

    @Test
    fun `a kid who left the family goes from the widget`() = runTest {
        follow()
        services.homeScreen.kids.value -= "hero_1"
        runCurrent()
        assertEquals(emptyMap<String, KidNews>(), news.kids)
    }

    @Test
    fun `yesterday's quests end at the family's midnight, not the phone's`() = runTest {
        follow()
        val juniper = news.kids.getValue("hero_1")
        val midnight = Instant.parse("2026-12-26T05:00:00Z") // In New York.
        assertEquals(midnight, juniper.dayEnds())
        assertTrue(juniper.isToday(midnight.minusSeconds(1)))
        assertFalse(juniper.isToday(midnight))
    }

    @Test
    fun `the numbers are there again after a restart, and a broken file is no problem`() = runTest {
        follow()
        assertEquals(news, WidgetStore(saved).news.value)
        saved.edit().putString("news", "{broken").commit()
        assertEquals(WidgetNews(), WidgetStore(saved).news.value)
    }
}

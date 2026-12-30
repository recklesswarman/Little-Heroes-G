package com.littleheroes.feature.learning.math

import android.net.Uri
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import androidx.core.net.toUri
import androidx.test.core.app.ApplicationProvider
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.data.Learner
import com.littleheroes.core.data.Skill
import com.littleheroes.core.data.SkillArea
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import java.time.Instant

@RunWith(RobolectricTestRunner::class)
class SimViewTest {
    private val sim = MathSim.MakeATen
    private var opened = 0
    private var lost = 0
    private val client = SimClient(sim, { opened++ }, { lost++ })
    private val view = simView(ApplicationProvider.getApplicationContext(), sim, {}, {})

    private class Request(private val address: String, private val main: Boolean = true, private val redirect: Boolean = false) : WebResourceRequest {
        override fun getUrl(): Uri = address.toUri()
        override fun isForMainFrame() = main
        override fun isRedirect() = redirect
        override fun hasGesture() = true
        override fun getMethod() = "GET"
        override fun getRequestHeaders() = emptyMap<String, String>()
    }

    private val elsewhere = listOf(
        "https://phet.colorado.edu/",
        "https://phet.colorado.edu/en/donate",
        "https://phet.colorado.edu/sims/html/number-play/latest/number-play_all.html",
        "https://phet.colorado.edu/sims/html/make-a-ten",
        "https://phet.colorado.edu/sims/html/make-a-ten/../../../en/about",
        "https://phet.colorado.edu/sims/html/make-a-ten/%2e%2e/%2e%2e/en",
        "https://phet.colorado.edu.example.com/sims/html/make-a-ten/latest/x.html",
        "https://phet.colorado.edu@example.com/sims/html/make-a-ten/latest/x.html",
        "https://phet.colorado.edu:8443/sims/html/make-a-ten/latest/x.html",
        "http://phet.colorado.edu/sims/html/make-a-ten/latest/make-a-ten_all.html",
        "https://www.googletagmanager.com/gtm.js",
        "https://www.youtube.com/",
        "file:///data/data/com.littleheroes.app/files/x",
        "content://media/external/images",
        "intent://scan/#Intent;scheme=zxing;end",
        "javascript:alert(1)",
        "mailto:a@example.com",
        "market://details?id=x",
    )

    /** A WebView that wraps its content gives its page no height. */
    @Test
    fun `a game knows how high its page is`() {
        assertEquals(MATCH_PARENT to MATCH_PARENT, view.layoutParams.width to view.layoutParams.height)
    }

    @Test
    fun `the game can't leave its own folder`() {
        elsewhere.forEach { address ->
            assertFalse(address, sim.owns(address.toUri()))
            assertTrue("goes to $address", client.shouldOverrideUrlLoading(view, Request(address)))
            assertTrue("is sent to $address", client.shouldOverrideUrlLoading(view, Request(address, redirect = true)))
            val answer = client.shouldInterceptRequest(view, Request(address, main = false))
            assertNotNull("loads $address", answer)
            assertEquals(403, answer!!.statusCode)
            assertEquals(-1, answer.data.read())
        }
    }

    @Test
    fun `its own file loads, also from the address of the newest version`() {
        MathSim.entries.forEach { assertTrue(it.owns(it.address.toUri())) }
        assertEquals("https://phet.colorado.edu/sims/html/make-a-ten/latest/make-a-ten_all.html", sim.address)
        assertNull(client.shouldInterceptRequest(view, Request(sim.address)))
        val newest = "https://phet.colorado.edu/sims/html/make-a-ten/1.0.30/make-a-ten_all.html"
        assertFalse(client.shouldOverrideUrlLoading(view, Request(newest, redirect = true)))
        assertTrue("but no link goes anywhere", client.shouldOverrideUrlLoading(view, Request(newest)))
    }

    @Test
    fun `the page gets nothing of the tablet`() {
        with(view.settings) {
            assertFalse(allowFileAccess)
            assertFalse(allowContentAccess)
            assertFalse(javaScriptCanOpenWindowsAutomatically)
            assertFalse(supportMultipleWindows())
        }
        assertFalse(view.isLongClickable && !shadowOf(view).onLongClickListener.onLongClick(view))
    }

    @Test
    fun `a page that didn't load is never shown as open`() {
        client.onReceivedHttpError(view, Request("https://phet.colorado.edu/favicon.ico", main = false), WebResourceResponse("", "", null))
        assertEquals("a part that is missing is fine", 0, lost)
        client.onReceivedHttpError(view, Request(sim.address), WebResourceResponse("", "", null))
        client.onPageFinished(view, sim.address)
        assertEquals(1 to 0, lost to opened)
    }

    @Test
    fun `when the tablet runs out of memory the app stays open`() {
        assertTrue(client.onRenderProcessGone(view, object : android.webkit.RenderProcessGoneDetail() {
            override fun didCrash() = false
            override fun rendererPriorityAtExit() = 0
        }))
        assertEquals(1, lost)
    }

    // Which one to try

    private val now = Instant.parse("2026-12-25T18:00:00Z")
    private fun learner(level: LearningLevel, vararg skills: Pair<String, Skill>, adapts: Boolean = true) =
        Learner(SkillArea.entries.associateWith { level }, adapts, mapOf(*skills))

    @Test
    fun `the advice follows what a kid finds hard`() {
        assertEquals(MathSim.NumberPlay, MathSim.best(learner(LearningLevel.Medium), now))
        val known = Skill(mastery = 90, tries = 4, right = 4, streak = 4)
        val counts = arrayOf("K.CC.B.5" to known, "K.CC.A.3" to known)
        assertEquals(MathSim.MakeATen, MathSim.best(learner(LearningLevel.Medium, *counts), now))
        val hard = learner(LearningLevel.Medium, "K.CC.C.6" to Skill(mastery = 25, tries = 1, misses = 1))
        assertEquals(MathSim.NumberCompare, MathSim.best(hard, now))
        assertTrue(MathSim.NumberCompare.needsPractice(hard, now))
        assertNull(MathSim.best(learner(LearningLevel.Medium, adapts = false), now))
    }

    @Test
    fun `there is always a quick question and the hardest comes first`() {
        MathSim.entries.forEach { sim ->
            LearningLevel.entries.forEach { level ->
                val questions = quickQuestions(sim, learner(level), "Rex", now)
                assertTrue("$sim $level", questions.size >= 3)
                questions.forEach {
                    assertTrue(it.text, it.answers.size == 3)
                    assertFalse("{{" in it.toString())
                }
            }
        }
        val hard = learner(LearningLevel.Medium, "K.CC.A.3" to Skill(mastery = 20, tries = 1, misses = 1))
        assertEquals("K.CC.A.3", quickQuestions(MathSim.NumberPlay, hard, "Rex", now).first().standard)
        val blocked = hard.copy(blockedTopics = listOf("dragons", "stars"))
        assertTrue(quickQuestions(MathSim.NumberPlay, blocked, "Rex", now).none { "dragon" in it.words || "star" in it.words })
    }
}

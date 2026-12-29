package com.littleheroes.widget.window

import android.content.Intent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
class WidgetAskTest {
    private val context = RuntimeEnvironment.getApplication()
    private val asks = listOf(
        WidgetAsk.Approve("req_act_1/2 3"), WidgetAsk.Approve("req_2"), WidgetAsk.Reject("req_2"), WidgetAsk.ApproveAll, WidgetAsk.Message,
    )

    @Test
    fun `every question comes back out of its intent`() {
        asks.forEach { assertEquals(it, askFrom(windowIntent(context, it))) }
    }

    @Test
    fun `Android never takes one question for another`() {
        val intents = asks.map { windowIntent(context, it) }
        intents.forEachIndexed { index, one -> intents.drop(index + 1).forEach { assertFalse(one.filterEquals(it)) } }
    }

    @Test
    fun `an intent of someone else asks nothing`() {
        assertNull(askFrom(Intent()))
        assertNull(askFrom(Intent(Intent.ACTION_VIEW, android.net.Uri.parse("https://approve/req_1"))))
    }
}

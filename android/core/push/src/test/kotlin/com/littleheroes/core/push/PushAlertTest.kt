package com.littleheroes.core.push

import android.content.Intent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class PushAlertTest {
    @Test
    fun `fromData returns null for missing or unknown kind`() {
        assertNull(PushAlert.fromData(emptyMap()))
        assertNull(PushAlert.fromData(mapOf("kind" to "unknown")))
    }

    @Test
    fun `fromData normalizes count, blank heroId, and whitespace`() {
        val alert = PushAlert.fromData(
            mapOf(
                "kind" to "approved",
                "count" to "0",
                "text" to "  Clean room  ",
                "refId" to " req_1 ",
                "heroId" to "   ",
            ),
        )
        assertEquals(PushAlert(PushKind.Approved, 1, "Clean room", "req_1", null), alert)
    }

    @Test
    fun `round-trips every alert kind through Intent to PushDestination`() {
        val cases = listOf(
            "request" to PushDestination.ParentInbox,
            "reply" to PushDestination.ParentInbox,
            "kid_message" to PushDestination.ParentMessages,
            "weekly_theme" to PushDestination.ParentInbox,
            "weekly_items" to PushDestination.ParentInbox,
            "spelling" to PushDestination.ParentSpelling,
            "app_update" to PushDestination.ParentUpdates,
            "approved" to PushDestination.KidQuests("hero_1"),
            "redo" to PushDestination.KidQuests("hero_1"),
            "reward_approved" to PushDestination.KidQuests("hero_1"),
            "reward_rejected" to PushDestination.KidQuests("hero_1"),
            "message" to PushDestination.KidQuests("hero_1"),
            "shop" to PushDestination.KidShop("hero_1"),
        )
        for ((wire, expected) in cases) {
            val alert = PushAlert.fromData(mapOf("kind" to wire, "heroId" to "hero_1", "refId" to "ref_9"))!!
            assertEquals(expected, alert.toDestination())
            val intent = alert.writeToIntent(Intent())
            assertEquals(expected, PushDestination.fromIntent(intent))
        }
    }

    @Test
    fun `a widget opens the quests, the battle or the inbox, once`() {
        assertEquals(PushDestination.KidQuests("hero_1"), PushDestination.fromIntent(PushDestination.openQuests(Intent(), "hero_1")))
        assertEquals(PushDestination.ParentInbox, PushDestination.fromIntent(PushDestination.openInbox(Intent())))
        val brush = PushDestination.openBrushing(Intent(), "hero_1")
        assertEquals(PushDestination.KidBrushing("hero_1"), PushDestination.fromIntent(brush))
        PushAlert.clearFromIntent(brush)
        assertNull(PushDestination.fromIntent(brush))
    }

    @Test
    fun `fromIntent ignores intents launched from recent apps history`() {
        val alert = PushAlert.fromData(mapOf("kind" to "request", "refId" to "ref_1"))!!
        val intent = alert.writeToIntent(Intent()).addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)
        assertNull(PushDestination.fromIntent(intent))
    }

    @Test
    fun `clearFromIntent removes push extras so alert is handled once`() {
        val alert = PushAlert.fromData(mapOf("kind" to "shop", "heroId" to "hero_1", "refId" to "ref_2"))!!
        val intent = alert.writeToIntent(Intent())
        PushAlert.clearFromIntent(intent)
        assertNull(PushDestination.fromIntent(intent))
    }
}

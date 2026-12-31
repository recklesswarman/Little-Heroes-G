package com.littleheroes.core.push

import android.Manifest
import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class PushNotifierTest {
    private val context: Context = RuntimeEnvironment.getApplication()

    @Test
    fun `ensure creates parent and kid notification channels`() {
        PushChannels.ensure(context)
        val manager = context.getSystemService(NotificationManager::class.java)
        val parent = manager.getNotificationChannel(PushChannels.PARENT_CHANNEL_ID)
        val kid = manager.getNotificationChannel(PushChannels.KID_CHANNEL_ID)
        assertNotNull(parent)
        assertNotNull(kid)
        assertEquals(NotificationManager.IMPORTANCE_HIGH, parent.importance)
        assertEquals(NotificationManager.IMPORTANCE_DEFAULT, kid.importance)
    }

    @Test
    fun `show posts private notification when permission is granted`() {
        shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        val alert = PushAlert(PushKind.Request, count = 1, text = "Feed the dog", refId = "req_1", heroId = "hero_1")

        PushNotifier.show(context, alert)

        val manager = shadowOf(context.getSystemService(NotificationManager::class.java))
        assertEquals(1, manager.allNotifications.size)
        val notification = manager.allNotifications.single()
        assertEquals(Notification.VISIBILITY_PRIVATE, notification.visibility)
        assertNotNull(notification.publicVersion)
        assertEquals("Little Heroes", notification.publicVersion.extras.getString(Notification.EXTRA_TITLE))
        assertEquals("Hero check-in", notification.extras.getString(Notification.EXTRA_TITLE))
        assertEquals("Feed the dog", notification.extras.getString(Notification.EXTRA_TEXT))
        assertNotNull(notification.contentIntent)
    }

    @Test
    fun `show does nothing when POST_NOTIFICATIONS permission is denied`() {
        shadowOf(RuntimeEnvironment.getApplication()).denyPermissions(Manifest.permission.POST_NOTIFICATIONS)
        val alert = PushAlert(PushKind.Message, count = 1, text = "Dinner soon!", refId = "msg_1", heroId = "hero_1")

        PushNotifier.show(context, alert)

        val manager = shadowOf(context.getSystemService(NotificationManager::class.java))
        assertTrue(manager.allNotifications.isEmpty())
    }

    @Test
    fun `the spelling reminder names no kid and no word`() {
        val message = PushNotifier.formatMessage(context, PushAlert(PushKind.Spelling, count = 2, text = "garden", refId = "2026-12-27", heroId = null))
        assertEquals("New spelling words?" to "Tap to add the words for the new week.", message)
    }

    @Test
    fun `the alerts about new shop items give nothing away`() {
        fun words(kind: PushKind) = PushNotifier.formatMessage(context, PushAlert(kind, count = 1, text = "Moon Foam Blaster", refId = "2026-12-26", heroId = null))
        assertEquals("Pick a theme for this week's new shop items" to "Tap to choose one, or let the app surprise you.", words(PushKind.WeeklyTheme))
        assertEquals("New shop items to check" to "Tap to approve them. Kids see nothing before that.", words(PushKind.WeeklyItems))
    }

    @Test
    fun `a new version is announced until the phone has it`() {
        shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        shadowOf(context.packageManager).getInternalMutablePackageInfo(context.packageName).longVersionCode = 4
        val manager = shadowOf(context.getSystemService(NotificationManager::class.java))
        for (seen in listOf("4", "3", "", "soon")) PushNotifier.show(context, PushAlert(PushKind.AppUpdate, count = 1, text = "", refId = seen, heroId = null))
        assertTrue(manager.allNotifications.isEmpty())

        PushNotifier.show(context, PushAlert(PushKind.AppUpdate, count = 1, text = "", refId = "5", heroId = null))
        val extras = manager.allNotifications.single().extras
        assertEquals("Version 5 is ready", extras.getString(Notification.EXTRA_TITLE))
        assertEquals("Tap to see what's new.", extras.getString(Notification.EXTRA_TEXT))
    }

    @Test
    fun `formatMessage handles grouped counts and blank fallback text`() {
        val manyRequests = PushNotifier.formatMessage(
            context,
            PushAlert(PushKind.Request, count = 3, text = "Ignored", refId = "r3", heroId = "h1"),
        )
        assertEquals("3 waiting in Inbox", manyRequests.first)

        val manyShop = PushNotifier.formatMessage(
            context,
            PushAlert(PushKind.Shop, count = 2, text = "", refId = "s2", heroId = null),
        )
        assertEquals("2 new items in the Hero Shop!", manyShop.first)

        val blankMessage = PushNotifier.formatMessage(
            context,
            PushAlert(PushKind.Message, count = 1, text = "", refId = "m1", heroId = "h1"),
        )
        assertEquals("Message from home", blankMessage.first)
        assertEquals("Tap to read your message.", blankMessage.second)
    }
}

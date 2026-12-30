package com.littleheroes.core.push

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context

object PushChannels {
    const val PARENT_CHANNEL_ID = "parent_alerts"
    const val KID_CHANNEL_ID = "kid_alerts"

    fun ensure(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        val parent = NotificationChannel(
            PARENT_CHANNEL_ID,
            context.getString(R.string.push_channel_parent_name),
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = context.getString(R.string.push_channel_parent_description)
        }
        val kid = NotificationChannel(
            KID_CHANNEL_ID,
            context.getString(R.string.push_channel_kid_name),
            NotificationManager.IMPORTANCE_DEFAULT,
        ).apply {
            description = context.getString(R.string.push_channel_kid_description)
        }
        manager.createNotificationChannels(listOf(parent, kid))
    }
}

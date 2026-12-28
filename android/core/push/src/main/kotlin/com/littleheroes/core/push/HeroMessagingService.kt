package com.littleheroes.core.push

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class HeroMessagingService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        val alert = PushAlert.fromData(message.data) ?: return
        PushNotifier.show(applicationContext, alert)
    }

    @Suppress("OVERRIDE_DEPRECATION")
    override fun onNewToken(token: String) {
        // The server sends to Firebase installation IDs rather than FCM tokens.
    }
}

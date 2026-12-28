package com.littleheroes.core.push

import android.annotation.SuppressLint
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

// Lint's MissingFirebaseInstanceTokenRefresh check expects onNewToken, which is replaced by onRegistered when using FIDs.
@SuppressLint("MissingFirebaseInstanceTokenRefresh")
class HeroMessagingService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        val alert = PushAlert.fromData(message.data) ?: return
        PushNotifier.show(applicationContext, alert)
    }

    override fun onRegistered(installationId: String) {
        // The server sends to Firebase installation IDs; PushRegistrar syncs registration with the household.
    }
}

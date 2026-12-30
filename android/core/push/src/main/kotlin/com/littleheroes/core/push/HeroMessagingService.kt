package com.littleheroes.core.push

import android.annotation.SuppressLint
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull

/** The app itself. An alert means there is news, also for the widgets on the Home screen. */
interface HearsAlerts {
    fun alertCame()
}

// Lint's MissingFirebaseInstanceTokenRefresh check expects onNewToken, which is replaced by onRegistered when using FIDs.
@SuppressLint("MissingFirebaseInstanceTokenRefresh")
class HeroMessagingService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        val alert = PushAlert.fromData(message.data) ?: return
        PushNotifier.show(applicationContext, alert)
        (applicationContext as? HearsAlerts)?.alertCame()
    }

    override fun onRegistered(installationId: String) {
        // Firebase calls this away from the main thread and keeps the service alive until it returns.
        runBlocking { withTimeoutOrNull(10_000) { PushRegistry.idChanged(installationId) } }
    }
}

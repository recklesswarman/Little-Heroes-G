package com.littleheroes.core.data

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.TimeUnit
import kotlin.time.Duration.Companion.minutes

/** The app itself, which holds the one [HeroServices]. Work without a screen finds them here. */
interface HasHeroServices {
    val services: HeroServices
}

private const val WORK_NAME = "outbox"

/**
 * Asks Android to send the outbox once there is internet, also when the app is closed or the tablet
 * restarts. The open app sends by itself and is nearly always faster, so this waits a minute.
 */
internal fun sendOutboxLater(context: Context) {
    val work = OneTimeWorkRequestBuilder<OutboxWorker>()
        .setConstraints(Constraints(requiredNetworkType = NetworkType.CONNECTED))
        .setInitialDelay(1, TimeUnit.MINUTES)
        .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES)
        .build()
    WorkManager.getInstance(context).enqueueUniqueWork(WORK_NAME, ExistingWorkPolicy.KEEP, work)
}

/** Uses the app's own outbox, so nothing is sent twice when the app is open too. */
internal class OutboxWorker(context: Context, parameters: WorkerParameters) : CoroutineWorker(context, parameters) {
    override suspend fun doWork(): Result {
        val app = applicationContext as? HasHeroServices ?: return Result.failure()
        // Android stops a worker after ten minutes.
        val isDone = withTimeoutOrNull(5.minutes) { app.services.kid.activities.sendWaiting() } == true
        return if (isDone) Result.success() else Result.retry()
    }
}

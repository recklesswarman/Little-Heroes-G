package com.littleheroes.widget

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.littleheroes.core.data.HasHeroServices
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Duration
import java.time.Instant
import kotlin.time.Duration.Companion.seconds

/** Looks for news now, also when the app is closed. For an alert, a new widget, and after an answer. */
fun refreshWidgetsSoon(context: Context) {
    if (HomeWidgets.any(context)) WidgetWork.refreshSoon(context)
}

internal object WidgetWork {
    private const val NOW = "widgets_now"
    private const val HOURLY = "widgets_hourly"
    private const val NEW_DAY = "widgets_new_day"

    fun refreshSoon(context: Context) {
        val work = OneTimeWorkRequestBuilder<WidgetWorker>().setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST).build()
        WorkManager.getInstance(context).enqueueUniqueWork(NOW, ExistingWorkPolicy.REPLACE, work)
    }

    /** Also without a connection, because then the widgets have to say how old their numbers are. */
    fun keepGoing(context: Context) {
        val work = PeriodicWorkRequestBuilder<WidgetWorker>(Duration.ofHours(1)).build()
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(HOURLY, ExistingPeriodicWorkPolicy.KEEP, work)
    }

    /** Just after the family's midnight, so nobody sees yesterday's quests in the morning. */
    fun onNewDay(context: Context, news: WidgetNews, now: Instant) {
        val next = news.allKids().map { it.dayEnds() }.filter { it > now }.minOrNull() ?: return
        val work = OneTimeWorkRequestBuilder<WidgetWorker>().setInitialDelay(Duration.between(now, next).plusSeconds(5)).build()
        WorkManager.getInstance(context).enqueueUniqueWork(NEW_DAY, ExistingWorkPolicy.REPLACE, work)
    }

    fun stop(context: Context) = listOf(NOW, HOURLY, NEW_DAY).forEach { WorkManager.getInstance(context).cancelUniqueWork(it) }
}

/** Follows the family for a moment, which is long enough for the server's answer, and then lets go. */
internal class WidgetWorker(context: Context, parameters: WorkerParameters) : CoroutineWorker(context, parameters) {
    override suspend fun doWork(): Result {
        val app = applicationContext as? HasHeroServices ?: return Result.failure()
        withTimeoutOrNull(FOLLOW) { HomeWidgets.follow(applicationContext, app.services) }
        withTimeoutOrNull(ASK) { HomeWidgets.askForPlans(applicationContext, app.services) }
        HomeWidgets.redraw(applicationContext)
        WidgetWork.onNewDay(applicationContext, WidgetStore.of(applicationContext).news.value, Instant.now())
        return Result.success()
    }

    private companion object {
        val FOLLOW = 12.seconds
        val ASK = 60.seconds
    }
}

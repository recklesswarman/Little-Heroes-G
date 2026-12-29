package com.littleheroes.widget

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalContext
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.updateAll
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import com.littleheroes.core.data.Account
import com.littleheroes.core.data.HeroServices
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import java.time.Instant

/** The app's widgets on this device's Home screen. */
internal object HomeWidgets {
    /** When the widgets were last drawn, so a new day shows although no number changed. */
    val drawnAt = MutableStateFlow(Instant.now())

    private val receivers = listOf(KidWidgetReceiver::class.java, ParentWidgetReceiver::class.java)

    private fun count(context: Context, receiver: Class<*>): Int =
        AppWidgetManager.getInstance(context)?.getAppWidgetIds(ComponentName(context, receiver))?.size ?: 0

    fun any(context: Context): Boolean = receivers.any { count(context, it) > 0 }
    fun hasParentWidget(context: Context): Boolean = count(context, ParentWidgetReceiver::class.java) > 0

    suspend fun redraw(context: Context) {
        if (!any(context)) return
        drawnAt.value = Instant.now()
        KidWidget().updateAll(context)
        ParentWidget().updateAll(context)
    }

    /** Until it is cancelled, every change in the app shows on the widgets. */
    suspend fun follow(context: Context, services: HeroServices): Unit = coroutineScope {
        val store = WidgetStore.of(context)
        launch { store.news.collectLatest { redraw(context) } }
        NewsKeeper(services, store, { hasParentWidget(context) }).follow()
    }

    /**
     * The launcher lists the parent's widget only where a parent has signed in. One that is already on the Home
     * screen stays when a kid gets the phone, but shows nothing: taking the widget away would delete it.
     */
    fun offerParentWidget(context: Context, isParent: Boolean) {
        if (!isParent && hasParentWidget(context)) return
        val widget = ComponentName(context, ParentWidgetReceiver::class.java)
        val state = if (isParent) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DEFAULT
        if (context.packageManager.getComponentEnabledSetting(widget) == state) return
        context.packageManager.setComponentEnabledSetting(widget, state, PackageManager.DONT_KILL_APP)
    }
}

/** Keeps the widgets up to date while the app is open. [isParentDevice] is false while a kid has the device. */
@Composable
fun WidgetsEffect(services: HeroServices, isParentDevice: Boolean) {
    val context = LocalContext.current.applicationContext
    val account by services.account.account.collectAsStateWithLifecycle()
    LaunchedEffect(isParentDevice, account) {
        WidgetStore.of(context).change { it.copy(isParentDevice = isParentDevice) }
        val signedIn = account as? Account.Ready
        when {
            !isParentDevice -> HomeWidgets.offerParentWidget(context, isParent = false)
            signedIn != null -> HomeWidgets.offerParentWidget(context, signedIn.isParent)
        }
    }
    val life = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(services, life) {
        life.repeatOnLifecycle(Lifecycle.State.STARTED) { HomeWidgets.follow(context, services) }
    }
}

/** What Android calls when a widget is added, resized or taken away. */
internal sealed class HeroWidgetReceiver : GlanceAppWidgetReceiver() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        super.onUpdate(context, appWidgetManager, appWidgetIds)
        WidgetWork.keepGoing(context)
        refreshWidgetsSoon(context)
    }

    override fun onDeleted(context: Context, appWidgetIds: IntArray) {
        super.onDeleted(context, appWidgetIds)
        WidgetStore.of(context).change { it.copy(chosen = it.chosen - appWidgetIds.toSet()) }
    }

    override fun onDisabled(context: Context) {
        super.onDisabled(context)
        if (!HomeWidgets.hasParentWidget(context)) WidgetStore.of(context).change { it.copy(parent = null) }
        if (!HomeWidgets.any(context)) WidgetWork.stop(context)
    }
}

internal class KidWidgetReceiver : HeroWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = KidWidget()
}

internal class ParentWidgetReceiver : HeroWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = ParentWidget()
}

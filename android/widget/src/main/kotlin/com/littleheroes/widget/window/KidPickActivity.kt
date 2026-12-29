package com.littleheroes.widget.window

import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.HasHeroServices
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.widget.WidgetStore
import com.littleheroes.widget.WidgetWork

/** The Home screen opens this for a new kid's widget. It gives nothing back but "done", so any app may start it. */
class KidPickActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val widgetId = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        val answer = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
        // Until a kid is picked, going back leaves no widget behind.
        setResult(RESULT_CANCELED, answer)
        val services = (application as? HasHeroServices)?.services
        if (services == null || widgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish()
            return
        }
        val store = WidgetStore.of(this)
        // Leaves a parent's widget as it is.
        keepWidgetsFresh(services, store) { store.news.value.parent != null }
        setContent {
            LittleHeroesTheme {
                KidPickWindow(viewModel { KidPickModel(services, store, widgetId) }, ::finish, ::openApp) {
                    WidgetWork.refreshSoon(applicationContext)
                    setResult(RESULT_OK, answer)
                    finish()
                }
            }
        }
    }
}

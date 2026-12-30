package com.littleheroes.widget.window

import android.os.Bundle
import android.view.WindowManager
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.HasHeroServices
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.widget.NewsKeeper
import com.littleheroes.widget.WidgetStore
import com.littleheroes.widget.WidgetWork
import kotlinx.coroutines.launch

/** What the buttons of the parent's widget open. Only this app can start it. */
class WidgetWindowActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val services = (application as? HasHeroServices)?.services
        val ask = askFrom(intent)
        if (services == null || ask == null) {
            finish()
            return
        }
        // Rejecting shows no PIN. The other windows can.
        if (ask !is WidgetAsk.Reject) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        val store = WidgetStore.of(this)
        keepWidgetsFresh(services, store) { true }
        val app = applicationContext
        val finished = { words: String ->
            Toast.makeText(app, words, Toast.LENGTH_SHORT).show()
            finish()
        }
        setContent {
            LittleHeroesTheme {
                if (ask == WidgetAsk.Message) {
                    MessageWindow(viewModel { MessageModel(services, store) }, ::finish, ::openApp, finished)
                } else {
                    AnswerWindow(viewModel { AnswerModel(services, store, ask) { WidgetWork.refreshSoon(app) } }, ::finish, ::openApp, finished)
                }
            }
        }
    }
}

internal fun ComponentActivity.keepWidgetsFresh(services: HeroServices, store: WidgetStore, hasParentWidget: () -> Boolean) {
    lifecycleScope.launch { repeatOnLifecycle(Lifecycle.State.STARTED) { NewsKeeper(services, store, hasParentWidget).follow() } }
}

internal fun ComponentActivity.openApp() {
    packageManager.getLaunchIntentForPackage(packageName)?.let(::startActivity)
    finish()
}

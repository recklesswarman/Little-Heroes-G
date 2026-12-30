package com.littleheroes.app

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.push.PushAlert
import com.littleheroes.core.push.PushDestination
import kotlinx.coroutines.flow.MutableStateFlow

class MainActivity : ComponentActivity() {
    private lateinit var idleLock: IdleLock
    private val pushDestination = MutableStateFlow<PushDestination?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        val darkBars = SystemBarStyle.dark(Color.TRANSPARENT)
        enableEdgeToEdge(statusBarStyle = darkBars, navigationBarStyle = darkBars)
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) {
            pushDestination.value = PushDestination.fromIntent(intent)
            PushAlert.clearFromIntent(intent)
        }
        val services = (application as HeroApplication).services
        idleLock = ViewModelProvider(this, viewModelFactory { initializer { IdleLock(services.unlock) } })[IdleLock::class.java]
        val device = DeviceRoleStore(this)
        setContent {
            val destination by pushDestination.collectAsStateWithLifecycle()
            LittleHeroesTheme {
                HeroApp(services, device, idleLock, destination) { pushDestination.value = null }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        PushDestination.fromIntent(intent)?.let { pushDestination.value = it }
        PushAlert.clearFromIntent(intent)
    }

    override fun onStart() {
        super.onStart()
        idleLock.cameBack()
    }

    override fun onStop() {
        super.onStop()
        if (!isChangingConfigurations) idleLock.left()
    }

    override fun onUserInteraction() {
        super.onUserInteraction()
        idleLock.touched()
    }
}

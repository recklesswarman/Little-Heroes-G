package com.littleheroes.app

import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.littleheroes.core.design.LittleHeroesTheme

class MainActivity : ComponentActivity() {
    private var idleLock: IdleLock? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        val darkBars = SystemBarStyle.dark(Color.TRANSPARENT)
        enableEdgeToEdge(statusBarStyle = darkBars, navigationBarStyle = darkBars)
        super.onCreate(savedInstanceState)
        val services = (application as HeroApplication).services
        val lock = services?.let {
            ViewModelProvider(this, viewModelFactory { initializer { IdleLock(it.unlock) } })[IdleLock::class.java]
        }
        idleLock = lock
        val device = DeviceRoleStore(this)
        setContent {
            LittleHeroesTheme { HeroApp(services, device, lock) }
        }
    }

    override fun onStart() {
        super.onStart()
        idleLock?.lockIfIdle()
    }

    override fun onUserInteraction() {
        super.onUserInteraction()
        idleLock?.touched()
    }
}

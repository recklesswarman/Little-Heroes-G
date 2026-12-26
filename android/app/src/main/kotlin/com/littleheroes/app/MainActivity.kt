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
    private lateinit var idleLock: IdleLock

    override fun onCreate(savedInstanceState: Bundle?) {
        val darkBars = SystemBarStyle.dark(Color.TRANSPARENT)
        enableEdgeToEdge(statusBarStyle = darkBars, navigationBarStyle = darkBars)
        super.onCreate(savedInstanceState)
        val services = (application as HeroApplication).services
        idleLock = ViewModelProvider(this, viewModelFactory { initializer { IdleLock(services.unlock) } })[IdleLock::class.java]
        val device = DeviceRoleStore(this)
        setContent {
            LittleHeroesTheme { HeroApp(services, device, idleLock) }
        }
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

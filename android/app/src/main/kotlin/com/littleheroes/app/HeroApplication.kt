package com.littleheroes.app

import android.app.Application
import android.content.Context
import com.littleheroes.core.data.HeroServices

/** Holds the one [HeroServices] of the app. Tests replace it with a made-up family. */
open class HeroApplication : Application() {
    open val services: HeroServices? by lazy { createHeroServices(this) }
}

/** The one place to connect the real services. While null, the app says that signing in isn't ready. */
@Suppress("UNUSED_PARAMETER", "UnusedParameter")
private fun createHeroServices(context: Context): HeroServices? = null

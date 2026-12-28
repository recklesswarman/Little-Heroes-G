package com.littleheroes.app

import android.app.Application
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.createHeroServices
import com.littleheroes.core.push.PushChannels

/** Holds the one [HeroServices] of the app. Tests replace it with a made-up family. */
open class HeroApplication : Application() {
    open val services: HeroServices by lazy { createHeroServices(this) }

    override fun onCreate() {
        super.onCreate()
        PushChannels.ensure(this)
    }
}

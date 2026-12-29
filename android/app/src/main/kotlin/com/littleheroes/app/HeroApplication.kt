package com.littleheroes.app

import android.app.Application
import com.littleheroes.core.data.HasHeroServices
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.createHeroServices
import com.littleheroes.core.push.HearsAlerts
import com.littleheroes.core.push.PushChannels
import com.littleheroes.widget.refreshWidgetsSoon

/** Holds the one [HeroServices] of the app. Tests replace it with a made-up family. */
open class HeroApplication : Application(), HasHeroServices, HearsAlerts {
    override val services: HeroServices by lazy { createHeroServices(this) }

    override fun onCreate() {
        super.onCreate()
        PushChannels.ensure(this)
    }

    override fun alertCame() = refreshWidgetsSoon(this)
}

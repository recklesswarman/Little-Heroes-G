package com.littleheroes.app

import android.app.Application
import com.littleheroes.core.data.HasHeroServices
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.createHeroServices

/** Holds the one [HeroServices] of the app. Tests replace it with a made-up family. */
open class HeroApplication : Application(), HasHeroServices {
    override val services: HeroServices by lazy { createHeroServices(this) }
}

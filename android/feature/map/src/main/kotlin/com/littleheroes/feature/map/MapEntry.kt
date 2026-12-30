package com.littleheroes.feature.map

import com.littleheroes.core.kid.KidEntry

/** The island with today's stops. */
val mapEntry = KidEntry(ready = true) { scope, _ -> MapScreen(scope) }

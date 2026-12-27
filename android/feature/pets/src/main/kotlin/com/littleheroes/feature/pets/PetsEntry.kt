package com.littleheroes.feature.pets

import androidx.compose.ui.res.stringResource
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.kid.KidEntry
import com.littleheroes.core.kid.KidPage

/** The pet sanctuary. The detail "dress" or "trips" opens that part. */
val petsEntry = KidEntry(ready = true) { scope, detail ->
    val voice = LocalReadAloud.current
    KidPage(scope, stringResource(R.string.pets_title)) {
        PetsScreen(scope.services, scope.kid.id, voice::speak, opensAt = detail)
    }
}

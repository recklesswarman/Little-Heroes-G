package com.littleheroes.feature.shop

import androidx.compose.ui.res.stringResource
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.kid.KidEntry
import com.littleheroes.core.kid.KidPage

/** The kids' shop. */
val shopEntry = KidEntry(ready = true) { scope, _ ->
    val voice = LocalReadAloud.current
    KidPage(scope, stringResource(R.string.shop_title)) {
        ShopScreen(scope.services, scope.kid.id, voice::speak)
    }
}

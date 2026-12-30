package com.littleheroes.feature.profile

import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidEntry
import com.littleheroes.core.kid.KidPlace

private const val PHOTO = "photo"
private const val DESIGN = "design"
private const val READY = "ready"

internal val photoPlace = KidPlace(KidArea.Profile, PHOTO)
internal val designPlace = KidPlace(KidArea.Profile, DESIGN)
internal val readyPlace = KidPlace(KidArea.Profile, READY)

/** The kid's own page, who is playing, and the kid's picture. */
val profileEntry = KidEntry(ready = true) { scope, detail ->
    when (detail) {
        PHOTO -> PhotoPage(scope)
        DESIGN -> DesignPage(scope)
        READY -> ReadyPage(scope)
        else -> ProfileScreen(scope)
    }
}

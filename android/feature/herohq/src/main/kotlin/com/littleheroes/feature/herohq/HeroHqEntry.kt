package com.littleheroes.feature.herohq

import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidEntry
import com.littleheroes.core.kid.KidPlace

/** The Hero HQ room. It opens a battle with the villain's ID as the detail. */
val heroHqEntry = KidEntry(ready = true) { scope, _ ->
    val voice = LocalReadAloud.current
    val go = { exit: HqExit ->
        when (exit) {
            HqExit.Quests -> scope.nav.open(KidArea.Quests)
            HqExit.DressUp -> scope.nav.open(KidPlace(KidArea.Pets, "dress"))
            HqExit.PetTrips -> scope.nav.open(KidPlace(KidArea.Pets, "trips"))
            is HqExit.Battle -> scope.nav.open(KidPlace(KidArea.Brushing, exit.villainId))
        }
    }
    HqScreen(scope.services, scope.kid.id, voice::speak, go, if (isPhoneWindow()) Modifier.padding(horizontal = 16.dp, vertical = 10.dp) else Modifier.padding(24.dp), canBattle = scope.nav.isReady(KidArea.Brushing))
}

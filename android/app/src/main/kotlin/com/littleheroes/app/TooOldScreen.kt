package com.littleheroes.app

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.littleheroes.core.design.KidEmpty
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.design.MainButton
import com.littleheroes.feature.updates.AppUpdatesPage
import kotlinx.coroutines.launch

/**
 * In place of the whole app, once this version no longer works with the family's data. A grown-up can update from
 * here: the update page asks for the parent's PIN itself, so the app must still show the unlock screen.
 */
@Composable
internal fun TooOldScreen(services: HeroServices) {
    var updating by rememberSaveable { mutableStateOf(false) }
    if (updating) {
        BackHandler { updating = false }
        AppUpdatesPage(services, onBack = { updating = false }, Modifier.safeDrawingPadding())
        return
    }
    val scope = rememberCoroutineScope()
    var checking by remember { mutableStateOf(false) }
    Column(
        Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        KidEmpty(stringResource(R.string.too_old), stringResource(R.string.too_old_detail))
        MainButton(stringResource(R.string.too_old_update), { updating = true }, Modifier.widthIn(max = 320.dp))
        TextButton(
            {
                checking = true
                scope.launch {
                    services.switches.refresh()
                    checking = false
                }
            },
            Modifier.heightIn(min = 48.dp),
            enabled = !checking,
        ) { Text(stringResource(R.string.too_old_check)) }
    }
}

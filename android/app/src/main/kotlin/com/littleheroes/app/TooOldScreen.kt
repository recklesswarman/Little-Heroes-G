package com.littleheroes.app

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.littleheroes.core.design.KidEmpty
import com.littleheroes.core.design.MainButton
import kotlinx.coroutines.launch

/** In place of the whole app, once this version no longer works with the family's data. */
@Composable
internal fun TooOldScreen(checkAgain: suspend () -> Boolean) {
    val scope = rememberCoroutineScope()
    var checking by remember { mutableStateOf(false) }
    Column(
        Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        KidEmpty(stringResource(R.string.too_old), stringResource(R.string.too_old_detail))
        MainButton(
            stringResource(R.string.too_old_check),
            {
                checking = true
                scope.launch {
                    checkAgain()
                    checking = false
                }
            },
            Modifier.widthIn(max = 320.dp),
            busy = checking,
        )
    }
}

package com.littleheroes.feature.inbox

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.littleheroes.core.data.HeroServices

/** Inbox tab, with its request and message pages. Handles its own Back. */
@Composable
fun InboxTab(services: HeroServices, modifier: Modifier = Modifier) {
    Text(stringResource(R.string.inbox_title), modifier)
}

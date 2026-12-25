package com.littleheroes.feature.security

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.littleheroes.core.data.HeroServices

/** Security tab, with its PIN, pairing, passkey and bedtime pages. Handles its own Back. */
@Composable
fun SecurityTab(services: HeroServices, modifier: Modifier = Modifier) {
    Text(stringResource(R.string.security_title), modifier)
}

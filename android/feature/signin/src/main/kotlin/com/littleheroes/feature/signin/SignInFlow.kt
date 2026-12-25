package com.littleheroes.feature.signin

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.littleheroes.core.data.HeroServices

/** Sign-in and household link. The app shows it until the account is ready. */
@Composable
fun SignInFlow(services: HeroServices, modifier: Modifier = Modifier) {
    Text(stringResource(R.string.signin_title), modifier)
}

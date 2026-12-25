package com.littleheroes.feature.rewards

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.littleheroes.core.data.HeroServices

/** Rewards tab: real-life rewards and the digital shop. Handles its own Back. */
@Composable
fun RewardsTab(services: HeroServices, modifier: Modifier = Modifier) {
    Text(stringResource(R.string.rewards_title), modifier)
}

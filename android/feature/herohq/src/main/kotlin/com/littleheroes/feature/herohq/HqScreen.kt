package com.littleheroes.feature.herohq

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.design.SideButton
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.design.readAloud
import com.littleheroes.core.pictures.Money
import com.littleheroes.core.pictures.Price
import com.littleheroes.core.pictures.kidTitle

/** Pages outside Hero HQ that it leads to. */
sealed interface HqExit {
    /** Back, and also where a kid earns coins. */
    data object Quests : HqExit
    data object DressUp : HqExit
    data object PetTrips : HqExit
    data class Battle(val villainId: String) : HqExit
}

/**
 * A kid's own room, with its trophy room and battle gear. [speak] reads text aloud.
 * Without [canBattle], the villains can only be looked at.
 */
@Composable
fun HqScreen(
    services: HeroServices, heroId: String, speak: (String) -> Unit, go: (HqExit) -> Unit, modifier: Modifier = Modifier, canBattle: Boolean = true,
) {
    val model = viewModel<HqViewModel>(key = "hq $heroId", factory = HqViewModel.factory(heroId, services.kidHq, services.kidShop))
    val state by model.state.collectAsStateWithLifecycle()
    when (val now = state) {
        HqUiState.Loading -> Box(modifier.fillMaxSize(), Alignment.Center) {
            val words = stringResource(R.string.hq_loading)
            CircularProgressIndicator(Modifier.semantics { contentDescription = words })
        }
        HqUiState.CantOpen -> Column(modifier.fillMaxSize(), Arrangement.Center, Alignment.CenterHorizontally) {
            Text(stringResource(R.string.hq_cant_open), Modifier.padding(16.dp), style = kidTitle(22.sp))
            SideButton(stringResource(R.string.hq_try_again), model::tryAgain)
        }
        is HqUiState.Open -> OpenHq(now, model, speak, go, canBattle, modifier)
    }
}

@Composable
private fun OpenHq(
    state: HqUiState.Open, model: HqViewModel, speak: (String) -> Unit, go: (HqExit) -> Unit, canBattle: Boolean, modifier: Modifier,
) {
    val page = state.choices.page
    BackHandler(page != HqPage.Home) { model.open(HqPage.Home) }
    BoxWithConstraints(modifier.fillMaxSize()) {
        val width = maxWidth
        val isWide = width > maxHeight && width >= 720.dp
        Column(verticalArrangement = Arrangement.spacedBy(if (isPhoneWindow()) 10.dp else 16.dp)) {
            Header(state, model, go, width)
            // A window has its own place for this.
            if (state.trophy == null && state.wantedFurniture == null && state.wantedWeapon == null) Note(state)
            when (page) {
                HqPage.Home -> HomePage(state, model, go, isWide)
                HqPage.Decorate -> DecoratePage(state, model, isWide)
                HqPage.Trophies -> TrophyPage(state, model, go, canBattle)
                HqPage.Gear -> GearPage(state, model, speak)
            }
        }
    }
    GetWindow(state, model, go)
    TrophyWindow(state, model, speak)
}

@Composable
private fun Header(state: HqUiState.Open, model: HqViewModel, go: (HqExit) -> Unit, width: Dp) {
    val colors = MaterialTheme.colorScheme
    val isHome = state.choices.page == HqPage.Home
    val isPhone = isPhoneWindow()
    val button = Modifier.size(if (isPhone) 48.dp else 56.dp)
    val title = @Composable { at: Modifier ->
        RoundButton(R.drawable.hq_back, stringResource(if (isHome) R.string.hq_back_quests else R.string.hq_back_hq), button) {
            if (isHome) go(HqExit.Quests) else model.open(HqPage.Home)
        }
        Text(
            stringResource(
                when (state.choices.page) {
                    HqPage.Home -> R.string.hq_title
                    HqPage.Decorate -> R.string.hq_decorate_title
                    HqPage.Trophies -> R.string.hq_trophy_room
                    HqPage.Gear -> R.string.hq_battle_gear
                },
            ),
            at.semantics { heading() }, style = kidTitle(if (isPhone) 24.sp else 28.sp),
        )
    }
    val actions = @Composable {
        if (isHome) {
            val isNight = state.hq.isNight
            val words = stringResource(if (isNight) R.string.hq_day_lights else R.string.hq_night_lights)
            val icon = if (isNight) R.drawable.hq_sun else R.drawable.hq_moon
            if (width >= 900.dp) Pill(words, icon, colors.surfaceContainerHighest, colors.onSurface) { model.setNight(!isNight) }
            else RoundButton(icon, words, button) { model.setNight(!isNight) }
            val decorate = stringResource(R.string.hq_decorate)
            if (width >= 600.dp || isPhone) Pill(decorate, R.drawable.hq_palette, colors.primary, colors.onPrimary) { model.open(HqPage.Decorate) }
            else RoundButton(R.drawable.hq_palette, decorate) { model.open(HqPage.Decorate) }
        }
        Surface(shape = RoundedCornerShape(26.dp), color = colors.surfaceContainer) {
            Box(Modifier.heightIn(min = 52.dp).padding(horizontal = 16.dp), Alignment.Center) { Price(state.hq.coins, Money.Coins, if (isPhone) 19.sp else 21.sp) }
        }
    }
    val row = @Composable { content: @Composable RowScope.() -> Unit ->
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically, content)
    }
    // An upright phone has no room for all of it in one row, except on the pages with nothing but the coins.
    if (isPhone && width < 560.dp && isHome) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            row { title(Modifier.weight(1f)) }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) { actions() }
        }
    } else {
        row { title(Modifier.weight(1f)); actions() }
    }
}

@Composable
internal fun RoundButton(icon: Int, words: String, modifier: Modifier = Modifier, color: Color = MaterialTheme.colorScheme.surfaceContainerHighest, onClick: () -> Unit) {
    Surface(onClick, modifier.size(56.dp).semantics { contentDescription = words }, shape = CircleShape, color = color, contentColor = MaterialTheme.colorScheme.onSurface) {
        Box(contentAlignment = Alignment.Center) { Icon(painterResource(icon), null, Modifier.size(26.dp)) }
    }
}

@Composable
internal fun Pill(words: String, icon: Int?, color: Color, ink: Color, modifier: Modifier = Modifier, spoken: String? = null, side: Dp = 18.dp, onClick: () -> Unit) {
    Surface(
        onClick, if (spoken == null) modifier else modifier.semantics { contentDescription = spoken },
        shape = RoundedCornerShape(26.dp), color = color, contentColor = ink,
    ) {
        Row(Modifier.heightIn(min = 52.dp).padding(horizontal = side), Arrangement.spacedBy(9.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
            if (icon != null) Icon(painterResource(icon), null, Modifier.size(22.dp))
            Text(words, style = kidTitle(17.sp))
        }
    }
}

@Composable
internal fun Note(state: HqUiState.Open) {
    val words = when (state.choices.note ?: return) {
        HqNote.NoConnection -> stringResource(R.string.hq_no_connection)
        HqNote.Problem -> stringResource(R.string.hq_problem)
        HqNote.ProblemCoins -> stringResource(R.string.hq_problem_coins)
    }
    Text(words, Modifier.readAloud(words), color = MaterialTheme.colorScheme.secondary, style = kidTitle(18.sp))
}

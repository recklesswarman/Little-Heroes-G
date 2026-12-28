package com.littleheroes.feature.pets

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.design.SideButton
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.pictures.KidTab
import com.littleheroes.core.pictures.KidTabs
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.core.pictures.softEnd
import java.time.Instant
import com.littleheroes.core.pictures.R as Parts

/**
 * The pets page: caring for a pet, dressing it, trips, moves with a dinosaur coach, and every pet.
 * The frame around it shows the kid, the points and the coins. [speak] reads text aloud.
 * [startMoves] opens the exercises, one or all eight (a null move) for that many seconds each.
 * [opensAt] is the part to show first: "dress", "trips" or "moves". Otherwise it is the pet's care.
 */
@Composable
fun PetsScreen(
    services: HeroServices,
    heroId: String,
    speak: (String) -> Unit,
    startMoves: (moveId: String?, seconds: Int) -> Unit,
    modifier: Modifier = Modifier,
    opensAt: String? = null,
    clock: () -> Instant = Instant::now,
) {
    val startTab = when (opensAt) {
        "dress" -> PetsTab.Dress
        "trips" -> PetsTab.Trips
        "moves" -> PetsTab.Moves
        else -> PetsTab.Care
    }
    val model = viewModel<PetsViewModel>(key = "pets $heroId", factory = PetsViewModel.factory(heroId, services.kidPets, clock, startTab))
    val state by model.state.collectAsStateWithLifecycle()
    when (val now = state) {
        PetsUiState.Loading -> Box(modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            val words = stringResource(R.string.pets_loading)
            CircularProgressIndicator(Modifier.semantics { contentDescription = words })
        }
        PetsUiState.CantOpen -> Column(modifier.fillMaxSize(), Arrangement.Center, Alignment.CenterHorizontally) {
            Text(stringResource(R.string.pets_cant_open), Modifier.padding(16.dp), style = kidTitle(22.sp))
            SideButton(stringResource(R.string.pets_try_again), model::tryAgain)
        }
        is PetsUiState.Open -> OpenPets(now, model, speak, startMoves, modifier)
    }
}

@Composable
private fun OpenPets(
    state: PetsUiState.Open, model: PetsViewModel, speak: (String) -> Unit, startMoves: (String?, Int) -> Unit, modifier: Modifier,
) {
    BoxWithConstraints(modifier.fillMaxSize()) {
        val isWide = maxWidth > maxHeight && maxWidth >= 720.dp
        val panel = @Composable { at: Modifier ->
            val detail = detailOf(state, model, startMoves)
            if (detail != null) Panel(detail, state, speak, isWide, at)
        }
        if (isPhoneWindow()) {
            PhonePets(state, model) { at -> detailOf(state, model, startMoves)?.let { PhonePanel(it, state, speak, at) } }
        } else if (isWide) {
            Row(horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                Main(state, model, Modifier.weight(1f).fillMaxHeight())
                panel(Modifier.width(330.dp).fillMaxHeight())
            }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Main(state, model, Modifier.weight(1.9f).fillMaxWidth())
                panel(Modifier.weight(1f).fillMaxWidth())
            }
        }
    }
}

/** One page that scrolls up and down: the tabs, what there is to pick, and then the picked thing. */
@Composable
private fun PhonePets(state: PetsUiState.Open, model: PetsViewModel, panel: @Composable (Modifier) -> Unit) {
    val card = remember { BringIntoViewRequester() }
    val choices = state.choices
    val picked = listOf(choices.snackId, choices.toyId, choices.gearIds, choices.landId, choices.tripId, choices.minutes, choices.moveId, choices.friendId)
    var seen by remember { mutableStateOf(picked) }
    LaunchedEffect(picked) {
        // What is picked by itself, when a tab opens, leaves the page at its top.
        if (picked != seen) card.bringIntoView()
        seen = picked
    }
    key(choices.tab) {
        val scroll = rememberScrollState()
        val moods = remember { choices.moodCount }
        LaunchedEffect(choices.moodCount) {
            // The pet that eats or plays is at the top.
            if (choices.moodCount != moods) scroll.animateScrollTo(0)
        }
        Column(Modifier.fillMaxSize().softEnd(scroll).verticalScroll(scroll), Arrangement.spacedBy(12.dp)) {
            Tabs(state, model)
            Tab(state, model)
            panel(Modifier.fillMaxWidth().bringIntoViewRequester(card))
        }
    }
}

@Composable
private fun Main(state: PetsUiState.Open, model: PetsViewModel, modifier: Modifier) {
    Column(modifier, Arrangement.spacedBy(14.dp)) {
        Tabs(state, model)
        Tab(state, model)
    }
}

@Composable
private fun Tabs(state: PetsUiState.Open, model: PetsViewModel) = KidTabs(
    listOf(
        KidTab(PetsTab.Care, stringResource(R.string.pets_tab_care), R.drawable.pets_heart),
        KidTab(PetsTab.Dress, stringResource(R.string.pets_tab_dress), R.drawable.pets_shirt),
        KidTab(PetsTab.Trips, stringResource(R.string.pets_tab_trips), R.drawable.pets_trip),
        KidTab(PetsTab.Moves, stringResource(R.string.pets_tab_moves), R.drawable.pets_run),
        KidTab(PetsTab.All, stringResource(R.string.pets_tab_all), R.drawable.pets_paw),
    ),
    state.choices.tab, model::show,
)

@Composable
private fun Tab(state: PetsUiState.Open, model: PetsViewModel) = when (state.choices.tab) {
    PetsTab.Care -> CareTab(state, model)
    PetsTab.Dress -> DressTab(state, model)
    PetsTab.Trips -> TripsTab(state, model)
    PetsTab.Moves -> MovesTab(state, model)
    PetsTab.All -> AllTab(state, model)
}

/** Something to pick, with a green edge while it is picked. */
@Composable
internal fun PickCard(
    isOn: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, spoken: String? = null, content: @Composable ColumnScope.() -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Surface(
        selected = isOn,
        onClick = onClick,
        modifier = if (spoken == null) modifier else modifier.semantics { contentDescription = spoken },
        shape = RoundedCornerShape(24.dp),
        color = colors.surfaceContainer,
        contentColor = colors.onSurface,
        border = BorderStroke(3.dp, if (isOn) colors.primary else Color.Transparent),
    ) { Column(content = content) }
}

/** "✓ Yours", or any short line with or without a sign. */
@Composable
internal fun Line(words: String, color: Color, icon: Int? = null) {
    Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
        if (icon != null) Icon(painterResource(icon), null, Modifier.size(18.dp), tint = color)
        Text(words, color = color, style = kidTitle(16.sp))
    }
}

internal val checkSign = Parts.drawable.kid_check

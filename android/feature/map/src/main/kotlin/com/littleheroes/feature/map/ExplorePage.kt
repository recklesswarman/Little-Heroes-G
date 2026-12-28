package com.littleheroes.feature.map

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.Island
import com.littleheroes.core.data.IslandPlace
import com.littleheroes.core.data.IslandToy
import com.littleheroes.core.data.PlaceKind
import com.littleheroes.core.data.Recorded
import com.littleheroes.core.data.Season
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.KidSound
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.LocalKidSounds
import com.littleheroes.core.design.rememberReducedMotion
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.pictures.KidBar
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.KidColors
import com.littleheroes.core.pictures.Money
import com.littleheroes.core.pictures.Price
import com.littleheroes.core.pictures.WebPicture
import com.littleheroes.core.pictures.kidTitle
import kotlinx.coroutines.launch
import kotlin.math.sin

private object Look {
    val hidden = Color(0xFFFFB961)
    val found = Color(0xFF54E98A)
    val toy = Color(0xFFA3D3FF)
    val face = Color(0xFF1C2F40)
    val question = Color(0xFFFFDBA8)
    val shade = Color(0xFF1A2430)
}

/** Boards 22 and 23: secrets to find, what a parent put on the island, and toys. */
@Composable
internal fun ExplorePage(scope: KidScope, tabs: @Composable () -> Unit) {
    val model = viewModel { ExploreViewModel(scope.services.kid.island) }
    val island by model.island.collectAsStateWithLifecycle(null)
    var isNight by rememberSaveable { mutableStateOf(false) }
    val sounds = rememberIslandSounds(isNight)
    val places = island?.places.orEmpty()
    val spots = remember(places.map { it.pick }) { spotsFor(places).mapKeys { it.key.pick } }
    val shown = places.filter { it.pick in spots }
    val secrets = shown.filter { it.kind == PlaceKind.Secret }
    // A secret of another season goes away with it.
    val picked = model.picked.takeIf { it is Pick.Toy || it in spots } ?: (secrets.find { !it.isFound } ?: shown.firstOrNull())?.pick
    MapPage(
        scope,
        subtitle = if (island == null) null else pluralStringResource(R.plurals.map_found, secrets.size, secrets.count { it.isFound }, secrets.size),
        isLoading = island == null,
        top = {
            FlowRow(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Arrangement.spacedBy(10.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                tabs()
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    island?.season?.let { SeasonPill(it) { model.changeSeason(it.next) } }
                    IconPill(stringResource(if (isNight) R.string.map_stop_song else R.string.map_lullaby), R.drawable.map_song) { isNight = !isNight }
                }
            }
        },
        island = { modifier ->
            val at = when (picked) {
                is Pick.Toy -> toySpots[picked.toy]
                is Pick.Place -> spots[picked]
                null -> null
            }
            Island(at, modifier, isNight) { scale ->
                QuietTrail(if (isNight) 0.3f else 0.55f)
                island?.let { Weather(it.season) }
                for (toy in IslandToy.entries) {
                    val pick = Pick.Toy(toy)
                    PlaceButton(toySpots.getValue(toy), scale, toy.picture, stringResource(toy.words.name), Look.toy, isRound = false, pick == picked) { model.pick(pick) }
                }
                for (place in shown) {
                    val isHidden = place.isHidden
                    PlaceButton(
                        spots.getValue(place.pick), scale, place.picture.takeIf { !isHidden },
                        if (isHidden) stringResource(R.string.map_hidden) else place.name,
                        if (place.isFound) Look.found else Look.hidden, isRound = place.kind == PlaceKind.Secret, place.pick == picked,
                    ) { model.pick(place.pick) }
                }
            }
        },
        panel = when (picked) {
            is Pick.Toy -> island?.let { toyParts(picked.toy, it, model, sounds) }
            is Pick.Place -> shown.find { it.pick == picked }?.let { placeParts(it, island!!, model) }
            null -> null
        },
    )
}

private val IslandPlace.isHidden get() = kind == PlaceKind.Secret && !isFound

@Composable
private fun SeasonPill(season: Season, onNext: () -> Unit) {
    val spoken = stringResource(R.string.map_season_is, stringResource(season.words))
    val next = stringResource(R.string.map_next_season, stringResource(season.next.words))
    IconPill(stringResource(season.words), R.drawable.map_season, Modifier.semantics { contentDescription = spoken; onClick(next) { onNext(); true } }, onNext)
}

@Composable
private fun IconPill(text: String, icon: Int, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Surface(onClick, modifier, shape = CircleShape, color = MaterialTheme.colorScheme.surfaceContainer, contentColor = MaterialTheme.colorScheme.onSurface) {
        Row(Modifier.heightIn(min = 48.dp).padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            Icon(painterResource(icon), null, Modifier.size(20.dp))
            Text(text, style = kidTitle(16.sp))
        }
    }
}

/** Without a [picture] it is a question mark. */
@Composable
private fun PlaceButton(spot: Offset, scale: Float, picture: String?, words: String, edge: Color, isRound: Boolean, isPicked: Boolean, onPick: () -> Unit) {
    val shape = if (isRound) CircleShape else RoundedCornerShape(18.dp)
    Box(
        Modifier.at(spot, scale, PLACE, PLACE).size(PLACE, PLACE + 4.dp).background(Look.shade, shape).padding(bottom = 4.dp)
            .clip(shape).background(Look.face).border(4.dp, if (isPicked) Color.White else edge, shape)
            .selectable(isPicked, role = Role.Button, onClick = onPick).semantics { contentDescription = words },
        contentAlignment = Alignment.Center,
    ) {
        if (picture == null) Text("?", Modifier.clearAndSetSemantics {}, color = Look.question, style = kidTitle(26.sp))
        else WebPicture(picture, null, Modifier.padding(4.dp).size(48.dp).clip(shape), ContentScale.Crop)
    }
}

/** Petals, sunbeams, leaves or snow. It stands still when the tablet shows no animations. */
@Composable
private fun BoxScope.Weather(season: Season) {
    val color = when (season) {
        Season.Spring -> Color(0xFFFFD3DC)
        Season.Summer -> Color(0xFFFFE59A)
        Season.Autumn -> Color(0xFFFF9B4A)
        Season.Winter -> Color.White
    }
    val isLeaf = season == Season.Spring || season == Season.Autumn
    val leaf = remember { Path().apply { addRoundRect(RoundRect(0f, 0f, 1f, 1f, HALF, CornerRadius.Zero, HALF, CornerRadius.Zero)) } }
    val fall = if (rememberReducedMotion()) null else {
        rememberInfiniteTransition(label = "weather").animateFloat(0f, 1f, infiniteRepeatable(tween(FALL_MS, easing = LinearEasing)), label = "fall")
    }
    Canvas(Modifier.matchParentSize()) {
        scale(size.width / ISLAND_WIDTH, size.height / ISLAND_HEIGHT, Offset.Zero) {
            val time = fall?.value ?: 0f
            for (i in 0 until 26) {
                val wide = 5f + (i * 7) % 5 + if (season == Season.Autumn) 5 else 0
                // Whole rounds, so that nothing jumps when it starts again.
                val y = ((i * 89) % 600 + time * ISLAND_HEIGHT * (1 + i % 3)) % ISLAND_HEIGHT
                val x = (i * 137) % 760 + 10 * sin(2 * Math.PI.toFloat() * (time * 4 + i / 26f))
                if (isLeaf) translate(x, y) { scale(wide, wide, Offset.Zero) { drawPath(leaf, color) } }
                else drawCircle(color, wide / 2, Offset(x + wide / 2, y + wide / 2))
            }
        }
    }
}

@Composable
private fun PanelPicture(url: String?, modifier: Modifier) =
    Box(modifier.clip(RoundedCornerShape(22.dp)).background(KidColors.pictureBack), Alignment.Center) {
        if (url == null) Text("?", Modifier.clearAndSetSemantics {}, color = Look.question, style = kidTitle(90.sp))
        else WebPicture(url, null, Modifier.fillMaxSize(), ContentScale.Crop)
    }

private fun placeParts(place: IslandPlace, island: Island, model: ExploreViewModel) = PanelParts(
    { PanelPicture(place.picture.takeIf { !place.isHidden }, it) },
    { PlaceWords(place, island, model) },
    { PlaceActions(place, island, model) },
)

@Composable
private fun PlaceWords(place: IslandPlace, island: Island, model: ExploreViewModel) {
    val name = if (place.isHidden) stringResource(R.string.map_hidden_name) else place.name
    val isChest = place.kind == PlaceKind.Chest
    val text = if (place.isFound) place.found.ifEmpty { if (isChest) stringResource(R.string.map_chest_open) else place.clue } else place.clue
    val left = place.daysNeeded - island.days
    val days = when {
        !isChest || place.isFound -> null
        left > 0 -> pluralStringResource(R.plurals.map_chest_wait, left, left)
        else -> pluralStringResource(R.plurals.map_chest_ready, place.daysNeeded, place.daysNeeded, island.days)
    }
    PanelTitle(
        stringResource(
            when {
                place.kind != PlaceKind.Secret -> R.string.map_from_parent
                place.isFound -> R.string.map_secret_found
                else -> R.string.map_clue
            },
        ),
        name, listOfNotNull(name, text, days).filter { it.isNotEmpty() }.joinToString(". "),
        if (place.isHidden) stringResource(R.string.map_hear_clue) else stringResource(R.string.map_hear, place.name),
    )
    if (!place.isFound) {
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            if (place.coins > 0) Price(place.coins, Money.Coins, 22.sp)
            if (place.sparks > 0) Price(place.sparks, Money.Sparks, 22.sp)
        }
    }
    if (text.isNotEmpty()) PanelText(text)
    if (days != null) PanelText(days)
    if (left > 0 && days != null) KidBar(island.days.toFloat() / place.daysNeeded, MaterialTheme.colorScheme.secondary, 16.dp)
    val paid = model.results[place.pick] as? Recorded.Saved
    if (paid?.alreadyPaid == false && place.goldPoints > 0) {
        PanelNews(pluralStringResource(R.plurals.map_points_wait, place.goldPoints.toInt(), place.goldPoints.toInt()))
    }
    if (model.failed == place.pick) PanelNews(stringResource(R.string.map_failed))
}

@Composable
private fun PlaceActions(place: IslandPlace, island: Island, model: ExploreViewModel) {
    val result = model.results[place.pick]
    val coins = (result as? Recorded.Saved)?.coins?.toInt() ?: 0
    when {
        place.isFound && result == Recorded.Waiting -> Note(stringResource(R.string.map_got_later), KidIcons.Message)
        place.isFound && coins > 0 -> Note(pluralStringResource(R.plurals.map_got_coins, coins, coins), KidIcons.Check)
        place.isFound -> Note(stringResource(if (place.kind == PlaceKind.Chest) R.string.map_got_open else R.string.map_got), KidIcons.Check)
        // The bar above says how far it is.
        place.daysNeeded > island.days -> Unit
        else -> KidButton(
            stringResource(
                when (place.kind) {
                    PlaceKind.Secret -> R.string.map_look_closer
                    PlaceKind.Chest -> R.string.map_open_it
                    PlaceKind.Landmark -> R.string.map_look_inside
                },
            ),
            { model.find(place) }, busy = model.finding == place.pick,
        )
    }
}

private fun toyParts(toy: IslandToy, island: Island, model: ExploreViewModel, sounds: IslandSounds): PanelParts {
    val words = toy.words
    val count = island.toys[toy] ?: 0
    return PanelParts(
        { PanelPicture(toy.picture, it.wiggle(count)) },
        {
            val name = stringResource(words.name)
            val text = stringResource(words.text)
            PanelTitle(stringResource(R.string.map_play_here), name, "$name. $text", stringResource(R.string.map_hear, name))
            PanelNews(pluralStringResource(words.count, count.toInt(), count.toInt()))
            PanelText(text)
        },
        {
            val kidSounds = LocalKidSounds.current
            val scope = rememberCoroutineScope()
            KidButton(
                stringResource(words.act),
                {
                    model.play(toy)
                    if (toy != IslandToy.Chimes) kidSounds.play(if (toy == IslandToy.Tree) KidSound.Jump else KidSound.Place)
                    else if (!kidSounds.muted) scope.launch { sounds.crystal() }
                },
            )
        },
    )
}

/** Shakes a little each time [count] goes up. */
@Composable
private fun Modifier.wiggle(count: Long): Modifier {
    val turn = remember { Animatable(0f) }
    val isStill = rememberReducedMotion()
    val first = remember { count }
    LaunchedEffect(count) {
        if (count == first || isStill) return@LaunchedEffect
        for (degrees in listOf(3f, -3f, 2f, 0f)) turn.animateTo(degrees, tween(70))
    }
    return graphicsLayer { rotationZ = turn.value }
}

private class ToyWords(val name: Int, val text: Int, val act: Int, val count: Int)

private val IslandToy.words get() = when (this) {
    IslandToy.Tree -> ToyWords(R.string.map_tree, R.string.map_tree_text, R.string.map_tree_do, R.plurals.map_tree_count)
    IslandToy.Falls -> ToyWords(R.string.map_falls, R.string.map_falls_text, R.string.map_falls_do, R.plurals.map_falls_count)
    IslandToy.Chimes -> ToyWords(R.string.map_chimes, R.string.map_chimes_text, R.string.map_chimes_do, R.plurals.map_chimes_count)
}

private val Season.words get() = when (this) {
    Season.Spring -> R.string.map_spring
    Season.Summer -> R.string.map_summer
    Season.Autumn -> R.string.map_autumn
    Season.Winter -> R.string.map_winter
}

private val PLACE = 56.dp
private val HALF = CornerRadius(0.5f)
private const val FALL_MS = 40_000

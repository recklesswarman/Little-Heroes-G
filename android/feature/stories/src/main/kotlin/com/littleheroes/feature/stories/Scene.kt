package com.littleheroes.feature.stories

import androidx.annotation.StringRes
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.littleheroes.core.data.StoryScene
import com.littleheroes.core.design.KidSound
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.LocalKidSounds
import com.littleheroes.core.design.kidIcon
import com.littleheroes.core.pictures.WebPicture

/** The places a story can happen in. Each has a picture of its own in assets/scenes. */
internal enum class StoryPlace(val id: String, val title: Int, val line: Int) {
    Space("space", R.string.place_space, R.string.place_space_line),
    Jungle("dino_jungle", R.string.place_jungle, R.string.place_jungle_line),
    Lagoon("pirate_lagoon", R.string.place_lagoon, R.string.place_lagoon_line),
    Castle("enchanted_castle", R.string.place_castle, R.string.place_castle_line),
    Woods("whispering_woods", R.string.place_woods, R.string.place_woods_line),
    Cove("starlight_cove", R.string.place_cove, R.string.place_cove_line),
    Clouds("cloud_kingdom", R.string.place_clouds, R.string.place_clouds_line),
    Caverns("crystal_caverns", R.string.place_caverns, R.string.place_caverns_line),
    Coral("coral_garden", R.string.place_coral, R.string.place_coral_line),
    Valley("dino_slumber_valley", R.string.place_valley, R.string.place_valley_line),
    ;

    companion object {
        /** The web falls back to space too. */
        fun of(id: String?) = entries.find { it.id == id } ?: Space
    }
}

/** The painted picture of a chapter, or the picture of its place while there is none. */
@Composable
internal fun Scene(place: StoryPlace, modifier: Modifier = Modifier, pictureUrl: String? = null) {
    Box(modifier.background(MaterialTheme.colorScheme.surfaceContainerHighest)) {
        WebPicture("file:///android_asset/scenes/${place.id}.svg", null, Modifier.fillMaxSize(), ContentScale.Crop)
        if (pictureUrl != null) WebPicture(pictureUrl, null, Modifier.fillMaxSize(), ContentScale.Crop)
    }
}

/** Words on top of a picture. */
@Composable
internal fun SceneLabel(text: String, modifier: Modifier = Modifier) {
    Text(
        text, modifier.clip(CircleShape).background(MaterialTheme.colorScheme.surfaceContainerLowest.copy(alpha = 0.78f)).padding(horizontal = 14.dp, vertical = 6.dp),
        style = KidType.body.copy(fontSize = 15.sp, lineHeight = 20.sp), color = MaterialTheme.colorScheme.onSurface,
    )
}

/** The two pictures of a chapter. */
@Composable
internal fun ScenePicker(scene: StoryScene, onPick: (StoryScene) -> Unit, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    Row(
        modifier.background(colors.surfaceContainerLowest, RoundedCornerShape(20.dp)).padding(4.dp).selectableGroup(), Arrangement.spacedBy(4.dp),
    ) {
        StoryScene.entries.forEach { item ->
            val isOn = item == scene
            Surface(
                selected = isOn, onClick = { onPick(item) }, shape = RoundedCornerShape(16.dp),
                color = if (isOn) colors.primary else Color.Transparent, contentColor = if (isOn) colors.onPrimary else colors.onSurface,
            ) {
                Box(Modifier.heightIn(min = 48.dp).padding(horizontal = 16.dp), Alignment.Center) {
                    Text(stringResource(if (item == StoryScene.Journey) R.string.scene_journey else R.string.scene_big), style = KidType.card.copy(fontSize = 16.sp))
                }
            }
        }
    }
}

@Composable
internal fun MissingPicture(@StringRes words: Int, onAgain: () -> Unit, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    Row(
        modifier.clip(RoundedCornerShape(20.dp)).background(colors.surfaceContainerLowest).padding(start = 16.dp, top = 8.dp, end = 8.dp, bottom = 8.dp),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        Text(stringResource(words), Modifier.weight(1f, fill = false).semantics { liveRegion = LiveRegionMode.Polite }, style = KidType.body, color = colors.onSurface)
        Surface(onClick = onAgain, shape = CircleShape, color = colors.secondary, contentColor = colors.onSecondary) {
            Box(Modifier.heightIn(min = 48.dp).padding(horizontal = 18.dp), Alignment.Center) { Text(stringResource(R.string.scene_paint_again), style = KidType.card.copy(fontSize = 16.sp)) }
        }
    }
}

private val twinkle by lazy { kidIcon(filled = listOf("M12 3l2.200 6.800L21 12l-6.800 2.200L12 21l-2.200-6.800L3 12l6.800-2.200z")) }
private val spots = listOf(-0.6f to -0.45f, -0.05f to -0.55f, 0.55f to -0.35f, 0.25f to -0.05f)

/** Stars that glow when a kid taps them. A quiet toy, so TalkBack leaves them out. */
@Composable
internal fun BoxScope.TapStars() {
    val sounds = LocalKidSounds.current
    spots.forEach { (x, y) ->
        var isBright by remember { mutableStateOf(false) }
        val size by animateFloatAsState(if (isBright) 1.6f else 1f, label = "star")
        Box(
            Modifier.align(BiasAlignment(x, y)).size(56.dp).clearAndSetSemantics {}
                .clickable(interactionSource = null, indication = null) {
                    isBright = !isBright
                    sounds.play(KidSound.Tap)
                },
            Alignment.Center,
        ) {
            Icon(twinkle, null, Modifier.size(26.dp).graphicsLayer { scaleX = size; scaleY = size }, tint = if (isBright) Color.White else Color(0xFFFFD873))
        }
    }
    SceneLabel(stringResource(R.string.scene_tap_star), Modifier.align(Alignment.TopEnd).padding(14.dp).clearAndSetSemantics {})
}

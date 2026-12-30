package com.littleheroes.feature.learning.spelling

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.ParentDataModifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.coerceAtMost
import androidx.compose.ui.unit.coerceIn
import androidx.compose.ui.unit.dp
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.pictures.softEnd
import com.littleheroes.feature.learning.Bubble
import com.littleheroes.feature.learning.LearningPet
import com.littleheroes.feature.learning.PetPicture
import com.littleheroes.feature.learning.R
import com.littleheroes.feature.learning.Scene

/** The part of the page beside or below the pet. */
internal class Room(
    val width: Dp,
    val isPhone: Boolean,
    /** A phone on its side: hardly any height, so things stand beside each other. */
    val isLow: Boolean,
    /** A small tablet on its side, where the keys need most of the height. */
    val isSnug: Boolean,
    /** Upright, with the pet above. */
    val isTall: Boolean,
    val gap: Dp,
)

/** The pet with what it says, and [content] beside or below it. The content fills the page, and the page scrolls only when it has to. */
@Composable
internal fun Frame(scope: KidScope, says: String, modifier: Modifier, content: @Composable (Room) -> Unit) {
    val pet = remember(scope.kid.activePetId) { LearningPet.of(scope.kid.activePetId) }
    val isPhone = isPhoneWindow()
    val isLarge = LocalDensity.current.fontScale > 1.2f
    val gap = if (isPhone) 10.dp else 16.dp
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val isWide = maxWidth > maxHeight && !(isPhone && isLarge)
        if (isWide) {
            val side = if (isPhone) 180.dp else (maxWidth * 0.27f).coerceIn(230.dp, 350.dp)
            val height = maxHeight
            Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                Scene(R.drawable.learning_scene_spelling, Modifier.width(side).fillMaxHeight(), isDim = false) {
                    Column(Modifier.fillMaxSize().padding(if (isPhone) 10.dp else 18.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        Bubble(says, Modifier.fillMaxWidth())
                        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth(), Alignment.BottomCenter) { PetPicture(pet, minOf(maxWidth, maxHeight)) }
                    }
                }
                val room = Room(this@BoxWithConstraints.maxWidth - side - gap, isPhone, isLow = isPhone, isSnug = !isPhone && height < 560.dp, isTall = false, gap)
                Filled(height, gap, Modifier.weight(1f)) { content(room) }
            }
        } else {
            Filled(maxHeight, gap, Modifier.fillMaxWidth()) {
                Scene(R.drawable.learning_scene_spelling, Modifier.fillMaxWidth(), isDim = false) {
                    Row(Modifier.padding(if (isPhone) 10.dp else 18.dp), Arrangement.spacedBy(if (isPhone) 8.dp else 20.dp), Alignment.CenterVertically) {
                        PetPicture(pet, if (isPhone) 92.dp else 180.dp)
                        Bubble(says, Modifier.weight(1f))
                    }
                }
                content(Room(this@BoxWithConstraints.maxWidth, isPhone, isLow = false, isSnug = false, isTall = true, gap))
            }
        }
    }
}

/** Shares the height that is left on the page with the others that do. It still gets all it needs, and then the page scrolls. */
internal fun Modifier.fillsPage() = then(FillsPage)

private object FillsPage : ParentDataModifier {
    override fun Density.modifyParentData(parentData: Any?) = FillsPage
}

/** Below each other, at least as high as the page. A Column can't do this: while it scrolls, its weights do nothing. */
@Composable
private fun Filled(height: Dp, gap: Dp, modifier: Modifier, content: @Composable () -> Unit) {
    val scroll = rememberScrollState()
    Layout(content, modifier.height(height).softEnd(scroll).verticalScroll(scroll).heightIn(min = height)) { all, page ->
        val each = Constraints(maxWidth = page.maxWidth)
        val between = gap.roundToPx()
        val placed = all.map { if (it.parentData == FillsPage) null else it.measure(each) }.toMutableList()
        val left = page.minHeight - placed.sumOf { it?.height ?: 0 } - between * (all.size - 1)
        val share = (left / placed.count { it == null }.coerceAtLeast(1)).coerceAtLeast(0)
        all.forEachIndexed { i, part -> if (placed[i] == null) placed[i] = part.measure(each.copy(minHeight = share)) }
        layout(page.maxWidth, maxOf(page.minHeight, placed.sumOf { it?.height ?: 0 } + between * (all.size - 1))) {
            var y = 0
            placed.filterNotNull().forEach {
                it.place(0, y)
                y += it.height + between
            }
        }
    }
}

/** So that [count] squares fit in [width], or as many as do at [least]. */
internal fun squares(width: Dp, count: Int, least: Dp, most: Dp, gap: Dp): Pair<Int, Dp> {
    val across = ((width + gap) / (least + gap)).toInt().coerceIn(1, count.coerceAtLeast(1))
    return across to ((width + gap) / across - gap).coerceAtMost(most)
}

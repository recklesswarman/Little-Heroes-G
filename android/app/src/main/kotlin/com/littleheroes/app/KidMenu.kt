package com.littleheroes.app

import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.KidSound
import com.littleheroes.core.design.LocalKidSounds
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidPlace

@get:StringRes
internal val KidArea.label
    get() = when (this) {
        KidArea.Quests -> R.string.area_quests
        KidArea.Map -> R.string.area_map
        KidArea.Pets -> R.string.area_pets
        KidArea.Shop -> R.string.area_shop
        KidArea.Arcade -> R.string.area_arcade
        KidArea.Learning -> R.string.area_learning
        KidArea.Stories -> R.string.area_stories
        KidArea.Profile -> R.string.area_profile
        KidArea.HeroHq -> R.string.area_hero_hq
        KidArea.Brushing -> R.string.area_brushing
        KidArea.RexChat -> R.string.area_rex
    }

private class Tab(val area: KidArea, val icon: ImageVector, val color: Color)

@Composable
private fun tabs(): List<Tab> {
    val colors = MaterialTheme.colorScheme
    return listOf(
        Tab(KidArea.Quests, KidIcons.Quests, colors.primary),
        Tab(KidArea.Map, KidIcons.Map, colors.secondary),
        Tab(KidArea.Pets, KidIcons.Pets, colors.tertiary),
        Tab(KidArea.Shop, KidIcons.Shop, colors.secondary),
        Tab(KidArea.Arcade, KidIcons.Arcade, colors.primary),
    )
}

/** The sizes of the menu. On a phone it is slimmer, so that the page keeps the height. */
private class MenuSize(
    val pill: DpSize,
    val icon: Dp,
    val toWord: Dp,
    val around: PaddingValues,
    val word: TextUnit,
    /** Where a word stops growing with large text, so that all five stay whole and equally large. */
    val largestWord: Dp,
)

private val tabletMenu = MenuSize(DpSize(68.dp, 52.dp), 30.dp, 6.dp, PaddingValues(4.dp), 16.sp, 32.dp)
private val phoneMenu = MenuSize(DpSize(56.dp, 32.dp), 24.dp, 2.dp, PaddingValues(horizontal = 2.dp, vertical = 5.dp), 14.sp, 19.dp)

/** Flatter still, so that all five fit beside the page on a phone that lies on its side. */
private val phoneSideMenu = MenuSize(phoneMenu.pill, phoneMenu.icon, phoneMenu.toWord, PaddingValues(horizontal = 2.dp, vertical = 4.dp), phoneMenu.word, phoneMenu.largestWord)

@Composable
internal fun SideNavigation(current: KidArea?, onPick: (KidPlace) -> Unit) {
    val isPhone = isPhoneWindow()
    Column(
        Modifier.fillMaxHeight().background(MaterialTheme.colorScheme.surfaceContainerLow)
            .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Start + WindowInsetsSides.Vertical))
            .widthIn(min = if (isPhone) 80.dp else 108.dp)
            // All five fit a phone on its side. With large text they scroll.
            .verticalScroll(rememberScrollState())
            .selectableGroup(),
        verticalArrangement = Arrangement.spacedBy(if (isPhone) 0.dp else 18.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        tabs().forEach { TabButton(it, it.area == current, if (isPhone) phoneSideMenu else tabletMenu, onPick) }
    }
}

@Composable
internal fun BottomNavigation(current: KidArea?, onPick: (KidPlace) -> Unit) {
    val isPhone = isPhoneWindow()
    Row(
        Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainerLow)
            .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom))
            .padding(vertical = if (isPhone) 0.dp else 8.dp)
            .selectableGroup(),
        Arrangement.SpaceEvenly,
    ) {
        tabs().forEach { TabButton(it, it.area == current, if (isPhone) phoneMenu else tabletMenu, onPick, Modifier.weight(1f)) }
    }
}

@Composable
private fun TabButton(tab: Tab, on: Boolean, size: MenuSize, onPick: (KidPlace) -> Unit, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    val sounds = LocalKidSounds.current
    Column(
        modifier.clip(MaterialTheme.shapes.medium)
            .selectable(on, role = Role.Tab) {
                sounds.play(KidSound.Tap)
                onPick(KidPlace(tab.area))
            }
            .padding(size.around),
        verticalArrangement = Arrangement.spacedBy(size.toWord),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            Modifier.size(size.pill).clip(CircleShape).background(if (on) colors.primary else Color.Transparent),
            contentAlignment = Alignment.Center,
        ) { Icon(tab.icon, null, Modifier.size(size.icon), tint = if (on) colors.onPrimary else tab.color) }
        val style = MaterialTheme.typography.titleMedium.copy(letterSpacing = 0.sp, fontWeight = FontWeight.Bold)
        Text(
            stringResource(tab.area.label),
            style = if (size === tabletMenu) style else style.copy(lineHeight = 1.25.em),
            maxLines = 1,
            autoSize = with(LocalDensity.current) {
                TextAutoSize.StepBased(minOf(11.dp, 11.sp.toDp()).toSp(), minOf(size.largestWord, size.word.toDp()).toSp(), 0.5.sp)
            },
        )
    }
}

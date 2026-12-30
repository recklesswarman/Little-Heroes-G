package com.littleheroes.feature.profile

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.graphics.toColorInt
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.data.ItemUse
import com.littleheroes.core.data.KidCard
import com.littleheroes.core.data.KidItem
import com.littleheroes.core.data.Pet
import com.littleheroes.core.data.level
import com.littleheroes.core.design.KidDialog
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidAvatar
import com.littleheroes.core.kid.KidPage
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.kid.petAbout
import com.littleheroes.core.kid.petHelp
import com.littleheroes.core.kid.petOf
import com.littleheroes.core.pictures.KidBar
import com.littleheroes.core.pictures.KidQuietButton
import com.littleheroes.core.pictures.PetPicture
import com.littleheroes.core.pictures.WebPicture
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.core.pictures.softEnd

/** Boards 93 and 94: who the kid is, their pet, who is playing, and what their page looks like. */
@Composable
internal fun ProfileScreen(scope: KidScope) {
    val model = viewModel { ProfileViewModel(scope.services, scope.kid.id) }
    val kids by model.kids.collectAsStateWithLifecycle(null)
    val pets by model.pets.collectAsStateWithLifecycle(null)
    val shop by model.shop.collectAsStateWithLifecycle(null)
    var isPicking by rememberSaveable { mutableStateOf(false) }
    val me = kids?.find { it.kid.id == scope.kid.id }
    val looks = shop?.items.orEmpty().filter { it.use == ItemUse.Look && it.isOwned }
    val look = looks.find { it.isInUse }.tint
    val gear = shop?.items.orEmpty().filter { it.use == ItemUse.HeroWears && it.isOwned }
    val worn = gear.find { it.isInUse }

    KidPage(scope, stringResource(R.string.profile_title), onBack = scope.nav::back) {
        if (me == null) {
            val words = stringResource(R.string.profile_loading)
            Box(Modifier.weight(1f).fillMaxWidth(), Alignment.Center) { CircularProgressIndicator(Modifier.semantics { contentDescription = words }) }
            return@KidPage
        }
        val rest: @Composable ColumnScope.() -> Unit = {
            pets?.buddy?.let { PetCard(it, scope) { isPicking = true } }
            if (model.failed) {
                Text(stringResource(R.string.profile_failed), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = KidType.body)
            }
            Players(kids.orEmpty(), me, scope)
            Gear(gear, model, scope)
            Looks(looks, model, scope)
            ParentWays(scope)
        }
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
            if (maxWidth >= 900.dp) {
                Row(Modifier.fillMaxSize(), Arrangement.spacedBy(20.dp)) {
                    Column(
                        Modifier.width(372.dp).fillMaxHeight().clip(big).background(look.back).verticalScroll(rememberScrollState()).padding(24.dp),
                        Arrangement.spacedBy(14.dp, Alignment.CenterVertically), Alignment.CenterHorizontally,
                    ) {
                        Portrait(me, look, 180.dp, worn, scope)
                        Column(horizontalAlignment = Alignment.CenterHorizontally) { Name(me) }
                        Chips(me, scope, Alignment.CenterHorizontally)
                        Level(scope, look)
                        PictureWays(scope, Modifier.fillMaxWidth())
                    }
                    BoxWithConstraints(Modifier.weight(1f).fillMaxHeight()) {
                        Column(Modifier.verticalScroll(rememberScrollState()).heightIn(min = maxHeight), Arrangement.SpaceBetween) {
                            Column(verticalArrangement = Arrangement.spacedBy(20.dp), content = rest)
                        }
                    }
                }
            } else {
                val isPhone = isPhoneWindow()
                val scroll = rememberScrollState()
                Column(Modifier.fillMaxSize().then(if (isPhone) Modifier.softEnd(scroll) else Modifier).verticalScroll(scroll), Arrangement.spacedBy(if (isPhone) 18.dp else 24.dp)) {
                    Column(Modifier.fillMaxWidth().clip(big).background(look.back).padding(if (isPhone) 16.dp else 24.dp), Arrangement.spacedBy(18.dp)) {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(24.dp), verticalArrangement = Arrangement.spacedBy(14.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                            Portrait(me, look, if (isPhone) 132.dp else 180.dp, worn, scope)
                            Column(Modifier.widthIn(min = 240.dp).weight(1f), Arrangement.spacedBy(12.dp)) {
                                Column { Name(me) }
                                Chips(me, scope, Alignment.Start)
                                Level(scope, look)
                            }
                        }
                        // Wider with large text, so the words keep to one line where there is room.
                        val atLeast = 210.dp * LocalDensity.current.fontScale
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            PictureWays(scope, Modifier.widthIn(min = atLeast).weight(1f))
                        }
                    }
                    rest()
                }
            }
        }
    }
    if (isPicking) pets?.let { mine -> PetPicker(mine.pets.filter { it.isOwned }, mine.buddy, model, scope) { isPicking = false } }
}

private val big = RoundedCornerShape(32.dp)
private val card = RoundedCornerShape(28.dp)
private val small = RoundedCornerShape(20.dp)

/** The main color of a look. Without one it is the first look's green. */
private val KidItem?.tint: Color get() = Color((this?.color ?: "#2ecc71").toColorInt())

/** Dark enough for white words, whatever the look. */
private val Color.back: Color get() = lerp(Color(0xFF051612), this, 0.22f)

@Composable
private fun Portrait(me: KidCard, look: Color, size: Dp, worn: KidItem?, scope: KidScope) = Box(Modifier.size(size)) {
    KidAvatar(me.kid, Modifier.border(6.dp, look, CircleShape).padding(10.dp), size)
    worn?.picture?.let {
        val wearing = stringResource(R.string.profile_wearing, worn.title)
        WebPicture(
            it, wearing,
            Modifier.align(Alignment.BottomStart).size(size * 0.38f).background(look.back, CircleShape).padding(4.dp).background(Color(0xFF12233A), CircleShape).padding(size * 0.04f),
        )
    }
    val words = stringResource(R.string.profile_change_picture)
    Box(
        Modifier.align(Alignment.BottomEnd).size(56.dp).background(look.back, CircleShape).padding(4.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primary)
            .clickable(role = Role.Button) { scope.nav.open(photoPlace) }.semantics { contentDescription = words },
        Alignment.Center,
    ) { Icon(KidIcons.Camera, null, Modifier.size(24.dp), tint = MaterialTheme.colorScheme.onPrimary) }
}

@Composable
private fun Name(me: KidCard) {
    Text(me.kid.name, Modifier.semantics { heading() }, color = Color.White, style = kidTitle(34.sp))
    Text(me.role, color = Color.White, style = KidType.body)
}

@Composable
private fun Chips(me: KidCard, scope: KidScope, side: Alignment.Horizontal) {
    val days by remember(scope) { scope.services.kid.quests.brushingDays }.collectAsStateWithLifecycle(null)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp, side), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        days?.let { Chip(ProfileIcons.Drop, if (it > 0) pluralStringResource(R.plurals.profile_days, it, it) else stringResource(R.string.profile_no_days)) }
        Chip(ProfileIcons.Medal, stringResource(me.learningLevel.ages))
    }
}

@Composable
private fun Chip(icon: ImageVector, text: String) = Row(
    Modifier.clip(CircleShape).background(Color.Black.copy(alpha = 0.35f)).padding(horizontal = 14.dp, vertical = 9.dp),
    Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
) {
    Icon(icon, null, Modifier.size(20.dp), tint = Color.White)
    Text(text, color = Color.White, style = kidTitle(16.sp))
}

@Composable
private fun Level(scope: KidScope, look: Color) {
    val wallet by remember(scope) { scope.services.kid.wallet }.collectAsStateWithLifecycle(null)
    val level = wallet?.level ?: return
    Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, Arrangement.spacedBy(6.dp)) {
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
            Text(stringResource(R.string.profile_level, level.level), color = Color.White, style = kidTitle(17.sp))
            Text(stringResource(R.string.profile_xp, level.xpIntoLevel, level.xpNext), color = Color.White, style = KidType.body.copy(fontSize = 16.sp))
        }
        KidBar(level.xpIntoLevel.toFloat() / level.xpNext, look, 14.dp)
    }
}

@Composable
private fun PictureWays(scope: KidScope, modifier: Modifier) {
    for ((icon, words, place) in listOf(
        Triple(KidIcons.Camera, R.string.profile_photo, photoPlace),
        Triple(ProfileIcons.Palette, R.string.profile_design, designPlace),
        Triple(ProfileIcons.Grid, R.string.profile_ready, readyPlace),
    )) {
        Surface({ scope.nav.open(place) }, modifier, shape = small, color = Color.White.copy(alpha = 0.14f), contentColor = Color.White) {
            Row(Modifier.heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 6.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                Icon(icon, null, Modifier.size(22.dp))
                Text(stringResource(words), style = kidTitle(18.sp))
            }
        }
    }
}

@Composable
private fun PetCard(pet: Pet, scope: KidScope, onSwitch: () -> Unit) = Row(
    Modifier.fillMaxWidth().clip(card).background(MaterialTheme.colorScheme.surfaceContainer).padding(16.dp),
    Arrangement.spacedBy(if (isPhoneWindow()) 14.dp else 20.dp), Alignment.CenterVertically,
) {
    Box(Modifier.size(if (isPhoneWindow()) 96.dp else 150.dp).clip(RoundedCornerShape(22.dp)).background(Color(0xFF12233A))) { PetPicture(pet.picture, Modifier.fillMaxSize().padding(if (isPhoneWindow()) 6.dp else 10.dp)) }
    Column(Modifier.weight(1f), Arrangement.spacedBy(10.dp)) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), itemVerticalAlignment = Alignment.CenterVertically) {
            Text(pet.name, Modifier.semantics { heading() }, style = kidTitle(26.sp))
            val level = stringResource(R.string.profile_level, pet.level)
            Text(
                if (pet.species.isEmpty()) level else stringResource(R.string.profile_pet_level, pet.species, pet.level),
                style = KidType.body.copy(fontSize = 16.sp), color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        val about = petAbout[pet.id]?.let { stringResource(it) } ?: pet.description
        if (about.isNotEmpty()) Text(about, style = KidType.body)
        petHelp[pet.id]?.let { Text(stringResource(it, pet.help), style = kidTitle(16.sp), color = MaterialTheme.colorScheme.primary) }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Way(ProfileIcons.Swap, stringResource(R.string.profile_switch_pet), onSwitch)
            Way(KidIcons.Pets, stringResource(R.string.profile_visit_pets)) { scope.nav.open(KidArea.Pets) }
        }
    }
}

@Composable
private fun Way(icon: ImageVector, text: String, onClick: () -> Unit) =
    Surface(onClick, shape = CircleShape, color = MaterialTheme.colorScheme.surfaceContainerHighest, contentColor = MaterialTheme.colorScheme.onSurface) {
        Row(Modifier.heightIn(min = 52.dp).padding(horizontal = 20.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            Icon(icon, null, Modifier.size(22.dp))
            Text(text, style = kidTitle(17.sp))
        }
    }

@Composable
private fun SectionTitle(title: String, note: String) = Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
    Text(title, Modifier.semantics { heading() }, style = kidTitle(20.sp))
    Text(note, style = KidType.body.copy(fontSize = 16.sp), color = MaterialTheme.colorScheme.onSurfaceVariant)
}

/** Any number of cards of at least [least], as many beside each other as fit. */
@Composable
private fun Cards(least: Dp, content: @Composable (Modifier) -> Unit) =
    FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) { content(Modifier.widthIn(min = least).weight(1f)) }

@Composable
private fun Players(kids: List<KidCard>, me: KidCard, scope: KidScope) = Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
    SectionTitle(stringResource(R.string.profile_who), pluralStringResource(R.plurals.profile_heroes, kids.size, kids.size))
    Cards(260.dp) { modifier ->
        for (one in kids) {
            val isMe = one.kid.id == me.kid.id
            Surface(
                onClick = { if (!isMe) scope.services.kid.players.choose(one.kid.id) },
                modifier = modifier.semantics { selected = isMe }, shape = RoundedCornerShape(24.dp), color = MaterialTheme.colorScheme.surfaceContainer,
                border = BorderStroke(3.dp, if (isMe) MaterialTheme.colorScheme.primary else Color.Transparent),
            ) {
                Row(Modifier.heightIn(min = 90.dp).padding(horizontal = 14.dp, vertical = 10.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
                    KidAvatar(one.kid)
                    Column(Modifier.weight(1f)) {
                        Text(one.kid.name, style = kidTitle(20.sp))
                        val quiet = MaterialTheme.colorScheme.onSurfaceVariant
                        val small = KidType.body.copy(fontSize = 16.sp, lineHeight = 20.sp)
                        val learning = stringResource(one.learningLevel.short)
                        Text(one.heroLevel?.let { stringResource(R.string.profile_kid_line, learning, it) } ?: learning, style = small, color = quiet)
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(KidIcons.Pets, null, Modifier.size(16.dp), tint = quiet)
                            Text(petOf(one.kid.activePetId).name, style = small, color = quiet)
                        }
                    }
                    if (isMe) Icon(KidIcons.Check, null, Modifier.size(26.dp), tint = MaterialTheme.colorScheme.primary)
                }
            }
        }
    }
}

/** What the hero can wear, one at a time. Only a bonus that counts is named. */
@Composable
private fun Gear(gear: List<KidItem>, model: ProfileViewModel, scope: KidScope) = Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
    SectionTitle(stringResource(R.string.profile_gear), stringResource(R.string.profile_look_hint))
    Cards(250.dp) { modifier ->
        for (item in gear) {
            Surface(
                { if (!item.isInUse) model.wear(item) }, modifier.semantics { selected = item.isInUse }, shape = RoundedCornerShape(24.dp),
                color = MaterialTheme.colorScheme.surfaceContainer, border = BorderStroke(3.dp, if (item.isInUse) MaterialTheme.colorScheme.primary else Color.Transparent),
            ) {
                Row(Modifier.heightIn(min = 90.dp).padding(horizontal = 14.dp, vertical = 10.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    WebPicture(item.picture.orEmpty(), null, Modifier.size(72.dp).clip(small).background(Color(0xFF12233A)).padding(4.dp))
                    Column(Modifier.weight(1f)) {
                        Text(item.title, style = kidTitle(17.sp))
                        if (item.xpPercent > 0) Text(stringResource(R.string.profile_gear_xp, item.xpPercent), style = KidType.body)
                    }
                    if (model.saving == item.id) CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 3.dp)
                    else if (item.isInUse) Icon(KidIcons.Check, null, Modifier.size(26.dp), tint = MaterialTheme.colorScheme.primary)
                }
            }
        }
        LookCard(stringResource(R.string.profile_more_gear), MaterialTheme.colorScheme.surfaceContainerHighest, false, modifier, KidIcons.Shop) { scope.nav.open(KidArea.Shop) }
    }
}

@Composable
private fun Looks(looks: List<KidItem>, model: ProfileViewModel, scope: KidScope) = Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
    SectionTitle(stringResource(R.string.profile_look), stringResource(R.string.profile_look_hint))
    Cards(160.dp) { modifier ->
        for (look in looks) {
            LookCard(look.title, look.tint.back, look.isInUse, modifier.semantics { selected = look.isInUse }, isBusy = model.saving == look.id) {
                if (!look.isInUse) model.wear(look)
            }
        }
        LookCard(stringResource(R.string.profile_more_looks), MaterialTheme.colorScheme.surfaceContainerHighest, false, modifier, KidIcons.Shop) { scope.nav.open(KidArea.Shop) }
    }
}

@Composable
private fun LookCard(name: String, back: Color, isOn: Boolean, modifier: Modifier, icon: ImageVector? = null, isBusy: Boolean = false, onClick: () -> Unit) = Surface(
    onClick, modifier, shape = RoundedCornerShape(24.dp), color = back, contentColor = Color.White,
    border = BorderStroke(3.dp, if (isOn) MaterialTheme.colorScheme.primary else Color.Transparent),
) {
    Row(Modifier.heightIn(min = 90.dp).padding(horizontal = 14.dp, vertical = 10.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        if (icon != null) Icon(icon, null, Modifier.size(24.dp), tint = MaterialTheme.colorScheme.secondary)
        Text(name, Modifier.weight(1f, fill = false), style = kidTitle(17.sp))
        if (isBusy) CircularProgressIndicator(Modifier.size(22.dp), color = Color.White, strokeWidth = 3.dp)
    }
}

/** A parent's PIN comes first on both. */
@Composable
private fun ParentWays(scope: KidScope) = Cards(260.dp) { modifier ->
    val ways = listOf(
        Triple(R.string.profile_details, R.string.profile_details_text, scope.nav::openMyDetails),
        Triple(R.string.profile_parents, R.string.profile_parents_text, scope.nav::openParents),
    )
    for ((title, text, open) in ways) {
        Surface(open, modifier, shape = small, color = MaterialTheme.colorScheme.surfaceContainer) {
            Row(Modifier.heightIn(min = 60.dp).padding(horizontal = 20.dp, vertical = 6.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
                Icon(KidIcons.Lock, null, Modifier.size(24.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                Column {
                    Text(stringResource(title), style = kidTitle(17.sp))
                    Text(stringResource(text), style = KidType.body.copy(fontSize = 16.sp, lineHeight = 20.sp), color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}

@Composable
private fun PetPicker(pets: List<Pet>, buddy: Pet, model: ProfileViewModel, scope: KidScope, onClose: () -> Unit) =
    KidDialog(stringResource(R.string.profile_who_comes), onClose, text = pluralStringResource(R.plurals.profile_pets, pets.size, pets.size)) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            for (pet in pets) {
                val isWithMe = pet.id == buddy.id
                Surface(
                    onClick = { if (isWithMe) onClose() else model.bring(pet, onClose) },
                    modifier = Modifier.width(142.dp).semantics { selected = isWithMe }, shape = RoundedCornerShape(24.dp),
                    color = MaterialTheme.colorScheme.surfaceContainerHighest,
                    border = BorderStroke(3.dp, if (isWithMe) MaterialTheme.colorScheme.primary else Color.Transparent),
                ) {
                    Column(Modifier.padding(10.dp), Arrangement.spacedBy(6.dp)) {
                        Box(Modifier.fillMaxWidth().height(100.dp).clip(RoundedCornerShape(16.dp)).background(Color(0xFF12233A)), Alignment.Center) {
                            PetPicture(pet.picture, Modifier.fillMaxSize().padding(6.dp))
                            if (model.saving == pet.id) CircularProgressIndicator()
                        }
                        Text(pet.name, style = kidTitle(18.sp))
                        Text(
                            if (isWithMe) stringResource(R.string.profile_with_you) else stringResource(R.string.profile_level, pet.level),
                            style = KidType.body.copy(fontSize = 16.sp), color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
        if (model.failed) Text(stringResource(R.string.profile_failed), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = KidType.body, textAlign = TextAlign.Center)
        KidQuietButton(stringResource(R.string.profile_all_pets), {
            onClose()
            scope.nav.open(KidArea.Pets)
        })
        KidQuietButton(stringResource(R.string.profile_close), onClose)
    }

private val LearningLevel.short get() = when (this) {
    LearningLevel.Easy -> R.string.profile_easy
    LearningLevel.Medium -> R.string.profile_medium
    LearningLevel.Hard -> R.string.profile_hard
}

private val LearningLevel.ages get() = when (this) {
    LearningLevel.Easy -> R.string.profile_easy_ages
    LearningLevel.Medium -> R.string.profile_medium_ages
    LearningLevel.Hard -> R.string.profile_hard_ages
}

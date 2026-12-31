package com.littleheroes.feature.studio

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia.ImageOnly
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.graphics.toColorInt
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.camera.loadPhoto
import com.littleheroes.core.camera.toJpeg
import com.littleheroes.core.contract.KidWords
import com.littleheroes.core.contract.HabitGoals
import com.littleheroes.core.data.GearHelp
import com.littleheroes.core.data.GearPlace
import com.littleheroes.core.data.GoalHabit
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.HqPlace
import com.littleheroes.core.data.HqSpot
import com.littleheroes.core.data.NewThing
import com.littleheroes.core.data.Pet
import com.littleheroes.core.data.PetNeed
import com.littleheroes.core.data.StudioKind
import com.littleheroes.core.data.StudioLook
import com.littleheroes.core.data.StudioWay
import com.littleheroes.core.data.VILLAIN_COINS
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.ScrollingPage
import com.littleheroes.core.design.SideButton
import com.littleheroes.core.kid.HeroPicture
import com.littleheroes.core.data.GearPart
import com.littleheroes.core.pictures.DressedPet
import com.littleheroes.core.pictures.NightField
import com.littleheroes.core.pictures.WebPicture
import com.littleheroes.feature.brushing.BattleStill
import com.littleheroes.feature.herohq.FurnitureInRoom
import kotlinx.coroutines.launch
import java.io.IOException

/** One tile makes both. */
private val COLLECTIBLES = listOf(StudioKind.Badge, StudioKind.Trophy)

private val StudioKind.icon get() = KINDS.getValue(if (this in COLLECTIBLES) StudioKind.Badge else this).icon

/** Parents make something just for their kids. Handles its own Back inside. */
@Composable
fun RewardStudioPage(services: HeroServices, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val model = viewModel { StudioViewModel(services, System::currentTimeMillis) }
    val state by model.state.collectAsStateWithLifecycle()
    var isAsking by remember { mutableStateOf(false) }
    BoxWithConstraints(modifier) {
    val isWide = maxWidth >= 840.dp && LocalDensity.current.fontScale < 1.5f
    val back = {
        // With the two side by side there is no page before the idea's.
        if (isWide && state.step == Step.Idea && state.idea.isBlank()) onBack()
        else if (model.wouldLose) isAsking = true
        else if (!model.back()) onBack()
    }
    BackHandler(enabled = state.step != Step.Kinds, onBack = back)
    val draft = state.draft
    if (isWide && state.step == Step.Kinds) LaunchedEffect(Unit) { model.start(StudioKind.PetGear) }
    // A new page starts at its top.
    key(state.step) {
        when {
            state.step == Step.Things -> ThingsPage(services, back, Modifier)
            isWide && draft != null && (state.step == Step.Idea || state.step == Step.Kinds) -> StartPage(state, draft, model, back)
            state.step == Step.Kinds || draft == null -> KindsPage(state, model, onBack, Modifier)
            state.step == Step.Idea -> IdeaPage(state, draft, model, back, Modifier)
            state.step == Step.Making -> MakingPage(draft, model, back, Modifier)
            state.step == Step.Limit -> LimitPage(state, draft, model, back, Modifier)
            state.step == Step.Item -> ItemPage(state, draft, model, back, Modifier)
            state.step == Step.Change -> ChangePage(state, draft, model, back, Modifier)
            state.step == Step.Give -> GivePage(state, draft, model, back, Modifier)
            else -> DonePage(state, draft, model, Modifier)
        }
    }
    }
    if (isAsking) {
        AlertDialog(
            onDismissRequest = { isAsking = false },
            title = { Text(stringResource(R.string.studio_leave_question)) },
            text = { Text(stringResource(R.string.studio_leave_detail), style = MaterialTheme.typography.bodyLarge) },
            confirmButton = { TextButton({ isAsking = false; model.leave() }) { Text(stringResource(R.string.studio_leave_yes)) } },
            dismissButton = { TextButton({ isAsking = false }) { Text(stringResource(R.string.studio_leave_no)) } },
        )
    }
}

private class KindWords(@param:StringRes val about: Int, @param:DrawableRes val icon: Int, @param:StringRes val title: Int? = null)

private val KINDS = mapOf(
    StudioKind.Weapon to KindWords(R.string.studio_weapon_for, R.drawable.studio_weapon),
    StudioKind.HeroGear to KindWords(R.string.studio_hero_gear_for, R.drawable.studio_hero_gear),
    StudioKind.PetGear to KindWords(R.string.studio_pet_gear_for, R.drawable.studio_gear),
    StudioKind.Badge to KindWords(R.string.studio_collectible_for, R.drawable.studio_trophy, R.string.studio_collectible),
    StudioKind.Furniture to KindWords(R.string.studio_furniture_for, R.drawable.studio_furniture),
    StudioKind.Toy to KindWords(R.string.studio_toy_for, R.drawable.studio_toy),
    StudioKind.Snack to KindWords(R.string.studio_snack_for, R.drawable.studio_snack),
    StudioKind.Villain to KindWords(R.string.studio_villain_for, R.drawable.studio_villain),
)

@Composable
private fun KindsPage(state: StudioState, model: StudioViewModel, onBack: () -> Unit, modifier: Modifier) = Frame(stringResource(R.string.studio_title), onBack, modifier) {
    Text(stringResource(R.string.studio_about), style = MaterialTheme.typography.bodyLarge)
    Said(state.note)
    Heading(R.string.studio_what)
    Kinds(null, model::start)
    ThingsRow(state.made, model::openThings)
}

/** The eight kinds, two side by side and as high as each other. */
@Composable
private fun Kinds(chosen: StudioKind?, onPick: (StudioKind) -> Unit) = Tiles(KINDS.entries.toList(), 2, isLevel = true) { (kind, words) ->
    val isOn = chosen == kind || (kind in COLLECTIBLES && chosen in COLLECTIBLES)
    Surface(
        Modifier.fillMaxSize(), shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer,
        border = if (isOn) BorderStroke(2.dp, MaterialTheme.colorScheme.tertiary) else null,
    ) {
        Column(Modifier.fillMaxSize().clickable(role = Role.Button) { onPick(kind) }.heightIn(min = 112.dp).padding(16.dp), Arrangement.spacedBy(6.dp)) {
            Icon(painterResource(words.icon), null, Modifier.size(32.dp), tint = MaterialTheme.colorScheme.tertiary)
            Text(stringResource(words.title ?: kind.words), style = RowTitle)
            Quiet(stringResource(words.about))
        }
    }
}

/** On a tablet: what to make on the left, and what it should be on the right. */
@Composable
private fun StartPage(state: StudioState, draft: NewThing, model: StudioViewModel, onBack: () -> Unit) = Column(Modifier.fillMaxSize().imePadding()) {
    PageHeader(stringResource(R.string.studio_title), onBack = onBack)
    Row(Modifier.weight(1f).padding(horizontal = 16.dp), Arrangement.spacedBy(24.dp)) {
        Column(Modifier.weight(0.4f).verticalScroll(rememberScrollState()).padding(bottom = 32.dp), Arrangement.spacedBy(14.dp)) {
            Heading(R.string.studio_what)
            Kinds(draft.kind) { if (it != draft.kind) model.start(it) }
            ThingsRow(state.made, model::openThings)
        }
        Column(Modifier.weight(0.6f).verticalScroll(rememberScrollState()).padding(bottom = 32.dp), Arrangement.spacedBy(14.dp)) {
            Text(stringResource(R.string.studio_new, stringResource(draft.kind.words).lowercase()), style = MaterialTheme.typography.titleLarge)
            IdeaForm(state, draft, model) { buttons ->
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), content = buttons)
            }
        }
    }
}

@Composable
private fun IdeaPage(state: StudioState, draft: NewThing, model: StudioViewModel, onBack: () -> Unit, modifier: Modifier) {
    val ideaButtons = ideaButtons(state, model)
    Frame(stringResource(R.string.studio_new, stringResource(draft.kind.words).lowercase()), onBack, modifier, foot = ideaButtons) {
        IdeaForm(state, draft, model)
    }
}

/** A photo of a drawing, or make it from the words. */
@Composable
private fun ideaButtons(state: StudioState, model: StudioViewModel): @Composable RowScope.() -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val pick = rememberLauncherForActivityResult(PickVisualMedia()) { uri ->
        if (uri != null) scope.launch {
            val photo = try {
                loadPhoto(context, uri).toJpeg()
            } catch (_: IOException) {
                null
            }
            model.usePhoto(photo)
        }
    }
    return {
        SideButton(stringResource(R.string.studio_photo), { pick.launch(PickVisualMediaRequest(ImageOnly)) }, Modifier.weight(1f), icon = R.drawable.studio_photo)
        MainButton(stringResource(R.string.studio_make), model::make, Modifier.weight(1f), enabled = state.idea.isNotBlank())
    }
}

/** @param buttons where the two buttons go when the page has no foot */
@Composable
private fun IdeaForm(state: StudioState, draft: NewThing, model: StudioViewModel, buttons: (@Composable (@Composable RowScope.() -> Unit) -> Unit)? = null) {
    Said(state.note)
    val started = state.unfinished
    if (draft.kind == StudioKind.Villain && started != null) Panel {
        Text(stringResource(R.string.studio_started, started.looks.size), style = RowTitle)
        Quiet(started.idea)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            SideButton(stringResource(R.string.studio_throw_away), model::throwAway, Modifier.weight(1f))
            MainButton(stringResource(R.string.studio_go_on), model::goOn, Modifier.weight(1f))
        }
    }
    if (draft.kind in COLLECTIBLES) Choices(R.string.studio_collectible, 2, COLLECTIBLES, { it == draft.kind }, { stringResource(it.words) }, model::switchTo)
    // The box keeps its own letters, so it starts afresh when an idea is put into it.
    var put by rememberSaveable { mutableIntStateOf(0) }
    key(put) {
        Field(R.string.studio_idea_label, state.idea, 200, state.problems[Words.Idea], R.string.studio_idea_example, isLast = true) { model.typeIdea(it) }
    }
    buttons?.invoke(ideaButtons(state, model))
    Quiet(stringResource(R.string.studio_make_how), Modifier.padding(horizontal = 4.dp))
    Heading(R.string.studio_need_idea)
    Chips(stringArrayResource(draft.kind.ideas).toList()) {
        model.typeIdea(it)
        put++
    }
    val looks = StudioLook.all.filter { it.kind == draft.kind }
    if (looks.isNotEmpty()) {
        Heading(R.string.studio_ready)
        Choices(R.string.studio_ready, 2, looks, { false }, { it.name }, model::pick)
    }
}

@Composable
private fun MakingPage(draft: NewThing, model: StudioViewModel, onBack: () -> Unit, modifier: Modifier) = Frame(stringResource(R.string.studio_making_title), onBack, modifier, foot = {
    SideButton(stringResource(R.string.studio_cancel), model::cancel, Modifier.weight(1f))
}, preview = { Stage(draft.copy(picture = ""), isPainting = true) }) {
    Panel {
        Text(stringResource(R.string.studio_step_picture), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = RowTitle)
        Quiet(stringResource(if (draft.kind == StudioKind.Villain) R.string.studio_step_looks else R.string.studio_step_time))
        Quiet(stringResource(if (draft.kind == StudioKind.Villain) R.string.studio_step_coins else R.string.studio_step_price))
        Quiet(stringResource(R.string.studio_step_place))
    }
}

@Composable
private fun ItemPage(state: StudioState, draft: NewThing, model: StudioViewModel, onBack: () -> Unit, modifier: Modifier) {
    val isVillain = draft.kind == StudioKind.Villain
    Frame(stringResource(if (isVillain) R.string.studio_item_villain else R.string.studio_item_title), onBack, modifier, foot = {
        if (isVillain) {
            MainButton(stringResource(R.string.studio_send_it), model::send, Modifier.weight(1f), busy = state.isBusy)
        } else {
            SideButton(stringResource(R.string.studio_gift_button), model::gift, enabled = !state.isBusy, icon = R.drawable.studio_gift)
            MainButton(stringResource(R.string.studio_sell_it), model::publish, Modifier.weight(1f), busy = state.isBusy)
        }
    }, preview = { isWide ->
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            ItemPreview(state, draft, isWide)
            val pets = state.tryOn
            if (draft.kind in BESIDE_A_PET && pets.size > 1) PetChips(pets, state.pet?.id, model::tryOn)
        }
    }) {
        if (draft.looks.isNotEmpty()) FourLooks(draft.looks)
        Said(state.note)
        Panel {
            Column {
                Text(draft.name, style = RowTitle)
                Quiet(draft.what())
            }
            // A story that only says the name again is left out here.
            if (draft.story.isNotBlank() && !draft.story.trimEnd('.', '!').equals(draft.name, ignoreCase = true)) Text(draft.story, style = MaterialTheme.typography.bodyLarge)
            if (draft.voice.isNotBlank()) Quiet(stringResource(if (isVillain) R.string.studio_taunts else R.string.studio_says, draft.voice))
            when (draft.kind) {
                StudioKind.Weapon, StudioKind.HeroGear, StudioKind.PetGear -> Bonus(stringResource(R.string.studio_bonus, draft.percent, stringResource(draft.help.words)))
                StudioKind.Toy -> Bonus(stringResource(R.string.studio_bonus, draft.percent, stringResource(draft.need.words)))
                StudioKind.Snack -> FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf(R.string.studio_tummy to draft.tummy, R.string.studio_energy to draft.energy, R.string.studio_joy to draft.happy)
                        .filter { it.second > 0 }.forEach { (need, gives) -> Bonus(stringResource(R.string.studio_plus_of, stringResource(need), gives)) }
                }
                StudioKind.Badge, StudioKind.Trophy -> Quiet(stringResource(R.string.studio_no_bonus))
                else -> Unit
            }
            if (draft.kind == StudioKind.Snack) {
                CounterRow(R.string.studio_servings, draft.servings.toString(), draft.servings > 1, draft.servings < 10) { up -> model.edit { copy(servings = servings + if (up) 1 else -1) } }
            }
            if (isVillain) {
                CounterRow(R.string.studio_reward, draft.coins.toString(), draft.coins > VILLAIN_COINS.first, draft.coins < VILLAIN_COINS.last) { up ->
                    model.edit { copy(coins = (coins + if (up) 10 else -10).coerceIn(VILLAIN_COINS)) }
                }
            } else {
                CounterRow(R.string.studio_price, draft.coins.toString(), draft.coins > 10, draft.coins < 2000) { up -> model.edit { copy(coins = (coins + if (up) 10 else -10).coerceIn(10, 2000)) } }
            }
        }
        if (isVillain) Quiet(stringResource(R.string.studio_villain_how), Modifier.padding(horizontal = 4.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            SideButton(stringResource(R.string.studio_change), model::change, Modifier.weight(1f), enabled = !state.isBusy)
            if (state.isDrawn) SideButton(stringResource(R.string.studio_new_picture), model::newPicture, Modifier.weight(1f), enabled = !state.isBusy)
        }
    }
}

/** What it is and where it goes. */
@Composable
private fun NewThing.what() = when (kind) {
    StudioKind.Weapon -> stringResource(R.string.studio_sub_weapon)
    StudioKind.HeroGear -> stringResource(R.string.studio_sub_hero)
    StudioKind.PetGear -> stringResource(R.string.studio_sub_pet, stringResource(place.words).lowercase())
    StudioKind.Furniture -> stringResource(R.string.studio_sub_furniture)
    StudioKind.Badge -> stringResource(R.string.studio_sub_badge)
    StudioKind.Trophy -> stringResource(R.string.studio_sub_trophy)
    StudioKind.Toy -> stringResource(R.string.studio_sub_toy)
    else -> stringResource(kind.words)
}

@Composable
private fun Bonus(text: String) = Text(
    text, Modifier.background(MaterialTheme.colorScheme.surfaceContainerHighest, CircleShape).padding(horizontal = 14.dp, vertical = 8.dp),
    color = MaterialTheme.colorScheme.tertiary, style = RowTitle.copy(fontSize = 15.sp),
)

/** Pet gear is tried on a pet; a snack or a toy lies beside one. */
private val BESIDE_A_PET = setOf(StudioKind.PetGear, StudioKind.Snack, StudioKind.Toy)

/** The new thing in the place where the kids will see it. */
@Composable
private fun ItemPreview(state: StudioState, draft: NewThing, isWide: Boolean) {
    if (draft.picture.isEmpty()) return Stage(draft, false)
    val pet = state.pet
    when (draft.kind) {
        StudioKind.HeroGear -> WithKid(state, draft)
        StudioKind.Badge, StudioKind.Trophy -> OnTheShelf(draft)
        StudioKind.Weapon, StudioKind.Villain -> Scene(R.string.studio_in_the_battle, Alignment.TopStart) {
            val isVillain = draft.kind == StudioKind.Villain
            BattleStill(if (isVillain) draft.looks.ifEmpty { listOf(draft.picture) } else emptyList(), draft.picture.takeIf { !isVillain }, Modifier.fillMaxWidth().aspectRatio(1.16f))
        }
        StudioKind.Furniture -> Scene(R.string.studio_in_hq, Alignment.BottomEnd) {
            FurnitureInRoom(draft.hqPlace.spot, draft.picture, pet?.picture, Modifier.fillMaxWidth())
        }
        StudioKind.PetGear, StudioKind.Toy, StudioKind.Snack -> if (pet == null) Stage(draft, false) else OnTheField(draft, pet, isWide)
    }
}

/** A place with its name on it. */
@Composable
private fun Scene(label: Int, at: Alignment, name: String? = null, content: @Composable BoxScope.() -> Unit) = Box(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large)) {
    content()
    Text(
        if (name == null) stringResource(label) else stringResource(label, name),
        Modifier.align(at).padding(10.dp).background(Color(0xD9060E16), CircleShape).padding(horizontal = 14.dp, vertical = 6.dp),
        color = Color.White, style = RowTitle.copy(fontSize = 14.sp),
    )
}

/** Pet gear on the pet, or a toy or a snack beside it, on the field where the pets live. */
@Composable
private fun OnTheField(draft: NewThing, pet: Pet, isWide: Boolean) {
    val isWorn = draft.kind == StudioKind.PetGear
    val (label, at) = when (draft.kind) {
        StudioKind.Snack -> R.string.studio_eats to Alignment.TopStart
        StudioKind.Toy -> R.string.studio_plays to Alignment.TopStart
        else -> R.string.studio_on_pet to Alignment.BottomStart
    }
    Scene(label, at, pet.name) {
        NightField()
        // A tablet has the room to show it large.
        Row(Modifier.fillMaxWidth().padding(top = if (isWide) 40.dp else 24.dp, bottom = if (isWide) 24.dp else 12.dp), Arrangement.Center, Alignment.Bottom) {
            if (!isWorn) WebPicture(draft.picture, null, Modifier.size(if (isWide) 140.dp else 96.dp))
            // GearPlace and GearPart name the same four places.
            DressedPet(pet.picture, if (isWorn) mapOf(GearPart.valueOf(draft.place.name) to draft.picture) else emptyMap(), Modifier.size(if (isWide) 260.dp else 176.dp))
        }
    }
}

private val StudioKind.ideas
    get() = when (this) {
        StudioKind.Weapon -> R.array.studio_ideas_weapon
        StudioKind.HeroGear -> R.array.studio_ideas_hero_gear
        StudioKind.PetGear -> R.array.studio_ideas_pet_gear
        StudioKind.Badge, StudioKind.Trophy -> R.array.studio_ideas_shelf
        StudioKind.Furniture -> R.array.studio_ideas_furniture
        StudioKind.Toy -> R.array.studio_ideas_toy
        StudioKind.Snack -> R.array.studio_ideas_snack
        StudioKind.Villain -> R.array.studio_ideas_villain
    }

private val HqPlace.spot
    get() = when (this) {
        HqPlace.Bed -> HqSpot.Bed
        HqPlace.Desk -> HqSpot.Desk
        HqPlace.PetLounge -> HqSpot.PetSpot
        HqPlace.Rug -> HqSpot.Rug
        HqPlace.Decor -> HqSpot.Light
    }

/** Words to tap: other names for the new thing, or ideas. */
@Composable
private fun Chips(names: List<String>, onPick: (String) -> Unit) = FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp)) {
    names.forEach { name ->
        Box(
            Modifier.heightIn(min = 48.dp).clip(CircleShape).background(MaterialTheme.colorScheme.surfaceContainerHighest)
                .clickable(role = Role.Button) { onPick(name) }.padding(horizontal = 16.dp, vertical = 8.dp),
            Alignment.Center,
        ) { Text(name, style = RowTitle.copy(fontSize = 15.sp)) }
    }
}

/** Small chips that switch the pet in the picture. Only the picture changes. */
@Composable
private fun PetChips(pets: List<Pet>, on: String?, onPick: (String) -> Unit) {
    val name = stringResource(R.string.studio_try_on)
    val colors = MaterialTheme.colorScheme
    FlowRow(Modifier.fillMaxWidth().selectableGroup().semantics { contentDescription = name }, Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp)) {
        pets.forEach { pet ->
            val isOn = pet.id == on
            Box(
                Modifier.heightIn(min = 48.dp).widthIn(min = 56.dp).clip(CircleShape).background(if (isOn) colors.tertiary else colors.surfaceContainerHighest)
                    .selectable(isOn, role = Role.RadioButton) { onPick(pet.id) }.padding(horizontal = 16.dp),
                Alignment.Center,
            ) { Text(pet.name, color = if (isOn) colors.onTertiary else colors.onSurface, style = RowTitle.copy(fontSize = 15.sp), maxLines = 1) }
        }
    }
}

/** A villain as it looks while the teeth get clean. */
@Composable
private fun FourLooks(looks: List<String>) {
    Heading(R.string.studio_looks)
    val says = listOf(R.string.studio_look_1, R.string.studio_look_2, R.string.studio_look_3, R.string.studio_look_4)
    val stages = listOf(R.string.studio_stage_1, R.string.studio_stage_2, R.string.studio_stage_3, R.string.studio_stage_4)
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
        looks.zip(says).forEachIndexed { at, (look, say) ->
            Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                WebPicture(look, stringResource(say), Modifier.fillMaxWidth().aspectRatio(1f).clip(MaterialTheme.shapes.medium).background(MaterialTheme.colorScheme.surfaceContainer).padding(4.dp))
                Quiet(stringResource(stages[at]), Modifier.clearAndSetSemantics {})
            }
        }
    }
}

/** Hero gear on the picture of the kid it is for, or of the first kid when it is for all. */
@Composable
private fun WithKid(state: StudioState, draft: NewThing) {
    val kid = state.kids.find { it.id == draft.heroId } ?: state.kids.firstOrNull() ?: return Stage(draft, false)
    val colors = MaterialTheme.colorScheme
    val label = stringResource(R.string.studio_on_hero, kid.name)
    Column(
        Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(colors.surfaceContainer).padding(16.dp),
        Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally,
    ) {
        Box(Modifier.size(208.dp, 196.dp)) {
            // The first letter stays where there is no picture.
            Box(Modifier.size(180.dp).clip(CircleShape).background(colors.tertiary).clearAndSetSemantics {}, Alignment.Center) {
                Text(kid.name.take(1).uppercase(), color = colors.surface, style = MaterialTheme.typography.displayLarge)
                kid.avatarUrl?.let { HeroPicture(it, Modifier.fillMaxSize()) }
            }
            Box(
                Modifier.align(Alignment.BottomEnd).size(96.dp).background(colors.surfaceContainerHighest, CircleShape).border(3.dp, colors.primary, CircleShape),
                Alignment.Center,
            ) { WebPicture(draft.picture, null, Modifier.size(70.dp)) }
        }
        Text(label, Modifier.background(Color(0xD9060E16), CircleShape).padding(horizontal = 14.dp, vertical = 6.dp), color = Color.White, style = RowTitle.copy(fontSize = 14.sp))
    }
}

/** A badge or a trophy on the shelf it will stand on, between two places that are still free. */
@Composable
private fun OnTheShelf(draft: NewThing) = Scene(R.string.studio_on_shelf, Alignment.BottomStart) {
    Column(
        Modifier.fillMaxWidth().background(Color(0xFF2A5E40)).padding(start = 16.dp, end = 16.dp, top = 48.dp, bottom = 60.dp),
        Arrangement.spacedBy(10.dp), Alignment.CenterHorizontally,
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            FreePlace()
            Box(Modifier.size(96.dp).background(Color(0x6B060E16), CircleShape).border(3.dp, MaterialTheme.colorScheme.primary, CircleShape), Alignment.Center) {
                WebPicture(draft.picture, null, Modifier.size(70.dp))
            }
            FreePlace()
        }
        Box(Modifier.fillMaxWidth(0.9f).height(10.dp).background(Color(0xFFC98A4B), MaterialTheme.shapes.small))
    }
}

@Composable
private fun FreePlace() = Box(Modifier.size(76.dp).background(Color(0x6B060E16), CircleShape), Alignment.Center) {
    Icon(painterResource(R.drawable.studio_plus), null, Modifier.size(24.dp), tint = Color.White)
}

/** Nothing more can be drawn for now, so a ready-made one is offered. The idea stays. */
@Composable
private fun LimitPage(state: StudioState, draft: NewThing, model: StudioViewModel, onBack: () -> Unit, modifier: Modifier) {
    val looks = StudioLook.all.filter { it.kind == draft.kind }
    Frame(stringResource(R.string.studio_new, stringResource(draft.kind.words).lowercase()), onBack, modifier, foot = {
        SideButton(stringResource(R.string.studio_later), model::later, Modifier.weight(1f))
        if (looks.isNotEmpty()) MainButton(stringResource(R.string.studio_use_look), { state.look?.let(model::pick) }, Modifier.weight(1f), enabled = state.look != null)
    }) {
        Panel {
            Text(stringResource(R.string.studio_limit_title), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = RowTitle)
            Quiet(stringResource(R.string.studio_limit_detail))
        }
        if (state.idea.isNotBlank()) Panel { Text(state.idea, style = MaterialTheme.typography.bodyLarge) }
        if (looks.isEmpty()) return@Frame
        Heading(R.string.studio_limit_looks)
        val colors = MaterialTheme.colorScheme
        val title = stringResource(R.string.studio_limit_looks)
        Box(Modifier.selectableGroup().semantics { contentDescription = title }) {
            Tiles(looks, if (LocalDensity.current.fontScale >= 1.5f) 2 else 3) { look ->
                val on = look.id == state.look?.id
                Column(
                    Modifier.fillMaxWidth().heightIn(min = 112.dp).clip(MaterialTheme.shapes.medium).background(colors.surfaceContainerHighest)
                        .border(3.dp, if (on) colors.tertiary else Color.Transparent, MaterialTheme.shapes.medium)
                        .selectable(on, role = Role.RadioButton) { model.choose(look) }.padding(8.dp),
                    Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally,
                ) {
                    if (look.picture.isNotEmpty()) WebPicture(look.picture, null, Modifier.size(72.dp))
                    Text(look.name, style = RowTitle.copy(fontSize = 14.sp), textAlign = TextAlign.Center)
                }
            }
        }
    }
}

@Composable
private fun ChangePage(state: StudioState, draft: NewThing, model: StudioViewModel, onBack: () -> Unit, modifier: Modifier) = Frame(stringResource(R.string.studio_change_title), onBack, modifier, foot = {
    MainButton(stringResource(R.string.studio_done), model::changed, Modifier.weight(1f))
}) {
    // A name picked from the chips is put in the box, which keeps its own text.
    var picks by rememberSaveable { mutableIntStateOf(0) }
    key(picks) { Field(R.string.studio_name, draft.name, 80, state.problems[Words.Name]) { model.edit(Words.Name) { copy(name = it) } } }
    val others = state.names.filter { it != draft.name }
    if (others.isNotEmpty()) Chips(others) { name ->
        model.edit(Words.Name) { copy(name = name) }
        picks++
    }
    Field(R.string.studio_by, draft.madeBy, 40, state.problems[Words.By], R.string.studio_by_example) { model.edit(Words.By) { copy(madeBy = it) } }
    Field(R.string.studio_story, draft.story, 260, state.problems[Words.Story]) { model.edit(Words.Story) { copy(story = it) } }
    Field(if (draft.kind == StudioKind.Villain) R.string.studio_taunt else R.string.studio_voice, draft.voice, 240, state.problems[Words.Voice], isLast = true) { model.edit(Words.Voice) { copy(voice = it) } }
    when (draft.kind) {
        StudioKind.PetGear -> {
            Heading(R.string.studio_worn)
            Choices(R.string.studio_worn, 4, GearPlace.entries, { it == draft.place }, { stringResource(it.words) }) { model.edit { copy(place = it) } }
            Heading(R.string.studio_helps)
            Choices(R.string.studio_helps, 3, GearHelp.entries, { it == draft.help }, { stringResource(it.words) }) { model.edit { copy(help = it) } }
            Percent(R.string.studio_power, draft.percent, 5..50) { model.edit { copy(percent = it) } }
        }
        StudioKind.Weapon, StudioKind.HeroGear -> Percent(R.string.studio_power, draft.percent, 5..50) { model.edit { copy(percent = it) } }
        StudioKind.Badge, StudioKind.Trophy -> Unit
        StudioKind.Furniture -> {
            Heading(R.string.studio_goes)
            Choices(R.string.studio_goes, 2, HqPlace.entries, { it == draft.hqPlace }, { stringResource(it.words) }) { model.edit { copy(hqPlace = it) } }
            Percent(R.string.studio_comfort, draft.percent, 5..50) { model.edit { copy(percent = it) } }
        }
        StudioKind.Toy -> {
            Heading(R.string.studio_need)
            Choices(R.string.studio_need, 2, PetNeed.entries, { it == draft.need }, { stringResource(it.words) }) { model.edit { copy(need = it) } }
            Percent(R.string.studio_amount, draft.percent, 10..50) { model.edit { copy(percent = it) } }
        }
        StudioKind.Snack -> {
            Heading(R.string.studio_bite)
            Percent(R.string.studio_tummy, draft.tummy, 10..60) { model.edit { copy(tummy = it) } }
            Percent(R.string.studio_energy, draft.energy, 0..50) { model.edit { copy(energy = it) } }
            Percent(R.string.studio_joy, draft.happy, 0..50) { model.edit { copy(happy = it) } }
            Counter(R.string.studio_servings, draft.servings.toString(), draft.servings > 1, draft.servings < 10) { up -> model.edit { copy(servings = servings + if (up) 1 else -1) } }
        }
        StudioKind.Villain -> {
            Heading(R.string.studio_battle)
            Choices(R.string.studio_battle, 3, listOf(60, 120, 180), { it == draft.seconds }, { pluralStringResource(R.plurals.studio_minutes, it / 60, it / 60) }) { model.edit { copy(seconds = it) } }
        }
    }
    if (draft.kind != StudioKind.Villain) ForWhom(state, draft, model)
}

@Composable
private fun ForWhom(state: StudioState, draft: NewThing, model: StudioViewModel) {
    if (state.kids.size < 2) return
    Heading(R.string.studio_for)
    val everyone = stringResource(R.string.studio_everyone)
    Choices(R.string.studio_for, 2, listOf(null) + state.kids, { it?.id == draft.heroId }, { it?.name ?: everyone }) { model.edit { copy(heroId = it?.id) } }
}

@Composable
private fun GivePage(state: StudioState, draft: NewThing, model: StudioViewModel, onBack: () -> Unit, modifier: Modifier) = Frame(stringResource(R.string.studio_give), onBack, modifier, foot = {
    SideButton(stringResource(R.string.studio_back_button), onBack, Modifier.weight(1f), enabled = !state.isBusy)
    MainButton(stringResource(if (draft.way == StudioWay.Goal) R.string.studio_set_goal else R.string.studio_give_it), model::give, Modifier.weight(1.6f), busy = state.isBusy)
}, preview = { Stage(draft, false) }) {
    Text(draft.name, Modifier.fillMaxWidth(), style = RowTitle, textAlign = TextAlign.Center)
    Choices(R.string.studio_give, 2, listOf(StudioWay.Gift, StudioWay.Goal), { it == draft.way }, { stringResource(it.words) }) { model.edit { copy(way = it) } }
    if (draft.way == StudioWay.Goal) {
        Heading(R.string.studio_goal_for)
        Choices(R.string.studio_goal_for, 2, state.habits, { it == draft.goalHabit }, { stringResource(it.words) }) { model.edit { copy(goalHabit = it) } }
        Counter(R.string.studio_goal_days, draft.goalDays.toString(), draft.goalDays > 1, draft.goalDays < HabitGoals.MAX_DAYS) { up -> model.edit { copy(goalDays = goalDays + if (up) 1 else -1) } }
        Quiet(stringResource(R.string.studio_goal_how), Modifier.padding(horizontal = 4.dp))
    } else {
        Quiet(stringResource(R.string.studio_gift_how), Modifier.padding(horizontal = 4.dp))
    }
    ForWhom(state, draft, model)
    Said(state.note)
}

@Composable
private fun DonePage(state: StudioState, draft: NewThing, model: StudioViewModel, modifier: Modifier) {
    val isVillain = draft.kind == StudioKind.Villain
    val title = when {
        isVillain -> R.string.studio_in_battle
        draft.way == StudioWay.Shop -> R.string.studio_in_shop
        draft.way == StudioWay.Goal -> R.string.studio_a_goal
        else -> R.string.studio_on_its_way
    }
    val words = when {
        isVillain -> R.string.studio_joined
        draft.way == StudioWay.Shop -> R.string.studio_sold
        draft.way == StudioWay.Goal -> R.string.studio_goal_set
        else -> R.string.studio_given
    }
    Frame(stringResource(title), null, modifier, foot = {
        SideButton(stringResource(R.string.studio_done), model::leave, Modifier.weight(1f))
        MainButton(stringResource(R.string.studio_make_another), { model.start(draft.kind) }, Modifier.weight(1.4f))
    }, preview = { Stage(draft, false) }) {
        Text(
            stringResource(words, KidWords.tidy(draft.name)),
            Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }, style = RowTitle, textAlign = TextAlign.Center,
        )
        ThingsRow(state.made, model::openThings)
    }
}

@Composable
private fun ThingsRow(made: Int, onClick: () -> Unit) = Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer) {
    Row(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick).padding(16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Icon(painterResource(R.drawable.studio_gift), null, Modifier.size(24.dp), tint = MaterialTheme.colorScheme.tertiary)
        Column(Modifier.weight(1f)) {
            Text(stringResource(R.string.studio_things), style = RowTitle)
            Quiet(pluralStringResource(R.plurals.studio_made, made, made))
        }
        Icon(painterResource(R.drawable.studio_next), null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

private val StudioWay.words
    @StringRes get() = when (this) {
        StudioWay.Gift -> R.string.studio_way_now
        StudioWay.Shop -> R.string.studio_way_shop
        StudioWay.Goal -> R.string.studio_way_habit
    }

private val GoalHabit.words
    @StringRes get() = when (this) {
        GoalHabit.BrushTeeth -> R.string.studio_goal_brush_teeth
        GoalHabit.DrinkWater -> R.string.studio_goal_drink_water
        GoalHabit.TidyToys -> R.string.studio_goal_tidy_toys
        GoalHabit.HealthySnack -> R.string.studio_goal_healthy_snack
        GoalHabit.MakeBed -> R.string.studio_goal_make_bed
        GoalHabit.Any -> R.string.studio_goal_any
    }

// Parts

@Composable
private fun Frame(
    title: String, onBack: (() -> Unit)?, modifier: Modifier, foot: (@Composable RowScope.() -> Unit)? = null,
    /** On a tablet it stands on the left, and above the rest otherwise. */
    preview: (@Composable (isWide: Boolean) -> Unit)? = null, content: @Composable ColumnScope.() -> Unit,
) = BoxWithConstraints(modifier.fillMaxSize().imePadding()) {
    val isWide = preview != null && maxWidth >= 840.dp && LocalDensity.current.fontScale < 1.5f
    Column(Modifier.fillMaxSize()) {
        if (isWide) {
            PageHeader(title, onBack = onBack)
            Row(Modifier.weight(1f).padding(horizontal = 16.dp), Arrangement.spacedBy(24.dp)) {
                Column(Modifier.weight(0.56f).verticalScroll(rememberScrollState())) { preview?.invoke(true) }
                Column(Modifier.weight(0.44f).verticalScroll(rememberScrollState()).padding(bottom = 24.dp), Arrangement.spacedBy(14.dp), content = content)
            }
        } else {
            ScrollingPage(Modifier.weight(1f)) {
                PageHeader(title, onBack = onBack)
                Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 24.dp), Arrangement.spacedBy(14.dp)) {
                    preview?.invoke(false)
                    content()
                }
            }
        }
        if (foot != null) Surface(color = MaterialTheme.colorScheme.surfaceContainerLow) {
            Box(Modifier.fillMaxWidth(), if (isWide) Alignment.CenterEnd else Alignment.Center) {
                Row(Modifier.widthIn(max = if (isWide) 520.dp else 640.dp).padding(horizontal = 16.dp, vertical = 12.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically, foot)
            }
        }
    }
}

@Composable
private fun Stage(draft: NewThing, isPainting: Boolean) {
    val glow = if (draft.kind == StudioKind.PetGear) Color(draft.color.toColorInt()) else MaterialTheme.colorScheme.tertiary
    Box(Modifier.fillMaxWidth().heightIn(min = 180.dp).clip(MaterialTheme.shapes.large).background(MaterialTheme.colorScheme.surfaceContainer), Alignment.Center) {
        Box(Modifier.size(164.dp).background(glow.copy(alpha = 0.22f), CircleShape))
        if (draft.picture.isEmpty()) {
            Icon(painterResource(draft.kind.icon), null, Modifier.size(84.dp), tint = glow)
        } else {
            WebPicture(draft.picture, null, Modifier.size(150.dp))
        }
        if (isPainting) CircularProgressIndicator()
    }
}

@Composable
private fun Said(note: Note?) {
    if (note != null) Notice(note.words(), isError = note.isError)
}

@Composable
private fun Note.words() = if (name == null) stringResource(text) else stringResource(text, name)

@Composable
private fun Heading(@StringRes text: Int) =
    Text(stringResource(text), Modifier.padding(horizontal = 4.dp).semantics { heading() }, style = MaterialTheme.typography.titleLarge.copy(fontSize = 18.sp))

@Composable
private fun <T> Tiles(all: List<T>, columns: Int, isLevel: Boolean = false, tile: @Composable (T) -> Unit) = Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    all.chunked(columns).forEach { row ->
        Row(if (isLevel) Modifier.height(IntrinsicSize.Min) else Modifier, Arrangement.spacedBy(8.dp)) {
            row.forEach { Box(if (isLevel) Modifier.weight(1f).fillMaxHeight() else Modifier.weight(1f)) { tile(it) } }
            repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
        }
    }
}

@Composable
private fun <T> Choices(@StringRes title: Int, columns: Int, all: List<T>, isOn: (T) -> Boolean, text: @Composable (T) -> String, onPick: (T) -> Unit) {
    val name = stringResource(title)
    val colors = MaterialTheme.colorScheme
    // Half as many side by side in very large text, so that no name is cut.
    val across = if (LocalDensity.current.fontScale >= 1.5f) (columns + 1) / 2 else columns
    Box(Modifier.selectableGroup().semantics { contentDescription = name }) {
        Tiles(all, across) { one ->
            val on = isOn(one)
            Box(
                Modifier.fillMaxWidth().heightIn(min = 52.dp).clip(MaterialTheme.shapes.medium).background(if (on) colors.tertiary else colors.surfaceContainerHighest)
                    .selectable(on, role = Role.RadioButton) { onPick(one) }.padding(horizontal = 8.dp, vertical = 6.dp),
                Alignment.Center,
            ) { Text(text(one), color = if (on) colors.onTertiary else colors.onSurface, style = RowTitle.copy(fontSize = 15.sp), textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis) }
        }
    }
}

@Composable
private fun Counter(@StringRes title: Int, value: String, canLess: Boolean, canMore: Boolean, onTurn: (Boolean) -> Unit) = Panel { CounterRow(title, value, canLess, canMore, onTurn) }

@Composable
private fun CounterRow(@StringRes title: Int, value: String, canLess: Boolean, canMore: Boolean, onTurn: (Boolean) -> Unit) {
    val name = stringResource(title)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(name, Modifier.weight(1f), style = RowTitle)
        val quiet = IconButtonDefaults.filledTonalIconButtonColors(MaterialTheme.colorScheme.surfaceContainerHighest, MaterialTheme.colorScheme.onSurface)
        FilledTonalIconButton({ onTurn(false) }, Modifier.size(48.dp), canLess, MaterialTheme.shapes.medium, quiet) { Icon(painterResource(R.drawable.studio_minus), stringResource(R.string.studio_less, name), Modifier.size(20.dp)) }
        Text(value, Modifier.widthIn(min = 56.dp).semantics { liveRegion = LiveRegionMode.Polite }, style = RowTitle, textAlign = TextAlign.Center)
        FilledTonalIconButton({ onTurn(true) }, Modifier.size(48.dp), canMore, MaterialTheme.shapes.medium, quiet) { Icon(painterResource(R.drawable.studio_plus), stringResource(R.string.studio_more, name), Modifier.size(20.dp)) }
    }
}

@Composable
private fun Percent(@StringRes title: Int, value: Int, range: IntRange, onChange: (Int) -> Unit) =
    Counter(title, stringResource(R.string.studio_percent, value), value > range.first, value < range.last) { up -> onChange((value + if (up) 5 else -5).coerceIn(range)) }

/** Keeps its own text, because a fast keyboard would lose letters on the way through the view model. */
@Composable
private fun Field(@StringRes label: Int, value: String, max: Int, problem: Note? = null, @StringRes example: Int? = null, isLast: Boolean = false, onType: (String) -> Unit) {
    var text by rememberSaveable { mutableStateOf(value) }
    val name = stringResource(label)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(name, Modifier.padding(horizontal = 4.dp), style = RowTitle)
        OutlinedTextField(
            text,
            {
                text = it.take(max)
                onType(text)
            },
            Modifier.fillMaxWidth().semantics { contentDescription = name },
            placeholder = example?.let { { Text(stringResource(it), maxLines = 1) } },
            isError = problem != null, supportingText = problem?.let { { Text(it.words()) } },
            keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences, imeAction = if (isLast) ImeAction.Done else ImeAction.Next),
            maxLines = 4, shape = MaterialTheme.shapes.medium,
        )
    }
}

private val GearPlace.words
    @StringRes get() = when (this) {
        GearPlace.Head -> R.string.studio_head
        GearPlace.Back -> R.string.studio_back
        GearPlace.Chest -> R.string.studio_chest
        GearPlace.Feet -> R.string.studio_feet
    }

private val GearHelp.words
    @StringRes get() = when (this) {
        GearHelp.Hits -> R.string.studio_hits
        GearHelp.Coins -> R.string.studio_habit_coins
        GearHelp.Xp -> R.string.studio_xp
    }

private val HqPlace.words
    @StringRes get() = when (this) {
        HqPlace.Bed -> R.string.studio_bed
        HqPlace.Desk -> R.string.studio_desk
        HqPlace.PetLounge -> R.string.studio_lounge
        HqPlace.Rug -> R.string.studio_rug
        HqPlace.Decor -> R.string.studio_decor
    }

private val PetNeed.words
    @StringRes get() = when (this) {
        PetNeed.Joy -> R.string.studio_joy
        PetNeed.Energy -> R.string.studio_energy
        PetNeed.Hunger -> R.string.studio_tummy
        PetNeed.All -> R.string.studio_all_needs
    }

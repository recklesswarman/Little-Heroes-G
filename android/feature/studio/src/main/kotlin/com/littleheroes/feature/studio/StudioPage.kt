package com.littleheroes.feature.studio

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia.ImageOnly
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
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
import com.littleheroes.core.contract.HabitGoals
import com.littleheroes.core.data.GearHelp
import com.littleheroes.core.data.GearPlace
import com.littleheroes.core.data.GoalHabit
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.HqPlace
import com.littleheroes.core.data.NewThing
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
import com.littleheroes.core.pictures.WebPicture
import kotlinx.coroutines.launch
import java.io.IOException

/** Parents make something just for their kids. Handles its own Back inside. */
@Composable
fun RewardStudioPage(services: HeroServices, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val model = viewModel { StudioViewModel(services, System::currentTimeMillis) }
    val state by model.state.collectAsStateWithLifecycle()
    var isAsking by remember { mutableStateOf(false) }
    val back = { if (state.step == Step.Idea) isAsking = true else if (!model.back()) onBack() }
    BackHandler(enabled = state.step != Step.Kinds, onBack = back)
    val draft = state.draft
    // A new page starts at its top.
    key(state.step) {
        when {
            state.step == Step.Things -> ThingsPage(services, back, modifier)
            state.step == Step.Kinds || draft == null -> KindsPage(state, model, onBack, modifier)
            state.step == Step.Idea -> IdeaPage(state, draft, model, back, modifier)
            state.step == Step.Look -> LookPage(state, draft, model, back, modifier)
            state.step == Step.Details -> DetailsPage(state, draft, model, back, modifier)
            else -> GivePage(state, draft, model, back, modifier)
        }
    }
    if (isAsking) {
        AlertDialog(
            onDismissRequest = { isAsking = false },
            title = { Text(stringResource(R.string.studio_leave_question)) },
            text = { Text(stringResource(R.string.studio_leave_detail), style = MaterialTheme.typography.bodyLarge) },
            confirmButton = { TextButton({ isAsking = false; model.back() }) { Text(stringResource(R.string.studio_leave_yes)) } },
            dismissButton = { TextButton({ isAsking = false }) { Text(stringResource(R.string.studio_leave_no)) } },
        )
    }
}

private class KindWords(@param:StringRes val about: Int, @param:DrawableRes val icon: Int)

private val KINDS = mapOf(
    StudioKind.Weapon to KindWords(R.string.studio_weapon_for, R.drawable.studio_weapon),
    StudioKind.PetGear to KindWords(R.string.studio_pet_gear_for, R.drawable.studio_gear),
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
    Tiles(KINDS.entries.toList(), 2) { (kind, words) ->
        Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer) {
            Column(Modifier.fillMaxWidth().clickable(role = Role.Button) { model.start(kind) }.heightIn(min = 112.dp).padding(16.dp), Arrangement.spacedBy(6.dp)) {
                Icon(painterResource(words.icon), null, Modifier.size(32.dp), tint = MaterialTheme.colorScheme.tertiary)
                Text(stringResource(kind.words), style = RowTitle)
                Quiet(stringResource(words.about))
            }
        }
    }
    Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer) {
        Row(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = model::openThings).padding(16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(stringResource(R.string.studio_things), style = RowTitle)
                Quiet(pluralStringResource(R.plurals.studio_made, state.made, state.made))
            }
            Icon(painterResource(R.drawable.studio_next), null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun IdeaPage(state: StudioState, draft: NewThing, model: StudioViewModel, onBack: () -> Unit, modifier: Modifier) {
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
    Frame(stringResource(R.string.studio_idea), onBack, modifier, foot = {
        MainButton(stringResource(if (state.hasLook) R.string.studio_next_look else R.string.studio_next_details), model::next, Modifier.weight(1f), enabled = !state.isPainting)
    }) {
        Stage(draft, state.isPainting)
        Field(R.string.studio_idea_label, state.idea, 200, state.problems[Words.Idea], R.string.studio_idea_example, isLast = true) { model.typeIdea(it) }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            SideButton(stringResource(R.string.studio_photo), { pick.launch(PickVisualMediaRequest(ImageOnly)) }, Modifier.weight(1f), icon = R.drawable.studio_photo)
            MainButton(stringResource(R.string.studio_make), model::make, Modifier.weight(1f), enabled = state.idea.isNotBlank(), busy = state.isPainting)
        }
        if (state.isPainting) Quiet(stringResource(R.string.studio_making), Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        Said(state.note)
        Quiet(stringResource(R.string.studio_make_how), Modifier.padding(horizontal = 4.dp))
        Heading(R.string.studio_ready)
        Choices(R.string.studio_ready, 2, StudioLook.all.filter { it.kind == draft.kind }, { it.id == draft.lookId }, { it.name }, model::pick)
    }
}

private val COLORS = listOf("#ef4444", "#10b981", "#06b6d4", "#3b82f6", "#f59e0b", "#f97316", "#fbbf24", "#334155")
private val GLOWS = listOf("none", "electric", "fire", "stardust", "cosmic", "wind")

@Composable
private fun LookPage(state: StudioState, draft: NewThing, model: StudioViewModel, onBack: () -> Unit, modifier: Modifier) = Frame(stringResource(R.string.studio_look), onBack, modifier, foot = {
    MainButton(stringResource(R.string.studio_next_details), model::next, Modifier.weight(1f))
}) {
    Stage(draft, false)
    if (draft.kind == StudioKind.PetGear) {
        Heading(R.string.studio_worn)
        Choices(R.string.studio_worn, 4, GearPlace.entries, { it == draft.place }, { stringResource(it.words) }) { model.edit { copy(place = it) } }
        Heading(R.string.studio_color)
        val names = stringArrayResource(R.array.studio_colors)
        val title = stringResource(R.string.studio_color)
        Column(Modifier.selectableGroup().semantics { contentDescription = title }, Arrangement.spacedBy(8.dp)) {
            COLORS.indices.chunked(4).forEach { row ->
                Row(Modifier.fillMaxWidth(), Arrangement.SpaceAround) {
                    row.forEach { i ->
                        val isOn = COLORS[i] == draft.color
                        Box(
                            Modifier.size(52.dp).clip(CircleShape).border(4.dp, if (isOn) MaterialTheme.colorScheme.onSurface else Color.Transparent, CircleShape)
                                .selectable(isOn, role = Role.RadioButton) { model.edit { copy(color = COLORS[i]) } }.semantics { contentDescription = names[i] }
                                .padding(8.dp).background(Color(COLORS[i].toColorInt()), CircleShape),
                        )
                    }
                }
            }
        }
        Heading(R.string.studio_glow)
        val glows = stringArrayResource(R.array.studio_glows)
        Choices(R.string.studio_glow, 3, GLOWS, { it == draft.glow }, { glows[GLOWS.indexOf(it)] }) { model.edit { copy(glow = it) } }
    }
    if (draft.kind == StudioKind.Furniture) {
        Heading(R.string.studio_goes)
        Choices(R.string.studio_goes, 2, HqPlace.entries, { it == draft.hqPlace }, { stringResource(it.words) }) { model.edit { copy(hqPlace = it) } }
    }
    Said(state.note)
}

@Composable
private fun DetailsPage(state: StudioState, draft: NewThing, model: StudioViewModel, onBack: () -> Unit, modifier: Modifier) = Frame(stringResource(R.string.studio_details), onBack, modifier, foot = {
    MainButton(stringResource(R.string.studio_next_give), model::next, Modifier.weight(1f))
}) {
    Field(R.string.studio_name, draft.name, 80, state.problems[Words.Name]) { model.edit(Words.Name) { copy(name = it) } }
    if (draft.kind == StudioKind.PetGear) {
        Heading(R.string.studio_helps)
        Choices(R.string.studio_helps, 3, GearHelp.entries, { it == draft.help }, { stringResource(it.words) }) { model.edit { copy(help = it) } }
    }
    when (draft.kind) {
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
        StudioKind.Toy -> {
            Heading(R.string.studio_need)
            Choices(R.string.studio_need, 2, PetNeed.entries, { it == draft.need }, { stringResource(it.words) }) { model.edit { copy(need = it) } }
            Percent(R.string.studio_amount, draft.percent, 10..50) { model.edit { copy(percent = it) } }
        }
        else -> Percent(if (draft.kind == StudioKind.Furniture) R.string.studio_comfort else R.string.studio_power, draft.percent, 5..50) { model.edit { copy(percent = it) } }
    }
    Field(R.string.studio_story, draft.story, 260, state.problems[Words.Story]) { model.edit(Words.Story) { copy(story = it) } }
    Field(if (draft.kind == StudioKind.Villain) R.string.studio_taunt else R.string.studio_voice, draft.voice, 240, state.problems[Words.Voice]) { model.edit(Words.Voice) { copy(voice = it) } }
    Field(R.string.studio_by, draft.madeBy, 40, state.problems[Words.By], R.string.studio_by_example, isLast = true) { model.edit(Words.By) { copy(madeBy = it) } }
}

@Composable
private fun GivePage(state: StudioState, draft: NewThing, model: StudioViewModel, onBack: () -> Unit, modifier: Modifier) = Frame(stringResource(R.string.studio_give), onBack, modifier, foot = {
    val words = when {
        draft.kind == StudioKind.Villain -> R.string.studio_send_it
        draft.way == StudioWay.Shop -> R.string.studio_sell_it
        draft.way == StudioWay.Goal -> R.string.studio_set_goal
        else -> R.string.studio_give_it
    }
    MainButton(stringResource(words), model::give, Modifier.weight(1f), busy = state.isBusy)
}) {
    Stage(draft, false)
    Text(draft.name, Modifier.fillMaxWidth(), style = RowTitle, textAlign = TextAlign.Center)
    if (draft.kind == StudioKind.Villain) {
        Quiet(stringResource(R.string.studio_villain_how), Modifier.padding(horizontal = 4.dp))
        Counter(R.string.studio_reward, draft.coins.toString(), draft.coins > VILLAIN_COINS.first, draft.coins < VILLAIN_COINS.last) { up ->
            model.edit { copy(coins = (coins + if (up) 10 else -10).coerceIn(VILLAIN_COINS)) }
        }
    } else {
        Delivery(state, draft, model)
    }
    if (state.kids.size > 1) {
        Heading(R.string.studio_for)
        val everyone = stringResource(R.string.studio_everyone)
        Choices(R.string.studio_for, 2, listOf(null) + state.kids, { it?.id == draft.heroId }, { it?.name ?: everyone }) { model.edit { copy(heroId = it?.id) } }
    }
    Said(state.note)
}

@Composable
private fun Delivery(state: StudioState, draft: NewThing, model: StudioViewModel) {
    Heading(R.string.studio_how)
    Choices(R.string.studio_how, 1, StudioWay.entries, { it == draft.way }, { stringResource(it.words) }) { model.edit { copy(way = it) } }
    if (draft.way == StudioWay.Shop) {
        Counter(R.string.studio_price, draft.coins.toString(), draft.coins > 10, draft.coins < 2000) { up -> model.edit { copy(coins = (coins + if (up) 10 else -10).coerceIn(10, 2000)) } }
    }
    if (draft.way == StudioWay.Goal) {
        Heading(R.string.studio_goal_for)
        Choices(R.string.studio_goal_for, 2, state.habits, { it == draft.goalHabit }, { stringResource(it.words) }) { model.edit { copy(goalHabit = it) } }
        Counter(R.string.studio_goal_days, draft.goalDays.toString(), draft.goalDays > 1, draft.goalDays < HabitGoals.MAX_DAYS) { up -> model.edit { copy(goalDays = goalDays + if (up) 1 else -1) } }
        Quiet(stringResource(R.string.studio_goal_how), Modifier.padding(horizontal = 4.dp))
    }
}

private val StudioWay.words
    @StringRes get() = when (this) {
        StudioWay.Gift -> R.string.studio_way_gift
        StudioWay.Shop -> R.string.studio_way_shop
        StudioWay.Goal -> R.string.studio_way_goal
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
private fun Frame(title: String, onBack: () -> Unit, modifier: Modifier, foot: (@Composable RowScope.() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    Column(modifier.fillMaxSize().imePadding()) {
        ScrollingPage(Modifier.weight(1f)) {
            PageHeader(title, onBack = onBack)
            Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 24.dp), Arrangement.spacedBy(14.dp), content = content)
        }
        if (foot != null) Surface(color = MaterialTheme.colorScheme.surfaceContainerLow) {
            Box(Modifier.fillMaxWidth(), Alignment.Center) {
                Row(Modifier.widthIn(max = 640.dp).padding(horizontal = 16.dp, vertical = 12.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically, foot)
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
            Icon(painterResource(KINDS.getValue(draft.kind).icon), null, Modifier.size(84.dp), tint = glow)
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
private fun <T> Tiles(all: List<T>, columns: Int, tile: @Composable (T) -> Unit) = Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    all.chunked(columns).forEach { row ->
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            row.forEach { Box(Modifier.weight(1f)) { tile(it) } }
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
private fun Counter(@StringRes title: Int, value: String, canLess: Boolean, canMore: Boolean, onTurn: (Boolean) -> Unit) = Panel {
    val name = stringResource(title)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(name, Modifier.weight(1f), style = RowTitle)
        FilledTonalIconButton({ onTurn(false) }, Modifier.size(48.dp), canLess) { Icon(painterResource(R.drawable.studio_minus), stringResource(R.string.studio_less, name), Modifier.size(20.dp)) }
        Text(value, Modifier.widthIn(min = 56.dp).semantics { liveRegion = LiveRegionMode.Polite }, style = RowTitle, textAlign = TextAlign.Center)
        FilledTonalIconButton({ onTurn(true) }, Modifier.size(48.dp), canMore) { Icon(painterResource(R.drawable.studio_plus), stringResource(R.string.studio_more, name), Modifier.size(20.dp)) }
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
        GearHelp.Speed -> R.string.studio_speed
        GearHelp.Defense -> R.string.studio_defense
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

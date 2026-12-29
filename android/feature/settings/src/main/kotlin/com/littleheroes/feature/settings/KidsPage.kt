package com.littleheroes.feature.settings

import androidx.activity.compose.BackHandler
import androidx.annotation.StringRes
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.isSensitiveData
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.data.FamilyKid
import com.littleheroes.core.data.ProfileChange
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Parent
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.SideButton

private const val LIST = ""
private const val HOUSEHOLD = "household"
private const val ADD_PARENT = "add-parent"
private const val ADD_KID = "add"
private const val JOIN = "join"
private const val BALANCE = "balance"
private const val LEARNING = "learning"
private const val LIKES = "likes"
private const val PICTURE = "picture"

/** The parent's "Kids and household": the list, each kid, and the household with its parents. Handles its own Back. Starts with [kidId]'s page when there is one. */
@Composable
fun KidsPage(services: HeroServices, onBack: () -> Unit, modifier: Modifier = Modifier, kidId: String? = null) {
    val model = viewModel { KidsViewModel(services) }
    val state by model.state.collectAsStateWithLifecycle()
    // "", "household", "add-parent", "add", "add:likes", or a kid's ID with the page after it.
    var open by rememberSaveable { mutableStateOf(kidId ?: LIST) }
    val goTo = { page: String ->
        model.leftPage()
        open = page
    }
    val first = open.substringBefore(':')
    val part = open.substringAfter(':', "")
    val up = {
        goTo(if (part.isNotEmpty()) first else if (open == ADD_PARENT || open == JOIN) HOUSEHOLD else LIST)
    }
    BackHandler(enabled = open != LIST, onBack = up)
    when (first) {
        LIST -> KidList(state, model::retry, goTo, onBack, modifier)
        HOUSEHOLD -> HouseholdPage(state, model, { goTo(ADD_PARENT) }, { goTo(JOIN) }, up, modifier)
        JOIN -> JoinPage(state, model, up, modifier)
        ADD_PARENT -> AddParentPage(state, model, up, modifier)
        ADD_KID -> when (part) {
            PICTURE -> PicturePage(state.draft.avatar, { avatar -> model.draft { it.copy(avatar = avatar) }; up() }, up, modifier)
            LIKES -> LikesPage(state.draft.habits, state.draft.interests, state.busy, state.note, { habits, interests ->
                model.draft { it.copy(habits = habits, interests = interests) }
                up()
            }, up, modifier)
            else -> AddKidPage(state, model, { goTo("$ADD_KID:$it") }, up, modifier)
        }
        else -> {
            val row = state.kids.value?.find { it.kid.kid.id == first }
            if (row == null) {
                // Removed, here or on another phone.
                if (state.kids.value != null) LaunchedEffect(Unit) { goTo(LIST) }
                SettingsPage(stringResource(R.string.kids_title), up, modifier) { Panel { NotReady(state.kids, model::retry) } }
            } else {
                when (part) {
                    BALANCE -> BalancePage(state, model, row.kid, up, modifier)
                    LEARNING -> LearningPage(state, model, row, up, modifier)
                    LIKES -> LikesPage(row.kid.habits, row.kid.interests, state.busy, state.note, { habits, interests ->
                        model.saveProfile(row.kid, ProfileChange(habits = habits, interests = interests))
                    }, up, modifier)
                    PICTURE -> PicturePage(row.kid.savedAvatar, { avatar ->
                        model.saveProfile(row.kid, ProfileChange(avatar = avatar))
                        up()
                    }, up, modifier)
                    else -> KidPage(state, model, row, { goTo("$first:$it") }, up, modifier)
                }
            }
        }
    }
}

@Composable
private fun KidList(state: KidsState, onRetry: () -> Unit, onOpen: (String) -> Unit, onBack: () -> Unit, modifier: Modifier) {
    SettingsPage(stringResource(R.string.kids_title), onBack, modifier) {
        state.note?.let { Message(it) }
        val kids = state.kids.value
        if (kids == null) {
            Panel { NotReady(state.kids, onRetry) }
            return@SettingsPage
        }
        if (kids.isEmpty()) Hint(stringResource(R.string.kids_none))
        kids.forEachIndexed { index, row -> KidCard(row, index) { onOpen(row.kid.kid.id) } }
        MainButton(stringResource(R.string.kids_add), { onOpen(ADD_KID) }, Modifier.fillMaxWidth())
        Text(stringResource(R.string.kids_family), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
        Panel {
            val parents = state.household.value?.parents?.size
            LinkRow(
                stringResource(R.string.household_title),
                parents?.let { stringResource(R.string.household_parents_count, it) },
            ) { onOpen(HOUSEHOLD) }
        }
    }
}

@Composable
private fun KidCard(row: KidRow, index: Int, onOpen: () -> Unit) = Panel(Modifier.clickable(role = Role.Button, onClick = onOpen)) {
    val kid = row.kid
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        KidLetter(kid.kid.name, index)
        Column(Modifier.weight(1f)) {
            Text(kid.kid.name, style = MaterialTheme.typography.titleLarge)
            if (kid.title.isNotBlank()) Quiet(kid.title)
        }
    }
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        // With large text there are two in a row, so no word or number breaks.
        val isNarrow = maxWidth / LocalDensity.current.fontScale < 240.dp
        FlowRow(
            Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Arrangement.spacedBy(8.dp),
            maxItemsInEachRow = if (isNarrow) 2 else 4,
        ) {
            val place = if (isNarrow) Modifier.weight(1f) else Modifier
            Fact(R.string.kids_level, kid.level.toLong(), place)
            Fact(R.string.kids_streak, kid.streak, place)
            Fact(R.string.kids_coins, kid.wallet.coins, place)
            Fact(R.string.kids_points, kid.wallet.goldPoints, place)
        }
    }
    Quiet(stringResource(R.string.kids_learning, stringResource(row.level.label)))
}

@Composable
private fun Fact(@StringRes name: Int, value: Long, modifier: Modifier) =
    Column(modifier.semantics(mergeDescendants = true) {}, horizontalAlignment = Alignment.CenterHorizontally) {
        Text(value.toString(), style = MaterialTheme.typography.titleLarge)
        Quiet(stringResource(name))
    }

@Composable
internal fun Quiet(text: String) =
    Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)

@Composable
internal fun LinkRow(title: String, detail: String?, onClick: () -> Unit) =
    Column(
        Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick).heightIn(min = 52.dp).padding(vertical = 6.dp),
        verticalArrangement = Arrangement.Center,
    ) {
        Text(title, style = RowTitle)
        if (detail != null) Quiet(detail)
    }

internal val LearningLevel.label
    @StringRes get() = when (this) {
        LearningLevel.Easy -> R.string.level_easy
        LearningLevel.Medium -> R.string.level_medium
        LearningLevel.Hard -> R.string.level_hard
    }

@Composable
private fun BalancePage(state: KidsState, model: KidsViewModel, kid: FamilyKid, onBack: () -> Unit, modifier: Modifier) {
    // What the parent is changing from stays put while they change it.
    val start = remember(kid.wallet) { kid }
    var coins by remember(start) { mutableLongStateOf(start.wallet.coins) }
    var points by remember(start) { mutableLongStateOf(start.wallet.goldPoints) }
    var level by remember(start) { mutableIntStateOf(start.level) }

    SettingsPage(stringResource(R.string.kids_balances), onBack, modifier) {
        Hint(kid.kid.name)
        Panel {
            Stepper(R.string.kids_coins, coins, COINS_STEP) { coins = it }
            Stepper(R.string.kids_points, points, POINTS_STEP) { points = it }
            Stepper(R.string.kids_level, level.toLong(), 1, min = 1) { level = it.toInt() }
        }
        state.note?.let { Message(it) }
        val changed = coins != start.wallet.coins || points != start.wallet.goldPoints || level != start.level
        MainButton(
            stringResource(R.string.kids_save), { model.setBalances(start, coins, points, level) },
            Modifier.fillMaxWidth(), enabled = changed, busy = state.busy,
        )
    }
}

@Composable
internal fun Stepper(@StringRes name: Int, value: Long, step: Long, min: Long = 0, onChange: (Long) -> Unit) {
    val label = stringResource(name)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(label, Modifier.weight(1f), style = RowTitle)
        SideButton(
            stringResource(R.string.kids_less), { onChange((value - step).coerceAtLeast(min)) },
            enabled = value > min, spoken = stringResource(R.string.kids_less_of, label),
        )
        Text(value.toString(), Modifier.widthIn(min = 48.dp), style = MaterialTheme.typography.titleLarge)
        SideButton(stringResource(R.string.kids_more), { onChange(value + step) }, spoken = stringResource(R.string.kids_more_of, label))
    }
}

@Composable
internal fun Question(
    title: String,
    detail: String,
    yes: String,
    onYes: () -> Unit,
    onNo: () -> Unit,
    no: String = stringResource(R.string.kids_keep),
) = AlertDialog(
    onDismissRequest = onNo,
    title = { Text(title) },
    text = { Text(detail, style = MaterialTheme.typography.bodyLarge) },
    confirmButton = { TextButton(onYes) { Text(yes, color = MaterialTheme.colorScheme.error) } },
    dismissButton = { TextButton(onNo) { Text(no) } },
)

@Composable
private fun HouseholdPage(state: KidsState, model: KidsViewModel, onAdd: () -> Unit, onJoin: () -> Unit, onBack: () -> Unit, modifier: Modifier) {
    var removing by remember { mutableStateOf<Parent?>(null) }
    val clipboard = LocalClipboardManager.current
    var copied by remember { mutableStateOf(false) }
    SettingsPage(stringResource(R.string.household_title), onBack, modifier) {
        val household = state.household.value
        if (household == null) {
            Panel { NotReady(state.household, model::retry) }
            return@SettingsPage
        }
        Panel {
            // Screen readers say it; other accessibility services don't get it.
            Text(household.code, Modifier.semantics { isSensitiveData = true }, style = MaterialTheme.typography.headlineMedium)
            Quiet(stringResource(R.string.household_code))
            SideButton(stringResource(if (copied) R.string.household_copied else R.string.household_copy), {
                clipboard.setText(AnnotatedString(household.code))
                copied = true
            })
        }
        Text(stringResource(R.string.household_parents), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
        state.note?.let { Message(it) }
        Panel {
            household.parents.forEachIndexed { index, parent ->
                if (index > 0) Divider()
                val isMe = parent.email.equals(state.email, ignoreCase = true)
                Column {
                    Text(if (isMe) stringResource(R.string.household_you, parent.name) else parent.name, style = RowTitle)
                    Quiet(parent.email)
                    if (parent.isPending) Quiet(stringResource(R.string.household_pending))
                    if (parent.isOwner) Quiet(stringResource(R.string.household_owner))
                    if (!isMe && !parent.isOwner) {
                        SideButton(
                            stringResource(R.string.household_remove), { removing = parent },
                            enabled = !state.busy, spoken = stringResource(R.string.household_remove_spoken, parent.name),
                        )
                    }
                }
            }
        }
        MainButton(stringResource(R.string.household_add), onAdd, Modifier.fillMaxWidth())
        SideButton(stringResource(R.string.join_another_title), onJoin, Modifier.fillMaxWidth())
    }
    removing?.let { parent ->
        Question(
            title = stringResource(R.string.household_remove_question, parent.name),
            detail = stringResource(R.string.household_remove_detail),
            yes = stringResource(R.string.household_remove),
            onYes = {
                removing = null
                model.removeParent(parent)
            },
            onNo = { removing = null },
        )
    }
}

@Composable
private fun AddParentPage(state: KidsState, model: KidsViewModel, onBack: () -> Unit, modifier: Modifier) {
    var name by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    val before = rememberSaveable { state.done }
    SettingsPage(stringResource(R.string.household_add), onBack, modifier) {
        if (state.done > before) {
            state.note?.let { Message(it) }
            Hint(stringResource(R.string.household_how_to_join, email.trim()))
            MainButton(stringResource(R.string.household_done), onBack, Modifier.fillMaxWidth())
            return@SettingsPage
        }
        OutlinedTextField(name, { name = it.take(80) }, Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.household_name)) }, singleLine = true)
        OutlinedTextField(
            email, { email = it.take(254) }, Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.household_email)) },
            singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
        )
        Hint(stringResource(R.string.household_add_detail))
        state.note?.let { Message(it) }
        MainButton(
            stringResource(R.string.household_add_yes), { model.addParent(email, name) },
            Modifier.fillMaxWidth(), enabled = email.isNotBlank(), busy = state.busy,
        )
    }
}

@Composable
private fun JoinPage(state: KidsState, model: KidsViewModel, onBack: () -> Unit, modifier: Modifier) {
    var code by rememberSaveable { mutableStateOf("") }
    var invite by rememberSaveable { mutableStateOf("") }
    var asking by rememberSaveable { mutableStateOf(false) }
    val before = rememberSaveable { state.done }
    SettingsPage(stringResource(R.string.join_another_title), onBack, modifier) {
        if (state.done > before) {
            state.note?.let { Message(it) }
            MainButton(stringResource(R.string.household_done), onBack, Modifier.fillMaxWidth())
            return@SettingsPage
        }
        Hint(stringResource(R.string.join_warning))
        OutlinedTextField(
            code, { code = it.uppercase().take(CODE_LENGTH) }, Modifier.fillMaxWidth(),
            label = { Text(stringResource(R.string.household_code)) }, singleLine = true,
        )
        OutlinedTextField(
            invite, { invite = it.take(INVITE_LENGTH) }, Modifier.fillMaxWidth(),
            label = { Text(stringResource(R.string.join_invite)) }, singleLine = true,
        )
        state.note?.let { Message(it) }
        MainButton(stringResource(R.string.join_yes), { asking = true }, Modifier.fillMaxWidth(), enabled = code.isNotBlank(), busy = state.busy)
    }
    if (asking) {
        Question(
            title = stringResource(R.string.join_question, code.trim()),
            detail = stringResource(R.string.join_warning),
            yes = stringResource(R.string.join_yes),
            onYes = {
                asking = false
                model.joinHousehold(code, invite)
            },
            onNo = { asking = false },
            no = stringResource(R.string.join_stay),
        )
    }
}

private const val CODE_LENGTH = 40
private const val INVITE_LENGTH = 80
private const val COINS_STEP = 10L
private const val POINTS_STEP = 5L

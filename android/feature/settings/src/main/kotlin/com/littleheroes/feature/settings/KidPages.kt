package com.littleheroes.feature.settings

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.activity.result.contract.ActivityResultContracts.TakePicturePreview
import androidx.annotation.StringRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.graphics.scale
import com.littleheroes.core.camera.loadPhoto
import com.littleheroes.core.contract.KidChoices
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.data.FamilyKid
import com.littleheroes.core.data.ProfileChange
import com.littleheroes.core.data.ReadingLevel
import com.littleheroes.core.data.savedPictureUrl
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.SideButton
import com.littleheroes.core.pictures.WebPicture
import kotlinx.coroutines.launch
import java.io.ByteArrayOutputStream
import java.io.IOException

/** One kid: their picture and names, and the way to everything else about them. */
@Composable
internal fun KidPage(
    state: KidsState,
    model: KidsViewModel,
    row: KidRow,
    onOpen: (String) -> Unit,
    onBack: () -> Unit,
    modifier: Modifier,
) {
    val kid = row.kid
    // Follows the saved names, until the parent types.
    var name by rememberSaveable(kid.kid.name) { mutableStateOf(kid.kid.name) }
    var title by rememberSaveable(kid.title) { mutableStateOf(kid.title) }
    var removing by rememberSaveable { mutableStateOf(false) }

    SettingsPage(kid.kid.name, onBack, modifier) {
        PictureRow(kid.savedAvatar) { onOpen("picture") }
        NameFields(name, title, { name = it }, { title = it })
        state.note?.let { Message(it) }
        val changed = name.trim() != kid.kid.name || title.trim() != kid.title
        MainButton(
            stringResource(R.string.kids_save),
            {
                model.saveProfile(
                    kid,
                    ProfileChange(
                        name = name.trim().takeIf { it != kid.kid.name },
                        title = title.trim().takeIf { it != kid.title },
                    ),
                )
            },
            Modifier.fillMaxWidth(), enabled = changed && name.isNotBlank() && title.isNotBlank(), busy = state.busy,
        )
        Panel {
            val level = stringResource(row.level.label)
            val reading = stringResource(kid.readingLevel.label)
            LinkRow(stringResource(R.string.kids_learning_title), "$level, $reading") { onOpen("learning") }
            Divider()
            LinkRow(stringResource(R.string.kids_likes), stringResource(R.string.kids_likes_counts, kid.habits.size, kid.interests.size)) { onOpen("likes") }
            Divider()
            LinkRow(
                stringResource(R.string.kids_balances),
                stringResource(R.string.kids_balance_summary, kid.wallet.coins, kid.wallet.goldPoints, kid.level),
            ) { onOpen("balance") }
        }
        SideButton(
            stringResource(R.string.kids_remove, kid.kid.name), { removing = true }, Modifier.fillMaxWidth(),
            enabled = !state.busy, color = MaterialTheme.colorScheme.error,
        )
    }
    if (removing) {
        Question(
            title = stringResource(R.string.kids_remove_question, kid.kid.name),
            detail = stringResource(R.string.kids_remove_detail),
            yes = stringResource(R.string.kids_remove_yes),
            onYes = {
                removing = false
                model.removeKid(kid)
            },
            onNo = { removing = false },
        )
    }
}

@Composable
internal fun AddKidPage(state: KidsState, model: KidsViewModel, onOpen: (String) -> Unit, onBack: () -> Unit, modifier: Modifier) {
    val draft = state.draft
    val before = rememberSaveable { state.done }
    SettingsPage(stringResource(R.string.kids_add), onBack, modifier) {
        if (state.done > before) {
            state.note?.let { Message(it) }
            MainButton(stringResource(R.string.household_done), onBack, Modifier.fillMaxWidth())
            return@SettingsPage
        }
        PictureRow(draft.avatar) { onOpen("picture") }
        NameFields(draft.name, draft.title, { name -> model.draft { it.copy(name = name) } }, { title -> model.draft { it.copy(title = title) } })
        LevelChoices(draft.level) { level -> model.draft { it.copy(level = level) } }
        ReadingChoices(draft.reading) { reading -> model.draft { it.copy(reading = reading) } }
        Panel {
            LinkRow(stringResource(R.string.kids_likes), stringResource(R.string.kids_likes_counts, draft.habits.size, draft.interests.size)) { onOpen("likes") }
            Divider()
            Stepper(R.string.kids_starting_coins, draft.coins, 10) { coins -> model.draft { it.copy(coins = coins.coerceAtMost(9999)) } }
            Stepper(R.string.kids_starting_points, draft.points, 5) { points -> model.draft { it.copy(points = points.coerceAtMost(999)) } }
        }
        state.note?.let { Message(it) }
        MainButton(
            stringResource(R.string.kids_add_yes), model::addKid, Modifier.fillMaxWidth(),
            enabled = draft.name.isNotBlank(), busy = state.busy,
        )
    }
}

@Composable
private fun NameFields(name: String, title: String, onName: (String) -> Unit, onTitle: (String) -> Unit) {
    OutlinedTextField(
        name, { onName(it.take(MAX_TEXT)) }, Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.kids_name)) },
        placeholder = { Text(stringResource(R.string.kids_name_hint)) }, singleLine = true,
    )
    OutlinedTextField(
        title, { onTitle(it.take(MAX_TEXT)) }, Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.kids_hero_title)) },
        singleLine = true,
    )
}

@Composable
private fun PictureRow(avatar: String, onChange: () -> Unit) =
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        KidPicture(avatar, 76)
        SideButton(stringResource(R.string.kids_change_picture), onChange, Modifier.weight(1f))
    }

@Composable
private fun KidPicture(saved: String, size: Int) {
    val url = savedPictureUrl(saved)
    Surface(Modifier.size(size.dp), shape = CircleShape, color = MaterialTheme.colorScheme.surfaceContainerHighest) {
        if (url != null) WebPicture(url, null, Modifier.clip(CircleShape), ContentScale.Crop)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun PicturePage(saved: String, onUse: (String) -> Unit, onBack: () -> Unit, modifier: Modifier) {
    var picked by rememberSaveable { mutableStateOf(saved) }
    var problem by rememberSaveable { mutableStateOf<Int?>(null) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val use = { bitmap: Bitmap ->
        picked = avatarPhoto(bitmap)
        problem = null
    }
    val gallery = rememberLauncherForActivityResult(PickVisualMedia()) { uri ->
        if (uri != null) {
            scope.launch {
                try {
                    use(loadPhoto(context, uri))
                } catch (_: IOException) {
                    problem = R.string.kids_photo_failed
                }
            }
        }
    }
    val camera = rememberLauncherForActivityResult(TakePicturePreview()) { bitmap -> if (bitmap != null) use(bitmap) }
    val permission = rememberLauncherForActivityResult(RequestPermission()) { granted ->
        if (granted) camera.launch(null) else problem = R.string.kids_camera_off
    }

    SettingsPage(stringResource(R.string.kids_change_picture), onBack, modifier) {
        SideButton(stringResource(R.string.kids_take_photo), {
            if (context.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) camera.launch(null)
            else permission.launch(Manifest.permission.CAMERA)
        }, Modifier.fillMaxWidth())
        SideButton(stringResource(R.string.kids_choose_photo), { gallery.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly)) }, Modifier.fillMaxWidth())
        problem?.let { Message(problem(it)) }
        Text(stringResource(R.string.kids_or_pick), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
        FlowRow(
            Modifier.fillMaxWidth().selectableGroup(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp), maxItemsInEachRow = 3,
        ) {
            if (picked.startsWith("data:")) Hero(picked, stringResource(R.string.kids_photo), isOn = true, Modifier.weight(1f)) {}
            KidChoices.avatars.forEach { avatar ->
                Hero(avatar.url, avatar.label, isOn = avatar.url == picked, Modifier.weight(1f)) { picked = avatar.url }
            }
        }
        Hint(stringResource(R.string.kids_photo_private))
        MainButton(stringResource(R.string.kids_use), { onUse(picked) }, Modifier.fillMaxWidth(), enabled = picked != saved)
    }
}

@Composable
private fun Hero(picture: String, label: String, isOn: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        modifier.width(100.dp).selectable(isOn, role = Role.RadioButton, onClick = onClick),
        shape = MaterialTheme.shapes.large,
        color = colors.surfaceContainer,
        border = if (isOn) BorderStroke(3.dp, colors.tertiary) else null,
    ) {
        Column(Modifier.padding(8.dp), Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally) {
            KidPicture(picture, 60)
            Text(label, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center, minLines = 2)
        }
    }
}

/** A small square photo, encoded again, so nothing the camera wrote into the file goes along. */
internal fun avatarPhoto(photo: Bitmap): String {
    val side = minOf(photo.width, photo.height)
    val square = Bitmap.createBitmap(photo, (photo.width - side) / 2, (photo.height - side) / 2, side, side)
    val small = if (side > PHOTO_SIDE) square.scale(PHOTO_SIDE, PHOTO_SIDE) else square
    val bytes = ByteArrayOutputStream().also { small.compress(Bitmap.CompressFormat.JPEG, PHOTO_QUALITY, it) }.toByteArray()
    return "data:image/jpeg;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun LikesPage(
    savedHabits: List<String>,
    savedInterests: List<String>,
    busy: Boolean,
    note: Note?,
    onSave: (List<String>, List<String>) -> Unit,
    onBack: () -> Unit,
    modifier: Modifier,
) {
    var habits by rememberSaveable { mutableStateOf(savedHabits) }
    var interests by rememberSaveable { mutableStateOf(savedInterests) }
    var other by rememberSaveable { mutableStateOf("") }
    SettingsPage(stringResource(R.string.kids_likes), onBack, modifier) {
        Text(stringResource(R.string.kids_habits), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
        Hint(stringResource(R.string.kids_habits_detail, KidChoices.MAX_HABITS))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            KidChoices.habits.forEach { habit ->
                Chip(habit.label, habit.id in habits, habits.size < KidChoices.MAX_HABITS) {
                    habits = if (habit.id in habits) habits - habit.id else habits + habit.id
                }
            }
        }
        Text(stringResource(R.string.kids_interests), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
        Hint(stringResource(R.string.kids_interests_detail, KidChoices.MAX_INTERESTS))
        val hasRoom = interests.size < KidChoices.MAX_INTERESTS
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            // The parent's own words stay as chips, so they can be taken off.
            (KidChoices.interests + interests).distinctBy { it.lowercase() }.forEach { interest ->
                val isOn = interests.any { it.equals(interest, ignoreCase = true) }
                Chip(interest, isOn, hasRoom) {
                    interests = if (isOn) interests.filterNot { it.equals(interest, ignoreCase = true) } else interests + interest
                }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                other, { other = it.take(MAX_INTEREST) }, Modifier.weight(1f),
                label = { Text(stringResource(R.string.kids_add_interest)) }, singleLine = true,
            )
            SideButton(stringResource(R.string.kids_add_interest_yes), {
                val word = other.trim()
                if (interests.none { it.equals(word, ignoreCase = true) }) interests = interests + word
                other = ""
            }, enabled = hasRoom && other.isNotBlank())
        }
        note?.let { Message(it) }
        MainButton(
            stringResource(R.string.kids_save), { onSave(habits, interests) }, Modifier.fillMaxWidth(),
            enabled = habits.toSet() != savedHabits.toSet() || interests != savedInterests, busy = busy,
        )
    }
}

@Composable
internal fun Chip(label: String, isOn: Boolean, hasRoom: Boolean, onClick: () -> Unit) =
    FilterChip(isOn, onClick, { Text(label) }, Modifier.heightIn(min = 48.dp), enabled = isOn || hasRoom)

@Composable
internal fun LearningPage(
    state: KidsState,
    model: KidsViewModel,
    row: KidRow,
    onBack: () -> Unit,
    modifier: Modifier,
) {
    val kid = row.kid
    var level by rememberSaveable(row.level) { mutableStateOf(row.level) }
    var reading by rememberSaveable(kid.readingLevel) { mutableStateOf(kid.readingLevel) }
    var adjusts by rememberSaveable(kid.adjustsItself) { mutableStateOf(kid.adjustsItself) }
    SettingsPage(stringResource(R.string.kids_learning_title), onBack, modifier) {
        Hint(kid.kid.name)
        LevelChoices(level) {
            level = it
            reading = READING_OF.getValue(it)
        }
        ReadingChoices(reading) { reading = it }
        Panel {
            Row(
                Modifier.fillMaxWidth().toggleable(adjusts, role = Role.Switch) { adjusts = it }.heightIn(min = 60.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Column(Modifier.weight(1f)) {
                    Text(stringResource(R.string.kids_adjusts), style = RowTitle)
                    Quiet(stringResource(R.string.kids_adjusts_detail))
                }
                Switch(adjusts, null)
            }
            Divider()
            Quiet(stringResource(R.string.kids_start_again_detail))
            SideButton(stringResource(R.string.kids_start_again), { model.startLearningAgain(kid) }, enabled = !state.busy)
        }
        state.note?.let { Message(it) }
        MainButton(
            stringResource(R.string.kids_save), { model.saveLearning(row, level, reading, adjusts) }, Modifier.fillMaxWidth(),
            enabled = level != row.level || reading != kid.readingLevel || adjusts != kid.adjustsItself, busy = state.busy,
        )
    }
}

@Composable
private fun LevelChoices(picked: LearningLevel, onPick: (LearningLevel) -> Unit) = Choices(
    R.string.kids_learning_level,
    listOf(
        Triple(LearningLevel.Easy, R.string.level_easy, R.string.level_easy_grade),
        Triple(LearningLevel.Medium, R.string.level_medium, R.string.level_medium_grade),
        Triple(LearningLevel.Hard, R.string.level_hard, R.string.level_hard_grade),
    ),
    picked, onPick,
)

@Composable
private fun ReadingChoices(picked: ReadingLevel, onPick: (ReadingLevel) -> Unit) = Choices(
    R.string.kids_reading_level,
    listOf(
        Triple(ReadingLevel.PreReader, ReadingLevel.PreReader.label, R.string.kids_reading_pre_detail),
        Triple(ReadingLevel.Early, ReadingLevel.Early.label, R.string.kids_reading_early_detail),
        Triple(ReadingLevel.Independent, ReadingLevel.Independent.label, R.string.kids_reading_independent_detail),
    ),
    picked, onPick,
)

/** Three boxes side by side, one of them on. */
@Composable
internal fun <T> Choices(@StringRes title: Int, choices: List<Triple<T, Int, Int>>, picked: T, onPick: (T) -> Unit) {
    val name = stringResource(title)
    Text(name, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
    Row(
        Modifier.height(IntrinsicSize.Max).selectableGroup().semantics { contentDescription = name },
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        val colors = MaterialTheme.colorScheme
        choices.forEach { (value, label, detail) ->
            val isOn = value == picked
            val ink = if (isOn) colors.onPrimary else colors.onSurface
            Column(
                Modifier.weight(1f).fillMaxHeight().heightIn(min = 60.dp).clip(MaterialTheme.shapes.medium)
                    .background(if (isOn) colors.primary else colors.surfaceContainerHighest)
                    .selectable(isOn, role = Role.RadioButton) { onPick(value) }
                    .padding(horizontal = 4.dp, vertical = 8.dp),
                Arrangement.Center, Alignment.CenterHorizontally,
            ) {
                Text(stringResource(label), color = ink, style = RowTitle, textAlign = TextAlign.Center)
                Text(stringResource(detail), color = ink, style = MaterialTheme.typography.titleSmall, textAlign = TextAlign.Center)
            }
        }
    }
}

private val ReadingLevel.label
    @StringRes get() = when (this) {
        ReadingLevel.PreReader -> R.string.kids_reading_pre
        ReadingLevel.Early -> R.string.kids_reading_early
        ReadingLevel.Independent -> R.string.kids_reading_independent
    }

/** The reading level a learning level brings, as the server sets it. */
private val READING_OF = mapOf(
    LearningLevel.Easy to ReadingLevel.PreReader,
    LearningLevel.Medium to ReadingLevel.Early,
    LearningLevel.Hard to ReadingLevel.Independent,
)

private const val MAX_TEXT = 60
private const val MAX_INTEREST = 24
private const val PHOTO_SIDE = 256
private const val PHOTO_QUALITY = 85

package com.littleheroes.feature.settings

import androidx.activity.compose.BackHandler
import androidx.annotation.DrawableRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import com.littleheroes.core.design.Panel
import com.littleheroes.core.voice.AndroidStorySpeaker
import com.littleheroes.core.voice.StorySpeaker
import java.time.Instant

private enum class StoryPage { Hub, Voice, Friends, Topics, Ideas, Log }

internal enum class StorySheet { Age, Mood, Pronouns }

/** What bedtime stories are like for each kid, and what stays out of them. Handles its own Back. */
@Composable
fun StoryControlsPage(services: HeroServices, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    StoryControlsPages(services, onBack, { AndroidStorySpeaker(context, services.storyReading) }, Instant::now, modifier)
}

@Composable
internal fun StoryControlsPages(
    services: HeroServices,
    onBack: () -> Unit,
    speaker: () -> StorySpeaker,
    now: () -> Instant,
    modifier: Modifier = Modifier,
) {
    val model = viewModel { StoriesViewModel(services) }
    val state by model.state.collectAsStateWithLifecycle()
    var page by rememberSaveable { mutableStateOf(StoryPage.Hub) }
    val open = { next: StoryPage ->
        model.closeNote()
        page = next
    }
    val home = { open(StoryPage.Hub) }
    BackHandler(enabled = page != StoryPage.Hub, onBack = home)

    val stories = state.saved.value
    if (stories == null) {
        SettingsPage(stringResource(R.string.story_controls_title), onBack, modifier) { Panel { NotReady(state.saved, model::retry) } }
        return
    }
    when (page) {
        StoryPage.Hub -> Hub(stories, state, model, open, onBack, modifier, now)
        StoryPage.Voice -> VoicePage(stories, state, model, viewModel { VoiceSamples(speaker()) }, home, modifier)
        StoryPage.Friends -> FriendsPage(stories, state, model, home, modifier)
        StoryPage.Topics -> TopicsPage(stories.family, state, model, home, modifier)
        StoryPage.Ideas -> IdeasPage(stories.family, state, model, home, modifier)
        StoryPage.Log -> LogPage(stories, state, model, home, modifier, now)
    }
}

@Composable
private fun Hub(
    stories: Stories,
    state: StoriesState,
    model: StoriesViewModel,
    open: (StoryPage) -> Unit,
    onBack: () -> Unit,
    modifier: Modifier,
    now: () -> Instant,
) {
    var sheet by rememberSaveable { mutableStateOf<StorySheet?>(null) }
    val kid = state.kid
    val family = stories.family
    val none = stringResource(R.string.stories_none)
    SettingsPage(stringResource(R.string.story_controls_title), onBack, modifier) {
        state.note?.let { Message(it) }
        if (kid == null) {
            Text(stringResource(R.string.stories_no_kids), style = MaterialTheme.typography.bodyLarge)
        } else {
            val mine = state.kidStories
            KidPicker(stories.kids, kid, model::pick)
            Rows {
                RowButton(R.drawable.settings_book, R.string.stories_age, stringResource(mine.profile.age.words.name), !state.busy) { sheet = StorySheet.Age }
                Divider()
                RowButton(R.drawable.settings_moon, R.string.stories_mood, stringResource(mine.profile.mood.words.name), !state.busy) { sheet = StorySheet.Mood }
                Divider()
                val pronouns = stringResource(
                    R.string.stories_pronouns_detail, kid.name, stringResource(mine.profile.kid.words), stringResource(mine.profile.pet.words),
                )
                RowButton(R.drawable.settings_person, R.string.stories_pronouns, pronouns, !state.busy) { sheet = StorySheet.Pronouns }
                Divider()
                val voice = family.voices[kid.id]?.let { id -> readersFor(kid, family).find { it.petId == id }?.name } ?: stringResource(R.string.voice_matches)
                RowButton(R.drawable.settings_speaker, R.string.stories_voice, voice) { open(StoryPage.Voice) }
                Divider()
                RowButton(R.drawable.settings_people, R.string.stories_friends, mine.friends.joinToString { it.name }.ifEmpty { none }) { open(StoryPage.Friends) }
            }
        }
        Heading(stringResource(R.string.stories_family))
        Rows {
            RowButton(R.drawable.settings_block, R.string.stories_topics, family.blockedTopics.joinToString().ifEmpty { none }) { open(StoryPage.Topics) }
            Divider()
            val ideas = pluralStringResource(R.plurals.stories_ideas_yours, family.ideas.size, family.ideas.size)
            val ideasDetail = stringResource(if (family.freshIdeas) R.string.stories_ideas_on else R.string.stories_ideas_off, ideas)
            RowButton(R.drawable.settings_bulb, R.string.stories_ideas, ideasDetail) { open(StoryPage.Ideas) }
            Divider()
            RowButton(R.drawable.settings_shield, R.string.stories_log, logSummary(family.safetyLog, now())) { open(StoryPage.Log) }
        }
        Hint(stringResource(R.string.stories_when))
    }
    val shown = sheet
    if (shown != null && kid != null) {
        ProfileSheet(shown, kid, state.kidStories.profile, onClose = { sheet = null }) { change ->
            sheet = null
            model.changeProfile(kid, change)
        }
    }
}

@Composable
internal fun Heading(text: String, modifier: Modifier = Modifier) = Text(
    text,
    modifier.padding(horizontal = 4.dp).semantics { heading() },
    style = MaterialTheme.typography.titleLarge.copy(fontSize = 18.sp, lineHeight = 24.sp),
)

/** A title with how many of the most there can be. */
@Composable
internal fun CountedHeading(text: String, count: Int, most: Int) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Heading(text, Modifier.weight(1f))
        Hint(stringResource(R.string.songs_count, count, most))
    }
}

@Composable
private fun Rows(content: @Composable ColumnScope.() -> Unit) {
    Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 2.dp), content = content)
    }
}

@Composable
private fun RowButton(@DrawableRes icon: Int, title: Int, detail: String, enabled: Boolean = true, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().clickable(enabled, role = Role.Button, onClick = onClick).heightIn(min = 56.dp).padding(vertical = 7.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(painterResource(icon), null, Modifier.size(24.dp), tint = colors.tertiary)
        Column(Modifier.weight(1f)) {
            Text(stringResource(title), style = RowTitle)
            Text(detail, style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        Icon(painterResource(R.drawable.settings_next), null, Modifier.size(20.dp), tint = colors.onSurfaceVariant)
    }
}

/** Nothing to pick with one kid. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun KidPicker(kids: List<Kid>, picked: Kid, onPick: (Kid) -> Unit) {
    if (kids.size < 2) return
    val label = stringResource(R.string.stories_kid)
    // Wider with large text, so a name gets its own row rather than breaking.
    val atLeast = 120.dp * LocalDensity.current.fontScale
    FlowRow(
        Modifier.fillMaxWidth().selectableGroup().semantics { contentDescription = label },
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        kids.forEachIndexed { index, kid ->
            PickSurface(kid.id == picked.id, Modifier.weight(1f).widthIn(min = atLeast), { onPick(kid) }) {
                Row(
                    Modifier.fillMaxWidth().padding(8.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    KidLetter(kid.name, index, Modifier.size(32.dp))
                    Text(kid.name, style = RowTitle)
                }
            }
        }
    }
}

/** One of a few choices, with an orange edge when it is the one. */
@Composable
internal fun PickSurface(
    isOn: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
    color: Color = MaterialTheme.colorScheme.surfaceContainer,
    content: @Composable () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Surface(
        modifier.heightIn(min = 52.dp).selectable(isOn, role = Role.RadioButton, onClick = onClick),
        shape = MaterialTheme.shapes.medium,
        color = if (isOn) colors.surfaceContainerHighest else color,
        contentColor = colors.onSurface,
        border = BorderStroke(2.dp, if (isOn) colors.secondary else Color.Transparent),
        content = content,
    )
}

package com.littleheroes.feature.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.littleheroes.core.contract.SafetyEvent
import com.littleheroes.core.contract.SafetyKind
import com.littleheroes.core.contract.StoryRules
import com.littleheroes.core.data.FamilyStories
import com.littleheroes.core.data.StoryFriend
import com.littleheroes.core.design.EmptyState
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.SideButton
import java.time.Instant

@Composable
internal fun FriendsPage(stories: Stories, state: StoriesState, model: StoriesViewModel, onBack: () -> Unit, modifier: Modifier) {
    val kid = state.kid ?: return
    val mine = state.kidStories
    var removing by rememberSaveable(kid.id) { mutableStateOf<String?>(null) }
    var clearing by rememberSaveable(kid.id) { mutableStateOf(false) }
    SettingsPage(stringResource(R.string.stories_friends), onBack, modifier) {
        KidPicker(stories.kids, kid, model::pick)
        Hint(stringResource(R.string.friends_detail, kid.name))
        state.note?.let { Message(it) }
        if (mine.friends.isEmpty()) {
            Panel { EmptyState(stringResource(R.string.friends_none), stringResource(R.string.friends_none_detail, kid.name)) }
        } else {
            Panel {
                mine.friends.forEachIndexed { index, friend ->
                    if (index > 0) Divider()
                    FriendRow(friend, index, asking = removing == friend.name, enabled = !state.busy, onAsk = { removing = friend.name }, onKeep = { removing = null }) {
                        removing = null
                        model.forget(kid, friend)
                    }
                }
            }
        }
        if (!mine.hasMemory) return@SettingsPage
        if (clearing) {
            Question(
                stringResource(R.string.friends_clear_detail, kid.name), stringResource(R.string.friends_clear_no), stringResource(R.string.friends_clear_yes),
                enabled = !state.busy, onNo = { clearing = false },
            ) {
                clearing = false
                model.clearMemory(kid)
            }
        } else {
            SideButton(
                stringResource(R.string.friends_clear, kid.name), { clearing = true }, Modifier.fillMaxWidth(),
                enabled = !state.busy, color = MaterialTheme.colorScheme.error,
            )
        }
    }
}

@Composable
private fun FriendRow(friend: StoryFriend, index: Int, asking: Boolean, enabled: Boolean, onAsk: () -> Unit, onKeep: () -> Unit, onRemove: () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        KidLetter(friend.name, index)
        Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}) {
            Text(friend.name, style = RowTitle)
            val detail = listOf(friend.role, friend.trait).filter { it.isNotEmpty() }.joinToString()
            if (detail.isNotEmpty()) Text(detail, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (!asking) Remove(friend.name, enabled, onAsk)
    }
    if (asking) NoYes(stringResource(R.string.friends_keep), stringResource(R.string.friends_remove), enabled, onKeep, onRemove)
}

/** What will happen, and a way out. */
@Composable
private fun Question(text: String, no: String, yes: String, enabled: Boolean, onNo: () -> Unit, onYes: () -> Unit) = Panel {
    Text(text, style = MaterialTheme.typography.bodyLarge)
    NoYes(no, yes, enabled, onNo, onYes)
}

@Composable
private fun NoYes(no: String, yes: String, enabled: Boolean, onNo: () -> Unit, onYes: () -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        SideButton(no, onNo, Modifier.weight(1f))
        SideButton(yes, onYes, Modifier.weight(1f), enabled = enabled, color = MaterialTheme.colorScheme.error)
    }
}

@Composable
private fun Remove(what: String, enabled: Boolean, onClick: () -> Unit) = IconButton(onClick, enabled = enabled) {
    Icon(painterResource(R.drawable.settings_close), stringResource(R.string.songs_remove, what), Modifier.size(22.dp))
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun TopicsPage(family: FamilyStories, state: StoriesState, model: StoriesViewModel, onBack: () -> Unit, modifier: Modifier) {
    SettingsPage(stringResource(R.string.stories_topics), onBack, modifier) {
        Hint(stringResource(R.string.topics_detail))
        AddField(stringResource(R.string.topics_add), stringResource(R.string.topics_example), StoryRules.MAX_TOPIC_LENGTH, state.topic, state, model::typeTopic, model::blockTopic)
        state.note?.let { Message(it) }
        CountedHeading(stringResource(R.string.topics_now), family.blockedTopics.size, StoryRules.MAX_TOPICS)
        if (family.blockedTopics.isEmpty()) Hint(stringResource(R.string.topics_none))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            family.blockedTopics.forEach { topic ->
                Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainerHighest) {
                    Row(Modifier.padding(start = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(topic, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.bodyLarge)
                        Remove(topic, enabled = !state.busy) { model.unblock(topic) }
                    }
                }
            }
        }
    }
}

@Composable
internal fun IdeasPage(family: FamilyStories, state: StoriesState, model: StoriesViewModel, onBack: () -> Unit, modifier: Modifier) {
    SettingsPage(stringResource(R.string.stories_ideas), onBack, modifier) {
        Panel {
            Row(
                Modifier.fillMaxWidth().heightIn(min = 48.dp)
                    .toggleable(family.freshIdeas, enabled = !state.busy, role = Role.Switch, onValueChange = model::setFreshIdeas),
                horizontalArrangement = Arrangement.spacedBy(14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                    Text(stringResource(R.string.ideas_fresh), style = RowTitle)
                    Text(
                        stringResource(if (family.freshIdeas) R.string.ideas_fresh_on else R.string.ideas_fresh_off),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Switch(family.freshIdeas, onCheckedChange = null, enabled = !state.busy)
            }
        }
        AddField(stringResource(R.string.ideas_add), stringResource(R.string.ideas_example), 200, state.idea, state, model::typeIdea, model::addIdea)
        state.note?.let { Message(it) }
        Hint(stringResource(R.string.ideas_rules))
        CountedHeading(stringResource(R.string.ideas_yours), family.ideas.size, StoryRules.MAX_IDEAS)
        if (family.ideas.isEmpty()) {
            Hint(stringResource(R.string.ideas_none))
        } else {
            Panel {
                family.ideas.forEachIndexed { index, idea ->
                    if (index > 0) Divider()
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(idea, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
                        Remove(idea, enabled = !state.busy) { model.removeIdea(idea) }
                    }
                }
            }
        }
        Hint(stringResource(R.string.ideas_no_websites))
    }
}

/** A labelled field with an Add button. It keeps its own text, because a fast keyboard would lose letters otherwise. */
@Composable
private fun AddField(label: String, example: String, longest: Int, value: String, state: StoriesState, onType: (String) -> Unit, onAdd: () -> Unit) {
    var text by remember { mutableStateOf(value) }
    LaunchedEffect(value) { if (value.isEmpty()) text = "" }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(label, Modifier.padding(horizontal = 4.dp), style = RowTitle)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                value = text,
                onValueChange = { typed ->
                    text = typed.take(longest)
                    onType(text)
                },
                modifier = Modifier.weight(1f).semantics { contentDescription = label },
                enabled = !state.busy,
                placeholder = { Text(example, maxLines = 1) },
                isError = state.note?.isError == true && text.isNotEmpty(),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { onAdd() }),
                singleLine = true,
                shape = MaterialTheme.shapes.medium,
            )
            MainButton(stringResource(R.string.songs_add), onAdd, enabled = !state.busy)
        }
    }
}

@Composable
internal fun LogPage(stories: Stories, state: StoriesState, model: StoriesViewModel, onBack: () -> Unit, modifier: Modifier, now: () -> Instant) {
    var clearing by rememberSaveable { mutableStateOf(false) }
    val log = stories.family.safetyLog
    SettingsPage(stringResource(R.string.stories_log), onBack, modifier) {
        Hint(stringResource(R.string.log_detail))
        state.note?.let { Message(it) }
        if (log.isEmpty()) {
            Panel { EmptyState(stringResource(R.string.log_none), stringResource(R.string.log_none_detail)) }
            return@SettingsPage
        }
        Panel {
            log.forEachIndexed { index, event ->
                if (index > 0) Divider()
                val time = storyTime(event.at, now())
                val name = stories.kids.find { it.id == event.heroId }?.name
                Column(Modifier.semantics(mergeDescendants = true) {}, Arrangement.spacedBy(2.dp)) {
                    Text(stringResource(event.kind.words), style = RowTitle)
                    Text(stringResource(event.why), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    val who = listOfNotNull(name, time).joinToString()
                    if (who.isNotEmpty()) Text(who, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.tertiary)
                }
            }
        }
        if (clearing) {
            NoYes(stringResource(R.string.log_clear_no), stringResource(R.string.log_clear_yes), !state.busy, { clearing = false }) {
                clearing = false
                model.clearLog()
            }
        } else {
            SideButton(stringResource(R.string.log_clear), { clearing = true }, Modifier.fillMaxWidth(), enabled = !state.busy)
        }
    }
}

private val SafetyKind.words
    get() = when (this) {
        SafetyKind.WishBlocked -> R.string.log_wish
        SafetyKind.ChapterFallback -> R.string.log_chapter
        SafetyKind.PlanFallback -> R.string.log_plan
        SafetyKind.ReplyBlocked -> R.string.log_reply
        SafetyKind.MessageBlocked -> R.string.log_message
        SafetyKind.BooksHidden -> R.string.log_books
    }

/** The reasons the web's filters give (shared/storyEngine). An unknown one still shows that something was checked. */
internal val SafetyEvent.why
    get() = when (reason) {
        "wish-filtered" -> R.string.log_why_wish
        "blocked-term" -> R.string.log_why_word
        "avoid-topic" -> R.string.log_why_topic
        "question-mark" -> R.string.log_why_question
        "missing-hero-name" -> R.string.log_why_name
        "plan-unusable" -> R.string.log_why_plan
        "link" -> R.string.log_why_link
        "instruction-text" -> R.string.log_why_instruction
        else -> R.string.log_why_other
    }

package com.littleheroes.feature.stories

import androidx.annotation.StringRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.littleheroes.core.contract.StoryLesson
import com.littleheroes.core.data.NewStory
import com.littleheroes.core.data.StoryChoices
import com.littleheroes.core.data.StoryFriend
import com.littleheroes.core.data.StorySpark
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.design.kidIcon
import com.littleheroes.core.kid.KidPage
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.KidTab
import com.littleheroes.core.pictures.KidTabs
import com.littleheroes.core.pictures.WebPicture
import com.littleheroes.core.pictures.softEnd

private val moon by lazy { kidIcon(filled = listOf("M14 4a8 8 0 1 0 6 12 7 7 0 0 1-6-12z")) }
internal val cross by lazy { kidIcon("M6 6l12 12M18 6L6 18", stroke = 2.5f) }

/** The words of each lesson. The web's own are written for a parent. */
private class LessonWords(@param:StringRes val title: Int, @param:StringRes val line: Int, val picture: String)

private fun wordsOf(lesson: StoryLesson): LessonWords = when (lesson.id) {
    "kindness_sharing" -> LessonWords(R.string.lesson_share, R.string.lesson_share_line, lesson.id)
    "first_day_school" -> LessonWords(R.string.lesson_first, R.string.lesson_first_line, lesson.id)
    "calm_feelings" -> LessonWords(R.string.lesson_calm, R.string.lesson_calm_line, lesson.id)
    "trying_new_things" -> LessonWords(R.string.lesson_new, R.string.lesson_new_line, lesson.id)
    "helping_friends" -> LessonWords(R.string.lesson_help, R.string.lesson_help_line, lesson.id)
    "tidy_bedtime" -> LessonWords(R.string.lesson_tidy, R.string.lesson_tidy_line, lesson.id)
    "listening_ears" -> LessonWords(R.string.lesson_listen, R.string.lesson_listen_line, lesson.id)
    "gentle_patience" -> LessonWords(R.string.lesson_wait, R.string.lesson_wait_line, lesson.id)
    "honest_hero" -> LessonWords(R.string.lesson_honest, R.string.lesson_honest_line, lesson.id)
    "gratitude_heart" -> LessonWords(R.string.lesson_thanks, R.string.lesson_thanks_line, lesson.id)
    "letting_go" -> LessonWords(R.string.lesson_grumpy, R.string.lesson_grumpy_line, lesson.id)
    "teamwork_together" -> LessonWords(R.string.lesson_team, R.string.lesson_team_line, lesson.id)
    "self_belief" -> LessonWords(R.string.lesson_believe, R.string.lesson_believe_line, lesson.id)
    "winter_cozy_together" -> LessonWords(R.string.lesson_winter, R.string.lesson_winter_line, lesson.id)
    // The sketches are from winter. The other seasons borrow a picture.
    "spring_new_beginnings" -> LessonWords(R.string.lesson_spring, R.string.lesson_spring_line, "letting_go")
    "summer_stargazing" -> LessonWords(R.string.lesson_summer, R.string.lesson_summer_line, "honest_hero")
    "autumn_gratitude_harvest" -> LessonWords(R.string.lesson_autumn, R.string.lesson_autumn_line, "tidy_bedtime")
    else -> LessonWords(R.string.lesson_dark, R.string.lesson_dark_line, "brave_dark")
}

@Composable
internal fun lessonTitle(lessonId: String): String = stringResource(wordsOf(StoryLesson(lessonId, null)).title)

/** Where the story goes and what comes along. Something is always picked, so a kid can start at once. */
@Composable
internal fun MakeStoryScreen(scope: KidScope) {
    val kid = scope.services.kid
    val known by remember(kid) { kid.storyMaker.choices }.collectAsStateWithLifecycle(null)
    val reader by remember(kid) { kid.storybook.reader }.collectAsStateWithLifecycle(null)
    val model = storyModel(scope)
    val start = { choices: StoryChoices ->
        model.start(choices)
        scope.nav.open(tellPlace)
    }
    KidPage(scope, stringResource(R.string.make_title), actions = { LullabyButton() }) {
        val choices = known ?: return@KidPage Loading()
        val pet = reader?.petName.orEmpty()
        BoxWithConstraints(Modifier.fillMaxSize()) {
            if (isPhoneWindow()) {
                PhonePage(maxWidth > maxHeight, { Choices(model, choices) }, { Friends(model, choices.friends) }, { WhoReads(model, pet); GoesOnFrom(model) }) {
                    KidButton(stringResource(R.string.make_start), { start(choices) }, icon = moon)
                }
            } else if (maxWidth > maxHeight) {
                Row(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                    Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) { Choices(model, choices) }
                    Surface(Modifier.width(314.dp).fillMaxHeight(), shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer) {
                        Column(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp)) {
                            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), Arrangement.spacedBy(12.dp)) {
                                WhoReads(model, pet)
                                Friends(model, choices.friends)
                                GoesOnFrom(model)
                            }
                            KidButton(stringResource(R.string.make_start), { start(choices) }, icon = moon)
                        }
                    }
                }
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) {
                        Choices(model, choices)
                        Row(Modifier.padding(top = 8.dp), Arrangement.spacedBy(18.dp)) {
                            if (choices.friends.isNotEmpty()) Column(Modifier.weight(1f), Arrangement.spacedBy(10.dp)) { Friends(model, choices.friends) }
                            Column(Modifier.weight(1f), Arrangement.spacedBy(12.dp)) {
                                WhoReads(model, pet)
                                GoesOnFrom(model)
                            }
                        }
                    }
                    KidButton(stringResource(R.string.make_start), { start(choices) }, icon = moon)
                }
            }
        }
    }
}

/** One page. The button stays in sight, but on a phone's side it would take too much of the page and stands at the end. */
@Composable
private fun PhonePage(
    isOnItsSide: Boolean, choices: @Composable ColumnScope.() -> Unit, friends: @Composable ColumnScope.() -> Unit, reader: @Composable ColumnScope.() -> Unit,
    start: @Composable () -> Unit,
) {
    val scroll = rememberScrollState()
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Column(Modifier.weight(1f).softEnd(scroll).verticalScroll(scroll), Arrangement.spacedBy(8.dp)) {
            choices()
            if (isOnItsSide) {
                Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                    Column(Modifier.weight(1f), Arrangement.spacedBy(8.dp), content = friends)
                    Column(Modifier.weight(1f), Arrangement.spacedBy(8.dp), content = reader)
                }
                start()
            } else {
                friends()
                reader()
            }
        }
        if (!isOnItsSide) start()
    }
}

@Composable
private fun Heading(text: String, detail: String? = null) {
    FlowRow(Modifier.fillMaxWidth().padding(top = 4.dp), Arrangement.SpaceBetween, itemVerticalAlignment = Alignment.CenterVertically) {
        Text(text, Modifier.padding(end = 12.dp).semantics { heading() }, style = KidType.section)
        if (detail != null) Text(detail, style = KidType.body.copy(fontSize = 16.sp), color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun ColumnScope.Choices(model: StoryModel, choices: StoryChoices) {
    val draft = model.draft
    val lesson = draft.lessonOf(choices)
    Heading(stringResource(R.string.make_where), stringResource(draft.place.line))
    Grid(StoryPlace.entries) { place, modifier ->
        Pick(place == draft.place, { model.draft = draft.copy(place = place) }, modifier) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Scene(place, Modifier.fillMaxWidth().height(62.dp))
                Text(stringResource(place.title), Modifier.padding(horizontal = 3.dp, vertical = 5.dp), style = KidType.card.copy(fontSize = 15.sp, lineHeight = 19.sp, letterSpacing = (-0.2).sp), textAlign = TextAlign.Center)
            }
        }
    }
    Heading(stringResource(R.string.make_about), stringResource(R.string.make_rests))
    Grid(choices.lessons) { item, modifier ->
        val words = wordsOf(item)
        Pick(item == lesson, { model.draft = draft.copy(lessonId = item.id) }, modifier) {
            Row(Modifier.heightIn(min = 60.dp).padding(start = 9.dp, top = 6.dp, end = 3.dp, bottom = 6.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                WebPicture("file:///android_asset/lessons/${words.picture}.svg", null, Modifier.size(30.dp))
                Text(stringResource(words.title), style = KidType.card.copy(fontSize = 15.5.sp, lineHeight = 19.sp))
            }
        }
    }
    Text(stringResource(wordsOf(lesson).line), style = KidType.body, color = MaterialTheme.colorScheme.secondary)
    val window = LocalWindowInfo.current.containerDpSize
    val isNarrow = isPhoneWindow() && window.width < window.height
    val parts = @Composable { part: Modifier ->
        if (choices.sparks.isNotEmpty()) {
            Column(part, Arrangement.spacedBy(8.dp)) {
                Heading(stringResource(R.string.make_day))
                choices.sparks.chunked(2).forEach { pair ->
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        pair.forEach { spark -> Spark(spark, spark !in draft.without, Modifier.weight(1f)) { on -> model.draft = draft.copy(without = if (on) draft.without - spark else draft.without + spark) } }
                        if (pair.size == 1) Box(Modifier.weight(1f))
                    }
                }
            }
        }
        Wish(draft.wish, { model.draft = draft.copy(wish = it) }, part)
    }
    if (isNarrow) parts(Modifier.fillMaxWidth()) else Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(16.dp)) { parts(Modifier.weight(1f)) }
}

@Composable
private fun <T> Grid(items: List<T>, item: @Composable (T, Modifier) -> Unit) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        // Fewer in a row when the text is large, so the words still fit.
        val inRow = (maxWidth.value / (138 * LocalDensity.current.fontScale)).toInt().coerceIn(2, 5)
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items.chunked(inRow).forEach { row ->
                Row(Modifier.height(IntrinsicSize.Min), Arrangement.spacedBy(8.dp)) {
                    row.forEach { item(it, Modifier.weight(1f).fillMaxHeight()) }
                    repeat(inRow - row.size) { Box(Modifier.weight(1f)) }
                }
            }
        }
    }
}

@Composable
private fun Pick(isOn: Boolean, onClick: () -> Unit, modifier: Modifier, content: @Composable () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        selected = isOn, onClick = onClick, modifier = modifier, shape = RoundedCornerShape(18.dp), color = colors.surfaceContainer,
        border = BorderStroke(3.dp, if (isOn) colors.primary else Color.Transparent), content = content,
    )
}

@Composable
private fun Spark(spark: StorySpark, isOn: Boolean, modifier: Modifier, onChange: (Boolean) -> Unit) {
    val colors = MaterialTheme.colorScheme
    val ink = if (isOn) colors.tertiary else colors.onSurfaceVariant
    Surface(
        checked = isOn, onCheckedChange = onChange, modifier = modifier, shape = RoundedCornerShape(20.dp), color = colors.surfaceContainer, contentColor = ink,
        border = BorderStroke(3.dp, if (isOn) colors.tertiary else colors.surfaceContainerHighest),
    ) {
        Row(Modifier.heightIn(min = 48.dp).padding(horizontal = 10.dp, vertical = 6.dp), Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
            if (isOn) Icon(KidIcons.Check, null, Modifier.size(16.dp))
            Text(spark.text, style = KidType.card.copy(fontSize = 16.sp, lineHeight = 20.sp), maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
        }
    }
}

@Composable
private fun Wish(wish: String, onChange: (String) -> Unit, modifier: Modifier) {
    val colors = MaterialTheme.colorScheme
    val label = stringResource(R.string.make_wish)
    Column(modifier, Arrangement.spacedBy(8.dp)) {
        Heading(label, stringResource(R.string.make_wish_length, wish.length, NewStory.MAX_WISH))
        OutlinedTextField(
            wish, { onChange(it.replace('\n', ' ').take(NewStory.MAX_WISH)) }, Modifier.fillMaxWidth().semantics { contentDescription = label },
            textStyle = KidType.body.copy(fontSize = 18.sp), placeholder = { Text(stringResource(R.string.make_wish_example), style = KidType.body.copy(fontSize = 18.sp)) },
            minLines = 3, maxLines = 3, shape = RoundedCornerShape(20.dp),
            colors = OutlinedTextFieldDefaults.colors(
                unfocusedContainerColor = colors.surfaceContainerLowest, focusedContainerColor = colors.surfaceContainerLowest,
                unfocusedBorderColor = colors.surfaceContainerHighest, unfocusedPlaceholderColor = colors.onSurfaceVariant, focusedPlaceholderColor = colors.onSurfaceVariant,
            ),
        )
    }
}

@Composable
private fun WhoReads(model: StoryModel, pet: String) {
    Heading(stringResource(R.string.make_reader))
    KidTabs(
        listOf(KidTab(false, pet, R.drawable.stories_speaker), KidTab(true, stringResource(R.string.make_grown_up), R.drawable.stories_book)),
        model.draft.grownUpReads, { model.draft = model.draft.copy(grownUpReads = it) }, Modifier.fillMaxWidth(),
    )
}

@Composable
private fun Friends(model: StoryModel, friends: List<StoryFriend>) {
    if (friends.isEmpty()) return
    val colors = MaterialTheme.colorScheme
    Heading(stringResource(R.string.make_friends), stringResource(R.string.make_friends_most))
    friends.forEach { friend ->
        val isOn = friend in model.draft.friends
        Surface(
            checked = isOn, onCheckedChange = { model.draft = model.draft.toggle(friend) }, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(18.dp),
            color = Color.Transparent, contentColor = colors.onSurface, border = BorderStroke(3.dp, if (isOn) colors.primary else Color.Transparent),
        ) {
            Row(Modifier.heightIn(min = 56.dp).padding(horizontal = 12.dp, vertical = 6.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Box(Modifier.size(36.dp).clip(CircleShape).background(colors.surfaceContainerHighest), Alignment.Center) {
                    Text(friend.name.take(1), style = KidType.card, color = colors.tertiary)
                }
                Column(Modifier.weight(1f)) {
                    Text(friend.name, style = KidType.card.copy(fontSize = 17.sp, lineHeight = 20.sp))
                    val about = listOf(friend.role, friend.trait).filter { it.isNotEmpty() }.joinToString().replaceFirstChar { it.uppercase() }
                    if (about.isNotEmpty()) Text(about, style = KidType.body.copy(fontSize = 15.sp, lineHeight = 19.sp), color = colors.onSurfaceVariant)
                }
                if (isOn) Icon(KidIcons.Check, null, Modifier.size(22.dp), tint = colors.primary)
            }
        }
    }
}

@Composable
private fun GoesOnFrom(model: StoryModel) {
    val story = model.draft.goesOnFrom ?: return
    val colors = MaterialTheme.colorScheme
    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp), color = colors.surfaceContainerHighest) {
        Row(Modifier.padding(start = 16.dp, top = 10.dp, bottom = 10.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Icon(openBook, null, Modifier.size(24.dp), tint = colors.tertiary)
            Column(Modifier.weight(1f)) {
                Text(stringResource(R.string.make_goes_on), style = KidType.body.copy(fontSize = 15.sp), color = colors.onSurfaceVariant)
                Text(story.title, style = KidType.card.copy(fontSize = 17.sp, lineHeight = 21.sp))
            }
            val words = stringResource(R.string.make_not_from, story.title)
            Surface(onClick = { model.draft = model.draft.copy(goesOnFrom = null) }, modifier = Modifier.size(52.dp).semantics { contentDescription = words }, shape = CircleShape, color = Color.Transparent) {
                Box(contentAlignment = Alignment.Center) { Icon(cross, null, Modifier.size(24.dp)) }
            }
        }
    }
}

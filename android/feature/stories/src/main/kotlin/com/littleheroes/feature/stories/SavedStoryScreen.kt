package com.littleheroes.feature.stories

import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.contract.StoryVoice
import com.littleheroes.core.data.SavedStory
import com.littleheroes.core.data.StoryBlock
import com.littleheroes.core.data.StoryChapter
import com.littleheroes.core.data.StoryScene
import com.littleheroes.core.design.KidEmpty
import com.littleheroes.core.design.KidIconButton
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.design.kidIcon
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.pictures.softEnd
import com.littleheroes.core.voice.AndroidStorySpeaker
import com.littleheroes.core.voice.NoVoiceException
import com.littleheroes.core.voice.StorySpeaker
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

/** For tests, which have no voice. */
internal val LocalStorySpeaker = staticCompositionLocalOf<StorySpeaker?> { null }

private val forward by lazy { kidIcon("M9.500 5.500L16 12l-6.500 6.500", stroke = 2.5f) }

/** Reads one chapter at a time. */
internal class ReadingModel(private val speaker: StorySpeaker) : ViewModel() {
    val isReading = MutableStateFlow(false)
    val problem = MutableStateFlow<Int?>(null)
    private var job: Job? = null

    fun toggle(text: String, voice: StoryVoice) {
        if (isReading.value) return stop()
        isReading.value = true
        problem.value = null
        job = viewModelScope.launch {
            try {
                speaker.read(text, voice)
            } catch (e: CancellationException) {
                throw e
            } catch (_: NoVoiceException) {
                problem.value = R.string.reading_no_voice
            }
            isReading.value = false
        }
    }

    fun stop() {
        job?.cancel()
        isReading.value = false
    }
}

@Composable
internal fun readingModel(scope: KidScope): ReadingModel {
    val context = LocalContext.current
    val given = LocalStorySpeaker.current
    // The recording of a whole chapter takes the family Pi longer than a sample.
    return viewModel { ReadingModel(given ?: AndroidStorySpeaker(context, scope.services.storyReading, 10.seconds)) }
}

/** A story from the shelf, one chapter at a time. */
@Composable
internal fun SavedStoryScreen(scope: KidScope, id: String) {
    val book = scope.services.kid.storybook
    val stories by remember(book) { book.saved }.collectAsStateWithLifecycle(null)
    val reader by remember(book) { book.reader }.collectAsStateWithLifecycle(null)
    val model = readingModel(scope)
    val isReading by model.isReading.collectAsStateWithLifecycle()
    val problem by model.problem.collectAsStateWithLifecycle()
    val voice = LocalReadAloud.current
    var at by rememberSaveable(id) { mutableIntStateOf(0) }
    var scene by rememberSaveable(id) { mutableStateOf(StoryScene.Journey) }
    var tapped by remember { mutableStateOf<String?>(null) }
    // Reading stops when the kid leaves the story or the app.
    LifecycleResumeEffect(model) { onPauseOrDispose { model.stop() } }

    val all = stories ?: return
    val story = all.find { it.id == id }
    if (story == null) {
        KidEmpty(stringResource(R.string.saved_gone), stringResource(R.string.saved_gone_detail), Modifier.fillMaxSize().safeDrawingPadding()) {
            SmallButton(stringResource(R.string.stories_back), scope.nav::back)
        }
        return
    }
    val chapter = story.chapters[at.coerceIn(story.chapters.indices)]
    fun turnTo(next: Int) {
        model.stop()
        tapped = null
        scene = StoryScene.Journey
        at = next
    }
    StoryPage(
        title = story.title,
        detail = stringResource(R.string.reading_chapter, at + 1, story.chapters.size),
        at = at,
        chapters = story.chapters.size,
        onBack = scope.nav::back,
        actions = {
            StepButton(KidIcons.Back, R.string.reading_previous, enabled = at > 0) { turnTo(at - 1) }
            StepButton(forward, R.string.reading_next, enabled = at < story.chapters.lastIndex) { turnTo(at + 1) }
        },
        scene = {
            Scene(StoryPlace.of(story.placeId), Modifier.fillMaxSize(), if (scene == StoryScene.BigMoment && chapter.bigPictureUrl != null) chapter.bigPictureUrl else chapter.pictureUrl)
            story.savedAt?.let { SceneLabel(stringResource(R.string.reading_saved, it.shortDate()), Modifier.padding(14.dp)) }
            TapStars()
            if (chapter.pictureUrl != null && chapter.bigPictureUrl != null) ScenePicker(scene, { scene = it }, Modifier.align(Alignment.BottomCenter).padding(14.dp))
        },
        words = {
            SavedChapter(
                story, chapter, at, onFavorite = { book.setFavorite(story, it) }, tapped,
                onWord = { word ->
                    tapped = word
                    if (!isReading) voice.speak(word)
                },
            )
        },
        card = tapped?.let { word -> { WordCard(word, isName(word, scope.kid.name, reader?.petName), scope.services.kid.words) { tapped = null } } },
        below = {
            problem?.let { Text(stringResource(it), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = KidType.body, color = MaterialTheme.colorScheme.secondary) }
            reader?.let { (petName, voice) ->
                SmallButton(
                    if (isReading) stringResource(R.string.reading_stop) else stringResource(R.string.reading_read_it, petName),
                    { model.toggle(chapter.text, voice) }, Modifier.fillMaxWidth(), icon = KidIcons.Speaker, isMain = !isReading,
                )
            }
        },
    )
}

@Composable
private fun SavedChapter(story: SavedStory, chapter: StoryChapter, at: Int, onFavorite: (Boolean) -> Unit, tapped: String?, onWord: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(chapter.title.ifEmpty { stringResource(R.string.reading_chapter_name, at + 1) }, Modifier.weight(1f).semantics { heading() }, style = KidType.section.copy(fontSize = 22.sp, lineHeight = 28.sp))
            FavoriteButton(story, onFavorite)
        }
        StoryWords(chapter, tapped, onWord)
        chapter.choice?.let {
            Text(
                stringResource(R.string.reading_you_chose, it),
                Modifier.clip(CircleShape).background(MaterialTheme.colorScheme.surfaceContainerHighest).padding(horizontal = 14.dp, vertical = 6.dp),
                style = KidType.body, color = MaterialTheme.colorScheme.secondary,
            )
        }
    }
}

@Composable
internal fun StoryWords(chapter: StoryChapter, tapped: String?, onWord: (String) -> Unit) {
    val colors = MaterialTheme.colorScheme
    val large = KidType.body.copy(fontSize = 20.sp, lineHeight = 31.sp)
    chapter.blocks.forEach { (kind, text) ->
        when (kind) {
            StoryBlock.Kind.Paragraph -> TapText(text, tapped, onWord, Modifier, large)
            StoryBlock.Kind.Dialogue -> TapText(text, tapped, onWord, Modifier, large, colors.secondaryFixed)
            StoryBlock.Kind.Whisper -> TapText(text, tapped, onWord, Modifier.fillMaxWidth(), large.copy(fontSize = 18.sp, fontStyle = FontStyle.Italic), colors.secondary, textAlign = TextAlign.Center)
            StoryBlock.Kind.Breath -> Text(text, Modifier.fillMaxWidth(), style = KidType.card, color = colors.tertiary, textAlign = TextAlign.Center)
        }
    }
}

/**
 * The picture beside the words, or above them on an upright tablet. Only the words scroll, on an upright phone together
 * with the picture. [card] explains a word, and [below] stays in sight.
 */
@Composable
internal fun StoryPage(
    title: String,
    detail: String,
    at: Int,
    chapters: Int,
    onBack: () -> Unit,
    actions: @Composable () -> Unit,
    scene: @Composable BoxScope.() -> Unit,
    words: @Composable ColumnScope.() -> Unit,
    card: (@Composable () -> Unit)?,
    below: @Composable ColumnScope.() -> Unit,
) {
    if (isPhoneWindow()) return PhoneStoryPage(title, detail, at, chapters, onBack, actions, scene, words, card, below)
    val colors = MaterialTheme.colorScheme
    Column(Modifier.fillMaxSize().safeDrawingPadding().padding(24.dp), Arrangement.spacedBy(16.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
            KidIconButton(KidIcons.Back, stringResource(R.string.stories_back), onBack, Modifier.size(56.dp), color = colors.onSurface, background = colors.surfaceContainerHighest)
            Column(Modifier.weight(1f)) {
                Text(title, Modifier.semantics { heading() }, style = KidType.section.copy(fontSize = 22.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(detail, style = KidType.body, color = colors.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Dots(at, chapters)
            actions()
        }
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val picture = @Composable { modifier: Modifier -> Box(modifier.clip(MaterialTheme.shapes.large), content = scene) }
            val text = @Composable { modifier: Modifier ->
                Surface(modifier, shape = MaterialTheme.shapes.large, color = colors.surfaceContainer) {
                    Column(Modifier.padding(22.dp), Arrangement.spacedBy(16.dp)) {
                        key(at) { Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), Arrangement.spacedBy(14.dp), content = words) }
                        card?.invoke()
                        below()
                    }
                }
            }
            if (maxWidth > maxHeight) {
                Row(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                    picture(Modifier.weight(1.16f).fillMaxSize())
                    text(Modifier.weight(1f).fillMaxSize())
                }
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(18.dp)) {
                    picture(Modifier.weight(0.82f).fillMaxWidth())
                    text(Modifier.weight(1f).fillMaxWidth())
                }
            }
        }
    }
}

@Composable
private fun PhoneStoryPage(
    title: String, detail: String, at: Int, chapters: Int, onBack: () -> Unit, actions: @Composable () -> Unit,
    scene: @Composable BoxScope.() -> Unit, words: @Composable ColumnScope.() -> Unit, card: (@Composable () -> Unit)?, below: @Composable ColumnScope.() -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    BoxWithConstraints(Modifier.fillMaxSize().safeDrawingPadding().padding(horizontal = 16.dp, vertical = 10.dp)) {
        val isOnItsSide = maxWidth > maxHeight
        val picture = @Composable { modifier: Modifier -> Box(modifier.fillMaxWidth().clip(MaterialTheme.shapes.large), content = scene) }
        // A new chapter starts at its top.
        val scroll = key(at) { rememberScrollState() }
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                KidIconButton(KidIcons.Back, stringResource(R.string.stories_back), onBack, Modifier.size(48.dp), color = colors.onSurface, background = colors.surfaceContainerHighest)
                Column(Modifier.weight(1f)) {
                    Text(title, Modifier.semantics { heading() }, style = KidType.section.copy(fontSize = 19.sp, lineHeight = 23.sp), maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text(detail, style = KidType.body.copy(fontSize = 15.sp, lineHeight = 19.sp), color = colors.onSurfaceVariant)
                }
                if (isOnItsSide) {
                    Dots(at, chapters)
                    actions()
                }
            }
            if (!isOnItsSide) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                    Dots(at, chapters)
                    actions()
                }
            }
            val text = @Composable { modifier: Modifier, isAlone: Boolean ->
                Column(modifier.softEnd(scroll).verticalScroll(scroll), Arrangement.spacedBy(14.dp)) {
                    if (isAlone) picture(Modifier.height(240.dp))
                    words()
                }
            }
            if (isOnItsSide) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Column(Modifier.weight(1f), Arrangement.spacedBy(10.dp)) {
                        picture(Modifier.weight(1f))
                        card?.invoke()
                    }
                    Column(Modifier.weight(1.2f), Arrangement.spacedBy(8.dp)) {
                        text(Modifier.weight(1f), false)
                        below()
                    }
                }
            } else {
                text(Modifier.weight(1f), true)
                card?.invoke()
                below()
            }
        }
    }
}

/** Where in the story this is. The line under the title says it too. */
@Composable
private fun Dots(at: Int, chapters: Int) {
    val colors = MaterialTheme.colorScheme
    Row(Modifier.clearAndSetSemantics {}, Arrangement.spacedBy(8.dp)) {
        repeat(chapters) {
            Box(Modifier.height(12.dp).width(if (it == at) 30.dp else 12.dp).clip(CircleShape).background(if (it == at) colors.tertiary else if (it < at) colors.primary else colors.surfaceContainerHighest))
        }
    }
}

@Composable
private fun StepButton(icon: ImageVector, @StringRes label: Int, enabled: Boolean, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    KidIconButton(
        icon, stringResource(label), { if (enabled) onClick() },
        Modifier.size(if (isPhoneWindow()) 48.dp else 56.dp).alpha(if (enabled) 1f else 0.4f).semantics { if (!enabled) disabled() },
        color = colors.onSurface, background = colors.surfaceContainerHighest,
    )
}

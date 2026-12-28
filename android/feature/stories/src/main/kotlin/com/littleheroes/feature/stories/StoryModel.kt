package com.littleheroes.feature.stories

import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.KidServices
import com.littleheroes.core.data.NewStory
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.SavedStory
import com.littleheroes.core.data.StoryChoices
import com.littleheroes.core.data.StoryFriend
import com.littleheroes.core.data.StoryPlan
import com.littleheroes.core.data.StoryScene
import com.littleheroes.core.data.StorySpark
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.voice.AndroidStorySpeaker
import com.littleheroes.core.voice.NoVoiceException
import com.littleheroes.core.voice.StorySpeaker
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlin.time.Duration.Companion.seconds

/** What the kid picked so far. Nulls stand for the first of a list. */
internal data class Draft(
    val place: StoryPlace = StoryPlace.Space,
    val lessonId: String? = null,
    /** From their day, everything comes along until it is tapped away. */
    val without: Set<StorySpark> = emptySet(),
    val friends: List<StoryFriend> = emptyList(),
    val wish: String = "",
    val goesOnFrom: SavedStory? = null,
    val grownUpReads: Boolean = false,
) {
    fun lessonOf(choices: StoryChoices) = choices.lessons.find { it.id == lessonId } ?: choices.lessons.first()

    fun toggle(friend: StoryFriend) = copy(friends = if (friend in friends) friends - friend else (friends + friend).take(NewStory.MAX_FRIENDS))

    fun toPlan(choices: StoryChoices) = StoryPlan(place.id, lessonOf(choices).id, wish.trim(), choices.sparks - without, friends, goesOnFrom)
}

internal sealed interface Painted {
    data class Ready(val url: String) : Painted
    data object Missing : Painted
}

/** Tonight's story from the first choice to the last page. It lives as long as the app is open, across its pages. */
internal class StoryModel(private val kid: KidServices, private val speaker: StorySpeaker) : ViewModel() {
    var tab by mutableStateOf(StoriesTab.Tonight)
    var draft by mutableStateOf(Draft())

    var story by mutableStateOf<NewStory?>(null)
        private set

    /** A chapter is being written. */
    var isWriting by mutableStateOf(false)
        private set

    /** Why the last chapter didn't come. */
    var problem by mutableStateOf<Reason?>(null)
        private set
    var isReading by mutableStateOf(false)
        private set
    var hasNoVoice by mutableStateOf(false)
        private set
    var turnsByItself by mutableStateOf(true)

    /** The word whose meaning is shown. The page waits for it. */
    var tapped by mutableStateOf<String?>(null)

    /** The pictures of this chapter. A scene that isn't in here is still being painted. */
    var pictures by mutableStateOf(emptyMap<StoryScene, Painted>())
        private set
    var scene by mutableStateOf(StoryScene.Journey)
    private var painting: Job? = null

    private var writing: Job? = null
    private var reading: Job? = null
    private var plan: StoryPlan? = null

    /** Picks up where another story ended. */
    fun goOnFrom(earlier: SavedStory) {
        draft = Draft(place = StoryPlace.of(earlier.placeId), goesOnFrom = earlier)
    }

    fun start(choices: StoryChoices) {
        plan = draft.toPlan(choices)
        story = null
        write()
    }

    /** The next page, or the same one again after a problem. */
    fun write() {
        if (isWriting || story?.isDone == true) return
        val plan = plan ?: return
        stopReading()
        isWriting = true
        problem = null
        tapped = null
        writing = viewModelScope.launch {
            try {
                story = story?.let { kid.storyMaker.next(it) } ?: kid.storyMaker.begin(plan)
                isWriting = false
                paint(StoryScene.entries)
                if (!draft.grownUpReads) read()
            } catch (e: HeroException) {
                problem = e.reason
                isWriting = false
            }
        }
    }

    /** The words don't wait for the pictures. */
    private fun paint(scenes: List<StoryScene>) {
        val story = story ?: return
        painting?.cancel()
        pictures = pictures.takeIf { scenes.size == 1 }.orEmpty() - scenes.toSet()
        if (scenes.size > 1) scene = StoryScene.Journey
        painting = viewModelScope.launch {
            scenes.forEach { scene ->
                launch {
                    val picture = kid.storyMaker.paint(story, scene)
                    pictures = pictures + (scene to if (picture == null) Painted.Missing else Painted.Ready(picture))
                }
            }
        }
    }

    fun paintAgain() = paint(listOf(scene))

    fun read() {
        val chapter = story?.chapters?.last() ?: return
        stopReading()
        isReading = true
        hasNoVoice = false
        reading = viewModelScope.launch {
            val reader = kid.storybook.reader.first()
            try {
                speaker.read(chapter.text, reader.voice)
            } catch (_: NoVoiceException) {
                hasNoVoice = true
            }
            // Whoever cancels this has already said that nobody reads.
            isReading = false
            val pause = reader.pagePause.takeIf { !hasNoVoice } ?: return@launch
            delay(pause)
            if (turnsByItself && tapped == null) write()
        }
    }

    fun stopReading() {
        reading?.cancel()
        reading = null
        isReading = false
    }

    /** Back to bed. What was written stays on the shelf. */
    fun close() {
        writing?.cancel()
        painting?.cancel()
        pictures = emptyMap()
        stopReading()
        isWriting = false
        problem = null
        story = null
        tapped = null
        plan = null
        draft = Draft(grownUpReads = draft.grownUpReads)
    }
}

/** The same one on every page of the stories, and another one for each kid. */
@Composable
internal fun storyModel(scope: KidScope): StoryModel {
    val activity = LocalActivity.current as ComponentActivity
    val context = LocalContext.current
    val given = LocalStorySpeaker.current
    return viewModel(activity, key = "story ${scope.kid.id}") { StoryModel(scope.services.kid, given ?: AndroidStorySpeaker(context, scope.services.storyReading, 10.seconds)) }
}

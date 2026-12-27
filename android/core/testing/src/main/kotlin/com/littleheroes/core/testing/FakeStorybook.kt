package com.littleheroes.core.testing

import com.littleheroes.core.contract.StoryVoices
import com.littleheroes.core.data.Activity
import com.littleheroes.core.data.ActivityRepository
import com.littleheroes.core.data.Evening
import com.littleheroes.core.data.EveningStep
import com.littleheroes.core.data.Recorded
import com.littleheroes.core.data.SavedStory
import com.littleheroes.core.data.StepPay
import com.littleheroes.core.data.StoryBlock
import com.littleheroes.core.data.StoryChapter
import com.littleheroes.core.data.StoryReader
import com.littleheroes.core.data.StorybookRepository
import com.littleheroes.core.data.storyStickers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import java.time.Instant
import java.time.LocalDate

class FakeStorybook(private val activities: ActivityRepository, private val record: (String) -> Unit) : StorybookRepository {
    private fun chapter(title: String, vararg lines: String, choice: String? = null) =
        StoryChapter(title, lines.map { StoryBlock(if (it.startsWith("“")) StoryBlock.Kind.Dialogue else StoryBlock.Kind.Paragraph, it) }, choice = choice)

    private val lighthouse = listOf(
        chapter("The blinking light", "The sea was calm, and the lighthouse blinked slowly, like a sleepy eye.", "Juniper and Rex rowed closer."),
        chapter(
            "A song for the sea", "Juniper hummed a soft tune. The waves came closer to listen.",
            "One by one, the little boats stopped rocking and rested on the water.", "“More, please,” yawned the lighthouse.", choice = "Sing the moon song",
        ),
        chapter("The moon song", "The moon leaned down to hear it."),
        StoryChapter("Good night, sea", listOf(StoryBlock(StoryBlock.Kind.Paragraph, "Everything was quiet."), StoryBlock(StoryBlock.Kind.Breath, "One last slow breath"), StoryBlock(StoryBlock.Kind.Whisper, "Good night, Juniper."))),
    )

    private fun story(id: Int, title: String, place: String, day: Int, favorite: Boolean = false) = SavedStory(
        "story_$id", title, place, storyStickers[id], Instant.parse("2026-12-${day}T01:30:00Z"), favorite, lighthouse,
    )

    override val saved = MutableStateFlow(
        listOf(
            story(1, "The Sleepy Lighthouse", "pirate_lagoon", 26, favorite = true),
            story(2, "Rex and the Quiet Comet", "space", 24),
            story(3, "The Long Nap", "dino_jungle", 23, favorite = true),
            story(4, "The Shy Drawbridge", "enchanted_castle", 21),
            story(5, "Dragon Under the Bed", "enchanted_castle", 19),
            story(6, "A Crown for the Night", "space", 17),
        ),
    )
    override val reader = MutableStateFlow(StoryReader("Rex", StoryVoices.pets.first().voice, "assets/pets/rex.webp"))

    override val evening = MutableStateFlow(
        Evening(LocalDate.parse("2026-12-25"), EveningStep(isDone = true), EveningStep(false, StepPay(15, 10, 8)), EveningStep(false, StepPay(30, 15, 15))),
    )

    override suspend fun finishPajamas(evening: Evening): Recorded {
        val done = activities.record(Activity("pajamas_tidy", "pajamas_tidy", "Pajamas & Tidy Up", cycleId = evening.day.toString()))
        if ((done as? Recorded.Saved)?.alreadyPaid != true) this.evening.update { it.copy(pajamas = it.pajamas.copy(isDone = true)) }
        return done
    }

    override fun setFavorite(story: SavedStory, favorite: Boolean) {
        record("setFavorite ${story.id} $favorite")
        saved.update { all -> all.map { if (it.id == story.id) it.copy(isFavorite = favorite) else it } }
    }
}

package com.littleheroes.core.testing

import com.littleheroes.core.contract.StoryLook
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.NewStory
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.Recorded
import com.littleheroes.core.data.StoryBlock
import com.littleheroes.core.data.StoryBlock.Kind
import com.littleheroes.core.data.StoryChapter
import com.littleheroes.core.data.StoryChoices
import com.littleheroes.core.data.StoryFriend
import com.littleheroes.core.data.StoryMakerRepository
import com.littleheroes.core.data.StoryPlan
import com.littleheroes.core.data.StoryScene
import com.littleheroes.core.data.StorySpark
import com.littleheroes.core.data.storyStickers
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** Tells the sketch's story. */
class FakeStoryMaker(private val online: StateFlow<Boolean>, private val record: (String) -> Unit) : StoryMakerRepository {
    override val choices = MutableStateFlow(
        StoryChoices(
            lessons = StoryLook.lessons.filter { it.season == null || it.season == "winter" },
            sparks = listOf(StorySpark(StorySpark.Kind.Chore, "Fed the dog"), StorySpark(StorySpark.Kind.Trip, "Rex's Coral Reef Expedition"), StorySpark(StorySpark.Kind.Gear, "Hero Cowl"), StorySpark(StorySpark.Kind.Chore, "Tidied up")),
            friends = listOf(StoryFriend("Pip", "firefly", "shy but kind"), StoryFriend("Drift", "otter", "always sleepy"), StoryFriend("Moss", "owl", "knows every path")),
        ),
    )

    /** What the server will say to the next chapter, and what to wait for before it answers. */
    var problem: Reason? = null
    var wait: CompletableDeferred<Unit>? = null
    var reward: Recorded? = Recorded.Saved(coins = 30, xp = 20, sparks = 15)

    private fun chapter(title: String, vararg blocks: Pair<Kind, String>) = StoryChapter(title, blocks.map { (kind, text) -> StoryBlock(kind, text) })

    private val chapters = listOf(
        chapter("A light in the ferns", Kind.Paragraph to "Juniper and Rex walked deep in the fern jungle.", Kind.Dialogue to "“Did you hear that?” said Rex."),
        chapter(
            "The lantern path", Kind.Paragraph to "Juniper lit a warm lantern. “We will walk you home,” she whispered. “One brave step at a time.”",
            Kind.Paragraph to "Pip came too. The path curled under the stars, and nobody had to hurry.",
            Kind.Dialogue to "“Hold my paw,” said Rex. “I am big, and I am right here.”", Kind.Breath to "Breathe in slowly, and out again",
        ),
        chapter("Almost home", Kind.Paragraph to "Up ahead, a golden window glowed.", Kind.Whisper to "What a kind heart you have, Juniper."),
        chapter("Sweet dreams", Kind.Paragraph to "Everything was cozy again.", Kind.Whisper to "Good night, stars. Good night, Juniper.", Kind.Breath to "One last slow breath"),
    )

    private suspend fun told(count: Int, placeId: String, lessonId: String): NewStory {
        wait?.await()
        problem?.let { throw HeroException(it) }
        if (!online.value) throw HeroException(Reason.Offline)
        return NewStory("story_new", "Juniper's Adventure in Dino Jungle", placeId, lessonId, storyStickers.first(), chapters.take(count), if (count == NewStory.CHAPTERS) reward else null)
    }

    override suspend fun begin(plan: StoryPlan): NewStory {
        record("begin ${plan.placeId} ${plan.lessonId} wish=${plan.wish} sparks=${plan.sparks.map { it.text }} friends=${plan.friends.map { it.name }} from=${plan.goesOnFrom?.id}")
        return told(1, plan.placeId, plan.lessonId)
    }

    /** Null: a picture doesn't come. */
    var picture: String? = null

    override suspend fun paint(story: NewStory, scene: StoryScene): String? {
        painted += story.chapters.size to scene
        return picture
    }

    override val lookNeedsAnother = MutableStateFlow(false)
    var looksWork = true

    override suspend fun paintLookAgain(): Boolean {
        record("paintLookAgain")
        wait?.await()
        if (looksWork) lookNeedsAnother.value = false
        return looksWork
    }

    override suspend fun keepLook() {
        record("keepLook")
        lookNeedsAnother.value = false
    }

    val painted = mutableListOf<Pair<Int, StoryScene>>()

    override suspend fun next(story: NewStory): NewStory {
        record("chapter ${story.chapters.size + 1}")
        return told(story.chapters.size + 1, story.placeId, story.lessonId)
    }
}

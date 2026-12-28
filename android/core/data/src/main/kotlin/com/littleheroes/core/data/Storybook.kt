package com.littleheroes.core.data

import com.littleheroes.core.contract.LedgerIds
import com.littleheroes.core.contract.StoryVoice
import com.littleheroes.core.contract.StoryVoices
import com.littleheroes.core.contract.WebData
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNot
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.launch
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.time.Instant
import java.time.LocalDate
import kotlin.time.Duration
import kotlin.time.Duration.Companion.seconds

/** A bedtime story on the kid's own shelf. */
data class SavedStory(
    val id: String,
    val title: String,
    /** The web's ID of the place it is set in, such as `dino_jungle`. */
    val placeId: String?,
    val sticker: StorySticker?,
    val savedAt: Instant?,
    val isFavorite: Boolean,
    val chapters: List<StoryChapter>,
)

/** What a kid gets for a story they heard to the end. */
data class StorySticker(val id: String, val name: String, val emoji: String)

data class StoryChapter(
    val title: String,
    val blocks: List<StoryBlock>,
    /** Painted for this chapter. Null when it is only on the tablet that made it. */
    val pictureUrl: String? = null,
    /** What the kid decided at the end of it. */
    val choice: String? = null,
    /** The second picture, of the big moment. */
    val bigPictureUrl: String? = null,
) {
    /** For reading aloud. */
    val text: String get() = blocks.joinToString("\n\n") { it.text }
}

data class StoryBlock(val kind: Kind, val text: String) {
    enum class Kind { Paragraph, Dialogue, Breath, Whisper }
}

/** The pet that comes along, and the voice that reads: the parent may have picked another pet's. */
data class StoryReader(
    val petName: String,
    val voice: StoryVoice,
    /** On the family's web app. Null for a pet the family made itself. */
    val petPicture: String? = null,
    /** How long to wait before a page turns by itself. Null when the family turned timers off. */
    val pagePause: Duration? = 3.seconds,
)

/** What a kid did of tonight's three steps. */
data class Evening(val day: LocalDate, val teeth: EveningStep, val pajamas: EveningStep, val story: EveningStep) {
    val next: Next
        get() = when {
            !teeth.isDone -> Next.Teeth
            !pajamas.isDone && !pajamas.isHeld -> Next.Pajamas
            !story.isDone -> Next.Story
            else -> Next.Sleep
        }

    enum class Next { Teeth, Pajamas, Story, Sleep }
}

data class EveningStep(
    val isDone: Boolean,
    /** Null when it pays nothing, or this tablet doesn't know yet. */
    val pay: StepPay? = null,
    /** The server takes it only after a parent answered about something like it, such as tidying the playroom. */
    val isHeld: Boolean = false,
)

/** [goldPoints] come with a parent's yes, the rest at once. */
data class StepPay(val coins: Long, val sparks: Long, val goldPoints: Long)

interface StorybookRepository {
    /** Newest first. */
    val saved: Flow<List<SavedStory>>
    val reader: Flow<StoryReader>
    fun setFavorite(story: SavedStory, favorite: Boolean)

    val evening: Flow<Evening>

    /** See [ActivityRepository.record]. */
    suspend fun finishPajamas(evening: Evening): Recorded
}

val storyStickers: List<StorySticker> by lazy {
    WebData.load("story_stickers").jsonArray.map { it.jsonObject }.map { sticker ->
        fun text(key: String) = sticker.getValue(key).jsonPrimitive.content
        StorySticker(text("id"), text("name"), text("emoji"))
    }
}

/** The household's `bedtime_stories`, which the web writes too (shared/domainSync.js). */
internal class HouseholdStorybook(
    private val home: KidHome,
    private val activities: ActivityRepository,
    private val daily: HouseholdQuests,
) : StorybookRepository {
    override val saved: Flow<List<SavedStory>> = combine(
        home.hero,
        home.forPlayer { path, kid -> home.documents.watchAll("$path/bedtime_stories").filterNot { it.value.isEmpty() && it.fromCache }.map { kid to it.value } },
    ) { hero, (kid, stories) ->
        stories.filter { it.fields.isFor(kid, hero.text("name")) }.mapNotNull { it.toSavedStory() }.sortedByDescending { it.savedAt ?: Instant.EPOCH }
    }.distinctUntilChanged()

    /** Older stories only say the kid's name. */
    private fun Fields.isFor(kid: String, name: String?): Boolean = text("heroId")?.let { it == kid } ?: (name != null && text("heroName") == name)

    override val reader: Flow<StoryReader> = combine(
        home.hero,
        home.forPlayer { path, kid -> home.documents.watch(path, "parentSettings", "pets").mapNotNull { seen -> seen.value?.let { kid to it } } },
    ) { hero, (kid, household) ->
        val homemade = (household["pets"] as? List<*>).orEmpty().mapNotNull { it.asFields()?.toHomemadePet() }
        fun find(id: String): StoryReader? = StoryVoices.pets.find { it.id == id }?.let { StoryReader(it.name, it.voice, petPictures[it.id]) }
            ?: homemade.find { it.id == id }?.let { StoryReader(it.name, StoryVoices.ofKind(it.kind)) }
        val pet = find(hero.text("activePetId") ?: FIRST_PET) ?: find(FIRST_PET)!!
        val picked = household["parentSettings"].asFields().voicesFor(listOf(kid))[kid]?.let(::find)
        // As in src/utils/adjustableTimer.js.
        val pause = when (household["parentSettings"].asFields()?.text("timerMode")) {
            "off" -> null
            "extended" -> 30.seconds
            else -> 3.seconds
        }
        pet.copy(voice = (picked ?: pet).voice, pagePause = pause)
    }.distinctUntilChanged()

    override fun setFavorite(story: SavedStory, favorite: Boolean) {
        val now = home.now()
        val path = "households/${home.account.ready().householdCode}/bedtime_stories/${story.id}"
        home.scope.launch {
            try {
                heroErrors {
                    home.documents.update(
                        path,
                        mapOf("isFavorite" to favorite, "favoriteUpdatedAt" to now.toEpochMilli(), "updatedAt" to now.toEpochMilli(), "_domainUpdatedAt" to now.toString()),
                    )
                }
            } catch (_: HeroException) {
                // Firestore has already put back what the server refused.
            }
        }
    }

    private fun payFor(type: String): Flow<StepPay?> = home.forPlayer { path, _ ->
        home.documents.watch("$path/reward_rules/$type").map { it.value?.toStepPay() }
    }

    private data class Done(val kid: String, val receipts: List<Doc>, val waiting: Set<String>, val unsent: List<UnsentActivity>)

    private val done = combine(home.forPlayer { _, kid -> flowOf(kid) }, daily.receipts, daily.waiting, activities.unsent, ::Done)

    override val evening: Flow<Evening> = combine(done, daily.day, payFor(PAJAMAS), payFor(STORY)) { done, day, pajamasPay, storyPay ->
        // A parent's "one more try" opens a step again.
        val takenBack = done.receipts.mapNotNullTo(mutableSetOf()) { it.fields["refs"].asFields()?.text("reversesTxnId") }
        fun step(type: String, pay: StepPay?) = EveningStep(
            isDone = done.receipts.any { it.id !in takenBack && it.isFor(done.kid, type, day) } || done.unsent.any { it.kidId == done.kid && it.type == type && !it.failed },
            pay = pay,
            isHeld = LedgerIds.canonicalTaskId(type) in done.waiting,
        )
        val brushed = done.receipts.any { with(daily) { it.fields.chore(done.kid, it.id, day) } == BRUSHING } || BRUSHING in done.waiting ||
            done.unsent.any { it.kidId == done.kid && !it.failed && LedgerIds.canonicalTaskId(it.id) == BRUSHING }
        Evening(day, EveningStep(brushed), step(PAJAMAS, pajamasPay), step(STORY, storyPay))
    }.distinctUntilChanged()

    /** Both count once for each day, which follows the activity in the receipt's ID. Another try has more after it. */
    private fun Doc.isFor(kid: String, type: String, day: LocalDate): Boolean {
        val refs = fields["refs"].asFields().orEmpty()
        val activity = refs.text("activityId") ?: return false
        return fields.text("type") == "EARN_ACTIVITY" && refs.text("activityType") == type &&
            id.startsWith(LedgerIds.activityTxnId(kid, type, activity, day.toString()))
    }

    override suspend fun finishPajamas(evening: Evening): Recorded = activities.record(
        Activity(PAJAMAS, PAJAMAS, "Pajamas & Tidy Up", cycleId = evening.day.toString(), taskId = PAJAMAS, goldPoints = evening.pajamas.pay?.goldPoints ?: 0),
    )

    private companion object {
        const val FIRST_PET = "1"
        const val BRUSHING = "bedtime_brush"
        const val PAJAMAS = "pajamas_tidy"
        const val STORY = "bedtime_story"
        val petPictures by lazy {
            WebData.load("pets").jsonArray.map { it.jsonObject }.associate { it.getValue("id").jsonPrimitive.content to it.getValue("image").jsonPrimitive.content }
        }
    }
}

/** The server refuses a rule that is off. */
private fun Fields.toStepPay(): StepPay? {
    if (this["active"] == false) return null
    return StepPay(number("tokens") ?: 0, number("sparks") ?: 0, number("points") ?: 0)
}

internal fun Doc.toSavedStory(): SavedStory? {
    val chapters = ((fields["acts"] ?: fields["chapters"]) as? List<*>).orEmpty().mapNotNull { it.asFields()?.toChapter() }
    if (chapters.isEmpty()) return null
    val stickerId = fields.text("constellationStickerId")
    return SavedStory(
        id = id,
        title = fields.text("title") ?: chapters.first().title,
        placeId = fields.text("realmId"),
        sticker = storyStickers.find { it.id == stickerId },
        savedAt = fields.time("savedAt") ?: fields.time("createdAt"),
        isFavorite = fields["isFavorite"] == true,
        chapters = chapters,
    )
}

private val blockKinds = mapOf(
    "paragraph" to StoryBlock.Kind.Paragraph, "dialogue" to StoryBlock.Kind.Dialogue,
    "breathCue" to StoryBlock.Kind.Breath, "whisper" to StoryBlock.Kind.Whisper,
)

/** Any family device can write a story, so an address elsewhere isn't opened. */
private fun Fields.storyPicture(key: String) = picture(key)?.takeIf { it.startsWith("data:image/") || it.startsWith(PHOTOS) }

internal fun Fields.toChapter(): StoryChapter? {
    val blocks = (this["blocks"] as? List<*>).orEmpty().mapNotNull { saved ->
        val block = saved.asFields() ?: return@mapNotNull null
        StoryBlock(blockKinds[block.text("type")] ?: return@mapNotNull null, block.text("text") ?: return@mapNotNull null)
    }.ifEmpty {
        (text("text") ?: text("chapterText")).orEmpty().split(Regex("\n{2,}")).map { it.trim() }.filter { it.isNotEmpty() }
            .map { StoryBlock(StoryBlock.Kind.Paragraph, it) }
    }
    if (blocks.isEmpty()) return null
    return StoryChapter(
        title = text("title").orEmpty(),
        blocks = blocks,
        pictureUrl = storyPicture("imageUrl"),
        bigPictureUrl = storyPicture("imageUrlB"),
        choice = text("childChoice"),
    )
}

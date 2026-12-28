package com.littleheroes.core.data

import com.littleheroes.core.contract.FocusHabits
import com.littleheroes.core.contract.PictureBooks
import com.littleheroes.core.contract.PictureCheck
import com.littleheroes.core.contract.StoryLesson
import com.littleheroes.core.contract.StoryLook
import com.littleheroes.core.contract.StoryMemory
import com.littleheroes.core.contract.WebData
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.flow.updateAndGet
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.IOException
import java.time.Duration
import java.time.LocalDate
import kotlin.time.Duration.Companion.seconds

/** Something real that can come into the story. */
data class StorySpark(val kind: Kind, val text: String) {
    enum class Kind { Chore, Trip, Gear }
}

/** What a kid can pick for a new story. Places are always all there. */
data class StoryChoices(
    /** Without the ones that rest because the kid heard them lately. */
    val lessons: List<StoryLesson>,
    /** From today, at most 4. */
    val sparks: List<StorySpark>,
    /** From earlier stories, the most familiar first. */
    val friends: List<StoryFriend>,
)

data class StoryPlan(
    val placeId: String,
    val lessonId: String,
    /** The server cleans it, and tells the parent's log when it can't be used. */
    val wish: String = "",
    val sparks: List<StorySpark> = emptyList(),
    /** At most 2. */
    val friends: List<StoryFriend> = emptyList(),
    val goesOnFrom: SavedStory? = null,
)

/** A story that is being told, one chapter at a time. */
class NewStory internal constructor(
    val id: String,
    val title: String,
    val placeId: String,
    val lessonId: String,
    val sticker: StorySticker,
    val chapters: List<StoryChapter>,
    /** What the web saves of it. */
    internal val saved: Fields,
    internal val request: Fields,
    internal val summaries: List<String>,
    /** Set with the last chapter. Null when the server didn't take it, for example because another bedtime chore still waits for a parent. */
    val reward: Recorded?,
) {
    /** For tests. */
    constructor(id: String, title: String, placeId: String, lessonId: String, sticker: StorySticker, chapters: List<StoryChapter>, reward: Recorded?) :
        this(id, title, placeId, lessonId, sticker, chapters, emptyMap(), emptyMap(), emptyList(), reward)

    val isDone: Boolean get() = chapters.size == CHAPTERS

    companion object {
        const val CHAPTERS = 4
        const val MAX_WISH = 90
        const val MAX_FRIENDS = 2
    }
}

interface StoryMakerRepository {
    val choices: Flow<StoryChoices>

    /** Writes the first chapter and puts the story on the shelf. Can take a minute, and needs a connection. */
    suspend fun begin(plan: StoryPlan): NewStory

    /** The same story with one more chapter. The last one also gives the reward. */
    suspend fun next(story: NewStory): NewStory

    /**
     * Paints one picture of the last chapter and keeps it with the story. Null when it didn't work:
     * the story goes on without it. Can take a minute.
     */
    suspend fun paint(story: NewStory, scene: StoryScene): String?

    /** The picture that all paintings follow didn't come out well, and the kid may want another. */
    val lookNeedsAnother: Flow<Boolean>

    /** False when it didn't work. Can take a minute. */
    suspend fun paintLookAgain(): Boolean
    suspend fun keepLook()
}

/** Follows src/services/bedtimeStoryService.js. The server writes the chapters and checks every word that is sent. */
internal class HouseholdStoryMaker(
    private val home: KidHome,
    private val activities: ActivityRepository,
    private val daily: HouseholdQuests,
    private val storybook: StorybookRepository,
    private val safety: StorySafetyLog,
    private val server: HomeServer,
    private val idToken: suspend () -> String?,
    private val dice: (Int) -> Int = { (0 until it).random() },
    lookStore: LookStore = MemoryLooks(),
    private val shrink: Shrink = ::shrinkPicture,
) : StoryMakerRepository {
    private val looks = StoryLooks(home, lookStore, shrink) { body, path -> ask(body, path) }

    private fun lookOf(kidId: String, hero: Fields, house: Fields): LookOf {
        val petId = hero.text("activePetId") ?: "1"
        // Everyone wears pajamas until the web's table of avatars can be read here.
        return LookOf(kidId, outfit = "", petId, StoryLook.species(petOf(petId, house).fullName))
    }

    private val family: Flow<Fields> = home.forPlayer { path, _ -> home.documents.watch(path, "parentSettings", "pets").mapNotNull { it.value } }

    private val doneToday: Flow<List<String>> = home.forPlayer { path, kid ->
        combine(home.documents.watchAll("$path/task_logs", orderBy = "timestamp" to true, limit = LOGS), daily.day, home.clock) { logs, day, clock ->
            logs.value.map { it.fields }.filter { log ->
                log.text("heroId") == kid && log.text("status") != "rejected" && log.text("category") != "companion_exploration" &&
                    log.text("taskId")?.startsWith("expedition_") != true &&
                    (log.time("completedAt") ?: log.time("timestamp"))?.atZone(clock.zone)?.toLocalDate() == day
            }.mapNotNull { it.text("taskTitle") }.distinct().take(MAX_SPARKS)
        }
    }

    override val choices: Flow<StoryChoices> = combine(home.hero, doneToday, daily.day, home.clock) { hero, chores, day, clock ->
        val now = home.now()
        StoryChoices(
            lessons = StoryLook.lessonsNow(
                hero.history().mapNotNull { told -> told.text("moralId")?.let { it to (told.number("timestamp") ?: 0) } },
                StoryLook.season(now.atZone(clock.zone).monthValue), now.toEpochMilli(),
            ),
            sparks = sparks(chores, hero.trips(day, clock), hero.gear()),
            friends = StoryMemory.friends(hero[MEMORY].asFields().orEmpty()).map { StoryFriend(it.name, it.role, it.trait) },
        )
    }.distinctUntilChanged()

    /** One of each first, as in buildTodayAdventureChips. */
    private fun sparks(chores: List<String>, trips: List<String>, gear: String): List<StorySpark> {
        val done = chores.map { StorySpark(StorySpark.Kind.Chore, it) }
        val away = trips.map { StorySpark(StorySpark.Kind.Trip, it) }
        return (done.take(1) + away.take(1) + StorySpark(StorySpark.Kind.Gear, gear) + done.drop(1) + away.drop(1)).take(MAX_SPARKS)
    }

    private fun Fields.history(): List<Fields> = (this[HISTORY] as? List<*>).orEmpty().mapNotNull { it.asFields() }

    private fun Fields.trips(day: LocalDate, clock: HouseholdClock): List<String> = (this["expeditionHistory"] as? List<*>).orEmpty().mapNotNull { it.asFields() }
        .filter { (it.time("claimedAt") ?: it.time("endTime") ?: it.time("startTime"))?.atZone(clock.zone)?.toLocalDate() == day }
        .mapNotNull { trip ->
            val land = trip.text("biomeName") ?: return@mapNotNull null
            val pet = trip.text("petName")?.split(Regex("\\s+the\\s+", RegexOption.IGNORE_CASE))?.first()?.trim()
            listOfNotNull(pet?.let { "$it's" }, land, "Expedition".takeIf { !land.endsWith("expedition", ignoreCase = true) }).joinToString(" ")
        }.distinct()

    private fun Fields.gear(): String = text("equippedWeapon")?.let { id -> gearNames[id] } ?: FIRST_GEAR

    override suspend fun begin(plan: StoryPlan): NewStory {
        val kid = home.playingKid()
        val hero = kid.fields + ("id" to kid.id)
        val now = home.now().toEpochMilli()
        val petId = hero.text("activePetId") ?: "1"
        val house = family.first()
        val pet = petOf(petId, house)
        val sticker = storyStickers[dice(storyStickers.size)]
        val name = hero.text("name") ?: "Little Hero"
        val place = placeNames[plan.placeId].orEmpty()
        val from = plan.goesOnFrom?.let { earlier ->
            mapOf(
                "storyId" to earlier.id, "title" to earlier.title, "realmId" to earlier.placeId.orEmpty(), "realmName" to placeNames[earlier.placeId].orEmpty(),
                "summary" to earlier.chapters.last().text.replace(Regex("\\s+"), " ").take(200),
            )
        }
        val saved = mapOf(
            "id" to "story_$now", "heroId" to kid.id, "heroName" to name, "realmId" to plan.placeId, "realmName" to place, "moralId" to plan.lessonId,
            "customWish" to plan.wish.trim().take(NewStory.MAX_WISH), "narrationMode" to "rex",
            "constellationStickerId" to sticker.id, "constellationStickerName" to sticker.name, "constellationStickerEmoji" to sticker.emoji,
            "title" to "$name's Adventure in $place", "petId" to petId, "petName" to pet.fullName, "userChoices" to emptyList<String>(),
            "selectedFriends" to plan.friends.take(NewStory.MAX_FRIENDS).map { mapOf("name" to it.name, "role" to it.role, "trait" to it.trait) },
            "sequelContext" to from, "sequelOfStoryId" to plan.goesOnFrom?.id,
            "completed" to false, "isFavorite" to false, "createdAt" to now, "savedAt" to now,
        )
        val request = requestFor(hero, house, pet, petId, plan, saved)
        return NewStory("story_$now", saved.getValue("title") as String, plan.placeId, plan.lessonId, sticker, emptyList(), saved, request, emptyList(), null).withChapter()
    }

    private class Pet(val name: String, val fullName: String, val backstory: String)

    private fun petOf(id: String, house: Fields): Pet {
        val homemade = (house["pets"] as? List<*>).orEmpty().mapNotNull { it.asFields() }.find { it["isCustom"] == true && it.text("id") == id }
        val pet = homemade ?: webPets[id] ?: webPets.getValue("1")
        val full = pet.text("name") ?: "Rex"
        return Pet(pet.text("shortName") ?: full, full, pet.text("backstory").orEmpty())
    }

    /** Everything about the kid is read when the story starts, and stays the same until it ends. */
    private suspend fun requestFor(hero: Fields, house: Fields, pet: Pet, petId: String, plan: StoryPlan, saved: Fields): Fields {
        val kid = hero.text("id").orEmpty()
        val settings = house["parentSettings"].asFields()
        val rules = settings.toFamilyStories()
        val profile = Doc(kid, hero).toKidStories().profile
        val look = lookOf(kid, hero, house)
        val shelf = storybook.saved.first()
        fun chosen(kind: StorySpark.Kind) = plan.sparks.filter { it.kind == kind }.map { it.text }
        return mapOf(
            "householdCode" to home.account.ready().householdCode,
            "heroName" to saved["heroName"], "heroId" to kid, "petId" to petId, "petName" to pet.name, "petSpecies" to look.species, "petBackstory" to pet.backstory,
            "heroLook" to look.outfit, "heroHair" to StoryLook.heroHair(kid), "petSkin" to look.petSkin,
            // What a parent decided.
            "ageBand" to profile.age.key, "tone" to profile.mood.key, "pronouns" to profile.kid.key, "petPronouns" to profile.pet.key,
            "avoidTopics" to rules.blockedTopics, "researchEnabled" to rules.freshIdeas, "parentIdeas" to rules.ideas,
            "heroInterests" to PictureBooks.interests((hero["interests"] as? List<*>).orEmpty().filterIsInstance<String>()),
            "focusHabits" to FocusHabits.of(hero["focusHabits"] as? List<*>, settings?.get("focusAreas") as? List<*>),
            "realmId" to plan.placeId, "moralId" to plan.lessonId,
            "daytimeAccomplishments" to chosen(StorySpark.Kind.Chore), "petExpeditions" to chosen(StorySpark.Kind.Trip),
            "equippedGear" to chosen(StorySpark.Kind.Gear).firstOrNull().orEmpty(), "magicItem" to "Starlight Lantern",
            "previousChoice" to "", "userChoices" to emptyList<String>(),
            "recentTitles" to shelf.map { it.title }.take(MAX_RECENT), "recentArchetypes" to hero.history().mapNotNull { it.text("archetypeId") }.take(MAX_RECENT),
            "selectedFriends" to saved["selectedFriends"], "sequelContext" to saved["sequelContext"],
        ) + StoryMemory.forRequest(hero[MEMORY].asFields().orEmpty())
    }

    override suspend fun next(story: NewStory): NewStory = if (story.isDone) story else story.withChapter()

    private suspend fun NewStory.withChapter(): NewStory {
        val number = chapters.size + 1
        val bible = saved["storyBible"]
        val body = (if (bible == null) request else request - listOf("ledgerDigest", "recurringCharacters")) +
            mapOf("actNumber" to number, "customWish" to saved["customWish"], "storyBible" to bible, "previousChapters" to summaries)
        val answer = ask(body)
        val act = ((answer["chapters"] as? List<*>)?.getOrNull(number - 1).asFields() ?: answer)
        val chapter = act.toChapter() ?: throw HeroException(Reason.Unknown)

        val events = (answer["safetyEvents"] as? List<*>).orEmpty().mapNotNull { it.asFields() }
        events.groupBy({ it.text("kind").orEmpty() }, { it.text("reason").orEmpty() }).forEach { (kind, reasons) ->
            // The kid's story doesn't wait for the parent's log.
            home.scope.launch { safety.add(kind, reasons) }
        }
        val words = chapter.text
        val now = home.now().toEpochMilli()
        val acts = (saved["acts"] as? List<*>).orEmpty() + mapOf(
            "actNumber" to number, "chapterNumber" to number, "chapterIndex" to number - 1, "title" to chapter.title, "text" to words, "chapterText" to words,
            "blocks" to act["blocks"], "whisperLine" to act.text("whisperLine").orEmpty(), "sleepyCue" to act.text("sleepyCue").orEmpty(),
            "moralReflection" to act.text("moralReflection").orEmpty(), "choices" to (act["choices"] as? List<*>).orEmpty(), "scenePlan" to act["scenePlan"],
            "summary" to act.text("summary").orEmpty(), "archetypeId" to act.text("archetypeId"), "isSleepingEnd" to (number == NewStory.CHAPTERS),
        ).filterValues { it != null }
        val isLast = number == NewStory.CHAPTERS
        val told = saved + mapOf(
            "acts" to acts, "actNumber" to number, "storyBible" to (answer["storyBible"].asFields() ?: bible), "archetypeId" to (saved["archetypeId"] ?: act.text("archetypeId")),
            // A wish that couldn't be used isn't kept anywhere.
            "customWish" to if (events.any { it.text("kind") == "wish-blocked" }) "" else saved["customWish"],
            "completed" to isLast, "updatedAt" to now, "_domainUpdatedAt" to home.now().toString(),
        ).filterValues { it != null }
        save(told)
        return NewStory(
            id, title, placeId, lessonId, sticker, chapters + chapter, told, request,
            summaries + act.text("summary").orEmpty().ifEmpty { words.split(Regex("(?<=[.!])\\s+")).first() }.take(MAX_SUMMARY),
            if (isLast) finish(told, now) else null,
        )
    }

    private suspend fun ask(body: Fields, path: String = STORY_PATH): Fields {
        val code = home.account.ready().householdCode
        val token = heroErrors { idToken() } ?: throw HeroException(Reason.NotAllowed)
        val answer = try {
            server.send(path, mapOf("Authorization" to "Bearer $token", "X-Household-Code" to code), toJson(body).toString())
        } catch (e: IOException) {
            throw HeroException(Reason.Offline, cause = e)
        }
        if (answer.status == TOO_MANY) throw HeroException(Reason.TooManyTries)
        return parseJsonObject(answer.body.decodeToString())?.takeIf { answer.status in 200..299 } ?: throw HeroException(Reason.Unknown)
    }

    /** The story that is being told, as it was last saved, and its pictures. */
    private class Shelf(val story: Fields, val pictures: Map<Pair<Int, StoryScene>, String>)
    private val shelf = MutableStateFlow(Shelf(emptyMap(), emptyMap()))

    override suspend fun paint(story: NewStory, scene: StoryScene): String? {
        val index = story.chapters.lastIndex
        val act = (story.saved["acts"] as? List<*>)?.getOrNull(index).asFields() ?: return null
        val body = paintingOf(story.saved, act, scene, 1 + dice(Int.MAX_VALUE - 1))
        val picture = withContext(Dispatchers.Default) { paintPage(story, body) } ?: return null
        val now = shelf.updateAndGet { if (it.story["id"] == story.id) Shelf(it.story, it.pictures + ((index to scene) to picture)) else it }
        if (now.story["id"] == story.id) write(now)
        return picture
    }

    private suspend fun paintPage(story: NewStory, plain: Fields): String? {
        fun request(key: String) = story.request.text(key).orEmpty()
        val look = LookOf(request("heroId"), request("heroLook"), request("petId"), request("petSpecies"))
        val follows = withTimeoutOrNull(LOOK_PATIENCE) { looks.reference(look) }
        val body = if (follows == null) plain else plain + ("referenceImages" to listOf(follows))
        val started = home.now()
        val first = painted(body, ::ask) ?: return null
        val isQuick = Duration.between(started, home.now()) < REPAINT_WITHIN
        // The server looks at it. One more try, so a page never waits much longer.
        val prompt = body.text("prompt")
        val verdict = if (isQuick && prompt != null) shrink(first, StoryLooks.LOOK_SIDE, 1f)?.let { looks.verdictOn(it) } else null
        val second = if (PictureCheck.needsAnother(verdict, look.petSkin)) {
            val noun = look.species.lowercase().ifEmpty { "dinosaur" }
            painted(body + mapOf("prompt" to "${PictureCheck.correction(verdict, look.petSkin, noun)} $prompt", "seed" to (body.number("seed") ?: 1) + NEXT_SEED), ::ask)
        } else {
            null
        }
        return second?.let { shrink(it, PAGE_SIDE, 1f) } ?: shrink(first, PAGE_SIDE, 1f)
    }

    private suspend fun lookNow() = lookOf(home.playingKid().id, home.playingKid().fields, family.first())

    @OptIn(ExperimentalCoroutinesApi::class)
    override val lookNeedsAnother: Flow<Boolean> = home.forPlayer { _, kid -> combine(home.hero, family) { hero, house -> lookOf(kid, hero, house) }.distinctUntilChanged().flatMapLatest(looks::needsAnother) }

    override suspend fun paintLookAgain(): Boolean = looks.paint(lookNow())

    override suspend fun keepLook() = looks.keep(lookNow())

    private fun save(story: Fields) = write(shelf.updateAndGet { Shelf(story, if (it.story["id"] == story["id"]) it.pictures else emptyMap()) })

    /** Not tied to the screen: without a connection a write returns only once it is sent. */
    private fun write(shelf: Shelf) {
        val story = withPictures(shelf.story, shelf.pictures)
        val path = "households/${home.account.ready().householdCode}/bedtime_stories/${story["id"]}"
        home.scope.launch {
            try {
                heroErrors { home.documents.merge(path, story) }
            } catch (_: HeroException) {
                // The kid still hears the story. It is missing from the shelf.
            }
        }
    }

    private suspend fun finish(story: Fields, now: Long): Recorded? {
        val hero = home.playingKid().fields
        // Another kid may have started to play while the chapter was on its way.
        if (home.playingKid().id != story["heroId"]) return null
        val openings = (story["acts"] as? List<*>).orEmpty().mapNotNull { it.asFields()?.text("text")?.take(120) }
        val plot = story["archetypeId"] ?: story["realmId"]
        val told = mapOf(
            "id" to story["id"], "seed" to now, "archetype" to plot, "archetypeId" to plot, "realmId" to story["realmId"], "title" to story["title"],
            "moralId" to story["moralId"], "chapterOpenings" to openings, "timestamp" to now,
        )
        home.updateHero(
            mapOf(
                MEMORY to StoryMemory.with(hero[MEMORY].asFields(), story, now),
                HISTORY to (listOf(told) + hero.history().filter { it["id"] != story["id"] }).take(MAX_RECENT),
            ),
        )
        val evening = storybook.evening.first()
        return try {
            activities.record(
                Activity(
                    "bedtime_story", story["id"] as String, story["title"] as String, cycleId = evening.day.toString(), taskId = "bedtime_story",
                    goldPoints = evening.story.pay?.goldPoints ?: 0,
                ),
            )
        } catch (_: HeroException) {
            null
        }
    }

    private companion object {
        const val MEMORY = "storyMemory"
        const val HISTORY = "bedtimeHistory"
        const val FIRST_GEAR = "Laser Toothbrush Saber"
        const val MAX_SPARKS = 4
        const val MAX_RECENT = 25
        const val MAX_SUMMARY = 220
        const val LOGS = 100L
        const val TOO_MANY = 429
        const val NEXT_SEED = 7_919
        val LOOK_PATIENCE = 25.seconds
        val REPAINT_WITHIN: Duration = Duration.ofSeconds(20)

        fun catalog(name: String) = (fromJson(WebData.load(name)) as List<*>).mapNotNull { it.asFields() }
        val webPets by lazy { catalog("pets").associateBy { it.text("id").orEmpty() } }
        val gearNames by lazy { catalog("rewards").mapNotNull { item -> item.text("title")?.let { item.text("id").orEmpty() to it } }.toMap() }
        val placeNames: Map<String?, String> by lazy { catalog("story_places").associate { it.text("id") to it.text("name").orEmpty() } }
    }
}

internal const val STORY_PATH = "/api/gemini/bedtime-story"

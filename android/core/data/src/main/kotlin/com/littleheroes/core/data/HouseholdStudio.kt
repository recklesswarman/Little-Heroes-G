package com.littleheroes.core.data

import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.MutableStateFlow
import java.io.File
import com.littleheroes.core.contract.HabitGoals
import com.littleheroes.core.contract.KidWords
import com.littleheroes.core.contract.LedgerIds
import com.littleheroes.core.contract.StoryRules
import com.littleheroes.core.contract.WebData
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNot
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import java.io.IOException
import java.time.Instant
import java.util.Base64
import kotlin.coroutines.CoroutineContext
import kotlin.math.roundToInt
import kotlin.random.Random

/** What parents make for the kids. Port of the Studio's part of src/state/store.js and ledgerStoreBridge.js. */
internal class HouseholdStudio(
    private val documents: Documents,
    private val account: StateFlow<Account>,
    private val ledger: Ledger,
    private val session: ParentSession,
    private val kids: Flow<List<Kid>>,
    chores: Flow<List<ParentChore>>,
    private val now: () -> Instant,
    private val server: HomeServer,
    private val idToken: suspend () -> String?,
    private val helpers: QuestHelpers,
    private val background: CoroutineContext,
    private val shrink: Shrink = ::shrinkPicture,
    scope: CoroutineScope,
    stopTimeoutMillis: Long,
    /** Where an unfinished villain waits. Without one it lasts as long as the app runs. */
    private val draftFile: File? = null,
) : StudioRepository {
    private data class Unfinished(val household: String, val idea: String, val seed: Int, val looks: List<String>)

    private val unfinished = MutableStateFlow<Unfinished?>(null)

    override val villainDraft = combine(unfinished, account) { saved, now ->
        saved?.takeIf { it.household == (now as? Account.Ready)?.householdCode }?.let { VillainDraft(it.idea, it.looks) }
    }

    init {
        if (draftFile != null) scope.launch { withContext(background) { readDraft() }?.let { unfinished.compareAndSet(null, it) } }
    }

    private fun readDraft(): Unfinished? {
        val saved = try {
            draftFile?.takeIf { it.isFile }?.readText()?.let(::parseJsonObject)
        } catch (_: IOException) {
            null
        } ?: return null
        val looks = (saved["looks"] as? List<*>).orEmpty().filterIsInstance<String>()
        if (looks.isEmpty()) return null
        return Unfinished(saved.text("household") ?: return null, saved.text("idea") ?: return null, saved.number("seed")?.toInt() ?: return null, looks)
    }

    /** A draft that can't be written still lasts as long as the app runs. */
    private suspend fun keepDraft(next: Unfinished?) {
        unfinished.value = next
        val file = draftFile ?: return
        withContext(background) {
            try {
                if (next == null) file.delete()
                else file.writeText(toJson(mapOf("household" to next.household, "idea" to next.idea, "seed" to next.seed, "looks" to next.looks)).toString())
            } catch (_: IOException) {
                file.delete()
            }
        }
    }

    override suspend fun dropVillainDraft() = keepDraft(null)

    override val things = account.sharedLive(scope, stopTimeoutMillis) { home ->
        documents.watch("households/${home.householdCode}", *LISTS, DELETED).mapNotNull { seen -> seen.value?.let(::thingsIn) }
    }

    override val blockedTopics = account.sharedLive(scope, stopTimeoutMillis) { home ->
        documents.watch("households/${home.householdCode}", "parentSettings").mapNotNull { seen -> seen.value?.let(::topicsIn) }
    }

    override val goalHabits = chores.map(::habitsForGoals)

    @OptIn(ExperimentalCoroutinesApi::class)
    override val notReceived = account.sharedLive(scope, stopTimeoutMillis) { home ->
        val path = "households/${home.householdCode}"
        val gifts = documents.watch(path, *LISTS).mapNotNull { seen -> seen.value?.let(::giftsIn) }.distinctUntilChanged()
        val inventory = documents.watchAll("$path/inventory").filterNot { it.fromCache }.map { all -> all.value.map { it.fields } }
        combine(gifts, inventory, kids) { all, owned, family -> Triple(all, owned, family.map { it.id }) }.flatMapLatest { (all, owned, family) ->
            // Most gifts have arrived, and then the ledger isn't asked.
            val open = all.filter { kidsNotHolding(it, family, owned).isNotEmpty() }
            if (open.isEmpty()) return@flatMapLatest flowOf(emptyMap())
            val backfills = entries(path, BACKFILLS)
            combine(open.map { gift -> combine(entries(path, "refs.itemId" to gift.text("id").orEmpty()), backfills) { about, old -> gift to kidsWithoutGift(gift, family, owned, about, old) } }) { found ->
                found.filter { it.second.isNotEmpty() }.associate { (gift, missing) -> gift.text("id").orEmpty() to missing.map { it.heroId } }
            }.onStart { emit(emptyMap()) }
        }.distinctUntilChanged()
    }

    private fun entries(path: String, where: Pair<String, String>): Flow<List<Fields>> =
        documents.watchAll("$path/ledger_transactions", where = where).filterNot { it.fromCache }.map { all -> all.value.map { it.fields } }

    override suspend fun giveAgain(thing: StudioThing) {
        val code = account.ready().householdCode
        val home = "households/$code"
        val list = "stateSnapshot.${thing.kind.list}"
        val item = heroErrors { documents.get(home, list) }?.get(list).items().find { it.text("id") == thing.id } ?: throw HeroException(Reason.NoLongerThere)
        val kids = currentKids()
        session.withParent(WaitingTask(ParentTask.GiveAgain, thing.name)) {
            val inventory = fromServer { documents.watchAll("$home/inventory", where = "itemId" to thing.id) }
            val about = fromServer { documents.watchAll("$home/ledger_transactions", where = "refs.itemId" to thing.id) }
            val missing = kidsWithoutGift(item, kids, inventory, about, fromServer { documents.watchAll("$home/ledger_transactions", where = BACKFILLS) })
            if (missing.isEmpty()) return@withParent
            // The box first: until the kid has the gift, no page shows it, and trying again finishes the rest.
            heroErrors { documents.edit(home, BOXES) { wrapAgain(it, item, thing.kind.boxCategory, missing.map { kid -> kid.heroId }, now().toString()) } }
            val kind = if (thing.kind == StudioKind.Furniture) "hq_furniture" else "studio_item"
            if (thing.kind != StudioKind.Furniture) {
                val bites = if (thing.kind == StudioKind.Snack) arrayOf("servingsPerPurchase" to (item.number("quantityPerPurchase") ?: 1).coerceAtLeast(1)) else emptyArray()
                ledger.run(code, "upsertCatalog", "kind" to kind, "itemId" to thing.id, "title" to thing.name, "heroIds" to listOfNotNull(thing.heroId), "costCoins" to 0, "active" to true, *bites)
            }
            missing.forEach { (kid, suffix) ->
                ledger.run(code, "grantItem", "heroId" to kid, "kind" to kind, "itemId" to thing.id, "reason" to "parent_gift", "uniqueSuffix" to suffix)
            }
        }
    }

    private suspend fun fromServer(watch: () -> Flow<Seen<List<Doc>>>): List<Fields> {
        val seen = withTimeoutOrNull(10_000) { heroErrors { watch().first { !it.fromCache } } } ?: throw HeroException(Reason.Offline)
        return seen.value.map { it.fields }
    }

    override suspend fun give(thing: NewThing) {
        val code = account.ready().householdCode
        val home = "households/$code"
        val isVillain = thing.kind == StudioKind.Villain
        if ((thing.way == StudioWay.Goal && thing.goalDays !in 1..HabitGoals.MAX_DAYS) || (thing.way == StudioWay.Shop && thing.coins < 1) || (isVillain && thing.coins !in VILLAIN_COINS)) throw HeroException(Reason.Refused)
        val household = heroErrors { documents.get(home, "parentSettings") } ?: throw HeroException(Reason.NoLongerThere)
        if (!thing.isKind(topicsIn(household))) throw HeroException(Reason.Refused)
        val kids = thing.heroId?.let(::listOf) ?: currentKids()
        if (kids.isEmpty()) throw HeroException(Reason.NoLongerThere)
        val looks = thing.looks.mapIndexed { at, look -> kept(code, "${thing.id}-${at + 1}", look) }
        val saved = thing.copy(picture = looks.firstOrNull() ?: kept(code, thing.id, thing.picture), looks = looks).toSaved(now())

        if (isVillain) {
            session.withParent(WaitingTask(ParentTask.GiveThing, thing.name)) { payFor(code, thing) }
            heroErrors { documents.edit(home, "stateSnapshot.${thing.kind.list}") { it.withFirst(saved) } }
            if (unfinished.value?.looks == thing.looks) dropVillainDraft()
            return
        }
        val soldAs = thing.kind.soldAs ?: throw HeroException(Reason.Refused)
        // The server first, as in HouseholdRewards. A gift is the kids' from now on, and its box only unwraps it.
        session.withParent(WaitingTask(ParentTask.GiveThing, thing.name)) {
            val giftKind = if (thing.kind == StudioKind.Furniture) soldAs else "studio_item"
            if (thing.way == StudioWay.Goal) {
                // The server counts the days, and gives it when the kid opens the box.
                val servings = if (thing.kind == StudioKind.Snack) thing.servings else null
                ledger.run(
                    code, "setHabitGoal", "itemId" to thing.id, "kind" to giftKind, "title" to thing.name,
                    "habitId" to thing.goalHabit.key, "targetDays" to thing.goalDays, "heroId" to thing.heroId, "servings" to servings,
                )
                return@withParent
            }
            val entry = arrayOf("itemId" to thing.id, "title" to thing.name, "heroIds" to listOfNotNull(thing.heroId), "active" to true, *bites(thing))
            if (thing.way == StudioWay.Shop) {
                ledger.run(code, "upsertCatalog", *entry, "kind" to soldAs, "costCoins" to thing.coins)
            } else {
                if (thing.kind != StudioKind.Furniture) ledger.run(code, "upsertCatalog", *entry, "kind" to giftKind, "costCoins" to 0)
                kids.forEach { kid ->
                    ledger.run(code, "grantItem", "heroId" to kid, "kind" to giftKind, "itemId" to thing.id, "reason" to "parent_gift", "uniqueSuffix" to "gift_${kid}_${thing.id}")
                }
            }
        }
        heroErrors {
            if (thing.way == StudioWay.Gift) documents.edit(home, BOXES) { it.withFirst(crate(thing, saved)) }
            documents.edit(home, "stateSnapshot.${thing.kind.list}") { it.withFirst(saved) }
            // The web keeps toys and furniture in their own list only.
            if (thing.kind != StudioKind.Furniture && thing.kind != StudioKind.Toy) documents.edit(home, GEAR) { it.withFirst(saved) }
        }
    }

    private fun bites(thing: NewThing) = if (thing.kind == StudioKind.Snack) arrayOf("servingsPerPurchase" to thing.servings) else emptyArray()

    /**
     * The server pays for a battle by its rules. This villain gets one of its own that differs from the family's
     * rule for all battles in the coins alone, as in src/services/rewardRules.js.
     */
    private suspend fun payFor(code: String, villain: NewThing) {
        val ruleId = "$BATTLE:${LedgerIds.sanitizeIdSegment(villain.id)}"
        val rules = "households/$code/reward_rules"
        val rule = heroErrors { documents.get("$rules/$ruleId") ?: documents.get("$rules/$BATTLE") } ?: FIRST_BATTLE_RULE
        val same = RULE_FIELDS.filter { rule[it] != null }.map { it to rule[it] }.toTypedArray()
        ledger.run(code, "upsertRewardRules", "ruleId" to ruleId, "activityType" to BATTLE, *same, "tokens" to villain.coins)
    }

    /** The household document has no room for pictures, so a new one goes to the family's folder. */
    private suspend fun kept(code: String, name: String, data: String): String {
        val picture = paintedBytes(data) ?: return data
        val type = if (data.startsWith(WEBP)) "webp" else "jpg"
        return heroErrors { helpers.upload("households/$code/studio/$name.$type", picture, mapOf("kind" to "studio-prop")) }
    }

    /** A picture that fails the checks is drawn again, twice at most. Each drawing counts. */
    override suspend fun paint(kind: StudioKind, idea: String): Painting {
        if (kind == StudioKind.Villain) return paintVillain(idea)
        return drawn(kind, idea, Random.nextInt(1, Int.MAX_VALUE))
    }

    private suspend fun drawn(kind: StudioKind, idea: String, seed: Int): Painting {
        // A new seed for each try, or the same picture would come again.
        repeat(DRAWINGS - 1) { again ->
            val once = paintOnce(kind, idea, seed + again)
            if (once != null) return once
        }
        return paintOnce(kind, idea, seed + DRAWINGS - 1) ?: Painting.Failed
    }

    /**
     * The first look, and the others drawn from it with its seed, one after another. Each is kept as it comes. The
     * others aren't checked as a thing is, since foam may lie apart from the villain.
     */
    private suspend fun paintVillain(idea: String): Painting {
        val household = (account.value as? Account.Ready)?.householdCode.orEmpty()
        val words = KidWords.tidy(idea).take(300)
        var draft = unfinished.value?.takeIf { it.household == household && it.idea == words }
        if (draft == null) {
            val seed = Random.nextInt(1, Int.MAX_VALUE - DRAWINGS)
            var first: Painting = Painting.Failed
            var used = seed
            for (again in 0 until DRAWINGS) {
                used = seed + again
                first = paintOnce(StudioKind.Villain, idea, used) ?: continue
                break
            }
            val one = (first as? Painting.Made ?: return first).picture
            draft = Unfinished(household, words, used, listOf(one))
            keepDraft(draft)
        }
        return withLooks(draft)
    }

    /** The looks that [draft] is missing, drawn from its first one. */
    private suspend fun withLooks(draft: Unfinished): Painting {
        val one = draft.looks.first()
        val reference = paintedBytes(one)?.let { withContext(background) { thingPicture(it, REFERENCE_SIDE, shrink) } } ?: return Painting.Failed
        var looks = draft.looks
        for (look in looks.size + 1..VILLAIN_LOOKS) {
            when (val next = paintOnce(StudioKind.Villain, draft.idea, draft.seed, look, reference)) {
                is Painting.Made -> looks = looks + next.picture
                null -> return Painting.Failed
                else -> return next
            }
            keepDraft(draft.copy(looks = looks))
        }
        return Painting.Made(one, looks)
    }

    /** The drawing's own oddities, such as stars beside it, may stay, so the picture isn't checked as a painted thing is. */
    override suspend fun paintDrawing(kind: StudioKind, idea: String, drawing: ByteArray): Painting {
        val seed = Random.nextInt(1, Int.MAX_VALUE)
        val sheet = "data:image/jpeg;base64," + Base64.getEncoder().encodeToString(drawing)
        val answer = paintOnce(kind, idea, seed, drawing = sheet) ?: return Painting.Failed
        if (kind != StudioKind.Villain || answer !is Painting.Made) return answer
        val household = (account.value as? Account.Ready)?.householdCode.orEmpty()
        val draft = Unfinished(household, KidWords.tidy(idea).take(300).ifEmpty { "a silly germ monster" }, seed, listOf(answer.picture))
        keepDraft(draft)
        return withLooks(draft)
    }

    /** Null when the picture came but can't be used. */
    private suspend fun paintOnce(kind: StudioKind, idea: String, seed: Int, look: Int = 1, reference: String? = null, drawing: String? = null): Painting? {
        val words = KidWords.tidy(idea).take(300)
        // A drawing can speak for itself.
        if (KidWords.problem(words) != null && !(drawing != null && words.isEmpty())) return Painting.Failed
        val answer = try {
            val token = heroErrors { idToken() } ?: return Painting.Offline
            val topics = withTimeoutOrNull(10_000) { blockedTopics.first() }.orEmpty()
            // The server writes the prompt.
            val body = mapOf("kind" to kind.asked, "idea" to words, "seed" to seed, "avoidTopics" to topics) +
                (if (reference == null) emptyMap() else mapOf("look" to look, "reference" to reference)) +
                (if (drawing == null) emptyMap() else mapOf("drawing" to drawing))
            val headers = mapOf("Authorization" to "Bearer $token", "X-Household-Code" to account.ready().householdCode)
            server.send(if (drawing == null) STUDIO_PICTURE_PATH else STUDIO_DRAWING_PATH, headers, toJson(body).toString())
        } catch (_: IOException) {
            return Painting.Offline
        } catch (e: HeroException) {
            return if (e.reason == Reason.Offline) Painting.Offline else Painting.Failed
        }
        return when (answer.status) {
            200 -> painted(answer.body, isChecked = look == 1 && drawing == null)
            429 -> Painting.Limit
            503 -> Painting.Offline
            else -> Painting.Failed
        }
    }

    override suspend fun words(kind: StudioKind, idea: String): ThingWords? {
        val words = KidWords.tidy(idea).take(300)
        if (KidWords.problem(words) != null) return null
        var topics = emptyList<String>()
        val answer = try {
            val token = heroErrors { idToken() } ?: return null
            topics = withTimeoutOrNull(10_000) { blockedTopics.first() }.orEmpty()
            val headers = mapOf("Authorization" to "Bearer $token", "X-Household-Code" to account.ready().householdCode)
            server.send(STUDIO_WORDS_PATH, headers, toJson(mapOf("kind" to kind.asked, "idea" to words, "avoidTopics" to topics)).toString())
        } catch (_: IOException) {
            return null
        } catch (_: HeroException) {
            return null
        }
        if (answer.status != 200) return null
        val found = try {
            fromJson(Json.parseToJsonElement(answer.body.decodeToString())).asFields().orEmpty()
        } catch (_: SerializationException) {
            return null
        }
        // The server has checked them, and they are checked again here.
        fun fit(said: Any?, max: Int, isSpoken: Boolean = false) = (said as? String)?.let(KidWords::tidy)
            ?.takeIf { it.length <= max && KidWords.problem(it, topics, isSpoken) == null }.orEmpty()
        val names = (found["names"] as? List<*>).orEmpty().map { fit(it, 80) }.filter { it.isNotEmpty() }.distinct()
        return if (names.isEmpty()) null else ThingWords(names, fit(found["story"], 260), fit(found["voice"], 240, isSpoken = true))
    }

    /** The thing in the server's answer, without the empty space around it. Null when it isn't good enough. */
    private suspend fun painted(body: ByteArray, isChecked: Boolean): Painting? {
        val found = try {
            fromJson(Json.parseToJsonElement(body.decodeToString())).asFields().orEmpty()
        } catch (_: SerializationException) {
            return Painting.Failed
        }
        val bytes = paintedBytes(found.text("imageUrl")) ?: return Painting.Failed
        return withContext(background) { if (!isChecked || isGoodThing(bytes)) thingPicture(bytes, THING_SIDE, shrink)?.let { Painting.Made(it) } else null }
    }

    override suspend fun pictureOf(photo: ByteArray): String? = withContext(background) {
        thingPicture(photo, THING_SIDE) { bytes, _, part -> shrink(bytes, PICTURE_SIDE, part) }
    }

    private suspend fun currentKids(): List<String> =
        withTimeoutOrNull(10_000) { kids.first() }?.map { it.id } ?: throw HeroException(Reason.Offline)

    private fun crate(thing: NewThing, saved: Fields): Fields = mapOf(
        "id" to "crate_${thing.id}", "item" to saved, "targetChildProfile" to (thing.heroId ?: "all"), "isOpened" to false, "unboxed" to false,
        "category" to thing.kind.boxCategory,
        "openedByHeroIds" to emptyList<String>(), "createdAt" to now().toString(),
    )

    override suspend fun takeBack(thing: StudioThing) {
        val code = account.ready().householdCode
        val home = "households/$code"
        val owners = owners(home, thing.id)
        val wrapped = heroErrors { documents.get(home, BOXES) }?.get(BOXES).items()
            .filter { it.isAbout(thing.id) }
        val waiting = owners.filter { kid -> wrapped.any { it.waitsFor(kid) } }
        // The server first, so nothing is still for sale that the parent no longer sees. Trying again finishes it.
        session.withParent(WaitingTask(ParentTask.TakeBack, thing.name)) {
            shopEntries(home, thing).forEach { ledger.run(code, "upsertCatalog", "kind" to it, "itemId" to thing.id, "active" to false) }
            if (thing.way == StudioWay.Goal) ledger.run(code, "removeHabitGoal", "itemId" to thing.id)
            waiting.forEach { ledger.run(code, "revokeItem", "heroId" to it, "itemId" to thing.id, "clientUuid" to "delete_${thing.id}") }
        }
        val isKept = (owners - waiting.toSet()).isNotEmpty()
        heroErrors {
            for (list in listOf(BOXES, BOUNTIES)) documents.edit(home, list) { saved -> saved.without { it.isAbout(thing.id) } }
            for (list in listOf("stateSnapshot.${thing.kind.list}", GEAR)) documents.edit(home, list) { saved ->
                if (isKept) saved.changed(thing.id) { it + ("deliveryMethod" to TAKEN_BACK) } else saved.without { it.text("id") == thing.id }
            }
            if (!isKept) documents.edit(home, DELETED) { saved -> ((saved as? List<*>).orEmpty() + thing.id).distinct() }
        }
    }

    /**
     * The kinds that the shop has it as and that are on. A gift is there as another kind than an item for sale, and
     * turning off the wrong one would add a second entry.
     */
    private suspend fun shopEntries(home: String, thing: StudioThing): List<String> {
        val soldAs = thing.kind.soldAs ?: return emptyList()
        val found = fromServer { documents.watchAll("$home/catalog", where = "itemId" to thing.id) }
            .filter { it["active"] != false }.mapNotNull { it.text("kind") }.filter { it == soldAs || it == "studio_item" }
        return if (thing.way == StudioWay.Shop) (found + soldAs).distinct() else found
    }

    /** The kids who have it, as the server knows. */
    private suspend fun owners(home: String, itemId: String): List<String> {
        val items = fromServer { documents.watchAll("$home/inventory", where = "itemId" to itemId) }
        return items.filter { (it.number("qty") ?: 0) > 0 }.mapNotNull { it.text("ownerId") }
    }

    private companion object {
        /** Written when a family's older records were taken over. */
        val BACKFILLS = "type" to "BACKFILL"

        const val GEAR = "digitalGear"
        const val DELETED = "deletedCustomItemIds"
        const val BOXES = "$SNAPSHOT.$CRATES"
        const val BOUNTIES = "stateSnapshot.pendingBounties"
        const val TAKEN_BACK = "taken_back"
        const val BATTLE = "toothbrush_battle"
        val RULE_FIELDS = listOf("xp", "sparks", "petXp", "points", "dailyCap", "maxBuffPercent", "approvalGated", "active")
        val FIRST_BATTLE_RULE: Fields = mapOf("xp" to 75L, "sparks" to 15L, "points" to 15L, "dailyCap" to 2L, "approvalGated" to true)
        /** A drawing with its paper. */
        const val PICTURE_SIDE = 384
        /** The first drawing and two more. */
        const val DRAWINGS = 3
        /** A painted thing, which stands on other pictures. */
        const val THING_SIDE = 512
        /** The server takes the first look at this size, to draw the others from. */
        const val REFERENCE_SIDE = 508
        val LISTS = StudioKind.entries.map { "stateSnapshot.${it.list}" }.distinct().toTypedArray()

        val StudioKind.boxCategory get() = when (this) {
            StudioKind.Weapon -> "weapon"
            StudioKind.Furniture -> "furniture"
            StudioKind.Toy -> "toy"
            StudioKind.Snack -> "food"
            else -> "gear"
        }

        /** Nobody owns a villain, so it can't be missing. */
        fun giftsIn(household: Fields): List<Fields> =
            StudioKind.entries.filter { it != StudioKind.Villain }.map { it.list }.distinct().flatMap { household["stateSnapshot.$it"].items() }.filter { it.text("deliveryMethod") == StudioWay.Gift.key }

        fun thingsIn(household: Fields): List<StudioThing> {
            val deleted = (household[DELETED] as? List<*>).orEmpty().toSet()
            return StudioKind.entries.flatMap { kind -> household["stateSnapshot.${kind.list}"].items().filter(kind::holds).map { kind to it } }
                .filter { (_, saved) -> saved.text("id") !in deleted && saved.text("deliveryMethod") != TAKEN_BACK }
                .sortedByDescending { (_, saved) -> saved.time("createdAt") }
                .mapNotNull { (kind, saved) -> thing(kind, saved) }
        }

        fun thing(kind: StudioKind, saved: Fields): StudioThing? {
            val isVillain = kind == StudioKind.Villain
            return StudioThing(
                id = saved.text("id") ?: return null, kind = kind, name = saved.text("name") ?: saved.text("title") ?: return null, picture = saved.itemPicture(),
                way = if (isVillain) null else StudioWay.entries.find { it.key == saved.text("deliveryMethod") } ?: StudioWay.Gift,
                coins = saved.number(if (isVillain) "rewardCoins" else "costCoins") ?: 0,
                heroId = saved.text("targetChildProfile").takeIf { it != "all" },
            )
        }

        fun NewThing.isKind(topics: List<String>) = KidWords.problem(name, topics) == null &&
            listOf(story, madeBy).all { it.isBlank() || KidWords.problem(it, topics) == null } && (voice.isBlank() || KidWords.problem(voice, topics, isSpoken = true) == null)

        /** The same fields as publishStudioItem in src/views/ParentStudioView.js. */
        fun NewThing.toSaved(now: Instant): Fields = mapOf(
            "id" to id, "name" to KidWords.tidy(name), "title" to KidWords.tidy(name), "desc" to KidWords.tidy(story), "craftedBy" to KidWords.tidy(madeBy),
            "deliveryMethod" to way.key, "targetChildProfile" to (heroId ?: "all"), "costCoins" to coins, "isParentCrafted" to true, "isCustomAI" to true, "unlocked" to false,
            "createdAt" to now.toString(),
        ) + (if (way == StudioWay.Goal) mapOf("bountyRequirement" to mapOf("habitId" to goalHabit.key, "targetStreakDays" to goalDays.toLong())) else emptyMap()) + modelOf(lookId) + (if (picture.isEmpty()) emptyMap() else mapOf("image" to picture)) + when (kind) {
            StudioKind.Weapon -> mapOf(
                "category" to "Weapons", "archetype" to shape.ifEmpty { "laser_sword" }, "statBonusType" to GearHelp.Hits.key, "statBonusPercent" to percent.toLong(),
                "statBonusLabel" to "+$percent% Boss Attack Power", "voiceLine" to KidWords.tidy(voice), "icon" to "swords",
            )
            StudioKind.Furniture -> mapOf(
                "slot" to hqPlace.key, "furnitureType" to hqPlace.key, "themeId" to "custom", "comfortBuffPercent" to percent.toLong(),
                "comfortBuffLabel" to "+$percent% HQ Room Comfort & Focus", "petVoiceLine" to KidWords.tidy(voice), "icon" to hqPlace.icon, "isCustom" to true,
            )
            StudioKind.Toy -> mapOf(
                "category" to "Pet Toys", "subCategory" to "toy", "toyType" to "ball", "statRefillType" to need.key, "statRefillTarget" to need.key,
                "statRefillAmount" to percent.toLong(), "statRefillLabel" to "+$percent% Pet ${need.name} Refill", "cheerVoiceLine" to KidWords.tidy(voice), "isCustom" to true,
            )
            StudioKind.Snack -> mapOf(
                "category" to "Snacks", "hungerFill" to tummy.toLong(), "energyFill" to energy.toLong(), "joyBoost" to happy.toLong(), "xpBoost" to 20L,
                "quantityPerPurchase" to servings.toLong(), "quantity" to servings.toLong(), "maxServings" to servings.toLong(), "usageType" to if (servings == 1) "single_use" else "multi_use",
                "voiceLine" to KidWords.tidy(voice), "petVoiceLine" to KidWords.tidy(voice), "isCustom" to true,
            )
            StudioKind.Villain -> mapOf(
                "domain" to "dental", "hp" to 200L, "maxHp" to 200L, "currentHp" to 200L, "rewardCoins" to coins, "rewardXP" to 120L, "rewardSparks" to 20L,
                "shieldHp" to 8L, "shieldMilestones" to listOf(70L, 30L), "shieldName" to "Sugar Shield", "attackName" to "Sugar Wave Blast",
                "taunt" to KidWords.tidy(voice), "battleDurationSec" to seconds.toLong(), "attackType" to "caramel_bomb", "focusQuadrant" to "all", "emoji" to "👾", "isCustom" to true,
            ) + (if (looks.size == VILLAIN_LOOKS) mapOf("looks" to looks) else emptyMap())
            StudioKind.HeroGear -> mapOf(
                "category" to "Hero Gear", "statBonusType" to "hero_xp", "statBonusPercent" to percent.toLong(), "statBonusLabel" to "+$percent% Quest XP",
                "voiceLine" to KidWords.tidy(voice), "icon" to "shield",
            )
            StudioKind.Badge, StudioKind.Trophy -> mapOf("category" to kind.category, "voiceLine" to KidWords.tidy(voice), "icon" to "trophy")
            StudioKind.PetGear -> mapOf(
                "category" to "Pet Gear", "socket" to place.key, "targetPetSocket" to place.key, "meshArchetype" to shape, "defaultColor" to color, "primaryColor" to color,
                "secondaryColor" to "#fbbf24", "aura" to glow, "statBonusType" to help.key, "statBonusPercent" to percent.toLong(), "statBonusLabel" to "+$percent% ${help.label}",
                "petVoiceLine" to KidWords.tidy(voice), "icon" to place.icon,
            )
        }

        /** What the web needs to show a ready-made thing in 3D. */
        fun modelOf(lookId: String?): Fields {
            val look = savedLooks.find { it.text("id") == lookId } ?: return emptyMap()
            return mapOf("modelUrl" to look["modelUrl"], "credit" to look["credit"], "modelSource" to "library", "lighting" to "studio").filterValues { it != null }
        }

        /** In place of the one with its ID, or before the others. */
        fun Any?.withFirst(item: Fields): List<Any?> {
            val list = (this as? List<*>).orEmpty()
            val at = list.indexOfFirst { it.asFields()?.text("id") == item["id"] }
            return if (at < 0) listOf(item) + list else list.toMutableList().also { it[at] = item }
        }

        fun Any?.items(): List<Fields> = (this as? List<*>).orEmpty().mapNotNull { it.asFields() }
        fun Any?.without(isGone: (Fields) -> Boolean): Any? = (this as? List<*>)?.filterNot { it.asFields()?.let(isGone) == true }
        fun Any?.changed(id: String, change: (Fields) -> Fields): Any? =
            (this as? List<*>)?.map { item -> item.asFields()?.takeIf { it.text("id") == id }?.let(change) ?: item }

        fun Fields.isAbout(itemId: String) = this["item"].asFields()?.text("id") == itemId
    }
}

private val savedLooks: List<Fields> by lazy { (fromJson(WebData.load("studio_looks")) as List<*>).mapNotNull { it.asFields() } }

internal fun studioLooks(): List<StudioLook> = savedLooks.map { look ->
    val kind = when (look.text("category")) {
        "weapon" -> StudioKind.Weapon
        "furniture" -> StudioKind.Furniture
        "toy" -> StudioKind.Toy
        "food" -> StudioKind.Snack
        "boss" -> StudioKind.Villain
        else -> StudioKind.PetGear
    }
    val part = (look.number("comfort") ?: look.number("refillPotency"))?.toDouble() ?: (look["defaultMultiplier"] as? Number)?.let { (it.toDouble() - 1) * 100 }
    StudioLook(
        id = look.text("id").orEmpty(), kind = kind, name = look.text("name").orEmpty(), story = look.text("description").orEmpty(), voice = (look.text("taunt") ?: look.text("defaultVoiceLine")).orEmpty().removePrefix("Rex says: "),
        picture = look.text("thumbnail").orEmpty(), coins = look.number("rewardCoins") ?: look.number("defaultPrice") ?: if (kind == StudioKind.Toy) 120 else 150, percent = (part ?: 25.0).div(5).roundToInt().times(5).coerceIn(5, 50),
        place = GearPlace.entries.find { it.key == look.text("slot") } ?: GearPlace.Head, // A look may name a bonus that nothing counts.
        help = GearHelp.entries.find { it.key == look.text("defaultStat") && kind != StudioKind.Weapon } ?: if (kind == StudioKind.PetGear) GearHelp.Coins else GearHelp.Hits,
        hqPlace = when (val at = look.text("furnType")) { "lounge" -> HqPlace.PetLounge; else -> HqPlace.entries.find { it.key == at } ?: HqPlace.Decor },
        shape = look.text("archetype").orEmpty(), need = PetNeed.entries.find { it.key == look.text("statRefillTarget") } ?: PetNeed.Joy,
    )
    // A few of the web's villains have words that the app wouldn't take from a parent either.
}.filter { look -> listOf(look.name, look.story).all { KidWords.problem(it) == null } && KidWords.problem(look.voice, isSpoken = true) == null }

/** As householdAvoidTopics in src/services/companionSafety.js: the story topics and the ones for Rex. */
internal fun topicsIn(household: Fields): List<String> {
    val settings = household["parentSettings"].asFields().orEmpty()
    val lists = listOf(settings["storyControls"].asFields()?.get("avoidTopics"), settings["restrictedTopics"])
    return lists.flatMap { (it as? List<*>).orEmpty() }.mapNotNull { (it as? String)?.let(StoryRules::cleanTopic) }.distinct().take(StoryRules.MAX_TOPICS)
}

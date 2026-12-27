package com.littleheroes.core.data

import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.firebase.functions.FirebaseFunctionsException.Code
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File
import java.io.IOException
import java.time.Instant
import java.time.LocalTime

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class HouseholdRepositoriesTest {
    private companion object {
        /** One of the web's built-in items. */
        const val CAPE = "laser_toothbrush"
    }

    private fun request(kind: RequestKind) = ApprovalRequest("req_1", kind, "hero_1", "x", 10, createdAt = START)
    private val own = "deviceId" to "dev_this"

    // Inbox

    @Test
    fun `pending requests, oldest first`() = runTest {
        val setup = Setup(this)
        fun put(id: String, status: String, at: String) = setup.documents.put(
            "$HOME/approval_requests/$id",
            "kind" to "reward", "heroId" to "hero_1", "status" to status, "createdAt" to at,
        )
        put("a", "pending", "2026-12-25T17:00:00.000Z")
        put("b", "approved", "2026-12-25T15:00:00.000Z")
        put("c", "pending", "2026-12-25T16:00:00.000Z")
        assertEquals(listOf("c", "a"), setup.services.inbox.requests.first().map { it.id })
    }

    @Test
    fun `the action follows the kind of request`() = runTest {
        val setup = Setup(this).unlocked()
        val inbox = setup.services.inbox
        inbox.approve(request(RequestKind.Chore))
        inbox.reject(request(RequestKind.Chore))
        inbox.approve(request(RequestKind.Reward))
        inbox.reject(request(RequestKind.Reward))
        assertEquals(listOf("approveTaskPoints", "rejectTask", "approveReward", "rejectReward"), setup.server.actions())
        assertTrue(setup.server.calls.all { it.args == mapOf("requestId" to "req_1", own) && it.code == "TESTFAM" })
    }

    @Test
    fun `the same earlier answer counts as done, the other one doesn't`() = runTest {
        var message = ""
        val setup = Setup(this).unlocked { throw refusal(Code.FAILED_PRECONDITION, message) }
        val inbox = setup.services.inbox
        message = "request is not pending (approved)"
        assertNull(reasonOf { inbox.approve(request(RequestKind.Chore)) })
        assertEquals(Reason.NoLongerThere, reasonOf { inbox.reject(request(RequestKind.Chore)) })
        message = "hold is not authorized (voided)"
        assertNull(reasonOf { inbox.reject(request(RequestKind.Reward)) })
        assertEquals(Reason.NoLongerThere, reasonOf { inbox.approve(request(RequestKind.Reward)) })
        message = "wallet is archived"
        assertEquals(Reason.Refused, reasonOf { inbox.approve(request(RequestKind.Reward)) })
    }

    @Test
    fun `sending a message`() = runTest {
        val setup = Setup(this).unlocked { mapOf("sent" to true, "alertWaitsUntil" to "2026-12-26T07:00:00.000Z") }
        assertEquals(Instant.parse("2026-12-26T07:00:00Z"), setup.services.inbox.sendMessage("hero_1", " Hi ", "uuid-1"))
        assertEquals(mapOf("clientUuid" to "uuid-1", "text" to "Hi", "heroId" to "hero_1", own), setup.server.calls.last().args)
        setup.server.answer = { mapOf("sent" to true, "alertWaitsUntil" to null) }
        assertNull(setup.services.inbox.sendMessage(null, "Hi", "uuid-2"))
        assertFalse("heroId" in setup.server.calls.last().args)
    }

    @Test
    fun `messages read only the bounded newest slice and keep all 3 kid copies of the 10 newest broadcasts`() = runTest {
        val setup = Setup(this)
        val kids = listOf("hero_1", "hero_2", "hero_3")
        setup.putKids(*kids.toTypedArray())
        val expireAt = START.plusSeconds(86_400L * 30).toString()
        for (broadcast in 1..150) {
            val sentAt = START.minusSeconds((150 - broadcast) * 60L).toString()
            for (kid in kids) {
                setup.documents.put(
                    "$HOME/kid_messages/b_${broadcast.toString().padStart(3, '0')}_$kid",
                    "heroId" to kid,
                    "text" to "Message $broadcast",
                    "forEveryone" to true,
                    "sentAt" to sentAt,
                    "expireAt" to expireAt,
                )
            }
        }

        val messages = setup.services.inbox.messages.first()
        val query = setup.documents.watchAllQueries.last { it.path == "$HOME/kid_messages" }
        assertEquals("sentAt" to true, query.orderBy)
        assertEquals(40L, query.limit)
        assertEquals(40, setup.documents.watchAllEmittedCounts["$HOME/kid_messages"])
        assertEquals(40, messages.size)

        val newestTen = messages.groupBy { it.sentAt to it.text }.values.take(10)
        assertEquals(10, newestTen.size)
        assertEquals((150 downTo 141).map { "Message $it" }, newestTen.map { it.first().text })
        newestTen.forEach { copies ->
            assertEquals(kids.toSet(), copies.map { it.heroId }.toSet())
        }
    }

    @Test
    fun `expired messages lingering before TTL deletion are filtered out from the bounded slice`() = runTest {
        val setup = Setup(this)
        setup.putKids("hero_1", "hero_2")
        setup.documents.put(
            "$HOME/kid_messages/expired",
            "heroId" to "hero_1",
            "text" to "Old",
            "forEveryone" to false,
            "sentAt" to START.minusSeconds(10).toString(),
            "expireAt" to START.minusSeconds(1).toString(),
        )
        setup.documents.put(
            "$HOME/kid_messages/active",
            "heroId" to "hero_2",
            "text" to "Fresh",
            "forEveryone" to false,
            "sentAt" to START.minusSeconds(20).toString(),
            "expireAt" to START.plusSeconds(3600).toString(),
        )

        assertEquals(listOf("active"), setup.services.inbox.messages.first().map { it.id })

        setup.documents.offline.value = true
        assertEquals(listOf("active"), setup.services.inbox.messages.first().map { it.id })
    }

    @Test
    fun `message window limit scales with active kids and caps at 300`() {
        assertEquals(20L, messageWindowLimit(0))
        assertEquals(20L, messageWindowLimit(1))
        assertEquals(40L, messageWindowLimit(3))
        assertEquals(300L, messageWindowLimit(29))
        assertEquals(300L, messageWindowLimit(30))
        assertEquals(300L, messageWindowLimit(50))
    }

    // Rewards

    private val family = NewReward("Zoo trip", 90, "Outing", "park", "See the lions.", setOf("hero_2", "hero_1"))
    private val slim = mapOf("id" to "park_trip", "title" to "Park", "costPoints" to 120L, "category" to "Outing", "desc" to "Go play.")
    private val custom = mapOf(
        "id" to "reward_1", "title" to "Pancakes", "costPoints" to 30L, "category" to "Treat", "icon" to "bakery_dining",
        "desc" to "Yum", "image" to "data:image/svg+xml;base64,AAAA", "madeByNewerVersion" to mapOf("x" to 1L),
    )

    private fun Setup.putKids(vararg ids: String) = ids.forEach { documents.put("$HOME/heroes/$it", "name" to it) }

    private fun Setup.putRewards(vararg items: Any?) =
        documents.put(HOME, "realLifeRewards" to items.toList(), "householdName" to "Test", "stateSnapshot" to mapOf("a" to 1L))

    private fun Setup.savedRewards() = documents.saved.value.getValue(HOME)["realLifeRewards"] as List<*>

    @Test
    fun `reading rewards`() = runTest {
        val setup = Setup(this)
        setup.putRewards(slim, custom, "junk", null, mapOf("title" to "No ID"), custom + mapOf("id" to "r3", "heroIds" to listOf("hero_1", 5L)))
        assertEquals(
            listOf(
                FamilyReward("park_trip", "Park", 120, "Outing", "park", "Go play."),
                FamilyReward("reward_1", "Pancakes", 30, "Treat", "bakery_dining", "Yum"),
                FamilyReward("r3", "Pancakes", 30, "Treat", "bakery_dining", "Yum", setOf("hero_1")),
            ),
            setup.services.rewards.rewards.first(),
        )
    }

    @Test
    fun `a household without a saved list has the default rewards, and keeps them when one is added`() = runTest {
        val setup = Setup(this).unlocked()
        setup.documents.put(HOME, "householdName" to "Test")
        assertEquals(5, setup.services.rewards.rewards.first().size)
        setup.services.rewards.addReward(family)
        assertEquals(6, setup.savedRewards().size)
        setup.putRewards()
        assertEquals(emptyList<FamilyReward>(), setup.services.rewards.rewards.first())
    }

    @Test
    fun `adding a reward changes nothing else`() = runTest {
        val setup = Setup(this).unlocked()
        setup.putKids("hero_1", "hero_2", "hero_3")
        setup.putRewards(slim, custom, "junk")
        setup.services.rewards.addReward(family)
        val id = "reward_${START.toEpochMilli()}"
        val heroes = listOf("hero_1", "hero_2")
        assertEquals(
            mapOf(
                "kind" to "reward", "itemId" to id, "title" to "Zoo trip", "costPoints" to 90,
                "active" to true, "announce" to true, "heroIds" to heroes, own,
            ),
            setup.server.last("upsertCatalog").args,
        )
        val added = mapOf(
            "id" to id, "title" to "Zoo trip", "costPoints" to 90L, "category" to "Outing", "icon" to "park",
            "desc" to "See the lions.", "heroIds" to heroes,
        )
        assertEquals(listOf(slim, custom, "junk", added), setup.savedRewards())
        assertEquals(mapOf("a" to 1L), setup.documents.saved.value.getValue(HOME)["stateSnapshot"])
    }

    @Test
    fun `trying again after a lost connection adds one reward, not two`() = runTest {
        val setup = Setup(this).unlocked()
        setup.putRewards()
        setup.documents.editError = FirebaseFirestoreException("offline", FirebaseFirestoreException.Code.UNAVAILABLE)
        assertEquals(Reason.Offline, reasonOf { setup.services.rewards.addReward(family) })
        setup.documents.editError = null
        testScheduler.advanceTimeBy(5_000)
        setup.services.rewards.addReward(family)
        assertEquals(1, setup.savedRewards().size)
        assertEquals(1, setup.server.calls.map { it.args["itemId"] }.distinct().size)
        testScheduler.advanceTimeBy(5_000)
        setup.services.rewards.addReward(family)
        assertEquals(2, setup.savedRewards().size)
    }

    @Test
    fun `the same client ID is the same reward, also after a restart and with a new price`() = runTest {
        val setup = Setup(this).unlocked()
        setup.putRewards(slim)
        val lost = IOException("the answer never came")
        var arrived = 0
        setup.server.answer = { if (arrived++ == 0) throw refusal(Code.INTERNAL, "INTERNAL", lost) else emptyMap<String, Any?>() }
        val reward = family.copy(clientId = "11aa-22bb")
        assertEquals(Reason.Offline, reasonOf { setup.services.rewards.addReward(reward) })
        setup.services.rewards.addReward(reward)

        val restarted = Setup(this, setup.documents, setup.server).unlocked()
        restarted.services.rewards.addReward(reward.copy(costPoints = 95, heroIds = emptySet()))
        assertEquals("reward_11aa-22bb", setup.server.last("upsertCatalog").args["itemId"])
        val rewards = restarted.services.rewards.rewards.first()
        assertEquals(listOf("park_trip", "reward_11aa-22bb"), rewards.map { it.id })
        assertEquals(95, rewards.last().costPoints)
        assertEquals(emptySet<String>(), rewards.last().heroIds)
    }

    @Test
    fun `says whether the rewards are live`() = runTest {
        val setup = Setup(this)
        setup.putRewards(slim)
        assertTrue(setup.services.rewards.rewardsAreLive.first())
        setup.documents.offline.value = true
        assertFalse(setup.services.rewards.rewardsAreLive.first())
    }

    @Test
    fun `a refused reward isn't shown to kids`() = runTest {
        val setup = Setup(this).unlocked { throw refusal(Code.INVALID_ARGUMENT, "costPoints is too high") }
        setup.putKids("hero_1", "hero_2")
        setup.putRewards(slim)
        assertEquals(Reason.Refused, reasonOf { setup.services.rewards.addReward(family) })
        assertEquals(Reason.Refused, reasonOf { setup.services.rewards.setRewardCost("park_trip", 1_000_000) })
        assertEquals(Reason.Refused, reasonOf { setup.services.rewards.setRewardHeroes("park_trip", setOf("hero_1")) })
        assertEquals(listOf(slim), setup.savedRewards())
    }

    @Test
    fun `changing a reward's price keeps its other fields`() = runTest {
        val setup = Setup(this).unlocked()
        setup.putRewards(slim, custom)
        setup.services.rewards.setRewardCost("reward_1", 45)
        assertEquals(listOf(slim, custom + ("costPoints" to 45L)), setup.savedRewards())
        assertEquals(
            mapOf("kind" to "reward", "itemId" to "reward_1", "title" to "Pancakes", "costPoints" to 45, "active" to true, own),
            setup.server.last("upsertCatalog").args,
        )
        assertEquals(Reason.NoLongerThere, reasonOf { setup.services.rewards.setRewardCost("gone", 45) })
        assertEquals(1, setup.server.calls.size)
    }

    @Test
    fun `removing a reward`() = runTest {
        val setup = Setup(this).unlocked()
        setup.putRewards(slim, custom)
        setup.services.rewards.removeReward("park_trip")
        assertEquals(listOf(custom), setup.savedRewards())
        // Waiting requests are left for the parent to answer.
        assertEquals(listOf("upsertCatalog"), setup.server.actions())
        assertEquals(
            mapOf("kind" to "reward", "itemId" to "park_trip", "costPoints" to 120, "active" to false, own),
            setup.server.last("upsertCatalog").args,
        )
    }

    // Shop

    private val cape = ShopItem(CAPE, ShopItemKind.Gear, "Star cape", 40, "Weapons", GearBonus(GearBonusKind.Damage, 35), "High-energy dental saber that vaporizes sugar bugs with minty laser slashes!")

    @Test
    fun `a new shop price keeps the other prices and sends no title`() = runTest {
        val setup = Setup(this).unlocked()
        setup.documents.put(
            "$HOME/catalog/digital_gear:$CAPE",
            "itemId" to CAPE, "kind" to "digital_gear", "title" to "Star cape", "costCoins" to 40L, "costSparks" to 5L, "costPoints" to 0L,
        )
        val shown = mapOf("id" to CAPE, "costCoins" to 40L, "assetUrl" to "/cape.svg")
        setup.documents.put(HOME, "digitalGear" to listOf(shown, mapOf("id" to "hat")))
        assertEquals(listOf(cape), setup.services.rewards.shopItems.first())

        setup.services.rewards.setShopItemCost(cape, 55)
        assertEquals(
            mapOf(
                "kind" to "digital_gear", "itemId" to CAPE, "costCoins" to 55, "costSparks" to 5, "costPoints" to 0,
                "active" to true, own,
            ),
            setup.server.last("upsertCatalog").args,
        )
        assertEquals(
            listOf(shown + ("costCoins" to 55L), mapOf("id" to "hat")),
            setup.documents.saved.value.getValue(HOME)["digitalGear"],
        )
    }

    private fun Setup.putInCatalog(id: String, kind: String = "digital_gear", title: String? = "Star cape") =
        documents.put("$HOME/catalog/$kind:$id", "itemId" to id, "kind" to kind, "title" to title, "costCoins" to 40L)

    private fun Setup.savedList(name: String) = documents.saved.value.getValue(HOME)[name]

    @Test
    fun `a new price for an item the household never changed is shown to kids too`() = runTest {
        val setup = Setup(this).unlocked()
        setup.putInCatalog(CAPE)
        setup.putInCatalog("theme_solar_titan", "theme")
        setup.putInCatalog("theme_deleted", "theme")
        setup.documents.put(HOME, "householdName" to "Test")
        setup.services.rewards.setShopItemCost(cape, 55)
        setup.services.rewards.setShopItemCost(ShopItem("theme_solar_titan", ShopItemKind.Theme, "x", 40), 70)
        assertEquals(listOf(mapOf("id" to CAPE, "costCoins" to 55L)), setup.savedList("digitalGear"))
        val themes = listOf(mapOf("id" to "theme_solar_titan", "costCoins" to 70L))
        assertEquals(themes, setup.savedList("profileThemes"))
        // An entry with no name would be broken in the shop.
        setup.services.rewards.setShopItemCost(ShopItem("theme_deleted", ShopItemKind.Theme, "x", 40), 70)
        assertEquals(themes, setup.savedList("profileThemes"))
    }

    @Test
    fun `gear has the web's category and bonus`() = runTest {
        val setup = Setup(this)
        listOf(CAPE, "changed", "plain", "odd", "newer", "in_no_shop").forEach { setup.putInCatalog(it, title = null) }
        setup.documents.put(
            HOME,
            "digitalGear" to listOf(
                mapOf("id" to "changed", "title" to "Boots", "category" to "Boots", "desc" to "Fast.", "statBonusType" to "speed_boost", "statBonusPercent" to 40L),
                mapOf("id" to "plain"),
                mapOf("id" to "odd", "statBonusType" to 7L, "statBonusPercent" to 900.0),
                mapOf("id" to "newer", "statBonusType" to "shield_duration", "statBonusPercent" to "a lot"),
                "junk",
            ),
        )
        val items = setup.services.rewards.shopItems.first().associateBy { it.id }
        assertEquals(setOf(CAPE, "changed", "plain", "odd", "newer"), items.keys)
        assertEquals("Laser Toothbrush Sword", items.getValue(CAPE).title)
        assertEquals("Weapons", items.getValue(CAPE).category)
        assertEquals(GearBonusKind.Damage, items.getValue(CAPE).bonus?.kind)
        assertEquals(
            ShopItem("changed", ShopItemKind.Gear, "Boots", 40, "Boots", GearBonus(GearBonusKind.Speed, 40), "Fast."),
            items["changed"],
        )
        assertEquals(ShopItem("plain", ShopItemKind.Gear, "plain", 40, "", GearBonus()), items["plain"])
        assertNull(items.getValue("odd").bonus)
        assertNull(items.getValue("newer").bonus)
    }

    @Test
    fun `themes have the web's description, or the parent's own`() = runTest {
        val setup = Setup(this)
        listOf("theme_solar_titan", "theme_cyber_knight", "theme_custom").forEach { setup.putInCatalog(it, "theme", it) }
        val saved = listOf(mapOf("id" to "theme_custom", "desc" to "Our own."), mapOf("id" to "theme_solar_titan", "costCoins" to 5L))
        setup.documents.put(HOME, "profileThemes" to saved)
        val texts = setup.services.rewards.shopItems.first().associate { it.id to it.description }
        assertEquals("Our own.", texts["theme_custom"])
        assertEquals(builtInThemes["theme_solar_titan"], texts["theme_solar_titan"])
        assertEquals(builtInThemes["theme_cyber_knight"], texts["theme_cyber_knight"])
    }

    @Test
    fun `an edited form replaces what an earlier lost try saved`() = runTest {
        val setup = Setup(this).unlocked()
        setup.putKids("hero_1", "hero_2", "hero_3")
        setup.putRewards()
        val first = family.copy(clientId = "form-1")
        setup.services.rewards.addReward(first)
        val saved = setup.savedRewards().single().asFields()!!
        // A web device has since added its picture.
        setup.putRewards(slim, saved + ("image" to "data:image/svg+xml,x"))
        setup.services.rewards.addReward(
            first.copy(title = "Aquarium", costPoints = 70, category = "Treat", icon = "movie", description = "See fish.", heroIds = emptySet()),
        )
        assertEquals(
            listOf(
                slim,
                mapOf(
                    "id" to "reward_form-1", "title" to "Aquarium", "costPoints" to 70L, "category" to "Treat", "icon" to "movie",
                    "desc" to "See fish.", "image" to "data:image/svg+xml,x",
                ),
            ),
            setup.savedRewards(),
        )
        val sent = setup.server.last("upsertCatalog").args
        assertEquals(listOf("reward_form-1", "Aquarium", 70), listOf(sent["itemId"], sent["title"], sent["costPoints"]))
    }

    @Test
    fun `a price change leaves a bonus this app doesn't know alone`() = runTest {
        val setup = Setup(this).unlocked()
        setup.putInCatalog("newer")
        val saved = mapOf("id" to "newer", "statBonusType" to "shield_duration", "statBonusPercent" to 3L, "costCoins" to 40L)
        setup.documents.put(HOME, "digitalGear" to listOf(saved))
        setup.services.rewards.setShopItemCost(setup.services.rewards.shopItems.first().single(), 50)
        assertEquals(listOf(saved + ("costCoins" to 50L)), setup.savedList("digitalGear"))
    }

    @Test
    fun `setting a bonus changes only the bonus`() = runTest {
        val setup = Setup(this).unlocked()
        val hat = mapOf("id" to "hat", "title" to "Hat", "costCoins" to 9L, "extra" to mapOf("a" to 1L))
        setup.documents.put(HOME, "digitalGear" to listOf(hat, "junk"))
        val item = ShopItem("hat", ShopItemKind.Gear, "Hat", 9)
        setup.services.rewards.setGearBonus(item, GearBonus(GearBonusKind.Defense, 30))
        setup.services.rewards.setGearBonus(cape, GearBonus(GearBonusKind.Xp, 0))
        assertEquals(
            listOf(
                hat + mapOf("statBonusType" to "defense_boost", "statBonusPercent" to 30L, "statBonusLabel" to "+30% Pet Defense & Vitality"),
                "junk",
                mapOf("id" to CAPE, "statBonusType" to "xp_boost", "statBonusPercent" to 0L, "statBonusLabel" to "+0% Quest XP"),
            ),
            setup.savedList("digitalGear"),
        )
        assertEquals(emptyList<String>(), setup.server.actions())

        assertEquals(Reason.Refused, reasonOf { setup.services.rewards.setGearBonus(item, GearBonus(percent = 201)) })
        assertEquals(Reason.Refused, reasonOf { setup.services.rewards.setGearBonus(item.copy(kind = ShopItemKind.Theme), GearBonus()) })
        assertEquals(Reason.NoLongerThere, reasonOf { setup.services.rewards.setGearBonus(item.copy(id = "gone"), GearBonus()) })
    }

    @Test
    fun `choosing who a reward is for`() = runTest {
        val setup = Setup(this).unlocked()
        setup.putKids("hero_1", "hero_2")
        setup.putRewards(slim, custom, "junk")
        val rewards = setup.services.rewards
        rewards.setRewardHeroes("reward_1", setOf("hero_2", "left_the_family"))
        assertEquals(listOf(slim, custom + ("heroIds" to listOf("hero_2")), "junk"), setup.savedRewards())
        assertEquals(
            mapOf("kind" to "reward", "itemId" to "reward_1", "title" to "Pancakes", "costPoints" to 30, "active" to true, "heroIds" to listOf("hero_2"), own),
            setup.server.last("upsertCatalog").args,
        )
        rewards.setRewardHeroes("reward_1", setOf("hero_1", "hero_2"))
        assertEquals(listOf(slim, custom, "junk"), setup.savedRewards())
        assertEquals(
            mapOf("kind" to "reward", "itemId" to "reward_1", "title" to "Pancakes", "costPoints" to 30, "active" to true, "heroIds" to emptyList<String>(), own),
            setup.server.last("upsertCatalog").args,
        )
        rewards.setRewardHeroes("reward_1", setOf("hero_1"))
        assertEquals(
            mapOf("kind" to "reward", "itemId" to "reward_1", "title" to "Pancakes", "costPoints" to 30, "active" to true, "heroIds" to listOf("hero_1"), own),
            setup.server.last("upsertCatalog").args,
        )
        rewards.setRewardHeroes("reward_1", emptySet())
        assertEquals(listOf(slim, custom, "junk"), setup.savedRewards())
        assertEquals(
            mapOf("kind" to "reward", "itemId" to "reward_1", "title" to "Pancakes", "costPoints" to 30, "active" to true, "heroIds" to emptyList<String>(), own),
            setup.server.last("upsertCatalog").args,
        )
        val callsBeforeGone = setup.server.calls.size
        assertEquals(Reason.NoLongerThere, reasonOf { rewards.setRewardHeroes("gone", setOf("hero_1")) })
        assertEquals(callsBeforeGone, setup.server.calls.size)
    }

    @Test
    fun `edits the server doesn't check still ask for the PIN`() = runTest {
        val setup = Setup(this)
        setup.putRewards(slim)
        val action = async { reasonOf { setup.services.rewards.setRewardHeroes("park_trip", emptySet()) } }
        testScheduler.runCurrent()
        assertTrue(setup.services.unlock.unlockWanted.value)
        setup.services.unlock.cancelUnlock()
        assertEquals(Reason.Cancelled, action.await())
    }

    @Test
    fun `built-in lists match the web app`() {
        val web = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "src/data/profileThemesData.js").exists() }
        fun ids(path: String, start: String) = File(web, path).readText().substringAfter(start).substringBefore("\n];")
            .let { Regex("""\n    id: '([^']+)'""").findAll(it).map { id -> id.groupValues[1] }.toSet() }
        assertEquals(ids("src/data/profileThemesData.js", "PROFILE_THEMES = ["), builtInThemes.keys)
        val themes = File(web, "src/data/profileThemesData.js").readText()
        builtInThemes.values.forEach { assertTrue(it, it.replace("'", "\\'") in themes || it in themes) }
        assertEquals(ids("src/state/catalogSerialization.js", "DEFAULT_REAL_LIFE_REWARDS = ["), rewardsIn(null).map { it.id }.toSet())
    }

    @Test
    fun `an item the catalog lost can't get a price`() = runTest {
        val setup = Setup(this).unlocked()
        assertEquals(Reason.NoLongerThere, reasonOf { setup.services.rewards.setShopItemCost(cape, 55) })
        assertEquals(emptyList<String>(), setup.server.actions())
    }

    // Security

    @Test
    fun `bedtime is sent as hours and minutes`() = runTest {
        val setup = Setup(this).unlocked()
        setup.services.security.setBedtime(Bedtime(true, LocalTime.of(20, 5, 30), LocalTime.of(7, 0)))
        assertEquals(mapOf("enabled" to true, "start" to "20:05", "end" to "07:00", own), setup.server.last("setBedtime").args)
    }

    @Test
    fun `signing out a device names that device, not this one`() = runTest {
        val setup = Setup(this).unlocked()
        setup.services.security.signOutDevice(FamilyDevice("uid_tab", "dev_2", "Tablet", false, false, null))
        assertEquals(
            mapOf("targetUid" to "uid_tab", "deviceId" to "dev_2", "actorDeviceId" to "dev_this"),
            setup.server.last("revokeDevice").args,
        )
    }

    @Test
    fun `the first PIN needs no unlock, and starts a session`() = runTest {
        val setup = Setup(this)
        setup.server.answer = { call ->
            if (call.action == "getParentPinStatus") {
                mapOf("pinConfigured" to false)
            } else {
                mapOf("updated" to true, "expiresAtMs" to START.plusSeconds(1200).toEpochMilli())
            }
        }
        setup.services.security.setPin("4321")
        assertEquals("4321", setup.server.last("setParentPin").args["newPin"])
        assertEquals(START.plusSeconds(1200), setup.services.unlock.unlockedUntil.value)
    }

    @Test
    fun `pairing code`() = runTest {
        val setup = Setup(this).unlocked {
            mapOf("inviteToken" to "ABCD-1234", "inviteId" to "i", "expiresAt" to "2026-12-25T18:15:00.000Z")
        }
        assertEquals(PairingCode("TESTFAM", "ABCD-1234", START.plusSeconds(900)), setup.services.security.createPairingCode())
        setup.server.answer = { emptyMap<String, Any?>() }
        assertEquals(Reason.Unknown, reasonOf { setup.services.security.createPairingCode() })
    }

    @Test
    fun `passkeys`() = runTest {
        val setup = Setup(this).unlocked {
            mapOf("passkeys" to listOf(mapOf("id" to "k1", "label" to "Phone", "createdAt" to "2026-12-25T18:00:00.000Z", "legacy" to false), "junk"))
        }
        assertEquals(listOf(Passkey("k1", "Phone", START)), setup.services.security.passkeys())
        setup.services.security.addPasskey("""{"id":"k2"}""", " My phone ")
        val args = setup.server.last("passkeyRegisterFinish").args
        assertEquals("My phone", args["label"])
        assertEquals(mapOf("id" to "k2"), args["response"])
        setup.services.security.removePasskey("k1")
        assertEquals("k1", setup.server.last("removePasskey").args["credentialId"])
    }

    // Live lists

    private suspend fun TestScope.seen(flow: Flow<*>): List<Any?> {
        val values = mutableListOf<Any?>()
        val collecting = backgroundScope.launch { flow.collect { values += it } }
        testScheduler.runCurrent()
        collecting.cancelAndJoin()
        return values
    }

    @Test
    fun `an empty list only counts when the server says so`() = runTest {
        val setup = Setup(this)
        setup.documents.offline.value = true
        setup.putRewards()
        val old = "expireAt" to START.minusSeconds(60).toString()
        setup.documents.put("$HOME/kid_messages/m", "heroId" to "hero_1", "text" to "Hi", "sentAt" to "2026-12-01T00:00:00Z", old)
        val services = setup.services
        val lists = listOf(
            services.inbox.requests, services.inbox.messages, services.rewards.rewards,
            services.security.devices, services.family.kids,
        )
        lists.forEach { assertEquals(emptyList<Any?>(), seen(it)) }
        assertEquals(emptyList<Any?>(), seen(services.family.wallets))
        assertEquals(emptyList<Any?>(), seen(services.security.bedtime))

        setup.documents.offline.value = false
        lists.forEach { assertEquals(listOf(emptyList<Any?>()), seen(it)) }
        assertEquals(listOf(emptyMap<String, Wallet>()), seen(services.family.wallets))
        assertEquals(emptyList<ShopItem>(), services.rewards.shopItems.first())
    }

    @Test
    fun `saved requests show without a connection`() = runTest {
        val setup = Setup(this)
        setup.documents.offline.value = true
        setup.documents.put("$HOME/approval_requests/a", "kind" to "reward", "heroId" to "hero_1", "status" to "pending")
        assertEquals("a", setup.services.inbox.requests.first().single().id)
    }

    @Test
    fun `a listener that fails starts again`() = runTest {
        var tries = 0
        val values = flow {
            if (++tries < 3) throw FirebaseFirestoreException("down", FirebaseFirestoreException.Code.UNAVAILABLE)
            emit("back")
        }.listenAgain().toList()
        assertEquals(listOf("back"), values)
        assertEquals(3_000, testScheduler.currentTime)
    }

    @Test
    fun `wallets leave out closed ones`() = runTest {
        val setup = Setup(this)
        setup.documents.put("$HOME/wallets/hero_1", "balances" to mapOf("GOLD_POINTS" to 5L))
        setup.documents.put("$HOME/wallets/hero_9", "archived" to true)
        assertEquals(setOf("hero_1"), setup.services.family.wallets.first().keys)
    }

    @Test
    fun `a removed kid is gone everywhere, though the server keeps the profile`() = runTest {
        val setup = Setup(this).unlocked()
        setup.putKids("hero_1", "hero_2", "hero_3")
        setup.documents.put("$HOME/wallets/hero_1", "balances" to emptyMap<String, Any>())
        setup.documents.put("$HOME/wallets/hero_3", "archived" to true)
        listOf("hero_1", "hero_3").forEach {
            setup.documents.put("$HOME/approval_requests/r_$it", "kind" to "reward", "status" to "pending", "heroId" to it, "title" to "Movie")
        }
        assertEquals(listOf("hero_1", "hero_2"), setup.services.family.kids.first().map { it.id })
        assertEquals(listOf("hero_1"), setup.services.inbox.requests.first().map { it.heroId })

        // Both remaining kids means every kid, also one who joins later.
        setup.documents.put(HOME, "realLifeRewards" to listOf(mapOf("id" to "r1", "title" to "Movie", "costPoints" to 5L)))
        setup.services.rewards.setRewardHeroes("r1", setOf("hero_1", "hero_2"))
        assertEquals(emptySet<String>(), setup.services.rewards.rewards.first().single().heroIds)
    }
}

package com.littleheroes.core.data

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import com.google.firebase.functions.FirebaseFunctionsException.Code
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withTimeoutOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayOutputStream
import java.io.IOException

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class StudioTest {
    private val saber = mapOf("id" to "saber", "name" to "Star Saber", "deliveryMethod" to "hero_shop", "costCoins" to 90L, "targetChildProfile" to "all", "createdAt" to "2026-12-20T10:00:00Z")
    private val visor = mapOf("id" to "visor", "name" to "Visor", "deliveryMethod" to "instant_gift", "targetChildProfile" to "hero_1", "createdAt" to "2026-12-21T10:00:00Z")
    private val king = mapOf("id" to "king", "name" to "Plaque King", "rewardCoins" to 65L)
    private fun crate(item: Fields, vararg opened: String) = mapOf("id" to "crate_1", "item" to item, "targetChildProfile" to "all", "openedByHeroIds" to opened.toList())

    private suspend fun TestScope.home(vararg crates: Fields, homeServer: HomeServer = HomeServer { _, _, _ -> throw IOException() }) = Setup(this, homeServer = homeServer).apply {
        documents.put(
            HOME,
            "digitalGear" to listOf(saber, visor, mapOf("id" to "built_in")),
            "stateSnapshot" to mapOf(
                "parentCustomWeapons" to listOf(saber, mapOf("id" to "old", "name" to "Old", "deliveryMethod" to "taken_back")),
                "parentCustomGear" to listOf(visor), "parentCustomBosses" to listOf(king), "pendingGiftCrates" to crates.toList(), "other" to 1L,
            ),
        )
        unlocked()
    }

    private fun Setup.owns(kid: String, item: String) = documents.put("$HOME/inventory/${kid}__$item", "ownerId" to kid, "itemId" to item, "qty" to 1L)
    private fun Setup.snapshot() = documents.saved.value.getValue(HOME)["stateSnapshot"].asFields().orEmpty()
    private fun Setup.list(name: String) = (snapshot()[name] as List<*>).map { it.asFields().orEmpty() }
    private fun Setup.gear() = (documents.saved.value.getValue(HOME)["digitalGear"] as List<*>).map { it.asFields().orEmpty() }
    private suspend fun Setup.thing(id: String) = services.studio.things.first().first { it.id == id }

    @Test
    fun `shows what parents made, newest first`() = runTest {
        val things = home().services.studio.things.first()
        assertEquals(listOf("visor", "saber", "king"), things.map { it.id })
        assertEquals(listOf(StudioWay.Gift, StudioWay.Shop, null), things.map { it.way })
        assertEquals(listOf("hero_1", null, null), things.map { it.heroId })
        assertEquals(listOf(90L, 65L), things.drop(1).map { it.coins })
    }

    @Test
    fun `what nobody has is gone`() = runTest {
        val setup = home()
        setup.services.studio.takeBack(setup.thing("saber"))
        runCurrent()
        val sale = setup.server.last("upsertCatalog").args
        assertEquals(listOf("digital_gear", "saber", false), listOf(sale["kind"], sale["itemId"], sale["active"]))
        assertEquals(listOf("old"), setup.list("parentCustomWeapons").map { it["id"] })
        assertEquals(listOf("visor", "built_in"), setup.gear().map { it["id"] })
        assertEquals(listOf("saber"), setup.documents.saved.value.getValue(HOME)["deletedCustomItemIds"])
        assertEquals(1L, setup.snapshot()["other"])
        assertEquals(listOf("visor", "king"), setup.services.studio.things.first().map { it.id })
    }

    @Test
    fun `kids keep what they have`() = runTest {
        val setup = home()
        setup.owns("hero_1", "saber")
        setup.services.studio.takeBack(setup.thing("saber"))
        runCurrent()
        assertTrue("revokeItem" !in setup.server.actions())
        assertEquals("taken_back", setup.list("parentCustomWeapons").first()["deliveryMethod"])
        assertEquals("taken_back", setup.gear().first()["deliveryMethod"])
        assertEquals(listOf("visor", "king"), setup.services.studio.things.first().map { it.id })
    }

    @Test
    fun `a gift goes back only while it is wrapped`() = runTest {
        val setup = home(crate(visor, "hero_2"))
        setup.owns("hero_1", "visor")
        setup.owns("hero_2", "visor")
        setup.services.studio.takeBack(setup.thing("visor"))
        assertEquals(listOf("hero_1"), setup.server.calls.filter { it.action == "revokeItem" }.map { it.args["heroId"] })
        assertTrue(setup.list("pendingGiftCrates").isEmpty())
        assertEquals("the other kid unwrapped it", "taken_back", setup.list("parentCustomGear").single()["deliveryMethod"])
    }

    private fun Setup.sold(kind: String, item: String, active: Boolean, coins: Long = 0) =
        documents.put("$HOME/catalog/$kind:$item", "kind" to kind, "itemId" to item, "costCoins" to coins, "active" to active)
    private fun Setup.turnedOff() = server.calls.filter { it.action == "upsertCatalog" && it.args["active"] == false }.map { it.args["kind"] }

    @Test
    fun `taking back turns off the entry that is there`() = runTest {
        val gift = home()
        gift.sold("studio_item", "visor", active = true)
        gift.services.studio.takeBack(gift.thing("visor"))
        assertEquals(listOf("studio_item"), gift.turnedOff())

        val sale = home()
        sale.sold("digital_gear", "saber", active = true, coins = 90)
        sale.services.studio.takeBack(sale.thing("saber"))
        assertEquals(listOf("digital_gear"), sale.turnedOff())

        // Furniture that was a gift was never in the shop.
        val bed = home()
        bed.documents.put(HOME, SNAPSHOT to mapOf("parentCustomFurniture" to listOf(visor + ("id" to "bed"))))
        bed.services.studio.takeBack(bed.thing("bed"))
        assertTrue(bed.turnedOff().isEmpty())
    }

    @Test
    fun `an item with two entries shows once, as the one that is on`() = runTest {
        for (isGiftOn in listOf(true, false)) {
            val setup = home()
            setup.documents.put("$HOME/heroes/hero_1", "id" to "hero_1", "name" to "Juniper")
            setup.documents.put("$HOME/wallets/hero_1", "TOKENS" to 0L)
            setup.owns("hero_1", "visor")
            setup.sold("studio_item", "visor", active = isGiftOn)
            setup.sold("digital_gear", "visor", active = !isGiftOn)
            runCurrent()
            val item = setup.services.kidShop.shop("hero_1").first().items.single { it.id == "visor" }
            assertEquals(if (isGiftOn) "studio_item" else "digital_gear", item.ledgerKind)
        }
    }

    @Test
    fun `a villain has nothing to sell`() = runTest {
        val setup = home()
        setup.services.studio.takeBack(setup.thing("king"))
        assertTrue("upsertCatalog" !in setup.server.actions())
        assertTrue(setup.list("parentCustomBosses").isEmpty())
    }

    private val blade = NewThing(
        "parent_weapon_1", StudioKind.Weapon, " Comet  Blade ", "It shines.", "Zap! Ready for a super-fast adventure!", "", "/assets/x.webp", StudioWay.Shop, coins = 120, heroId = null,
    )

    private suspend fun Setup.reasonFor(thing: NewThing) = try {
        services.studio.give(thing)
        null
    } catch (e: HeroException) {
        e.reason
    }

    @Test
    fun `something for the shop is sold at the parent's price`() = runTest {
        val setup = home()
        setup.services.studio.give(blade.copy(heroId = "hero_1", madeBy = " Grandma  Jo "))
        // Trying again changes nothing.
        setup.services.studio.give(blade.copy(heroId = "hero_1", madeBy = " Grandma  Jo "))
        val sale = setup.server.last("upsertCatalog").args
        assertEquals(listOf("digital_gear", "parent_weapon_1", " Comet  Blade ", 120, listOf("hero_1")), listOf("kind", "itemId", "title", "costCoins", "heroIds").map { sale[it] })
        assertTrue("grantItem" !in setup.server.actions())
        val saved = setup.list("parentCustomWeapons").single { it["id"] == "parent_weapon_1" }
        assertEquals(listOf("Comet Blade", "hero_shop", 120L, "Weapons", "hero_1", "Grandma Jo"), listOf("name", "deliveryMethod", "costCoins", "category", "targetChildProfile", "craftedBy").map { saved[it] })
        assertEquals(1, setup.gear().count { it["id"] == "parent_weapon_1" })
        assertTrue(setup.list("pendingGiftCrates").isEmpty())
    }

    @Test
    fun `a gift is given at once and waits in a box`() = runTest {
        val setup = home()
        val bed = blade.copy(id = "bed", kind = StudioKind.Furniture, way = StudioWay.Gift, heroId = "hero_2", hqPlace = HqPlace.PetLounge)
        setup.services.studio.give(bed)
        val grant = setup.server.last("grantItem").args
        assertEquals(listOf("hero_2", "hq_furniture", "bed", "parent_gift", "gift_hero_2_bed"), listOf("heroId", "kind", "itemId", "reason", "uniqueSuffix").map { grant[it] })
        assertTrue("a gift is not for sale", "upsertCatalog" !in setup.server.actions())
        val box = setup.list("pendingGiftCrates").single()
        assertEquals(listOf("hero_2", "furniture", emptyList<Any>()), listOf("targetChildProfile", "category", "openedByHeroIds").map { box[it] })
        assertTrue("furniture isn't in the shop's list", setup.gear().none { it["id"] == "bed" })
        assertEquals("petLounge", setup.list("parentCustomFurniture").single()["slot"])
    }

    @Test
    fun `a goal has no box, and the server counts its days`() = runTest {
        val setup = home()
        val snack = blade.copy(id = "snack", kind = StudioKind.Snack, way = StudioWay.Goal, heroId = "hero_2", goalHabit = GoalHabit.TidyToys, goalDays = 5, servings = 4)
        setup.services.studio.give(snack)
        val goal = setup.server.last("setHabitGoal").args
        assertEquals(listOf("snack", "studio_item", "clean_toys", 5, "hero_2", 4), listOf("itemId", "kind", "habitId", "targetDays", "heroId", "servings").map { goal[it] })
        assertTrue("nobody has it yet", setup.server.actions().none { it == "grantItem" || it == "upsertCatalog" })
        assertTrue(setup.list("pendingGiftCrates").isEmpty())
        assertEquals("habit_bounty", setup.list("parentCustomFood").single()["deliveryMethod"])
        assertEquals(mapOf("habitId" to "clean_toys", "targetStreakDays" to 5L), setup.list("parentCustomFood").single()["bountyRequirement"])
        setup.services.studio.give(blade.copy(id = "rug", kind = StudioKind.Furniture, way = StudioWay.Goal, heroId = "hero_1"))
        assertEquals(listOf("hq_furniture", "brush_teeth", 3, "hero_1", null), listOf("kind", "habitId", "targetDays", "heroId", "servings").map { setup.server.last("setHabitGoal").args[it] })
        for (days in listOf(0, 8)) assertEquals(Reason.Refused, setup.reasonFor(snack.copy(goalDays = days)))

        runCurrent()
        setup.sold("studio_item", "snack", active = true) // the server adds this entry with the goal, but none for furniture
        setup.services.studio.takeBack(setup.thing("snack"))
        assertEquals("snack", setup.server.last("removeHabitGoal").args["itemId"])
        assertEquals(listOf("studio_item"), setup.turnedOff())
        setup.services.studio.takeBack(setup.thing("rug"))
        assertEquals("rug", setup.server.last("removeHabitGoal").args["itemId"])
        assertEquals("nothing more to turn off", listOf("studio_item"), setup.turnedOff())
        assertTrue(setup.list("parentCustomFood").isEmpty())
    }

    @Test
    fun `a goal is for a habit that the family has on every day`() = runTest {
        val setup = home()
        val chores = listOf("wp_hydration" to false, "make_bed" to true, "snack" to false)
        setup.documents.put(
            HOME, "taskForest" to chores.map { (id, onlySchool) -> mapOf("id" to id, "title" to id, "schoolDaysOnly" to onlySchool) }, "habitIslands" to emptyList<Any>(),
        )
        assertEquals(listOf(GoalHabit.BrushTeeth, GoalHabit.DrinkWater, GoalHabit.HealthySnack, GoalHabit.Any), setup.services.studio.goalHabits.first())
    }

    @Test
    fun `a snack is sold in packs and a toy shows in the shop`() = runTest {
        val setup = home()
        for (kid in listOf("hero_1")) {
            setup.documents.put("$HOME/heroes/$kid", "id" to kid, "name" to kid)
            setup.documents.put("$HOME/wallets/$kid", "TOKENS" to 0L)
        }
        val soup = blade.copy(id = "soup", kind = StudioKind.Snack, servings = 4, tummy = 45, heroId = "hero_1", coins = 30)
        setup.services.studio.give(soup)
        assertEquals("digital_gear 4 30", setup.server.last("upsertCatalog").args.let { "${it["kind"]} ${it["servingsPerPurchase"]} ${it["costCoins"]}" })
        assertEquals(listOf(4L, 45L, "Snacks"), setup.list("parentCustomFood").single().let { listOf(it["quantityPerPurchase"], it["hungerFill"], it["category"]) })
        val ball = blade.copy(id = "ball", kind = StudioKind.Toy, need = PetNeed.All, percent = 30, heroId = "hero_1")
        setup.services.studio.give(ball)
        assertTrue("servingsPerPurchase" !in setup.server.last("upsertCatalog").args)
        assertTrue("as on the web", setup.gear().none { it["id"] == "ball" } && setup.gear().any { it["id"] == "soup" })
        for (id in listOf("soup", "ball")) setup.documents.put("$HOME/catalog/digital_gear:$id", "kind" to "digital_gear", "itemId" to id, "costCoins" to 30L)
        runCurrent()
        val items = setup.services.kidShop.shop("hero_1").first().items
        assertEquals(setOf(ItemUse.Feed, ItemUse.Toy), items.filter { it.id in setOf("soup", "ball") }.map { it.use }.toSet())

        // The toy as a gift: it gives a bit of everything.
        setup.services.studio.give(ball.copy(id = "kite", way = StudioWay.Gift))
        assertEquals(listOf("toy", "studio_item"), listOf(setup.list("pendingGiftCrates").single()["category"], setup.server.last("grantItem").args["kind"]))
        setup.owns("hero_1", "ball")
        runCurrent()
        val toy = setup.services.kidPets.pets("hero_1").first().toys.single { it.id == "ball" }
        assertEquals(listOf(30, 30, 30, 30), listOf(toy.tummy, toy.clean, toy.energy, toy.happy))
    }

    @Test
    fun `a villain pays its own coins and joins the battle of its kid`() = runTest {
        val setup = Setup(this, device = FakeDevice().apply { kidId = "hero_1" })
        setup.documents.put(HOME, SNAPSHOT to mapOf("other" to 1L))
        for (kid in listOf("hero_1", "hero_2")) {
            setup.documents.put("$HOME/heroes/$kid", "id" to kid, "name" to kid)
            setup.documents.put("$HOME/wallets/$kid", "TOKENS" to 0L)
        }
        val all = mapOf("tokens" to 55L, "xp" to 80L, "sparks" to 14L, "points" to 11L, "dailyCap" to 2L, "maxBuffPercent" to 40L, "approvalGated" to true, "active" to true, "source" to "parent")
        setup.documents.put("$HOME/reward_rules/toothbrush_battle", *all.toList().toTypedArray())
        setup.unlocked()
        val goblin = blade.copy(id = "goblin", kind = StudioKind.Villain, name = "Crumb Goblin", coins = 90, seconds = 60, heroId = "hero_1")
        setup.services.studio.give(goblin)
        val rule = setup.server.last("upsertRewardRules").args
        assertEquals("toothbrush_battle:goblin toothbrush_battle 90", "${rule["ruleId"]} ${rule["activityType"]} ${rule["tokens"]}")
        assertEquals("the rest is as in all battles", (all - setOf("tokens", "source")).mapValues { "${it.value}" }, rule.filterKeys { it in all && it != "tokens" }.mapValues { "${it.value}" })
        assertTrue("nothing to buy or unwrap", setup.server.actions().none { it == "upsertCatalog" || it == "grantItem" })
        runCurrent()
        val seen = setup.services.kid.brushing.setup.first().villains.single { it.id == "goblin" }
        assertEquals("Crumb Goblin" to 60, seen.name to seen.seconds)
        assertTrue(villainsFor(mapOf("parentCustomBosses" to setup.list("parentCustomBosses")), "hero_2").none { it.id == "goblin" })
        assertEquals(listOf(90L, 120L), setup.list("parentCustomBosses").single().let { listOf(it["rewardCoins"], it["rewardXP"]) })

        // A new amount changes the coins alone, also when the rule isn't like the others any more.
        setup.documents.put("$HOME/reward_rules/toothbrush_battle:goblin", *(all + mapOf("tokens" to 90L, "xp" to 99L)).toList().toTypedArray())
        setup.services.studio.give(goblin.copy(coins = 120))
        assertEquals("120 99", setup.server.last("upsertRewardRules").args.let { "${it["tokens"]} ${it["xp"]}" })
        assertEquals(1, setup.list("parentCustomBosses").size)

        setup.services.studio.takeBack(setup.thing("goblin"))
        assertEquals("its rule stays, so a tablet that still shows it can finish the brush", 2, setup.server.actions().count { it == "upsertRewardRules" })
        assertTrue(setup.list("parentCustomBosses").isEmpty())
    }

    private fun png(isCutOut: Boolean, vararg thing: Rect): ByteArray {
        val picture = Bitmap.createBitmap(900, 600, Bitmap.Config.ARGB_8888)
        picture.setHasAlpha(isCutOut)
        thing.forEach { Canvas(picture).drawRect(it, Paint().apply { color = Color.RED }) }
        return ByteArrayOutputStream().also { picture.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    }

    private val png = png(isCutOut = true, Rect(300, 100, 500, 500))

    @Test
    fun `a thing that was cut out has no square around it`() {
        val bytes = paintedBytes(thingPicture(png, 512, ::shrinkPicture)!!.also { assertTrue(it.startsWith(WEBP)) })!!
        val thing = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        assertEquals(listOf(512, 512), listOf(thing.width, thing.height))
        // 200 x 400 becomes 228 x 456: in the middle, standing 28 from the lower edge.
        assertEquals(listOf(0, 0, 255, 255, 255), listOf(thing.getPixel(1, 1), thing.getPixel(256, 500), thing.getPixel(256, 40), thing.getPixel(256, 470), thing.getPixel(150, 256)).map(Color::alpha))
        assertNull("nothing to see", thingPicture(png(isCutOut = true), 200, ::shrinkPicture))
        assertTrue("it couldn't be cut out", thingPicture(png(isCutOut = false, Rect(0, 0, 900, 600)), 200, ::shrinkPicture)!!.startsWith("data:image/jpeg"))
    }

    @Test
    fun `the family's server paints the idea`() = runTest {
        var asked: Fields = emptyMap()
        var answer: Fields = mapOf("success" to true, "imageUrl" to "data:image/png;base64," + java.util.Base64.getEncoder().encodeToString(png))
        var status = 200
        val setup = home(homeServer = { path, headers, json ->
            assertEquals("/api/studio/picture", path)
            assertEquals(setOf("Authorization", "X-Household-Code"), headers.keys)
            asked = parseJsonObject(json!!)!!
            ServerAnswer(status, toJson(answer).toString().encodeToByteArray())
        })
        val picture = (setup.services.studio.paint(StudioKind.PetGear, "a visor  for fast heroes") as Painting.Made).picture
        assertEquals("the server writes the prompt", setOf("kind", "idea", "seed", "avoidTopics"), asked.keys)
        assertEquals(listOf("pet_gear", "a visor for fast heroes"), listOf(asked["kind"], asked["idea"]))

        setup.services.studio.give(blade.copy(kind = StudioKind.PetGear, picture = picture, heroId = "hero_1"))
        assertEquals("the household has no room for pictures", listOf("$HOME/studio/parent_weapon_1.webp"), setup.helpers.uploaded.toList())
        assertTrue(setup.gear().first().text("image")!!.startsWith("https://"))

        for ((code, outcome) in listOf(429 to Painting.Limit, 503 to Painting.Offline, 502 to Painting.Failed, 400 to Painting.Failed)) {
            status = code
            assertEquals(outcome, setup.services.studio.paint(StudioKind.PetGear, "a visor"))
        }
        status = 200
        answer = mapOf("success" to true)
        assertEquals(Painting.Failed, setup.services.studio.paint(StudioKind.PetGear, "a visor"))
        asked = emptyMap()
        assertEquals(Painting.Failed, setup.services.studio.paint(StudioKind.PetGear, "a monster"))
        assertTrue("a bad word isn't sent", asked.isEmpty())
        assertEquals(Painting.Offline, home().services.studio.paint(StudioKind.PetGear, "a visor"))
    }

    @Test
    fun `the family's server names the idea`() = runTest {
        var asked: Fields = emptyMap()
        var answer: Fields = mapOf("success" to true, "names" to listOf("Comet Crown", "Scary monster", "Twinkle Top"), "story" to "A crown from a star.", "voice" to "Look at me!")
        var status = 200
        val setup = home(homeServer = { path, headers, json ->
            assertEquals("/api/studio/words", path)
            assertEquals(setOf("Authorization", "X-Household-Code"), headers.keys)
            asked = parseJsonObject(json!!)!!
            ServerAnswer(status, toJson(answer).toString().encodeToByteArray())
        })
        val words = setup.services.studio.words(StudioKind.PetGear, "a crown  for a star")
        assertEquals("an unfit name is left out", ThingWords(listOf("Comet Crown", "Twinkle Top"), "A crown from a star.", "Look at me!"), words)
        assertEquals(listOf("pet_gear", "a crown for a star"), listOf(asked["kind"], asked["idea"]))
        status = 503
        assertNull(setup.services.studio.words(StudioKind.PetGear, "a crown"))
        status = 200
        answer = mapOf("success" to true)
        assertNull(setup.services.studio.words(StudioKind.PetGear, "a crown"))
        asked = emptyMap()
        assertNull(setup.services.studio.words(StudioKind.PetGear, "a monster"))
        assertTrue("a bad word isn't sent", asked.isEmpty())
        assertNull(home().services.studio.words(StudioKind.PetGear, "a crown"))
    }

    @Test
    fun `no ready-made look brings a bonus that nothing counts`() {
        assertTrue(StudioLook.all.any { it.kind == StudioKind.PetGear })
        for (look in StudioLook.all) {
            if (look.kind == StudioKind.Weapon) assertEquals(look.id, GearHelp.Hits, look.help)
            assertTrue(look.id, look.help.key in setOf("damage_boost", "coin_boost", "xp_boost"))
        }
    }

    @Test
    fun `a bad drawing is made again, twice at most`() = runTest {
        var drawings = ArrayDeque<ByteArray>()
        var asked = 0
        val setup = home(homeServer = { _, _, _ ->
            asked++
            val url = "data:image/png;base64," + java.util.Base64.getEncoder().encodeToString(drawings.removeFirst())
            ServerAnswer(200, toJson(mapOf("success" to true, "imageUrl" to url)).toString().encodeToByteArray())
        })
        val twoThings = png(isCutOut = true, Rect(100, 100, 300, 500), Rect(500, 100, 700, 500))
        drawings = ArrayDeque(listOf(twoThings, png))
        assertTrue(setup.services.studio.paint(StudioKind.PetGear, "a visor") is Painting.Made)
        assertEquals(2, asked)
        asked = 0
        drawings = ArrayDeque(listOf(twoThings, twoThings, twoThings, png))
        assertEquals(Painting.Failed, setup.services.studio.paint(StudioKind.PetGear, "a visor"))
        assertEquals(3, asked)
    }

    @Test
    fun `a villain gets four looks, drawn from the first one`() = runTest {
        val asked = mutableListOf<Fields>()
        var status = 200
        val setup = home(homeServer = { _, _, json ->
            asked += parseJsonObject(json!!)!!
            val url = "data:image/png;base64," + java.util.Base64.getEncoder().encodeToString(png)
            ServerAnswer(if (asked.size == 3) status else 200, toJson(mapOf("success" to true, "imageUrl" to url)).toString().encodeToByteArray())
        })
        val made = setup.services.studio.paint(StudioKind.Villain, "a sugar lump") as Painting.Made
        assertEquals(4, made.looks.size)
        assertEquals(made.picture, made.looks.first())
        assertEquals(listOf(null, "2", "3", "4"), asked.map { it["look"]?.toString() })
        assertEquals("the same seed", 1, asked.map { it["seed"] }.toSet().size)
        assertNull(asked.first()["reference"])
        assertTrue(asked.drop(1).all { it.text("reference")!!.startsWith(WEBP) })

        setup.services.studio.give(blade.copy(id = "goblin", kind = StudioKind.Villain, name = "Crumb Goblin", coins = 90, picture = made.picture, looks = made.looks, heroId = "hero_1"))
        val saved = setup.list("parentCustomBosses").first()
        assertEquals(4, (saved["looks"] as List<*>).size)
        assertEquals((saved["looks"] as List<*>).first(), saved["image"])
        assertEquals((1..4).map { "$HOME/studio/goblin-$it.webp" }, setup.helpers.uploaded.toList())
        assertEquals(4, villainsFor(mapOf("parentCustomBosses" to listOf(saved)), "hero_1").single { it.id == "goblin" }.looks.size)
        assertTrue("three aren't enough", villainsFor(mapOf("parentCustomBosses" to listOf(saved + ("looks" to (saved["looks"] as List<*>).take(3)))), "hero_1").single { it.id == "goblin" }.looks.isEmpty())

        assertNull("given, so nothing is left to finish", setup.services.studio.villainDraft.first())

        asked.clear()
        status = 429
        assertEquals("all four or none", Painting.Limit, setup.services.studio.paint(StudioKind.Villain, "a sugar lump"))
        assertEquals(3, asked.size)
        assertEquals(2, setup.services.studio.villainDraft.first()!!.looks.size)

        asked.clear()
        status = 200
        val finished = setup.services.studio.paint(StudioKind.Villain, "a sugar lump") as Painting.Made
        assertEquals("only what was missing", listOf("3", "4"), asked.map { it["look"]?.toString() })
        assertEquals(4, finished.looks.size)

        setup.services.studio.dropVillainDraft()
        assertNull(setup.services.studio.villainDraft.first())
    }

    @Test
    fun `a drawing has to be whole, clear of the edges and colourful`() {
        assertTrue(isGoodThing(png))
        assertTrue("a sparkle beside it is fine", isGoodThing(png(isCutOut = true, Rect(300, 100, 500, 500), Rect(600, 100, 620, 120))))
        assertFalse("it touches the edge", isGoodThing(png(isCutOut = true, Rect(0, 100, 500, 500))))
        assertFalse("in two pieces", isGoodThing(png(isCutOut = true, Rect(100, 100, 300, 500), Rect(500, 100, 700, 500))))
        assertFalse("nothing there", isGoodThing(png(isCutOut = true)))
        assertFalse("not cut out", isGoodThing(png(isCutOut = false, Rect(0, 0, 900, 600))))
    }

    @Test
    fun `the suggested prices and bonuses are the shop's own`() {
        assertEquals(listOf(220L, 200L, 220L, 150L, 200L, 120L, 90L, 30L, null), StudioKind.entries.map { StudioPrices.price(it) })
        assertEquals(listOf(15, 8, 10, null, null, null, 20, 30, null), StudioKind.entries.map { StudioPrices.bonus(it) })
        assertEquals(listOf(460L, 380L), listOf(StudioPrices.price(StudioKind.Weapon, 3), StudioPrices.price(StudioKind.PetGear, 3)))
    }

    @Test
    fun `hero gear is sold, and gives its XP when it is worn`() = runTest {
        val setup = home()
        val cape = blade.copy(id = "parent_herogear_1", kind = StudioKind.HeroGear, name = "Comet Cape", percent = 8, help = GearHelp.Xp, heroId = "hero_1")
        setup.services.studio.give(cape)
        val saved = setup.list("parentCustomGear").first()
        assertEquals(listOf("Hero Gear", "hero_xp", 8L), listOf(saved["category"], saved["statBonusType"], saved["statBonusPercent"]))
        assertEquals("parent_herogear_1", setup.gear().first()["id"])
        val household = setup.documents.saved.value.getValue(HOME)
        assertEquals(8, heroGearXp(mapOf("equippedPetGear" to "Comet Cape"), household))
        assertEquals(0, heroGearXp(mapOf("equippedPetGear" to "Another Cape"), household))
    }

    @Test
    fun `hero gear, badges and trophies share the gear list and stay apart`() = runTest {
        val setup = home()
        setup.services.studio.give(blade.copy(id = "parent_badge_1", kind = StudioKind.Badge, name = "Kind Helper", heroId = "hero_1"))
        setup.services.studio.give(blade.copy(id = "parent_trophy_1", kind = StudioKind.Trophy, name = "Big Cup", heroId = "hero_1"))
        assertEquals(listOf("Trophies", "Badges", null), setup.list("parentCustomGear").map { it["category"] })
        val made = setup.services.studio.things.first().filter { it.kind == StudioKind.Badge || it.kind == StudioKind.Trophy }
        assertEquals(setOf(StudioKind.Badge to "Kind Helper", StudioKind.Trophy to "Big Cup"), made.map { it.kind to it.name }.toSet())
        assertEquals("each shows once", 1, setup.services.studio.things.first().count { it.id == "parent_badge_1" })
    }

    @Test
    fun `a drawing goes to its own route, with words or without`() = runTest {
        val asked = mutableListOf<Pair<String, Fields>>()
        val answer: Fields = mapOf("success" to true, "imageUrl" to "data:image/png;base64," + java.util.Base64.getEncoder().encodeToString(png))
        val setup = home(homeServer = { path, _, json ->
            asked += path to parseJsonObject(json!!)!!
            ServerAnswer(200, toJson(answer).toString().encodeToByteArray())
        })
        val drawing = byteArrayOf(1, 2, 3)
        for (idea in listOf("", "a stripy buddy")) assertTrue(setup.services.studio.paintDrawing(StudioKind.Toy, idea, drawing) is Painting.Made)
        assertEquals(listOf("/api/studio/drawing", "/api/studio/drawing"), asked.map { it.first })
        assertEquals(setOf("kind", "idea", "seed", "avoidTopics", "drawing"), asked.first().second.keys)
        assertEquals(listOf("pet_toy", "", "data:image/jpeg;base64,AQID"), listOf("kind", "idea", "drawing").map { asked.first().second[it] })
        assertEquals(Painting.Failed, setup.services.studio.paintDrawing(StudioKind.Toy, "a monster", drawing))
        assertEquals("a bad word isn't sent", 2, asked.size)

        asked.clear()
        val villain = setup.services.studio.paintDrawing(StudioKind.Villain, "", drawing) as Painting.Made
        assertEquals(4, villain.looks.size)
        assertEquals(listOf("/api/studio/drawing") + List(3) { "/api/studio/picture" }, asked.map { it.first })
    }

    @Test
    fun `a photo stays with the family`() = runTest {
        val setup = home(homeServer = { _, _, _ -> error("A photo never goes to the server") })
        val picture = setup.services.studio.pictureOf(png)!!
        setup.services.studio.give(blade.copy(picture = picture, heroId = "hero_1"))
        assertEquals(1, setup.helpers.uploaded.size)
        assertNull(setup.services.studio.pictureOf(byteArrayOf(1, 2)))
    }

    @Test
    fun `a ready-made look brings its 3D model along`() = runTest {
        val setup = home()
        val look = StudioLook.all.first { it.kind == StudioKind.Weapon }
        setup.services.studio.give(blade.copy(picture = look.picture, lookId = look.id, heroId = "hero_1"))
        val saved = setup.list("parentCustomWeapons").first()
        assertEquals(look.picture, saved["image"])
        assertTrue(saved.text("modelUrl")!!.isNotEmpty())
        assertTrue(setup.helpers.uploaded.isEmpty())
        val withoutLooks = setOf(StudioKind.HeroGear, StudioKind.Badge, StudioKind.Trophy)
        assertEquals(StudioKind.entries.toSet() - withoutLooks, StudioLook.all.map { it.kind }.toSet())
        assertTrue(StudioLook.all.all { (it.picture.isNotEmpty() || it.kind == StudioKind.PetGear) && it.name.isNotEmpty() && it.percent in 5..50 })
    }

    @Test
    fun `words that kids shouldn't see stay out`() = runTest {
        val setup = home()
        setup.documents.saved.value.getValue(HOME).let { setup.documents.put(HOME, *(it + ("parentSettings" to mapOf("restrictedTopics" to listOf("Spiders")))).toList().toTypedArray()) }
        runCurrent()
        assertEquals(listOf("spiders"), setup.services.studio.blockedTopics.first())
        val bad = listOf(
            blade.copy(name = "Monster Blade"), blade.copy(story = "Full of spiders."), blade.copy(voice = "Zap"), blade.copy(madeBy = "A monster"), blade.copy(coins = 0),
            blade.copy(way = StudioWay.Goal, goalDays = 0), blade.copy(kind = StudioKind.Villain, coins = 10), blade.copy(kind = StudioKind.Villain, coins = 130),
        )
        assertEquals(bad.map { Reason.Refused }, bad.map { setup.reasonFor(it) })
        assertTrue(setup.server.actions().none { it == "upsertCatalog" || it == "grantItem" || it == "upsertRewardRules" })
    }

    private fun Setup.entry(kid: String, item: String, type: String, version: Long) =
        documents.put("$HOME/ledger_transactions/${kid}_${item}_$version", "heroId" to kid, "type" to type, "walletVersionAfter" to version, "refs" to mapOf("itemId" to item))

    private suspend fun TestScope.givenHome(gift: Fields): Setup = Setup(this).apply {
        documents.put(HOME, SNAPSHOT to mapOf("parentCustomToys" to listOf(gift), "pendingGiftCrates" to listOf(crate(gift, "hero_1", "hero_2"))))
        for (kid in listOf("hero_1", "hero_2")) {
            documents.put("$HOME/heroes/$kid", "id" to kid, "name" to kid)
            documents.put("$HOME/wallets/$kid", "TOKENS" to 0L)
        }
        owns("hero_1", "ball")
        unlocked()
    }

    private val ball = mapOf("id" to "ball", "name" to "Moon Ball", "deliveryMethod" to "instant_gift", "targetChildProfile" to "all")

    @Test
    fun `a gift is given again to the kid who never got it`() = runTest {
        val setup = givenHome(ball)
        assertEquals(mapOf("ball" to listOf("hero_2")), setup.services.studio.notReceived.first { it.isNotEmpty() })
        setup.services.studio.giveAgain(setup.thing("ball"))
        val grants = setup.server.calls.filter { it.action == "grantItem" }.map { it.args }
        assertEquals(listOf("hero_2 studio_item parent_gift gift_hero_2_ball"), grants.map { "${it["heroId"]} ${it["kind"]} ${it["reason"]} ${it["uniqueSuffix"]}" })
        val entry = setup.server.last("upsertCatalog").args
        assertEquals("studio_item 0", "${entry["kind"]} ${entry["costCoins"]}")
        assertEquals("the other kid's box stays open", listOf("hero_1"), setup.list("pendingGiftCrates").single()["openedByHeroIds"])
        setup.owns("hero_2", "ball")
        runCurrent()
        assertTrue(setup.services.studio.notReceived.first().isEmpty())
        setup.server.calls.clear()
        setup.services.studio.giveAgain(setup.thing("ball"))
        assertTrue("it is there now", setup.server.actions().isEmpty())
    }

    @Test
    fun `after a gift went back it is a new one, and an eaten one did arrive`() = runTest {
        val setup = givenHome(ball)
        setup.entry("hero_2", "ball", "GIFT_GRANT", 4)
        setup.entry("hero_2", "ball", "ITEM_REVOKE", 9)
        setup.services.studio.giveAgain(setup.thing("ball"))
        assertEquals("gift_hero_2_ball_9", setup.server.last("grantItem").args["uniqueSuffix"])
        setup.entry("hero_2", "ball", "GIFT_GRANT", 10)
        setup.entry("hero_2", "ball", "CONSUME", 11)
        runCurrent()
        assertTrue(setup.services.studio.notReceived.first().isEmpty())
    }

    @Test
    fun `a gift from before the records began may be used up, so nothing is said about it`() = runTest {
        for ((made, missing) in mapOf("2026-09-30T10:00:00Z" to emptyList(), "2026-10-02T10:00:00Z" to listOf("hero_2"))) {
            val setup = givenHome(ball + ("createdAt" to made))
            setup.documents.put("$HOME/ledger_transactions/backfill_v1_hero_2", "heroId" to "hero_2", "type" to "BACKFILL", "createdAt" to "2026-10-01T10:00:00Z")
            runCurrent()
            val seen = withTimeoutOrNull(1_000) { setup.services.studio.notReceived.first { it.isNotEmpty() } }
            assertEquals(made, missing, seen.orEmpty()["ball"].orEmpty())
            setup.services.studio.giveAgain(setup.thing("ball"))
            assertEquals(made, missing, setup.server.calls.filter { it.action == "grantItem" }.map { it.args["heroId"] })
        }
    }

    @Test
    fun `nothing is said about gifts before the server has answered, and a failed try can be made again`() = runTest {
        val setup = givenHome(ball)
        setup.documents.offline.value = true
        runCurrent()
        assertNull(withTimeoutOrNull(1_000) { setup.services.studio.notReceived.first { it.isNotEmpty() } })
        val thing = setup.thing("ball")
        assertEquals(Reason.Offline, reasonOf { setup.services.studio.giveAgain(thing) })
        setup.documents.offline.value = false
        setup.unlocked { throw refusal(Code.UNAVAILABLE, "offline") }
        assertTrue(reasonOf { setup.services.studio.giveAgain(thing) } != null)
        setup.unlocked()
        setup.services.studio.giveAgain(thing)
        assertEquals("gift_hero_2_ball", setup.server.last("grantItem").args["uniqueSuffix"])
        assertEquals("still one box", 1, setup.list("pendingGiftCrates").size)
    }

    @Test
    fun `a villain is never called missing`() = runTest {
        val setup = Setup(this)
        setup.documents.put(HOME, SNAPSHOT to mapOf("parentCustomBosses" to listOf(king + ("deliveryMethod" to "instant_gift"))))
        setup.documents.put("$HOME/heroes/hero_1", "id" to "hero_1", "name" to "Juniper")
        setup.documents.put("$HOME/wallets/hero_1", "TOKENS" to 0L)
        setup.unlocked()
        runCurrent()
        assertNull(withTimeoutOrNull(1_000) { setup.services.studio.notReceived.first { it.isNotEmpty() } })
    }

    @Test
    fun `shop items and things taken back are never called missing`() = runTest {
        for (way in listOf("hero_shop", "taken_back", "habit_bounty")) {
            assertTrue(way, givenHome(ball + ("deliveryMethod" to way)).services.studio.notReceived.first().isEmpty())
        }
    }
}

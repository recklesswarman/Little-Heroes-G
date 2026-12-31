package com.littleheroes.feature.rewards

import com.littleheroes.core.data.FamilyReward
import com.littleheroes.core.data.GearBonus
import com.littleheroes.core.data.GearBonusKind
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.ShopItem
import com.littleheroes.core.data.ShopItemKind
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class RewardsViewModelTest {
    private val main = StandardTestDispatcher()
    private val services = SlowRewards()

    @Before
    fun setUp() = Dispatchers.setMain(main)

    @After
    fun tearDown() = Dispatchers.resetMain()

    private fun saver() = ChangeSaver(services.rewards, CoroutineScope(SupervisorJob() + main))

    private fun TestScope.open(prices: ChangeSaver = saver()): RewardsViewModel {
        val model = RewardsViewModel(services, prices)
        backgroundScope.launch { model.state.collect {} }
        runCurrent()
        return model
    }

    private fun RewardsViewModel.row(id: String = "r1", part: Part = Part.Real) =
        (state.value.of(part) as PartState.Ready).rows.first { it.item.key.endsWith(":$id") }

    @Test
    fun rowsSayWhoARewardIsFor() = runTest(main) {
        val model = open()
        assertNull(model.row("r1").kidNames)
        assertEquals(listOf("Juniper"), model.row("r2").kidNames)

        services.list.value = listOf(
            FamilyReward("both", "Both", 5, "Treat", "", "", setOf("hero_1", "hero_2")),
            FamilyReward("left", "Moved away", 5, "Treat", "", "", setOf("hero_9")),
        )
        runCurrent()
        assertNull(model.row("both").kidNames)
        assertEquals(emptyList<String>(), model.row("left").kidNames)
    }

    @Test
    fun quickTapsBecomeOneSaveOfTheLastPrice() = runTest(main) {
        val model = open()
        repeat(3) {
            // The same row each time, as when taps arrive before the screen is redrawn.
            model.step(model.row(), up = true)
            advanceTimeBy(500)
        }
        model.step(model.row(), up = false)
        runCurrent()
        assertEquals(60, model.row().price)
        assertEquals(emptyList<String>(), services.saves)

        advanceTimeBy(ChangeSaver.PAUSE_MS + 1)
        assertEquals(listOf("r1 60"), services.saves)
        assertEquals(60, model.row().price)
    }

    @Test
    fun tapsBeforeARedrawAllCount() = runTest(main) {
        val model = open()
        val row = model.row()
        repeat(4) { model.step(row, up = true) }
        runCurrent()
        assertEquals(70, model.row().price)
    }

    @Test
    fun pricesStayWithinTheLimits() = runTest(main) {
        val model = open()
        repeat(30) { model.step(model.row(), up = false) }
        runCurrent()
        assertEquals(1, model.row().price)

        val cape = model.row("g1", Part.Shop)
        repeat(2_000) { model.step(cape, up = true) }
        runCurrent()
        assertEquals(MAX_GEAR_PRICE, model.row("g1", Part.Shop).price)
        assertEquals(MAX_PRICE, model.row("t1", Part.Shop).item.maxPrice)
    }

    @Test
    fun anUpdateFromAnotherDeviceDoesNotReplaceAPriceBeingEdited() = runTest(main) {
        val model = open()
        model.step(model.row(), up = true)
        services.priceFromElsewhere("r1", 200)
        services.priceFromElsewhere("r2", 90)
        runCurrent()
        assertEquals(55, model.row().price)
        assertEquals(90, model.row("r2").price)

        advanceTimeBy(ChangeSaver.PAUSE_MS + 1)
        assertEquals(listOf("r1 55"), services.saves)
        services.priceFromElsewhere("r1", 200)
        advanceTimeBy(ChangeSaver.CATCH_UP_MS + 1)
        assertEquals(200, model.row().price)
    }

    @Test
    fun aSlowSaveIsNeverOvertaken() = runTest(main) {
        val model = open()
        val first = CompletableDeferred<Unit>()
        services.gate = first
        model.step(model.row(), up = true)
        advanceTimeBy(ChangeSaver.PAUSE_MS + 1)

        services.gate = null
        model.step(model.row(), up = true)
        runCurrent()
        model.step(model.row(), up = true)
        model.saveNow()
        advanceTimeBy(10_000)
        assertEquals("the second save waits for the first", emptyList<String>(), services.saves)
        assertEquals(65, model.row().price)

        first.complete(Unit)
        runCurrent()
        assertEquals(listOf("r1 55", "r1 65"), services.saves)
        assertEquals(65, model.row().price)
    }

    @Test
    fun aNewScreenKeepsTheOrderOfAnOldOne() = runTest(main) {
        val prices = saver()
        val first = CompletableDeferred<Unit>()
        services.gate = first
        val old = open(prices)
        old.step(old.row(), up = true)
        old.saveNow()
        runCurrent()

        services.gate = null
        val new = open(prices)
        assertEquals(55, new.row().price)
        new.step(new.row(), up = true)
        new.saveNow()
        runCurrent()
        assertEquals(emptyList<String>(), services.saves)
        first.complete(Unit)
        runCurrent()
        assertEquals(listOf("r1 55", "r1 60"), services.saves)
    }

    @Test
    fun aSlowItemDoesNotHoldUpAnother() = runTest(main) {
        val model = open()
        services.gate = CompletableDeferred()
        model.step(model.row("r1"), up = true)
        advanceTimeBy(ChangeSaver.PAUSE_MS + 1)
        services.gate = null
        model.step(model.row("r2"), up = true)
        advanceTimeBy(ChangeSaver.PAUSE_MS + 1)
        assertEquals(listOf("r2 85"), services.saves)
    }

    @Test
    fun aFailureGoesBackToTheSavedPriceAndSaysWhy() = runTest(main) {
        val model = open()
        services.failWith = Reason.Offline
        model.step(model.row(), up = true)
        advanceTimeBy(ChangeSaver.PAUSE_MS + 1)
        assertEquals(50, model.row().price)
        assertEquals(Reason.Offline, model.row().problems[Field.Price]?.reason)
        assertTrue(model.row("r2").problems.isEmpty())

        services.failWith = null
        model.step(model.row(), up = true)
        runCurrent()
        assertTrue(model.row().problems.isEmpty())
        advanceTimeBy(ChangeSaver.PAUSE_MS + 1)
        assertEquals(listOf("r1 55"), services.saves)
    }

    @Test
    fun anOldFailureDoesNotUndoANewerPrice() = runTest(main) {
        val model = open()
        val first = CompletableDeferred<Unit>()
        services.gate = first
        services.failWith = Reason.Offline
        model.step(model.row(), up = true)
        advanceTimeBy(ChangeSaver.PAUSE_MS + 1)

        services.gate = null
        services.failWith = null
        model.step(model.row(), up = true)
        first.complete(Unit)
        runCurrent()
        assertEquals(60, model.row().price)
        assertTrue(model.row().problems.isEmpty())
        advanceTimeBy(ChangeSaver.PAUSE_MS + 1)
        assertEquals(listOf("r1 60"), services.saves)
    }

    @Test
    fun leavingSavesAWaitingPriceAtOnceAndOnlyOnce() = runTest(main) {
        val model = open()
        model.step(model.row(), up = true)
        model.saveNow()
        runCurrent()
        assertEquals(listOf("r1 55"), services.saves)
        advanceTimeBy(10_000)
        assertEquals(1, services.saves.size)
    }

    @Test
    fun theOldPriceDoesNotFlashWhileTheListCatchesUp() = runTest(main) {
        val model = open()
        services.listFollows = false
        model.step(model.row(), up = true)
        advanceTimeBy(ChangeSaver.PAUSE_MS + 1)
        assertEquals(1, services.saves.size)
        assertEquals(55, model.row().price)
        services.priceFromElsewhere("r1", 55)
        runCurrent()
        assertEquals(55, model.row().price)
        services.priceFromElsewhere("r1", 70)
        runCurrent()
        assertEquals(70, model.row().price)
    }

    @Test
    fun aListThatFailsCanBeTriedAgain() = runTest(main) {
        var isBroken = true
        services.rewardsFlow = flow {
            if (isBroken) throw HeroException(Reason.Offline)
            emit(services.list.value)
        }
        val model = open()
        assertEquals(PartState.Failed(Problem(Reason.Offline, null)), model.state.value.real)
        assertTrue(model.state.value.shop is PartState.Ready)
        isBroken = false
        model.tryAgain()
        runCurrent()
        assertEquals(50, model.row().price)
    }

    @Test
    fun aTypedPriceIsCheckedAndSaved() = runTest(main) {
        val item = ItemViewModel(services, saver(), Part.Real, "Reward:r1")
        backgroundScope.launch { item.state.collect {} }
        runCurrent()
        assertEquals("50", item.state.value.priceText)
        services.priceFromElsewhere("r1", 52)
        runCurrent()
        assertEquals("52", item.state.value.priceText)

        for (wrong in listOf("", "0", "-5", "4.5", "100001", "ten")) {
            item.typePrice(wrong)
            services.priceFromElsewhere("r1", services.list.value.first().costPoints + 1)
            runCurrent()
            assertEquals(wrong, item.state.value.priceText)
            assertTrue(wrong, item.state.value.priceIsWrong)
            assertFalse(wrong, item.saveTyped())
        }
        item.typePrice(" 125 ")
        runCurrent()
        assertTrue(item.saveTyped())
        item.reset()
        runCurrent()
        assertEquals(listOf("r1 125"), services.saves)
    }

    @Test
    fun removingAsksFirstAndHappensOnce() = runTest(main) {
        val item = ItemViewModel(services, saver(), Part.Real, "Reward:r1")
        backgroundScope.launch { item.state.collect {} }
        runCurrent()
        item.remove()
        runCurrent()
        assertEquals(emptyList<String>(), services.saves)

        services.failWith = Reason.Offline
        item.askToRemove()
        item.remove()
        runCurrent()
        assertEquals(Removal.Asking, item.state.value.removal)
        assertEquals(Reason.Offline, item.state.value.removeProblem?.reason)

        services.failWith = null
        item.remove()
        item.remove()
        runCurrent()
        assertEquals(listOf("remove r1"), services.saves)
        assertTrue(item.state.value.gone)
    }

    @Test
    fun aRewardSomeoneElseRemovedCountsAsRemoved() = runTest(main) {
        val item = ItemViewModel(services, saver(), Part.Real, "Reward:r1")
        backgroundScope.launch { item.state.collect {} }
        runCurrent()
        services.failWith = Reason.NoLongerThere
        item.askToRemove()
        item.remove()
        runCurrent()
        assertTrue(item.state.value.gone)
    }

    private fun TestScope.openItem(key: String, part: Part = Part.Real, saver: ChangeSaver = saver()): ItemViewModel {
        val item = ItemViewModel(services, saver, part, key)
        backgroundScope.launch { item.state.collect {} }
        runCurrent()
        return item
    }

    @Test
    fun quickKidTapsBecomeOneSave() = runTest(main) {
        val item = openItem("Reward:r1")
        item.chooseKid("hero_1")
        item.chooseKid("hero_1")
        item.chooseKid("hero_2")
        runCurrent()
        assertEquals(listOf("Otis"), item.state.value.row?.kidNames)
        advanceTimeBy(ChangeSaver.PAUSE_MS + 1)
        assertEquals(listOf("r1 for [hero_2]"), services.saves)
    }

    @Test
    fun everyKidIsSavedAsNoOneInParticular() = runTest(main) {
        val item = openItem("Reward:r2")
        item.chooseKid("hero_2")
        item.reset()
        runCurrent()
        assertEquals(listOf("r2 for []"), services.saves)
        assertNull(item.state.value.row?.kidNames)
        item.chooseAllKids()
        item.reset()
        runCurrent()
        assertEquals("nothing changed, so nothing is saved", 1, services.saves.size)
    }

    @Test
    fun aFailedAssignmentGoesBackAndSaysWhy() = runTest(main) {
        val saver = saver()
        val item = openItem("Reward:r2", saver = saver)
        services.failWith = Reason.NotAllowed
        item.chooseAllKids()
        runCurrent()
        assertNull(item.state.value.row?.kidNames)
        advanceTimeBy(ChangeSaver.PAUSE_MS + 1)
        assertEquals(listOf("Juniper"), item.state.value.row?.kidNames)
        assertEquals(mapOf(Field.Kids to Problem(Reason.NotAllowed, null)), open(saver).row("r2").problems)
    }

    @Test
    fun differentChangesToOneItemAllArriveInOrder() = runTest(main) {
        val saver = saver()
        val model = open(saver)
        val item = openItem("Reward:r1", saver = saver)
        val first = CompletableDeferred<Unit>()
        services.gate = first
        model.step(model.row(), up = true)
        model.saveNow()
        runCurrent()
        services.gate = null
        item.chooseKid("hero_1")
        item.reset()
        model.step(model.row(), up = true)
        model.saveNow()
        runCurrent()
        assertEquals(emptyList<String>(), services.saves)
        first.complete(Unit)
        runCurrent()
        assertEquals(listOf("r1 55", "r1 for [hero_1]", "r1 60"), services.saves)
        assertEquals(60, model.row().price)
        assertEquals(setOf("hero_1"), model.row().heroIds)
    }

    @Test
    fun anAssignmentIsNotReplacedByAnUpdateFromAnotherDevice() = runTest(main) {
        val item = openItem("Reward:r1")
        item.chooseKid("hero_1")
        services.list.value = services.list.value.map { it.copy(heroIds = setOf("hero_2")) }
        runCurrent()
        assertEquals(setOf("hero_1"), item.state.value.row?.heroIds)
        advanceTimeBy(ChangeSaver.PAUSE_MS + 1)
        assertEquals(listOf("r1 for [hero_1]"), services.saves)
    }

    @Test
    fun aBonusIsCheckedAndSavedAsOne() = runTest(main) {
        val item = openItem("Gear:g1", Part.Shop)
        assertEquals("15", item.state.value.bonusText)
        for (wrong in listOf("", "-1", "201", "1.5")) {
            item.typeBonus(wrong)
            runCurrent()
            assertTrue(wrong, item.state.value.bonusIsWrong)
            assertFalse(wrong, item.saveTyped())
        }
        item.chooseBonus(GearBonusKind.Joy)
        item.typeBonus("0")
        assertTrue(item.saveTyped())
        item.reset()
        runCurrent()
        assertEquals(listOf("g1 Joy 0"), services.saves)
        assertEquals(GearBonus(GearBonusKind.Joy, 0), item.state.value.row?.bonus)
    }

    @Test
    fun aFailedBonusGoesBackAndSaysWhy() = runTest(main) {
        val item = openItem("Gear:g1", Part.Shop)
        services.failWith = Reason.Offline
        item.typeBonus("90")
        runCurrent()
        assertTrue(item.saveTyped())
        advanceTimeBy(ChangeSaver.PAUSE_MS + 1)
        assertEquals("15", item.state.value.bonusText)
        assertEquals(Reason.Offline, item.state.value.row?.problems?.get(Field.Bonus)?.reason)
    }

    @Test
    fun offersTheWebsitesKindsOfBonusAndKeepsAnOldOne() {
        val pet = listOf(GearBonusKind.Coins, GearBonusKind.Xp, GearBonusKind.Damage)
        assertEquals(pet, bonusChoices("Capes", GearBonusKind.Coins))
        assertEquals(pet + GearBonusKind.Defense, bonusChoices("Armor", GearBonusKind.Defense))
        assertEquals(listOf(GearBonusKind.Damage, GearBonusKind.Speed), bonusChoices("Weapons", GearBonusKind.Speed))
        assertEquals(listOf(GearBonusKind.Speed), bonusChoices("Avatar Gear", GearBonusKind.Speed))
    }

    @Test
    fun onlyGearHasABonus() = runTest(main) {
        assertNull(openItem("Theme:t1", Part.Shop).state.value.row?.bonus)
        assertNull(openItem("Reward:r1").state.value.row?.bonus)
        // The web has gear with a kind of bonus this app can't change, so it isn't offered.
        (services.rewards.shopItems as MutableStateFlow).value = listOf(ShopItem("g2", ShopItemKind.Gear, "Frost brush", 15, "Shields"))
        assertNull(openItem("Gear:g2", Part.Shop).state.value.row?.bonus)
    }

    private fun RewardsViewModel.ready(part: Part) = state.value.of(part) as PartState.Ready
    private fun PartState.Ready.titles() = rows.map { it.item.title }

    @Test
    fun rewardsCanBeFilteredByKid() = runTest(main) {
        val model = open()
        assertEquals(listOf(null, "Juniper", "Otis"), model.ready(Part.Real).pills.map { it.name })
        model.choose(Part.Real, "hero_1")
        runCurrent()
        assertEquals(listOf("Movie night", "Trip to the park"), model.ready(Part.Real).titles())
        model.choose(Part.Real, "hero_2")
        runCurrent()
        assertEquals(listOf("Movie night"), model.ready(Part.Real).titles())
        assertEquals(2, model.ready(Part.Real).anywhere)
        model.choose(Part.Real, "someone who left")
        runCurrent()
        assertNull(model.ready(Part.Real).chosen)
        assertEquals(2, model.ready(Part.Real).rows.size)
    }

    private val shopRows = listOf(
        ShopItem("1", ShopItemKind.Gear, "Star cape", 40, "Capes", GearBonus()),
        ShopItem("2", ShopItemKind.Gear, "Berry", 5, "Snacks"),
        ShopItem("3", ShopItemKind.Gear, "Star sword", 90, "Weapons"),
        ShopItem("4", ShopItemKind.Gear, "Old hat", 9),
        ShopItem("5", ShopItemKind.Theme, "Ocean", 60),
        ShopItem("6", ShopItemKind.Pet, "Star fox", 60),
    ).map { PriceRow(Priced.Shop(it), it.costCoins) }

    @Test
    fun shopCategoriesFollowTheWebsOrderAndAreCounted() {
        val state = shopState(shopRows + shopRows[1], "", null)
        assertEquals(
            listOf(null to 7, "Weapons" to 1, "Snacks" to 2, "Capes" to 1, "Gear" to 1, PETS to 1, THEMES to 1),
            state.pills.map { it.id to it.count },
        )
    }

    @Test
    fun searchLooksWhereTheWebLooks() {
        fun find(query: String, category: String? = null) = shopState(shopRows, query, category).titles()
        assertEquals(listOf("Star cape", "Star sword", "Star fox"), find(" STAR "))
        assertEquals(listOf("Berry"), find("snack"))
        assertEquals(listOf("Ocean"), find("profile theme"))
        assertEquals(listOf("Star sword"), find("star", "Weapons"))
        assertEquals(6, find("  ").size)

        val nothing = shopState(shopRows, "berry", "Weapons")
        assertEquals(emptyList<String>(), nothing.titles())
        assertEquals(1, nothing.anywhere)
        assertEquals(6, shopState(shopRows, "", "Gone").rows.size)
    }
}

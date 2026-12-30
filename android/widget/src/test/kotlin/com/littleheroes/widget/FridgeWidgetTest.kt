package com.littleheroes.widget

import android.content.Context
import androidx.compose.ui.unit.DpSize
import androidx.glance.appwidget.testing.unit.GlanceAppWidgetUnitTest
import androidx.glance.appwidget.testing.unit.runGlanceAppWidgetUnitTest
import androidx.glance.testing.unit.hasContentDescription
import androidx.glance.testing.unit.hasText
import com.littleheroes.core.contract.MealType
import com.littleheroes.core.data.Account
import com.littleheroes.core.data.Fridge
import com.littleheroes.core.testing.FakeHeroServices
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.time.Instant
import kotlin.time.Duration.Companion.seconds

private val CHORES = listOf(
    ChoreNews("Brush teeth", ChoreState.Done), ChoreNews("Make the bed", ChoreState.Done), ChoreNews("Feed the cat", ChoreState.Done),
    ChoreNews("Water the plants", ChoreState.Waiting), ChoreNews("Read a story", ChoreState.ToDo), ChoreNews("Set the table", ChoreState.ToDo),
    ChoreNews("Tidy the toys", ChoreState.ToDo), ChoreNews("Pack the school bag", ChoreState.ToDo),
)

/** December 25, 2026 is a Friday. */
private val PLANS = PlansNews(
    "2026-12-25",
    listOf(EventNews("Library day", "2026-12-26", null, isForEveryone = false), EventNews("Movie night", "2026-12-28", "6:30 PM", isForEveryone = true)),
    listOf(
        MealNews("Pancakes", "2026-12-25", MealType.Breakfast, isAtSchool = false), MealNews("Tacos", "2026-12-25", MealType.Dinner, isAtSchool = false),
        MealNews("Noodle soup", "2026-12-26", MealType.Dinner, isAtSchool = false),
    ),
    WeatherNews(41, 44, "Sunny", "☀️"), "Game night", "One game together, all phones away.",
)

internal val FRIDGE = WidgetNews("f", fridge = FridgeNews("hero_1", JUNIPER, CHORES, PLANS), isLive = true)

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class FridgeWidgetTest {
    private val context: Context = RuntimeEnvironment.getApplication()
    private val services = FakeHeroServices()
    private val account = services.account.account as MutableStateFlow<Account>
    private val saved = context.getSharedPreferences("fridge_test", Context.MODE_PRIVATE)
    private val store = WidgetStore(saved)
    private var hasFridge = true
    private val fridge get() = store.news.value.fridge

    private fun widget(size: DpSize = FridgeWidget.LARGE, news: WidgetNews = FRIDGE, now: Instant = NOW, check: GlanceAppWidgetUnitTest.() -> Unit) = runGlanceAppWidgetUnitTest(PATIENCE) {
        setContext(context)
        setAppWidgetSize(size)
        provideComposable { FridgeContent(news, null, now) }
        check()
    }

    private fun GlanceAppWidgetUnitTest.shows(vararg texts: String) = texts.forEach { onAllNodes(hasText(it))[0].assertExists() }
    private fun GlanceAppWidgetUnitTest.hides(vararg texts: String) = texts.forEach { onNode(hasText(it)).assertDoesNotExist() }

    private fun TestScope.follow(): NewsKeeper {
        val keeper = NewsKeeper(services, store, { false }, { hasFridge }, { services.now })
        backgroundScope.launch { keeper.follow() }
        runCurrent()
        return keeper
    }

    @Test
    fun `everything on the large one`() = widget {
        shows("Friday, December 25", "41°, sunny", "Juniper", "3 of 8 done", "Water the plants", "Pack the school bag")
        shows("Next up", "Library day", "Tomorrow, Juniper", "Movie night", "Monday, 6:30 PM, everyone")
        shows("Meals", "Tacos", "Dinner today", "Noodle soup", "Dinner tomorrow", "Family challenge", "Game night")
        hides("Pancakes", "Updated")
        onNode(hasContentDescription("Water the plants, waiting for a parent")).assertExists()
        onNode(hasContentDescription("Brush teeth, done")).assertExists()
    }

    @Test
    fun `the smaller ones leave parts out`() {
        widget(FridgeWidget.MEDIUM) { shows("Fri, Dec 25", "41°, sunny", "Brush teeth", "Read a story"); hides("Next up", "Tacos") }
        widget(FridgeWidget.SMALL) { shows("Juniper", "3 of 8 done", "Read a story"); hides("Brush teeth", "Water the plants", "sunny", "Next up") }
    }

    @Test
    fun `what can't be reached stays away`() =
        widget(news = FRIDGE.copy(fridge = FRIDGE.fridge!!.copy(plans = PLANS.copy(events = null, weather = null)))) { shows("Meals", "Tacos", "Game night"); hides("Next up", "sunny") }

    @Test
    fun `old plans don't show as today's`() {
        val old = PLANS.copy(day = "2026-12-24", events = listOf(EventNews("Old party", "2026-12-24", null, true)), meals = listOf(MealNews("Old soup", "2026-12-24", MealType.Dinner, false)))
        widget(news = FRIDGE.copy(fridge = FRIDGE.fridge!!.copy(plans = old))) { hides("sunny", "Old party", "Old soup", "Next up", "Meals") }
        widget(now = Instant.parse("2026-12-26T12:00:00Z")) { shows("Good morning, Juniper!"); hides("3 of 8 done", "Tacos") }
    }

    @Test
    fun `all done, all waiting, and nothing to do`() {
        fun with(vararg states: ChoreState) = FRIDGE.copy(fridge = FRIDGE.fridge!!.copy(chores = states.map { ChoreNews("Chore", it) }))
        widget(FridgeWidget.SMALL, with(ChoreState.Done)) { shows("1 of 1 done", "All quests done!") }
        widget(FridgeWidget.SMALL, with(ChoreState.Done, ChoreState.Waiting)) { shows("1 of 2 done", "The rest waits for a parent.") }
        widget(news = with()) { shows("No quests today"); hides("0 of 0") }
    }

    @Test
    fun `signed out, or on a parent's device, it shows nothing of the family`() {
        widget(news = WidgetNews()) { shows("Open Little Heroes") }
        widget(news = FRIDGE.copy(isParentDevice = true)) { shows("Open Little Heroes"); hides("Juniper") }
    }

    @Test
    fun `without a connection it says when it was updated`() = widget(news = FRIDGE.copy(isLive = false)) { shows("3 of 8 done", "Updated at") }

    @Test
    @Config(fontScale = 1.5f)
    fun `large text has the chores below each other`() = widget { shows("3 of 8 done", "Brush teeth", "Pack the school bag") }

    @Test
    fun `it follows whoever plays on this tablet`() = runTest {
        follow()
        assertEquals("hero_1", fridge!!.kidId)
        assertEquals(
            listOf("Brush teeth Done", "Water the plants Waiting", "Make the bed ToDo", "Read a story ToDo", "Set the table ToDo"),
            fridge!!.chores.map { "${it.title} ${it.state}" },
        )
        services.kid.players.choose("hero_2")
        runCurrent()
        assertEquals("Otis", fridge!!.kid.name)
        assertFalse("Juniper" in saved.all.toString())
        services.kid.players.chooseAgain()
        runCurrent()
        assertEquals("Otis", fridge!!.kid.name) // Only once it stays so.
        advanceTimeBy(2.seconds)
        assertNull(fridge)
    }

    @Test
    fun `the calendar and the meals come along, and only the worker asks for new ones`() = runTest {
        val first: Fridge = services.fridge.fridge!!
        services.fridge.fridge = first.copy(events = null, weather = null)
        val keeper = follow()
        assertNull(fridge!!.plans!!.events)
        assertEquals(listOf("Pizza true", "Tacos false"), fridge!!.plans!!.meals!!.map { "${it.title} ${it.isAtSchool}" })
        services.fridge.fridge = first
        keeper.askForPlans()
        assertEquals(listOf("Swim lesson", "Family game night"), fridge!!.plans!!.events!!.map { it.title })
        assertEquals("Partly cloudy", fridge!!.plans!!.weather!!.label)
    }

    @Test
    fun `a parent's device and a Home screen without the fridge keep nothing`() = runTest {
        hasFridge = false
        follow()
        assertNull(fridge)
        hasFridge = true
        store.change { it.copy(isParentDevice = true) }
        runCurrent()
        assertNull(fridge)
        store.change { it.copy(isParentDevice = false) }
        runCurrent()
        assertEquals("hero_1", fridge!!.kidId)
    }

    @Test
    fun `signing out deletes it, also from the file`() = runTest {
        follow()
        assertTrue("Tacos" in saved.all.toString())
        account.value = Account.SignedOut
        runCurrent()
        assertEquals(WidgetNews(), store.news.value)
        val left = saved.all.toString()
        assertFalse(left, listOf("Juniper", "hero_", "Tacos", "Swim").any { it in left })
    }

    @Test
    fun `meals of the day go once they are over`() {
        fun at(hour: Int) = PLANS.nextMeals("2026-12-25", hour).map { it.title }
        assertEquals(listOf("Pancakes", "Tacos", "Noodle soup"), at(7))
        assertEquals(listOf("Tacos", "Noodle soup"), at(12))
        assertEquals(listOf("Noodle soup"), at(21))
    }
}

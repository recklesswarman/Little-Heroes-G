package com.littleheroes.core.data

import com.littleheroes.core.contract.MealType
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.IOException
import java.time.LocalDate
import kotlin.time.Duration.Companion.hours
import kotlin.time.Duration.Companion.minutes

/** [START] is a Friday, 1 PM where the family lives. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class HouseholdFridgeTest {
    private val friday = LocalDate.parse("2026-12-25")
    private val asked = mutableListOf<Fields>()
    private val tokens = mutableListOf<String?>()
    private val menusAsked = mutableListOf<String>()
    private var hasMenu = true
    private var answer: suspend () -> ServerAnswer = { ServerAnswer(200, plan.encodeToByteArray()) }

    private fun event(title: String, kids: String, day: String = "2026-12-26", more: String = "") =
        """{"uid":"u","title":"$title","day":"$day","time":"4:30 PM","allDay":false,"emoji":"🏊","heroIds":[$kids]$more}"""

    private val plan = """{"configured":true,"today":"2026-12-25","events":[
        ${event("Juniper swim lesson", "\"hero_1\"")},
        ${event("Otis dentist", "\"hero_2\"")},
        ${event("Family game night", "\"hero_1\",\"hero_2\"")},
        ${event("Doctor's appointment", "")},
        ${event("Tax appointment", "", more = ""","isFamily":false""")},
        ${event("Dinner at Grandma's", "", more = ""","isFamily":true""")},
        ${event("Otis recital", "\"hero_2\"", more = ""","isFamily":true""")},
        ${event("No school: Winter recess", "", "2026-12-28", ""","school":true""")},
        ${event("No school: Pre-K and K", "\"hero_2\"", "2026-12-29", ""","school":true""")},
        {"title":"No kids listed","day":"2026-12-26"},{"title":"Odd","day":"soon","heroIds":["hero_1"]}],
        "prepTasks":[],"weather":{"current":{"temp":38,"label":"Cloudy"},"days":[
        {"date":"2026-12-24","label":"Rain","emoji":"🌧️","high":50,"low":40,"rainChance":90},
        {"date":"2026-12-25","label":"Cloudy","emoji":"☁️","high":41,"low":29,"rainChance":10},
        {"date":"2026-12-26","label":"Snow","emoji":"❄️","high":null,"low":22,"rainChance":70}]}}"""

    private val menu = """{"physicalLocation":{"name":"Maple"},"menuSchedules":[{"dateInformation":{"dateFull":"2026-12-25T00:00:00"},"menuBlocks":[{"blockName":"Lunch",
        "cafeteriaLineList":{"data":[{"foodItemList":{"data":[{"item_Name":"Pizza","item_Type":"ENTREES"}]}}]}}]}]}"""

    private fun meal(id: String, title: String, vararg kids: String, type: String = "dinner", replacesSchool: Boolean = false) =
        id to mapOf("id" to id, "date" to "2026-12-25", "mealType" to type, "title" to title, "heroIds" to kids.toList(), "replacesSchool" to replacesSchool)

    private fun TestScope.home(vararg meals: Pair<String, Any?>, online: MutableStateFlow<Boolean> = MutableStateFlow(true)) = Setup(
        this,
        documents = FakeDocuments().apply {
            put(HOME, "stateSnapshot" to mapOf("mealPlan" to mapOf("entries" to mapOf(*meals), "settings" to mapOf("schoolSlug" to "Maple"))))
            put("$HOME/heroes/hero_1", "id" to "hero_1", "name" to "Juniper", "gameDifficulty" to "easy", "age" to 5L)
            put("$HOME/heroes/hero_2", "id" to "hero_2", "name" to "Otis", "gameDifficulty" to "hard")
            put("$HOME/heroes/mom", "id" to "mom", "name" to "Mom", "role" to "parent")
            put("$HOME/wallets/hero_1", "heroId" to "hero_1")
            put("$HOME/wallets/hero_2", "heroId" to "hero_2")
        },
        web = { address ->
            menusAsked += address
            if (hasMenu) WebAnswer(200, menu) else throw IOException("offline")
        },
        homeServer = { path, headers, json ->
            assertEquals("/api/calendar/plan", path)
            asked += parseJsonObject(json!!)!!
            tokens += headers["Authorization"]
            answer()
        },
        online = online,
    )

    @Test
    fun `a kid sees only their own events and everyone's`() = runTest {
        val setup = home()
        val fridge = setup.services.fridge.look("hero_1")!!
        assertEquals(friday, fridge.day)
        assertEquals(
            listOf("Juniper swim lesson" to false, "Family game night" to true, "Dinner at Grandma's" to true, "No school: Winter recess" to true),
            fridge.events!!.map { it.title to it.isForEveryone },
        )
        assertEquals("4:30 PM", fridge.events.first().time)
        assertEquals(START, fridge.updatedAt)
        val kept = setup.fridge.saved.toString()
        for (secret in listOf("Otis", "dentist", "Doctor", "Tax", "Pre-K", "hero_2")) assertFalse("$secret isn't kept", secret in kept)
    }

    @Test
    fun `the server is told who the kids are, with this device's sign-in`() = runTest {
        home().services.fridge.look("hero_1")
        val body = asked.single()
        assertEquals("TESTFAM", body["householdCode"])
        assertEquals(
            listOf(
                mapOf("id" to "hero_1", "name" to "Juniper", "gameDifficulty" to "easy", "age" to 5L, "schoolGroup" to ""),
                mapOf("id" to "hero_2", "name" to "Otis", "gameDifficulty" to "hard", "age" to null, "schoolGroup" to ""),
            ),
            body["heroes"],
        )
        assertEquals("Bearer token of uid_parent", tokens.single())
    }

    @Test
    fun `the weather is today's, and gets old`() = runTest {
        val fridge = home().services.fridge
        val weather = fridge.look("hero_1")!!.weather!!
        assertEquals(38, weather.now)
        assertEquals(FridgeForecast("Cloudy", "☁️", 41, 29, 10), weather.today)
        assertEquals(FridgeForecast("Snow", "❄️", null, 22, 70), weather.tomorrow)

        answer = { throw IOException("offline") }
        advanceTimeBy(5.hours)
        assertNull(fridge.look("hero_1")!!.weather!!.now)
        // The next morning.
        advanceTimeBy(13.hours)
        val next = fridge.look("hero_1")!!
        assertEquals("Snow", next.weather!!.today.label)
        assertNull(next.weather.tomorrow)
        advanceTimeBy(7.hours)
        assertNull("a day old", fridge.look("hero_1")!!.weather)
        advanceTimeBy(24.hours)
        assertEquals(listOf("No school: Winter recess"), fridge.look("hero_1")!!.events!!.map { it.title })
    }

    @Test
    fun `it asks once an hour, also when nothing comes back`() = runTest {
        val fridge = home().services.fridge
        answer = { ServerAnswer(502, ByteArray(0)) }
        assertNull(fridge.look("hero_1")!!.events)
        advanceTimeBy(59.minutes)
        fridge.look("hero_1")
        assertEquals(1, asked.size)
        advanceTimeBy(1.minutes)
        answer = { ServerAnswer(200, plan.encodeToByteArray()) }
        assertNull(fridge.look("hero_1", mayAsk = false)!!.events)
        assertEquals(1, asked.size)
        assertNotNull(fridge.look("hero_1")!!.events)
        assertEquals(2, asked.size)
    }

    @Test
    fun `two widgets for one kid ask once`() = runTest {
        val fridge = home().services.fridge
        answer = { delay(5_000); ServerAnswer(200, plan.encodeToByteArray()) }
        val both = List(2) { async { fridge.look("hero_1") } }
        assertEquals(both[0].await(), both[1].await())
        assertEquals(1, asked.size)
    }

    @Test
    fun `without a connection it shows the copy and doesn't use up the hour`() = runTest {
        val online = MutableStateFlow(false)
        val fridge = home(meal("a", "Soup"), online = online).services.fridge
        val before = fridge.look("hero_1")!!
        assertNull(before.events)
        assertNull(before.weather)
        assertNull(before.updatedAt)
        assertEquals("Soup", before.meals!!.single().meals.single().family.single().title)
        assertEquals(0, asked.size + menusAsked.size)
        online.value = true
        assertNotNull(fridge.look("hero_1")!!.events)
    }

    @Test
    fun `a home without a calendar has the other parts`() = runTest {
        answer = { ServerAnswer(200, """{"configured":false,"events":[],"prepTasks":[]}""".encodeToByteArray()) }
        val fridge = home().services.fridge.look("hero_1")!!
        assertNull(fridge.events)
        assertNull(fridge.weather)
        assertEquals(listOf("Pizza"), fridge.meals!!.single().meals.single().school!!.main)
        assertTrue(fridge.challenge.title.isNotEmpty() && fridge.challenge.description.isNotEmpty())
    }

    @Test
    fun `meals are this kid's and everyone's`() = runTest {
        val setup = home(
            meal("a", "Soup"), meal("b", "Otis's packed lunch", "hero_2", type = "lunch", replacesSchool = true), meal("c", "Waffles", "hero_1", type = "snack"),
        )
        val today = setup.services.fridge.look("hero_1")!!.meals!!.single()
        assertEquals(listOf(MealType.Lunch, MealType.Dinner, MealType.Snack), today.meals.map { it.type })
        assertEquals("another kid's packed lunch doesn't take the school's away", listOf("Pizza"), today.meals[0].school!!.main)
        assertTrue(today.meals[0].family.isEmpty())
        val his = setup.services.fridge.look("hero_2")!!.meals!!.single()
        assertNull(his.meals[0].school)
        assertEquals(listOf(MealType.Lunch, MealType.Dinner), his.meals.map { it.type })
    }

    @Test
    fun `the school's menu is kept for six hours, and longer when it can't be had`() = runTest {
        val setup = home()
        val fridge = setup.services.fridge
        fridge.look("hero_1")
        advanceTimeBy(5.hours)
        fridge.look("hero_1")
        assertEquals(1, menusAsked.size)
        hasMenu = false
        advanceTimeBy(1.hours)
        assertEquals(listOf("Pizza"), fridge.look("hero_1")!!.meals!!.single().meals.single().school!!.main)
        val tries = menusAsked.size
        assertTrue(tries > 1)
        fridge.look("hero_1")
        assertEquals(tries, menusAsked.size)
    }

    @Test
    fun `signing out deletes the copy, also when an answer comes later`() = runTest {
        val setup = home()
        val fridge = setup.services.fridge
        fridge.look("hero_1")
        assertNotNull(setup.fridge.saved)
        val late = CompletableDeferred<Unit>()
        answer = { late.await(); ServerAnswer(200, plan.encodeToByteArray()) }
        advanceTimeBy(2.hours)
        val waiting = async { fridge.look("hero_1") }
        runCurrent()
        assertEquals(2, asked.size)
        setup.services.account.signOut()
        runCurrent()
        assertNull(setup.fridge.saved)
        late.complete(Unit)
        assertNull(waiting.await())
        assertNull(setup.fridge.saved)
        assertNull(fridge.look("hero_1"))
    }

    @Test
    fun `another family's copy is never shown`() = runTest {
        val old = SavedFridge("uid_parent", "OTHERFAM", mapOf("hero_1" to SavedKidFridge(events = listOf(SavedEvent("2026-12-26", null, "Theirs", "📅", true, false)))))
        val store = MemoryFridge(old)
        val setup = Setup(this, fridge = store)
        assertNull(setup.fridge.saved)
    }

    @Test
    fun `a kid who was removed, or a device that was, loses the copy`() = runTest {
        val setup = home()
        val fridge = setup.services.fridge
        fridge.look("hero_1")
        fridge.look("hero_2")
        setup.documents.put("$HOME/wallets/hero_2", "heroId" to "hero_2", "archived" to true)
        assertNull(fridge.look("hero_2"))
        assertEquals(setOf("hero_1"), setup.fridge.saved!!.kids.keys)
        assertNull(fridge.look("nobody"))

        answer = { ServerAnswer(403, """{"error":"Not a member of this household"}""".encodeToByteArray()) }
        advanceTimeBy(1.hours)
        val refused = fridge.look("hero_1")!!
        assertNull(refused.events)
        assertNull(refused.weather)
    }

    @Test
    fun `the file comes back as it was saved`() {
        val file = kotlin.io.path.createTempDirectory().resolve("fridge.json").toFile()
        val saved = SavedFridge("u", "TESTFAM", mapOf("hero_1" to SavedKidFridge(5, 6, listOf(SavedEvent("2026-12-26", null, "Zoo", "📅", true, false)))))
        FridgeFile(file).save(saved)
        assertEquals(saved, FridgeFile(file).load())
        FridgeFile(file).save(null)
        assertNull(FridgeFile(file).load())
        file.writeText("{")
        assertNull(FridgeFile(file).load())
    }
}

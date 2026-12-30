package com.littleheroes.core.data

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The app with a family that the website saved. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class WebHouseholdTest {
    private fun TestScope.family() = Setup(this, FakeDocuments().apply {
        put(HOME, *WebHousehold.document.toList().toTypedArray())
        put("$HOME/heroes/hero_1", "id" to "hero_1", "name" to "Juniper", "activePetId" to "pet_comet")
        put("$HOME/wallets/hero_1", "TOKENS" to 100L)
        for ((kind, id) in listOf("treat" to "made_soup", "digital_gear" to "made_ball", "hq_furniture" to "made_bed", "digital_gear" to "made_saber")) {
            put("$HOME/catalog/$kind:$id", "kind" to kind, "itemId" to id, "costCoins" to 60L)
        }
        for ((kind, id) in listOf("pet" to "pet_comet", "digital_gear" to "made_ball")) {
            put("$HOME/inventory/hero_1__$id", "ownerId" to "hero_1", "itemId" to id, "kind" to kind, "qty" to 1L)
        }
    }, device = FakeDevice().apply { kidId = "hero_1" })

    @Test
    fun `everything a parent made is there`() = runTest {
        val setup = family()
        val pets = setup.services.kidPets.pets("hero_1").first()
        assertEquals("Comet", pets.buddy.name)
        assertTrue(pets.snacks.any { it.name == "Star Soup" && it.costCoins == 60L })
        assertTrue(pets.toys.any { it.name == "Moon Ball" })
        assertEquals("Comet", setup.services.kidShop.shop("hero_1").first().petName)
        assertTrue(setup.services.kidHq.hq("hero_1").first().furniture.any { it.name == "Moon Bed" && it.costCoins == 60L })
        assertTrue(setup.services.kid.brushing.setup.first().villains.any { it.name == "Crumb Goblin" })
        assertEquals(listOf("Comet"), setup.services.storyControls.family.first().homemadePets.map { it.name })
        assertEquals("Comet", setup.services.kid.storybook.reader.first().petName)
    }

    @Test
    fun `flossing is saved where the website looks`() = runTest {
        val setup = family()
        val today = webDate(START)
        fun reminders() = setup.documents.saved.value.getValue(HOME)[SNAPSHOT].asFields()!!["hygieneReminders"].asFields()!!["hero_1"].asFields()!!
        val before = reminders()
        assertFalse(setup.services.kid.brushing.setup.first().hasRinsed)
        setup.services.kid.brushing.flossed()
        setup.services.kid.brushing.rinsed()
        runCurrent()
        assertEquals(before + mapOf("flossAckDate" to today, "mouthwashAckDate" to today), reminders())
        assertTrue("hygieneReminders" !in setup.documents.saved.value.getValue(HOME))
        assertTrue(setup.services.kid.brushing.setup.first().hasRinsed)
    }

    @Test
    fun `the top wins unless its list is empty`() = runTest {
        val setup = Setup(this)
        setup.documents.put(
            HOME, "parentSettings" to mapOf("a" to 1L), "deletedCustomItemIds" to emptyList<Any>(), "taskForest" to null,
            SNAPSHOT to mapOf("parentSettings" to mapOf("a" to 2L), "deletedCustomItemIds" to listOf("x"), "taskForest" to listOf("y"), "customPets" to listOf("z")),
        )
        assertEquals(
            mapOf("parentSettings" to mapOf("a" to 1L), "deletedCustomItemIds" to listOf("x"), "taskForest" to listOf("y"), "customPets" to listOf("z"), "mealPlan" to null),
            setup.documents.watchHousehold(HOME, "parentSettings", "deletedCustomItemIds", "taskForest", "customPets", "mealPlan").first().value,
        )
    }

    @Test
    fun `a field in a wrong place is refused`() {
        for (read in listOf(arrayOf("customPets"), arrayOf("$SNAPSHOT.digitalGear"), arrayOf("nothing", "$SNAPSHOT.nothing"), emptyArray())) {
            assertThrows(IllegalStateException::class.java) { WebHousehold.checkRead(HOME, read) }
        }
        WebHousehold.checkRead(HOME, arrayOf("customPets", "$SNAPSHOT.customPets", "$SNAPSHOT.mealPlan.entries"))
        assertThrows(IllegalStateException::class.java) { WebHousehold.checkWrite(HOME, setOf("hygieneReminders.hero_1.flossAckDate")) }
        WebHousehold.checkWrite(HOME, setOf("$SNAPSHOT.hygieneReminders.hero_1.flossAckDate"))
        WebHousehold.checkWrite("$HOME/heroes/hero_1", setOf("anything"))
    }
}

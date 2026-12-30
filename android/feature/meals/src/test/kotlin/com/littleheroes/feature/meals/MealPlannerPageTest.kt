package com.littleheroes.feature.meals

import com.littleheroes.core.testing.assertFits
import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.text.TextLayoutResult
import com.littleheroes.core.contract.Meal
import com.littleheroes.core.contract.MealType
import com.littleheroes.core.data.Reason
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

private const val PHONE = "w360dp-h792dp-port-xhdpi"
private const val TABLET = "w1280dp-h800dp-land-mdpi"

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = PHONE)
class MealPlannerPageTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val family = FakeHeroServices()
    private val meals get() = family.meals
    private var closed = 0

    private fun open() {
        compose.setContent {
            LittleHeroesTheme { Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) { MealPlannerPage(family, { closed++ }, today = { meals.monday }) } }
        }
        compose.waitForIdle()
    }

    private fun press(text: String) {
        compose.onNode(hasText(text) and hasClickAction()).performClick()
        compose.waitForIdle()
    }

    private fun tap(name: String) {
        compose.onNodeWithContentDescription(name).performScrollTo().performClick()
        compose.waitForIdle()
    }

    private fun reads(text: String) = compose.onNodeWithText(text, substring = true).performScrollTo().assertIsDisplayed()
    private fun gone(text: String) = compose.onNodeWithText(text, substring = true).assertDoesNotExist()
    private fun type(field: String, text: String) {
        compose.onNode(hasSetTextAction() and hasContentDescription(field)).performTextInput(text)
        compose.waitForIdle()
    }

    private fun savePicture(name: String) {
        compose.waitForIdle()
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
        compose.assertFits(name)
    }

    private fun everyPage(shape: String) {
        open()
        compose.onNodeWithText("Today, Monday").assertIsDisplayed()
        savePicture("week-$shape")
        tap("Add a meal on Thursday")
        savePicture("add-$shape")
        press("Cancel")
        compose.onNodeWithContentDescription("Meal settings").performScrollTo().performClick()
        reads("Maple Street School")
        savePicture("settings-$shape")
        // Back scrolls away with the page in large text.
        compose.onNode(hasText("Back") and hasClickAction()).performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(0, closed)
        press("Back")
        assertEquals(1, closed)
    }

    @Test
    fun everyPageOnAPhone() = everyPage("phone")

    @Test
    @Config(qualifiers = TABLET)
    fun everyPageOnATablet() = everyPage("tablet")

    private fun mealNamesKeepToOneLine(picture: String) {
        meals.plan.value = meals.plan.value.let { it.copy(meals = it.meals + Meal("m4", meals.monday, MealType.Breakfast, "Pancakes")) }
        open()
        savePicture(picture)
        for (name in listOf("Breakfast", "Dinner")) {
            val results = mutableListOf<TextLayoutResult>()
            compose.onAllNodesWithText(name).onFirst().performScrollTo().performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(results) }
            assertEquals(name, 1, results.single().lineCount)
        }
    }

    @Test
    @Config(qualifiers = "w320dp-h568dp-xhdpi", fontScale = 1.3f)
    fun largerText() = mealNamesKeepToOneLine("week-small-larger-text")

    @Test
    @Config(qualifiers = "w320dp-h568dp-xhdpi", fontScale = 2f)
    fun largestText() = mealNamesKeepToOneLine("week-small-largest-text")

    @Test
    fun showsTheSchoolsAndTheFamilysMeals() {
        open()
        reads("Turkey sandwich or Pizza")
        reads("Extra guacamole")
        reads("From Recipe vault")
        reads("Instead of school")
        reads("No school")
        reads("Nothing planned yet")
        gone("Cheeseburger")
        gone("Saturday")
        gone("Carrots")
    }

    @Test
    fun addsAMeal() {
        open()
        tap("Add a meal on Tuesday")
        compose.onNodeWithContentDescription("Tuesday").assertIsSelected()
        press("Add meal")
        reads("Type what the meal is first.")
        gone("Instead of school food")
        press("Lunch")
        compose.onNode(hasText("Instead of school food", substring = true) and hasClickAction()).performScrollTo().performClick()
        type("What's for this meal", " Soup ")
        type("Note", "With bread")
        press("Add meal")
        reads("Soup is added.")
        val soup = meals.plan.value.meals.last()
        assertEquals(listOf(meals.monday.plusDays(1), MealType.Lunch, "Soup", "With bread", true), listOf(soup.date, soup.type, soup.title, soup.notes, soup.replacesSchool))
        gone("Pasta with tomato")
    }

    @Test
    fun keepsWhatWasTypedWhenItCantBeSaved() {
        open()
        press("Add a meal")
        type("What's for this meal", "Soup")
        family.failWith = Reason.Offline
        press("Add meal")
        reads("Couldn't reach the server.")
        family.failWith = null
        press("Add meal")
        reads("Soup is added.")
        assertEquals(1, meals.plan.value.meals.count { it.title == "Soup" })
    }

    @Test
    fun asksBeforeItRemovesAMeal() {
        open()
        tap("Remove Tacos")
        press("Keep it")
        assertFalse("removeMeal m1" in family.calls)
        tap("Remove Tacos")
        press("Remove")
        assertTrue("removeMeal m1" in family.calls)
        reads("Tacos is removed.")
    }

    @Test
    fun turnsTheWeeks() {
        open()
        tap("Show the week after")
        reads("Next week")
        gone("Tacos")
        reads("Turkey sandwich")
        tap("Show the week after")
        reads("Week of")
        press("Back to this week")
        reads("Tacos")
        repeat(8) { tap("Show the week before") }
        compose.onNodeWithContentDescription("Show the week before").assertIsNotEnabled()
    }

    @Test
    fun triesTheSchoolMenuAgain() {
        meals.hasMenu = false
        open()
        reads("The school menu didn't load")
        reads("Tacos")
        meals.hasMenu = true
        press("Try again")
        gone("didn't load")
        reads("Turkey sandwich")
    }

    @Test
    fun changesTheSettings() {
        open()
        compose.onNodeWithContentDescription("Meal settings").performClick()
        val all = compose.onNode(hasText("Show every school item") and hasClickAction())
        all.assertIsOff().performClick().assertIsOn()
        press("Tomorrow's lunch at 6:30 PM")
        assertFalse(meals.plan.value.settings.tomorrowLunchAlert)
        type("Paste the school's MealViewer link", "not a school!")
        compose.onNodeWithText("Save school").performScrollTo().performClick()
        reads("That isn't a school link.")
        assertEquals("MapleStreet", meals.plan.value.settings.schoolSlug)
        family.failWith = Reason.NotAllowed
        all.performScrollTo().performClick()
        reads("This device isn't allowed")
        all.assertIsOn()
        family.failWith = null
        press("Back")
        compose.onAllNodesWithText("Veggies: Carrots", substring = true).onFirst().assertIsDisplayed()
    }

    @Test
    fun picksAnotherSchool() {
        open()
        compose.onNodeWithContentDescription("Meal settings").performClick()
        type("Paste the school's MealViewer link", "https://schools.mealviewer.com/school/OakSchool")
        compose.onNodeWithText("Save school").performScrollTo().performClick()
        reads("The school is saved.")
        assertEquals("OakSchool", meals.plan.value.settings.schoolSlug)
        press("Show the school menu")
        press("Back")
        gone("Turkey sandwich")
        reads("Tacos")
    }

    @Test
    @Config(qualifiers = PHONE, fontScale = 2f)
    fun everyPageOnAPhoneWithLargestText() = everyPage("phone-largest-text")

    @Test
    @Config(qualifiers = WIDE_PHONE)
    fun everyPageOnAWiderPhone() = everyPage("phone-wide")
}

private const val WIDE_PHONE = "w411dp-h914dp-xhdpi"

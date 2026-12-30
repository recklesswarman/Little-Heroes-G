package com.littleheroes.app

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.WindowManager
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.Account
import com.littleheroes.core.data.PlayLock
import com.littleheroes.core.data.Player
import com.littleheroes.core.testing.assertReachable
import kotlinx.coroutines.flow.update
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** The kids' side on a tablet that joined before. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = TABLET, application = KidDeviceApplication::class)
class KidAppTest {
    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    private val family get() = compose.activity.family

    @Test
    fun wideTabletShowsWhoPlaysAndWhatTheyHave() = assertHome("kid-home-wide")

    @Test
    @Config(qualifiers = TABLET_UPRIGHT)
    fun tallTabletShowsTheSame() = assertHome("kid-home-tall")

    @Test
    @Config(qualifiers = SMALL_PHONE, fontScale = 1.5f)
    fun largeTextOnASmallPhoneStillReachesTheParentsButton() {
        compose.onRoot().savePicture("kid-home-small-large-text")
        compose.assertReachable("kid-home-small-large-text")
        compose.onNodeWithContentDescription("Parents").assertIsDisplayed()
        tab("Arcade").assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = "w360dp-h792dp-port-mdpi")
    fun aPhoneCanTapBothRexAndParents() {
        compose.onNodeWithContentDescription("Parents").assertIsDisplayed().performClick()
        compose.onNodeWithText("This opens the parent side.").assertIsDisplayed()
        compose.onNodeWithText("Close").performClick()

        compose.onNodeWithContentDescription("Talk with Rex").assertIsDisplayed().performClick()
        compose.onNodeWithText("Talk with Rex").assertIsDisplayed().performClick()
        compose.onNodeWithText("What's left today?").assertIsDisplayed()
    }

    @Test
    @Config(sdk = [36], qualifiers = "w360dp-h792dp-port-mdpi")
    fun picturesOfRexOnAPhone() = picturesOfRex("phone")

    @Test
    @Config(sdk = [36], qualifiers = "w360dp-h792dp-port-mdpi", fontScale = 2f)
    fun picturesOfRexOnAPhoneWithTheLargestText() = picturesOfRex("phone-large-text")

    private fun picturesOfRex(name: String) {
        compose.waitForIdle()
        compose.onRoot().savePicture("rex-quests-$name")
        compose.assertReachable("rex-quests-$name")
        compose.onNodeWithContentDescription("Talk with Rex").performClick()
        saveScreenWithCard("rex-card-$name")
        compose.onNodeWithText("Talk with Rex").performClick()
        compose.onNodeWithText("What's left today?").assertExists()
        compose.onRoot().savePicture("rex-chat-$name")
        compose.assertReachable("rex-chat-$name")
    }

    /** The card is a window of its own, so it is drawn over the page where the screen would have it. */
    private fun saveScreenWithCard(name: String) {
        val roots = compose.onAllNodes(isRoot())
        val card = (roots[1].fetchSemanticsNode().root as ViewRootForTest).view
        val page = roots[0].captureToImage().asAndroidBitmap().copy(Bitmap.Config.ARGB_8888, true)
        compose.runOnUiThread {
            val at = card.rootView.layoutParams as WindowManager.LayoutParams
            val canvas = Canvas(page)
            canvas.translate(at.x.toFloat(), at.y.toFloat())
            card.rootView.draw(canvas)
        }
        val file = File("build/screenshots/$name.png")
        file.outputStream().use { page.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun assertHome(picture: String) {
        compose.onNodeWithText("Juniper").assertIsDisplayed()
        compose.onNodeWithText("40 minutes of play left", substring = true).assertIsDisplayed()
        compose.onNodeWithContentDescription("140 gold points").assertIsDisplayed()
        compose.onNodeWithContentDescription("85 coins").assertIsDisplayed()
        listOf("Quests", "Map", "Pets", "Shop", "Arcade").forEach { tab(it).assertIsDisplayed().assertHeightIsAtLeast(48.dp).assertWidthIsAtLeast(48.dp) }
        tab("Quests").assertIsSelected()
        compose.onRoot().savePicture(picture)
        compose.assertReachable(picture)
    }

    @Test
    fun tabsStartOverAndBackEndsOnTheDailyScreen() {
        tab("Map").performClick()
        compose.onRoot().savePicture("kid-area-not-ready")
        compose.assertReachable("kid-area-not-ready")
        tab("Shop").performClick()
        tab("Shop").assertIsSelected()
        compose.activityRule.scenario.recreate()
        tab("Shop").assertIsSelected()
        back()
        tab("Quests").assertIsSelected()
        compose.runOnUiThread { assertTrue(!compose.activity.onBackPressedDispatcher.hasEnabledCallbacks()) }
    }

    @Test
    fun closedGamesAndNoInternetAreSaidInWords() {
        family.kid.playTime.playTime.update { it.copy(lock = PlayLock.Bedtime) }
        family.kid.online.value = false
        compose.onNodeWithText("games are asleep", substring = true).assertIsDisplayed()
        compose.onNodeWithText("No internet right now", substring = true).assertIsDisplayed()
    }

    @Test
    fun kidsPickThemselvesWithoutAPin() {
        family.kid.players.player.value = Player.Nobody(listOf(family.kid.juniper, family.kid.otis))
        compose.onNodeWithText("Who is playing?").assertIsDisplayed()
        compose.onRoot().savePicture("kid-who-is-playing")
        compose.assertReachable("kid-who-is-playing")
        compose.onNodeWithText("Otis").performClick()
        compose.onAllNodesWithText("Who is playing?").assertCountEquals(0)
        assertEquals(listOf("choose hero_2"), family.calls)
    }

    private fun everyoneFits(picture: String) {
        val (first, second) = family.kid.juniper to family.kid.otis
        family.kid.players.player.value = Player.Nobody(listOf(first, second, first.copy(id = "hero_3", name = "Bartholomew"), second.copy(id = "hero_4", name = "Mo")))
        for (name in listOf("Juniper", "Otis", "Bartholomew", "Mo", "Parents")) compose.onNodeWithText(name).assertIsDisplayed()
        compose.onRoot().savePicture(picture)
        compose.assertReachable(picture)
    }

    @Test
    @Config(qualifiers = "w360dp-h792dp-port-mdpi")
    fun aPhoneShowsEveryKid() = everyoneFits("kid-who-is-playing-phone")

    @Test
    @Config(qualifiers = "w792dp-h360dp-land-mdpi")
    fun aPhoneOnItsSideShowsEveryKid() = everyoneFits("kid-who-is-playing-phone-side")

    @Test
    fun aHouseholdWithoutKidsSaysWhatToDo() {
        family.kid.players.player.value = Player.Nobody(emptyList())
        compose.onNodeWithText("No heroes here yet").assertIsDisplayed()
        compose.onNodeWithText("Parents").assertIsDisplayed()
    }

    @Test
    fun theParentsSideNeedsThePinEveryTimeAndEndsWhenItLocks() {
        compose.onNodeWithContentDescription("Parents").performClick()
        compose.onNodeWithText("This opens the parent side.").assertIsDisplayed()
        compose.onAllNodesWithText("Inbox").assertCountEquals(0)
        typePin()
        tab("Inbox").assertIsDisplayed()

        // Locked, by hand or after a while without a touch.
        compose.runOnUiThread { family.unlock.lock() }
        compose.onNodeWithText("Juniper").assertIsDisplayed()
        assertEquals(DeviceRole.Kid, DeviceRoleStore(compose.activity).role)

        compose.onNodeWithContentDescription("Parents").performClick()
        compose.onNodeWithText("This opens the parent side.").assertIsDisplayed()
        compose.onNodeWithText("Close").performClick()
        compose.onNodeWithText("Juniper").assertIsDisplayed()
    }

    @Test
    fun changeMyDetailsLeadsToThatKidsPageAndOnlyOnce() {
        compose.onNodeWithText("Juniper").performClick()
        compose.onNodeWithText("Change my details").performScrollTo().performClick()
        compose.onAllNodesWithText("Kids and household").assertCountEquals(0)
        typePin()
        tab("More").assertIsSelected()
        compose.onRoot().savePicture("kid-details-on-the-parents-side")
        compose.assertReachable("kid-details-on-the-parents-side")
        compose.onNodeWithText("Dragon Explorer", substring = true).assertExists()
        compose.onAllNodesWithText("Otis").assertCountEquals(0)
        back()
        compose.onNodeWithText("Otis").assertExists()
        back()
        compose.onNodeWithText("Family and habits").assertExists()
        compose.onNodeWithText("Kids and household").performScrollTo().performClick()
        compose.onNodeWithText("Otis").assertExists()
    }

    @Test
    fun turningTheTabletKeepsThePinQuestionAndTheVisit() {
        compose.onNodeWithContentDescription("Parents").performClick()
        compose.activityRule.scenario.recreate()
        typePin()
        tab("Inbox").assertIsDisplayed()
        compose.activityRule.scenario.recreate()
        tab("Inbox").assertIsDisplayed()
    }

    @Test
    fun aParentsOwnDeviceStaysOnTheParentsSideAndCanGoBack() {
        family.accountIs(Account.Ready("TESTFAM", "uid_parent", "parent@example.com", isParent = true))
        compose.onNodeWithContentDescription("Parents").performClick()
        typePin()
        tab("More").performClick()
        assertEquals(DeviceRole.Parent, DeviceRoleStore(compose.activity).role)
        compose.onNodeWithText("Open the kids' screens").performScrollTo().performClick()
        compose.onNodeWithText("Juniper").assertIsDisplayed()
        assertEquals(DeviceRole.Kid, DeviceRoleStore(compose.activity).role)
        assertNull(family.unlock.unlockedUntil.value)
    }

    @Test
    fun joiningNeedsOnlyTheHouseholdCode() {
        family.accountIs(Account.SignedOut)
        compose.onNodeWithText("Household code").performTextInput("testfam")
        compose.onNodeWithText("Join").performClick()
        compose.onNodeWithText("Juniper").assertIsDisplayed()
        assertEquals(listOf("joinAsKid TESTFAM"), family.calls)
    }

    private fun typePin() {
        "1234".forEach { compose.onNodeWithText(it.toString()).performClick() }
        compose.onNodeWithText("Unlock").performClick()
        compose.waitForIdle()
    }

    private fun tab(label: String) = compose.onNode(hasText(label) and isSelectable())

    private fun back() {
        compose.waitForIdle()
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
    }
}

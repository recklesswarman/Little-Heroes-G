package com.littleheroes.feature.inbox

import com.littleheroes.core.testing.FakeVoice
import com.littleheroes.core.testing.assertFits
import android.content.Context
import android.graphics.Bitmap
import android.net.ConnectivityManager
import android.view.accessibility.AccessibilityManager
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTouchHeightIsEqualTo
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import coil3.ImageLoader
import coil3.SingletonImageLoader
import coil3.annotation.DelicateCoilApi
import coil3.asImage
import coil3.decode.DataSource
import coil3.request.ErrorResult
import coil3.request.SuccessResult
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.HeroMessage
import com.littleheroes.core.data.KidMessage
import com.littleheroes.core.data.Reason
import com.littleheroes.core.design.LittleHeroesTheme
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowLooper
import java.io.File
import java.time.Duration
import java.time.Instant
import java.util.TimeZone
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = PHONE)
class InboxTabTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val family = TestFamily()
    private val device = FakeVoice()
    private val oldZone = TimeZone.getDefault()
    private var photoLoads = true

    @Before
    fun setUp() {
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"))
        fakePhotos()
    }

    @After
    fun tearDown() = TimeZone.setDefault(oldZone)

    @OptIn(DelicateCoilApi::class)
    private fun fakePhotos() = SingletonImageLoader.setUnsafe(
        ImageLoader.Builder(compose.activity).components {
            add { chain ->
                if (photoLoads) {
                    SuccessResult(playroom().asImage(), chain.request, DataSource.NETWORK)
                } else {
                    ErrorResult(null, chain.request, IllegalStateException("No photo"))
                }
            }
        }.build(),
    )

    private fun open() = compose.setContent {
        LittleHeroesTheme { Surface(Modifier.fillMaxSize()) { InboxTab(family, family.clock, tools = device.tools) } }
    }

    private fun label(text: String): SemanticsNodeInteraction = compose.onNodeWithContentDescription(text)
    private fun wait(millis: Int) {
        ShadowLooper.idleMainLooper(millis.toLong(), TimeUnit.MILLISECONDS)
        compose.waitForIdle()
    }

    @Test
    fun approvingCanBeUndoneAndIsSentAfterTheWait() {
        open()
        compose.onNodeWithText("3 requests waiting for you").assertIsDisplayed()
        label("Approve Tidy the playroom for Juniper").performClick()
        compose.onNodeWithText("Tidy the playroom").assertDoesNotExist()
        compose.onNodeWithText("Approved for Juniper").assertIsDisplayed()
        compose.onNodeWithText("Undo").assertHeightIsAtLeast(48.dp).performClick()
        compose.onNodeWithText("Tidy the playroom").assertIsDisplayed()
        wait(UNDO_MILLIS * 2)
        assertTrue(family.answers().isEmpty())

        label("Reject Tidy the playroom for Juniper").performClick()
        compose.onNodeWithText("Rejected. The coins and XP for it are taken back.").assertIsDisplayed()
        wait(UNDO_MILLIS + 100)
        assertEquals(listOf("reject req_1"), family.answers())
        compose.onNodeWithText("Undo").assertDoesNotExist()
    }

    @Test
    fun undoStaysLongerWhenTheScreenIsReadAloud() {
        shadowOf(compose.activity.getSystemService(AccessibilityManager::class.java)).setTouchExplorationEnabled(true)
        open()
        label("Approve Tidy the playroom for Juniper").performClick()
        wait(SPOKEN_UNDO_MILLIS - 100)
        compose.onNodeWithText("Undo").assertIsDisplayed()
        wait(200)
        assertEquals(listOf("approve req_1"), family.answers())
    }

    @Test
    fun leavingTheAppSendsTheDecisionOnceAndTurningThePhoneKeepsUndo() {
        open()
        label("Approve Tidy the playroom for Juniper").performClick()
        compose.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        assertEquals(listOf("approve req_1"), family.answers())
        compose.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        label("Reject Movie night for Otis").performClick()
        compose.onNodeWithText("Rejected. The points are free to use again.").assertIsDisplayed()
        compose.activityRule.scenario.recreate()
        open()
        assertEquals(listOf("approve req_1"), family.answers())
        compose.onNodeWithText("Undo").performClick()
        wait(UNDO_MILLIS * 2)
        assertEquals(listOf("approve req_1"), family.answers())
    }

    @Test
    fun openingAnotherPageSendsTheDecision() {
        open()
        label("Approve Make the bed for Otis").performClick()
        label("Messages with the kids").performClick()
        compose.waitForIdle()
        assertEquals(listOf("approve req_2"), family.answers())
    }

    @Test
    fun aFailureIsExplainedAndTheRequestComesBack() {
        family.fake.failWith = Reason.Offline
        open()
        label("Approve Tidy the playroom for Juniper").performClick()
        wait(UNDO_MILLIS + 100)
        compose.onNodeWithText("“Tidy the playroom” is back in the list. There is no connection, or it is too weak. Try again.").assertIsDisplayed()
        compose.onNodeWithText("Tidy the playroom").assertIsDisplayed()
        savePicture("inbox-failed")
        compose.onNodeWithText("OK").performClick()
        compose.onNodeWithText("OK").assertDoesNotExist()
    }

    @Test
    fun approveAllEmptiesTheList() {
        open()
        compose.onNodeWithText("Approve all 3").performClick()
        compose.onNodeWithText("Approved all 3").assertIsDisplayed()
        compose.onNodeWithText("All caught up").assertIsDisplayed()
        compose.onNodeWithText("Nothing waiting").assertIsDisplayed()
        savePicture("inbox-empty")
    }

    @Test
    fun loadingAndOfflineSaySo() {
        family.requestSource = emptyFlow()
        open()
        label("Loading requests").assertIsDisplayed()
        goOffline()
        compose.onNodeWithText("You're offline").assertIsDisplayed()
        compose.onNodeWithText("All caught up").assertDoesNotExist()
        savePicture("inbox-offline")
    }

    @Test
    fun offlineWithRequestsWarnsAboveTheList() {
        open()
        goOffline()
        compose.onNodeWithText("You're offline. This list may be out of date, and answers can't be sent yet.").assertIsDisplayed()
        compose.onNodeWithText("Tidy the playroom").assertIsDisplayed()
    }

    private fun goOffline() {
        val manager = compose.activity.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        shadowOf(manager).networkCallbacks.toList().forEach { it.onLost(manager.activeNetwork!!) }
        compose.waitForIdle()
    }

    @Test
    fun theRequestPageShowsEverythingAndApproves() {
        open()
        label("See the photo of Tidy the playroom from Juniper").performClick()
        compose.onNodeWithText("Juniper says it's done").assertExists()
        compose.onNodeWithText("Sent 5 minutes ago with a photo").assertExists()
        compose.onNodeWithText("Photo check: 94% sure it's done. Toys are on the shelf. You decide.").assertExists()
        compose.onNodeWithText("+15").assertExists()
        savePicture("request-phone")

        label("Photo of Tidy the playroom from Juniper").performClick()
        compose.onNodeWithText("Close").assertIsDisplayed()
        savePicture("request-full-screen", compose.onNode(isDialog()))
        compose.onNodeWithText("Close").performClick()

        compose.onNodeWithText("Approve +20").performClick()
        compose.onNodeWithText("Approved for Juniper").assertIsDisplayed()
        assertTrue(family.answers().isEmpty())
        wait(UNDO_MILLIS + 100)
        assertEquals(listOf("approve req_1"), family.answers())
    }

    @Test
    fun aPhotoThatFailsCanBeTriedAgainAndStillAllowsADecision() {
        photoLoads = false
        open()
        label("See the photo of Tidy the playroom from Juniper").performClick()
        compose.onNodeWithText("The photo didn't load. You can still decide.").assertIsDisplayed()
        savePicture("request-no-photo")
        photoLoads = true
        compose.onNodeWithText("Try again").performClick()
        label("Photo of Tidy the playroom from Juniper").assertHasClickAction()
        label("Reject Tidy the playroom for Juniper").performClick()
        compose.onNodeWithText("Rejected. The coins and XP for it are taken back.").assertIsDisplayed()
    }

    @Test
    fun aPhotoWithoutHttpsIsNeverLoaded() {
        family.requestList.value = family.requestList.value.map { it.copy(photo = it.photo?.copy(url = "http://example.com/a.jpg")) }
        open()
        label("See the photo of Tidy the playroom from Juniper").performClick()
        compose.onNodeWithText("The photo didn't load. You can still decide.").assertIsDisplayed()
        compose.onNodeWithText("Try again").assertDoesNotExist()
    }

    @Test
    fun aRequestSomeoneElseAnsweredSaysSoAndBackWorks() {
        open()
        label("See the photo of Tidy the playroom from Juniper").performClick()
        family.requestList.value = emptyList()
        compose.onNodeWithText("Already answered").assertIsDisplayed()
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.onNodeWithText("All caught up").assertIsDisplayed()
    }

    @Test
    fun aMessageIsSentAndBedtimeIsExplained() {
        family.alertAt = Instant.parse("2026-12-26T07:00:00Z")
        open()
        label("Messages with the kids").performClick()
        compose.onNodeWithText("Kids can tap the message to hear it. Between 9 PM and 7 AM it waits until morning.").assertExists()
        compose.onNodeWithText("Otis").performClick().assertIsSelected()
        compose.onNodeWithText("Dinner is ready").performClick()
        compose.onNodeWithText("Send to Otis").performClick()
        compose.onNodeWithText("Sent to Otis. It's bedtime, so the alert waits until 7 AM.").assertIsDisplayed()
        assertEquals(listOf("sendMessage hero_2 Dinner is ready"), family.calls)
        savePicture("message-sent")
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.onNodeWithText("Inbox").assertIsDisplayed()
    }

    @Test
    fun theMessageSurvivesARotation() {
        open()
        label("Messages with the kids").performClick()
        label("Your message").performTextInput("Shoes on, please")
        compose.onNodeWithText("Juniper").performClick()
        compose.activityRule.scenario.recreate()
        open()
        compose.onNodeWithText("Shoes on, please").assertIsDisplayed()
        compose.onNodeWithText("Send to Juniper").assertIsDisplayed()
    }

    @Test
    fun theCounterShowsNearTheLimit() {
        open()
        label("Messages with the kids").performClick()
        label("Your message").performTextInput("a".repeat(150))
        compose.onNodeWithText("50 characters left").assertDoesNotExist()
        label("Your message").performTextInput("a".repeat(49))
        compose.onNodeWithText("1 character left").assertExists()
    }

    private fun fromTheKids() {
        val now = family.fake.now
        family.fromKidsList.value = listOf(
            HeroMessage("k1", "hero_1", "Voice message", now.minusSeconds(120), voiceSeconds = 9, isNew = true),
            HeroMessage("k2", "hero_2", "Can we have pancakes?", now.minusSeconds(1500), isNew = true),
            HeroMessage("k3", "hero_2", "Voice message", now.minusSeconds(9000), voiceSeconds = 21, answerTo = "Come downstairs"),
            HeroMessage("k4", "hero_1", "I fed the dog", now.minusSeconds(90_000)),
        )
        val at = now.minusSeconds(7200)
        family.messageList.value = listOf(
            KidMessage("m4", "hero_1", "Voice message", false, at, "voice", at, voiceSeconds = 14),
            KidMessage("m5", "hero_2", "Come downstairs", false, at, "voice", at),
        )
    }

    private fun voicePictures(name: String) {
        fromTheKids()
        open()
        savePicture("voice-inbox-$name")
        label("Messages with the kids, 2 new").performClick()
        savePicture("voice-messages-$name")
        compose.onNodeWithText("Juniper answered out loud").performScrollTo()
        savePicture("voice-messages-end-$name")
        compose.onAllNodesWithText("Answer Otis").onFirst().performScrollTo().performClick()
        wait(12_050)
        assertTrue(device.isOn)
        compose.onNodeWithText("18 seconds left").assertExists()
        savePicture("voice-recording-$name")
        compose.onNodeWithText("Stop").performScrollTo().performClick()
        savePicture("voice-ready-$name")
        compose.onNodeWithText("Send to Otis").performClick()
        wait(100)
        assertEquals("sendVoice hero_2 40", family.calls.last())
    }

    @Test
    fun voiceOnAPhone() = voicePictures("phone")

    @Test
    @Config(qualifiers = "w360dp-h792dp-xhdpi", fontScale = 1.5f)
    fun voiceWithLargeText() = voicePictures("phone-large-text")

    @Test
    @Config(qualifiers = "w1280dp-h800dp-land-mdpi")
    fun voiceOnATablet() = voicePictures("tablet")

    @Test
    fun aMessageIsDeletedOnlyAfterAYes() {
        fromTheKids()
        open()
        label("Messages with the kids, 2 new").performClick()
        label("Delete the message from Juniper").performClick()
        compose.onNodeWithText("Keep it").performClick()
        assertTrue(family.calls.none { it.startsWith("delete") })
        label("Delete the message from Juniper").performClick()
        compose.onNodeWithText("Delete").performClick()
        wait(100)
        assertTrue("deleteMessages k1" in family.calls)
    }

    @Test
    fun phone() = checkAndSave("phone")

    @Test
    @Config(qualifiers = PHONE, fontScale = 1.5f)
    fun phoneWithLargeText() = checkAndSave("phone-large-text")

    @Test
    @Config(qualifiers = TABLET)
    fun tablet() = checkAndSave("tablet")

    @Test
    @Config(qualifiers = "w914dp-h411dp-land-xhdpi")
    fun phoneOnItsSide() = checkAndSave("phone-side")

    @Test
    @Config(qualifiers = "w320dp-h640dp-xhdpi", fontScale = 1.5f)
    fun smallPhoneWithLongNames() {
        (family.fake.family.kids as MutableStateFlow).value =
            listOf(Kid("hero_1", "Bartholomew Maximilian the Third"), Kid("hero_2", "Otis"), Kid("hero_3", "Wren"))
        family.requestList.value = family.requestList.value.map {
            it.copy(title = "${it.title} and put every single toy back in the right box", goldPoints = 12_500)
        }
        checkAndSave("small-long")
    }

    /** Every button can be reached and is large enough. Also saves pictures of each page. */
    private fun checkAndSave(name: String) {
        val at = family.fake.now.minusSeconds(7200)
        family.messageList.value += listOf(
            KidMessage("m2_1", "hero_1", "Come downstairs", true, at, "thumbs_up", at),
            KidMessage("m2_2", "hero_2", "Come downstairs", true, at),
            KidMessage("m3", "hero_1", "Time to brush", false, at.minus(Duration.ofDays(2))),
        )
        open()
        savePicture("inbox-$name")
        val list = compose.onAllNodes(hasScrollAction()).onFirst()
        list.performScrollToNode(hasText("Approve reward"))
        compose.onNodeWithText("Approve reward").assertIsDisplayed().assertHeightIsAtLeast(48.dp).assertWidthIsAtLeast(48.dp)
        savePicture("inbox-end-$name")
        list.performScrollToNode(hasText("Message"))

        compose.onNodeWithText("Message").performClick()
        savePicture("message-$name")
        compose.onNodeWithText("No answer yet from Otis").performScrollTo().assertIsDisplayed()
        savePicture("message-end-$name")
        compose.onNodeWithText("Back").performScrollTo().assertTouchHeightIsEqualTo(48.dp).performClick()

        list.performScrollToNode(hasText("See the photo"))
        compose.onAllNodesWithText("See the photo").onFirst().assertHeightIsAtLeast(48.dp).performClick()
        savePicture("request-$name")
        compose.onNode(hasText("Approve +", substring = true) and hasClickAction()).assertHeightIsAtLeast(48.dp)
    }

    /** Pictures for people to look at. They are not compared. */
    private fun savePicture(name: String, node: SemanticsNodeInteraction = compose.onRoot()) {
        compose.waitForIdle()
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { node.captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
        compose.assertFits(name)
    }

    /** A stand-in for a kid's photo, with an edge that shows whether it was cropped. */
    private fun playroom(): Bitmap {
        val bitmap = Bitmap.createBitmap(600, 800, Bitmap.Config.ARGB_8888)
        val canvas = android.graphics.Canvas(bitmap)
        val paint = android.graphics.Paint()
        fun box(color: Int, l: Float, t: Float, r: Float, b: Float) = canvas.drawRect(l, t, r, b, paint.apply { this.color = color })
        box(0xFFFFB4AB.toInt(), 0f, 0f, 600f, 800f)
        box(0xFFCCE5FF.toInt(), 20f, 20f, 580f, 780f)
        box(0xFFD9A866.toInt(), 20f, 560f, 580f, 780f)
        box(0xFF8A5A2B.toInt(), 120f, 260f, 480f, 600f)
        box(0xFF54E98A.toInt(), 160f, 300f, 260f, 400f)
        box(0xFFFFB961.toInt(), 300f, 440f, 440f, 560f)
        return bitmap
    }

    @Test
    @Config(qualifiers = PHONE, fontScale = 2f)
    fun phoneWithLargestText() = checkAndSave("phone-largest-text")

    @Test
    @Config(qualifiers = WIDE_PHONE)
    fun widerPhone() = checkAndSave("phone-wide")
}

private const val PHONE = "w360dp-h792dp-port-xhdpi"
private const val TABLET = "w1280dp-h800dp-land-xhdpi"

private const val WIDE_PHONE = "w411dp-h914dp-xhdpi"

package com.littleheroes.feature.quests

import android.Manifest
import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.unit.dp
import androidx.core.app.ActivityOptionsCompat
import com.littleheroes.core.camera.CameraState
import com.littleheroes.core.camera.PhotoCamera
import com.littleheroes.core.data.Gift
import com.littleheroes.core.data.GoalHabit
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.KidGoal
import com.littleheroes.core.data.QuestNews
import com.littleheroes.core.data.QuestState
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.StudioKind
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.ReadAloud
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidNavigator
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.kid.QuestPicture
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.testing.FakeVoice
import com.littleheroes.core.testing.assertReachable
import java.util.concurrent.TimeUnit
import org.robolectric.shadows.ShadowLooper
import org.junit.Assert.assertFalse
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.performTextInput
import java.io.File
import java.io.IOException
import java.time.Instant
import kotlinx.coroutines.flow.update
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The room inside the kids' frame on a 1280 by 800 tablet, on its side and upright. */
private const val WIDE = "w1172dp-h776dp-land-mdpi"
private const val TALL = "w800dp-h1160dp-port-mdpi"

/** A tablet of 1340 by 800 dots at 213 dpi, and the edges that the kids' frame and Android take from it. */
private const val SMALL = "w1007dp-h601dp-land-mdpi"
private val smallFrame = Modifier.padding(start = 108.dp, top = 24.dp, bottom = 20.dp)

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = WIDE)
class QuestsScreenTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val services = FakeHeroServices()
    private val device = FakeVoice()
    private val quests get() = services.kid.quests
    private val opened = mutableListOf<KidPlace>()
    private val spoken = mutableListOf<String>()

    private val nav = object : KidNavigator {
        override fun open(place: KidPlace) {
            opened += place
        }
        override fun back() = Unit
        override fun isReady(area: KidArea) = true
        override fun openParents() = Unit
    }
    private val voice = object : ReadAloud {
        override val speaking: String? = null
        override fun speak(text: String) {
            spoken += text
        }
        override fun stop() = Unit
    }

    private val camera = object : PhotoCamera {
        override var state by mutableStateOf(CameraState.Ready)
        var photo: Bitmap? = Bitmap.createBitmap(1600, 1200, Bitmap.Config.ARGB_8888).apply { eraseColor(0xFF8A5A2B.toInt()) }

        @Composable
        override fun Viewfinder(modifier: Modifier) = Box(modifier.background(Color(0xFF33414D)))
        override suspend fun takePhoto() = photo ?: throw IOException()
    }

    /** Refuses whatever the screen asks Android for. */
    private val asked = mutableListOf<Any?>()
    private val android = object : ActivityResultRegistryOwner {
        override val activityResultRegistry = object : ActivityResultRegistry() {
            override fun <I, O> onLaunch(requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?) {
                asked += input
                dispatchResult(requestCode, false)
            }
        }
    }

    private fun allowCamera() = shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(Manifest.permission.CAMERA)

    private fun press(text: String) {
        compose.onNodeWithText(text).performClick()
        compose.waitForIdle()
    }

    private fun openPhoto(name: String) {
        show()
        find("Show a photo of Tidy the playroom").performClick()
        compose.waitForIdle()
        savePicture(name)
    }

    @Test
    fun aPhotoIsTakenSeenAndSent() {
        allowCamera()
        openPhoto("photo-camera-wide")
        press("Take the photo")
        savePicture("photo-ready-wide")
        compose.onNodeWithContentDescription("Your photo").assertIsDisplayed()
        press("Send")
        // The photo is made smaller on another thread, so the result can come a moment after the call.
        compose.waitUntil(60_000) { compose.onAllNodesWithText("Great job!").fetchSemanticsNodes().isNotEmpty() }
        assertTrue("photo of clean_toys" in services.calls)
    }

    @Test
    @Config(qualifiers = TALL)
    fun aPhotoOnATallTablet() {
        allowCamera()
        openPhoto("photo-camera-tall")
        press("Take the photo")
        savePicture("photo-ready-tall")
        press("Another photo")
        compose.onNodeWithText("Take the photo").assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = "w360dp-h640dp-port-mdpi", fontScale = 1.5f)
    fun aPhotoOnASmallScreenWithLargeText() {
        allowCamera()
        openPhoto("photo-small-large-text")
        compose.onNodeWithText("Take the photo").performScrollTo().assertIsDisplayed()
    }

    @Test
    fun withoutInternetThePhotoStaysAndTheQuestCanBeFinished() {
        allowCamera()
        quests.photoError = HeroException(Reason.Offline)
        openPhoto("photo-camera-wide")
        press("Take the photo")
        press("Send")
        compose.waitUntil(60_000) { compose.onAllNodesWithText("Done without a photo").fetchSemanticsNodes().isNotEmpty() }
        savePicture("photo-not-sent")
        compose.onNodeWithContentDescription("Your photo").assertIsDisplayed()
        press("Done without a photo")
        compose.onNodeWithText("Great job!").assertIsDisplayed()
        assertTrue(services.calls.none { "photo" in it })
    }

    @Test
    fun theCameraIsAskedForFirst() {
        openPhoto("photo-ask")
        compose.onNodeWithText("Use the camera").assertIsDisplayed()
        compose.onNodeWithText("Pick a photo").assertIsDisplayed()
        compose.onAllNodesWithText("Take the photo").assertCountEquals(0)
    }

    @Test
    fun aRefusedCameraLeavesPickingAPhoto() {
        openPhoto("photo-ask")
        press("Use the camera")
        savePicture("photo-refused")
        assertEquals(listOf<Any?>(Manifest.permission.CAMERA), asked)
        compose.onNodeWithText("A parent can turn it on", substring = true).assertIsDisplayed()
        compose.onNodeWithText("Pick a photo").assertIsDisplayed()
        compose.onAllNodesWithText("Use the camera").assertCountEquals(0)
    }

    @Test
    fun aQuestThatIsGoneClosesItsPhoto() {
        allowCamera()
        openPhoto("photo-camera-wide")
        press("Take the photo")
        quests.today.update { all -> all.filter { it.id != "clean_toys" } }
        compose.onNodeWithText("Set the table").assertIsDisplayed()
        quests.today.update { it + quests.quest("clean_toys", "Tidy the playroom", 20) }
        compose.waitForIdle()
        compose.onAllNodesWithContentDescription("Your photo").assertCountEquals(0)
    }

    @Test
    fun extraQuestsAreAskedForAndDone() {
        show()
        press("Extra quests")
        savePicture("extra-none")
        press("Get ideas")
        savePicture("extra-wide")
        compose.onNodeWithText("Other ideas").assertIsDisplayed()
        compose.onAllNodesWithContentDescription("Show a photo of Big hero wiggle").assertCountEquals(0)
        find("Done with Big hero wiggle").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Waiting for a yes").assertIsDisplayed()
        press("Today")
        compose.onNodeWithText("Set the table").assertIsDisplayed()
        assertEquals("askForExtra", services.calls.first())
    }

    @Test
    @Config(qualifiers = TALL)
    fun extraQuestsOnATallTablet() {
        show()
        press("Extra quests")
        press("Get ideas")
        savePicture("extra-tall")
        compose.onNodeWithText("Big hero wiggle").assertIsDisplayed()
    }

    @Test
    fun aBrokenCameraOrPhotoIsSaid() {
        allowCamera()
        camera.photo = null
        openPhoto("photo-camera-wide")
        press("Take the photo")
        compose.onNodeWithText("That photo didn't work. Try another one.").assertIsDisplayed()
        camera.state = CameraState.Missing
        compose.onNodeWithText("You can pick a photo", substring = true).assertIsDisplayed()
        compose.onNodeWithContentDescription("Back").performClick()
        compose.onNodeWithText("Set the table").assertIsDisplayed()
    }

    private val boots = KidGoal("boots", "Rocket Jump Boots", "/assets/rewards/boots_rocket_jump.svg", GoalHabit.MakeBed, 3, 5)
    private val belt = KidGoal("belt", "My Star Belt", "/assets/rewards/astro_belt.svg", GoalHabit.BrushTeeth, 2, 7)
    private val wonBoots = boots.copy(days = 5, gift = Gift("goal_1", "boots", StudioKind.PetGear, "Rocket Jump Boots", "", boots.picture, "", "Mom", isForGoal = true))

    private fun showGoals(vararg goals: KidGoal) {
        services.gifts.goals.value = goals.toList()
        show()
    }

    /** On a wide page the card stands above the list, elsewhere in it. */
    private fun card(words: String, isInList: Boolean) = if (isInList) find(words) else compose.onNodeWithContentDescription(words)

    private fun opensMyGoals(picture: String, isInList: Boolean = true) {
        showGoals(boots, belt)
        savePicture("goals-card-$picture")
        card("Goal: Make the bed, 3 of 5 days in a row", isInList).assertIsDisplayed().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("My goals").assertIsDisplayed()
        compose.onNodeWithText("Do it 2 more days in a row to get the Rocket Jump Boots.").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Do it 5 more days in a row to get My Star Belt.").performScrollTo().assertIsDisplayed()
        compose.onNodeWithContentDescription("2 of 7 days").performScrollTo().assertIsDisplayed()
        compose.onNode(hasContentDescription("Hear about Brush teeth") and hasAnyAncestor(isDialog())).performScrollTo().performClick()
        assertEquals(listOf("Brush teeth. Do it 5 more days in a row to get My Star Belt."), spoken)
        compose.onNodeWithContentDescription("Close My goals").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("My goals").assertDoesNotExist()
    }

    @Test
    fun myGoalsOnAWideTablet() = opensMyGoals("wide", isInList = false)

    @Test
    @Config(qualifiers = TALL)
    fun myGoalsOnATallTablet() = opensMyGoals("tall")

    @Test
    @Config(qualifiers = "w360dp-h640dp-port-mdpi", fontScale = 1.5f)
    fun myGoalsOnAPhoneWithLargeText() = opensMyGoals("phone-large-text")

    @Test
    fun withoutAGoalThereIsNoCard() {
        show()
        compose.onAllNodesWithContentDescription("Goal:", substring = true).assertCountEquals(0)
    }

    @Test
    @Config(qualifiers = TALL)
    fun aReachedGoalOpensItsGift() {
        showGoals(wonBoots, belt)
        savePicture("goals-won")
        find("You did it! Open your gift").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("My goals").assertDoesNotExist()
        press("Open it")
        assertTrue("open goal_1" in services.calls)
        // The box stays open although its goal is done, and the next goal takes its place.
        compose.onNodeWithText("Rocket Jump Boots").assertIsDisplayed()
        press("Yay!")
        find("Goal: Brush teeth, 2 of 7 days in a row").assertIsDisplayed()
    }

    @Test
    fun aMissedDayIsANewStart() {
        showGoals(boots.copy(days = 0, isNewStart = true), belt.copy(days = 0, targetDays = 1))
        card("Goal: Make the bed, 0 of 5 days in a row", isInList = false).performClick()
        compose.waitForIdle()
        compose.onNodeWithText("A new start! Do it 5 days in a row to get the Rocket Jump Boots.").assertIsDisplayed()
        compose.onNodeWithText("Do it 1 day to get My Star Belt.").assertIsDisplayed()
    }

    private var photoOf: String? = null

    @Test
    fun theMapOpensAQuestsPhotoPage() {
        photoOf = "set_table"
        show()
        compose.onNodeWithText("Use the camera").assertIsDisplayed()
        compose.onNodeWithContentDescription("Back").performClick()
        compose.onNodeWithText("Tidy the playroom").assertIsDisplayed()
    }

    private fun show(frame: Modifier = Modifier) {
        compose.setContent {
            LittleHeroesTheme {
                CompositionLocalProvider(LocalReadAloud provides voice, LocalActivityResultRegistryOwner provides android) {
                    Surface(Modifier.fillMaxSize().then(frame)) { QuestsScreen(KidScope(services, services.kid.juniper, nav), photoOf, camera, device.tools) }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun news(kind: QuestNews.Kind, id: String = kind.name) = QuestNews(id, kind, "Tidy the playroom", 20, Instant.EPOCH)

    private fun find(description: String) = compose.run {
        onNode(hasScrollToNodeAction()).performScrollToNode(hasContentDescription(description))
        onNodeWithContentDescription(description)
    }

    private fun savePicture(name: String, inBox: Boolean = false) {
        if (!inBox) compose.assertReachable(name)
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { (if (inBox) compose.onNode(isDialog()) else compose.onRoot()).captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun later(millis: Long) {
        ShadowLooper.idleMainLooper(millis, TimeUnit.MILLISECONDS)
        compose.waitForIdle()
    }

    /** On a wide page the cards stand beside the list, elsewhere in it. */
    private fun beside(words: String) =
        if (compose.onAllNodesWithContentDescription(words).fetchSemanticsNodes().isEmpty()) find(words) else compose.onNodeWithContentDescription(words)

    private fun aVoiceMessage() = quests.messages.update { all -> all.map { it.copy(text = "Voice message", voiceSeconds = 12) } }

    /** A kid hears the message, answers it out loud, and then says something of their own. */
    private fun talks(picture: String) {
        aVoiceMessage()
        show()
        savePicture("talk-$picture")
        beside("Hear the message from your parent").performClick()
        later(50)
        assertEquals(listOf("recording m1"), services.calls)
        assertTrue(device.isPlaying)
        beside("Answer with my voice").performClick()
        later(7_050)
        assertTrue(device.isOn)
        savePicture("talk-recording-$picture", inBox = true)
        compose.onNodeWithText("Stop").performScrollTo().performClick()
        savePicture("talk-yours-$picture", inBox = true)
        // A tap next to the box must not lose it.
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.onNodeWithText("Send to my parent").performScrollTo().performClick()
        later(50)
        savePicture("talk-sent-$picture", inBox = true)
        assertEquals("say 40 m1", services.calls.last())
        press("OK")
        savePicture("talk-answered-$picture")
        compose.onNodeWithText("You answered with your voice.").assertExists()
        beside("Talk to a parent").performClick()
        later(31_000)
        compose.onNodeWithText("0:30").assertExists()
        assertFalse(device.isOn)
        compose.onNodeWithText("Send to my parent").performScrollTo().performClick()
        later(50)
        assertEquals("say 40 null", services.calls.last())
    }

    @Test
    fun talkingOnAWideTablet() = talks("wide")

    @Test
    @Config(qualifiers = TALL)
    fun talkingOnATallTablet() = talks("tall")

    @Test
    @Config(qualifiers = "w360dp-h792dp-port-xhdpi")
    fun talkingOnAPhone() = talks("phone")

    @Test
    @Config(qualifiers = "w360dp-h792dp-port-xhdpi", fontScale = 1.5f)
    fun talkingWithLargeText() = talks("phone-large-text")

    @Test
    fun aKidWritesAndNothingIsLostWithoutInternet() {
        show()
        compose.onNodeWithContentDescription("Write to a parent").performClick()
        compose.onNode(hasSetTextAction()).performTextInput("Can we have pancakes?")
        savePicture("talk-write", inBox = true)
        services.failWith = Reason.Offline
        press("Send to my parent")
        compose.onNodeWithText("There is no internet right now. Your message is still here.").assertIsDisplayed()
        savePicture("talk-offline", inBox = true)
        services.failWith = null
        press("Send to my parent")
        compose.onNodeWithText("Sent!").assertIsDisplayed()
        // Once without internet, and once more.
        assertEquals(List(2) { "write Can we have pancakes?" }, services.calls)
    }

    @Test
    fun withoutTheMicrophoneAKidCanWrite() {
        device.isAllowed = false
        show()
        compose.onNodeWithContentDescription("Talk to a parent").performClick()
        compose.waitForIdle()
        assertEquals(listOf<Any?>(Manifest.permission.RECORD_AUDIO), asked)
        savePicture("talk-mic-off", inBox = true)
        assertFalse(device.isOn)
        press("Write instead")
        compose.onNode(hasSetTextAction()).assertExists()
    }

    @Test
    fun wideTablet() = assertDay("quests-wide")

    @Test
    @Config(qualifiers = TALL)
    fun tallTablet() = assertDay("quests-tall")

    private fun assertDay(picture: String) {
        show()
        savePicture(picture)
        listOf("Great job today!", "5 days of brushing", "Make the bed", "Waiting for a yes").forEach { compose.onNodeWithText(it).assertIsDisplayed() }
        listOf("Start the battle for Brush teeth", "Done with Set the table", "Answer with a hug", "Hear about Make the bed").forEach {
            compose.onNodeWithContentDescription(it).assertIsDisplayed()
        }
        compose.onNodeWithContentDescription("Answer with a heart").assertHeightIsAtLeast(48.dp).assertWidthIsAtLeast(48.dp)
    }

    @Test
    @Config(qualifiers = "w360dp-h792dp-port-xhdpi", fontScale = 2f)
    fun thePhoneInTheLargestText() {
        show()
        savePicture("quests-phone-largest-text")
    }

    @Test
    @Config(qualifiers = TALL)
    fun tallTabletWithNews() {
        quests.news.value = listOf(news(QuestNews.Kind.QuestAgain))
        show()
        savePicture("quests-tall-news")
        compose.onNodeWithText("Tidy the playroom needs another look").assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = "w360dp-h640dp-port-mdpi", fontScale = 1.5f)
    fun smallScreenWithLargeTextReachesEveryQuest() {
        show()
        savePicture("quests-small-large-text")
        find("Done with Read a story").assertIsDisplayed()
    }

    @Test
    fun finishingAQuestWaitsForAParent() {
        show()
        find("Done with Set the table").performClick()
        compose.waitForIdle()
        assertEquals(1, services.calls.count { "set_table" in it })
        compose.onNodeWithText("Great job!").assertIsDisplayed()
        compose.onAllNodesWithContentDescription("Done with Set the table").assertCountEquals(0)
        compose.onAllNodesWithText("Waiting for a yes").assertCountEquals(2)
        compose.onNodeWithContentDescription("Okay").performClick()
        compose.onAllNodesWithText("Great job!").assertCountEquals(0)
    }

    @Test
    fun brushingOpensItsBattle() {
        show()
        find("Start the battle for Brush teeth").performClick()
        assertEquals(listOf(KidPlace(KidArea.Brushing, "bedtime_brush")), opened)
    }

    @Test
    fun eachStateSaysWhatToDo() {
        quests.today.value = QuestState.entries.map { quests.quest("quest_$it", "Quest $it", 5, it, isHabit = it == QuestState.Done) } +
            quests.quest("again", "Water plants", 5, QuestState.Done)
        show()
        savePicture("quests-states")
        listOf("Try again", "Waiting to send", "Waiting for a yes", "Done today", "Do it again").forEach { compose.onNodeWithText(it).assertIsDisplayed() }
    }

    @Test
    fun aParentsAnswersComeOneAtATime() {
        quests.news.value = listOf(news(QuestNews.Kind.QuestYes), news(QuestNews.Kind.RewardNo))
        show()
        savePicture("quests-wide-news")
        compose.onNodeWithText("Tidy the playroom, 20 gold points for you").assertIsDisplayed()
        compose.onAllNodesWithText("Not this time").assertCountEquals(0)
        compose.onNodeWithContentDescription("Okay").performClick()
        compose.onNodeWithText("Not this time").assertIsDisplayed()
        assertEquals(listOf("seen QuestYes"), services.calls)
    }

    @Test
    fun aMessageTakesOneAnswer() {
        show()
        compose.onNodeWithContentDescription("Answer with a heart").performClick()
        compose.onNodeWithText("Your parent will see it").assertIsDisplayed()
        compose.onNodeWithContentDescription("Answer with a heart").assertIsSelected()
        compose.onNodeWithContentDescription("Answer with a hug").assertIsNotEnabled()
        savePicture("quests-answered")
        assertEquals(listOf("answer m1 heart"), services.calls)
    }

    @Test
    fun questsAndMessagesAreReadAloud() {
        show()
        compose.onNodeWithContentDescription("Hear about Set the table").performClick()
        compose.onNodeWithContentDescription("Hear the message from your parent").performClick()
        assertEquals(listOf("Set the table. Set the table, please.", "Great job today!"), spoken)
    }

    @Test
    fun aDayWithoutQuestsOrMessages() {
        quests.today.value = emptyList()
        quests.messages.update { emptyList() }
        quests.brushingDays.value = 0
        show()
        savePicture("quests-empty")
        compose.onNodeWithText("No quests today").assertIsDisplayed()
        compose.onNodeWithText("Brush to start a streak").assertIsDisplayed()
    }

    @Test
    fun picturesFollowTheWords() {
        fun of(title: String, id: String = "custom_1") = QuestPicture.of(id, title)
        assertEquals(QuestPicture.Bed, of("Make your hero bed"))
        assertEquals(QuestPicture.Night, of("Bedtime story"))
        assertEquals(QuestPicture.Brush, of("Zahnzeit", "bedtime_brush"))
        assertEquals(QuestPicture.Pet, of("Feed the dog"))
        assertEquals(QuestPicture.Star, of("Something else"))
        QuestPicture.entries.forEach { assertTrue(it.image.root.iterator().hasNext()) }
    }

    @Test
    fun allPictures() {
        val titles = listOf("Brush", "Bed", "Dinner table", "Dog", "Toys", "Homework", "Star jumps", "Draw", "Drink water", "Snack", "Wash hands", "Be kind", "Go to sleep", "Get dressed", "Other")
        quests.today.value = titles.map { quests.quest(it, it, 5) }
        show()
        savePicture("quests-pictures-1")
        compose.onNode(hasScrollToNodeAction()).performScrollToNode(hasText("Other"))
        savePicture("quests-pictures-2")
    }

    /** One page: it only moves up and down, and nothing scrolls inside it. */
    private fun assertOnePage() {
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.HorizontalScrollAxisRange)).assertCountEquals(0)
        val pages = compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange)).fetchSemanticsNodes().size
        assertTrue("$pages parts scroll", pages <= 1)
    }

    private fun onAPhone(shape: String) {
        allowCamera()
        show()
        assertOnePage()
        savePicture("quests-$shape")
        find("Show a photo of Tidy the playroom").performClick()
        compose.waitForIdle()
        assertOnePage()
        savePicture("photo-camera-$shape")
        compose.onNodeWithText("Take the photo").performScrollTo().assertIsDisplayed()
    }

    @Test
    @Config(sdk = [36], qualifiers = "w360dp-h792dp-port-mdpi")
    fun aPhoneShowsOnePage() = onAPhone("phone")

    @Test
    @Config(sdk = [36], qualifiers = "w411dp-h914dp-port-mdpi")
    fun aLargerPhoneShowsOnePage() = onAPhone("large-phone")

    @Test
    @Config(sdk = [36], qualifiers = "w792dp-h360dp-land-mdpi")
    fun aPhoneOnItsSideShowsOnePage() = onAPhone("phone-side")

    @Test
    @Config(sdk = [36], qualifiers = SMALL)
    fun aSmallTabletShowsAnEmptyDayWhole() {
        quests.today.value = emptyList()
        show(smallFrame)
        savePicture("quests-empty-small-tablet")
        val detail = compose.onNodeWithText("Enjoy your free time! New quests show up here.").assertIsDisplayed()
        // Not cut: as much is on the screen as it needs.
        assertEquals(detail.fetchSemanticsNode().size.height.toFloat(), detail.fetchSemanticsNode().boundsInRoot.height, 0.5f)
    }
}

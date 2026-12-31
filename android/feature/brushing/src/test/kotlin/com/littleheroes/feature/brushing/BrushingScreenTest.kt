package com.littleheroes.feature.brushing

import android.content.Context
import android.graphics.Bitmap
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.click
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ApplicationProvider
import com.littleheroes.core.camera.CameraState
import com.littleheroes.core.camera.MotionCamera
import com.littleheroes.core.contract.MotionRules
import com.littleheroes.core.data.Brush
import com.littleheroes.core.data.BrushingReward.Pay
import com.littleheroes.core.contract.BrushingSongs
import com.littleheroes.core.data.BrushingVillain
import com.littleheroes.core.data.SongSettings
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.testing.assertReachable
import com.littleheroes.feature.brushing.battle.AssetArt
import com.littleheroes.feature.brushing.battle.BattleData
import com.littleheroes.feature.brushing.battle.BattleEngine
import com.littleheroes.feature.brushing.battle.Seeded
import com.littleheroes.feature.brushing.battle.Silent
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.flow.update
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.width
import com.littleheroes.feature.brushing.battle.Bubble
import com.littleheroes.feature.brushing.battle.Stage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.time.Duration

private const val WIDE = "w1280dp-h800dp-land-mdpi"
private const val TALL = "w800dp-h1280dp-port-mdpi"

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = WIDE)
class BrushingScreenTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private class Choices : SoundChoices {
        override var voice = 2
        override var loud = 2
        override var beat = true
        override var songVolume = 100
        override var lastSong: String? = null
    }

    private val hero = FakeHeroServices()
    private val fake get() = hero.kid.brushing
    private val choices = Choices()
    private lateinit var model: BrushingViewModel
    private var closed = 0
    private var stories = 0
    private lateinit var song: SongEvents
    private var isSongWanted = false
    private var volume = -1

    private var time = 0L

    /** A camera whose pictures the test makes up. */
    private class FakeCamera(val hasFront: Boolean = true, val hasBack: Boolean = true) : MotionCamera {
        var isOn = false
        var isFront = false
        lateinit var show: (ByteArray) -> Unit

        @Composable
        override fun Watch(isFront: Boolean, onState: (CameraState) -> Unit, onPicture: (ByteArray) -> Unit) {
            this.isFront = isFront
            show = onPicture
            DisposableEffect(isFront) {
                isOn = true
                onDispose { isOn = false }
            }
            LaunchedEffect(isFront) { onState(if (if (isFront) hasFront else hasBack) CameraState.Ready else CameraState.Missing) }
        }
    }

    private var camera: FakeCamera? = null
    private var isAllowed = true
    private var asked = 0

    private fun open(detail: String? = null) {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val art = AssetArt(context, MainScope())
        compose.activityRule.scenario.onActivity {
            model = BrushingViewModel(hero.kid, detail, choices, hasCamera = camera != null, now = { time }) { onPartyOver ->
                BattleEngine(art, Silent, onPartyOver = onPartyOver, chance = Seeded(4)::next)
            }
            it.setContent {
                LittleHeroesTheme {
                    BrushingPages(
                        model, Ways({ closed++ }, "Back to quests", trophy = {}, story = { stories++ }), isCalm = true, camera = camera,
                        askCamera = { asked++; model.cameraAllowed(isAllowed) },
                    ) { _, isWanted, loudness, events ->
                        song = events
                        isSongWanted = isWanted
                        volume = loudness
                        Box(Modifier.fillMaxSize().background(Color(0xFF335577)).testTag("song"))
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun press(text: String) {
        compose.onNode(hasText(text) and hasClickAction()).performClick()
        compose.waitForIdle()
    }

    /** Starts, and skips the villain's opening. */
    private fun start(button: String = "Start brushing") {
        press(button)
        if (model.screen == Screen.Opening) press("Skip")
    }

    private fun tap(name: String) {
        compose.onNodeWithContentDescription(name).performClick()
        compose.waitForIdle()
    }

    private fun shown(text: String) = compose.onNodeWithText(text).assertIsDisplayed()
    private fun reads(text: String) = compose.onNodeWithText(text).performScrollTo().assertIsDisplayed()

    /** Seconds on the clock, with the battle moving along when [moves] is set. */
    private fun seconds(count: Int, moves: Boolean = false) {
        compose.runOnUiThread {
            repeat(count) {
                model.second()
                if (moves) repeat(30) { model.engine.tick(1.0 / 30) }
            }
            if (moves) model.engine.tick(1.0 / 30)
            model.look()
        }
        compose.waitForIdle()
    }

    private fun savePicture(name: String) {
        compose.assertReachable(name)
        // Pictures load on another thread, and are there in the next drawing.
        repeat(12) {
            if (it % 4 == 3) seconds(0, moves = true)
            Thread.sleep(60)
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(20))
            compose.waitForIdle()
        }
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        val bitmap = compose.onRoot().captureToImage().asAndroidBitmap()
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun withSongs(vararg ids: String) = fake.setup.update { it.copy(songs = SongSettings(showVideo = true, songs = ids.map { id -> BrushingSongs.Song(id, id) }, introSeconds = 15)) }

    private fun assertVideo(width: Dp, height: Dp) {
        compose.onNodeWithTag("song", useUnmergedTree = true).assertWidthIsEqualTo(width).assertHeightIsEqualTo(height)
    }

    /** A long line from the villain, which stays. */
    private fun sayALot() = compose.runOnUiThread { model.engine.g.bub = Bubble("You will never ever brush all of my sticky sugar away", model.engine.g.t, model.engine.g.t + 600) }

    /** The villain's words are clear of the video and its sound button, and the names are clear of the power buttons. */
    private fun assertNothingCovered(shape: String) {
        compose.onRoot().captureToImage() // Draws what was last said.
        val unit = compose.onRoot().getUnclippedBoundsInRoot().width.value / model.engine.W.toFloat()
        fun Stage.Area.onScreen() = DpRect((x * unit).dp, (y * unit).dp, ((x + width) * unit).dp, ((y + height) * unit).dp)
        fun DpRect.meets(other: DpRect) = left < other.right && other.left < right && top < other.bottom && other.top < bottom
        val words = model.engine.bubbleAt!!.onScreen()
        val video = compose.onNodeWithTag("song", useUnmergedTree = true).getUnclippedBoundsInRoot()
        val sound = compose.onNodeWithContentDescription("Turn the song’s sound off").getUnclippedBoundsInRoot()
        assertFalse("$shape: the words $words cover the video $video", words.meets(video))
        assertFalse("$shape: the words $words meet the sound button $sound", words.meets(sound))
        if (model.screen != Screen.Play || !model.engine.state.duo) return
        for (button in listOf("Blast", "Shield")) {
            val at = compose.onNodeWithContentDescription(button, substring = true).getUnclippedBoundsInRoot()
            model.engine.namesAt.forEach { name -> assertFalse("$shape: $button covers a name", name!!.onScreen().meets(at)) }
        }
    }

    private fun everyPage(shape: String) {
        withSongs("aaaaaaaaaaa", "bbbbbbbbbbb")
        fake.golden = true
        fake.setup.update { it.copy(rinse = true) }
        open()
        shown("Beat the Sugar Bandit King!")
        savePicture("ready-$shape")
        press("Brush together")
        compose.onNodeWithText("Juniper and Otis").assertIsDisplayed()
        savePicture("together-$shape")
        press("Pick another villain")
        savePicture("pick-$shape")
        press("Plaque Kraken")
        shown("Beat the Plaque Kraken!")
        press("Done")
        press("Start brushing")
        shown("Battle in 15")
        if (shape.startsWith("phone")) assertVideo(279.dp, 157.dp) else assertVideo(400.dp, 225.dp)
        savePicture("song-$shape")
        compose.runOnUiThread { song.loads(); song.plays(true) }
        seconds(15)
        seconds(12, moves = true)
        compose.onNodeWithContentDescription("Golden Plaque Kraken", substring = true).assertIsDisplayed()
        if (shape.startsWith("phone")) assertVideo(160.dp, 90.dp) else assertVideo(280.dp, 200.dp)
        sayALot()
        savePicture("play-$shape")
        assertNothingCovered(shape)
        tap("Options")
        shown("Song video on")
        savePicture("options-$shape")
        tap("Close options")
        seconds(108, moves = true)
        assertEquals(Screen.Ending, model.screen)
        savePicture("ending-$shape")
        seconds(16)
        shown("You both won!")
        savePicture("win-$shape")
        reads("Golden bonus: 50 more coins")
        reads("New: Sugar Crown in gold")
        reads("Otis won too! Coins: 100. Gold points: 15")
        press("Tap when you have rinsed")
        reads("Rinsed! So minty.")
        // On a short screen the buttons scroll along.
        if (shape == "phone") reads("Next: story time")
        press("Next: story time")
        assertEquals(1, stories)
        val win = fake.wins.single()
        assertEquals("plaque_kraken", win.villain.id)
        assertEquals(hero.kid.otis.id, win.mateId)
        assertTrue(win.isGolden)
        assertEquals(120, win.seconds)
    }

    @Test
    fun everyPageOnItsSide() = everyPage("wide")

    /** The larger of the two tablets. */
    @Test
    @Config(qualifiers = "w1408dp-h880dp-land-mdpi")
    fun everyPageOnALargerTablet() = everyPage("s10")

    @Test
    @Config(qualifiers = TALL)
    fun everyPageUpright() = everyPage("tall")

    /** Not a tablet, but nothing may be out of reach. */
    @Test
    @Config(qualifiers = "w792dp-h360dp-land-mdpi")
    fun everyPageOnAPhone() = everyPage("phone")

    @Test
    @Config(qualifiers = "w360dp-h792dp-port-mdpi")
    fun everyPageOnAnUprightPhone() = everyPage("phone-upright")

    @Test
    fun stoppingWinsNothing() {
        open()
        start()
        assertEquals(Screen.Play, model.screen)
        seconds(30)
        tap("Stop brushing")
        shown("The villain got away!")
        savePicture("away-wide")
        seconds(200)
        assertTrue(fake.wins.isEmpty())
        press("Try again")
        start()
        assertEquals(120, model.seconds)
        assertEquals(0, closed)
    }

    @Test
    fun theClockWaitsForAPauseAndForOptions() {
        open()
        start()
        seconds(10)
        tap("Pause")
        shown("Paused. Tap play to go on.")
        seconds(10)
        tap("Play")
        tap("Options")
        seconds(10)
        assertEquals(110, model.seconds)
        press("Voices loud")
        press("Voices soft")
        press("Beat on")
        shown("Voices off")
        assertEquals(0, choices.voice)
        assertFalse(choices.beat)
        assertFalse(model.engine.state.beat)
        // Back closes the options first.
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
        assertEquals(Screen.Play, model.screen)
        assertFalse(model.isOptionsOpen)
    }

    @Test
    fun leavingTheAppHoldsTheBattle() {
        open()
        start()
        compose.activityRule.scenario.moveToState(Lifecycle.State.STARTED)
        compose.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        compose.waitForIdle()
        assertTrue(model.isPaused)
    }

    @Test
    fun flossesFirst() {
        fake.setup.update { it.copy(floss = true) }
        open()
        shown("Floss first today. Then the battle!")
        start()
        shown("Floss first! Pop the sugar bugs hiding between the teeth.")
        savePicture("floss-wide")
        seconds(20)
        press("Done flossing!")
        assertTrue("flossed" in hero.calls)
        assertEquals(120, model.seconds)
        assertFalse(model.isFlossing)
        seconds(120)
        assertEquals(1, fake.wins.size)
    }

    @Test
    fun aVillainFromHeroHqIsMetAgain() {
        open("plaque_kraken")
        shown("Beat the Plaque Kraken!")
        assertFalse("nextVillain" in hero.calls)
        start()
        seconds(120 + 16)
        press("Fight again")
        shown("Beat the Plaque Kraken!")
    }

    private fun ownPictures() = compose.onAllNodesWithTag(OWN_PICTURE, useUnmergedTree = true).fetchSemanticsNodes().size

    @Test
    fun aParentsOwnVillainShowsItsOwnPicture() {
        val goblin = BrushingVillain("goblin", "Crumb Goblin", 2, isOwn = true, picture = "/assets/battle/rex-tip.webp")
        val broken = BrushingVillain("broken", "Broken Picture", 3, isOwn = true, picture = "file:///nothing/here.png")
        val plain = BrushingVillain("plain", "No Picture", 4, isOwn = true)
        fake.setup.update { it.copy(villains = it.villains + goblin + broken + plain) }
        open()
        press("Pick another villain")
        savePicture("own-pick-wide")
        assertEquals("only the one that loads", 1, ownPictures())
        press("Crumb Goblin")
        press("Done")
        start()
        savePicture("own-play-wide")
        assertEquals("a drawn villain stands in", 0, ownPictures())
        seconds(120 + 16)
        savePicture("own-win-wide")
        assertEquals(1, ownPictures())
        reads("Crumb Goblin is clean now. It might come back to help you!")

        // One whose picture doesn't load: only its name, as before. Then a parent takes the goblin back.
        fake.setup.update { it.copy(villains = it.villains - goblin) }
        press("Fight again")
        press("Pick another villain")
        savePicture("own-taken-back-wide")
        assertEquals(0, ownPictures())
        press("Broken Picture")
        press("Done")
        start()
        seconds(120 + 16)
        savePicture("own-broken-wide")
        assertEquals(0, ownPictures())
        reads("Broken Picture is clean now. It might come back to help you!")
    }

    @Test
    fun theQuestSaysWhichBrushItIs() {
        open(Brush.Morning.chore)
        start()
        seconds(120 + 16)
        assertEquals(Brush.Morning, fake.wins.single().brush)
        press("Back to quests")
        assertEquals(1, closed)
    }

    @Test
    fun usesTheHarderOfTwoLevels() {
        open()
        press("Brush together")
        start()
        assertEquals(BattleData.levels.getValue("hard").gap, model.engine.DF.gap, 0.0)
    }

    @Test
    fun aGuestIsNoOneToPay() {
        open()
        press("Brush together")
        press("A guest")
        start()
        seconds(120 + 16)
        reads("A guest brushed with you")
        reads("Great teamwork!")
        assertNull(fake.wins.single().mateId)
    }

    @Test
    fun saysWhyThereAreNoCoins() {
        for ((pay, words) in listOf(
            Pay.Waiting to "Your prizes are safe on this tablet. You get them when it is online again.",
            Pay.AlreadyPaid to "You already won the coins for this brush today. Your teeth still love it!",
            Pay.WaitsForParent to "Your last brush still waits for a grown-up’s yes. Then you can win coins for this one again.",
            Pay.Failed to "Your coins didn’t save this time. Please tell a grown-up.",
        )) {
            fake.pay = pay
            open()
            start()
            seconds(120 + 16)
            shown(words)
        }
    }

    @Test
    fun theSongPlaysOnAndAnotherFollows() {
        withSongs("aaaaaaaaaaa", "bbbbbbbbbbb")
        open()
        press("Start brushing")
        val first = model.songId
        compose.runOnUiThread { song.loads(); song.plays(true) }
        assertTrue(isSongWanted)
        press("Skip")
        assertEquals(Screen.Play, model.screen)
        assertEquals(first, model.songId)
        seconds(1)
        assertTrue(model.engine.state.song)
        tap("Pause")
        assertFalse(isSongWanted)
        tap("Play")
        tap("Turn the song’s sound off")
        assertEquals(0, volume)
        compose.runOnUiThread { song.ended() }
        assertNotEquals(first, model.songId)
        tap("Options")
        press("Song video on")
        assertFalse(isSongWanted)
    }

    private fun slideTo(value: Float) {
        compose.onNodeWithContentDescription("Song volume").performSemanticsAction(SemanticsActions.SetProgress) { assertTrue(it(value)) }
        compose.waitForIdle()
    }

    @Test
    fun theSongIsAsLoudAsTheSliderSays() {
        withSongs("aaaaaaaaaaa")
        choices.songVolume = 60
        open()
        press("Start brushing")
        compose.runOnUiThread { song.loads(); song.plays(true) }
        assertEquals(60, volume)
        slideTo(42f)
        assertEquals(40, volume)
        assertEquals(40, choices.songVolume)
        press("Skip")
        // All the way down is off, and the beat fills in.
        tap("Options")
        slideTo(0f)
        assertEquals(0, volume)
        compose.runOnUiThread { model.look() }
        assertFalse(model.engine.state.song)
        tap("Close options")
        tap("Turn the song’s sound on")
        assertEquals(50, choices.songVolume)
        tap("Turn the song’s sound off")
        assertEquals(0, volume)
        tap("Options")
        slideTo(80f)
        assertEquals(80, volume)
        press("Song video on")
        compose.onNodeWithContentDescription("Song volume").assertDoesNotExist()
    }

    @Test
    fun withoutASongTheBattleStillStarts() {
        withSongs("aaaaaaaaaaa", "bbbbbbbbbbb")
        open()
        press("Start brushing")
        compose.runOnUiThread { song.failed() }
        assertEquals(Screen.Song, model.screen)
        compose.runOnUiThread { song.failed() }
        compose.waitForIdle()
        assertEquals(Screen.Play, model.screen)
        tap("Stop brushing")
        press("Try again")
        press("Start brushing")
        // One that never loads.
        seconds(5)
        assertEquals(Screen.Play, model.screen)
        assertNull(model.songId)
    }

    @Test
    fun startsAtOnceWhenOffline() {
        withSongs("aaaaaaaaaaa")
        hero.kid.online.value = false
        open()
        press("Start brushing")
        assertEquals(Screen.Play, model.screen)
        assertNull(model.songId)
    }

    /** Seconds in front of the camera, with a new picture for each when the kid [moves]. */
    private fun watched(count: Int, moves: Boolean) {
        repeat(count) {
            time += 1000
            val light = if (moves && it % 2 == 0) 200 else 20
            compose.runOnUiThread { camera?.show?.invoke(ByteArray(MotionRules.WIDTH * MotionRules.HEIGHT * 3) { light.toByte() }) }
            seconds(1, moves = true)
        }
    }

    private fun cameraPages(shape: String) {
        camera = FakeCamera()
        isAllowed = false
        open()
        shown("Rex can tell when you brush. Nothing is shown, saved or sent.")
        assertEquals("only when the kid picks it", 0, asked)
        savePicture("camera-ready-$shape")
        start("Brush with the camera")
        shown("Ask a grown-up to turn it on. Or play without it. You win just the same!")
        savePicture("camera-refused-$shape")
        isAllowed = true
        start("Try the camera again")
        assertEquals(Screen.Play, model.screen)
        assertTrue(camera!!.isOn)
        tap("Options")
        reads("Front camera")
        savePicture("camera-options-$shape")
        press("Front camera")
        reads("Back camera")
        assertFalse(camera!!.isFront)
        press("Camera on")
        reads("Camera off")
        assertFalse(camera!!.isOn)
    }

    @Test
    fun theCameraOnItsSide() = cameraPages("wide")

    @Test
    @Config(qualifiers = TALL)
    fun theCameraUpright() = cameraPages("tall")

    @Test
    fun theTeethWaitForAKidWhoStops() {
        camera = FakeCamera()
        open()
        start("Brush with the camera")
        watched(20, moves = true)
        assertTrue(model.hud.isBrushing)
        watched(7, moves = false)
        assertFalse(model.hud.isBrushing)
        shown("Uh oh! Keep brushing! That's what loads the blasters!")
        savePicture("camera-stopped-wide")
        watched(2, moves = true)
        assertTrue(model.hud.isBrushing)
        watched(91, moves = true)
        assertFalse(camera!!.isOn)
        assertEquals(3, fake.wins.single().cleanQuarters)
    }

    @Test
    fun withoutTheCameraNobodyIsWatched() {
        camera = FakeCamera()
        open()
        start("Brush without the camera")
        time += 200_000
        seconds(60, moves = true)
        assertFalse(camera!!.isOn)
        assertEquals(0, asked)
        assertTrue(model.hud.isBrushing)
        seconds(60)
        assertEquals(4, fake.wins.single().cleanQuarters)
    }

    @Test
    fun triesTheOtherCameraAndThenGoesOnWithout() {
        camera = FakeCamera(hasFront = false)
        open()
        start("Brush with the camera")
        assertFalse(camera!!.isFront)
        assertTrue(model.isCameraOn)
        tap("Options")
        compose.onNodeWithText("Back camera").assertDoesNotExist()

        camera = FakeCamera(hasFront = false, hasBack = false)
        open()
        start("Brush with the camera")
        assertEquals(Screen.Play, model.screen)
        assertFalse(model.isCameraOn)
        time += 60_000
        seconds(30, moves = true)
        assertTrue(model.hud.isBrushing)
    }

    /** The villain's picture is read on another thread, and the first one takes a while. */
    private fun waitForVillain() {
        val engine = model.engine
        repeat(200) {
            if (engine.pic(BattleData.villains[engine.state.boss].pic).ok) return
            Thread.sleep(50)
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(20))
        }
        assertTrue("the villain's picture", engine.pic(BattleData.villains[engine.state.boss].pic).ok)
    }

    private fun openingPages(shape: String) {
        open()
        press("Start brushing")
        assertEquals(Screen.Opening, model.screen)
        assertEquals("taunt", model.engine.state.view)
        assertEquals("v", model.engine.g.talk?.who)
        waitForVillain()
        savePicture("opening-$shape")
        seconds(4)
        assertEquals(Screen.Opening, model.screen)
        seconds(1)
        assertEquals(Screen.Play, model.screen)
        assertEquals("none of the brushing time is gone", 120, model.seconds)
        assertNull(model.engine.g.en)
    }

    @Test
    fun theVillainOpensOnItsSide() = openingPages("wide")

    @Test
    @Config(qualifiers = TALL)
    fun theVillainOpensUpright() = openingPages("tall")

    @Test
    @Config(qualifiers = "w360dp-h792dp-port-mdpi")
    fun theVillainOpensOnAnUprightPhone() = openingPages("phone-upright")

    @Test
    @Config(qualifiers = "w792dp-h360dp-land-mdpi")
    fun theVillainOpensOnAPhone() = openingPages("phone")

    @Test
    fun aTapSkipsTheOpening() {
        open()
        press("Start brushing")
        compose.onRoot().performTouchInput { click(center) }
        compose.waitForIdle()
        assertEquals(Screen.Play, model.screen)
        assertEquals(120, model.seconds)
    }

    private fun smallVideoPages(shape: String) {
        withSongs("aaaaaaaaaaa")
        fake.setup.update { it.copy(songs = it.songs.copy(isSmall = true)) }
        open()
        press("Start brushing")
        assertEquals(Screen.Opening, model.screen)
        compose.runOnUiThread { song.loads(); song.plays(true) }
        compose.waitForIdle()
        assertTrue(isSongWanted)
        // The smallest it gets, from the first moment. A phone's is in its corner as ever.
        val (width, height) = if (shape.startsWith("phone")) 160.dp to 90.dp else 200.dp to 200.dp
        assertVideo(width, height)
        waitForVillain()
        sayALot()
        savePicture("small-opening-$shape")
        assertNothingCovered(shape)
        seconds(5)
        assertEquals(Screen.Play, model.screen)
        seconds(12, moves = true)
        assertVideo(width, height)
        sayALot()
        savePicture("small-play-$shape")
        assertNothingCovered(shape)
        // It never plays out of sight.
        tap("Options")
        assertFalse(isSongWanted)
    }

    @Test
    fun theSmallVideoOnItsSide() = smallVideoPages("wide")

    @Test
    @Config(qualifiers = "w1408dp-h880dp-land-mdpi")
    fun theSmallVideoOnALargerTablet() = smallVideoPages("s10")

    @Test
    @Config(qualifiers = TALL)
    fun theSmallVideoUpright() = smallVideoPages("tall")

    @Test
    @Config(qualifiers = "w792dp-h360dp-land-mdpi")
    fun theSmallVideoOnAPhone() = smallVideoPages("phone")

    @Test
    @Config(qualifiers = "w360dp-h792dp-port-mdpi")
    fun theSmallVideoOnAnUprightPhone() = smallVideoPages("phone-upright")
}

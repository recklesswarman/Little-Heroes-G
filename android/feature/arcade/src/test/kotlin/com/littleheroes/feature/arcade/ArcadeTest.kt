package com.littleheroes.feature.arcade

import android.graphics.Bitmap
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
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
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.design.KidSound
import com.littleheroes.core.design.KidSounds
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.design.LocalKidSounds
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.ReadAloud
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidNavigator
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.testing.assertReachable
import org.junit.Rule
import org.robolectric.Shadows.shadowOf
import java.io.File
import java.time.Duration

/** The room inside the kids' frame, and the whole screen, of a 1280 by 800 tablet. */
internal const val FRAME_WIDE = "w1180dp-h800dp-land-mdpi"
internal const val FRAME_TALL = "w800dp-h1180dp-port-mdpi"
internal const val WIDE = "w1280dp-h800dp-land-mdpi"
internal const val TALL = "w800dp-h1280dp-port-mdpi"

/** A phone upright and on its side. */
internal const val PHONE = "w360dp-h792dp-port-mdpi"
internal const val PHONE_ON_ITS_SIDE = "w792dp-h360dp-land-mdpi"

/** A tablet of 1340 by 800 dots at 213 dpi, and the edges that the kids' frame and Android take from it. */
internal const val SMALL = "w1007dp-h601dp-land-mdpi"
internal val smallFrame = Modifier.padding(start = 108.dp, top = 24.dp, bottom = 20.dp)

abstract class ArcadeTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    protected val services = FakeHeroServices()
    protected val kid = services.kid
    protected val spoken = mutableListOf<String>()

    /** Where the arcade sent the kid, by detail. */
    protected val opened = mutableListOf<String?>()

    private val sounds = object : KidSounds {
        override var muted by mutableStateOf(false)
        override fun play(sound: KidSound) = Unit
    }
    private val voice = object : ReadAloud {
        override val speaking: String? = null
        override fun speak(text: String) {
            spoken += text
        }
        override fun stop() = Unit
    }

    private var isShown = false

    protected fun show(content: @Composable () -> Unit) {
        isShown = true
        compose.activityRule.scenario.onActivity {
            it.setContent {
                LittleHeroesTheme {
                    CompositionLocalProvider(LocalKidSounds provides sounds, LocalReadAloud provides voice) { Surface(Modifier.fillMaxSize()) { content() } }
                }
            }
        }
        compose.waitForIdle()
    }

    internal val scope = KidScope(services, kid.juniper, Nav())

    inner class Nav : KidNavigator {
        override fun open(place: KidPlace) {
            opened += place.detail
        }
        override fun back() = Unit
        override fun isReady(area: KidArea) = true
        override fun openParents() = Unit
    }

    protected fun showEntry(detail: String? = null, frame: Modifier = Modifier) = show { Box(frame) { arcadeEntry.content(scope, detail) } }

    internal fun newModel(playing: Playing): RoundViewModel = RoundViewModel(playing, kid).also { idle() }

    internal fun newModel(game: ArcadeGame, level: LearningLevel = LearningLevel.Medium) = newModel(Playing.Game(game, level))

    /** Tests have no frames of their own: they call step, before or after the page is shown. */
    internal fun showRound(model: RoundViewModel, playing: Playing) = show {
        RoundPage(model, playing, kid.juniper, { opened += "closed" })
    }

    internal fun open(game: ArcadeGame, level: LearningLevel = LearningLevel.Medium, before: (RoundViewModel) -> Unit = {}): RoundViewModel {
        val playing = Playing.Game(game, level)
        return newModel(playing).also {
            before(it)
            showRound(it, playing)
        }
    }

    internal fun RoundViewModel.play(seconds: Float, eachFrame: () -> Unit = {}) {
        var left = seconds
        while (left > 0f && phase is Phase.On) {
            eachFrame()
            step(FRAME)
            left -= FRAME
        }
        idle()
    }

    protected fun idle(millis: Long = 0) {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(millis))
        // Without a page Compose would wait seconds for one.
        if (isShown) compose.waitForIdle()
    }

    protected fun press(text: String) {
        compose.onAllNodes((hasText(text) or hasContentDescription(text)) and hasClickAction()).onFirst().performClick()
        idle()
    }

    protected fun savePicture(name: String) {
        compose.assertReachable(name)
        // The pet loads on another thread.
        repeat(6) {
            Thread.sleep(50)
            idle(100)
        }
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        val bitmap = compose.onNode(isRoot()).captureToImage().asAndroidBitmap()
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    protected companion object {
        const val FRAME = 1 / 60f
    }
}

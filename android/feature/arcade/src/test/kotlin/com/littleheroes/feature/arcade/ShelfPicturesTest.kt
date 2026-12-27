package com.littleheroes.feature.arcade

import com.littleheroes.core.data.PlayLock
import kotlinx.coroutines.flow.update
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.LocalTime

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = FRAME_WIDE)
class ShelfPicturesTest : ArcadeTest() {
    private fun pictures(shape: String) {
        showEntry()
        savePicture("shelf-games-$shape")
        press("Color Dash")
        savePicture("shelf-quick-$shape")
        press("Dance")
        savePicture("shelf-dance-$shape")
        kid.playTime.playTime.update { it.copy(lock = PlayLock.Bedtime, bedtimeEnds = LocalTime.of(7, 0)) }
        idle()
        press("Games")
        savePicture("shelf-night-$shape")
    }

    @Test
    fun wide() = pictures("wide")

    @Test
    @Config(qualifiers = FRAME_TALL)
    fun tall() = pictures("tall")

    @Test
    @Config(qualifiers = "w500dp-h800dp-port-mdpi", fontScale = 1.3f)
    fun smallWindow() = pictures("small")
}

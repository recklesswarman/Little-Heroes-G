package com.littleheroes.feature.brushing

import android.graphics.Bitmap
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import androidx.activity.compose.setContent
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w720dp-h900dp-xhdpi")
class TempWeaponPictureTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun shot(name: String, weapon: String?, width: Int, height: Int) {
        compose.activity.runOnUiThread { compose.activity.setContent { BattleStill(emptyList(), weapon, Modifier.size(width.dp, height.dp)) } }
        repeat(10) { Thread.sleep(500); shadowOf(Looper.getMainLooper()).idle(); compose.waitForIdle() }
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private val saber = "/assets/rewards/seed/models/quaternius/cubeworld/Sword_Diamond.webp"
    private val mallet = "/assets/rewards/seed26_weapons_starlight_mallet.webp"

    @Test fun none() = shot("weapon-none", null, 360, 310)
    @Test fun narrowSmall() = shot("weapon-saber-phone", saber, 360, 310)
    @Test fun wideSmall() = shot("weapon-mallet-phone", mallet, 360, 310)
    @Test fun narrowWide() = shot("weapon-saber-wide", saber, 700, 440)
    @Test fun wideWide() = shot("weapon-mallet-wide", mallet, 700, 440)
}

package com.littleheroes.app

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.captureToImage
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.testing.FakeHeroServices
import java.io.File

internal const val PHONE = "w411dp-h914dp-xhdpi"
internal const val SMALL_PHONE = "w320dp-h568dp-xhdpi"
internal const val PHONE_ON_ITS_SIDE = "w800dp-h360dp-land-xhdpi"
internal const val TABLET = "w1280dp-h800dp-land-xhdpi"

/** A new device in a made-up family. */
open class TestHeroApplication : HeroApplication() {
    val family = FakeHeroServices()
    override val services: HeroServices? get() = family
}

/** The same, once "A parent" was picked. */
class ParentDeviceApplication : TestHeroApplication() {
    override fun onCreate() {
        super.onCreate()
        DeviceRoleStore(this).role = DeviceRole.Parent
    }
}

/** A build without the real services. */
class NotConnectedApplication : HeroApplication() {
    override val services: HeroServices? = null
}

internal val ComponentActivity.family get() = (application as TestHeroApplication).family

/** Pictures for people to look at, in app/build/screenshots. They are not compared. */
internal fun SemanticsNodeInteraction.savePicture(name: String) {
    val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
    val bitmap = captureToImage().asAndroidBitmap()
    file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
}

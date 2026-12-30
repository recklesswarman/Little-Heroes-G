package com.littleheroes.app

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.captureToImage
import com.littleheroes.core.data.Account
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Switches
import com.littleheroes.core.testing.FakeHeroServices
import kotlinx.coroutines.flow.MutableStateFlow
import java.io.File

internal const val PHONE = "w360dp-h792dp-port-xhdpi"
internal const val WIDE_PHONE = "w411dp-h914dp-xhdpi"
internal const val SMALL_PHONE = "w320dp-h568dp-xhdpi"
internal const val PHONE_ON_ITS_SIDE = "w800dp-h360dp-land-xhdpi"
internal const val TABLET = "w1280dp-h800dp-land-xhdpi"
internal const val TABLET_UPRIGHT = "w800dp-h1280dp-port-xhdpi"

// The family's two tablets as the app lays them out, both 240 dpi.
internal const val TAB_A9_PLUS = "w1280dp-h800dp-land-hdpi" // 1920 x 1200 pixels
internal const val TAB_A9_PLUS_UPRIGHT = "w800dp-h1280dp-port-hdpi"
internal const val TAB_S10_LITE = "w1408dp-h880dp-land-hdpi" // 2112 x 1320 pixels
internal const val TAB_S10_LITE_UPRIGHT = "w880dp-h1408dp-port-hdpi"

/** A new device in a made-up family. */
open class TestHeroApplication : HeroApplication() {
    val family = FakeHeroServices()
    override val services: HeroServices get() = family
}

/** The same, once "A parent" was picked. */
class ParentDeviceApplication : TestHeroApplication() {
    override fun onCreate() {
        super.onCreate()
        DeviceRoleStore(this).role = DeviceRole.Parent
    }
}

/** A kids' tablet that joined before, without anyone signed in. */
class KidDeviceApplication : TestHeroApplication() {
    override fun onCreate() {
        super.onCreate()
        DeviceRoleStore(this).role = DeviceRole.Kid
        family.accountIs(Account.Ready("TESTFAM", "uid_tablet", null, isParent = false))
    }
}

internal fun FakeHeroServices.accountIs(new: Account) {
    (account.account as MutableStateFlow).value = new
}

internal fun FakeHeroServices.switchesAre(new: Switches) {
    (switches.switches as MutableStateFlow).value = new
}

internal val ComponentActivity.family get() = (application as TestHeroApplication).family

/** Pictures for people to look at, in app/build/screenshots. They are not compared. */
internal fun SemanticsNodeInteraction.savePicture(name: String) {
    val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
    val bitmap = captureToImage().asAndroidBitmap()
    file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
}

package com.littleheroes.feature.signin

import android.app.Activity
import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.captureToImage
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.Reason
import java.io.File

internal const val PHONE = "w360dp-h792dp-port-xhdpi"
internal const val SMALL_PHONE = "w320dp-h568dp-xhdpi"
internal const val PHONE_ON_ITS_SIDE = "w800dp-h360dp-land-xhdpi"
internal const val TABLET = "w1280dp-h800dp-land-xhdpi"

/** Pictures for people to look at, in build/screenshots. They are not compared. */
internal fun SemanticsNodeInteraction.savePicture(name: String) {
    val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
    val bitmap = captureToImage().asAndroidBitmap()
    file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
}

/** Answers like Android's sheets, without showing them. A null answer is a closed sheet. */
internal class FakeSheet(var answer: String? = "answer", var fails: Reason? = null) : CredentialSheet {
    override suspend fun googleIdToken(activity: Activity, serverClientId: String) = reply()
    override suspend fun passkeyResponse(activity: Activity, requestJson: String) = reply()
    private fun reply(): String? {
        fails?.let { throw HeroException(it) }
        return answer
    }
}

package com.littleheroes.feature.studio

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.core.graphics.createBitmap
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.littleheroes.core.data.Painting
import com.littleheroes.core.data.StudioKind
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.testing.assertFits
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w360dp-h792dp-port-xhdpi")
class DrawingPageTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val family = FakeHeroServices()
    private val model = StudioViewModel(family) { 1 }

    /** A made-up buddy on paper. */
    private fun drawing(): Bitmap = createBitmap(800, 800).also { sheet ->
        val canvas = Canvas(sheet)
        canvas.drawColor(Color.rgb(246, 243, 235))
        val pen = Paint().apply { style = Paint.Style.STROKE; strokeWidth = 14f; color = Color.rgb(42, 85, 192) }
        canvas.drawOval(230f, 180f, 570f, 560f, pen)
        pen.color = Color.rgb(29, 29, 29)
        canvas.drawCircle(330f, 330f, 24f, pen)
        canvas.drawCircle(470f, 330f, 24f, pen)
        canvas.drawLine(340f, 555f, 330f, 680f, pen)
        canvas.drawLine(460f, 555f, 470f, 680f, pen)
    }

    /** As grey and as soft as a photo of a room. */
    private fun room(): Bitmap = createBitmap(400, 400).also { photo ->
        for (y in 0 until 400) for (x in 0 until 400) photo.setPixel(x, y, Color.rgb(90 + x / 4, 80 + y / 5, 70 + (x + y) / 9))
    }

    private fun open(photo: Bitmap, kind: StudioKind = StudioKind.Toy, idea: String = "") {
        model.start(kind)
        model.typeIdea(idea)
        model.openPhoto(photo)
        compose.setContent {
            LittleHeroesTheme {
                Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    val state by model.state.collectAsStateWithLifecycle()
                    if (state.step == Step.Drawing) DrawingPage(state, model) { model.back() } else Text(state.step.name)
                }
            }
        }
        compose.waitForIdle()
    }

    private fun press(text: String) = compose.onNodeWithText(text).performClick()
    private fun confirm() = compose.onNodeWithText("This is a drawing, with no people in it").performScrollTo().performClick()
    private fun wait(until: () -> Boolean) = compose.waitUntil(20_000) { compose.waitForIdle(); until() }

    private fun savePicture(name: String) {
        compose.waitForIdle()
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
        compose.assertFits(name)
    }

    @Test
    fun `nothing can be made before the parent confirms that it is a drawing`() {
        open(drawing())
        compose.onNodeWithText("Make it 3D").assertIsNotEnabled()
        compose.onNodeWithText("Use as it is").assertIsNotEnabled()
        confirm()
        compose.onNodeWithText("Make it 3D").assertIsEnabled()
        savePicture("drawing-phone-check")
    }

    @Test
    fun `made in 3D, and the drawing itself is there to switch to`() {
        open(drawing(), idea = "a round buddy")
        confirm()
        press("Make it 3D")
        wait { model.state.value.step == Step.Item }
        assertTrue("paintDrawing a round buddy" in family.calls)
        val solid = model.state.value.draft!!.picture
        assertEquals((family.studio.painting as Painting.Made).picture, solid)
        model.show(inThreeD = false)
        assertEquals("/assets/rewards/astro_belt.svg", model.state.value.draft!!.picture)
        model.newPicture()
        wait { model.state.value.step == Step.Item }
        assertEquals(2, family.calls.count { it == "paintDrawing a round buddy" })
        assertEquals(solid, model.state.value.draft!!.picture)
    }

    @Test
    fun `as it is, no picture is sent`() {
        open(drawing())
        confirm()
        press("Use as it is")
        wait { model.state.value.step == Step.Item }
        assertFalse(family.calls.any { it.startsWith("paint") })
        assertEquals("/assets/rewards/astro_belt.svg", model.state.value.draft!!.picture)
        assertNull(model.state.value.versions)
        assertFalse(model.state.value.isDrawn)
    }

    @Test
    fun `a photo that is no drawing is refused, and nothing is sent`() {
        open(room())
        confirm()
        press("Make it 3D")
        wait { model.state.value.isRefused }
        compose.onNodeWithText("Nothing was sent").assertExists()
        assertFalse(family.calls.any { it.startsWith("paint") })
        savePicture("drawing-phone-refused")
        press("Describe it in words instead")
        assertEquals(Step.Idea, model.state.value.step)
        assertNull(model.state.value.photo)
    }

    @Test
    fun `without more pictures the drawing can still be used as it is`() {
        family.studio.painting = Painting.Limit
        open(drawing())
        confirm()
        press("Make it 3D")
        wait { model.state.value.note != null }
        assertEquals(Step.Drawing, model.state.value.step)
        compose.onNodeWithText("No more 3D pictures for now. Try again later or tomorrow, or use the drawing as it is.").assertExists()
    }

    @Test
    @Config(qualifiers = "w1280dp-h800dp-land-hdpi")
    fun `on the small tablet`() {
        open(drawing())
        savePicture("drawing-a9-check")
    }

    @Test
    @Config(qualifiers = "w1408dp-h880dp-land-hdpi")
    fun `on the large tablet`() {
        open(drawing())
        savePicture("drawing-s10-check")
    }

    @Test
    fun `corners stay in the photo and apart from each other`() {
        val all = Rect(0f, 0f, 1f, 1f)
        assertEquals(all, all.moved(0, Offset(-0.5f, -0.5f)))
        assertEquals(Rect(0.8f, 0.8f, 1f, 1f), all.moved(0, Offset(2f, 2f)))
        assertEquals(Rect(0f, 0f, 0.9f, 0.7f), all.moved(3, Offset(-0.1f, -0.3f)))
        assertEquals(Rect(0f, 0.1f, 0.9f, 1f), all.moved(1, Offset(-0.1f, 0.1f)))
    }
}

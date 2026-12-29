package com.littleheroes.widget

import android.app.Activity
import android.appwidget.AppWidgetHostView
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Looper
import android.view.View
import android.widget.FrameLayout
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.core.graphics.createBitmap
import androidx.glance.appwidget.ExperimentalGlanceRemoteViewsApi
import androidx.glance.appwidget.GlanceRemoteViews
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Draws the widgets as a launcher would, in the sizes they get on a phone and on the tablets. */
@OptIn(ExperimentalGlanceRemoteViewsApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class WidgetPicturesTest {
    private fun draw(name: String, size: DpSize, content: @Composable () -> Unit) {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val views = runBlocking { GlanceRemoteViews().compose(activity, size, content = content) }.remoteViews
        val density = activity.resources.displayMetrics.density
        val width = (size.width.value * density).toInt()
        val height = (size.height.value * density).toInt()
        // Lists stay empty in anything but a launcher's own view.
        val home = AppWidgetHostView(activity)
        home.addView(views.apply(activity, home), FrameLayout.LayoutParams(width, height))
        activity.setContentView(home, FrameLayout.LayoutParams(width, height))
        shadowOf(Looper.getMainLooper()).idle()
        home.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY))
        home.layout(0, 0, width, height)
        shadowOf(Looper.getMainLooper()).idle()
        val picture = createBitmap(width, height)
        Canvas(picture).apply { drawColor(Color.GRAY) }.let(home::draw)
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { picture.compress(Bitmap.CompressFormat.PNG, 100, it) }
        assertTrue(file.length() > 0)
    }

    private fun all(look: String) {
        draw("widget_kid_small_$look", DpSize(158.dp, 180.dp)) { KidContent(NEWS, 1, null, NOW) }
        draw("widget_kid_wide_$look", DpSize(332.dp, 180.dp)) { KidContent(NEWS.copy(isLive = false), 1, null, NOW) }
        draw("widget_kid_small_offline_$look", DpSize(158.dp, 180.dp)) { KidContent(NEWS.copy(isLive = false), 1, null, NOW) }
        draw("widget_kid_online_$look", DpSize(332.dp, 180.dp)) { KidContent(NEWS, 1, null, NOW) }
        draw("widget_kid_free_$look", DpSize(332.dp, 180.dp)) { KidContent(NEWS.copy(kids = NEWS.kids.mapValues { it.value.copy(quests = 0, questsLeft = 0) }), 1, null, NOW) }
        draw("widget_kid_new_day_$look", DpSize(332.dp, 180.dp)) { KidContent(NEWS, 1, null, NOW.plusSeconds(18 * 3600)) }
        draw("widget_parent_small_$look", DpSize(158.dp, 180.dp)) { ParentContent(NEWS, NOW) }
        draw("widget_parent_wide_$look", DpSize(332.dp, 194.dp)) { ParentContent(NEWS, NOW) }
        draw("widget_parent_tall_$look", DpSize(332.dp, 376.dp)) { ParentContent(NEWS, NOW) }
        draw("widget_parent_nothing_$look", DpSize(332.dp, 180.dp)) { ParentContent(NEWS.copy(parent = ParentNews(emptyList(), NOW.toEpochMilli())), NOW) }
        draw("widget_parent_offline_$look", DpSize(332.dp, 194.dp)) { ParentContent(NEWS.copy(isLive = false), NOW) }
        draw("widget_fridge_offline_$look", DpSize(332.dp, 376.dp)) { FridgeContent(FRIDGE.copy(isLive = false), null, NOW) }
        draw("widget_parent_tablet_$look", DpSize(500.dp, 266.dp)) { ParentContent(NEWS, NOW) }
        draw("widget_fridge_small_$look", DpSize(300.dp, 160.dp)) { FridgeContent(FRIDGE, null, NOW) }
        draw("widget_fridge_phone_$look", DpSize(332.dp, 376.dp)) { FridgeContent(FRIDGE, null, NOW) }
        draw("widget_fridge_medium_$look", DpSize(500.dp, 266.dp)) { FridgeContent(FRIDGE, null, NOW) }
        draw("widget_fridge_large_$look", DpSize(760.dp, 420.dp)) { FridgeContent(FRIDGE, null, NOW) }
        draw("widget_signed_out_$look", DpSize(158.dp, 180.dp)) { ParentContent(WidgetNews(), NOW) }
    }

    @Test
    @Config(qualifiers = "w411dp-h914dp-port-notnight-xhdpi")
    fun light() = all("light")

    @Test
    @Config(qualifiers = "w411dp-h914dp-port-night-xhdpi")
    fun dark() = all("dark")

    @Test
    @Config(qualifiers = "w411dp-h914dp-port-night-xhdpi", fontScale = 1.5f)
    fun largeText() = all("large")

    @Test
    @Config(qualifiers = "w411dp-h914dp-port-night-xhdpi", fontScale = 2f)
    fun hugeText() = all("huge")
}

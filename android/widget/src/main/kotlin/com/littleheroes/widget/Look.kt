package com.littleheroes.widget

import android.content.Context
import android.content.Intent
import android.text.format.DateUtils
import androidx.annotation.DrawableRes
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.ColorFilter
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalContext
import androidx.glance.action.Action
import androidx.glance.action.clickable
import androidx.glance.appwidget.appWidgetBackground
import androidx.glance.appwidget.cornerRadius
import androidx.glance.background
import androidx.glance.color.ColorProvider
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.ColumnScope
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.semantics.contentDescription
import androidx.glance.semantics.semantics
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextAlign
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import java.text.NumberFormat
import java.time.Instant
import java.time.ZoneId

/** The widgets follow the Home screen's light or dark look, unlike the app, which is always dark. */
internal object Look {
    val back = both(0xFFF6FAF7, 0xFF121D26)
    val card = both(0xFFE6EEEA, 0xFF202B35)
    val text = both(0xFF17211B, 0xFFE4EDF6)
    val soft = both(0xFF46534A, 0xFFBBCBBB)
    val main = both(0xFF006D37, 0xFF54E98A)
    val onMain = both(0xFFFFFFFF, 0xFF003919)
    val side = both(0xFFDBE5DF, 0xFF2B3640)
    val track = both(0xFFC5CEC8, 0xFF3A464F)
    val gold = both(0xFF8A4F00, 0xFFFFB961)

    private fun both(light: Long, dark: Long): ColorProvider = ColorProvider(day = Color(light), night = Color(dark))
}

/** From here on, signs take the place of words that wouldn't fit. */
internal val Context.hasLargeText: Boolean get() = resources.configuration.fontScale >= 1.3f

/** At this size a sentence takes two lines on a phone, and then the rows below it have no room. */
internal val Context.hasHugeText: Boolean get() = resources.configuration.fontScale >= 1.7f

/** The whole widget. A tap beside its buttons is [onTap]. */
@Composable
internal fun Frame(onTap: Action, content: @Composable ColumnScope.() -> Unit) = Column(
    GlanceModifier.fillMaxSize().appWidgetBackground().background(Look.back).cornerRadius(android.R.dimen.system_app_widget_background_radius)
        .padding(horizontal = 14.dp, vertical = 12.dp).clickable(onTap),
    verticalAlignment = Alignment.CenterVertically,
    content = content,
)

@Composable
internal fun Words(
    text: String,
    size: TextUnit = 15.sp,
    color: ColorProvider = Look.text,
    isBold: Boolean = false,
    lines: Int = 1,
    modifier: GlanceModifier = GlanceModifier,
    align: TextAlign = TextAlign.Start,
) = Text(text, modifier, TextStyle(color, size, if (isBold) FontWeight.Bold else FontWeight.Normal, textAlign = align), lines)

@Composable
internal fun Sign(@DrawableRes picture: Int, color: ColorProvider, size: Dp = 20.dp) =
    Image(ImageProvider(picture), null, GlanceModifier.size(size), colorFilter = ColorFilter.tint(color))

/** A round button of at least 48 dp. [spoken] is the whole sentence for TalkBack. */
@Composable
internal fun RoundButton(
    text: String?,
    spoken: String,
    onTap: Action,
    modifier: GlanceModifier = GlanceModifier,
    @DrawableRes sign: Int? = null,
    isMain: Boolean = false,
) {
    val color = if (isMain) Look.onMain else Look.text
    Box(
        modifier.height(48.dp).cornerRadius(24.dp).background(if (isMain) Look.main else Look.side).clickable(onTap)
            .padding(horizontal = 13.dp).semantics { contentDescription = spoken },
        Alignment.Center,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (sign != null) Sign(sign, color, if (text == null) 24.dp else 20.dp)
            if (sign != null && text != null) Spacer(GlanceModifier.width(7.dp))
            if (text != null) Words(text, color = color, isBold = true)
        }
    }
}

/** Nothing about the family: after signing out, and while there is nothing to show yet. */
@Composable
internal fun PlainWidget(title: String, detail: String?, onTap: Action) = Frame(onTap) {
    Column(GlanceModifier.fillMaxSize(), Alignment.CenterVertically, Alignment.CenterHorizontally) {
        Image(ImageProvider(R.drawable.widget_rex), null, GlanceModifier.size(56.dp))
        Spacer(GlanceModifier.height(6.dp))
        Words(title, 18.sp, isBold = true, lines = 3, align = TextAlign.Center)
        if (detail != null) Words(detail, 14.sp, Look.soft, lines = 3, align = TextAlign.Center)
    }
}

@Composable
internal fun OpenTheApp() = LocalContext.current.let { PlainWidget(it.getString(R.string.widget_open), null, openApp(it)) }

internal fun number(value: Long): String = NumberFormat.getIntegerInstance().format(value)

/** "Updated at 7:40 AM", with the date when that was on another day. */
internal fun Context.updatedAt(at: Long, now: Instant): String {
    val here = ZoneId.systemDefault()
    val isToday = Instant.ofEpochMilli(at).atZone(here).toLocalDate() == now.atZone(here).toLocalDate()
    val parts = DateUtils.FORMAT_SHOW_TIME or if (isToday) 0 else DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_ABBREV_MONTH
    return getString(if (isToday) R.string.widget_updated_at else R.string.widget_updated_on, DateUtils.formatDateTime(this, at, parts))
}

/** The app itself, with [where] it should open. */
internal fun Context.appIntent(where: (Intent) -> Intent = { it }): Intent = where(
    (packageManager.getLaunchIntentForPackage(packageName) ?: Intent())
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
)

/** A number behind a small picture. TalkBack hears what is counted. */
@Composable
internal fun WithSign(@DrawableRes sign: Int, text: String, spoken: String, color: ColorProvider) =
    Row(GlanceModifier.semantics { contentDescription = spoken }, verticalAlignment = Alignment.CenterVertically) {
        Sign(sign, color, 18.dp)
        Spacer(GlanceModifier.width(4.dp))
        Words(text, color = color, isBold = true)
    }

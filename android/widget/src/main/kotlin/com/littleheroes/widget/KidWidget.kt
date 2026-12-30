package com.littleheroes.widget

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.text.format.DateUtils
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalContext
import androidx.glance.LocalSize
import androidx.glance.action.Action
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.layout.Alignment
import androidx.glance.layout.Column
import androidx.glance.layout.ContentScale
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.semantics.contentDescription
import androidx.glance.semantics.semantics
import com.littleheroes.core.kid.loadHeroPicture
import com.littleheroes.core.push.PushDestination
import com.littleheroes.widget.window.KidPickActivity
import java.time.Instant
import java.time.ZoneId

/** Small on purpose: Android allows a widget only a little memory for all its pictures together. */
private const val PICTURE_SIDE = 240

/** A kid's day: quests left, points and brushing. A tap opens the quests, Brush opens the battle. */
internal class KidWidget : GlanceAppWidget() {
    override val sizeMode = SizeMode.Responsive(setOf(SMALL, WIDE))

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val widget = GlanceAppWidgetManager(context).getAppWidgetId(id)
        val store = WidgetStore.of(context)
        val start = store.news.value.kidOf(widget)?.picture
        val startPicture = start?.let { loadHeroPicture(context, it, PICTURE_SIDE) }
        provideContent {
            val news by store.news.collectAsState()
            val now by HomeWidgets.drawnAt.collectAsState()
            val url = news.kidOf(widget)?.picture
            val picture by produceState(startPicture.takeIf { url == start }, url) {
                if (url != start) value = url?.let { loadHeroPicture(context, it, PICTURE_SIDE) }
            }
            KidContent(news, widget, picture, now)
        }
    }

    companion object {
        val SMALL = DpSize(110.dp, 110.dp)
        val WIDE = DpSize(250.dp, 110.dp)
    }
}

private fun WidgetNews.kidOf(widget: Int): KidNews? = chosen[widget]?.let(kids::get)

@Composable
internal fun KidContent(news: WidgetNews, widget: Int, picture: Bitmap?, now: Instant) {
    val context = LocalContext.current
    val kidId = news.chosen[widget]
    val kid = news.kidOf(widget)
    when {
        !news.isSignedIn -> OpenTheApp()
        kidId == null -> PlainWidget(context.getString(R.string.widget_choose_kid), null, chooseKid(context, widget))
        kid == null -> OpenTheApp()
        !kid.isToday(now) -> NewDay(kid, now, openApp(context) { PushDestination.openQuests(it, kidId) })
        else -> KidDay(kid, kidId, picture, if (news.isOld(kid.seenAt, now)) context.updatedAt(kid.seenAt, now) else null)
    }
}

/** Today's quests aren't here yet, and yesterday's are over. */
@Composable
internal fun NewDay(kid: KidNews, now: Instant, onTap: Action) {
    val context = LocalContext.current
    val isMorning = now.atZone(ZoneId.of(kid.zone)).hour < 12
    PlainWidget(context.getString(if (isMorning) R.string.widget_good_morning else R.string.widget_hello, kid.name), context.getString(R.string.widget_new_day), onTap)
}

@Composable
private fun KidDay(kid: KidNews, kidId: String, picture: Bitmap?, note: String?) {
    val context = LocalContext.current
    val isWide = LocalSize.current.width >= KidWidget.WIDE.width
    val large = context.hasLargeText
    val huge = context.hasHugeText
    // At the largest text a line of its own for "Updated at" doesn't fit. A sign and the time take its place.
    val tucked = huge && note != null
    Frame(openApp(context) { PushDestination.openQuests(it, kidId) }) {
        Row(GlanceModifier.fillMaxWidth().defaultWeight(), verticalAlignment = Alignment.CenterVertically) {
            HeroPicture(picture, if (!isWide) 44.dp else if (large) 72.dp else 92.dp, kid.name)
            Spacer(GlanceModifier.width(if (isWide) 12.dp else 8.dp))
            Column(GlanceModifier.defaultWeight()) {
                // Large words leave room for one of the two, and the picture still says whose it is.
                if (!isWide && !tucked || !large || note == null && !huge) Words(kid.name, 14.sp, Look.soft)
                Words(
                    context.questsLeft(kid, isWide && !huge, huge), if (isWide) 19.sp else 15.sp, isBold = true, lines = 2,
                    modifier = GlanceModifier.semantics { contentDescription = context.questsLeft(kid, isWide = true) },
                )
                if (isWide) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Points(kid)
                        Spacer(GlanceModifier.width(12.dp))
                        Brushing(kid, isWide = !large)
                    }
                    if (note != null && !tucked) Words(note, 13.sp, Look.soft)
                }
            }
        }
        if (!isWide) {
            // Where there is room for only one, how old the numbers are matters more than the numbers.
            if (tucked) {
                Stale(kid.seenAt, note)
            } else {
                Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Points(kid)
                    Spacer(GlanceModifier.defaultWeight())
                    Brushing(kid, isWide = false)
                }
                if (note != null) Words(note, 13.sp, Look.soft)
            }
        }
        Spacer(GlanceModifier.height(8.dp))
        Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            RoundButton(
                context.getString(R.string.widget_brush), context.getString(R.string.widget_brush_spoken, kid.name),
                openApp(context) { PushDestination.openBrushing(it, kidId) }, GlanceModifier.defaultWeight(), R.drawable.widget_brush, isMain = true,
            )
            if (isWide && tucked) {
                Spacer(GlanceModifier.width(8.dp))
                Stale(kid.seenAt, note)
            }
        }
    }
}

/** A sign for "no connection" and the time of the numbers. TalkBack hears [spoken], the whole sentence. */
@Composable
private fun Stale(at: Long, spoken: String) {
    val time = DateUtils.formatDateTime(LocalContext.current, at, DateUtils.FORMAT_SHOW_TIME)
    WithSign(R.drawable.widget_offline, time, spoken, Look.soft)
}

@Composable
internal fun HeroPicture(picture: Bitmap?, side: Dp, spoken: String? = null) = Image(
    if (picture == null) ImageProvider(R.drawable.widget_rex) else ImageProvider(picture), spoken,
    GlanceModifier.size(side).cornerRadius(if (picture == null) 0.dp else side / 4), ContentScale.Fit,
)

@Composable
private fun Points(kid: KidNews) = WithSign(
    R.drawable.widget_star, number(kid.goldPoints),
    LocalContext.current.resources.getQuantityString(R.plurals.widget_points, kid.goldPoints.toInt(), number(kid.goldPoints)),
    Look.gold,
)

@Composable
private fun Brushing(kid: KidNews, isWide: Boolean) {
    val all = LocalContext.current.resources.getQuantityString(R.plurals.widget_brushing_days, kid.brushingDays, kid.brushingDays)
    WithSign(
        R.drawable.widget_brush, if (isWide) all else kid.brushingDays.toString(),
        LocalContext.current.resources.getQuantityString(R.plurals.widget_brushing_days_spoken, kid.brushingDays, kid.brushingDays), Look.text,
    )
}

private fun Context.questsLeft(kid: KidNews, isWide: Boolean, huge: Boolean = false): String = when {
    kid.quests == 0 -> getString(if (huge) R.string.widget_no_quests_short else R.string.widget_no_quests)
    kid.questsLeft == 0 -> getString(if (isWide) R.string.widget_all_done else R.string.widget_all_done_short)
    else -> resources.getQuantityString(if (isWide) R.plurals.widget_quests_left else R.plurals.widget_quests_left_short, kid.questsLeft, kid.questsLeft)
}

internal fun openApp(context: Context, where: (Intent) -> Intent = { it }): Action = actionStartActivity(context.appIntent(where))

private fun chooseKid(context: Context, widget: Int): Action =
    actionStartActivity(Intent(context, KidPickActivity::class.java).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widget))

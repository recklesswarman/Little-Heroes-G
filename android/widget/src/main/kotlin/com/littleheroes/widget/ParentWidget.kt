package com.littleheroes.widget

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.LocalContext
import androidx.glance.LocalSize
import androidx.glance.action.Action
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.lazy.LazyColumn
import androidx.glance.appwidget.lazy.items
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.ColumnScope
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import com.littleheroes.core.push.PushDestination
import com.littleheroes.widget.window.WidgetAsk
import com.littleheroes.widget.window.windowIntent
import java.time.Instant
import kotlin.math.abs

/** What waits for a parent. The buttons open a small window; the widget itself never answers anything. */
internal class ParentWidget : GlanceAppWidget() {
    override val sizeMode = SizeMode.Responsive(setOf(SMALL, WIDE, FULL))

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val store = WidgetStore.of(context)
        provideContent {
            val news by store.news.collectAsState()
            val now by HomeWidgets.drawnAt.collectAsState()
            ParentContent(news, now)
        }
    }

    companion object {
        val SMALL = DpSize(110.dp, 110.dp)
        val WIDE = DpSize(250.dp, 110.dp)

        /** High enough for a request between the title and Approve all. */
        val FULL = DpSize(250.dp, 176.dp)
    }
}

@Composable
internal fun ParentContent(news: WidgetNews, now: Instant) {
    val parent = news.parent
    if (!news.isSignedIn || !news.isParentDevice || parent == null) return OpenTheApp()
    val context = LocalContext.current
    val count = parent.requests.size
    val size = LocalSize.current
    Frame(openApp(context) { PushDestination.openInbox(it) }) {
        if (size.width < ParentWidget.WIDE.width) {
            Column(GlanceModifier.fillMaxWidth().defaultWeight()) {
                Words(count.toString(), 36.sp, isBold = true)
                Words(context.resources.getQuantityString(R.plurals.widget_requests_waiting, count), 14.sp, Look.soft, lines = 2)
            }
            MessageButton(GlanceModifier.fillMaxWidth(), context.hasLargeText)
            return@Frame
        }
        Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            val title = if (count == 0) context.getString(R.string.widget_nothing_waiting) else context.resources.getQuantityString(R.plurals.widget_waiting, count, count)
            Words(title, 19.sp, isBold = true, lines = 2, modifier = GlanceModifier.defaultWeight())
            Spacer(GlanceModifier.width(8.dp))
            MessageButton(GlanceModifier, context.hasLargeText)
        }
        when {
            !news.isLive && count > 0 -> Tidings(R.drawable.widget_offline, context.getString(if (context.hasHugeText) R.string.widget_offline_short else R.string.widget_offline), context.updatedAt(parent.seenAt, now), isGood = false)
            count == 0 -> Tidings(R.drawable.widget_check, context.getString(R.string.widget_caught_up), context.updatedAt(parent.seenAt, now), isGood = true)
            else -> {
                Spacer(GlanceModifier.height(6.dp))
                LazyColumn(GlanceModifier.fillMaxWidth().defaultWeight()) {
                    items(parent.requests, { it.id.hashCode().toLong() }) { Request(it) }
                }
                if (count > 1 && size.height >= ParentWidget.FULL.height) {
                    val all = context.getString(R.string.widget_approve_all, count)
                    Spacer(GlanceModifier.height(6.dp))
                    RoundButton(all, all, ask(context, WidgetAsk.ApproveAll), GlanceModifier.fillMaxWidth(), isMain = true)
                }
            }
        }
    }
}

@Composable
private fun MessageButton(modifier: GlanceModifier, isShort: Boolean) {
    val context = LocalContext.current
    RoundButton(
        if (isShort) null else context.getString(R.string.widget_message), context.getString(R.string.widget_message_spoken),
        ask(context, WidgetAsk.Message), modifier, R.drawable.widget_send,
    )
}

/** Why there is no list to answer. */
@Composable
private fun ColumnScope.Tidings(sign: Int, text: String, note: String, isGood: Boolean) {
    Row(GlanceModifier.fillMaxWidth().defaultWeight(), verticalAlignment = Alignment.CenterVertically) {
        Box(GlanceModifier.size(48.dp).cornerRadius(24.dp).background(if (isGood) Look.main else Look.side), Alignment.Center) {
            Sign(sign, if (isGood) Look.onMain else Look.text, 26.dp)
        }
        Spacer(GlanceModifier.width(12.dp))
        Words(text, 14.sp, Look.soft, lines = 3, modifier = GlanceModifier.defaultWeight())
    }
    Words(note, 13.sp, Look.soft)
}

@Composable
private fun Request(request: RequestNews) {
    val context = LocalContext.current
    val large = context.hasLargeText
    val kid = request.kid ?: context.getString(R.string.widget_a_kid)
    val points = context.getString(if (request.points < 0) R.string.widget_minus_points else R.string.widget_plus_points, number(abs(request.points)))
    // The room below belongs to the row, because a list in a widget has no gaps of its own.
    Column(GlanceModifier.fillMaxWidth().padding(bottom = 6.dp)) {
        Row(
            GlanceModifier.fillMaxWidth().background(Look.card).cornerRadius(18.dp).clickable(openApp(context) { PushDestination.openInbox(it) }).padding(start = 11.dp, top = 5.dp, end = 5.dp, bottom = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(GlanceModifier.defaultWeight()) {
                Words(request.title, isBold = true, lines = 2)
                Row {
                    Words(context.getString(R.string.widget_kid_then, kid), 13.sp, Look.soft)
                    Spacer(GlanceModifier.width(4.dp))
                    Words(points, 13.sp, Look.gold, isBold = true)
                }
            }
            Spacer(GlanceModifier.width(6.dp))
            RoundButton(
                if (large) null else context.getString(R.string.widget_reject), context.getString(R.string.widget_reject_spoken, request.title, kid),
                ask(context, WidgetAsk.Reject(request.id)), sign = R.drawable.widget_close.takeIf { large },
            )
            Spacer(GlanceModifier.width(6.dp))
            RoundButton(
                if (large) null else context.getString(R.string.widget_approve), context.getString(R.string.widget_approve_spoken, request.title, kid),
                ask(context, WidgetAsk.Approve(request.id)), sign = R.drawable.widget_check.takeIf { large }, isMain = true,
            )
        }
    }
}

private fun ask(context: Context, ask: WidgetAsk): Action = actionStartActivity(windowIntent(context, ask))

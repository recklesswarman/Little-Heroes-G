package com.littleheroes.widget

import android.content.Context
import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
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
import androidx.glance.appwidget.LinearProgressIndicator
import androidx.glance.appwidget.SizeMode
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
import androidx.glance.layout.fillMaxHeight
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.semantics.contentDescription
import androidx.glance.semantics.semantics
import com.littleheroes.core.contract.MealType
import com.littleheroes.core.kid.loadHeroPicture
import com.littleheroes.core.push.PushDestination
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale

private const val PICTURE_SIDE = 120

/** The day at a glance for the kid whose tablet it is: chores, what is planned, meals and the family's challenge. */
internal class FridgeWidget : GlanceAppWidget() {
    override val sizeMode = SizeMode.Responsive(setOf(SMALL, MEDIUM, WIDE, LARGE))

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val store = WidgetStore.of(context)
        val start = store.news.value.fridge?.kid?.picture
        val startPicture = start?.let { loadHeroPicture(context, it, PICTURE_SIDE) }
        provideContent {
            val news by store.news.collectAsState()
            val now by HomeWidgets.drawnAt.collectAsState()
            val url = news.fridge?.kid?.picture
            val picture by produceState(startPicture.takeIf { url == start }, url) {
                if (url != start) value = url?.let { loadHeroPicture(context, it, PICTURE_SIDE) }
            }
            FridgeContent(news, picture, now)
        }
    }

    companion object {
        /** Only what is still to do. */
        val SMALL = DpSize(220.dp, 110.dp)
        val MEDIUM = DpSize(250.dp, 180.dp)

        /** Room for the word "waiting". */
        val WIDE = DpSize(440.dp, 180.dp)

        /** Also the calendar, the meals and the challenge. */
        val LARGE = DpSize(440.dp, 360.dp)
    }
}

@Composable
internal fun FridgeContent(news: WidgetNews, picture: Bitmap?, now: Instant) {
    val fridge = news.fridge
    if (!news.isSignedIn || news.isParentDevice || fridge == null) return OpenTheApp()
    val context = LocalContext.current
    val quests = openApp(context) { PushDestination.openQuests(it, fridge.kidId) }
    if (!fridge.kid.isToday(now)) return NewDay(fridge.kid, now, quests)
    val size = LocalSize.current
    val isSmall = size.height < FridgeWidget.MEDIUM.height
    Frame(quests) {
        if (!isSmall) {
            Header(fridge, if (news.isOld(fridge.kid.seenAt, now)) context.updatedAt(fridge.kid.seenAt, now) else null)
            Spacer(GlanceModifier.height(8.dp))
        }
        Column(GlanceModifier.fillMaxWidth().defaultWeight().background(Look.card).cornerRadius(18.dp).padding(horizontal = 12.dp, vertical = 8.dp)) {
            Chores(fridge, picture, isSmall, isWide = size.width >= FridgeWidget.WIDE.width, onTap = quests)
        }
        if (size.width >= FridgeWidget.LARGE.width && size.height >= FridgeWidget.LARGE.height) {
            Spacer(GlanceModifier.height(10.dp))
            Plans(fridge, now)
        }
    }
}

@Composable
private fun Header(fridge: FridgeNews, note: String?) {
    // Beside the weather, "Updated at" is cut short at the largest text. There it gets the whole width.
    val isBelow = LocalContext.current.hasHugeText
    Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(GlanceModifier.defaultWeight()) {
            val pattern = if (LocalSize.current.width >= FridgeWidget.WIDE.width) "EEEE, MMMM d" else "EEE, MMM d"
            Words(LocalDate.parse(fridge.kid.day).format(DateTimeFormatter.ofPattern(pattern, Locale.US)), 17.sp, isBold = true)
            if (note != null && !isBelow) Words(note, 13.sp, Look.soft)
        }
        // Yesterday's forecast says nothing about today.
        val weather = fridge.plans?.takeIf { it.day == fridge.kid.day }?.weather
        weather?.let { LocalContext.current.inWords(it) }?.let { Words("${weather.emoji} $it", 14.sp, Look.soft) }
    }
    if (note != null && isBelow) Words(note, 13.sp, Look.soft)
}

private fun Context.inWords(weather: WeatherNews): String? {
    val label = weather.label.lowercase()
    return when {
        weather.now != null -> getString(R.string.widget_weather_now, weather.now, label)
        weather.high != null -> getString(R.string.widget_weather_high, weather.high, label)
        else -> null
    }
}

@Composable
private fun ColumnScope.Chores(fridge: FridgeNews, picture: Bitmap?, isSmall: Boolean, isWide: Boolean, onTap: Action) {
    val context = LocalContext.current
    val all = fridge.chores
    val done = all.count { it.state == ChoreState.Done }
    Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        HeroPicture(picture, 34.dp)
        Spacer(GlanceModifier.width(8.dp))
        Words(fridge.kid.name, 16.sp, isBold = true, modifier = GlanceModifier.defaultWeight())
        if (all.isNotEmpty()) Words(context.getString(R.string.widget_done_of, number(done.toLong()), number(all.size.toLong())), 15.sp, Look.main, isBold = true)
    }
    if (all.isEmpty()) return Words(context.getString(R.string.widget_no_quests), 15.sp, Look.soft)
    Spacer(GlanceModifier.height(7.dp))
    LinearProgressIndicator(done / all.size.toFloat(), GlanceModifier.fillMaxWidth().height(6.dp), Look.main, Look.track)
    Spacer(GlanceModifier.height(5.dp))
    val columns = if (isSmall || context.hasLargeText) 1 else 2
    val shown = when {
        isSmall -> all.filter { it.state == ChoreState.ToDo }
        // One long list starts with what is left. Beside each other, both can be seen at once.
        columns == 1 -> all.sortedByDescending { it.state }
        else -> all
    }
    if (shown.isEmpty()) {
        val isAllDone = done == all.size
        return Words(context.getString(if (isAllDone) R.string.widget_all_done else R.string.widget_rest_waits), 15.sp, Look.soft, lines = 2)
    }
    // Two columns are each read from top to bottom. Large words need the whole width.
    val high = (shown.size + columns - 1) / columns
    LazyColumn(GlanceModifier.fillMaxWidth().defaultWeight()) {
        items((0 until high).toList()) { row ->
            // A tap on a list doesn't reach the widget behind it.
            Row(GlanceModifier.fillMaxWidth().clickable(onTap), verticalAlignment = Alignment.CenterVertically) {
                Chore(shown[row], isWide, GlanceModifier.defaultWeight())
                if (columns == 2) {
                    Spacer(GlanceModifier.width(10.dp))
                    shown.getOrNull(row + high)?.let { Chore(it, isWide, GlanceModifier.defaultWeight()) } ?: Spacer(GlanceModifier.defaultWeight())
                }
            }
        }
    }
}

@Composable
private fun Chore(chore: ChoreNews, isWide: Boolean, modifier: GlanceModifier) {
    val context = LocalContext.current
    val spoken = when (chore.state) {
        ChoreState.Done -> R.string.widget_chore_done
        ChoreState.Waiting -> R.string.widget_chore_waiting
        ChoreState.ToDo -> R.string.widget_chore_to_do
    }
    Row(modifier.padding(vertical = 4.dp).semantics { contentDescription = context.getString(spoken, chore.title) }, verticalAlignment = Alignment.CenterVertically) {
        when (chore.state) {
            ChoreState.Done -> Box(GlanceModifier.size(22.dp).cornerRadius(11.dp).background(Look.main), Alignment.Center) { Sign(R.drawable.widget_check, Look.onMain, 16.dp) }
            ChoreState.Waiting -> Sign(R.drawable.widget_clock, Look.gold, 22.dp)
            ChoreState.ToDo -> Sign(R.drawable.widget_ring, Look.soft, 22.dp)
        }
        Spacer(GlanceModifier.width(7.dp))
        Words(chore.title, 14.sp, if (chore.state == ChoreState.Done) Look.soft else Look.text, lines = 2, modifier = GlanceModifier.defaultWeight())
        if (isWide && chore.state == ChoreState.Waiting) Words(context.getString(R.string.widget_waiting_word), 13.sp, Look.soft)
    }
}

private class Card(val sign: Int, val title: Int, val lines: List<Pair<String, String>>)

/** Only the parts that there is something to show for. */
@Composable
private fun Plans(fridge: FridgeNews, now: Instant) {
    val context = LocalContext.current
    val plans = fridge.plans ?: return
    val today = fridge.kid.day
    val hour = now.atZone(ZoneId.of(fridge.kid.zone)).hour
    val cards = listOf(
        Card(R.drawable.widget_calendar, R.string.widget_next_up, plans.nextEvents(today).take(2).map { it.title to context.whenIs(it, today, fridge.kid.name) }),
        Card(R.drawable.widget_meals, R.string.widget_meals, plans.nextMeals(today, hour).take(2).map { it.title to context.whenIs(it, today) }),
        Card(R.drawable.widget_flag, R.string.widget_challenge, listOf(plans.challenge to plans.challengeDetail)),
    ).filter { it.lines.isNotEmpty() }
    Row(GlanceModifier.fillMaxWidth().height(if (context.hasLargeText) 176.dp else 124.dp)) {
        cards.forEachIndexed { index, card ->
            if (index > 0) Spacer(GlanceModifier.width(10.dp))
            PlanCard(card, GlanceModifier.defaultWeight().fillMaxHeight())
        }
    }
}

@Composable
private fun PlanCard(card: Card, modifier: GlanceModifier) = Column(modifier.background(Look.card).cornerRadius(18.dp).padding(horizontal = 12.dp, vertical = 9.dp)) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Sign(card.sign, Look.main, 18.dp)
        Spacer(GlanceModifier.width(6.dp))
        Words(LocalContext.current.getString(card.title), 14.sp, Look.main, isBold = true)
    }
    card.lines.forEach { (title, detail) ->
        Spacer(GlanceModifier.height(4.dp))
        Words(title, 14.sp, isBold = true)
        Words(detail, 12.sp, Look.soft, lines = if (card.lines.size == 1) 3 else 1)
    }
}

/** "Tomorrow, Juniper" or "Friday, 6:30 PM, everyone". */
private fun Context.whenIs(event: EventNews, today: String, kid: String): String {
    val day = when (event.day) {
        today -> getString(R.string.widget_today)
        tomorrow(today) -> getString(R.string.widget_tomorrow)
        else -> LocalDate.parse(event.day).dayOfWeek.getDisplayName(TextStyle.FULL, Locale.US)
    }
    return listOfNotNull(day, event.time, if (event.isForEveryone) getString(R.string.widget_everyone) else kid).joinToString()
}

private fun Context.whenIs(meal: MealNews, today: String): String {
    val type = getString(
        when (meal.type) {
            MealType.Breakfast -> if (meal.isAtSchool) R.string.widget_school_breakfast else R.string.widget_breakfast
            MealType.Lunch -> if (meal.isAtSchool) R.string.widget_school_lunch else R.string.widget_lunch
            MealType.Dinner -> R.string.widget_dinner
            MealType.Snack -> R.string.widget_snack
        },
    )
    return getString(if (meal.day == today) R.string.widget_meal_today else R.string.widget_meal_tomorrow, type)
}

private fun tomorrow(today: String) = LocalDate.parse(today).plusDays(1).toString()

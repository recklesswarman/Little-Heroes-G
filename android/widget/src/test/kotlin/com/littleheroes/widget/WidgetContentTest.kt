package com.littleheroes.widget

import android.content.Context
import androidx.compose.ui.unit.DpSize
import androidx.glance.appwidget.testing.unit.GlanceAppWidgetUnitTest
import androidx.glance.appwidget.testing.unit.runGlanceAppWidgetUnitTest
import androidx.glance.testing.unit.hasContentDescription
import androidx.glance.testing.unit.hasText
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.time.Instant
import kotlin.time.Duration.Companion.seconds

/** The first test of a run draws slowly on a busy computer, and Glance gives up after 2 seconds. */
internal val PATIENCE = 30.seconds

/** December 25, 2026, 1 PM in New York. */
internal val NOW: Instant = Instant.parse("2026-12-25T18:00:00Z")

internal val JUNIPER = KidNews("Juniper", null, "2026-12-25", "America/New_York", 5, 3, 140, 5, NOW.toEpochMilli())

internal val REQUESTS = listOf(
    RequestNews("req_1", "Make the bed", "Juniper", 10),
    RequestNews("req_2", "30 minutes of screen", "Otis", -50),
    RequestNews("req_3", "Feed the cat", "Otis", 5),
    RequestNews("req_4", "Set the table", "Juniper", 10),
)

internal val NEWS = WidgetNews("f", isParentDevice = true, mapOf(1 to "hero_1"), mapOf("hero_1" to JUNIPER), ParentNews(REQUESTS, NOW.toEpochMilli()), isLive = true)

@RunWith(RobolectricTestRunner::class)
class WidgetContentTest {
    private val context: Context = RuntimeEnvironment.getApplication()

    private fun kid(size: DpSize = KidWidget.WIDE, news: WidgetNews = NEWS, now: Instant = NOW, check: GlanceAppWidgetUnitTest.() -> Unit) = runGlanceAppWidgetUnitTest(PATIENCE) {
        setContext(context)
        setAppWidgetSize(size)
        provideComposable { KidContent(news, 1, null, now) }
        check()
    }

    private fun parent(size: DpSize = ParentWidget.FULL, news: WidgetNews = NEWS, check: GlanceAppWidgetUnitTest.() -> Unit) = runGlanceAppWidgetUnitTest(PATIENCE) {
        setContext(context)
        setAppWidgetSize(size)
        provideComposable { ParentContent(news, NOW) }
        check()
    }

    private fun GlanceAppWidgetUnitTest.shows(vararg texts: String) = texts.forEach { onAllNodes(hasText(it))[0].assertExists() }
    private fun GlanceAppWidgetUnitTest.hides(vararg texts: String) = texts.forEach { onNode(hasText(it)).assertDoesNotExist() }

    private fun with(kid: KidNews) = NEWS.copy(kids = mapOf("hero_1" to kid))

    @Test
    fun `a kid's day, wide and small`() {
        kid { shows("Juniper", "3 quests left today", "140", "5 days in a row", "Brush"); hides("Updated") }
        kid(KidWidget.SMALL) { shows("Juniper", "3 left", "140", "Brush"); hides("days in a row") }
    }

    @Test
    fun `everything done, one left, and none at all`() {
        kid(news = with(JUNIPER.copy(questsLeft = 0))) { shows("All quests done!") }
        kid(news = with(JUNIPER.copy(questsLeft = 1))) { shows("1 quest left today") }
        kid(news = with(JUNIPER.copy(quests = 0, questsLeft = 0))) { shows("No quests today") }
    }

    @Test
    fun `a new day never shows yesterday's quests`() {
        kid(now = Instant.parse("2026-12-26T12:00:00Z")) { shows("Good morning, Juniper!"); hides("quests left", "140") }
        kid(now = Instant.parse("2026-12-26T20:00:00Z")) { shows("Hello, Juniper!"); hides("quests left") }
    }

    @Test
    fun `without a connection it says when it was updated`() {
        kid(news = NEWS.copy(isLive = false)) { shows("3 quests left today", "Updated at") }
        parent(news = NEWS.copy(isLive = false)) { shows("4 waiting", "offline", "Updated at"); hides("Approve all", "Make the bed") }
    }

    @Test
    @Config(fontScale = 2f)
    fun `very large text without a connection shows a sign and the time, and TalkBack hears the sentence`() {
        listOf(KidWidget.WIDE, KidWidget.SMALL).forEach { size ->
            kid(size, news = NEWS.copy(isLive = false)) {
                shows("3 left", "Brush")
                hides("Updated at")
                onNode(hasContentDescription("Updated at")).assertExists()
            }
        }
    }

    @Test
    fun `after signing out only the app's name is left`() {
        kid(news = WidgetNews(isParentDevice = true)) { shows("Open Little Heroes"); hides("Juniper", "Brush") }
        parent(news = WidgetNews(isParentDevice = true)) { shows("Open Little Heroes"); hides("waiting", "Message") }
    }

    @Test
    fun `a parent's widget shows nothing while a kid has the phone`() =
        parent(news = NEWS.copy(isParentDevice = false)) { shows("Open Little Heroes"); hides("waiting", "Make the bed", "Reject") }

    @Test
    fun `a widget without a kid asks for one`() = kid(news = NEWS.copy(chosen = emptyMap())) { shows("Choose a kid") }

    @Test
    fun `requests with their buttons, and everything at once`() = parent {
        shows("4 waiting", "Make the bed", "+10 points", "30 minutes of screen", "\u221250 points", "Feed the cat", "Set the table", "Approve all 4", "Message")
        onNode(hasContentDescription("Reject 30 minutes of screen for Otis")).assertExists()
        onNode(hasContentDescription("Approve Make the bed for Juniper")).assertExists()
    }

    @Test
    fun `only the number on a small widget`() = parent(ParentWidget.SMALL) { shows("4", "requests waiting", "Message"); hides("Approve all", "Reject") }

    @Test
    fun `one request needs no Approve all`() =
        parent(news = NEWS.copy(parent = ParentNews(REQUESTS.take(1), 0))) { shows("1 waiting", "Make the bed"); hides("Approve all") }

    @Test
    fun `nothing waits`() = parent(news = NEWS.copy(parent = ParentNews(emptyList(), NOW.toEpochMilli()))) { shows("Nothing waiting", "All caught up", "Updated at") }

    @Test
    @Config(fontScale = 1.5f)
    fun `large text has signs in place of words, and TalkBack still hears them`() = parent {
        shows("4 waiting", "Make the bed")
        onNode(hasText("Reject")).assertDoesNotExist()
        onNode(hasContentDescription("Reject Feed the cat for Otis")).assertExists()
        onNode(hasContentDescription("Send the kids a message")).assertExists()
    }

    @Test
    @Config(fontScale = 2f)
    fun `very large text leaves room for the points, and TalkBack still hears the whole sentence`() = kid {
        shows("3 left", "140", "Brush")
        hides("quests left today", "Juniper")
        onNode(hasContentDescription("3 quests left today")).assertExists()
    }

    @Test
    @Config(fontScale = 2f)
    fun `very large text without quests leaves the same room`() =
        kid(news = with(JUNIPER.copy(quests = 0, questsLeft = 0))) {
            shows("No quests", "140", "Brush")
            hides("Juniper")
            onNode(hasContentDescription("No quests today")).assertExists()
        }
}

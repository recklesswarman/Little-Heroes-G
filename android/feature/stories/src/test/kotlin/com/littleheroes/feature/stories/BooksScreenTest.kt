package com.littleheroes.feature.stories

import android.graphics.Bitmap
import android.os.Looper
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import coil3.ColorImage
import coil3.ImageLoader
import coil3.SingletonImageLoader
import coil3.annotation.DelicateCoilApi
import coil3.decode.DataSource
import coil3.intercept.Interceptor
import coil3.request.SuccessResult
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidNavigator
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.testing.assertReachable
import java.io.File
import java.time.Duration
import kotlinx.coroutines.flow.update
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@OptIn(DelicateCoilApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = WIDE)
class BooksScreenTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val family = FakeHeroServices()

    /** Plain colors for covers, so the tests need no internet. */
    @Before
    fun fakeCovers() = SingletonImageLoader.setUnsafe(
        ImageLoader.Builder(RuntimeEnvironment.getApplication())
            .components {
                add(
                    Interceptor { chain ->
                        val request = chain.request
                        SuccessResult(ColorImage(colors[request.data.hashCode().mod(colors.size)], 400, 300), request, DataSource.MEMORY)
                    },
                )
            }
            .build(),
    )

    @After
    fun forgetCovers() = SingletonImageLoader.reset()

    private val colors = listOf(0xFF2B3F8F, 0xFFFFB961, 0xFF55C4A0, 0xFF6B4FA8, 0xFFE2674F).map { it.toInt() }
    private val books get() = family.kid.pictureBooks
    private val opened = mutableListOf<KidPlace>()

    private val nav = object : KidNavigator {
        override fun open(place: KidPlace) {
            opened += place
        }
        override fun back() = Unit
        override fun isReady(area: KidArea) = true
        override fun openParents() = Unit
    }

    private fun show(place: KidPlace = booksPlace, services: HeroServices = family) {
        compose.activityRule.scenario.onActivity {
            it.setContent {
                LittleHeroesTheme { Surface(Modifier.fillMaxSize()) { storiesEntry.content(KidScope(services, family.kid.juniper, nav), place.detail) } }
            }
        }
        compose.waitForIdle()
    }

    private fun scrollTo(text: String) = compose.onNode(hasScrollToNodeAction()).performScrollToNode(hasText(text))
    private fun choice(text: String) = compose.onNode(hasText(text) and isSelectable())

    private fun picture(name: String) {
        compose.assertReachable(name)
        repeat(6) {
            Thread.sleep(50)
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(50))
            compose.waitForIdle()
        }
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        val bitmap = compose.onRoot().captureToImage().asAndroidBitmap()
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun aKidPicksABook() {
        show()
        picture("books-wide")
        choice("All books").assertIsSelected()
        choice("1, just starting").performClick()
        choice("1, just starting").assertIsSelected()
        scrollTo("Too Big! Too Small!")
        compose.onNodeWithText("Words and pictures by Lavanya Karthik. Pratham Books.").assertExists()
        compose.onNodeWithText("Ammachi's Amazing Machines").assertDoesNotExist()
        compose.onNodeWithContentDescription("Save Too Big! Too Small! on my shelf").performClick()
        compose.onNodeWithContentDescription("Take Too Big! Too Small! off my shelf").assertIsOn()
        compose.onNodeWithContentDescription("Open Too Big! Too Small!").performClick()
        val slug = "16411-too-big-too-small"
        assertEquals(listOf(bookPlace(slug)), opened)
        assertEquals(listOf("chooseLevel 1", "setSaved $slug true", "opened $slug"), family.calls)
    }

    @Test
    @Config(sdk = [36], qualifiers = TALL)
    fun itFitsUpright() {
        show()
        picture("books-tall")
        choice("Space and dinosaurs").performClick()
        compose.onNodeWithText("My shelf").assertIsDisplayed()
        picture("books-interests-tall")
    }

    @Test
    @Config(sdk = [36], qualifiers = "w700dp-h1000dp-port-mdpi")
    fun largeTextStillFits() {
        RuntimeEnvironment.setFontScale(1.6f)
        show()
        picture("books-large-text")
    }

    @Test
    fun aBlockedTopicHidesBooksEverywhereAndTellsTheParentsOnce() {
        books.library.update { it.copy(blockedTopics = listOf("moon")) }
        show()
        compose.onNodeWithText("The Night the Moon Went Missing").assertDoesNotExist()
        compose.onNodeWithText("Goodnight, Tinku!").assertIsDisplayed()
        choice("2, learning words").performClick()
        assertEquals(1, family.calls.count { it == "hidBooks" })
    }

    @Test
    fun moreBooksComeFromTheInternet() {
        show()
        scrollTo("More books")
        compose.onNodeWithText("More books").performClick()
        compose.waitForIdle()
        scrollTo("A Quiet Kite")
        compose.onNodeWithText("Words by A. Writer. Pratham Books.").assertExists()
        compose.onNodeWithText("More books").assertDoesNotExist()
    }

    @Test
    fun withoutInternetTheShelfStays() {
        books.onTheWeb = null
        show()
        scrollTo("More books")
        compose.onNodeWithText("More books").performClick()
        compose.waitForIdle()
        scrollTo("More books need the internet. The books here are still yours to pick from.")
        compose.onNodeWithText("More books").assertExists()
    }

    @Test
    fun whenNothingFitsAKidGetsTheirOwnBooksBack() {
        books.library.update { it.copy(interests = listOf("submarines")) }
        show()
        choice("Submarines").performClick()
        compose.onNodeWithText("No books here right now").assertIsDisplayed()
        compose.onNodeWithText("Show my books").performClick()
        compose.onNodeWithText("No books here right now").assertDoesNotExist()
    }

    private fun webView(): WebView? {
        var found: WebView? = null
        fun look(view: android.view.View) {
            if (view is WebView) found = view
            if (view is android.view.ViewGroup) (0 until view.childCount).forEach { look(view.getChildAt(it)) }
        }
        compose.runOnUiThread { look(compose.activity.window.decorView) }
        return found
    }

    @Test
    fun aBookOpensInItsOwnReader() {
        assertTrue(storiesEntry.fullScreen(bookPlace("10118-ammachi-s-amazing-machines").detail))
        assertFalse(storiesEntry.fullScreen(booksPlace.detail))
        show(bookPlace("10118-ammachi-s-amazing-machines"))
        compose.onNodeWithText("Ammachi's Amazing Machines").assertIsDisplayed()
        compose.onNodeWithText("Only this book can open here").assertIsDisplayed()
        val view = webView()!!
        assertEquals("https://storyweaver.org.in/en/stories/10118-ammachi-s-amazing-machines?mode=readalong", shadowOf(view).lastLoadedUrl)
        assertFalse(view.settings.allowFileAccess || view.settings.allowContentAccess || view.settings.supportMultipleWindows())
        compose.runOnUiThread { shadowOf(view).webViewClient.onPageFinished(view, "") }
        compose.onNodeWithContentDescription("Opening the book").assertDoesNotExist()
        picture("book-wide")
    }

    @Test
    fun aBookNeedsTheInternet() {
        family.kid.online.value = false
        show(bookPlace("26-x"))
        compose.onNode(hasContentDescription("Opening the book")).assertIsDisplayed()
        show(bookPlace("16411-too-big-too-small"))
        compose.onNodeWithText("This book needs the internet").assertIsDisplayed()
        assertEquals(null, webView())
        picture("book-offline-wide")
        compose.onNodeWithText("Saved stories").performClick()
        assertEquals(KidPlace(KidArea.Stories), opened.single())
        family.kid.online.value = true
        compose.onNodeWithText("Try again").performClick()
        compose.waitForIdle()
        assertTrue(webView() != null)
    }

    @Test
    fun aBookAboutABlockedTopicDoesNotOpen() {
        books.library.update { it.copy(blockedTopics = listOf("moon")) }
        show(bookPlace(books.library.value.shelf.saved.single()))
        compose.onNodeWithText("This book is tucked away").assertIsDisplayed()
        assertEquals(null, webView())
    }

    /** One page: it only moves up and down, and nothing scrolls inside it. */
    private fun assertOnePage() {
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.HorizontalScrollAxisRange)).assertCountEquals(0)
        val pages = compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange)).fetchSemanticsNodes().size
        assertTrue("$pages parts scroll", pages <= 1)
    }

    private fun onAPhone(shape: String) {
        show()
        assertOnePage()
        picture("books-$shape")
        scrollTo("Too Big! Too Small!")
        compose.onNodeWithText("Too Big! Too Small!").assertIsDisplayed()
    }

    @Test
    @Config(sdk = [36], qualifiers = "w360dp-h792dp-port-mdpi")
    fun aPhoneShowsOnePage() = onAPhone("phone")

    @Test
    @Config(sdk = [36], qualifiers = "w411dp-h914dp-port-mdpi")
    fun aLargerPhoneShowsOnePage() = onAPhone("large-phone")

    @Test
    @Config(sdk = [36], qualifiers = "w792dp-h360dp-land-mdpi")
    fun aPhoneOnItsSideShowsOnePage() = onAPhone("phone-side")
}

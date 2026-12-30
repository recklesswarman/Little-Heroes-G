package com.littleheroes.app

import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import com.littleheroes.core.testing.assertFits
import com.littleheroes.core.testing.assertReachable
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The kids' pages at the real sizes of the family's two tablets, both ways up. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], application = KidDeviceApplication::class)
class KidTabletsTest {
    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    @Test
    @Config(qualifiers = TAB_A9_PLUS)
    fun tabA9Plus() = walk("a9")

    @Test
    @Config(qualifiers = TAB_A9_PLUS_UPRIGHT)
    fun tabA9PlusUpright() = walk("a9-upright")

    @Test
    @Config(qualifiers = TAB_S10_LITE)
    fun tabS10Lite() = walk("s10")

    @Test
    @Config(qualifiers = TAB_S10_LITE_UPRIGHT)
    fun tabS10LiteUpright() = walk("s10-upright")

    private fun walk(tablet: String) {
        for (name in listOf("Quests", "Map", "Pets", "Shop", "Arcade")) {
            tab(name).performClick()
            check("kid-$name-$tablet")
        }
        tab("Quests").performClick()
        compose.onNodeWithContentDescription("Hero HQ").performClick()
        check("kid-hq-$tablet")
    }

    private fun check(page: String) {
        compose.waitForIdle()
        compose.onRoot().savePicture(page)
        compose.assertReachable(page)
        compose.assertFits(page)
    }

    private fun tab(label: String) = compose.onNode(hasText(label) and isSelectable())
}

/** The parents' tabs at the same sizes. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], application = ParentDeviceApplication::class)
class ParentTabletsTest {
    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    @Test
    @Config(qualifiers = TAB_A9_PLUS)
    fun tabA9Plus() = walk("a9")

    @Test
    @Config(qualifiers = TAB_A9_PLUS_UPRIGHT)
    fun tabA9PlusUpright() = walk("a9-upright")

    @Test
    @Config(qualifiers = TAB_S10_LITE)
    fun tabS10Lite() = walk("s10")

    @Test
    @Config(qualifiers = TAB_S10_LITE_UPRIGHT)
    fun tabS10LiteUpright() = walk("s10-upright")

    private fun walk(tablet: String) {
        for (entry in ParentTab.entries) {
            val name = compose.activity.getString(entry.label)
            compose.onNode(hasText(name) and isSelectable()).performClick()
            compose.waitForIdle()
            compose.onRoot().savePicture("parent-$name-$tablet")
            compose.assertReachable("parent-$name-$tablet")
            compose.assertFits("parent-$name-$tablet")
        }
    }
}

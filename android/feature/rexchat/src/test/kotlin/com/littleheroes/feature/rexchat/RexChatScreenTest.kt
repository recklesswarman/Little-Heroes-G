package com.littleheroes.feature.rexchat

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.Density
import com.littleheroes.core.data.KidProfile
import com.littleheroes.core.data.KidWallet
import com.littleheroes.core.data.RexAction
import com.littleheroes.core.data.RexAnswer
import com.littleheroes.core.data.RexClosedReason
import com.littleheroes.core.data.RexPageTarget
import com.littleheroes.core.data.RexStatus
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidNavigator
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.voice.Ears
import com.littleheroes.core.voice.Heard
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w1024dp-h700dp")
class RexChatScreenTest {
    @get:Rule
    val compose = createComposeRule()

    private class FakeEars(override var canListen: Boolean = false, override var isAllowed: Boolean = false) : Ears {
        override fun listen(onHeard: (Heard) -> Unit) = Unit
        override fun stop(forget: Boolean) = Unit
    }

    private fun openScreen(
        services: FakeHeroServices = FakeHeroServices(),
        ears: Ears = FakeEars(),
        fontScale: Float = 1f,
        onOpen: (KidArea) -> Unit = {},
    ) {
        val nav = object : KidNavigator {
            override fun open(place: KidPlace) = onOpen(place.area)
            override fun back() = Unit
            override fun isReady(area: KidArea) = true
            override fun openParents() = Unit
        }
        val scope = KidScope(services, services.kid.juniper, nav)
        compose.setContent {
            val base = LocalDensity.current
            CompositionLocalProvider(
                LocalRexEars provides ears,
                LocalDensity provides Density(base.density, fontScale = fontScale),
            ) {
                LittleHeroesTheme {
                    RexChatScreen(scope)
                }
            }
        }
    }

    @Test
    fun `shows resting, asleep, and out of talks closed states`() {
        val services = FakeHeroServices()
        services.kid.rexTalk.statusState.value = RexStatus(closed = RexClosedReason.Resting)
        openScreen(services)
        compose.onNodeWithText("Rex is resting").assertIsDisplayed()

        services.kid.rexTalk.statusState.value = RexStatus(closed = RexClosedReason.Asleep, wakeHour = 6)
        compose.onNodeWithText("Rex sleeps until 6 in the morning").assertIsDisplayed()

        services.kid.rexTalk.statusState.value = RexStatus(closed = RexClosedReason.OutOfTalks)
        compose.onNodeWithText("All done talking for today").assertIsDisplayed()
    }

    @Test
    fun `avoided topic shows grown-up note without sending`() {
        val services = FakeHeroServices()
        services.kid.rexTalk.blockedTopics = listOf("spiders")
        openScreen(services)

        compose.onNodeWithText("Type").performClick()
        compose.onNode(hasSetTextAction()).performTextInput("Tell me about spiders")
        compose.onNodeWithText("Send to Rex").performClick()

        compose.onNodeWithText("Some things are better to talk about with a grown-up you trust.").assertIsDisplayed()
        assertEquals(emptyList<String>(), services.kid.rexTalk.sentMessages)
    }

    @Test
    fun `chores left shows brushing as Play only and sends chore once`() {
        val services = FakeHeroServices()
        val opened = mutableListOf<KidArea>()
        openScreen(services, onOpen = { opened += it })

        compose.onNodeWithText("What's left today?").performClick()
        compose.onNodeWithText("Brush teeth").assertIsDisplayed()
        compose.onNodeWithText("Play").performClick()
        assertEquals(listOf(KidArea.Brushing), opened)

        compose.onNodeWithText("Set the table").assertIsDisplayed()
        compose.onAllNodesWithText("I did it!").onFirst().performClick()
        compose.onNodeWithText("Waiting").assertIsDisplayed()
        assertEquals(1, services.calls.count { it == "record task set_table" })
    }

    @Test
    fun `reward asks only after Yes ask`() {
        val services = FakeHeroServices()
        openScreen(services)

        compose.onNodeWithText("Can I have a reward?").performClick()
        compose.onNodeWithText("Yes, ask!").assertIsDisplayed()
        assertEquals(0, services.calls.count { it.startsWith("ask ") })

        compose.onNodeWithText("Not now").performClick()
        assertEquals(0, services.calls.count { it.startsWith("ask ") })

        compose.onNodeWithText("Can I have a reward?").performClick()
        compose.onNodeWithText("Yes, ask!").performClick()
        assertEquals(1, services.calls.count { it.startsWith("ask ") })
    }

    @Test
    fun `reward short shows progress and chores button`() {
        val services = FakeHeroServices()
        services.kidShop.shop.value = services.kidShop.shop.value.copy(points = 20)
        openScreen(services)

        compose.onNodeWithText("Can I have a reward?").performClick()
        compose.onNodeWithText("See my chores").performScrollTo().assertIsDisplayed()
    }

    @Test
    fun `open page card navigates only on tap`() {
        val services = FakeHeroServices()
        val opened = mutableListOf<KidArea>()
        services.kid.rexTalk.nextAnswer = {
            RexAnswer.Reply("Brushing time! Let's go beat a villain.", listOf(RexAction.OpenPage(RexPageTarget.Brushing)))
        }
        openScreen(services, onOpen = { opened += it })

        compose.onNodeWithText("Type").performClick()
        compose.onNode(hasSetTextAction()).performTextInput("I want to brush")
        compose.onNodeWithText("Send to Rex").performClick()

        assertEquals(emptyList<KidArea>(), opened)
        compose.onNodeWithText("Let's go brush!").performClick()
        assertEquals(listOf(KidArea.Brushing), opened)
    }

    @Test
    fun `offline shows retry and hear a cheer`() {
        val services = FakeHeroServices()
        services.kid.online.value = false
        openScreen(services)

        compose.onNodeWithText("Type").performClick()
        compose.onNode(hasSetTextAction()).performTextInput("Hello!")
        compose.onNodeWithText("Send to Rex").performClick()

        compose.onNodeWithText("Rex can't talk right now").assertIsDisplayed()
        compose.onNodeWithText("Hear a cheer").performClick()
        compose.onNodeWithText("Try again").assertIsDisplayed()
    }

    @Test
    fun `mic off shows fallback and typing still works`() {
        val services = FakeHeroServices()
        openScreen(services, ears = FakeEars(canListen = false))

        compose.onNodeWithText("Talk to Rex").performClick()
        compose.onNodeWithText("The microphone is off").assertIsDisplayed()
        compose.onNodeWithText("Type to Rex").performClick()
        compose.onNodeWithText("Send to Rex").assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = "w360dp-h792dp")
    fun `large text renders cleanly`() {
        openScreen(fontScale = 1.6f)
        compose.onNodeWithText("What's left today?").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Talk to Rex").assertIsDisplayed()
    }

    @Test
    fun `switching kid clears previous kid conversation`() {
        val services = FakeHeroServices()
        val nav = object : KidNavigator {
            override fun open(place: KidPlace) = Unit
            override fun back() = Unit
            override fun isReady(area: KidArea) = true
            override fun openParents() = Unit
        }
        val currentKid = androidx.compose.runtime.mutableStateOf<KidProfile>(services.kid.juniper)
        compose.setContent {
            CompositionLocalProvider(LocalRexEars provides FakeEars()) {
                LittleHeroesTheme {
                    androidx.compose.runtime.key(currentKid.value.id) {
                        RexChatScreen(KidScope(services, currentKid.value, nav))
                    }
                }
            }
        }
        compose.onNodeWithText("Hi, Juniper! What do you want to talk about?").assertIsDisplayed()
        currentKid.value = services.kid.otis
        compose.onNodeWithText("Hi, Otis! What do you want to talk about?").assertIsDisplayed()
    }
}

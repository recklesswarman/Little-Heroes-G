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
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.KidProfile
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.RexAnswer
import com.littleheroes.core.data.RexCard
import com.littleheroes.core.data.RexDoor
import com.littleheroes.core.data.RexPage
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidNavigator
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.voice.Ears
import com.littleheroes.core.voice.Heard
import kotlinx.coroutines.CompletableDeferred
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
    fun `shows resting, asleep, and all used closed states`() {
        val services = FakeHeroServices()
        services.kid.rex.door.value = RexDoor.Resting
        openScreen(services)
        compose.onNodeWithText("Rex is resting").assertIsDisplayed()

        services.kid.rex.door.value = RexDoor.Asleep
        compose.onNodeWithText("Rex sleeps until 6 in the morning").assertIsDisplayed()

        services.kid.rex.door.value = RexDoor.AllUsed
        compose.onNodeWithText("All done talking for today").assertIsDisplayed()
    }

    @Test
    fun `other topic shows grown-up note and ready questions`() {
        val services = FakeHeroServices()
        services.kid.rex.answer = { _, _ -> RexAnswer.OtherTopic }
        openScreen(services)

        compose.onNodeWithText("Type").performClick()
        compose.onNode(hasSetTextAction()).performTextInput("Tell me about spiders")
        compose.onNodeWithText("Send to Rex").performClick()

        compose.onNodeWithText("Some things are better to talk about with a grown-up you trust.").assertIsDisplayed()
        compose.onNodeWithText("What's left today?").assertIsDisplayed()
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
        compose.onNodeWithText("Movie night").performClick()
        compose.onNodeWithText("Yes, ask!").assertIsDisplayed()
        assertEquals(0, services.calls.count { it.startsWith("ask for ") })

        compose.onNodeWithText("Not now").performClick()
        assertEquals(0, services.calls.count { it.startsWith("ask for ") })

        compose.onNodeWithText("Can I have a reward?").performClick()
        compose.onNodeWithText("Movie night").performClick()
        compose.onNodeWithText("Yes, ask!").performClick()
        assertEquals(1, services.calls.count { it == "ask for movie" })
    }

    @Test
    fun `reward short shows progress and chores button`() {
        val services = FakeHeroServices()
        services.kid.wallet.value = services.kid.wallet.value.copy(goldPoints = 20, heldGoldPoints = 0)
        openScreen(services)

        compose.onNodeWithText("Can I have a reward?").performClick()
        compose.onNodeWithText("Movie night").performClick()
        compose.onNodeWithText("20 of 60 points").assertIsDisplayed()
        compose.onNodeWithText("See my chores").performScrollTo().assertIsDisplayed()
    }

    @Test
    fun `open page card navigates only on tap`() {
        val services = FakeHeroServices()
        val opened = mutableListOf<KidArea>()
        services.kid.rex.answer = { _, _ ->
            RexAnswer.Said("Brushing time! Let's go beat a villain.", RexCard.Page(RexPage.Brushing))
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
    fun `offline shows retry and hear a cheer updates bubble`() {
        val services = FakeHeroServices()
        services.kid.online.value = false
        services.kid.rex.cheers.value = listOf(
            com.littleheroes.core.contract.RexPhrase("c1", "You rock, {name}!", com.littleheroes.core.contract.PhraseKind.Encourage),
        )
        openScreen(services)

        compose.onNodeWithText("Type").performClick()
        compose.onNode(hasSetTextAction()).performTextInput("Hello!")
        compose.onNodeWithText("Send to Rex").performClick()

        compose.onNodeWithText("Rex can't talk right now").assertIsDisplayed()
        compose.onNodeWithText("Hear a cheer").performClick()
        compose.onNodeWithText("You rock, Juniper!").assertIsDisplayed()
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
    fun `switching kid clears previous kid conversation and ignores late reply`() {
        val services = FakeHeroServices()
        val gate = CompletableDeferred<Unit>()
        services.kid.rex.answer = { _, _ ->
            gate.await()
            throw HeroException(Reason.NotAllowed)
        }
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
        compose.onNodeWithText("Type").performClick()
        compose.onNode(hasSetTextAction()).performTextInput("Hello!")
        compose.onNodeWithText("Send to Rex").performClick()

        currentKid.value = services.kid.otis
        gate.complete(Unit)
        compose.onNodeWithText("Hi, Otis! What do you want to talk about?").assertIsDisplayed()
    }
}

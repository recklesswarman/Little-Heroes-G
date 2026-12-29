package com.littleheroes.feature.rexchat

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.Density
import androidx.lifecycle.Lifecycle
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.KidProfile
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.RexAnswer
import com.littleheroes.core.data.RexCard
import com.littleheroes.core.data.RexDoor
import com.littleheroes.core.data.RexPage
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.ReadAloud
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
    val compose = createAndroidComposeRule<androidx.activity.ComponentActivity>()

    private class FakeEars(override var canListen: Boolean = false, override var isAllowed: Boolean = false) : Ears {
        private var onPartial: ((String) -> Unit)? = null
        private var onHeard: ((Heard) -> Unit)? = null
        var stopCount = 0
            private set
        var forgetCount = 0
            private set
        var onListenStart: (() -> Unit)? = null

        override fun listen(onHeard: (Heard) -> Unit) = listen({}, onHeard)

        override fun listen(onPartial: (String) -> Unit, onHeard: (Heard) -> Unit) {
            onListenStart?.invoke()
            this.onPartial = onPartial
            this.onHeard = onHeard
        }

        override fun stop(forget: Boolean) {
            stopCount++
            if (forget) {
                forgetCount++
                onPartial = null
                onHeard = null
            }
        }

        fun emitPartial(text: String) {
            onPartial?.invoke(text)
        }

        fun answer(heard: Heard) {
            val callback = onHeard
            onPartial = null
            onHeard = null
            callback?.invoke(heard)
        }
    }

    private class FakeVoice : ReadAloud {
        override val speaking: String? = null
        val events = mutableListOf<String>()
        override fun speak(text: String) {
            events += "speak:$text"
        }

        override fun stop() {
            events += "stop"
        }
    }

    private fun openScreen(
        services: FakeHeroServices = FakeHeroServices(),
        ears: Ears = FakeEars(),
        voice: ReadAloud = FakeVoice(),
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
                LocalReadAloud provides voice,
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
    fun `cant listen shows device message and typing still works`() {
        val services = FakeHeroServices()
        openScreen(services, ears = FakeEars(canListen = false))

        compose.onNodeWithText("Talk to Rex").performClick()
        compose.onNodeWithText("Rex can't hear on this device").assertIsDisplayed()
        compose.onNodeWithText("Tapping and typing still work!").assertIsDisplayed()
        compose.onAllNodesWithText("The microphone is off").assertCountEquals(0)
        compose.onNodeWithText("Type to Rex").performClick()
        compose.onNodeWithText("Send to Rex").assertIsDisplayed()
    }

    @Test
    fun `not allowed shows microphone off message`() {
        val services = FakeHeroServices()
        val ears = FakeEars(canListen = true, isAllowed = true)
        openScreen(services, ears = ears)

        compose.onNodeWithText("Talk to Rex").performClick()
        compose.runOnUiThread { ears.answer(Heard.NotAllowed) }
        compose.onNodeWithText("The microphone is off").assertIsDisplayed()
    }

    @Test
    fun `im done waits for speech result after stop and sends it`() {
        val services = FakeHeroServices()
        val sent = mutableListOf<String>()
        services.kid.rex.answer = { msg, _ ->
            sent += msg
            RexAnswer.Said("I heard you!", null)
        }
        val voice = FakeVoice()
        val ears = FakeEars(canListen = true, isAllowed = true)
        ears.onListenStart = { voice.events += "listen" }
        openScreen(services, ears = ears, voice = voice)

        compose.onNodeWithText("Talk to Rex").performClick()
        assertEquals(listOf("stop", "listen"), voice.events)

        compose.runOnUiThread { ears.emitPartial("Hello") }
        compose.onNodeWithText("Hello").assertIsDisplayed()

        compose.onNodeWithText("I'm done!").performClick()
        compose.onNodeWithText("I'm done!").assertIsNotEnabled()
        assertEquals(1, ears.stopCount)
        assertEquals(0, ears.forgetCount)

        compose.runOnUiThread { ears.answer(Heard.Words("Hello Rex")) }
        assertEquals(listOf("Hello Rex"), sent)
        compose.onNodeWithText("I heard you!").assertIsDisplayed()
    }

    @Test
    fun `backgrounding stops microphone with forget`() {
        val services = FakeHeroServices()
        val ears = FakeEars(canListen = true, isAllowed = true)
        openScreen(services, ears = ears)

        compose.onNodeWithText("Talk to Rex").performClick()
        compose.onNodeWithText("I'm done!").assertIsDisplayed()

        compose.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        compose.waitForIdle()
        assertEquals(1, ears.forgetCount)
        compose.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        compose.waitForIdle()
        compose.onNodeWithText("What's left today?").assertIsDisplayed()
    }

    @Test
    fun `chore failure says it did not work and lets kid try again`() {
        val services = FakeHeroServices()
        openScreen(services)

        compose.onNodeWithText("What's left today?").performClick()
        services.kid.rex.finishError = HeroException(Reason.Offline)
        compose.onAllNodesWithText("I did it!").onFirst().performClick()
        compose.onNodeWithText("That didn't work. You can try again!").assertIsDisplayed()
        compose.onNodeWithText("Set the table").assertIsDisplayed()
        compose.onAllNodesWithText("I did it!").onFirst().assertIsDisplayed()
    }

    @Test
    fun `reward ask failure says it did not work and keeps Yes ask enabled`() {
        val services = FakeHeroServices()
        openScreen(services)

        compose.onNodeWithText("Can I have a reward?").performClick()
        compose.onNodeWithText("Movie night").performClick()
        services.kid.rex.askError = HeroException(Reason.Offline)
        compose.onNodeWithText("Yes, ask!").performClick()
        compose.onNodeWithText("That didn't work. You can try again!").assertIsDisplayed()
        compose.onNodeWithText("Yes, ask!").assertIsDisplayed()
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

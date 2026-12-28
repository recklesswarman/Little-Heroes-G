package com.littleheroes.core.data

import com.littleheroes.core.contract.PhraseKind
import com.littleheroes.core.contract.RexHabit
import com.littleheroes.core.contract.RexPhrase
import com.littleheroes.core.contract.RexTone
import com.littleheroes.core.contract.RexVoice
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class RexTest {
    private val phrase = RexPhrase("cp_1", "Good job, {name}!", PhraseKind.Kindness)
    private val saved = mapOf("id" to "cp_1", "text" to "Good job, {name}!", "category" to "kindness")

    private fun TestScope.setup(vararg settings: Pair<String, Any?>) =
        Setup(this).apply { documents.put(HOME, "parentSettings" to mapOf(*settings)) }

    @Test
    fun `settings nobody changed, or odd ones, have the web's defaults`() = runTest {
        assertEquals(RexSettings(), setup().services.rex.settings.first())
        val odd = setup("rexVoice" to "Bob", "bedtimeHour" to 3, "tone" to 7, "maxDailyTurns" to 0, "focusAreas" to "reading", "companionPhrases" to listOf(4))
        assertEquals(RexSettings(), odd.services.rex.settings.first())
    }

    @Test
    fun `saved settings are read`() = runTest {
        val setup = setup(
            "companionEnabled" to false, "rexVoice" to "kore", "bedtimeHour" to 22L, "tone" to "gentle", "maxDailyTurns" to 15L,
            "focusAreas" to listOf("drinking_water", "gone"), "companionPhrases" to listOf(saved, mapOf("id" to "no_text")),
        )
        assertEquals(RexSettings(false, RexVoice.Kore, 22, RexTone.Gentle, 15, setOf(RexHabit.Water), listOf(phrase)), setup.services.rex.settings.first())
        assertEquals(emptySet<RexHabit>(), setup("focusAreas" to emptyList<String>()).services.rex.settings.first().habits)
    }

    @Test
    fun `a change waits for the PIN`() = runTest {
        val setup = setup()
        setup.serverUnlocksWith1234()
        val job = backgroundScope.launch { setup.services.rex.setBedtime(21) }
        runCurrent()
        assertTrue(setup.server.actions().isEmpty())
        assertEquals(listOf(WaitingTask(ParentTask.ChangeRex)), setup.services.unlock.waitingTasks.value)
        setup.services.unlock.unlockWithPin("1234")
        job.join()
        assertEquals(mapOf("bedtimeHour" to 21), setup.server.last("saveParentSettings").args["patch"])
    }

    @Test
    fun `each change is sent by itself, and only through the server`() = runTest {
        val setup = setup().unlocked()
        val before = setup.documents.saved.value
        suspend fun sent(kind: String, change: suspend RexRepository.() -> Unit): Any? {
            setup.services.rex.change()
            return setup.server.last("saveParentSettings").args[kind]
        }
        fun op(op: String, value: Any) = listOf(mapOf("list" to "companionPhrases", "op" to op, "value" to value))
        assertEquals(mapOf("companionEnabled" to false), sent("patch") { setChat(false) })
        assertEquals(mapOf("rexVoice" to "Fenrir"), sent("patch") { setVoice(RexVoice.Fenrir) })
        assertEquals(mapOf("tone" to "focused"), sent("patch") { setTone(RexTone.Focused) })
        assertEquals(mapOf("maxDailyTurns" to 999), sent("patch") { setChatsADay(999) })
        assertEquals(mapOf("focusAreas" to listOf("healthy_meals")), sent("patch") { setHabits(setOf(RexHabit.Veggies)) })
        assertEquals(op("add", saved), sent("ops") { addPhrase(phrase) })
        assertEquals(op("change", saved), sent("ops") { changePhrase(phrase) })
        assertEquals(op("remove", mapOf("id" to "cp_1")), sent("ops") { removePhrase(phrase) })
        assertEquals(listOf(mapOf("list" to "companionPhrases", "op" to "reset")), sent("ops") { restorePhrases() })
        assertEquals(before, setup.documents.saved.value)
    }
}

package com.littleheroes.feature.brushing.battle

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The battle music from the shop takes the place of the plain beat. */
@RunWith(RobolectricTestRunner::class)
class BattleTuneTest {
    private class Loudspeaker(private val hasTune: Boolean) : BattleSound {
        val effects = mutableListOf<String>()
        var volume = 0.0

        override fun play(bank: String, line: String, volume: Double, speed: Double): Voice? {
            effects += line
            return null
        }

        override fun tune(volume: Double): Boolean {
            this.volume = volume
            return hasTune
        }

        override fun prepare(bank: String) = Unit
        override fun speak(bank: String, text: String) = Unit
    }

    private fun battle(sound: BattleSound) = BattleEngine(RecordingArt { }, sound, chance = Seeded(3)::next).apply {
        fit(1280.0, 800.0)
        prepare("medium", golden = false, shieldBonus = 0.0)
        state.view = "play"
        g.talk = null
    }

    @Test
    fun theTuneReplacesTheBeatAndIsSoftBehindTheVoices() {
        val sound = Loudspeaker(hasTune = true)
        val battle = battle(sound)
        battle.talkStep()
        val full = sound.volume
        assertTrue(full > 0)
        assertEquals(emptyList<String>(), sound.effects)
        battle.state.loud = 1
        battle.talkStep()
        assertTrue(sound.volume > 0 && sound.volume < full)
        battle.state.loud = 2
        battle.say("rex", "start", 3)
        battle.talkStep()
        assertTrue(sound.volume > 0 && sound.volume < full)
    }

    @Test
    fun itIsSilentWhileTheSongPlaysInABreakAndWhenAKidTurnedTheBeatOff() {
        val sound = Loudspeaker(hasTune = true)
        val battle = battle(sound)
        fun silent(change: BattleState.() -> Unit, back: BattleState.() -> Unit) {
            battle.talkStep()
            assertTrue(sound.volume > 0)
            battle.state.change()
            battle.talkStep()
            assertEquals(0.0, sound.volume, 0.0)
            battle.state.back()
        }
        silent({ song = true }, { song = false })
        silent({ run = false }, { run = true })
        silent({ opt = true }, { opt = false })
        silent({ beat = false }, { beat = true })
        silent({ loud = 0 }, { loud = 2 })
        silent({ view = "win" }, { view = "play" })
    }

    @Test
    fun withoutOneThePlainBeatPlays() {
        val sound = Loudspeaker(hasTune = false)
        battle(sound).talkStep()
        assertEquals(listOf("beat"), sound.effects)
    }
}

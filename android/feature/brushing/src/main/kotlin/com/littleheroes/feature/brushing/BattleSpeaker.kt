package com.littleheroes.feature.brushing

import com.littleheroes.core.contract.BattleTunes
import com.littleheroes.core.sound.Playing
import com.littleheroes.core.sound.Recording
import com.littleheroes.core.sound.Speaker
import com.littleheroes.feature.brushing.battle.BattleData
import com.littleheroes.feature.brushing.battle.BattleSound
import com.littleheroes.feature.brushing.battle.Voice
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.io.IOException

/** The battle's recordings. [aloud] is the tablet's own voice, for when a recording can't play. */
internal class BattleSpeaker(private val speaker: Speaker, private val scope: CoroutineScope, private val aloud: (String) -> Unit) : BattleSound {
    private class File {
        var recording: Recording? = null
        var hasFailed = false
    }

    private val files = mutableMapOf<String, File>()

    /** One at a time, so a small tablet never unpacks them all at once. */
    private val reading = Mutex()

    private var tune: String? = null
    private var music: Playing? = null

    /** Told when a file can be used. */
    var onHeard: (bank: String) -> Unit = {}

    init {
        listOf("fx", "rex", "g", "x", "y", "t").forEach(::prepare)
    }

    override fun prepare(bank: String) {
        if (bank in files) return
        // Only the villain on the screen talks.
        if (isVillain(bank)) files.keys.removeAll(::isVillain)
        read(bank, "battle/${BattleData.sounds.getValue(bank).file}")
    }

    private fun read(bank: String, path: String) {
        val file = File()
        files[bank] = file
        scope.launch {
            try {
                file.recording = reading.withLock { speaker.load("web/assets/$path") }
                onHeard(bank)
            } catch (_: IOException) {
                file.hasFailed = true
            }
        }
    }

    override fun choose(item: String?) {
        if (item == tune) return
        music?.let(speaker::stop)
        music = null
        tune?.let(files::remove)
        tune = item
        if (item != null) read(item, "music/$item.webm")
    }

    override fun tune(volume: Double): Boolean {
        val item = tune ?: return false
        val recording = files[item]?.recording ?: return false
        val playing = music ?: if (volume > 0) speaker.play(recording, BattleTunes.lead, BattleTunes.rounds.getValue(item), 0f, isLoop = true).also { music = it } else return true
        playing.volume = volume.toFloat()
        return true
    }

    private fun isVillain(bank: String) = bank.startsWith("v")

    override fun play(bank: String, line: String, volume: Double, speed: Double): Voice? {
        val recording = files[bank]?.recording ?: return null
        val (start, length) = BattleData.sounds.getValue(bank).at[line] ?: return null
        val playing = speaker.play(recording, start, length, volume.toFloat(), speed)
        return Speaking(playing)
    }

    private inner class Speaking(private val playing: Playing) : Voice {
        override val loudness get() = playing.loudness
        override fun stop() = speaker.stop(playing)
    }

    override fun speak(bank: String, text: String) {
        if (files[bank]?.hasFailed == true) aloud(text)
    }
}

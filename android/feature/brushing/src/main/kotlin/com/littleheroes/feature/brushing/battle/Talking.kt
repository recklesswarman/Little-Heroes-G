package com.littleheroes.feature.brushing.battle

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/** Plays the recordings of [BattleData.sounds]. */
internal interface BattleSound {
    /** Null when it can't play, such as while the file is still being read. */
    fun play(bank: String, line: String, volume: Double, speed: Double = 1.0): Voice?

    /** Reads this file soon, if it hasn't. */
    fun prepare(bank: String)

    /** The battle music from the shop that this kid plays, or null for the plain beat. */
    fun choose(item: String?) = Unit

    /** Plays the chosen music round and round, or holds it silent at 0. False when there is none. */
    fun tune(volume: Double): Boolean = false

    /** Says it with the tablet's own voice, when a recording can't be used at all. */
    fun speak(bank: String, text: String)
}

internal interface Voice {
    /** How loud it is right now, from 0 to 1, before the volume. */
    val loudness: Double
    fun stop()
}

/** The music stays behind the voices. */
private const val TUNE = 0.45

/** What the engine remembers of who said what. */
internal class Talking {
    var voice: Voice? = null
    val lastFx = mutableMapOf<String, Double>()

    /** Lines still to say of each kind, in a shuffled order, and the last one said. */
    val bag = mutableMapOf<String, MutableList<Int>>()
    val last = mutableMapOf<String, Int>()
}

internal class Line(val bank: String, val id: String, val text: String)

internal fun BattleEngine.stopVoice() {
    talking.voice?.stop()
    talking.voice = null
}

internal fun BattleEngine.lvl(level: Int) = when (level) {
    0 -> 0.0
    1 -> 0.45
    else -> 1.0
}

/** A sound effect. The same kind plays again after [gap] seconds at the earliest. [rate] 0 is a little different each time. */
internal fun BattleEngine.fx(key: String, vol: Double = 0.5, gap: Double = 0.0, rate: Double = 0.0) {
    if (state.loud == 0) return
    val kind = if (key.last().isDigit()) key.dropLast(1) else key
    if (g.t - (talking.lastFx[kind] ?: -9.0) < gap) return
    talking.lastFx[kind] = g.t
    val bank = if (key in BattleData.sounds.getValue("g").at) "g" else "fx"
    val speed = if (rate != 0.0) rate else 0.94 + random() * 0.12
    if (key in BattleData.sounds.getValue(bank).at) {
        sound.play(bank, key, vol * lvl(state.loud) * (if (g.talk != null && key != "party") 0.6 else 1.0), speed)
    }
}

/** The villain is hit. */
internal fun BattleEngine.bfx(vol: Double, gap: Double) {
    if (g.t - g.lastB < (if (gap != 0.0) gap else 0.16)) return
    g.lastB = g.t
    fx("v" + voiceOf(state.boss) + "abc"[floorInt(random() * 3)], vol)
}

/** Every recorded way to say [key]. */
internal fun BattleEngine.pool(who: String, key: String): List<Line> {
    val lines = BattleData.lines
    val boss = state.boss
    fun all(bank: String, kind: String, name: String, id: String) =
        lines[kind]?.get(name).orEmpty().mapIndexedNotNull { i, text -> text?.let { Line(bank, id + i, it) } }

    val found = when {
        who == "t" || lines.getValue("t").containsKey(key) -> all("t", "t", key, key)
        // The extra lines in "y" are about the drawn villain's looks.
        who == "v" -> voiceOf(boss).let { all("v$it", "v$it", key, key) } + if (isRenamed(boss)) emptyList() else all("y", "y", "$boss$key", "$boss$key")
        else -> all("rex", "rex", key, key) + all("x", "x", key, key)
    }
    // The recordings say the drawn villain's own name and looks, so a parent's villain skips those.
    if (!isRenamed(boss)) return found
    if (key == "n$boss") return emptyList()
    return if (who != "v") found else found.filter { BOSS[0].name !in it.text && "crown" !in it.text }
}

/** @param pri 1 may be skipped, 2 waits for its turn, 3 interrupts. */
internal fun BattleEngine.say(who: String, key: String, pri: Int = 1) {
    val lines = pool(who, key)
    if (lines.isEmpty() || (g.hf != null && who == "v")) return
    val now = g.talk
    if (now != null && g.t < now.end && (pri < now.pri || pri < 3)) {
        if (pri > 1 && pri >= (g.q?.pri ?: 0)) g.q = Cue(who, key, pri, g.t)
        return
    }
    val id = who + key + state.boss
    var left = talking.bag[id]
    if (left.isNullOrEmpty()) {
        left = lines.indices.toMutableList()
        for (i in left.lastIndex downTo 1) {
            val j = floorInt(random() * (i + 1))
            left[i] = left[j].also { left[j] = left[i] }
        }
        if (left.size > 1 && left.last() == talking.last[id]) left.reverse()
        talking.bag[id] = left
    }
    val i = left.removeAt(left.lastIndex)
    val line = lines.getOrNull(i) ?: lines[0]
    talking.last[id] = i
    val length = BattleData.sounds.getValue(line.bank).at[line.id]?.get(1)
    val seconds = length ?: 1.6
    stopVoice()
    if (state.voice > 0) {
        talking.voice = if (length == null) null else sound.play(line.bank, line.id, lvl(state.voice) * (if (who == "v") 0.95 else 1.0))
        if (talking.voice == null && who == "rex") sound.speak(line.bank, line.text)
    }
    g.talk = Talk(line.bank, who, line.id, line.text, g.t + seconds + 0.25, pri, g.t)
    when (who) {
        "rex" -> g.cap = Bubble(line.text, g.t, g.t + max(2.4, seconds + 0.9))
        "v" -> g.bub = Bubble(line.text, g.t, g.t + max(2.2, seconds + 0.7))
        "p" -> g.hp?.txt = line.text
    }
    g.lastTalk = g.t + seconds
}

/** A file is read now. A line of it that just started is still said. */
internal fun BattleEngine.heard(bank: String) {
    val talk = g.talk ?: return
    if (talking.voice != null || state.voice == 0 || bank != talk.bank || g.t - talk.t >= 3) return
    val at = BattleData.sounds.getValue(bank).at[talk.id] ?: return
    talking.voice = sound.play(bank, talk.id, lvl(state.voice))
    talk.end = g.t + at[1] + 0.25
}

internal fun BattleEngine.talkStep() {
    val talk = g.talk
    if (talk != null && g.t >= talk.end) {
        g.talk = null
        val q = g.q
        if (q != null) {
            g.q = null
            if (g.t - q.at < 4) say(q.who, q.key, q.pri)
        }
    }
    val hasBeat = !state.song && state.beat && state.view == "play" && state.run && !state.opt
    // The kid's own music takes the place of the plain beat.
    val hasTune = sound.tune(if (hasBeat) TUNE * lvl(state.loud) * (if (g.talk != null) 0.5 else 1.0) else 0.0)
    if (hasBeat && !hasTune) fx("beat", 0.4, 0.5, 1.0)
    sound.prepare("v" + voiceOf(state.boss))
}

/** Opens with the villain's voice. */
internal fun BattleEngine.mouth(): Double {
    val talk = g.talk
    var v = 0.0
    if (talk != null && talk.who == "v" && g.frozen == 0.0) {
        val voice = talking.voice
        v = if (voice != null && state.voice > 0) min(1.0, voice.loudness * 7) else abs(sin(g.t * 12) * sin(g.t * 5.3 + 1)) * 1.1
    }
    mo += (v - mo) * 0.5
    return min(1.0, mo)
}

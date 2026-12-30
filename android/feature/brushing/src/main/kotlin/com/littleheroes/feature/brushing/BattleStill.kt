package com.littleheroes.feature.brushing

import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.core.graphics.withScale
import com.littleheroes.feature.brushing.battle.AssetArt
import com.littleheroes.feature.brushing.battle.BattleEngine
import com.littleheroes.feature.brushing.battle.BattleSound
import com.littleheroes.feature.brushing.battle.BattleState
import com.littleheroes.feature.brushing.battle.CanvasPen
import com.littleheroes.feature.brushing.battle.Surprise
import com.littleheroes.feature.brushing.battle.Voice
import com.littleheroes.feature.brushing.battle.battleTypeface
import com.littleheroes.feature.brushing.battle.draw
import kotlin.random.Random

/**
 * One silent picture of the brushing battle, to show something in its place before the kids get it.
 *
 * @param villain a parent's villain, as its four looks or its one picture. Empty for one of the drawn ones.
 * @param weapon the picture of a weapon for the middle warrior to hold
 */
@Composable
fun BattleStill(villain: List<String>, weapon: String?, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val work = rememberCoroutineScope()
    val art = remember(context) { AssetArt(context, work) }
    val engine = remember(art, villain, weapon) {
        val chance = Random(7)
        BattleEngine(art, NoSound, calm = true, state = BattleState(view = "play", run = false), night = false, chance = chance::nextDouble).also {
            if (villain.isNotEmpty()) it.ownLooks(it.state.boss, if (villain.size == 4) villain else List(4) { _ -> villain.first() })
            it.arm(weapon)
            // A plain day: the villain's moods draw things over the warriors, such as a fast one's shadow.
            it.g.sur = Surprise(place = it.g.sur.place)
        }
    }
    val pen = remember(context) { CanvasPen(battleTypeface(context)) }
    Canvas(modifier.clipToBounds().clearAndSetSemantics {}) {
        if (art.loaded < 0) return@Canvas // Reading it draws the stage again when a picture arrives.
        engine.fit(size.width.toDouble(), size.height.toDouble())
        // One step puts the villain in its place.
        if (engine.g.t == 0.0) engine.tick(0.05)
        val scale = (size.width / engine.W).toFloat()
        drawIntoCanvas {
            art.hasChip = it.nativeCanvas.isHardwareAccelerated
            it.nativeCanvas.withScale(scale, scale) {
                pen.start(this)
                engine.draw(pen)
                pen.end()
            }
        }
    }
}

private object NoSound : BattleSound {
    override fun play(bank: String, line: String, volume: Double, speed: Double): Voice? = null
    override fun prepare(bank: String) = Unit
    override fun speak(bank: String, text: String) = Unit
}

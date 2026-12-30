package com.littleheroes.feature.arcade

import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.feature.arcade.game.ColorGame
import com.littleheroes.feature.arcade.game.DiscoGame
import com.littleheroes.feature.arcade.game.EchoGame
import com.littleheroes.feature.arcade.game.GermGame
import com.littleheroes.feature.arcade.game.MazeGame
import com.littleheroes.feature.arcade.game.MemoryGame
import com.littleheroes.feature.arcade.game.RunnerGame
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Draws every game and dance in the middle of a round. The pictures land in build/screenshots. */
abstract class RoundPicturesTest(private val shape: String) : ArcadeTest() {
    private fun picture(game: ArcadeGame, name: String, level: LearningLevel = LearningLevel.Medium, before: (RoundViewModel) -> Unit = {}) {
        open(game, level, before)
        savePicture("round-$name-$shape")
    }

    private val RoundViewModel.quick get() = (round as Round.Quick).game

    @Test
    fun runner() = picture(ArcadeGame.Runner, "runner") { model ->
        val game = (model.round as Round.Big).game as RunnerGame
        game.width = 540f
        model.begin()
        model.play(6f) { if (game.onGround && game.blockX.indices.any { game.blockKind[it] >= 0 && game.blockX[it] in 95f..150f }) game.jump() }
    }

    @Test
    fun germs() = picture(ArcadeGame.Germs, "germs") { model ->
        val game = (model.round as Round.Big).game as GermGame
        model.begin()
        model.play(20f) { if (game.out.count { it > 0.9f } >= 2) model.pause() }
        model.resume()
    }

    @Test
    fun cannon() = picture(ArcadeGame.Cannon, "cannon")

    @Test
    fun maze() = picture(ArcadeGame.Maze, "maze")

    @Test
    fun easyMazeShowsTheWay() = picture(ArcadeGame.Maze, "maze-easy", LearningLevel.Easy)

    @Test
    fun berries() = picture(ArcadeGame.Berry, "berry")

    @Test
    fun memory() = picture(ArcadeGame.Memory, "memory") { model ->
        val game = model.quick as MemoryGame
        game.turn(0)
        game.turn(game.cards.lastIndexOf(game.cards[0]))
        game.turn(game.cards.indices.first { !game.isUp(it) })
    }

    @Test
    fun disco() = picture(ArcadeGame.Disco, "disco") { model -> (model.quick as DiscoGame).let { game -> repeat(2) { game.hit(game.wanted) } } }

    @Test
    fun colors() = picture(ArcadeGame.Color, "color") { model -> (model.quick as ColorGame).let { it.tap(it.wanted) } }

    @Test
    fun manyColors() = picture(ArcadeGame.Color, "color-hard", LearningLevel.Hard)

    @Test
    fun echo() = picture(ArcadeGame.Echo, "echo") { model ->
        val game = model.quick as EchoGame
        game.listen()
        model.play(5f) { if (game.lit != null) model.pause() }
        model.resume()
    }

    @Test
    fun echoWaits() = picture(ArcadeGame.Echo, "echo-ready", LearningLevel.Easy)

    @Test
    fun dance() {
        val playing = Playing.Dancing(Dance.Morning, LearningLevel.Medium)
        val model = newModel(playing)
        val round = (model.round as Round.Moves).dance
        model.begin()
        repeat(3) { round.beat() }
        model.play(4f)
        showRound(model, playing)
        savePicture("round-dance-$shape")
        repeat(4) { round.beat() }
        idle()
        savePicture("round-dance-super-$shape")
    }

    @Test
    fun freeze() {
        val playing = Playing.Dancing(Dance.Wiggle, LearningLevel.Medium)
        val model = newModel(playing)
        (model.round as Round.Moves).dance.next()
        showRound(model, playing)
        savePicture("round-freeze-$shape")
    }

    @Test
    fun dialogs() {
        val model = open(ArcadeGame.Maze)
        model.pause()
        idle()
        savePicture("round-paused-$shape")
        model.resume()
        model.begin()
        (model.round as Round.Big).game.let { game ->
            model.play(30f) { (game as MazeGame).let { maze -> maze.way.getOrNull(maze.way.indexOf(maze.at) + 1)?.let(maze::moveToward) } }
        }
        model.stop()
        idle()
        savePicture("round-done-$shape")
    }
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = WIDE)
class WideRoundPicturesTest : RoundPicturesTest("wide")

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = TALL)
class TallRoundPicturesTest : RoundPicturesTest("tall")

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = PHONE)
class PhoneRoundPicturesTest : RoundPicturesTest("phone")

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = PHONE_ON_ITS_SIDE)
class SidePhoneRoundPicturesTest : RoundPicturesTest("phone-side")

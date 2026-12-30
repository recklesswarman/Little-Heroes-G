package com.littleheroes.feature.arcade

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import com.littleheroes.core.contract.WebData
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.feature.arcade.game.BerryGame
import com.littleheroes.feature.arcade.game.CannonGame
import com.littleheroes.feature.arcade.game.ColorGame
import com.littleheroes.feature.arcade.game.DiscoGame
import com.littleheroes.feature.arcade.game.EchoGame
import com.littleheroes.feature.arcade.game.GermGame
import com.littleheroes.feature.arcade.game.MazeGame
import com.littleheroes.feature.arcade.game.MemoryGame
import com.littleheroes.feature.arcade.game.RunnerGame
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** The nine games, in the order of the shelf. [key] is the web's name for scores and pay. */
internal enum class ArcadeGame(
    val key: String,
    /** Big games keep scores and use play minutes. */
    val isBig: Boolean,
    @param:StringRes val title: Int,
    @param:StringRes val kind: Int,
    @param:StringRes val text: Int,
    @param:DrawableRes val picture: Int,
) {
    Runner("starlight_runner", true, R.string.arcade_runner, R.string.arcade_runner_kind, R.string.arcade_runner_text, R.drawable.arcade_card_runner),
    Germs("germ_busters", true, R.string.arcade_germs, R.string.arcade_germs_kind, R.string.arcade_germs_text, R.drawable.arcade_card_germs),
    Cannon("bubble_cannon", true, R.string.arcade_cannon, R.string.arcade_cannon_kind, R.string.arcade_cannon_text, R.drawable.arcade_card_cannon),
    Maze("maze_explorer", true, R.string.arcade_maze, R.string.arcade_maze_kind, R.string.arcade_maze_text, R.drawable.arcade_card_maze),
    Berry("treat_catcher", false, R.string.arcade_berry, R.string.arcade_berry_kind, R.string.arcade_berry_text, R.drawable.arcade_card_berry),
    Memory("memory_match", false, R.string.arcade_memory, R.string.arcade_memory_kind, R.string.arcade_memory_text, R.drawable.arcade_card_memory),
    Disco("disco_challenge", false, R.string.arcade_disco, R.string.arcade_disco_kind, R.string.arcade_disco_text, R.drawable.arcade_card_disco),
    Color("color_dash", false, R.string.arcade_color, R.string.arcade_color_kind, R.string.arcade_color_text, R.drawable.arcade_card_color),
    Echo("echo_match", false, R.string.arcade_echo, R.string.arcade_echo_kind, R.string.arcade_echo_text, R.drawable.arcade_card_echo),
}

/** What a round can pay, lowest to highest. A null end means there is no fixed top. */
internal data class Range(val from: Int, val to: Int?) {
    constructor(both: Int) : this(both, both)
}

internal fun ArcadeGame.coins(level: LearningLevel): Range = when (this) {
    ArcadeGame.Berry -> Range(10, null)
    ArcadeGame.Memory -> Range(25)
    ArcadeGame.Disco -> Range(30)
    ArcadeGame.Color -> Range(15, 15 + colorRounds(level) * 5)
    ArcadeGame.Echo -> Range(20, null)
    else -> Range(5, 15)
}

/** Pet XP of a quick game. Big games give sparks. */
internal fun ArcadeGame.petXp(level: LearningLevel): Range = when (this) {
    ArcadeGame.Disco -> Range(30)
    ArcadeGame.Color -> Range(20, 20 + colorRounds(level) * 2)
    else -> Range(25)
}

private fun colorRounds(level: LearningLevel) = ColorGame.roundsAt(level)

internal fun ArcadeGame.newRound(level: LearningLevel): Round = when (this) {
    ArcadeGame.Runner -> Round.Big(RunnerGame(level))
    ArcadeGame.Germs -> Round.Big(GermGame(level))
    ArcadeGame.Cannon -> Round.Big(CannonGame(level))
    ArcadeGame.Maze -> Round.Big(MazeGame(level))
    ArcadeGame.Berry -> Round.Quick(BerryGame(level))
    ArcadeGame.Memory -> Round.Quick(MemoryGame(level, ArcadePet.all.map { it.id }))
    ArcadeGame.Disco -> Round.Quick(DiscoGame(level))
    ArcadeGame.Color -> Round.Quick(ColorGame(level))
    ArcadeGame.Echo -> Round.Quick(EchoGame(level))
}

/** The four dances. The web's names, moves and pay, with shorter words for kids. */
internal enum class Dance(
    val key: String,
    @param:StringRes val title: Int,
    @param:StringRes val text: Int,
    @param:StringRes val tip: Int,
    @param:DrawableRes val picture: Int,
    val moves: List<Move>,
    /** How fast the music goes, in beats a minute. */
    val beat: Int,
) {
    Morning(
        "morning_wake_up", R.string.dance_morning, R.string.dance_morning_text, R.string.dance_morning_tip, R.drawable.arcade_dance_morning,
        listOf(
            Move(R.string.move_sun, R.string.move_sun_text, R.string.move_sun_power),
            Move(R.string.move_tail, R.string.move_tail_text, R.string.move_tail_power),
            Move(R.string.move_star, R.string.move_star_text, R.string.move_star_power),
            Move(R.string.move_march, R.string.move_march_text, R.string.move_march_power),
        ),
        112,
    ),
    Wiggle(
        "afternoon_wiggle", R.string.dance_wiggle, R.string.dance_wiggle_text, R.string.dance_wiggle_tip, R.drawable.arcade_dance_wiggle,
        listOf(
            Move(R.string.move_knee, R.string.move_knee_text, R.string.move_knee_power),
            Move(R.string.move_freeze, R.string.move_freeze_text, R.string.move_freeze_power, isFreeze = true),
            Move(R.string.move_cheetah, R.string.move_cheetah_text, R.string.move_cheetah_power),
            Move(R.string.move_sky, R.string.move_sky_text, R.string.move_sky_power),
        ),
        128,
    ),
    Bedtime(
        "bedtime_wind_down", R.string.dance_bedtime, R.string.dance_bedtime_text, R.string.dance_bedtime_tip, R.drawable.arcade_dance_bedtime,
        listOf(
            Move(R.string.move_butterfly, R.string.move_butterfly_text, R.string.move_butterfly_power),
            Move(R.string.move_moon, R.string.move_moon_text, R.string.move_moon_power),
            Move(R.string.move_turtle, R.string.move_turtle_text, R.string.move_turtle_power),
            Move(R.string.move_breath, R.string.move_breath_text, R.string.move_breath_power),
        ),
        68,
    ),
    Disco(
        "freestyle_disco", R.string.dance_disco, R.string.dance_disco_text, R.string.dance_disco_tip, R.drawable.arcade_card_disco,
        listOf(
            Move(R.string.move_rocket, R.string.move_rocket_text, R.string.move_rocket_power),
            Move(R.string.move_tornado, R.string.move_tornado_text, R.string.move_tornado_power),
            Move(R.string.move_pose, R.string.move_pose_text, R.string.move_pose_power),
            Move(R.string.move_free, R.string.move_free_text, R.string.move_free_power),
        ),
        122,
    ),
}

internal class Move(
    @param:StringRes val title: Int,
    @param:StringRes val text: Int,
    @param:StringRes val power: Int,
    val isFreeze: Boolean = false,
)

/** What the web pays for a dance, for the card. The server decides what arrives. */
internal data class DancePay(val title: String, val coins: Int, val sparks: Int, val heroXp: Int, val moves: Int)

internal val Dance.pay: DancePay get() = dancePay.getValue(key)

internal val dancePoints: Int by lazy { WebData.load("dance_points").jsonPrimitive.int }

private val dancePay: Map<String, DancePay> by lazy {
    WebData.load("dances").jsonArray.map { it.jsonObject }.associate { dance ->
        fun number(key: String) = dance.getValue(key).jsonPrimitive.int
        dance.getValue("id").jsonPrimitive.content to DancePay(
            dance.getValue("title").jsonPrimitive.content, number("rewardCoins"), number("rewardSparks"), number("rewardXP"),
            dance.getValue("poses").jsonArray.size,
        )
    }
}

/** A built-in pet, as the games show it. */
internal data class ArcadePet(val id: String, val name: String, val picture: String) {
    companion object {
        val all: List<ArcadePet> by lazy {
            WebData.load("story_voices").jsonObject.getValue("pets").jsonArray.map { it.jsonObject }.map { pet ->
                ArcadePet(
                    pet.getValue("id").jsonPrimitive.content,
                    pet.getValue("name").jsonPrimitive.content,
                    pet["picture"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                )
            }
        }

        /** Rex stands in for a pet the family made, which has no picture inside the app. */
        fun of(id: String?): ArcadePet = all.find { it.id == id } ?: all.first()
    }
}

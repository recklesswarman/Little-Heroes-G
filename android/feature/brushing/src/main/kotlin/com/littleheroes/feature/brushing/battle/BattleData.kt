package com.littleheroes.feature.brushing.battle

import com.littleheroes.core.contract.WebData
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** A sound file, and where each line in it starts and how long it takes, in seconds. */
internal class Bank(val file: String, val at: Map<String, DoubleArray>)

internal class Villain(val id: String, val name: String, val friend: String, val trophy: String, val pic: String, val sky: List<Long>, val wob: Double)

internal class Place(val n: String, val sky: List<Long>, val back: Long, val front: Long, val hi: Long, val edge: Long)

/** Where the eyes and mouth sit on each of a villain's four pictures, its arms, and the color of its eyelids. */
internal class Face(val l: Long, val a: DoubleArray, val t: Double, val s: List<DoubleArray>)

/** How often attacks come, how much they do and how soon powers fire on their own. */
internal class Difficulty(
    val gap: Double, val help: Double, val fall: Double, val toss: Int, val bug: Int, val load: Double, val auto: Double,
)

/** Everything the battle says, plays and shows, from the web's battleData.js. */
internal object BattleData {
    private val all by lazy { WebData.load("battle").jsonObject }

    val sounds by lazy {
        of("SOUNDS").mapValues { (_, bank) ->
            Bank(bank.jsonObject.text("file"), bank.jsonObject.getValue("at").jsonObject.mapValues { it.value.numbers() })
        }
    }

    /** Who says it, then what. Lines without words are left out. */
    val lines: Map<String, Map<String, List<String?>>> by lazy {
        of("LINES").flatMap { (who, said) ->
            if (said is JsonArray) said.mapIndexed { i, it -> "$who$i" to it.lines() } else listOf(who to said.lines())
        }.toMap()
    }

    val villains by lazy {
        list("VILLAINS").map { it.jsonObject }.map {
            Villain(it.text("id"), it.text("name"), it.text("friend"), it.text("trophy"), it.text("pic"), it.colors("sky"), it.number("wob"))
        }
    }

    val places by lazy {
        list("PLACES").map { place ->
            (place as? JsonObject)?.let { Place(it.text("n"), it.colors("sky"), it.colorOf("back"), it.colorOf("front"), it.colorOf("hi"), it.colorOf("edge")) }
        }
    }

    val faces by lazy {
        list("FACES").map { it.jsonObject }.map {
            Face(it.colorOf("l"), it.getValue("a").numbers(), it["t"]?.jsonPrimitive?.double ?: 0.0, it.getValue("s").jsonArray.map { at -> at.numbers() })
        }
    }

    val levels by lazy {
        of("BATTLE_LEVELS").mapValues { (_, value) ->
            value.jsonObject.run {
                Difficulty(number("gap"), number("help"), number("fall"), number("toss").toInt(), number("bug").toInt(), number("load"), number("auto"))
            }
        }
    }

    val candy by lazy { texts("CANDY_PICTURES") }
    val helpers by lazy { texts("HELPER_PICTURES") }
    val helperNames by lazy { texts("HELPER_NAMES") }
    val warriors by lazy { texts("WARRIOR_NAMES") }
    val powers by lazy { texts("WARRIOR_POWERS") }
    val warriorColors by lazy { texts("WARRIOR_COLORS").map(::color) }
    val heroColors by lazy { texts("HERO_COLORS").map(::color) }
    val friends by lazy { list("FRIEND_VILLAINS").map { it.jsonPrimitive.int } }
    val entrances by lazy { list("ENTRANCES").map { it.jsonPrimitive.int } }

    private fun of(name: String) = all.getValue(name).jsonObject
    private fun list(name: String) = all.getValue(name).jsonArray
    private fun texts(name: String) = list(name).map { it.jsonPrimitive.content }

    private fun JsonElement.lines() = jsonObject.mapValues { (_, all) -> all.jsonArray.map { if (it is JsonNull) null else it.jsonPrimitive.contentOrNull } }
    private fun JsonElement.numbers() = jsonArray.map { it.jsonPrimitive.double }.toDoubleArray()
    private fun JsonObject.text(name: String) = getValue(name).jsonPrimitive.content
    private fun JsonObject.number(name: String) = getValue(name).jsonPrimitive.double
    private fun JsonObject.colorOf(name: String) = color(text(name))
    private fun JsonObject.colors(name: String) = getValue(name).jsonArray.map { color(it.jsonPrimitive.content) }
}

private val RGBA = Regex("""rgba\((\d+), ?(\d+), ?(\d+), ?([\d.]+)\)""")

/** `#rrggbb` or `rgba(r, g, b, a)`. */
internal fun color(css: String): Long = if (css.startsWith("#") && css.length == 7) {
    css.drop(1).toLong(16) or 0xFF000000
} else {
    val (red, green, blue, alpha) = requireNotNull(RGBA.matchEntire(css)) { "Not a color: $css" }.destructured
    rgba(red.toInt(), green.toInt(), blue.toInt(), alpha.toDouble())
}

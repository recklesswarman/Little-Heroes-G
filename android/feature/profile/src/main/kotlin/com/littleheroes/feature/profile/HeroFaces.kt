package com.littleheroes.feature.profile

import android.content.res.AssetManager
import com.littleheroes.core.data.FaceDesign
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerialName
import kotlinx.serialization.json.Json
import java.util.Base64
import kotlin.math.floor

/** One kind of face. [credit] names who drew it. */
@Serializable
internal data class FaceStyle(val id: String, val label: String, val credit: String)

/** A drawn face. [picture] is a `data:` address, exactly as the web makes it. */
internal data class HeroFace(val design: FaceDesign, val picture: String)

/**
 * The web's "Design your hero" (src/services/heroAvatarMaker.js): faces put together from the parts of five
 * styles. scripts/android/export-faces.mjs wrote the parts down. HeroFacesTest compares faces with the web's.
 */
internal class HeroFaces(private val read: (file: String) -> String) {
    constructor(assets: AssetManager) : this({ file -> assets.open("faces/$file").use { it.readBytes().decodeToString() } })

    @Serializable
    private class Styles(val styles: List<FaceStyle>, val backgrounds: List<String>)

    /** Exactly one of [part], [maybe] and [color] is there. */
    @Serializable
    private class Step(val part: String? = null, val maybe: String? = null, val color: String? = null, val values: List<String> = emptyList(), val percent: Int = 100)

    @Serializable
    private class Drawing(
        val steps: List<Step>,
        /** A part, and which choices of another part leave no room for it. */
        val hides: Map<String, Map<String, List<String>>>,
        val parts: Map<String, Map<String, String>>,
        @SerialName("svg") val whole: String,
    )

    private val json = Json { ignoreUnknownKeys = true }
    private val list by lazy { json.decodeFromString<Styles>(read("styles.json")) }
    private val drawings = mutableMapOf<String, Drawing>()

    val styles: List<FaceStyle> get() = list.styles

    /** Six faces for a kid's name. Another [roll] gives six others. Takes a moment, so not on the main thread. */
    fun choices(name: String, style: FaceStyle, roll: Int): List<HeroFace> = List(FACES) { i ->
        val seed = "${name.take(20)}-$roll-$i".take(40)
        val background = list.backgrounds[(roll + i) % list.backgrounds.size]
        val svg = draw(drawing(style.id), seed, background)
        HeroFace(FaceDesign(style.id, seed, background), "data:image/svg+xml;base64," + Base64.getEncoder().encodeToString(svg.toByteArray()))
    }

    private fun drawing(style: String) = synchronized(drawings) { drawings.getOrPut(style) { json.decodeFromString(read("$style.json")) } }

    private fun draw(drawing: Drawing, seed: String, background: String): String {
        val luck = Luck(seed)
        val chosen = mutableMapOf<String, String>()
        val colors = mutableMapOf("background" to background)
        for (step in drawing.steps) when {
            step.part != null -> chosen[step.part] = luck.pick(step.values)
            step.color != null -> colors[step.color] = luck.pick(step.values)
            step.maybe != null && luck.number(1, 100) > step.percent -> chosen -= step.maybe
        }
        for ((part, by) in drawing.hides) if (by.any { (other, names) -> chosen[other] in names }) chosen -= part
        // A part can have another one inside it.
        fun String.filled(): String = GAP.replace(this) { gap ->
            val name = gap.groupValues[1]
            colors[name] ?: chosen[name]?.let { drawing.parts.getValue(name).getValue(it).filled() }.orEmpty()
        }
        return drawing.whole.filled()
    }

    /** Port of @dicebear/core/lib/utils/prng.js: the same seed always gives the same face. */
    private class Luck(seed: String) {
        private var value = seed.fold(0) { hash, letter -> mixed((hash shl 5) - hash + letter.code) }.let { if (it == 0) 1 else it }

        fun number(min: Int, max: Int): Int {
            value = mixed(value)
            return floor((value.toDouble() - Int.MIN_VALUE) / (Int.MAX_VALUE.toDouble() - Int.MIN_VALUE) * (max + 1 - min) + min).toInt()
        }

        fun pick(values: List<String>) = values.getOrElse(number(0, values.size - 1)) { values.first() }

        private fun mixed(start: Int): Int {
            var x = start
            x = x xor (x shl 13)
            x = x xor (x shr 17)
            return x xor (x shl 5)
        }
    }

    private companion object {
        const val FACES = 6
        val GAP = Regex("""\{\{(\w+)\}\}""")
    }
}

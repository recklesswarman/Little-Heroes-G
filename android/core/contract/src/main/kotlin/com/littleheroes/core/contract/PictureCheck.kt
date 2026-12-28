package com.littleheroes.core.contract

/** What the server saw in a painted picture. Null fields weren't answered. */
data class PictureVerdict(
    val characters: Int? = null,
    val isPosing: Boolean = false,
    val hasLettering: Boolean = false,
    val hasPink: Boolean = false,
    val petColor: String? = null,
    val hasAnimal: Boolean? = null,
)

/** When a painted picture is good enough: shared/storyEngine/picturePose.js. The tests compare both. */
object PictureCheck {
    private val families = mapOf(
        "soft emerald green" to "green", "warm amber orange" to "orange", "gentle teal" to "teal", "sunny golden yellow" to "yellow", "warm honey brown" to "brown",
    )
    private val near = mapOf(
        "yellow" to setOf("yellow", "orange", "brown"), "orange" to setOf("orange", "yellow", "brown", "red"), "green" to setOf("green", "teal"),
        "teal" to setOf("teal", "green", "blue"), "brown" to setOf("brown", "orange", "yellow", "red"),
    )
    private const val POSE = "Pose: show the characters in three-quarter or side view, caught mid-action and turned toward what they are doing, never standing in a row facing the viewer."

    /** The pet's color in the picture when it is clearly not [petSkin]. */
    fun wrongColor(verdict: PictureVerdict?, petSkin: String): String? {
        val seen = verdict?.petColor ?: return null
        val fine = near[families[petSkin]] ?: return null
        return seen.takeIf { it != "other" && it != "none" && it !in fine }
    }

    /** A story picture is painted once more then. */
    fun needsAnother(verdict: PictureVerdict?, petSkin: String): Boolean =
        verdict != null && (verdict.isPosing || verdict.hasLettering || verdict.hasPink || wrongColor(verdict, petSkin) != null)

    /** A picture of the kid and the pet that others can't follow. */
    fun isBadLook(verdict: PictureVerdict?, petSkin: String): Boolean = verdict != null &&
        (verdict.hasLettering || verdict.hasPink || wrongColor(verdict, petSkin) != null || verdict.hasAnimal == false || (verdict.characters ?: 2) < 2)

    /** Goes before the prompt of the second try. */
    fun correction(verdict: PictureVerdict?, petSkin: String, petNoun: String): String {
        val wrong = wrongColor(verdict, petSkin)
        val noun = petNoun.ifEmpty { "dinosaur" }.replace(Regex("[^A-Za-z -]"), "").take(30).ifEmpty { "dinosaur" }
        val family = families[petSkin]
        val tones = if (petSkin.isNotEmpty() && family != "green" && family != "teal") "blue, teal, amber and gold" else "blue, teal, green, amber and gold"
        val colors = if (verdict?.hasPink == true) " Use only $tones tones; no pink or purple anywhere." else ""
        return when {
            wrong != null -> "$POSE The baby $noun is $petSkin, exactly like the reference picture, never $wrong: the coloured glow of the place does not touch the $noun, a soft warm light falls on it."
            petSkin.isNotEmpty() -> "$POSE The baby $noun stays $petSkin, exactly like the reference picture."
            else -> POSE
        } + colors
    }
}

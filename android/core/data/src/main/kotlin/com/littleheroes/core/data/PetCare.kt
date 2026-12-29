package com.littleheroes.core.data

import java.time.Instant

/*
 * A pet's needs live on the kid's profile, in `petSanctuary`, and the web app reads and writes them
 * too. The names and starting numbers here are the web's (src/state/store.js).
 */

/** How a pet feels, 0 to 100 each. */
data class PetNeeds(val tummy: Int, val clean: Int, val happy: Int, val energy: Int) {
    /** The web never goes over 100. */
    fun plus(tummy: Int = 0, clean: Int = 0, happy: Int = 0, energy: Int = 0) = PetNeeds(
        (this.tummy + tummy).coerceIn(0, 100),
        (this.clean + clean).coerceIn(0, 100),
        (this.happy + happy).coerceIn(0, 100),
        (this.energy + energy).coerceIn(0, 100),
    )

    internal operator fun plus(more: PetNeeds) = plus(more.tummy, more.clean, more.happy, more.energy)

    internal fun toFields(): Fields = mapOf(
        "hunger" to tummy.toLong(), "hygiene" to clean.toLong(), "joy" to happy.toLong(), "energy" to energy.toLong(),
    )
}

/** Before a pet was ever cared for. */
private val untended = PetNeeds(tummy = 75, clean = 80, happy = 85, energy = 90)

/** What the web starts every kid with (createDefaultPetSanctuaryState). It expects all of these to be there. */
internal val newSanctuary: Fields = mapOf(
    "activeDrawer" to null,
    "petBondMap" to mapOf(
        "1" to bond(3, 180), "2" to bond(4, 240), "rex" to bond(4, 240), "sparky" to bond(3, 180),
    ),
    "petNeedsMap" to mapOf(
        "1" to PetNeeds(85, 80, 90, 90).toFields(),
        "2" to PetNeeds(90, 85, 95, 90).toFields(),
        "rex" to PetNeeds(90, 85, 95, 90).toFields(),
        "sparky" to PetNeeds(85, 80, 90, 90).toFields(),
    ),
    "needsLastTendedAt" to emptyMap<String, Any?>(),
    "unhatchedEggs" to emptyList<Any?>(),
    "hatchingEggModal" to null,
    "activeBathLather" to 0L,
    "activePicnicSnack" to null,
)

private fun bond(level: Long, xp: Long): Fields = mapOf("level" to level, "xp" to xp, "pearlyGleamUntil" to 0L)

private fun savedNeeds(sanctuary: Fields, petId: String): PetNeeds {
    val saved = sanctuary["petNeedsMap"].asFields()?.get(petId).asFields() ?: return untended
    fun need(key: String, whenMissing: Int) = (saved.number(key) ?: whenMissing.toLong()).coerceIn(0, 100).toInt()
    return PetNeeds(need("hunger", untended.tummy), need("hygiene", untended.clean), need("joy", untended.happy), need("energy", untended.energy))
}

/** Pets slowly get hungry and tired, but never feel really bad. Port of getPetNeedsWithDecay in src/state/store.js. */
internal fun needsAt(sanctuary: Any?, petId: String, now: Instant): PetNeeds {
    val fields = sanctuary.asFields() ?: newSanctuary
    val saved = savedNeeds(fields, petId)
    val tendedAt = fields["needsLastTendedAt"].asFields()?.number(petId)?.takeIf { it > 0 } ?: return saved
    val hours = ((now.toEpochMilli() - tendedAt) / 3_600_000.0).coerceAtLeast(0.0)
    fun left(need: Int, perHour: Double) = Math.round(need - perHour * hours).coerceAtLeast(LOWEST_NEED).toInt()
    return PetNeeds(left(saved.tummy, 1.5), left(saved.clean, 0.5), left(saved.happy, 0.75), left(saved.energy, 1.0))
}

private const val LOWEST_NEED = 35L

/** The sanctuary after a pet was cared for at [now]. Everything else in it stays as it was. */
internal fun withNeeds(sanctuary: Any?, petId: String, needs: PetNeeds, now: Instant): Fields {
    val before = sanctuary.asFields() ?: newSanctuary
    fun with(key: String, value: Any?) = before[key].asFields().orEmpty() + (petId to value)
    return before +
        ("petNeedsMap" to with("petNeedsMap", needs.toFields())) +
        ("needsLastTendedAt" to with("needsLastTendedAt", now.toEpochMilli()))
}

internal class Friendship(val level: Int, val xp: Long, val sparklesUntil: Long) {
    val needed: Long get() = level * 100L
    val part: Float get() = if (level >= BEST_FRIENDS) 1f else (xp.toFloat() / needed).coerceIn(0f, 1f)
}

private const val BEST_FRIENDS = 10

internal fun friendship(sanctuary: Any?, petId: String): Friendship {
    val saved = (sanctuary.asFields() ?: newSanctuary)["petBondMap"].asFields()?.get(petId).asFields().orEmpty()
    return Friendship(
        (saved.number("level") ?: 1).coerceIn(1, BEST_FRIENDS.toLong()).toInt(),
        (saved.number("xp") ?: 0).coerceAtLeast(0),
        saved.number("pearlyGleamUntil") ?: 0,
    )
}

/** The web goes up one level at a time and keeps what is left over. */
internal fun withFriendship(sanctuary: Any?, petId: String, more: Long, sparklesUntil: Long? = null): Fields {
    val before = sanctuary.asFields() ?: newSanctuary
    val was = friendship(before, petId)
    val xp = was.xp + more
    val isUp = xp >= was.needed && was.level < BEST_FRIENDS
    val now = mapOf(
        "level" to (if (isUp) was.level + 1 else was.level).toLong(),
        "xp" to if (isUp) xp - was.needed else xp,
        "pearlyGleamUntil" to (sparklesUntil ?: was.sparklesUntil),
    )
    return before + ("petBondMap" to before["petBondMap"].asFields().orEmpty() + (petId to now))
}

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

    internal fun toFields(): Fields = mapOf(
        "hunger" to tummy.toLong(), "hygiene" to clean.toLong(), "joy" to happy.toLong(), "energy" to energy.toLong(),
    )
}

/** Before a pet was ever cared for. */
private val untended = PetNeeds(tummy = 70, clean = 80, happy = 80, energy = 80)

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

internal fun savedNeeds(sanctuary: Any?, petId: String): PetNeeds {
    val saved = (sanctuary.asFields() ?: newSanctuary)["petNeedsMap"].asFields()?.get(petId).asFields() ?: return untended
    fun need(key: String, whenMissing: Int) = (saved.number(key) ?: whenMissing.toLong()).coerceIn(0, 100).toInt()
    return PetNeeds(need("hunger", untended.tummy), need("hygiene", untended.clean), need("joy", untended.happy), need("energy", untended.energy))
}

/** The sanctuary after a pet was cared for at [now]. Everything else in it stays as it was. */
internal fun withNeeds(sanctuary: Any?, petId: String, needs: PetNeeds, now: Instant): Fields {
    val before = sanctuary.asFields() ?: newSanctuary
    fun with(key: String, value: Any?) = before[key].asFields().orEmpty() + (petId to value)
    return before +
        ("petNeedsMap" to with("petNeedsMap", needs.toFields())) +
        ("needsLastTendedAt" to with("needsLastTendedAt", now.toEpochMilli()))
}

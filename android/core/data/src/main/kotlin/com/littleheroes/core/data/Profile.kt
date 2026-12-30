package com.littleheroes.core.data

import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.contract.LevelCurves
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged

/** One of the household's kids, as their card on the profile page shows them. */
data class KidCard(
    val kid: KidProfile,
    /** Such as "Little Hero Adventurer". A parent can change it. */
    val role: String,
    val learningLevel: LearningLevel,
    /** Null until the server has told it. */
    val heroLevel: Int?,
    /** The picture is a photo, which is gone once another one takes its place. */
    val hasPhoto: Boolean,
)

/** How a drawn face was made, so that the web can show it as one. */
data class FaceDesign(val style: String, val seed: String, val background: String)

interface ProfileRepository {
    /** Every kid, in the household's own order. */
    val kids: Flow<List<KidCard>>

    /**
     * The picture of the kid who is playing: an address, or the picture itself as a `data:` address.
     * Shows at once and is sent when there is a connection.
     */
    fun setPicture(picture: String, design: FaceDesign? = null)
}

/** DEFAULT_HERO_ROLE in src/state/heroDefaults.js. */
private const val FIRST_ROLE = "Little Hero Adventurer"

internal class HouseholdProfile(private val home: KidHome) : ProfileRepository {
    override val kids: Flow<List<KidCard>> = combine(
        home.profiles, home.forPlayer { path, _ -> home.documents.watchAll("$path/wallets") },
    ) { kids, wallets ->
        kids.map { doc ->
            val wallet = wallets.value.find { it.id == doc.id }?.toKidWallet()
            KidCard(
                doc.toKidProfile(), doc.fields.text("role") ?: FIRST_ROLE, doc.level(),
                wallet?.let { LevelCurves.heroLevelFromCum(it.xp.coerceAtLeast(0)).level }, doc.fields.hasPhoto(),
            )
        }
    }.distinctUntilChanged()

    override fun setPicture(picture: String, design: FaceDesign?) = home.updateHero(
        buildMap {
            put("avatar", picture)
            // The web keeps an old design when a photo comes, and so do we: it only counts for a drawing.
            if (design != null) put("avatarDesign", mapOf("style" to design.style, "seed" to design.seed, "background" to design.background))
        },
    )
}

/** As hasCustomPhoto in src/views/ProfileView.js, for pictures that are kept in the profile itself. */
private fun Fields.hasPhoto(): Boolean {
    val picture = text("avatar").orEmpty()
    return picture.startsWith("data:image/") && !(picture.startsWith("data:image/svg+xml") && this["avatarDesign"].asFields() != null)
}

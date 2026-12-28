package com.littleheroes.core.testing

import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.data.FaceDesign
import com.littleheroes.core.data.KidCard
import com.littleheroes.core.data.Player
import com.littleheroes.core.data.ProfileRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update

/** Two kids. Neither has a picture yet. */
class FakeProfile(private val services: FakeKidServices, private val record: (String) -> Unit) : ProfileRepository {
    override val kids = MutableStateFlow(
        listOf(
            KidCard(services.juniper, "Little Hero Adventurer", LearningLevel.Medium, heroLevel = 6, hasPhoto = false),
            KidCard(services.otis, "Little Hero Adventurer", LearningLevel.Easy, heroLevel = 3, hasPhoto = false),
        ),
    )

    override fun setPicture(picture: String, design: FaceDesign?) {
        record("setPicture ${picture.take(26)} ${design?.style}")
        val id = (services.players.player.value as Player.Playing).kid.id
        kids.update { all ->
            all.map { if (it.kid.id == id) it.copy(kid = it.kid.copy(avatarUrl = picture), hasPhoto = design == null && picture.startsWith("data:")) else it }
        }
    }
}

package com.littleheroes.core.testing

import com.littleheroes.core.data.Activity
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.Island
import com.littleheroes.core.data.IslandPlace
import com.littleheroes.core.data.IslandRepository
import com.littleheroes.core.data.IslandToy
import com.littleheroes.core.data.PlaceKind
import com.littleheroes.core.data.Recorded
import com.littleheroes.core.data.Season
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update

/** A few places of each kind. Change [island] to try another day. */
class FakeIsland(private val services: FakeKidServices, private val record: (String) -> Unit) : IslandRepository {
    override val island = MutableStateFlow(
        Island(
            season = Season.Winter,
            places = listOf(
                secret("shrine_orchard", "Ancient Golden Apple Tree", "Shake the grandest leafy tree 3 times!", "You found the Golden Apple Tree!", 35, isFound = true),
                secret("shrine_waterfall", "Mermaid Waterfall Grotto", "Tap the rushing curtain of the lagoon waterfall!", "Splish! A secret cave behind the waterfall!", 45),
                secret("shrine_rune_circle", "Starlight Chime Monoliths", "Ring the 3 crystal monoliths!", "The constellations shine brightly!", 60),
                secret("shrine_frozen_aurora", "Frozen Aurora Spire", "Winter only: find the ice spire!", "The ice spire hums with light!", 50),
                IslandPlace("chest_1", PlaceKind.Chest, "Movie night box", "Keep your good days going.", "", 100, 50, 50, false, -8f, -14f, daysNeeded = 3),
                IslandPlace("chest_2", PlaceKind.Chest, "Big surprise", "For a whole week of good days.", "", 200, 50, 100, false, -20f, 20f, daysNeeded = 7),
                IslandPlace("landmark_1", PlaceKind.Landmark, "Pancake Cabin", "Your parent put this here for you.", "Come in! You make mornings better.", 35, 15, 18, false, -14f, -26f, look = "hearth_cabin"),
            ),
            toys = mapOf(IslandToy.Tree to 7L, IslandToy.Falls to 3L, IslandToy.Chimes to 5L),
            days = 5,
        ),
    )

    private fun secret(id: String, name: String, clue: String, found: String, coins: Long, isFound: Boolean = false) =
        IslandPlace(id, PlaceKind.Secret, name, clue, found, coins, 20, (coins + 1) / 2, isFound, 0f, 0f)

    /** Set to try a find the server refuses. */
    var error: HeroException? = null

    override suspend fun find(place: IslandPlace): Recorded {
        error?.let { throw it }
        val done = services.activities.record(Activity(place.kind.name, place.id, place.name))
        island.update { now -> now.copy(places = now.places.map { if (it.id == place.id) it.copy(isFound = true) else it }) }
        return done
    }

    override fun play(toy: IslandToy) {
        record("play $toy")
        island.update { it.copy(toys = it.toys + (toy to it.toys.getValue(toy) + 1)) }
    }

    override fun changeSeason(season: Season) {
        record("season $season")
        island.update { it.copy(season = season) }
    }
}

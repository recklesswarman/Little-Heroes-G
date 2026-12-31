package com.littleheroes.core.testing

import com.littleheroes.core.data.VillainDraft
import com.littleheroes.core.data.GoalHabit
import com.littleheroes.core.data.NewThing
import com.littleheroes.core.data.Painting
import com.littleheroes.core.data.StudioKind
import com.littleheroes.core.data.StudioRepository
import com.littleheroes.core.data.StudioThing
import com.littleheroes.core.data.StudioWay
import com.littleheroes.core.data.ThingWords
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update

/** One thing of most kinds. */
class FakeStudio internal constructor(private val record: (String) -> Unit) : StudioRepository {
    override val villainDraft = MutableStateFlow<VillainDraft?>(null)

    override suspend fun dropVillainDraft() {
        record("dropVillainDraft")
        villainDraft.value = null
    }

    override val things = MutableStateFlow(
        listOf(
            StudioThing("t1", StudioKind.PetGear, "Cyber Visor", "/assets/rewards/boots_rocket_jump.svg", StudioWay.Gift, 150),
            StudioThing("t2", StudioKind.Villain, "Plaque Sugar King", "/assets/bosses/sugar_bandit.webp", null, 65),
            StudioThing("t3", StudioKind.Furniture, "Cozy Starlight Bed", "", StudioWay.Shop, 200, heroId = "hero_1"),
            StudioThing("t4", StudioKind.Snack, "Orchard Harvest", "", StudioWay.Goal, 20, heroId = "hero_2"),
        ),
    )

    override val notReceived = MutableStateFlow(emptyMap<String, List<String>>())

    override suspend fun giveAgain(thing: StudioThing) {
        record("giveAgain ${thing.id}")
        notReceived.update { it - thing.id }
    }

    override val blockedTopics = MutableStateFlow(listOf("spiders"))

    override val goalHabits = MutableStateFlow(GoalHabit.entries - GoalHabit.DrinkWater)

    /** What was made, newest last. */
    val given = mutableListOf<NewThing>()

    /** What asking the server for a picture gives. */
    var painting: Painting = Painting.Made("/assets/rewards/boots_rocket_jump.svg")

    override suspend fun paint(kind: StudioKind, idea: String) = painting.also { record("paint $idea") }

    override suspend fun paintDrawing(kind: StudioKind, idea: String, drawing: ByteArray) = painting.also { record("paintDrawing $idea") }

    /** What asking the server for names and a story gives. Null is a server that can't. */
    var said: ThingWords? = null

    override suspend fun words(kind: StudioKind, idea: String) = said

    override suspend fun pictureOf(photo: ByteArray) = "/assets/rewards/astro_belt.svg"

    override suspend fun give(thing: NewThing) {
        record("give ${thing.id}")
        given += thing
        things.update { all -> listOf(StudioThing(thing.id, thing.kind, thing.name, thing.picture, thing.way.takeIf { thing.kind != StudioKind.Villain }, thing.coins, thing.heroId)) + all.filter { it.id != thing.id } }
    }

    override suspend fun takeBack(thing: StudioThing) {
        record("takeBack ${thing.id}")
        things.update { all -> all.filter { it.id != thing.id } }
    }
}

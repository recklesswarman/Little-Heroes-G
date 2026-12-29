package com.littleheroes.core.testing

import com.littleheroes.core.data.HomeScreenRepository
import com.littleheroes.core.data.KidProfile
import com.littleheroes.core.data.KidToday
import com.littleheroes.core.data.QuestState
import com.littleheroes.core.data.QuestToday
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.map
import java.time.LocalDate
import java.time.ZoneId

/** Two made-up kids on December 25, 2026. */
class FakeHomeScreen : HomeScreenRepository {
    override val online = MutableStateFlow(true)
    val kids = MutableStateFlow(
        listOf(
            KidToday(KidProfile("hero_1", "Juniper"), DAY, ZONE, quests = 5, questsLeft = 3, goldPoints = 140, brushingDays = 5, list = JUNIPERS),
            KidToday(KidProfile("hero_2", "Otis"), DAY, ZONE, quests = 4, questsLeft = 0, goldPoints = 60, brushingDays = 1),
        ).associateBy { it.kid.id },
    )

    override fun kid(kidId: String): Flow<KidToday?> = kids.map { it[kidId] }

    private companion object {
        val JUNIPERS = listOf(
            QuestToday("Brush teeth", QuestState.Done), QuestToday("Make the bed", QuestState.ToDo), QuestToday("Water the plants", QuestState.Waiting),
            QuestToday("Read a story", QuestState.TryAgain), QuestToday("Set the table", QuestState.ToDo),
        )
        val DAY: LocalDate = LocalDate.of(2026, 12, 25)
        val ZONE: ZoneId = ZoneId.of("America/New_York")
    }
}

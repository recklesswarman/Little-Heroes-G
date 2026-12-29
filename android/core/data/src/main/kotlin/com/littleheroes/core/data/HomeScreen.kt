package com.littleheroes.core.data

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.mapNotNull
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/** One of a kid's quests today, as a widget shows it. */
data class QuestToday(val title: String, val state: QuestState)

/** One kid's day in a few numbers, for a widget. */
data class KidToday(
    val kid: KidProfile,
    /** The family's day that the numbers are for. */
    val day: LocalDate,
    /** Where the family's days begin and end. */
    val zone: ZoneId,
    val quests: Int,
    /** Still to do, or to do again. What waits for a parent's answer is done for the kid. */
    val questsLeft: Int,
    val goldPoints: Long,
    /** Days of brushing in a row. */
    val brushingDays: Int,
    /** The same quests by name, in the app's order. */
    val list: List<QuestToday> = emptyList(),
)

/** What the widgets on the Home screen show. They work nothing out themselves. */
interface HomeScreenRepository {
    val online: StateFlow<Boolean>

    /** Follows any kid of the household and leaves alone who is playing. Null once that kid is no longer in it. */
    fun kid(kidId: String): Flow<KidToday?>
}

@OptIn(ExperimentalCoroutinesApi::class)
internal class HouseholdHomeScreen(
    private val documents: Documents,
    override val online: StateFlow<Boolean>,
    /** The kids' side of the app, but with this kid playing, for as long as the scope lives. */
    private val homeOf: (kidId: String, scope: CoroutineScope) -> KidHome,
    private val questsOf: (KidHome) -> HouseholdQuests,
) : HomeScreenRepository {
    override fun kid(kidId: String): Flow<KidToday?> = channelFlow {
        val home = homeOf(kidId, this)
        val quests = questsOf(home)
        val wallet = home.forPlayer { path, kid -> documents.watch("$path/wallets/$kid").mapNotNull { it.value } }
        home.player.flatMapLatest { player ->
            when (player) {
                Player.Loading -> emptyFlow()
                // For a moment after the kids came, this one doesn't play yet.
                is Player.Nobody -> if (player.kids.any { it.id == kidId }) emptyFlow() else flowOf(null)
                // An only kid plays without being picked, also when a widget was for another one.
                is Player.Playing -> if (player.kid.id != kidId) flowOf(null) else combine(
                    quests.today, quests.day, quests.brushingDays, wallet, home.clock,
                ) { today, day, brushing, saved, clock ->
                    KidToday(
                        player.kid, day, clock.zone, today.size, today.count { it.state == QuestState.ToDo || it.state == QuestState.TryAgain },
                        Doc(kidId, saved).toKidWallet().goldPointsToSpend, brushing,
                        today.map { QuestToday(it.title, it.state) },
                    )
                }
            }
        }.distinctUntilChanged().collect(::send)
    }
}

/** A device on which only [kidId] plays. Nothing about it is remembered. */
internal class OnlyKid(private val device: DeviceStore, kidId: String) : DeviceStore by device {
    override var kidId: String? = kidId
    override fun setNewsSeen(kidId: String, until: Instant) = Unit
}

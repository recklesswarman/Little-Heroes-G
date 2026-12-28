package com.littleheroes.core.testing

import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.data.Brush
import com.littleheroes.core.data.BrushingKid
import com.littleheroes.core.data.BrushingRepository
import com.littleheroes.core.data.BrushingReward
import com.littleheroes.core.data.BrushingSetup
import com.littleheroes.core.data.BrushingVillain
import com.littleheroes.core.data.BrushingWin
import com.littleheroes.core.data.SongSettings
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update

/** A bedtime brush against the Sugar Bandit King. No song, so a battle starts at once. */
class FakeBrushing internal constructor(private val kids: FakeKidServices, private val record: (String) -> Unit) : BrushingRepository {
    val bandit = BrushingVillain("sugar_bandit", "Sugar Bandit King", 0)
    val kraken = BrushingVillain("plaque_kraken", "Plaque Kraken", 1)

    override val setup = MutableStateFlow(
        BrushingSetup(
            kid = BrushingKid(kids.juniper.id, kids.juniper.name, LearningLevel.Medium),
            others = listOf(BrushingKid(kids.otis.id, kids.otis.name, LearningLevel.Hard)),
            villains = listOf(bandit, kraken),
            songs = SongSettings(showVideo = false),
        ),
    )
    var golden = false
    var pay = BrushingReward.Pay.Paid

    /** What was won, newest last. */
    val wins = mutableListOf<BrushingWin>()

    override fun brushFor(questId: String?, isBedtime: Boolean) = Brush.entries.find { it.chore == questId } ?: Brush.Bedtime
    override suspend fun isGolden(brush: Brush) = golden
    override suspend fun nextVillain() = setup.value.villains.first().also { record("nextVillain") }

    override suspend fun won(win: BrushingWin): List<BrushingReward> {
        record("won ${win.villain.id}")
        wins += win
        val names = listOfNotNull(setup.value.kid.name, setup.value.others.find { it.id == win.mateId }?.name)
        return names.map { name ->
            if (pay != BrushingReward.Pay.Paid) return@map BrushingReward(name, pay, trophy = "Sugar Crown", isNewTrophy = false)
            BrushingReward(
                name, pay, coins = if (win.isGolden) 100 else 50, xp = 75, sparks = 15, goldPoints = 15, goldenCoins = if (win.isGolden) 50 else 0,
                daysInARow = 5, nextStreak = 7 to 60, trophy = "Sugar Crown", isNewTrophy = true, badges = listOf("Enamel Guardian"),
            )
        }
    }

    override fun flossed() {
        record("flossed")
        setup.update { it.copy(floss = false) }
    }

    override fun rinsed() {
        record("rinsed")
        setup.update { it.copy(hasRinsed = true) }
    }
}

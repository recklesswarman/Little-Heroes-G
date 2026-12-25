package com.littleheroes.feature.rewards

import com.littleheroes.core.data.FamilyReward
import com.littleheroes.core.data.GearBonus
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.NewReward
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.RewardsRepository
import com.littleheroes.core.data.ShopItem
import com.littleheroes.core.testing.FakeHeroServices
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow

/** The made-up family, with a server that can be slow and lists a test can change. */
internal class SlowRewards(private val fake: FakeHeroServices = FakeHeroServices()) : HeroServices by fake {
    /** When set, every action waits here until the test completes it. */
    var gate: CompletableDeferred<Unit>? = null
    var failWith: Reason? = null

    /** False when the live list lags behind the server's answer. */
    var listFollows = true
    val saves = mutableListOf<String>()
    val clientIds = mutableListOf<String?>()

    val list = MutableStateFlow(
        listOf(
            FamilyReward("r1", "Movie night", 50, "Experience", "movie", "Pick the film."),
            FamilyReward("r2", "Trip to the park", 80, "Outing", "park", "An hour outside.", setOf("hero_1")),
        ),
    )
    var rewardsFlow: Flow<List<FamilyReward>> = list

    fun priceFromElsewhere(id: String, price: Long) {
        list.value = list.value.map { if (it.id == id) it.copy(costPoints = price) else it }
    }

    private suspend fun answer(call: String) {
        val failure = failWith
        gate?.await()
        if (failure != null) throw HeroException(failure)
        saves += call
    }

    override val rewards = object : RewardsRepository by fake.rewards {
        override val rewards get() = rewardsFlow
        override suspend fun setRewardCost(rewardId: String, costPoints: Long) {
            answer("$rewardId $costPoints")
            if (listFollows) priceFromElsewhere(rewardId, costPoints)
        }
        override suspend fun setShopItemCost(item: ShopItem, costCoins: Long) {
            answer("${item.id} $costCoins")
            fake.rewards.setShopItemCost(item, costCoins)
        }
        override suspend fun setRewardHeroes(rewardId: String, heroIds: Set<String>) {
            answer("$rewardId for ${heroIds.sorted()}")
            if (listFollows) list.value = list.value.map { if (it.id == rewardId) it.copy(heroIds = heroIds) else it }
        }
        override suspend fun setGearBonus(item: ShopItem, bonus: GearBonus) {
            answer("${item.id} ${bonus.kind} ${bonus.percent}")
            fake.rewards.setGearBonus(item, bonus)
        }
        override suspend fun addReward(reward: NewReward) {
            clientIds += reward.clientId
            answer("add ${reward.title} ${reward.costPoints} ${reward.category} ${reward.icon} ${reward.heroIds}")
        }
        override suspend fun removeReward(rewardId: String) {
            answer("remove $rewardId")
            list.value = list.value.filterNot { it.id == rewardId }
        }
    }
}

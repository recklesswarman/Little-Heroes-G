package com.littleheroes.core.testing

import com.littleheroes.core.contract.BrushingSongs
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.data.Account
import com.littleheroes.core.data.AccountRepository
import com.littleheroes.core.data.ApprovalRequest
import com.littleheroes.core.data.Bedtime
import com.littleheroes.core.data.FamilyDevice
import com.littleheroes.core.data.FamilyRepository
import com.littleheroes.core.data.FamilyReward
import com.littleheroes.core.data.GearBonus
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.InboxRepository
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.KidMessage
import com.littleheroes.core.data.NewReward
import com.littleheroes.core.data.PairingCode
import com.littleheroes.core.data.ParentUnlock
import com.littleheroes.core.data.Passkey
import com.littleheroes.core.data.PhotoProof
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.RequestKind
import com.littleheroes.core.data.RewardsRepository
import com.littleheroes.core.data.SecurityRepository
import com.littleheroes.core.data.SettingsRepository
import com.littleheroes.core.data.ShopItem
import com.littleheroes.core.data.ShopItemKind
import com.littleheroes.core.data.SongCheck
import com.littleheroes.core.data.SongSettings
import com.littleheroes.core.data.WaitingTask
import com.littleheroes.core.data.Wallet
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import java.time.Instant
import java.time.LocalTime

/**
 * A made-up family held in memory, for tests. Set [failWith] to make every action fail,
 * and read [calls] to see what screens asked for.
 */
class FakeHeroServices(val now: Instant = Instant.parse("2026-12-25T18:00:00Z")) : HeroServices {
    var failWith: Reason? = null
    val calls = mutableListOf<String>()

    /** What YouTube says about any video asked for. */
    var songCheck: SongCheck = SongCheck.Plays("Two-minute tooth party")

    private fun record(call: String) {
        calls += call
        failWith?.let { throw HeroException(it, "The server said no") }
    }

    override val account = object : AccountRepository {
        override val account = MutableStateFlow<Account>(
            Account.Ready("TESTFAM", "uid_parent", "parent@example.com", isParent = true),
        )
        override suspend fun signInWithEmail(email: String, password: String) {
            record("signInWithEmail $email")
            account.value = Account.NoHousehold(email)
        }
        override suspend fun signInWithGoogle(idToken: String) {
            record("signInWithGoogle")
            account.value = Account.NoHousehold("parent@example.com")
        }
        override suspend fun sendPasswordReset(email: String) = record("sendPasswordReset $email")
        override suspend fun joinHousehold(code: String, pairingToken: String?) {
            record("joinHousehold $code")
            account.value = Account.Ready(code, "uid_parent", "parent@example.com", isParent = true)
        }
        override suspend fun signOut() {
            record("signOut")
            account.value = Account.SignedOut
        }
    }

    override val unlock = object : ParentUnlock {
        override val unlockedUntil = MutableStateFlow<Instant?>(null)
        override val unlockWanted = MutableStateFlow(false)
        override val waitingTasks = MutableStateFlow<List<WaitingTask>>(emptyList())
        override suspend fun isPinSet() = true
        override suspend fun unlockWithPin(pin: String) {
            record("unlockWithPin")
            if (pin != "1234") throw HeroException(Reason.WrongSecret)
            opened()
        }
        override suspend fun passkeyRequestJson(): String {
            record("passkeyRequestJson")
            return "{}"
        }
        override suspend fun unlockWithPasskey(responseJson: String) {
            record("unlockWithPasskey")
            opened()
        }
        private fun opened() {
            unlockedUntil.value = now.plusSeconds(20 * 60)
            unlockWanted.value = false
        }
        override fun cancelUnlock() {
            calls += "cancelUnlock"
            unlockWanted.value = false
        }
        override fun lock() {
            calls += "lock"
            unlockedUntil.value = null
        }
    }

    override val family = object : FamilyRepository {
        override val kids = MutableStateFlow(listOf(Kid("hero_1", "Juniper"), Kid("hero_2", "Otis")))
        override val wallets = MutableStateFlow(
            mapOf(
                "hero_1" to Wallet("hero_1", goldPoints = 140, heldGoldPoints = 0, coins = 85, xp = 420),
                "hero_2" to Wallet("hero_2", goldPoints = 60, heldGoldPoints = 50, coins = 30, xp = 110),
            ),
        )
    }

    override val inbox = object : InboxRepository {
        override val requests = MutableStateFlow(
            listOf(
                ApprovalRequest(
                    id = "req_1", kind = RequestKind.Chore, heroId = "hero_1", title = "Tidy the playroom",
                    goldPoints = 20, coinsAlreadyPaid = 15, createdAt = now.minusSeconds(5 * 60),
                    photo = PhotoProof("https://example.com/photo.jpg", 94, "Toys are on the shelf.", "Tidy star"),
                ),
                ApprovalRequest(
                    id = "req_2", kind = RequestKind.Chore, heroId = "hero_2", title = "Make the bed",
                    goldPoints = 10, coinsAlreadyPaid = 5, createdAt = now.minusSeconds(3 * 60),
                ),
                ApprovalRequest(
                    id = "req_3", kind = RequestKind.Reward, heroId = "hero_2", title = "Movie night",
                    goldPoints = 50, createdAt = now.minusSeconds(60),
                ),
            ),
        )
        override val messages = MutableStateFlow(
            listOf(KidMessage("m1", "hero_2", "Great job today", false, now.minusSeconds(900), "heart", now.minusSeconds(600))),
        )
        override suspend fun approve(request: ApprovalRequest, more: Int) = answer("approve", request)
        override suspend fun reject(request: ApprovalRequest, more: Int) = answer("reject", request)
        private fun answer(call: String, request: ApprovalRequest) {
            record("$call ${request.id}")
            requests.update { all -> all.filterNot { it.id == request.id } }
        }
        override suspend fun sendMessage(heroId: String?, text: String, clientId: String): Instant? {
            record("sendMessage ${heroId ?: "all"} $text")
            return null
        }
    }

    override val rewards = object : RewardsRepository {
        override val rewards = MutableStateFlow(
            listOf(
                FamilyReward("r1", "Movie night", 50, "Experience", "movie", "Pick the film."),
                FamilyReward("r2", "Trip to the park", 80, "Outing", "park", "An hour outside.", setOf("hero_1")),
            ),
        )
        override val shopItems = MutableStateFlow(
            listOf(
                ShopItem("g1", ShopItemKind.Gear, "Star cape", 40, "Capes", GearBonus()),
                ShopItem("t1", ShopItemKind.Theme, "Ocean theme", 60),
            ),
        )
        override suspend fun addReward(reward: NewReward) {
            record("addReward ${reward.title} ${reward.costPoints}")
            rewards.update {
                it + FamilyReward(
                    "r${it.size + 1}", reward.title, reward.costPoints, reward.category,
                    reward.icon, reward.description, reward.heroIds,
                )
            }
        }
        override suspend fun setRewardCost(rewardId: String, costPoints: Long) {
            record("setRewardCost $rewardId $costPoints")
            rewards.update { all -> all.map { if (it.id == rewardId) it.copy(costPoints = costPoints) else it } }
        }
        override suspend fun setRewardHeroes(rewardId: String, heroIds: Set<String>) {
            record("setRewardHeroes $rewardId ${heroIds.sorted()}")
            rewards.update { all -> all.map { if (it.id == rewardId) it.copy(heroIds = heroIds) else it } }
        }
        override suspend fun removeReward(rewardId: String) {
            record("removeReward $rewardId")
            rewards.update { all -> all.filterNot { it.id == rewardId } }
        }
        override suspend fun setShopItemCost(item: ShopItem, costCoins: Long) {
            record("setShopItemCost ${item.id} $costCoins")
            shopItems.update { all -> all.map { if (it.id == item.id) it.copy(costCoins = costCoins) else it } }
        }
        override suspend fun setGearBonus(item: ShopItem, bonus: GearBonus) {
            record("setGearBonus ${item.id} ${bonus.kind} ${bonus.percent}")
            shopItems.update { all -> all.map { if (it.id == item.id) it.copy(bonus = bonus) else it } }
        }
    }

    override val security = object : SecurityRepository {
        override val devices = MutableStateFlow(
            listOf(
                FamilyDevice("uid_parent", "dev_1", "My phone", isParent = true, isThisDevice = true, lastSeenAt = now),
                FamilyDevice("uid_tab", "dev_2", "Kid tablet", isParent = false, isThisDevice = false, lastSeenAt = now.minusSeconds(3600)),
            ),
        )
        override val bedtime = MutableStateFlow(Bedtime(true, LocalTime.of(21, 0), LocalTime.of(7, 0)))
        private val saved = mutableListOf<Passkey>()

        override suspend fun setBedtime(bedtime: Bedtime) {
            record("setBedtime ${bedtime.enabled} ${bedtime.start} ${bedtime.end}")
            this.bedtime.value = bedtime
        }
        override suspend fun setPin(newPin: String) = record("setPin")
        override suspend fun createPairingCode(): PairingCode {
            record("createPairingCode")
            return PairingCode("TESTFAM", "ABCD-1234", now.plusSeconds(15 * 60))
        }
        override suspend fun signOutDevice(device: FamilyDevice) {
            record("signOutDevice ${device.uid}")
            devices.update { all -> all.filterNot { it.uid == device.uid } }
        }
        override suspend fun passkeys(): List<Passkey> {
            record("passkeys")
            return saved.toList()
        }
        override suspend fun passkeyCreationJson(): String {
            record("passkeyCreationJson")
            return "{}"
        }
        override suspend fun addPasskey(responseJson: String, label: String) {
            record("addPasskey $label")
            saved += Passkey("key_${saved.size + 1}", label, now)
        }
        override suspend fun removePasskey(id: String) {
            record("removePasskey $id")
            saved.removeAll { it.id == id }
        }
    }

    override val settings = object : SettingsRepository {
        override val levels = MutableStateFlow(mapOf("hero_1" to LearningLevel.Medium, "hero_2" to LearningLevel.Easy))
        override val songs = MutableStateFlow(SongSettings())
        override suspend fun setLevel(kid: Kid, level: LearningLevel) {
            record("setLevel ${kid.id} ${level.key}")
            levels.update { it + (kid.id to level) }
        }
        override suspend fun setSongVideo(show: Boolean) {
            record("setSongVideo $show")
            songs.update { it.copy(showVideo = show) }
        }
        override suspend fun setSongIntro(seconds: Int) {
            record("setSongIntro $seconds")
            songs.update { it.copy(introSeconds = seconds) }
        }
        override suspend fun checkSong(videoId: String): SongCheck {
            calls += "checkSong $videoId"
            return songCheck
        }
        override suspend fun addSong(song: BrushingSongs.Song) {
            record("addSong ${song.id} ${song.title}")
            songs.update { it.copy(songs = it.songs + song) }
        }
        override suspend fun removeSong(song: BrushingSongs.Song) {
            record("removeSong ${song.id}")
            songs.update { all -> all.copy(songs = all.songs.filterNot { it.id == song.id }) }
        }
        override suspend fun restoreStarterSongs() {
            record("restoreStarterSongs")
            songs.update { all -> all.copy(songs = (all.songs + BrushingSongs.starters).distinctBy { it.id }) }
        }
    }
}

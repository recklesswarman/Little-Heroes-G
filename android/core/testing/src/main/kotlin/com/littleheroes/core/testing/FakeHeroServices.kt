package com.littleheroes.core.testing

import com.littleheroes.core.contract.BrushingSongs
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.contract.Pronouns
import com.littleheroes.core.contract.SafetyEvent
import com.littleheroes.core.contract.SafetyKind
import com.littleheroes.core.contract.StoryAge
import com.littleheroes.core.contract.StoryMood
import com.littleheroes.core.contract.StoryProfile
import com.littleheroes.core.contract.StoryVoice
import com.littleheroes.core.data.Account
import com.littleheroes.core.data.AccountRepository
import com.littleheroes.core.data.AppRelease
import com.littleheroes.core.data.AppUpdate
import com.littleheroes.core.data.ApprovalRequest
import com.littleheroes.core.data.Bedtime
import com.littleheroes.core.data.ChangeKind
import com.littleheroes.core.data.CoachRepository
import com.littleheroes.core.data.Coaching
import com.littleheroes.core.data.FamilyDevice
import com.littleheroes.core.data.FamilyRepository
import com.littleheroes.core.data.ChoreKind
import com.littleheroes.core.data.ChoresRepository
import com.littleheroes.core.data.ParentChore
import com.littleheroes.core.data.Reminder
import com.littleheroes.core.data.Routines
import com.littleheroes.core.data.PeopleRepository
import com.littleheroes.core.data.Parent
import com.littleheroes.core.data.NewKid
import com.littleheroes.core.data.ProfileChange
import com.littleheroes.core.data.Household
import com.littleheroes.core.data.FamilyKid
import com.littleheroes.core.data.FamilyReward
import com.littleheroes.core.data.FamilyStories
import com.littleheroes.core.data.GearBonus
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroMessage
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.HomemadePet
import com.littleheroes.core.data.InboxRepository
import com.littleheroes.core.data.InsightsRepository
import com.littleheroes.core.data.InstallPermission
import com.littleheroes.core.data.InternetAnswer
import com.littleheroes.core.data.InternetReason
import com.littleheroes.core.data.InternetSettings
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.KidMessage
import com.littleheroes.core.data.KidNumbers
import com.littleheroes.core.data.KidScreenTime
import com.littleheroes.core.data.KidStories
import com.littleheroes.core.data.MissedChore
import com.littleheroes.core.data.KidWeek
import com.littleheroes.core.data.ManagedTablet
import com.littleheroes.core.data.NewReward
import com.littleheroes.core.data.PairingCode
import com.littleheroes.core.data.ParentUnlock
import com.littleheroes.core.data.Passkey
import com.littleheroes.core.data.PhotoProof
import com.littleheroes.core.data.Pillar
import com.littleheroes.core.data.PillarKind
import com.littleheroes.core.data.PushRepository
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.Records
import com.littleheroes.core.data.RequestKind
import com.littleheroes.core.data.RewardsRepository
import com.littleheroes.core.data.ScreenRules
import com.littleheroes.core.data.ScreenTimeRepository
import com.littleheroes.core.data.SecurityRepository
import com.littleheroes.core.data.SeenDevice
import com.littleheroes.core.data.SettingsRepository
import com.littleheroes.core.data.ShopItem
import com.littleheroes.core.data.ShopItemKind
import com.littleheroes.core.data.Skill
import com.littleheroes.core.data.SongCheck
import com.littleheroes.core.data.SongSettings
import com.littleheroes.core.data.StoryControlsRepository
import com.littleheroes.core.data.StoryFriend
import com.littleheroes.core.data.StoryProfileChange
import com.littleheroes.core.data.StoryReadingRepository
import com.littleheroes.core.data.Switches
import com.littleheroes.core.data.SwitchesRepository
import com.littleheroes.core.data.TabletAction
import com.littleheroes.core.data.TabletInternet
import com.littleheroes.core.data.TabletInternetRepository
import com.littleheroes.core.data.TaskRecord
import com.littleheroes.core.data.TaskStatus
import com.littleheroes.core.data.UpdateStep
import com.littleheroes.core.data.UpdatesRepository
import com.littleheroes.core.data.WaitingTask
import com.littleheroes.core.data.Wallet
import com.littleheroes.core.data.WalletChange
import com.littleheroes.core.data.WeeklyReportRepository
import java.time.Instant
import java.time.ZoneId
import java.time.LocalTime
import kotlin.time.Duration
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update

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

    override val switches = object : SwitchesRepository {
        override val switches = MutableStateFlow(Switches())
        override suspend fun refresh(): Boolean {
            calls += "refreshSwitches"
            return failWith == null
        }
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
        override suspend fun joinAsKid(code: String, pairingToken: String?) {
            record("joinAsKid $code")
            account.value = Account.Ready(code, "uid_tablet", null, isParent = false)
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
        override suspend fun askForParent(task: WaitingTask) {
            calls += "askForParent ${task.task}"
            unlockedUntil.value = null
            waitingTasks.value = listOf(task)
            unlockWanted.value = true
            unlockWanted.first { !it }
            waitingTasks.value = emptyList()
            if (unlockedUntil.value == null) throw HeroException(Reason.Cancelled)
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
        override val missed = MutableStateFlow(emptyList<MissedChore>())
        override suspend fun countMissed(chore: MissedChore) = answered("countMissed", chore)
        override suspend fun removeMissed(chore: MissedChore) = answered("removeMissed", chore)
        private fun answered(call: String, chore: MissedChore) {
            record("$call ${chore.id}")
            missed.update { all -> all.filterNot { it.id == chore.id } }
        }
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
        override val fromKids = MutableStateFlow(emptyList<HeroMessage>())
        override suspend fun sendVoice(heroId: String?, audio: ByteArray, clientId: String): Instant? {
            record("sendVoice ${heroId ?: "all"} ${audio.size}")
            return null
        }
        override suspend fun recording(messageId: String): ByteArray {
            record("recording $messageId")
            return byteArrayOf(1, 2, 3)
        }
        override suspend fun markSeen(messageIds: List<String>) {
            record("markSeen ${messageIds.joinToString(" ")}")
            fromKids.update { all -> all.map { if (it.id in messageIds) it.copy(isNew = false) else it } }
            messages.update { all -> all.map { if (it.id in messageIds) it.copy(isReplyNew = false) else it } }
        }
        override suspend fun deleteMessages(messageIds: List<String>) {
            record("deleteMessages ${messageIds.joinToString(" ")}")
            fromKids.update { all -> all.filterNot { it.id in messageIds } }
            messages.update { all -> all.filterNot { it.id in messageIds } }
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

    override val kidShop = FakeKidShop(::record)
    override val gifts = FakeGifts(::record)
    override val kidPets = FakeKidPets({ now }, ::record)
    override val kidHq = FakeKidHq(kidPets.pets.value.buddy, ::record)

    override val screenTime = object : ScreenTimeRepository {
        override val kids = MutableStateFlow(
            listOf(
                KidScreenTime(Kid("hero_1", "Juniper"), 45, 15, false, ScreenRules(60, 2, "")),
                KidScreenTime(Kid("hero_2", "Otis"), 30, 25, false, ScreenRules(45, 2, "")),
            ),
        )
        private fun change(kid: Kid, to: (KidScreenTime) -> KidScreenTime) {
            kids.update { all -> all.map { if (it.kid.id == kid.id) to(it) else it } }
        }
        override suspend fun addMinutes(kid: Kid, minutes: Int) {
            record("addMinutes ${kid.id} $minutes")
            change(kid) { it.copy(savedMinutes = (it.savedMinutes + minutes).coerceAtLeast(0)) }
        }
        override suspend fun setPaused(kid: Kid, paused: Boolean) {
            record("setPaused ${kid.id} $paused")
            change(kid) { it.copy(paused = paused) }
        }
        override suspend fun setRules(kid: Kid, rules: ScreenRules) {
            record("setRules ${kid.id} ${rules.dayLimit} ${rules.minutesPerPoint} ${rules.message}")
            change(kid) { it.copy(rules = rules) }
        }
    }

    /** What the next call answers. Changes made through this fake show in it. */
    var internetAnswer: InternetAnswer = InternetAnswer.Ready(
        TabletInternet(
            tablets = listOf(
                ManagedTablet(
                    "juniper-1", "Juniper's tablet", "hero_1", "AA:BB:CC:00:00:01",
                    offAt = LocalTime.of(21, 0), onAt = LocalTime.of(7, 0),
                    until = now.plusSeconds(3600), lastSeen = now,
                ),
                ManagedTablet(
                    "otis-1", "Otis's tablet", "hero_2", "AA:BB:CC:00:00:02",
                    offAt = LocalTime.of(21, 0), onAt = LocalTime.of(7, 0),
                    online = false, reason = InternetReason.ParentOff, until = now.plusSeconds(7200),
                    lastSeen = now.minusSeconds(240),
                ),
            ),
            settings = InternetSettings(alerts = false),
            devices = listOf(
                SeenDevice("AA:BB:CC:00:00:01", "Galaxy Tab S10", now),
                SeenDevice("AA:BB:CC:00:00:02", "Galaxy Tab A9+", now.minusSeconds(240)),
                SeenDevice("AA:BB:CC:00:00:03", "Unknown device", now.minusSeconds(120)),
            ),
        ),
    )

    /** What the server offers. */
    var newestRelease: AppRelease? = null
    var installPermission = InstallPermission.Given
    val appUpdate = MutableStateFlow(AppUpdate(installed = 2))

    override val updates = object : UpdatesRepository {
        override val update = appUpdate
        private fun found() = appUpdate.update { it.copy(newest = newestRelease, checkedAt = now) }
        override suspend fun look() {
            record("lookForUpdate")
            found()
        }
        override suspend fun lookIfUnlocked() {
            if (failWith == null) found()
        }
        override fun download() {
            calls += "downloadUpdate"
            appUpdate.update { it.copy(step = UpdateStep.Downloading(0)) }
        }
        override fun cancel() {
            calls += "cancelUpdate"
            appUpdate.update { it.copy(step = UpdateStep.None) }
        }
        override fun permission() = installPermission
        override fun install() {
            calls += "installUpdate"
            appUpdate.update { it.copy(step = UpdateStep.Installing) }
        }
    }

    override val tabletInternet = object : TabletInternetRepository {
        private fun change(to: (TabletInternet) -> TabletInternet): InternetAnswer {
            (internetAnswer as? InternetAnswer.Ready)?.let { internetAnswer = InternetAnswer.Ready(to(it.internet)) }
            return internetAnswer
        }

        override suspend fun look(withDevices: Boolean): InternetAnswer {
            record("look $withDevices")
            return internetAnswer
        }

        override suspend fun act(action: TabletAction, tabletId: String): InternetAnswer {
            record("$action $tabletId")
            return change { internet ->
                internet.copy(
                    tablets = internet.tablets.map {
                        when {
                            it.id != tabletId -> it
                            action == TabletAction.Off -> it.copy(online = false, reason = InternetReason.ParentOff)
                            action == TabletAction.On -> it.copy(online = true, reason = InternetReason.ParentOn)
                            action == TabletAction.Extend -> it.copy(online = true, reason = InternetReason.ExtraTime)
                            else -> it.copy(online = true, reason = InternetReason.Daytime)
                        }
                    },
                )
            }
        }

        override suspend fun save(tablets: List<ManagedTablet>, settings: InternetSettings): InternetAnswer {
            record("saveTablets ${tablets.joinToString { "${it.name}/${it.kidId}/${it.client}/${it.offAt}-${it.onAt}" }} ${settings.youtube} ${settings.safeSearch} ${settings.alerts}")
            return change { it.copy(tablets = tablets, settings = settings) }
        }

        override suspend fun removeAll(): InternetAnswer {
            record("removeAllTablets")
            return change { it.copy(tablets = emptyList()) }
        }
    }

    private val today = now.atZone(ZoneId.systemDefault()).toLocalDate()

    private fun done(daysAgo: Long, kidId: String, title: String, points: Long, status: TaskStatus = TaskStatus.Done) =
        TaskRecord("log_${daysAgo}_${kidId}_$title", kidId, title, now.minusSeconds(daysAgo * 86_400), today.minusDays(daysAgo), status, points)

    private fun change(daysAgo: Long, kidId: String, kind: ChangeKind, coins: Long, points: Long, itemId: String? = null) =
        WalletChange(
            "txn_${daysAgo}_${kidId}_$kind", kidId, now.minusSeconds(daysAgo * 86_400 + 60), today.minusDays(daysAgo), kind, coins, points, itemId,
        )

    /** Five days of made-up records. Two days ago has none. */
    val records = MutableStateFlow(
        Records(
            kids = listOf(
                KidNumbers(
                    Kid("hero_1", "Juniper"), 85, 640, streak = 5, usedToday = 15, dayLimit = 60, minutesPerPoint = 2,
                    minutesSince = today.minusDays(4), minutesByDay = mapOf(today.minusDays(1) to 40, today.minusDays(3) to 60),
                ),
                KidNumbers(
                    Kid("hero_2", "Otis"), 40, 310, streak = 3, usedToday = 25, dayLimit = 45, minutesPerPoint = 2,
                    minutesSince = today.minusDays(3), minutesByDay = mapOf(today.minusDays(1) to 20),
                ),
            ),
            tasks = listOf(
                done(0, "hero_1", "Brush teeth", 10), done(0, "hero_1", "Make the bed", 5), done(0, "hero_2", "Feed the fish", 5),
                done(0, "hero_2", "Read a book", 10, TaskStatus.Waiting), done(1, "hero_1", "Brush teeth", 10),
                done(1, "hero_1", "Tidy toys", 5), done(1, "hero_2", "Brush teeth", 10), done(3, "hero_1", "Homework", 20),
                done(4, "hero_2", "Make the bed", 5, TaskStatus.Refused),
            ),
            today = today,
            changes = listOf(
                change(0, "hero_2", ChangeKind.Earned, 30, 15),
                change(1, "hero_1", ChangeKind.Traded, 0, -80, "movie"),
                change(1, "hero_2", ChangeKind.Bought, -150, 0, "boots"),
            ),
        ),
    )

    val skills = MutableStateFlow(
        mapOf(
            "hero_1" to mapOf(
                "RF.K.1.d" to Skill(mastery = 92, tries = 12),
                "RF.K.2.a" to Skill(mastery = 85, tries = 9),
                "RF.K.2.b" to Skill(mastery = 64, tries = 6, reviewAt = now.minusSeconds(60)),
                "RF.K.3.a" to Skill(mastery = 58, tries = 4),
            ),
        ),
    )

    override val insights = object : InsightsRepository {
        override val skills: Flow<Map<String, Map<String, Skill>>> = this@FakeHeroServices.skills
        override val records: Flow<Records> = this@FakeHeroServices.records
    }

    override val weeklyReport = object : WeeklyReportRepository {
        override val weeks: Flow<List<KidWeek>> = MutableStateFlow(
            listOf(
                KidWeek(Kid("hero_1", "Juniper"), 14, 6, 4, 11, 2, 85, 1, emptyList()),
                KidWeek(Kid("hero_2", "Otis"), 9, 5, 2, 10, 3, 40, 0, emptyList()),
            ),
        )
        override suspend fun send() = record("sendReport")
    }

    override val coach = object : CoachRepository {
        override suspend fun write(kidId: String?, weeksAgo: Int): Coaching {
            record("writeCoaching $kidId $weeksAgo")
            return Coaching(
                summary = "Juniper brushed 11 times and read 4 times. Mornings go well.",
                milestone = "Five days in a row.",
                nextWeek = "Start the bedtime routine 10 minutes earlier.",
                pillars = listOf(
                    Pillar(PillarKind.Routines, "14 chores on 6 days", "Keep the morning list short."),
                    Pillar(PillarKind.Learning, "4 reading times", "Read one book together."),
                ),
                habits = listOf("bedtime_rest"),
                reward = "Family story night",
            )
        }
        override suspend fun ask(question: String): String {
            record("ask $question")
            return "Juniper has 5 days in a row and Otis has 3."
        }
        override suspend fun addFocusHabit(kid: Kid, habit: String) = record("addFocusHabit ${kid.id} $habit")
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
        override suspend fun setSmallSongVideo(small: Boolean) {
            record("setSmallSongVideo $small")
            songs.update { it.copy(isSmall = small) }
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

    override val meals = FakeMeals(now, ::record)
    override val fridge = FakeFridge(now) { calls += it }
    override val studio = FakeStudio(::record)
    override val rex = FakeRex(::record)
    override val spelling = FakeSpelling(now, ::record)
    override val weeklyItems = FakeWeeklyItems(::record)

    override val storyControls = object : StoryControlsRepository {
        override val kids = MutableStateFlow(
            mapOf(
                "hero_1" to KidStories(
                    StoryProfile(kid = Pronouns.She),
                    listOf(StoryFriend("Pip", "firefly", "shy but kind"), StoryFriend("Drift", "otter", "always sleepy"), StoryFriend("Moss", "owl")),
                    hasMemory = true,
                ),
                "hero_2" to KidStories(StoryProfile(age = StoryAge.Threes, mood = StoryMood.Silly, kid = Pronouns.He, pet = Pronouns.It)),
            ),
        )
        override val family = MutableStateFlow(
            FamilyStories(
                blockedTopics = listOf("spiders", "thunder", "monsters", "being lost", "needles"),
                ideas = listOf("A dragon who collects lullabies.", "A picnic on the moon with soup.", "A lighthouse that is afraid of the dark."),
                homemadePets = listOf(HomemadePet("custom_1", "Biscuit", "beast", heroId = "hero_1")),
                safetyLog = listOf(
                    event(15, SafetyKind.ChapterFallback, "hero_1", "blocked-term"),
                    event(60 * 23, SafetyKind.WishBlocked, "hero_2", "wish-filtered"),
                    event(60 * 26, SafetyKind.MessageBlocked, "hero_2", "avoid-topic"),
                    event(60 * 50, SafetyKind.BooksHidden, "hero_1", "avoid-topic"),
                ),
            ),
        )

        private fun event(minutesAgo: Long, kind: SafetyKind, heroId: String, reason: String) =
            SafetyEvent(now.minusSeconds(minutesAgo * 60).toEpochMilli(), kind, heroId, reason)

        private fun change(kid: Kid, change: KidStories.() -> KidStories) =
            kids.update { all -> all + (kid.id to (all[kid.id] ?: KidStories()).change()) }

        override suspend fun changeProfile(kid: Kid, change: StoryProfileChange) {
            record("changeProfile ${kid.id} ${listOfNotNull(change.age, change.mood, change.kid, change.pet?.let { "pet $it" })}")
            change(kid) {
                copy(
                    profile = StoryProfile(
                        change.age ?: profile.age, change.mood ?: profile.mood,
                        change.kid ?: profile.kid, change.pet ?: profile.pet,
                    ),
                )
            }
        }
        override suspend fun forgetFriend(kid: Kid, friend: StoryFriend) {
            record("forgetFriend ${kid.id} ${friend.name}")
            change(kid) { copy(friends = friends - friend) }
        }
        override suspend fun clearMemory(kid: Kid) {
            record("clearMemory ${kid.id}")
            change(kid) { copy(friends = emptyList(), hasMemory = false) }
        }
        override suspend fun blockTopic(topic: String) {
            record("blockTopic $topic")
            family.update { it.copy(blockedTopics = it.blockedTopics + topic) }
        }
        override suspend fun unblockTopic(topic: String) {
            record("unblockTopic $topic")
            family.update { it.copy(blockedTopics = it.blockedTopics - topic) }
        }
        override suspend fun setFreshIdeas(on: Boolean) {
            record("setFreshIdeas $on")
            family.update { it.copy(freshIdeas = on) }
        }
        override suspend fun addIdea(idea: String) {
            record("addIdea $idea")
            family.update { it.copy(ideas = it.ideas + idea) }
        }
        override suspend fun removeIdea(idea: String) {
            record("removeIdea $idea")
            family.update { it.copy(ideas = it.ideas - idea) }
        }
        override suspend fun setVoice(kid: Kid, petId: String?) {
            record("setVoice ${kid.id} $petId")
            family.update { it.copy(voices = if (petId == null) it.voices - kid.id else it.voices + (kid.id to petId)) }
        }
        override suspend fun clearSafetyLog() {
            record("clearSafetyLog")
            family.update { it.copy(safetyLog = emptyList()) }
        }
    }

    override val storyReading = object : StoryReadingRepository {
        override suspend fun recording(text: String, voice: StoryVoice, patience: Duration): ByteArray? = null
    }

    override val push = object : PushRepository {
        override suspend fun registerPush(code: String, role: String, heroId: String?, installationId: String, appVersion: Long?) =
            record("registerPush $code $role ${heroId.orEmpty()} $installationId")

        override suspend fun unregisterPush(code: String, installationId: String) =
            record("unregisterPush $code $installationId")
    }

    override val people = object : PeopleRepository {
        override val kids = MutableStateFlow(
            listOf(
                FamilyKid(Kid("hero_1", "Juniper"), "Dragon Explorer", 5, Wallet("hero_1", 85, 0, 640, 4200)),
                FamilyKid(Kid("hero_2", "Otis"), "Super Pup", 3, Wallet("hero_2", 40, 0, 310, 1500)),
            ),
        )
        override val household = MutableStateFlow(
            Household("HERO-0000", listOf(Parent("uid_parent", "parent@example.com", "Alex", isOwner = true, isPending = false))),
        )

        override suspend fun addParent(email: String, name: String) {
            record("addParent $email")
            household.update { it.copy(parents = it.parents + Parent(null, email, name.ifBlank { email.substringBefore('@') }, isOwner = false, isPending = true)) }
        }

        override suspend fun removeParent(parent: Parent) {
            record("removeParent ${parent.email}")
            household.update { it.copy(parents = it.parents - parent) }
        }

        override suspend fun addKid(kid: NewKid, clientId: String) {
            record("addKid ${kid.name} ${kid.level.key} ${kid.readingLevel.key} ${kid.habits} ${kid.interests} ${kid.coins} ${kid.points}")
            val id = "hero_${kids.value.size + 1}"
            kids.update { it + FamilyKid(Kid(id, kid.name), kid.title, 0, Wallet(id, kid.points, 0, kid.coins, 0)) }
        }

        override suspend fun saveProfile(kid: Kid, change: ProfileChange) = record("saveProfile ${kid.id} $change")

        override suspend fun setAdjustsItself(kid: Kid, on: Boolean) = record("setAdjustsItself ${kid.id} $on")

        override suspend fun startLearningAgain(kid: Kid) = record("startLearningAgain ${kid.id}")

        override suspend fun removeKid(kid: Kid, clientId: String) {
            record("removeKid ${kid.id}")
            kids.update { all -> all.filterNot { it.kid.id == kid.id } }
        }

        override suspend fun setBalances(kid: Kid, seen: Wallet, coins: Long, points: Long, level: Int, clientId: String) =
            record("setBalances ${kid.id} $coins $points $level")
    }

    override val chores = object : ChoresRepository {
        override val chores = MutableStateFlow(
            listOf(
                ParentChore(ChoreKind.Chore, "bed", "Make your bed", "bed", "Morning", "", false, emptySet(), 20, 10),
                ParentChore(ChoreKind.Chore, "toys", "Clean up toys", "toys", "Afternoon", "Blocks in the box.", true, setOf("hero_1"), 35, 15),
                ParentChore(ChoreKind.Habit, "water", "Drink 4 cups of water", "water_drop", "Daily", "", false, emptySet(), 15, 5),
            ),
        )
        override val routines = MutableStateFlow(Routines(120, "medium", "standard", mapOf("hero_1" to setOf(Reminder.Floss))))

        override suspend fun save(chore: ParentChore) {
            record("saveChore ${chore.kind.key} ${chore.title} ${chore.timeWindow} ${chore.coins} ${chore.points} ${chore.heroIds.sorted()} ${chore.schoolDaysOnly}")
            chores.update { all -> all.filterNot { it.id == chore.id && it.kind == chore.kind } + chore }
        }

        override suspend fun remove(chore: ParentChore) {
            record("removeChore ${chore.kind.key} ${chore.id}")
            chores.update { all -> all - chore }
        }

        override suspend fun setBattleSeconds(seconds: Int) = record("setBattleSeconds $seconds")
        override suspend fun setCameraSensitivity(level: String) = record("setCameraSensitivity $level")
        override suspend fun setTimers(mode: String) = record("setTimers $mode")
        override suspend fun setReminder(kid: Kid, reminder: Reminder, on: Boolean) = record("setReminder ${kid.id} ${reminder.key} $on")
    }

    override val kid = FakeKidServices(::record, spelling.lists)

    override val homeScreen = FakeHomeScreen()
}

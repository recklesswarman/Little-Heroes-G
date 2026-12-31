package com.littleheroes.core.data

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.flowOf
import java.time.Instant

/*
 * What screens may use. Screens never touch Firebase.
 *
 * Every suspend function here throws only [HeroException] (and CancellationException).
 * Actions that need the parent's PIN or fingerprint ask for it themselves, through
 * [ParentUnlock], and then carry on. Screens don't check for it.
 */

sealed interface Account {
    data object Loading : Account

    /** The household can't be reached yet. The app keeps trying by itself. */
    data class CantLoad(val reason: Reason) : Account
    data object SignedOut : Account

    /** Signed in, but not linked to a household yet. */
    data class NoHousehold(val email: String?) : Account

    data class Ready(
        val householdCode: String,
        val uid: String,
        val email: String?,
        /** Decided by the server when this device joined. */
        val isParent: Boolean,
    ) : Account
}

interface AccountRepository {
    val account: StateFlow<Account>

    suspend fun signInWithEmail(email: String, password: String)
    suspend fun signInWithGoogle(idToken: String)
    suspend fun sendPasswordReset(email: String)

    /** [pairingToken] comes from a pairing code, when the household asks for one. */
    suspend fun joinHousehold(code: String, pairingToken: String? = null)

    /** For a kids' tablet: joins with an account that has no name or email, unless one is signed in already. */
    suspend fun joinAsKid(code: String, pairingToken: String? = null)
    suspend fun signOut()
}

enum class ParentTask {
    Approve, Reject, SendMessage, HearMessage, DeleteMessage, AddReward, ChangeReward, RemoveReward, TakeBack, GiveThing, GiveAgain, ChangeShopItem, ChangeGearBonus,
    ChangeLevel, ChangeSongs, ChangeStories, ChangeKidStories, ChangeStoryVoice, SetBedtime, ChangeScreenTime, TabletInternet, SendReport, ChangePin, Pair, LogOutDevice, AddPasskey, RemovePasskey, OpenParentSide,
    AddParent, RemoveParent, RemoveKid, ChangeBalance, AddKid, ChangeKid, ChangeChore, RemoveChore, ChangeRoutines, ChangeRex, ChangeSpelling, UpdateApp,
    ChangeWeeklyItems, PickTheme, CheckNewItems,
}

/** An action that waits for the PIN, so the parent can see what entering it will do. */
data class WaitingTask(
    val task: ParentTask,
    /** The request, reward or device it is about. */
    val name: String? = null,
    /** How many more of the same come after it. */
    val more: Int = 0,
)

/** The server's short parent session (PIN or passkey). */
interface ParentUnlock {
    /** When the session ends, or null while locked. */
    val unlockedUntil: StateFlow<Instant?>

    /** True while an action waits for the parent. The app then shows the unlock screen. */
    val unlockWanted: StateFlow<Boolean>

    /** What will go ahead once the parent unlocks, oldest first. */
    val waitingTasks: StateFlow<List<WaitingTask>>

    suspend fun isPinSet(): Boolean

    /** After several wrong PINs this fails with [Reason.TooManyTries] for a while. */
    suspend fun unlockWithPin(pin: String)

    /** Options for Android's passkey sheet, as JSON. [Reason.NoLongerThere] when the household has no passkey. */
    suspend fun passkeyRequestJson(): String
    suspend fun unlockWithPasskey(responseJson: String)

    /**
     * Asks for the PIN or fingerprint now, also when a session is still open. Returns once a parent has
     * proved it's them, and fails with [Reason.Cancelled] when they close the screen.
     */
    suspend fun askForParent(task: WaitingTask)

    /** The parent closed the unlock screen. Waiting actions fail with [Reason.Cancelled]. */
    fun cancelUnlock()
    fun lock()
}

interface FamilyRepository {
    /** In the household's own order. */
    val kids: Flow<List<Kid>>
    val wallets: Flow<Map<String, Wallet>>
}

interface InboxRepository {
    /** Waiting requests, oldest first. */
    val requests: Flow<List<ApprovalRequest>>

    /** To the kids, newest first. */
    val messages: Flow<List<KidMessage>>

    /** From the kids, newest first. */
    val fromKids: Flow<List<HeroMessage>>

    /** Chores the server refused, the longest ago first. */
    val missed: Flow<List<MissedChore>> get() = flowOf(emptyList())

    /** Pays it after all. */
    suspend fun countMissed(chore: MissedChore) {}

    /** Drops it, and nothing is paid. */
    suspend fun removeMissed(chore: MissedChore) {}

    /** [more] is how many answers follow this one, for the unlock screen. */
    suspend fun approve(request: ApprovalRequest, more: Int = 0)
    suspend fun reject(request: ApprovalRequest, more: Int = 0)

    /**
     * [heroId] null sends to every kid. Retry with the same [clientId], so nothing arrives twice.
     * Returns when the alert will show if bedtime holds it back.
     */
    suspend fun sendMessage(heroId: String?, text: String, clientId: String): Instant?

    /** The same with a recording: AAC, up to [MAX_VOICE_SECONDS] long. */
    suspend fun sendVoice(heroId: String?, audio: ByteArray, clientId: String): Instant?

    /** The recording of a message to or from a kid. */
    suspend fun recording(messageId: String): ByteArray

    /** This parent has read or heard these. Never asks for the PIN: without a connection they stay new. */
    suspend fun markSeen(messageIds: List<String>)

    /** For good, for the kids too, with their recordings. */
    suspend fun deleteMessages(messageIds: List<String>)
}

interface RewardsRepository {
    val rewards: Flow<List<FamilyReward>>

    /** False while [rewards] is this device's saved copy and may be out of date. */
    val rewardsAreLive: Flow<Boolean> get() = flowOf(true)
    val shopItems: Flow<List<ShopItem>>

    /** Safe to try again, also when an earlier try reached the server: see [NewReward.clientId]. */
    suspend fun addReward(reward: NewReward)
    suspend fun setRewardCost(rewardId: String, costPoints: Long)

    /** Empty means every kid. */
    suspend fun setRewardHeroes(rewardId: String, heroIds: Set<String>)

    /** Kids' waiting requests for it stay in the inbox until a parent answers them. */
    suspend fun removeReward(rewardId: String)
    suspend fun setShopItemCost(item: ShopItem, costCoins: Long)
    suspend fun setGearBonus(item: ShopItem, bonus: GearBonus)
}

interface SecurityRepository {
    val devices: Flow<List<FamilyDevice>>
    val bedtime: Flow<Bedtime>

    suspend fun setBedtime(bedtime: Bedtime)
    suspend fun setPin(newPin: String)
    suspend fun createPairingCode(): PairingCode
    suspend fun signOutDevice(device: FamilyDevice)
    suspend fun passkeys(): List<Passkey>
    suspend fun passkeyCreationJson(): String
    suspend fun addPasskey(responseJson: String, label: String)
    suspend fun removePasskey(id: String)
}

interface PushRepository {
    /** [appVersion] is this app's version on a parent's phone, for the alert about a new one. */
    suspend fun registerPush(code: String, role: String, heroId: String?, installationId: String, appVersion: Long?)
    suspend fun unregisterPush(code: String, installationId: String)
}

/** Everything the screens need. */
interface HeroServices {
    val account: AccountRepository
    val unlock: ParentUnlock
    val family: FamilyRepository
    val inbox: InboxRepository
    val rewards: RewardsRepository
    val security: SecurityRepository
    val screenTime: ScreenTimeRepository
    val insights: InsightsRepository
    val weeklyReport: WeeklyReportRepository
    val coach: CoachRepository
    val tabletInternet: TabletInternetRepository
    val kidShop: KidShopRepository
    val gifts: GiftRepository
    val kidPets: KidPetsRepository
    val kidHq: KidHqRepository
    val settings: SettingsRepository
    val meals: MealsRepository
    val studio: StudioRepository
    val storyControls: StoryControlsRepository
    val storyReading: StoryReadingRepository
    val push: PushRepository
    val kid: KidServices
    val switches: SwitchesRepository
    val people: PeopleRepository
    val chores: ChoresRepository
    val rex: RexRepository
    val spelling: SpellingRepository
    val weeklyItems: WeeklyItemsRepository
    val homeScreen: HomeScreenRepository
    val fridge: FridgeRepository
    val updates: UpdatesRepository
}

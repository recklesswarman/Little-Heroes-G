package com.littleheroes.core.data

import android.content.Context
import android.content.pm.PackageManager
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.functions.FirebaseFunctions
import com.google.firebase.storage.FirebaseStorage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import java.io.File
import java.security.MessageDigest
import java.time.Instant
import java.util.Base64
import kotlin.coroutines.CoroutineContext

/** The Android app's registered Firebase App ID. */
private const val FIREBASE_APPLICATION_ID = "1:592754457115:android:e98a94428f126cbb8e16be"

/** Call once, when the app starts, and keep the result for as long as the app runs. */
fun createHeroServices(context: Context): HeroServices {
    val app = context.applicationContext
    val firebase = firebaseApp(app)
    val functions = FirebaseFunctions.getInstance(firebase, "us-central1")
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    return FirebaseHeroServices(
        signIn = FirebaseSignIn(FirebaseAuth.getInstance(firebase)),
        documents = FirestoreDocuments { FirebaseFirestore.getInstance(firebase) },
        transport = FunctionsTransport(functions),
        // Two pictures drawn and checked can take most of this.
        pictureTransport = FunctionsTransport(functions, "ledgerPictures", timeoutSeconds = 125),
        device = SavedDevice(app),
        passkeyOrigin = { passkeyOrigin(app) },
        scope = scope,
        outbox = OutboxFile(File(app.noBackupFilesDir, "outbox.json")),
        looks = LooksFile(File(app.noBackupFilesDir, "story_looks.json")),
        played = PlayedFile(File(app.noBackupFilesDir, "played_minutes.json")),
        online = onlineState(app),
        disk = Dispatchers.IO,
        helpers = CloudQuestHelpers(FirebaseStorage.getInstance(firebase), functions),
        sendLater = { sendOutboxLater(app) },
        switches = FirebaseSwitches(firebase, scope),
        fridgeStore = FridgeFile(File(app.noBackupFilesDir, "fridge.json")),
        updateParts = UpdateParts(File(app.cacheDir, "updates"), AndroidInstaller(app)),
        studioDraft = File(app.filesDir, "studio_villain.json"),
    )
}

/** Everything the screens need, from the family's real household. */
class FirebaseHeroServices internal constructor(
    signIn: SignIn,
    documents: Documents,
    transport: LedgerTransport,
    device: DeviceStore,
    passkeyOrigin: () -> String,
    scope: CoroutineScope,
    helpers: QuestHelpers,
    background: CoroutineContext = Dispatchers.Default,
    now: () -> Instant = Instant::now,
    stopTimeoutMillis: Long = DEFAULT_STOP_TIMEOUT_MILLIS,
    web: PublicWeb = PlainWeb(),
    server: HomeServer = HostedServer(),
    outbox: OutboxStore = MemoryOutbox(),
    online: StateFlow<Boolean> = MutableStateFlow(true),
    disk: CoroutineContext = background,
    sendLater: () -> Unit = {},
    looks: LookStore = MemoryLooks(),
    override val switches: SwitchesRepository = FixedSwitches,
    menus: PublicWeb = PlainWeb(MENU_CHARS),
    fridgeStore: FridgeStore = MemoryFridge(),
    updateParts: UpdateParts = UpdateParts(),
    studioDraft: File? = null,
    played: PlayedStore = MemoryPlayed(),
    pictureTransport: LedgerTransport = transport,
) : HeroServices {
    private val ledger = Ledger(transport) { device.deviceId }
    private val household = HouseholdAccount(signIn, ledger, documents, device, scope, now)
    private val session = ParentSession(ledger, household.account, device, passkeyOrigin, scope, now)
    private val streams = HouseholdStreams(documents, household.account, scope)
    private val householdFamily = HouseholdFamily(documents, household.account, streams, scope, stopTimeoutMillis)

    override val account: AccountRepository = household
    override val unlock: ParentUnlock = session
    override val family: FamilyRepository = householdFamily
    override val inbox: InboxRepository = HouseholdInbox(documents, household.account, streams, householdFamily.kids, ledger, session, now, scope, stopTimeoutMillis)
    override val rewards: RewardsRepository = HouseholdRewards(documents, household.account, streams, householdFamily.kids, ledger, session, background, now, scope, stopTimeoutMillis)
    override val security: SecurityRepository = HouseholdSecurity(documents, household.account, ledger, session, scope, stopTimeoutMillis)
    override val screenTime: ScreenTimeRepository = HouseholdScreenTime(documents, household.account, session, now, scope, stopTimeoutMillis)
    override val tabletInternet: TabletInternetRepository = HomeTabletInternet(server, household.account, signIn::idToken, session)
    override val insights: InsightsRepository = HouseholdInsights(documents, household.account, householdFamily, now, scope, stopTimeoutMillis)
    private val week = HouseholdWeeklyReport(documents, server, household.account, signIn::idToken, session, householdFamily, now, scope, stopTimeoutMillis)
    override val weeklyReport: WeeklyReportRepository = week
    override val coach: CoachRepository = HouseholdCoach(week, documents, server, household.account, signIn::idToken, session, ledger, now)
    override val settings: SettingsRepository = HouseholdSettings(documents, household.account, ledger, session, web, scope, stopTimeoutMillis)
    override val meals: MealsRepository = HouseholdMeals(documents, household.account, menus, background, now, scope, stopTimeoutMillis)
    override val chores: ChoresRepository = HouseholdChores(documents, household.account, ledger, session, now, scope, stopTimeoutMillis)
    override val studio: StudioRepository = HouseholdStudio(documents, household.account, ledger, session, householdFamily.kids, chores.chores, now, server, signIn::idToken, helpers, background, scope = scope, stopTimeoutMillis = stopTimeoutMillis, draftFile = studioDraft)

    override val people: PeopleRepository = HouseholdPeople(documents, household.account, streams, ledger, session, scope, stopTimeoutMillis)
    override val rex: RexRepository = HouseholdRex(documents, household.account, ledger, session, scope, stopTimeoutMillis)
    override val spelling: SpellingRepository = HouseholdSpelling(documents, household.account, ledger, session, scope, stopTimeoutMillis)
    override val weeklyItems: WeeklyItemsRepository = HouseholdWeeklyItems(documents, household.account, ledger, Ledger(pictureTransport) { device.deviceId }, session, scope, stopTimeoutMillis)
    override val storyReading: StoryReadingRepository = PiReading(server, household.account, signIn::idToken)
    override val storyControls: StoryControlsRepository = HouseholdStories(documents, household.account, ledger, session, scope, stopTimeoutMillis)
    override val push: PushRepository = HouseholdPush(ledger)
    override val fridge: FridgeRepository = HouseholdFridge(documents, household.account, streams, meals, server, signIn::idToken, online, fridgeStore, disk, now, scope)
    override val updates: UpdatesRepository = HouseholdUpdates(server, updateParts, household.account, signIn::idToken, session, disk, now, scope)
    override val kidShop: KidShopRepository = HouseholdKidShop(documents, household.account, ledger, background, now)
    override val gifts: GiftRepository = HouseholdGifts(documents, household.account, ledger, now)
    override val kidPets: KidPetsRepository = HouseholdKidPets(documents, household.account, ledger, background, now)
    override val kidHq: KidHqRepository = HouseholdKidHq(documents, household.account, ledger, background, now, kidPets, kidShop)

    // Only once a kid's screen asks for it: a parent's phone doesn't need these listeners.
    override val kid: KidServices by lazy {
        HouseholdKid(KidHome(documents, household.account, streams, ledger, device, scope, now), helpers, kidPets, outbox, online, disk, server, signIn::idToken, sendLater, looks, played, kidShop, week::weekOf)
    }

    override val homeScreen: HomeScreenRepository = HouseholdHomeScreen(
        documents, online,
        homeOf = { kidId, itsScope -> KidHome(documents, household.account, streams, ledger, OnlyKid(device, kidId), itsScope, now) },
        // The app's own list of what is still on this device, so a quest counts as done before it is sent.
        questsOf = { home -> HouseholdQuests(home, kid.activities, helpers, kidPets) },
    )
}

/** The same public values the web app ships in src/config/firebase.js. */
internal fun firebaseApp(context: Context): FirebaseApp =
    FirebaseApp.getApps(context).find { it.name == FirebaseApp.DEFAULT_APP_NAME }
        ?: FirebaseApp.initializeApp(
            context,
            FirebaseOptions.Builder()
                .setApiKey("AIzaSyAb2UiONr8NUwM0loMFNvbAI9pgWXGvXfg")
                .setApplicationId(FIREBASE_APPLICATION_ID)
                .setProjectId("little-heroes-quest-8842")
                .setStorageBucket("little-heroes-quest-8842.firebasestorage.app")
                .setGcmSenderId("592754457115")
                .build(),
        )

/** How Android names this app to a passkey server: by the key it was signed with. */
private fun passkeyOrigin(context: Context): String {
    val signing = context.packageManager
        .getPackageInfo(context.packageName, PackageManager.GET_SIGNING_CERTIFICATES).signingInfo
    val certificate = signing?.apkContentsSigners?.firstOrNull() ?: throw HeroException(Reason.NotAllowed)
    return passkeyOriginOf(certificate.toByteArray())
}

internal fun passkeyOriginOf(certificate: ByteArray): String {
    val hash = MessageDigest.getInstance("SHA-256").digest(certificate)
    return "android:apk-key-hash:" + Base64.getUrlEncoder().withoutPadding().encodeToString(hash)
}

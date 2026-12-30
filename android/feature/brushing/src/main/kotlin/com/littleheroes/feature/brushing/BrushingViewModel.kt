package com.littleheroes.feature.brushing

import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.camera.CameraState
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.data.Brush
import com.littleheroes.core.data.BrushingReward
import com.littleheroes.core.data.BrushingSetup
import com.littleheroes.core.data.BrushingVillain
import com.littleheroes.core.data.BrushingWin
import com.littleheroes.core.data.KidServices
import com.littleheroes.feature.brushing.battle.BattleEngine
import com.littleheroes.feature.brushing.battle.begin
import com.littleheroes.feature.brushing.battle.caption
import com.littleheroes.feature.brushing.battle.setBoss
import com.littleheroes.feature.brushing.battle.setBrushing
import com.littleheroes.feature.brushing.battle.setClock
import com.littleheroes.feature.brushing.battle.startFloss
import com.littleheroes.feature.brushing.battle.stopVoice
import com.littleheroes.feature.brushing.battle.taunt
import com.littleheroes.feature.brushing.battle.useBlast
import com.littleheroes.feature.brushing.battle.useShield
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.math.ceil
import kotlin.random.Random

/** [Opening] is the villain taunting the teeth warriors, before a battle with no big video. */
internal enum class Screen { Ready, Song, Opening, Play, Ending, Win, Away }

/** Someone without a profile, such as a parent or a friend. */
internal const val GUEST = "guest"

/** What a kid chose for the sounds, remembered on this tablet. 0 is off, 1 soft and 2 loud. */
internal interface SoundChoices {
    var voice: Int
    var loud: Int
    var beat: Boolean

    /** From 0 to 100. */
    var songVolume: Int

    /** So the next battle plays another song. */
    var lastSong: String?
}

/** The numbers and bars over the battle. */
internal data class Hud(
    val hp: Float = 1f,
    val caption: String = "",
    val isBrushing: Boolean = true,
    /** From 0 to 100, in steps of 10 so they can be read out. */
    val blast: Int = 0,
    val shield: Int = 0,
    /** Seconds the shield still holds. */
    val shieldUp: Int = 0,
    val shieldPart: Float = 0f,
    val combo: Int = 0,
    val starHits: Int = 0,
    val starSeconds: Int = 0,
    val isTalking: Boolean = false,
)

/** The page around the battle: its clock, its song, its buttons and its prizes. Port of src/views/BattleView.js. */
internal class BrushingViewModel(
    private val services: KidServices,
    /** The quest or the villain this was opened for. */
    private val detail: String?,
    private val choices: SoundChoices,
    /** All sounds of the app are off, so this starts without its own too. */
    isQuiet: Boolean = false,
    private val random: Random = Random.Default,
    /** Without one the kid just brushes along. */
    val hasCamera: Boolean = false,
    /** Milliseconds, for telling how long the kid stood still. */
    now: () -> Long = SystemClock::elapsedRealtime,
    /** Holds every sound while the app is out of sight. */
    private val hush: (Boolean) -> Unit = {},
    private val onClose: () -> Unit = {},
    private val newEngine: (onPartyOver: () -> Unit) -> BattleEngine,
) : ViewModel() {
    private val brushing = services.brushing

    var setup by mutableStateOf<BrushingSetup?>(null)
        private set
    var villain by mutableStateOf<BrushingVillain?>(null)
        private set

    /** Picked by the kid, or opened for it. Then "Fight again" means the same one. */
    private var isOnPurpose = false

    var voice by mutableIntStateOf(choices.voice)
        private set
    var loud by mutableIntStateOf(if (isQuiet) 0 else choices.loud)
        private set
    var hasBeat by mutableStateOf(choices.beat)
        private set

    var screen by mutableStateOf(Screen.Ready)
        private set
    var mateId by mutableStateOf<String?>(null)
        private set
    private var lastMate: String? = null
    var isPicking by mutableStateOf(false)
    var isOptionsOpen by mutableStateOf(false)
        private set
    var isPaused by mutableStateOf(false)
        private set
    var isFlossing by mutableStateOf(false)
        private set
    var seconds by mutableIntStateOf(120)
        private set
    var total by mutableIntStateOf(120)
        private set
    var isGolden by mutableStateOf(false)
        private set
    var hud by mutableStateOf(Hud())
        private set

    /** Goes up with each new picture. */
    var frame by mutableLongStateOf(0)
        private set

    /** Null until they are counted. */
    var rewards by mutableStateOf<List<BrushingReward>?>(null)
        private set
    var brush = Brush.Morning
        private set
    private var isStarting = false
    private var level = LearningLevel.Medium
    private var shields = 0
    private var endingLeft = 0

    var engine by mutableStateOf(freshEngine())
        private set

    /** The song, or null when there is none. */
    var songId by mutableStateOf<String?>(null)
        private set
    var introLeft by mutableIntStateOf(0)
        private set
    var introTotal by mutableIntStateOf(1)
        private set
    var isSongOn by mutableStateOf(true)
        private set
    private var isMuted by mutableStateOf(isQuiet)
    var songVolume by mutableIntStateOf(choices.songVolume)
        private set
    val isSongMuted get() = isMuted || songVolume == 0

    /** For the player: quieter while somebody talks. */
    val songLoudness get() = if (isSongMuted) 0 else if (hud.isTalking) minOf(songVolume, 25) else songVolume
    private var isSongPlaying = false
    private var songs = emptyList<String>()
    private var songWait = 0

    /** The video stays in the corner, never hidden while it plays. */
    val isSongSmall get() = setup?.songs?.let { it.showVideo && it.isSmall } == true

    /** With no big video first, the villain opens the battle. */
    private val hasOpening get() = setup?.songs?.let { !it.showVideo || it.isSmall } == true
    private var openingLeft = 0

    val isSongWanted get() = isSongOn && !isPaused && !(isSongSmall && isOptionsOpen)
    val hasSongs get() = setup?.songs?.let { it.showVideo && it.songs.isNotEmpty() } == true
    val isBusy get() = screen == Screen.Song || screen == Screen.Opening || screen == Screen.Play || screen == Screen.Ending

    /** From a quest, a villain or nothing in particular. */
    val isForVillain get() = isOnPurpose && detail != null && villain?.id == detail

    init {
        viewModelScope.launch {
            brushing.setup.collect { now ->
                val isFirst = setup == null
                setup = now
                engine.state.hero = now.kid.name
                engine.sound.choose(now.tune)
                engine.arm(now.weapon)
                if (isFirst) {
                    val picked = now.villains.find { it.id == detail } ?: SUGAR_BOSS.takeIf { it.id == detail }
                    isOnPurpose = picked != null
                    meet(picked)
                }
            }
        }
    }

    private fun freshEngine() = newEngine(::finishEnding).also {
        it.state.voice = voice
        it.state.loud = loud
        it.state.beat = hasBeat
        it.state.hero = setup?.kid?.name ?: "Hero"
        it.arm(setup?.weapon)
    }

    private suspend fun meet(picked: BrushingVillain?) {
        show(picked ?: brushing.nextVillain(), isSilent = true)
        screen = Screen.Ready
        resetClock()
    }

    private fun show(next: BrushingVillain, isSilent: Boolean) {
        villain = next
        engine.nameVillain(next.index, next.name.takeIf { next.isOwn })
        engine.ownLooks(next.index, next.looks)
        engine.setBoss(next.index, isSilent)
    }

    fun pick(next: BrushingVillain) {
        if (next.id == villain?.id) return
        isOnPurpose = true
        show(next, isSilent = false)
        if (screen == Screen.Ready) resetClock()
    }

    private fun resetClock() {
        isFlossing = setup?.floss == true
        total = if (isFlossing) FLOSS_SECONDS else brushSeconds()
        seconds = total
    }

    private fun brushSeconds() = villain?.seconds ?: setup?.seconds ?: 120

    // Brush together

    val mateName get() = setup?.others?.find { it.id == mateId }?.name

    fun toggleMate() = chooseMate(if (mateId != null) null else lastMate ?: setup?.others?.firstOrNull()?.id ?: GUEST)

    fun chooseMate(id: String?) {
        mateId = id
        if (id != null) lastMate = id
        showMate()
    }

    private fun showMate() {
        engine.state.duo = mateId != null
        engine.state.mate = mateName ?: if (mateId == GUEST) "A guest" else "Friend"
    }

    // The camera

    private val watch = BrushWatch(now)
    var isCameraOn by mutableStateOf(false)
        private set
    var isFront by mutableStateOf(true)
        private set

    /** The kid wanted the camera, and the tablet said no. */
    var isCameraRefused by mutableStateOf(false)
        private set
    private var isWatching = false
    private var missingSides by mutableStateOf(emptySet<Boolean>())
    val canFlip get() = isCameraOn && missingSides.isEmpty()

    /** The answer when the kid asked for the camera, before the battle or in its options. */
    fun cameraAllowed(yes: Boolean) {
        isCameraRefused = !yes
        if (!yes) return
        missingSides = emptySet()
        isCameraOn = true
        if (screen == Screen.Ready) start()
    }

    fun startWithoutCamera() {
        stopCamera()
        start()
    }

    fun stopCamera() {
        isCameraRefused = false
        isCameraOn = false
        isWatching = false
        goOn()
    }

    fun flipCamera() {
        isFront = !isFront
        isWatching = false
        watch.forget()
        goOn()
    }

    /** With no camera on this side it tries the other one, and else the battle goes on without. */
    fun cameraIs(state: CameraState) {
        isWatching = state == CameraState.Ready
        goOn()
        if (state != CameraState.Missing) return
        missingSides = missingSides + isFront
        if (!isFront in missingSides) stopCamera() else flipCamera()
    }

    /** What the camera sees now. Only compared with the one before, and then forgotten. */
    fun see(picture: ByteArray) {
        if (screen == Screen.Play && isCameraOn && !isPaused && !isOptionsOpen && !isFlossing) watch.see(picture, setup?.sensitivity ?: "medium")
    }

    /** Nobody was watching for a while, so the kid gets time again. */
    private fun goOn() {
        if (watch.hold()) engine.setBrushing(true)
    }

    // Starting

    /** The song first, then the battle. */
    fun start() {
        val now = setup ?: return
        val target = villain ?: return
        if (isStarting || screen != Screen.Ready) return
        isStarting = true
        isPicking = false
        viewModelScope.launch {
            brush = if (target.id == SUGAR_BOSS.id) Brush.Bedtime else brushing.brushFor(detail?.takeIf { it != target.id })
            isGolden = withTimeoutOrNull(1_000) { brushing.isGolden(brush) } == true
            // The harder of two levels.
            level = maxOf(now.kid.level, now.others.find { it.id == mateId }?.level ?: now.kid.level)
            engine.prepare(level.key, isGolden, now.shieldBonus.toDouble(), hitBonus = now.hitBonus)
            isStarting = false
            isSongPlaying = false
            songWait = 0
            songs = if (hasSongs && services.online.value) now.songs.songs.map { it.id } else emptyList()
            songId = nextSong()
            introTotal = now.songs.introSeconds
            if (hasOpening) return@launch openBattle()
            if (songId == null || introTotal <= 0) return@launch startBattle()
            introLeft = introTotal
            engine.state.vid = introLeft
            engine.state.view = "song"
            screen = Screen.Song
        }
    }

    /** Before the clock starts, so it costs no brushing time. */
    private fun openBattle() {
        openingLeft = OPENING_SECONDS
        engine.taunt()
        screen = Screen.Opening
        look()
    }

    fun startBattle() {
        if (screen != Screen.Ready && screen != Screen.Song && screen != Screen.Opening) return
        // The villain is on stage already, so it doesn't drop in again.
        val isThere = screen == Screen.Opening
        if (isThere) engine.g.bub = null
        resetClock()
        shields = 0
        isPaused = false
        isOptionsOpen = false
        engine.state.opt = false
        screen = Screen.Play
        isWatching = false
        watch.start(level)
        if (isFlossing) engine.startFloss(total) else engine.begin(total, entrance = !isThere)
        look()
    }

    fun doneFlossing() {
        if (screen != Screen.Play || !isFlossing) return
        isFlossing = false
        total = brushSeconds()
        seconds = total
        brushing.flossed()
        watch.start(level)
        engine.begin(total)
        look()
    }

    // The clock

    /** Once a second while the kid looks at it. */
    fun second() {
        waitForSong()
        when (screen) {
            Screen.Song -> if (introLeft > 1) {
                introLeft--
                engine.state.vid = introLeft
            } else {
                startBattle()
            }
            Screen.Opening -> if (--openingLeft <= 0) startBattle()
            Screen.Play -> if (!isPaused && !isOptionsOpen) playSecond()
            Screen.Ending -> if (--endingLeft <= 0) finishEnding()
            else -> Unit
        }
    }

    private fun playSecond() {
        seconds--
        when {
            seconds > 0 -> {
                engine.setClock(seconds)
                if (isWatching && !isFlossing) watch.check(seconds, total)?.let(engine::setBrushing)
            }
            isFlossing -> doneFlossing()
            else -> win()
        }
    }

    /** The picture has moved on. */
    fun look() {
        val g = engine.g
        val shieldFor = 5 + engine.shieldBonus
        hud = Hud(
            hp = g.boss.hp.toFloat().coerceIn(0f, 1f),
            caption = engine.caption(),
            isBrushing = g.brushing,
            blast = if (g.blast >= 100) 100 else (g.blast / 10).toInt() * 10,
            shield = if (g.shield >= 100) 100 else (g.shield / 10).toInt() * 10,
            shieldUp = ceil(g.up).toInt(),
            shieldPart = if (g.up > 0) (g.up / shieldFor).toFloat().coerceIn(0f, 1f) else 0f,
            combo = g.combo,
            starHits = g.starGot,
            starSeconds = ceil(g.star).toInt(),
            isTalking = g.talk != null && engine.talking.voice != null,
        )
        engine.state.song = isSongPlaying && !isSongMuted
        frame++
    }

    // Buttons

    fun turnSong(to: Int) {
        songVolume = to.coerceIn(0, 100)
        choices.songVolume = songVolume
        if (songVolume > 0) isMuted = false
    }

    fun muteSong() {
        if (songVolume == 0) turnSong(50) else isMuted = !isMuted
    }

    fun blast() {
        if (screen == Screen.Play && !isPaused && !isOptionsOpen) engine.useBlast()
    }

    fun shield() {
        if (screen == Screen.Play && !isPaused && !isOptionsOpen && engine.useShield()) shields++
    }

    fun pause(on: Boolean) {
        if (screen != Screen.Play) return
        isPaused = on
        engine.state.run = !on
        if (on) engine.stopVoice() else goOn()
    }

    fun openOptions(on: Boolean) {
        if (screen != Screen.Play) return
        isOptionsOpen = on
        engine.state.opt = on
        if (!on) goOn()
    }

    fun nextVoice() {
        voice = (voice + 2) % 3
        choices.voice = voice
        engine.state.voice = voice
        if (voice == 0) engine.stopVoice()
    }

    fun nextLoud() {
        loud = (loud + 2) % 3
        choices.loud = loud
        engine.state.loud = loud
    }

    fun toggleBeat() {
        hasBeat = !hasBeat
        choices.beat = hasBeat
        engine.state.beat = hasBeat
    }

    fun toggleSong() {
        isSongOn = !isSongOn
    }

    /** The kid went to something else, so the battle waits. */
    fun leave() {
        pause(true)
        engine.stopVoice()
        hush(true)
    }

    fun comeBack() = hush(false)

    // The song

    private fun nextSong(): String? =
        (songs.filter { it != choices.lastSong }.ifEmpty { songs }).randomOrNull(random)?.also { choices.lastSong = it }

    fun songLoads() {
        songWait = -1
    }

    fun songPlays(on: Boolean) {
        isSongPlaying = on
    }

    /** Shorter than the brushing, so on with another one. A list of one plays again. */
    fun songEnded(): String? = nextSong().also { songId = it }

    fun songFailed() {
        songs = songs - setOfNotNull(songId)
        songId = nextSong()
        if (songId == null) noSong()
    }

    private fun waitForSong() {
        if (songId != null && songWait >= 0 && ++songWait > SONG_WAIT) noSong()
    }

    /** Then the battle goes on with its own beat. */
    private fun noSong() {
        songId = null
        isSongPlaying = false
        if (screen == Screen.Song) startBattle()
    }

    private fun stopSong() {
        songId = null
        isSongPlaying = false
        engine.state.song = false
    }

    // The end

    /** The prizes are saved before the ending plays, so closing the tablet during the party loses nothing. */
    private fun win() {
        val beaten = villain ?: return
        seconds = 0
        stopSong()
        engine.state.opt = false
        engine.state.run = true
        engine.setClock(0)
        endingLeft = ENDING_SECONDS
        rewards = null
        screen = Screen.Ending
        val stats = engine.stats
        val win = BrushingWin(
            beaten, brush, total, isGolden, stars = stats.stars, brokeArmor = stats.armor, shields = shields, quickBlast = stats.burst,
            cleanQuarters = watch.cleanQuarters, mateId = mateId?.takeIf { it != GUEST },
        )
        viewModelScope.launch { rewards = brushing.won(win) }
    }

    private fun finishEnding() {
        if (screen != Screen.Ending) return
        engine.state.view = "win"
        screen = Screen.Win
    }

    /** Stops the battle without a prize. False when there was nothing to stop, and the page can close. */
    fun stop(): Boolean {
        if (isOptionsOpen) {
            openOptions(false)
            return true
        }
        if (screen != Screen.Play) return false
        stopSong()
        isPaused = false
        engine.stopVoice()
        engine.g.leave = 0.0
        engine.g.candy.clear()
        engine.g.bugs.clear()
        engine.state.opt = false
        engine.state.run = true
        engine.state.view = "away"
        screen = Screen.Away
        return true
    }

    fun again() {
        if (screen != Screen.Win && screen != Screen.Away || isStarting) return
        isStarting = true
        engine.close()
        isGolden = false
        val same = villain.takeIf { isOnPurpose }
        engine = freshEngine()
        showMate()
        viewModelScope.launch {
            meet(same)
            isStarting = false
        }
    }

    fun rinsed() = brushing.rinsed()

    override fun onCleared() {
        engine.close()
        onClose()
    }

    private companion object {
        const val FLOSS_SECONDS = 120
        const val OPENING_SECONDS = 5

        /** For a tablet that can't draw the ending. */
        const val ENDING_SECONDS = 16

        /** How long a song may take to load. */
        const val SONG_WAIT = 4

        /** The web's name for the villain of the last stop on the map. */
        val SUGAR_BOSS = BrushingVillain("sugar_boss", "Sugar Bandit King", 0)
    }
}

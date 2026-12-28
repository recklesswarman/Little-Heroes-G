package com.littleheroes.core.data

import java.time.Instant
import java.time.LocalTime

/** The most tablets the family's filter looks after. `MAX_TABLETS` in shared/netGuard.js. */
const val MAX_TABLETS = 6

enum class YouTubeFilter(internal val key: String) { Strict("strict"), Moderate("moderate"), Off("off") }

/** What holds for every tablet. */
data class InternetSettings(
    val youtube: YouTubeFilter = YouTubeFilter.Strict,
    val safeSearch: Boolean = true,
    /** A phone alert when a tablet's internet goes off or on. */
    val alerts: Boolean = true,
)

/** Why a tablet's internet is on or off. */
enum class InternetReason { ParentOn, ParentOff, ExtraTime, NoBedtime, Bedtime, BedtimeStory, Daytime }

data class ManagedTablet(
    val id: String,
    val name: String,
    val kidId: String,
    /** Its address on the home network: a MAC or IP address. */
    val client: String,
    /** When its internet goes off: the household's bedtime, or null while there is none. */
    val offAt: LocalTime?,
    val onAt: LocalTime,
    val bedtime: Boolean = true,
    val online: Boolean = true,
    val reason: InternetReason = InternetReason.Daytime,
    /** When this changes, or null when nothing is planned. */
    val until: Instant? = null,
    val lastSeen: Instant? = null,
)

/** A device the filter has seen on the home network. */
data class SeenDevice(val client: String, val name: String, val lastSeen: Instant?)

data class TabletInternet(
    val tablets: List<ManagedTablet>,
    val settings: InternetSettings,
    /** Null when the answer didn't include the devices. */
    val devices: List<SeenDevice>?,
    /** False when the filter itself has a problem, though the Pi answered. */
    val working: Boolean = true,
    /** Sites whose safe address couldn't be looked up. The Pi tries again by itself. */
    val skipped: List<String> = emptyList(),
    /** The filter's address for the tablet's Wi-Fi settings, when the server says it. */
    val filterAddress: String? = null,
)

sealed interface InternetAnswer {
    data class Ready(val internet: TabletInternet) : InternetAnswer

    /** The family's server has no filter to talk to. */
    data object NotSetUp : InternetAnswer

    /** The family Pi, or the way to it, didn't answer. */
    data object NoAnswer : InternetAnswer
}

/** One press for one tablet. */
enum class TabletAction(internal val key: String) {
    Off("off"),
    On("on"),

    /** 15 more minutes. */
    Extend("extend"),

    /** Back to the schedule. */
    Auto("auto"),
}

/**
 * The kids' tablets' internet, through the family Pi (server/netGuardService.js). Every call asks
 * for the parent's PIN when needed. Nothing is queued: without the Pi the answer is [InternetAnswer.NoAnswer].
 */
interface TabletInternetRepository {
    suspend fun look(withDevices: Boolean): InternetAnswer
    suspend fun act(action: TabletAction, tabletId: String): InternetAnswer

    /** Saves the whole list of tablets and the settings. */
    suspend fun save(tablets: List<ManagedTablet>, settings: InternetSettings): InternetAnswer
    suspend fun removeAll(): InternetAnswer
}

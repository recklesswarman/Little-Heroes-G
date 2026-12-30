package com.littleheroes.core.kid

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.navigation3.runtime.NavKey
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.KidProfile

/** The parts of the kids' side. [tab] is the button that lights up in the main navigation, if any. */
enum class KidArea {
    Quests, Map, Pets, Shop, Arcade, Learning, Stories, Profile, HeroHq, Brushing, RexChat;

    val isTab get() = this <= Arcade
    val tab: KidArea? get() = if (this == Learning) Map else takeIf { it.isTab }
}

/** Somewhere in the kids' side. [detail] is for the area alone to read, such as the ID of a game. */
data class KidPlace(val area: KidArea, val detail: String? = null) : NavKey

/**
 * One area, as its own module offers it. While it isn't [ready], the app says so in its place.
 * [fullScreen] hides the main navigation, such as during a battle.
 */
class KidEntry(
    val ready: Boolean,
    val fullScreen: (detail: String?) -> Boolean = { false },
    val content: @Composable (scope: KidScope, detail: String?) -> Unit,
)

@Stable
interface KidNavigator {
    /** A tab starts over from there. Anything else opens on top, and Back returns. */
    fun open(place: KidPlace)
    fun open(area: KidArea) = open(KidPlace(area))
    fun back()

    /** For hiding a way into an area that isn't there yet. */
    fun isReady(area: KidArea): Boolean

    /** Asks for the parent's PIN first. */
    fun openParents()

    /** Also with the PIN, and then the parent's page about the kid who is playing. */
    fun openMyDetails() = openParents()
}

/** What every kid's screen gets. A new one is made when another kid starts to play. */
@Stable
class KidScope(val services: HeroServices, val kid: KidProfile, val nav: KidNavigator)

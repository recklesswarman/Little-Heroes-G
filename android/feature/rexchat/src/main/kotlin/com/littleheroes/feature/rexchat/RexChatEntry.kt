package com.littleheroes.feature.rexchat

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.min
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.window.PopupProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.littleheroes.core.contract.RexRules
import com.littleheroes.core.design.KidSound
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.LocalKidSounds
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.kidIcon
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidEntry
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.kid.petOf
import com.littleheroes.core.pictures.PetPicture

val rexChatEntry = KidEntry(ready = true) { scope, _ -> RexChatScreen(scope) }

/** Rex's own picture. The slash in front makes it the one inside the app; without it none is found. */
internal val RexPicture = "/${petOf("1").picture}"

private val CardEdge = 16.dp
private val CardWidth = 328.dp
private val MicIcon by lazy { kidIcon("M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z", "M19 10v2a7 7 0 0 1-14 0v-2", "M12 19v4M8 23h8") }

/**
 * Rex button shown in the header row of kid pages (boards 321-322): a tap plays a cheer and opens
 * "Talk with Rex" in a card under the header.
 */
@Composable
fun RexTapOverlay(scope: KidScope, modifier: Modifier = Modifier) {
    val phrases by scope.services.kid.rex.cheers.collectAsStateWithLifecycle(RexRules.startPhrases)
    val voice = LocalReadAloud.current
    val sounds = LocalKidSounds.current
    var showCard by remember(scope.kid.id) { mutableStateOf(false) }
    var cheerIndex by remember(scope.kid.id) { mutableIntStateOf(0) }
    val defaultCheer = stringResource(R.string.rexchat_default_cheer, scope.kid.name)
    val openLabel = stringResource(R.string.rexchat_talk_with_rex)
    val density = LocalDensity.current
    val cardPlace = remember(density) { with(density) { RexCardPlace(below = 60.dp.roundToPx(), edge = CardEdge.roundToPx()) } }
    val windowWidth = LocalWindowInfo.current.containerDpSize.width
    val cardWidth = min(CardWidth, windowWidth - CardEdge * 2)

    Box(modifier) {
        Surface(
            onClick = {
                sounds.play(KidSound.Tap)
                if (!showCard) {
                    val cheer = if (phrases.isNotEmpty()) {
                        RexRules.spoken(phrases[cheerIndex % phrases.size].text, scope.kid.name)
                    } else {
                        defaultCheer
                    }
                    cheerIndex++
                    voice.speak(cheer)
                    showCard = true
                } else {
                    showCard = false
                }
            },
            shape = CircleShape,
            color = MaterialTheme.colorScheme.surfaceContainerHigh,
            border = BorderStroke(2.dp, Color(0xFF4ADE80)),
            modifier = Modifier.size(52.dp).semantics { contentDescription = openLabel },
        ) {
            PetPicture(RexPicture, Modifier.padding(5.dp))
        }
        if (showCard) {
            val shownIndex = (cheerIndex - 1).coerceAtLeast(0)
            val cheer = if (phrases.isNotEmpty()) {
                RexRules.spoken(phrases[shownIndex % phrases.size].text, scope.kid.name)
            } else {
                defaultCheer
            }
            Popup(
                popupPositionProvider = cardPlace,
                onDismissRequest = { showCard = false },
                properties = PopupProperties(focusable = true),
            ) {
                Surface(
                    shape = RoundedCornerShape(20.dp),
                    color = Color.White,
                    contentColor = Color(0xFF121826),
                    shadowElevation = 6.dp,
                    modifier = Modifier.width(cardWidth),
                ) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text(cheer, style = KidType.section)
                        Button(
                            onClick = {
                                sounds.play(KidSound.Open)
                                showCard = false
                                scope.nav.open(KidArea.RexChat)
                            },
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                            shape = RoundedCornerShape(14.dp),
                            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 10.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF4ADE80), contentColor = Color(0xFF062E19)),
                        ) {
                            Icon(MicIcon, null, Modifier.size(18.dp))
                            Spacer(Modifier.width(8.dp))
                            Text(openLabel, style = KidType.card)
                        }
                    }
                }
            }
        }
    }
}

/** The card ends where Rex's button ends, and keeps [CardEdge] to both sides of the screen (board 322). */
internal class RexCardPlace(private val below: Int, private val edge: Int) : PopupPositionProvider {
    override fun calculatePosition(anchorBounds: IntRect, windowSize: IntSize, layoutDirection: LayoutDirection, popupContentSize: IntSize): IntOffset {
        val last = (windowSize.width - popupContentSize.width - edge).coerceAtLeast(edge)
        return IntOffset((anchorBounds.right - popupContentSize.width).coerceIn(edge, last), anchorBounds.top + below)
    }
}

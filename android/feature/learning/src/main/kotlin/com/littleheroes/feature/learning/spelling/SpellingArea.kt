package com.littleheroes.feature.learning.spelling

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.contract.SpellingGame
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.core.kid.KidScope
import com.littleheroes.feature.learning.R

/** Where a kid is in Spelling Words. Null for [weekId] is this week. The text is what the map and Back remember. */
internal sealed class SpellingPlace(val detail: String) {
    data class Words(val weekId: String?) : SpellingPlace(if (weekId == null) ROOT else "$ROOT/week/$weekId")
    data object Past : SpellingPlace("$ROOT/past")
    data class Play(val game: SpellingGame, val weekId: String?) : SpellingPlace("$ROOT/play/${game.key}/${weekId.orEmpty()}")

    companion object {
        private const val ROOT = "spelling"

        /** Null when [detail] is for something else. What isn't known any more leads to this week's words. */
        fun of(detail: String?): SpellingPlace? {
            val parts = detail?.split('/')?.takeIf { it.first() == ROOT } ?: return null
            val game = SpellingGame.entries.find { it.key == parts.getOrNull(2) }
            return when {
                parts.getOrNull(1) == "past" -> Past
                parts.getOrNull(1) == "week" -> Words(parts.getOrNull(2))
                parts.getOrNull(1) == "play" && game != null -> Play(game, parts.getOrNull(3)?.ifEmpty { null })
                else -> Words(null)
            }
        }
    }
}

/** Spelling Words: the words with their games, the past weeks, and a round. */
@Composable
internal fun SpellingArea(scope: KidScope, place: SpellingPlace, realWords: RealWords = fromTheWordList) = key(place.detail) {
    fun go(to: SpellingPlace) = scope.nav.open(KidPlace(KidArea.Learning, to.detail))
    val spelling = scope.services.kid.spelling
    when (place) {
        is SpellingPlace.Words -> WordsPage(
            scope, viewModel(key = place.detail) { SpellingHomeViewModel(spelling, place.weekId, realWords) },
            isOld = place.weekId != null, onPlay = { go(SpellingPlace.Play(it, place.weekId)) }, onPast = { go(SpellingPlace.Past) },
        )
        SpellingPlace.Past -> PastWeeksPage(scope, viewModel(key = place.detail) { SpellingHomeViewModel(spelling, null, realWords) }) { go(SpellingPlace.Words(it.id)) }
        is SpellingPlace.Play -> {
            val titles = SpellingGame.entries.associateWith { stringResource(it.words) }
            PlayPage(scope, viewModel(key = place.detail) { SpellingViewModel(spelling, place.game, place.weekId, titles, realWords) })
        }
    }
}

@get:StringRes
internal val SpellingGame.words: Int
    get() = when (this) {
        SpellingGame.Hear -> R.string.learning_spelling_hear
        SpellingGame.Missing -> R.string.learning_spelling_missing
        SpellingGame.Mix -> R.string.learning_spelling_mix
        SpellingGame.Cover -> R.string.learning_spelling_cover
        SpellingGame.Pick -> R.string.learning_spelling_pick
        SpellingGame.Test -> R.string.learning_spelling_test
    }

@get:StringRes
internal val SpellingGame.does: Int
    get() = when (this) {
        SpellingGame.Hear -> R.string.learning_spelling_hear_text
        SpellingGame.Missing -> R.string.learning_spelling_missing_text
        SpellingGame.Mix -> R.string.learning_spelling_mix_text
        SpellingGame.Cover -> R.string.learning_spelling_cover_text
        SpellingGame.Pick -> R.string.learning_spelling_pick_text
        SpellingGame.Test -> R.string.learning_spelling_test_text
    }

/** Null for the two that every kids' page has as a [com.littleheroes.core.design.KidIcons] drawing. */
@get:DrawableRes
internal val SpellingGame.icon: Int?
    get() = when (this) {
        SpellingGame.Hear, SpellingGame.Pick -> null
        SpellingGame.Missing -> R.drawable.learning_ic_missing
        SpellingGame.Mix -> R.drawable.learning_ic_mix
        SpellingGame.Cover -> R.drawable.learning_ic_cover
        SpellingGame.Test -> R.drawable.learning_ic_test
    }

internal val SpellingGame.color: Color
    get() = when (this) {
        SpellingGame.Hear -> Color(0xFFA0D2FF)
        SpellingGame.Missing -> Color(0xFFFFB95F)
        SpellingGame.Mix -> Color(0xFFE6B3FF)
        SpellingGame.Cover -> Color(0xFF54E98A)
        SpellingGame.Pick -> Color(0xFFFFD75E)
        SpellingGame.Test -> Color.White
    }

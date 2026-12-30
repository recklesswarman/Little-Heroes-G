package com.littleheroes.feature.spelling

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.littleheroes.core.contract.SpellingGame
import com.littleheroes.core.contract.SpellingRules
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.SpellingSettings

private class GameRow(val game: SpellingGame, @param:DrawableRes val icon: Int, @param:StringRes val name: Int, @param:StringRes val detail: Int? = null)

private val GAMES = listOf(
    GameRow(SpellingGame.Hear, R.drawable.spelling_speaker, R.string.spelling_game_hear),
    GameRow(SpellingGame.Missing, R.drawable.spelling_pencil, R.string.spelling_game_missing),
    GameRow(SpellingGame.Mix, R.drawable.spelling_mix, R.string.spelling_game_mix),
    GameRow(SpellingGame.Cover, R.drawable.spelling_cover, R.string.spelling_game_cover),
    GameRow(SpellingGame.Pick, R.drawable.spelling_check, R.string.spelling_game_pick, R.string.spelling_game_pick_detail),
    GameRow(SpellingGame.Test, R.drawable.spelling_list, R.string.spelling_game_test, R.string.spelling_game_test_detail),
)

@Composable
internal fun SettingsPage(
    kid: Kid,
    saved: SpellingSettings,
    state: SpellingState,
    model: SpellingViewModel,
    onBack: () -> Unit,
    picker: @Composable () -> Unit,
    modifier: Modifier,
) = SpellingScreen(stringResource(R.string.spelling_settings_title), onBack, modifier) {
    val enabled = !state.busy
    picker()
    Problems(state)
    Rows {
        SwitchRow(R.drawable.spelling_book, stringResource(R.string.spelling_settings_on), stringResource(R.string.spelling_settings_on_detail), saved.on, enabled) { on ->
            model.change { setOn(kid, on) }
        }
    }
    Heading(stringResource(R.string.spelling_settings_games))
    Rows {
        GAMES.forEachIndexed { index, row ->
            if (index > 0) Line()
            SwitchRow(row.icon, stringResource(row.name), row.detail?.let { stringResource(it) }, row.game in saved.games, enabled) { on ->
                model.change { setGame(kid, row.game, on) }
            }
        }
    }
    Heading(stringResource(R.string.spelling_settings_round))
    Rows {
        val step = { count: Int -> model.change { setRoundWords(kid, count) } }
        RowParts(R.drawable.spelling_round, stringResource(R.string.spelling_settings_words), null) {
            Step(R.drawable.spelling_minus, stringResource(R.string.spelling_settings_fewer), enabled && saved.roundWords > SpellingRules.roundWords.first) { step(saved.roundWords - 1) }
            Text(
                saved.roundWords.toString(), Modifier.widthIn(min = 28.dp).semantics { liveRegion = LiveRegionMode.Polite },
                style = RowTitle, textAlign = TextAlign.Center,
            )
            Step(R.drawable.spelling_plus, stringResource(R.string.spelling_settings_more), enabled && saved.roundWords < SpellingRules.roundWords.last) { step(saved.roundWords + 1) }
        }
        Line()
        SwitchRow(R.drawable.spelling_past, stringResource(R.string.spelling_settings_past), stringResource(R.string.spelling_settings_past_detail), saved.pastWeeks, enabled) { on ->
            model.change { setPastWeeks(kid, on) }
        }
    }
    Heading(stringResource(R.string.spelling_settings_you))
    Rows {
        SwitchRow(R.drawable.spelling_bell, stringResource(R.string.spelling_settings_reminder), stringResource(R.string.spelling_settings_reminder_detail), saved.newWordsReminder, enabled) { on ->
            model.change { setNewWordsReminder(kid, on) }
        }
    }
    Hint(stringResource(R.string.spelling_settings_pay))
}

@Composable
private fun Step(@DrawableRes icon: Int, words: String, enabled: Boolean, onClick: () -> Unit) = FilledTonalIconButton(
    onClick, Modifier.size(48.dp), enabled = enabled, shape = MaterialTheme.shapes.small,
    colors = IconButtonDefaults.filledTonalIconButtonColors(MaterialTheme.colorScheme.surfaceContainerHighest, MaterialTheme.colorScheme.onSurface),
) { Icon(painterResource(icon), words, Modifier.size(22.dp)) }

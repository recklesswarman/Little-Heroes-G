package com.littleheroes.feature.map

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.littleheroes.core.contract.LearningOrder
import com.littleheroes.core.data.Learner
import com.littleheroes.core.data.SkillArea
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.KidType
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.kid.petOf
import com.littleheroes.core.pictures.KidBar
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.KidCards
import com.littleheroes.core.pictures.WebPicture
import com.littleheroes.core.pictures.kidTitle
import java.time.Instant

/** A learning game, or a place to practice: then [score] is null. */
private class LearnCard(val id: String, val name: String, val text: String, val act: String, val place: KidPlace, val score: Score? = null)

private class Score(val stars: Int, val mastery: Int)

/** Boards 24 and 25: learning games, with the one that helps most first. */
@Composable
internal fun LearnPage(scope: KidScope, tabs: @Composable () -> Unit) {
    val learner by remember(scope) { scope.services.kid.learning.learner }.collectAsStateWithLifecycle(null)
    var pickedId by rememberSaveable { mutableStateOf<String?>(null) }
    val spelling by remember(scope) { scope.services.kid.spelling.mine }.collectAsStateWithLifecycle(null)
    val isLoading = learner == null || spelling == null
    val cards = learner.takeUnless { isLoading }?.let { cardsFor(it, hasSpelling = spelling?.settings?.on == true, scope) }.orEmpty()
    val picked = cards.find { it.id == pickedId } ?: cards.firstOrNull()
    MapPage(
        scope, picked?.id, stringResource(R.string.learn_subtitle), isLoading = isLoading, top = { tabs() },
        island = { modifier ->
            BoxWithConstraints(modifier) {
                val card = @Composable { card: LearnCard -> Card(card, isNext = card == cards.first(), card == picked) { pickedId = card.id } }
                if (!constraints.hasBoundedHeight) {
                    KidCards(cards, 150.dp) { card(it) }
                    return@BoxWithConstraints
                }
                LazyVerticalGrid(
                    if (maxWidth < 480.dp) GridCells.Fixed(if (maxWidth < 300.dp) 1 else 2) else GridCells.Adaptive(200.dp),
                    Modifier.fillMaxSize().clip(RoundedCornerShape(28.dp)),
                    verticalArrangement = Arrangement.spacedBy(14.dp), horizontalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    items(cards, { it.id }) { card(it) }
                }
            }
        },
        panel = picked?.let { card ->
            PanelParts(
                { WebPicture(card.picture, null, it.clip(RoundedCornerShape(22.dp)), ContentScale.Crop) },
                { CardWords(card) },
                { KidButton(card.act, { scope.nav.open(card.place) }) },
            )
        },
        isIsland = false,
    )
}

private val LearnCard.picture get() = "file:///android_asset/learn/$id.svg"

@Composable
private fun cardsFor(learner: Learner, hasSpelling: Boolean, scope: KidScope): List<LearnCard> {
    val order = remember(learner) {
        val now = Instant.now()
        LearningOrder.of(
            levelOf = { area -> learner.levels.getValue(if (area == "math") SkillArea.Math else if (area == "reading") SkillArea.Reading else SkillArea.Other) },
            known = { name ->
                val skill = learner.skills[name]
                if (skill == null) LearningOrder.Known()
                else LearningOrder.Known(skill.mastery, skill.tries > 0 || skill.mastery > 0, skill.isDue(now) || (skill.tries > 0 && skill.mastery < 65))
            },
            learner.interests,
        )
    }
    val pet = petOf(scope.kid.activePetId).name.let { if (it.endsWith("s", ignoreCase = true)) "$it'" else "$it's" }
    val play = stringResource(R.string.learn_play)
    val games = order.mapNotNull { standing ->
        val (name, text) = gameWords[standing.game] ?: return@mapNotNull null
        LearnCard(
            standing.game, stringResource(name, pet), standing.focus?.let(LearningOrder::wordsFor)?.let { "$it." } ?: stringResource(text), play,
            KidPlace(KidArea.Learning, standing.game), Score((learner.stars[standing.game] ?: 0).coerceIn(0, 3), standing.mastery),
        )
    }
    val letters = learner.letters.size.coerceAtMost(26)
    val practice = listOfNotNull(
        LearnCard(
            "spelling_words", stringResource(R.string.learn_spelling), stringResource(R.string.learn_spelling_text), stringResource(R.string.learn_spelling_open),
            KidPlace(KidArea.Learning, "spelling"),
        ).takeIf { hasSpelling },
        LearnCard("math_lab", stringResource(R.string.learn_math_lab), stringResource(R.string.learn_math_lab_text), stringResource(R.string.learn_math_lab_open), KidPlace(KidArea.Learning, "math")),
        LearnCard(
            "letter_sounds", stringResource(R.string.learn_letters),
            when (letters) {
                0 -> stringResource(R.string.learn_letters_first)
                26 -> stringResource(R.string.learn_letters_all)
                else -> stringResource(R.string.learn_letters_text, letters)
            },
            stringResource(R.string.learn_letters_open), KidPlace(KidArea.Learning, "letters"),
        ),
        LearnCard("story_library", stringResource(R.string.learn_books), stringResource(R.string.learn_books_text), stringResource(R.string.learn_books_open), KidPlace(KidArea.Stories, "books"))
            .takeIf { scope.nav.isReady(KidArea.Stories) },
    )
    return games.take(1) + practice + games.drop(1)
}

/** The short names and words of the approved sketch. A name with a gap gets the pet's. */
private val gameWords = mapOf(
    "rex_math_mountain" to (R.string.learn_math_mountain to R.string.learn_math_mountain_text),
    "rex_number_dash" to (R.string.learn_number_dash to R.string.learn_number_dash_text),
    "rex_read_along" to (R.string.learn_read_along to R.string.learn_read_along_text),
    "rex_word_wall" to (R.string.learn_word_wall to R.string.learn_word_wall_text),
    "rex_reading_rocket" to (R.string.learn_reading_rocket to R.string.learn_reading_rocket_text),
    "number_galaxy" to (R.string.learn_number_galaxy to R.string.learn_number_galaxy_text),
    "phonics_forest" to (R.string.learn_phonics_forest to R.string.learn_phonics_forest_text),
    "science_lab" to (R.string.learn_science_lab to R.string.learn_science_lab_text),
    "shape_kingdom" to (R.string.learn_shape_kingdom to R.string.learn_shape_kingdom_text),
    "emotion_safari" to (R.string.learn_emotion_safari to R.string.learn_emotion_safari_text),
)

@Composable
private fun Card(card: LearnCard, isNext: Boolean, isPicked: Boolean, onPick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(28.dp)
    val told = if (card.score == null) stringResource(R.string.learn_card_practice, card.name) else stringResource(R.string.learn_card_stars, card.name, card.score.stars)
    val spoken = if (isNext) stringResource(R.string.learn_card_next, told) else told
    Box(
        Modifier.fillMaxWidth().clip(shape).background(colors.surfaceContainer).border(3.dp, if (isPicked) colors.primary else Color.Transparent, shape)
            .selectable(isPicked, role = Role.Button, onClick = onPick).clearAndSetSemantics { contentDescription = spoken },
    ) {
        Column(Modifier.padding(start = 10.dp, top = 10.dp, end = 10.dp, bottom = 15.dp), Arrangement.spacedBy(8.dp)) {
            WebPicture(card.picture, null, Modifier.fillMaxWidth().height(112.dp).clip(RoundedCornerShape(19.dp)), ContentScale.Crop)
            Text(card.name, Modifier.padding(horizontal = 6.dp), style = kidTitle(17.sp), maxLines = 3, overflow = TextOverflow.Ellipsis)
            Box(Modifier.padding(horizontal = 6.dp).heightIn(min = 20.dp), Alignment.CenterStart) {
                if (card.score != null) Stars(card.score.stars)
                else Text(stringResource(R.string.learn_practice), style = KidType.body.copy(fontSize = 16.sp, lineHeight = 20.sp), color = colors.onSurfaceVariant)
            }
        }
        if (isNext) {
            Text(
                stringResource(R.string.learn_next),
                Modifier.padding(19.dp).background(colors.secondary, RoundedCornerShape(14.dp)).padding(horizontal = 12.dp, vertical = 4.dp),
                color = colors.onSecondary, style = kidTitle(15.sp),
            )
        }
    }
}

@Composable
private fun Stars(count: Int) = Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
    for (i in 1..3) Icon(KidIcons.Points, null, Modifier.size(20.dp), tint = if (i <= count) MaterialTheme.colorScheme.secondary else MaterialTheme.colorScheme.outlineVariant)
}

@Composable
private fun CardWords(card: LearnCard) {
    PanelTitle(
        stringResource(if (card.score == null) R.string.learn_practice else R.string.learn_game), card.name,
        "${card.name}. ${card.text}", stringResource(R.string.map_hear, card.name),
    )
    PanelText(card.text)
    if (card.score != null) {
        val spoken = stringResource(R.string.learn_stars, card.score.stars, card.score.mastery)
        Column(Modifier.semantics(mergeDescendants = true) { contentDescription = spoken }, Arrangement.spacedBy(8.dp)) {
            Stars(card.score.stars)
            KidBar(card.score.mastery / 100f, MaterialTheme.colorScheme.primary, 16.dp)
        }
    }
}

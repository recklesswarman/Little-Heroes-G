package com.littleheroes.feature.insights

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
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
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.contract.WebData
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Skill
import com.littleheroes.core.design.EmptyState
import com.littleheroes.core.design.Panel
import kotlinx.coroutines.flow.catch
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.time.Instant

/** A skill counts as learned from here, as on the web. */
private const val LEARNED = 80

internal class Standard(val code: String, val description: String) {
    val isReading get() = code.startsWith("RF.")
}

/** The web's own list, read at build time (scripts/android/export-contract.mjs). */
internal object SchoolSkills {
    private val data by lazy { WebData.load("school_skills").jsonObject }

    val standards: List<Standard> by lazy {
        data.getValue("standards").jsonArray.map {
            val standard = it.jsonObject
            Standard(standard.getValue("code").jsonPrimitive.content, standard.getValue("description").jsonPrimitive.content)
        }
    }

    /** How many of them the games of [level] practise. */
    fun fitting(level: LearningLevel): Int = data.getValue("levels").jsonObject.getValue(level.key).jsonArray.size
}

/** Due for practice, by the web's rule (`getAllStandardsMastery`). */
internal fun Skill.wantsPractice(now: Instant) = isDue(now) || (tries > 0 && mastery < 65)

/** How well each kid knows the school skills the games practise. */
@Composable
fun LearningSkillsPage(services: HeroServices, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val model = viewModel { RecordsViewModel(services) }
    val state by model.state.collectAsStateWithLifecycle()
    val skills by remember(services) { services.insights.skills.catch { } }.collectAsStateWithLifecycle(null)
    val levels by remember(services) { services.settings.levels.catch { } }.collectAsStateWithLifecycle(emptyMap())
    var reading by rememberSaveable { mutableStateOf(true) }
    InsightPage(stringResource(R.string.skills_title), onBack, modifier) {
        val records = state.records
        val saved = skills
        if (records == null || saved == null) {
            NotReady(state.offline, model::retry)
            return@InsightPage
        }
        val kids = records.kids.map { it.kid }
        val kid = kids.find { it.id == state.kidId } ?: kids.firstOrNull()
        if (kid == null) {
            EmptyState(stringResource(R.string.insight_no_kids), stringResource(R.string.insight_no_kids_detail))
            return@InsightPage
        }
        if (kids.size > 1) {
            Picks(stringResource(R.string.insight_kids), kids.map { it.id }, kid.id, { id -> kids.first { it.id == id }.name }, model::pickKid)
        }
        val known = saved[kid.id].orEmpty()
        val level = levels[kid.id] ?: LearningLevel.Medium
        val all = SchoolSkills.standards
        val learned = all.count { (known[it.code]?.mastery ?: 0) >= LEARNED }
        Panel {
            Column {
                Text(
                    pluralStringResource(R.plurals.skills_learned, all.size, learned, all.size),
                    Modifier.semantics { heading() },
                    style = MaterialTheme.typography.titleLarge.copy(fontSize = 18.sp, lineHeight = 23.sp),
                )
                val fitting = SchoolSkills.fitting(level)
                val words = when (level) {
                    LearningLevel.Easy -> R.plurals.skills_fit_easy
                    LearningLevel.Medium -> R.plurals.skills_fit_medium
                    LearningLevel.Hard -> R.plurals.skills_fit_hard
                }
                Quiet(pluralStringResource(words, fitting, fitting))
            }
            Bar(if (all.isEmpty()) 0f else learned.toFloat() / all.size, MaterialTheme.colorScheme.primary)
            Quiet(stringResource(R.string.skills_learned_means))
        }
        val words = mapOf(true to stringResource(R.string.skills_reading), false to stringResource(R.string.skills_math))
        Picks(stringResource(R.string.skills_subject), listOf(true, false), reading, { words.getValue(it) }) { reading = it }
        val now = Instant.now()
        Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
                all.filter { it.isReading == reading }.forEachIndexed { index, standard ->
                    if (index > 0) HorizontalDivider(color = MaterialTheme.colorScheme.surfaceContainerHighest)
                    Row(standard, known[standard.code] ?: Skill(), now)
                }
            }
        }
        Quiet(stringResource(R.string.skills_about))
    }
}

@Composable
private fun Row(standard: Standard, skill: Skill, now: Instant) {
    val colors = MaterialTheme.colorScheme
    val tried = skill.tries > 0 || skill.mastery > 0
    val percent = @Composable {
        Text(if (tried) "${skill.mastery}%" else stringResource(R.string.skills_not_yet), style = MaterialTheme.typography.titleSmall)
    }
    Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.padding(vertical = 11.dp), Arrangement.spacedBy(7.dp)) {
        val name: @Composable (Modifier) -> Unit = { place ->
            Column(place) {
                Text(standard.description, style = MaterialTheme.typography.bodyLarge)
                Quiet(standard.code)
            }
        }
        val due = @Composable {
            if (skill.wantsPractice(now)) {
                Text(stringResource(R.string.skills_due), style = MaterialTheme.typography.bodyMedium, color = colors.secondary)
            }
        }
        if (isCramped()) {
            name(Modifier)
            due()
            percent()
        } else {
            androidx.compose.foundation.layout.Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                name(Modifier.weight(1f))
                due()
                percent()
            }
        }
        Bar(
            skill.mastery / 100f,
            if (skill.mastery >= LEARNED) colors.primary else if (skill.mastery >= 60) colors.tertiary else colors.secondary,
        )
    }
}

/** The number beside it says the same, so TalkBack skips the bar. */
@Composable
private fun Bar(share: Float, color: Color) {
    Box(Modifier.fillMaxWidth().height(10.dp).clip(CircleShape).background(MaterialTheme.colorScheme.surfaceContainerHighest).clearAndSetSemantics {}) {
        if (share > 0f) Box(Modifier.fillMaxWidth(share.coerceAtMost(1f)).fillMaxHeight().background(color))
    }
}

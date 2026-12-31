package com.littleheroes.feature.quests

import java.time.format.DateTimeFormatter
import java.time.ZoneId
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.littleheroes.core.data.KidMessage
import com.littleheroes.core.data.QuestNews
import com.littleheroes.core.data.VOICE_REPLY
import com.littleheroes.core.data.messageReplies
import com.littleheroes.core.design.KidIconButton
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.PlayButton
import com.littleheroes.core.design.ReadAloudButton
import com.littleheroes.core.design.readAloud
import com.littleheroes.core.design.voiceLength
import com.littleheroes.core.pictures.KidTone
import com.littleheroes.core.voice.VoiceProblem

private class NewsLook(val icon: ImageVector, val back: Color, val ink: Color, val title: String, val detail: String)

/** What just happened, or else a parent's oldest answer that the kid hasn't seen. One at a time. */
@Composable
internal fun NewsStrip(model: QuestsViewModel) {
    val news by model.news.collectAsStateWithLifecycle(emptyList())
    val moment = model.moment
    val first = news.firstOrNull()
    when {
        moment != null -> Strip(moment.look(), model::closeMoment)
        first != null -> Strip(first.look()) { model.seen(first) }
    }
}

/** Says that something done earlier isn't counted yet, until a grown-up answers. */
@Composable
internal fun MissedStrip(model: QuestsViewModel) {
    val missed by model.missed.collectAsStateWithLifecycle(emptyList())
    val first = missed.firstOrNull() ?: return
    val day = first.doneAt?.let {
        DateTimeFormatter.ofPattern("EEEE", LocalConfiguration.current.locales[0]).format(it.atZone(ZoneId.systemDefault()))
    }
    val title = if (day == null) stringResource(R.string.missed_title, first.title) else stringResource(R.string.missed_title_day, first.title, day)
    val detail = stringResource(R.string.missed_detail)
    val words = "$title. $detail"
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(28.dp)).background(MaterialTheme.colorScheme.surfaceContainerHigh).padding(14.dp),
        Arrangement.spacedBy(14.dp),
        Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f).readAloud(words)) {
            Text(title, style = KidType.section)
            Text(detail, style = KidType.body, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        ReadAloudButton(words, label = stringResource(R.string.news_hear))
    }
}

@Composable
private fun Strip(look: NewsLook, onClose: () -> Unit) {
    val words = "${look.title}. ${look.detail}"
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(28.dp)).background(MaterialTheme.colorScheme.surfaceContainerHigh).padding(14.dp),
        Arrangement.spacedBy(14.dp),
        Alignment.CenterVertically,
    ) {
        Box(Modifier.size(56.dp).clip(CircleShape).background(look.back), contentAlignment = Alignment.Center) {
            Icon(look.icon, null, Modifier.size(30.dp), tint = look.ink)
        }
        Column(Modifier.weight(1f).readAloud(words)) {
            Text(look.title, style = KidType.section)
            Text(look.detail, style = KidType.body, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        ReadAloudButton(words, label = stringResource(R.string.news_hear))
        KidIconButton(KidIcons.Check, stringResource(R.string.news_ok), onClose, color = MaterialTheme.colorScheme.primary)
    }
}

@Composable
private fun QuestNews.look(): NewsLook {
    val colors = MaterialTheme.colorScheme
    val name = title ?: stringResource(R.string.news_your_quest)
    return when (kind) {
        QuestNews.Kind.QuestYes -> NewsLook(
            KidIcons.Check, colors.primary, colors.onPrimary, stringResource(R.string.news_yes),
            pluralStringResource(R.plurals.news_yes_detail, goldPoints.toInt(), name, goldPoints.toInt()),
        )
        QuestNews.Kind.QuestAgain -> NewsLook(
            KidIcons.TryAgain, colors.tertiary, colors.onTertiary, stringResource(R.string.news_again), stringResource(R.string.news_again_detail, name),
        )
        QuestNews.Kind.RewardYes -> NewsLook(
            KidIcons.Points, colors.secondary, colors.onSecondary, stringResource(R.string.news_reward_yes), stringResource(R.string.news_reward_yes_detail),
        )
        QuestNews.Kind.RewardNo -> NewsLook(
            KidIcons.Heart, colors.tertiary, colors.onTertiary, stringResource(R.string.news_reward_no), stringResource(R.string.news_reward_no_detail),
        )
    }
}

@Composable
private fun Moment.look(): NewsLook {
    val colors = MaterialTheme.colorScheme
    return when (this) {
        is Moment.Finished -> NewsLook(
            KidIcons.Check, colors.primary, colors.onPrimary,
            if (newLevel != null) stringResource(R.string.moment_level, newLevel) else stringResource(R.string.moment_finished),
            when {
                quest.goldPoints > 0 && coins > 0 -> pluralStringResource(R.plurals.moment_coins_and_points, coins.toInt(), coins.toInt())
                coins > 0 -> pluralStringResource(R.plurals.moment_coins, coins.toInt(), coins.toInt())
                else -> quest.title
            },
        )
        is Moment.OnItsWay -> NewsLook(
            KidIcons.Message, colors.tertiary, colors.onTertiary, stringResource(R.string.moment_finished), stringResource(R.string.moment_on_its_way),
        )
        is Moment.AlreadyDone -> NewsLook(
            KidIcons.Check, colors.primary, colors.onPrimary, stringResource(R.string.moment_already), stringResource(R.string.moment_already_detail, quest.title),
        )
        Moment.DidNotWork -> NewsLook(
            KidIcons.TryAgain, colors.tertiary, colors.onTertiary, stringResource(R.string.moment_failed), stringResource(R.string.moment_failed_detail),
        )
        Moment.AnswerNeedsInternet -> NewsLook(
            KidIcons.TryAgain, colors.tertiary, colors.onTertiary, stringResource(R.string.moment_no_internet), stringResource(R.string.moment_no_internet_detail),
        )
    }
}

/** The parent's newest message and the kid's one answer. [isWide] puts all answers in one row. */
@Composable
internal fun MessageCard(model: QuestsViewModel, talk: TalkModel, isWide: Boolean, onTalk: (KidMessage) -> Unit) {
    val aloud = LocalReadAloud.current
    val voice by talk.voice.state.collectAsStateWithLifecycle()
    val messages by model.messages.collectAsStateWithLifecycle(emptyList())
    val message = messages.firstOrNull() ?: return
    val answer = message.reply ?: model.answers[message.id] ?: VOICE_REPLY.takeIf { message.id in talk.answered }
    val colors = MaterialTheme.colorScheme
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(colors.inverseSurface).padding(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(
                    stringResource(if (answer == null) R.string.message_from_parent else R.string.message_answered),
                    style = KidType.body.copy(fontSize = 15.sp, lineHeight = 20.sp), color = colors.inverseOnSurface,
                )
                val seconds = message.voiceSeconds
                Text(
                    if (seconds == null) message.text else stringResource(R.string.message_voice, voiceLength(seconds)),
                    style = KidType.section, color = colors.background,
                )
            }
            if (message.voiceSeconds == null) {
                ReadAloudButton(message.text, label = stringResource(R.string.message_hear))
            } else {
                val isPlaying = voice.playing == message.id
                val isLoading = voice.loading == message.id
                PlayButton(
                    stringResource(if (isPlaying || isLoading) R.string.talk_stop_playing else R.string.message_hear), isPlaying, isLoading,
                    onClick = {
                        aloud.stop()
                        talk.hear(message)
                    },
                    size = 52.dp, color = colors.onSurface, background = colors.surface,
                )
            }
        }
        if (voice.problem == VoiceProblem.NotLoaded && talk.page == null) {
            Text(stringResource(R.string.message_not_played), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = KidType.body, color = colors.background)
        }
        if (answer == VOICE_REPLY) {
            Text(stringResource(R.string.message_answered_voice), style = KidType.body, color = colors.background)
            return@Column
        }
        val replies = messageReplies.entries.toList()
        replies.chunked(if (isWide) replies.size else 3).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                row.forEach { (name, emoji) ->
                    val chosen = name == answer
                    val words = stringResource(replyWords(name))
                    Box(
                        Modifier.weight(1f).heightIn(min = 48.dp).clip(RoundedCornerShape(16.dp))
                            .background(if (chosen) colors.onTertiary else colors.surfaceBright.copy(alpha = if (answer == null) 0.22f else 0.08f))
                            // One answer to a message, as the server has it.
                            .selectable(chosen, enabled = answer == null, role = Role.Button) { model.answer(message, name) }
                            .semantics { contentDescription = words },
                        contentAlignment = Alignment.Center,
                    ) { Text(emoji, fontSize = 24.sp) }
                }
            }
        }
        if (answer == null) {
            CardButton(
                stringResource(R.string.message_answer_voice), KidIcons.Microphone, colors.tertiaryContainer, colors.onTertiary, KidTone.Blue.edge, { onTalk(message) },
            )
        }
    }
}

private fun replyWords(name: String) = when (name) {
    "heart" -> R.string.reply_heart
    "thumbs_up" -> R.string.reply_thumbs_up
    "smile" -> R.string.reply_smile
    "laugh" -> R.string.reply_laugh
    "party" -> R.string.reply_party
    "hug" -> R.string.reply_hug
    else -> R.string.reply_other
}

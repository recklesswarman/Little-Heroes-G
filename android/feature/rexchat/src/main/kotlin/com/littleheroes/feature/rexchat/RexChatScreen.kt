package com.littleheroes.feature.rexchat

import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.littleheroes.core.contract.RexPhrase
import com.littleheroes.core.contract.RexRules
import com.littleheroes.core.data.Quest
import com.littleheroes.core.data.QuestState
import com.littleheroes.core.data.RexDoor
import com.littleheroes.core.data.RexFacts
import com.littleheroes.core.data.RexPage
import com.littleheroes.core.data.RexQuestion
import com.littleheroes.core.data.RexWeek
import com.littleheroes.core.data.Treat
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.KidSound
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.LocalKidSounds
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.design.kidIcon
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidPage
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.kid.LocalKidHeaderRex
import com.littleheroes.core.kid.petOf
import com.littleheroes.core.pictures.PetPicture
import com.littleheroes.core.pictures.groundShadow
import com.littleheroes.core.voice.Ears
import com.littleheroes.core.voice.TabletEars

/** Null: the tablet's own. Tests give their own ears. */
val LocalRexEars = staticCompositionLocalOf<Ears?> { null }

private object RexIcons {
    val Mic by lazy { kidIcon("M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z", "M19 10v2a7 7 0 0 1-14 0v-2", "M12 19v4M8 23h8") }
    val MicOff by lazy { kidIcon("M2 2l20 20", "M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V5a3 3 0 0 0-5.94-.6", "M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23", "M12 19v4M8 23h8") }
    val Keyboard by lazy { kidIcon("M3 6h18a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z", "M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10") }
    val ListCheck by lazy { kidIcon("M10 6h10M10 12h10M10 18h10", "M3 6l1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17") }
    val Gift by lazy { kidIcon("M20 12v10H4V12M2 7h20v5H2zM12 22V7M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z") }
    val Moon by lazy { kidIcon("M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z") }
    val CloudOff by lazy { kidIcon("M2 2l20 20", "M22.61 16.95A5 5 0 0 0 18 10h-1.26a8 8 0 0 0-7.05-6M5 5a8 8 0 0 0 4 15h9a5 5 0 0 0 1.7-.3") }
    val Brush by lazy { kidIcon("M18 4l2 2-9 9-2-2zM7 15c-2 0-3 1.5-3 3 0 .8-.5 1.5-1 2 1.8.8 4 .5 5.5-1 .8-.8 1-2 1-3z") }
    val Book by lazy { kidIcon("M4 19.5A2.5 2.5 0 0 1 6.5 17H20M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z") }
}

private val SkyDay = Color(0xFF1A5E8A)
private val HillDay = Color(0xFF2B7A4B)
private val SkyNight = Color(0xFF0E2238)
private val HillNight = Color(0xFF163D2A)
private val SunGold = Color(0xFFFAD15A)
private val RexGreen = Color(0xFF4ADE80)
private val RexGreenInk = Color(0xFF062E19)

@Composable
internal fun RexChatScreen(scope: KidScope) {
    val context = LocalContext.current.applicationContext
    val ears = LocalRexEars.current ?: remember(context) { TabletEars(context) }
    val voice = LocalReadAloud.current
    val sounds = LocalKidSounds.current
    val coroutineScope = rememberCoroutineScope()
    val greeting = stringResource(R.string.rexchat_greeting, scope.kid.name)
    val otherTopicBubble = stringResource(R.string.rexchat_other_topic_bubble, scope.kid.name)

    val state = remember(scope.kid.id, ears) {
        RexChatState(
            kidName = scope.kid.name,
            rex = scope.services.kid.rex,
            ears = ears,
            voice = voice,
            coroutineScope = coroutineScope,
            greeting = greeting,
            otherTopicBubble = otherTopicBubble,
        )
    }
    DisposableEffect(state) {
        onDispose { state.dispose() }
    }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) {
        state.stopInBackground()
    }

    val rex = scope.services.kid.rex
    val door by remember(scope.kid.id) { rex.door }.collectAsStateWithLifecycle(RexDoor.Open)
    val cheers by remember(scope.kid.id) { rex.cheers }.collectAsStateWithLifecycle(emptyList())
    val facts by remember(scope.kid.id) { rex.facts }
        .collectAsStateWithLifecycle(RexFacts(emptyList(), emptyList(), 0L, RexWeek()))

    val micOffBubble = stringResource(R.string.rexchat_mic_off_bubble)
    val cantListenBubble = stringResource(R.string.rexchat_cant_listen_bubble)
    val askMicBubble = stringResource(R.string.rexchat_mic_ask_bubble)
    val lostBubble = stringResource(R.string.rexchat_lost_bubble)
    val permissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        state.onPermissionResult(granted, micOffBubble, cantListenBubble)
    }

    val effectiveDoor = state.closedOverride ?: door
    val closed = effectiveDoor.takeIf { it != RexDoor.Open }
    val effectiveBubble = when (closed) {
        RexDoor.Asleep -> stringResource(R.string.rexchat_asleep_bubble, scope.kid.name)
        RexDoor.Resting -> stringResource(R.string.rexchat_resting_bubble)
        RexDoor.AllUsed -> stringResource(R.string.rexchat_used_bubble)
        RexDoor.Open, null -> when (state.step) {
            RexStep.Offline -> state.bubbleText.takeIf { it != greeting && it != state.lastFailedMessage } ?: lostBubble
            is RexStep.Listening -> stringResource(R.string.rexchat_listening_bubble)
            else -> state.bubbleText
        }
    }

    val window = LocalWindowInfo.current.containerDpSize
    val wide = window.width > window.height
    val isPhone = isPhoneWindow()

    CompositionLocalProvider(LocalKidHeaderRex provides null) {
        KidPage(scope, stringResource(R.string.rexchat_title)) {
            if (wide) {
                Row(Modifier.weight(1f).fillMaxWidth(), Arrangement.spacedBy(16.dp)) {
                    RexStage(
                        bubble = effectiveBubble,
                        night = closed == RexDoor.Asleep || closed == RexDoor.Resting,
                        showHearAgain = closed != null || state.step !is RexStep.Listening,
                        wide = true,
                        onHearAgain = {
                            sounds.play(KidSound.Tap)
                            voice.speak(effectiveBubble)
                        },
                        modifier = Modifier.weight(0.38f).fillMaxHeight(),
                    )
                    RexRightPane(
                        scope = scope,
                        state = state,
                        cheers = cheers,
                        closed = closed,
                        facts = facts,
                        isPhone = isPhone,
                        onTalkTap = {
                            sounds.play(KidSound.Tap)
                            state.startTalk(askMicBubble, micOffBubble, cantListenBubble)
                        },
                        onRequestMic = {
                            sounds.play(KidSound.Tap)
                            permissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                        },
                        modifier = Modifier.weight(0.62f).fillMaxHeight(),
                    )
                }
            } else {
                val phoneScroll = rememberScrollState()
                Column(Modifier.weight(1f).fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
                    Column(
                        Modifier.weight(1f).fillMaxWidth().verticalScroll(phoneScroll),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        RexStage(
                            bubble = effectiveBubble,
                            night = closed == RexDoor.Asleep || closed == RexDoor.Resting,
                            showHearAgain = closed != null || state.step !is RexStep.Listening,
                            wide = false,
                            onHearAgain = {
                                sounds.play(KidSound.Tap)
                                voice.speak(effectiveBubble)
                            },
                            modifier = Modifier.fillMaxWidth(),
                        )
                        RexRightPane(
                            scope = scope,
                            state = state,
                            cheers = cheers,
                            closed = closed,
                            facts = facts,
                            isPhone = isPhone,
                            scrollable = false,
                            showBottomBar = false,
                            onTalkTap = {
                                sounds.play(KidSound.Tap)
                                state.startTalk(askMicBubble, micOffBubble, cantListenBubble)
                            },
                            onRequestMic = {
                                sounds.play(KidSound.Tap)
                                permissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                            },
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                    val typeBubble = stringResource(R.string.rexchat_type_bubble)
                    if (closed == null && state.step !is RexStep.Listening && state.step != RexStep.Offline && state.step != RexStep.AskMic && state.step !is RexStep.MicOff) {
                        BottomBar(
                            hasChatted = state.kidMessage != null,
                            showTypeButton = state.step != RexStep.Type,
                            onType = {
                                sounds.play(KidSound.Tap)
                                state.openType(typeBubble)
                            },
                            onTalk = {
                                sounds.play(KidSound.Tap)
                                state.startTalk(askMicBubble, micOffBubble, cantListenBubble)
                            },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun RexStage(
    bubble: String,
    night: Boolean,
    showHearAgain: Boolean,
    wide: Boolean,
    onHearAgain: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val sky = if (night) SkyNight else SkyDay
    val hill = if (night) HillNight else HillDay
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(24.dp),
        color = sky,
    ) {
        Box(Modifier.fillMaxSize()) {
            Canvas(Modifier.fillMaxSize()) {
                drawCircle(
                    color = SunGold,
                    radius = size.minDimension * 0.1f,
                    center = Offset(size.width * 0.78f, size.height * 0.24f),
                )
                drawCircle(
                    color = hill,
                    radius = size.width * 0.9f,
                    center = Offset(size.width * 0.45f, size.height * 1.15f),
                )
            }
            if (wide) {
                Column(
                    Modifier.fillMaxSize().padding(16.dp),
                    verticalArrangement = Arrangement.SpaceBetween,
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    SpeechBubble(bubble, showHearAgain, onHearAgain, Modifier.fillMaxWidth())
                    PetPicture(
                        petOf("1").picture,
                        Modifier.fillMaxWidth(0.78f).weight(1f, fill = false).groundShadow(),
                    )
                }
            } else {
                Row(
                    Modifier.fillMaxWidth().padding(12.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    PetPicture(
                        petOf("1").picture,
                        Modifier.size(84.dp).groundShadow(),
                    )
                    SpeechBubble(bubble, showHearAgain, onHearAgain, Modifier.weight(1f))
                }
            }
        }
    }
}

@Composable
private fun SpeechBubble(
    text: String,
    showHearAgain: Boolean,
    onHearAgain: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(20.dp),
        color = Color.White,
        contentColor = Color(0xFF121826),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(text, style = KidType.section)
            if (showHearAgain) {
                Surface(
                    onClick = onHearAgain,
                    shape = RoundedCornerShape(50),
                    color = Color(0xFFE7EFFA),
                    contentColor = Color(0xFF121826),
                ) {
                    Row(
                        Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(KidIcons.Speaker, null, Modifier.size(18.dp))
                        Text(stringResource(R.string.rexchat_hear_again), style = KidType.card)
                    }
                }
            }
        }
    }
}

@Composable
private fun RexRightPane(
    scope: KidScope,
    state: RexChatState,
    cheers: List<RexPhrase>,
    closed: RexDoor?,
    facts: RexFacts,
    isPhone: Boolean,
    onTalkTap: () -> Unit,
    onRequestMic: () -> Unit,
    modifier: Modifier = Modifier,
    scrollable: Boolean = true,
    showBottomBar: Boolean = true,
) {
    val sounds = LocalKidSounds.current
    val typeBubble = stringResource(R.string.rexchat_type_bubble)
    val defaultCheer = stringResource(R.string.rexchat_default_cheer, scope.kid.name)
    val scroll = rememberScrollState()

    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(24.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
    ) {
        Column(
            Modifier.then(if (scrollable) Modifier.fillMaxSize() else Modifier.fillMaxWidth())
                .padding(if (isPhone) 14.dp else 20.dp),
            verticalArrangement = Arrangement.SpaceBetween,
        ) {
            Column(
                Modifier.then(if (scrollable) Modifier.weight(1f).verticalScroll(scroll) else Modifier)
                    .fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(16.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                if (closed != null) {
                    ClosedCard(closed, wakeHour = 6, scope = scope)
                } else {
                    when (val step = state.step) {
                        RexStep.Offline -> OfflineCard(
                            onRetry = {
                                sounds.play(KidSound.Tap)
                                state.retry()
                            },
                            onCheer = {
                                sounds.play(KidSound.Tap)
                                state.hearCheer(cheers, defaultCheer)
                            },
                        )
                        RexStep.AskMic -> AskMicCard(
                            onTurnOn = onRequestMic,
                            onType = {
                                sounds.play(KidSound.Tap)
                                state.openType(typeBubble)
                            },
                        )
                        is RexStep.MicOff -> MicOffCard(
                            cantListen = step.cantListen,
                            onPickQuestion = {
                                sounds.play(KidSound.Tap)
                                state.openQuestions()
                            },
                            onType = {
                                sounds.play(KidSound.Tap)
                                state.openType(typeBubble)
                            },
                        )
                        is RexStep.Listening -> ListeningCard(
                            partialWords = step.partialWords,
                            stopping = step.stopping,
                            onDone = {
                                sounds.play(KidSound.Tap)
                                state.stopListening()
                            },
                        )
                        RexStep.Type -> TypeCard(
                            text = state.typedText,
                            thinking = state.thinking,
                            onTextChange = { state.typedText = it },
                            onSend = {
                                sounds.play(KidSound.Tap)
                                state.send(state.typedText)
                            },
                        )
                        is RexStep.Ready -> ReadyContent(
                            scope = scope,
                            state = state,
                            card = step.card,
                            facts = facts,
                        )
                    }
                }
            }

            if (showBottomBar && closed == null && state.step !is RexStep.Listening && state.step != RexStep.Offline && state.step != RexStep.AskMic && state.step !is RexStep.MicOff) {
                Spacer(Modifier.height(12.dp))
                BottomBar(
                    hasChatted = state.kidMessage != null,
                    showTypeButton = state.step != RexStep.Type,
                    onType = {
                        sounds.play(KidSound.Tap)
                        state.openType(typeBubble)
                    },
                    onTalk = onTalkTap,
                )
            }
        }
    }
}

@Composable
private fun ReadyContent(
    scope: KidScope,
    state: RexChatState,
    card: UiRexCard,
    facts: RexFacts,
) {
    val sounds = LocalKidSounds.current
    state.kidMessage?.let { msg ->
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            Surface(
                shape = RoundedCornerShape(18.dp),
                color = Color(0xFF93C5FD),
                contentColor = Color(0xFF0F172A),
            ) {
                Text(msg, Modifier.padding(horizontal = 16.dp, vertical = 10.dp), style = KidType.body, fontWeight = FontWeight.SemiBold)
            }
        }
    }
    if (state.thinking) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            CircularProgressIndicator(Modifier.size(22.dp))
            Text(stringResource(R.string.rexchat_thinking), style = KidType.body)
        }
    }

    val qLeft = stringResource(R.string.rexchat_q_left)
    val qFinished = stringResource(R.string.rexchat_q_finished)
    val qReward = stringResource(R.string.rexchat_q_reward)
    val qWeek = stringResource(R.string.rexchat_q_week)
    val sentBubble = stringResource(R.string.rexchat_chore_sent_bubble)
    val failedBubble = stringResource(R.string.rexchat_request_failed)

    when (card) {
        UiRexCard.Questions, UiRexCard.OtherTopic -> {
            if (card == UiRexCard.OtherTopic) {
                Text(
                    stringResource(R.string.rexchat_other_topic_note),
                    style = KidType.section,
                    textAlign = TextAlign.Center,
                )
            }
            ReadyQuestionsGrid(
                onLeft = {
                    sounds.play(KidSound.Tap)
                    state.askReadyQuestion(RexQuestion.Left, qLeft)
                },
                onFinished = {
                    sounds.play(KidSound.Tap)
                    state.askReadyQuestion(RexQuestion.Finished, qFinished)
                },
                onReward = {
                    sounds.play(KidSound.Tap)
                    state.askReadyQuestion(RexQuestion.Reward, qReward)
                },
                onWeek = {
                    sounds.play(KidSound.Tap)
                    state.askReadyQuestion(RexQuestion.Week, qWeek)
                },
            )
        }
        UiRexCard.ChoresLeft -> {
            val left = facts.quests.filter { it.state == QuestState.ToDo || it.state == QuestState.TryAgain }
            if (left.isEmpty()) {
                Text(stringResource(R.string.rexchat_chores_done_all), style = KidType.section, textAlign = TextAlign.Center)
            } else {
                Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    left.forEach { quest ->
                        ChoreRow(
                            quest = quest,
                            onDone = {
                                sounds.play(KidSound.Tap)
                                state.finishChore(quest, sentBubble, failedBubble)
                            },
                            onPlay = {
                                sounds.play(KidSound.Open)
                                scope.nav.open(KidArea.Brushing)
                            },
                        )
                    }
                }
            }
        }
        is UiRexCard.ChoreSent -> {
            Surface(
                Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(18.dp),
                color = MaterialTheme.colorScheme.surfaceContainer,
            ) {
                Row(
                    Modifier.padding(16.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(card.title, style = KidType.section)
                        Text(pluralStringResource(R.plurals.rexchat_chore_sent_points, card.points.toInt(), card.points.toInt()), style = KidType.body, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(KidIcons.Clock, null, Modifier.size(18.dp), tint = Color(0xFFF59E0B))
                        Text(stringResource(R.string.rexchat_chore_waiting), style = KidType.card, color = Color(0xFFF59E0B))
                    }
                }
            }
            SecondaryPill(stringResource(R.string.rexchat_q_left)) {
                sounds.play(KidSound.Tap)
                state.askReadyQuestion(RexQuestion.Left, qLeft)
            }
        }
        UiRexCard.Rewards -> {
            val treats = facts.treats
            if (treats.isEmpty()) {
                Text(stringResource(R.string.rexchat_reward_none), style = KidType.section, textAlign = TextAlign.Center)
            } else {
                Text(stringResource(R.string.rexchat_rewards_pick), style = KidType.body, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    treats.forEach { treat ->
                        val need = (treat.costPoints - facts.points).coerceAtLeast(1).toInt()
                        val enoughBubble = pluralStringResource(R.plurals.rexchat_reward_enough_bubble, facts.points.toInt(), facts.points.toInt(), treat.title)
                        val shortBubble = pluralStringResource(
                            R.plurals.rexchat_reward_short_bubble,
                            need,
                            treat.title,
                            treat.costPoints.toInt(),
                            need,
                        )
                        Surface(
                            onClick = {
                                if (!treat.isWaiting) {
                                    sounds.play(KidSound.Tap)
                                    state.selectReward(treat, facts.points, enoughBubble, shortBubble)
                                }
                            },
                            enabled = !treat.isWaiting,
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(18.dp),
                            color = MaterialTheme.colorScheme.surfaceContainer,
                        ) {
                            Row(
                                Modifier.padding(14.dp),
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                CircleIcon(RexIcons.Gift, Color(0xFFF59E0B))
                                Column(Modifier.weight(1f)) {
                                    Text(treat.title, style = KidType.section)
                                    Text(
                                        if (treat.isWaiting) stringResource(R.string.rexchat_reward_waiting)
                                        else pluralStringResource(R.plurals.rexchat_reward_have, treat.costPoints.toInt(), treat.costPoints.toInt(), facts.points.toInt()),
                                        style = KidType.body,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
        is UiRexCard.RewardEnough -> {
            Surface(
                Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(18.dp),
                color = MaterialTheme.colorScheme.surfaceContainer,
            ) {
                Row(Modifier.padding(16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    CircleIcon(RexIcons.Gift, Color(0xFFF59E0B))
                    Column {
                        Text(card.treat.title, style = KidType.section)
                        Text(pluralStringResource(R.plurals.rexchat_reward_have, card.treat.costPoints.toInt(), card.treat.costPoints.toInt(), card.pointsHave.toInt()), style = KidType.body, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
            val doneMsg = stringResource(R.string.rexchat_reward_asked_bubble, card.treat.title)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                SecondaryPill(stringResource(R.string.rexchat_reward_not_now), Modifier.weight(1f)) {
                    sounds.play(KidSound.Tap)
                    state.openQuestions()
                }
                PrimaryGreenButton(
                    text = stringResource(R.string.rexchat_reward_yes_ask),
                    enabled = !card.asking,
                    modifier = Modifier.weight(1f),
                ) {
                    sounds.play(KidSound.Tap)
                    state.confirmAskReward(card, doneMsg, failedBubble)
                }
            }
        }
        is UiRexCard.RewardShort -> {
            val need = card.treat.costPoints.coerceAtLeast(1L)
            val progress = (card.pointsHave.toFloat() / need.toFloat()).coerceIn(0f, 1f)
            Surface(
                Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(18.dp),
                color = MaterialTheme.colorScheme.surfaceContainer,
            ) {
                Row(Modifier.padding(16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    CircleIcon(RexIcons.Gift, Color(0xFFF59E0B))
                    Column {
                        Text(card.treat.title, style = KidType.section)
                        Text(pluralStringResource(R.plurals.rexchat_chore_points, card.treat.costPoints.toInt(), card.treat.costPoints.toInt()), style = KidType.body, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
            LinearProgressIndicator(
                progress = { progress },
                modifier = Modifier.fillMaxWidth().height(12.dp).clip(RoundedCornerShape(6.dp)),
                color = Color(0xFFF59E0B),
            )
            Text(pluralStringResource(R.plurals.rexchat_reward_of, card.treat.costPoints.toInt(), card.pointsHave.toInt(), card.treat.costPoints.toInt()), style = KidType.body)
            PrimaryGreenButton(stringResource(R.string.rexchat_reward_see_chores), Modifier.fillMaxWidth()) {
                sounds.play(KidSound.Tap)
                state.askReadyQuestion(RexQuestion.Left, qLeft)
            }
        }
        is UiRexCard.OpenPage -> {
            val (label, area) = targetLabelAndArea(card.page)
            PrimaryGreenButton(label, Modifier.fillMaxWidth()) {
                sounds.play(KidSound.Open)
                scope.nav.open(area)
            }
            SecondaryPill(stringResource(R.string.rexchat_stay_here), Modifier.fillMaxWidth()) {
                sounds.play(KidSound.Tap)
                state.openQuestions()
            }
        }
        UiRexCard.Week -> {
            WeekGrid(facts.week)
        }
        UiRexCard.None -> {
            SecondaryPill(stringResource(R.string.rexchat_pick_something)) {
                sounds.play(KidSound.Tap)
                state.openQuestions()
            }
        }
    }
}

@Composable
private fun targetLabelAndArea(page: RexPage): Pair<String, KidArea> = when (page) {
    RexPage.Quests -> stringResource(R.string.rexchat_go_quests) to KidArea.Quests
    RexPage.Map -> stringResource(R.string.rexchat_go_map) to KidArea.Map
    RexPage.Pets -> stringResource(R.string.rexchat_go_pets) to KidArea.Pets
    RexPage.Shop -> stringResource(R.string.rexchat_go_shop) to KidArea.Shop
    RexPage.Bedtime, RexPage.Books -> stringResource(R.string.rexchat_go_stories) to KidArea.Stories
    RexPage.Brushing -> stringResource(R.string.rexchat_go_brushing) to KidArea.Brushing
    RexPage.Workout -> stringResource(R.string.rexchat_go_workout) to KidArea.Pets
}

@Composable
private fun ReadyQuestionsGrid(
    onLeft: () -> Unit,
    onFinished: () -> Unit,
    onReward: () -> Unit,
    onWeek: () -> Unit,
) {
    FlowRow(
        Modifier.fillMaxWidth(),
        maxItemsInEachRow = 2,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        QuestionTile(stringResource(R.string.rexchat_q_left), RexIcons.ListCheck, Color(0xFF93C5FD), Modifier.weight(1f), onLeft)
        QuestionTile(stringResource(R.string.rexchat_q_finished), KidIcons.Check, RexGreen, Modifier.weight(1f), onFinished)
        QuestionTile(stringResource(R.string.rexchat_q_reward), RexIcons.Gift, Color(0xFFFBBF24), Modifier.weight(1f), onReward)
        QuestionTile(stringResource(R.string.rexchat_q_week), KidIcons.Points, Color(0xFFD8B4FE), Modifier.weight(1f), onWeek)
    }
}

@Composable
private fun QuestionTile(
    text: String,
    icon: ImageVector,
    tint: Color,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    Surface(
        onClick = onClick,
        modifier = modifier.heightIn(min = 88.dp),
        shape = RoundedCornerShape(18.dp),
        color = MaterialTheme.colorScheme.surfaceContainer,
    ) {
        Column(
            Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            CircleIcon(icon, tint)
            Text(text, style = KidType.card, textAlign = TextAlign.Center)
        }
    }
}

@Composable
private fun ChoreRow(quest: Quest, onDone: () -> Unit, onPlay: () -> Unit) {
    Surface(
        Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(18.dp),
        color = MaterialTheme.colorScheme.surfaceContainer,
    ) {
        Row(
            Modifier.padding(14.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            CircleIcon(
                if (quest.isBrushing) RexIcons.Brush else KidIcons.Check,
                if (quest.isBrushing) RexGreen else Color(0xFFFBBF24),
            )
            Column(Modifier.weight(1f)) {
                Text(quest.title, style = KidType.section)
                Text(
                    if (quest.isBrushing) stringResource(R.string.rexchat_chore_brushing)
                    else pluralStringResource(R.plurals.rexchat_chore_points, quest.goldPoints.toInt(), quest.goldPoints.toInt()),
                    style = KidType.body,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (quest.isBrushing) {
                SecondaryPill(stringResource(R.string.rexchat_chore_play), onClick = onPlay)
            } else {
                Button(
                    onClick = onDone,
                    shape = RoundedCornerShape(14.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = RexGreen, contentColor = RexGreenInk),
                ) {
                    Text(stringResource(R.string.rexchat_chore_i_did_it), style = KidType.card)
                }
            }
        }
    }
}

@Composable
private fun WeekGrid(week: RexWeek) {
    FlowRow(
        Modifier.fillMaxWidth(),
        maxItemsInEachRow = 2,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        WeekStat("${week.chores}", stringResource(R.string.rexchat_week_chores), RexGreen, Modifier.weight(1f))
        WeekStat("${week.daysInARow}", stringResource(R.string.rexchat_week_streak), Color(0xFFFBBF24), Modifier.weight(1f))
        WeekStat("${week.reading}", stringResource(R.string.rexchat_week_reading), Color(0xFF93C5FD), Modifier.weight(1f))
        WeekStat("${week.workouts}", stringResource(R.string.rexchat_week_workouts), Color(0xFFD8B4FE), Modifier.weight(1f))
    }
}

@Composable
private fun WeekStat(number: String, label: String, color: Color, modifier: Modifier = Modifier) {
    Surface(
        modifier = modifier.heightIn(min = 84.dp),
        shape = RoundedCornerShape(18.dp),
        color = MaterialTheme.colorScheme.surfaceContainer,
    ) {
        Column(
            Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(number, style = KidType.title, color = color)
            Text(label, style = KidType.body, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        }
    }
}

@Composable
private fun ListeningCard(
    partialWords: String,
    stopping: Boolean,
    onDone: () -> Unit,
) {
    Box(
        Modifier.size(116.dp).clip(CircleShape).background(Color(0xFF93C5FD).copy(alpha = 0.25f)),
        contentAlignment = Alignment.Center,
    ) {
        CircleIcon(RexIcons.Mic, Color(0xFF93C5FD), size = 80.dp, iconSize = 36.dp)
    }
    if (partialWords.isNotBlank()) {
        Surface(
            shape = RoundedCornerShape(18.dp),
            color = Color(0xFF93C5FD),
            contentColor = Color(0xFF0F172A),
        ) {
            Text(
                partialWords,
                Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
                style = KidType.body,
                fontWeight = FontWeight.SemiBold,
                textAlign = TextAlign.Center,
            )
        }
    }
    Spacer(Modifier.height(12.dp))
    Button(
        onClick = onDone,
        enabled = !stopping,
        modifier = Modifier.fillMaxWidth().heightIn(min = 54.dp),
        shape = RoundedCornerShape(16.dp),
        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFF5B754), contentColor = Color(0xFF1F1600)),
    ) {
        Icon(KidIcons.Check, null, Modifier.size(20.dp))
        Spacer(Modifier.width(8.dp))
        Text(stringResource(R.string.rexchat_im_done), style = KidType.card)
    }
}

@Composable
private fun TypeCard(
    text: String,
    thinking: Boolean,
    onTextChange: (String) -> Unit,
    onSend: () -> Unit,
) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(stringResource(R.string.rexchat_write_to_rex), style = KidType.card)
        OutlinedTextField(
            value = text,
            onValueChange = onTextChange,
            modifier = Modifier.fillMaxWidth().heightIn(min = 96.dp),
            placeholder = { Text(stringResource(R.string.rexchat_write_hint)) },
            shape = RoundedCornerShape(16.dp),
        )
        PrimaryGreenButton(
            text = stringResource(R.string.rexchat_send_to_rex),
            enabled = text.isNotBlank() && !thinking,
            modifier = Modifier.fillMaxWidth(),
            onClick = onSend,
        )
    }
}

@Composable
private fun AskMicCard(onTurnOn: () -> Unit, onType: () -> Unit) {
    CircleIcon(RexIcons.Mic, RexGreen, size = 72.dp, iconSize = 34.dp)
    Text(stringResource(R.string.rexchat_mic_ask_title), Modifier.semantics { heading() }, style = KidType.title, textAlign = TextAlign.Center)
    Text(stringResource(R.string.rexchat_mic_ask_detail), style = KidType.body, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
    PrimaryGreenButton(stringResource(R.string.rexchat_mic_turn_on), Modifier.fillMaxWidth().widthIn(max = 320.dp), icon = RexIcons.Mic, onClick = onTurnOn)
    SecondaryPill(stringResource(R.string.rexchat_type_to_rex), Modifier.fillMaxWidth().widthIn(max = 320.dp), icon = RexIcons.Keyboard, onClick = onType)
}

@Composable
private fun MicOffCard(cantListen: Boolean, onPickQuestion: () -> Unit, onType: () -> Unit) {
    CircleIcon(RexIcons.MicOff, Color(0xFFF5B754), size = 72.dp, iconSize = 34.dp)
    Text(
        stringResource(if (cantListen) R.string.rexchat_cant_listen_title else R.string.rexchat_mic_off_title),
        Modifier.semantics { heading() },
        style = KidType.title,
        textAlign = TextAlign.Center,
    )
    Text(
        stringResource(if (cantListen) R.string.rexchat_cant_listen_detail else R.string.rexchat_mic_off_detail),
        style = KidType.body,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        textAlign = TextAlign.Center,
    )
    PrimaryGreenButton(stringResource(R.string.rexchat_pick_something), Modifier.fillMaxWidth().widthIn(max = 320.dp), onClick = onPickQuestion)
    SecondaryPill(stringResource(R.string.rexchat_type_to_rex), Modifier.fillMaxWidth().widthIn(max = 320.dp), icon = RexIcons.Keyboard, onClick = onType)
}

@Composable
private fun ClosedCard(reason: RexDoor, wakeHour: Int, scope: KidScope) {
    val sounds = LocalKidSounds.current
    when (reason) {
        RexDoor.Open -> Unit
        RexDoor.Asleep -> {
            CircleIcon(RexIcons.Moon, Color(0xFF93C5FD), size = 72.dp, iconSize = 34.dp)
            Text(stringResource(R.string.rexchat_asleep_title, wakeHour), Modifier.semantics { heading() }, style = KidType.title, textAlign = TextAlign.Center)
            Text(stringResource(R.string.rexchat_asleep_detail), style = KidType.body, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
            PrimaryGreenButton(stringResource(R.string.rexchat_go_stories), Modifier.fillMaxWidth().widthIn(max = 320.dp), icon = RexIcons.Book) {
                sounds.play(KidSound.Open)
                scope.nav.open(KidArea.Stories)
            }
            SecondaryPill(stringResource(R.string.rexchat_brush_teeth), Modifier.fillMaxWidth().widthIn(max = 320.dp), icon = RexIcons.Brush) {
                sounds.play(KidSound.Open)
                scope.nav.open(KidArea.Brushing)
            }
        }
        RexDoor.Resting -> {
            CircleIcon(RexIcons.Moon, Color(0xFF93C5FD), size = 72.dp, iconSize = 34.dp)
            Text(stringResource(R.string.rexchat_resting_title), Modifier.semantics { heading() }, style = KidType.title, textAlign = TextAlign.Center)
            Text(stringResource(R.string.rexchat_resting_detail), style = KidType.body, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
            PrimaryGreenButton(stringResource(R.string.rexchat_go_quests), Modifier.fillMaxWidth().widthIn(max = 320.dp), icon = RexIcons.ListCheck) {
                sounds.play(KidSound.Open)
                scope.nav.open(KidArea.Quests)
            }
            SecondaryPill(stringResource(R.string.rexchat_go_pets), Modifier.fillMaxWidth().widthIn(max = 320.dp), icon = KidIcons.Pets) {
                sounds.play(KidSound.Open)
                scope.nav.open(KidArea.Pets)
            }
        }
        RexDoor.AllUsed -> {
            CircleIcon(KidIcons.Heart, RexGreen, size = 72.dp, iconSize = 34.dp)
            Text(stringResource(R.string.rexchat_used_title), Modifier.semantics { heading() }, style = KidType.title, textAlign = TextAlign.Center)
            Text(stringResource(R.string.rexchat_used_detail), style = KidType.body, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
            PrimaryGreenButton(stringResource(R.string.rexchat_go_quests), Modifier.fillMaxWidth().widthIn(max = 320.dp), icon = RexIcons.ListCheck) {
                sounds.play(KidSound.Open)
                scope.nav.open(KidArea.Quests)
            }
            SecondaryPill(stringResource(R.string.rexchat_go_map), Modifier.fillMaxWidth().widthIn(max = 320.dp), icon = KidIcons.Map) {
                sounds.play(KidSound.Open)
                scope.nav.open(KidArea.Map)
            }
        }
    }
}

@Composable
private fun OfflineCard(onRetry: () -> Unit, onCheer: () -> Unit) {
    CircleIcon(RexIcons.CloudOff, Color(0xFFF5B754), size = 72.dp, iconSize = 34.dp)
    Text(stringResource(R.string.rexchat_lost_title), Modifier.semantics { heading() }, style = KidType.title, textAlign = TextAlign.Center)
    Text(stringResource(R.string.rexchat_lost_detail), style = KidType.body, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
    PrimaryGreenButton(stringResource(R.string.rexchat_try_again), Modifier.fillMaxWidth().widthIn(max = 320.dp), icon = KidIcons.TryAgain, onClick = onRetry)
    SecondaryPill(stringResource(R.string.rexchat_hear_cheer), Modifier.fillMaxWidth().widthIn(max = 320.dp), icon = KidIcons.Heart, onClick = onCheer)
}

@Composable
private fun BottomBar(
    hasChatted: Boolean,
    showTypeButton: Boolean,
    onType: () -> Unit,
    onTalk: () -> Unit,
) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        if (showTypeButton) {
            SecondaryPill(
                text = stringResource(R.string.rexchat_type),
                modifier = Modifier.weight(0.35f),
                icon = RexIcons.Keyboard,
                onClick = onType,
            )
        }
        PrimaryGreenButton(
            text = stringResource(if (hasChatted) R.string.rexchat_talk_again else R.string.rexchat_talk_to_rex),
            modifier = Modifier.weight(if (showTypeButton) 0.65f else 1f),
            icon = RexIcons.Mic,
            onClick = onTalk,
        )
    }
}

@Composable
private fun PrimaryGreenButton(
    text: String,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    icon: ImageVector? = null,
    onClick: () -> Unit,
) {
    Button(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier.heightIn(min = 52.dp),
        shape = RoundedCornerShape(16.dp),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
        colors = ButtonDefaults.buttonColors(containerColor = RexGreen, contentColor = RexGreenInk),
    ) {
        if (icon != null) {
            Icon(icon, null, Modifier.size(20.dp))
            Spacer(Modifier.width(8.dp))
        }
        Text(text, style = KidType.card)
    }
}

@Composable
private fun SecondaryPill(
    text: String,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    onClick: () -> Unit,
) {
    Surface(
        onClick = onClick,
        modifier = modifier.heightIn(min = 52.dp),
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surfaceContainer,
    ) {
        Row(
            Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (icon != null) Icon(icon, null, Modifier.size(18.dp))
            Text(text, style = KidType.card)
        }
    }
}

@Composable
private fun CircleIcon(
    icon: ImageVector,
    background: Color,
    size: androidx.compose.ui.unit.Dp = 44.dp,
    iconSize: androidx.compose.ui.unit.Dp = 22.dp,
) {
    Box(
        Modifier.size(size).clip(CircleShape).background(background),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, null, Modifier.size(iconSize), tint = Color(0xFF0B1320))
    }
}

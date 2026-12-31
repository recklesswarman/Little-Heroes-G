package com.littleheroes.feature.inbox

import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.viewmodel.compose.rememberViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.voice.VoiceTools
import java.time.Clock
import java.time.LocalDate

private enum class Page { List, Request, Message, Weekly }

/**
 * Inbox tab, with its request, message and new item pages. Handles its own Back. [toMessages] is true when a tapped
 * alert asks for the messages.
 */
@Composable
fun InboxTab(services: HeroServices, modifier: Modifier = Modifier, toMessages: Boolean = false, onAlertShown: () -> Unit = {}, onOpenRewards: () -> Unit = {}) {
    val context = LocalContext.current
    InboxTab(services, Clock.systemUTC(), modifier, remember { VoiceTools.of(context) }, toMessages, onAlertShown, onOpenRewards)
}

@Composable
internal fun InboxTab(
    services: HeroServices,
    clock: Clock,
    modifier: Modifier = Modifier,
    tools: VoiceTools,
    toMessages: Boolean = false,
    onAlertShown: () -> Unit = {},
    onOpenRewards: () -> Unit = {},
) {
    var page by rememberSaveable { mutableStateOf(Page.List) }
    var requestId by rememberSaveable { mutableStateOf("") }
    var week by rememberSaveable { mutableStateOf(LocalDate.MIN) }
    var weeklyStart by rememberSaveable { mutableStateOf(WeeklyStart.Theme) }
    val listState = rememberLazyListState()
    val inbox = viewModel<InboxViewModel>(factory = InboxViewModel.factory(services))
    val goBack = { page = Page.List }
    LaunchedEffect(toMessages) {
        if (!toMessages) return@LaunchedEffect
        page = Page.Message
        onAlertShown()
    }

    // Undo is only on the list. Once it can't be reached, the decision goes out.
    // Turning the phone brings the list right back, with Undo.
    val activity = LocalActivity.current
    fun leave() {
        if (activity?.isChangingConfigurations != true) inbox.leave()
    }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { leave() }
    DisposableEffect(page) {
        val shown = page
        onDispose { if (shown == Page.List) leave() }
    }

    BackHandler(enabled = page != Page.List, onBack = goBack)

    CompositionLocalProvider(LocalNow provides rememberNow(clock)) {
        when (page) {
            Page.List -> InboxPage(
                viewModel = inbox,
                listState = listState,
                onOpenRequest = {
                    requestId = it.id
                    page = Page.Request
                },
                onOpenMessage = { page = Page.Message },
                onOpenWeekly = { its, start ->
                    week = its
                    weeklyStart = start
                    page = Page.Weekly
                },
                modifier = modifier,
            )
            Page.Request -> RequestPage(
                // Its own owner, so each request gets a fresh page that goes away with it.
                viewModel = viewModel(rememberViewModelStoreOwner(), factory = RequestViewModel.factory(services, requestId)),
                onBack = goBack,
                modifier = modifier,
            )
            Page.Weekly -> WeeklyPages(services, week, weeklyStart, goBack, modifier) {
                goBack()
                onOpenRewards()
            }
            // Kept with the tab, so a half-written message is still there after going back.
            Page.Message -> MessagePage(
                viewModel = viewModel(factory = MessageViewModel.factory(services, tools)),
                onBack = goBack,
                modifier = modifier,
            )
        }
    }
}

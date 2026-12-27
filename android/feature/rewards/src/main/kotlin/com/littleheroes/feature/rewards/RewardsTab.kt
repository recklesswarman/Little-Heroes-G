package com.littleheroes.feature.rewards

import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalResources
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.HeroServices

private sealed interface Page {
    data object Main : Page
    data object Add : Page
    data class Item(val part: Part, val key: String) : Page
}

private val PageSaver = listSaver<Page, String>(
    save = {
        when (it) {
            Page.Main -> listOf("main")
            Page.Add -> listOf("add")
            is Page.Item -> listOf("item", it.part.name, it.key)
        }
    },
    restore = {
        when (it[0]) {
            "add" -> Page.Add
            "item" -> Page.Item(Part.valueOf(it[1]), it[2])
            else -> Page.Main
        }
    },
)

/** Rewards tab: real-life rewards and the digital shop. Handles its own Back. */
@Composable
fun RewardsTab(services: HeroServices, modifier: Modifier = Modifier) {
    var page by rememberSaveable(stateSaver = PageSaver) { mutableStateOf<Page>(Page.Main) }
    var part by rememberSaveable { mutableStateOf(Part.Real) }
    var notice by rememberSaveable { mutableStateOf<String?>(null) }
    val list = viewModel<RewardsViewModel>(factory = RewardsViewModel.factory(services))
    val texts = LocalResources.current
    val savedPages = rememberSaveableStateHolder()

    // Leaving the tab, turning the phone and leaving the app all end up here.
    LifecycleStartEffect(list) { onStopOrDispose { list.saveNow() } }

    fun open(next: Page) {
        notice = null
        page = next
    }

    when (val now = page) {
        Page.Main -> savedPages.SaveableStateProvider("main") {
            val state by list.state.collectAsStateWithLifecycle()
            RewardsPage(
                state = state.of(part),
                part = part,
                notice = notice,
                onPart = {
                    notice = null
                    part = it
                },
                onStep = list::step,
                onOpen = { open(Page.Item(part, it.item.key)) },
                onAdd = { open(Page.Add) },
                onTryAgain = list::tryAgain,
                onSearch = list::search,
                onFilter = { list.choose(part, it) },
                modifier = modifier,
            )
        }

        Page.Add -> {
            val form = viewModel<AddRewardViewModel>(factory = AddRewardViewModel.factory(services))
            val state by form.state.collectAsStateWithLifecycle()
            AddRewardPage(
                state = state,
                form = form,
                onLeave = { added ->
                    form.reset()
                    open(Page.Main)
                    if (added != null) {
                        part = Part.Real
                        // A filter for another kid would hide the new reward.
                        list.choose(Part.Real, null)
                        notice = texts.getString(R.string.rewards_added, added)
                    }
                },
                modifier = modifier,
            )
        }

        is Page.Item -> {
            val item = viewModel<ItemViewModel>(
                key = "item ${now.key}",
                factory = ItemViewModel.factory(services, now.part, now.key),
            )
            val state by item.state.collectAsStateWithLifecycle()
            fun leave() {
                item.reset()
                open(Page.Main)
            }
            val activity = LocalActivity.current
            LifecycleStartEffect(item) {
                // Turning the phone keeps the half-typed text instead.
                onStopOrDispose { if (activity?.isChangingConfigurations != true) item.saveNow() }
            }
            // Going back keeps good numbers, because changes save by themselves.
            val back = {
                item.saveTyped()
                leave()
            }
            BackHandler(onBack = back)
            ItemPage(
                state = state,
                actions = item,
                onBack = back,
                onDone = { if (item.saveTyped()) leave() },
                onGone = { title ->
                    leave()
                    if (title != null) notice = texts.getString(R.string.rewards_removed, title)
                },
                modifier = modifier,
            )
        }
    }
}

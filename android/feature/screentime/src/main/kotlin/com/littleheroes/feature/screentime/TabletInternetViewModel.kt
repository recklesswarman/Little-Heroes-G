package com.littleheroes.feature.screentime

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.Bedtime
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.InternetAnswer
import com.littleheroes.core.data.InternetSettings
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.MAX_TABLETS
import com.littleheroes.core.data.ManagedTablet
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.SeenDevice
import com.littleheroes.core.data.TabletAction
import com.littleheroes.core.data.TabletInternet
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.time.LocalTime

private val DEFAULT_MORNING: LocalTime = LocalTime.of(7, 0)
private val ADDRESS = Regex("([0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}|((25[0-5]|2[0-4]\\d|1?\\d?\\d)\\.){3}(25[0-5]|2[0-4]\\d|1?\\d?\\d)")

/** What the parent is filling in for a new tablet. */
internal data class NewTablet(
    val device: String? = null,
    val typed: String = "",
    val kidId: String? = null,
    /** Null until the parent writes one; the page then offers "<kid>'s tablet". */
    val name: String? = null,
) {
    val client: String? get() = typed.trim().ifEmpty { device.orEmpty() }.takeIf(ADDRESS::matches)
}

internal data class InternetState(
    /** Null until the first answer. [InternetAnswer.Ready] keeps the newest one that had tablets. */
    val answer: InternetAnswer? = null,
    val kids: List<Kid> = emptyList(),
    val adding: NewTablet? = null,
    val busy: Boolean = false,
    val note: Note? = null,
) {
    val internet: TabletInternet? get() = (answer as? InternetAnswer.Ready)?.internet
}

internal class TabletInternetViewModel(private val services: HeroServices) : ViewModel() {
    private val _state = MutableStateFlow(InternetState())
    val state: StateFlow<InternetState> = _state.asStateFlow()

    init {
        viewModelScope.launch {
            services.family.kids.catch { }.collect { kids -> _state.update { it.copy(kids = kids) } }
        }
        look()
    }

    fun look() = send(first = _state.value.internet == null) {
        val answer = services.tabletInternet.look(withDevices = true)
        keepBedtime(answer)
    }

    fun act(action: TabletAction, tabletId: String) = send { services.tabletInternet.act(action, tabletId) }

    fun change(settings: InternetSettings) = saveTablets(settings = settings)

    fun setMorning(tablet: ManagedTablet, time: LocalTime) =
        saveTablets { all -> all.map { if (it.id == tablet.id) it.copy(onAt = time) else it } }

    fun remove(tablet: ManagedTablet) = saveTablets { all -> all.filterNot { it.id == tablet.id } }

    fun removeAll() = send { services.tabletInternet.removeAll() }

    fun startAdding() = _state.update {
        if ((it.internet?.tablets?.size ?: MAX_TABLETS) >= MAX_TABLETS) it
        else it.copy(adding = NewTablet(kidId = it.kids.firstOrNull()?.id), note = null)
    }

    fun stopAdding() = _state.update { it.copy(adding = null, note = null) }

    fun edit(change: NewTablet.() -> NewTablet) = _state.update { it.copy(adding = it.adding?.change(), note = null) }

    /** [name] is what the page shows when the parent hasn't written one. */
    fun add(name: String) {
        val state = _state.value
        val new = state.adding ?: return
        val client = new.client ?: return
        val kidId = new.kidId ?: return
        val tablets = state.internet?.tablets ?: return
        if (tablets.any { it.client.equals(client, ignoreCase = true) }) return
        send(added = true) {
            val off = bedtimeStart(services)
            val id = "tablet-" + client.filter(Char::isLetterOrDigit).lowercase().takeLast(12)
            val tablet = ManagedTablet(
                id, new.name?.trim()?.ifEmpty { null } ?: name, kidId, client,
                offAt = off?.takeIf { it.enabled }?.start,
                onAt = DEFAULT_MORNING,
            )
            services.tabletInternet.save(tablets + tablet, state.internet!!.settings)
        }
    }

    private fun saveTablets(
        settings: InternetSettings? = null,
        change: (List<ManagedTablet>) -> List<ManagedTablet> = { it },
    ) {
        val now = _state.value.internet ?: return
        send { services.tabletInternet.save(change(now.tablets), settings ?: now.settings) }
    }

    /** Each tablet goes off at the household's bedtime, so a changed bedtime is passed on, as on the web. */
    private suspend fun keepBedtime(answer: InternetAnswer): InternetAnswer {
        val internet = (answer as? InternetAnswer.Ready)?.internet ?: return answer
        val bedtime = bedtimeStart(services) ?: return answer
        val off = bedtime.start.takeIf { bedtime.enabled }
        if (internet.tablets.all { it.offAt == off }) return answer
        val saved = services.tabletInternet.save(internet.tablets.map { it.copy(offAt = off) }, internet.settings)
        return if (saved is InternetAnswer.Ready) saved else answer
    }

    private suspend fun bedtimeStart(services: HeroServices): Bedtime? =
        withTimeoutOrNull(5_000) { services.security.bedtime.catch { }.first() }

    /** One call to the Pi at a time. */
    private fun send(first: Boolean = false, added: Boolean = false, call: suspend () -> InternetAnswer) {
        if (_state.value.busy) return
        _state.update { it.copy(busy = true, note = null) }
        viewModelScope.launch {
            try {
                val answer = call()
                _state.update { state ->
                    val old = state.internet
                    when {
                        answer is InternetAnswer.Ready -> state.copy(
                            busy = false,
                            // Only a look lists the devices; other answers keep the list.
                            answer = InternetAnswer.Ready(answer.internet.copy(devices = answer.internet.devices ?: old?.devices)),
                            adding = if (added) null else state.adding,
                        )
                        old == null -> state.copy(busy = false, answer = answer)
                        else -> state.copy(busy = false, note = Note(R.string.net_no_pi_change, isError = true))
                    }
                }
            } catch (e: HeroException) {
                _state.update { state ->
                    state.copy(
                        busy = false,
                        answer = if (first && e.reason == Reason.Offline) InternetAnswer.NoAnswer else state.answer,
                        note = Note(problem(e.reason), isError = true),
                    )
                }
            }
        }
    }
}

internal fun usable(devices: List<SeenDevice>?, tablets: List<ManagedTablet>): List<SeenDevice> =
    devices.orEmpty().filter { seen -> tablets.none { it.client.equals(seen.client, ignoreCase = true) } }

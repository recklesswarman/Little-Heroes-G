package com.littleheroes.core.data

import com.littleheroes.core.contract.PhraseKind
import com.littleheroes.core.contract.RexHabit
import com.littleheroes.core.contract.RexPhrase
import com.littleheroes.core.contract.RexRules
import com.littleheroes.core.contract.RexTone
import com.littleheroes.core.contract.RexVoice
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.mapNotNull

/** How Rex behaves for the whole family. */
data class RexSettings(
    val canChat: Boolean = true,
    val voice: RexVoice = RexVoice.Puck,
    /** The hour from which Rex rests, until 6 in the morning. */
    val bedtimeHour: Int = RexRules.usualBedtime,
    val tone: RexTone = RexTone.Energetic,
    /** For each kid. [RexRules.NO_LIMIT] for as many as they like. */
    val chatsADay: Int = RexRules.usualChats,
    /** For kids who have no habits of their own. */
    val habits: Set<RexHabit> = RexRules.usualHabits,
    val phrases: List<RexPhrase> = RexRules.startPhrases,
)

/** Rex's settings behind the More tab. Changes need the parent's PIN, as in [ParentUnlock]. */
interface RexRepository {
    val settings: Flow<RexSettings>

    suspend fun setChat(on: Boolean)
    suspend fun setVoice(voice: RexVoice)
    suspend fun setBedtime(hour: Int)
    suspend fun setTone(tone: RexTone)
    suspend fun setChatsADay(count: Int)
    suspend fun setHabits(habits: Set<RexHabit>)

    /** Safe to try again with the same [RexPhrase.id]. [isListFull] when there is no room. */
    suspend fun addPhrase(phrase: RexPhrase)

    /** [Reason.NoLongerThere] when another phone removed it. */
    suspend fun changePhrase(phrase: RexPhrase)

    /** [Reason.Refused] for the last one: Rex always has something to say. */
    suspend fun removePhrase(phrase: RexPhrase)
    suspend fun restorePhrases()
}

/** The household document's `parentSettings`. Only the server writes it for this app, and tells Rex's chat about it. */
internal class HouseholdRex(
    documents: Documents,
    private val account: StateFlow<Account>,
    private val ledger: Ledger,
    private val session: ParentSession,
    scope: CoroutineScope,
    stopTimeoutMillis: Long,
) : RexRepository {
    override val settings = account.sharedLive(scope, stopTimeoutMillis) { home ->
        documents.watch("households/${home.householdCode}", SETTINGS)
            // The household always exists on the server, so nothing there means it hasn't loaded.
            .mapNotNull { seen -> seen.value?.let { it[SETTINGS].asFields().toRexSettings() } }
    }

    override suspend fun setChat(on: Boolean) = set("companionEnabled", on)
    override suspend fun setVoice(voice: RexVoice) = set("rexVoice", voice.key)
    override suspend fun setBedtime(hour: Int) = set("bedtimeHour", hour)
    override suspend fun setTone(tone: RexTone) = set("tone", tone.key)
    override suspend fun setChatsADay(count: Int) = set("maxDailyTurns", count)
    override suspend fun setHabits(habits: Set<RexHabit>) = set("focusAreas", habits.map { it.key })

    // One phrase at a time, never the whole list: another phone may have changed it too.
    override suspend fun addPhrase(phrase: RexPhrase) = edit("add", phrase.toFields())
    override suspend fun changePhrase(phrase: RexPhrase) = edit("change", phrase.toFields())
    override suspend fun removePhrase(phrase: RexPhrase) = edit("remove", mapOf("id" to phrase.id))
    override suspend fun restorePhrases() = save("ops" to listOf(mapOf("list" to PHRASES, "op" to "reset")))

    private suspend fun set(key: String, value: Any) = save("patch" to mapOf(key to value))
    private suspend fun edit(op: String, value: Fields) = save("ops" to listOf(mapOf("list" to PHRASES, "op" to op, "value" to value)))

    private suspend fun save(change: Pair<String, Any>) {
        val code = account.ready().householdCode
        session.withParent(WaitingTask(ParentTask.ChangeRex)) { ledger.run(code, "saveParentSettings", change) }
    }

    private companion object {
        const val SETTINGS = "parentSettings"
        const val PHRASES = "companionPhrases"
    }
}

private fun RexPhrase.toFields(): Fields = mapOf("id" to id, "text" to text, "category" to kind.key)

/** Settings nobody changed yet are missing, and get the web's defaults: `resolveSettingValue` in src/data/parentSettingsSchema.js. */
internal fun Fields?.toRexSettings(): RexSettings {
    val saved = this.orEmpty()
    val usual = RexSettings()
    return RexSettings(
        // Older data saved switches as "anything but false is on".
        canChat = saved["companionEnabled"] != false,
        voice = RexVoice.entries.find { it.key.equals(saved.text("rexVoice"), ignoreCase = true) } ?: usual.voice,
        bedtimeHour = saved.number("bedtimeHour")?.toInt()?.takeIf { it in RexRules.bedtimes } ?: usual.bedtimeHour,
        tone = RexTone.entries.find { it.key == saved.text("tone") } ?: usual.tone,
        chatsADay = saved.number("maxDailyTurns")?.takeIf { it in 1..RexRules.NO_LIMIT }?.toInt() ?: usual.chatsADay,
        habits = (saved["focusAreas"] as? List<*>)?.let { keys -> RexHabit.entries.filter { it.key in keys }.toSet() } ?: usual.habits,
        phrases = (saved["companionPhrases"] as? List<*>).orEmpty().mapNotNull { it.asFields()?.toPhrase() }.ifEmpty { usual.phrases },
    )
}

private fun Fields.toPhrase(): RexPhrase? =
    RexPhrase(text("id") ?: return null, text("text") ?: return null, text("category")?.let(RexRules::kindOf) ?: PhraseKind.Mine)

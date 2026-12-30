package com.littleheroes.core.testing

import com.littleheroes.core.contract.RexHabit
import com.littleheroes.core.contract.RexPhrase
import com.littleheroes.core.contract.RexRules
import com.littleheroes.core.contract.RexTone
import com.littleheroes.core.contract.RexVoice
import com.littleheroes.core.data.RexRepository
import com.littleheroes.core.data.RexSettings
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update

class FakeRex(private val record: suspend (String) -> Unit) : RexRepository {
    override val settings = MutableStateFlow(RexSettings())

    private suspend fun change(call: String, to: RexSettings.() -> RexSettings) {
        record(call)
        settings.update(to)
    }

    override suspend fun setChat(on: Boolean) = change("setChat $on") { copy(canChat = on) }
    override suspend fun setVoice(voice: RexVoice) = change("setRexVoice $voice") { copy(voice = voice) }
    override suspend fun setBedtime(hour: Int) = change("setRexBedtime $hour") { copy(bedtimeHour = hour) }
    override suspend fun setTone(tone: RexTone) = change("setTone $tone") { copy(tone = tone) }
    override suspend fun setChatsADay(count: Int) = change("setChatsADay $count") { copy(chatsADay = count) }
    override suspend fun setHabits(habits: Set<RexHabit>) = change("setHabits ${habits.sorted()}") { copy(habits = habits) }
    override suspend fun addPhrase(phrase: RexPhrase) = change("addPhrase ${phrase.kind} ${phrase.text}") { copy(phrases = listOf(phrase) + phrases) }
    override suspend fun changePhrase(phrase: RexPhrase) =
        change("changePhrase ${phrase.id} ${phrase.kind} ${phrase.text}") { copy(phrases = phrases.map { if (it.id == phrase.id) phrase else it }) }
    override suspend fun removePhrase(phrase: RexPhrase) = change("removePhrase ${phrase.id}") { copy(phrases = phrases.filterNot { it.id == phrase.id }) }
    override suspend fun restorePhrases() = change("restorePhrases") { copy(phrases = RexRules.startPhrases) }
}

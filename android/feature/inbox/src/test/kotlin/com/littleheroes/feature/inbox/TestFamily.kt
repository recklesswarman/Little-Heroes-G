package com.littleheroes.feature.inbox

import com.littleheroes.core.data.MissedChore
import com.littleheroes.core.data.ApprovalRequest
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.HeroMessage
import com.littleheroes.core.data.InboxRepository
import com.littleheroes.core.data.KidMessage
import com.littleheroes.core.data.Reason
import com.littleheroes.core.testing.FakeHeroServices
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.yield
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset

/** The shared fake family, plus what the inbox tests need to steer or see. */
class TestFamily(val fake: FakeHeroServices = FakeHeroServices()) : HeroServices by fake {
    val clock: Clock = Clock.fixed(fake.now, ZoneOffset.UTC)
    val calls get() = fake.calls
    val clientIds = mutableListOf<String>()
    var alertAt: Instant? = null
    var marksArrive = true

    /** Fails only these requests. */
    val failing = mutableMapOf<String, Reason>()

    /** Answers wait here until it completes, like a slow network. */
    var gate: CompletableDeferred<Unit>? = null

    /** Replaces the list, for example with one that never loads. */
    var requestSource: Flow<List<ApprovalRequest>>? = null

    val requestList get() = fake.inbox.requests as MutableStateFlow<List<ApprovalRequest>>
    val missedList get() = fake.inbox.missed as MutableStateFlow<List<MissedChore>>
    val messageList get() = fake.inbox.messages as MutableStateFlow<List<KidMessage>>

    val fromKidsList get() = fake.inbox.fromKids as MutableStateFlow<List<HeroMessage>>

    override val inbox = object : InboxRepository by fake.inbox {
        override val requests get() = requestSource ?: fake.inbox.requests
        override val messages get() = fake.inbox.messages
        override val missed get() = fake.inbox.missed

        override suspend fun countMissed(chore: MissedChore) {
            gate?.await()
            failing[chore.id]?.let { throw HeroException(it, "The server said no") }
            fake.inbox.countMissed(chore)
        }

        override suspend fun removeMissed(chore: MissedChore) = fake.inbox.removeMissed(chore)

        override suspend fun approve(request: ApprovalRequest, more: Int) {
            fake.calls += "start ${request.id}"
            answer(request)
            fake.inbox.approve(request, more)
        }

        override suspend fun reject(request: ApprovalRequest, more: Int) {
            answer(request)
            fake.inbox.reject(request, more)
        }

        private suspend fun answer(request: ApprovalRequest) {
            gate?.await()
            failing[request.id]?.let { throw HeroException(it, "The server said no") }
        }

        override suspend fun sendMessage(heroId: String?, text: String, clientId: String): Instant? {
            clientIds += clientId
            gate?.await()
            fake.inbox.sendMessage(heroId, text, clientId)
            return alertAt
        }

        override suspend fun markSeen(messageIds: List<String>) {
            if (!marksArrive) {
                // Like the real one: the mark goes, and comes back when the server can't be reached.
                fake.calls += "lost markSeen"
                fromKidsList.update { all -> all.map { if (it.id in messageIds) it.copy(isNew = false) else it } }
                yield()
                fromKidsList.update { all -> all.map { if (it.id in messageIds) it.copy(isNew = true) else it } }
            } else {
                fake.inbox.markSeen(messageIds)
            }
        }

        override suspend fun sendVoice(heroId: String?, audio: ByteArray, clientId: String): Instant? {
            clientIds += clientId
            gate?.await()
            fake.inbox.sendVoice(heroId, audio, clientId)
            return alertAt
        }
    }

    fun answers() = calls.filter { it.startsWith("approve") || it.startsWith("reject") }
}

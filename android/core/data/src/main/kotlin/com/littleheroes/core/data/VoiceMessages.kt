package com.littleheroes.core.data

import java.time.Instant
import java.util.Base64

/** Same as MAX_VOICE_SECONDS in shared/ledger/messages.js. */
const val MAX_VOICE_SECONDS = 30

/** The [KidMessage.reply] of a message that the kid answered out loud. */
const val VOICE_REPLY = "voice"

/** What a kid told the parents, out loud or in writing. */
data class HeroMessage(
    val id: String,
    /** The kid it is from. */
    val heroId: String,
    /** "Voice message" when it was only spoken. */
    val text: String,
    val sentAt: Instant,
    /** How long the recording is. Null when it was written. */
    val voiceSeconds: Int? = null,
    /** The parent's message that this answers. */
    val answerTo: String? = null,
    /** This parent hasn't read or heard it. The other parent has a mark of their own. */
    val isNew: Boolean = false,
)

/** What the kid who is playing tells the parents. All of it needs a connection. */
interface ParentTalkRepository {
    /**
     * [audio] is AAC, up to [MAX_VOICE_SECONDS] long. With [answerTo] it is the one answer to that message.
     * Retry with the same [clientId], so nothing arrives twice. Fails with [Reason.TooManyTries] when the
     * kid has sent all the voice messages of the day.
     */
    suspend fun say(audio: ByteArray, clientId: String, answerTo: KidMessage? = null)
    suspend fun write(text: String, clientId: String)

    /** The recording of a parent's message to this kid. */
    suspend fun recording(message: KidMessage): ByteArray
}

internal class HouseholdParentTalk(private val home: KidHome) : ParentTalkRepository {
    override suspend fun say(audio: ByteArray, clientId: String, answerTo: KidMessage?) {
        // Another kid may have been picked since the message was shown.
        if (answerTo != null && answerTo.heroId != home.playingKid().id) throw HeroException(Reason.NoLongerThere)
        home.run("sendParentMessage", "clientUuid" to clientId, "audio" to audio.toBase64(), "replyTo" to answerTo?.id)
    }

    override suspend fun write(text: String, clientId: String) {
        home.run("sendParentMessage", "clientUuid" to clientId, "text" to text.trim())
    }

    override suspend fun recording(message: KidMessage): ByteArray = home.run("getVoiceMessage", "messageId" to message.id).recording()
}

internal fun ByteArray.toBase64(): String = Base64.getEncoder().encodeToString(this)

internal fun Fields.recording(): ByteArray = try {
    Base64.getDecoder().decode(text("audio") ?: throw HeroException(Reason.Unknown))
} catch (e: IllegalArgumentException) {
    throw HeroException(Reason.Unknown, cause = e)
}

/** Also true for the answer on a parent's message. Nobody has seen it without the list: older answers have none. */
internal fun Fields.isUnseenBy(uid: String): Boolean = (this["seenBy"] as? List<*>)?.let { uid !in it } == true

internal fun Doc.toHeroMessage(now: Instant, uid: String): HeroMessage? {
    if (fields.time("expireAt")?.isBefore(now) == true) return null
    return HeroMessage(
        id = id,
        heroId = fields.text("fromHeroId") ?: return null,
        text = fields.text("text") ?: return null,
        sentAt = fields.time("sentAt") ?: return null,
        voiceSeconds = fields.voiceSeconds(),
        answerTo = fields.text("replyToText"),
        isNew = fields.isUnseenBy(uid),
    )
}

internal fun Fields.voiceSeconds(): Int? = this["voice"].asFields()?.number("seconds")?.toInt()

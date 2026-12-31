package com.littleheroes.core.data

import com.google.firebase.Timestamp
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull
import java.time.DateTimeException
import java.time.Duration
import java.time.Instant
import java.time.LocalTime
import java.time.OffsetDateTime

/*
 * Turns server documents into the app's models. Other devices and older versions wrote some of
 * these documents, so a missing or odd field gets a default, and a document that means nothing
 * without it is skipped. Nothing here throws.
 */

/**
 * Where the app stores the kids' photos. Any family device can write a request, and opening a photo
 * from elsewhere would tell that server about the parent's phone.
 */
internal const val PHOTOS = "https://firebasestorage.googleapis.com/v0/b/little-heroes-quest-8842.firebasestorage.app/"

/** Pictures saved with a relative path are files of the web app. */
const val WEB_ORIGIN = "https://littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app"

@Suppress("UNCHECKED_CAST")
internal fun Any?.asFields(): Fields? = (this as? Map<*, *>)?.filterKeys { it is String } as Fields?

internal fun Fields.text(key: String): String? = when (val value = this[key]) {
    is String -> value.trim().ifEmpty { null }
    is Number -> value.toString()
    else -> null
}

internal fun Fields.number(key: String): Long? = when (val value = this[key]) {
    is Double -> if (value.isFinite()) value.toLong() else null
    is Number -> value.toLong()
    is String -> value.trim().toLongOrNull()
    else -> null
}

/** Times are saved as a Timestamp, ISO text or milliseconds, depending on who wrote them. */
internal fun Fields.time(key: String): Instant? = try {
    when (val value = this[key]) {
        is Timestamp -> Instant.ofEpochSecond(value.seconds, value.nanoseconds.toLong())
        is Number -> Instant.ofEpochMilli(value.toLong())
        is String -> OffsetDateTime.parse(value.trim()).toInstant()
        else -> null
    }
} catch (_: DateTimeException) {
    null
}

internal fun Fields.picture(key: String): String? {
    val value = text(key) ?: return null
    return when {
        value.startsWith("https://") || value.startsWith("data:image/") -> value
        value.startsWith("//") || Regex("^[A-Za-z][A-Za-z0-9+.-]*:").containsMatchIn(value) -> null
        else -> "$WEB_ORIGIN/${value.removePrefix("./").trimStart('/')}"
    }
}

internal fun Doc.toKid() = Kid(id, fields.text("name") ?: "Hero", fields.picture("avatar"))

internal fun Doc.toWallet(): Wallet {
    val balances = fields["balances"].asFields().orEmpty()
    return Wallet(
        heroId = id,
        goldPoints = balances.number("GOLD_POINTS") ?: 0,
        heldGoldPoints = fields["held"].asFields().orEmpty().number("GOLD_POINTS") ?: 0,
        coins = balances.number("HABIT_TOKENS") ?: 0,
        xp = balances.number("HERO_XP") ?: 0,
    )
}

/** Tablets always say when a chore was done. Only one that arrived later than this was done earlier. */
private val SENT_AT_ONCE: Duration = Duration.ofMinutes(2)

internal fun Doc.toRequest(): ApprovalRequest? {
    val kind = when (fields.text("kind")) {
        "task_points" -> RequestKind.Chore
        "reward" -> RequestKind.Reward
        else -> return null
    }
    val heroId = fields.text("heroId") ?: return null
    // Without a time it still needs an answer, so it goes to the front of the line.
    val createdAt = fields.time("createdAt") ?: Instant.EPOCH
    return ApprovalRequest(
        id = id,
        kind = kind,
        heroId = heroId,
        title = fields.text("title") ?: fields.text("taskId") ?: fields.text("rewardId").orEmpty(),
        goldPoints = fields.number("amount") ?: 0,
        coinsAlreadyPaid = fields.number("tokensAwarded") ?: 0,
        createdAt = createdAt,
        doneAt = fields.time("occurredAt")?.takeIf { it < createdAt - SENT_AT_ONCE },
        photo = fields.text("photoUrl")?.takeIf { it.startsWith(PHOTOS) }?.let { url ->
            PhotoProof(
                url = url,
                // The server saves 0 when no check ran.
                confidence = fields.number("aiConfidence")?.takeIf { it > 0 }?.coerceAtMost(100)?.toInt(),
                feedback = fields.text("aiFeedback").orEmpty(),
                badge = fields.text("badgeEarned").orEmpty(),
            )
        },
    )
}

/** Null for a message past its end date: the server deletes those up to a day late. */
internal fun Doc.toMessage(now: Instant, parentUid: String? = null): KidMessage? {
    if (fields.time("expireAt")?.isBefore(now) == true) return null
    return KidMessage(
        id = id,
        heroId = fields.text("heroId") ?: return null,
        text = fields.text("text") ?: return null,
        forEveryone = fields["forEveryone"] == true,
        sentAt = fields.time("sentAt") ?: return null,
        reply = fields.text("reply"),
        repliedAt = fields.time("repliedAt"),
        voiceSeconds = fields.voiceSeconds(),
        isReplyNew = parentUid != null && fields.text("reply") != null && fields.isUnseenBy(parentUid),
    )
}

internal fun Doc.toDevice(ownUid: String) = FamilyDevice(
    uid = id,
    deviceId = fields.text("deviceId").orEmpty(),
    label = fields.text("deviceLabel") ?: "Family device",
    isParent = fields.text("role") == "parent",
    isThisDevice = id == ownUid,
    lastSeenAt = fields.time("lastSeenAt") ?: fields.time("joinedAt"),
)

private val defaultBedtime = Bedtime(true, LocalTime.of(21, 0), LocalTime.of(7, 0))

/** Reads the household's ledger settings the way the server does (shared/ledger/bedtime.js). */
internal fun Fields?.toBedtime(): Bedtime {
    val saved = this?.get("bedtime").asFields() ?: return defaultBedtime
    val enabled = saved["enabled"] != false
    val start = saved.clock("start")
    val end = saved.clock("end")
    if (start == null || end == null || start == end) return defaultBedtime.copy(enabled = enabled)
    return Bedtime(enabled, start, end)
}

private fun Fields.clock(key: String): LocalTime? = try {
    text(key)?.let(LocalTime::parse)
} catch (_: DateTimeException) {
    null
}

private val shopKinds = mapOf(
    "digital_gear" to ShopItemKind.Gear,
    "theme" to ShopItemKind.Theme,
    "pet" to ShopItemKind.Pet,
)

internal val ShopItemKind.ledgerKind: String get() = shopKinds.entries.first { it.value == this }.key

/** Null for anything that isn't for sale for coins. */
internal fun Doc.toShopItem(): ShopItem? {
    val kind = shopKinds[fields.text("kind")] ?: return null
    if (fields["active"] == false) return null
    val cost = fields.number("costCoins")?.takeIf { it > 0 } ?: return null
    val itemId = fields.text("itemId") ?: return null
    return ShopItem(itemId, kind, fields.text("title") ?: itemId, cost)
}

internal fun Fields.toPasskey(): Passkey? =
    text("id")?.let { Passkey(it, text("label").orEmpty(), time("createdAt")) }

internal fun toJson(value: Any?): JsonElement = when (value) {
    is Map<*, *> -> JsonObject(value.entries.associate { it.key.toString() to toJson(it.value) })
    is Iterable<*> -> JsonArray(value.map(::toJson))
    is Boolean -> JsonPrimitive(value)
    is Number -> JsonPrimitive(value)
    null -> JsonNull
    else -> JsonPrimitive(value.toString())
}

internal fun parseJsonObject(json: String): Fields? = try {
    fromJson(Json.parseToJsonElement(json)).asFields()
} catch (_: IllegalArgumentException) {
    null
}

internal fun fromJson(json: JsonElement): Any? = when (json) {
    is JsonObject -> json.mapValues { fromJson(it.value) }
    is JsonArray -> json.map(::fromJson)
    is JsonNull -> null
    is JsonPrimitive ->
        if (json.isString) json.content else json.booleanOrNull ?: json.longOrNull ?: json.doubleOrNull ?: json.content
}

/** A card from households/{code}/missed_chores, or null when it isn't one or has run out. */
internal fun Doc.toMissedChore(now: Instant): MissedChore? {
    if (fields.text("status") != "open") return null
    val expires = fields.time("expiresAt")
    if (expires != null && !expires.isAfter(now)) return null
    return MissedChore(
        id = id,
        heroId = fields.text("heroId") ?: return null,
        title = fields.text("title") ?: return null,
        doneAt = fields.time("doneAt") ?: return null,
        reason = when (fields.text("reason")) {
            "late" -> MissedReason.Late
            "day_limit" -> MissedReason.DayLimit
            "waiting" -> MissedReason.Waiting
            "gone" -> MissedReason.Gone
            else -> MissedReason.Error
        },
        coins = fields.number("coins") ?: 0,
        goldPoints = fields.number("points") ?: 0,
        alsoThatDay = fields["alsoThatDay"] == true,
    )
}

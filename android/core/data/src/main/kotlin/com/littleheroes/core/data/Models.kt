package com.littleheroes.core.data

import java.time.Instant
import java.time.LocalTime

/** A kid in the household. */
data class Kid(val id: String, val name: String, val avatarUrl: String? = null)

/** What the server says a kid owns. Only the server changes it. */
data class Wallet(
    val heroId: String,
    val goldPoints: Long,
    /** Part of [goldPoints] set aside for rewards that wait for an answer. */
    val heldGoldPoints: Long,
    val coins: Long,
    val xp: Long,
)

enum class RequestKind { Chore, Reward }

data class PhotoProof(
    val url: String,
    /** 0 to 100, or null when no photo check ran. */
    val confidence: Int?,
    val feedback: String,
    val badge: String,
)

/** Something a kid did or wants that a parent has to answer. */
data class ApprovalRequest(
    val id: String,
    val kind: RequestKind,
    val heroId: String,
    val title: String,
    /** Gold points: earned for a chore, spent for a reward. */
    val goldPoints: Long,
    /** Coins the kid already has for this chore. Approving doesn't pay them again. */
    val coinsAlreadyPaid: Long = 0,
    val createdAt: Instant,
    /** When a chore was really done, if the device was offline at the time. */
    val doneAt: Instant? = null,
    val photo: PhotoProof? = null,
)

/** Why the server refused a chore that was done without a connection. */
enum class MissedReason { Late, DayLimit, Waiting, Gone, Error }

/** A chore like that, until a parent counts or removes it. */
data class MissedChore(
    val id: String,
    val heroId: String,
    val title: String,
    val doneAt: Instant,
    val reason: MissedReason,
    val coins: Long = 0,
    val goldPoints: Long = 0,
    /** The same chore was already paid for that day. */
    val alsoThatDay: Boolean = false,
)

/** A real-life reward the parent made, such as a trip to the park. */
data class FamilyReward(
    val id: String,
    val title: String,
    val costPoints: Long,
    val category: String,
    /** Material Symbols name, as on the web. */
    val icon: String,
    val description: String,
    /** The kids it is for. Empty means every kid. */
    val heroIds: Set<String> = emptySet(),
)

data class NewReward(
    val title: String,
    val costPoints: Long,
    val category: String,
    val icon: String,
    val description: String,
    val heroIds: Set<String> = emptySet(),
    /**
     * Made once per form, such as a UUID, and kept when trying again, even with changed text.
     * Then a try that did reach the server isn't added a second time.
     */
    val clientId: String? = null,
)

enum class ShopItemKind { Gear, Theme, Pet }

/** What wearing a piece of gear improves. [key] is the web's `statBonusType`. */
enum class GearBonusKind(val key: String) {
    Coins("coin_boost"),
    Xp("xp_boost"),
    Defense("defense_boost"),
    Damage("damage_boost"),
    Speed("speed_boost"),
    Joy("joy_boost"),
    Energy("energy_boost"),
    Hygiene("hygiene_boost"),
}

/** [percent] is 0 to 200, as on the web. */
data class GearBonus(val kind: GearBonusKind = GearBonusKind.Coins, val percent: Int = 15)

/** Something kids buy with coins. */
data class ShopItem(
    val id: String,
    val kind: ShopItemKind,
    val title: String,
    val costCoins: Long,
    /** The web's category, such as "Capes". Empty when it has none. */
    val category: String = "",
    /** Only gear has one. */
    val bonus: GearBonus? = null,
    /** For search. Pets have none. */
    val description: String = "",
)

data class KidMessage(
    val id: String,
    val heroId: String,
    val text: String,
    val forEveryone: Boolean,
    val sentAt: Instant,
    /** A name from shared/ledger/messages.js, such as "heart". */
    val reply: String? = null,
    val repliedAt: Instant? = null,
    /** How long the recording is. Null when it was written. */
    val voiceSeconds: Int? = null,
    /** On the parents' side: this parent hasn't seen the emoji in [reply] yet. */
    val isReplyNew: Boolean = false,
)

/** One bedtime for the whole household. */
data class Bedtime(val enabled: Boolean, val start: LocalTime, val end: LocalTime)

data class FamilyDevice(
    val uid: String,
    val deviceId: String,
    val label: String,
    val isParent: Boolean,
    val isThisDevice: Boolean,
    val lastSeenAt: Instant?,
)

/** A pairing code that works once. */
data class PairingCode(val householdCode: String, val token: String, val expiresAt: Instant)

data class Passkey(val id: String, val label: String, val createdAt: Instant?)

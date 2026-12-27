package com.littleheroes.core.contract

/**
 * Kotlin port of shared/ledger/ids.js. Function names match the web's.
 *
 * Both apps must build the same ID for the same chore, or a retry could pay twice.
 * LedgerIdsTest compares every function here with results from the web's own code.
 */
object LedgerIds {
    private val taskAliasGroups = listOf(
        listOf("bedtime_brush", "brush_teeth_pm", "wp_night_teeth", "sugar_fortress_night_showdown", "toothbrush_adventure_battle", "teeth_pm"),
        listOf("morning_brush", "brush_teeth_am", "wp_morning_teeth", "brush_teeth", "teeth_am"),
        listOf("make_bed", "wp_wake_up", "bed"),
        listOf("drink_water", "wp_hydration", "water"),
        listOf("clean_room", "clean_toys", "wp_tidy_room", "pajamas_tidy", "toys"),
        listOf("homework", "homework_reading", "wp_homework", "reading"),
        listOf("exercise", "wp_workout", "workout"),
        listOf("sleep_on_time", "night_bedtime", "wp_bedtime", "bedtime_story", "sleep"),
    )

    /** Chores that count once per kid per household day. Others can repeat after approval. */
    val onceADayChoreKeys: Set<String> = setOf("morning_brush", "bedtime_brush")

    private val aliasLookup = taskAliasGroups.flatMap { group -> group.map { it to group } }.toMap()

    fun getTaskAliasGroup(id: String): List<String> =
        if (id.isEmpty()) emptyList() else aliasLookup[id] ?: listOf(id)

    fun canonicalTaskId(taskId: String): String = aliasLookup[taskId]?.first() ?: taskId

    /** A Firestore-safe piece of an ID, at most 120 characters. Throws when nothing safe is left. */
    fun sanitizeIdSegment(raw: String, label: String = "id"): String {
        // Char by char, not Regex: the web replaces each UTF-16 unit, so one emoji is two underscores.
        val cleaned = raw.map { if (it in 'A'..'Z' || it in 'a'..'z' || it in '0'..'9' || it in ":_-") it else '_' }
            .joinToString("")
            .trim('_')
            .take(MAX_SEGMENT_LENGTH)
        require(cleaned.isNotEmpty()) { "Missing or unsafe ID segment: $label" }
        return cleaned
    }

    fun activityTxnId(heroId: String, activityType: String, activityId: String, cycleId: String) =
        join("act", heroId, activityType, activityId, cycleId)

    fun approveTxnId(requestId: String) = join("approve", requestId)

    fun rejectTxnId(requestId: String) = join("reject", requestId)

    fun rewardHoldTxnId(requestId: String) = join("hold", requestId)

    fun rewardCaptureTxnId(requestId: String) = join("capture", requestId)

    fun rewardVoidTxnId(requestId: String) = join("void", requestId)

    fun purchaseTxnId(heroId: String, itemId: String, clientUuid: String) = join("buy", heroId, itemId, clientUuid)

    fun grantTxnId(heroId: String, itemId: String, uniqueSuffix: String = "") =
        if (uniqueSuffix.isEmpty()) join("grant", heroId, itemId) else join("grant", heroId, itemId, uniqueSuffix)

    fun revokeTxnId(heroId: String, itemId: String, clientUuid: String) = join("revoke", heroId, itemId, clientUuid)

    fun consumeTxnId(heroId: String, itemId: String, clientUuid: String) = join("consume", heroId, itemId, clientUuid)

    fun spendTxnId(heroId: String, reason: String, clientUuid: String) = join("spend", heroId, reason, clientUuid)

    fun adjustTxnId(heroId: String, clientUuid: String) = join("adjust", heroId, clientUuid)

    fun openWalletTxnId(heroId: String) = join("open", heroId)

    fun closeWalletTxnId(heroId: String, clientUuid: String) = join("close", heroId, clientUuid)

    fun backfillTxnId(heroId: String) = join("backfill_v1", heroId)

    fun inventoryDocId(ownerId: String, itemId: String) = "${sanitizeIdSegment(ownerId)}__${sanitizeIdSegment(itemId)}"

    fun activityLockDocId(heroId: String, lockKey: String) = "${sanitizeIdSegment(heroId)}__${sanitizeIdSegment(lockKey)}"

    fun catalogDocId(kind: String, itemId: String) = "${sanitizeIdSegment(kind)}:${sanitizeIdSegment(itemId)}"

    fun rewardRuleItemDocId(activityType: String, activityId: String): String {
        val type = sanitizeIdSegment(activityType)
        return "$type:${sanitizeIdSegment(if (type in choreTypes) canonicalTaskId(activityId) else activityId)}"
    }

    fun rewardRuleDocId(activityType: String, activityId: String = ""): String {
        val type = sanitizeIdSegment(activityType)
        return if (type in choreTypes && activityId.isNotEmpty()) rewardRuleItemDocId(type, activityId) else type
    }

    private fun join(prefix: String, vararg segments: String) =
        segments.joinToString(separator = "_", prefix = "${prefix}_") { sanitizeIdSegment(it) }

    private const val MAX_SEGMENT_LENGTH = 120
    private val choreTypes = setOf("habit", "task")
}

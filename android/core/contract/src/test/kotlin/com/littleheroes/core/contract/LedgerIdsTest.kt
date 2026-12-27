package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

class LedgerIdsTest {
    @Test
    fun everyIdMatchesTheWeb() = assertMatchesWeb("ids") { fn, args ->
        val a = args.map { it.jsonPrimitive.content }
        if (fn == "getTaskAliasGroup") {
            return@assertMatchesWeb JsonArray(LedgerIds.getTaskAliasGroup(a[0]).map(::JsonPrimitive))
        }
        JsonPrimitive(
            when (fn) {
                "canonicalTaskId" -> LedgerIds.canonicalTaskId(a[0])
                "sanitizeIdSegment" -> LedgerIds.sanitizeIdSegment(a[0])
                "activityTxnId" -> LedgerIds.activityTxnId(a[0], a[1], a[2], a[3])
                "approveTxnId" -> LedgerIds.approveTxnId(a[0])
                "rejectTxnId" -> LedgerIds.rejectTxnId(a[0])
                "rewardHoldTxnId" -> LedgerIds.rewardHoldTxnId(a[0])
                "rewardCaptureTxnId" -> LedgerIds.rewardCaptureTxnId(a[0])
                "rewardVoidTxnId" -> LedgerIds.rewardVoidTxnId(a[0])
                "purchaseTxnId" -> LedgerIds.purchaseTxnId(a[0], a[1], a[2])
                "grantTxnId" -> LedgerIds.grantTxnId(a[0], a[1], a[2])
                "revokeTxnId" -> LedgerIds.revokeTxnId(a[0], a[1], a[2])
                "consumeTxnId" -> LedgerIds.consumeTxnId(a[0], a[1], a[2])
                "spendTxnId" -> LedgerIds.spendTxnId(a[0], a[1], a[2])
                "adjustTxnId" -> LedgerIds.adjustTxnId(a[0], a[1])
                "openWalletTxnId" -> LedgerIds.openWalletTxnId(a[0])
                "closeWalletTxnId" -> LedgerIds.closeWalletTxnId(a[0], a[1])
                "backfillTxnId" -> LedgerIds.backfillTxnId(a[0])
                "inventoryDocId" -> LedgerIds.inventoryDocId(a[0], a[1])
                "activityLockDocId" -> LedgerIds.activityLockDocId(a[0], a[1])
                "catalogDocId" -> LedgerIds.catalogDocId(a[0], a[1])
                "rewardRuleItemDocId" -> LedgerIds.rewardRuleItemDocId(a[0], a[1])
                "rewardRuleDocId" -> LedgerIds.rewardRuleDocId(a[0], a[1])
                else -> error("No Kotlin port of $fn")
            },
        )
    }

    @Test
    fun onceADayChoresMatchTheWeb() {
        val web = WebData.load("constants").jsonObject.getValue("onceADayChoreKeys").jsonArray
        assertEquals(web.map { it.jsonPrimitive.content }.toSet(), LedgerIds.onceADayChoreKeys)
    }
}

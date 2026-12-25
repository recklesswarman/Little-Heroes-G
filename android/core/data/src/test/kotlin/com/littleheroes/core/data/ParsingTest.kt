package com.littleheroes.core.data

import com.google.firebase.Timestamp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.Instant
import java.time.LocalTime

/** Document shapes come from shared/ledger/core.js and functions-ledger/src. */
@RunWith(RobolectricTestRunner::class)
class ParsingTest {
    private val chore = mapOf(
        "requestId" to "req_1", "kind" to "task_points", "heroId" to "hero_1", "taskId" to "tidy",
        "lockKey" to "tidy__2026-12-25", "title" to "Tidy the playroom", "amount" to 20L, "tokensAwarded" to 15L,
        "xpAwarded" to 10L, "sparksAwarded" to 0L, "earnTxnId" to "act_1", "cycleId" to "2026-12-25",
        "status" to "pending", "createdBy" to "uid_tab", "createdAt" to "2026-12-25T17:55:00.000Z",
        "occurredAt" to "2026-12-25T17:00:00.000Z", "hasPhotoProof" to true, "photoUrl" to "${PHOTOS}o/p.jpg",
        "aiConfidence" to 94L, "aiFeedback" to "Toys are on the shelf.", "badgeEarned" to "Tidy star",
    )

    @Test
    fun `chore request`() {
        assertEquals(
            ApprovalRequest(
                "req_1", RequestKind.Chore, "hero_1", "Tidy the playroom", 20, 15,
                Instant.parse("2026-12-25T17:55:00Z"), Instant.parse("2026-12-25T17:00:00Z"),
                PhotoProof("${PHOTOS}o/p.jpg", 94, "Toys are on the shelf.", "Tidy star"),
            ),
            Doc("req_1", chore).toRequest(),
        )
    }

    @Test
    fun `reward request`() {
        val request = Doc(
            "req_2",
            mapOf(
                "requestId" to "req_2", "kind" to "reward", "heroId" to "hero_2", "rewardId" to "park_trip",
                "title" to "Park", "amount" to 120L, "status" to "pending", "createdBy" to "u",
                "createdAt" to "2026-12-25T17:59:00.000Z",
            ),
        ).toRequest()!!
        assertEquals(RequestKind.Reward, request.kind)
        assertEquals(120, request.goldPoints)
        assertEquals(0, request.coinsAlreadyPaid)
        assertNull(request.photo)
        assertNull(request.doneAt)
    }

    @Test
    fun `odd requests get defaults or are skipped`() {
        val odd = Doc("r", chore + mapOf("amount" to "lots", "createdAt" to 7.5, "aiConfidence" to 0L, "title" to null)).toRequest()!!
        assertEquals(0, odd.goldPoints)
        assertEquals("tidy", odd.title)
        assertNull(odd.photo!!.confidence)
        assertEquals(Instant.EPOCH, Doc("r", chore - "createdAt").toRequest()!!.createdAt)
        assertNull(Doc("r", chore + ("photoUrl" to "")).toRequest()!!.photo)
        assertNull(Doc("r", chore + ("photoUrl" to "https://example.com/p.jpg")).toRequest()!!.photo)
        assertNull(Doc("r", chore - "heroId").toRequest())
        assertNull(Doc("r", chore + ("kind" to "something_new")).toRequest())
        assertNull(Doc("r", emptyMap()).toRequest())
    }

    @Test
    fun `wallet and kid`() {
        val wallet = Doc(
            "hero_1",
            mapOf(
                "heroId" to "hero_1", "version" to 4L,
                "balances" to mapOf("GOLD_POINTS" to 140L, "HABIT_TOKENS" to 85L, "HERO_XP" to 420.0),
                "held" to mapOf("GOLD_POINTS" to 50L),
            ),
        )
        assertEquals(Wallet("hero_1", 140, 50, 85, 420), wallet.toWallet())
        assertEquals(Wallet("hero_1", 0, 0, 0, 0), Doc("hero_1", mapOf("balances" to "?")).toWallet())
        assertEquals(
            Kid("hero_1", "Juniper", "$WEB_ORIGIN/assets/avatars/fox.svg"),
            Doc("hero_1", mapOf("name" to "Juniper", "avatar" to "assets/avatars/fox.svg")).toKid(),
        )
        assertEquals("$WEB_ORIGIN/a.svg", Doc("h", mapOf("avatar" to "/a.svg")).toKid().avatarUrl)
        assertEquals("https://example.com/a.png", Doc("h", mapOf("avatar" to "https://example.com/a.png")).toKid().avatarUrl)
        assertNull(Doc("h", mapOf("avatar" to "javascript:alert(1)")).toKid().avatarUrl)
        assertEquals(Kid("h", "Hero", null), Doc("h", mapOf("name" to 3.0f.isNaN())).toKid())
    }

    @Test
    fun `message past its end is hidden`() {
        val now = Instant.parse("2026-12-25T18:00:00Z")
        val fields = mapOf(
            "messageId" to "m1", "heroId" to "hero_1", "text" to "Great job", "forEveryone" to true, "sentBy" to "u",
            "sentAt" to "2026-12-25T17:45:00.000Z", "expireAt" to Timestamp(now.epochSecond + 60, 0),
            "reply" to "heart", "repliedAt" to "2026-12-25T17:50:00.000Z",
        )
        assertEquals(
            KidMessage("m1", "hero_1", "Great job", true, now.minusSeconds(900), "heart", now.minusSeconds(600)),
            Doc("m1", fields).toMessage(now),
        )
        assertNull(Doc("m1", fields).toMessage(now.plusSeconds(61)))
        assertNull(Doc("m1", fields - "sentAt").toMessage(now))
    }

    @Test
    fun `device`() {
        val seen = Instant.parse("2026-12-25T17:00:00Z")
        val fields = mapOf(
            "uid" to "uid_tab", "role" to "device", "deviceId" to "dev_2", "deviceLabel" to "Kid tablet",
            "joinedAt" to Timestamp(1, 0), "lastSeenAt" to Timestamp(seen.epochSecond, 0),
        )
        assertEquals(FamilyDevice("uid_tab", "dev_2", "Kid tablet", false, false, seen), Doc("uid_tab", fields).toDevice("me"))
        assertEquals(FamilyDevice("me", "", "Family device", false, true, null), Doc("me", emptyMap()).toDevice("me"))
    }

    @Test
    fun `bedtime falls back like the server`() {
        val nine = LocalTime.of(21, 0)
        val seven = LocalTime.of(7, 0)
        fun read(vararg fields: Pair<String, Any?>) = mapOf("bedtime" to mapOf(*fields)).toBedtime()
        assertEquals(Bedtime(true, nine, seven), (null as Fields?).toBedtime())
        assertEquals(Bedtime(false, LocalTime.of(20, 30), LocalTime.of(6, 45)), read("enabled" to false, "start" to "20:30", "end" to "06:45"))
        assertEquals(Bedtime(false, nine, seven), read("enabled" to false, "start" to "late", "end" to "06:45"))
        assertEquals(Bedtime(true, nine, seven), read("start" to "08:00", "end" to "08:00"))
    }

    @Test
    fun `shop shows only what is for sale for coins`() {
        fun item(vararg change: Pair<String, Any?>) = Doc(
            "digital_gear:cape",
            mapOf("itemId" to "cape", "kind" to "digital_gear", "title" to "Star cape", "costCoins" to 40L, "costSparks" to 5L, "active" to true) + change,
        ).toShopItem()
        assertEquals(ShopItem("cape", ShopItemKind.Gear, "Star cape", 40), item())
        assertEquals("cape", item("title" to null)!!.title)
        assertNull(item("active" to false))
        assertNull(item("costCoins" to 0L))
        assertNull(item("kind" to "reward"))
        assertNull(item("itemId" to null))
    }

    @Test
    fun `json survives the round trip`() {
        val json = """{"id":"k","n":60000,"half":0.5,"yes":true,"none":null,"list":["a",{"b":1}]}"""
        assertEquals(json, toJson(parseJsonObject(json)).toString())
        assertNull(parseJsonObject("not json"))
        assertNull(parseJsonObject("[1]"))
    }

    @Test
    fun `passkey origin is the hash of the signing certificate`() {
        assertEquals(
            "android:apk-key-hash:ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0",
            passkeyOriginOf("abc".toByteArray()),
        )
    }
}

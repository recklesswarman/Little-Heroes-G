import test from "node:test";
import assert from "node:assert/strict";
import { plan } from "../src/core/core.js";

function makeWallet(overrides = {}) {
  return {
    heroId: "hero_1",
    version: 1,
    lastTxnId: null,
    updatedAt: null,
    archived: false,
    balances: {
      GOLD_POINTS: 20,
      HABIT_TOKENS: 100,
      HERO_XP: 0
    },
    held: { GOLD_POINTS: 0 },
    heroLevel: 1,
    pets: {
      "1": { PET_SPARKS: 10, PET_XP: 20, level: 1 }
    },
    activityCounts: {},
    needsRedo: {},
    ...overrides
  };
}

test("planRecordActivity applies +5 tokens, +15 XP, +15 pet sparks (+30 pet XP) independent of maxBuffPercent and writes photo metadata on approval_requests", () => {
  const wallet = makeWallet();
  const res = plan("recordActivity", {
    wallet,
    rule: {
      tokens: 10,
      xp: 10,
      points: 10,
      sparks: 0,
      petXp: 0,
      maxBuffPercent: 0,
      approvalGated: true
    },
    activityType: "task",
    activityId: "make_bed",
    cycleId: "2026-12-18_c1",
    petId: "1",
    buffPercentTokens: 0,
    buffPercentXp: 0,
    day: "2026-12-18",
    title: "Make Your Bed",
    photoProof: {
      hasPhotoProof: true,
      photoUrl: "https://storage.googleapis.com/little-heroes/proofs/bed.jpg",
      aiConfidence: 94,
      aiFeedback: "Bed looks tidy and pillows are set.",
      badgeEarned: "Photo Master"
    },
    now: "2026-12-18T12:00:00.000Z",
    actor: { uid: "anon_tablet", deviceId: "dev_1", role: "device" }
  });

  assert.equal(res.ok, undefined);
  assert.equal(res.txnDoc.delta.HABIT_TOKENS, 15, "base 10 + 5 photo bonus tokens");
  assert.equal(res.txnDoc.delta.HERO_XP, 25, "base 10 + 15 photo bonus XP");
  assert.equal(res.txnDoc.delta.PET_SPARKS, 15, "+15 photo bonus pet sparks");
  assert.equal(res.txnDoc.delta.PET_XP, 30, "2x sparks = +30 pet XP");
  assert.equal(res.walletAfter.balances.HABIT_TOKENS, 115);
  assert.equal(res.walletAfter.balances.HERO_XP, 25);
  assert.equal(res.walletAfter.pets["1"].PET_SPARKS, 25);
  assert.equal(res.walletAfter.pets["1"].PET_XP, 50);

  const approvalWrite = res.extraWrites.find((w) => w.collection === "approval_requests");
  assert.ok(approvalWrite, "writes approval_requests document");
  assert.equal(approvalWrite.data.hasPhotoProof, true);
  assert.equal(approvalWrite.data.photoUrl, "https://storage.googleapis.com/little-heroes/proofs/bed.jpg");
  assert.equal(approvalWrite.data.aiConfidence, 94);
  assert.equal(approvalWrite.data.aiFeedback, "Bed looks tidy and pillows are set.");
  assert.equal(approvalWrite.data.badgeEarned, "Photo Master");
  assert.equal(approvalWrite.data.tokensAwarded, 15);
  assert.equal(approvalWrite.data.xpAwarded, 25);
  assert.equal(approvalWrite.data.sparksAwarded, 15);

  // Rejecting the task reverses the full base + photo bonus cleanly
  const rejectRes = plan("rejectTask", {
    wallet: res.walletAfter,
    request: approvalWrite.data,
    earnTxn: res.txnDoc,
    now: "2026-12-18T12:05:00.000Z",
    actor: { uid: "parent_1", deviceId: "dev_2", role: "parent" }
  });
  assert.equal(rejectRes.walletAfter.balances.HABIT_TOKENS, 100);
  assert.equal(rejectRes.walletAfter.balances.HERO_XP, 0);
  assert.equal(rejectRes.walletAfter.pets["1"].PET_SPARKS, 10);
  assert.equal(rejectRes.walletAfter.pets["1"].PET_XP, 20);
});

test("planRecordActivity validates photoUrl bounds and rejects unsafe schemes while keeping photo bonus", () => {
  const wallet = makeWallet();
  const oversizedUrl = `https://example.com/${"a".repeat(2100)}.jpg`;
  const resOversized = plan("recordActivity", {
    wallet,
    rule: { tokens: 10, xp: 10, points: 5, approvalGated: true },
    activityType: "task",
    activityId: "clean_room",
    cycleId: "2026-12-18_c2",
    petId: null,
    day: "2026-12-18",
    title: "Clean Room",
    photoProof: {
      hasPhotoProof: true,
      photoUrl: oversizedUrl,
      aiConfidence: 150,
      aiFeedback: "Looks great"
    },
    now: "2026-12-18T12:00:00.000Z",
    actor: { uid: "anon_tablet", role: "device" }
  });

  assert.equal(resOversized.txnDoc.delta.HABIT_TOKENS, 15);
  assert.equal(resOversized.txnDoc.delta.HERO_XP, 25);
  assert.equal(resOversized.txnDoc.delta.PET_SPARKS, 0, "no petId -> 0 sparks without error");
  const reqOversized = resOversized.extraWrites.find((w) => w.collection === "approval_requests");
  assert.equal(reqOversized.data.photoUrl, "", "oversized photoUrl (>=2048 chars) is stripped");
  assert.equal(reqOversized.data.aiConfidence, 100, "aiConfidence clamped to 100");

  const resUnsafe = plan("recordActivity", {
    wallet,
    rule: { tokens: 10, xp: 10, points: 5, approvalGated: true },
    activityType: "task",
    activityId: "clean_room",
    cycleId: "2026-12-18_c3",
    petId: "1",
    day: "2026-12-18",
    title: "Clean Room",
    photoProof: {
      hasPhotoProof: true,
      photoUrl: "javascript:alert(1)",
      aiConfidence: -10
    },
    now: "2026-12-18T12:00:00.000Z",
    actor: { uid: "anon_tablet", role: "device" }
  });
  const reqUnsafe = resUnsafe.extraWrites.find((w) => w.collection === "approval_requests");
  assert.equal(reqUnsafe.data.photoUrl, "", "unsafe javascript: scheme is stripped");
  assert.equal(reqUnsafe.data.aiConfidence, 0, "negative aiConfidence clamped to 0");
});

#!/usr/bin/env node
/**
 * scripts/ledger/rollback.mjs
 *
 * Phase 4: Safe rollback script that projects the latest authoritative ledger
 * state (wallets, heroes profiles, pending approval_requests, inventory) back
 * onto households/{code} and flips ledgerMode back to 'legacy' so ZERO post-cutover
 * earns, purchases, avatar edits, or pending approvals are lost.
 *
 * Usage:
 *   node scripts/ledger/rollback.mjs --code YOURCODE
 */

import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { heroLevelFromCum, petLevelFromCum } from '../../shared/ledger/curves.js';
import { stampHero } from './restore_from_snapshot.mjs';

const requireFromLedger = createRequire(new URL('../../functions-ledger/package.json', import.meta.url));
const { Timestamp } = requireFromLedger('firebase-admin/firestore');

function nonNeg(v) {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Pure: one hero in the legacy shape, from its wallet, profile and inventory docs.
 * Legacy keeps XP as "into the current level", pets in per-hero maps, and owned
 * pets, themes, habitat slots and treats on the hero itself.
 */
export function legacyHeroFromLedger(heroId, wallet, profile, heroInv, base = {}) {
  const w = wallet || {};
  const p = profile || {};
  const balances = w.balances || {};
  const hero = heroLevelFromCum(nonNeg(balances.HERO_XP));

  const petSparkMap = { ...(base.petSparkMap || {}) };
  const petLevelMap = { ...(base.petLevelMap || {}) };
  const petXpMap = { ...(base.petXpMap || {}) };
  for (const [pid, pet] of Object.entries(w.pets || {})) {
    const cum = nonNeg(pet?.PET_XP);
    const lv = petLevelFromCum(cum);
    petSparkMap[pid] = nonNeg(pet?.PET_SPARKS);
    petLevelMap[pid] = lv.level;
    petXpMap[pid] = lv.xpIntoLevel;
  }

  const unlockedPetIds = new Set();
  const unlockedThemes = new Set(Array.isArray(base.unlockedThemes) ? base.unlockedThemes : []);
  // Legacy keeps treat stock as a plain count per treat id (see buyTreatPack).
  const consumables = base.consumables && typeof base.consumables === 'object' && !Array.isArray(base.consumables)
    ? { ...base.consumables }
    : {};
  let extraSlots = 0;
  let sawSlotDoc = false;
  for (const item of heroInv) {
    const qty = nonNeg(item.qty ?? item.quantity);
    if (item.kind === 'pet' && qty > 0) unlockedPetIds.add(String(item.itemId));
    else if (item.kind === 'theme' && qty > 0) unlockedThemes.add(item.itemId);
    else if (item.kind === 'habitat_slot') { sawSlotDoc = true; extraSlots += qty; }
    else if (item.kind === 'treat') {
      const servings = nonNeg(item.servingsRemaining ?? qty);
      if (servings > 0) consumables[item.itemId] = servings;
      else delete consumables[item.itemId];
    }
  }

  const activePetId = p.activePetId ?? base.activePetId ?? null;
  const activeSparks = activePetId != null ? nonNeg(petSparkMap[String(activePetId)]) : nonNeg(base.sparks);

  const merged = {
    ...base,
    ...p,
    id: heroId,
    name: p.name || base.name || heroId,
    points: nonNeg(balances.GOLD_POINTS),
    coins: nonNeg(balances.HABIT_TOKENS),
    level: hero.level,
    xp: hero.xpIntoLevel,
    xpNext: hero.xpNext,
    sparks: activeSparks,
    evolutionSparks: activeSparks,
    petSparkMap,
    petLevelMap,
    petXpMap,
    unlockedPetIds: unlockedPetIds.size > 0 ? Array.from(unlockedPetIds) : (p.unlockedPetIds || base.unlockedPetIds || []),
    unlockedThemes: Array.from(unlockedThemes),
    consumables,
    habitatSlots: sawSlotDoc ? 1 + extraSlots : (base.habitatSlots ?? p.habitatSlots ?? 1)
  };
  if (activePetId != null) merged.activePetId = activePetId;
  return merged;
}

/** Pure: one pending approval_requests doc in the legacy pendingApprovals shape. */
export function legacyApprovalFromLedger(id, r, earnTxn) {
  if (r.kind === 'reward' || r.type === 'reward_redemption') {
    return {
      id,
      kidId: r.heroId,
      type: 'reward',
      rewardId: r.rewardId || id,
      title: r.title || 'Reward',
      costPoints: nonNeg(r.amount ?? r.costPoints),
      status: 'pending'
    };
  }
  const award = earnTxn?.metadata?.legacyAward || null;
  const delta = earnTxn?.delta || {};
  const pick = (key) => nonNeg(award ? award[key] : delta[key]);
  return {
    id,
    kidId: r.heroId,
    type: 'task_point_approval',
    taskId: r.taskId || r.lockKey || id,
    taskTitle: r.title || r.taskId || id,
    pendingPoints: nonNeg(r.amount ?? r.pendingPoints),
    tokensAwarded: pick('HABIT_TOKENS'),
    xpAwarded: pick('HERO_XP'),
    sparksAwarded: pick('PET_SPARKS'),
    petTrainingXpAwarded: pick('PET_XP'),
    status: 'pending'
  };
}

export async function rollbackHousehold(db, rawCode, { nowMs = Date.now() } = {}) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{4,32}$/.test(code)) {
    throw new Error(`Invalid household code: ${rawCode}`);
  }

  const hRef = db.collection('households').doc(code);
  const hSnap = await hRef.get();
  if (!hSnap.exists) {
    throw new Error(`Household ${code} not found`);
  }
  const existingData = hSnap.data() || {};

  const [walletsSnap, heroesSnap, approvalsSnap, inventorySnap, preSnap] = await Promise.all([
    hRef.collection('wallets').get(),
    hRef.collection('heroes').get(),
    hRef.collection('approval_requests').where('status', '==', 'pending').get(),
    hRef.collection('inventory').get(),
    hRef.collection('private').doc('preCutoverSnapshot').get()
  ]);

  const walletsById = new Map(walletsSnap.docs.map((d) => [d.id, d.data() || {}]));
  const profilesById = new Map(heroesSnap.docs.map((d) => [d.id, d.data() || {}]));
  const inventoryDocs = inventorySnap.docs.map((d) => ({ docId: d.id, ...(d.data() || {}) }));

  // Legacy heroes as they were on this doc, so fields the ledger doesn't hold survive.
  const legacyById = new Map();
  for (const h of Array.isArray(existingData.heroes) ? existingData.heroes : []) {
    if (h && h.id) legacyById.set(String(h.id), h);
  }
  for (const [id, h] of Object.entries(existingData.heroesMap || {})) {
    if (h && !legacyById.has(String(id))) legacyById.set(String(id), { id, ...h });
  }

  const heroIds = Array.from(new Set([...walletsById.keys(), ...profilesById.keys()]));
  const heroes = [];
  const heroesMap = {};
  const mergedFurnitureOwners = {};
  const mergedUnlockedFurniture = new Set();

  for (const heroId of heroIds) {
    const heroInv = inventoryDocs.filter((i) => (i.ownerId || i.heroId) === heroId);
    for (const item of heroInv) {
      if (item.kind === 'hq_furniture' && nonNeg(item.qty ?? item.quantity) > 0) {
        mergedUnlockedFurniture.add(item.itemId);
        mergedFurnitureOwners[item.itemId] = heroId;
      }
    }
    const merged = stampHero(
      legacyHeroFromLedger(heroId, walletsById.get(heroId), profilesById.get(heroId), heroInv, legacyById.get(heroId)),
      nowMs
    );
    heroes.push(merged);
    heroesMap[heroId] = merged;
  }

  const approvals = approvalsSnap.docs.map((d) => ({ id: d.id, r: d.data() || {} }));
  const earnRefs = approvals
    .filter(({ r }) => r.kind === 'task_points' && r.earnTxnId)
    .map(({ r }) => hRef.collection('ledger_transactions').doc(String(r.earnTxnId)));
  const earnTxns = new Map();
  if (earnRefs.length > 0) {
    for (const snap of await db.getAll(...earnRefs)) {
      if (snap.exists) earnTxns.set(snap.id, snap.data());
    }
  }
  const pendingApprovals = approvals.map(({ id, r }) => legacyApprovalFromLedger(id, r, earnTxns.get(String(r.earnTxnId || ''))));

  const existingHQ = existingData.heroHQ && typeof existingData.heroHQ === 'object' ? existingData.heroHQ : {};
  const updatedHQ = {
    ...existingHQ,
    unlockedFurnitureIds: Array.from(new Set([...(existingHQ.unlockedFurnitureIds || []), ...mergedUnlockedFurniture])),
    furnitureOwners: { ...(existingHQ.furnitureOwners || {}), ...mergedFurnitureOwners }
  };

  const selectedId = existingData.selectedHero?.id;
  const selectedHero = (selectedId && heroesMap[selectedId]) || heroes[0] || null;
  const nowIso = new Date(nowMs).toISOString();
  const patch = {
    ledgerMode: 'legacy',
    heroes,
    heroesMap,
    selectedHero,
    pendingApprovals,
    heroHQ: updatedHQ,
    updatedAt: nowIso
  };

  // The ledger keeps the PIN hashed; legacy tablets compare the plain PIN, which
  // only the pre-cutover snapshot still has.
  const snapData = preSnap.exists ? (preSnap.data()?.data || {}) : {};
  const legacyPin = snapData.parentSettings?.pin ?? snapData.stateSnapshot?.parentSettings?.pin ?? null;
  let pinRestored = false;
  if (legacyPin != null && existingData.parentSettings?.pin == null) {
    patch['parentSettings.pin'] = legacyPin;
    patch['parentSettings.fieldStamps.pin'] = nowMs;
    pinRestored = true;
  }

  // Tablets read stateSnapshot too; keep it in step so it doesn't bring back old balances.
  if (existingData.stateSnapshot && typeof existingData.stateSnapshot === 'object') {
    patch['stateSnapshot.heroes'] = heroes;
    patch['stateSnapshot.heroesMap'] = heroesMap;
    patch['stateSnapshot.selectedHero'] = selectedHero;
    patch['stateSnapshot.pendingApprovals'] = pendingApprovals;
    patch['stateSnapshot.heroHQ'] = updatedHQ;
    if (pinRestored) patch['stateSnapshot.parentSettings.pin'] = legacyPin;
  }

  await hRef.update(patch);

  return {
    code,
    rolledBack: true,
    newLedgerMode: 'legacy',
    heroCount: heroes.length,
    pendingApprovalsCount: pendingApprovals.length,
    pinRestored,
    at: Timestamp.fromMillis(nowMs).toDate().toISOString()
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = process.argv.slice(2);
  const codeIdx = args.indexOf('--code');
  const code = codeIdx >= 0 ? args[codeIdx + 1] : process.env.HOUSEHOLD_CODE;

  if (!code) {
    console.error('Usage: node scripts/ledger/rollback.mjs --code <HOUSEHOLD_CODE>');
    process.exit(1);
  }

  const { initializeApp, getApps } = requireFromLedger('firebase-admin/app');
  const { getFirestore } = requireFromLedger('firebase-admin/firestore');
  const app = getApps().length > 0 ? getApps()[0] : initializeApp();
  const db = getFirestore(app);

  const result = await rollbackHousehold(db, code);
  console.log(JSON.stringify(result, null, 2));
}

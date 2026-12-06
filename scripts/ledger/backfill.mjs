#!/usr/bin/env node
/**
 * scripts/ledger/backfill.mjs
 *
 * Phase 4: Idempotent backfill & cutover script migrating a legacy household
 * document into the authoritative double-entry Firestore ledger.
 *
 * Modes:
 *   --dry-run   Inspect household state, balances, furnitureOwners & joined devices (no writes)
 *   --archive-previous  Move an earlier attempt's wallets, transactions, profiles and
 *               snapshot to ledger_archive/{stamp} (legacy households only; copy, then delete)
 *   --freeze    Set ledgerMode='migrating' and snapshot pre-cutover state to private/preCutoverSnapshot
 *   --cutover   Idempotently create wallets, BACKFILL txns, heroes, inventory, approvals, holds,
 *               scrypt-hashed private/parentAuth (deleting plain-text PIN), public/walletSummary,
 *               and flip ledgerMode='authoritative'
 *
 * Usage:
 *   node scripts/ledger/backfill.mjs --code YOURCODE --dry-run
 *   node scripts/ledger/backfill.mjs --code YOURCODE --freeze
 *   node scripts/ledger/backfill.mjs --code YOURCODE --cutover
 */

import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import {
  backfillTxnId,
  rewardHoldTxnId,
  inventoryDocId,
  activityLockDocId,
  canonicalTaskId,
  sanitizeIdSegment
} from '../../shared/ledger/ids.js';
import { heroLevelFromCum, heroCumFrom, petCumFrom } from '../../shared/ledger/curves.js';
import { plan } from '../../shared/ledger/core.js';
import { TRANSACTION_TYPES } from '../../shared/ledger/currencies.js';

import { householdWithLists } from './householdLists.mjs';
const requireFromLedger = createRequire(new URL('../../functions-ledger/package.json', import.meta.url));
const { FieldValue, Timestamp } = requireFromLedger('firebase-admin/firestore');

const LEDGER_HERO_FIELDS = new Set([
  'points', 'coins', 'tokens', 'xp', 'level', 'xpNext', 'sparks', 'evolutionSparks',
  'petSparkMap', 'petXpMap', 'petLevelMap', 'inventory', 'consumables',
  'unlockedPetIds', 'habitatSlots', 'unlockedThemes', 'fieldStamps'
]);

function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pin, salt, 64).toString('hex');
  return { hash, salt };
}

function nonNegInt(v) {
  const n = Math.trunc(Number(v) || 0);
  return n < 0 ? 0 : n;
}

function extractHeroes(data) {
  const byId = new Map();
  if (Array.isArray(data.heroes)) {
    for (const h of data.heroes) {
      if (h && h.id) byId.set(String(h.id), { ...h });
    }
  }
  if (data.heroesMap && typeof data.heroesMap === 'object') {
    for (const [id, h] of Object.entries(data.heroesMap)) {
      if (h && typeof h === 'object') {
        byId.set(String(id), { ...(byId.get(String(id)) || {}), ...h, id: String(h.id || id) });
      }
    }
  }
  return Array.from(byId.values());
}

function objOrEmpty(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

// Legacy pet maps live on the hero, or at the top level either keyed by hero
// ({ heroId: { petId: n } }) or flat ({ petId: n }, the old shared fallback).
function legacyPetValue(h, data, mapName, pid) {
  const own = objOrEmpty(h[mapName]);
  if (own[pid] !== undefined) return own[pid];
  const top = objOrEmpty(data[mapName] ?? data.stateSnapshot?.[mapName]);
  const byHero = objOrEmpty(top[h.id]);
  if (byHero[pid] !== undefined) return byHero[pid];
  if (top[`${h.id}_${pid}`] !== undefined) return top[`${h.id}_${pid}`];
  if (top[pid] !== undefined && typeof top[pid] !== 'object') return top[pid];
  return undefined;
}

/**
 * A pet's sparks in the order the app reads them (store.getPetSparks): the kid's own
 * map, then the household map keyed `${heroId}_${petId}` (or by hero), then the kid's
 * `sparks` for the active pet, and only then an old flat household entry.
 */
function legacyPetSparks(h, data, pid, activePetId) {
  const own = objOrEmpty(h.petSparkMap);
  if (own[pid] !== undefined) return own[pid];
  const top = objOrEmpty(data.petSparkMap ?? data.stateSnapshot?.petSparkMap);
  if (top[`${h.id}_${pid}`] !== undefined) return top[`${h.id}_${pid}`];
  const byHero = objOrEmpty(top[h.id]);
  if (byHero[pid] !== undefined) return byHero[pid];
  if (pid === activePetId && (h.sparks ?? h.evolutionSparks) !== undefined) return h.sparks ?? h.evolutionSparks;
  if (top[pid] !== undefined && typeof top[pid] !== 'object') return top[pid];
  return undefined;
}

/**
 * Pure: the opening pet balances for one legacy hero, matching how the legacy
 * store reads them (store.getPetSparks / pet level + xp-into-level maps).
 * Returns { [petId]: { PET_XP (cumulative), PET_SPARKS, level, xpIntoLevel } }.
 */
export function legacyHeroPets(h, data) {
  // Only the pets the kid has: unlocked, active, or holding sparks. The level and XP
  // maps carry an entry for every pet in the game, so they don't mean ownership.
  const ids = new Set();
  for (const pid of Array.isArray(h.unlockedPetIds) ? h.unlockedPetIds : []) ids.add(String(pid));
  const activePetId = h.activePetId != null ? String(h.activePetId) : null;
  if (activePetId) ids.add(activePetId);
  const topSparks = objOrEmpty(data.petSparkMap ?? data.stateSnapshot?.petSparkMap);
  for (const [k, v] of Object.entries(objOrEmpty(h.petSparkMap))) if (nonNegInt(v) > 0) ids.add(String(k));
  for (const [k, v] of Object.entries(objOrEmpty(topSparks[h.id]))) if (nonNegInt(v) > 0) ids.add(String(k));
  const prefix = `${h.id}_`;
  for (const [k, v] of Object.entries(topSparks)) {
    if (k.startsWith(prefix) && nonNegInt(v) > 0) ids.add(k.slice(prefix.length));
  }

  const pets = {};
  for (const pid of ids) {
    const level = Math.max(1, nonNegInt(legacyPetValue(h, data, 'petLevelMap', pid) ?? 1));
    const xpIntoLevel = nonNegInt(legacyPetValue(h, data, 'petXpMap', pid) ?? 0);
    const sparks = legacyPetSparks(h, data, pid, activePetId);
    pets[pid] = {
      PET_XP: petCumFrom(level, xpIntoLevel),
      PET_SPARKS: nonNegInt(sparks ?? 0),
      level,
      xpIntoLevel
    };
  }
  return pets;
}

const BADGE_NAME = /badge|trophy/i;

/**
 * Pure: legacy hero-owned items as ledger inventory docs { itemId, kind, qty, servingsRemaining? }.
 */
export function legacyHeroInventory(h, furnitureOwners) {
  const items = new Map();
  const add = (itemId, kind, extra = {}) => {
    const id = String(itemId || '').trim();
    if (!id) return;
    const prev = items.get(`${kind}:${id}`);
    items.set(`${kind}:${id}`, { itemId: id, kind, qty: (prev?.qty || 0) + 1, ...extra });
  };
  for (const pid of Array.isArray(h.unlockedPetIds) ? h.unlockedPetIds : []) add(pid, 'pet');
  for (const t of Array.isArray(h.unlockedThemes) ? h.unlockedThemes : []) add(t, 'theme');
  for (const it of Array.isArray(h.inventory) ? h.inventory : []) {
    const id = typeof it === 'string' ? it : (it?.id || it?.name);
    add(id, BADGE_NAME.test(String(id)) ? 'badge' : 'legacy_item');
  }
  // Legacy treats: consumables[treatId] is a count (buyTreatPack), an object with
  // servingsRemaining, or an array of { id, servingsRemaining|quantity }.
  const consumableEntries = Array.isArray(h.consumables)
    ? h.consumables.filter((c) => c && c.id).map((c) => [c.id, c])
    : Object.entries(objOrEmpty(h.consumables));
  for (const [id, c] of consumableEntries) {
    const servings = nonNegInt(typeof c === 'object' && c !== null ? (c.servingsRemaining ?? c.quantity ?? 0) : c);
    if (servings > 0) add(id, 'treat', { servingsRemaining: servings });
  }
  for (const [itemId, owner] of Object.entries(objOrEmpty(furnitureOwners))) {
    if (String(owner) === String(h.id)) add(itemId, 'hq_furniture');
  }
  const extraSlots = Math.max(0, nonNegInt(h.habitatSlots ?? 1) - 1);
  if (extraSlots > 0) items.set('habitat_slot:habitat_slot', { itemId: 'habitat_slot', kind: 'habitat_slot', qty: extraSlots });
  // One-time kinds hold a single copy.
  for (const v of items.values()) if (v.kind !== 'treat' && v.kind !== 'habitat_slot') v.qty = 1;
  return [...items.values()];
}

function isRewardRequest(req) {
  return req.type === 'reward' || req.type === 'reward_redemption' || req.kind === 'reward' || Boolean(req.rewardId);
}

/** What an earlier cutover leaves behind, moved aside by --archive-previous. */
export const PREVIOUS_ATTEMPT_COLLECTIONS = Object.freeze([
  'wallets', 'ledger_transactions', 'holds', 'approval_requests', 'inventory',
  'activity_locks', 'daily_claims', 'heroes'
]);

/** The household day of a moment, the way the server and the app work it out. */
export function householdDay(ms, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

/**
 * Pure: the daily_claims docs for habits and chores the app already paid today, so the
 * ledger's once-per-day rule counts them and they don't pay again on cutover day.
 * A rejected log (Needs Redo) gets no claim, so the kid can still redo it.
 */
export function todaysClaimsFromLogs(logs, heroIds, nowMs, timeZone) {
  const today = householdDay(nowMs, timeZone);
  const known = new Set(heroIds.map(String));
  const claims = new Map();
  for (const log of Array.isArray(logs) ? logs : []) {
    if (!log || !log.taskId || !known.has(String(log.heroId))) continue;
    if (String(log.status || '') === 'rejected') continue;
    const at = log.completedAt || log.timestamp;
    const ms = typeof at === 'number' ? at : Date.parse(at);
    if (!Number.isFinite(ms) || householdDay(ms, timeZone) !== today) continue;
    const heroId = sanitizeIdSegment(String(log.heroId), 'heroId');
    const lockKey = canonicalTaskId(String(log.taskId));
    const docId = activityLockDocId(heroId, `${lockKey}__${today}`);
    if (claims.has(docId)) continue;
    claims.set(docId, {
      docId,
      data: { heroId, lockKey, day: today, cycleId: today, txnId: `backfill_v1_legacy_${sanitizeIdSegment(String(log.id || lockKey), 'logId')}`, source: 'backfill' }
    });
  }
  return [...claims.values()];
}

async function previousAttemptCounts(hRef) {
  const counts = {};
  for (const name of PREVIOUS_ATTEMPT_COLLECTIONS) {
    const agg = await hRef.collection(name).count().get();
    const n = agg.data().count;
    if (n > 0) counts[name] = n;
  }
  const snap = await hRef.collection('private').doc('preCutoverSnapshot').get();
  const summary = await hRef.collection('public').doc('walletSummary').get();
  return {
    found: Object.keys(counts).length > 0 || snap.exists || summary.exists,
    counts,
    preCutoverSnapshot: snap.exists,
    walletSummary: summary.exists
  };
}

/**
 * Moves an earlier attempt's ledger data out of the way (legacy households only):
 * every doc is copied to ledger_archive/{stamp}/{collection}/{id} and the old snapshot
 * to private/archivedPreCutover_{stamp}, then the originals are deleted. Catalog,
 * reward rules and settings stay, since seed_ledger.mjs keeps them up to date.
 */
export async function archivePreviousAttempt(db, hRef, data, nowMs) {
  if ((data.ledgerMode || 'legacy') !== 'legacy') {
    throw new Error(`Household is ${data.ledgerMode}; only a legacy household's old ledger data can be archived`);
  }
  const stamp = new Date(nowMs).toISOString().replace(/[:.]/g, '-');
  const archiveRef = hRef.collection('ledger_archive').doc(stamp);
  const counts = {};
  const copies = [];
  const deletes = [];
  for (const name of PREVIOUS_ATTEMPT_COLLECTIONS) {
    const qs = await hRef.collection(name).get();
    if (qs.empty) continue;
    counts[name] = qs.size;
    for (const d of qs.docs) {
      copies.push((b) => b.set(archiveRef.collection(name).doc(d.id), d.data()));
      deletes.push((b) => b.delete(d.ref));
    }
  }
  const singles = [
    { from: hRef.collection('private').doc('preCutoverSnapshot'), to: hRef.collection('private').doc(`archivedPreCutover_${stamp}`), label: 'preCutoverSnapshot' },
    { from: hRef.collection('public').doc('walletSummary'), to: archiveRef.collection('public').doc('walletSummary'), label: 'walletSummary' }
  ];
  for (const one of singles) {
    const snap = await one.from.get();
    if (!snap.exists) continue;
    counts[one.label] = 1;
    copies.push((b) => b.set(one.to, snap.data()));
    deletes.push((b) => b.delete(one.from));
  }
  if (copies.length === 0) return { archived: false, counts };
  await archiveRef.set({ archivedAt: new Date(nowMs).toISOString(), counts });
  // Every copy lands before anything is deleted.
  await commitInBatches(db, copies);
  await commitInBatches(db, deletes);
  return { archived: true, archiveId: stamp, counts };
}

async function commitInBatches(db, ops) {
  for (let i = 0; i < ops.length; i += 400) {
    const batch = db.batch();
    ops.slice(i, i + 400).forEach((op) => op(batch));
    await batch.commit();
  }
}

export const FREEZE_SETTLE_MS = 60 * 1000;

/**
 * Core backfill/cutover function (reused by both CLI and emulator rehearsal tests).
 */
export async function backfillHousehold(db, rawCode, { mode = 'dry-run', nowMs = Date.now(), skipFreezeWait = false } = {}) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{4,32}$/.test(code)) {
    throw new Error(`Invalid household code: ${rawCode}`);
  }
  if (!['dry-run', 'archive-previous', 'freeze', 'cutover'].includes(mode)) {
    throw new Error(`Invalid mode: ${mode}. Expected dry-run | archive-previous | freeze | cutover`);
  }

  const hRef = db.collection('households').doc(code);
  const hSnap = await hRef.get();
  if (!hSnap.exists) {
    throw new Error(`Household ${code} not found`);
  }
  const rawData = hSnap.data() || {};
  const { data } = await householdWithLists(hRef, rawData);
  const heroes = extractHeroes(data);
  const membersSnap = await hRef.collection('members').get();
  const members = membersSnap.docs.map((d) => ({ uid: d.id, ...d.data() }));
  const pendingApprovals = Array.isArray(data.pendingApprovals) ? data.pendingApprovals.filter((r) => r && r.status === 'pending') : [];
  const heroHQ = data.heroHQ && typeof data.heroHQ === 'object' ? data.heroHQ : {};
  const furnitureOwners = heroHQ.furnitureOwners && typeof heroHQ.furnitureOwners === 'object' ? heroHQ.furnitureOwners : {};

  const report = {
    code,
    mode,
    currentLedgerMode: data.ledgerMode || 'legacy',
    heroCount: heroes.length,
    heroes: heroes.map((h) => ({
      id: h.id,
      name: h.name || h.id,
      coins: nonNegInt(h.coins),
      points: nonNegInt(h.points),
      xp: nonNegInt(h.xp),
      level: Math.max(1, nonNegInt(h.level ?? 1)),
      sparks: nonNegInt(h.sparks),
      pets: Object.keys(legacyHeroPets(h, data)).length
    })),
    pendingApprovalsCount: pendingApprovals.length,
    furnitureOwnersCount: Object.keys(furnitureOwners).length,
    joinedMembersCount: members.length,
    joinedMembers: members.map((m) => ({ uid: m.uid, deviceLabel: m.deviceLabel || 'Hero Device', role: m.role || 'device' })),
    hasPlainTextPin: Boolean(data.parentSettings?.pin || data.stateSnapshot?.parentSettings?.pin),
    previousAttempt: (data.ledgerMode || 'legacy') === 'legacy' ? await previousAttemptCounts(hRef) : null
  };

  if (mode === 'dry-run') {
    return report;
  }

  if (mode === 'archive-previous') {
    return { ...report, ...(await archivePreviousAttempt(db, hRef, data, nowMs)) };
  }

  const nowTs = Timestamp.fromMillis(nowMs);
  const nowIso = nowTs.toDate().toISOString();
  const snapRef = hRef.collection('private').doc('preCutoverSnapshot');

  if (mode === 'freeze') {
    if ((data.ledgerMode || 'legacy') !== 'legacy') {
      throw new Error(`Household ${code} is already ${data.ledgerMode}; freeze only runs on a legacy household`);
    }
    if (report.previousAttempt?.found) {
      throw new Error(`${code} still has ledger data from an earlier attempt (${JSON.stringify(report.previousAttempt.counts)}${report.previousAttempt.preCutoverSnapshot ? ', preCutoverSnapshot' : ''}). Run --archive-previous first so the cutover starts clean.`);
    }
    const existingSnap = await snapRef.get();
    if (existingSnap.exists) {
      throw new Error(`private/preCutoverSnapshot already exists for ${code}; it is the only good copy, so it is never overwritten. Restore or move it first.`);
    }
    await snapRef.set({
      capturedAt: nowTs,
      ledgerModeBefore: data.ledgerMode || 'legacy',
      // The document exactly as stored (lists in subcollections stay there).
      data: rawData
    });
    await hRef.update({ ledgerMode: 'migrating', frozenAt: nowTs });
    return { ...report, frozen: true, newLedgerMode: 'migrating' };
  }

  // mode === 'cutover'
  // 1. Only after a freeze, and after tablets have had time to see 'migrating'
  // (a write already in flight from a legacy tablet lands before we read).
  if (data.ledgerMode === 'authoritative') {
    return { ...report, cutover: true, alreadyCutover: true, newLedgerMode: 'authoritative', warnings: [] };
  }
  if (data.ledgerMode !== 'migrating') {
    throw new Error(`Household ${code} is ${data.ledgerMode || 'legacy'}; run --freeze first`);
  }
  if (!(await snapRef.get()).exists) {
    throw new Error(`No private/preCutoverSnapshot for ${code}; run --freeze first`);
  }
  const frozenAtMs = data.frozenAt?.toMillis ? data.frozenAt.toMillis() : 0;
  if (!skipFreezeWait && (!frozenAtMs || nowMs - frozenAtMs < FREEZE_SETTLE_MS)) {
    throw new Error(`Wait at least ${FREEZE_SETTLE_MS / 1000}s after --freeze before --cutover`);
  }
  const warnings = [];

  const summaryHeroes = {};

  // 2. Backfill each hero's wallet, BACKFILL txn, profile doc (heroes/{heroId}), and inventory
  for (const h of heroes) {
    const heroId = sanitizeIdSegment(h.id, 'heroId');
    const coins = nonNegInt(h.coins);
    const points = nonNegInt(h.points);
    const xpIntoLevel = nonNegInt(h.xp);
    const startLevel = Math.max(1, nonNegInt(h.level ?? 1));
    const pets = legacyHeroPets(h, data);
    const startingPets = Object.fromEntries(
      Object.entries(pets).map(([pid, p]) => [pid, { PET_XP: p.PET_XP, PET_SPARKS: p.PET_SPARKS }])
    );

    const txnId = backfillTxnId(heroId);
    const walletRef = hRef.collection('wallets').doc(heroId);
    const txnRef = hRef.collection('ledger_transactions').doc(txnId);

    const existingWallet = await walletRef.get();
    let walletNow = existingWallet.exists ? existingWallet.data() : null;
    if (!existingWallet.exists) {
      const planned = plan('openWallet', {
        heroId,
        starting: { points, coins, level: startLevel, xp: xpIntoLevel, pets: startingPets },
        txnId,
        now: nowIso,
        actor: { uid: 'backfill', deviceId: 'backfill', role: 'system' }
      });
      if (planned.error) {
        throw new Error(`Backfill openWallet plan failed for ${heroId}: ${planned.error}`);
      }
      const batch = db.batch();
      batch.set(walletRef, planned.walletAfter);
      batch.set(txnRef, { ...planned.txnDoc, type: TRANSACTION_TYPES.BACKFILL });
      await batch.commit();
      walletNow = planned.walletAfter;
    }

    // Inventory in the server's shape: { ownerId, itemId, kind, qty } at inventoryDocId(heroId, itemId)
    const ownedFurniture = new Set();
    for (const item of legacyHeroInventory(h, furnitureOwners)) {
      if (item.kind === 'hq_furniture') ownedFurniture.add(item.itemId);
      await hRef.collection('inventory').doc(inventoryDocId(heroId, item.itemId)).set({
        ownerId: heroId,
        itemId: item.itemId,
        kind: item.kind,
        qty: item.qty,
        ...(item.servingsRemaining !== undefined ? { servingsRemaining: item.servingsRemaining } : {}),
        acquiredVia: 'backfill',
        lastTxnId: txnId,
        updatedAt: nowIso
      }, { merge: true });
    }

    // Build non-currency hero profile doc at households/{code}/heroes/{heroId}
    const profileDoc = { id: heroId };
    for (const [k, v] of Object.entries(h)) {
      if (!LEDGER_HERO_FIELDS.has(k) && v !== undefined) {
        profileDoc[k] = v;
      }
    }
    // Filter HQ placedFurniture to items this kid actually owns (or starter free items)
    const rawEquipped = heroHQ.equippedFurniture && typeof heroHQ.equippedFurniture === 'object' ? heroHQ.equippedFurniture : {};
    const filteredPlaced = {};
    for (const [slot, itemId] of Object.entries(rawEquipped)) {
      if (itemId && ownedFurniture.has(itemId)) {
        filteredPlaced[slot] = itemId;
      }
    }
    profileDoc.hq = {
      activeTheme: heroHQ.themeId || 'dino_treehouse',
      isNightMode: Boolean(heroHQ.isNightMode),
      placedFurniture: filteredPlaced
    };
    profileDoc.updatedAt = nowTs;
    await hRef.collection('heroes').doc(heroId).set(profileDoc, { merge: true });

    const cum = Number(walletNow?.balances?.HERO_XP) || 0;
    const lvl = heroLevelFromCum(cum);
    const petSparks = {};
    const petXp = {};
    let totalSparks = 0;
    for (const [pid, p] of Object.entries(walletNow?.pets || {})) {
      petSparks[pid] = p.PET_SPARKS || 0;
      petXp[pid] = p.PET_XP || 0;
      totalSparks += p.PET_SPARKS || 0;
    }
    summaryHeroes[heroId] = {
      points: Number(walletNow?.balances?.GOLD_POINTS) || 0,
      heldPoints: Number(walletNow?.held?.GOLD_POINTS) || 0,
      coins: Number(walletNow?.balances?.HABIT_TOKENS) || 0,
      xp: lvl.xpIntoLevel,
      level: lvl.level,
      sparks: totalSparks,
      petSparks,
      petXp,
      version: Number(walletNow?.version) || 1,
      updatedAt: nowTs
    };

    // Check: the wallet matches the legacy hero (catches a lost level or pet).
    if (walletNow && !existingWallet.exists) {
      const expectedCum = heroCumFrom(startLevel, xpIntoLevel);
      if (cum !== expectedCum || Math.max(1, walletNow.heroLevel) !== heroLevelFromCum(expectedCum).level) {
        warnings.push(`${heroId}: hero XP/level differs from legacy`);
      }
      if (Object.keys(walletNow.pets || {}).length !== Object.keys(pets).length) {
        warnings.push(`${heroId}: pet count differs from legacy`);
      }
    }
  }

  // 3. Backfill pending approval requests in the server's schema
  // (approval_requests kind 'task_points' | 'reward', holds via requestReward).
  const actor = { uid: 'backfill', deviceId: 'backfill', role: 'system' };
  for (const req of pendingApprovals) {
    const reqId = sanitizeIdSegment(req.id || req.requestId || `appr_${nowMs}`, 'reqId');
    const heroId = sanitizeIdSegment(req.kidId || req.heroId || heroes[0]?.id || 'hero_1', 'heroId');
    const reqRef = hRef.collection('approval_requests').doc(reqId);
    if ((await reqRef.get()).exists) continue;
    const wRef = hRef.collection('wallets').doc(heroId);
    const wSnap = await wRef.get();
    if (!wSnap.exists) {
      warnings.push(`approval ${reqId}: no wallet for ${heroId}, not migrated`);
      continue;
    }

    if (isRewardRequest(req)) {
      const cost = nonNegInt(req.costPoints ?? req.points ?? 0);
      const rewardId = String(req.rewardId || reqId);
      const title = String(req.title || req.rewardTitle || 'Reward');
      // The reward must exist in the catalog for approveReward to capture it.
      const catRef = hRef.collection('catalog').doc(`reward:${sanitizeIdSegment(rewardId, 'rewardId')}`);
      let catalogItem = (await catRef.get()).data();
      if (!catalogItem) {
        catalogItem = { itemId: rewardId, kind: 'reward', title, costCoins: 0, costSparks: 0, costPoints: cost, active: true, updatedAt: nowIso };
        await catRef.set(catalogItem);
      }
      const holdTxnId = rewardHoldTxnId(reqId);
      const plannedHold = plan('requestReward', {
        wallet: wSnap.data(),
        catalogItem: { ...catalogItem, costPoints: cost || catalogItem.costPoints },
        requestId: reqId,
        txnId: holdTxnId,
        now: nowIso,
        actor
      });
      if (plannedHold.error) {
        warnings.push(`reward ${reqId}: ${plannedHold.error}`);
        continue;
      }
      const batch = db.batch();
      batch.set(hRef.collection('ledger_transactions').doc(holdTxnId), plannedHold.txnDoc);
      batch.set(wRef, plannedHold.walletAfter);
      for (const wr of plannedHold.extraWrites || []) {
        batch.set(hRef.collection(wr.collection).doc(wr.docId), wr.data);
      }
      await batch.commit();
    } else {
      const taskId = String(req.taskId || req.habitId || reqId);
      const lockKey = canonicalTaskId(taskId);
      // The legacy device already paid tokens/XP/sparks; keep that award on a
      // stub txn (no wallet version, so reconcile ignores it) so rejectTask can claw it back.
      const earnTxnId = `backfill_v1_award_${reqId}`;
      const petId = req.petId ? String(req.petId) : null;
      const day = String(req.date || '').slice(0, 10) || nowIso.slice(0, 10);
      const batch = db.batch();
      batch.set(hRef.collection('ledger_transactions').doc(earnTxnId), {
        txnId: earnTxnId,
        type: TRANSACTION_TYPES.BACKFILL_LEGACY_AWARD,
        heroId,
        ...(petId ? { petId } : {}),
        delta: { GOLD_POINTS: 0, HABIT_TOKENS: 0, HERO_XP: 0, PET_XP: 0, PET_SPARKS: 0 },
        metadata: {
          legacyAward: {
            HABIT_TOKENS: nonNegInt(req.tokensAwarded),
            HERO_XP: nonNegInt(req.xpAwarded),
            PET_SPARKS: nonNegInt(req.sparksAwarded),
            PET_XP: nonNegInt(req.petTrainingXpAwarded)
          }
        },
        actor,
        createdAt: nowIso
      });
      batch.set(reqRef, {
        requestId: reqId,
        kind: 'task_points',
        heroId,
        taskId: lockKey,
        lockKey,
        title: String(req.taskTitle || req.title || taskId),
        amount: nonNegInt(req.pendingPoints),
        earnTxnId,
        cycleId: day,
        status: 'pending',
        createdBy: 'backfill',
        createdAt: nowIso
      });
      batch.set(hRef.collection('activity_locks').doc(activityLockDocId(heroId, lockKey)), {
        heroId,
        taskId: lockKey,
        lockKey,
        cycleId: day,
        requestId: reqId,
        earnTxnId,
        status: 'pending',
        createdAt: nowIso
      });
      await batch.commit();
    }
  }

  // 3b. Habits and chores already paid today count toward the once-per-day rule.
  const cfg = (await hRef.collection('ledger_config').doc('household').get()).data() || {};
  const timeZone = String(cfg.timeZone || data.parentSettings?.timeZone || data.stateSnapshot?.parentSettings?.timeZone || 'America/New_York');
  // householdWithLists has already filled these from the task_logs subcollection.
  const logs = [
    ...(Array.isArray(data.taskCompletionLogs) ? data.taskCompletionLogs : []),
    ...(Array.isArray(data.stateSnapshot?.taskCompletionLogs) ? data.stateSnapshot.taskCompletionLogs : [])
  ];
  const claims = todaysClaimsFromLogs(logs, heroes.map((h) => h.id), nowMs, timeZone);
  let claimsWritten = 0;
  for (const c of claims) {
    const ref = hRef.collection('daily_claims').doc(c.docId);
    if ((await ref.get()).exists) continue;
    await ref.set({ ...c.data, createdAt: nowIso });
    claimsWritten++;
  }

  // 4. Hash parent PIN into private/parentAuth and delete plain-text PIN from both copies
  // No PIN in the household means none is set up: leave parentAuth absent so the
  // family tablet sets the first one (never invent a default PIN).
  const plainPin = String(data.parentSettings?.pin || data.stateSnapshot?.parentSettings?.pin || '').trim();
  const authRef = hRef.collection('private').doc('parentAuth');
  if (plainPin && !/^\d{4,8}$/.test(plainPin)) warnings.push('legacy PIN is not 4-8 digits; not migrated');
  // Always from today's PIN: a hash left by an earlier attempt may be for an old PIN.
  if (/^\d{4,8}$/.test(plainPin)) {
    const { hash, salt } = hashPin(plainPin);
    await authRef.set({
      pinHash: hash,
      pinSalt: salt,
      algo: 'scrypt',
      failedAttempts: 0,
      lockedUntil: null,
      updatedAt: nowTs
    }, { merge: true });
  }

  // 5. Write public/walletSummary
  await hRef.collection('public').doc('walletSummary').set({
    heroes: summaryHeroes,
    updatedAt: nowTs
  }, { merge: true });

  // 6. Flip ledgerMode -> 'authoritative' and strip plain-text PIN from both places
  const hhPatch = {
    ledgerMode: 'authoritative',
    'parentSettings.pin': FieldValue.delete()
  };
  if (data.stateSnapshot && typeof data.stateSnapshot === 'object') {
    hhPatch['stateSnapshot.parentSettings.pin'] = FieldValue.delete();
  }
  await hRef.update(hhPatch);

  return {
    ...report,
    cutover: true,
    newLedgerMode: 'authoritative',
    pinMigrated: /^\d{4,8}$/.test(plainPin),
    todaysClaims: claimsWritten,
    warnings
  };
}

// CLI execution
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = process.argv.slice(2);
  const codeIdx = args.indexOf('--code');
  const code = codeIdx >= 0 ? args[codeIdx + 1] : process.env.HOUSEHOLD_CODE;
  const mode = args.includes('--cutover') ? 'cutover'
    : args.includes('--freeze') ? 'freeze'
      : args.includes('--archive-previous') ? 'archive-previous' : 'dry-run';
  const skipFreezeWait = args.includes('--skip-freeze-wait');

  if (!code) {
    console.error('Usage: node scripts/ledger/backfill.mjs --code <HOUSEHOLD_CODE> [--dry-run|--archive-previous|--freeze|--cutover]');
    process.exit(1);
  }

  const { initializeApp, getApps } = requireFromLedger('firebase-admin/app');
  const { getFirestore } = requireFromLedger('firebase-admin/firestore');
  const app = getApps().length > 0 ? getApps()[0] : initializeApp();
  const db = getFirestore(app);

  const result = await backfillHousehold(db, code, { mode, skipFreezeWait });
  console.log(JSON.stringify(result, null, 2));
}

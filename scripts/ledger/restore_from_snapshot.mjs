#!/usr/bin/env node
/**
 * scripts/ledger/restore_from_snapshot.mjs
 *
 * Recovery tool: puts a household back exactly as it was at the ledger freeze,
 * using households/{CODE}/private/preCutoverSnapshot (written by backfill --freeze),
 * and switches it back to ledgerMode 'legacy'.
 *
 * Why not rollback.mjs: rollback projects the ledger wallets back onto the
 * household doc, and those wallets were built by a backfill that reset hero
 * levels to 1 and dropped pets. The snapshot is the last known-good copy.
 *
 * What it changes on households/{CODE} (apply mode only):
 *   - Copies the ledger-owned keys (heroes, heroesMap, selectedHero, pendingApprovals,
 *     resolvedApprovals, inventory, heroHQ, petXpMap, petLevelMap, petSparkMap) from the
 *     snapshot, at the top level and inside stateSnapshot when the snapshot had them there.
 *   - Restores the parent PIN the legacy parent lock checks (parentSettings.pin).
 *   - Stamps every restored hero field and the PIN with "now", so a tablet still
 *     holding an older copy loses the per-field last-writer-wins merge.
 *   - Sets ledgerMode = 'legacy'.
 *   Every other key (tasks, settings, meals, calendar, ...) keeps its current value.
 *
 * What it never touches: the ledger subcollections (wallets, ledger_transactions,
 * holds, inventory docs, heroes docs, private/parentAuth). They stay for audit.
 *
 * Before writing, it copies the whole current household doc to
 * private/preRestoreBackup_{timestamp}, so the restore itself can be undone.
 *
 * Usage:
 *   node scripts/ledger/restore_from_snapshot.mjs --code YOURCODE            (dry run, no writes)
 *   node scripts/ledger/restore_from_snapshot.mjs --code YOURCODE --apply
 *   add --report path.json to also save the full report to a local file.
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const requireFromLedger = createRequire(new URL('../../functions-ledger/package.json', import.meta.url));
const { Timestamp } = requireFromLedger('firebase-admin/firestore');

export const RESTORED_KEYS = Object.freeze([
  'heroes',
  'heroesMap',
  'selectedHero',
  'pendingApprovals',
  'resolvedApprovals',
  'inventory',
  'heroHQ',
  'petXpMap',
  'petLevelMap',
  'petSparkMap'
]);

// Kept in step with HERO_STAMPED_FIELDS in src/state/store.js (not imported:
// store.js pulls in browser-only modules).
export const HERO_STAMPED_FIELDS = Object.freeze([
  'points', 'coins', 'tokens', 'xp', 'sparks', 'evolutionSparks', 'level', 'xpNext',
  'screenTimeMinutes', 'activePetId', 'screenTimeUsedToday', 'screenTimeUsageDate',
  'dailyMaxScreenTime', 'bedtimeCurfew'
]);

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function heroList(data) {
  const out = new Map();
  if (Array.isArray(data?.heroes)) {
    for (const h of data.heroes) if (h && h.id) out.set(String(h.id), h);
  }
  if (data?.heroesMap && typeof data.heroesMap === 'object') {
    for (const [id, h] of Object.entries(data.heroesMap)) {
      if (h && !out.has(String(id))) out.set(String(id), { id, ...h });
    }
  }
  return out;
}

export function stampHero(hero, nowMs) {
  if (!hero || typeof hero !== 'object') return hero;
  const stamps = { ...(hero.fieldStamps || {}) };
  for (const f of HERO_STAMPED_FIELDS) {
    if (hero[f] !== undefined) stamps[f] = nowMs;
  }
  return { ...hero, fieldStamps: stamps };
}

function stampHeroesIn(container, nowMs) {
  const out = {};
  if (Array.isArray(container.heroes)) out.heroes = container.heroes.map((h) => stampHero(h, nowMs));
  if (container.heroesMap && typeof container.heroesMap === 'object') {
    out.heroesMap = Object.fromEntries(
      Object.entries(container.heroesMap).map(([id, h]) => [id, stampHero(h, nowMs)])
    );
  }
  if (container.selectedHero && typeof container.selectedHero === 'object') {
    out.selectedHero = stampHero(container.selectedHero, nowMs);
  }
  return out;
}

function pickPin(snapData) {
  return snapData?.parentSettings?.pin ?? snapData?.stateSnapshot?.parentSettings?.pin ?? null;
}

function toMillis(ts) {
  if (!ts) return 0;
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (typeof ts === 'string') return Date.parse(ts) || 0;
  if (typeof ts === 'number') return ts;
  return 0;
}

/**
 * Builds the household patch. Pure: no Firestore access, so it is unit-testable.
 */
export function buildRestorePatch(snapData, currentData, nowMs) {
  const patch = {};
  for (const key of RESTORED_KEYS) {
    if (snapData[key] !== undefined) patch[key] = snapData[key];
  }
  Object.assign(patch, stampHeroesIn(patch, nowMs));

  const snapState = snapData.stateSnapshot && typeof snapData.stateSnapshot === 'object' ? snapData.stateSnapshot : null;
  const curState = currentData.stateSnapshot && typeof currentData.stateSnapshot === 'object' ? currentData.stateSnapshot : null;
  if (snapState || curState) {
    const state = { ...(curState || {}) };
    for (const key of RESTORED_KEYS) {
      if (snapState && snapState[key] !== undefined) state[key] = snapState[key];
    }
    Object.assign(state, stampHeroesIn(state, nowMs));
    patch.stateSnapshot = state;
  }

  const pin = pickPin(snapData);
  if (pin !== null && pin !== undefined && pin !== '') {
    const ps = { ...(currentData.parentSettings || {}) };
    ps.pin = String(pin);
    ps.fieldStamps = { ...(ps.fieldStamps || {}), pin: nowMs };
    patch.parentSettings = ps;
    if (patch.stateSnapshot) {
      const sps = { ...(patch.stateSnapshot.parentSettings || {}) };
      sps.pin = String(pin);
      sps.fieldStamps = { ...(sps.fieldStamps || {}), pin: nowMs };
      patch.stateSnapshot.parentSettings = sps;
    }
  }

  patch.ledgerMode = 'legacy';
  return patch;
}

function summariseHero(h) {
  return {
    points: num(h.points),
    coins: num(h.coins),
    tokens: num(h.tokens),
    level: num(h.level),
    xp: num(h.xp),
    sparks: num(h.sparks),
    pets: Array.isArray(h.unlockedPetIds) ? h.unlockedPetIds.length : 0
  };
}

function summariseWallet(w) {
  const b = w?.balances || {};
  return {
    GOLD_POINTS: num(b.GOLD_POINTS),
    HABIT_TOKENS: num(b.HABIT_TOKENS),
    HERO_XP: num(b.HERO_XP),
    heroLevel: num(w?.heroLevel),
    pets: w?.pets && typeof w.pets === 'object' ? Object.keys(w.pets).length : 0
  };
}

export async function restoreFromSnapshot(db, rawCode, { apply = false, nowMs = Date.now() } = {}) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{4,32}$/.test(code)) throw new Error(`Invalid household code: ${rawCode}`);

  const hRef = db.collection('households').doc(code);
  const [hSnap, snapDoc] = await Promise.all([
    hRef.get(),
    hRef.collection('private').doc('preCutoverSnapshot').get()
  ]);
  if (!hSnap.exists) throw new Error(`Household ${code} not found`);
  if (!snapDoc.exists) throw new Error(`No private/preCutoverSnapshot for ${code}; nothing to restore from`);

  const current = hSnap.data() || {};
  const snap = snapDoc.data() || {};
  const snapData = snap.data || {};
  const capturedAtMs = toMillis(snap.capturedAt);

  const [walletsSnap, txnSnap] = await Promise.all([
    hRef.collection('wallets').get(),
    hRef.collection('ledger_transactions').get()
  ]);
  const wallets = new Map(walletsSnap.docs.map((d) => [d.id, d.data() || {}]));

  // Ledger activity after the freeze that did not come from the backfill itself.
  const postCutover = { count: 0, byType: {}, byHero: {} };
  for (const d of txnSnap.docs) {
    const t = d.data() || {};
    if (t.type === 'BACKFILL' || t.actor?.uid === 'backfill') continue;
    if (capturedAtMs && toMillis(t.createdAt) <= capturedAtMs) continue;
    postCutover.count += 1;
    postCutover.byType[t.type] = (postCutover.byType[t.type] || 0) + 1;
    const hero = String(t.heroId || 'unknown');
    const agg = (postCutover.byHero[hero] ||= {});
    for (const [cur, amt] of Object.entries(t.delta || {})) {
      if (amt) agg[cur] = (agg[cur] || 0) + num(amt);
    }
  }

  const snapHeroes = heroList(snapData);
  const curHeroes = heroList(current);
  const heroes = [];
  for (const [id, h] of snapHeroes) {
    heroes.push({
      id,
      restoreTo: summariseHero(h),
      householdDocNow: curHeroes.has(id) ? summariseHero(curHeroes.get(id)) : null,
      ledgerWalletNow: wallets.has(id) ? summariseWallet(wallets.get(id)) : null
    });
  }
  const heroesOnlyInCurrent = [...curHeroes.keys()].filter((id) => !snapHeroes.has(id));
  const walletsWithoutSnapshotHero = [...wallets.keys()].filter((id) => !snapHeroes.has(id));

  const report = {
    code,
    mode: apply ? 'apply' : 'dry-run',
    snapshotCapturedAt: capturedAtMs ? new Date(capturedAtMs).toISOString() : null,
    ledgerModeBefore: snap.ledgerModeBefore || null,
    currentLedgerMode: current.ledgerMode || 'legacy',
    heroCount: heroes.length,
    heroes,
    heroesOnlyInCurrent,
    walletsWithoutSnapshotHero,
    pendingApprovalsToRestore: Array.isArray(snapData.pendingApprovals)
      ? snapData.pendingApprovals.filter((r) => r && r.status === 'pending').length
      : 0,
    pinRestored: Boolean(pickPin(snapData)),
    postCutoverLedgerActivity: postCutover,
    restoredKeys: RESTORED_KEYS.filter((k) => snapData[k] !== undefined)
  };

  if (!apply) return report;

  const backupId = `preRestoreBackup_${new Date(nowMs).toISOString().replace(/[:.]/g, '-')}`;
  await hRef.collection('private').doc(backupId).set({
    capturedAt: Timestamp.fromMillis(nowMs),
    reason: 'restore_from_snapshot',
    data: current
  });

  const patch = buildRestorePatch(snapData, current, nowMs);
  await hRef.set(patch, { mergeFields: Object.keys(patch) });

  return { ...report, applied: true, backupDoc: `private/${backupId}`, newLedgerMode: 'legacy' };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = process.argv.slice(2);
  const argAfter = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const code = argAfter('--code') || process.env.HOUSEHOLD_CODE;
  const apply = args.includes('--apply');
  const reportPath = argAfter('--report');
  if (!code) {
    console.error('Usage: node scripts/ledger/restore_from_snapshot.mjs --code <HOUSEHOLD_CODE> [--apply] [--report out.json]');
    process.exit(1);
  }
  const { initializeApp, getApps } = requireFromLedger('firebase-admin/app');
  const { getFirestore } = requireFromLedger('firebase-admin/firestore');
  const app = getApps().length > 0 ? getApps()[0] : initializeApp();
  const result = await restoreFromSnapshot(getFirestore(app), code, { apply });
  const text = JSON.stringify(result, null, 2);
  if (reportPath) fs.writeFileSync(reportPath, text);
  console.log(text);
}

/**
 * src/services/domainSyncService.js
 *
 * Phase 5: chores, habits, task logs and bedtime stories live in their own Firestore
 * subcollections under `households/{code}` instead of inside the household document:
 *   - tasks/{taskId}             <-> state.taskForest
 *   - habits/{habitId}           <-> state.habitIslands
 *   - task_logs/{logId}          <-> state.taskCompletionLogs
 *   - bedtime_stories/{storyId}  <-> state.bedtimeStoryLibrary
 *
 * One document per item keeps the household document far from the 1 MiB limit (R7), and two
 * devices editing different items no longer overwrite each other's whole list (R6).
 *
 * It only runs for a household whose document has `domainSyncMode: 'subcollections'`, which
 * scripts/ledger/split_domains.mjs sets after copying the lists over. Until then nothing here
 * runs and the lists stay in the household document as before.
 *
 * Studio items (studio_items) are not moved yet; they still sync through the household doc.
 */

import * as firestoreMod from 'firebase/firestore';
import { db, isFirebaseAvailable } from '../config/firebase.js';
import {
  DOMAIN_SYNC_MODE_FIELD,
  DOMAIN_SYNC_MODE_SPLIT,
  DOMAIN_STATE_KEYS,
  DOMAIN_SUBCOLLECTIONS,
  DOMAIN_STATE_KEY_SET,
  NON_CURRENCY_SUBCOLLECTIONS,
  ORDERED_DOMAINS,
  STAMP_FIELD,
  isSplitHousehold,
  contentKey,
  planDomainWrites,
  mergeRemoteDomain
} from '../../shared/domainSync.js';

export * from '../../shared/domainSync.js';

// ---------------------------------------------------------------------------------------
// Live sync

let _code = null;
let _db = null;
let _unsubs = [];
let _active = false;
let _retryTimer = null;
let _getState = null;
const _seen = Object.fromEntries(DOMAIN_SUBCOLLECTIONS.map((d) => [d, false]));
const _synced = Object.fromEntries(DOMAIN_SUBCOLLECTIONS.map((d) => [d, new Map()]));
const _syncedSort = Object.fromEntries(DOMAIN_SUBCOLLECTIONS.map((d) => [d, new Map()]));
const _listeners = new Set();
let _writing = Promise.resolve();

export function isDomainSyncActive() {
  return _active;
}

/** fn({ domain, stateKey, items, hasLocalPending }) runs with the merged list when a snapshot arrives. */
export function subscribe(fn) {
  if (typeof fn !== 'function') return () => {};
  _listeners.add(fn);
  return () => _listeners.delete(fn);
}

function _attach(sub) {
  const ref = firestoreMod.collection(_db, 'households', _code, sub);
  return firestoreMod.onSnapshot(ref, (snap) => {
    const remote = [];
    snap.forEach((docSnap) => remote.push({ ...docSnap.data(), id: docSnap.id }));
    const stateKey = DOMAIN_STATE_KEYS[sub];
    const local = _getState ? _getState()?.[stateKey] : [];
    const merged = mergeRemoteDomain(sub, local, remote, { synced: _synced[sub], firstSnapshot: !_seen[sub] });
    _synced[sub] = merged.synced;
    _syncedSort[sub] = merged.syncedSort;
    _seen[sub] = true;
    for (const fn of _listeners) {
      try { fn({ domain: sub, stateKey, items: merged.items, hasLocalPending: merged.hasLocalPending }); } catch (err) { console.warn('[domainSync] subscriber error:', err?.message || err); }
    }
  }, (err) => {
    // A device that isn't a member yet is refused; try again shortly instead of going quiet.
    console.warn(`[domainSync] ${sub} listener error:`, err?.code || err?.message);
    if (_active && !_retryTimer) {
      _retryTimer = setTimeout(() => {
        _retryTimer = null;
        if (_active && _code) {
          const code = _code; const dbRef = _db; const getState = _getState;
          stop();
          start(code, dbRef, { getState });
        }
      }, 30_000);
    }
  });
}

/**
 * Start listening to a split household's lists.
 * @param getState  () => the store state, read when a snapshot arrives
 */
export function start(code, firestoreOverride = null, { getState = null } = {}) {
  const normalized = String(code || '').trim().toUpperCase();
  if (!normalized) return false;
  if (_active && _code === normalized) return true;
  stop();
  const activeDb = firestoreOverride || (isFirebaseAvailable ? db : null);
  if (!activeDb || typeof firestoreMod.collection !== 'function' || typeof firestoreMod.onSnapshot !== 'function') return false;
  _code = normalized;
  _db = activeDb;
  _getState = getState;
  _active = true;
  for (const sub of DOMAIN_SUBCOLLECTIONS) _unsubs.push(_attach(sub));
  return true;
}

export function stop() {
  for (const unsub of _unsubs) {
    try { unsub(); } catch { /* ignore */ }
  }
  _unsubs = [];
  if (_retryTimer) { clearTimeout(_retryTimer); _retryTimer = null; }
  _code = null;
  _db = null;
  _getState = null;
  _active = false;
  for (const sub of DOMAIN_SUBCOLLECTIONS) {
    _seen[sub] = false;
    _synced[sub] = new Map();
    _syncedSort[sub] = new Map();
  }
}

/**
 * Write this device's changes to the subcollections: changed, moved and new items, and
 * items deleted on this device, in batches (Firestore allows 500 writes per batch). A list
 * is only written after its first snapshot, so a device never deletes or overwrites what it
 * hasn't seen. Pushes run one at a time, in order.
 *
 * @param state    store state
 * @param options  optional `{ domains?: Iterable<string>, onCommitted?: (domains: string[]) => void }`
 * @returns {Promise<{ written: number, deleted: number }>}
 */
export function pushDomains(state, options = {}) {
  const requested = options && options.domains != null
    ? Array.from(new Set(Array.from(options.domains).filter((d) => DOMAIN_SUBCOLLECTIONS.includes(d))))
    : DOMAIN_SUBCOLLECTIONS;
  const onCommitted = typeof options?.onCommitted === 'function' ? options.onCommitted : null;
  if (requested.length === 0) return Promise.resolve({ written: 0, deleted: 0 });
  const run = async () => {
    if (!_active || !_db || !_code) return { written: 0, deleted: 0 };
    if (typeof firestoreMod.writeBatch !== 'function' || typeof firestoreMod.doc !== 'function') return { written: 0, deleted: 0 };
    const code = _code;
    const dbRef = _db;
    let written = 0;
    let deleted = 0;
    const ops = [];
    const after = [];
    const processedDomains = [];
    const stamp = new Date().toISOString();
    for (const sub of requested) {
      if (!_seen[sub]) continue;
      processedDomains.push(sub);
      const plan = domainSyncService.planDomainWrites(sub, state?.[DOMAIN_STATE_KEYS[sub]], { synced: _synced[sub], syncedSort: _syncedSort[sub] });
      for (const u of plan.upserts) {
        ops.push((batch) => batch.set(firestoreMod.doc(dbRef, 'households', code, sub, u.id), { ...u.data, id: u.id, [STAMP_FIELD]: stamp }));
        after.push(() => { _synced[sub].set(u.id, u.key); if (ORDERED_DOMAINS.has(sub)) _syncedSort[sub].set(u.id, u.sort); });
        written++;
      }
      for (const id of plan.deletes) {
        ops.push((batch) => batch.delete(firestoreMod.doc(dbRef, 'households', code, sub, id)));
        after.push(() => { _synced[sub].delete(id); _syncedSort[sub].delete(id); });
        deleted++;
      }
    }
    for (let i = 0; i < ops.length; i += 450) {
      const batch = firestoreMod.writeBatch(dbRef);
      ops.slice(i, i + 450).forEach((op) => op(batch));
      await batch.commit();
    }
    if (_code === code) {
      after.forEach((fn) => fn());
      if (onCommitted && processedDomains.length > 0) onCommitted(processedDomains);
    }
    return { written, deleted };
  };
  const next = _writing.then(run, run);
  _writing = next.catch(() => {});
  return next;
}

export const domainSyncService = {
  DOMAIN_SYNC_MODE_FIELD,
  DOMAIN_SYNC_MODE_SPLIT,
  DOMAIN_STATE_KEYS,
  DOMAIN_SUBCOLLECTIONS,
  DOMAIN_STATE_KEY_SET,
  NON_CURRENCY_SUBCOLLECTIONS,
  isSplitHousehold,
  isDomainSyncActive,
  subscribe,
  start,
  stop,
  pushDomains,
  contentKey,
  planDomainWrites,
  mergeRemoteDomain
};

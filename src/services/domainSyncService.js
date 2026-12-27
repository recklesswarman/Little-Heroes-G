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
import { reportError, ignoreExpectedError } from './telemetryService.js';
import { streamLifecycleMonitor } from './streamLifecycleMonitor.js';
import { walletService } from './walletService.js';
import {
  DOMAIN_SYNC_MODE_FIELD,
  DOMAIN_SYNC_MODE_SPLIT,
  DOMAIN_STATE_KEYS,
  DOMAIN_SUBCOLLECTIONS,
  DOMAIN_STATE_KEY_SET,
  NON_CURRENCY_SUBCOLLECTIONS,
  ORDERED_DOMAINS,
  LOG_LIMIT,
  STORY_LIMIT,
  SORT_FIELD,
  STAMP_FIELD,
  isSplitHousehold,
  contentKey,
  planDomainWrites,
  mergeRemoteDomain
} from '../../shared/domainSync.js';

export * from '../../shared/domainSync.js';

// Subcollections attached on demand instead of at app boot.
export const LAZY_DOMAIN_SUBCOLLECTIONS = new Set(['bedtime_stories']);

// ---------------------------------------------------------------------------------------
// Live sync

export const CORE_BOOT_DOMAINS = Object.freeze(['tasks', 'habits']);

let _code = null;
let _db = null;
let _fs = firestoreMod;
let _retryDelayMs = null;
let _generation = 0;
const _unsubs = Object.fromEntries(DOMAIN_SUBCOLLECTIONS.map((d) => [d, null]));
const _requestedDomains = new Set();
let _active = false;
let _getState = null;
const _seen = Object.fromEntries(DOMAIN_SUBCOLLECTIONS.map((d) => [d, false]));
const _synced = Object.fromEntries(DOMAIN_SUBCOLLECTIONS.map((d) => [d, new Map()]));
const _syncedSort = Object.fromEntries(DOMAIN_SUBCOLLECTIONS.map((d) => [d, new Map()]));
const _listeners = new Set();
let _writing = Promise.resolve();

export function isDomainSyncActive() {
  return _active;
}

export function isDomainAttached(sub) {
  return Boolean(_active && _unsubs[sub]);
}

/** Demand-gate helper: attach a deferred subcollection listener when its view opens. */
export function ensureDomain(sub) {
  if (!sub || !(sub in DOMAIN_STATE_KEYS)) return false;
  _requestedDomains.add(sub);
  if (!_active || !_db || !_code) return false;
  if (_unsubs[sub]) return true;
  _attach(sub, _generation);
  return Boolean(_unsubs[sub]);
}

export function ensureDomains(subs = []) {
  if (!Array.isArray(subs)) return false;
  let attached = false;
  for (const sub of subs) {
    if (ensureDomain(sub)) attached = true;
  }
  return attached;
}

/** fn({ domain, stateKey, items, hasLocalPending }) runs with the merged list when a snapshot arrives. */
export function subscribe(fn) {
  if (typeof fn !== 'function') return () => {};
  _listeners.add(fn);
  return () => _listeners.delete(fn);
}

function _attach(sub, gen = _generation) {
  const colRef = _fs.collection(_db, 'households', _code, sub);
  const hasQueryHelpers =
    typeof _fs.query === 'function' &&
    typeof _fs.orderBy === 'function' &&
    typeof _fs.limit === 'function';
  let target = colRef;
  if (hasQueryHelpers) {
    if (sub === 'task_logs') {
      target = _fs.query(colRef, _fs.orderBy('completedAt', 'desc'), _fs.limit(LOG_LIMIT));
    } else if (sub === 'bedtime_stories') {
      target = _fs.query(colRef, _fs.orderBy(SORT_FIELD, 'asc'), _fs.limit(STORY_LIMIT));
    }
  }
  const supervisorOptions = {
    attach: (onData, onErr) => _fs.onSnapshot(target, onData, onErr),
    onSnapshot: (snap) => {
      if (!_active || gen !== _generation) return;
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
    },
    onError: (err) => {
      // A device that isn't a member yet is refused; supervisor handles isolated per-domain bounded backoff & circuit breaking.
      console.warn(`[domainSync] ${sub} listener error:`, err?.code || err?.message);
    }
  };
  if (typeof _retryDelayMs === 'number' && _retryDelayMs >= 0) {
    supervisorOptions.baseDelayMs = _retryDelayMs;
  }
  const handle = streamLifecycleMonitor.superviseSnapshot(sub, supervisorOptions);
  const stopHandle = () => handle.stop();
  if (!_active || gen !== _generation) {
    try { stopHandle(); } catch (err) { ignoreExpectedError('domain_sync_stale_stop', err); }
    if (_unsubs[sub] === stopHandle) _unsubs[sub] = null;
  } else {
    _unsubs[sub] = stopHandle;
  }
  return stopHandle;
}

/**
 * Start listening to a split household's lists.
 * @param getState  () => the store state, read when a snapshot arrives
 */
export function start(code, firestoreOverride = null, { getState = null, firestoreApi = null, retryDelayMs = null, domains = null } = {}) {
  const normalized = String(code || '').trim().toUpperCase();
  if (!normalized) return false;
  if (_active && _code === normalized) {
    if (Array.isArray(domains)) {
      for (const sub of domains) ensureDomain(sub);
    }
    return true;
  }
  const preservedRequested = new Set(_requestedDomains);
  stop();
  const fsApi = firestoreApi || firestoreMod;
  const activeDb = firestoreOverride || (isFirebaseAvailable ? db : null);
  if (!activeDb || typeof fsApi.collection !== 'function' || typeof fsApi.onSnapshot !== 'function') return false;
  _code = normalized;
  _db = activeDb;
  _fs = fsApi;
  _retryDelayMs = typeof retryDelayMs === 'number' && retryDelayMs >= 0 ? retryDelayMs : null;
  _getState = getState;
  _active = true;
  const gen = ++_generation;
  const defaultSubs = DOMAIN_SUBCOLLECTIONS.filter((sub) => !LAZY_DOMAIN_SUBCOLLECTIONS.has(sub));
  const initialSubs = Array.isArray(domains)
    ? Array.from(new Set([...domains, ...preservedRequested])).filter((sub) => sub in DOMAIN_STATE_KEYS)
    : Array.from(new Set([...defaultSubs, ...preservedRequested])).filter((sub) => sub in DOMAIN_STATE_KEYS);
  for (const sub of preservedRequested) _requestedDomains.add(sub);
  for (const sub of initialSubs) _attach(sub, gen);
  return true;
}

/**
 * Attach a lazy domain subcollection listener on demand (idempotent).
 * Returns true if the subcollection is attached (already or just attached), false otherwise.
 */
export function ensureDomainAttached(sub) {
  if (!_active || !_db || !_code) return false;
  if (!DOMAIN_SUBCOLLECTIONS.includes(sub)) return false;
  if (_unsubs[sub]) return true;
  _attach(sub, _generation);
  return Boolean(_unsubs[sub]);
}

export function stop() {
  _generation++;
  for (const sub of DOMAIN_SUBCOLLECTIONS) {
    if (_unsubs[sub]) {
      try { _unsubs[sub](); } catch (err) { ignoreExpectedError('domain_sync_unsubscribe', err); }
      _unsubs[sub] = null;
    }
    _seen[sub] = false;
    _synced[sub] = new Map();
    _syncedSort[sub] = new Map();
  }
  _requestedDomains.clear();
  _code = null;
  _db = null;
  _fs = firestoreMod;
  _retryDelayMs = null;
  _getState = null;
  _active = false;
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
    if (typeof _fs.writeBatch !== 'function' || typeof _fs.doc !== 'function') return { written: 0, deleted: 0 };
    const code = _code;
    const dbRef = _db;
    const fsApi = _fs;
    const BATCH_OP_LIMIT = 450;
    const MAX_CONCURRENT_BATCHES = 3;
    let written = 0;
    let deleted = 0;
    const ops = [];
    const processedDomains = [];
    const stamp = new Date().toISOString();
    for (const sub of requested) {
      if (!_seen[sub]) continue;
      processedDomains.push(sub);
      const plan = domainSyncService.planDomainWrites(sub, state?.[DOMAIN_STATE_KEYS[sub]], { synced: _synced[sub], syncedSort: _syncedSort[sub] });
      for (const u of plan.upserts) {
        ops.push({
          domain: sub,
          apply: (batch) => batch.set(fsApi.doc(dbRef, 'households', code, sub, u.id), { ...u.data, id: u.id, [STAMP_FIELD]: stamp }),
          afterCommit: () => { _synced[sub].set(u.id, u.key); if (ORDERED_DOMAINS.has(sub)) _syncedSort[sub].set(u.id, u.sort); }
        });
        written++;
      }
      for (const id of plan.deletes) {
        ops.push({
          domain: sub,
          apply: (batch) => batch.delete(fsApi.doc(dbRef, 'households', code, sub, id)),
          afterCommit: () => { _synced[sub].delete(id); _syncedSort[sub].delete(id); }
        });
        deleted++;
      }
    }

    const chunks = [];
    for (let i = 0; i < ops.length; i += BATCH_OP_LIMIT) {
      const entries = ops.slice(i, i + BATCH_OP_LIMIT);
      const domains = new Set(entries.map((entry) => entry.domain));
      chunks.push({ entries, domains });
    }

    const chunkResults = new Array(chunks.length);
    if (chunks.length > 0) {
      let nextChunkIndex = 0;
      const workerCount = Math.min(MAX_CONCURRENT_BATCHES, chunks.length);
      const workers = Array.from({ length: workerCount }, async () => {
        while (nextChunkIndex < chunks.length) {
          const idx = nextChunkIndex++;
          const chunk = chunks[idx];
          try {
            const batch = fsApi.writeBatch(dbRef);
            for (const entry of chunk.entries) entry.apply(batch);
            await batch.commit();
            chunkResults[idx] = { status: 'fulfilled', chunk };
          } catch (reason) {
            chunkResults[idx] = { status: 'rejected', chunk, reason };
          }
        }
      });
      await Promise.allSettled(workers);
    }

    const failedDomains = new Set();
    const failures = [];
    for (const res of chunkResults) {
      if (!res) continue;
      if (res.status === 'fulfilled') {
        if (_code === code) {
          for (const entry of res.chunk.entries) entry.afterCommit();
        }
      } else {
        failures.push(res.reason);
        for (const d of res.chunk.domains) failedDomains.add(d);
      }
    }

    if (_code === code) {
      const committedDomains = processedDomains.filter((d) => !failedDomains.has(d));
      if (onCommitted && committedDomains.length > 0) onCommitted(committedDomains);
    }

    if (failures.length > 0) {
      const quotaErr = failures.find((err) => {
        const msg = String(err?.message || '').toLowerCase();
        return err?.code === 'resource-exhausted' || msg.includes('quota');
      });
      throw quotaErr || failures[0];
    }
    return { written, deleted };
  };
  const next = _writing.then(run, run);
  _writing = next.catch((err) => reportError(err, { service: 'domainSyncService', op: 'pushDomains' }));
  return next;
}

const INVENTORY_VIEWS = new Set([
  'shop', 'pet_sanctuary', 'pet-sanctuary', 'pet_pen', 'pet-pen',
  'pet_roster', 'pet_detail', 'pet_bath', 'pet_locker', 'evolution',
  'hero_hq', 'hero_forge', 'hero-forge', 'profile'
]);
const STORY_VIEWS = new Set([
  'bedtime_sanctuary', 'bedtime-sanctuary', 'bedtime_story', 'bedtime-story',
  'storybook', 'story_library', 'picture_books'
]);
const LOG_VIEWS = new Set([
  'parent_portal', 'hero_hq', 'hero_forge', 'hero-forge', 'profile',
  // Each exercise pays once a day, counted from the logs of every device.
  'dino_workout'
]);

export function ensureViewDataListeners(activeView) {
  if (!activeView) return;
  if (INVENTORY_VIEWS.has(activeView)) {
    walletService?.ensureInventory?.();
    walletService?.ensureCatalog?.();
  }
  if (STORY_VIEWS.has(activeView)) {
    ensureDomain('bedtime_stories');
  }
  if (LOG_VIEWS.has(activeView)) {
    ensureDomain('task_logs');
  }
}

export const domainSyncService = {
  DOMAIN_SYNC_MODE_FIELD,
  DOMAIN_SYNC_MODE_SPLIT,
  DOMAIN_STATE_KEYS,
  DOMAIN_SUBCOLLECTIONS,
  DOMAIN_STATE_KEY_SET,
  NON_CURRENCY_SUBCOLLECTIONS,
  CORE_BOOT_DOMAINS,
  LAZY_DOMAIN_SUBCOLLECTIONS,
  LOG_LIMIT,
  STORY_LIMIT,
  isSplitHousehold,
  isDomainSyncActive,
  isDomainAttached,
  ensureDomain,
  ensureDomains,
  ensureDomainAttached,
  subscribe,
  start,
  stop,
  pushDomains,
  contentKey,
  planDomainWrites,
  mergeRemoteDomain
};

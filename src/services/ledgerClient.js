/**
 * src/services/ledgerClient.js
 *
 * Phase 3: Client wrapper for the consolidated `ledger` Cloud Function v2.
 *
 * - Calls `httpsCallable(functions, 'ledger')` with `{ action, code, args }`.
 * - Persistent `localStorage` outbox (`ledger_outbox_v1`) for network-loss retries
 *   with deterministic `idemId`s; discards entries older than 24 hours.
 * - Joins household (`joinHousehold`) on every app start in both legacy and authoritative modes.
 * - Provides `updateHeroProfileFields()` for field-level `updateDoc` + `increment()` on `heroes/{heroId}`.
 */

import { walletService } from './walletService.js';
import { createCallableTracePayload } from './serverApi.js';
import { reportError, ignoreExpectedError } from './telemetryService.js';
import { usableHouseholdCode } from '../utils/householdHeuristics.js';
import { CURRENCIES } from '../../shared/ledger/currencies.js';
import { activityTxnId } from '../../shared/ledger/ids.js';
import { MESSAGE_REPLIES } from '../../shared/ledger/messages.js';
import {
  mergeHeroProfile,
  hasTransactionalProfileFields,
  LEDGER_HERO_KEY_SET,
  sanitizeProfileFieldStamps
} from '../utils/heroProfileMerge.js';

let _firebaseBundlePromise = null;
let _firebaseConfigLoader = () => import('../config/firebase.js');
function _loadFirebaseConfig() {
  if (!_firebaseBundlePromise) {
    _firebaseBundlePromise = Promise.resolve().then(() => _firebaseConfigLoader()).catch((err) => {
      // Never remember a failed chunk load: the next call (e.g. the 'online' flush) retries.
      _firebaseBundlePromise = null;
      throw err;
    });
  }
  return _firebaseBundlePromise;
}

function _safeOpSegment(value) {
  const str = String(value || '').trim();
  return /^[A-Za-z0-9_-]{1,48}$/.test(str) ? str : 'unknown';
}

// A Firebase chunk that can't be fetched (offline before it was ever cached) is a
// network problem: tag it 'unavailable' so the transaction stays in the outbox
// instead of being dropped as a server rejection. Browsers word this error
// differently ("Failed to fetch dynamically imported module", "error loading
// dynamically imported module", "Importing a module script failed").
function _asUnavailable(err) {
  const wrapped = new Error(`Firebase SDK could not load: ${err?.message || err}`);
  wrapped.code = 'unavailable';
  return wrapped;
}

export const OUTBOX_STORAGE_KEY = 'ledger_outbox_v1';
export const OUTBOX_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_MAX_CONCURRENT_LEDGER_CALLS = 4;

let _activeHouseholdCode = null;
let _callableOverride = null;
let _flushing = false;
let _outboxExpiredHandler = null;
let _runErrorHandler = null;
let _initializedListeners = false;
const _pendingProfileWrites = new Map();
let _flushingProfileWrites = false;

let _maxConcurrentCalls = DEFAULT_MAX_CONCURRENT_LEDGER_CALLS;
let _inFlightCount = 0;
let _schedulerGeneration = 0;
const _activeHeroKeys = new Set();
const _heroQueues = new Map();
const _readyHeroKeys = [];
const _idleWaiters = [];

const NETWORK_ERROR_CODES = new Set([
  'unavailable',
  'functions/unavailable',
  'deadline-exceeded',
  'functions/deadline-exceeded',
  // 'internal' is a server bug, not a network problem: show it, don't queue it.
  'network-request-failed'
]);

export function setActiveHouseholdCode(code) {
  _activeHouseholdCode = code ? String(code).trim().toUpperCase() : null;
}

export function getActiveHouseholdCode() {
  return _activeHouseholdCode;
}

export function setCallableForTest(fn) {
  _callableOverride = fn;
}

export function setMaxConcurrentCallsForTest(limit) {
  const parsed = Math.trunc(Number(limit));
  _maxConcurrentCalls = Number.isFinite(parsed) && parsed >= 1
    ? parsed
    : DEFAULT_MAX_CONCURRENT_LEDGER_CALLS;
  _drainScheduler();
}

export function getMaxConcurrentCalls() {
  return _maxConcurrentCalls;
}

function _isSchedulerIdle() {
  return _inFlightCount === 0 && _activeHeroKeys.size === 0 && _heroQueues.size === 0 && _readyHeroKeys.length === 0;
}

function _notifyIdleWaitersIfIdle() {
  if (!_isSchedulerIdle() || _idleWaiters.length === 0) return;
  const waiters = _idleWaiters.splice(0, _idleWaiters.length);
  for (const resolve of waiters) resolve();
}

export function whenIdleForTest() {
  if (_isSchedulerIdle()) return Promise.resolve();
  return new Promise((resolve) => {
    _idleWaiters.push(resolve);
  });
}

function _resolveQueueKey(args = {}, opts = {}) {
  if (opts?.queueKey === false) return null;
  const raw = opts?.queueKey ?? args?.heroId ?? opts?.optimistic?.heroId ?? null;
  if (raw == null) return null;
  const key = String(raw).trim();
  return key || null;
}

function _drainScheduler() {
  while (_inFlightCount < _maxConcurrentCalls && _readyHeroKeys.length > 0) {
    const key = _readyHeroKeys.shift();
    if (_activeHeroKeys.has(key)) continue;
    const queue = _heroQueues.get(key);
    if (!queue || queue.length === 0) {
      _heroQueues.delete(key);
      continue;
    }
    const item = queue.shift();
    if (queue.length === 0) {
      _heroQueues.delete(key);
    }
    _activeHeroKeys.add(key);
    _inFlightCount += 1;
    const gen = _schedulerGeneration;

    let taskPromise;
    try {
      taskPromise = Promise.resolve(item.task());
    } catch (syncErr) {
      taskPromise = Promise.reject(syncErr);
    }

    taskPromise.then(
      (value) => item.resolve(value),
      (err) => item.reject(err)
    ).finally(() => {
      if (gen !== _schedulerGeneration) return;
      _activeHeroKeys.delete(key);
      _inFlightCount = Math.max(0, _inFlightCount - 1);
      const remaining = _heroQueues.get(key);
      if (remaining && remaining.length > 0 && !_readyHeroKeys.includes(key)) {
        _readyHeroKeys.push(key);
      }
      _drainScheduler();
      _notifyIdleWaitersIfIdle();
    });
  }
}

function _enqueueScheduledCall(queueKey, task) {
  return new Promise((resolve, reject) => {
    let queue = _heroQueues.get(queueKey);
    if (!queue) {
      queue = [];
      _heroQueues.set(queueKey, queue);
    }
    queue.push({ task, resolve, reject });
    if (!_activeHeroKeys.has(queueKey) && !_readyHeroKeys.includes(queueKey)) {
      _readyHeroKeys.push(queueKey);
    }
    _drainScheduler();
  });
}

/** Called with { action, err } whenever the server refuses a call (not for queued network errors). */
export function onRunError(fn) {
  _runErrorHandler = typeof fn === 'function' ? fn : null;
}

function _reportRunError(action, err, { reported = false } = {}) {
  if (typeof _runErrorHandler !== 'function') return;
  try { _runErrorHandler({ action, err, reported }); } catch (cbErr) { ignoreExpectedError('ledger_run_error_callback', cbErr); }
}

export function onOutboxExpired(fn) {
  _outboxExpiredHandler = fn;
}

function _getStorage() {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch (err) { ignoreExpectedError('ledger_outbox_storage_unavailable', err); }
  return null;
}

export function readOutbox() {
  const storage = _getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(OUTBOX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function _writeOutbox(entries) {
  const storage = _getStorage();
  if (!storage) return;
  try {
    if (!entries || entries.length === 0) {
      storage.removeItem(OUTBOX_STORAGE_KEY);
    } else {
      storage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(entries));
    }
  } catch (err) {
    console.warn('[ledgerClient] failed to persist outbox:', err?.message || err);
    reportError(err, { service: 'ledgerClient', op: 'writeOutbox', severity: 'error', code: err?.code });
  }
}

function _enqueueOutbox(entry) {
  const current = readOutbox();
  if (entry.idemId && current.some((e) => e.idemId === entry.idemId && e.action === entry.action)) {
    return;
  }
  current.push(entry);
  _writeOutbox(current);
}

function _isNetworkError(err) {
  if (!err) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const code = String(err.code || '').toLowerCase();
  if (NETWORK_ERROR_CODES.has(code)) return true;
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('network') || msg.includes('offline') || msg.includes('failed to fetch') || msg.includes('unavailable');
}

async function _invokeCallableOnce(payload, opts = {}) {
  const tracedPayload = payload && typeof payload === 'object'
    ? { ...payload, _trace: payload._trace || createCallableTracePayload() }
    : payload;
  if (_callableOverride) {
    return await _callableOverride(tracedPayload);
  }
  let fb;
  let functionsMod;
  let fnInstance;
  try {
    [fb, functionsMod] = await Promise.all([
      _loadFirebaseConfig(),
      import('firebase/functions')
    ]);
    fnInstance = await fb.getFirebaseFunctions?.();
  } catch (err) {
    throw _asUnavailable(err);
  }
  if (!fb.isFirebaseAvailable || !fnInstance || typeof functionsMod.httpsCallable !== 'function') {
    const err = new Error('Firebase Functions unavailable');
    err.code = 'unavailable';
    throw err;
  }
  await fb.ensureAuthReady();
  const timeoutMs = Number(opts?.timeoutMs);
  const fn = Number.isFinite(timeoutMs) && timeoutMs > 0
    ? functionsMod.httpsCallable(fnInstance, 'ledger', { timeout: timeoutMs })
    : functionsMod.httpsCallable(fnInstance, 'ledger');
  const res = await fn(tracedPayload);
  return res?.data;
}

async function _invokeCallable(payload, opts = {}) {
  const timeoutMs = Number(opts?.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return _invokeCallableOnce(payload, opts);
  }
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`Ledger callable timed out after ${timeoutMs}ms`);
      err.code = 'deadline-exceeded';
      reject(err);
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      _invokeCallableOnce(payload, opts),
      timeoutPromise
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

// A game, quiz or exercise's winnings. The server pays up to its limit (shared/ledger/playRewards.js).
function _runPlayReward(args) {
  const play = { cycleId: String(Date.now()), requestedTokens: 0, requestedXp: 0, ...args };
  const idemId = activityTxnId(play.heroId, play.activityType, play.activityId, play.cycleId);
  return run('recordActivity', play, {
    idemId,
    optimistic: {
      heroId: play.heroId,
      txnId: idemId,
      deltas: { [CURRENCIES.HABIT_TOKENS]: play.requestedTokens, [CURRENCIES.HERO_XP]: play.requestedXp }
    }
  });
}

/**
 * Execute a ledger Cloud Function action.
 *
 * Options:
 * - code: override household code
 * - idemId: deterministic idempotency key (enables persistent outbox retry on network error)
 * - queueOnNetworkError: boolean (default true when idemId is provided)
 * - optimistic: { heroId, deltas, txnId } (auto-applied before call, cleared on non-network rejection)
 * - timeoutMs: optional upper bound in milliseconds before rejecting with deadline-exceeded
 * - queueKey: optional hero/lane serialization key (defaults to args.heroId or optimistic.heroId;
 *   omitted/null for non-hero auth actions so they are not blocked by hero money queues)
 */
export async function run(action, args = {}, opts = {}) {
  if (action === 'play') return _runPlayReward(args);
  const code = String(opts.code || args.code || _activeHouseholdCode || '').trim().toUpperCase();
  const idemId = opts.idemId || args.activityId || args.clientTxnId || null;
  const queueOnNetworkError = opts.queueOnNetworkError !== undefined ? Boolean(opts.queueOnNetworkError) : Boolean(idemId);
  const queueKey = _resolveQueueKey(args, opts);

  if (opts.optimistic && opts.optimistic.heroId && opts.optimistic.deltas) {
    walletService.applyOptimistic(
      opts.optimistic.heroId,
      opts.optimistic.deltas,
      opts.optimistic.txnId || idemId
    );
  }

  const payload = { action, code, args };
  const invoke = () => _invokeCallable(payload, { timeoutMs: opts.timeoutMs });

  try {
    const data = queueKey
      ? await _enqueueScheduledCall(queueKey, invoke)
      : await invoke();
    // Nothing was added, so no wallet update will come to replace what the app showed.
    if (data?.alreadyDone && opts.optimistic?.heroId) {
      walletService.clearOptimistic(opts.optimistic.heroId, opts.optimistic.txnId || idemId);
    }
    return data;
  } catch (err) {
    if (queueOnNetworkError && idemId && _isNetworkError(err)) {
      _enqueueOutbox({
        action,
        code,
        args,
        idemId,
        firstAttemptAt: Date.now()
      });
      return { queued: true, idemId };
    }
    if (opts.optimistic && opts.optimistic.heroId) {
      walletService.clearOptimistic(opts.optimistic.heroId, opts.optimistic.txnId || idemId);
    }
    if (!opts.silent) _reportRunError(action, err);
    throw err;
  }
}

/**
 * Flush queued outbox mutations in FIFO order.
 * Discards entries older than 24 hours and notifies via onOutboxExpired.
 */
export async function flushOutbox(nowMs = Date.now()) {
  if (_flushing) return { flushed: 0, remaining: readOutbox().length, expired: 0 };
  const entries = readOutbox();
  if (entries.length === 0) return { flushed: 0, remaining: 0, expired: 0 };

  _flushing = true;
  let flushed = 0;
  let expired = 0;
  const remaining = [];

  try {
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (nowMs - (Number(entry.firstAttemptAt) || 0) > OUTBOX_MAX_AGE_MS) {
        expired++;
        const expiredErr = new Error('Outbox entry expired after 24 hours');
        expiredErr.code = 'outbox-expired';
        reportError(expiredErr, {
          service: 'ledgerClient',
          op: `flushOutbox.expired.${_safeOpSegment(entry?.action)}`,
          severity: 'error',
          code: 'outbox-expired'
        });
        if (typeof _outboxExpiredHandler === 'function') {
          try { _outboxExpiredHandler(entry, { reported: true }); } catch (cbErr) { ignoreExpectedError('ledger_outbox_expired_callback', cbErr); }
        }
        continue;
      }

      try {
        await _invokeCallable({
          action: entry.action,
          code: entry.code,
          args: entry.args
        });
        flushed++;
      } catch (err) {
        if (_isNetworkError(err)) {
          // Preserve FIFO order: keep this entry and all subsequent ones
          remaining.push(entry, ...entries.slice(i + 1));
          break;
        }
        // Deterministic server rejection (e.g., already processed / invalid) — drop entry
        console.warn('[ledgerClient] dropping rejected outbox entry:', entry.action, err?.code || err?.message);
        const isBenignPurchaseRace = entry.action === 'purchase' && /already owns one-time item/i.test(String(err?.message || ''));
        if (!isBenignPurchaseRace) {
          reportError(err, {
            service: 'ledgerClient',
            op: `flushOutbox.rejected.${_safeOpSegment(entry?.action)}`,
            severity: 'error',
            code: err?.code
          });
        }
        _reportRunError(entry.action, err, { reported: !isBenignPurchaseRace });
      }
    }
    // Keep anything queued while this flush was waiting on the server.
    remaining.push(...readOutbox().filter((e) => !entries.some((x) => x.idemId === e.idemId && x.action === e.action)));
    _writeOutbox(remaining);
  } finally {
    _flushing = false;
  }

  return { flushed, remaining: remaining.length, expired };
}

/**
 * S1: Join household membership on every app start (both legacy and authoritative modes).
 * Already-enrolled devices and verified Google parents refresh membership without an invite token.
 */
export async function joinHouseholdOnStart(code, deviceId = '', deviceLabel = 'Hero Device', inviteToken = '') {
  // Never join a retired shared household (or a malformed code); the Function refuses it too.
  const normalized = usableHouseholdCode(String(code || ''));
  if (!normalized) return null;
  setActiveHouseholdCode(normalized);
  _ensureAutoFlushListeners();
  const cleanInvite = String(inviteToken || '').trim();
  const args = cleanInvite
    ? { deviceId, deviceLabel, inviteToken: cleanInvite }
    : { deviceId, deviceLabel };
  try {
    return await run('joinHousehold', args, { code: normalized, queueOnNetworkError: false, silent: true });
  } catch (err) {
    if (err?.details?.reason === 'device_revoked') return { joined: false, revoked: true };
    _reportRunError('joinHousehold', err);
    // Non-fatal in legacy mode or offline start; will retry next open
    console.warn('[ledgerClient] joinHouseholdOnStart notice:', err?.code || err?.message);
    reportError(err, { service: 'ledgerClient', op: 'joinHouseholdOnStart', severity: 'warning', code: err?.code });
    return null;
  }
}

/**
 * Interactive device pairing: calls joinHousehold (passing inviteToken when supplied)
 * and surfaces server errors (such as permission-denied for missing/expired invite tokens).
 */
export async function joinHouseholdWithInvite(code, inviteToken = '', deviceId = '', deviceLabel = 'Hero Device', timeoutMs = 0) {
  const normalized = usableHouseholdCode(String(code || ''));
  if (!normalized) {
    const err = new Error('Invalid household code');
    err.code = 'invalid-argument';
    throw err;
  }
  setActiveHouseholdCode(normalized);
  _ensureAutoFlushListeners();
  const cleanInvite = String(inviteToken || '').trim();
  const args = cleanInvite
    ? { deviceId, deviceLabel, inviteToken: cleanInvite }
    : { deviceId, deviceLabel };
  return await run('joinHousehold', args, { code: normalized, queueOnNetworkError: false, silent: true, timeoutMs });
}

/**
 * Parent-session-gated action to mint a short-lived, single-use invite token for pairing a new device.
 */
export async function createInviteToken(code = '', opts = {}) {
  const normalized = String(code || _activeHouseholdCode || '').trim().toUpperCase();
  const args = {};
  if (opts && Number.isFinite(Number(opts.ttlMs))) {
    args.ttlMs = Number(opts.ttlMs);
  }
  return await run('createInviteToken', args, { code: normalized, queueOnNetworkError: false, silent: true });
}

/**
 * Parent-session-gated action to immediately invalidate all active invite tokens for the household.
 */
export async function revokeInviteTokens(code = '') {
  const normalized = String(code || _activeHouseholdCode || '').trim().toUpperCase();
  return await run('revokeInviteTokens', {}, { code: normalized, queueOnNetworkError: false, silent: true });
}

/**
 * Kid emoji answer to a parent message (`households/{code}/kid_messages/{messageId}`).
 * Uses a deterministic idempotency key so offline/network failures queue in `ledger_outbox_v1`
 * and retry automatically when connectivity returns without losing the child's tap.
 */
export async function replyToMessage({ messageId, heroId, reply } = {}, opts = {}) {
  const cleanMessageId = String(messageId || '').trim();
  const cleanHeroId = String(heroId || '').trim();
  const cleanReply = String(reply || '').trim();
  if (!cleanMessageId || !cleanHeroId || !Object.prototype.hasOwnProperty.call(MESSAGE_REPLIES, cleanReply)) {
    const err = new Error('Invalid message reply arguments');
    err.code = 'invalid-argument';
    throw err;
  }
  _ensureAutoFlushListeners();
  const idemId = opts.idemId || `reply:${cleanMessageId}:${cleanHeroId}`;
  return await run(
    'replyToMessage',
    { messageId: cleanMessageId, heroId: cleanHeroId, reply: cleanReply },
    {
      ...opts,
      idemId,
      queueOnNetworkError: opts.queueOnNetworkError !== undefined ? Boolean(opts.queueOnNetworkError) : true
    }
  );
}

function _isOfflineOrNetworkError(err) {
  const code = String(err?.code || '').replace(/^firestore\//, '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  if (NETWORK_ERROR_CODES.has(code) || code === 'unavailable' || code === 'deadline-exceeded') return true;
  if (code === 'failed-precondition' && msg.includes('offline')) return true;
  if (msg.includes('offline') || msg.includes('network') || msg.includes('failed to fetch')) return true;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return false;
}

function _queuePendingProfileWrite(code, heroId, fields, counters, firestoreOverride, firestoreModOverride) {
  const key = `${code}:${heroId}`;
  const prev = _pendingProfileWrites.get(key);
  if (!prev) {
    _pendingProfileWrites.set(key, {
      code,
      heroId,
      fields: { ...fields },
      counters: { ...counters },
      firestoreOverride,
      firestoreModOverride
    });
    return;
  }
  const { merged } = mergeHeroProfile(fields, prev.fields, {
    patchOnly: false,
    preferLocal: true,
    excludeLedgerKeys: true
  });
  const nextCounters = { ...prev.counters };
  for (const [k, delta] of Object.entries(counters || {})) {
    nextCounters[k] = (Number(nextCounters[k]) || 0) + (Number(delta) || 0);
  }
  _pendingProfileWrites.set(key, {
    code,
    heroId,
    fields: merged,
    counters: nextCounters,
    firestoreOverride: firestoreOverride || prev.firestoreOverride,
    firestoreModOverride: firestoreModOverride || prev.firestoreModOverride
  });
}

export function getPendingProfileWriteCount() {
  return _pendingProfileWrites.size;
}

export async function flushPendingProfileWrites() {
  if (_flushingProfileWrites || _pendingProfileWrites.size === 0) return { flushed: 0, remaining: _pendingProfileWrites.size };
  _flushingProfileWrites = true;
  let flushed = 0;
  try {
    const entries = Array.from(_pendingProfileWrites.entries());
    for (const [key] of entries) {
      _pendingProfileWrites.delete(key);
    }
    const workerCount = Math.min(entries.length, Math.max(1, _maxConcurrentCalls));
    let nextIndex = 0;
    const runWorker = async () => {
      while (nextIndex < entries.length) {
        const item = entries[nextIndex][1];
        nextIndex += 1;
        try {
          const ok = await updateHeroProfileFields(
            item.code,
            item.heroId,
            item.fields,
            item.counters,
            item.firestoreOverride,
            item.firestoreModOverride
          );
          if (ok) flushed += 1;
        } catch (err) {
          reportError(err, {
            service: 'ledgerClient',
            op: 'flushPendingProfileWrites.heroUpdate',
            severity: 'error',
            code: err?.code
          });
        }
      }
    };
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  } finally {
    _flushingProfileWrites = false;
  }
  return { flushed, remaining: _pendingProfileWrites.size };
}

/**
 * Field-level hero profile update on households/{code}/heroes/{heroId}.
 * Uses Firestore runTransaction for mergeable/stamped fields so concurrent edits
 * across devices converge deterministically, and increment() for counters.
 * Retries merged local state automatically when connectivity returns if offline.
 */
export async function updateHeroProfileFields(code, heroId, fields = {}, counters = {}, firestoreOverride = null, firestoreModOverride = null) {
  const normalized = String(code || _activeHouseholdCode || '').trim().toUpperCase();
  if (!normalized || !heroId) return false;

  const patch = {};
  for (const [k, v] of Object.entries(fields || {})) {
    if (v === undefined || LEDGER_HERO_KEY_SET.has(k)) continue;
    if (k === 'profileFieldStamps') {
      const clean = sanitizeProfileFieldStamps(v);
      if (Object.keys(clean).length > 0) patch.profileFieldStamps = clean;
      continue;
    }
    patch[k] = v;
  }
  const cleanCounters = {};
  for (const [k, delta] of Object.entries(counters || {})) {
    if (LEDGER_HERO_KEY_SET.has(k)) continue;
    const n = Number(delta);
    if (Number.isFinite(n) && n !== 0) {
      cleanCounters[k] = n;
    }
  }
  if (Object.keys(patch).length === 0 && Object.keys(cleanCounters).length === 0) return false;

  let firestoreMod = firestoreModOverride;
  let fb;
  try {
    [firestoreMod, fb] = await Promise.all([
      firestoreMod ? Promise.resolve(firestoreMod) : import('firebase/firestore'),
      firestoreOverride ? Promise.resolve(null) : _loadFirebaseConfig()
    ]);
  } catch (err) {
    console.warn('[ledgerClient] Firestore SDK unavailable for profile update:', err?.message || err);
    reportError(err, { service: 'ledgerClient', op: 'updateHeroProfileFields.sdkLoad', severity: 'error', code: err?.code });
    if (_isOfflineOrNetworkError(err)) {
      _queuePendingProfileWrite(normalized, heroId, patch, cleanCounters, firestoreOverride, firestoreModOverride);
      _ensureAutoFlushListeners();
    }
    return false;
  }
  const activeDb = firestoreOverride || (fb?.isFirebaseAvailable ? fb.db : null);
  if (!activeDb || typeof firestoreMod?.doc !== 'function') return false;

  const heroRef = firestoreMod.doc(activeDb, 'households', normalized, 'heroes', heroId);
  const useTransaction = hasTransactionalProfileFields(patch) && typeof firestoreMod.runTransaction === 'function';

  try {
    if (useTransaction) {
      await firestoreMod.runTransaction(activeDb, async (tx) => {
        const snap = await tx.get(heroRef);
        const remoteData = (snap && typeof snap.exists === 'function')
          ? (snap.exists() ? (snap.data() || {}) : {})
          : (typeof snap?.data === 'function' ? (snap.data() || {}) : {});
        const { merged } = mergeHeroProfile(patch, remoteData, {
          patchOnly: true,
          preferLocal: true,
          excludeLedgerKeys: true
        });
        const txPatch = {};
        for (const [k, v] of Object.entries(merged)) {
          if (v === undefined || LEDGER_HERO_KEY_SET.has(k)) continue;
          if (k === 'profileFieldStamps') {
            const clean = sanitizeProfileFieldStamps(v);
            if (Object.keys(clean).length > 0) txPatch.profileFieldStamps = clean;
            continue;
          }
          txPatch[k] = v;
        }
        for (const [k, n] of Object.entries(cleanCounters)) {
          txPatch[k] = typeof firestoreMod.increment === 'function' ? firestoreMod.increment(n) : n;
        }
        if (Object.keys(txPatch).length === 0) return;
        tx.update(heroRef, txPatch);
      });
      return true;
    }

    if (typeof firestoreMod.updateDoc !== 'function') return false;
    const directPatch = { ...patch };
    for (const [k, n] of Object.entries(cleanCounters)) {
      directPatch[k] = typeof firestoreMod.increment === 'function' ? firestoreMod.increment(n) : n;
    }
    if (Object.keys(directPatch).length === 0) return false;
    // Security rule requires `request.resource.data.id == heroId` (already on doc, safe to preserve)
    await firestoreMod.updateDoc(heroRef, directPatch);
    return true;
  } catch (err) {
    if (_isOfflineOrNetworkError(err)) {
      _queuePendingProfileWrite(normalized, heroId, patch, cleanCounters, firestoreOverride, firestoreModOverride);
      _ensureAutoFlushListeners();
      return false;
    }
    throw err;
  }
}

/** Screen minutes this device couldn't send yet. The file is only loaded on a device that has counted some. */
function _sendScreenMinutes() {
  if (!_getStorage()?.getItem('screen_minutes_v1')) return;
  import('./screenMinutes.js')
    .then((mod) => mod.sendScreenMinutes())
    .catch((err) => ignoreExpectedError('screen minutes chunk unavailable offline', err));
}

function _ensureAutoFlushListeners() {
  if (_initializedListeners) return;
  _initializedListeners = true;
  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
      flushOutbox().catch((err) => reportError(err, { service: 'ledgerClient', op: 'flushOutbox.online' }));
      flushPendingProfileWrites().catch((err) => reportError(err, { service: 'ledgerClient', op: 'flushPendingProfileWrites.online' }));
      _sendScreenMinutes();
    });
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        flushOutbox().catch((err) => reportError(err, { service: 'ledgerClient', op: 'flushOutbox.visibilitychange' }));
        flushPendingProfileWrites().catch((err) => reportError(err, { service: 'ledgerClient', op: 'flushPendingProfileWrites.visibilitychange' }));
      }
    });
  }
  walletService.subscribe((evt) => {
    if (evt.status === 'live') {
      flushOutbox().catch((err) => reportError(err, { service: 'ledgerClient', op: 'flushOutbox.walletLive' }));
      flushPendingProfileWrites().catch((err) => reportError(err, { service: 'ledgerClient', op: 'flushPendingProfileWrites.walletLive' }));
      _sendScreenMinutes();
    }
  });
}

export function _setFirebaseLoaderForTest(fn) {
  _firebaseBundlePromise = null;
  _firebaseConfigLoader = typeof fn === 'function' ? fn : () => import('../config/firebase.js');
}

export function _resetForTest() {
  _activeHouseholdCode = null;
  _callableOverride = null;
  _flushing = false;
  _flushingProfileWrites = false;
  _pendingProfileWrites.clear();
  _outboxExpiredHandler = null;
  _firebaseBundlePromise = null;
  _firebaseConfigLoader = () => import('../config/firebase.js');
  _schedulerGeneration += 1;
  _maxConcurrentCalls = DEFAULT_MAX_CONCURRENT_LEDGER_CALLS;
  _inFlightCount = 0;
  _activeHeroKeys.clear();
  _heroQueues.clear();
  _readyHeroKeys.length = 0;
  _notifyIdleWaitersIfIdle();
  const storage = _getStorage();
  if (storage) storage.removeItem(OUTBOX_STORAGE_KEY);
}

export const ledgerClient = {
  OUTBOX_STORAGE_KEY,
  OUTBOX_MAX_AGE_MS,
  DEFAULT_MAX_CONCURRENT_LEDGER_CALLS,
  setActiveHouseholdCode,
  getActiveHouseholdCode,
  setCallableForTest,
  setMaxConcurrentCallsForTest,
  getMaxConcurrentCalls,
  whenIdleForTest,
  onOutboxExpired,
  onRunError,
  readOutbox,
  run,
  flushOutbox,
  flushPendingProfileWrites,
  getPendingProfileWriteCount,
  joinHouseholdOnStart,
  joinHouseholdWithInvite,
  createInviteToken,
  revokeInviteTokens,
  replyToMessage,
  updateHeroProfileFields,
  _setFirebaseLoaderForTest,
  _resetForTest
};

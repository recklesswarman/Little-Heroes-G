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

let _activeHouseholdCode = null;
let _callableOverride = null;
let _flushing = false;
let _outboxExpiredHandler = null;
let _runErrorHandler = null;
let _initializedListeners = false;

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

async function _invokeCallable(payload) {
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
  const fn = functionsMod.httpsCallable(fnInstance, 'ledger');
  const res = await fn(tracedPayload);
  return res?.data;
}

/**
 * Execute a ledger Cloud Function action.
 *
 * Options:
 * - code: override household code
 * - idemId: deterministic idempotency key (enables persistent outbox retry on network error)
 * - queueOnNetworkError: boolean (default true when idemId is provided)
 * - optimistic: { heroId, deltas, txnId } (auto-applied before call, cleared on non-network rejection)
 */
export async function run(action, args = {}, opts = {}) {
  const code = String(opts.code || args.code || _activeHouseholdCode || '').trim().toUpperCase();
  const idemId = opts.idemId || args.activityId || args.clientTxnId || null;
  const queueOnNetworkError = opts.queueOnNetworkError !== undefined ? Boolean(opts.queueOnNetworkError) : Boolean(idemId);

  if (opts.optimistic && opts.optimistic.heroId && opts.optimistic.deltas) {
    walletService.applyOptimistic(
      opts.optimistic.heroId,
      opts.optimistic.deltas,
      opts.optimistic.txnId || idemId
    );
  }

  const payload = { action, code, args };

  try {
    const data = await _invokeCallable(payload);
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
    return await run('joinHousehold', args, { code: normalized, queueOnNetworkError: false });
  } catch (err) {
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
export async function joinHouseholdWithInvite(code, inviteToken = '', deviceId = '', deviceLabel = 'Hero Device') {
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
  return await run('joinHousehold', args, { code: normalized, queueOnNetworkError: false, silent: true });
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
 * Field-level hero profile update on households/{code}/heroes/{heroId}.
 * Writes ONLY changed fields and uses Firestore increment() for counters so
 * concurrent edits on two devices never overwrite each other.
 */
export async function updateHeroProfileFields(code, heroId, fields = {}, counters = {}, firestoreOverride = null) {
  const normalized = String(code || _activeHouseholdCode || '').trim().toUpperCase();
  if (!normalized || !heroId) return false;
  let firestoreMod;
  let fb;
  try {
    [firestoreMod, fb] = await Promise.all([
      import('firebase/firestore'),
      firestoreOverride ? Promise.resolve(null) : _loadFirebaseConfig()
    ]);
  } catch (err) {
    console.warn('[ledgerClient] Firestore SDK unavailable for profile update:', err?.message || err);
    reportError(err, { service: 'ledgerClient', op: 'updateHeroProfileFields.sdkLoad', severity: 'error', code: err?.code });
    return false;
  }
  const activeDb = firestoreOverride || (fb?.isFirebaseAvailable ? fb.db : null);
  if (!activeDb || typeof firestoreMod.doc !== 'function' || typeof firestoreMod.updateDoc !== 'function') return false;

  const patch = {};
  for (const [k, v] of Object.entries(fields || {})) {
    if (v !== undefined) patch[k] = v;
  }
  for (const [k, delta] of Object.entries(counters || {})) {
    const n = Number(delta);
    if (Number.isFinite(n) && n !== 0) {
      patch[k] = typeof firestoreMod.increment === 'function' ? firestoreMod.increment(n) : n;
    }
  }
  if (Object.keys(patch).length === 0) return false;
  // Security rule requires `request.resource.data.id == heroId` (already on doc, safe to preserve)
  await firestoreMod.updateDoc(firestoreMod.doc(activeDb, 'households', normalized, 'heroes', heroId), patch);
  return true;
}

function _ensureAutoFlushListeners() {
  if (_initializedListeners) return;
  _initializedListeners = true;
  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
      flushOutbox().catch((err) => reportError(err, { service: 'ledgerClient', op: 'flushOutbox.online' }));
    });
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        flushOutbox().catch((err) => reportError(err, { service: 'ledgerClient', op: 'flushOutbox.visibilitychange' }));
      }
    });
  }
  walletService.subscribe((evt) => {
    if (evt.status === 'live') {
      flushOutbox().catch((err) => reportError(err, { service: 'ledgerClient', op: 'flushOutbox.walletLive' }));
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
  _outboxExpiredHandler = null;
  _firebaseBundlePromise = null;
  _firebaseConfigLoader = () => import('../config/firebase.js');
  const storage = _getStorage();
  if (storage) storage.removeItem(OUTBOX_STORAGE_KEY);
}

export const ledgerClient = {
  OUTBOX_STORAGE_KEY,
  OUTBOX_MAX_AGE_MS,
  setActiveHouseholdCode,
  getActiveHouseholdCode,
  setCallableForTest,
  onOutboxExpired,
  onRunError,
  readOutbox,
  run,
  flushOutbox,
  joinHouseholdOnStart,
  joinHouseholdWithInvite,
  createInviteToken,
  revokeInviteTokens,
  updateHeroProfileFields,
  _setFirebaseLoaderForTest,
  _resetForTest
};

/**
 * src/services/walletService.js
 *
 * Phase 3: Real-time Firestore listener and optimistic overlay manager for the
 * authoritative double-entry ledger.
 *
 * - Keeps `ledgerMode` ('legacy' | 'migrating' | 'authoritative'); defaults to 'legacy'.
 * - In authoritative mode, attaches onSnapshot listeners to:
 *     households/{code}/wallets
 *     households/{code}/approval_requests (where status == 'pending')
 *     households/{code}/inventory
 *     households/{code}/heroes
 *     households/{code}/members
 * - Enforces version monotonicity on wallets (incoming.version >= current.version).
 * - Tracks connection freshness ('idle' | 'connecting' | 'live' | 'reconnecting' | 'stale').
 * - Applies non-persisted optimistic balance overlays that clear on server convergence or error.
 */

import { CURRENCIES } from '../../shared/ledger/currencies.js';
import { reportError, ignoreExpectedError } from './telemetryService.js';
import { streamLifecycleMonitor } from './streamLifecycleMonitor.js';

let _firestoreMod = null;
let _firebaseCfg = null;
let _firestoreLoadPromise = null;

async function _ensureFirestoreLoaded() {
  if (_firestoreMod && (_firestoreOverride || _firebaseCfg)) {
    return { firestoreMod: _firestoreMod, fb: _firebaseCfg };
  }
  if (!_firestoreLoadPromise) {
    _firestoreLoadPromise = Promise.all([
      import('firebase/firestore'),
      import('../config/firebase.js')
    ]).then(([fsMod, fbMod]) => {
      _firestoreMod = fsMod;
      _firebaseCfg = fbMod;
      return { firestoreMod: fsMod, fb: fbMod };
    }).catch((err) => {
      _firestoreLoadPromise = null;
      console.warn('[walletService] Firestore lazy load notice:', err?.message || err);
      return { firestoreMod: null, fb: null };
    });
  }
  return _firestoreLoadPromise;
}

let _ledgerMode = 'legacy'; // 'legacy' | 'migrating' | 'authoritative'
let _householdCode = null;
let _status = 'idle'; // 'idle' | 'connecting' | 'live' | 'reconnecting' | 'stale'
let _hasServerWalletSnapshot = false;
let _hasServerApprovalSnapshot = false;
let _hasServerInventorySnapshot = false;

const _walletsById = new Map();       // heroId -> wallet doc
const _pendingApprovals = new Map();  // approvalId -> approval doc
const _optimisticApprovals = new Map(); // txnId -> { txnId, approval, createdAt }
const _inventoryByKey = new Map();    // `${heroId}__${itemId}` -> inventory doc
const _heroesById = new Map();        // heroId -> hero profile doc
const _membersByUid = new Map();      // uid -> member doc
const _overlaysByHero = new Map();    // heroId -> Array<{ txnId, deltas, createdAt }>
const _listeners = new Set();

let _unsubs = [];
let _streamHandles = [];
let _onlineHandler = null;
let _visibilityHandler = null;
let _firestoreOverride = null;
let _firestoreApiOverride = null;
const _fs = () => _firestoreApiOverride || _firestoreMod;
let _beforeReconnectFn = null;
let _startToken = 0;

const WALLET_REFRESH_COOLDOWN_MS = 15 * 1000;
let _refreshInFlight = null;
let _refreshInFlightForce = false;
let _lastRefreshAt = 0;
let _nowFn = () => Date.now();

export function getLedgerMode() {
  return _ledgerMode;
}

export function isLegacyLedger() {
  return _ledgerMode === 'legacy';
}

export function isAuthoritativeLedger() {
  return _ledgerMode === 'authoritative';
}

export function setLedgerMode(mode) {
  const normalized = (mode === 'authoritative' || mode === 'migrating') ? mode : 'legacy';
  if (_ledgerMode !== normalized) {
    _ledgerMode = normalized;
    _notify();
  }
}

export function getStatus() {
  return _status;
}

export function hasServerSnapshot() {
  return _hasServerWalletSnapshot;
}

export function subscribe(fn) {
  if (typeof fn !== 'function') return () => {};
  _listeners.add(fn);
  return () => _listeners.delete(fn);
}

function _notify() {
  for (const fn of _listeners) {
    try {
      fn({
        ledgerMode: _ledgerMode,
        status: _status,
        hasServerSnapshot: _hasServerWalletSnapshot,
        householdCode: _householdCode
      });
    } catch (err) {
      console.warn('[walletService] subscriber error:', err?.message || err);
    }
  }
}

/**
 * Ingest a wallet document with strict version monotonicity.
 * Never overwrites a newer wallet version with an older one.
 */
export function ingestWalletDoc(heroId, incoming) {
  if (!heroId || !incoming) return false;
  const current = _walletsById.get(heroId);
  const incomingVer = Number(incoming.version) || 0;
  const currentVer = current ? (Number(current.version) || 0) : -1;
  if (incomingVer < currentVer) {
    return false;
  }
  _walletsById.set(heroId, { ...incoming });

  // Clear converged optimistic overlays
  const overlays = _overlaysByHero.get(heroId);
  if (overlays && overlays.length > 0) {
    const remaining = overlays.filter((ov) => {
      if (incoming.lastTxnId && ov.txnId && incoming.lastTxnId === ov.txnId) {
        return false;
      }
      if (ov.baseVersion !== undefined && incomingVer > ov.baseVersion) {
        return false;
      }
      return true;
    });
    if (remaining.length === 0) {
      _overlaysByHero.delete(heroId);
    } else {
      _overlaysByHero.set(heroId, remaining);
    }
  }
  return true;
}

export function getWallet(heroId) {
  if (!heroId) return null;
  return _walletsById.get(heroId) || null;
}

export function getEffectiveWallet(heroId) {
  const w = getWallet(heroId);
  if (!w) return null;
  const overlays = _overlaysByHero.get(heroId);
  if (!overlays || overlays.length === 0) return w;

  const balances = {
    ...(w.balances || {}),
    [CURRENCIES.GOLD_POINTS]: Math.max(0, Math.trunc((Number(w.balances?.[CURRENCIES.GOLD_POINTS]) || 0) + _overlayDeltaFor(heroId, CURRENCIES.GOLD_POINTS, null))),
    [CURRENCIES.HABIT_TOKENS]: Math.max(0, Math.trunc((Number(w.balances?.[CURRENCIES.HABIT_TOKENS]) || 0) + _overlayDeltaFor(heroId, CURRENCIES.HABIT_TOKENS, null))),
    [CURRENCIES.HERO_XP]: Math.max(0, Math.trunc((Number(w.balances?.[CURRENCIES.HERO_XP]) || 0) + _overlayDeltaFor(heroId, CURRENCIES.HERO_XP, null)))
  };

  const pets = {};
  const petIds = new Set(Object.keys(w.pets || {}));
  for (const ov of overlays) {
    for (const key of Object.keys(ov.deltas || {})) {
      if (key.startsWith(`${CURRENCIES.PET_SPARKS}:`) || key.startsWith(`${CURRENCIES.PET_XP}:`)) {
        const pid = key.slice(key.indexOf(':') + 1);
        if (pid) petIds.add(pid);
      }
    }
  }
  for (const pid of petIds) {
    const basePet = w.pets?.[pid] || { PET_SPARKS: 0, PET_XP: 0, level: 1 };
    const sparksDelta = _overlayDeltaFor(heroId, CURRENCIES.PET_SPARKS, pid);
    const xpDelta = _overlayDeltaFor(heroId, CURRENCIES.PET_XP, pid);
    pets[pid] = {
      ...basePet,
      PET_SPARKS: Math.max(0, Math.trunc((Number(basePet.PET_SPARKS) || 0) + sparksDelta)),
      PET_XP: Math.max(0, Math.trunc((Number(basePet.PET_XP) || 0) + xpDelta))
    };
  }

  return {
    ...w,
    balances,
    pets
  };
}

export function getAllWallets() {
  const out = {};
  for (const [k, v] of _walletsById.entries()) {
    out[k] = v;
  }
  return out;
}

export function getHeroProfile(heroId) {
  if (!heroId) return null;
  return _heroesById.get(heroId) || null;
}

export function getAllHeroProfiles() {
  return Array.from(_heroesById.values());
}

function _approvalMatchesServer(optApproval, serverReq) {
  if (!optApproval || !serverReq) return false;
  if (optApproval.earnTxnId && serverReq.earnTxnId && optApproval.earnTxnId === serverReq.earnTxnId) return true;
  if (optApproval.requestId && serverReq.requestId && optApproval.requestId === serverReq.requestId) return true;
  if (optApproval.id && serverReq.id && optApproval.id === serverReq.id) return true;
  const optHero = optApproval.heroId || optApproval.kidId;
  const srvHero = serverReq.heroId || serverReq.kidId;
  if (optHero && srvHero && optHero === srvHero && serverReq.status === 'pending') {
    if (optApproval.lockKey && serverReq.lockKey && optApproval.lockKey === serverReq.lockKey) return true;
    if (optApproval.taskId && serverReq.taskId && optApproval.taskId === serverReq.taskId) return true;
  }
  return false;
}

function _reconcileOptimisticApprovals() {
  if (_optimisticApprovals.size === 0) return;
  const serverList = Array.from(_pendingApprovals.values());
  for (const [txnId, entry] of _optimisticApprovals.entries()) {
    if (serverList.some((srv) => _approvalMatchesServer(entry.approval, srv))) {
      _optimisticApprovals.delete(txnId);
    }
  }
}

export function applyOptimisticApproval(approval, txnId) {
  if (!approval || typeof approval !== 'object') return;
  const key = txnId || approval.earnTxnId || approval.requestId || approval.id || `opt_req_${Date.now()}`;
  _optimisticApprovals.set(key, {
    txnId: key,
    approval: { ...approval },
    createdAt: Date.now()
  });
  _notify();
}

export function clearOptimisticApproval(txnId) {
  if (!txnId) {
    if (_optimisticApprovals.size === 0) return;
    _optimisticApprovals.clear();
    _notify();
    return;
  }
  let removed = false;
  if (_optimisticApprovals.delete(txnId)) {
    removed = true;
  } else {
    for (const [key, entry] of _optimisticApprovals.entries()) {
      if (entry.approval?.id === txnId || entry.approval?.requestId === txnId) {
        _optimisticApprovals.delete(key);
        removed = true;
      }
    }
  }
  if (removed) _notify();
}

export function getPendingApprovals() {
  const serverList = Array.from(_pendingApprovals.values());
  if (_optimisticApprovals.size === 0) return serverList;
  const out = [...serverList];
  for (const entry of _optimisticApprovals.values()) {
    if (!serverList.some((srv) => _approvalMatchesServer(entry.approval, srv))) {
      out.unshift(entry.approval);
    }
  }
  return out;
}

export function getMembers() {
  return Array.from(_membersByUid.values());
}

export function getInventoryForHero(heroId) {
  if (!heroId) return [];
  const prefix = `${heroId}__`;
  const items = [];
  for (const [docId, item] of _inventoryByKey.entries()) {
    if (docId.startsWith(prefix) || item.heroId === heroId) {
      items.push(item);
    }
  }
  return items;
}

export function heroOwnsItem(heroId, kind, itemId) {
  if (!heroId || !itemId) return false;
  const key = `${heroId}__${itemId}`;
  const doc = _inventoryByKey.get(key);
  if (!doc) return false;
  if (kind && doc.kind && doc.kind !== kind) return false;
  // The ledger writes `qty`; `quantity` is only on older test fixtures.
  return (Number(doc.qty ?? doc.quantity) || 0) > 0;
}

export function hasPendingLock(heroId, lockKey) {
  if (!heroId || !lockKey) return false;
  for (const req of _pendingApprovals.values()) {
    if (req.heroId === heroId && req.status === 'pending') {
      if (req.lockKey === lockKey || req.taskId === lockKey || req.habitId === lockKey || req.activityId === lockKey) {
        return true;
      }
    }
  }
  return false;
}

export function needsRedo(heroId, lockKey) {
  const w = _walletsById.get(heroId);
  if (!w || !w.needsRedo || typeof w.needsRedo !== 'object') return false;
  return Boolean(w.needsRedo[lockKey]);
}

/**
 * Optimistic overlays:
 * deltas is an object mapping currency key (or `${currency}:${petId}`) -> integer delta.
 * Overlays are strictly in-memory and never persisted to localStorage.
 */
export function applyOptimistic(heroId, deltas, txnId) {
  if (!heroId || !deltas || typeof deltas !== 'object') return;
  const current = _walletsById.get(heroId);
  const baseVersion = current ? (Number(current.version) || 0) : 0;
  const list = _overlaysByHero.get(heroId) || [];
  // Deduplicate by txnId
  const filtered = txnId ? list.filter((ov) => ov.txnId !== txnId) : list;
  filtered.push({
    txnId: txnId || `opt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    deltas: { ...deltas },
    baseVersion,
    createdAt: Date.now()
  });
  _overlaysByHero.set(heroId, filtered);
  _notify();
}

export function clearOptimistic(heroId, txnId) {
  if (!heroId) return;
  if (!txnId) {
    _overlaysByHero.delete(heroId);
    for (const [key, entry] of _optimisticApprovals.entries()) {
      if ((entry.approval?.heroId || entry.approval?.kidId) === heroId) {
        _optimisticApprovals.delete(key);
      }
    }
    _notify();
    return;
  }
  const list = _overlaysByHero.get(heroId);
  if (list) {
    const remaining = list.filter((ov) => ov.txnId !== txnId);
    if (remaining.length === 0) {
      _overlaysByHero.delete(heroId);
    } else {
      _overlaysByHero.set(heroId, remaining);
    }
  }
  _optimisticApprovals.delete(txnId);
  _notify();
}

function _overlayDeltaFor(heroId, currency, petId) {
  const list = _overlaysByHero.get(heroId);
  if (!list || list.length === 0) return 0;
  const petKey = petId != null ? `${currency}:${petId}` : null;
  let sum = 0;
  for (const ov of list) {
    if (petKey && typeof ov.deltas[petKey] === 'number') {
      sum += ov.deltas[petKey];
    } else if (typeof ov.deltas[currency] === 'number') {
      sum += ov.deltas[currency];
    }
  }
  return sum;
}

/**
 * Authoritative balance reader.
 * - For EVOLUTION_SPARKS (display alias), reads active pet's PET_SPARKS.
 * - Returns null in authoritative mode before the first server snapshot arrives (so UI renders "…").
 */
export function balanceOf(heroId, currency, petId = null, fallbackHero = null) {
  if (isLegacyLedger()) {
    if (!fallbackHero) return 0;
    return _legacyBalanceOf(fallbackHero, currency, petId);
  }

  if (!_hasServerWalletSnapshot) {
    return null;
  }

  const w = _walletsById.get(heroId);
  if (!w) {
    return 0;
  }

  const resolvedCurrency = currency === 'EVOLUTION_SPARKS' ? CURRENCIES.PET_SPARKS : currency;
  let serverVal = 0;

  if (resolvedCurrency === CURRENCIES.GOLD_POINTS) {
    serverVal = Number(w.balances?.[CURRENCIES.GOLD_POINTS]) || 0;
  } else if (resolvedCurrency === CURRENCIES.HABIT_TOKENS) {
    serverVal = Number(w.balances?.[CURRENCIES.HABIT_TOKENS]) || 0;
  } else if (resolvedCurrency === CURRENCIES.HERO_XP) {
    serverVal = Number(w.balances?.[CURRENCIES.HERO_XP]) || 0;
  } else if (resolvedCurrency === CURRENCIES.PET_SPARKS) {
    const pid = petId != null ? String(petId) : String(fallbackHero?.activePetId || _heroesById.get(heroId)?.activePetId || '');
    serverVal = pid ? (Number(w.pets?.[pid]?.PET_SPARKS ?? w.petSparks?.[pid]) || 0) : 0;
  } else if (resolvedCurrency === CURRENCIES.PET_XP) {
    const pid = petId != null ? String(petId) : String(fallbackHero?.activePetId || _heroesById.get(heroId)?.activePetId || '');
    serverVal = pid ? (Number(w.pets?.[pid]?.PET_XP ?? w.petXp?.[pid]) || 0) : 0;
  }

  const delta = _overlayDeltaFor(heroId, resolvedCurrency, petId);
  return Math.max(0, Math.trunc(serverVal + delta));
}

export function availableGoldPoints(heroId, fallbackHero = null) {
  const total = balanceOf(heroId, CURRENCIES.GOLD_POINTS, null, fallbackHero);
  if (total === null) return null;
  if (isLegacyLedger()) return total;
  const w = _walletsById.get(heroId);
  const held = Number(w?.held?.[CURRENCIES.GOLD_POINTS]) || 0;
  return Math.max(0, total - held);
}

export function formatBalance(heroId, currency, petId = null, fallbackHero = null) {
  const val = balanceOf(heroId, currency, petId, fallbackHero);
  return val === null ? '…' : String(val);
}

function _legacyBalanceOf(hero, currency, petId) {
  if (!hero) return 0;
  if (currency === CURRENCIES.GOLD_POINTS) return Number(hero.points) || 0;
  if (currency === CURRENCIES.HABIT_TOKENS) return Number(hero.coins) || 0;
  if (currency === CURRENCIES.HERO_XP) return Number(hero.xp) || 0;
  if (currency === CURRENCIES.PET_SPARKS || currency === 'EVOLUTION_SPARKS') {
    const pid = petId != null ? String(petId) : String(hero.activePetId || '');
    if (pid && hero.petSparkMap && typeof hero.petSparkMap[pid] === 'number') {
      return hero.petSparkMap[pid];
    }
    return Number(hero.sparks) || Number(hero.evolutionSparks) || 0;
  }
  if (currency === CURRENCIES.PET_XP) {
    const pid = petId != null ? String(petId) : String(hero.activePetId || '');
    if (pid && hero.petXpMap && typeof hero.petXpMap[pid] === 'number') {
      return hero.petXpMap[pid];
    }
    return 0;
  }
  return 0;
}

function _areStreamHandlesHealthy() {
  if (_streamHandles.length === 0) return false;
  return _streamHandles.every((handle) => {
    const st = handle?.getState?.();
    return Boolean(st && st.status === 'active');
  });
}

/**
 * Trigger a one-shot server fetch of wallets on reconnect / tab resume.
 * Skips redundant server fetches when the live listener and all stream handles
 * are healthy, deduplicates concurrent calls, enforces a cooldown window, and
 * only notifies subscribers when wallet state or status actually changes.
 */
export async function refreshFromServer(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const force = Boolean(opts.force);
  if (!_householdCode) return;

  if (_refreshInFlight && (!force || _refreshInFlightForce)) {
    return _refreshInFlight;
  }

  const allHandlesHealthy = _areStreamHandlesHealthy();
  if (!force && _status === 'live' && allHandlesHealthy) {
    return;
  }

  const currentNow = _nowFn();
  if (!force && _lastRefreshAt > 0 && currentNow - _lastRefreshAt < WALLET_REFRESH_COOLDOWN_MS) {
    return;
  }

  if (!_firestoreApiOverride || !_firestoreOverride) {
    await _ensureFirestoreLoaded();
  }
  const activeDb = _firestoreOverride || (_firebaseCfg?.isFirebaseAvailable ? _firebaseCfg.db : null);
  const fsApi = _fs();
  if (!_householdCode || !activeDb || !fsApi || typeof fsApi.getDocsFromServer !== 'function' || typeof fsApi.collection !== 'function') return;

  if (_refreshInFlight && (!force || _refreshInFlightForce)) {
    return _refreshInFlight;
  }

  if (_status === 'reconnecting' || _status === 'stale' || _streamHandles.length === 0) {
    if (_streamHandles.length === 0) {
      _attachListeners(_householdCode, _startToken);
    } else {
      for (const handle of _streamHandles) {
        const st = handle.getState();
        if (st.status === 'circuit_open' || st.status === 'reconnecting') {
          handle.reconnectNow({ resetCircuit: true }).catch((err) => reportError(err, { service: 'walletService', op: 'reconnectNow.refresh' }));
        }
      }
    }
  }

  const requestCode = _householdCode;
  const requestToken = _startToken;
  const runRefresh = (async () => {
    try {
      const snap = await fsApi.getDocsFromServer(fsApi.collection(activeDb, 'households', requestCode, 'wallets'));
      if (_householdCode !== requestCode || _startToken !== requestToken) return;
      _lastRefreshAt = _nowFn();
      const prevStatus = _status;
      const prevHasServer = _hasServerWalletSnapshot;
      const prevWalletsSig = _mapSignature(_walletsById);
      const prevOverlaysSig = _mapSignature(_overlaysByHero);
      snap.forEach((docSnap) => {
        ingestWalletDoc(docSnap.id, docSnap.data());
      });
      _hasServerWalletSnapshot = true;
      _status = 'live';
      const changed =
        _status !== prevStatus ||
        _hasServerWalletSnapshot !== prevHasServer ||
        _mapSignature(_walletsById) !== prevWalletsSig ||
        _mapSignature(_overlaysByHero) !== prevOverlaysSig;
      if (changed) {
        _notify();
      }
    } catch (err) {
      console.warn('[walletService] refreshFromServer error:', err?.message || err);
    } finally {
      if (_refreshInFlight === runRefresh) {
        _refreshInFlight = null;
        _refreshInFlightForce = false;
      }
    }
  })();

  _refreshInFlight = runRefresh;
  _refreshInFlightForce = force;
  return runRefresh;
}

function _clearUnsubs() {
  for (const unsub of _unsubs) {
    try { unsub(); } catch (err) { ignoreExpectedError('wallet_unsubscribe', err); }
  }
  _unsubs = [];
  _streamHandles = [];
}

function _mapSignature(map) {
  if (!map || map.size === 0) return '[]';
  return JSON.stringify(
    Array.from(map.entries()).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  );
}

function _attachListeners(normalized, token) {
  if ((!_firestoreApiOverride && !_firestoreMod) || (!_firestoreOverride && !_firebaseCfg)) {
    _ensureFirestoreLoaded().then(() => {
      if (_startToken !== token || _householdCode !== normalized) return;
      if (_firestoreApiOverride || _firestoreMod) _attachListeners(normalized, token);
      else _notify();
    });
    return;
  }
  const activeDb = _firestoreOverride || (_firebaseCfg?.isFirebaseAvailable ? _firebaseCfg.db : null);
  const fsApi = _fs();
  if (
    !activeDb ||
    !fsApi ||
    typeof fsApi.collection !== 'function' ||
    typeof fsApi.onSnapshot !== 'function' ||
    typeof fsApi.getDocsFromServer !== 'function'
  ) {
    _notify();
    return;
  }

  const runBeforeReconnect = async () => {
    if (_householdCode !== normalized || _startToken !== token) return;
    if (typeof _beforeReconnectFn === 'function') {
      try {
        await _beforeReconnectFn(normalized);
      } catch (err) {
        console.warn('[walletService] beforeReconnect notice:', err?.code || err?.message || err);
      }
    }
  };

  const registerHandle = (handle) => {
    _streamHandles.push(handle);
    _unsubs.push(() => handle.stop());
  };

  // 1. Wallets listener
  const walletsRef = fsApi.collection(activeDb, 'households', normalized, 'wallets');
  registerHandle(
    streamLifecycleMonitor.superviseSnapshot('wallets', {
      attach: (onData, onErr) => fsApi.onSnapshot(walletsRef, { includeMetadataChanges: true }, onData, onErr),
      beforeReconnect: runBeforeReconnect,
      immediateFirstPermissionDenied: true,
      onSnapshot: (snap) => {
        if (_startToken !== token) return;
        const prevStatus = _status;
        const prevHasServer = _hasServerWalletSnapshot;
        const prevWalletsSig = _mapSignature(_walletsById);
        const prevOverlaysSig = _mapSignature(_overlaysByHero);
        const fromCache = Boolean(snap.metadata?.fromCache);
        snap.forEach((docSnap) => {
          ingestWalletDoc(docSnap.id, docSnap.data());
        });
        if (!fromCache) {
          _hasServerWalletSnapshot = true;
          _status = 'live';
        } else {
          _status = _hasServerWalletSnapshot ? 'stale' : 'connecting';
        }
        const changed =
          _status !== prevStatus ||
          _hasServerWalletSnapshot !== prevHasServer ||
          _mapSignature(_walletsById) !== prevWalletsSig ||
          _mapSignature(_overlaysByHero) !== prevOverlaysSig;
        if (changed) {
          _notify();
        }
      },
      onError: (err) => {
        if (_startToken !== token) return;
        console.warn('[walletService] wallets listener error:', err?.code || err?.message);
        _status = 'reconnecting';
        _notify();
      },
      onStateChange: (nextState) => {
        if (_startToken !== token) return;
        if (nextState === 'circuit_open') {
          _status = 'stale';
          _notify();
        }
      }
    })
  );

  // 2. Pending approval_requests listener
  if (typeof fsApi.query === 'function' && typeof fsApi.where === 'function') {
    const approvalsQ = fsApi.query(
      fsApi.collection(activeDb, 'households', normalized, 'approval_requests'),
      fsApi.where('status', '==', 'pending')
    );
    registerHandle(
      streamLifecycleMonitor.superviseSnapshot('approval_requests', {
        attach: (onData, onErr) => fsApi.onSnapshot(approvalsQ, { includeMetadataChanges: true }, onData, onErr),
        beforeReconnect: runBeforeReconnect,
        immediateFirstPermissionDenied: true,
        onSnapshot: (snap) => {
          if (_startToken !== token) return;
          const prevHasServer = _hasServerApprovalSnapshot;
          const prevSig = _mapSignature(_pendingApprovals);
          _pendingApprovals.clear();
          snap.forEach((docSnap) => {
            _pendingApprovals.set(docSnap.id, { id: docSnap.id, ...docSnap.data() });
          });
          _reconcileOptimisticApprovals();
          if (!snap.metadata?.fromCache) {
            _hasServerApprovalSnapshot = true;
          }
          if (_hasServerApprovalSnapshot !== prevHasServer || _mapSignature(_pendingApprovals) !== prevSig) {
            _notify();
          }
        },
        onError: (err) => {
          if (_startToken !== token) return;
          console.warn('[walletService] approval_requests listener error:', err?.code || err?.message);
        }
      })
    );
  }

  // 3. Inventory listener
  const invRef = fsApi.collection(activeDb, 'households', normalized, 'inventory');
  registerHandle(
    streamLifecycleMonitor.superviseSnapshot('inventory', {
      attach: (onData, onErr) => fsApi.onSnapshot(invRef, { includeMetadataChanges: true }, onData, onErr),
      beforeReconnect: runBeforeReconnect,
      immediateFirstPermissionDenied: true,
      onSnapshot: (snap) => {
        if (_startToken !== token) return;
        const prevHasServer = _hasServerInventorySnapshot;
        const prevSig = _mapSignature(_inventoryByKey);
        _inventoryByKey.clear();
        snap.forEach((docSnap) => {
          _inventoryByKey.set(docSnap.id, { docId: docSnap.id, ...docSnap.data() });
        });
        if (!snap.metadata?.fromCache) {
          _hasServerInventorySnapshot = true;
        }
        if (_hasServerInventorySnapshot !== prevHasServer || _mapSignature(_inventoryByKey) !== prevSig) {
          _notify();
        }
      },
      onError: (err) => {
        if (_startToken !== token) return;
        console.warn('[walletService] inventory listener error:', err?.code || err?.message);
      }
    })
  );

  // 4. Heroes profile listener (non-currency fields + per-kid HQ layout)
  const heroesRef = fsApi.collection(activeDb, 'households', normalized, 'heroes');
  registerHandle(
    streamLifecycleMonitor.superviseSnapshot('heroes', {
      attach: (onData, onErr) => fsApi.onSnapshot(heroesRef, { includeMetadataChanges: true }, onData, onErr),
      beforeReconnect: runBeforeReconnect,
      immediateFirstPermissionDenied: true,
      onSnapshot: (snap) => {
        if (_startToken !== token) return;
        const prevSig = _mapSignature(_heroesById);
        _heroesById.clear();
        snap.forEach((docSnap) => {
          _heroesById.set(docSnap.id, { id: docSnap.id, ...docSnap.data() });
        });
        if (_mapSignature(_heroesById) !== prevSig) {
          _notify();
        }
      },
      onError: (err) => {
        if (_startToken !== token) return;
        console.warn('[walletService] heroes listener error:', err?.code || err?.message);
      }
    })
  );

  // 5. Members listener (Parent Portal "Devices" list)
  const membersRef = fsApi.collection(activeDb, 'households', normalized, 'members');
  registerHandle(
    streamLifecycleMonitor.superviseSnapshot('members', {
      attach: (onData, onErr) => fsApi.onSnapshot(membersRef, onData, onErr),
      beforeReconnect: runBeforeReconnect,
      immediateFirstPermissionDenied: true,
      onSnapshot: (snap) => {
        if (_startToken !== token) return;
        const prevSig = _mapSignature(_membersByUid);
        _membersByUid.clear();
        snap.forEach((docSnap) => {
          _membersByUid.set(docSnap.id, { uid: docSnap.id, ...docSnap.data() });
        });
        if (_mapSignature(_membersByUid) !== prevSig) {
          _notify();
        }
      },
      onError: (err) => {
        if (_startToken !== token) return;
        console.warn('[walletService] members listener error:', err?.code || err?.message);
      }
    })
  );

  _notify();
}

export function start(code, opts = {}) {
  const normalized = String(code || '').trim().toUpperCase();
  if (!normalized) return;
  if (typeof opts?.onBeforeReconnect === 'function') {
    _beforeReconnectFn = opts.onBeforeReconnect;
  }
  if (_householdCode === normalized && _unsubs.length > 0 && _status !== 'reconnecting') return;

  stop();
  _householdCode = normalized;
  _beforeReconnectFn = typeof opts?.onBeforeReconnect === 'function' ? opts.onBeforeReconnect : _beforeReconnectFn;
  _status = 'connecting';
  _hasServerWalletSnapshot = false;
  _hasServerApprovalSnapshot = false;
  _hasServerInventorySnapshot = false;
  _startToken += 1;
  const token = _startToken;

  _attachListeners(normalized, token);

  if (typeof window !== 'undefined') {
    _onlineHandler = () => {
      refreshFromServer();
    };
    _visibilityHandler = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        refreshFromServer();
      }
    };
    window.addEventListener('online', _onlineHandler);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', _visibilityHandler);
    }
  }
}

export function stop() {
  _startToken += 1;
  _clearUnsubs();
  if (typeof window !== 'undefined' && _onlineHandler) {
    window.removeEventListener('online', _onlineHandler);
    _onlineHandler = null;
  }
  if (typeof document !== 'undefined' && _visibilityHandler) {
    document.removeEventListener('visibilitychange', _visibilityHandler);
    _visibilityHandler = null;
  }
  _householdCode = null;
  _status = 'idle';
  _hasServerWalletSnapshot = false;
  _hasServerApprovalSnapshot = false;
  _hasServerInventorySnapshot = false;
  _refreshInFlight = null;
  _refreshInFlightForce = false;
  _lastRefreshAt = 0;
  _walletsById.clear();
  _pendingApprovals.clear();
  _optimisticApprovals.clear();
  _inventoryByKey.clear();
  _heroesById.clear();
  _membersByUid.clear();
  _overlaysByHero.clear();
}

/**
 * Test hooks (used by scratch/verify_wallet_service.mjs & verify_ledger_write_paths.mjs).
 */
export function _setTestHooks({ firestore = null, firestoreApi = null, now = null } = {}) {
  _firestoreOverride = firestore;
  _firestoreApiOverride = firestoreApi;
  _nowFn = typeof now === 'function' ? now : () => Date.now();
}

export function _injectSnapshotForTest({
  wallets = null,
  approvals = null,
  inventory = null,
  heroes = null,
  members = null,
  fromCache = false
} = {}) {
  if (wallets) {
    for (const [heroId, data] of Object.entries(wallets)) {
      ingestWalletDoc(heroId, data);
    }
    if (!fromCache) {
      _hasServerWalletSnapshot = true;
      _status = 'live';
    } else {
      _status = _hasServerWalletSnapshot ? 'stale' : 'connecting';
    }
  }
  if (approvals) {
    _pendingApprovals.clear();
    for (const req of approvals) {
      _pendingApprovals.set(req.id, req);
    }
    _reconcileOptimisticApprovals();
    if (!fromCache) _hasServerApprovalSnapshot = true;
  }
  if (inventory) {
    _inventoryByKey.clear();
    for (const item of inventory) {
      const key = item.docId || `${item.heroId}__${item.itemId}`;
      _inventoryByKey.set(key, { docId: key, ...item });
    }
    if (!fromCache) _hasServerInventorySnapshot = true;
  }
  if (heroes) {
    _heroesById.clear();
    for (const h of heroes) {
      _heroesById.set(h.id, h);
    }
  }
  if (members) {
    _membersByUid.clear();
    for (const m of members) {
      _membersByUid.set(m.uid, m);
    }
  }
  _notify();
}

export function _resetForTest() {
  stop();
  _ledgerMode = 'legacy';
  _firestoreOverride = null;
  _firestoreApiOverride = null;
  _beforeReconnectFn = null;
  _nowFn = () => Date.now();
  _listeners.clear();
}

export const walletService = {
  getLedgerMode,
  isLegacyLedger,
  isAuthoritativeLedger,
  setLedgerMode,
  getStatus,
  hasServerSnapshot,
  subscribe,
  ingestWalletDoc,
  getWallet,
  getEffectiveWallet,
  getAllWallets,
  getHeroProfile,
  getAllHeroProfiles,
  getPendingApprovals,
  applyOptimisticApproval,
  clearOptimisticApproval,
  getMembers,
  getInventoryForHero,
  heroOwnsItem,
  hasPendingLock,
  needsRedo,
  applyOptimistic,
  clearOptimistic,
  balanceOf,
  availableGoldPoints,
  formatBalance,
  refreshFromServer,
  start,
  stop,
  _setTestHooks,
  _injectSnapshotForTest,
  _resetForTest
};

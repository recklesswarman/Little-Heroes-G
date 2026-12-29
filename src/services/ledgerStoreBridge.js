/**
 * src/services/ledgerStoreBridge.js
 *
 * Phase 3: Authoritative-mode bridge installing ledgerClient.run(...) wrappers
 * for every earn, spend, approval/denial, inventory grant/revoke, catalog, rule,
 * and hero-wallet lifecycle method listed in MIGRATION_PLAN.md Section 3.13.
 *
 * - In `legacy` mode (`isLegacyLedger() === true`), every wrapped method immediately
 *   delegates to the original store method unchanged.
 * - In `authoritative` mode (`isLegacyLedger() === false`), zero client-side balance
 *   math runs: every mutation calls `ledgerClient.run(action, args)` with deterministic
 *   IDs and non-persisted optimistic overlays.
 */

import { walletService, isLegacyLedger, getLedgerMode } from './walletService.js';
import { applyBedtime, loadCachedBedtime } from './householdBedtime.js';
import { ledgerClient } from './ledgerClient.js';
import { registerLedgerServices } from './ledgerFacade.js';
import * as parentMessagesCard from '../components/parentMessagesCard.js';
import * as habitGoalsCard from '../components/habitGoalsCard.js';
import { goalCrate, goalCrates } from './habitGoals.js';
import { CURRENCIES } from '../../shared/ledger/currencies.js';
import { MAX_GOAL_DAYS } from '../../shared/ledger/habitGoals.js';
import { activityTxnId, canonicalTaskId, getTaskAliasGroup, ONCE_A_DAY_CHORE_KEYS } from '../../shared/ledger/ids.js';
import { runInShadow, isShadowOpen, profilePatchesFromState, projectHeroFromServer } from './ledgerShadow.js';
import { reportError, ignoreExpectedError } from './telemetryService.js';
import {
  mergeHeroProfile,
  LEDGER_HERO_KEY_SET,
  HERO_PROFILE_STAMPED_FIELD_SET,
  sanitizeProfileFieldStamps
} from '../utils/heroProfileMerge.js';

function makeActivityId(activityType, heroId, itemKey, cycleId) {
  return activityTxnId(heroId, activityType, itemKey, cycleId);
}

let _seq = 0;
function _nextNonce(prefix = 'op') {
  _seq += 1;
  return `${prefix}_${Date.now()}_${_seq}`;
}

function _heroId(store) {
  return store.getSelectedHero?.()?.id || store.state?.selectedHero?.id || store.state?.heroes?.[0]?.id || 'hero_1';
}

function _activePetId(store, explicitPetId = null) {
  if (explicitPetId != null) return String(explicitPetId);
  const hero = store.getSelectedHero?.() || store.state?.selectedHero;
  const profile = walletService.getHeroProfile(hero?.id);
  const pid = profile?.activePetId || hero?.activePetId || null;
  return pid != null ? String(pid) : null;
}

function _tz(store) {
  // Same default as the ledger server (readTimeZone in functions-ledger/src/handler.ts).
  return store.state?.parentSettings?.timeZone || 'America/New_York';
}

function _today(store) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: _tz(store) }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

// The completion log the app just wrote for this kid and chore (newest first), if any.
function _newCompletionLog(store, heroId, taskId) {
  const group = taskId ? getTaskAliasGroup(taskId) : null;
  const log = (store.state?.taskCompletionLogs || []).find((l) => l && l.heroId === heroId && (!group || group.includes(l.taskId)));
  const at = Number(log?.timestamp) || Date.parse(log?.completedAt || '') || 0;
  return log && Date.now() - at < 60_000 ? log : null;
}

// The cycle for a chore: the day for brushing (once a day); for any other chore the id
// of this completion, so it can be done again after the parent approves it and a retry
// of the same completion is still one payment.
function _choreCycle(store, heroId, taskId) {
  const day = String(_today(store));
  if (ONCE_A_DAY_CHORE_KEYS.has(canonicalTaskId(taskId))) return day;
  const log = _newCompletionLog(store, heroId, taskId);
  return log?.id ? String(log.id) : day;
}

// approval_requests written by the server carry kind 'reward' (holds) or 'task';
// older client copies used type 'reward_redemption'.
/**
 * A server approval request in the shape the app's own approve/reject code and the
 * Parent Portal read (`type`, `kidId`, `rewardPoints`, `costPoints`), so rejecting a
 * chore marks its log for a redo the same day, as it does in legacy mode.
 */
export function legacyApprovalFromServer(req = {}, store = null) {
  const kidId = req.kidId || req.heroId;
  const isReward = _isRewardRequest(req);
  const amount = Number(req.amount ?? req.points ?? 0) || 0;
  const kid = (store?.state?.heroes || []).find((h) => h && h.id === kidId);
  const photoProof = req.photoProof && typeof req.photoProof === 'object' ? req.photoProof : null;
  const photoUrl = String(req.photoUrl ?? photoProof?.photoUrl ?? '').trim();
  const hasPhotoProof = Boolean(req.hasPhotoProof ?? photoProof?.hasPhotoProof ?? photoUrl);
  const aiConfidence = Number(req.aiConfidence ?? photoProof?.aiConfidence ?? 0) || 0;
  const aiFeedback = String(req.aiFeedback ?? photoProof?.aiFeedback ?? '');
  const badgeEarned = String(req.badgeEarned ?? photoProof?.badgeEarned ?? '');
  let displayDate = req.date;
  if (!displayDate && req.createdAt) {
    const parsed = new Date(req.createdAt);
    if (!Number.isNaN(parsed.getTime())) {
      displayDate = parsed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
  }
  return {
    ...req,
    kidId,
    kidName: req.kidName || kid?.name || '',
    date: displayDate || '',
    type: req.type || (isReward ? 'reward' : 'task_point_approval'),
    rewardPoints: req.rewardPoints ?? (isReward ? 0 : amount),
    ...(isReward ? { costPoints: req.costPoints ?? amount } : {}),
    ...(hasPhotoProof ? {
      hasPhotoProof: true,
      photoUrl,
      aiConfidence,
      aiFeedback,
      badgeEarned
    } : { hasPhotoProof: false })
  };
}

function _isRewardRequest(req) {
  if (!req) return false;
  return req.kind === 'reward' || req.type === 'reward_redemption' || Boolean(req.holdId);
}

function _showLedgerMessage(store, title, message, tone = 'warning', icon = 'info') {
  try {
    if (typeof store?.showNotice === 'function') {
      store.showNotice({ title, message, tone, icon });
    }
  } catch (err) { ignoreExpectedError('ledger_message_toast', err); }
}

// Server refusals a kid or parent can act on; anything else gets a generic line.
function _friendlyLedgerError(err) {
  const code = String(err?.code || '').replace(/^functions\//, '');
  const msg = String(err?.message || '');
  if (code === 'failed-precondition' || code === 'resource-exhausted' || code === 'permission-denied') {
    return msg || 'That can\'t be done right now.';
  }
  if (code === 'unauthenticated') return 'Please reconnect this device to your family, then try again.';
  return 'Something went wrong saving that. Please try again.';
}

function _wrap(store, methodName, authoritativeHandler) {
  const original = store[methodName];
  if (typeof original !== 'function') return;
  store[methodName] = function (...args) {
    if (isLegacyLedger() || isShadowOpen(this)) {
      return original.apply(this, args);
    }
    // While the household is frozen for the move to the ledger, nothing that
    // moves balances may run: the legacy copy is already snapshotted and the
    // wallets don't exist yet.
    if (getLedgerMode() === 'migrating') {
      _showLedgerMessage(this, 'One moment!', 'Your family\'s rewards are being updated. Try again in a few minutes.', 'info', 'hourglass_top');
      return Promise.resolve({ success: false, error: 'ledger_migrating' });
    }
    return authoritativeHandler.call(this, original, ...args);
  };
}

// What an action's own code paid, for the server to turn into a capped bonus.
function _observed(shadow, heroId) {
  const d = shadow?.heroes?.[heroId]?.delta;
  if (!d) return {};
  return {
    observedTokens: Math.max(0, Math.trunc(d.earnedTokens) || 0),
    observedXp: Math.max(0, Math.trunc(d.HERO_XP) || 0)
  };
}

// A purchase reaches the server only when the app's own code charged for it, or added
// the item for the first time. Tapping an item the kid already owns just equips it.
function _charged(shadow, heroId, itemId = null) {
  const info = shadow?.heroes?.[heroId];
  const d = info?.delta;
  if (d && (d.HABIT_TOKENS < 0 || Object.values(d.pets || {}).some((p) => p.PET_SPARKS < 0))) return true;
  if (itemId === null) return false;
  const before = info?.ledgerBefore?.inventory;
  const after = info?.ledgerAfter?.inventory;
  return _listAdded(before, after).includes(String(itemId));
}

function _listAdded(before, after) {
  const was = new Set((Array.isArray(before) ? before : []).map(String));
  return (Array.isArray(after) ? after : []).map(String).filter((id) => !was.has(id));
}

function _safeOpSegment(value) {
  const str = String(value || '').trim();
  return /^[A-Za-z0-9_-]{1,48}$/.test(str) ? str : 'unknown';
}

function _isBenignPurchaseRace(err) {
  return /already owns one-time item/i.test(String(err?.message || ''));
}

// Save what the action changed on each kid's profile (and the selected kid's HQ).
function _writeProfiles(store, shadow) {
  const code = store.state?.household?.syncCode;
  const writes = [];
  for (const [heroId, info] of Object.entries(shadow.heroes || {})) {
    if (shadow.removedHeroIds?.includes(heroId)) continue;
    const fields = { ...(info.patch || {}) };
    if (heroId === shadow.selectedHeroId && shadow.hqPatch) fields.hq = shadow.hqPatch;
    if (Object.keys(fields).length === 0) continue;
    writes.push(ledgerClient.updateHeroProfileFields(code, heroId, fields).catch((err) => {
      console.warn('[ledgerBridge] profile save failed:', heroId, err?.code || err?.message);
      reportError(err, { service: 'ledgerStoreBridge', op: 'writeProfiles', severity: 'error', code: err?.code });
    }));
  }
  return Promise.all(writes);
}

function _revertShadow(store, shadow) {
  shadow.revert();
  if (typeof store.saveState === 'function') {
    try { store.saveState(true); } catch (saveErr) { ignoreExpectedError('ledger_revert_save_state', saveErr); }
  }
  if (typeof store.notify === 'function') store.notify();
}

/**
 * Settle a batch of per-item ledger promises without aborting sibling handling.
 * When at least one item succeeds (or allowAllFailed is set), failures are reported
 * individually and the batch resolves so _wrapShadow does not call shadow.revert()
 * on already committed items. When every item fails, extra failures are reported and
 * the first error is rethrown so _wrapShadow reverts the uncommitted shadow.
 */
async function _settleBatch(promises, opName, { allowAllFailed = false } = {}) {
  if (!Array.isArray(promises) || promises.length === 0) return [];
  const results = await Promise.allSettled(promises);
  const failures = results.filter((r) => r.status === 'rejected');
  if (failures.length === 0) return results;
  if (allowAllFailed || failures.length < results.length) {
    for (const f of failures) {
      if (_isBenignPurchaseRace(f.reason)) continue;
      reportError(f.reason, { service: 'ledgerStoreBridge', op: opName });
    }
    return results;
  }
  for (let i = 1; i < failures.length; i++) {
    if (_isBenignPurchaseRace(failures[i].reason)) continue;
    reportError(failures[i].reason, { service: 'ledgerStoreBridge', op: opName });
  }
  throw failures[0].reason;
}

function _runBulkParentApprovals(store, methodName) {
  const pending = walletService.getPendingApprovals();
  const multiItem = pending.length > 1;
  const prevBulk = store.__bulkApprovalContext;
  const bulkCtx = multiItem ? { suppressRevert: true, firstShadow: null } : null;
  store.__bulkApprovalContext = bulkCtx;
  let ops;
  try {
    ops = pending.map((req) => {
      store.__lastLedgerOp = null;
      const res = store[methodName](req.id);
      return store.__lastLedgerOp || res;
    });
  } finally {
    store.__bulkApprovalContext = prevBulk;
  }
  const op = Promise.allSettled(ops).then((results) => {
    if (bulkCtx?.firstShadow && results.length > 0 && results.every((r) => r.status === 'rejected')) {
      _revertShadow(store, bulkCtx.firstShadow);
    }
    return results;
  });
  store.__lastLedgerOp = op;
  return op;
}

/**
 * Ledger mode for an action: the app's own code runs in a shadow (ledgerShadow.js),
 * so the screens, logs, streaks and equipping all happen as in legacy mode, and the
 * view gets the same return value. Then `serverHandler(shadow, ...args)` sends the
 * balance change to the server. If the server refuses, the action's profile and
 * household changes are put back. Nothing is sent when the app's code did nothing
 * (already done today, not enough Tokens, ...), unless `always` is set.
 */
function _wrapShadow(store, methodName, serverHandler, { always = false, undo = null } = {}) {
  const original = store[methodName];
  if (typeof original !== 'function') return;
  store[methodName] = function (...args) {
    if (isLegacyLedger() || isShadowOpen(this)) {
      return original.apply(this, args);
    }
    if (getLedgerMode() === 'migrating') {
      _showLedgerMessage(this, 'One moment!', 'Your family\'s rewards are being updated. Try again in a few minutes.', 'info', 'hourglass_top');
      return { success: false, error: 'ledger_migrating' };
    }
    const bulkCtx = this.__bulkApprovalContext;
    const suppressRevert = Boolean(bulkCtx?.suppressRevert);
    const shadow = runInShadow(this, original, args);
    if (bulkCtx && !bulkCtx.firstShadow) {
      bulkCtx.firstShadow = shadow;
    }
    let pending = null;
    if (shadow.changed || always) {
      try {
        pending = serverHandler.call(this, shadow, ...args);
      } catch (err) {
        pending = Promise.reject(err);
      }
    }
    const op = Promise.resolve(pending).then(
      (res) => _writeProfiles(this, shadow).then(() => res),
      (err) => {
        if (!suppressRevert) {
          _revertShadow(this, shadow);
          undo?.(shadow);
        }
        throw err;
      }
    );
    op.catch((err) => {
      if (_isBenignPurchaseRace(err)) return;
      reportError(err, { service: 'ledgerStoreBridge', op: methodName });
    });
    this.__lastLedgerOp = op;
    return shadow.result;
  };
}

function _remotePhotoUrl(raw) {
  const url = String(raw || '').trim();
  return /^https:\/\//i.test(url) && url.length < 2048 ? url : '';
}

function _sendPetSparks(store, shadow, heroId, pid, amt) {
  const actKey = String(pid || 'pet');
  const actCycle = String(_nextNonce('sparks'));
  const actId = makeActivityId('pet_care', heroId, actKey, actCycle);
  return ledgerClient.run('recordActivity', {
    heroId,
    ..._observed(shadow, heroId),
    activityType: 'pet_care',
    activityId: actKey,
    cycleId: actCycle,
    petId: pid,
    requestedSparks: amt
  }, {
    idemId: actId,
    optimistic: pid ? {
      heroId,
      txnId: actId,
      deltas: {
        [`${CURRENCIES.PET_SPARKS}:${pid}`]: amt,
        [`${CURRENCIES.PET_XP}:${pid}`]: amt * 2
      }
    } : undefined
  });
}

function _hasAuthoritativeWalletProgress() {
  const wallets = walletService.getAllWallets?.() || {};
  return Object.values(wallets).some((w) => w && (
    Number(w.heroLevel) > 1 ||
    Number(w.balances?.HABIT_TOKENS) > 0 ||
    Number(w.balances?.GOLD_POINTS) > 0 ||
    Number(w.balances?.HERO_XP) > 0
  ));
}

// Every kid on this device shows the server's balances, levels and owned items.
// The household copy of the kids stops at the switch, so anything read from it
// (a cloud sync, a reload) is put right here.
function _projectBalances(store) {
  if (isLegacyLedger() || isShadowOpen(store)) return;
  const seen = new Set();
  for (const hero of [store.state?.selectedHero, ...(store.state?.heroes || [])]) {
    if (!hero?.id || seen.has(hero)) continue;
    seen.add(hero);
    projectHeroFromServer(hero, store);
  }
}

/**
 * Attach authoritative-mode ledger wrappers to the singleton store instance.
 */
// Unstamped fields this device has not edited since the last server snapshot take
// the server's value. Stamped fields are decided by their timestamps instead.
function takeUneditedFromServer(local, remote, lastSeen) {
  const out = { ...local };
  for (const [key, value] of Object.entries(remote)) {
    if (value === undefined || HERO_PROFILE_STAMPED_FIELD_SET.has(key)) continue;
    if (key === 'profileFieldStamps' || key === 'storyProfile') continue;
    if (JSON.stringify(local[key]) === JSON.stringify(lastSeen[key])) out[key] = value;
  }
  return out;
}

export function attachLedgerBridge(store) {
  registerLedgerServices({
    parentMessagesCard: {
      render: parentMessagesCard.renderParentMessagesForHero,
      attach: parentMessagesCard.attachParentMessageListeners,
      reset: parentMessagesCard.resetParentMessagesState
    },
    habitGoals: {
      card: habitGoalsCard.renderHabitGoalCard,
      dialog: habitGoalsCard.renderHabitGoalsDialog,
      attach: habitGoalsCard.attachHabitGoalListeners,
      reset: habitGoalsCard.resetHabitGoals,
      crates: goalCrates,
      crate: goalCrate
    }
  });
  walletService.ensureKidMessages();
  if (!store || store.__ledgerBridgeAttached) return store;
  store.__ledgerBridgeAttached = true;

  // One place that tells the kid or parent when the server says no, or when a
  // change made offline couldn't be saved within 24 hours.
  ledgerClient.onRunError(({ action, err, reported = false }) => {
    if (isLegacyLedger()) return;
    console.warn('[ledgerBridge] ledger call refused:', action, err?.code || err?.message);
    // A purchase can double-send (a fast double-tap before the UI disables the
    // button, or two separate devices racing to buy the same one-time item) and
    // land here only after the kid already has it. That's not really a failure
    // -- the server is just confirming they already own it -- so pull its
    // up-to-date balances/inventory back in instead of alarming them with a
    // generic "Hmm, that didn't work" error for something they already have.
    if (action === 'purchase' && _isBenignPurchaseRace(err)) {
      _projectBalances(store);
      if (typeof store.notify === 'function') store.notify();
      _showLedgerMessage(store, 'Already yours!', 'Looks like you already have that one. 🎉', 'info', 'inventory_2');
      return;
    }
    if (!reported) {
      reportError(err, {
        service: 'ledgerStoreBridge',
        op: `onRunError.${_safeOpSegment(action)}`,
        severity: 'error',
        code: err?.code
      });
    }
    _showLedgerMessage(store, 'Hmm, that didn\'t work', _friendlyLedgerError(err), 'error', 'error');
  });
  ledgerClient.onOutboxExpired((entry, meta = {}) => {
    if (!meta?.reported) {
      const expiredErr = new Error('Outbox entry expired after 24 hours');
      expiredErr.code = 'outbox-expired';
      reportError(expiredErr, {
        service: 'ledgerStoreBridge',
        op: `onOutboxExpired.${_safeOpSegment(entry?.action)}`,
        severity: 'error',
        code: 'outbox-expired'
      });
    }
    _showLedgerMessage(store, 'Couldn\'t save a change', `A change from this device (${entry?.action || 'update'}) couldn't reach the server for 24 hours and was dropped.`, 'warning', 'warning');
  });

  // Anything else the app changes on a kid (pet names, the active pet, the HQ
  // theme, ...) can't go in the household document in ledger mode, so it is saved
  // to that kid's profile shortly after the app saves.
  let _profileSyncTimer = null;
  const _syncProfiles = () => {
    _profileSyncTimer = null;
    if (isLegacyLedger() || isShadowOpen(store)) return;
    if (typeof store.syncSelectedHeroWithHeroes === 'function') {
      store.syncSelectedHeroWithHeroes();
    }
    if (typeof store.stampHeroFieldChanges === 'function') {
      store.stampHeroFieldChanges();
    }
    const code = store.state?.household?.syncCode;
    for (const [heroId, fields] of Object.entries(profilePatchesFromState(store))) {
      ledgerClient.updateHeroProfileFields(code, heroId, fields).catch((err) => {
        console.warn('[ledgerBridge] profile save failed:', heroId, err?.code || err?.message);
        reportError(err, { service: 'ledgerStoreBridge', op: 'syncProfiles', severity: 'error', code: err?.code });
      });
    }
  };
  const _scheduleProfileSync = () => {
    if (isLegacyLedger() || isShadowOpen(store)) return;
    if (_profileSyncTimer) clearTimeout(_profileSyncTimer);
    _profileSyncTimer = setTimeout(_syncProfiles, 400);
  };

  // Keep UI and store state in sync whenever authoritative walletService listeners update
  let _notifyingFromWallet = false;
  // Last server profile seen per kid: a field that still equals it has no unsaved
  // edit on this device, so a change made on another device must win.
  const _lastSeenProfiles = new Map();
  loadCachedBedtime(store);
  let _lastKidMessagesSig = '[]';
  const _kidMessagesSignature = () => {
    if (typeof walletService.getAllKidMessages !== 'function') return '[]';
    const all = walletService.getAllKidMessages();
    if (!Array.isArray(all) || all.length === 0) return '[]';
    return JSON.stringify(
      all
        .map((m) => [m?.messageId || '', m?.heroId || '', m?.text || '', m?.reply || '', m?.repliedAt || '', m?.pendingReply ? 1 : 0])
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    );
  };
  walletService.subscribe(() => {
    const config = walletService.getHouseholdConfig?.();
    if (config) applyBedtime(store, config.bedtime);
    if (_notifyingFromWallet) return;
    if (isLegacyLedger()) {
      const nextMsgSig = _kidMessagesSignature();
      if (nextMsgSig !== _lastKidMessagesSig) {
        _lastKidMessagesSig = nextMsgSig;
        _notifyingFromWallet = true;
        try {
          if (typeof store.notify === 'function') {
            store.notify(['messages']);
          }
        } finally {
          _notifyingFromWallet = false;
        }
      }
      return;
    }
    _lastKidMessagesSig = _kidMessagesSignature();
    _notifyingFromWallet = true;
    try {
      // Sync live hero profiles (non-currency fields + per-kid HQ) into store.state.heroes
      const profiles = walletService.getAllHeroProfiles();
      let repairProfileSyncNeeded = false;
      if (profiles.length > 0 && Array.isArray(store.state?.heroes)) {
        // Flush any unsaved selectedHero edits and stamp changed non-currency fields
        // before merging inbound server profiles so dirty local edits are preserved.
        if (typeof store.syncSelectedHeroWithHeroes === 'function') {
          store.syncSelectedHeroWithHeroes();
        }
        if (typeof store.stampHeroFieldChanges === 'function') {
          store.stampHeroFieldChanges();
        }
        const hasPendingProfileSync = Boolean(_profileSyncTimer);
        const byId = new Map(store.state.heroes.filter(Boolean).map((h) => [h.id, h]));
        for (const prof of profiles) {
          if (!prof || !prof.id) continue;
          const existing = byId.get(prof.id);
          if (existing) {
            const lastSeen = _lastSeenProfiles.get(prof.id);
            const preferLocal = hasPendingProfileSync && Boolean(lastSeen);
            const { merged, localRetainedNewer } = mergeHeroProfile(
              preferLocal ? takeUneditedFromServer(existing, prof, lastSeen) : existing,
              prof,
              { preferLocal, excludeLedgerKeys: true }
            );
            Object.assign(existing, merged);
            // Banked minutes change by server-side increment only; timestamps
            // must never put this device's older balance back.
            if (prof.screenTimeMinutes !== undefined) existing.screenTimeMinutes = prof.screenTimeMinutes;
            if (localRetainedNewer) {
              repairProfileSyncNeeded = true;
            }
            if (prof.hq && typeof prof.hq === 'object' && (!hasPendingProfileSync || !existing.heroHQ)) {
              existing.heroHQ = {
                ...(existing.heroHQ || {}),
                themeId: prof.hq.activeTheme || prof.hq.themeId || existing.heroHQ?.themeId || 'dino_treehouse',
                isNightMode: prof.hq.isNightMode !== undefined ? Boolean(prof.hq.isNightMode) : Boolean(existing.heroHQ?.isNightMode),
                equippedFurniture: prof.hq.placedFurniture || prof.hq.equippedFurniture || existing.heroHQ?.equippedFurniture || {},
                featuredTrophyIds: Array.isArray(prof.hq.featuredTrophyIds)
                  ? [...prof.hq.featuredTrophyIds]
                  : (existing.heroHQ?.featuredTrophyIds || existing.featuredTrophyIds || ['rookie_hero_crest'])
              };
            }
          } else {
            const copy = { ...prof };
            if (prof.hq && typeof prof.hq === 'object' && !copy.heroHQ) {
              copy.heroHQ = {
                themeId: prof.hq.activeTheme || prof.hq.themeId || 'dino_treehouse',
                isNightMode: Boolean(prof.hq.isNightMode),
                equippedFurniture: prof.hq.placedFurniture || prof.hq.equippedFurniture || {},
                featuredTrophyIds: Array.isArray(prof.hq.featuredTrophyIds) ? [...prof.hq.featuredTrophyIds] : ['rookie_hero_crest']
              };
            }
            store.state.heroes.push(copy);
            byId.set(prof.id, store.state.heroes[store.state.heroes.length - 1]);
          }
        }
        for (const prof of profiles) {
          if (prof?.id) _lastSeenProfiles.set(prof.id, JSON.parse(JSON.stringify(prof)));
        }
        if (store.state.selectedHero?.id && byId.has(store.state.selectedHero.id)) {
          const mergedSelected = byId.get(store.state.selectedHero.id);
          if (store.state.selectedHero !== mergedSelected) {
            const { merged } = mergeHeroProfile(store.state.selectedHero, mergedSelected, {
              preferLocal: false,
              excludeLedgerKeys: true
            });
            Object.assign(store.state.selectedHero, merged);
            if (mergedSelected.heroHQ && typeof mergedSelected.heroHQ === 'object') {
              store.state.selectedHero.heroHQ = mergedSelected.heroHQ;
            }
          }
        }
        if (typeof store.resetHeroFieldBaseline === 'function') {
          store.resetHeroFieldBaseline();
        }
        if (typeof store.syncActiveHeroMirrorsToState === 'function') {
          store.syncActiveHeroMirrorsToState();
        }
      }
      _projectBalances(store);
      if (repairProfileSyncNeeded) {
        _scheduleProfileSync();
      }

      // Sync live pending approval_requests into store.state.pendingApprovals for Parent Portal
      const livePending = walletService.getPendingApprovals();
      if (store.state) {
        store.state.pendingApprovals = livePending.map((req) => legacyApprovalFromServer(req, store));
      }

      if (typeof store.reconcileOnboardingStage === 'function') {
        store.reconcileOnboardingStage({
          incomingStage: _hasAuthoritativeWalletProgress() ? 'completed' : null,
          persist: true
        });
      }

      if (typeof store.notify === 'function') {
        store.notify(['wallet', 'header', 'approvals']);
      }
    } finally {
      _notifyingFromWallet = false;
    }
  });

  const _origSaveState = store.saveState;
  if (typeof _origSaveState === 'function') {
    store.saveState = function (...args) {
      const res = _origSaveState.apply(this, args);
      if (!isLegacyLedger() && !isShadowOpen(this)) {
        _scheduleProfileSync();
      }
      return res;
    };
  }
  store.__syncLedgerProfilesNow = _syncProfiles;

  // A cloud sync rebuilds the kids from the household copy; put the server's
  // balances and authoritative per-hero wardrobe/card fields back before
  // anything shows or re-syncs them.
  const _WARDROBE_CARD_KEYS = Object.freeze([
    'equippedPetGear',
    'equippedPetGearMap',
    'customGearDyesMap',
    'savedHeroCards'
  ]);
  const _cloneWardrobeVal = (val) => {
    if (val === undefined || val === null || typeof val !== 'object') return val;
    try {
      return JSON.parse(JSON.stringify(val));
    } catch {
      return val;
    }
  };
  const _origHydrate = store.hydrateFromCloud;
  if (typeof _origHydrate === 'function') {
    store.hydrateFromCloud = function (...args) {
      if (isLegacyLedger()) {
        return _origHydrate.apply(this, args);
      }
      // Snapshot pre-hydrate per-hero wardrobe & card fields so stale/frozen
      // household doc fields (or heroesMap) never clobber live authoritative profiles.
      const preHydrateWardrobeById = new Map();
      const captureHero = (h) => {
        if (!h?.id || preHydrateWardrobeById.has(h.id)) return;
        const snap = {};
        for (const k of _WARDROBE_CARD_KEYS) {
          if (Object.hasOwn(h, k)) snap[k] = _cloneWardrobeVal(h[k]);
        }
        preHydrateWardrobeById.set(h.id, snap);
      };
      captureHero(this.state?.selectedHero);
      for (const h of this.state?.heroes || []) captureHero(h);

      let notifyRequested = false;
      let notifyWildcard = false;
      const collectedSlices = new Set();
      const origNotify = this.notify;
      this.notify = (slices = null) => {
        notifyRequested = true;
        if (slices == null || slices === '*') {
          notifyWildcard = true;
          return;
        }
        if (typeof slices === 'string') {
          const trimmed = slices.trim();
          if (!trimmed || trimmed === '*') notifyWildcard = true;
          else collectedSlices.add(trimmed);
          return;
        }
        if (typeof slices[Symbol.iterator] === 'function') {
          for (const s of slices) {
            if (s === '*') {
              notifyWildcard = true;
              return;
            }
            if (typeof s === 'string' && s.trim()) {
              collectedSlices.add(s.trim());
            }
          }
        }
      };
      let res;
      try {
        res = _origHydrate.apply(this, args);
      } finally {
        this.notify = origNotify;
      }

      // Restore authoritative per-hero wardrobe & card fields from live
      // households/{code}/heroes/{heroId} profiles (or pre-hydrate local edits
      // while a local profile sync is pending / before profile loads).
      const hasPendingProfileSync = Boolean(_profileSyncTimer);
      const restoreWardrobe = (h) => {
        if (!h?.id) return;
        const serverProf = walletService.getHeroProfile(h.id);
        const preSnap = preHydrateWardrobeById.get(h.id);
        for (const k of _WARDROBE_CARD_KEYS) {
          if (hasPendingProfileSync && preSnap && Object.hasOwn(preSnap, k)) {
            h[k] = _cloneWardrobeVal(preSnap[k]);
          } else if (serverProf && Object.hasOwn(serverProf, k)) {
            h[k] = _cloneWardrobeVal(serverProf[k]);
          } else if (preSnap && Object.hasOwn(preSnap, k)) {
            h[k] = _cloneWardrobeVal(preSnap[k]);
          }
        }
      };
      for (const h of this.state?.heroes || []) restoreWardrobe(h);
      restoreWardrobe(this.state?.selectedHero);
      if (typeof this.syncActiveHeroMirrorsToState === 'function') {
        this.syncActiveHeroMirrorsToState();
      }

      _projectBalances(this);
      if (typeof this.reconcileOnboardingStage === 'function') {
        this.reconcileOnboardingStage({
          incomingStage: _hasAuthoritativeWalletProgress() ? 'completed' : null,
          persist: true
        });
      }
      if (notifyRequested && typeof this.notify === 'function') {
        this.notify(notifyWildcard || collectedSlices.size === 0 ? undefined : Array.from(collectedSlices));
      }
      return res;
    };
  }

  // =========================================================================
  // 1. EARNS (recordActivity)
  // =========================================================================

  _wrapShadow(store, 'toggleHabitIsland', function (shadow, habitId) {
    const heroId = _heroId(this);
    const petId = _activePetId(this);
    const habit = (this.state.habitIslands || []).find((h) => h.id === habitId);
    const actKey = String(habitId);
    const actCycle = String(_today(this));
    const actId = makeActivityId('habit', heroId, actKey, actCycle);
    return ledgerClient.run('recordActivity', {
      heroId,
      ..._observed(shadow, heroId),
      activityType: 'habit',
      activityId: actKey,
      cycleId: actCycle,
      taskId: habitId,
      title: habit?.title || habit?.name || habitId,
      petId
    }, {
      idemId: actId,
      optimistic: habit ? {
        heroId,
        txnId: actId,
        deltas: {
          [CURRENCIES.HABIT_TOKENS]: Number(habit.coins) || 0,
          [CURRENCIES.HERO_XP]: Number(habit.xp) || 0
        }
      } : undefined
    });
  });

  _wrapShadow(store, 'toggleTaskForest', function (shadow, taskId) {
    const heroId = _heroId(this);
    const petId = _activePetId(this);
    const task = (this.state.taskForest || []).find((t) => t.id === taskId);
    const actKey = String(taskId);
    const actCycle = _choreCycle(this, heroId, taskId);
    const actId = makeActivityId('task', heroId, actKey, actCycle);
    return ledgerClient.run('recordActivity', {
      heroId,
      ..._observed(shadow, heroId),
      activityType: 'task',
      activityId: actKey,
      cycleId: actCycle,
      taskId,
      title: task?.title || task?.name || taskId,
      petId
    }, {
      idemId: actId,
      optimistic: task ? {
        heroId,
        txnId: actId,
        deltas: {
          [CURRENCIES.HABIT_TOKENS]: Number(task.coins) || 0,
          [CURRENCIES.HERO_XP]: Number(task.xp) || 0
        }
      } : undefined
    });
  });

  _wrapShadow(store, 'submitChoreWithPhoto', function (shadow, payload = {}) {
    const {
      task,
      heroId: explicitHeroId = null,
      photoUrl = '',
      aiConfidence = 92,
      aiFeedback = '',
      badgeEarned = 'Photo Master'
    } = payload || {};
    if (!task || !task.id || shadow.result?.alreadyDone || shadow.result?.success === false) return null;
    const heroId = explicitHeroId ? String(explicitHeroId) : _heroId(this);
    const targetHero = (this.state?.heroes || []).find((h) => h && h.id === heroId)
      || (this.state?.selectedHero?.id === heroId ? this.state.selectedHero : null);
    const targetProfile = walletService.getHeroProfile(heroId);
    const rawPetId = targetProfile?.activePetId || targetHero?.activePetId || null;
    const petId = rawPetId != null ? String(rawPetId) : (explicitHeroId ? null : _activePetId(this));
    const kidName = targetProfile?.name
      || targetHero?.name
      || (heroId === _heroId(this) ? (this.getSelectedHero?.()?.name || this.state?.selectedHero?.name || '') : '');
    const isHabit = (this.state.habitIslands || []).some((h) => h && h.id === task.id) || task.zone === 'Habit Islands';
    const activityType = isHabit ? 'habit' : 'task';
    const actKey = String(task.id);
    const actCycle = isHabit ? String(_today(this)) : _choreCycle(this, heroId, task.id);
    const actId = makeActivityId(activityType, heroId, canonicalTaskId(actKey), actCycle);

    // Exclude the local +5 tokens / +15 XP photo bonus from observed amounts so the server
    // does not double-count them as a buff before adding the server-validated photo bonus.
    const obs = _observed(shadow, heroId);
    const observedTokens = Math.max(0, (obs.observedTokens || 0) - 5);
    const observedXp = Math.max(0, (obs.observedXp || 0) - 15);

    const optimisticTokens = (Number(task.coins) || 15) + 5;
    const optimisticXp = (Number(task.xp) || 20) + 15;
    const optimisticSparks = petId ? 15 : 0;
    const optimisticDeltas = {
      [CURRENCIES.HABIT_TOKENS]: optimisticTokens,
      [CURRENCIES.HERO_XP]: optimisticXp,
      ...(petId ? {
        [`${CURRENCIES.PET_SPARKS}:${petId}`]: optimisticSparks,
        [`${CURRENCIES.PET_XP}:${petId}`]: optimisticSparks * 2
      } : {})
    };

    const nowIso = new Date().toISOString();
    walletService.applyOptimisticApproval({
      id: `req_${actId}`,
      requestId: `req_${actId}`,
      kind: 'task_points',
      type: 'task_point_approval',
      heroId,
      kidId: heroId,
      kidName,
      taskId: task.id,
      lockKey: canonicalTaskId(task.id),
      title: task.title || task.name || actKey,
      taskTitle: task.title || task.name || actKey,
      amount: Number(task.points) || 10,
      rewardPoints: Number(task.points) || 10,
      pendingPoints: Number(task.points) || 10,
      tokensAwarded: optimisticTokens,
      xpAwarded: optimisticXp,
      sparksAwarded: optimisticSparks,
      earnTxnId: actId,
      cycleId: actCycle,
      status: 'pending',
      hasPhotoProof: true,
      photoUrl: String(photoUrl || ''),
      aiConfidence: Number(aiConfidence) || 0,
      aiFeedback: String(aiFeedback || ''),
      badgeEarned: String(badgeEarned || ''),
      createdAt: nowIso,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    }, actId);

    return ledgerClient.run('recordActivity', {
      heroId,
      observedTokens,
      observedXp,
      activityType,
      activityId: actKey,
      cycleId: actCycle,
      taskId: task.id,
      title: task.title || task.name || actKey,
      petId,
      photoProof: {
        hasPhotoProof: true,
        // Only forward a stored (https) photo URL. The offline fallback passes the raw
        // base64 data: URL, which the server discards anyway and which would bloat the
        // callable payload and the persistent localStorage outbox on network retries.
        photoUrl: _remotePhotoUrl(photoUrl),
        aiConfidence: Number(aiConfidence) || 0,
        aiFeedback: String(aiFeedback || ''),
        badgeEarned: String(badgeEarned || '')
      }
    }, {
      idemId: actId,
      optimistic: {
        heroId,
        txnId: actId,
        deltas: optimisticDeltas
      }
    });
  });

  _wrapShadow(store, 'completeToothbrushBattle', function (shadow, bossId = 'sugar_bandit', durationSec = 120, avgCadence = 85, combatStats = {}) {
    const heroId = _heroId(this);
    const petId = _activePetId(this);
    const actKey = String(bossId);
    // One morning and one evening brush per kid per day: the cycle is the day and
    // the brush the app just logged (am or pm).
    const brushLog = _newCompletionLog(this, heroId, null);
    const slot = brushLog && getTaskAliasGroup(brushLog.taskId).includes('bedtime_brush') ? 'pm' : 'am';
    const actCycle = `${_today(this)}_${slot}`;
    // The server counts the battle as this brush (once a day, and its points go to a parent).
    const slotTaskId = slot === 'pm' ? 'bedtime_brush' : 'morning_brush';
    const actId = makeActivityId('toothbrush_battle', heroId, actKey, actCycle);
    const actPromise = ledgerClient.run('recordActivity', {
      heroId,
      ..._observed(shadow, heroId),
      activityType: 'toothbrush_battle',
      activityId: actKey,
      cycleId: actCycle,
      taskId: slotTaskId,
      title: slot === 'pm' ? 'Evening Toothbrush Battle' : 'Morning Toothbrush Battle',
      petId,
      metadata: { bossId, durationSec, avgCadence, combatStats }
    }, { idemId: actId });

    // No badge grant here: the Mint Knight Battle Crest is a 90-Token shop item
    // in the app, not a battle prize, and the server refuses a free grant of it.
    return actPromise;
  });

  _wrapShadow(store, 'completeAiQuest', function (shadow, questId, verifiedResult = null) {
    const heroId = _heroId(this);
    const actKey = String(questId);
    const actCycle = String(_today(this));
    const actId = makeActivityId('ai_quest', heroId, actKey, actCycle);
    return ledgerClient.run('recordActivity', {
      heroId,
      ..._observed(shadow, heroId),
      activityType: 'ai_quest',
      activityId: actKey,
      cycleId: actCycle,
      taskId: questId,
      petId: _activePetId(this),
      metadata: { verifiedResult }
    }, { idemId: actId });
  });

  _wrapShadow(store, 'completeAdventureGame', function (shadow, gameId, score = 3, maxScore = 3) {
    const heroId = _heroId(this);
    const actKey = String(gameId);
    const actCycle = String(_nextNonce('adv'));
    const actId = makeActivityId('adventure_game', heroId, actKey, actCycle);
    return ledgerClient.run('recordActivity', {
      heroId,
      ..._observed(shadow, heroId),
      activityType: 'adventure_game',
      activityId: actKey,
      cycleId: actCycle,
      taskId: gameId,
      petId: _activePetId(this),
      metadata: { score, maxScore }
    }, { idemId: actId });
  });

  _wrapShadow(store, 'completeMovementRoutine', function (shadow, routineId, durationMinutes = 2, posesCompleted = 4, feverBursts = 1) {
    const heroId = _heroId(this);
    const actKey = String(routineId);
    const actCycle = String(_nextNonce('mov'));
    const actId = makeActivityId('movement_routine', heroId, actKey, actCycle);
    return ledgerClient.run('recordActivity', {
      heroId,
      ..._observed(shadow, heroId),
      activityType: 'movement_routine',
      activityId: actKey,
      cycleId: actCycle,
      taskId: routineId,
      petId: _activePetId(this),
      metadata: { durationMinutes, posesCompleted, feverBursts }
    }, { idemId: actId });
  });

  _wrapShadow(store, 'unlockParentWorldChest', function (shadow, chestId) {
    const heroId = _heroId(this);
    const actKey = String(chestId);
    const actCycle = String(_today(this));
    const actId = makeActivityId('world_chest', heroId, actKey, actCycle);
    return ledgerClient.run('recordActivity', {
      heroId,
      ..._observed(shadow, heroId),
      activityType: 'world_chest',
      activityId: actKey,
      cycleId: actCycle,
      taskId: chestId,
      petId: _activePetId(this)
    }, { idemId: actId });
  });

  _wrapShadow(store, 'completeWaypointChore', function (shadow, waypointId) {
    const heroId = _heroId(this);
    const actKey = String(waypointId);
    const day = String(_today(this));
    // Brushing is once a day; any other map chore can be done again after approval.
    const log = _newCompletionLog(this, heroId, null);
    const onceADay = !log || ONCE_A_DAY_CHORE_KEYS.has(canonicalTaskId(log.taskId)) || ONCE_A_DAY_CHORE_KEYS.has(canonicalTaskId(waypointId));
    const actCycle = onceADay ? day : `${day}_${log.id}`;
    const actId = makeActivityId('waypoint_chore', heroId, actKey, actCycle);
    return ledgerClient.run('recordActivity', {
      heroId,
      ..._observed(shadow, heroId),
      activityType: 'waypoint_chore',
      activityId: actKey,
      cycleId: actCycle,
      taskId: waypointId,
      petId: _activePetId(this)
    }, { idemId: actId });
  });

  _wrapShadow(store, 'completePajamasTidyStep', function (shadow) {
    const heroId = _heroId(this);
    const actKey = String('pajamas_tidy');
    const actCycle = String(_today(this));
    const actId = makeActivityId('pajamas_tidy', heroId, actKey, actCycle);
    return ledgerClient.run('recordActivity', {
      heroId,
      ..._observed(shadow, heroId),
      activityType: 'pajamas_tidy',
      activityId: actKey,
      cycleId: actCycle,
      taskId: 'pajamas_tidy',
      petId: _activePetId(this)
    }, { idemId: actId });
  });

  _wrapShadow(store, 'completeBedtimeStory', function (shadow, storyData) {
    const heroId = _heroId(this);
    const storyId = storyData?.id || 'bedtime_story';
    const actKey = String(storyId);
    const actCycle = String(_today(this));
    const actId = makeActivityId('bedtime_story', heroId, actKey, actCycle);
    return ledgerClient.run('recordActivity', {
      heroId,
      ..._observed(shadow, heroId),
      activityType: 'bedtime_story',
      activityId: actKey,
      cycleId: actCycle,
      taskId: 'bedtime_story',
      title: storyData?.title || 'Bedtime Story',
      petId: _activePetId(this)
    }, { idemId: actId });
  });

  _wrapShadow(store, 'claimExpeditionRewards', function (shadow, expeditionId) {
    const heroId = _heroId(this);
    // The app's code removes the expedition it claims; find it in the copy from before.
    const before = shadow.stateBefore?.activeExpeditions || [];
    const after = shadow.stateAfter?.activeExpeditions || [];
    const exp = before.find((e) => e && e.id === expeditionId)
      || before.find((e) => e && !after.some((a) => a && a.id === e.id));
    if (!exp) return null;
    const biomeId = exp.biomeId || exp.id;
    const actKey = String(`expedition_${biomeId}`);
    const actCycle = String(exp.id);
    const actId = makeActivityId('expedition', heroId, actKey, actCycle);
    const p = ledgerClient.run('recordActivity', {
      heroId,
      ..._observed(shadow, heroId),
      activityType: 'expedition',
      activityId: actKey,
      cycleId: actCycle,
      taskId: `expedition_${biomeId}`,
      petId: exp.petId ? String(exp.petId) : _activePetId(this)
    }, { idemId: actId });

    // Gear the expedition dropped (legacy adds it to the kid's inventory by name).
    const info = shadow.heroes?.[heroId];
    const drops = _listAdded(info?.ledgerBefore?.inventory, info?.ledgerAfter?.inventory);
    for (const dropId of drops) {
      const dropTxn = `${actId}_drop_${dropId}`;
      ledgerClient.run('grantItem', {
        heroId,
        kind: 'pet_gear',
        itemId: dropId,
        reason: 'expedition_drop',
        uniqueSuffix: dropTxn
      }, { idemId: dropTxn }).catch((err) => reportError(err, { service: 'ledgerStoreBridge', op: 'grantItem.expedition_drop' }));
    }
    return p;
  });

  _wrapShadow(store, 'completePetBathReward', function (shadow, petId) {
    const heroId = _heroId(this);
    const pid = _activePetId(this, petId);
    const actKey = String(pid || 'pet');
    const actCycle = String(_nextNonce('bath'));
    const actId = makeActivityId('pet_bath', heroId, actKey, actCycle);
    return ledgerClient.run('recordActivity', {
      heroId,
      ..._observed(shadow, heroId),
      activityType: 'pet_bath',
      activityId: actKey,
      cycleId: actCycle,
      petId: pid
    }, { idemId: actId });
  });

  _wrapShadow(store, 'recordArcadeResult', function (shadow, gameId, score = 0, options = {}) {
    const heroId = _heroId(this);
    const actKey = String(gameId);
    const actCycle = String(_nextNonce('arc'));
    const actId = makeActivityId('arcade', heroId, actKey, actCycle);
    return ledgerClient.run('recordActivity', {
      heroId,
      ..._observed(shadow, heroId),
      activityType: 'arcade',
      activityId: actKey,
      cycleId: actCycle,
      taskId: gameId,
      petId: _activePetId(this),
      requestedTokens: shadow.result?.coinsWon ?? 0,
      requestedSparks: shadow.result?.sparksWon ?? 0,
      metadata: { score, options }
    }, { idemId: actId });
  });

  _wrapShadow(store, 'discoverWorldSecret', function (shadow, shrineId) {
    const heroId = _heroId(this);
    const actKey = String(shrineId);
    const actCycle = String(_today(this));
    const actId = makeActivityId('world_secret', heroId, actKey, actCycle);
    return ledgerClient.run('recordActivity', {
      heroId,
      ..._observed(shadow, heroId),
      activityType: 'world_secret',
      activityId: actKey,
      cycleId: actCycle,
      taskId: shrineId,
      petId: _activePetId(this)
    }, { idemId: actId });
  });

  _wrapShadow(store, 'interactWithCustomLandmark', function (shadow, landmarkId) {
    const heroId = _heroId(this);
    const actKey = String(landmarkId);
    const actCycle = String(_today(this));
    const actId = makeActivityId('custom_landmark', heroId, actKey, actCycle);
    return ledgerClient.run('recordActivity', {
      heroId,
      ..._observed(shadow, heroId),
      activityType: 'custom_landmark',
      activityId: actKey,
      cycleId: actCycle,
      taskId: landmarkId,
      petId: _activePetId(this)
    }, { idemId: actId });
  });

  _wrapShadow(store, 'recordToyBoxInteraction', function (shadow, type) {
    const heroId = _heroId(this);
    const actKey = String(type || 'toy');
    const actCycle = String(_nextNonce('toy'));
    const actId = makeActivityId('toy_box', heroId, actKey, actCycle);
    return ledgerClient.run('recordActivity', {
      heroId,
      ..._observed(shadow, heroId),
      activityType: 'toy_box',
      activityId: actKey,
      cycleId: actCycle,
      taskId: type || 'toy',
      petId: _activePetId(this)
    }, { idemId: actId });
  });

  _wrapShadow(store, 'addCoins', function (shadow, amount) {
    const amt = Math.trunc(Number(amount) || 0);
    if (amt <= 0) return null;
    const heroId = _heroId(this);
    const actKey = String('coins');
    const actCycle = String(_nextNonce('coins'));
    const actId = makeActivityId('bonus_coins', heroId, actKey, actCycle);
    return ledgerClient.run('recordActivity', {
      heroId,
      ..._observed(shadow, heroId),
      activityType: 'toy_box',
      activityId: actKey,
      cycleId: actCycle,
      requestedTokens: amt
    }, {
      idemId: actId,
      optimistic: { heroId, txnId: actId, deltas: { [CURRENCIES.HABIT_TOKENS]: amt } }
    });
  });

  _wrapShadow(store, 'addXP', function (shadow, amount) {
    const amt = Math.trunc(Number(amount) || 0);
    if (amt <= 0) return null;
    const heroId = _heroId(this);
    const actKey = String('xp');
    const actCycle = String(_nextNonce('xp'));
    const actId = makeActivityId('bonus_xp', heroId, actKey, actCycle);
    return ledgerClient.run('recordActivity', {
      heroId,
      ..._observed(shadow, heroId),
      activityType: 'bonus_xp',
      activityId: actKey,
      cycleId: actCycle,
      requestedXp: amt
    }, {
      idemId: actId,
      optimistic: { heroId, txnId: actId, deltas: { [CURRENCIES.HERO_XP]: amt } }
    });
  });

  _wrapShadow(store, 'addPetSparks', function (shadow, petId, amount = 15, heroIdArg = null) {
    const amt = Math.trunc(Number(amount) || 0);
    if (amt <= 0) return null;
    const heroId = heroIdArg || _heroId(this);
    return _sendPetSparks(this, shadow, heroId, _activePetId(this, petId), amt);
  });

  // Evolution Sparks is a display mirror of the active pet's PET_SPARKS, and habit
  // pet care pays sparks too: send whatever sparks the app's code added.
  const _sendShadowSparks = function (shadow) {
    const heroId = _heroId(this);
    const pets = shadow.heroes?.[heroId]?.delta?.pets || {};
    const sends = Object.entries(pets)
      .filter(([, d]) => d.PET_SPARKS > 0)
      .map(([pid, d]) => _sendPetSparks(this, shadow, heroId, pid, d.PET_SPARKS));
    return sends.length > 0 ? Promise.all(sends) : null;
  };
  _wrapShadow(store, 'addEvolutionSparks', _sendShadowSparks);
  _wrapShadow(store, 'syncHabitPetCare', _sendShadowSparks);

  _wrapShadow(store, 'addPetTrainingXp', function (shadow, petId, amount = 25) {
    const amt = Math.trunc(Number(amount) || 0);
    if (amt <= 0) return null;
    const heroId = _heroId(this);
    const pid = _activePetId(this, petId);
    const actKey = String(pid || 'pet');
    const actCycle = String(_nextNonce('ptrain'));
    const actId = makeActivityId('pet_training', heroId, actKey, actCycle);
    return ledgerClient.run('recordActivity', {
      heroId,
      ..._observed(shadow, heroId),
      activityType: 'pet_training',
      activityId: actKey,
      cycleId: actCycle,
      petId: pid,
      requestedPetXp: amt
    }, {
      idemId: actId,
      optimistic: pid ? { heroId, txnId: actId, deltas: { [`${CURRENCIES.PET_XP}:${pid}`]: amt } } : undefined
    });
  });

  _wrapShadow(store, 'addPetCareXp', function (shadow, petId, amount = 15) {
    const amt = Math.trunc(Number(amount) || 0) * 2;
    if (amt <= 0) return null;
    const heroId = _heroId(this);
    const pid = _activePetId(this, petId);
    const actKey = String(pid || 'pet');
    const actCycle = String(_nextNonce('pcare'));
    const actId = makeActivityId('pet_care', heroId, actKey, actCycle);
    return ledgerClient.run('recordActivity', {
      heroId,
      ..._observed(shadow, heroId),
      activityType: 'pet_care',
      activityId: actKey,
      cycleId: actCycle,
      petId: pid,
      requestedPetXp: amt
    }, {
      idemId: actId,
      optimistic: pid ? { heroId, txnId: actId, deltas: { [`${CURRENCIES.PET_XP}:${pid}`]: amt } } : undefined
    });
  });

  // Parent actions (approvals, gifts, deletes) always reach the server, even when
  // the app's own code finds nothing to change locally.
  // =========================================================================
  // 2. PARENT APPROVALS & DENIALS
  // =========================================================================

  _wrapShadow(store, 'approveParentRequest', function (shadow, reqId) {
    const pending = walletService.getPendingApprovals().find((r) => r.id === reqId || r.requestId === reqId);
    const requestId = pending?.requestId || reqId;
    const heroId = pending?.heroId || pending?.kidId || undefined;
    const runOpts = heroId ? { queueOnNetworkError: false, queueKey: heroId } : { queueOnNetworkError: false };
    if (_isRewardRequest(pending)) {
      return ledgerClient.run('approveReward', { requestId }, runOpts);
    }
    return ledgerClient.run('approveTaskPoints', { requestId }, runOpts);
  }, { always: true });

  _wrapShadow(store, 'rejectParentRequest', function (shadow, reqId) {
    const pending = walletService.getPendingApprovals().find((r) => r.id === reqId || r.requestId === reqId);
    const requestId = pending?.requestId || reqId;
    const heroId = pending?.heroId || pending?.kidId || undefined;
    const runOpts = heroId ? { queueOnNetworkError: false, queueKey: heroId } : { queueOnNetworkError: false };
    if (_isRewardRequest(pending)) {
      return ledgerClient.run('rejectReward', { requestId }, runOpts);
    }
    return ledgerClient.run('rejectTask', { requestId }, runOpts);
  }, { always: true });

  _wrap(store, 'approveAllPendingRequests', function () {
    return _runBulkParentApprovals(this, 'approveParentRequest');
  });

  // "Clear stuck approvals": the pending list comes from the server, so clearing it
  // locally would be undone by the next update. Reject each request on the server
  // instead (a rejected chore reopens for a redo, a reward request is refunded).
  _wrap(store, 'clearAllPendingApprovals', function () {
    return _runBulkParentApprovals(this, 'rejectParentRequest');
  });

  // =========================================================================
  // 3. SPENDS, PURCHASES, HOLDS, GRANTS & REVOKES
  // =========================================================================

  _wrapShadow(store, 'buyPet', function (shadow, petId) {
    const heroId = _heroId(this);
    // store.buyPet only charges for a pet the kid does not own yet. Picking an
    // owned pet (or a second tap on Unlock) just equips it: save that switch,
    // but never send a purchase for it.
    if (!_charged(shadow, heroId)) return null;
    const clientTxnId = _nextNonce(`buy_pet_${petId}`);
    const price = typeof this.getPetPrice === 'function' ? this.getPetPrice(petId) : 150;
    return ledgerClient.run('purchase', {
      heroId,
      kind: 'pet',
      itemId: String(petId),
      clientUuid: clientTxnId
    }, {
      idemId: clientTxnId,
      optimistic: { heroId, txnId: clientTxnId, deltas: { [CURRENCIES.HABIT_TOKENS]: -price } }
    });
  });

  _wrapShadow(store, 'buyHabitatSlot', function () {
    const heroId = _heroId(this);
    const clientTxnId = _nextNonce('buy_habitat_slot');
    return ledgerClient.run('purchase', {
      heroId,
      kind: 'habitat_slot',
      itemId: 'habitat_slot',
      clientUuid: clientTxnId
    }, {
      idemId: clientTxnId,
      optimistic: { heroId, txnId: clientTxnId, deltas: { [CURRENCIES.HABIT_TOKENS]: -250 } }
    });
  });

  _wrapShadow(store, 'buyProfileTheme', function (shadow, themeId) {
    const heroId = _heroId(this);
    if (!_charged(shadow, heroId)) return null;
    const clientTxnId = _nextNonce(`buy_theme_${themeId}`);
    return ledgerClient.run('purchase', {
      heroId,
      kind: 'theme',
      itemId: String(themeId),
      clientUuid: clientTxnId
    }, { idemId: clientTxnId });
  });

  _wrapShadow(store, 'buyDigitalGear', function (shadow, gearId) {
    const heroId = _heroId(this);
    if (!_charged(shadow, heroId, gearId)) return null;
    const gear = (this.state.digitalGear || []).find((g) => g.id === gearId);
    const petId = _activePetId(this);
    const clientTxnId = _nextNonce(`buy_gear_${gearId}`);
    return ledgerClient.run('purchase', {
      heroId,
      kind: gear?.isCustomStudio ? 'studio_item' : 'digital_gear',
      itemId: String(gearId),
      petId,
      clientUuid: clientTxnId
    }, { idemId: clientTxnId });
  });

  _wrapShadow(store, 'buyAndEquipGear', function (shadow, petId, slot, item) {
    const heroId = _heroId(this);
    if (!_charged(shadow, heroId)) return null;
    const itemId = typeof item === 'string' ? item : (item?.id || item?.name);
    const clientTxnId = _nextNonce(`buy_pet_gear_${itemId}`);
    return ledgerClient.run('purchase', {
      heroId,
      // Gear the Shop also sells is bought at the Shop's price.
      kind: this.getShopPetGear?.(item) ? 'digital_gear' : 'pet_gear',
      itemId: String(itemId),
      petId: _activePetId(this, petId),
      metadata: { slot },
      clientUuid: clientTxnId
    }, { idemId: clientTxnId });
  });

  _wrapShadow(store, 'buyTreatPack', function (shadow, treatId) {
    const heroId = _heroId(this);
    const clientTxnId = _nextNonce(`buy_treat_${treatId}`);
    return ledgerClient.run('purchase', {
      heroId,
      kind: 'treat',
      itemId: String(treatId),
      clientUuid: clientTxnId
    }, { idemId: clientTxnId });
  });

  _wrapShadow(store, 'unlockHQFurniture', function (shadow, furnitureId) {
    // The app's code checks the Tokens, places the item and shows the screens;
    // the server charges for it when the app unlocked something new.
    if (!shadow.newFurnitureIds.map(String).includes(String(furnitureId))) return null;
    const heroId = _heroId(this);
    const clientTxnId = _nextNonce(`buy_hq_${furnitureId}`);
    return ledgerClient.run('purchase', {
      heroId,
      kind: 'hq_furniture',
      itemId: String(furnitureId),
      clientUuid: clientTxnId
    }, { idemId: clientTxnId });
  });

  // Placing furniture only changes the kid's HQ layout, which the shadow saves to
  // their profile; ownership was already checked by the app against the inventory.
  _wrapShadow(store, 'equipHQFurniture', function () {
    return null;
  });

  _wrapShadow(store, 'checkHQMilestoneUnlocks', function (shadow) {
    const heroId = _heroId(this);
    const ids = shadow.newFurnitureIds || [];
    if (ids.length === 0) return null;
    return _settleBatch(ids.map((itemId) => {
      const clientTxnId = `hq_milestone_${heroId}_${itemId}`;
      return ledgerClient.run('grantItem', {
        heroId,
        kind: 'hq_furniture',
        itemId: String(itemId),
        reason: 'hq_milestone',
        uniqueSuffix: clientTxnId
      }, { idemId: clientTxnId });
    }), 'checkHQMilestoneUnlocks');
  });

  // Things a parent makes in the Studio, by the kind the Shop sells them as.
  const heroIdsFor = (item) => (!item.targetChildProfile || item.targetChildProfile === 'all'
    ? (store.state.heroes || []).map((h) => h.id)
    : [item.targetChildProfile]);
  const LISTS_OF_MADE = { Weapon: 'parentCustomWeapons', Gear: 'parentCustomGear', Toy: 'parentCustomToys', Food: 'parentCustomFood', Furniture: 'parentCustomFurniture' };
  for (const [name, kind] of [['Weapon', 'digital_gear'], ['Gear', 'digital_gear'], ['Toy', 'digital_gear'], ['Food', 'digital_gear'], ['Furniture', 'hq_furniture']]) {
    const publish = `publishCustomAI${name}`;
    _wrapShadow(store, publish, (shadow, published) => {
      const item = shadow.result;
      if (!item?.id) return null;
      const itemId = String(item.id);
      const isForAll = !item.targetChildProfile || item.targetChildProfile === 'all';
      const entry = (more) => ledgerClient.run('upsertCatalog', {
        itemId,
        title: item.name || item.title || itemId,
        heroIds: isForAll ? [] : heroIdsFor(item),
        ...(name === 'Food' ? { servingsPerPurchase: Math.max(1, Math.trunc(Number(item.quantityPerPurchase)) || 1) } : {}),
        active: true,
        ...more
      });
      if (item.deliveryMethod === 'hero_shop') return entry({ kind, costCoins: Math.max(1, Math.trunc(Number(item.costCoins)) || 1) });
      const giftKind = name === 'Furniture' ? kind : 'studio_item';
      if (item.deliveryMethod === 'habit_bounty') {
        // The server counts the days, and gives it when the kid opens the box.
        const { habitId, targetStreakDays } = published.bountyRequirement || {};
        return ledgerClient.run('setHabitGoal', {
          itemId,
          kind: giftKind,
          title: item.name || item.title || itemId,
          habitId: habitId || 'any',
          targetDays: Math.min(MAX_GOAL_DAYS, Math.max(1, Math.trunc(Number(targetStreakDays)) || 3)),
          heroId: isForAll ? null : String(item.targetChildProfile),
          ...(name === 'Food' ? { servings: Math.min(100, Math.max(1, Math.trunc(Number(item.quantityPerPurchase)) || 1)) } : {})
        });
      }
      if (item.deliveryMethod !== 'instant_gift') return null;
      // The parent's session gives it now; the gift box only unwraps it.
      const give = () => _settleBatch(heroIdsFor(item).map((heroId) => {
        const uniqueSuffix = `gift_${heroId}_${itemId}`;
        return ledgerClient.run('grantItem', { heroId, kind: giftKind, itemId, reason: 'parent_gift', uniqueSuffix }, { idemId: uniqueSuffix });
      }), publish);
      return name === 'Furniture' ? give() : entry({ kind: giftKind, costCoins: 0 }).then(give);
    }, { always: true, undo: (shadow) => store[`deleteCustomAI${name}`]?.(shadow.result?.id) });

    // Kids keep what they have. A gift nobody unwrapped yet goes back.
    const takeBack = `deleteCustomAI${name}`;
    const original = store[takeBack];
    if (typeof original !== 'function') continue;
    let waiting = [];
    let soldKinds = [];
    store[takeBack] = function (itemId) {
      // Turn off the entry that is there: a gift, also for a goal, has another kind than an item for sale, and furniture that was given has none.
      const way = (this.state[LISTS_OF_MADE[name]] || []).find((item) => item?.id === itemId)?.deliveryMethod;
      soldKinds = !way || way === 'hero_shop' ? [kind] : ['instant_gift', 'habit_bounty'].includes(way) && name !== 'Furniture' ? ['studio_item'] : [];
      waiting = (this.state.heroes || []).map((h) => h.id)
        .filter((id) => this.getGiftCratesForHero?.(id).some((c) => c.item?.id === itemId) && walletService.heroOwnsItem(id, null, itemId));
      return original.call(this, itemId);
    };
    _wrapShadow(store, takeBack, (shadow, id) => {
      if (!shadow.result) return null;
      const itemId = String(id);
      return _settleBatch([
        ...soldKinds.map((soldAs) => ledgerClient.run('upsertCatalog', { kind: soldAs, itemId, active: false })),
        ...(walletService.getHabitGoals()?.goals?.[itemId] ? [ledgerClient.run('removeHabitGoal', { itemId })] : []),
        ...waiting.map((heroId) => ledgerClient.run('revokeItem', { heroId, itemId, clientUuid: `delete_${itemId}` }, { queueOnNetworkError: false }))
      ], takeBack, { allowAllFailed: true });
    }, { always: true });
  }

  _wrapShadow(store, 'startPetExpedition', function (shadow, petId, biomeId = 'fern_woods', durationMinutes = 15, snackPacked = false) {
    // Expeditions are free; only a packed snack costs 5 Tokens (as in legacy mode).
    if (!snackPacked) return Promise.resolve({ started: true, fee: 0 });
    const heroId = _heroId(this);
    const clientTxnId = _nextNonce(`fee_exp_${biomeId}`);
    return ledgerClient.run('purchase', {
      heroId,
      kind: 'fee',
      itemId: 'expedition_snack',
      petId: _activePetId(this, petId),
      metadata: { biomeId, durationMinutes, snackPacked },
      clientUuid: clientTxnId
    }, {
      idemId: clientTxnId,
      optimistic: { heroId, txnId: clientTxnId, deltas: { [CURRENCIES.HABIT_TOKENS]: -5 } }
    });
  });

  _wrapShadow(store, 'feedAllPetsPicnic', function () {
    const heroId = _heroId(this);
    const clientTxnId = _nextNonce('fee_picnic');
    return ledgerClient.run('purchase', {
      heroId,
      kind: 'fee',
      itemId: 'picnic',
      clientUuid: clientTxnId
    }, {
      idemId: clientTxnId,
      optimistic: { heroId, txnId: clientTxnId, deltas: { [CURRENCIES.HABIT_TOKENS]: -15 } }
    });
  });

  _wrapShadow(store, 'feedSinglePet', function (shadow, petId) {
    const heroId = _heroId(this);
    const clientTxnId = _nextNonce(`fee_feed_${petId}`);
    return ledgerClient.run('purchase', {
      heroId,
      kind: 'fee',
      itemId: 'feed_single_pet',
      petId: _activePetId(this, petId),
      clientUuid: clientTxnId
    }, { idemId: clientTxnId });
  });

  _wrapShadow(store, 'choosePet', function (shadow, petId, type = 'starter') {
    const heroId = _heroId(this);
    const clientTxnId = `starter_pet_${heroId}_${type}_${petId}`;
    return ledgerClient.run('grantItem', {
      heroId,
      kind: 'pet',
      itemId: String(petId),
      reason: 'starter_pet',
      metadata: { type },
      uniqueSuffix: clientTxnId
    }, { idemId: clientTxnId });
  });

  _wrapShadow(store, 'adoptPetIntoSlot', function (shadow, petId) {
    const heroId = _heroId(this);
    const info = shadow.heroes?.[heroId];
    const sends = [];
    // When the slots are full the app offers to buy one first (250 Tokens).
    const slotsBefore = Number(info?.ledgerBefore?.habitatSlots) || 1;
    const slotsAfter = Number(info?.ledgerAfter?.habitatSlots) || slotsBefore;
    for (let i = slotsBefore; i < slotsAfter; i++) {
      const slotTxn = _nextNonce('buy_habitat_slot');
      sends.push(ledgerClient.run('purchase', {
        heroId,
        kind: 'habitat_slot',
        itemId: 'habitat_slot',
        clientUuid: slotTxn
      }, { idemId: slotTxn }));
    }
    if (_listAdded(info?.ledgerBefore?.unlockedPetIds, info?.ledgerAfter?.unlockedPetIds).includes(String(petId))) {
      const clientTxnId = _nextNonce(`adopt_pet_${petId}`);
      // The pet is granted after the slot is paid for.
      return Promise.all(sends).then(() => ledgerClient.run('grantItem', {
        heroId,
        kind: 'pet',
        itemId: String(petId),
        reason: 'adopt',
        uniqueSuffix: clientTxnId
      }, { idemId: clientTxnId }));
    }
    return sends.length > 0 ? Promise.all(sends) : null;
  });

  _wrapShadow(store, 'hatchMagicEgg', function (shadow, eggId) {
    // The egg turns into the pet the app's code unlocked (egg.petId, not the egg id).
    const heroId = _heroId(this);
    const info = shadow.heroes?.[heroId];
    const petIds = _listAdded(info?.ledgerBefore?.unlockedPetIds, info?.ledgerAfter?.unlockedPetIds);
    const petId = petIds[0] || (shadow.result && shadow.result.petId) || null;
    // An egg made before December 2026 came with its pet: hatching only shows it.
    if (!petId || walletService.heroOwnsItem(heroId, 'pet', petId)) return null;
    const clientTxnId = `egg_hatch_${heroId}_${eggId}`;
    return ledgerClient.run('grantItem', {
      heroId,
      kind: 'pet',
      itemId: String(petId),
      reason: 'egg_hatch',
      eggItemId: String(eggId),
      uniqueSuffix: clientTxnId
    }, { idemId: clientTxnId });
  });

  _wrapShadow(store, 'addCustomAIPet', function (shadow, petConfig, deliveryMode = 'egg') {
    if (!petConfig) return null;
    // Use the ids the app's code gave the new pet and its egg, so hatching later
    // consumes the same egg the server granted.
    const pets = Array.isArray(this.state.pets) ? this.state.pets : [];
    const pet = [...pets].reverse().find((p) => p && (p.id === petConfig.id || (petConfig.name && p.name === petConfig.name)));
    const petId = pet?.id || petConfig.id;
    if (!petId) return null;
    const kind = deliveryMode === 'egg' || deliveryMode === 'magic_egg' ? 'egg' : 'pet';
    const itemId = kind === 'egg' ? `egg_${petId}` : String(petId);
    const target = petConfig.targetChildProfile || pet?.targetChildProfile || 'all';
    const targets = target === 'all' ? (this.state.heroes || []).map((h) => h.id) : [target];
    return _settleBatch(targets.map((hid) => {
      const clientTxnId = `parent_pet_${hid}_${itemId}`;
      return ledgerClient.run('grantItem', {
        heroId: hid,
        kind,
        itemId,
        reason: 'parent_pet',
        uniqueSuffix: clientTxnId
      }, { idemId: clientTxnId });
    }), 'addCustomAIPet');
  }, { always: true });

  _wrapShadow(store, 'deductPetSparks', function (shadow, petId, amount = 100, heroIdArg = null) {
    const heroId = heroIdArg || _heroId(this);
    const pid = _activePetId(this, petId);
    const clientUuid = _nextNonce(`spend_sparks_${pid}`);
    return ledgerClient.run('spend', {
      heroId,
      reason: 'pet_evolution_spark_spend',
      currency: CURRENCIES.PET_SPARKS,
      petId: pid,
      amount: Math.abs(Math.trunc(Number(amount) || 0)),
      clientUuid
    }, { idemId: clientUuid });
  });

  _wrapShadow(store, 'deductPetTrainingXp', function (shadow, petId, amount = 0, heroIdArg = null) {
    const heroId = heroIdArg || _heroId(this);
    const pid = _activePetId(this, petId);
    const clientUuid = _nextNonce(`spend_pet_xp_${pid}`);
    return ledgerClient.run('spend', {
      heroId,
      reason: 'pet_training_reset',
      currency: CURRENCIES.PET_XP,
      petId: pid,
      amount: Math.abs(Math.trunc(Number(amount) || 0)),
      clientUuid
    }, { idemId: clientUuid });
  });

  _wrapShadow(store, 'feedPetConsumableSnack', function (shadow, snackId) {
    const heroId = _heroId(this);
    const clientTxnId = _nextNonce(`consume_snack_${snackId}`);
    return ledgerClient.run('consume', {
      heroId,
      itemId: String(snackId),
      quantity: 1,
      petId: _activePetId(this),
      clientUuid: clientTxnId
    }, { idemId: clientTxnId });
  });

  _wrapShadow(store, 'feedPetTreat', function (shadow, petId = null, treatId = 'crunchy_apple') {
    const heroId = _heroId(this);
    const clientTxnId = _nextNonce(`consume_treat_${treatId}`);
    return ledgerClient.run('consume', {
      heroId,
      itemId: String(treatId),
      quantity: 1,
      petId: _activePetId(this, petId),
      clientUuid: clientTxnId
    }, { idemId: clientTxnId });
  });

  _wrapShadow(store, 'redeemRealLifeReward', function (shadow, rewardId) {
    const heroId = _heroId(this);
    const reward = (this.state.realLifeRewards || []).find((r) => r.id === rewardId);
    const clientTxnId = _nextNonce(`hold_reward_${rewardId}`);
    return ledgerClient.run('requestReward', {
      heroId,
      rewardId: String(rewardId),
      requestId: clientTxnId,
      title: reward?.title || String(rewardId)
    }, { idemId: clientTxnId });
  });

  _wrapShadow(store, 'grantStudioItemToHero', function (shadow, item, category, heroIdArg) {
    const heroId = heroIdArg || _heroId(this);
    const itemId = typeof item === 'string' ? item : (item?.id || `studio_${Date.now()}`);
    // Already the kid's since the parent gave it: this only unwraps it.
    if (walletService.heroOwnsItem(heroId, null, itemId)) return null;
    const kind = category === 'furniture' ? 'hq_furniture' : 'studio_item';
    const clientTxnId = _nextNonce(`gift_${heroId}_${itemId}`);
    return ledgerClient.run('grantItem', {
      heroId,
      kind,
      itemId: String(itemId),
      reason: 'parent_gift',
      uniqueSuffix: clientTxnId
    }, { idemId: clientTxnId });
  }, { always: true });

  // =========================================================================
  // 4. HERO LIFECYCLE & PROFILE EDITS
  // =========================================================================

  _wrapShadow(store, 'addHero', function (shadow, data = {}) {
    // The app's code makes the kid (its id, avatar, defaults); the server opens a
    // wallet and profile for that same id.
    const heroId = shadow.addedHeroIds[0];
    if (!heroId) return null;
    const hero = (this.state.heroes || []).find((h) => h && h.id === heroId) || {};
    const profile = {};
    for (const [k, v] of Object.entries(hero)) {
      if (LEDGER_HERO_KEY_SET.has(k) || k === 'id' || v === undefined) continue;
      if (k === 'profileFieldStamps') {
        const cleanStamps = sanitizeProfileFieldStamps(v);
        if (Object.keys(cleanStamps).length > 0) profile.profileFieldStamps = cleanStamps;
        continue;
      }
      profile[k] = v;
    }
    return ledgerClient.run('openWallet', {
      heroId,
      profile: JSON.parse(JSON.stringify(profile)),
      starting: {
        coins: Number(data.coins ?? hero.coins) || 0,
        points: Number(data.points ?? hero.points) || 0,
        level: Number(data.level ?? hero.level) || 1
      }
    }, { queueOnNetworkError: false });
  });

  _wrapShadow(store, 'deleteHero', function (shadow, heroId) {
    return ledgerClient.run('closeWallet', { heroId, clientUuid: _nextNonce(`close_${heroId}`) }, { queueOnNetworkError: false });
  }, { always: true });

  _wrapShadow(store, 'editHero', function (shadow, heroId, updatedData = {}) {
    const promises = [];
    const ledgerAdjust = {};
    const LEDGER_KEYS = new Set(['coins', 'points', 'xp', 'level', 'sparks', 'evolutionSparks', 'unlockedPetIds', 'habitatSlots']);

    for (const [k, v] of Object.entries(updatedData)) {
      if (LEDGER_KEYS.has(k)) ledgerAdjust[k] = v;
    }

    // Name, avatar and other profile fields are saved from the shadow.
    // Parent edits become 'adjust' entries: the difference between the wallet and
    // the value the parent typed, so the ledger keeps a record of every change.
    const wallet = walletService.getWallet(heroId) || {};
    const balances = wallet.balances || {};
    const deltas = [
      ['coins', CURRENCIES.HABIT_TOKENS],
      ['points', CURRENCIES.GOLD_POINTS]
    ];
    for (const [field, currency] of deltas) {
      if (ledgerAdjust[field] === undefined) continue;
      const target = Math.max(0, Math.trunc(Number(ledgerAdjust[field]) || 0));
      const amount = target - (Number(balances[currency]) || 0);
      if (amount === 0) continue;
      const clientUuid = _nextNonce(`adjust_${heroId}_${field}`);
      promises.push(ledgerClient.run('adjust', {
        heroId,
        currency,
        amount,
        memo: `parent edit: ${field}`,
        clientUuid
      }, { queueOnNetworkError: false }));
    }
    if (ledgerAdjust.level !== undefined) {
      const clientUuid = _nextNonce(`adjust_${heroId}_level`);
      promises.push(ledgerClient.run('adjust', {
        heroId,
        currency: CURRENCIES.HERO_XP,
        targetLevel: Math.max(1, Math.trunc(Number(ledgerAdjust.level) || 1)),
        memo: 'parent edit: level',
        clientUuid
      }, { queueOnNetworkError: false }));
    }

    return Promise.all(promises);
  });

  // =========================================================================
  // 5. CATALOG WRITERS (reward rules: rewardRules.js)
  // =========================================================================

  // The saved title, so a reward the server doesn't have yet gets its real name.
  const rewardTitle = (rewardId) => {
    const title = (store.state.realLifeRewards || []).find((r) => r?.id === rewardId)?.title;
    return title ? { title } : {};
  };

  _wrap(store, 'addNewRealLifeReward', function (orig, rewardData) {
    const res = orig.call(this, rewardData);
    const reward = this.state.realLifeRewards.at(-1);
    ledgerClient.run('upsertCatalog', {
      kind: 'reward',
      itemId: reward.id,
      title: reward.title,
      costPoints: Math.max(1, Math.trunc(Number(reward.costPoints) || 50)),
      active: true,
      announce: true,
      ...(reward.heroIds ? { heroIds: reward.heroIds } : {})
    }).catch((err) => reportError(err, { service: 'ledgerStoreBridge', op: 'upsertCatalog.addNewRealLifeReward' }));
    return res;
  });

  _wrap(store, 'setRealLifeRewardHeroIds', function (orig, rewardId, heroIds) {
    const res = orig.call(this, rewardId, heroIds);
    if (!res) return res;
    const reward = (this.state.realLifeRewards || []).find((r) => r && r.id === rewardId);
    if (!reward) return res;
    this.__lastLedgerOp = ledgerClient.run('upsertCatalog', {
      kind: 'reward',
      itemId: String(reward.id),
      title: reward.title,
      costPoints: Math.max(1, Math.trunc(Number(reward.costPoints) || 50)),
      active: true,
      heroIds: Array.isArray(reward.heroIds) ? reward.heroIds : []
    }).catch((err) => reportError(err, { service: 'ledgerStoreBridge', op: 'upsertCatalog.setRealLifeRewardHeroIds' }));
    return res;
  });

  _wrap(store, 'deleteRealLifeReward', function (orig, rewardId) {
    const res = orig.call(this, rewardId);
    if (rewardId) {
      ledgerClient.run('upsertCatalog', { kind: 'reward', itemId: String(rewardId), active: false }).catch((err) => reportError(err, { service: 'ledgerStoreBridge', op: 'upsertCatalog.deleteRealLifeReward' }));
    }
    return res;
  });

  _wrap(store, 'updateAllPricing', function (orig, realLifeMap = {}, digitalMap = {}, themesMap = {}, statBonusMap = {}, foodSettingsMap = {}) {
    const res = orig.call(this, realLifeMap, digitalMap, themesMap, statBonusMap, foodSettingsMap);
    const updates = [];
    for (const [id, cost] of Object.entries(realLifeMap || {})) {
      updates.push(ledgerClient.run('upsertCatalog', {
        itemId: id,
        kind: 'reward',
        ...rewardTitle(id),
        costPoints: Math.max(1, parseInt(cost, 10) || 1),
        active: true
      }).catch((err) => reportError(err, { service: 'ledgerStoreBridge', op: 'upsertCatalog.updateAllPricing.reward' })));
    }
    for (const [id, cost] of Object.entries(digitalMap || {})) {
      updates.push(ledgerClient.run('upsertCatalog', {
        itemId: id,
        kind: 'digital_gear',
        costCoins: Math.max(1, parseInt(cost, 10) || 1),
        active: true
      }).catch((err) => reportError(err, { service: 'ledgerStoreBridge', op: 'upsertCatalog.updateAllPricing.digital_gear' })));
    }
    for (const [id, cost] of Object.entries(themesMap || {})) {
      updates.push(ledgerClient.run('upsertCatalog', {
        itemId: id,
        kind: 'theme',
        costCoins: Math.max(1, parseInt(cost, 10) || 1),
        active: true
      }).catch((err) => reportError(err, { service: 'ledgerStoreBridge', op: 'upsertCatalog.updateAllPricing.theme' })));
    }
    return Promise.all(updates).then(() => res);
  });

  _wrap(store, 'updateRealLifeRewardPrice', function (orig, rewardId, costPoints) {
    const res = orig.call(this, rewardId, costPoints);
    if (!res?.ok) return res;
    return ledgerClient.run('upsertCatalog', {
      itemId: String(rewardId),
      kind: 'reward',
      ...rewardTitle(rewardId),
      costPoints: res.costPoints,
      active: true
    }).then(() => res);
  });

  _wrap(store, 'updateDigitalGearPricing', function (orig, gearId, updates = {}) {
    const res = orig.call(this, gearId, updates);
    if (!res?.ok) return res;
    return ledgerClient.run('upsertCatalog', {
      itemId: String(gearId),
      kind: 'digital_gear',
      costCoins: res.costCoins,
      active: true
    }).then(() => res);
  });

  _wrap(store, 'updateProfileThemePrice', function (orig, themeId, costCoins) {
    const res = orig.call(this, themeId, costCoins);
    if (!res?.ok) return res;
    return ledgerClient.run('upsertCatalog', {
      itemId: String(themeId),
      kind: 'theme',
      costCoins: res.costCoins,
      active: true
    }).then(() => res);
  });

  return store;
}

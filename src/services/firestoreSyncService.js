import { doc, getDoc, setDoc, onSnapshot, updateDoc, deleteField, arrayRemove, arrayUnion } from "firebase/firestore";
import { db, isFirebaseAvailable, ensureAuthReady } from "../config/firebase.js";
import { auth } from "../config/firebase.js";
import { store, HERO_STAMPED_FIELDS } from "../state/store.js";
import {
  buildSlimDigitalGear,
  buildSlimProfileThemes,
  buildSlimRealLifeRewards,
  slimCatalogsForPersistence
} from "../state/catalogSerialization.js";
export { buildSlimDigitalGear };
import { persistentLink } from "./persistentLinkService.js";
import { secureRandomHex } from "../utils/secureRandom.js";
import { registerCatalog } from "../state/storeCatalogs.js";
import * as cloudHydration from "../state/workflows/cloudHydration.js";
import { walletService } from "./walletService.js";
import { ledgerClient } from "./ledgerClient.js";
import { domainSyncService, isSplitHousehold, DOMAIN_STATE_KEY_SET } from "./domainSyncService.js";
import { stripStoryImages, stripHeroStoryImages, stableStringify } from "../../shared/domainSync.js";
import { reportError, ignoreExpectedError } from "./telemetryService.js";
import { sendThrottledOpsAlert } from "./parentNotifyService.js";
import { streamLifecycleMonitor } from "./streamLifecycleMonitor.js";
import { usableHouseholdCode, isRetiredSharedHouseholdCode } from "../utils/householdHeuristics.js";
import { createVisibilityInterval } from "../utils/visibilityInterval.js";

// Every path that can receive a cloud snapshot goes through this service, so the
// hydration workflow ships with it: a snapshot is never dropped for want of a chunk.
registerCatalog('cloudHydration', cloudHydration);

const DEVICE_ID_KEY = 'stitch_device_id';
const QUOTA_EXHAUSTED_KEY = 'firestore_quota_exhausted_until';
const LEDGER_MODE_CACHE_KEY = 'lh_ledger_mode_cache_v1';
const LEDGER_MEMBER_CACHE_KEY = 'lh_ledger_member_v1';
const BOOT_PRESENCE_DELAY_MS = 2500;
const CLOUD_SYNC_DEBOUNCE_MS = 350;
const PRESENCE_HEARTBEAT_INTERVAL_MS = 5 * 60 * 1000;
const PUSH_FAILURE_RING_MAX = 20;
const RETRY_BASE_DELAY_MS = 2000;
const RETRY_MAX_DELAY_MS = 60000;
const ALWAYS_PUSHED_DOMAINS = Object.freeze(['tasks', 'habits']);

// These values describe the local UI/session and should never overwrite another
// device's active screen or authentication state.
const LOCAL_ONLY_STATE_KEYS = new Set([
  'isAuthenticated',
  'isAuthReady',
  'isPreviewMode',
  'previewSignUpPrompt',
  'householdSetupStep',
  'pendingHouseholdHandoff',
  'activeView',
  'previousView',
  'selectedPetDetailId',
  'selectedAdventureGameId',
  'petSelectionModal',
  'rewardModal',
  'feedbackNotice',
  'mysterySurprise',
  'activeUnboxingCrateId',
  'activeDrawer',
  'bossColosseum',
  'aiQuests',
  'heroAiQuestsMap',
  // The bedtime story being read right now belongs to the device reading it. Each act
  // carries an inline picture (about 700 KB), so syncing it filled most of the 1 MiB
  // household document, and other devices only ever overwrote it with their own copy.
  'activeBedtimeStory',
  // Bedtime sanctuary draft state (step, moral, wish, realm, narration toggles) is
  // local per hero on each device; daily pajamas completion syncs via taskCompletionLogs.
  'bedtimeSanctuaryState',
  // Dormant 3D forge state: hero_forge routes redirect to hero_hq with no active readers/writers.
  'heroForge'
]);

// Session-only keys that older builds wrote into stateSnapshot: every push deletes them
// so the cloud copy leaves the household document.
export const RETIRED_SNAPSHOT_KEYS = ['activeBedtimeStory', 'bedtimeSanctuaryState'];

const INLINE_IMAGE_MIN_CHARS = 4096;
const isFieldSentinel = (v) => Boolean(v && typeof v === 'object' && (v._methodName || v.__op));
const isPlainObject = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v) && !isFieldSentinel(v));
const WRITER_META_KEYS = new Set(['updatedAt', 'lastWriterSessionId', 'lastWriterDeviceId', 'devices']);
const SPLIT_TOP_LEVEL_KEYS = Object.freeze(['taskForest', 'habitIslands', 'taskCompletionLogs']);
const PROTECTED_NESTED_MAP_KEYS = new Set(['pin', 'parentUids', 'parentEmails', 'parents', 'pendingParentEmails']);

function normalizeHeroForBaseline(hero) {
  if (!isPlainObject(hero)) return hero;
  const rest = { ...hero };
  delete rest.updatedAt;
  delete rest.lastUpdated;
  return rest;
}

function collectMapChildKeys(val) {
  return isPlainObject(val) ? new Set(Object.keys(val)) : null;
}

function attachRemovedMapKeySentinels(prevKeys, nextObj, skipKeys = null) {
  if (!prevKeys || !isPlainObject(nextObj)) return nextObj;
  let patched = null;
  for (const prevKey of prevKeys) {
    if (Object.hasOwn(nextObj, prevKey)) continue;
    if (skipKeys && skipKeys.has(prevKey)) continue;
    if (!patched) patched = { ...nextObj };
    patched[prevKey] = deleteField();
  }
  return patched || nextObj;
}

/**
 * Last-resort trim: removes every inline picture (a data: URL longer than 4 KB) anywhere
 * in a sanitized push payload, in place. Small inline icons stay. Returns how many it removed.
 */
export function stripInlineImagesDeep(val) {
  let removed = 0;
  const walk = (node) => {
    if (!node || typeof node !== 'object' || isFieldSentinel(node)) return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    for (const [k, v] of Object.entries(node)) {
      if (typeof v === 'string' && v.length > INLINE_IMAGE_MIN_CHARS && v.startsWith('data:')) {
        delete node[k];
        removed += 1;
      } else {
        walk(v);
      }
    }
  };
  walk(val);
  return removed;
}

// Flat household-level active-hero wardrobe and hero card mirrors retired in favor
// of per-hero fields on heroesMap[heroId] (legacy) and households/{code}/heroes/{heroId} (ledger).
export const RETIRED_FLAT_WARDROBE_KEYS = Object.freeze([
  'equippedGearMap',
  'equippedPetGear',
  'equippedPetGearSlots',
  'equippedPetGearMap',
  'customGearDyesMap',
  'savedHeroCards'
]);

// Keys that are already synced as dedicated top-level fields on households/{CODE}
// or retired in favor of per-hero records.
// Writing them inside stateSnapshot too doubled/tripled payload size (~390 KB) or
// leaked active-hero wardrobe mirrors across siblings.
// We emit deleteField() for these keys in legacy mode so setDoc(..., { merge: true })
// physically removes the stale duplicates from existing stored household documents.
export const REDUNDANT_SNAPSHOT_KEYS = [
  'heroes',
  'selectedHero',
  'digitalGear',
  'pets',
  'profileThemes',
  'realLifeRewards',
  'heroHQ',
  'equippedGearMap',
  'equippedPetGear',
  'equippedPetGearSlots',
  'equippedPetGearMap',
  'customGearDyesMap',
  'savedHeroCards',
  'taskCompletionLogs',
  'taskLedgerLogs',
  'resolvedApprovals',
  'pendingApprovals',
  'inventory',
  'expeditionHistory'
];
const REDUNDANT_SNAPSHOT_KEY_SET = new Set(REDUNDANT_SNAPSHOT_KEYS);

// Keys refused by firestore.rules in migrating/authoritative ledger modes
export const AUTHORITATIVE_FORBIDDEN_KEYS = new Set([
  'heroes',
  'heroesMap',
  'selectedHero',
  'pendingApprovals',
  'resolvedApprovals',
  'inventory',
  'heroHQ',
  'petXpMap',
  'petLevelMap',
  'petSparkMap',
  ...RETIRED_FLAT_WARDROBE_KEYS
]);

export function sanitizeForFirestore(val, inArray = false) {
  if (val === undefined) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (val === null || typeof val !== 'object') return val;
  if (val instanceof Date) return val.toISOString();
  if (val._methodName || val.__op) return val;
  if (Array.isArray(val)) {
    // Firestore rejects directly nested arrays ([[...]]) with invalid-argument.
    if (inArray) {
      return JSON.stringify(val);
    }
    return val.map((item) => sanitizeForFirestore(item, true));
  }
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    // Firestore rejects empty-string map keys ("") with invalid-argument.
    if (!k || v === undefined) continue;
    out[k] = sanitizeForFirestore(v, false);
  }
  return out;
}

/** Drop the lists a split household keeps in subcollections from a household doc snapshot. */
export function stripDomainLists(cloudData) {
  if (!cloudData || typeof cloudData !== 'object') return cloudData;
  for (const key of DOMAIN_STATE_KEY_SET) delete cloudData[key];
  if (cloudData.stateSnapshot && typeof cloudData.stateSnapshot === 'object') {
    for (const key of DOMAIN_STATE_KEY_SET) delete cloudData.stateSnapshot[key];
  }
  return cloudData;
}

function canPushParentEmails(state) {
  const parentUser = state?.household?.parentUser;
  if (parentUser && !parentUser.isAnonymous && parentUser.emailVerified === false) {
    return false;
  }
  const liveAuthUser = auth?.currentUser;
  if (liveAuthUser && !liveAuthUser.isAnonymous && liveAuthUser.emailVerified !== true) {
    return false;
  }
  return true;
}

export function buildCloudStateSnapshot(state, { includeDeletes = true, authoritative = !walletService.isLegacyLedger() } = {}) {
  const snapshot = {};
  Object.entries(state || {}).forEach(([key, value]) => {
    if (LOCAL_ONLY_STATE_KEYS.has(key) || key === 'devices' || REDUNDANT_SNAPSHOT_KEY_SET.has(key)) return;
    if (authoritative && AUTHORITATIVE_FORBIDDEN_KEYS.has(key)) return;
    if (key === 'household' && value && typeof value === 'object') {
      const cleanedHh = { ...value };
      delete cleanedHh.lastSync;
      // Monotonic guard: only write 'completed' to cloud snapshots; omit 'first_quest' so stale devices never regress completed households
      if (cleanedHh.onboardingStage === 'completed') {
        cleanedHh.onboardingStage = 'completed';
      } else {
        delete cleanedHh.onboardingStage;
      }
      // Never push empty parentUids/parentEmails that would trip anti-takeover rules on non-parent devices
      if (!Array.isArray(cleanedHh.parentUids) || cleanedHh.parentUids.length === 0) {
        delete cleanedHh.parentUids;
      }
      if (!canPushParentEmails(state) || !Array.isArray(cleanedHh.parentEmails) || cleanedHh.parentEmails.length === 0) {
        delete cleanedHh.parentEmails;
      }
      if (authoritative) {
        // Who the parents are lives in the server-written top-level fields.
        delete cleanedHh.parents;
        delete cleanedHh.parentUids;
        delete cleanedHh.parentEmails;
        delete cleanedHh.pendingParentEmails;
      }
      snapshot.household = cleanedHh;
      return;
    }
    if (authoritative && key === 'parentSettings' && value && typeof value === 'object') {
      const cleaned = { ...value };
      delete cleaned.pin;
      snapshot.parentSettings = cleaned;
      return;
    }
    snapshot[key] = value;
  });
  if (includeDeletes && !authoritative) {
    for (const key of REDUNDANT_SNAPSHOT_KEYS) {
      snapshot[key] = deleteField();
    }
  }
  return snapshot;
}

export function isQuotaExhaustedGlobal() {
  try {
    const raw = localStorage.getItem(QUOTA_EXHAUSTED_KEY);
    if (raw) {
      const until = Number(raw);
      if (Date.now() < until) {
        return true;
      }
      localStorage.removeItem(QUOTA_EXHAUSTED_KEY);
    }
  } catch (err) {
    ignoreExpectedError('quota_storage_read', err);
  }
  return false;
}

export function markQuotaExhaustedGlobal(cooldownMs) {
  try {
    const now = new Date();
    // Default cooldown: until tomorrow at 00:05 UTC (when Google Cloud daily free quota resets)
    const tomorrowUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 5, 0));
    const defaultMs = Math.max(30 * 60 * 1000, tomorrowUtc.getTime() - now.getTime());
    const duration = typeof cooldownMs === 'number' && cooldownMs > 0 ? cooldownMs : defaultMs;
    const until = Date.now() + duration;
    localStorage.setItem(QUOTA_EXHAUSTED_KEY, String(until));
    console.info(`🛡️ Firestore write quota protected until ${new Date(until).toLocaleTimeString()}. Using local-first storage.`);
  } catch (err) {
    ignoreExpectedError('quota_storage_write', err);
  }
}

export function isQuotaError(err) {
  if (!err) return false;
  const code = err.code || '';
  const msg = err.message || (typeof err === 'string' ? err : '');
  return (
    code === 'resource-exhausted' ||
    msg.includes('Quota limit exceeded') ||
    msg.includes('resource-exhausted') ||
    msg.includes('Free daily write units') ||
    msg.includes('quota metric') ||
    msg.includes('maximum backoff delay')
  );
}

function getOrCreateDeviceId() {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id) {
      id = `dev_${secureRandomHex(16)}_${Date.now().toString(36)}`;
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return `dev_${secureRandomHex(16)}`;
  }
}

export function getDeviceFriendlyName() {
  if (typeof navigator === 'undefined') return 'Hero Device';
  const ua = navigator.userAgent || '';
  if (/iPad/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    return 'Apple iPad';
  }
  if (/iPhone/i.test(ua)) {
    return 'Apple iPhone';
  }
  if (/Android/i.test(ua)) {
    if (/Tablet|Nexus 7|Nexus 10|SM-T/i.test(ua)) {
      return 'Android Tablet';
    }
    return 'Android Phone';
  }
  if (/Macintosh|Mac OS X/i.test(ua)) {
    return 'Mac';
  }
  if (/Windows NT/i.test(ua)) {
    return 'Windows PC';
  }
  if (/CrOS/i.test(ua)) {
    return 'Chromebook';
  }
  return 'Web Device';
}

export function getDeviceIcon(nameOrUa) {
  const str = String(nameOrUa || '').toLowerCase();
  if (str.includes('ipad') || str.includes('tablet')) return 'tablet_mac';
  if (str.includes('iphone') || str.includes('phone') || str.includes('android')) return 'smartphone';
  if (str.includes('mac') || str.includes('pc') || str.includes('windows') || str.includes('chromebook') || str.includes('computer')) return 'computer';
  return 'devices';
}

const BROADCAST_CHANNEL_NAME = 'little_heroes_realtime_sync';

class FirestoreSyncService {
  constructor() {
    this.unsubscribe = null;
    this.isPushing = false;
    this.currentCode = null;
    this.deviceId = getOrCreateDeviceId();
    this.sessionId = `sess_${secureRandomHex(16)}_${Date.now().toString(36)}`;
    this.debounceTimer = null;
    // Outcome of the most recent cloud write, surfaced to the Parent Panel so a
    // "Saved" message never claims the cloud has a change it rejected.
    this.lastPushError = null;
    this.lastPushOkAt = 0;
    this.lastCloudTimestamp = null;
    this.lastKnownDevices = {};
    this._syncedBaseline = null;
    this.initialSyncCallbacks = [];
    this.presenceInterval = null;
    this.lastPresencePingAt = 0;
    this.lastPresencePingCode = null;
    this._presencePingInFlight = null;
    this._presencePingInFlightCode = null;
    this._syncNowInFlight = null;
    this._syncNowInFlightForce = false;
    this._now = () => Date.now();
    this.pushInFlight = false;
    this.pushPending = false;
    // Phase 0: ring buffer of last 20 push failures ({code, at}) and exponential backoff retry
    this.pushFailures = [];
    this.retryTimer = null;
    this.quotaRetryTimer = null;
    this.retryBaseDelayMs = RETRY_BASE_DELAY_MS;
    this.retryMaxDelayMs = RETRY_MAX_DELAY_MS;
    this.retryDelayMs = RETRY_BASE_DELAY_MS;
    // Overridable in tests to inject Firestore / auth behavior without hitting network
    this._setDoc = setDoc;
    this._getDoc = getDoc;
    this._doc = doc;
    this._updateDoc = updateDoc;
    this._onSnapshot = onSnapshot;
    this._ensureAuthReady = ensureAuthReady;
    this._joinLookupTimeoutMs = 5000;
    this._firestoreOpCounts = { reads: 0, writes: 0 };

    streamLifecycleMonitor.setAuthTokenProvider(async () => {
      try {
        const user = await this._ensureAuthReady();
        if (user && typeof user.getIdToken === 'function') {
          return await user.getIdToken();
        }
      } catch (err) {
        ignoreExpectedError('telemetry_auth_token_unauthenticated', err);
      }
      return '';
    });

    streamLifecycleMonitor.setHouseholdCodeProvider(() => (
      usableHouseholdCode(this.currentCode || store.getState().household?.syncCode)
    ));

    // Same-origin multi-tab real-time instant sync
    this.broadcastChannel = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.broadcastChannel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
        this.broadcastChannel.onmessage = (event) => {
          if (event?.origin && typeof window !== 'undefined' && window.location?.origin && event.origin !== window.location.origin) return;
          this.handleBroadcastMessage(event.data);
        };
      } catch {
        this.broadcastChannel = null;
      }
    }

    this.startPresenceHeartbeat();
  }

  _recordPushFailure(code) {
    this.pushFailures.push({ code: String(code || 'unknown'), at: Date.now() });
    if (this.pushFailures.length > PUSH_FAILURE_RING_MAX) {
      this.pushFailures.splice(0, this.pushFailures.length - PUSH_FAILURE_RING_MAX);
    }
  }

  recordFirestoreOps({ reads = 0, writes = 0 } = {}) {
    const safeReads = typeof reads === 'number' && Number.isFinite(reads) && reads > 0 ? Math.floor(reads) : 0;
    const safeWrites = typeof writes === 'number' && Number.isFinite(writes) && writes > 0 ? Math.floor(writes) : 0;
    if (safeReads === 0 && safeWrites === 0) return;
    this._firestoreOpCounts.reads += safeReads;
    this._firestoreOpCounts.writes += safeWrites;
    streamLifecycleMonitor.recordQuotaDelta({ reads: safeReads, writes: safeWrites });
  }

  getFirestoreOpCounts() {
    return { ...this._firestoreOpCounts };
  }

  _clearRetryTimer() {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  _scheduleRetry(explicitDelayMs) {
    this._clearRetryTimer();
    const delay = typeof explicitDelayMs === 'number' && explicitDelayMs >= 0
      ? explicitDelayMs
      : this.retryDelayMs;
    if (typeof explicitDelayMs !== 'number') {
      this.retryDelayMs = Math.min(this.retryMaxDelayMs, this.retryDelayMs * 2);
    }
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.lastPushError) {
        this._doPush();
      }
    }, delay);
    if (typeof this.retryTimer?.unref === 'function') {
      this.retryTimer.unref();
    }
  }

  _scheduleQuotaRetry(cooldownMs) {
    if (this.quotaRetryTimer) return;
    let delay = typeof cooldownMs === 'number' && cooldownMs > 0 ? cooldownMs + 50 : 60 * 1000 + 50;
    try {
      const raw = localStorage.getItem(QUOTA_EXHAUSTED_KEY);
      if (raw) {
        const remaining = Number(raw) - Date.now();
        if (remaining > 0) delay = remaining + 50;
      }
    } catch (err) {
      ignoreExpectedError('quota_retry_storage_read', err);
    }
    this.quotaRetryTimer = setTimeout(() => {
      this.quotaRetryTimer = null;
      if (!this.isQuotaExhausted()) {
        this._doPush();
      }
    }, delay);
    if (typeof this.quotaRetryTimer?.unref === 'function') {
      this.quotaRetryTimer.unref();
    }
  }

  getDeviceId() {
    return this.deviceId;
  }

  getDeviceName() {
    const custom = store.getState().devices?.[this.deviceId]?.name;
    if (custom && custom !== 'Hero Device') return custom;
    return getDeviceFriendlyName();
  }

  broadcastState(payload, { alreadySlimmed = false } = {}) {
    if (!this.broadcastChannel) return;
    try {
      this.broadcastChannel.postMessage({
        type: 'STATE_UPDATE',
        senderSessionId: this.sessionId,
        senderDeviceId: this.deviceId,
        timestamp: Date.now(),
        payload: alreadySlimmed ? payload : slimCatalogsForPersistence(payload)
      });
    } catch (e) {
      console.warn('BroadcastChannel postMessage warning:', e);
    }
  }

  handleBroadcastMessage(data) {
    if (!data || (data.type !== 'STATE_UPDATE' && data.type !== 'LITTLE_HERO_STATE_BROADCAST')) return;
    if (data.senderSessionId === this.sessionId || data.sessionId === this.sessionId) return; // Ignore own broadcast

    console.log(`⚡ Instant 0ms local tab sync received from session ${data.senderSessionId || data.sessionId || 'tab'}`);
    const payload = data.payload || data.state;
    if (payload) {
      store.hydrateFromCloud(payload, { fromBroadcast: true });
    }
  }

  isQuotaExhausted() {
    return isQuotaExhaustedGlobal();
  }

  markQuotaExhausted(error, cooldownMs = 60 * 1000) {
    // 60-second backoff for writes rather than locking out sync for 24h
    markQuotaExhaustedGlobal(cooldownMs);
    this._scheduleQuotaRetry(cooldownMs);
    this.stopPresenceHeartbeat();
    // CRITICAL: We deliberately do NOT call this.stopSync().
    // The Firestore onSnapshot read stream operates under a separate 50,000 daily read quota
    // and must remain connected so all devices continue to receive live updates.

    const errorCode = String(error?.code || 'resource-exhausted').slice(0, 48);
    const householdCode = this.currentCode || 'unknown';
    try {
      console.warn(JSON.stringify({
        event: 'firestore_quota_cooldown',
        householdCode,
        errorCode,
        cooldownMs
      }));
    } catch (logErr) {
      ignoreExpectedError('firestore_quota_cooldown_log', logErr);
    }
    // Never put the household code in an alert: it is the join credential, and ntfy shows it on lock screens.
    sendThrottledOpsAlert('firestore_quota_cooldown', {
      title: `${errorCode}, ${Math.round(cooldownMs / 1000)}s cooldown`
    }).catch((alertErr) => ignoreExpectedError('firestore_quota_cooldown_alert', alertErr));

    try {
      const state = store.getState();
      if (state && state.household) {
        state.household.lastSync = "Sync Paused (Saved on Device)";
        store.notify(['sync']);
      }
    } catch (err) {
      ignoreExpectedError('quota_store_notify_fallback', err);
    }
  }

  stopPresenceHeartbeat() {
    if (this.presenceInterval) {
      this.presenceInterval.stop();
      this.presenceInterval = null;
    }
  }

  startPresenceHeartbeat() {
    if (typeof window === 'undefined') return;
    this.stopPresenceHeartbeat();

    // Ping device presence at relaxed 5-minute intervals while visible to conserve write quota.
    // Resume catch-up is disabled because cloudBootstrap.js already calls syncNow() on visibilitychange.
    this.presenceInterval = createVisibilityInterval({
      callback: () => {
        if (this.currentCode && this.unsubscribe && isFirebaseAvailable && db && !this.isQuotaExhausted()) {
          this.pingDevicePresence(this.currentCode);
        }
      },
      intervalMs: PRESENCE_HEARTBEAT_INTERVAL_MS,
      catchUpOnResume: false,
      now: () => this._now()
    });
    this.presenceInterval.start();
  }

  /**
   * Start listening to real-time changes for a household using onSnapshot
   * Permanently decoupled from write errors.
   */
  startSync(householdCode, onInitialSync) {
    if (!isFirebaseAvailable || !db) {
      console.log("Firestore running in resilient offline/local mode");
      if (onInitialSync) onInitialSync(null);
      return;
    }

    const state = store.getState();
    // Only the device's own household: no code (or the retired shared code) stays local-only.
    const code = usableHouseholdCode(householdCode || state.household?.syncCode);
    if (!code) {
      if (onInitialSync) onInitialSync(null);
      return;
    }

    if (onInitialSync) {
      this.initialSyncCallbacks.push(onInitialSync);
    }

    if (this.currentCode === code && this.unsubscribe) {
      return; // Already actively listening to this household
    }

    this.stopSync();
    this.currentCode = code;
    this._ledgerBootGen = (this._ledgerBootGen || 0) + 1;
    this._ledgerBootedGen = 0;
    const bootGen = this._ledgerBootGen;
    ledgerClient.setActiveHouseholdCode(code);
    // Gate _bootLedgerSync on known or cached ledgerMode so legacy households never attach
    // authoritative wallet listeners, while returning authoritative households start immediately.
    const knownLedgerMode = !walletService.isLegacyLedger()
      ? walletService.getLedgerMode()
      : this._getCachedLedgerMode(code);
    if (knownLedgerMode === 'authoritative' || knownLedgerMode === 'migrating') {
      walletService.setLedgerMode(knownLedgerMode);
      this._ledgerBootedGen = bootGen;
      this._bootLedgerSync(code, bootGen);
    }
    const docRef = this._doc(db, "households", code);

    let isFirstSnapshot = true;

    try {
      const handle = streamLifecycleMonitor.superviseSnapshot('household', {
        attach: (onData, onErr) => this._onSnapshot(docRef, onData, onErr),
        beforeReconnect: async () => {
          await this._ensureAuthReady();
        },
        onSnapshot: (snapshot) => {
          this.recordFirestoreOps({ reads: 1 });
          if (!snapshot.exists()) {
            console.log(`ℹ️ Household ${code} does not exist yet on cloud. Will push on next save.`);
            if (isFirstSnapshot) {
              isFirstSnapshot = false;
              const cbs = [...this.initialSyncCallbacks];
              this.initialSyncCallbacks = [];
              cbs.forEach(cb => { try { cb(snapshot, null); } catch (e) { console.warn(e); } });
            }
            return;
          }

          const cloudData = snapshot.data();
          if (!cloudData) {
            if (isFirstSnapshot) {
              isFirstSnapshot = false;
              const cbs = [...this.initialSyncCallbacks];
              this.initialSyncCallbacks = [];
              cbs.forEach(cb => { try { cb(snapshot, null); } catch (e) { console.warn(e); } });
            }
            return;
          }

          // Keep walletService in sync with server-owned ledgerMode and cache it for fast returning boots
          const serverLedgerMode = cloudData.ledgerMode || 'legacy';
          this._setCachedLedgerMode(code, serverLedgerMode);
          walletService.setLedgerMode(serverLedgerMode);
          if (
            (serverLedgerMode === 'authoritative' || serverLedgerMode === 'migrating') &&
            this._ledgerBootedGen !== bootGen
          ) {
            this._ledgerBootedGen = bootGen;
            this._bootLedgerSync(code, bootGen);
          }

          // Phase 5: a split household keeps chores, habits, logs and stories in subcollections.
          // Any copies still in the household doc are stale, so they never reach the store.
          this._applyDomainSyncMode(code, cloudData);
          const hasRemoteDiff = this._hasCloudDiffFromBaseline(code, cloudData);
          this._seedSyncedBaselineFromCloud(code, cloudData);
          if (this.domainSplit) stripDomainLists(cloudData);

          if (cloudData.devices && typeof cloudData.devices === 'object') {
            this.lastKnownDevices = { ...cloudData.devices };
          }

          this.lastCloudTimestamp = cloudData.updatedAt || new Date().toISOString();

          // If the write was pushed from this exact session in this window and no concurrent
          // remote partial patch merged into the document, avoid redundant re-hydrating.
          if (cloudData.lastWriterSessionId === this.sessionId && !hasRemoteDiff) {
            if (cloudData.devices && typeof cloudData.devices === 'object') {
              const count = Object.keys(cloudData.devices).length;
              if (store.getState().household.linkedDevices !== count) {
                store.getState().household.linkedDevices = Math.max(1, count);
                store.notify(['sync', 'header']);
              }
            }
            if (isFirstSnapshot) {
              isFirstSnapshot = false;
              const cbs = [...this.initialSyncCallbacks];
              this.initialSyncCallbacks = [];
              cbs.forEach(cb => { try { cb(snapshot, null); } catch (e) { console.warn(e); } });
            }
            return;
          }

          console.log(`⚡ Real-time cloud sync received from session ${cloudData.lastWriterSessionId || cloudData.lastWriterDeviceId || 'remote'} for household: ${code}`);
          
          // Hydrate store state immediately with cloud data
          store.hydrateFromCloud(cloudData);

          // Slide the persistent link window forward (RFC 6749 Section 6)
          if (!this.isQuotaExhausted()) {
            persistentLink.slideWindow().catch((err) => reportError(err, { service: 'firestoreSyncService', op: 'persistentLink.slideWindow.snapshot' }));
          }

          if (isFirstSnapshot) {
            isFirstSnapshot = false;
            const cbs = [...this.initialSyncCallbacks];
            this.initialSyncCallbacks = [];
            cbs.forEach(cb => { try { cb(snapshot, null); } catch (e) { console.warn(e); } });
          }
        },
        onError: (error) => {
          if (isQuotaError(error)) {
            console.warn("Firestore snapshot listener quota warning (listener remains resilient):", error?.message || error);
          } else {
            console.warn("Firestore snapshot listener error:", error?.message || error);
          }
          if (isFirstSnapshot) {
            isFirstSnapshot = false;
            const cbs = [...this.initialSyncCallbacks];
            this.initialSyncCallbacks = [];
            cbs.forEach(cb => { try { cb(null, error); } catch (e) { console.warn(e); } });
          }
        }
      });
      this._householdStreamHandle = handle;
      this.unsubscribe = () => handle.stop();

      // Defer device presence write until after initial boot settles
      if (!this.isQuotaExhausted()) {
        this._scheduleDeferredPresencePing(code);
      }

    } catch (e) {
      if (isQuotaError(e)) {
        this.markQuotaExhausted(e);
      } else {
        console.warn("Error starting Firestore sync:", e.message);
      }
      if (isFirstSnapshot) {
        isFirstSnapshot = false;
        const cbs = [...this.initialSyncCallbacks];
        this.initialSyncCallbacks = [];
        cbs.forEach(cb => { try { cb(null, e); } catch (cbErr) { console.warn(cbErr); } });
      }
    }
  }

  /**
   * Fetch a household document once from Firestore (separated for testability).
   */
  async _fetchHouseholdDoc(cleanCode) {
    const docRef = this._doc(db, "households", cleanCode);
    const snap = await this._getDoc(docRef);
    this.recordFirestoreOps({ reads: 1 });
    return snap;
  }

  /**
   * Safely join an existing household and immediately subscribe to its live real-time stream.
   * Accepts an optional second argument: either an `inviteToken` string or an options object
   * `{ requireExisting?: boolean, timeoutMs?: number, inviteToken?: string, skipLedgerJoin?: boolean }`.
   */
  async joinHousehold(code) {
    const secondArg = arguments.length > 1 ? arguments[1] : undefined;
    const options = secondArg && typeof secondArg === 'object' ? secondArg : {};
    const inviteToken = typeof secondArg === 'string'
      ? secondArg.trim()
      : String(options.inviteToken || '').trim();
    const requireExisting = options.requireExisting !== false;
    const skipLedgerJoin = options.skipLedgerJoin === true;
    const timeoutMs = Number(options.timeoutMs) > 0
      ? Number(options.timeoutMs)
      : (typeof this._joinLookupTimeoutMs === 'number' && this._joinLookupTimeoutMs > 0 ? this._joinLookupTimeoutMs : 5000);

    const cleanCode = (code || '').trim().replace(/\s+/g, '').toUpperCase();
    // Same shape the Firestore rules accept for a household id; anything else (a "/" for one)
    // would build a broken document path.
    if (!cleanCode || !/^[A-Z0-9_-]{4,32}$/.test(cleanCode)) {
      return { success: false, code: 'INVALID_CODE', error: 'Please enter a valid household code.' };
    }
    if (isRetiredSharedHouseholdCode(cleanCode)) {
      return {
        success: false,
        code: 'RETIRED_CODE',
        error: 'That is an old shared code that is no longer used. Ask your family\'s parent for your household\'s own code, or create a new household.'
      };
    }

    const enrollViaLedger = async () => {
      try {
        return await ledgerClient.joinHouseholdWithInvite(
          cleanCode,
          inviteToken,
          this.deviceId,
          this.getDeviceName()
        );
      } catch (err) {
        const errCode = String(err?.code || '').toLowerCase();
        if (errCode === 'resource-exhausted' || errCode === 'functions/resource-exhausted') {
          const rateErr = new Error(err?.message || 'Too many failed join attempts. Please wait and try again.');
          rateErr.code = 'RATE_LIMITED';
          throw rateErr;
        }
        if (errCode === 'permission-denied' || errCode === 'functions/permission-denied') {
          const permErr = new Error(err?.message || 'A valid parent invite token is required to join this household.');
          permErr.code = 'PERMISSION_DENIED';
          throw permErr;
        }
        // Non-fatal for not-found (fresh/missing household) or unavailable (offline/local mode)
        console.warn('[firestoreSync] joinHousehold ledger notice:', err?.code || err?.message || err);
        return null;
      }
    };

    if (requireExisting && (!isFirebaseAvailable || !db)) {
      return {
        success: false,
        code: 'OFFLINE',
        error: 'Cloud sync is unavailable right now. Please connect to the internet and try again.'
      };
    }

    const startedAt = Date.now();
    let authUser;

    if (requireExisting) {
      let prepTimer = null;
      const prepTimeout = new Promise((_, reject) => {
        prepTimer = setTimeout(() => {
          const timeoutErr = new Error('Timed out while verifying household sync code. Please check your connection and tap Retry.');
          timeoutErr.code = 'TIMEOUT';
          reject(timeoutErr);
        }, timeoutMs);
        if (typeof prepTimer?.unref === 'function') {
          prepTimer.unref();
        }
      });

      try {
        authUser = await Promise.race([
          (async () => {
            const user = await this._ensureAuthReady();
            if (!skipLedgerJoin) {
              const ledgerRes = await enrollViaLedger();
              if (user?.uid && ledgerRes?.joined) {
                this._markConfirmedMembership(cleanCode, user.uid);
              }
            }
            return user;
          })(),
          prepTimeout
        ]);
      } catch (err) {
        if (err?.code === 'RATE_LIMITED') {
          return {
            success: false,
            code: 'RATE_LIMITED',
            error: err.message || 'Too many failed join attempts. Please wait and try again.'
          };
        }
        if (err?.code === 'PERMISSION_DENIED') {
          return {
            success: false,
            code: 'PERMISSION_DENIED',
            error: err.message || 'A valid parent invite token is required to join this household.'
          };
        }
        if (err?.code === 'TIMEOUT' || err?.code === 'timeout' || err?.code === 'deadline-exceeded') {
          return {
            success: false,
            code: 'TIMEOUT',
            error: 'Timed out while verifying household sync code. Check your internet connection and tap Retry.'
          };
        }
        return {
          success: false,
          code: err?.code || 'NETWORK_ERROR',
          error: `Could not verify household sync code "${cleanCode}". Please check your internet connection and tap Retry.`
        };
      } finally {
        if (prepTimer) clearTimeout(prepTimer);
      }
    } else {
      authUser = await this._ensureAuthReady();
      if (!skipLedgerJoin) {
        try {
          const ledgerRes = await enrollViaLedger();
          if (authUser?.uid && ledgerRes?.joined) {
            this._markConfirmedMembership(cleanCode, authUser.uid);
          }
        } catch (err) {
          if (err?.code === 'RATE_LIMITED') {
            return {
              success: false,
              code: 'RATE_LIMITED',
              error: err.message || 'Too many failed join attempts. Please wait and try again.'
            };
          }
          if (err?.code === 'PERMISSION_DENIED') {
            return {
              success: false,
              code: 'PERMISSION_DENIED',
              error: err.message || 'A valid parent invite token is required to join this household.'
            };
          }
          throw err;
        }
      }
    }

    const docRef = this._doc(db, "households", cleanCode);

    const state = store.getState();
    const previousCode = usableHouseholdCode(state.household?.syncCode);
    const rejoinNow = Date.now();
    // Reset local revocation flags and grace window synchronously BEFORE subscribing
    // so the initial onSnapshot callback never re-revokes this device.
    state.isDeviceRevoked = false;
    this.lastRejoinedTimestamp = rejoinNow;
    store.lastRejoinedTimestamp = rejoinNow;

    if (this.lastKnownDevices && this.lastKnownDevices[this.deviceId]) {
      this.lastKnownDevices[this.deviceId].revoked = false;
    }
    if (state.devices && state.devices[this.deviceId]) {
      state.devices[this.deviceId].revoked = false;
      state.devices[this.deviceId].name = this.getDeviceName();
    }
    if (Array.isArray(state.revokedDeviceIds)) {
      state.revokedDeviceIds = state.revokedDeviceIds.filter(id => id !== this.deviceId);
    }

    const clearRevocationInBackground = () => {
      try {
        const timestamp = new Date().toISOString();
        Promise.resolve(
          this._updateDoc(docRef, {
            [`devices.${this.deviceId}.revoked`]: false,
            [`devices.${this.deviceId}.lastSeen`]: timestamp,
            [`devices.${this.deviceId}.name`]: this.getDeviceName(),
            [`devices.${this.deviceId}.deviceId`]: this.deviceId,
            revokedDeviceIds: arrayRemove(this.deviceId)
          })
        ).then(() => {
          this.recordFirestoreOps({ writes: 1 });
        }).catch((err) => ignoreExpectedError('initial_join_doc_not_found', err));
      } catch (err) {
        ignoreExpectedError('initial_join_update_doc', err);
      }
    };

    this.stopSync();

    const remainingTimeoutMs = requireExisting
      ? Math.max(1, timeoutMs - (Date.now() - startedAt))
      : 3500;

    const firstEvent = await new Promise((resolve) => {
      let settled = false;
      let timeoutId = null;

      const onInitialSync = (snapshot, error = null) => {
        finish({ snapshot, error, timedOut: false });
      };

      const finish = (result) => {
        if (settled) return;
        settled = true;
        if (timeoutId) clearTimeout(timeoutId);
        const idx = this.initialSyncCallbacks.indexOf(onInitialSync);
        if (idx !== -1) this.initialSyncCallbacks.splice(idx, 1);
        resolve(result);
      };

      timeoutId = setTimeout(() => {
        finish({ snapshot: null, error: null, timedOut: true });
      }, remainingTimeoutMs);
      if (typeof timeoutId?.unref === 'function') {
        timeoutId.unref();
      }

      this.startSync(cleanCode, onInitialSync);
    });

    if (firstEvent.error) {
      this.stopSync();
      const err = firstEvent.error;
      const errCode = String(err?.code || '').toLowerCase();
      if (errCode === 'permission-denied' || errCode === 'functions/permission-denied') {
        return {
          success: false,
          code: 'permission-denied',
          error: err?.message || 'Missing or insufficient permissions.'
        };
      }
      if (errCode === 'timeout' || errCode === 'deadline-exceeded') {
        return {
          success: false,
          code: 'TIMEOUT',
          error: 'Timed out while verifying household sync code. Check your internet connection and tap Retry.'
        };
      }
      return {
        success: false,
        code: err?.code || 'NETWORK_ERROR',
        error: `Could not verify household sync code "${cleanCode}". Please check your internet connection and tap Retry.`
      };
    }

    if (firstEvent.timedOut) {
      if (requireExisting) {
        this.stopSync();
        return {
          success: false,
          code: 'TIMEOUT',
          error: 'Timed out while verifying household sync code. Check your internet connection and tap Retry.'
        };
      }
      state.household.syncCode = cleanCode;
      if (previousCode !== cleanCode) {
        state.pendingHouseholdHandoff = false;
      }
      clearRevocationInBackground();
      return {
        success: true,
        isNew: false,
        ledgerJoined: !skipLedgerJoin,
        kidCount: store.getState().heroes?.length || 1,
        householdName: store.getState().household?.name || 'The Hero Family',
        message: `Subscribed to ${cleanCode}`
      };
    }

    const snapshot = firstEvent.snapshot;
    const exists = Boolean(snapshot && typeof snapshot.exists === 'function' && snapshot.exists());
    // Offline, onSnapshot can answer "missing" from an empty cache. That says nothing
    // about whether the code exists, so report it as a connection problem.
    if (requireExisting && !exists && snapshot?.metadata?.fromCache) {
      this.stopSync();
      return {
        success: false,
        code: 'OFFLINE',
        error: 'Cloud sync is unavailable right now. Please connect to the internet and try again.'
      };
    }

    if (requireExisting && !exists) {
      this.stopSync();
      return {
        success: false,
        code: 'NOT_FOUND',
        notFound: true,
        error: `No household was found for sync code "${cleanCode}". Check the code in your Parent Portal and try again.`
      };
    }

    const cloudData = exists && typeof snapshot.data === 'function' ? (snapshot.data() || null) : null;
    state.household.syncCode = cleanCode;
    if (previousCode !== cleanCode) {
      state.pendingHouseholdHandoff = false;
    }
    if (exists && authUser?.uid) {
      this._markConfirmedMembership(cleanCode, authUser.uid);
    }

    clearRevocationInBackground();

    return {
      success: true,
      isNew: requireExisting ? false : !exists,
      ledgerJoined: !skipLedgerJoin,
      kidCount: store.getState().heroes?.length || 1,
      householdName: cloudData?.householdName || cloudData?.household?.name || store.getState().household?.name || 'The Hero Family'
    };
  }

  /**
   * Push current state to Firestore with smart 800ms coalesced debouncing
   */
  pushStateToCloud(immediate = false) {
    if (!isFirebaseAvailable || !db) return;
    if (this.isQuotaExhausted()) {
      this.lastPushError = 'quota';
      this._scheduleQuotaRetry();
      return;
    }
    if (store.getState().isDeviceRevoked) return;

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    if (immediate) {
      this._doPush();
    } else {
      // Coalesce render/action bursts without making cross-device updates feel delayed.
      this.debounceTimer = setTimeout(() => {
        // Must clear the handle once it fires: hasPendingLocalChanges() reads
        // it, and a stale non-null handle made every device report "unsent
        // local change" forever after its first debounced save -- so it
        // rejected all incoming points/coins/xp and pushed its old values
        // back over the top of them.
        this.debounceTimer = null;
        this._doPush();
      }, CLOUD_SYNC_DEBOUNCE_MS);
    }
  }

  resetSyncedBaseline() {
    this._syncedBaseline = null;
  }

  _createEmptyBaseline(code, authoritative, domainSplit) {
    return {
      code,
      authoritative: Boolean(authoritative),
      domainSplit: Boolean(domainSplit),
      topLevel: new Map(),
      topLevelFastJson: new Map(),
      topLevelMapKeys: new Map(),
      stateSnapshot: new Map(),
      stateSnapshotFastJson: new Map(),
      dailyJourneyByHero: new Map(),
      heroesMap: new Map(),
      presentTopKeys: new Set(),
      presentSnapshotKeys: new Set(),
      presentHeroIds: new Set()
    };
  }

  _hasCloudDiffFromBaseline(code, cloudData) {
    const baseline = this._syncedBaseline;
    if (!baseline || baseline.code !== code || !cloudData || typeof cloudData !== 'object') {
      return false;
    }
    const isAuthoritative = !walletService.isLegacyLedger();
    for (const [key, rawVal] of Object.entries(cloudData)) {
      if (WRITER_META_KEYS.has(key)) continue;
      if (key === 'stateSnapshot' && isPlainObject(rawVal)) {
        for (const [snapKey, snapVal] of Object.entries(rawVal)) {
          if (baseline.stateSnapshot.get(snapKey) !== stableStringify(sanitizeForFirestore(snapVal))) {
            return true;
          }
        }
        continue;
      }
      if (key === 'heroesMap' && isPlainObject(rawVal)) {
        if (!isAuthoritative) {
          for (const [heroId, heroVal] of Object.entries(rawVal)) {
            if (!isPlainObject(heroVal)) continue;
            const safeHero = stripHeroStoryImages({ selectedHero: sanitizeForFirestore(heroVal) }).selectedHero;
            if (baseline.heroesMap.get(heroId) !== stableStringify(normalizeHeroForBaseline(safeHero))) {
              return true;
            }
          }
        }
        continue;
      }
      if (baseline.topLevel.get(key) !== stableStringify(sanitizeForFirestore(rawVal))) {
        return true;
      }
    }
    return false;
  }

  _seedSyncedBaselineFromCloud(code, cloudData) {
    if (!code || !cloudData || typeof cloudData !== 'object') return;
    const isAuthoritative = !walletService.isLegacyLedger();
    const split = Boolean(this.domainSplit);
    const baseline = this._createEmptyBaseline(code, isAuthoritative, split);

    for (const [key, rawVal] of Object.entries(cloudData)) {
      if (WRITER_META_KEYS.has(key)) continue;
      baseline.presentTopKeys.add(key);

      if (key === 'stateSnapshot' && isPlainObject(rawVal)) {
        for (const [snapKey, snapVal] of Object.entries(rawVal)) {
          baseline.presentSnapshotKeys.add(snapKey);
          const safeSnapVal = sanitizeForFirestore(snapVal);
          baseline.stateSnapshot.set(snapKey, stableStringify(safeSnapVal));
          if (snapKey === 'dailyJourneyByHero' && isPlainObject(safeSnapVal)) {
            for (const [heroId, heroDays] of Object.entries(safeSnapVal)) {
              if (!heroId || !isPlainObject(heroDays)) continue;
              const dayMap = new Map();
              for (const [dayKey, dayRec] of Object.entries(heroDays)) {
                if (!dayKey) continue;
                dayMap.set(dayKey, stableStringify(dayRec));
              }
              baseline.dailyJourneyByHero.set(heroId, dayMap);
            }
          }
        }
        continue;
      }

      if (key === 'heroesMap' && isPlainObject(rawVal)) {
        for (const [heroId, heroVal] of Object.entries(rawVal)) {
          baseline.presentHeroIds.add(heroId);
          if (!isAuthoritative && isPlainObject(heroVal)) {
            const safeHero = stripHeroStoryImages({ selectedHero: sanitizeForFirestore(heroVal) }).selectedHero;
            baseline.heroesMap.set(heroId, stableStringify(normalizeHeroForBaseline(safeHero)));
          }
        }
        continue;
      }

      const safeVal = sanitizeForFirestore(rawVal);
      baseline.topLevel.set(key, stableStringify(safeVal));
      const childKeys = collectMapChildKeys(safeVal);
      if (childKeys) baseline.topLevelMapKeys.set(key, childKeys);
    }

    this._syncedBaseline = baseline;
  }

  _applyCommittedPatchToBaseline(code, isAuthoritative, split, sanitizedPatch, precomputed = null) {
    let baseline = this._syncedBaseline;
    if (
      !baseline ||
      baseline.code !== code ||
      baseline.authoritative !== Boolean(isAuthoritative) ||
      baseline.domainSplit !== Boolean(split)
    ) {
      baseline = this._createEmptyBaseline(code, isAuthoritative, split);
      this._syncedBaseline = baseline;
    }

    for (const [key, val] of Object.entries(sanitizedPatch)) {
      if (WRITER_META_KEYS.has(key)) continue;

      if (isFieldSentinel(val)) {
        baseline.presentTopKeys.delete(key);
        baseline.topLevel.delete(key);
        baseline.topLevelFastJson.delete(key);
        baseline.topLevelMapKeys.delete(key);
        continue;
      }

      if (key === 'stateSnapshot' && isPlainObject(val)) {
        baseline.presentTopKeys.add('stateSnapshot');
        for (const [snapKey, snapVal] of Object.entries(val)) {
          if (isFieldSentinel(snapVal)) {
            baseline.presentSnapshotKeys.delete(snapKey);
            baseline.stateSnapshot.delete(snapKey);
            baseline.stateSnapshotFastJson.delete(snapKey);
            if (snapKey === 'dailyJourneyByHero') {
              baseline.dailyJourneyByHero.clear();
            }
          } else if (snapKey === 'dailyJourneyByHero' && isPlainObject(snapVal)) {
            baseline.presentSnapshotKeys.add(snapKey);
            for (const [heroId, heroDays] of Object.entries(snapVal)) {
              if (!heroId) continue;
              if (isFieldSentinel(heroDays)) {
                baseline.dailyJourneyByHero.delete(heroId);
                continue;
              }
              if (!isPlainObject(heroDays)) continue;
              let dayMap = baseline.dailyJourneyByHero.get(heroId);
              if (!dayMap) {
                dayMap = new Map();
                baseline.dailyJourneyByHero.set(heroId, dayMap);
              }
              for (const [dayKey, dayRec] of Object.entries(heroDays)) {
                if (!dayKey) continue;
                if (isFieldSentinel(dayRec)) {
                  dayMap.delete(dayKey);
                } else {
                  const cachedDaySer = precomputed?.dailyJourneyDaySerialized?.get(heroId)?.get(dayKey);
                  dayMap.set(dayKey, cachedDaySer !== undefined ? cachedDaySer : stableStringify(dayRec));
                }
              }
            }
            const cachedSer = precomputed?.snapshotSerialized?.get(snapKey);
            if (cachedSer !== undefined) {
              baseline.stateSnapshot.set(snapKey, cachedSer);
            } else {
              baseline.stateSnapshot.delete(snapKey);
            }
            if (typeof precomputed?.dailyJourneyFullFastJson === 'string') {
              baseline.stateSnapshotFastJson.set(snapKey, precomputed.dailyJourneyFullFastJson);
            } else {
              baseline.stateSnapshotFastJson.delete(snapKey);
            }
          } else {
            baseline.presentSnapshotKeys.add(snapKey);
            const cachedSer = precomputed?.snapshotSerialized?.get(snapKey);
            baseline.stateSnapshot.set(snapKey, cachedSer !== undefined ? cachedSer : stableStringify(snapVal));
            baseline.stateSnapshotFastJson.set(snapKey, JSON.stringify(snapVal));
          }
        }
        continue;
      }

      if (key === 'heroesMap' && isPlainObject(val)) {
        baseline.presentTopKeys.add('heroesMap');
        for (const [heroId, heroVal] of Object.entries(val)) {
          if (isFieldSentinel(heroVal)) {
            baseline.presentHeroIds.delete(heroId);
            baseline.heroesMap.delete(heroId);
          } else if (isPlainObject(heroVal)) {
            baseline.presentHeroIds.add(heroId);
            const cachedSer = precomputed?.heroSerialized?.get(heroId);
            baseline.heroesMap.set(heroId, cachedSer !== undefined ? cachedSer : stableStringify(normalizeHeroForBaseline(heroVal)));
          }
        }
        continue;
      }

      baseline.presentTopKeys.add(key);
      if (isPlainObject(val)) {
        let hasSentinel = false;
        for (const cv of Object.values(val)) {
          if (isFieldSentinel(cv)) {
            hasSentinel = true;
            break;
          }
        }
        if (hasSentinel) {
          const cleaned = {};
          for (const [ck, cv] of Object.entries(val)) {
            if (!isFieldSentinel(cv)) cleaned[ck] = cv;
          }
          baseline.topLevel.set(key, stableStringify(cleaned));
          baseline.topLevelFastJson.set(key, JSON.stringify(cleaned));
          baseline.topLevelMapKeys.set(key, new Set(Object.keys(cleaned)));
        } else {
          const cachedSer = precomputed?.topSerialized?.get(key);
          baseline.topLevel.set(key, cachedSer !== undefined ? cachedSer : stableStringify(val));
          baseline.topLevelFastJson.set(key, JSON.stringify(val));
          baseline.topLevelMapKeys.set(key, new Set(Object.keys(val)));
        }
      } else {
        const cachedSer = precomputed?.topSerialized?.get(key);
        baseline.topLevel.set(key, cachedSer !== undefined ? cachedSer : stableStringify(val));
        baseline.topLevelFastJson.set(key, JSON.stringify(val));
        baseline.topLevelMapKeys.delete(key);
      }
    }
  }

  async _doPush() {
    if (!isFirebaseAvailable || !db) return;
    if (this.isQuotaExhausted()) {
      this.lastPushError = 'quota';
      this._scheduleQuotaRetry();
      return;
    }
    if (this.pushInFlight) {
      this.pushPending = true;
      return;
    }
    if (store.getState().isDeviceRevoked) return;

    // Ensure local hero state is thoroughly synchronized before pushing to cloud
    if (typeof store.syncSelectedHeroWithHeroes === 'function') {
      store.syncSelectedHeroWithHeroes();
    }
    if (typeof store.stampHeroFieldChanges === 'function') {
      store.stampHeroFieldChanges();
    }
    if (typeof store.stampParentSettingsChanges === 'function') {
      store.stampParentSettingsChanges();
    }

    const state = store.getState();
    const householdCode = (state.household?.syncCode || this.currentCode || '').trim().toUpperCase();
    if (!householdCode) return;

    const docRef = doc(db, "households", householdCode);

    try {
      this.isPushing = true;
      this.pushInFlight = true;
      await this._ensureAuthReady();

      const isAuthoritative = !walletService.isLegacyLedger();
      const split = Boolean(this.domainSplit);

      if (
        this._syncedBaseline &&
        (this._syncedBaseline.code !== householdCode ||
          this._syncedBaseline.authoritative !== isAuthoritative ||
          this._syncedBaseline.domainSplit !== split)
      ) {
        this.resetSyncedBaseline();
      }
      const baseline = this._syncedBaseline;

      const pushParentSettings = state.parentSettings ? { ...state.parentSettings } : {};
      if (isAuthoritative) {
        delete pushParentSettings.pin;
      }

      const rawLedgerLogs = state.taskLedgerLogs || [];
      const rawExpeditionHistory = state.expeditionHistory || [];

      const candidateTopLevel = {
        householdName: state.household?.name || 'The Hero Family',
        syncCode: householdCode,
        deletedHeroIds: state.deletedHeroIds || [],
        deletedCustomItemIds: state.deletedCustomItemIds || [],
        taskLedgerLogs: rawLedgerLogs.length > 200 ? rawLedgerLogs.slice(0, 200) : rawLedgerLogs,
        petStatsMap: state.petStatsMap || {},
        petSanctuary: state.petSanctuary || {},
        petStreakShield: state.petStreakShield || {},
        activeExpeditions: state.activeExpeditions || [],
        expeditionHistory: rawExpeditionHistory.length > 100 ? rawExpeditionHistory.slice(0, 100) : rawExpeditionHistory,
        unlockedArtifacts: state.unlockedArtifacts || [],
        gameMasteryMap: state.gameMasteryMap || {},
        heroAiQuestsMap: state.heroAiQuestsMap || {},
        recentlyUnlocked: Array.isArray(state.recentlyUnlocked) ? state.recentlyUnlocked.slice(0, 100) : [],
        realLifeRewards: buildSlimRealLifeRewards(state.realLifeRewards),
        digitalGear: buildSlimDigitalGear(state.digitalGear),
        // Only the setting other devices read back (store merges just this key);
        // the rest of liveRex (open/status/transcripts) is this device's session.
        liveRex: { autoListenInQuests: state.liveRex?.autoListenInQuests !== false },
        parentSettings: pushParentSettings,
        profileThemes: buildSlimProfileThemes(state.profileThemes),
        gameProgress: state.gameProgress || {}
      };

      if (!split) {
        const rawTaskLogs = state.taskCompletionLogs || [];
        candidateTopLevel.taskCompletionLogs = rawTaskLogs.length > 200 ? rawTaskLogs.slice(0, 200) : rawTaskLogs;
        candidateTopLevel.taskForest = state.taskForest || [];
        candidateTopLevel.habitIslands = state.habitIslands || [];
      }

      // Only include parentUids / parentEmails / parents in legacy mode (and when non-empty) so non-parent
      // devices never overwrite Firestore's parent claims with [] and authoritative/migrating
      // pushes never trip isAllowedAuthoritativeHouseholdUpdate in firestore.rules.
      if (!isAuthoritative) {
        if (Array.isArray(state.household?.parentUids) && state.household.parentUids.length > 0) {
          candidateTopLevel.parentUids = state.household.parentUids;
        }
        if (canPushParentEmails(state) && Array.isArray(state.household?.parentEmails) && state.household.parentEmails.length > 0) {
          candidateTopLevel.parentEmails = state.household.parentEmails;
        }
        candidateTopLevel.parents = state.household?.parents || [];
        candidateTopLevel.revokedDeviceIds = state.revokedDeviceIds || [];
        candidateTopLevel.pendingApprovals = state.pendingApprovals || [];
        candidateTopLevel.resolvedApprovals = (state.resolvedApprovals || []).slice(0, 200);
        candidateTopLevel.petLevelMap = state.petLevelMap || {};
        candidateTopLevel.petXpMap = state.petXpMap || {};
        candidateTopLevel.heroHQ = state.heroHQ || {};
        candidateTopLevel.inventory = state.inventory || [];
      }

      const patch = {};
      let hasParentChanges = false;
      const topSerialized = new Map();
      const topSafeValues = new Map();
      const snapshotSerialized = new Map();
      const dailyJourneyDaySerialized = new Map();
      let dailyJourneyFullFastJson = null;
      const heroSerialized = new Map();

      // 1. Diff top-level data fields against synced baseline
      for (const [key, rawVal] of Object.entries(candidateTopLevel)) {
        if (baseline) {
          const prevFast = baseline.topLevelFastJson.get(key);
          const curFast = JSON.stringify(rawVal);
          if (typeof curFast === 'string' && curFast === prevFast) {
            continue;
          }
          const safeVal = sanitizeForFirestore(rawVal);
          const serialized = stableStringify(safeVal);
          if (baseline.topLevel.get(key) === serialized) {
            if (typeof curFast === 'string') baseline.topLevelFastJson.set(key, curFast);
            continue;
          }
          topSerialized.set(key, serialized);
          topSafeValues.set(key, safeVal);
          const skipKeys = key === 'parentSettings' ? PROTECTED_NESTED_MAP_KEYS : null;
          patch[key] = attachRemovedMapKeySentinels(baseline.topLevelMapKeys.get(key), safeVal, skipKeys);
          hasParentChanges = true;
        } else {
          const safeVal = sanitizeForFirestore(rawVal);
          topSafeValues.set(key, safeVal);
          patch[key] = safeVal;
          hasParentChanges = true;
        }
      }

      // 2. One-time top-level deleteField() sentinels for retired/split keys still in cloud
      if (!isAuthoritative) {
        for (const key of ['heroes', 'selectedHero', ...RETIRED_FLAT_WARDROBE_KEYS]) {
          if (!baseline || baseline.presentTopKeys.has(key)) {
            patch[key] = deleteField();
            hasParentChanges = true;
          }
        }
      }
      if (!baseline || baseline.presentTopKeys.has('aiQuests')) {
        patch.aiQuests = deleteField();
        hasParentChanges = true;
      }
      if (split) {
        for (const key of SPLIT_TOP_LEVEL_KEYS) {
          if (!baseline || baseline.presentTopKeys.has(key)) {
            patch[key] = deleteField();
            hasParentChanges = true;
          }
        }
      }

      // 3. Diff stateSnapshot keys against synced baseline
      const fullSnapshot = buildCloudStateSnapshot(state, { includeDeletes: false, authoritative: isAuthoritative });
      if (split) {
        for (const key of DOMAIN_STATE_KEY_SET) delete fullSnapshot[key];
      }

      const snapshotPatch = {};
      let hasSnapshotChanges = false;
      for (const [snapKey, rawSnapVal] of Object.entries(fullSnapshot)) {
        const canReuseTop = topSafeValues.has(snapKey) && (
          rawSnapVal === candidateTopLevel[snapKey] ||
          snapKey === 'parentSettings'
        );
        if (baseline) {
          const prevFast = baseline.stateSnapshotFastJson.get(snapKey);
          const curFast = canReuseTop ? undefined : JSON.stringify(rawSnapVal);
          if (typeof curFast === 'string' && curFast === prevFast) {
            continue;
          }
          const safeSnapVal = canReuseTop ? topSafeValues.get(snapKey) : sanitizeForFirestore(rawSnapVal);
          const serialized = (canReuseTop && topSerialized.has(snapKey))
            ? topSerialized.get(snapKey)
            : stableStringify(safeSnapVal);
          if (baseline.stateSnapshot.get(snapKey) === serialized) {
            if (typeof curFast === 'string') baseline.stateSnapshotFastJson.set(snapKey, curFast);
            continue;
          }
          snapshotSerialized.set(snapKey, serialized);
          if (snapKey === 'dailyJourneyByHero' && isPlainObject(safeSnapVal)) {
            const journeyPatch = {};
            for (const [heroId, heroDays] of Object.entries(safeSnapVal)) {
              if (!heroId || !isPlainObject(heroDays)) continue;
              const baseHeroDays = baseline.dailyJourneyByHero.get(heroId);
              let heroPatch = null;
              for (const [dayKey, dayRec] of Object.entries(heroDays)) {
                if (!dayKey) continue;
                const daySer = stableStringify(dayRec);
                if (baseHeroDays && baseHeroDays.get(dayKey) === daySer) continue;
                if (!heroPatch) heroPatch = {};
                heroPatch[dayKey] = dayRec;
                if (!dailyJourneyDaySerialized.has(heroId)) dailyJourneyDaySerialized.set(heroId, new Map());
                dailyJourneyDaySerialized.get(heroId).set(dayKey, daySer);
              }
              if (heroPatch) {
                journeyPatch[heroId] = heroPatch;
              }
            }
            if (Object.keys(journeyPatch).length === 0) {
              if (typeof curFast === 'string') baseline.stateSnapshotFastJson.set(snapKey, curFast);
              baseline.stateSnapshot.set(snapKey, serialized);
              continue;
            }
            dailyJourneyFullFastJson = typeof curFast === 'string' ? curFast : JSON.stringify(safeSnapVal);
            snapshotPatch[snapKey] = journeyPatch;
            hasSnapshotChanges = true;
          } else {
            snapshotPatch[snapKey] = safeSnapVal;
            hasSnapshotChanges = true;
          }
        } else {
          const safeSnapVal = canReuseTop ? topSafeValues.get(snapKey) : sanitizeForFirestore(rawSnapVal);
          if (snapKey === 'dailyJourneyByHero' && isPlainObject(safeSnapVal)) {
            dailyJourneyFullFastJson = JSON.stringify(safeSnapVal);
            snapshotSerialized.set(snapKey, stableStringify(safeSnapVal));
          }
          snapshotPatch[snapKey] = safeSnapVal;
          hasSnapshotChanges = true;
        }
      }

      for (const key of RETIRED_SNAPSHOT_KEYS) {
        if (!baseline || baseline.presentSnapshotKeys.has(key)) {
          snapshotPatch[key] = deleteField();
          hasSnapshotChanges = true;
        }
      }
      if (split) {
        for (const key of DOMAIN_STATE_KEY_SET) {
          if (!baseline || baseline.presentSnapshotKeys.has(key)) {
            snapshotPatch[key] = deleteField();
            hasSnapshotChanges = true;
          }
        }
      }
      if (!isAuthoritative) {
        for (const key of REDUNDANT_SNAPSHOT_KEYS) {
          if (!baseline || baseline.presentSnapshotKeys.has(key)) {
            snapshotPatch[key] = deleteField();
            hasSnapshotChanges = true;
          }
        }
      }
      if (baseline) {
        for (const prevSnapKey of baseline.presentSnapshotKeys) {
          if (Object.hasOwn(fullSnapshot, prevSnapKey)) continue;
          if (Object.hasOwn(snapshotPatch, prevSnapKey)) continue;
          if (isAuthoritative && AUTHORITATIVE_FORBIDDEN_KEYS.has(prevSnapKey)) continue;
          if (LOCAL_ONLY_STATE_KEYS.has(prevSnapKey)) continue;
          snapshotPatch[prevSnapKey] = deleteField();
          hasSnapshotChanges = true;
        }
      }
      if (hasSnapshotChanges) {
        patch.stateSnapshot = snapshotPatch;
        hasParentChanges = true;
      }

      // 4. Build and diff heroesMap ONLY in legacy (non-authoritative) mode
      if (!isAuthoritative) {
        const heroesMap = {};
        (state.heroes || []).forEach((h) => {
          if (h && h.id) {
            heroesMap[h.id] = {
              ...h,
              coins: Math.max(0, Number(h.coins) || 0),
              points: Math.max(0, Number(h.points) || 0),
              tokens: Math.max(0, Number(h.tokens ?? h.coins) || 0),
              level: h.level || 1,
              xp: h.xp || 0,
              xpNext: h.xpNext || 100,
              sparks: Math.max(0, Number(h.sparks) || 0),
              evolutionSparks: Math.max(0, Number(h.evolutionSparks ?? h.sparks) || 0),
              petSparkMap: h.petSparkMap ? { ...h.petSparkMap } : {},
              streak: h.streak || 1,
              stars: h.stars || 0,
              role: h.role || h.title || 'Adventurer',
              title: h.title || h.role || 'Adventurer',
              avatar: h.avatar || '',
              activePetId: h.activePetId || null,
              unlockedPetIds: h.unlockedPetIds || [],
              hasChosenStarterPet: h.hasChosenStarterPet ?? ((h.unlockedPetIds || []).length > 0),
              habitatSlots: h.habitatSlots || 1,
              gameDifficulty: h.gameDifficulty || 'medium',
              equippedProfileTheme: h.equippedProfileTheme || 'theme_dragon_emerald',
              unlockedThemes: h.unlockedThemes || ['theme_dragon_emerald'],
              equippedGear: h.equippedGear || {},
              equippedPetGear: h.equippedPetGear !== undefined ? h.equippedPetGear : null,
              equippedPetGearMap: h.equippedPetGearMap || {},
              customGearDyesMap: h.customGearDyesMap || {},
              savedHeroCards: h.savedHeroCards || [],
              screenTimeMinutes: h.screenTimeMinutes !== undefined ? Number(h.screenTimeMinutes) : 45,
              screenTimeUsedToday: h.screenTimeUsedToday !== undefined ? Number(h.screenTimeUsedToday) : 0,
              screenTimeUsageDate: h.screenTimeUsageDate || '',
              dailyMaxScreenTime: h.dailyMaxScreenTime !== undefined ? Number(h.dailyMaxScreenTime) : 60,
              bedtimeCurfew: h.bedtimeCurfew ?? '20:00',
              screenTimeRate: h.screenTimeRate !== undefined ? Number(h.screenTimeRate) : 2,
              isScreenTimePaused: h.isScreenTimePaused !== undefined ? Boolean(h.isScreenTimePaused) : false,
              screenTimeLockMessage: h.screenTimeLockMessage || 'Rex says: Great job today! Time to play outside or get cozy for bedtime! 🦖🌙',
              arcadeHighScores: h.arcadeHighScores || {},
              arcadeSessionHistory: Array.isArray(h.arcadeSessionHistory) ? h.arcadeSessionHistory.slice(0, 50) : [],
              arcadeCoinsEarnedToday: h.arcadeCoinsEarnedToday !== undefined ? Number(h.arcadeCoinsEarnedToday) : 0,
              arcadeCoinsLastDate: h.arcadeCoinsLastDate || '',
              inventory: h.inventory || [],
              recentlyUnlocked: Array.isArray(h.recentlyUnlocked) ? h.recentlyUnlocked.slice(0, 100) : [],
              dentalBadges: Array.isArray(h.dentalBadges) ? [...h.dentalBadges] : ['enamel_guardian'],
              dentalBattleHistory: Array.isArray(h.dentalBattleHistory) ? [...h.dentalBattleHistory] : [],
              cleanseAlbum: (h.cleanseAlbum && typeof h.cleanseAlbum === 'object') ? { ...h.cleanseAlbum } : {},
              brushStreakData: (h.brushStreakData && typeof h.brushStreakData === 'object')
                ? {
                    count: Number(h.brushStreakData.count) || 0,
                    lastDate: h.brushStreakData.lastDate || null,
                    morningDate: h.brushStreakData.morningDate || null,
                    eveningDate: h.brushStreakData.eveningDate || null
                  }
                : { count: 0, lastDate: null, morningDate: null, eveningDate: null },
              weeklyChallenges: (h.weeklyChallenges && typeof h.weeklyChallenges === 'object') ? { ...h.weeklyChallenges } : {},
              unlockedTrophyIds: Array.isArray(h.unlockedTrophyIds) ? [...h.unlockedTrophyIds] : ['rookie_hero_crest'],
              featuredTrophyIds: Array.isArray(h.featuredTrophyIds) ? [...h.featuredTrophyIds] : ['rookie_hero_crest'],
              colosseumBossesDefeated: Array.isArray(h.colosseumBossesDefeated) ? [...h.colosseumBossesDefeated] : [],
              lastBossId: h.lastBossId || null,
              bossRotationQueue: Array.isArray(h.bossRotationQueue) ? [...h.bossRotationQueue] : [],
              lastBrushedMorning: h.lastBrushedMorning || null,
              lastBrushedEvening: h.lastBrushedEvening || null,
              brushStreak: Number(h.brushStreak) || 0,
              dentalHabits: (h.dentalHabits && typeof h.dentalHabits === 'object')
                ? {
                    morningBrushDate: h.dentalHabits.morningBrushDate || null,
                    bedtimeBrushDate: h.dentalHabits.bedtimeBrushDate || null
                  }
                : { morningBrushDate: null, bedtimeBrushDate: null },
              hazardRotationQueue: Array.isArray(h.hazardRotationQueue) ? [...h.hazardRotationQueue] : [],
              lastHazardId: h.lastHazardId || null,
              flawlessZonesBest: Number(h.flawlessZonesBest) || 0,
              worldMapProgress: (h.worldMapProgress && typeof h.worldMapProgress === 'object' && !Array.isArray(h.worldMapProgress))
                ? {
                    discoveredSecrets: Array.isArray(h.worldMapProgress.discoveredSecrets) ? [...h.worldMapProgress.discoveredSecrets] : [],
                    unlockedChestIds: Array.isArray(h.worldMapProgress.unlockedChestIds) ? [...h.worldMapProgress.unlockedChestIds] : [],
                    claimedLandmarkIds: Array.isArray(h.worldMapProgress.claimedLandmarkIds) ? [...h.worldMapProgress.claimedLandmarkIds] : [],
                    landmarkInteractionCounts: (h.worldMapProgress.landmarkInteractionCounts && typeof h.worldMapProgress.landmarkInteractionCounts === 'object')
                      ? { ...h.worldMapProgress.landmarkInteractionCounts }
                      : {},
                    season: h.worldMapProgress.season || 'auto',
                    islandTimeOverride: h.worldMapProgress.islandTimeOverride ?? null,
                    bedtimeLullabyActive: Boolean(h.worldMapProgress.bedtimeLullabyActive),
                    toyBoxInteractions: (h.worldMapProgress.toyBoxInteractions && typeof h.worldMapProgress.toyBoxInteractions === 'object')
                      ? {
                          applesHarvested: Number(h.worldMapProgress.toyBoxInteractions.applesHarvested) || 0,
                          waterfallSplashes: Number(h.worldMapProgress.toyBoxInteractions.waterfallSplashes) || 0,
                          chimesPlayed: Number(h.worldMapProgress.toyBoxInteractions.chimesPlayed) || 0
                        }
                      : { applesHarvested: 0, waterfallSplashes: 0, chimesPlayed: 0 }
                  }
                : {
                    discoveredSecrets: [],
                    unlockedChestIds: [],
                    claimedLandmarkIds: [],
                    landmarkInteractionCounts: {},
                    season: 'auto',
                    islandTimeOverride: null,
                    bedtimeLullabyActive: false,
                    toyBoxInteractions: { applesHarvested: 0, waterfallSplashes: 0, chimesPlayed: 0 }
                  },
              heroHQ: (h.heroHQ && typeof h.heroHQ === 'object' && !Array.isArray(h.heroHQ))
                ? {
                    themeId: h.heroHQ.themeId || 'dino_treehouse',
                    isNightMode: Boolean(h.heroHQ.isNightMode),
                    equippedFurniture: (h.heroHQ.equippedFurniture && typeof h.heroHQ.equippedFurniture === 'object')
                      ? { ...h.heroHQ.equippedFurniture }
                      : {},
                    unlockedFurnitureIds: Array.isArray(h.heroHQ.unlockedFurnitureIds) ? [...h.heroHQ.unlockedFurnitureIds] : [],
                    featuredTrophyIds: Array.isArray(h.heroHQ.featuredTrophyIds)
                      ? [...h.heroHQ.featuredTrophyIds]
                      : (Array.isArray(h.featuredTrophyIds) ? [...h.featuredTrophyIds] : ['rookie_hero_crest'])
                  }
                : {
                    themeId: 'dino_treehouse',
                    isNightMode: false,
                    equippedFurniture: {},
                    unlockedFurnitureIds: [],
                    featuredTrophyIds: Array.isArray(h.featuredTrophyIds) ? [...h.featuredTrophyIds] : ['rookie_hero_crest']
                  },
              activeExpeditions: Array.isArray(h.activeExpeditions) ? [...h.activeExpeditions] : [],
              expeditionHistory: Array.isArray(h.expeditionHistory) ? h.expeditionHistory.slice(0, 50) : [],
              unlockedArtifacts: Array.isArray(h.unlockedArtifacts) ? [...h.unlockedArtifacts] : [],
              gameMasteryMap: (h.gameMasteryMap && typeof h.gameMasteryMap === 'object' && !Array.isArray(h.gameMasteryMap))
                ? { ...h.gameMasteryMap }
                : {},
              // Every stamped field is always written (0 = never stamped): the
              // doc is written with {merge:true}, which deep-merges nested maps,
              // so a partial map would leave another device's newer stamp next
              // to this device's older value.
              fieldStamps: Object.fromEntries(HERO_STAMPED_FIELDS.map((f) => [f, Number(h.fieldStamps?.[f]) || 0]))
            };
          }
        });

        // Physically remove deleted heroes from Firestore heroesMap
        (state.deletedHeroIds || []).forEach((deletedId) => {
          if (deletedId) {
            try {
              heroesMap[deletedId] = deleteField();
            } catch (err) {
              ignoreExpectedError('firestore_delete_field_fallback', err);
            }
          }
        });

        const heroesMapPatch = {};
        let hasHeroesMapChanges = false;
        for (const [heroId, rawHero] of Object.entries(heroesMap)) {
          if (isFieldSentinel(rawHero)) {
            if (!baseline || baseline.presentHeroIds.has(heroId)) {
              heroesMapPatch[heroId] = rawHero;
              hasHeroesMapChanges = true;
            }
            continue;
          }
          const safeHero = stripHeroStoryImages({ selectedHero: sanitizeForFirestore(rawHero) }).selectedHero;
          const serialized = stableStringify(normalizeHeroForBaseline(safeHero));
          if (!baseline || baseline.heroesMap.get(heroId) !== serialized) {
            heroSerialized.set(heroId, serialized);
            heroesMapPatch[heroId] = safeHero;
            hasHeroesMapChanges = true;
          }
        }
        if (baseline) {
          for (const prevHeroId of baseline.presentHeroIds) {
            if (Object.hasOwn(heroesMap, prevHeroId)) continue;
            if (Object.hasOwn(heroesMapPatch, prevHeroId)) continue;
            heroesMapPatch[prevHeroId] = deleteField();
            hasHeroesMapChanges = true;
          }
        }
        if (hasHeroesMapChanges) {
          patch.heroesMap = heroesMapPatch;
          hasParentChanges = true;
        }
      }

      // 5. Only write parent household doc when at least one data field changed (or no baseline exists).
      // Run parent doc write and split subcollection writes concurrently when both have pending work.
      const writeBranches = [];
      if (hasParentChanges) {
        const timestamp = new Date().toISOString();
        this.lastCloudTimestamp = timestamp;

        if (patch.heroesMap && isPlainObject(patch.heroesMap)) {
          for (const heroVal of Object.values(patch.heroesMap)) {
            if (isPlainObject(heroVal)) {
              heroVal.updatedAt = timestamp;
            }
          }
        }

        // Register or update ONLY this device in Firestore (merge: true preserves other active
        // devices without ever resurrecting devices that were removed from another device).
        const myDeviceRecord = {
          deviceId: this.deviceId,
          lastSeen: timestamp,
          name: state.devices?.[this.deviceId]?.name || this.getDeviceName(),
          revoked: Boolean(state.devices?.[this.deviceId]?.revoked)
        };
        state.devices = {
          ...(this.lastKnownDevices || {}),
          [this.deviceId]: myDeviceRecord
        };

        patch.updatedAt = timestamp;
        patch.lastWriterSessionId = this.sessionId;
        patch.lastWriterDeviceId = this.deviceId;
        patch.devices = { [this.deviceId]: myDeviceRecord };

        const sanitized = sanitizeForFirestore(patch);

        // Each hero also carries its own copy of its stories (with the same base64 pictures).
        // Those duplicates are never worth the document budget: drop their pictures always.
        stripHeroStoryImages(sanitized);

        // Guard against Firestore's 1 MiB document size ceiling (which throws invalid-argument):
        // warn at 750 KB, and if payload > 850 KB strip inline data:image/ blobs from savedHeroCards & bedtimeStoryLibrary,
        // then from anywhere else if it is still over 850 KB.
        let trimmedByGuard = false;
        try {
          const approxBytes = JSON.stringify(sanitized).length;
          const activeCode = this.currentCode || householdCode || 'unknown';
          if (approxBytes > 750_000) {
            const trimmed = approxBytes > 850_000;
            if (trimmed) {
              trimmedByGuard = true;
              if (Array.isArray(sanitized.savedHeroCards)) {
                sanitized.savedHeroCards = sanitized.savedHeroCards.map((c) => {
                  if (c && typeof c === 'object' && typeof c.imageData === 'string' && c.imageData.startsWith('data:')) {
                    const rest = { ...c };
                    delete rest.imageData;
                    return rest;
                  }
                  return c;
                });
              }
              if (!split && sanitized.stateSnapshot && Array.isArray(sanitized.stateSnapshot.bedtimeStoryLibrary)) {
                sanitized.stateSnapshot.bedtimeStoryLibrary = sanitized.stateSnapshot.bedtimeStoryLibrary
                  .slice(0, 30)
                  .map(stripStoryImages);
              }
              if (Array.isArray(sanitized.taskCompletionLogs)) sanitized.taskCompletionLogs = sanitized.taskCompletionLogs.slice(0, 50);
              if (Array.isArray(sanitized.taskLedgerLogs)) sanitized.taskLedgerLogs = sanitized.taskLedgerLogs.slice(0, 50);
              // Still too big: drop every inline picture left anywhere, so the write can't fail.
              if (JSON.stringify(sanitized).length > 850_000) stripInlineImagesDeep(sanitized);
            }
            const trimmedBytes = trimmed ? JSON.stringify(sanitized).length : approxBytes;
            console.warn(JSON.stringify({
              event: 'firestore_payload_size_warning',
              householdCode: activeCode,
              approxBytes,
              trimmedBytes,
              thresholdBytes: trimmed ? 850_000 : 750_000,
              trimmed
            }));
            const sizeKb = Math.round(approxBytes / 1024);
            const trimmedKb = Math.round(trimmedBytes / 1024);
            sendThrottledOpsAlert('firestore_size_warning', {
              title: trimmed ? `${sizeKb} KB (trimmed to ${trimmedKb} KB)` : `${sizeKb} KB`
            }).catch((err) => ignoreExpectedError('firestore_size_warning_alert', err));
          }
        } catch (guardErr) {
          reportError(guardErr, { service: 'firestoreSyncService', op: 'payloadSizeCheck', severity: 'warning' });
          try {
            console.warn(JSON.stringify({
              event: 'firestore_size_guard_error',
              householdCode: this.currentCode || 'unknown',
              message: String(guardErr?.message || guardErr || 'unknown').slice(0, 120)
            }));
          } catch (logErr) {
            ignoreExpectedError('firestore_size_guard_log', logErr);
          }
        }

        writeBranches.push((async () => {
          // Removed kids are only ever added: this tab may not know yet that another device removed one.
          const { deletedHeroIds, ...toWrite } = sanitized;
          if (deletedHeroIds?.length > 0) toWrite.deletedHeroIds = arrayUnion(...deletedHeroIds);
          await this._setDoc(docRef, toWrite, { merge: true });
          this.recordFirestoreOps({ writes: 1 });
          if (!this.isQuotaExhausted()) {
            this._applyCommittedPatchToBaseline(
              householdCode,
              isAuthoritative,
              split,
              sanitized,
              trimmedByGuard ? null : {
                topSerialized,
                snapshotSerialized,
                dailyJourneyDaySerialized,
                dailyJourneyFullFastJson,
                heroSerialized
              }
            );
          }
        })());
      }

      if (split) {
        const dirtySnapshot = store.getDirtyDomainVersions();
        // Chores and habits are small and are changed in place from many places (views
        // included), so they are always compared; only task logs and stories, the big lists,
        // wait for a dirty mark.
        const dirtyDomains = Array.from(new Set([...ALWAYS_PUSHED_DOMAINS, ...dirtySnapshot.keys()]));
        if (dirtyDomains.length > 0) {
          writeBranches.push((async () => {
            await domainSyncService.pushDomains(state, {
              domains: dirtyDomains,
              onCommitted: (committed) => {
                const committedSnapshot = new Map();
                for (const d of committed) {
                  if (dirtySnapshot.has(d)) committedSnapshot.set(d, dirtySnapshot.get(d));
                }
                store.clearDirtyDomains(committedSnapshot);
              }
            });
          })());
        }
      }

      if (writeBranches.length > 0) {
        const writeResults = await Promise.allSettled(writeBranches);
        const writeFailures = writeResults
          .filter((r) => r.status === 'rejected')
          .map((r) => r.reason);
        if (writeFailures.length > 0) {
          const quotaErr = writeFailures.find((err) => isQuotaError(err));
          throw quotaErr || writeFailures[0];
        }
      }

      const hadError = Boolean(this.lastPushError);
      state.household.lastSync = "Synced Just Now";
      this.lastPushError = null;
      this.lastPushOkAt = Date.now();
      this.retryDelayMs = this.retryBaseDelayMs;
      this._clearRetryTimer();
      if (hadError) {
        store.notify(['sync']);
      }

      // Slide persistent link window forward (RFC 6749 Section 6)
      persistentLink.slideWindow().catch((err) => reportError(err, { service: 'firestoreSyncService', op: 'persistentLink.slideWindow.push' }));
    } catch (error) {
      if (isQuotaError(error)) {
        this.lastPushError = 'quota';
        this._recordPushFailure('quota');
        this.markQuotaExhausted(error);
        store.notify(['sync']);
        return;
      }
      const code = error?.code || error?.message || 'unknown';
      const detail = (code === 'invalid-argument' && error?.message)
        ? `${code}: ${String(error.message).slice(0, 80)}`
        : code;
      this.lastPushError = detail;
      this._recordPushFailure(detail);
      this._scheduleRetry();
      store.notify(['sync']);
      console.error('[sync] push failed', error?.code, error?.message);
      reportError(error, { service: 'firestoreSyncService', op: 'pushStateToCloud', severity: 'error', code: error?.code });
    } finally {
      this.isPushing = false;
      this.pushInFlight = false;
      if (this.pushPending) {
        this.pushPending = false;
        this.pushStateToCloud(true);
      }
    }
  }

  /**
   * True when this device has a local state change queued (debounced) or
   * currently being written to Firestore that hasn't been confirmed yet.
   * Used by Store.hydrateFromCloud() to avoid letting an inbound snapshot
   * that predates this device's own pending push silently overwrite
   * reward-bearing fields (coins/points/xp/tokens) with stale values --
   * e.g. another device reconnecting and pushing its own stale cached
   * state in the narrow window before this device's push lands.
   */
  /**
   * Health of this device's cloud writes, for honest "Saved" feedback.
   * mode: 'local' (no cloud configured), 'paused' (quota), 'error' (last write failed), 'ok'.
   */
  getSyncHealth() {
    const lastFailure = this.pushFailures.length > 0
      ? this.pushFailures[this.pushFailures.length - 1]
      : null;
    if (!isFirebaseAvailable || !db) return { mode: 'local', failureCount: this.pushFailures.length, lastFailure };
    const st = store.getState?.() || {};
    if (!st.isHouseholdConfigured || !(st.household?.syncCode || this.currentCode)) {
      return { mode: 'local', failureCount: this.pushFailures.length, lastFailure };
    }
    if (this.isQuotaExhausted() || this.lastPushError === 'quota') {
      return {
        mode: 'paused',
        error: 'quota',
        lastErrorCode: 'quota',
        failureCount: this.pushFailures.length,
        lastFailure,
        retrying: Boolean(this.quotaRetryTimer)
      };
    }
    if (this.lastPushError) {
      return {
        mode: 'error',
        error: this.lastPushError,
        lastErrorCode: this.lastPushError,
        failureCount: this.pushFailures.length,
        lastFailure,
        retrying: Boolean(this.retryTimer)
      };
    }
    return {
      mode: 'ok',
      lastPushOkAt: this.lastPushOkAt,
      lastErrorCode: null,
      failureCount: this.pushFailures.length,
      lastFailure,
      retrying: false
    };
  }

  hasPendingLocalChanges() {
    return Boolean(this.debounceTimer) || Boolean(this.isPushing);
  }

  /**
   * Immediately flush any queued debounced cloud push (e.g. on pagehide or
   * visibilitychange to hidden). No-op if no debounced write is queued.
   */
  flushPendingPush() {
    if (typeof store?.flushPendingLocalSave === 'function') {
      store.flushPendingLocalSave();
    }
    if (!this.debounceTimer) return false;
    clearTimeout(this.debounceTimer);
    this.debounceTimer = null;
    this._doPush();
    return true;
  }

  /**
   * Log a specific device out of the household requiring it to re-enter the sync code
   */
  async revokeDevice(targetDeviceId) {
    if (!targetDeviceId) return { success: false, error: 'Target device ID is required' };

    const state = store.getState();
    const timestamp = new Date().toISOString();

    if (!state.devices) state.devices = {};
    if (state.devices[targetDeviceId]) {
      state.devices[targetDeviceId].revoked = true;
      state.devices[targetDeviceId].lastSeen = timestamp;
    } else {
      state.devices[targetDeviceId] = {
        deviceId: targetDeviceId,
        name: 'Hero Device',
        revoked: true,
        lastSeen: timestamp
      };
    }

    if (!state.revokedDeviceIds) state.revokedDeviceIds = [];
    if (!state.revokedDeviceIds.includes(targetDeviceId)) {
      state.revokedDeviceIds.push(targetDeviceId);
    }

    this.lastKnownDevices = { ...(this.lastKnownDevices || {}), ...state.devices };

    // Broadcast update across local tabs in 0ms
    this.broadcastState({
      ...state,
      devices: state.devices,
      revokedDeviceIds: state.revokedDeviceIds
    });

    // Server-authoritative membership and revokedDeviceIds updates are performed exclusively
    // by the Cloud Function ledger action `revokeDevice`. Clients must never write
    // `revokedDeviceIds` directly to Firestore (blocked by firestore.rules).

    // If target device is this current device, logout locally immediately
    if (targetDeviceId === this.deviceId) {
      store.handleDeviceRevoked();
    } else {
      store.notify(['devices']);
    }

    return { success: true };
  }

  isPresenceFresh(code, nowMs = this._now()) {
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode || !this.lastPresencePingAt || this.lastPresencePingCode !== cleanCode) {
      return false;
    }
    return (nowMs - this.lastPresencePingAt) < PRESENCE_HEARTBEAT_INTERVAL_MS;
  }

  /**
   * Ensure active real-time subscription is healthy and verify device data is in sync
   */
  async syncNow(options = {}) {
    const opts = options && typeof options === 'object' ? options : {};
    const force = Boolean(opts.force);
    const isResume = opts.reason === 'resume' && !force;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      store.notify(['sync']);
      return {
        success: false,
        verified: false,
        mode: 'offline',
        message: "Saved on this device. Will sync automatically when back online."
      };
    }

    if (this._syncNowInFlight && (!force || this._syncNowInFlightForce)) {
      return this._syncNowInFlight;
    }

    if (this.isQuotaExhausted()) {
      const state = store.getState();
      const code = (state.household?.syncCode || this.currentCode || '').trim().toUpperCase();
      if (code && (!this.unsubscribe || this.currentCode !== code)) {
        this.stopSync();
        this.startSync(code);
      }
      const nextLastSync = "Sync Paused (Saved on Device)";
      if (state.household && (!isResume || state.household.lastSync !== nextLastSync)) {
        state.household.lastSync = nextLastSync;
        store.notify(['sync']);
      }
      return {
        success: true,
        verified: true,
        mode: 'read-only',
        message: "Live cloud updates remain active. Writes are paused until Firestore quota resets."
      };
    }

    if (!isFirebaseAvailable || !db) {
      const state = store.getState();
      const nextLastSync = "Local Mode Active";
      if (state.household && (!isResume || state.household.lastSync !== nextLastSync)) {
        state.household.lastSync = nextLastSync;
        store.notify(['sync']);
      }
      return { success: true, verified: true, mode: 'local', message: "Running in local resilient mode" };
    }

    const state = store.getState();
    const code = (state.household?.syncCode || this.currentCode || '').trim().toUpperCase();
    if (!code) {
      return { success: true, verified: true, mode: 'local', message: "Household ready in local mode" };
    }

    const runSync = (async () => {
      console.log(`🔄 Sync Now: Ensuring active real-time subscription for household ${code}...`);

      try {
        // 1. Ensure live real-time onSnapshot listener is connected and healthy
        let listenerReattached = false;
        if (!this.unsubscribe || this.currentCode !== code) {
          this.stopSync();
          this.startSync(code);
          listenerReattached = true;
        } else if (this._householdStreamHandle) {
          const st = this._householdStreamHandle.getState?.();
          if (st && (st.status === 'circuit_open' || st.status === 'reconnecting')) {
            this._householdStreamHandle.reconnectNow({ resetCircuit: true, trigger: isResume ? 'resume' : 'manual' }).catch((err) => reportError(err, { service: 'firestoreSyncService', op: 'householdStream.reconnectNow' }));
          }
        }

        // 2. Update this device's presence (respecting 5-minute heartbeat on automatic resume), retry failed push, and slide token window
        let didPingPresence = false;
        const householdBranch = (async () => {
          if (force || !this.isPresenceFresh(code)) {
            didPingPresence = Boolean(await this.pingDevicePresence(code, { force }));
          }
          if (this.lastPushError && !this.isQuotaExhausted()) {
            await this._doPush();
          }
        })();
        const slideWindowBranch = (async () => {
          await persistentLink.slideWindow();
        })();
        const syncResults = await Promise.allSettled([householdBranch, slideWindowBranch]);
        const syncFailures = syncResults
          .filter((r) => r.status === 'rejected')
          .map((r) => r.reason);
        if (syncFailures.length > 0) {
          const quotaErr = syncFailures.find((err) => isQuotaError(err));
          throw quotaErr || syncFailures[0];
        }

        const currentHeroes = state.heroes || [];
        const kidCount = currentHeroes.length;
        const deviceCount = state.household?.linkedDevices || 1;
        const householdName = state.household?.name || 'The Hero Family';

        const prevLastSync = state.household?.lastSync;
        const needsLastSyncUpdate =
          !isResume ||
          listenerReattached ||
          didPingPresence ||
          !prevLastSync ||
          prevLastSync === 'Not connected' ||
          prevLastSync === 'Local Mode Active' ||
          prevLastSync === 'Sync Paused (Saved on Device)' ||
          // Label persisted by builds before the rename; still needs replacing.
          prevLastSync === 'Live Read-Only (Write Quota Paused)';

        if (state.household && needsLastSyncUpdate) {
          const nextLastSync = "Verified In Sync Just Now";
          if (!isResume || prevLastSync !== nextLastSync) {
            state.household.lastSync = nextLastSync;
            if (!isResume || state.household.lastSync !== prevLastSync) {
              store.notify(['sync']);
            }
          }
        }

        return {
          success: true,
          verified: true,
          householdName,
          code,
          kidCount,
          deviceCount,
          kids: currentHeroes.map(h => h.name),
          updatedAt: this.lastCloudTimestamp || new Date().toISOString(),
          message: `Verified in sync with ${householdName} (${code}): ${kidCount} kid(s) on ${deviceCount} device(s).`
        };

      } catch (e) {
        if (isQuotaError(e)) {
          this.markQuotaExhausted(e);
          return {
            success: true,
            verified: true,
            mode: 'local',
            message: "Data preserved locally. Cloud sync temporarily paused due to free quota limits."
          };
        }
        console.warn("Sync Now error:", e.message);
        return { success: false, verified: false, error: e.message };
      } finally {
        if (this._syncNowInFlight === runSync) {
          this._syncNowInFlight = null;
          this._syncNowInFlightForce = false;
        }
      }
    })();

    this._syncNowInFlight = runSync;
    this._syncNowInFlightForce = force;
    return runSync;
  }

  /**
   * Ping this device's presence to track connected household devices
   */
  async pingDevicePresence(code) {
    const options = arguments.length > 1 && arguments[1] && typeof arguments[1] === 'object'
      ? arguments[1]
      : {};
    const force = Boolean(options.force);
    const cleanCode = String(code || '').trim().toUpperCase();

    if (!isFirebaseAvailable || !db || this.isQuotaExhausted() || !cleanCode) return false;
    if (store.getState().isDeviceRevoked) return false; // Never ping presence while revoked

    if (!force && this.isPresenceFresh(cleanCode)) {
      return false;
    }

    if (this._presencePingInFlight && this._presencePingInFlightCode === cleanCode) {
      return this._presencePingInFlight;
    }

    const pingPromise = (async () => {
      await this._ensureAuthReady();
      try {
        const docRef = this._doc(db, "households", cleanCode);
        const timestamp = new Date(this._now()).toISOString();
        await this._updateDoc(docRef, {
          [`devices.${this.deviceId}.lastSeen`]: timestamp,
          [`devices.${this.deviceId}.name`]: this.getDeviceName(),
          [`devices.${this.deviceId}.deviceId`]: this.deviceId,
          [`devices.${this.deviceId}.revoked`]: false,
          lastWriterSessionId: this.sessionId
        });
        this.recordFirestoreOps({ writes: 1 });
        this.lastPresencePingAt = this._now();
        this.lastPresencePingCode = cleanCode;
        return true;
      } catch (err) {
        if (isQuotaError(err)) {
          this.markQuotaExhausted(err);
          return false;
        }
        // If doc simply doesn't exist yet, attempt full push only if not quota error
        if (err?.code === 'not-found') {
          try {
            this.resetSyncedBaseline();
            await this._doPush();
          } catch (pushErr) {
            if (isQuotaError(pushErr)) {
              this.markQuotaExhausted(pushErr);
            }
          }
        }
        return false;
      } finally {
        if (this._presencePingInFlight === pingPromise) {
          this._presencePingInFlight = null;
          this._presencePingInFlightCode = null;
        }
      }
    })();

    this._presencePingInFlight = pingPromise;
    this._presencePingInFlightCode = cleanCode;
    return pingPromise;
  }

  /**
   * Delete an old or revoked device from the household
   */
  async removeDevice(targetDeviceId) {
    if (!targetDeviceId) return { success: false, error: 'Device ID required' };
    const state = store.getState();
    const householdCode = (state.household?.syncCode || this.currentCode || '').trim().toUpperCase();

    if (state.devices && state.devices[targetDeviceId]) {
      delete state.devices[targetDeviceId];
    }
    if (this.lastKnownDevices && this.lastKnownDevices[targetDeviceId]) {
      delete this.lastKnownDevices[targetDeviceId];
    }
    if (Array.isArray(state.revokedDeviceIds)) {
      state.revokedDeviceIds = state.revokedDeviceIds.filter(id => id !== targetDeviceId);
    }

    if (isFirebaseAvailable && db && householdCode && !this.isQuotaExhausted()) {
      try {
        await this._ensureAuthReady();
        const docRef = doc(db, "households", householdCode);
        await updateDoc(docRef, {
          [`devices.${targetDeviceId}`]: deleteField()
        });
        this.recordFirestoreOps({ writes: 1 });
      } catch (err) {
        console.warn("Could not remove device in Firestore:", err);
      }
    }

    store.notify(['devices']);
    return { success: true };
  }

  _readSmallCacheMap(storageKey) {
    if (typeof localStorage === 'undefined') return {};
    try {
      const raw = localStorage.getItem(storageKey);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  _writeSmallCacheMap(storageKey, map) {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(map));
    } catch (err) {
      ignoreExpectedError('localStorage_quota_or_private_mode_for_sync_cache', err);
    }
  }

  _getCachedLedgerMode(code) {
    const normalized = String(code || '').trim().toUpperCase();
    if (!normalized) return null;
    const map = this._readSmallCacheMap(LEDGER_MODE_CACHE_KEY);
    const mode = map[normalized];
    return (mode === 'authoritative' || mode === 'migrating' || mode === 'legacy') ? mode : null;
  }

  _setCachedLedgerMode(code, mode) {
    const normalized = String(code || '').trim().toUpperCase();
    if (!normalized) return;
    const normalizedMode = (mode === 'authoritative' || mode === 'migrating') ? mode : 'legacy';
    const map = this._readSmallCacheMap(LEDGER_MODE_CACHE_KEY);
    if (map[normalized] === normalizedMode) return;
    map[normalized] = normalizedMode;
    this._writeSmallCacheMap(LEDGER_MODE_CACHE_KEY, map);
  }

  hasConfirmedMembership(code, uid) {
    return this._hasConfirmedMembership(code, uid);
  }

  markConfirmedMembership(code, uid) {
    this._markConfirmedMembership(code, uid);
  }

  clearConfirmedMembership(code, uid) {
    this._clearConfirmedMembership(code, uid);
  }

  _hasConfirmedMembership(code, uid) {
    const normalized = String(code || '').trim().toUpperCase();
    if (!normalized || !uid) return false;
    const map = this._readSmallCacheMap(LEDGER_MEMBER_CACHE_KEY);
    return Boolean(map[`${normalized}:${uid}`]);
  }

  _markConfirmedMembership(code, uid) {
    const normalized = String(code || '').trim().toUpperCase();
    if (!normalized || !uid) return;
    const map = this._readSmallCacheMap(LEDGER_MEMBER_CACHE_KEY);
    const key = `${normalized}:${uid}`;
    if (map[key]) return;
    map[key] = Date.now();
    this._writeSmallCacheMap(LEDGER_MEMBER_CACHE_KEY, map);
  }

  _clearConfirmedMembership(code, uid) {
    const normalized = String(code || '').trim().toUpperCase();
    if (!normalized || !uid) return;
    const map = this._readSmallCacheMap(LEDGER_MEMBER_CACHE_KEY);
    const key = `${normalized}:${uid}`;
    if (!(key in map)) return;
    delete map[key];
    this._writeSmallCacheMap(LEDGER_MEMBER_CACHE_KEY, map);
  }

  _clearDeferredPresencePing() {
    if (this._presenceBootTimer) {
      clearTimeout(this._presenceBootTimer);
      this._presenceBootTimer = null;
    }
    if (this._presenceBootIdleId != null && typeof cancelIdleCallback === 'function') {
      cancelIdleCallback(this._presenceBootIdleId);
      this._presenceBootIdleId = null;
    }
  }

  _scheduleDeferredPresencePing(code) {
    this._clearDeferredPresencePing();
    const runPing = () => {
      this._presenceBootTimer = null;
      this._presenceBootIdleId = null;
      if (this.currentCode === code && this.unsubscribe && !this.isQuotaExhausted()) {
        this.pingDevicePresence(code);
      }
    };
    this._presenceBootTimer = setTimeout(() => {
      this._presenceBootTimer = null;
      if (typeof requestIdleCallback === 'function') {
        this._presenceBootIdleId = requestIdleCallback(runPing, { timeout: 1000 });
      } else {
        runPing();
      }
    }, BOOT_PRESENCE_DELAY_MS);
    if (typeof this._presenceBootTimer?.unref === 'function') {
      this._presenceBootTimer.unref();
    }
  }

  async _bootLedgerSync(code, bootGen) {
    let authUser = null;
    try {
      authUser = await this._ensureAuthReady();
    } catch (err) {
      console.warn('[firestoreSync] _bootLedgerSync auth notice:', err?.code || err?.message || err);
    }

    if (this._ledgerBootGen !== bootGen || this.currentCode !== code) return;

    const uid = authUser?.uid || null;
    const isConfirmedMember = Boolean(uid && this._hasConfirmedMembership(code, uid));

    let joinPromise = null;
    let joinSucceeded = false;

    const attemptJoinOnce = async () => {
      if (this._ledgerBootGen !== bootGen || this.currentCode !== code) return false;
      try {
        const res = await ledgerClient.joinHouseholdOnStart(code, this.deviceId, this.getDeviceName());
        if (res && res.joined) {
          joinSucceeded = true;
          if (uid) this._markConfirmedMembership(code, uid);
          return true;
        }
        if (res?.revoked && this._ledgerBootGen === bootGen && this.currentCode === code) {
          // Signed out of the family while it was away. This also stops the retries.
          store.handleDeviceRevoked();
        }
      } catch (err) {
        console.warn('[firestoreSync] _bootLedgerSync notice:', err?.code || err?.message || err);
      }
      return false;
    };

    const runJoinWithRetries = async (skipInitialAttempt = false) => {
      const delays = [1500, 3000, 6000];
      if (!skipInitialAttempt) {
        if (await attemptJoinOnce()) return true;
      }
      for (let attempt = 0; attempt < delays.length; attempt++) {
        if (this._ledgerBootGen !== bootGen || this.currentCode !== code) return false;
        await new Promise((r) => setTimeout(r, delays[attempt]));
        if (await attemptJoinOnce()) return true;
      }
      return false;
    };

    const ensureSharedJoin = () => {
      if (!joinPromise) {
        joinPromise = runJoinWithRetries(false).finally(() => {
          if (!joinSucceeded) joinPromise = null;
        });
      }
      return joinPromise;
    };

    if (isConfirmedMember) {
      // Returning confirmed member: attach wallet listeners immediately without blocking on join.
      ensureSharedJoin().catch((err) => ignoreExpectedError('background_household_join', err));
    } else {
      // Unconfirmed device: await initial membership creation BEFORE attaching wallet listeners
      // to prevent permission-denied storms on fresh devices.
      const joinedImmediately = await attemptJoinOnce();
      if (this._ledgerBootGen !== bootGen || this.currentCode !== code) return;
      if (!joinedImmediately) {
        joinPromise = runJoinWithRetries(true).finally(() => {
          if (!joinSucceeded) joinPromise = null;
        });
        joinPromise.catch((err) => ignoreExpectedError('background_household_join_retry', err));
      }
    }

    if (this._ledgerBootGen !== bootGen || this.currentCode !== code) return;

    walletService.start(code, {
      onBeforeReconnect: async () => {
        if (this._ledgerBootGen !== bootGen || this.currentCode !== code) return;
        const freshUser = await this._ensureAuthReady();
        const activeUid = freshUser?.uid || uid;
        if (activeUid) this._clearConfirmedMembership(code, activeUid);
        if (this._ledgerBootGen !== bootGen || this.currentCode !== code) return;
        if (!joinSucceeded || joinPromise) {
          await ensureSharedJoin();
          return;
        }
        const res = await ledgerClient.joinHouseholdOnStart(code, this.deviceId, this.getDeviceName());
        if (res && res.joined && activeUid) {
          this._markConfirmedMembership(code, activeUid);
        }
      }
    });
  }

  /** Start or stop the Phase 5 subcollection sync to match the household doc's mode. */
  _applyDomainSyncMode(code, cloudData) {
    if (isSplitHousehold(cloudData)) {
      if (!this.domainSplit || !domainSyncService.isDomainSyncActive()) {
        this.domainSplit = true;
        domainSyncService.start(code, null, {
          getState: () => store.getState(),
          domains: domainSyncService.CORE_BOOT_DOMAINS
        });
        if (!this._domainUnsub) {
          this._domainUnsub = domainSyncService.subscribe(({ domain, stateKey, items, hasLocalPending }) => {
            store.applyDomainList(stateKey, items);
            // Edits this device made that the cloud hasn't seen yet, if any.
            if (hasLocalPending) {
              const dirtyVer = store.getDirtyDomainVersions().get(domain);
              domainSyncService.pushDomains(store.getState(), {
                domains: [domain],
                onCommitted: (committed) => {
                  if (dirtyVer !== undefined && committed.includes(domain)) {
                    store.clearDirtyDomains(new Map([[domain, dirtyVer]]));
                  }
                }
              }).catch((err) => {
                console.warn('[sync] list write failed', err?.code || err?.message);
                const safeDomain = /^[A-Za-z0-9_-]{1,48}$/.test(String(domain || '')) ? domain : 'unknown';
                reportError(err, { service: 'firestoreSyncService', op: `pushDomains.${safeDomain}`, severity: 'error', code: err?.code });
              });
            }
          });
        }
      }
    } else if (this.domainSplit) {
      this.domainSplit = false;
      domainSyncService.stop();
    }
  }

  stopSync() {
    this._ledgerBootGen = (this._ledgerBootGen || 0) + 1;
    this._ledgerBootedGen = 0;
    this._clearDeferredPresencePing();
    this.resetSyncedBaseline();
    walletService.stop();
    if (this.domainSplit) {
      this.domainSplit = false;
      domainSyncService.stop();
    }
    if (this.unsubscribe) {
      try {
        this.unsubscribe();
      } catch (err) {
        ignoreExpectedError('firestore_unsubscribe', err);
      }
      this.unsubscribe = null;
      this._householdStreamHandle = null;
      this.currentCode = null;
    }
  }
}

export const firestoreSync = new FirestoreSyncService();
store.setSyncService(firestoreSync);

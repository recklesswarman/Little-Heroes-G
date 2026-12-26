/**
 * src/services/cloudBootstrap.js
 *
 * Stage-2 async cloud bootstrap invoked right after initial shell render in src/main.js.
 * Defers firebase/app, firebase/auth, firebase/firestore, firebaseAuthService, and
 * firestoreSyncService out of the cold-start critical path so returning families see the
 * Dashboard from localStorage immediately and new visitors reach the auth screen fast.
 */

import { store } from '../state/store.js';
import { preloadStoryEngineHelpers, storyEngineHelpersReady, ensureCatalog, getCatalog } from '../state/storeCatalogs.js';
import { createResumeSyncHandler } from './resumeSyncCoordinator.js';
import { registerLedgerServices } from './ledgerFacade.js';
import { reportError, ignoreExpectedError } from './telemetryService.js';
import { markPerformance, measurePerformance, queueRumEvent, queueRumMetric } from '../utils/rumQueue.js';
import { isOAuthRedirectPending, clearOAuthRedirectPending } from '../utils/oauthRedirectPending.js';
import { usableHouseholdCode } from '../utils/householdHeuristics.js';

export const PERSISTENT_LINK_SESSION_KEYS = Object.freeze([
  'stitch_persistent_link_session',
  'lh_persistent_link_session'
]);

function hasPersistedLinkSession(storage) {
  const targetStorage = storage !== undefined
    ? storage
    : (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!targetStorage || typeof targetStorage.getItem !== 'function') return false;
  for (const key of PERSISTENT_LINK_SESSION_KEYS) {
    try {
      const raw = targetStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed && usableHouseholdCode(parsed.householdCode)) {
        return true;
      }
    } catch (err) {
      ignoreExpectedError('localStorage unavailable or malformed persistent link session', err);
    }
  }
  return false;
}

/**
 * Synchronous local session predicate deciding whether Stage-2 cloud bootstrap
 * should start automatically after first paint.
 *
 * Returns true only when at least one returning-session or active OAuth signal
 * exists locally, keeping cold unauthenticated mobile loads free of background
 * Firebase/Firestore/ledger/story-helper downloads until user interaction.
 */
export function shouldAutoBootstrapCloudServices(state = store.getState(), options = {}) {
  const oauthPending = options.oauthRedirectPending !== undefined
    ? Boolean(options.oauthRedirectPending)
    : isOAuthRedirectPending();
  if (oauthPending) return true;

  if (state && typeof state === 'object') {
    if (usableHouseholdCode(state.household?.syncCode)) return true;
    if (state.isAuthenticated === true) return true;
    if (state.isHouseholdConfigured === true) return true;
    if (state.household?.parentUser?.uid && !state.household.parentUser.isAnonymous) return true;
  }

  return hasPersistedLinkSession(options.storage);
}

// The "Completing Google Sign-In" screen shows while a redirect sign-in is pending. If the
// cloud services can't run here (no Firebase, or the chunk failed to load offline), nothing
// will finish that sign-in, so drop the flag and show the sign-in screen again.
function releasePendingRedirectSignIn() {
  if (isOAuthRedirectPending()) {
    clearOAuthRedirectPending();
    store.notify();
  }
}

let bootstrapPromise = null;
let cloudServices = null;
let listenersWired = false;
let retryWired = false;
let connectivityListenersWired = false;

function wireConnectivityTelemetry() {
  if (connectivityListenersWired || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  connectivityListenersWired = true;
  window.addEventListener('offline', () => {
    queueRumEvent('network_offline');
  });
  window.addEventListener('online', () => {
    queueRumEvent('network_online');
  });
}

// A bootstrap that failed (offline before the Firebase chunks were ever cached)
// must not stay failed for the whole session: retry once the device is back online.
function retryBootstrapWhenOnline() {
  if (retryWired || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  retryWired = true;
  window.addEventListener('online', () => {
    retryWired = false;
    if (!cloudServices) bootstrapCloudServices();
  }, { once: true });
}

function wireSyncLifecycleListeners(firestoreSync) {
  if (listenersWired || typeof window === 'undefined' || typeof document === 'undefined') return;
  listenersWired = true;

  const handleCoalescedResumeSync = createResumeSyncHandler({
    getState: () => store.getState(),
    syncNow: (opts) => firestoreSync.syncNow(opts).catch((err) => {
      reportError(err, { service: 'cloudBootstrap', op: 'firestoreSync.syncNow', trigger: opts?.trigger || 'resume' });
      return null;
    })
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      if (!store.getState().isPreviewMode) {
        store.flushPendingLocalSave();
        firestoreSync.flushPendingPush();
      }
      return;
    }
    if (document.visibilityState === 'visible') {
      handleCoalescedResumeSync('visibilitychange');
    }
  });

  window.addEventListener('pagehide', () => {
    if (!store.getState().isPreviewMode) {
      store.flushPendingLocalSave();
      firestoreSync.flushPendingPush();
    }
  });

  window.addEventListener('focus', () => {
    handleCoalescedResumeSync('focus');
  });

  window.addEventListener('online', () => {
    handleCoalescedResumeSync('online');
  });
}

/**
 * Loads Firebase Auth and Firestore Sync services asynchronously, connects them to
 * the store singleton, and establishes real-time onSnapshot sync for configured households.
 */
export function bootstrapCloudServices() {
  wireConnectivityTelemetry();
  if (bootstrapPromise) return bootstrapPromise;

  const bootstrapStartMs = typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
  markPerformance('lh:stage2_bootstrap_start');

  const recordBootstrapDuration = (outcome) => {
    markPerformance('lh:stage2_bootstrap_end');
    const measured = measurePerformance(
      'lh:stage2_cloud_bootstrap',
      'lh:stage2_bootstrap_start',
      'lh:stage2_bootstrap_end'
    );
    const nowMs = typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
    const durationMs = measured !== null ? measured : Math.max(0, nowMs - bootstrapStartMs);
    queueRumMetric('stage2_cloud_bootstrap_ms', durationMs, { outcome });
  };

  bootstrapPromise = (async () => {
    try {
      // Download the story-memory, story-controls and meal-plan helpers in parallel with
      // the Firebase SDK and ledger chunks to avoid a sequential waterfall during cold start.
      // Because firebaseAuth.init() is deferred, neither onAuthStateChanged nor Firestore
      // sync (which both call hydrateFromCloud) can run until storyEngineHelpersReady()
      // confirms all three merge helpers loaded.
      const [
        ,
        ,
        firebaseCfg,
        { firestoreSync },
        { firebaseAuth },
        { walletService },
        { ledgerClient },
        { attachLedgerBridge }
      ] = await Promise.all([
        preloadStoryEngineHelpers(),
        ensureCatalog('cloudHydration'),
        import('../config/firebase.js'),
        import('./firestoreSyncService.js'),
        import('./firebaseAuthService.js'),
        import('./walletService.js'),
        import('./ledgerClient.js'),
        import('./ledgerStoreBridge.js')
      ]);

      if (!storyEngineHelpersReady()) {
        throw new Error('story and meal plan helpers did not load');
      }
      if (!getCatalog('cloudHydration')) {
        throw new Error('cloud hydration helper did not load');
      }

      // Attach authoritative ledger bridge and wire real wallet/ledger services before sync starts.
      registerLedgerServices({ walletService, ledgerClient, attachLedgerBridge }, store);

      // Connect centralized Firestore Sync Service to Store and start Firebase Auth
      // listeners only after the real merge helpers are registered.
      const state = store.getState();
      const wasAuthReady = Boolean(state.isAuthReady);
      store.setSyncService(firestoreSync);
      firebaseAuth.init();

      cloudServices = {
        isFirebaseAvailable: Boolean(firebaseCfg.isFirebaseAvailable),
        firestoreSync,
        firebaseAuth
      };

      // Start Real-Time Live Multi-Device Sync ONLY if household is configured
      const activeHouseholdCode = state.household?.syncCode;
      if (state.isHouseholdConfigured && activeHouseholdCode && !state.isPreviewMode) {
        firestoreSync.startSync(activeHouseholdCode);
      }

      wireSyncLifecycleListeners(firestoreSync);

      // If Firebase is unavailable in this environment, release the auth readiness gate immediately
      if (!firebaseCfg.isFirebaseAvailable && (!wasAuthReady || !state.isAuthReady)) {
        state.isAuthReady = true;
        store.notify(['sync', 'header']);
      }
      if (!firebaseCfg.isFirebaseAvailable) releasePendingRedirectSignIn();

      recordBootstrapDuration(firebaseCfg.isFirebaseAvailable ? 'success' : 'fallback');
      if (!firebaseCfg.isFirebaseAvailable) {
        queueRumEvent('cloud_local_first_fallback', { outcome: 'fallback' });
      }

      return cloudServices;
    } catch (err) {
      console.warn('[cloudBootstrap] Cloud services load notice (running local-first):', err?.message || err);
      recordBootstrapDuration('fallback');
      queueRumEvent('cloud_local_first_fallback', { outcome: 'fallback' });
      bootstrapPromise = null;
      retryBootstrapWhenOnline();
      const state = store.getState();
      if (!state.isAuthReady) {
        state.isAuthReady = true;
        store.notify(['sync', 'header']);
      }
      releasePendingRedirectSignIn();
      return { isFirebaseAvailable: false, firestoreSync: null, firebaseAuth: null };
    }
  })();

  return bootstrapPromise;
}

export function getCloudServices() {
  return cloudServices;
}

export function isCloudBootstrapStarted() {
  return Boolean(bootstrapPromise || cloudServices);
}

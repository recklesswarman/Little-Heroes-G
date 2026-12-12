/**
 * src/services/cloudBootstrap.js
 *
 * Stage-2 async cloud bootstrap invoked right after initial shell render in src/main.js.
 * Defers firebase/app, firebase/auth, firebase/firestore, firebaseAuthService, and
 * firestoreSyncService out of the cold-start critical path so returning families see the
 * Dashboard from localStorage immediately and new visitors reach the auth screen fast.
 */

import { store } from '../state/store.js';
import { preloadStoryEngineHelpers } from '../state/storeCatalogs.js';

let bootstrapPromise = null;
let cloudServices = null;
let listenersWired = false;

function wireSyncLifecycleListeners(firestoreSync) {
  if (listenersWired || typeof window === 'undefined' || typeof document === 'undefined') return;
  listenersWired = true;

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      firestoreSync.flushPendingPush();
      return;
    }
    if (document.visibilityState === 'visible' && store.getState().isHouseholdConfigured) {
      firestoreSync.syncNow().catch(() => {});
    }
  });

  window.addEventListener('pagehide', () => {
    firestoreSync.flushPendingPush();
  });

  window.addEventListener('focus', () => {
    if (store.getState().isHouseholdConfigured) {
      firestoreSync.syncNow().catch(() => {});
    }
  });

  window.addEventListener('online', () => {
    const code = store.getState().household.syncCode;
    if (store.getState().isHouseholdConfigured && code) {
      firestoreSync.startSync(code);
      firestoreSync.syncNow().catch(() => {});
    }
  });
}

/**
 * Loads Firebase Auth and Firestore Sync services asynchronously, connects them to
 * the store singleton, and establishes real-time onSnapshot sync for configured households.
 */
export function bootstrapCloudServices() {
  if (bootstrapPromise) return bootstrapPromise;

  bootstrapPromise = (async () => {
    try {
      const [firebaseCfg, { firestoreSync }, { firebaseAuth }] = await Promise.all([
        import('../config/firebase.js'),
        import('./firestoreSyncService.js'),
        import('./firebaseAuthService.js'),
        preloadStoryEngineHelpers().catch(() => {})
      ]);

      // Connect centralized Firestore Sync Service to Store (firebaseAuthService already
      // connects firebaseAuth & persistentLink on import, and we ensure sync is wired too)
      store.setSyncService(firestoreSync);

      cloudServices = {
        isFirebaseAvailable: Boolean(firebaseCfg.isFirebaseAvailable),
        firestoreSync,
        firebaseAuth
      };

      // Start Real-Time Live Multi-Device Sync ONLY if household is configured
      const state = store.getState();
      const activeHouseholdCode = state.household?.syncCode;
      if (state.isHouseholdConfigured && activeHouseholdCode) {
        firestoreSync.startSync(activeHouseholdCode);
        firestoreSync.syncNow().catch(() => {});
      }

      wireSyncLifecycleListeners(firestoreSync);

      // If Firebase is unavailable in this environment, release the auth readiness gate immediately
      if (!firebaseCfg.isFirebaseAvailable && !state.isAuthReady) {
        state.isAuthReady = true;
        store.notify();
      }

      return cloudServices;
    } catch (err) {
      console.warn('[cloudBootstrap] Cloud services load notice (running local-first):', err?.message || err);
      const state = store.getState();
      if (!state.isAuthReady) {
        state.isAuthReady = true;
        store.notify();
      }
      return { isFirebaseAvailable: false, firestoreSync: null, firebaseAuth: null };
    }
  })();

  return bootstrapPromise;
}

export function getCloudServices() {
  return cloudServices;
}

import { initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider, setPersistence, browserLocalPersistence, signInAnonymously, connectAuthEmulator } from "firebase/auth";
import { getFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator } from "firebase/firestore";

// Official Real Firebase Applet Project Configuration for Little Heroes Adventures
const firebaseConfig = {
  apiKey: (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_API_KEY) || "AIzaSyAb2UiONr8NUwM0loMFNvbAI9pgWXGvXfg",
  authDomain: (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_AUTH_DOMAIN) || "little-heroes-quest-8842.firebaseapp.com",
  projectId: (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_PROJECT_ID) || "little-heroes-quest-8842",
  storageBucket: (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_STORAGE_BUCKET) || "little-heroes-quest-8842.firebasestorage.app",
  messagingSenderId: (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_MESSAGING_SENDER_ID) || "592754457115",
  appId: (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_APP_ID) || "1:592754457115:web:ba8b65d9f22a6ab78e16be"
};

// little-heroes-quest-8842 uses the (default) Firestore database, not a
// named one -- leave this unset so getFirestore(app) below picks the
// default database instead of pointing at a named database ID.
const firestoreDatabaseId = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_DATABASE_ID) || "";
const defaultFunctionsRegion = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_FUNCTIONS_REGION) || "us-central1";

/**
 * Node test safety switch. Under plain Node (the scratch/ tests) the web SDK would
 * talk to the live project: it ignores FIRESTORE_EMULATOR_HOST, so tests used to sign
 * in anonymously, create households and call Cloud Functions and Vertex AI there.
 * Under Node every service is therefore wired to emulators on an unreachable local
 * port (127.0.0.1:1): the SDK objects exist, so tests that stub SDK calls keep
 * working, but any real call fails locally and nothing reaches Google. Firebase AI
 * Logic has no emulator, so it stays off (firebaseAILogicService checks
 * isNodeOfflineMode). A hand-run live tool can opt in with
 * LITTLE_HEROES_LIVE_FIREBASE=1; LITTLE_HEROES_OFFLINE_TESTS=1 (set by
 * scratch/run_all_tests.js) always wins over that opt-in.
 *
 * Browsers have no Node `process`, so this is always false there. `process` is read
 * through globalThis (never as a bare `process.env.X`) so no bundler define or shim
 * can rewrite it, and the flag names lack the VITE_ prefix, so Vite never inlines
 * them into import.meta.env.
 */
function detectNodeOfflineMode() {
  const nodeProcess = typeof globalThis !== 'undefined' ? globalThis.process : undefined;
  if (typeof nodeProcess === 'undefined' || !nodeProcess?.versions?.node) return false;
  const env = nodeProcess.env || {};
  if (env.LITTLE_HEROES_OFFLINE_TESTS === '1') return true;
  return env.LITTLE_HEROES_LIVE_FIREBASE !== '1';
}

/**
 * The same switch for test browsers. A browser on localhost (vite dev/preview, the browser
 * tests, a preview bot) or one driven by automation (navigator.webdriver) used to sign in
 * anonymously and create households in the live project. Families only ever open the hosted
 * app, so these browsers stay local-only. To sign in from a local dev server on purpose, start
 * it with VITE_USE_PRODUCTION_FIREBASE=1.
 */
function detectTestBrowser(win, env) {
  if (!win?.location || env?.VITE_USE_PRODUCTION_FIREBASE === '1') return false;
  const host = String(win.location.hostname || '').toLowerCase();
  return host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '[::1]'
    || win.navigator?.webdriver === true;
}

const isTestBrowser = !globalThis.process?.versions?.node
  && detectTestBrowser(typeof window !== 'undefined' ? window : undefined, import.meta.env);
// True under Node and in test browsers: every service below is then wired offline.
const isNodeOfflineMode = detectNodeOfflineMode() || isTestBrowser;
// Nothing listens on port 1, so every emulator call is refused locally.
const OFFLINE_EMULATOR_HOST = '127.0.0.1';
const OFFLINE_EMULATOR_PORT = 1;

let app = null;
let auth = null;
let db = null;
let functions = null;
let storage = null;
let googleProvider = null;
let isFirebaseAvailable = false;
let isStorageAvailable = false;

let authReadyPromise = null;
let storagePromise = null;
let functionsPromise = null;

/**
 * Lazily loads firebase/storage and returns the Storage instance on first use.
 */
async function getFirebaseStorage() {
  if (storage) return storage;
  if (!isFirebaseAvailable || !app) return null;
  if (!storagePromise) {
    storagePromise = import("firebase/storage")
      .then(({ getStorage, connectStorageEmulator }) => {
        const instance = getStorage(app);
        if (isNodeOfflineMode) {
          connectStorageEmulator(instance, OFFLINE_EMULATOR_HOST, OFFLINE_EMULATOR_PORT);
          // Fail fast against the unreachable emulator instead of retrying for minutes.
          instance.maxUploadRetryTime = 1000;
          instance.maxOperationRetryTime = 1000;
        }
        storage = instance;
        isStorageAvailable = true;
        return storage;
      })
      .catch((storageErr) => {
        storagePromise = null;
        console.warn("Firebase Storage initialization notice:", storageErr.message);
        return null;
      });
  }
  return storagePromise;
}

const wiredFunctions = new WeakSet();
function wireFunctionsForNode(instance, connectFunctionsEmulator) {
  if (isNodeOfflineMode && instance && !wiredFunctions.has(instance)) {
    connectFunctionsEmulator(instance, OFFLINE_EMULATOR_HOST, OFFLINE_EMULATOR_PORT);
    wiredFunctions.add(instance);
  }
  return instance;
}

/**
 * Lazily loads firebase/functions and returns the Functions instance on first use.
 */
async function getFirebaseFunctions(region = defaultFunctionsRegion) {
  if (functions && region === defaultFunctionsRegion) return functions;
  if (!isFirebaseAvailable || !app) return null;
  if (region !== defaultFunctionsRegion) {
    try {
      const { getFunctions, connectFunctionsEmulator } = await import("firebase/functions");
      return wireFunctionsForNode(getFunctions(app, region), connectFunctionsEmulator);
    } catch (fnErr) {
      console.warn("Firebase Functions initialization notice:", fnErr.message);
      return null;
    }
  }
  if (!functionsPromise) {
    functionsPromise = import("firebase/functions")
      .then(({ getFunctions, connectFunctionsEmulator }) => {
        functions = wireFunctionsForNode(getFunctions(app, defaultFunctionsRegion), connectFunctionsEmulator);
        return functions;
      })
      .catch((fnErr) => {
        functionsPromise = null;
        console.warn("Firebase Functions initialization notice:", fnErr.message);
        return null;
      });
  }
  return functionsPromise;
}

/**
 * Ensures an authenticated session is ready before Firestore operations.
 * Awaits auth.authStateReady() and signs in anonymously if no authenticated user exists.
 * Preserves existing Google/Email authenticated users.
 */
function ensureAuthReady() {
  if (!isFirebaseAvailable || !auth) return Promise.resolve(null);
  if (auth.currentUser) return Promise.resolve(auth.currentUser);
  if (!authReadyPromise) {
    authReadyPromise = (async () => {
      try {
        if (typeof auth.authStateReady === 'function') {
          await auth.authStateReady();
        }
        if (!auth.currentUser) {
          const cred = await signInAnonymously(auth);
          return cred?.user || auth.currentUser || null;
        }
        return auth.currentUser;
      } catch (err) {
        console.warn("Silent anonymous auth notice:", err.message);
        return auth.currentUser || null;
      } finally {
        if (!auth.currentUser) {
          authReadyPromise = null;
        }
      }
    })();
  }
  return authReadyPromise;
}

initializeFirebase();

function initializeFirebase() {
  try {
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    if (isNodeOfflineMode) {
      connectAuthEmulator(auth, `http://${OFFLINE_EMULATOR_HOST}:${OFFLINE_EMULATOR_PORT}`, { disableWarnings: true });
    }

    // Ensure Firebase Auth session survives tab closing and reloads
    setPersistence(auth, browserLocalPersistence).catch((err) => {
      console.warn("Auth persistence notice:", err.message);
    });

    // Connect to the specific Cloud Firestore database instance with multi-tab IndexedDB persistence.
    // Falls back to memory-only getFirestore when IndexedDB is unavailable (private mode / Node tests).
    const canUseIndexedDbCache =
      !isNodeOfflineMode &&
      typeof window !== 'undefined' &&
      typeof indexedDB !== 'undefined' &&
      typeof initializeFirestore === 'function' &&
      typeof persistentLocalCache === 'function' &&
      typeof persistentMultipleTabManager === 'function';

    if (canUseIndexedDbCache) {
      try {
        const cacheSettings = {
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager()
          })
        };
        db = firestoreDatabaseId
          ? initializeFirestore(app, cacheSettings, firestoreDatabaseId)
          : initializeFirestore(app, cacheSettings);
      } catch (persistErr) {
        console.warn("Firestore persistent cache unavailable, falling back to memory cache:", persistErr?.message || persistErr);
        db = firestoreDatabaseId ? getFirestore(app, firestoreDatabaseId) : getFirestore(app);
      }
    } else if (firestoreDatabaseId) {
      db = getFirestore(app, firestoreDatabaseId);
    } else {
      db = getFirestore(app);
    }
    if (isNodeOfflineMode) {
      connectFirestoreEmulator(db, OFFLINE_EMULATOR_HOST, OFFLINE_EMULATOR_PORT);
    }

    // Cloud Storage and Cloud Functions load lazily on first use via
    // getFirebaseStorage() and getFirebaseFunctions() to keep the cold-start bundle small.
    isStorageAvailable = Boolean(firebaseConfig.storageBucket);

    googleProvider = new GoogleAuthProvider();
    googleProvider.setCustomParameters({ prompt: 'select_account' });
    isFirebaseAvailable = true;

    if (isNodeOfflineMode) {
      if (isTestBrowser) {
        console.log('Firebase offline in a local or automated browser: nothing is saved to the live project. Set VITE_USE_PRODUCTION_FIREBASE=1 to opt in.');
        return;
      }
      console.log(`Firebase offline under Node (tests): wired to unreachable local emulators at ${OFFLINE_EMULATOR_HOST}:${OFFLINE_EMULATOR_PORT}, never the live project. Set LITTLE_HEROES_LIVE_FIREBASE=1 to opt in.`);
      return;
    }
    console.log(`🔥 Firebase initialized successfully for project: ${firebaseConfig.projectId} (DB: ${firestoreDatabaseId}, Storage: ${firebaseConfig.storageBucket})`);
  } catch (e) {
    if (isNodeOfflineMode) {
      // Never leave a half-wired SDK (e.g. a db not yet pointed at the emulator) under Node.
      app = null;
      auth = null;
      db = null;
      googleProvider = null;
      isFirebaseAvailable = false;
      isStorageAvailable = false;
    }
    console.warn("Firebase initialized with local fallback:", e.message);
  }
}

export {
  app,
  auth,
  db,
  functions,
  storage,
  googleProvider,
  isFirebaseAvailable,
  isStorageAvailable,
  isNodeOfflineMode,
  firestoreDatabaseId,
  firebaseConfig,
  ensureAuthReady,
  getFirebaseStorage,
  getFirebaseFunctions
};



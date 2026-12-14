import { initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider, setPersistence, browserLocalPersistence, signInAnonymously } from "firebase/auth";
import { getFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from "firebase/firestore";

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
      .then(({ getStorage }) => {
        storage = getStorage(app);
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

/**
 * Lazily loads firebase/functions and returns the Functions instance on first use.
 */
async function getFirebaseFunctions(region = defaultFunctionsRegion) {
  if (functions && region === defaultFunctionsRegion) return functions;
  if (!isFirebaseAvailable || !app) return null;
  if (region !== defaultFunctionsRegion) {
    try {
      const { getFunctions } = await import("firebase/functions");
      return getFunctions(app, region);
    } catch (fnErr) {
      console.warn("Firebase Functions initialization notice:", fnErr.message);
      return null;
    }
  }
  if (!functionsPromise) {
    functionsPromise = import("firebase/functions")
      .then(({ getFunctions }) => {
        functions = getFunctions(app, defaultFunctionsRegion);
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

try {
  app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  
  // Ensure Firebase Auth session survives tab closing and reloads
  setPersistence(auth, browserLocalPersistence).catch((err) => {
    console.warn("Auth persistence notice:", err.message);
  });

  // Connect to the specific Cloud Firestore database instance with multi-tab IndexedDB persistence.
  // Falls back to memory-only getFirestore when IndexedDB is unavailable (private mode / Node tests).
  const canUseIndexedDbCache =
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

  // Cloud Storage and Cloud Functions load lazily on first use via
  // getFirebaseStorage() and getFirebaseFunctions() to keep the cold-start bundle small.
  isStorageAvailable = Boolean(firebaseConfig.storageBucket);

  googleProvider = new GoogleAuthProvider();
  googleProvider.setCustomParameters({ prompt: 'select_account' });
  isFirebaseAvailable = true;

  console.log(`🔥 Firebase initialized successfully for project: ${firebaseConfig.projectId} (DB: ${firestoreDatabaseId}, Storage: ${firebaseConfig.storageBucket})`);
} catch (e) {
  console.warn("Firebase initialized with local fallback:", e.message);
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
  firestoreDatabaseId,
  firebaseConfig,
  ensureAuthReady,
  getFirebaseStorage,
  getFirebaseFunctions
};



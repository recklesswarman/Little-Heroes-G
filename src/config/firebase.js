import { initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider, setPersistence, browserLocalPersistence, signInAnonymously } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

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

let app = null;
let auth = null;
let db = null;
let functions = null;
let storage = null;
let googleProvider = null;
let isFirebaseAvailable = false;
let isStorageAvailable = false;

let authReadyPromise = null;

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

  // Connect to the specific Cloud Firestore database instance
  if (firestoreDatabaseId) {
    db = getFirestore(app, firestoreDatabaseId);
  } else {
    db = getFirestore(app);
  }

  googleProvider = new GoogleAuthProvider();
  googleProvider.setCustomParameters({ prompt: 'select_account' });
  isFirebaseAvailable = true;

  // Automatically establish an anonymous auth session on startup if unauthenticated
  ensureAuthReady().catch((err) => {
    console.warn("Auto anonymous auth startup notice:", err.message);
  });

  console.log(`🔥 Firebase initialized successfully for project: ${firebaseConfig.projectId} (DB: ${firestoreDatabaseId}, Storage: ${firebaseConfig.storageBucket})`);
} catch (e) {
  console.warn("Firebase initialized with local fallback:", e.message);
}

let functionsPromise = null;
let storagePromise = null;

/**
 * Lazily loads and initializes Firebase Functions on first cloud function call.
 */
async function getFunctionsAsync() {
  if (functions) return functions;
  if (!isFirebaseAvailable || !app) return null;
  if (!functionsPromise) {
    functionsPromise = (async () => {
      try {
        const { getFunctions } = await import("firebase/functions");
        const functionsRegion = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_FUNCTIONS_REGION) || "us-central1";
        functions = getFunctions(app, functionsRegion);
        return functions;
      } catch (fnErr) {
        console.warn("Firebase Functions initialization notice:", fnErr.message);
        functionsPromise = null;
        return null;
      }
    })();
  }
  return functionsPromise;
}

/**
 * Lazily loads and initializes Firebase Storage on first media upload or storage call.
 */
async function getStorageAsync() {
  if (storage) return storage;
  if (!isFirebaseAvailable || !app) return null;
  if (!storagePromise) {
    storagePromise = (async () => {
      try {
        const { getStorage } = await import("firebase/storage");
        storage = getStorage(app);
        // Keep Node test runs fast when storage falls back offline
        if (typeof process !== 'undefined' && process.versions?.node) {
          storage.maxUploadRetryTime = 1000;
          storage.maxOperationRetryTime = 1000;
        }
        isStorageAvailable = true;
        return storage;
      } catch (storageErr) {
        console.warn("Firebase Storage initialization notice:", storageErr.message);
        storagePromise = null;
        return null;
      }
    })();
  }
  return storagePromise;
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
  getFunctionsAsync,
  getStorageAsync
};



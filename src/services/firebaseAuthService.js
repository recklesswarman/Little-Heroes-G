import { 
  signInWithPopup, 
  signInWithRedirect,
  getRedirectResult,
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword, 
  sendEmailVerification,
  sendPasswordResetEmail,
  signInAnonymously, 
  signOut, 
  onAuthStateChanged 
} from "firebase/auth";
import { auth, googleProvider, isFirebaseAvailable } from "../config/firebase.js";
import { store, STORAGE_KEY, KID_AVATARS } from "../state/store.js";
import { Sound } from "../audio/sfx.js";
import { persistentLink, isPermissionDeniedError } from "./persistentLinkService.js";
import { firestoreSync } from "./firestoreSyncService.js";
import { ledgerClient } from "./ledgerClient.js";
import { resolveHouseholdReadiness, isActiveOnboardingStep, isActiveUnlinkedOnboardingStep, usableHouseholdCode } from "../utils/householdHeuristics.js";
import { trackEvent } from "./analyticsService.js";
import {
  OAUTH_REDIRECT_PENDING_KEY,
  isOAuthRedirectPending,
  setOAuthRedirectPending,
  clearOAuthRedirectPending
} from "../utils/oauthRedirectPending.js";
import { reportError, ignoreExpectedError } from "./telemetryService.js";

export { OAUTH_REDIRECT_PENDING_KEY, isOAuthRedirectPending };

// A household code read back from user_households is used in Firestore paths and shown in
// the UI: accept only the shape firestore.rules allows (isValidHouseholdCode), else ignore it.
// A cloud link to a retired shared code (one many unrelated families were put
// in) is treated like no link at all.
function normalizeLinkedHouseholdCode(code) {
  return usableHouseholdCode(code);
}

const POPUP_FALLBACK_CODES = new Set([
  'auth/popup-blocked',
  'auth/cancelled-popup-request',
  'auth/operation-not-supported-in-this-environment',
  'auth/web-storage-unsupported'
]);

/**
 * Detect whether the app is running as an installed standalone PWA
 * where OAuth popups are blocked or broken on mobile browsers.
 */
export function isStandalonePWA() {
  if (typeof window === 'undefined') return false;
  const matchesDisplayMode =
    typeof window.matchMedia === 'function' &&
    Boolean(window.matchMedia('(display-mode: standalone)')?.matches);
  const iosStandalone = typeof navigator !== 'undefined' && navigator.standalone === true;
  return matchesDisplayMode || iosStandalone;
}

/**
 * Map Firebase Auth errors to plain, parent-friendly guidance.
 * Never exposes raw Firebase stacks or internal auth/* error codes.
 */
export function mapAuthError(error, context = 'auth') {
  const code = String(error?.code || '').toLowerCase();

  switch (code) {
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/missing-email':
      return 'Please enter your email address first.';
    case 'auth/missing-password':
      return 'Please enter your password.';
    case 'auth/user-disabled':
      return 'This parent account has been disabled. Please use another email or enter your Family Sync Code.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
      return context === 'password-reset'
        ? 'If an account exists for that email, a reset link is on its way.'
        : 'That email or password did not match. Please try again or use Forgot password.';
    case 'auth/email-already-in-use':
      return 'An account with that email already exists. Try signing in or resetting your password.';
    case 'auth/weak-password':
      return 'Please choose a password with at least 8 characters.';
    case 'auth/too-many-requests':
      return context === 'email-verification'
        ? 'Too many verification email requests right now. Please wait a minute before requesting another link.'
        : 'Too many sign-in attempts right now. Please wait a minute and try again.';
    case 'auth/network-request-failed':
      return 'Unable to reach the sign-in service. Check your internet connection and try again.';
    case 'auth/unauthorized-domain':
      return 'Google sign-in is not available on this web address. Please sign in with Email or use your Family Sync Code.';
    case 'auth/popup-blocked':
    case 'auth/cancelled-popup-request':
    case 'auth/operation-not-supported-in-this-environment':
    case 'auth/web-storage-unsupported':
      return 'Google sign-in could not open in this window. Please sign in with Email or enter your Family Sync Code.';
    case 'auth/account-exists-with-different-credential':
      return 'An account with this email already exists using a different sign-in method. Try signing in with Email.';
    case 'auth/redirect-cancelled-by-user':
    case 'auth/popup-closed-by-user':
      return 'Sign-in was cancelled before finishing. You can try again, use Email sign-in, or enter a Family Sync Code.';
    default:
      if (context === 'email-verification') {
        return 'We could not send a verification email right now. Please wait a moment and try again.';
      }
      if (context === 'password-reset') {
        return 'We could not send a password reset email right now. Please check your email address and try again.';
      }
      if (context === 'email-signup') {
        return 'We could not create your account right now. Please check your email and password and try again.';
      }
      if (context === 'email-signin') {
        return 'We could not sign you in right now. Please check your email and password and try again.';
      }
      return 'We could not complete Google sign-in right now. Try signing in with Email or use your Family Sync Code.';
  }
}

function createFriendlyAuthError(error, context) {
  const friendlyMessage = mapAuthError(error, context);
  const wrapped = new Error(friendlyMessage);
  if (error?.code) {
    wrapped.code = error.code;
  }
  return wrapped;
}

class FirebaseAuthService {
  constructor() {
    this.currentUser = null;
    this._lastVerificationResendAt = 0;
    this.authApi = {
      signInWithPopup,
      signInWithRedirect,
      getRedirectResult,
      signInWithEmailAndPassword,
      createUserWithEmailAndPassword,
      sendEmailVerification,
      sendPasswordResetEmail,
      signInAnonymously,
      signOut,
      onAuthStateChanged
    };
    this._initialized = false;
    this._simulatedLocalAuthActive = false;
  }

  isRedirectSignInPending() {
    return isOAuthRedirectPending();
  }

  isStandalonePWA() {
    return isStandalonePWA();
  }

  init() {
    if (this._initialized) return;
    this._initialized = true;

    store.getState().isAuthReady = true;
    if (!isFirebaseAvailable || !auth) {
      clearOAuthRedirectPending();
      return;
    }

    // 1. Handle returning from redirect sign-in (mobile / installed PWA / popup-blocked fallback)
    this.processRedirectResult();

    // 2. Listen to real-time auth state changes
    this.authApi.onAuthStateChanged(auth, (user) => {
      this.handleAuthUser(user);
    });
  }

  async processRedirectResult() {
    if (!isFirebaseAvailable || !auth) {
      clearOAuthRedirectPending();
      return null;
    }
    const wasRedirectPending = isOAuthRedirectPending();

    try {
      const result = await this.authApi.getRedirectResult(auth);
      clearOAuthRedirectPending();
      if (result && result.user) {
        console.log("✅ Google redirect sign-in completed for:", result.user.email);
        trackEvent('auth_google_redirect_completed', {
          step: 'auth',
          method: 'google_redirect',
          outcome: 'success'
        });
        store.clearAuthError();
        Sound.fanfare();
        await this._handleNewSignIn(result.user);
        return result.user;
      }
      if (wasRedirectPending) {
        if (!auth.currentUser || auth.currentUser.isAnonymous) {
          store.setAuthError("Google sign-in didn't finish. Try again, or open this page in Chrome.");
        }
        store.notify();
      }
      return null;
    } catch (err) {
      clearOAuthRedirectPending();
      if (err?.code === 'auth/operation-not-supported-in-this-environment' && !wasRedirectPending) {
        return null;
      }
      console.warn("Redirect sign-in error:", err?.code || err?.message);
      trackEvent('auth_google_redirect_error', {
        step: 'auth',
        method: 'google_redirect',
        outcome: 'error',
        error_code: err?.code || 'redirect_failed'
      });
      const friendlyMessage = mapAuthError(err, 'google-redirect');
      store.setAuthError(friendlyMessage);
      if (wasRedirectPending) {
        store.notify();
      }
      return null;
    }
  }

  /**
   * A parent signed in on a device that was signed out of the family. Only the server can let it
   * back in: it checks that they are a listed parent and signed in after the device was signed out.
   * Returns '' when the device is back, or else what to tell the parent.
   */
  async _askToReturn(user, deviceId) {
    try {
      const links = await Promise.all([
        persistentLink.lookupHouseholdForUser(user.uid),
        user.email ? persistentLink.lookupHouseholdForUser(user.email) : null
      ]);
      const code = links.map((link) => normalizeLinkedHouseholdCode(link?.householdCode)).find(Boolean);
      if (!code) return `We found no family for ${user.email || 'this account'}. Sign in with the account you use in the app.`;
      const res = await ledgerClient.joinHouseholdWithInvite(code, '', deviceId || '', firestoreSync.getDeviceName(), 15000);
      if (res?.joined === true) return '';
    } catch (err) {
      ignoreExpectedError('auth_revoked_device_return', err);
      if (err?.details?.reason === 'device_revoked') {
        return `${user.email || 'This account'} can't bring this device back. Sign in with a parent's account of this family.`;
      }
    }
    return "You're signed in, but this device couldn't rejoin your family. Check the internet and try again.";
  }

  /** Someone signed in just now. If this device stays signed out of the family, the page says why. */
  async _handleNewSignIn(user) {
    this._returnProblem = '';
    await this.handleAuthUser(user);
    if (this._returnProblem && store.getState().isDeviceRevoked) store.setAuthError(this._returnProblem);
  }

  /**
   * Handle authenticated user and establish persistent cross-device linking
   */
  async handleAuthUser(user) {
    // Each call (and every sign-out) starts a new generation; a call whose awaits finish after a
    // newer sign-in or a sign-out must not write the old account's household back into the device.
    this._authGeneration = (this._authGeneration || 0) + 1;
    const authGeneration = this._authGeneration;
    const isStale = () => authGeneration !== this._authGeneration;
    this.currentUser = user;
    const state = store.getState();
    const wasAuthReady = state.isAuthReady;
    state.isAuthReady = true;

    // REVOCATION BARRIER & READINESS CLASSIFICATION:
    // Use the shared pure resolver so revocation, existing households, active parent onboarding,
    // and unauthenticated visitors follow one consistent contract across store, auth, and main.
    const myDeviceId = firestoreSync.getDeviceId ? firestoreSync.getDeviceId() : (typeof localStorage !== 'undefined' ? localStorage.getItem('stitch_device_id') : null);
    const linkedCode = persistentLink.isLinked() ? usableHouseholdCode(persistentLink.getSession()?.householdCode) : '';
    const isSignedInParent = Boolean(user && !user.isAnonymous);
    const readReadiness = () => resolveHouseholdReadiness(state, {
      deviceId: myDeviceId,
      persistentCode: linkedCode,
      hasConfirmedAuthSession: isSignedInParent,
      preserveUnlinkedOnboarding: true
    });
    let readiness = readReadiness();

    if (readiness.status === 'revoked' && isSignedInParent) {
      const problem = await this._askToReturn(user, myDeviceId);
      if (isStale()) return;
      this._returnProblem = problem;
      if (!problem) {
        store.clearDeviceRevoked(myDeviceId);
        readiness = readReadiness();
      }
    }

    if (readiness.status === 'revoked') {
      console.warn("Firebase Auth: Device is revoked by household parent. Keeping locked to Auth Wall.");
      trackEvent('auth_device_revoked_blocked', {
        step: 'auth',
        outcome: 'blocked',
        is_revoked: true
      });
      state.isAuthenticated = false;
      state.isHouseholdConfigured = false;
      state.pendingHouseholdHandoff = false;
      state.householdSetupStep = 'auth';
      state.isDeviceRevoked = true;
      if (state.household) {
        state.household.syncCode = '';
        if (readiness.shouldClearParentUser && state.household.parentUser) {
          delete state.household.parentUser;
        }
      }
      store.saveState(false);
      return;
    }
    if (isSignedInParent) {
      this._simulatedLocalAuthActive = false;
      console.log("Firebase Auth: parent account signed in");
      store.clearAuthError();

      const localCode = readiness.syncCode;
      const isExistingLocalHousehold = readiness.status === 'existing_household';

      const prevParentUser = state.household?.parentUser || null;
      const sameParent = Boolean(prevParentUser && !prevParentUser.isAnonymous && prevParentUser.uid === user.uid);
      const nextDisplayName = user.displayName || (user.email ? user.email.split('@')[0] : "Parent Admin");
      const nextPhotoURL = user.photoURL || null;
      const nextEmailVerified = Boolean(user.emailVerified);
      const parentUserChanged =
        !prevParentUser ||
        prevParentUser.uid !== user.uid ||
        prevParentUser.email !== user.email ||
        prevParentUser.displayName !== nextDisplayName ||
        (prevParentUser.photoURL || null) !== nextPhotoURL ||
        prevParentUser.isAnonymous !== false ||
        Boolean(prevParentUser.emailVerified) !== nextEmailVerified;

      state.household.parentUser = {
        uid: user.uid,
        email: user.email,
        displayName: nextDisplayName,
        photoURL: nextPhotoURL,
        isAnonymous: false,
        emailVerified: nextEmailVerified
      };
      state.household.lastSync = "Cloud Connected";

      const wasReady =
        state.household.syncCode === localCode &&
        state.isAuthenticated === true &&
        state.isHouseholdConfigured === true &&
        state.householdSetupStep === 'ready';
      let skipRedundantBootSave = false;

      // 1. CROSS-DEVICE DISCOVERY:
      // Always ask the cloud which household this account belongs to (UID and email lookups
      // run in parallel; the UID match wins), so a household switch made on another device is
      // followed after a reload. The persistent-link throttle only skips the link *write*.
      try {
        const [uidLink, emailLink] = await Promise.all([
          persistentLink.lookupHouseholdForUser(user.uid),
          user.email ? persistentLink.lookupHouseholdForUser(user.email) : Promise.resolve(null)
        ]);
        if (isStale()) return;
        const existingLink = [uidLink, emailLink].find((link) => normalizeLinkedHouseholdCode(link?.householdCode));
        if (existingLink) {
          const targetCode = normalizeLinkedHouseholdCode(existingLink.householdCode);
          const alreadySynced = firestoreSync.currentCode === targetCode && Boolean(firestoreSync.unsubscribe);
          let joinSucceeded = true;
          let joinResult = null;
          if (!alreadySynced) {
            console.log('🏠 Multi-Device Sync: this account belongs to a household. Joining & hydrating all data...');
            const deviceLabel = firestoreSync.getDeviceName ? firestoreSync.getDeviceName() : 'Hero Device';
            const hasConfirmed = Boolean(
              user.uid &&
              (typeof firestoreSync.hasConfirmedMembership === 'function'
                ? firestoreSync.hasConfirmedMembership(targetCode, user.uid)
                : firestoreSync._hasConfirmedMembership?.(targetCode, user.uid))
            );
            const markConfirmed = () => {
              if (!user.uid) return;
              if (typeof firestoreSync.markConfirmedMembership === 'function') {
                firestoreSync.markConfirmedMembership(targetCode, user.uid);
              } else {
                firestoreSync._markConfirmedMembership?.(targetCode, user.uid);
              }
            };
            const clearConfirmed = () => {
              if (!user.uid) return;
              if (typeof firestoreSync.clearConfirmedMembership === 'function') {
                firestoreSync.clearConfirmedMembership(targetCode, user.uid);
              } else {
                firestoreSync._clearConfirmedMembership?.(targetCode, user.uid);
              }
            };
            let signedOutOfFamily = false;
            const runLedgerJoin = async () => {
              const res = await ledgerClient.joinHouseholdOnStart(targetCode, myDeviceId || '', deviceLabel);
              if (res?.revoked && !isStale()) {
                // Back to the sign-in page, which says what happened and how to return.
                signedOutOfFamily = true;
                store.handleDeviceRevoked();
              }
              return res;
            };

            if (hasConfirmed) {
              // Returning confirmed member fast path: refresh membership in the background
              // and attach the live onSnapshot subscription immediately.
              const bgLedgerJoinPromise = runLedgerJoin()
                .then((res) => {
                  if (res && res.joined) {
                    markConfirmed();
                  }
                  return res;
                })
                .catch((err) => {
                  ignoreExpectedError('auth_background_ledger_join', err);
                  return null;
                });
              joinResult = await firestoreSync.joinHousehold(targetCode, { skipLedgerJoin: true });
              if (signedOutOfFamily) {
                // This join cleared the mark again and started listening.
                store.handleDeviceRevoked();
                return;
              }
              if (isStale()) return;

              const firstFailCode = String(joinResult?.code || '').toLowerCase();
              if (
                joinResult?.success === false &&
                (firstFailCode === 'permission-denied' || firstFailCode === 'permission_denied')
              ) {
                // Stale local membership flag: clear it, await joinHouseholdOnStart once, and retry snapshot.
                clearConfirmed();
                let ledgerRes = await bgLedgerJoinPromise;
                if (isStale()) return;
                if (!ledgerRes || !ledgerRes.joined) {
                  ledgerRes = await runLedgerJoin();
                  if (isStale()) return;
                }
                if (signedOutOfFamily) return;
                joinResult = await firestoreSync.joinHousehold(targetCode, { skipLedgerJoin: true });
                if (isStale()) return;
                if (joinResult?.success !== false && ledgerRes?.joined) {
                  markConfirmed();
                } else {
                  clearConfirmed();
                }
              }
            } else {
              // Unconfirmed device: await joinHouseholdOnStart before reading households/{code}
              // so Firestore members/{uid} rules pass on the first snapshot.
              const ledgerRes = await runLedgerJoin();
              if (isStale()) return;
              if (signedOutOfFamily) return;
              joinResult = await firestoreSync.joinHousehold(targetCode, { skipLedgerJoin: true });
              if (isStale()) return;
              if (joinResult?.success !== false && ledgerRes?.joined) {
                markConfirmed();
              }
            }
            joinSucceeded = joinResult?.success !== false;
          } else {
            console.log('🏠 Multi-Device Sync: already synced to this household; skipping redundant join.');
          }

          // A device that was already paired and ready on this same household keeps working on a
          // transient join failure (slow network/timeout at boot): the live sync retries later, as it
          // did before join recovery existed. Only a device that is not yet on this household is
          // routed to the Join recovery screen.
          const alreadyReadyOnTarget = wasReady && targetCode === localCode;
          if (!joinSucceeded && alreadyReadyOnTarget) {
            console.warn('🏠 Multi-Device Sync: background re-join did not succeed; keeping this paired device ready:', String(joinResult?.code || 'unknown').toLowerCase());
          }

          if (!joinSucceeded && !alreadyReadyOnTarget) {
            const failCode = String(joinResult?.code || '').toLowerCase();
            let recoveryError = joinResult?.error || 'We found your invited household, but could not finish syncing. Tap Retry to connect.';
            if (failCode === 'timeout' || failCode === 'deadline-exceeded') {
              recoveryError = 'We found your invited household, but the connection timed out before syncing. Tap Retry to connect.';
            } else if (failCode === 'permission-denied') {
              recoveryError = 'We found your invited household, but access was denied before syncing. Tap Retry or ask your co-parent to verify your invite.';
            }
            console.warn('🏠 Multi-Device Sync: auto-join did not succeed; routing to Join recovery screen:', failCode || 'unknown');
            state.isAuthenticated = true;
            state.isHouseholdConfigured = false;
            state.householdSetupStep = 'join';
            store.setPendingJoinRecovery({ code: targetCode, error: recoveryError });
            store.saveState(false);
            store.notify();
            return;
          }

          store.clearPendingJoinRecovery();
          state.household.syncCode = targetCode;
          state.isAuthenticated = true;
          state.isHouseholdConfigured = true;
          state.householdSetupStep = state.pendingHouseholdHandoff === true ? 'handoff' : 'ready';

          // Slide window (throttled inside establishPersistentLink when already active)
          const linkParams = {
            userId: user.uid,
            email: user.email,
            displayName: state.household.parentUser.displayName,
            householdCode: targetCode
          };
          const isTargetCurrent = Boolean(
            persistentLink.isSessionCurrent &&
            await persistentLink.isSessionCurrent(linkParams)
          );
          if (isStale()) return;
          if (!isTargetCurrent) {
            await persistentLink.establishPersistentLink({ ...linkParams, background: true });
            if (isStale()) return;
          }
          skipRedundantBootSave =
            alreadySynced &&
            targetCode === localCode &&
            wasReady &&
            !parentUserChanged;
          trackEvent('auth_outcome', {
            step: 'ready',
            method: 'google',
            outcome: 'existing_cloud_household',
            is_revoked: false
          });
        } else if (localCode && isExistingLocalHousehold) {
          const targetCode = localCode;
          state.household.syncCode = targetCode;
          state.isAuthenticated = true;
          state.isHouseholdConfigured = true;
          state.householdSetupStep = state.pendingHouseholdHandoff === true ? 'handoff' : 'ready';

          await persistentLink.establishPersistentLink({
            userId: user.uid,
            email: user.email,
            displayName: state.household.parentUser.displayName,
            householdCode: targetCode,
            background: true
          }).catch((linkErr) => {
            reportError(linkErr, { service: 'firebaseAuthService', op: 'establishPersistentLink.signedIn' });
            if (isPermissionDeniedError(linkErr)) {
              console.error("Failed to link parent account to household (permission-denied):", linkErr.message);
              store.setAuthError('Signed in, but cloud household linking was rejected by security rules. Please try again.');
            }
          });
          if (isStale()) return;

          firestoreSync.startSync(targetCode);
          firestoreSync.pushStateToCloud(true);
          trackEvent('auth_outcome', {
            step: 'ready',
            method: 'google',
            outcome: 'existing_local_household',
            is_revoked: false
          });
        } else if (isExistingLocalHousehold) {
          // Existing local-only family (heroes/progress or saved parent records) without a
          // household code of its own: keep playing local-only (no link, no join, no cloud writes)
          // until the parent creates a household or joins one by code from Household Link.
          state.household.syncCode = '';
          state.isAuthenticated = true;
          state.isHouseholdConfigured = true;
          state.householdSetupStep = state.pendingHouseholdHandoff === true ? 'handoff' : 'ready';
          state.household.lastSync = "This device only";
          trackEvent('auth_outcome', {
            step: 'ready',
            method: 'google',
            outcome: 'existing_local_household',
            is_revoked: false
          });
        } else {
          // Brand-new parent user: preserve active onboarding step (e.g. 'create' across reload)
          // for the same signed-in parent, otherwise route to the 2-Card Choice Screen!
          const nextOnboardingStep = (sameParent && isActiveOnboardingStep(state.householdSetupStep))
            ? state.householdSetupStep
            : 'choice';
          state.household.syncCode = '';
          state.isAuthenticated = true;
          state.isHouseholdConfigured = false;
          state.householdSetupStep = nextOnboardingStep;
          trackEvent('auth_outcome', {
            step: nextOnboardingStep,
            method: 'google',
            outcome: 'new_user_choice',
            is_revoked: false
          });
        }
      } catch (e) {
        if (isPermissionDeniedError(e)) {
          console.error("Error establishing persistent link on auth (permission-denied):", e.message);
          store.setAuthError('Signed in, but cloud household linking could not be saved. Please try again.');
        } else {
          console.warn("Error establishing persistent link on auth:", e.message);
        }
        trackEvent('auth_outcome', {
          step: state.householdSetupStep || 'auth',
          method: 'google',
          outcome: 'link_error',
          error_code: e?.code || 'persistent_link_error'
        });
      }

      if (!skipRedundantBootSave) {
        store.saveState(false);
      }
    } else {
      // Ignore a late signed-out callback from deferred cloud bootstrap while a
      // simulated local parent session is active or still onboarding.
      if (
        state.household?.parentUser?.uid?.startsWith?.('simulated_parent_') &&
        (this._simulatedLocalAuthActive || (!user && !state.isHouseholdConfigured))
      ) {
        if (!wasAuthReady) {
          store.notify(['sync', 'header']);
        }
        return;
      }

      if (user?.isAnonymous) {
        console.log("Firebase Auth: Anonymous session active (treating as unlinked device session, not a parent account)");
      } else {
        console.log("Firebase Auth: No active session (offline or child/household device)");
      }

      if (readiness.shouldClearParentUser && state.household?.parentUser?.isAnonymous) {
        delete state.household.parentUser;
      }
      const activeHouseholdCode = readiness.syncCode;

      if (readiness.status === 'existing_household' && !activeHouseholdCode) {
        // Local heroes/progress or configured local parents but no household code of its own:
        // stay local-only. No persistent link, no join, no cloud sync.
        console.log('🛡️ Device kept local-only (no household code yet)');
        state.household.syncCode = '';
        state.isAuthenticated = readiness.isAuthenticated;
        state.isHouseholdConfigured = readiness.isHouseholdConfigured;
        state.pendingHouseholdHandoff = readiness.pendingHouseholdHandoff;
        state.householdSetupStep = readiness.householdSetupStep;
        state.household.lastSync = "This device only";
        store.notify(['sync', 'header']);
      } else if (readiness.status === 'existing_household') {
        const resolvedCode = activeHouseholdCode;
        console.log('🛡️ Active household device retained');
        state.household.syncCode = resolvedCode;
        state.isAuthenticated = readiness.isAuthenticated;
        state.isHouseholdConfigured = readiness.isHouseholdConfigured;
        state.pendingHouseholdHandoff = readiness.pendingHouseholdHandoff;
        state.householdSetupStep = readiness.householdSetupStep;
        if (!state.household.lastSync || state.household.lastSync === "Not connected") {
          state.household.lastSync = persistentLink.isLinked() ? "Auto-Synced" : "Household Active";
        }
        if (!persistentLink.isLinked()) {
          persistentLink.establishPersistentLink({
            householdCode: resolvedCode,
            displayName: state.household?.name || 'Household Device'
          }).catch((err) => reportError(err, { service: 'firebaseAuthService', op: 'establishPersistentLink.retained' }));
        }
        firestoreSync.startSync(resolvedCode);
        store.notify(['sync', 'header']);
      } else {
        const hadParentUser = Boolean(state.household?.parentUser);
        if (readiness.shouldClearParentUser && hadParentUser) {
          delete state.household.parentUser;
        }
        const preserveStep = isActiveUnlinkedOnboardingStep(readiness.householdSetupStep);
        const stepChanged = state.householdSetupStep !== readiness.householdSetupStep;
        const stateChanged =
          !wasAuthReady ||
          hadParentUser ||
          Boolean(state.household.syncCode) ||
          state.isAuthenticated !== false ||
          state.isHouseholdConfigured !== false ||
          stepChanged ||
          state.household.lastSync !== "Not connected";

        state.isAuthenticated = readiness.isAuthenticated;
        state.isHouseholdConfigured = readiness.isHouseholdConfigured;
        state.pendingHouseholdHandoff = readiness.pendingHouseholdHandoff;
        state.householdSetupStep = readiness.householdSetupStep;
        state.household.syncCode = '';
        state.household.lastSync = "Not connected";

        if (hadParentUser || stepChanged) {
          store.saveState(false);
        } else if (!preserveStep || stateChanged) {
          store.notify(['sync', 'header']);
        }
      }
    }
  }

  /**
   * Google Sign-In with standalone PWA redirect routing and expanded popup-to-redirect fallback.
   * All errors are mapped to plain parent guidance, propagated to store.state.authError, and rethrown.
   */
  async signInWithGoogle() {
    store.clearAuthError();

    if (!isFirebaseAvailable || !auth) {
      this.simulateLocalParentAuth("Parent Explorer");
      trackEvent('auth_google_signin_outcome', {
        step: store.getState().householdSetupStep || 'choice',
        method: 'local_simulated',
        outcome: 'success'
      });
      return;
    }

    // Standalone PWA mode (iOS/Android home screen): route directly to redirect instead of popup
    if (this.isStandalonePWA()) {
      try {
        setOAuthRedirectPending();
        await this.authApi.signInWithRedirect(auth, googleProvider);
        return null;
      } catch (redirErr) {
        clearOAuthRedirectPending();
        console.warn("Standalone PWA redirect sign-in error:", redirErr?.code || redirErr?.message);
        const friendlyErr = createFriendlyAuthError(redirErr, 'google-redirect');
        store.setAuthError(friendlyErr.message);
        throw friendlyErr;
      }
    }

    try {
      const result = await this.authApi.signInWithPopup(auth, googleProvider);
      Sound.fanfare();
      await this._handleNewSignIn(result.user);
      trackEvent('auth_google_signin_outcome', {
        step: store.getState().householdSetupStep || 'choice',
        method: 'google_popup',
        outcome: 'success'
      });
      return result.user;
    } catch (error) {
      console.warn("Google sign-in popup notice:", error?.code, error?.message);

      if (error?.code === 'auth/popup-closed-by-user') {
        console.log("Sign-in popup closed by user.");
        trackEvent('auth_google_popup_closed', {
          step: 'auth',
          method: 'google_popup',
          outcome: 'cancelled',
          error_code: error.code
        });
        return null;
      }

      // Popup blocked or unsupported in this browser/webview: switch to redirect
      if (POPUP_FALLBACK_CODES.has(error?.code)) {
        console.log("Popup unsupported/blocked, switching to signInWithRedirect...");
        trackEvent('auth_google_popup_fallback', {
          step: 'auth',
          method: 'google_redirect',
          outcome: 'fallback',
          error_code: error.code
        });
        try {
          setOAuthRedirectPending();
          await this.authApi.signInWithRedirect(auth, googleProvider);
          return null;
        } catch (redirErr) {
          clearOAuthRedirectPending();
          console.warn("Redirect sign-in error:", redirErr?.code || redirErr?.message);
          trackEvent('auth_google_signin_outcome', {
            step: 'auth',
            method: 'google_redirect',
            outcome: 'error',
            error_code: redirErr?.code || 'redirect_failed'
          });
          const friendlyErr = createFriendlyAuthError(redirErr, 'google-redirect');
          store.setAuthError(friendlyErr.message);
          throw friendlyErr;
        }
      }

      if (error?.code === 'auth/unauthorized-domain') {
        trackEvent('auth_google_unauthorized_domain', {
          step: 'auth',
          method: 'google_popup',
          outcome: 'error',
          error_code: error.code
        });
      } else {
        trackEvent('auth_google_signin_outcome', {
          step: 'auth',
          method: 'google_popup',
          outcome: 'error',
          error_code: error?.code || 'unknown_error'
        });
      }

      // Unauthorized domain or any other Firebase error: surface inline without prompt() or fabricated UIDs
      const friendlyErr = createFriendlyAuthError(error, 'google-signin');
      store.setAuthError(friendlyErr.message);
      throw friendlyErr;
    }
  }
  async signInWithEmail(email, password) {
    store.clearAuthError();
    const cleanEmail = String(email || '').trim();
    const rawPassword = String(password || '');

    if (!cleanEmail) {
      const err = createFriendlyAuthError({ code: 'auth/missing-email' }, 'email-signin');
      store.setAuthError(err.message);
      throw err;
    }
    if (!rawPassword) {
      const err = createFriendlyAuthError({ code: 'auth/missing-password' }, 'email-signin');
      store.setAuthError(err.message);
      throw err;
    }

    if (!isFirebaseAvailable || !auth) {
      this.simulateLocalParentAuth(cleanEmail);
      return store.getState().household.parentUser;
    }

    try {
      const result = await this.authApi.signInWithEmailAndPassword(auth, cleanEmail, rawPassword);
      Sound.fanfare();
      await this._handleNewSignIn(result.user);
      return result.user;
    } catch (error) {
      console.warn("Email sign in error:", error?.code || error?.message);
      const friendlyErr = createFriendlyAuthError(error, 'email-signin');
      store.setAuthError(friendlyErr.message);
      throw friendlyErr;
    }
  }

  async signUpWithEmail(email, password) {
    store.clearAuthError();
    const cleanEmail = String(email || '').trim();
    const rawPassword = String(password || '');

    if (!cleanEmail) {
      const err = createFriendlyAuthError({ code: 'auth/missing-email' }, 'email-signup');
      store.setAuthError(err.message);
      throw err;
    }
    if (rawPassword.length < 8) {
      const err = createFriendlyAuthError({ code: 'auth/weak-password' }, 'email-signup');
      store.setAuthError(err.message);
      throw err;
    }

    if (!isFirebaseAvailable || !auth) {
      this.simulateLocalParentAuth(cleanEmail);
      return store.getState().household.parentUser;
    }

    try {
      const result = await this.authApi.createUserWithEmailAndPassword(auth, cleanEmail, rawPassword);
      try {
        await this.authApi.sendEmailVerification(result.user);
      } catch (verifyErr) {
        console.warn("Verification email dispatch notice:", verifyErr?.code || verifyErr?.message);
      }
      Sound.fanfare();
      await this._handleNewSignIn(result.user);
      return result.user;
    } catch (error) {
      console.warn("Email sign up error:", error?.code || error?.message);
      const friendlyErr = createFriendlyAuthError(error, 'email-signup');
      store.setAuthError(friendlyErr.message);
      throw friendlyErr;
    }
  }

  async resendVerificationEmail({ minIntervalMs = 30000 } = {}) {
    store.clearAuthError();
    const state = store.getState();

    if (!isFirebaseAvailable || !auth) {
      return { sent: true, email: state.household?.parentUser?.email || '' };
    }

    const user = this.currentUser || auth.currentUser;
    if (!user || user.isAnonymous) {
      const err = new Error('Please sign in with your parent account first.');
      err.code = 'auth/no-current-user';
      throw err;
    }

    if (user.emailVerified) {
      if (state.household?.parentUser) {
        state.household.parentUser.emailVerified = true;
        store.notify();
      }
      return { sent: false, alreadyVerified: true, email: user.email || '' };
    }

    const now = Date.now();
    if (this._lastVerificationResendAt && (now - this._lastVerificationResendAt) < minIntervalMs) {
      const rateErr = createFriendlyAuthError({ code: 'auth/too-many-requests' }, 'email-verification');
      throw rateErr;
    }

    try {
      await this.authApi.sendEmailVerification(user);
      this._lastVerificationResendAt = now;
      return { sent: true, email: user.email || '' };
    } catch (error) {
      console.warn("Resend verification email error:", error?.code || error?.message);
      const friendlyErr = createFriendlyAuthError(error, 'email-verification');
      throw friendlyErr;
    }
  }

  async refreshEmailVerification() {
    const state = store.getState();

    if (!isFirebaseAvailable || !auth) {
      if (state.household?.parentUser) {
        state.household.parentUser.emailVerified = true;
        store.notify();
        return { verified: true, email: state.household.parentUser.email || '' };
      }
      return { verified: false, email: '' };
    }

    const user = this.currentUser || auth.currentUser;
    if (!user || user.isAnonymous) {
      return { verified: false, email: '' };
    }

    const authGeneration = this._authGeneration || 0;
    const isStale = () => authGeneration !== (this._authGeneration || 0);

    if (typeof user.reload === 'function') {
      await user.reload();
    }
    if (isStale()) {
      return { verified: false, email: '', stale: true };
    }
    const refreshedUser = (auth.currentUser && auth.currentUser.uid === user.uid) ? auth.currentUser : user;
    this.currentUser = refreshedUser;

    // Force an ID token refresh because Firestore security rules read request.auth.token.email_verified from the JWT.
    if (typeof refreshedUser.getIdToken === 'function') {
      await refreshedUser.getIdToken(true);
    }
    if (isStale()) {
      return { verified: false, email: '', stale: true };
    }

    const isVerified = Boolean(refreshedUser.emailVerified);
    if (state.household?.parentUser) {
      state.household.parentUser.emailVerified = isVerified;
    }

    if (isVerified) {
      const cleanEmail = String(refreshedUser.email || state.household?.parentUser?.email || '').trim();
      const householdCode = usableHouseholdCode(state.household?.syncCode);

      if (householdCode) {
        if (cleanEmail && state.household) {
          if (!Array.isArray(state.household.parentEmails)) {
            state.household.parentEmails = [];
          }
          const alreadyListed = state.household.parentEmails.some(
            (em) => String(em || '').trim().toLowerCase() === cleanEmail.toLowerCase()
          );
          if (!alreadyListed) {
            state.household.parentEmails.push(cleanEmail);
          }
        }

        try {
          await persistentLink.establishPersistentLink({
            userId: refreshedUser.uid,
            email: cleanEmail,
            displayName: state.household?.parentUser?.displayName || refreshedUser.displayName || 'Parent Admin',
            householdCode
          });
        } catch (linkErr) {
          console.warn("Could not refresh persistent link after email verification:", linkErr?.message || linkErr);
        }
        if (state.isHouseholdConfigured) {
          firestoreSync.pushStateToCloud(true);
        }
      } else {
        // No active household code yet: reuse handleAuthUser to run verified-email invite
        // discovery, auto-join, persistent linking, and Join recovery routing with generation guards.
        const genBeforeHandle = this._authGeneration || 0;
        await this.handleAuthUser(refreshedUser);
        if ((this._authGeneration || 0) !== genBeforeHandle + 1) {
          return { verified: false, email: '', stale: true };
        }
        const nextState = store.getState();
        const joinedCode = usableHouseholdCode(nextState.household?.syncCode);
        const householdJoined = Boolean(joinedCode && nextState.isHouseholdConfigured);
        const recoveryRequired = Boolean(!householdJoined && nextState.householdSetupStep === 'join');
        return {
          verified: true,
          email: refreshedUser.email || '',
          householdJoined,
          recoveryRequired,
          householdCode: joinedCode
        };
      }
    }

    store.saveState(false);
    return { verified: isVerified, email: refreshedUser.email || '' };
  }

  async sendPasswordReset(email) {
    store.clearAuthError();
    const cleanEmail = String(email || '').trim();

    if (!cleanEmail) {
      const err = createFriendlyAuthError({ code: 'auth/missing-email' }, 'password-reset');
      store.setAuthError(err.message);
      throw err;
    }

    if (!isFirebaseAvailable || !auth) {
      return { sent: true, email: cleanEmail };
    }

    try {
      await this.authApi.sendPasswordResetEmail(auth, cleanEmail);
      return { sent: true, email: cleanEmail };
    } catch (error) {
      console.warn("Password reset error:", error?.code || error?.message);
      // Never reveal whether an account exists: an unknown email looks exactly like success.
      if (error?.code === 'auth/user-not-found' || error?.code === 'auth/invalid-credential') {
        return { sent: true, email: cleanEmail };
      }
      const friendlyErr = createFriendlyAuthError(error, 'password-reset');
      store.setAuthError(friendlyErr.message);
      throw friendlyErr;
    }
  }

  async signInAsGuest() {
    if (!isFirebaseAvailable || !auth) return;
    try {
      const result = await this.authApi.signInAnonymously(auth);
      await this._handleNewSignIn(result.user);
      return result.user;
    } catch (error) {
      console.warn("Anonymous sign in error:", error.message);
    }
  }

  async signOut() {
    this._authGeneration = (this._authGeneration || 0) + 1;
    this._simulatedLocalAuthActive = false;
    this._lastVerificationResendAt = 0;
    this.currentUser = null;
    // The next person on this device must enter the parent PIN again.
    if (typeof store.lockParentSession === 'function') store.lockParentSession();
    // Explicit sign out cleans up the persistent link session
    persistentLink.clearSession();
    store.clearAuthError();

    const state = store.getState();
    if (state.household) {
      delete state.household.parentUser;
      state.household.syncCode = '';
      state.household.name = '';
      state.household.parents = [];
      state.household.parentUids = [];
      state.household.parentEmails = [];
      state.household.lastSync = 'Not connected';
    }

    state.isAuthenticated = false;
    state.isHouseholdConfigured = false;
    state.pendingHouseholdHandoff = false;
    state.householdSetupStep = 'auth';
    state.activeView = 'dashboard';

    firestoreSync.stopSync();

    if (isFirebaseAvailable && auth) {
      try {
        await this.authApi.signOut(auth);
      } catch (error) {
        console.error("Sign out error:", error);
      }
    }

    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(STORAGE_KEY);
      }
    } catch (err) { ignoreExpectedError('auth_signout_storage_clear', err); }

    Sound.click();
    store.notify();
  }

  simulateLocalParentAuth(name) {
    this._authGeneration = (this._authGeneration || 0) + 1;
    this._simulatedLocalAuthActive = true;
    const state = store.getState();
    state.household.parentUser = {
      uid: "simulated_parent_" + Date.now(),
      email: "parent@littleheroes.local",
      displayName: name,
      photoURL: KID_AVATARS[0].url,
      isAnonymous: false,
      emailVerified: true
    };
    state.household.lastSync = "Cloud Connected";
    state.isAuthenticated = true;
    if (!state.isHouseholdConfigured) {
      state.householdSetupStep = 'choice';
    } else {
      state.householdSetupStep = state.pendingHouseholdHandoff === true ? 'handoff' : 'ready';
    }
    Sound.fanfare();
    store.saveState(true);
    store.notify();
  }
}

export const firebaseAuth = new FirebaseAuthService();
store.setAuthService(firebaseAuth);
store.setPersistentLinkService(persistentLink);

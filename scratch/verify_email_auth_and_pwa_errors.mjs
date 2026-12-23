import assert from 'assert';

class LocalStorageMock {
  constructor() {
    this.store = {};
  }
  getItem(key) {
    return this.store[key] || null;
  }
  setItem(key, value) {
    this.store[key] = String(value);
  }
  removeItem(key) {
    delete this.store[key];
  }
  clear() {
    this.store = {};
  }
}

let standaloneMatches = false;
let promptCalled = false;
let alertCalled = false;

global.localStorage = new LocalStorageMock();
global.window = {
  location: { hostname: 'preview.example.com' },
  addEventListener: () => {},
  dispatchEvent: () => {},
  matchMedia: (query) => ({ matches: query === '(display-mode: standalone)' ? standaloneMatches : false }),
  speechSynthesis: { cancel: () => {}, speak: () => {}, getVoices: () => [] },
  prompt: () => {
    promptCalled = true;
    return 'fake@example.com';
  },
  alert: () => {
    alertCalled = true;
  }
};
global.prompt = global.window.prompt;
global.alert = global.window.alert;
Object.defineProperty(globalThis, 'navigator', {
  value: { standalone: false },
  writable: true,
  configurable: true
});
global.document = {
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: () => {},
  visibilityState: 'visible'
};

const { store } = await import('../src/state/store.js');
const { firebaseAuth, isStandalonePWA, mapAuthError } = await import('../src/services/firebaseAuthService.js');
const { persistentLink, isPermissionDeniedError } = await import('../src/services/persistentLinkService.js');
const { renderLandingAuthModal, setLandingAuthUiState, attachLandingAuthModalListeners } = await import('../src/components/LandingAuthModal.js');
const { renderHouseholdLinkModal, setHouseholdLinkModalState, attachHouseholdLinkModalListeners } = await import('../src/components/HouseholdLinkModal.js');
const { markQuotaExhaustedGlobal, buildCloudStateSnapshot, firestoreSync } = await import('../src/services/firestoreSyncService.js');
const { ledgerClient } = await import('../src/services/ledgerClient.js');

// Keep Firestore network calls stubbed for deterministic unit tests
markQuotaExhaustedGlobal(24 * 60 * 60 * 1000);
persistentLink.lookupHouseholdForUser = async () => null;
const origSyncToCloud = persistentLink.syncPersistentLinkToCloud.bind(persistentLink);
persistentLink.syncPersistentLinkToCloud = async () => {};

let showRewardCalls = 0;
const origShowReward = store.showReward.bind(store);
store.showReward = (...args) => {
  showRewardCalls++;
  return origShowReward(...args);
};

console.log('\n🧪 --- Running Email Auth, PWA Redirect & Inline Error Handling Tests --- 🧪\n');

let passed = 0;
function pass(desc) {
  console.log(`  ✅ PASS: ${desc}`);
  passed++;
}

// 1. Standalone PWA detection (display-mode: standalone and navigator.standalone)
standaloneMatches = false;
global.navigator.standalone = false;
assert.strictEqual(isStandalonePWA(), false, 'Standard browser should not be detected as standalone PWA');

standaloneMatches = true;
assert.strictEqual(isStandalonePWA(), true, 'matchMedia(display-mode: standalone) must be detected as standalone PWA');

standaloneMatches = false;
global.navigator.standalone = true;
assert.strictEqual(isStandalonePWA(), true, 'iOS navigator.standalone must be detected as standalone PWA');
global.navigator.standalone = false;
pass('isStandalonePWA detects both display-mode: standalone and navigator.standalone');

// 2. Standalone PWA Google sign-in invokes signInWithRedirect directly without popup
standaloneMatches = true;
let popupCalls = 0;
let redirectCalls = 0;
firebaseAuth.authApi.signInWithPopup = async () => {
  popupCalls++;
  return { user: { uid: 'popup_uid' } };
};
firebaseAuth.authApi.signInWithRedirect = async () => {
  redirectCalls++;
};
await firebaseAuth.signInWithGoogle();
assert.strictEqual(popupCalls, 0, 'Standalone PWA must NOT attempt signInWithPopup');
assert.strictEqual(redirectCalls, 1, 'Standalone PWA must invoke signInWithRedirect directly');
standaloneMatches = false;
pass('Standalone PWA mode routes Google sign-in directly to signInWithRedirect');

// 3. Expanded popup-to-redirect fallback codes
for (const code of [
  'auth/popup-blocked',
  'auth/cancelled-popup-request',
  'auth/operation-not-supported-in-this-environment',
  'auth/web-storage-unsupported'
]) {
  popupCalls = 0;
  redirectCalls = 0;
  firebaseAuth.authApi.signInWithPopup = async () => {
    popupCalls++;
    const err = new Error(`Firebase: Error (${code}).`);
    err.code = code;
    throw err;
  };
  firebaseAuth.authApi.signInWithRedirect = async () => {
    redirectCalls++;
  };
  await firebaseAuth.signInWithGoogle();
  assert.strictEqual(popupCalls, 1, `Popup attempted once for ${code}`);
  assert.strictEqual(redirectCalls, 1, `Redirect fallback invoked for ${code}`);
}
pass('Popup-to-redirect fallback handles popup-blocked, cancelled-popup-request, operation-not-supported-in-this-environment, and web-storage-unsupported');

// 4. Redirect failure inside popup fallback propagates friendly inline error (never swallowed)
showRewardCalls = 0;
firebaseAuth.authApi.signInWithPopup = async () => {
  const err = new Error('Firebase: Error (auth/operation-not-supported-in-this-environment).');
  err.code = 'auth/operation-not-supported-in-this-environment';
  throw err;
};
firebaseAuth.authApi.signInWithRedirect = async () => {
  const err = new Error('Firebase: Error (auth/network-request-failed).');
  err.code = 'auth/network-request-failed';
  throw err;
};
let caughtFallbackErr = null;
try {
  await firebaseAuth.signInWithGoogle();
} catch (err) {
  caughtFallbackErr = err;
}
assert(caughtFallbackErr, 'Redirect failure must be rethrown instead of swallowed');
assert(!caughtFallbackErr.message.includes('auth/'), 'Friendly error must not expose raw Firebase error codes');
assert.strictEqual(store.getAuthError(), caughtFallbackErr.message, 'Error must propagate to shared store.getAuthError()');
assert.strictEqual(showRewardCalls, 0, 'Auth failure must not depend on store.showReward');
pass('Popup/redirect failure propagates plain error to shared state without swallowing or showReward');

// 5. getRedirectResult rejection propagates to store.state.authError and LandingAuthModal / HouseholdLinkModal
store.clearAuthError();
firebaseAuth.authApi.getRedirectResult = async () => {
  const err = new Error('Firebase: Error (auth/unauthorized-domain).');
  err.code = 'auth/unauthorized-domain';
  throw err;
};
await firebaseAuth.processRedirectResult();
assert(store.getAuthError().length > 0, 'getRedirectResult error must populate store.getAuthError()');
assert(!store.getAuthError().includes('auth/'), 'getRedirectResult error must be mapped to plain guidance');

store.state.isAuthenticated = false;
store.state.isHouseholdConfigured = false;
store.state.householdSetupStep = 'auth';
setLandingAuthUiState({ activeAuthTab: 'google', authErrorMessage: '', authSuccessMessage: '' });
const landingWithRedirectErr = renderLandingAuthModal();
assert(landingWithRedirectErr.includes('data-auth-error-message="true"'), 'LandingAuthModal must render inline error container for redirect failure');
assert(landingWithRedirectErr.includes('auth-error-try-email-btn'), 'LandingAuthModal must offer Try Email Sign-In recovery button');
assert(landingWithRedirectErr.includes('auth-error-use-code-btn'), 'LandingAuthModal must offer Use Sync Code recovery button');

store.isParentSessionUnlocked = true;
setHouseholdLinkModalState({ isOpen: true, authTab: 'google', authError: '' });
delete store.state.household.parentUser;
const householdWithRedirectErr = renderHouseholdLinkModal();
assert(householdWithRedirectErr.includes('data-household-auth-error="true"'), 'HouseholdLinkModal must render inline error container for shared authError');
pass('getRedirectResult error propagates inline to both LandingAuthModal and HouseholdLinkModal');

// 6. auth/unauthorized-domain does NOT call prompt(), does NOT fabricate user_ UID, does NOT call showReward
assert.strictEqual(typeof firebaseAuth.linkParentAccountWithEmail, 'undefined', 'Fabricated-UID linkParentAccountWithEmail method must be removed');
promptCalled = false;
showRewardCalls = 0;
delete store.state.household.parentUser;
firebaseAuth.authApi.signInWithPopup = async () => {
  const err = new Error('Firebase: Error (auth/unauthorized-domain).');
  err.code = 'auth/unauthorized-domain';
  throw err;
};
let unauthorizedErr = null;
try {
  await firebaseAuth.signInWithGoogle();
} catch (err) {
  unauthorizedErr = err;
}
assert(unauthorizedErr, 'auth/unauthorized-domain must throw user-friendly error');
assert.strictEqual(promptCalled, false, 'auth/unauthorized-domain must NOT open window.prompt');
assert.strictEqual(showRewardCalls, 0, 'auth/unauthorized-domain must NOT call store.showReward');
assert.strictEqual(store.state.household.parentUser, undefined, 'auth/unauthorized-domain must NOT write a fabricated user_ UID');
assert(/email/i.test(unauthorizedErr.message) && /sync code/i.test(unauthorizedErr.message), 'Unauthorized domain guidance must mention Email and Sync Code');
pass('auth/unauthorized-domain avoids prompt(), fabricated user_ UID, and fake success modal');

// 7. Email sign-up, verification dispatch, sign-in, and password reset flows
alertCalled = false;
showRewardCalls = 0;
let verificationSentUsers = [];
let reloadCalls = 0;
let forceTokenRefreshCalls = 0;
let mockEmailVerifiedState = false;
firebaseAuth.authApi.sendEmailVerification = async (user) => {
  verificationSentUsers.push(user.email);
};
firebaseAuth.authApi.createUserWithEmailAndPassword = async (_auth, email, _password) => ({
  user: {
    uid: 'firebase_real_uid_email_1',
    email,
    displayName: null,
    photoURL: null,
    isAnonymous: false,
    get emailVerified() {
      return mockEmailVerifiedState;
    },
    reload: async () => {
      reloadCalls++;
    },
    getIdToken: async (forceRefresh) => {
      if (forceRefresh) forceTokenRefreshCalls++;
      return 'mock_refreshed_jwt';
    }
  }
});
store.state.isAuthenticated = false;
store.state.isHouseholdConfigured = false;
store.state.household.syncCode = '';
store.state.household.parents = [];
store.state.household.parentUids = [];
store.state.household.parentEmails = [];
store.state.heroes = [{ id: 'hero_1', name: 'Little Hero', points: 0, coins: 0, level: 1 }];

const createdUser = await firebaseAuth.signUpWithEmail('parent@family.org', 'SuperSecret123');
assert.strictEqual(createdUser.uid, 'firebase_real_uid_email_1', 'signUpWithEmail must return real Firebase UID');
assert.deepStrictEqual(verificationSentUsers, ['parent@family.org'], 'signUpWithEmail must call sendEmailVerification');
assert.strictEqual(store.state.household.parentUser.uid, 'firebase_real_uid_email_1', 'parentUser.uid must be real Firebase UID');
assert.strictEqual(store.state.household.parentUser.emailVerified, false, 'parentUser.emailVerified must reflect unverified email state');
assert.strictEqual(store.state.isAuthenticated, true, 'signUpWithEmail must authenticate parent');
assert.strictEqual(store.state.householdSetupStep, 'choice', 'Brand-new email parent must route to household choice screen');

// 7b. Choice screen must show truthful unverified copy and verification banner (never "Your account is verified.")
setLandingAuthUiState({ verificationFeedbackMessage: '', verificationFeedbackTone: 'info' });
const unverifiedChoiceHtml = renderLandingAuthModal();
assert(!unverifiedChoiceHtml.includes('Your account is verified.'), 'Choice screen must NOT claim an unverified email account is verified');
assert(unverifiedChoiceHtml.includes('Your account is created. Verify your email'), 'Choice screen must show truthful unverified welcome copy');
assert(unverifiedChoiceHtml.includes('id="choice-email-verification-banner"'), 'Choice screen must show inline email verification banner');
assert(unverifiedChoiceHtml.includes('id="choice-account-bar"'), 'Unverified choice screen must show signed-in account bar');
assert(unverifiedChoiceHtml.includes('parent@family.org'), 'Unverified choice screen must display signed-in parent email');
assert(unverifiedChoiceHtml.includes('id="choice-signout-btn"') && unverifiedChoiceHtml.includes('min-h-[44px]'), 'Unverified choice screen must render 44px-compliant sign-out button');
assert(unverifiedChoiceHtml.includes('id="choice-resend-verification-btn"') && unverifiedChoiceHtml.includes('Resend Email'), 'Choice screen banner must render Resend Email button');
assert(unverifiedChoiceHtml.includes('id="choice-check-verification-btn"') && unverifiedChoiceHtml.includes("I've Verified"), 'Choice screen banner must render I\'ve Verified button');

// 7c. HouseholdLinkModal must show unverified email banner inside signed-in parent card
store.isParentSessionUnlocked = true;
setHouseholdLinkModalState({ isOpen: true, verifyFeedback: '' });
const unverifiedHouseholdModalHtml = renderHouseholdLinkModal();
assert(unverifiedHouseholdModalHtml.includes('id="household-email-verification-banner"'), 'HouseholdLinkModal must show unverified email banner');
assert(unverifiedHouseholdModalHtml.includes('id="household-resend-verification-btn"') && unverifiedHouseholdModalHtml.includes('Resend Email'), 'HouseholdLinkModal must render Resend Email button');
assert(unverifiedHouseholdModalHtml.includes('id="household-check-verification-btn"') && unverifiedHouseholdModalHtml.includes('Check Status'), 'HouseholdLinkModal must render Check Status button');

// 7d. initNewHousehold & sync snapshot must omit parentEmails for unverified email parents while keeping parentUids
const origStartSync = firestoreSync.startSync;
const origPushState = firestoreSync.pushStateToCloud;
firestoreSync.startSync = () => {};
firestoreSync.pushStateToCloud = () => {};
ledgerClient.setCallableForTest(async () => ({ created: false }));
await store.initNewHousehold({ familyName: 'Unverified Family', childName: 'Leo' });
assert.deepStrictEqual(store.state.household.parentUids, ['firebase_real_uid_email_1'], 'initNewHousehold must populate parentUids for UID-based auth');
assert.deepStrictEqual(store.state.household.parentEmails, [], 'initNewHousehold must leave parentEmails empty when emailVerified is false');
const unverifiedSnap = buildCloudStateSnapshot({
  ...store.state,
  household: { ...store.state.household, parentEmails: ['parent@family.org'] }
}, { authoritative: false });
assert.strictEqual(unverifiedSnap.household.parentEmails, undefined, 'buildCloudStateSnapshot must omit parentEmails for unverified email accounts');

// 7e. resendVerificationEmail dispatches verification and rate-limits immediate repeat taps
firebaseAuth._lastVerificationResendAt = 0;
const resendRes = await firebaseAuth.resendVerificationEmail();
assert.strictEqual(resendRes.sent, true, 'resendVerificationEmail must send verification email');
assert.strictEqual(verificationSentUsers.length, 2, 'resendVerificationEmail must invoke sendEmailVerification');
let resendRateLimitErr = null;
try {
  await firebaseAuth.resendVerificationEmail();
} catch (err) {
  resendRateLimitErr = err;
}
assert(resendRateLimitErr && resendRateLimitErr.code === 'auth/too-many-requests', 'Immediate repeat resend must be rate-limited');
assert(!resendRateLimitErr.message.includes('auth/'), 'Rate-limit guidance must be user-friendly');

// 7f. refreshEmailVerification calls reload() + getIdToken(true), backfills parentEmails, and re-establishes persistent link
let establishLinkCalls = [];
const origEstablishLink = persistentLink.establishPersistentLink.bind(persistentLink);
persistentLink.establishPersistentLink = async (params) => {
  establishLinkCalls.push(params);
  return { ...params, status: 'active' };
};
mockEmailVerifiedState = true;
const refreshRes = await firebaseAuth.refreshEmailVerification();
assert.strictEqual(refreshRes.verified, true, 'refreshEmailVerification must report verified after reload');
assert.strictEqual(reloadCalls, 1, 'refreshEmailVerification must call user.reload()');
assert.strictEqual(forceTokenRefreshCalls, 1, 'refreshEmailVerification must call user.getIdToken(true)');
assert.strictEqual(store.state.household.parentUser.emailVerified, true, 'refreshEmailVerification must update parentUser.emailVerified');
assert.deepStrictEqual(store.state.household.parentEmails, ['parent@family.org'], 'refreshEmailVerification must backfill parentEmails');
assert.strictEqual(establishLinkCalls.length, 1, 'refreshEmailVerification must call persistentLink.establishPersistentLink');
assert.strictEqual(establishLinkCalls[0].email, 'parent@family.org', 'establishPersistentLink must receive verified parent email');

// Verified choice screen & HouseholdLinkModal must now hide unverified banners
store.state.isHouseholdConfigured = false;
store.state.householdSetupStep = 'choice';
const verifiedChoiceHtml = renderLandingAuthModal();
assert(verifiedChoiceHtml.includes('Your account is verified.'), 'Choice screen must show verified copy once emailVerified is true');
assert(!verifiedChoiceHtml.includes('id="choice-email-verification-banner"'), 'Choice screen must hide unverified banner once verified');
assert(verifiedChoiceHtml.includes('id="choice-account-bar"'), 'Verified choice screen must still show signed-in account bar');
assert(verifiedChoiceHtml.includes('parent@family.org'), 'Verified choice screen must still display signed-in parent email');
assert(verifiedChoiceHtml.includes('id="choice-signout-btn"') && verifiedChoiceHtml.includes('min-h-[44px]'), 'Verified choice screen must render 44px-compliant sign-out button');
const verifiedHouseholdModalHtml = renderHouseholdLinkModal();
assert(!verifiedHouseholdModalHtml.includes('id="household-email-verification-banner"'), 'HouseholdLinkModal must hide unverified banner once verified');

// Non-fatal sendEmailVerification error must not abort signUpWithEmail
firebaseAuth.authApi.sendEmailVerification = async () => {
  const err = new Error('Firebase: Error (auth/too-many-requests).');
  err.code = 'auth/too-many-requests';
  throw err;
};
const createdDespiteVerifyErr = await firebaseAuth.signUpWithEmail('parent2@family.org', 'SuperSecret123');
assert.strictEqual(createdDespiteVerifyErr.uid, 'firebase_real_uid_email_1', 'signUpWithEmail must still complete when sendEmailVerification fails');

persistentLink.establishPersistentLink = origEstablishLink;
firestoreSync.startSync = origStartSync;
firestoreSync.pushStateToCloud = origPushState;
ledgerClient._resetForTest();
pass('Email verification dispatch, truthful choice/household banners, unverified parentEmails gating, resend rate-limit, and refreshEmailVerification backfill work end-to-end');

firebaseAuth.authApi.signInWithEmailAndPassword = async (_auth, email, _password) => ({
  user: {
    uid: 'firebase_real_uid_email_2',
    email,
    displayName: 'Alex Parent',
    photoURL: null,
    isAnonymous: false,
    emailVerified: true
  }
});
const signedInUser = await firebaseAuth.signInWithEmail('alex@family.org', 'SuperSecret123');
assert.strictEqual(signedInUser.uid, 'firebase_real_uid_email_2', 'signInWithEmail must return real Firebase UID');

// Email sign-in failure must NOT call alert() and must throw mapped message
firebaseAuth.authApi.signInWithEmailAndPassword = async () => {
  const err = new Error('Firebase: Error (auth/invalid-credential).');
  err.code = 'auth/invalid-credential';
  throw err;
};
let emailSignInErr = null;
try {
  await firebaseAuth.signInWithEmail('alex@family.org', 'wrong-pass');
} catch (err) {
  emailSignInErr = err;
}
assert(emailSignInErr, 'signInWithEmail must rethrow on failure');
assert.strictEqual(alertCalled, false, 'signInWithEmail must NOT call alert()');
assert(!emailSignInErr.message.includes('auth/'), 'Email sign-in error must be plain parent guidance');

// Password reset
let resetEmailSentTo = null;
firebaseAuth.authApi.sendPasswordResetEmail = async (_auth, email) => {
  resetEmailSentTo = email;
};
const resetRes = await firebaseAuth.sendPasswordReset('  alex@family.org  ');
assert.strictEqual(resetRes.sent, true, 'sendPasswordReset must confirm sent');
assert.strictEqual(resetEmailSentTo, 'alex@family.org', 'sendPasswordReset must trim email and call Firebase sendPasswordResetEmail');
pass('Email sign-up, sign-in, and password reset authenticate with real UIDs and rethrow mapped errors without alert/showReward');

// 8. LandingAuthModal & HouseholdLinkModal render Email/Password/Reset UI
store.state.isAuthenticated = false;
store.state.isHouseholdConfigured = false;
store.state.householdSetupStep = 'auth';
store.clearAuthError();
setLandingAuthUiState({ activeAuthTab: 'email', emailAuthMode: 'signin', authErrorMessage: '', authSuccessMessage: '' });
const landingEmailHtml = renderLandingAuthModal();
assert(landingEmailHtml.includes('id="auth-tab-google"'), 'LandingAuthModal renders Google tab');
assert(landingEmailHtml.includes('id="auth-tab-email"'), 'LandingAuthModal renders Email tab');
assert(landingEmailHtml.includes('id="auth-email-input"'), 'LandingAuthModal renders email input');
assert(landingEmailHtml.includes('id="auth-password-input"'), 'LandingAuthModal renders password input');
assert(landingEmailHtml.includes('id="auth-mode-signup-btn"'), 'LandingAuthModal renders Create account button');
assert(landingEmailHtml.includes('id="auth-mode-reset-btn"'), 'LandingAuthModal renders Forgot password button');

setLandingAuthUiState({
  activeAuthTab: 'email',
  emailAuthMode: 'signin',
  authSuccessMessage: 'Password reset email sent to alex@family.org.'
});
const landingResetSuccessHtml = renderLandingAuthModal();
assert(landingResetSuccessHtml.includes('data-auth-success-message="true"'), 'LandingAuthModal renders inline password reset confirmation notice');

// 8b. Email tab error recovery buttons by error code
setLandingAuthUiState({
  activeAuthTab: 'email',
  emailAuthMode: 'signup',
  authErrorMessage: 'An account with that email already exists.',
  authErrorCode: 'auth/email-already-in-use',
  authSuccessMessage: ''
});
const emailInUseHtml = renderLandingAuthModal();
assert(emailInUseHtml.includes('id="auth-error-signin-instead-btn"') && emailInUseHtml.includes('Sign In Instead'), 'Email already-in-use error offers Sign In Instead');
assert(emailInUseHtml.includes('id="auth-error-forgot-password-btn"') && emailInUseHtml.includes('Forgot Password'), 'Email already-in-use error offers Forgot Password');

setLandingAuthUiState({
  activeAuthTab: 'email',
  emailAuthMode: 'signin',
  authErrorMessage: 'That email or password did not match.',
  authErrorCode: 'auth/invalid-credential',
  authSuccessMessage: ''
});
const invalidCredHtml = renderLandingAuthModal();
assert(invalidCredHtml.includes('id="auth-error-forgot-password-btn"') && invalidCredHtml.includes('Forgot Password'), 'Invalid credential error offers Forgot Password');
assert(invalidCredHtml.includes('id="auth-error-create-account-btn"') && invalidCredHtml.includes('Create Account'), 'Invalid credential error offers Create Account');

setLandingAuthUiState({
  activeAuthTab: 'email',
  emailAuthMode: 'signin',
  authErrorMessage: 'Unable to reach the sign-in service.',
  authErrorCode: 'auth/network-request-failed',
  authSuccessMessage: ''
});
const otherEmailErrHtml = renderLandingAuthModal();
assert(otherEmailErrHtml.includes('id="auth-error-email-retry-btn"') && otherEmailErrHtml.includes('Try Again'), 'Other email errors offer Try Again');
assert(otherEmailErrHtml.includes('id="auth-error-use-code-btn"') && otherEmailErrHtml.includes('Use Sync Code'), 'Other email errors offer Use Sync Code');

store.isParentSessionUnlocked = true;
delete store.state.household.parentUser;
setHouseholdLinkModalState({ isOpen: true, authTab: 'email', emailMode: 'signup', authError: '', authSuccess: '' });
const householdEmailHtml = renderHouseholdLinkModal();
assert(householdEmailHtml.includes('id="household-tab-google"'), 'HouseholdLinkModal renders Google tab');
assert(householdEmailHtml.includes('id="household-tab-email"'), 'HouseholdLinkModal renders Email tab');
assert(householdEmailHtml.includes('id="household-email-input"'), 'HouseholdLinkModal renders email input');
assert(householdEmailHtml.includes('id="household-password-input"'), 'HouseholdLinkModal renders password input');
pass('LandingAuthModal and HouseholdLinkModal render segmented Google/Email auth, password reset, and inline feedback');

// 8c. Shared parentAuthPanel listener behavior across both LandingAuthModal and HouseholdLinkModal:
// mode switching, in-place password visibility toggle, input error clearing via setFieldError,
// and unified password reset feedback + duplicate submit guard.
{
  function createMockEl({ id = '', type = '', value = '', attrs = {}, classes = [], children = {} } = {}) {
    const attrMap = new Map(Object.entries(attrs));
    const classSet = new Set(classes);
    const listeners = new Map();
    return {
      id,
      type,
      value,
      textContent: '',
      classList: {
        add: (...cls) => cls.forEach((c) => classSet.add(c)),
        remove: (...cls) => cls.forEach((c) => classSet.delete(c)),
        toggle: (cls, force) => {
          if (typeof force === 'boolean') {
            if (force) classSet.add(cls);
            else classSet.delete(cls);
            return force;
          }
          if (classSet.has(cls)) {
            classSet.delete(cls);
            return false;
          }
          classSet.add(cls);
          return true;
        },
        contains: (cls) => classSet.has(cls)
      },
      getAttribute: (name) => (attrMap.has(name) ? attrMap.get(name) : null),
      setAttribute: (name, val) => attrMap.set(name, String(val)),
      removeAttribute: (name) => attrMap.delete(name),
      querySelector: (selector) => children[selector] || null,
      addEventListener: (eventName, handler) => {
        if (!listeners.has(eventName)) listeners.set(eventName, []);
        listeners.get(eventName).push(handler);
      },
      async trigger(eventName, eventObj = {}) {
        const handlers = listeners.get(eventName) || [];
        for (const fn of handlers) {
          await fn({ preventDefault: () => {}, ...eventObj });
        }
      }
    };
  }

  const origDocument = global.document;
  const origSendPasswordReset = firebaseAuth.sendPasswordReset.bind(firebaseAuth);
  try {
    const modalSpecs = [
      {
        name: 'LandingAuthModal',
        render: renderLandingAuthModal,
        attach: attachLandingAuthModalListeners,
        setState: (opts) => {
          store.state.isAuthenticated = false;
          store.state.isHouseholdConfigured = false;
          store.state.householdSetupStep = 'auth';
          setLandingAuthUiState({
            activeAuthTab: 'email',
            emailAuthMode: opts.emailMode ?? 'signin',
            draftEmail: opts.draftEmail ?? '',
            authErrorMessage: opts.authError ?? '',
            authErrorCode: '',
            authSuccessMessage: opts.authSuccess ?? '',
            isAuthLoading: opts.isLoading ?? false
          });
        },
        ids: {
          emailForm: 'auth-email-form',
          emailInput: 'auth-email-input',
          passwordInput: 'auth-password-input',
          toggleBtn: 'auth-toggle-password-btn',
          modeSignUp: 'auth-mode-signup-btn',
          modeReset: 'auth-mode-reset-btn',
          modeSignIn: 'auth-mode-signin-btn',
          errorBanner: 'auth-error-banner'
        },
        eyeOpenSelector: '[data-password-eye-open]',
        eyeClosedSelector: '[data-password-eye-closed]',
        successSelector: '[data-auth-success-message]',
        errorSelector: '[data-auth-error-message]'
      },
      {
        name: 'HouseholdLinkModal',
        render: renderHouseholdLinkModal,
        attach: attachHouseholdLinkModalListeners,
        setState: (opts) => {
          store.isParentSessionUnlocked = true;
          delete store.state.household.parentUser;
          setHouseholdLinkModalState({
            isOpen: true,
            authTab: 'email',
            emailMode: opts.emailMode ?? 'signin',
            draftEmail: opts.draftEmail ?? '',
            authError: opts.authError ?? '',
            authSuccess: opts.authSuccess ?? '',
            isLoading: opts.isLoading ?? false
          });
        },
        ids: {
          emailForm: 'household-email-form',
          emailInput: 'household-email-input',
          passwordInput: 'household-password-input',
          toggleBtn: 'household-toggle-password-btn',
          modeSignUp: 'household-mode-signup-btn',
          modeReset: 'household-mode-reset-btn',
          modeSignIn: 'household-mode-signin-btn',
          errorBanner: 'household-auth-error'
        },
        eyeOpenSelector: '[data-household-eye-open]',
        eyeClosedSelector: '[data-household-eye-closed]',
        successSelector: '[data-household-auth-success]',
        errorSelector: '[data-household-auth-error]'
      }
    ];

    for (const spec of modalSpecs) {
      let byId = {};
      let bySelector = {};
      global.document = {
        getElementById: (id) => byId[id] || null,
        querySelector: (sel) => bySelector[sel] || null,
        querySelectorAll: () => [],
        addEventListener: () => {},
        visibilityState: 'visible'
      };

      // Mode switching: signin -> signup -> signin -> reset, preserving draft email and clearing errors
      store.setAuthError('Stale error');
      spec.setState({ emailMode: 'signin', authError: 'Invalid credentials' });
      spec.render();
      const emailInputEl = createMockEl({
        id: spec.ids.emailInput,
        type: 'email',
        value: '  parent@hero.org  ',
        attrs: { 'aria-invalid': 'true', 'aria-describedby': spec.ids.errorBanner },
        classes: ['border-error']
      });
      const passwordInputEl = createMockEl({
        id: spec.ids.passwordInput,
        type: 'password',
        value: 'MySecret123',
        attrs: { 'aria-invalid': 'true', 'aria-describedby': spec.ids.errorBanner },
        classes: ['border-error']
      });
      const eyeOpenEl = createMockEl();
      const eyeClosedEl = createMockEl({ classes: ['hidden'] });
      const toggleBtnEl = createMockEl({
        id: spec.ids.toggleBtn,
        attrs: { 'aria-label': 'Show password' },
        children: {
          [spec.eyeOpenSelector]: eyeOpenEl,
          [spec.eyeClosedSelector]: eyeClosedEl
        }
      });
      const errorBannerEl = createMockEl({ id: spec.ids.errorBanner });
      const modeSignUpEl = createMockEl({ id: spec.ids.modeSignUp });
      const modeResetEl = createMockEl({ id: spec.ids.modeReset });
      const modeSignInEl = createMockEl({ id: spec.ids.modeSignIn });
      const emailFormEl = createMockEl({ id: spec.ids.emailForm });
      const successMsgEl = createMockEl();
      const errorMsgEl = createMockEl();

      byId = {
        [spec.ids.emailInput]: emailInputEl,
        [spec.ids.passwordInput]: passwordInputEl,
        [spec.ids.toggleBtn]: toggleBtnEl,
        [spec.ids.errorBanner]: errorBannerEl,
        [spec.ids.modeSignUp]: modeSignUpEl,
        [spec.ids.modeReset]: modeResetEl,
        [spec.ids.modeSignIn]: modeSignInEl,
        [spec.ids.emailForm]: emailFormEl
      };
      bySelector = {
        [spec.successSelector]: successMsgEl,
        [spec.errorSelector]: errorMsgEl
      };

      spec.attach();

      // 1) Password visibility toggle works in-place without clearing typed password
      await toggleBtnEl.trigger('click');
      assert.strictEqual(passwordInputEl.type, 'text', `${spec.name}: first click reveals password`);
      assert.strictEqual(passwordInputEl.value, 'MySecret123', `${spec.name}: revealing password preserves typed input`);
      assert.strictEqual(toggleBtnEl.getAttribute('aria-label'), 'Hide password', `${spec.name}: aria-label switches to Hide password`);
      assert.strictEqual(eyeOpenEl.classList.contains('hidden'), true, `${spec.name}: open-eye SVG hidden when password shown`);
      assert.strictEqual(eyeClosedEl.classList.contains('hidden'), false, `${spec.name}: closed-eye SVG visible when password shown`);

      await toggleBtnEl.trigger('click');
      assert.strictEqual(passwordInputEl.type, 'password', `${spec.name}: second click hides password`);
      assert.strictEqual(toggleBtnEl.getAttribute('aria-label'), 'Show password', `${spec.name}: aria-label switches back to Show password`);
      assert.strictEqual(eyeOpenEl.classList.contains('hidden'), false, `${spec.name}: open-eye SVG visible when password hidden`);
      assert.strictEqual(eyeClosedEl.classList.contains('hidden'), true, `${spec.name}: closed-eye SVG hidden when password hidden`);

      // 2) Typing in email input clears field errors via setFieldError and store.clearAuthError()
      await emailInputEl.trigger('input');
      assert.strictEqual(store.getAuthError(), '', `${spec.name}: typing clears store auth error`);
      assert.strictEqual(emailInputEl.getAttribute('aria-invalid'), null, `${spec.name}: typing clears email aria-invalid`);
      assert.strictEqual(passwordInputEl.getAttribute('aria-invalid'), null, `${spec.name}: typing clears password aria-invalid`);
      assert.strictEqual(emailInputEl.classList.contains('border-error'), false, `${spec.name}: typing removes border-error from email`);
      assert.strictEqual(errorBannerEl.classList.contains('hidden'), true, `${spec.name}: typing hides error banner`);

      // 3) Mode switching: signin -> signup -> signin -> reset preserves trimmed draft email
      await modeSignUpEl.trigger('click');
      const signupHtml = spec.render();
      assert(signupHtml.includes(`id="${spec.ids.modeSignIn}"`), `${spec.name}: signup mode renders sign-in mode toggle`);
      assert(signupHtml.includes('value="parent@hero.org"'), `${spec.name}: signup mode preserves trimmed draft email`);

      await modeSignInEl.trigger('click');
      const backToSignInHtml = spec.render();
      assert(backToSignInHtml.includes(`id="${spec.ids.modeReset}"`), `${spec.name}: signin mode renders reset button`);

      await modeResetEl.trigger('click');
      const resetHtml = spec.render();
      assert(!resetHtml.includes(`id="${spec.ids.passwordInput}"`), `${spec.name}: reset mode hides password input`);
      assert(resetHtml.includes('Send Reset Link'), `${spec.name}: reset mode renders Send Reset Link button`);

      // 4) Reset submit sends password reset, shows unified inbox + spam-folder guidance, switches to signin,
      // and guards against duplicate submits while loading
      let resetCalls = 0;
      let resolveReset;
      firebaseAuth.sendPasswordReset = async (email) => {
        resetCalls += 1;
        assert.strictEqual(email, 'parent@hero.org', `${spec.name}: sendPasswordReset receives trimmed email`);
        await new Promise((resolve) => { resolveReset = resolve; });
        return { sent: true };
      };

      const firstSubmitPromise = emailFormEl.trigger('submit');
      const duplicateSubmitPromise = emailFormEl.trigger('submit');
      resolveReset();
      await Promise.all([firstSubmitPromise, duplicateSubmitPromise]);
      assert.strictEqual(resetCalls, 1, `${spec.name}: duplicate submit while loading is ignored`);

      // Re-attach to populate success textContent from modal state
      spec.attach();
      assert(
        successMsgEl.textContent.includes('Check your inbox and spam folder'),
        `${spec.name}: reset feedback includes inbox and spam folder guidance (got "${successMsgEl.textContent}")`
      );
      const afterResetHtml = spec.render();
      assert(afterResetHtml.includes(`id="${spec.ids.passwordInput}"`), `${spec.name}: successful reset switches back to signin mode`);
    }
  } finally {
    firebaseAuth.sendPasswordReset = origSendPasswordReset;
    global.document = origDocument;
    setHouseholdLinkModalState({ isOpen: false, authTab: 'google', emailMode: 'signin', authError: '', authSuccess: '' });
  }
  pass('Shared parentAuthPanel listeners handle mode switching, password toggle, input error clearing, and reset feedback on both modals');
}

// 9. persistentLinkService surfaces permission-denied instead of masking as transient offline
assert.strictEqual(isPermissionDeniedError({ code: 'permission-denied', message: 'Missing or insufficient permissions.' }), true);
assert.strictEqual(isPermissionDeniedError({ code: 'unavailable', message: 'offline' }), false);

persistentLink.syncPersistentLinkToCloud = async () => {
  const err = new Error('Missing or insufficient permissions.');
  err.code = 'permission-denied';
  throw err;
};
let linkPermErr = null;
try {
  await persistentLink.establishPersistentLink({
    userId: 'uid_rejected',
    email: 'parent@family.org',
    displayName: 'Parent',
    householdCode: 'HERO-4321'
  });
} catch (err) {
  linkPermErr = err;
}
assert(linkPermErr && isPermissionDeniedError(linkPermErr), 'establishPersistentLink must surface permission-denied error');
assert.strictEqual(persistentLink.isLinked(), false, 'Failed permission-denied link must NOT be reported as linked');
persistentLink.syncPersistentLinkToCloud = origSyncToCloud;

// Verify persistentLinkService does not persist user identity fields (userId/email) in localStorage
// and verifies reloaded sessions via salted ownerHash.
let privacySyncCalls = 0;
persistentLink.syncPersistentLinkToCloud = async () => {
  privacySyncCalls += 1;
};
await persistentLink.establishPersistentLink({
  userId: 'uid_private_check',
  email: 'private-parent@family.org',
  displayName: 'Private Parent',
  householdCode: 'HERO-4242'
});
assert.strictEqual(privacySyncCalls, 1, 'Initial establishPersistentLink syncs once');
const persistedRaw = localStorage.getItem('stitch_persistent_link_session');
assert(persistedRaw, 'Persistent link metadata must be stored in localStorage');
const persistedObj = JSON.parse(persistedRaw);
assert.strictEqual(persistedObj.householdCode, 'HERO-4242', 'Persisted metadata must retain householdCode');
assert.strictEqual(persistedObj.userId, undefined, 'Persisted localStorage metadata must not store userId');
assert.strictEqual(persistedObj.email, undefined, 'Persisted localStorage metadata must not store email');
assert(typeof persistedObj.ownerHash === 'string' && persistedObj.ownerHash.length === 64, 'Persisted localStorage metadata must store salted SHA-256 ownerHash');
assert.strictEqual(persistentLink.getSession().userId, 'uid_private_check', 'In-memory session retains userId');

// After a reload, the SAME parent keeps refreshToken and triggers 0 cloud writes inside SLIDE_THROTTLE_MS.
const ownerToken = persistentLink.getSession().refreshToken;
persistentLink.session = JSON.parse(localStorage.getItem('stitch_persistent_link_session'));
await persistentLink.establishPersistentLink({
  userId: 'uid_private_check',
  email: 'PRIVATE-PARENT@FAMILY.ORG',
  displayName: 'Private Parent',
  householdCode: 'HERO-4242'
});
assert.strictEqual(persistentLink.getSession().refreshToken, ownerToken, 'Same parent after reload preserves refreshToken');
assert.strictEqual(privacySyncCalls, 1, 'Same parent after reload triggers 0 cloud writes inside SLIDE_THROTTLE_MS');

// If crypto.subtle is unavailable (insecure context), ownerHash verification falls back to re-link.
const origCrypto = globalThis.crypto;
persistentLink.session = JSON.parse(localStorage.getItem('stitch_persistent_link_session'));
Object.defineProperty(globalThis, 'crypto', { value: { getRandomValues: origCrypto.getRandomValues.bind(origCrypto) }, configurable: true });
try {
  await persistentLink.establishPersistentLink({
    userId: 'uid_private_check',
    email: 'private-parent@family.org',
    displayName: 'Private Parent',
    householdCode: 'HERO-4242'
  });
  assert.notStrictEqual(persistentLink.getSession().refreshToken, ownerToken, 'Without crypto.subtle, reload falls back to minting a fresh refreshToken');
  assert.strictEqual(privacySyncCalls, 2, 'Without crypto.subtle, reload falls back to cloud re-link');
} finally {
  Object.defineProperty(globalThis, 'crypto', { value: origCrypto, configurable: true });
}

// Re-establish with ownerHash, then verify a DIFFERENT parent after reload gets its own token.
await persistentLink.establishPersistentLink({
  userId: 'uid_private_check',
  email: 'private-parent@family.org',
  displayName: 'Private Parent',
  householdCode: 'HERO-4242'
});
const freshOwnerToken = persistentLink.getSession().refreshToken;
persistentLink.session = JSON.parse(localStorage.getItem('stitch_persistent_link_session'));
await persistentLink.establishPersistentLink({ userId: 'uid_other_parent', email: 'other@family.org', displayName: 'Other', householdCode: 'HERO-4242' });
assert.notStrictEqual(persistentLink.getSession().refreshToken, freshOwnerToken, 'A different account gets its own link token, never the previous owner\'s');
persistentLink.clearSession();
persistentLink.syncPersistentLinkToCloud = origSyncToCloud;

// Password reset never reveals whether an account exists.
{
  const src = (await import('node:fs')).readFileSync('src/services/firebaseAuthService.js', 'utf8');
  assert.ok(!/could not find a parent account/i.test(src), 'reset copy must not say the account does not exist');
  assert.ok(/auth\/user-not-found'[^\n]*\)\s*\{\s*\n\s*return \{ sent: true/.test(src), 'unknown email on reset looks like success');
  assert.ok(/async signOut\(\) \{[\s\S]{0,400}lockParentSession\(\)/.test(src), 'sign-out locks the Parent Portal');
  assert.ok(/if \(isStale\(\)\) return;/.test(src), 'a sign-in that resolves after sign-out or an account switch stops');
  assert.ok(/rawPassword\.length < 8/.test(src), 'new passwords need at least 8 characters');
}

// Verify mapAuthError never leaks internal auth/ codes
for (const code of ['auth/internal-error', 'auth/unknown-future-code', undefined]) {
  const msg = mapAuthError({ code, message: 'Firebase: Error (auth/internal-error).' });
  assert(!msg.includes('auth/') && !msg.includes('Firebase:'), `mapAuthError must never leak raw Firebase text for ${code}`);
}
pass('persistentLinkService surfaces Firestore permission-denied accurately and clears local linked status');

// 10. Onboarding choice screen account chip, #choice-signout-btn, duplicate-click guard, and error recovery
{
  const origDocument = global.document;
  const origSignOut = firebaseAuth.signOut.bind(firebaseAuth);
  const origAuthSignOut = firebaseAuth.authApi.signOut;
  try {
    const makeBtn = (id) => {
      const listeners = new Map();
      return {
        id,
        addEventListener: (ev, fn) => {
          if (!listeners.has(ev)) listeners.set(ev, []);
          listeners.get(ev).push(fn);
        },
        async click() {
          for (const fn of listeners.get('click') || []) {
            await fn({ preventDefault: () => {} });
          }
        }
      };
    };

    // 10a. Escaping and fallback identity when email is missing
    store.state.isAuthenticated = true;
    store.state.isHouseholdConfigured = false;
    store.state.householdSetupStep = 'choice';
    store.state.household.parentUser = {
      uid: 'uid_choice_escape_1',
      email: '<script>x</script>@family.org',
      displayName: 'Safe Parent',
      isAnonymous: false,
      emailVerified: true
    };
    const escapedHtml = renderLandingAuthModal();
    assert(!escapedHtml.includes('<script>x</script>'), 'Choice account chip must escape HTML in parentUser.email');
    assert(escapedHtml.includes('&lt;script&gt;x&lt;/script&gt;@family.org'), 'Choice account chip must render escaped email');
    assert(escapedHtml.includes('break-all'), 'Choice account chip must apply break-all for long emails');

    store.state.household.parentUser = {
      uid: 'uid_choice_no_email_1',
      email: '',
      displayName: 'Taylor Parent',
      isAnonymous: false,
      emailVerified: true
    };
    const fallbackNameHtml = renderLandingAuthModal();
    assert(fallbackNameHtml.includes('data-choice-account-identity="true"') && fallbackNameHtml.includes('Taylor Parent'), 'Choice account chip falls back to parentDisplayName when email is missing');

    // 10b. Error recovery: rejected firebaseAuth.signOut() displays inline status, re-enables button, and clears on navigation
    store.state.household.parentUser = {
      uid: 'uid_choice_signout_err',
      email: 'verified.parent@example.com',
      displayName: 'Verified Parent',
      isAnonymous: false,
      emailVerified: true
    };
    store.state.householdSetupStep = 'choice';
    renderLandingAuthModal();

    const signOutBtn = makeBtn('choice-signout-btn');
    const createBtn = makeBtn('choice-create-new-btn');
    const byId = {
      'choice-signout-btn': signOutBtn,
      'choice-create-new-btn': createBtn
    };
    global.document = {
      getElementById: (id) => byId[id] || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      visibilityState: 'visible'
    };

    let rejectSignOutCalls = 0;
    firebaseAuth.signOut = async () => {
      rejectSignOutCalls += 1;
      throw new Error('Temporary sign-out hiccup');
    };
    attachLandingAuthModalListeners();
    await signOutBtn.click();
    assert.strictEqual(rejectSignOutCalls, 1, '#choice-signout-btn click invokes firebaseAuth.signOut()');
    const errorChoiceHtml = renderLandingAuthModal();
    assert(errorChoiceHtml.includes('data-choice-signout-error="true"'), 'Failed sign-out must render inline error status');
    assert(errorChoiceHtml.includes('Temporary sign-out hiccup'), 'Failed sign-out must display error message');
    assert(!errorChoiceHtml.includes('Signing out...'), 'Failed sign-out must clear loading label so button is not stuck');
    assert(!errorChoiceHtml.includes('aria-busy="true"'), 'Failed sign-out must clear busy state');

    // Navigating to create clears choiceSignOutError
    await createBtn.click();
    assert.strictEqual(store.state.householdSetupStep, 'create', 'Clicking Create New Household moves to create step');
    store.state.householdSetupStep = 'choice';
    const clearedErrHtml = renderLandingAuthModal();
    assert(!clearedErrHtml.includes('data-choice-signout-error="true"'), 'Navigating to create must clear choiceSignOutError');

    // 10c. Duplicate-click guard & busy state while sign-out is in flight
    let signOutInvokeCount = 0;
    let releasePendingSignOut;
    firebaseAuth.signOut = async () => {
      signOutInvokeCount += 1;
      await new Promise((resolve) => { releasePendingSignOut = resolve; });
    };
    const signOutBtn2 = makeBtn('choice-signout-btn');
    byId['choice-signout-btn'] = signOutBtn2;
    attachLandingAuthModalListeners();

    const firstClick = signOutBtn2.click();
    const loadingHtml = renderLandingAuthModal();
    assert(loadingHtml.includes('Signing out...') && loadingHtml.includes('aria-busy="true"'), 'Sign-out button shows busy state while sign-out is in flight');
    const duplicateClick = signOutBtn2.click();
    if (releasePendingSignOut) releasePendingSignOut();
    await Promise.all([firstClick, duplicateClick]);
    assert.strictEqual(signOutInvokeCount, 1, 'Duplicate clicks while signing out must be ignored');

    // 10d. Real firebaseAuth.signOut() resets onboarding state to auth
    let authApiSignOutCalls = 0;
    firebaseAuth.signOut = origSignOut;
    firebaseAuth.authApi.signOut = async () => {
      authApiSignOutCalls += 1;
    };
    await signOutBtn2.click();

    assert.strictEqual(authApiSignOutCalls, 1, 'Real firebaseAuth.signOut() invokes Firebase authApi.signOut');
    assert.strictEqual(store.state.householdSetupStep, 'auth', 'Successful sign-out from choice must return to auth step');
    assert.strictEqual(store.state.isAuthenticated, false, 'Successful sign-out must clear isAuthenticated');
    assert.strictEqual(store.state.household.parentUser, undefined, 'Successful sign-out must clear household.parentUser');
    const postSignOutHtml = renderLandingAuthModal();
    assert(!postSignOutHtml.includes('id="choice-account-bar"'), 'After sign-out, auth screen replaces choice screen');
  } finally {
    firebaseAuth.signOut = origSignOut;
    firebaseAuth.authApi.signOut = origAuthSignOut;
    global.document = origDocument;
    setLandingAuthUiState({ isChoiceSignOutLoading: false, choiceSignOutError: '' });
  }
  pass('Onboarding choice screen renders account chip and #choice-signout-btn with duplicate-click guard, sign-out to auth, and error recovery');
}

console.log(`\n=============================================`);
console.log(`ALL ${passed} EMAIL AUTH & PWA ERROR HANDLING TESTS PASSED!`);
console.log(`=============================================\n`);

process.exit(0);

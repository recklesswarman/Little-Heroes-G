import assert from 'assert';

// Mock localStorage and window environment for Node.js test execution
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

global.localStorage = new LocalStorageMock();
const windowListeners = {};
global.window = {
  location: { hostname: 'localhost' },
  addEventListener: (event, fn) => {
    windowListeners[event] = windowListeners[event] || [];
    windowListeners[event].push(fn);
  },
  removeEventListener: (event, fn) => {
    windowListeners[event] = (windowListeners[event] || []).filter((f) => f !== fn);
  },
  dispatchEvent: (event) => {
    const type = typeof event === 'string' ? event : event?.type;
    (windowListeners[type] || []).forEach((fn) => fn(event));
  },
  matchMedia: () => ({ matches: false }),
  speechSynthesis: { cancel: () => {}, speak: () => {}, getVoices: () => [] }
};
global.document = {
  getElementById: () => null,
  addEventListener: () => {},
  removeEventListener: () => {},
  visibilityState: 'visible'
};

const { store, STORAGE_KEY } = await import('../src/state/store.js');
const { firebaseAuth } = await import('../src/services/firebaseAuthService.js');
const { persistentLink } = await import('../src/services/persistentLinkService.js');
const { renderLandingAuthModal } = await import('../src/components/LandingAuthModal.js');
const { renderHouseholdLinkModal, initHouseholdModal } = await import('../src/components/HouseholdLinkModal.js');
const { isExistingActiveHousehold } = await import('../src/utils/householdHeuristics.js');
const { markQuotaExhaustedGlobal } = await import('../src/services/firestoreSyncService.js');

// Fast, non-network unit testing: simulate offline/quota-exhausted cloud mode
markQuotaExhaustedGlobal(24 * 60 * 60 * 1000);
persistentLink.lookupHouseholdForUser = async () => null;
persistentLink.syncPersistentLinkToCloud = async () => {};

console.log("\n🧪 --- Running Active Household Device & Auth Restoration Tests --- 🧪\n");

let passedCount = 0;
function pass(desc) {
  console.log(`  ✅ PASS: ${desc}`);
  passedCount++;
}

// TEST 1: Stranger / Brand-New Device is Protected
localStorage.clear();
store.loadState();
let state = store.getState();
assert.strictEqual(state.isAuthenticated, false, "Stranger must not be authenticated");
assert.strictEqual(state.isHouseholdConfigured, false, "Stranger household must not be configured");
assert.strictEqual(state.householdSetupStep, 'auth', "Stranger step must be 'auth'");
pass("Brand-new stranger device is strictly gated with isAuthenticated=false and householdSetupStep='auth'");

// TEST 2: Active Household Device with syncCode in localStorage is restored on reload
localStorage.clear();
const activeHouseholdMock = {
  household: {
    syncCode: 'HERO-4321',
    name: 'The Smith Family',
    linkedDevices: 2,
    parents: [{ uid: 'p1', displayName: 'Parent Alice' }]
  },
  heroes: [{ id: 'hero_1', name: 'Leo', unlockedPetIds: ['1'] }]
};
localStorage.setItem(STORAGE_KEY, JSON.stringify(activeHouseholdMock));
store.loadState();
state = store.getState();
assert.strictEqual(state.isAuthenticated, true, "Active household device must be authenticated");
assert.strictEqual(state.isHouseholdConfigured, true, "Active household device must have configured household");
assert.strictEqual(state.householdSetupStep, 'ready', "Active household device step must be 'ready'");
assert.strictEqual(state.household.syncCode, 'HERO-4321', "Sync code must not be wiped");
assert.strictEqual(state.household.name, 'The Smith Family', "Household name must be preserved");
pass("Active household device with a legacy 4-digit code restores isAuthenticated=true and keeps syncCode without wiping");

// TEST 3: Active Household Device with persistent link session is restored on reload
localStorage.clear();
const linkSession = {
  userId: 'user_123',
  householdCode: 'HERO-4567',
  status: 'linked',
  expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000
};
localStorage.setItem('stitch_persistent_link_session', JSON.stringify(linkSession));
localStorage.setItem(STORAGE_KEY, JSON.stringify({ heroes: [{ id: 'hero_1', name: 'Mia' }] }));
store.loadState();
state = store.getState();
assert.strictEqual(state.isAuthenticated, true, "Persistent link device must be authenticated");
assert.strictEqual(state.isHouseholdConfigured, true, "Persistent link device must have configured household");
assert.strictEqual(state.household.syncCode, 'HERO-4567', "Persistent link sync code must be restored");
pass("Device with persistent link session restores householdCode and sets isAuthenticated=true");

// TEST 4: Firebase Auth handleAuthUser(null) preserves active household
state.isAuthenticated = true;
state.isHouseholdConfigured = true;
state.household.syncCode = 'HERO-9912';
await firebaseAuth.handleAuthUser(null);
state = store.getState();
assert.strictEqual(state.isAuthenticated, true, "handleAuthUser(null) must not log out active household device");
assert.strictEqual(state.isHouseholdConfigured, true, "handleAuthUser(null) must keep household configured");
assert.strictEqual(state.household.syncCode, 'HERO-9912', "handleAuthUser(null) must preserve syncCode");
pass("Firebase Auth handleAuthUser(null) keeps active household device in dashboard without locking");

// TEST 5: Firebase Auth handleAuthUser(null) protects stranger without household
localStorage.clear();
localStorage.removeItem('stitch_persistent_link_session');
persistentLink.clearSession();
store.resetAllProgress();
state = store.getState();
state.isAuthenticated = false;
state.isHouseholdConfigured = false;
state.household.syncCode = '';
state.household.parents = [];
state.household.parentEmails = [];
delete state.household.parentUser;
await firebaseAuth.handleAuthUser(null);
state = store.getState();
assert.strictEqual(state.isAuthenticated, false, "handleAuthUser(null) must keep stranger unauthenticated");
assert.strictEqual(state.isHouseholdConfigured, false, "handleAuthUser(null) must keep stranger household unconfigured");
assert.strictEqual(state.householdSetupStep, 'auth', "handleAuthUser(null) must keep stranger on 'auth' step");
pass("Firebase Auth handleAuthUser(null) keeps unconfigured strangers strictly on the Auth Wall");

// TEST 6: Google Sign-in binds to local household if not found in cloud
state.household.syncCode = 'HERO-7777';
state.isHouseholdConfigured = true;
const googleUser = {
  uid: 'google_user_999',
  email: 'parent@example.com',
  displayName: 'Super Mom',
  isAnonymous: false
};
await firebaseAuth.handleAuthUser(googleUser);
state = store.getState();
assert.strictEqual(state.isAuthenticated, true, "Signed in user must be authenticated");
assert.strictEqual(state.isHouseholdConfigured, true, "Signed in user must have household configured");
assert.strictEqual(state.household.syncCode, 'HERO-7777', "Sync code must be preserved and bound");
assert.strictEqual(state.householdSetupStep, 'ready', "Household step must be 'ready'");
pass("Google Sign-In correctly binds Google user to active local household syncCode");

// TEST 7: LandingAuthModal renders Resume button if syncCode exists
state.isAuthenticated = false;
state.isHouseholdConfigured = false;
state.household.syncCode = 'HERO-4321';
state.household.name = 'The Hero Family';
const htmlWithCode = renderLandingAuthModal();
assert(htmlWithCode.includes('auth-resume-household-btn'), "Modal must contain resume button when code is present");
assert(htmlWithCode.includes('HERO-4321'), "Modal must display detected sync code");
assert(htmlWithCode.includes('auth-enter-code-direct-btn'), "Modal must contain direct sync code link");
pass("LandingAuthModal renders Resume button for detected sync code and direct sync code entry");

// TEST 8: Active device with parent email in localStorage (without syncCode) is restored
localStorage.clear();
const activeParentEmailMock = {
  household: {
    syncCode: '',
    name: 'The Johnson Family',
    parents: [{ uid: 'p_99', displayName: 'Dad' }],
    parentEmails: ['dad@johnson.com']
  },
  heroes: [{ id: 'hero_1', name: 'Little Hero' }]
};
localStorage.setItem(STORAGE_KEY, JSON.stringify(activeParentEmailMock));
store.loadState();
state = store.getState();
assert.strictEqual(state.isAuthenticated, true, "Device with parent email must be authenticated");
assert.strictEqual(state.isHouseholdConfigured, true, "Device with parent email must be configured");
assert.strictEqual(state.householdSetupStep, 'ready', "Device with parent email step must be 'ready'");
// No shared fallback household: without a code of its own the device runs local-only.
assert.strictEqual(state.household.syncCode, '', "No household code may be assigned to a device that has none");
pass("Active household device with parent email restores isAuthenticated=true and stays local-only without a code");

// TEST 9: Active device with custom heroes / points whose syncCode was wiped is restored
localStorage.clear();
const customKidHeroMock = {
  household: {
    syncCode: '',
    name: ''
  },
  heroes: [
    {
      id: 'hero_1',
      name: 'Maya',
      points: 120,
      coins: 350,
      level: 2,
      unlockedPetIds: ['1']
    }
  ]
};
localStorage.setItem(STORAGE_KEY, JSON.stringify(customKidHeroMock));
store.loadState();
state = store.getState();
assert.strictEqual(state.isAuthenticated, true, "Device with custom kid hero Maya must be authenticated");
assert.strictEqual(state.isHouseholdConfigured, true, "Device with custom kid hero Maya must be configured");
assert.strictEqual(state.householdSetupStep, 'ready', "Device with custom kid hero step must be 'ready'");
assert.strictEqual(state.household.syncCode, '', "No shared fallback syncCode may be assigned");
assert.strictEqual(state.heroes[0].name, 'Maya', "Local hero progress must be kept");
assert.strictEqual(Number(state.heroes[0].coins), 350, "Local hero coins must be kept");
pass("Active household device with custom heroes/points whose syncCode was wiped keeps its heroes local-only");

// TEST 10: Google Sign-in on active household device with empty syncCode binds and enters dashboard
state.household.syncCode = '';
state.isHouseholdConfigured = true;
const returningUser = {
  uid: 'google_user_555',
  email: 'parent_returning@example.com',
  displayName: 'Papa Bear',
  isAnonymous: false
};
await firebaseAuth.handleAuthUser(returningUser);
state = store.getState();
assert.strictEqual(state.isAuthenticated, true, "Google user on active household must be authenticated");
assert.strictEqual(state.isHouseholdConfigured, true, "Google user on active household must remain configured");
assert.strictEqual(state.householdSetupStep, 'ready', "Google user on active household must NOT be demoted to choice");
// The device's own persistent link (from TEST 6) is reused; a shared fallback code never is.
assert.strictEqual(Boolean(state.household.syncCode && state.household.syncCode.length >= 4), true, "Valid syncCode must be bound");
assert.notStrictEqual(state.household.syncCode, 'HERO-8842', "The retired shared code must never be bound");
pass("Google Sign-In on active device with empty syncCode binds its own linked code and stays in ready dashboard mode");

// TEST 11: Anonymous handleAuthUser() on empty storage stays on auth without setting parentUser or HERO-8842
localStorage.clear();
persistentLink.clearSession();
store.loadState();
let lookupCalledForAnon = false;
const origLookup = persistentLink.lookupHouseholdForUser;
persistentLink.lookupHouseholdForUser = async () => {
  lookupCalledForAnon = true;
  return null;
};
await firebaseAuth.handleAuthUser({
  uid: 'anon_session_uid_123',
  email: null,
  displayName: null,
  isAnonymous: true
});
persistentLink.lookupHouseholdForUser = origLookup;
state = store.getState();
assert.strictEqual(lookupCalledForAnon, false, "Anonymous session must not trigger lookupHouseholdForUser()");
assert.strictEqual(state.household.parentUser, undefined, "Anonymous session must not write state.household.parentUser");
assert.strictEqual(state.isAuthenticated, false, "Anonymous session on empty storage must remain unauthenticated");
assert.strictEqual(state.isHouseholdConfigured, false, "Anonymous session on empty storage must remain unconfigured");
assert.strictEqual(state.householdSetupStep, 'auth', "Anonymous session on empty storage must stay on 'auth'");
assert.strictEqual(state.household.syncCode, '', "Anonymous session must not auto-bind to HERO-8842");
pass("Anonymous handleAuthUser() on empty storage stays on auth wall without binding parentUser or HERO-8842");

// TEST 12: Brand-new non-anonymous parent routes to 'choice' screen instead of HERO-8842
localStorage.clear();
persistentLink.clearSession();
store.loadState();
await firebaseAuth.handleAuthUser({
  uid: 'brand_new_google_uid_456',
  email: 'newparent@example.com',
  displayName: 'New Parent',
  isAnonymous: false
});
state = store.getState();
assert.strictEqual(state.isAuthenticated, true, "Brand-new Google parent must be authenticated");
assert.strictEqual(state.isHouseholdConfigured, false, "Brand-new Google parent must not have household configured yet");
assert.strictEqual(state.householdSetupStep, 'choice', "Brand-new Google parent must be routed to 'choice' screen");
assert.strictEqual(state.household.syncCode, '', "Brand-new Google parent must not be auto-bound to HERO-8842");
assert.strictEqual(state.household.parentUser?.uid, 'brand_new_google_uid_456', "Non-anonymous parentUser must be recorded");
assert.strictEqual(state.household.parentUser?.isAnonymous, false, "Non-anonymous parentUser must have isAnonymous=false");
pass("Brand-new non-anonymous parent routes to 'choice' screen without auto-binding HERO-8842");

// TEST 13: isExistingActiveHousehold() ignores anonymous parentUser and loadState() drops it
const anonOnlyState = {
  household: {
    syncCode: '',
    name: '',
    parentUser: { uid: 'anon_789', displayName: 'Parent Admin', isAnonymous: true },
    parents: [],
    parentEmails: []
  },
  heroes: [{ id: 'hero_1', name: 'Little Hero', points: 0, coins: 0, tokens: 0, xp: 0, level: 1, streak: 0 }],
  isHouseholdConfigured: false
};
assert.strictEqual(isExistingActiveHousehold(anonOnlyState), false, "isExistingActiveHousehold must return false for anonymous parentUser");

localStorage.clear();
localStorage.setItem(STORAGE_KEY, JSON.stringify(anonOnlyState));
store.loadState();
state = store.getState();
assert.strictEqual(state.isAuthenticated, false, "loadState with only anonymous parentUser must remain unauthenticated");
assert.strictEqual(state.isHouseholdConfigured, false, "loadState with only anonymous parentUser must remain unconfigured");
assert.strictEqual(state.householdSetupStep, 'auth', "loadState with only anonymous parentUser must stay on 'auth'");
assert.strictEqual(state.household.parentUser, undefined, "loadState must drop anonymous parentUser data");
pass("isExistingActiveHousehold() ignores anonymous parentUser and loadState() drops persisted anonymous parentUser");

// TEST 14: HouseholdLinkModal shows #auth-google-signin-btn for anonymous parentUser
initHouseholdModal();
store.unlockParentSession(); // the household window only opens for an unlocked parent
window.dispatchEvent({ type: 'open-household-modal' });
state = store.getState();
state.household.syncCode = 'HERO-1234';
state.household.parentUser = { uid: 'anon_modal_uid', displayName: 'Parent Admin', isAnonymous: true };
const modalHtmlAnon = renderHouseholdLinkModal();
assert(modalHtmlAnon.includes('auth-google-signin-btn'), "HouseholdLinkModal must show #auth-google-signin-btn when parentUser is anonymous");
assert(!modalHtmlAnon.includes('auth-signout-btn'), "HouseholdLinkModal must not show linked Sign Out card for anonymous parentUser");

state.household.parentUser = { uid: 'real_parent_uid', email: 'mom@example.com', displayName: 'Mom', isAnonymous: false };
const modalHtmlParent = renderHouseholdLinkModal();
assert(modalHtmlParent.includes('auth-signout-btn'), "HouseholdLinkModal must show linked parent card when parentUser is non-anonymous");
assert(!modalHtmlParent.includes('auth-google-signin-btn'), "HouseholdLinkModal must hide #auth-google-signin-btn when real parent is linked");
pass("HouseholdLinkModal keeps #auth-google-signin-btn visible for anonymous sessions and shows linked card for real parents");

// TEST 15: firebaseAuth.signOut() removes STORAGE_KEY (v10) so reload returns to auth wall
localStorage.clear();
localStorage.setItem(STORAGE_KEY, JSON.stringify({
  household: {
    syncCode: 'HERO-4321',
    name: 'The Smith Family',
    parentUser: { uid: 'real_parent_uid', email: 'mom@example.com', displayName: 'Mom', isAnonymous: false }
  },
  heroes: [{ id: 'hero_1', name: 'Leo', points: 50 }]
}));
assert.notStrictEqual(localStorage.getItem(STORAGE_KEY), null, "STORAGE_KEY must exist before signOut");
await firebaseAuth.signOut();
assert.strictEqual(localStorage.getItem(STORAGE_KEY), null, "firebaseAuth.signOut() must remove STORAGE_KEY (v10) from localStorage");
store.loadState();
state = store.getState();
assert.strictEqual(state.isAuthenticated, false, "Reload after signOut must be unauthenticated");
assert.strictEqual(state.isHouseholdConfigured, false, "Reload after signOut must be unconfigured");
assert.strictEqual(state.householdSetupStep, 'auth', "Reload after signOut must return to 'auth' wall");
pass("firebaseAuth.signOut() removes STORAGE_KEY (v10) and reload returns to the sign-in wall");

console.log(`\n=============================================`);
console.log(`ALL ${passedCount} AUTH & HOUSEHOLD RESTORATION TESTS PASSED!`);
console.log(`=============================================\n`);

process.exit(0);

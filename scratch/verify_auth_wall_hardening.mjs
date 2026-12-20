import './setup_mock_env.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { store, KID_AVATARS } from '../src/state/store.js';
import { firestoreSync } from '../src/services/firestoreSyncService.js';
import { setCallableForTest } from '../src/services/ledgerClient.js';
import { firebaseAuth } from '../src/services/firebaseAuthService.js';
import { renderLandingAuthModal, attachLandingAuthModalListeners } from '../src/components/LandingAuthModal.js';
import { Sound } from '../src/audio/sfx.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

// Prevent background Firebase onAuthStateChanged from mutating test state mid-suite
firebaseAuth.handleAuthUser = async () => {};

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) {
    console.log(`  ✅ PASS: ${msg}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${msg}`);
    failed++;
  }
}

// Guard against any browser alert() or prompt() calls during auth/join flows
let alertCalled = 0;
let promptCalled = 0;
globalThis.alert = () => { alertCalled++; };
globalThis.prompt = () => { promptCalled++; return null; };
if (globalThis.window) {
  globalThis.window.alert = globalThis.alert;
  globalThis.window.prompt = globalThis.prompt;
}

console.log('\n--- 1. Join input maxlength, helper copy, and Explorer palette ---');
store.state.isAuthenticated = false;
store.state.isHouseholdConfigured = false;
store.state.householdSetupStep = 'join';
store.state.household.syncCode = '';

const joinHtml = renderLandingAuthModal();
assert(joinHtml.includes('id="input-join-code"'), 'Join screen renders #input-join-code');
assert(joinHtml.includes('maxlength="20"'), '#input-join-code allows up to 20 characters (no 12-char truncation)');
assert(!joinHtml.includes('maxlength="12"'), '#input-join-code no longer enforces maxlength="12"');
assert(joinHtml.includes('HERO-8K4M9P2X') && joinHtml.includes('HERO-1234'), 'Join helper copy shows both 13-char and legacy 9-char examples');
// HERO-8842 is the retired shared household code: never advertise it on the public sign-in screen.
assert(!joinHtml.includes('HERO-8842'), 'Join helper copy does not advertise the retired shared code HERO-8842');
assert(!joinHtml.includes('rose-') && !joinHtml.includes('pink-') && !joinHtml.includes('purple-'), 'Join screen uses no rose, pink, or purple accents');

console.log('\n--- 2. initNewHousehold generates 13-character HERO-XXXXXXXX codes ---');
const origStartSync = firestoreSync.startSync;
const origPushState = firestoreSync.pushStateToCloud;
firestoreSync.startSync = () => {};
firestoreSync.pushStateToCloud = () => {};

const initResult = await store.initNewHousehold({
  familyName: 'The Explorer Family',
  childName: 'Leo',
  avatar: KID_AVATARS[0].url
});
assert(initResult?.success === true, 'initNewHousehold succeeds');
assert(
  typeof initResult?.syncCode === 'string' && /^HERO-[A-Z0-9]{8}$/.test(initResult.syncCode),
  `initNewHousehold generates 13-char HERO-XXXXXXXX code (got ${initResult?.syncCode})`
);
assert(store.state.household.syncCode === initResult.syncCode, 'store.state.household.syncCode matches generated 13-char code');

console.log('\n--- 3. firestoreSync.joinHousehold requireExisting checks (NOT_FOUND, TIMEOUT, existing 13-char & legacy 9-char) ---');
const origFetchDoc = firestoreSync._fetchHouseholdDoc;
setCallableForTest(async () => ({ joined: true, alreadyMember: false, role: 'member' }));
// joinHousehold clears this device's revocation flag with updateDoc after the lookup. Under Node
// Firestore points at an unreachable emulator (never the live project), where that write would
// wait forever, so record it instead.
const origUpdateDoc = firestoreSync._updateDoc;
const revocationWrites = [];
firestoreSync._updateDoc = async (ref, data) => { revocationWrites.push({ ref, data }); };
// A successful join also links the signed-in parent's session (a Firestore write); record it too.
const origEstablishLink = store.persistentLinkService?.establishPersistentLink;
const linkCalls = [];
if (store.persistentLinkService) {
  store.persistentLinkService.establishPersistentLink = async (args) => { linkCalls.push(args); return { success: true }; };
}

// Reset to unconfigured stranger state
store.state.isAuthenticated = false;
store.state.isHouseholdConfigured = false;
store.state.householdSetupStep = 'join';
store.state.household.syncCode = '';

// 3a. Nonexistent code -> NOT_FOUND without mutating state
firestoreSync._fetchHouseholdDoc = async () => ({ exists: () => false, data: () => null });
const notFoundRes = await firestoreSync.joinHousehold('HERO-99999999', { requireExisting: true, timeoutMs: 4000 });
assert(notFoundRes.success === false && notFoundRes.code === 'NOT_FOUND', `Missing doc returns NOT_FOUND (got ${notFoundRes.code})`);
assert(store.state.household.syncCode === '', 'NOT_FOUND does not mutate state.household.syncCode');
assert(store.state.isHouseholdConfigured === false, 'NOT_FOUND leaves isHouseholdConfigured false');

// 3a2. A code the rules would never accept (a "/" builds a broken path) is rejected before any lookup
let lookedUp = false;
firestoreSync._fetchHouseholdDoc = async () => { lookedUp = true; return { exists: () => false, data: () => null }; };
const slashRes = await firestoreSync.joinHousehold('HERO/../X', { requireExisting: true, timeoutMs: 4000 });
assert(slashRes.success === false && slashRes.code === 'INVALID_CODE' && !lookedUp, `Malformed code returns INVALID_CODE without a lookup (got ${slashRes.code})`);

// 3b. Timeout -> TIMEOUT without mutating state
firestoreSync._fetchHouseholdDoc = () => new Promise(() => {});
const timeoutRes = await firestoreSync.joinHousehold('HERO-8K4M9P2X', { requireExisting: true, timeoutMs: 60 });
assert(timeoutRes.success === false && timeoutRes.code === 'TIMEOUT', `Slow lookup returns TIMEOUT (got ${timeoutRes.code})`);
assert(store.state.household.syncCode === '', 'TIMEOUT does not mutate state.household.syncCode');
assert(store.state.isHouseholdConfigured === false, 'TIMEOUT leaves isHouseholdConfigured false');

// 3c. Existing 13-char code -> success
firestoreSync._fetchHouseholdDoc = async (code) => ({
  exists: () => code === 'HERO-8K4M9P2X',
  data: () => ({ householdName: 'The Starlight Family' })
});
firestoreSync.startSync = (code, cb) => {
  cb({ exists: () => true, data: () => ({ householdName: 'The Starlight Family' }) });
};
const valid13Res = await store.joinExistingHousehold('  hero-8k4m9p2x  ');
assert(valid13Res.success === true, '13-character whitespace-padded code connects to matching household');
assert(store.state.household.syncCode === 'HERO-8K4M9P2X', 'Normalized 13-char code is saved in store');
assert(!store.persistentLinkService || linkCalls.some((c) => c.householdCode === 'HERO-8K4M9P2X'), 'Join links the parent session to the joined household');
assert(revocationWrites.some((w) => w.ref?.path === 'households/HERO-8K4M9P2X'), 'Join clears this device\'s revocation on the joined household doc');
assert(store.state.isHouseholdConfigured === true && store.state.isAuthenticated === true, 'Valid join configures household and authenticates device');

// 3d. Legacy 9-char code -> backward-compatible success
store.state.isAuthenticated = false;
store.state.isHouseholdConfigured = false;
store.state.householdSetupStep = 'join';
store.state.household.syncCode = '';
firestoreSync._fetchHouseholdDoc = async (code) => ({
  exists: () => code === 'HERO-4321',
  data: () => ({ householdName: 'The Legacy Family' })
});
firestoreSync.startSync = (code, cb) => {
  cb({ exists: () => true, data: () => ({ householdName: 'The Legacy Family' }) });
};
const validLegacyRes = await store.joinExistingHousehold('hero-4321');
assert(validLegacyRes.success === true, 'Legacy 9-character HERO-XXXX code remains supported');
assert(store.state.household.syncCode === 'HERO-4321', 'Legacy 9-character code is preserved');

// 3e. store.joinExistingHousehold blocks ghost household on NOT_FOUND
store.state.isAuthenticated = false;
store.state.isHouseholdConfigured = false;
store.state.householdSetupStep = 'join';
store.state.household.syncCode = '';
firestoreSync._fetchHouseholdDoc = async () => ({ exists: () => false, data: () => null });
const blockedJoin = await store.joinExistingHousehold('HERO-NOPE1234');
assert(blockedJoin.success === false && blockedJoin.code === 'NOT_FOUND', 'store.joinExistingHousehold returns NOT_FOUND for missing household');
assert(store.state.isHouseholdConfigured === false, 'store.joinExistingHousehold keeps isHouseholdConfigured false on failure');
assert(store.state.isAuthenticated === false, 'store.joinExistingHousehold keeps isAuthenticated false on failure');
assert(store.state.householdSetupStep === 'join', 'store.joinExistingHousehold keeps user on join step');
assert(store.state.household.syncCode === '', 'store.joinExistingHousehold does not overwrite syncCode on failure');

firestoreSync._fetchHouseholdDoc = origFetchDoc;
setCallableForTest(null);
firestoreSync._updateDoc = origUpdateDoc;
if (store.persistentLinkService && origEstablishLink) store.persistentLinkService.establishPersistentLink = origEstablishLink;
firestoreSync.startSync = origStartSync;
firestoreSync.pushStateToCloud = origPushState;

console.log('\n--- 4. Join UI inline error banner, Retry button, and guarded Sound.fanfare() ---');
const origFanfare = Sound.fanfare;
const origJoinExisting = store.joinExistingHousehold.bind(store);
let fanfareCount = 0;
Sound.fanfare = () => { fanfareCount++; };

store.state.isAuthenticated = false;
store.state.isHouseholdConfigured = false;
store.state.householdSetupStep = 'join';
store.joinExistingHousehold = async () => ({
  success: false,
  code: 'NOT_FOUND',
  error: 'We could not find a household with that code.'
});

document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
const joinInput = document.getElementById('input-join-code');
joinInput.value = 'hero-8k4m9p2x';
const joinForm = document.getElementById('join-household-form');
await joinForm.dispatchEvent({ type: 'submit', preventDefault: () => {} });
await new Promise((r) => setTimeout(r, 0));

const joinErrorHtml = renderLandingAuthModal();
document.body.setMockHtml(joinErrorHtml);
attachLandingAuthModalListeners();
assert(joinErrorHtml.includes('id="join-error-banner"') && joinErrorHtml.includes('role="alert"'), 'Join failure renders inline alert banner');
assert(joinErrorHtml.includes('id="btn-join-retry"'), 'Join failure renders Retry button');
assert(document.querySelector('[data-join-error-message]')?.textContent === 'We could not find a household with that code.', 'Join error message is rendered via textContent');
assert(fanfareCount === 0, 'Sound.fanfare() does NOT play when join fails');
assert(alertCalled === 0, 'window.alert() is NEVER called on join errors');

store.joinExistingHousehold = origJoinExisting;
Sound.fanfare = origFanfare;

console.log('\n--- 5. Google sign-in errors avoid window.prompt()/showReward() and render inline banner with Retry & email fallback ---');
const stripJsComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const authServiceSource = stripJsComments(fs.readFileSync(path.join(REPO_ROOT, 'src/services/firebaseAuthService.js'), 'utf8'));
assert(!authServiceSource.includes('prompt('), 'firebaseAuthService.js never calls prompt()');
assert(!authServiceSource.includes('alert('), 'firebaseAuthService.js never calls alert()');

const landingModalSource = stripJsComments(fs.readFileSync(path.join(REPO_ROOT, 'src/components/LandingAuthModal.js'), 'utf8'));
assert(!landingModalSource.includes('alert('), 'LandingAuthModal.js never calls alert()');
assert(!landingModalSource.includes('prompt('), 'LandingAuthModal.js never calls prompt()');
assert(!landingModalSource.includes('bg-rose-') && !landingModalSource.includes('text-rose-'), 'LandingAuthModal.js uses Explorer Color Palette with no rose/pink classes');

const origSignIn = firebaseAuth.signInWithGoogle;
const origShowReward = store.showReward;
let showRewardCalls = 0;
store.showReward = () => { showRewardCalls++; };
firebaseAuth.signInWithGoogle = async () => {
  const err = new Error('Google sign-in isn\'t enabled for "preview.local" yet. Link your family with your email below or use a Family Sync Code.');
  err.code = 'auth/unauthorized-domain';
  err.allowEmailFallback = true;
  throw err;
};

store.state.isAuthenticated = false;
store.state.isHouseholdConfigured = false;
store.state.householdSetupStep = 'auth';
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
document.getElementById('auth-google-signin-btn').click();
await new Promise((r) => setTimeout(r, 0));

const authErrHtml = renderLandingAuthModal();
document.body.setMockHtml(authErrHtml);
attachLandingAuthModalListeners();
assert(authErrHtml.includes('id="auth-error-banner"') && authErrHtml.includes('role="alert"'), 'Auth wall renders inline error banner on Google sign-in failure');
assert(authErrHtml.includes('id="btn-auth-retry"'), 'Auth error banner includes Retry button');
assert(authErrHtml.includes('id="auth-error-try-email-btn"') && authErrHtml.includes('id="auth-error-use-code-btn"'), 'Auth error banner includes Try Email Sign-In and Use Sync Code recovery actions');
assert(promptCalled === 0, 'window.prompt() is never called on auth/unauthorized-domain');
assert(showRewardCalls === 0, 'store.showReward() is never called on auth wall sign-in error');

firebaseAuth.signInWithGoogle = origSignIn;
store.showReward = origShowReward;

console.log('\n--- 6. Avatar selection updates DOM directly without store.notify() and preserves typed drafts ---');
store.state.isAuthenticated = true;
store.state.isHouseholdConfigured = false;
store.state.householdSetupStep = 'create';
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();

const familyInput = document.getElementById('input-family-name');
const childInput = document.getElementById('input-child-name');
familyInput.value = 'The Starlight Explorers';
familyInput.dispatchEvent({ type: 'input', target: familyInput });
childInput.value = 'Milo';
childInput.dispatchEvent({ type: 'input', target: childInput });

let notifyCalls = 0;
const origNotify = store.notify;
store.notify = () => { notifyCalls++; };

const secondAvatar = KID_AVATARS[1];
const thirdAvatar = KID_AVATARS[2];
const btn2 = document.querySelector(`[data-avatar-url="${secondAvatar.url}"]`);
const btn3 = document.querySelector(`[data-avatar-url="${thirdAvatar.url}"]`);
btn2.click();
assert(btn2.className.includes('border-primary'), 'Clicking second avatar highlights it directly in DOM');
btn3.click();
assert(btn3.className.includes('border-primary'), 'Clicking third avatar highlights it directly in DOM');
assert(!btn2.className.includes('border-primary'), 'Previously selected avatar is unhighlighted in DOM');
assert(notifyCalls === 0, 'Clicking .landing-avatar-btn does NOT call store.notify()');
assert(familyInput.value === 'The Starlight Explorers', 'Typed family name is preserved after clicking avatars');
assert(childInput.value === 'Milo', 'Typed child name is preserved after clicking avatars');

const rerenderedCreateHtml = renderLandingAuthModal();
assert(rerenderedCreateHtml.includes('value="The Starlight Explorers"'), 'Family name draft survives subsequent render');
assert(rerenderedCreateHtml.includes('value="Milo"'), 'Child name draft survives subsequent render');

store.notify = origNotify;

// Drafts belong to the signed-in parent: once they sign out, the next person sees empty fields.
{
  const savedParent = store.state.household.parentUser;
  store.state.household.parentUser = { uid: 'parent_a', displayName: 'A', isAnonymous: false };
  renderLandingAuthModal();
  store.state.household.parentUser = undefined;
  const afterSignOut = renderLandingAuthModal();
  assert(!afterSignOut.includes('value="Milo"') && !afterSignOut.includes('value="The Starlight Explorers"'), 'Typed drafts are cleared after the parent signs out');
  store.state.household.parentUser = savedParent;
}

console.log(`\n=============================================`);
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================\n`);

process.exit(failed > 0 ? 1 : 0);

/**
 * scratch/verify_household_onboarding_validation.mjs
 *
 * Regression suite for household onboarding validation and code generation:
 * 1. #input-join-code accepts 13-character HERO-XXXXXXXX sync codes (maxlength="20")
 * 2. firestoreSync.joinHousehold() checks Firestore existence via getDoc with timeout
 *    before mutating state or stopping sync; rejects nonexistent docs and timeouts;
 *    accepts existing 13-char and legacy 4-digit codes
 * 3. store.joinExistingHousehold() defers local state mutations until joinHousehold()
 *    succeeds with isNew !== true
 * 4. LandingAuthModal shows inline error banner (no alert()) on join failure and
 *    disables #btn-join-family during submission
 * 5. LandingAuthModal preserves typed Family Name and First Child's Name across
 *    avatar clicks without calling store.notify() and escapes draft values
 * 6. HouseholdLinkModal removes res.isNew creation success message and rejects !res?.success
 * 7. store.initNewHousehold() generates 13-character HERO-XXXXXXXX high-entropy codes
 */

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Minimal deterministic browser mock
class LocalStorageMock {
  constructor() {
    this.data = {};
  }
  getItem(k) {
    return Object.prototype.hasOwnProperty.call(this.data, k) ? this.data[k] : null;
  }
  setItem(k, v) {
    this.data[k] = String(v);
  }
  removeItem(k) {
    delete this.data[k];
  }
  clear() {
    this.data = {};
  }
}

function makeClassList(initial = []) {
  const set = new Set(initial);
  return {
    add(...cls) { cls.forEach((c) => set.add(c)); },
    remove(...cls) { cls.forEach((c) => set.delete(c)); },
    contains(c) { return set.has(c); },
    toArray() { return [...set]; }
  };
}

function makeMockEl({ id = '', value = '', attrs = {}, classes = [], children = {} } = {}) {
  const listeners = {};
  const attrMap = { ...attrs };
  return {
    id,
    value,
    disabled: false,
    textContent: '',
    classList: makeClassList(classes),
    addEventListener(type, fn) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(fn);
    },
    async dispatch(type, event = {}) {
      const fns = listeners[type] || [];
      for (const fn of fns) {
        await fn({ preventDefault() {}, target: this, ...event });
      }
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(attrMap, name) ? attrMap[name] : null;
    },
    setAttribute(name, val) {
      attrMap[name] = String(val);
    },
    querySelector(sel) {
      return children[sel] || null;
    }
  };
}

let mockElementsById = {};
let mockQueryOne = {};
let mockQueryAll = {};
let alertCalls = 0;

global.localStorage = new LocalStorageMock();
global.alert = () => { alertCalls++; };
global.window = {
  location: { hostname: 'localhost', origin: 'http://localhost:3000' },
  addEventListener: () => {},
  dispatchEvent: () => {},
  matchMedia: () => ({ matches: false }),
  speechSynthesis: { cancel: () => {}, speak: () => {}, getVoices: () => [] }
};
global.document = {
  getElementById: (id) => mockElementsById[id] || null,
  querySelector: (sel) => mockQueryOne[sel] || null,
  querySelectorAll: (sel) => mockQueryAll[sel] || [],
  addEventListener: () => {},
  visibilityState: 'visible'
};

const { store, KID_AVATARS } = await import('../src/state/store.js');
const { firestoreSync, markQuotaExhaustedGlobal } = await import('../src/services/firestoreSyncService.js');
const { setCallableForTest } = await import('../src/services/ledgerClient.js');
const { renderLandingAuthModal, attachLandingAuthModalListeners } = await import('../src/components/LandingAuthModal.js');

// Keep writes local-only during tests
markQuotaExhaustedGlobal(24 * 60 * 60 * 1000);
store.setSyncService(firestoreSync);

console.log('\n🧪 --- Running Household Onboarding Validation & Code Generation Tests --- 🧪\n');

let passed = 0;
function pass(msg) {
  console.log(`  ✅ PASS: ${msg}`);
  passed++;
}

// =========================================================================
// TEST 1: LandingAuthModal #input-join-code accepts 13-character HERO-XXXXXXXX codes
// =========================================================================
{
  const state = store.getState();
  state.isAuthenticated = false;
  state.isHouseholdConfigured = false;
  state.householdSetupStep = 'join';

  const html = renderLandingAuthModal();
  const inputMatch = html.match(/<input[^>]*id="input-join-code"[^>]*>/);
  assert(inputMatch, '#input-join-code input must render on join step');
  assert(inputMatch[0].includes('maxlength="20"'), `#input-join-code must set maxlength="20", got: ${inputMatch[0]}`);
  assert(inputMatch[0].includes('placeholder="HERO-XXXXXXXX"'), '#input-join-code placeholder must show HERO-XXXXXXXX');
  assert(html.includes('HERO-XXXXXXXX'), 'Join screen example format must show HERO-XXXXXXXX');
  assert(!html.includes('maxlength="12"'), 'Join screen must not contain legacy maxlength="12"');
  pass('#input-join-code sets maxlength="20" and displays HERO-XXXXXXXX placeholder and example');
}

// =========================================================================
// TEST 2: firestoreSync.joinHousehold() rejects missing docs, timeouts, and errors
//         without mutating state.household.syncCode or calling stopSync()
// =========================================================================
{
  const origGetDoc = firestoreSync._getDoc;
  const origDoc = firestoreSync._doc;
  const origUpdateDoc = firestoreSync._updateDoc;
  const origEnsureAuth = firestoreSync._ensureAuthReady;
  const origStartSync = firestoreSync.startSync.bind(firestoreSync);
  const origStopSync = firestoreSync.stopSync.bind(firestoreSync);
  const origTimeout = firestoreSync._joinLookupTimeoutMs;

  let stopSyncCalls = 0;
  let startSyncCalls = 0;
  let getDocCalls = 0;
  firestoreSync._ensureAuthReady = async () => ({ uid: 'test_uid' });
  firestoreSync._doc = (_db, col, id) => ({ col, id });
  firestoreSync._updateDoc = async () => {};
  firestoreSync._getDoc = async () => {
    getDocCalls++;
    throw new Error('_getDoc must not be called during single-pass joinHousehold');
  };
  setCallableForTest(async () => ({ joined: true, alreadyMember: false, role: 'member' }));
  firestoreSync.stopSync = () => { stopSyncCalls++; };

  try {
    const state = store.getState();
    state.household.syncCode = 'HERO-EXISTING';

    // 2a. Nonexistent document
    firestoreSync.startSync = (_code, cb) => {
      startSyncCalls++;
      if (cb) cb({ exists: () => false, data: () => null }, null);
    };
    const missingRes = await firestoreSync.joinHousehold('HERO-TYPO9999');
    assert.strictEqual(missingRes.success, false, 'Missing Firestore doc must fail join');
    assert.strictEqual(missingRes.notFound, true, 'Missing Firestore doc must set notFound: true');
    assert(missingRes.error && missingRes.error.includes('HERO-TYPO9999'), 'Error message should mention attempted code');
    assert.strictEqual(state.household.syncCode, 'HERO-EXISTING', 'syncCode must NOT mutate on missing doc');
    assert.strictEqual(getDocCalls, 0, '_getDoc must not be called');
    pass('firestoreSync.joinHousehold() rejects nonexistent document without mutating state');

    // 2b. Timeout waiting for first snapshot
    firestoreSync._joinLookupTimeoutMs = 40;
    firestoreSync.startSync = () => {
      startSyncCalls++;
    };
    const timeoutRes = await firestoreSync.joinHousehold('HERO-SLOW1234');
    assert.strictEqual(timeoutRes.success, false, 'Timed out lookup must return success: false');
    assert(timeoutRes.error && /timed out/i.test(timeoutRes.error), 'Timeout must return explicit error message');
    assert.strictEqual(state.household.syncCode, 'HERO-EXISTING', 'syncCode must NOT mutate on timeout');
    assert.strictEqual(getDocCalls, 0, '_getDoc must not be called on timeout');
    pass('firestoreSync.joinHousehold() returns explicit error on lookup timeout without mutating state');

    // 2c. Valid 13-char code succeeds and mutates state only after verification
    firestoreSync._joinLookupTimeoutMs = 5000;
    stopSyncCalls = 0;
    startSyncCalls = 0;
    firestoreSync.startSync = (code, cb) => {
      startSyncCalls++;
      if (cb) {
        cb({
          exists: () => true,
          data: () => ({ householdName: code === 'HERO-ABCD2345' ? 'The Star Family' : `Family ${code}` })
        }, null);
      }
    };
    const ok13 = await firestoreSync.joinHousehold('HERO-ABCD2345');
    assert.strictEqual(ok13.success, true, 'Existing 13-char household must succeed');
    assert.strictEqual(ok13.isNew, false, 'Existing household must report isNew: false');
    assert.strictEqual(state.household.syncCode, 'HERO-ABCD2345', 'syncCode must update after doc existence is confirmed');
    assert.strictEqual(stopSyncCalls, 1, 'stopSync() should run once before subscribing');
    assert.strictEqual(startSyncCalls, 1, 'startSync() should subscribe once');
    assert.strictEqual(getDocCalls, 0, '_getDoc must not be called on valid join');
    pass('firestoreSync.joinHousehold() accepts verified 13-character HERO-ABCD2345 code');

    // 2d. Legacy 4-digit code still succeeds when doc exists
    const okLegacy = await firestoreSync.joinHousehold('HERO-4321');
    assert.strictEqual(okLegacy.success, true, 'Existing legacy 4-digit household must still succeed');
    assert.strictEqual(okLegacy.isNew, false, 'Legacy household must report isNew: false');
    assert.strictEqual(state.household.syncCode, 'HERO-4321', 'syncCode must update to legacy code');
    pass('firestoreSync.joinHousehold() preserves compatibility with legacy 4-digit codes (e.g. HERO-4321)');
  } finally {
    firestoreSync._getDoc = origGetDoc;
    firestoreSync._doc = origDoc;
    firestoreSync._updateDoc = origUpdateDoc;
    firestoreSync._ensureAuthReady = origEnsureAuth;
    firestoreSync.startSync = origStartSync;
    firestoreSync.stopSync = origStopSync;
    firestoreSync._joinLookupTimeoutMs = origTimeout;
    setCallableForTest(null);
  }
}

// =========================================================================
// TEST 3: store.joinExistingHousehold() defers state mutation and rejects failures / isNew
// =========================================================================
{
  const origJoin = firestoreSync.joinHousehold.bind(firestoreSync);
  try {
    const state = store.getState();
    state.household.syncCode = '';
    state.isAuthenticated = false;
    state.isHouseholdConfigured = false;
    state.householdSetupStep = 'join';
    state.activeView = 'dashboard';

    // 3a. syncService returns notFound
    firestoreSync.joinHousehold = async () => ({
      success: false,
      notFound: true,
      error: 'No household found'
    });
    const res1 = await store.joinExistingHousehold('HERO-NOPE1234');
    assert.strictEqual(res1.success, false, 'joinExistingHousehold must fail when syncService returns notFound');
    assert.strictEqual(state.household.syncCode, '', 'syncCode must remain unchanged on failed join');
    assert.strictEqual(state.isAuthenticated, false, 'isAuthenticated must remain false on failed join');
    assert.strictEqual(state.isHouseholdConfigured, false, 'isHouseholdConfigured must remain false on failed join');
    assert.strictEqual(state.householdSetupStep, 'join', 'householdSetupStep must remain "join" on failed join');

    // 3b. syncService returns isNew: true (defensive guard)
    firestoreSync.joinHousehold = async () => ({
      success: true,
      isNew: true
    });
    const res2 = await store.joinExistingHousehold('HERO-NEW99999');
    assert.strictEqual(res2.success, false, 'joinExistingHousehold must reject responses with isNew === true');
    assert.strictEqual(state.household.syncCode, '', 'syncCode must remain unchanged when isNew === true');
    assert.strictEqual(state.isAuthenticated, false, 'isAuthenticated must remain false when isNew === true');
    assert.strictEqual(state.isHouseholdConfigured, false, 'isHouseholdConfigured must remain false when isNew === true');
    assert.strictEqual(state.householdSetupStep, 'join', 'householdSetupStep must remain "join" when isNew === true');
    pass('store.joinExistingHousehold() rejects failed and isNew joins without mutating onboarding state');
  } finally {
    firestoreSync.joinHousehold = origJoin;
  }
}

// =========================================================================
// TEST 4: LandingAuthModal join form uses inline error banner (no alert())
//         and disables #btn-join-family during submission
// =========================================================================
{
  const origJoin = firestoreSync.joinHousehold.bind(firestoreSync);
  let resolvePendingJoin;
  try {
    const state = store.getState();
    state.isAuthenticated = false;
    state.isHouseholdConfigured = false;
    state.householdSetupStep = 'join';
    alertCalls = 0;

    firestoreSync.joinHousehold = () => new Promise((resolve) => {
      resolvePendingJoin = resolve;
    });

    const joinForm = makeMockEl({ id: 'join-household-form' });
    const joinInput = makeMockEl({ id: 'input-join-code', value: 'HERO-TYPO9999' });
    const joinBtn = makeMockEl({ id: 'btn-join-family' });
    const joinErrorSpan = makeMockEl();

    mockElementsById = {
      'join-household-form': joinForm,
      'input-join-code': joinInput,
      'btn-join-family': joinBtn
    };
    mockQueryOne = { '[data-join-error-message]': joinErrorSpan };
    mockQueryAll = {};

    attachLandingAuthModalListeners();

    const submitPromise = joinForm.dispatch('submit');
    assert.strictEqual(joinBtn.disabled, true, '#btn-join-family must be disabled while join is in flight');
    const loadingHtml = renderLandingAuthModal();
    assert(loadingHtml.includes('id="btn-join-family"') && loadingHtml.includes('disabled'), 'Rendered join button must be disabled while loading');

    resolvePendingJoin({ success: false, notFound: true, error: 'Household HERO-TYPO9999 not found.' });
    await submitPromise;

    assert.strictEqual(alertCalls, 0, 'LandingAuthModal must NOT call blocking alert() on join failure');
    const errorHtml = renderLandingAuthModal();
    assert(errorHtml.includes('data-join-error-message="true"'), 'Inline join error banner must render on failure');
    assert(errorHtml.includes('Household HERO-TYPO9999 not found.'), 'Inline join error banner must display failure message');
    assert(errorHtml.includes('value="HERO-TYPO9999"'), 'Join input should retain attempted code for easy correction');
    pass('LandingAuthModal disables #btn-join-family during submit and renders inline error banner without alert()');
  } finally {
    firestoreSync.joinHousehold = origJoin;
  }
}

// =========================================================================
// TEST 5: LandingAuthModal avatar click preserves inputs and does NOT call store.notify()
// =========================================================================
{
  const state = store.getState();
  state.isAuthenticated = false;
  state.isHouseholdConfigured = false;
  state.householdSetupStep = 'create';

  let notifyCount = 0;
  const unsub = store.subscribe(() => { notifyCount++; });

  const familyInput = makeMockEl({ id: 'input-family-name', value: 'The "Sky" <Heroes>' });
  const childInput = makeMockEl({ id: 'input-child-name', value: 'Milo & Luna' });

  const check0 = makeMockEl({ classes: ['landing-avatar-check'] });
  const check1 = makeMockEl({ classes: ['landing-avatar-check', 'hidden'] });
  const btn0 = makeMockEl({
    attrs: { 'data-avatar-url': KID_AVATARS[0].url, 'aria-pressed': 'true' },
    classes: ['landing-avatar-btn', 'border-primary', 'bg-primary/20', 'scale-105', 'shadow-md', 'ring-2', 'ring-primary/50'],
    children: { '.landing-avatar-check': check0 }
  });
  const btn1 = makeMockEl({
    attrs: { 'data-avatar-url': KID_AVATARS[1].url, 'aria-pressed': 'false' },
    classes: ['landing-avatar-btn', 'border-surface-container-highest', 'bg-surface-container-high', 'hover:border-surface-bright'],
    children: { '.landing-avatar-check': check1 }
  });

  mockElementsById = {
    'input-family-name': familyInput,
    'input-child-name': childInput
  };
  mockQueryOne = {};
  mockQueryAll = { '.landing-avatar-btn': [btn0, btn1] };

  attachLandingAuthModalListeners();

  // Simulate typing into both inputs
  await familyInput.dispatch('input');
  await childInput.dispatch('input');

  // Click second starter avatar
  await btn1.dispatch('click');

  assert.strictEqual(notifyCount, 0, 'Clicking .landing-avatar-btn must NOT call store.notify()');
  assert.strictEqual(familyInput.value, 'The "Sky" <Heroes>', 'Family Name input value must remain intact');
  assert.strictEqual(childInput.value, 'Milo & Luna', 'Child Name input value must remain intact');
  assert.strictEqual(btn1.classList.contains('border-primary'), true, 'Clicked avatar must gain active border-primary class');
  assert.strictEqual(btn0.classList.contains('border-primary'), false, 'Previous avatar must lose active border-primary class');
  assert.strictEqual(check1.classList.contains('hidden'), false, 'Clicked avatar checkmark must become visible');
  assert.strictEqual(check0.classList.contains('hidden'), true, 'Previous avatar checkmark must become hidden');

  // Also verify re-render escapes and preserves draft values
  const rerendered = renderLandingAuthModal();
  assert(rerendered.includes('value="The &quot;Sky&quot; &lt;Heroes&gt;"'), 'Draft family name must be preserved and HTML-escaped on re-render');
  assert(rerendered.includes('value="Milo &amp; Luna"'), 'Draft child name must be preserved and HTML-escaped on re-render');

  unsub();
  pass('Avatar click updates selection in place without store.notify() and preserves escaped draft inputs');
}

// =========================================================================
// TEST 6: HouseholdLinkModal no longer celebrates res.isNew creation
// =========================================================================
{
  const modalSource = fs.readFileSync(path.join(REPO_ROOT, 'src/components/HouseholdLinkModal.js'), 'utf8');
  assert(!modalSource.includes('Created new Household Cloud Sync'), 'HouseholdLinkModal must not show new-household creation message on join');
  assert(modalSource.includes('res?.success && !res.isNew'), 'HouseholdLinkModal must reject !res?.success and res.isNew');
  pass('HouseholdLinkModal rejects missing households and removes res.isNew creation message');
}

// =========================================================================
// TEST 7: store.initNewHousehold() generates 13-character high-entropy codes
// =========================================================================
{
  const origStartSync = firestoreSync.startSync.bind(firestoreSync);
  const origPush = firestoreSync.pushStateToCloud.bind(firestoreSync);
  firestoreSync.startSync = () => {};
  firestoreSync.pushStateToCloud = () => {};
  try {
    const res = await store.initNewHousehold({
      familyName: 'The Rocket Family',
      childName: 'Nova',
      avatar: KID_AVATARS[1].url
    });
    assert.strictEqual(res.success, true, 'initNewHousehold must succeed');
    assert.strictEqual(res.syncCode.length, 13, `initNewHousehold sync code must be 13 chars, got ${res.syncCode.length} (${res.syncCode})`);
    assert(/^HERO-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/.test(res.syncCode), `syncCode must match HERO- + 8-char unambiguous alphabet, got ${res.syncCode}`);
    assert.strictEqual(store.getState().household.syncCode, res.syncCode, 'State household.syncCode must match returned code');
    pass(`store.initNewHousehold() generates 13-character high-entropy code (${res.syncCode})`);
  } finally {
    firestoreSync.startSync = origStartSync;
    firestoreSync.pushStateToCloud = origPush;
  }
}

console.log(`\n=============================================`);
console.log(`ALL ${passed} HOUSEHOLD ONBOARDING VALIDATION TESTS PASSED!`);
console.log(`=============================================\n`);

process.exit(0);

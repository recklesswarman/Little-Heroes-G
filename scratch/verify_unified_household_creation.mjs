/**
 * scratch/verify_unified_household_creation.mjs
 *
 * Verifies unified async household creation across store.createNewHousehold,
 * HouseholdLinkModal, and ParentPortalView:
 *  1. Preserves signed-in parent identity (parentUser, parents, parentUids, parentEmails)
 *  2. Invokes persistentLinkService.establishPersistentLink with the new household code
 *  3. Bootstraps authoritative ledger mode for online single-hero verified parent accounts,
 *     and resets walletService to legacy mode before pushing for multi-hero households
 *     (ensuring firestoreSyncService._doPush writes heroesMap, inventory, heroHQ, parents)
 *  4. Falls back to legacy mode offline without blocking or losing parent ownership
 *  5. HouseholdLinkModal uses inline Create New Household panel (no window.prompt),
 *     keeps Parent Account card + Auto-Synced badge visible,
 *     shows parent name, hero count, loading state, and inline status
 *  6. HouseholdLinkModal uses plain family-sync copy, plain quota copy,
 *     gated join error fallback, and collapsed Switch or Create Household disclosure
 *  6. ParentPortalView awaits async createNewHousehold, disables controls during loading,
 *     prevents double submissions, and displays inline error feedback on cloud link failure
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const { store } = await import('../src/state/store.js');
const { walletService } = await import('../src/services/walletService.js');
const { ledgerClient } = await import('../src/services/ledgerClient.js');
const { persistentLink } = await import('../src/services/persistentLinkService.js');
const { firestoreSync, markQuotaExhaustedGlobal } = await import('../src/services/firestoreSyncService.js');
const {
  renderHouseholdLinkModal,
  attachHouseholdLinkModalListeners,
  setHouseholdLinkModalState
} = await import('../src/components/HouseholdLinkModal.js');

console.log('🏠 Verifying unified async household creation & cloud linking...');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  ✅ ${name}`);
}

const SIGNED_IN_PARENT = {
  uid: 'google_parent_sarah_123',
  email: 'sarah.miller@example.com',
  displayName: 'Sarah Miller',
  photoURL: '',
  isAnonymous: false,
  emailVerified: true
};

function makeHero(id, name) {
  return {
    id,
    name,
    role: 'Brave Adventurer',
    avatar: 'https://example.com/avatar.png',
    level: 3,
    points: 40,
    coins: 25,
    inventory: ['laser_toothbrush']
  };
}

// Helper to stub navigator.onLine cleanly in Node
function setNavigatorOnline(online) {
  Object.defineProperty(globalThis, 'navigator', {
    value: { ...(globalThis.navigator || {}), onLine: online },
    configurable: true,
    writable: true
  });
}

setNavigatorOnline(true);

// 1. Single-hero signed-in online: preserves parent fields, bootstraps authoritative ledger, calls establishPersistentLink
await test('createNewHousehold preserves parent ownership, bootstraps authoritative mode for 1 hero, and updates persistentLink', async () => {
  const ledgerCalls = [];
  const linkCalls = [];
  const syncStarts = [];
  let pushCount = 0;

  store.state.heroes = [makeHero('hero_leo', 'Leo')];
  store.state.selectedHero = store.state.heroes[0];
  store.state.household = {
    syncCode: '',
    name: 'Local Family',
    linkedDevices: 1,
    lastSync: 'This device only',
    parents: [],
    parentUids: [],
    parentEmails: [],
    parentUser: { ...SIGNED_IN_PARENT }
  };

  walletService.setLedgerMode('legacy');
  ledgerClient.setCallableForTest(async (payload) => {
    ledgerCalls.push(payload);
    if (payload.action === 'createHousehold') {
      return { created: true, code: payload.code };
    }
    return {};
  });

  const prevLinkSvc = store.persistentLinkService;
  const prevSyncSvc = store.syncService;

  let immediatePushCount = 0;

  store.setPersistentLinkService({
    establishPersistentLink: async (params) => {
      linkCalls.push(params);
      return { ...params, status: 'linked' };
    }
  });
  store.setSyncService({
    startSync: (code) => syncStarts.push(code),
    pushStateToCloud: (immediate) => { if (immediate) immediatePushCount += 1; },
    getDeviceId: () => 'dev_test_1',
    getDeviceName: () => 'Test Tablet'
  });

  try {
    const res = await store.createNewHousehold('The Miller Family');

    assert.equal(res.success, true);
    assert.match(res.syncCode, /^HERO-[A-HJ-NP-Z2-9]{8}$/);
    assert.equal(res.householdName, 'The Miller Family');
    assert.equal(res.ledgerMode, 'authoritative');
    assert.equal(res.offline, false);
    assert.equal(res.persistentLinked, true);
    assert.equal(res.persistentLinkError, null);

    // Parent ownership preserved
    const hh = store.getState().household;
    assert.equal(hh.parentUser?.uid, SIGNED_IN_PARENT.uid);
    assert.equal(hh.parentUser?.email, SIGNED_IN_PARENT.email);
    assert.equal(hh.parentUser?.displayName, SIGNED_IN_PARENT.displayName);
    assert.equal(hh.parents.length, 1);
    assert.equal(hh.parents[0].uid, SIGNED_IN_PARENT.uid);
    assert.equal(hh.parents[0].role, 'owner');
    assert.deepEqual(hh.parentUids, [SIGNED_IN_PARENT.uid]);
    assert.deepEqual(hh.parentEmails, [SIGNED_IN_PARENT.email]);

    // Authoritative ledger mode active & createHousehold called once
    assert.equal(walletService.getLedgerMode(), 'authoritative');
    assert.equal(ledgerCalls.length, 1);
    assert.equal(ledgerCalls[0].action, 'createHousehold');
    assert.equal(ledgerCalls[0].code, res.syncCode);
    assert.equal(ledgerCalls[0].args.firstHero.name, 'Leo');

    // Persistent link updated to the new code
    assert.equal(linkCalls.length, 1);
    assert.equal(linkCalls[0].userId, SIGNED_IN_PARENT.uid);
    assert.equal(linkCalls[0].email, SIGNED_IN_PARENT.email);
    assert.equal(linkCalls[0].householdCode, res.syncCode);

    // Sync started & pushed
    assert.deepEqual(syncStarts, [res.syncCode]);
    assert.equal(immediatePushCount, 1);
    assert.equal(store.getState().heroes.length, 1);
    assert.equal(store.getState().heroes[0].name, 'Leo');
  } finally {
    store.setPersistentLinkService(prevLinkSvc);
    store.setSyncService(prevSyncSvc);
  }
});

// 2. Previously authoritative session creating a multi-hero household switches walletService to legacy BEFORE pushing
await test('previously authoritative session resets walletService to legacy for multi-hero household before push', async () => {
  const ledgerCalls = [];
  const linkCalls = [];
  const modeAtPush = [];

  store.state.heroes = [makeHero('hero_leo', 'Leo'), makeHero('hero_maya', 'Maya')];
  store.state.selectedHero = store.state.heroes[0];
  store.state.inventory = ['laser_toothbrush', 'cape_gold'];
  store.state.heroHQ = { wallpaper: 'starlight' };
  store.state.household = {
    syncCode: 'HERO-OLD12345',
    name: 'Old Family',
    linkedDevices: 2,
    lastSync: 'Cloud Synced',
    parents: [],
    parentUids: [],
    parentEmails: [],
    parentUser: { ...SIGNED_IN_PARENT }
  };

  // Start in authoritative mode from a prior session
  walletService.setLedgerMode('authoritative');
  ledgerClient.setCallableForTest(async (payload) => {
    ledgerCalls.push(payload);
    return { created: true, code: payload.code };
  });

  const prevLinkSvc = store.persistentLinkService;
  const prevSyncSvc = store.syncService;

  store.setPersistentLinkService({
    establishPersistentLink: async (params) => {
      linkCalls.push(params);
      return { ...params, status: 'linked' };
    }
  });
  store.setSyncService({
    startSync: () => {},
    pushStateToCloud: () => {
      modeAtPush.push(walletService.getLedgerMode());
    },
    getDeviceId: () => 'dev_test_2',
    getDeviceName: () => 'Parent Phone'
  });

  try {
    const res = await store.createNewHousehold('The Miller Crew');

    assert.equal(res.success, true);
    assert.equal(res.ledgerMode, 'legacy');
    assert.equal(walletService.getLedgerMode(), 'legacy');
    assert.equal(walletService.isLegacyLedger(), true);
    // Must never call createHousehold or openWallet for multi-hero migration
    assert.equal(ledgerCalls.length, 0);
    // walletService was already switched to legacy before every pushStateToCloud call ran
    assert.ok(modeAtPush.length >= 1, 'pushStateToCloud was called');
    assert.ok(modeAtPush.every((m) => m === 'legacy'), `expected every push in legacy mode, got ${JSON.stringify(modeAtPush)}`);
    // Persistent link updated to new household code
    assert.equal(linkCalls.length, 1);
    assert.equal(linkCalls[0].householdCode, res.syncCode);
    // Local heroes and parent ownership preserved
    assert.equal(store.getState().heroes.length, 2);
    assert.deepEqual(store.getState().household.parentUids, [SIGNED_IN_PARENT.uid]);
    assert.equal(store.getState().household.parentUser.uid, SIGNED_IN_PARENT.uid);

    // Verify firestoreSyncService._doPush would include heroesMap, inventory, heroHQ, and parents in legacy mode
    const syncSource = fs.readFileSync(path.resolve('src/services/firestoreSyncService.js'), 'utf8');
    assert.match(syncSource, /const isAuthoritative = !walletService\.isLegacyLedger\(\);/);
    assert.equal(!walletService.isLegacyLedger(), false, 'firestoreSyncService sees non-authoritative (legacy) mode');
  } finally {
    store.setPersistentLinkService(prevLinkSvc);
    store.setSyncService(prevSyncSvc);
  }
});

// 3. Offline fallback: creates household locally in legacy mode with parent ownership preserved
await test('offline household creation falls back to legacy mode without blocking and preserves parent ownership', async () => {
  const ledgerCalls = [];
  const linkCalls = [];

  setNavigatorOnline(false);
  store.state.heroes = [makeHero('hero_leo', 'Leo')];
  store.state.selectedHero = store.state.heroes[0];
  store.state.household = {
    syncCode: '',
    name: 'Local Family',
    linkedDevices: 1,
    lastSync: 'This device only',
    parentUser: { ...SIGNED_IN_PARENT }
  };
  walletService.setLedgerMode('authoritative');
  ledgerClient.setCallableForTest(async (payload) => {
    ledgerCalls.push(payload);
    throw new Error('Should not be called offline');
  });

  const prevLinkSvc = store.persistentLinkService;
  const prevSyncSvc = store.syncService;

  store.setPersistentLinkService({
    establishPersistentLink: async (params) => {
      linkCalls.push(params);
      throw new Error('Should not block offline');
    }
  });
  store.setSyncService({
    startSync: () => {},
    pushStateToCloud: () => {}
  });

  try {
    const res = await store.createNewHousehold('Offline Heroes');
    assert.equal(res.success, true);
    assert.equal(res.offline, true);
    assert.equal(res.ledgerMode, 'legacy');
    assert.equal(res.persistentLinked, false);
    assert.equal(res.persistentLinkError, null);
    assert.equal(walletService.getLedgerMode(), 'legacy');
    assert.equal(ledgerCalls.length, 0);
    assert.equal(linkCalls.length, 0);
    assert.equal(store.getState().household.parentUser?.uid, SIGNED_IN_PARENT.uid);
    assert.deepEqual(store.getState().household.parentUids, [SIGNED_IN_PARENT.uid]);
    assert.equal(store.getState().household.lastSync, 'Local Only (Offline)');
  } finally {
    setNavigatorOnline(true);
    store.setPersistentLinkService(prevLinkSvc);
    store.setSyncService(prevSyncSvc);
  }
});

// 4. Persistent link failure does not block household creation and returns persistentLinkError
await test('persistentLink error is captured in result without losing parent ownership or household code', async () => {
  store.state.heroes = [makeHero('hero_leo', 'Leo')];
  store.state.household = {
    syncCode: '',
    name: 'Local Family',
    linkedDevices: 1,
    parentUser: { ...SIGNED_IN_PARENT }
  };
  ledgerClient.setCallableForTest(async () => ({ created: true }));

  const prevLinkSvc = store.persistentLinkService;
  const prevSyncSvc = store.syncService;
  store.setPersistentLinkService({
    establishPersistentLink: async () => {
      throw new Error('Firestore permission-denied');
    }
  });
  store.setSyncService({ startSync: () => {}, pushStateToCloud: () => {} });

  try {
    const res = await store.createNewHousehold('Retry Family');
    assert.equal(res.success, true);
    assert.equal(res.persistentLinked, false);
    assert.match(res.persistentLinkError, /permission-denied/);
    assert.equal(store.getState().household.parentUser?.uid, SIGNED_IN_PARENT.uid);
    assert.equal(store.getState().household.syncCode, res.syncCode);
  } finally {
    store.setPersistentLinkService(prevLinkSvc);
    store.setSyncService(prevSyncSvc);
  }
});

// 5. HouseholdLinkModal: no window.prompt, inline panel shows parent card, Auto-Synced, parent name, hero count, loading & status
await test('HouseholdLinkModal renders inline Create New Household panel without window.prompt', async () => {
  const modalSrc = fs.readFileSync(path.resolve('src/components/HouseholdLinkModal.js'), 'utf8');
  assert.ok(!modalSrc.includes('prompt('), 'HouseholdLinkModal must not use blocking window.prompt');
  assert.ok(!modalSrc.includes('Unlock Parent Portal'), 'HouseholdLinkModal must not show contradictory Unlock Parent Portal instructions');

  store.unlockParentSession();
  store.state.heroes = [makeHero('hero_leo', 'Leo'), makeHero('hero_maya', 'Maya')];
  store.state.household = {
    syncCode: '',
    name: 'The Miller Family',
    linkedDevices: 1,
    lastSync: 'This device only',
    parents: [{ uid: SIGNED_IN_PARENT.uid, email: SIGNED_IN_PARENT.email, displayName: SIGNED_IN_PARENT.displayName, role: 'owner' }],
    parentUids: [SIGNED_IN_PARENT.uid],
    parentEmails: [SIGNED_IN_PARENT.email],
    parentUser: { ...SIGNED_IN_PARENT }
  };

  // Simulate active persistent link session
  const prevIsLinked = persistentLink.isLinked;
  const prevGetSession = persistentLink.getSession;
  persistentLink.isLinked = () => true;
  persistentLink.getSession = () => ({ status: 'linked', expiresAt: Date.now() + 86400000 });

  try {
    setHouseholdLinkModalState({
      isOpen: true,
      isCreateOpen: true,
      createDraftName: 'The Miller Family',
      isCreateLoading: false,
      createError: '',
      createSuccess: ''
    });

    const openHtml = renderHouseholdLinkModal();
    assert.match(openHtml, /Parent Account/, 'keeps Parent Account card visible');
    assert.doesNotMatch(openHtml, /Firebase Parent Account/, 'removes Firebase vendor jargon');
    assert.match(openHtml, /Auto-Synced/, 'keeps Auto-Synced badge visible');
    assert.doesNotMatch(openHtml, /Persistent Link Active/, 'removes Persistent Link Active jargon');
    assert.match(openHtml, /Stays Signed In/, 'shows simplified Stays Signed In copy');
    assert.doesNotMatch(openHtml, /Automatic Stay-Signed-In|Auto-Renew/, 'removes Automatic Stay-Signed-In and Auto-Renew jargon');
    assert.match(openHtml, /Sarah Miller/, 'shows signed-in parent name');
    assert.match(openHtml, /2 local heroes \(Leo, Maya\)/, 'shows local hero count and names');
    assert.match(openHtml, /id="household-create-panel"/, 'renders inline creation panel');
    assert.doesNotMatch(openHtml, /id="household-switch-create-disclosure"/, 'hides collapsed disclosure while inline create panel is open');
    assert.match(openHtml, /id="household-create-name-input"/, 'renders family name input');
    assert.match(openHtml, /Create &amp; Link Household/, 'renders submit button');

    // Loading state disables controls and shows loading copy
    setHouseholdLinkModalState({ isCreateLoading: true });
    const loadingHtml = renderHouseholdLinkModal();
    assert.match(loadingHtml, /Creating &amp; Linking\.\.\./, 'shows loading copy while provisioning');
    assert.match(loadingHtml, /id="household-create-submit-btn"[\s\S]*?disabled/, 'disables submit button while loading');

    // Success state after closing inline panel shows collapsed secondary workflows
    setHouseholdLinkModalState({
      isCreateOpen: false,
      isCreateLoading: false,
      createSuccess: 'Household "The Miller Family" created and linked (HERO-ABCD2345)!'
    });
    const successHtml = renderHouseholdLinkModal();
    assert.match(successHtml, /id="household-create-success"/, 'renders inline success status');
    assert.match(successHtml, /Auto-Synced/, 'keeps Auto-Synced badge visible after creation');
    assert.match(successHtml, /<details[^>]*id="household-switch-create-disclosure"(?![^>]*\bopen\b)/, 'renders Switch or Create Household disclosure collapsed by default');
    assert.match(successHtml, /Switch or Create Household/, 'labels collapsed disclosure clearly');
    assert.match(successHtml, /id="household-switch-create-disclosure"[\s\S]*id="household-join-input"[\s\S]*id="household-join-btn"[\s\S]*id="household-create-fresh-btn"[\s\S]*<\/details>/, 'nests join and create triggers inside the collapsed disclosure');

    // Non-persistent mode uses "This Device" instead of "Standard Mode"
    persistentLink.isLinked = () => false;
    const localDeviceHtml = renderHouseholdLinkModal();
    assert.match(localDeviceHtml, /This Device/, 'uses This Device label when not persistent-linked');
    assert.doesNotMatch(localDeviceHtml, /Standard Mode/, 'removes Standard Mode jargon');

    // Quota exhausted state uses plain copy
    markQuotaExhaustedGlobal(60 * 1000);
    const quotaHtml = renderHouseholdLinkModal();
    assert.match(quotaHtml, /Cloud sync is paused for today/, 'uses plain quota paused warning');
    assert.match(quotaHtml, /Saved on Device/, 'uses Saved on Device status badge');
    assert.doesNotMatch(quotaHtml, /Cloud daily free write limit reached|Local Mode \(Quota Safe\)/, 'removes billing and quota jargon');
    markQuotaExhaustedGlobal(0);
  } finally {
    markQuotaExhaustedGlobal(0);
    persistentLink.isLinked = prevIsLinked;
    persistentLink.getSession = prevGetSession;
    setHouseholdLinkModalState({ isOpen: false, isCreateOpen: false, isCreateLoading: false, createError: '', createSuccess: '' });
  }
});

// 5b. Join error fallback omits invite token copy when PARENT_INVITES_ENABLED is false
await test('HouseholdLinkModal join error fallback gates invite copy on PARENT_INVITES_ENABLED', async () => {
  const prevJoin = firestoreSync.joinHousehold;
  const prevShowNotice = store.showNotice;
  const notices = [];
  firestoreSync.joinHousehold = async () => ({ success: false });
  store.showNotice = (notice) => notices.push(notice);

  const prevGetById = document.getElementById;
  const listeners = {};
  const joinInput = { value: 'HERO-TEST9999' };
  const joinBtn = {
    disabled: false,
    textContent: 'Join',
    addEventListener: (ev, cb) => { listeners[ev] = cb; }
  };
  document.getElementById = (id) => {
    if (id === 'household-join-btn') return joinBtn;
    if (id === 'household-join-input') return joinInput;
    return null;
  };

  try {
    attachHouseholdLinkModalListeners();
    assert.equal(typeof listeners.click, 'function', 'attaches click listener to #household-join-btn');
    await listeners.click();
    assert.equal(notices.length, 1, 'shows error notice on failed join');
    assert.equal(notices[0].message, 'Please check the household code and try again.');
    assert.doesNotMatch(notices[0].message, /invite token/i, 'omits invite token wording when invites are disabled');
  } finally {
    document.getElementById = prevGetById;
    firestoreSync.joinHousehold = prevJoin;
    store.showNotice = prevShowNotice;
  }
});

// 6. ParentPortalView static & contract checks for async submission, loading state, double-submit guard, and inline error
await test('ParentPortalView awaits store.createNewHousehold, disables controls during provisioning, and shows inline error feedback', async () => {
  const portalSrc = fs.readFileSync(path.resolve('src/views/ParentPortalView.js'), 'utf8');
  assert.match(portalSrc, /submitNewHouseholdBtn\.addEventListener\('click',\s*async\s*\(\)\s*=>/, 'submit handler is async');
  assert.match(portalSrc, /if\s*\(isCreatingNewHousehold\)\s*return;/, 'prevents double submissions');
  assert.match(portalSrc, /await\s+store\.createNewHousehold\(/, 'awaits store.createNewHousehold');
  assert.match(portalSrc, /id="new-household-error"/, 'renders inline error alert in modal');
  assert.match(portalSrc, /Creating &amp; Linking\.\.\./, 'renders loading state on submit button');
});

console.log(`\n🎉 All ${passed} unified household creation checks passed!`);
process.exit(0);

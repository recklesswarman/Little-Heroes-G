/**
 * scratch/verify_local_first_household_cloud_linking.mjs
 *
 * Verifies local-first household commit and non-blocking background cloud linking:
 *  1. provisionHousehold writes little_heroes_adventure_master_v10 BEFORE stitch_persistent_link_session
 *     and completes in < 500 ms even when createHousehold and Firestore writes stall indefinitely.
 *  2. persistentLinkService tracks pending -> linked transitions, retries immediately on online/heartbeat
 *     without waiting for the 30-minute slide throttle, and never rotates refreshToken.
 *  3. Reloading with a pending session resumes cloud linking without rotating refreshToken.
 *  4. Background Firestore permission-denied clears the local link session and surfaces an actionable notice.
 *  5. LandingAuthModal #btn-launch-family sets aria-busy="true", recovers with #launch-family-error on error,
 *     and renders #handoff-cloud-sync-pill with #handoff-retry-cloud-link-btn on Family Handoff.
 *  6. HouseholdLinkModal and ParentPortalView render inline pending/failed status with retry buttons.
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';

const { store } = await import('../src/state/store.js');
const { householdProvisionerConfig } = await import('../src/state/householdProvisioner.js');
const { walletService } = await import('../src/services/walletService.js');
const { ledgerClient } = await import('../src/services/ledgerClient.js');
const { persistentLink } = await import('../src/services/persistentLinkService.js');
const {
  renderLandingAuthModal,
  attachLandingAuthModalListeners,
  setLandingAuthUiState,
  resetCreateHouseholdDraft
} = await import('../src/components/LandingAuthModal.js');
const {
  renderHouseholdLinkModal,
  setHouseholdLinkModalState
} = await import('../src/components/HouseholdLinkModal.js');
const { renderParentPortalView, setActiveAdminTab } = await import('../src/views/ParentPortalView.js');

const PRIMARY_STORAGE_KEY = 'little_heroes_adventure_master_v10';
const LINK_STORAGE_KEY = 'stitch_persistent_link_session';

const SIGNED_IN_PARENT = {
  uid: 'google_parent_local_first_42',
  email: 'alex.miller@example.com',
  displayName: 'Alex Miller',
  photoURL: '',
  isAnonymous: false,
  emailVerified: true
};

function setNavigatorOnline(online) {
  Object.defineProperty(globalThis, 'navigator', {
    value: { ...(globalThis.navigator || {}), onLine: online },
    configurable: true,
    writable: true
  });
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  ✅ ${name}`);
}

console.log('⚡ Verifying local-first household commit & background cloud linking...');

setNavigatorOnline(true);

// 1. Stalled createHousehold + stalled Firestore write still commits locally in < 500 ms in correct storage order
await test('provisionHousehold commits primary state before link session and finishes in < 500 ms when cloud stalls', async () => {
  localStorage.clear();
  persistentLink.clearSession();
  persistentLink.lastLinkError = null;

  const writeOrder = [];
  const origSetItem = localStorage.setItem.bind(localStorage);
  localStorage.setItem = (key, value) => {
    if (key === PRIMARY_STORAGE_KEY || key === LINK_STORAGE_KEY) {
      writeOrder.push(key);
    }
    return origSetItem(key, value);
  };

  // Stall createHousehold forever to verify bounded timeout fallback
  const origTimeoutMs = householdProvisionerConfig.authoritativeTimeoutMs;
  householdProvisionerConfig.authoritativeTimeoutMs = 350;
  let pushes = 0;
  let pushesAtCreate = -1;
  ledgerClient.setCallableForTest(() => {
    pushesAtCreate = pushes;
    return new Promise(() => {});
  });

  // Stall Firestore link writes forever (bounded by cloudWriteTimeoutMs)
  const origSyncToCloud = persistentLink.syncPersistentLinkToCloud.bind(persistentLink);
  let resolveCloudLink = null;
  let cloudSyncCalls = 0;
  persistentLink.syncPersistentLinkToCloud = () => {
    cloudSyncCalls += 1;
    return new Promise((resolve) => {
      resolveCloudLink = resolve;
    });
  };

  const prevLinkSvc = store.persistentLinkService;
  const prevSyncSvc = store.syncService;
  store.setPersistentLinkService(persistentLink);
  store.setSyncService({
    startSync: () => {},
    pushStateToCloud: () => { pushes += 1; },
    getDeviceId: () => 'dev_local_first',
    getDeviceName: () => 'Test Device'
  });

  try {
    const startMs = Date.now();
    const res = await store.initNewHousehold({
      familyName: 'The Starlight Family',
      childName: 'Nova',
      parentUser: { ...SIGNED_IN_PARENT }
    });
    const elapsedMs = Date.now() - startMs;

    assert.equal(res.success, true);
    assert.equal(pushesAtCreate, 0, 'No cloud push may run before createHousehold (it would orphan households/{code})');
    assert.ok(elapsedMs < 500, `Expected local commit in < 500 ms, took ${elapsedMs} ms`);
    assert.equal(res.ledgerMode, 'legacy', 'Timed-out createHousehold falls back to legacy mode');
    assert.equal(walletService.getLedgerMode(), 'legacy');
    assert.equal(res.persistentLinkStatus, 'pending');
    assert.equal(cloudSyncCalls, 1, 'Background cloud link started once');

    // Primary household record MUST be persisted before stitch_persistent_link_session
    const firstPrimaryIdx = writeOrder.indexOf(PRIMARY_STORAGE_KEY);
    const firstLinkIdx = writeOrder.indexOf(LINK_STORAGE_KEY);
    assert.ok(firstPrimaryIdx >= 0, 'Primary household state must be written to localStorage');
    assert.ok(firstLinkIdx > firstPrimaryIdx, `stitch_persistent_link_session (${firstLinkIdx}) must be written AFTER ${PRIMARY_STORAGE_KEY} (${firstPrimaryIdx})`);

    const persisted = JSON.parse(localStorage.getItem(PRIMARY_STORAGE_KEY));
    assert.equal(persisted.household.name, 'The Starlight Family');
    assert.equal(persisted.household.syncCode, res.syncCode);
    assert.equal(persisted.heroes[0].name, 'Nova');
    assert.equal(persisted.pendingHouseholdHandoff, true);
    assert.equal(persisted.householdSetupStep, 'handoff');

    assert.equal(persistentLink.getLinkSyncState().status, 'pending');

    // Resolve the background write and verify state transitions to linked
    resolveCloudLink(true);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(persistentLink.getLinkSyncState().status, 'linked');
  } finally {
    localStorage.setItem = origSetItem;
    persistentLink.syncPersistentLinkToCloud = origSyncToCloud;
    store.setPersistentLinkService(prevLinkSvc);
    store.setSyncService(prevSyncSvc);
    ledgerClient.setCallableForTest(null);
    householdProvisionerConfig.authoritativeTimeoutMs = origTimeoutMs;
  }
});

// 2. Pending link retries immediately on validateAndSlide / online without 30-min throttle and without rotating refreshToken
await test('persistentLinkService retries pending writes without 30-min throttle and preserves refreshToken', async () => {
  localStorage.clear();
  persistentLink.clearSession();
  persistentLink.lastLinkError = null;

  const origSyncToCloud = persistentLink.syncPersistentLinkToCloud.bind(persistentLink);
  let attempt = 0;
  persistentLink.syncPersistentLinkToCloud = async () => {
    attempt += 1;
    // First attempt returns false (transient offline/timeout); second attempt succeeds
    return attempt >= 2;
  };

  try {
    const session = await persistentLink.establishPersistentLink({
      userId: SIGNED_IN_PARENT.uid,
      email: SIGNED_IN_PARENT.email,
      displayName: SIGNED_IN_PARENT.displayName,
      householdCode: 'HERO-ABCD2345',
      background: true
    });
    const initialToken = session.refreshToken;
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(attempt, 1);
    assert.equal(persistentLink.getLinkSyncState().status, 'pending', 'Transient failure keeps link pending');

    // Even though lastSlidAt is just now (well inside 30-min SLIDE_THROTTLE_MS), validateAndSlide retries immediately
    await persistentLink.validateAndSlide();
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(attempt, 2, 'validateAndSlide retried pending write without waiting 30 minutes');
    assert.equal(persistentLink.getLinkSyncState().status, 'linked', 'Pending write transitioned to linked after retry');
    assert.equal(persistentLink.getSession().refreshToken, initialToken, 'refreshToken must never rotate during retries');

    // Persisted localStorage metadata must still never contain userId or email
    const persistedLink = JSON.parse(localStorage.getItem(LINK_STORAGE_KEY));
    assert.equal(persistedLink.cloudSyncStatus, 'linked');
    assert.equal(persistedLink.userId, undefined);
    assert.equal(persistedLink.email, undefined);
  } finally {
    persistentLink.syncPersistentLinkToCloud = origSyncToCloud;
  }
});

// 3. Reloading with a pending session resumes cloud linking without rotating refreshToken
await test('reloading with a pending session marks isSessionCurrent false and preserves refreshToken on resume', async () => {
  localStorage.clear();
  persistentLink.clearSession();
  persistentLink.lastLinkError = null;

  const origSyncToCloud = persistentLink.syncPersistentLinkToCloud.bind(persistentLink);
  let calls = 0;
  persistentLink.syncPersistentLinkToCloud = async () => {
    calls += 1;
    return calls >= 2;
  };

  try {
    const first = await persistentLink.establishPersistentLink({
      userId: SIGNED_IN_PARENT.uid,
      email: SIGNED_IN_PARENT.email,
      displayName: SIGNED_IN_PARENT.displayName,
      householdCode: 'HERO-RELD2345',
      background: true
    });
    await new Promise((r) => setTimeout(r, 20));
    const originalToken = first.refreshToken;
    assert.equal(persistentLink.getLinkSyncState().status, 'pending');

    // Simulate reload: restore only localStorage metadata (no userId/email in memory)
    persistentLink.session = JSON.parse(localStorage.getItem(LINK_STORAGE_KEY));
    const current = await persistentLink.isSessionCurrent({
      userId: SIGNED_IN_PARENT.uid,
      email: SIGNED_IN_PARENT.email,
      householdCode: 'HERO-RELD2345'
    });
    assert.equal(current, false, 'Pending session after reload must not be skipped by isSessionCurrent');

    await persistentLink.establishPersistentLink({
      userId: SIGNED_IN_PARENT.uid,
      email: SIGNED_IN_PARENT.email,
      displayName: SIGNED_IN_PARENT.displayName,
      householdCode: 'HERO-RELD2345',
      background: true
    });
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(calls, 2, 'Reload resumed pending cloud write');
    assert.equal(persistentLink.getSession().refreshToken, originalToken, 'Reload resume preserved refreshToken');
    assert.equal(persistentLink.getLinkSyncState().status, 'linked');
  } finally {
    persistentLink.syncPersistentLinkToCloud = origSyncToCloud;
  }
});

// 4. Background permission-denied clears local link session and surfaces actionable notice
await test('background permission-denied clears local session and surfaces actionable notice', async () => {
  localStorage.clear();
  persistentLink.clearSession();
  persistentLink.lastLinkError = null;

  const notices = [];
  const prevShowNotice = store.showNotice;
  store.showNotice = (notice) => notices.push(notice);

  const origSyncToCloud = persistentLink.syncPersistentLinkToCloud.bind(persistentLink);
  persistentLink.syncPersistentLinkToCloud = async () => {
    const err = new Error('Missing or insufficient permissions.');
    err.code = 'permission-denied';
    throw err;
  };

  try {
    await persistentLink.establishPersistentLink({
      userId: SIGNED_IN_PARENT.uid,
      email: SIGNED_IN_PARENT.email,
      displayName: SIGNED_IN_PARENT.displayName,
      householdCode: 'HERO-DENY2345',
      background: true
    });
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(persistentLink.getSession(), null, 'Session cleared on permission-denied');
    assert.equal(localStorage.getItem(LINK_STORAGE_KEY), null, 'localStorage link session removed on permission-denied');
    assert.equal(persistentLink.isLinked(), false);
    assert.equal(persistentLink.getLinkSyncState().status, 'failed');
    assert.equal(notices.length, 1, 'Actionable notice surfaced once');
    assert.match(notices[0].title, /Cloud Account Linking Needed/);
  } finally {
    store.showNotice = prevShowNotice;
    persistentLink.syncPersistentLinkToCloud = origSyncToCloud;
    persistentLink.lastLinkError = null;
  }
});

// 5. LandingAuthModal: #btn-launch-family aria-busy + error recovery + Handoff cloud-sync pill
await test('LandingAuthModal shows aria-busy loading, recovers on error, and renders handoff cloud-sync pill with retry', async () => {
  resetCreateHouseholdDraft();
  store.state.isAuthenticated = false;
  store.state.isHouseholdConfigured = false;
  store.state.pendingHouseholdHandoff = false;
  store.state.householdSetupStep = 'create';
  store.state.household = {
    syncCode: '',
    name: 'Local Family',
    linkedDevices: 1,
    parentUser: { ...SIGNED_IN_PARENT }
  };

  setLandingAuthUiState({ createWizardStep: 3, isLaunchFamilyLoading: true, launchFamilyError: '' });
  const loadingHtml = renderLandingAuthModal();
  assert.match(loadingHtml, /id="btn-launch-family"[\s\S]*?aria-busy="true"/, 'Sets aria-busy="true" while submitting');
  assert.match(loadingHtml, /Setting up Family HQ\.\.\./, 'Shows loading label on launch button');
  assert.match(loadingHtml, /animate-spin/, 'Shows spinner while submitting');

  // Test error recovery on click handler
  setLandingAuthUiState({ createWizardStep: 3, isLaunchFamilyLoading: false, launchFamilyError: '' });
  const prevInit = store.initNewHousehold;
  const prevGetById = document.getElementById;
  const listeners = {};
  const attrs = {};
  const fakeBtn = {
    disabled: false,
    dataset: {},
    setAttribute: (k, v) => { attrs[k] = v; },
    addEventListener: (ev, cb) => { listeners[ev] = cb; }
  };
  document.getElementById = (id) => (id === 'btn-launch-family' ? fakeBtn : null);
  store.initNewHousehold = async () => {
    throw new Error('Local storage quota exceeded');
  };

  try {
    attachLandingAuthModalListeners();
    assert.equal(typeof listeners.click, 'function');
    await listeners.click();
    assert.equal(fakeBtn.disabled, false, 'Restores button interactive state after error');
    assert.equal(attrs['aria-busy'], 'false', 'Resets aria-busy after error');

    const errorHtml = renderLandingAuthModal();
    assert.match(errorHtml, /id="launch-family-error"[^>]*role="alert"/, 'Renders error alert banner when local provisioning throws');
    assert.match(errorHtml, /Local storage quota exceeded/);
  } finally {
    store.initNewHousehold = prevInit;
    document.getElementById = prevGetById;
    resetCreateHouseholdDraft();
  }

  // Test handoff screen cloud-sync pill in pending vs linked state
  const prevLinkSvc = store.persistentLinkService;
  store.state.isAuthenticated = true;
  store.state.isHouseholdConfigured = true;
  store.state.pendingHouseholdHandoff = true;
  store.state.householdSetupStep = 'handoff';
  store.state.household = {
    syncCode: 'HERO-HAND2345',
    name: 'The Starlight Family',
    linkedDevices: 1,
    parentUser: { ...SIGNED_IN_PARENT }
  };

  store.setPersistentLinkService({
    getLinkSyncState: () => ({ status: 'pending', error: null, householdCode: 'HERO-HAND2345' }),
    isLinked: () => true,
    retryPendingCloudLink: async () => true
  });
  const pendingHandoffHtml = renderLandingAuthModal();
  assert.match(pendingHandoffHtml, /id="handoff-cloud-sync-pill"/, 'Renders non-blocking cloud-sync pill on handoff screen');
  assert.match(pendingHandoffHtml, /data-cloud-link-status="pending"/);
  assert.match(pendingHandoffHtml, /id="handoff-retry-cloud-link-btn"/, 'Renders retry button when pending');

  store.setPersistentLinkService({
    getLinkSyncState: () => ({ status: 'linked', error: null, householdCode: 'HERO-HAND2345' }),
    isLinked: () => true
  });
  const linkedHandoffHtml = renderLandingAuthModal();
  assert.match(linkedHandoffHtml, /data-cloud-link-status="linked"/);
  assert.match(linkedHandoffHtml, /Cloud account linked/);
  assert.doesNotMatch(linkedHandoffHtml, /id="handoff-retry-cloud-link-btn"/, 'Hides retry button once linked');

  store.setPersistentLinkService(prevLinkSvc);
});

// 6. HouseholdLinkModal and ParentPortalView render inline pending/failed status + retry controls
await test('HouseholdLinkModal and ParentPortalView render inline cloud-link status and retry button', async () => {
  store.unlockParentSession();
  store.state.isHouseholdConfigured = true;
  store.state.pendingHouseholdHandoff = false;
  store.state.householdSetupStep = 'ready';
  store.state.household = {
    syncCode: 'HERO-SET23456',
    name: 'The Miller Family',
    linkedDevices: 1,
    lastSync: 'Created Just Now',
    parents: [{ uid: SIGNED_IN_PARENT.uid, email: SIGNED_IN_PARENT.email, displayName: SIGNED_IN_PARENT.displayName, role: 'owner' }],
    parentUids: [SIGNED_IN_PARENT.uid],
    parentEmails: [SIGNED_IN_PARENT.email],
    parentUser: { ...SIGNED_IN_PARENT }
  };

  const prevGetSession = persistentLink.getSession;
  const prevIsLinked = persistentLink.isLinked;
  const prevGetLinkSyncState = persistentLink.getLinkSyncState;
  const prevLinkSvc = store.persistentLinkService;

  persistentLink.getSession = () => ({ status: 'linked', cloudSyncStatus: 'pending', expiresAt: Date.now() + 86400000 });
  persistentLink.isLinked = () => true;
  persistentLink.getLinkSyncState = () => ({ status: 'pending', error: null, householdCode: 'HERO-SET23456' });
  store.setPersistentLinkService(persistentLink);

  try {
    setHouseholdLinkModalState({ isOpen: true, isCreateOpen: false, isCreateLoading: false });
    const modalHtml = renderHouseholdLinkModal();
    assert.match(modalHtml, /id="household-cloud-link-status"/, 'HouseholdLinkModal renders inline pending status');
    assert.match(modalHtml, /id="household-retry-cloud-link-btn"/, 'HouseholdLinkModal renders manual retry button');
    assert.match(modalHtml, /Cloud linking is continuing in the background/);

    setActiveAdminTab('kids');
    const portalHtml = renderParentPortalView();
    assert.match(portalHtml, /id="admin-cloud-link-status"/, 'ParentPortalView renders inline pending status');
    assert.match(portalHtml, /id="admin-retry-cloud-link-btn"/, 'ParentPortalView renders manual retry button');
  } finally {
    persistentLink.getSession = prevGetSession;
    persistentLink.isLinked = prevIsLinked;
    persistentLink.getLinkSyncState = prevGetLinkSyncState;
    store.setPersistentLinkService(prevLinkSvc);
    setHouseholdLinkModalState({ isOpen: false, isCreateOpen: false, isCreateLoading: false });
  }
});

console.log(`\n🎉 All ${passed} local-first household cloud linking checks passed!`);
process.exit(0);

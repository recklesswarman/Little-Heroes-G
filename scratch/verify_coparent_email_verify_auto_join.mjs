import assert from 'node:assert/strict';
import './setup_mock_env.js';

const { store } = await import('../src/state/store.js');
const { firebaseAuth } = await import('../src/services/firebaseAuthService.js');
const { persistentLink } = await import('../src/services/persistentLinkService.js');
const { firestoreSync, markQuotaExhaustedGlobal } = await import('../src/services/firestoreSyncService.js');
const { ledgerClient } = await import('../src/services/ledgerClient.js');
const {
  renderLandingAuthModal,
  attachLandingAuthModalListeners,
  setLandingAuthUiState
} = await import('../src/components/LandingAuthModal.js');
const {
  renderParentPortalView,
  attachParentPortalListeners
} = await import('../src/views/ParentPortalView.js');

// Keep Firestore network calls stubbed for deterministic offline unit tests
markQuotaExhaustedGlobal(24 * 60 * 60 * 1000);

console.log('🧪 Running Co-Parent Email Verification Auto-Join Verification...');

const INVITED_CODE = 'HERO-INV7788';
const INVITED_EMAIL = 'coparent@example.com';

const origLookup = persistentLink.lookupHouseholdForUser;
const origIsSessionCurrent = persistentLink.isSessionCurrent;
const origEstablish = persistentLink.establishPersistentLink;
const origSyncToCloud = persistentLink.syncPersistentLinkToCloud;
const origJoinHousehold = firestoreSync.joinHousehold;
const origPushState = firestoreSync.pushStateToCloud;
const origStartSync = firestoreSync.startSync;
const origCreateUser = firebaseAuth.authApi.createUserWithEmailAndPassword;
const origSendVerify = firebaseAuth.authApi.sendEmailVerification;
const origSignOutApi = firebaseAuth.authApi.signOut;
const origGetById = document.getElementById;
const origQueryAll = document.querySelectorAll;

function resetToBrandNewState() {
  const state = store.getState();
  state.isAuthenticated = false;
  state.isHouseholdConfigured = false;
  state.pendingHouseholdHandoff = false;
  state.isDeviceRevoked = false;
  state.householdSetupStep = 'auth';
  state.household = {
    name: '',
    syncCode: '',
    parents: [],
    parentUids: [],
    parentEmails: [],
    pendingParentEmails: [],
    lastSync: 'Not connected'
  };
  state.heroes = [{ id: 'hero_1', name: 'Little Hero', points: 0, coins: 0, level: 1 }];
  state.taskCompletionLogs = [];
  state.taskLedgerLogs = [];
  state.movementSessionHistory = [];
  state.dentalBattleHistory = [];
  state.selectedHero = state.heroes[0];
  store.clearPendingJoinRecovery();
  store.clearAuthError();
  persistentLink.clearSession();
  firestoreSync.currentCode = null;
  firestoreSync.unsubscribe = null;
  setLandingAuthUiState({
    verificationFeedbackMessage: '',
    verificationFeedbackTone: 'info',
    authErrorMessage: '',
    authSuccessMessage: ''
  });
}

function makeMockEmailUser({ uid, email, getVerified, onReload, onGetIdToken }) {
  return {
    uid,
    email,
    displayName: null,
    photoURL: null,
    isAnonymous: false,
    get emailVerified() {
      return getVerified();
    },
    async reload() {
      if (onReload) await onReload();
    },
    async getIdToken(forceRefresh) {
      if (onGetIdToken) await onGetIdToken(forceRefresh);
      return getVerified() ? 'jwt_verified' : 'jwt_unverified';
    }
  };
}

async function clickChoiceCheckVerificationButton() {
  const listeners = [];
  const mockBtn = {
    addEventListener(ev, fn) {
      if (ev === 'click') listeners.push(fn);
    }
  };
  document.getElementById = (id) => (id === 'choice-check-verification-btn' ? mockBtn : null);
  try {
    attachLandingAuthModalListeners();
    assert.equal(listeners.length, 1, '#choice-check-verification-btn click listener must attach');
    await listeners[0]();
  } finally {
    document.getElementById = origGetById;
  }
}

try {
  persistentLink.syncPersistentLinkToCloud = async () => {};
  persistentLink.isSessionCurrent = async () => false;
  firebaseAuth.authApi.sendEmailVerification = async () => {};
  firebaseAuth.authApi.signOut = async () => {};
  firestoreSync.startSync = () => {};
  firestoreSync.pushStateToCloud = () => {};

  // -------------------------------------------------------------------------
  // 1. Invited co-parent signs up with email/password -> unverified choice ->
  //    taps I've Verified -> lookup + auto-join -> transitions to ready
  // -------------------------------------------------------------------------
  {
    resetToBrandNewState();
    let isVerified = false;
    let reloadCount = 0;
    let tokenRefreshCount = 0;
    const lookupKeys = [];
    const ledgerJoinCalls = [];
    const syncJoinCalls = [];
    const establishCalls = [];

    const mockUser = makeMockEmailUser({
      uid: 'uid_coparent_email_1',
      email: INVITED_EMAIL,
      getVerified: () => isVerified,
      onReload: () => { reloadCount += 1; },
      onGetIdToken: (force) => { if (force) tokenRefreshCount += 1; }
    });
    firebaseAuth.authApi.createUserWithEmailAndPassword = async () => ({ user: mockUser });

    // Simulate firestore.rules: email-keyed invite only readable once email_verified == true
    persistentLink.lookupHouseholdForUser = async (key) => {
      lookupKeys.push({ key, verifiedAtLookup: isVerified });
      if (isVerified && String(key).toLowerCase() === INVITED_EMAIL) {
        return { householdCode: INVITED_CODE, data: { householdCode: INVITED_CODE, status: 'pending' } };
      }
      return null;
    };
    persistentLink.establishPersistentLink = async (params) => {
      establishCalls.push(params);
      return { ...params, status: 'active' };
    };
    ledgerClient.setCallableForTest(async (payload) => {
      ledgerJoinCalls.push(payload);
      return { joined: true, role: 'parent' };
    });
    firestoreSync.joinHousehold = async (code, opts) => {
      syncJoinCalls.push({ code, opts });
      return { success: true, ledgerJoined: true, householdName: 'The Hero Family' };
    };

    await firebaseAuth.signUpWithEmail(INVITED_EMAIL, 'SuperSecret123');
    const state = store.getState();
    assert.equal(state.isAuthenticated, true, 'Sign-up authenticates co-parent');
    assert.equal(state.isHouseholdConfigured, false, 'Unverified co-parent is not yet configured');
    assert.equal(state.householdSetupStep, 'choice', 'Unverified co-parent routes to choice screen');
    assert.equal(state.household.syncCode, '', 'Unverified co-parent has empty syncCode');
    assert.equal(syncJoinCalls.length, 0, 'Unverified sign-up does not join household');

    const unverifiedHtml = renderLandingAuthModal();
    assert.ok(unverifiedHtml.includes('id="choice-email-verification-banner"'), 'Choice screen renders unverified email banner');
    assert.ok(unverifiedHtml.includes('id="choice-check-verification-btn"'), 'Choice screen renders I\'ve Verified button');

    // User clicks verification link in inbox, then taps "I've Verified"
    lookupKeys.length = 0;
    isVerified = true;
    await clickChoiceCheckVerificationButton();

    assert.equal(reloadCount, 1, 'I\'ve Verified calls user.reload()');
    assert.equal(tokenRefreshCount, 1, 'I\'ve Verified forces ID token refresh');
    assert.ok(
      lookupKeys.some((entry) => entry.key === INVITED_EMAIL && entry.verifiedAtLookup === true),
      'refreshEmailVerification runs email invite lookup after verification'
    );
    assert.ok(
      ledgerJoinCalls.some((c) => c.action === 'joinHousehold' && c.code === INVITED_CODE),
      'Post-verification auto-join invokes ledger joinHousehold'
    );
    assert.equal(syncJoinCalls.length, 1, 'Post-verification auto-join calls firestoreSync.joinHousehold');
    assert.equal(syncJoinCalls[0].code, INVITED_CODE, 'Auto-join targets the invited household code');
    assert.equal(establishCalls.length, 1, 'Post-verification auto-join establishes persistent link');
    assert.equal(establishCalls[0].householdCode, INVITED_CODE, 'Persistent link uses invited household code');
    assert.equal(state.household.syncCode, INVITED_CODE, 'State syncCode updated to invited household');
    assert.equal(state.isHouseholdConfigured, true, 'Household becomes configured immediately without reload');
    assert.equal(state.householdSetupStep, 'ready', 'Invited co-parent transitions from choice to ready');
    assert.equal(state.household.parentUser.emailVerified, true, 'parentUser.emailVerified updated to true');

    console.log('  ✅ Invited email co-parent auto-joins immediately after tapping I\'ve Verified');
  }

  // -------------------------------------------------------------------------
  // 2. Invite found after verification, but firestoreSync.joinHousehold fails ->
  //    routes to Join recovery screen with pre-filled code and hides Create New Household
  // -------------------------------------------------------------------------
  {
    resetToBrandNewState();
    let isVerified = false;
    const mockUser = makeMockEmailUser({
      uid: 'uid_coparent_email_fail',
      email: 'retry-coparent@example.com',
      getVerified: () => isVerified
    });
    firebaseAuth.authApi.createUserWithEmailAndPassword = async () => ({ user: mockUser });
    persistentLink.lookupHouseholdForUser = async (key) => {
      if (isVerified && String(key).toLowerCase() === 'retry-coparent@example.com') {
        return { householdCode: INVITED_CODE, data: { householdCode: INVITED_CODE, status: 'pending' } };
      }
      return null;
    };
    ledgerClient.setCallableForTest(async () => ({ joined: true, role: 'parent' }));
    firestoreSync.joinHousehold = async () => ({
      success: false,
      code: 'TIMEOUT',
      error: 'Timed out while syncing household.'
    });

    await firebaseAuth.signUpWithEmail('retry-coparent@example.com', 'SuperSecret123');
    const state = store.getState();
    assert.equal(state.householdSetupStep, 'choice');

    isVerified = true;
    await clickChoiceCheckVerificationButton();

    assert.equal(state.isHouseholdConfigured, false, 'Failed auto-join does not mark household configured');
    assert.equal(state.householdSetupStep, 'join', 'Failed auto-join routes user to join recovery step');
    const pending = store.getPendingJoinRecovery();
    assert.ok(pending, 'pendingJoinRecovery is populated after failed post-verification join');
    assert.equal(pending.code, INVITED_CODE, 'pendingJoinRecovery carries discovered household code');
    assert.match(pending.error, /Retry/i, 'pendingJoinRecovery carries actionable Retry guidance');

    const recoveryHtml = renderLandingAuthModal();
    assert.ok(recoveryHtml.includes(INVITED_CODE), 'Join recovery screen pre-fills discovered household code');
    assert.ok(recoveryHtml.includes('id="btn-join-retry"'), 'Join recovery screen shows Retry button');
    assert.equal(
      recoveryHtml.includes('id="choice-create-new-btn"'),
      false,
      'Join recovery screen hides Create New Household'
    );

    console.log('  ✅ Post-verification auto-join failure routes to pre-filled Join recovery screen');
  }

  // -------------------------------------------------------------------------
  // 3. Verified user with NO pending invite stays on choice with verified confirmation
  // -------------------------------------------------------------------------
  {
    resetToBrandNewState();
    let isVerified = false;
    const mockUser = makeMockEmailUser({
      uid: 'uid_no_invite_email',
      email: 'newparent@example.com',
      getVerified: () => isVerified
    });
    firebaseAuth.authApi.createUserWithEmailAndPassword = async () => ({ user: mockUser });
    persistentLink.lookupHouseholdForUser = async () => null;

    await firebaseAuth.signUpWithEmail('newparent@example.com', 'SuperSecret123');
    const state = store.getState();
    assert.equal(state.householdSetupStep, 'choice');
    const initialChoiceHtml = renderLandingAuthModal();
    assert.ok(
      initialChoiceHtml.includes('id="choice-email-verification-banner"'),
      'Unverified banner is shown before verification'
    );

    isVerified = true;
    await clickChoiceCheckVerificationButton();

    assert.equal(state.householdSetupStep, 'choice', 'Verified user without invite stays on choice');
    assert.equal(state.isHouseholdConfigured, false, 'No household configured when no invite exists');
    assert.equal(state.household.syncCode, '', 'syncCode remains empty when no invite exists');

    const verifiedChoiceHtml = renderLandingAuthModal();
    assert.equal(
      verifiedChoiceHtml.includes('id="choice-email-verification-banner"'),
      false,
      'Unverified banner is hidden after verification'
    );
    assert.ok(
      verifiedChoiceHtml.includes('data-choice-verification-feedback="true"'),
      'Verified confirmation feedback is rendered on choice screen'
    );
    assert.match(
      verifiedChoiceHtml,
      /Email verified!.*no pending household invite/i,
      'Confirmation copy states email is verified and no pending invite was found'
    );
    assert.ok(
      verifiedChoiceHtml.includes('id="choice-create-new-btn"'),
      'Create New Household remains available when no invite exists'
    );
    assert.ok(
      verifiedChoiceHtml.includes('id="choice-join-existing-btn"'),
      'Join Existing Household remains available when no invite exists'
    );

    console.log('  ✅ Verified user without pending invite remains on choice with truthful confirmation');
  }

  // -------------------------------------------------------------------------
  // 4. User already in an active configured household with valid syncCode
  //    must NOT trigger invite discovery during refreshEmailVerification
  // -------------------------------------------------------------------------
  {
    resetToBrandNewState();
    const state = store.getState();
    state.isAuthenticated = true;
    state.isHouseholdConfigured = true;
    state.householdSetupStep = 'ready';
    state.household.syncCode = 'HERO-ACTV9999';
    state.household.parentUser = {
      uid: 'uid_active_parent',
      email: 'active@example.com',
      displayName: 'Active Parent',
      isAnonymous: false,
      emailVerified: false
    };
    firebaseAuth.currentUser = makeMockEmailUser({
      uid: 'uid_active_parent',
      email: 'active@example.com',
      getVerified: () => true
    });

    let lookupCalls = 0;
    let establishCalls = 0;
    let pushCalls = 0;
    persistentLink.lookupHouseholdForUser = async () => {
      lookupCalls += 1;
      return { householdCode: 'HERO-OTHER111' };
    };
    persistentLink.establishPersistentLink = async () => {
      establishCalls += 1;
      return { status: 'active' };
    };
    firestoreSync.pushStateToCloud = () => {
      pushCalls += 1;
    };

    const res = await firebaseAuth.refreshEmailVerification();
    assert.equal(res.verified, true, 'Active household user verification succeeds');
    assert.equal(lookupCalls, 0, 'Active configured household must NOT trigger invite discovery');
    assert.equal(establishCalls, 1, 'Active configured household refreshes persistent link');
    assert.ok(pushCalls >= 1, 'Active configured household pushes updated verified parentEmails to cloud');
    assert.equal(state.household.syncCode, 'HERO-ACTV9999', 'Active household syncCode stays unchanged');

    console.log('  ✅ Active configured household skips invite discovery on refreshEmailVerification');
  }

  // -------------------------------------------------------------------------
  // 5. Generation guard: concurrent signOut during reload() aborts cleanly
  // -------------------------------------------------------------------------
  {
    resetToBrandNewState();
    let lookupCalls = 0;
    const mockUser = makeMockEmailUser({
      uid: 'uid_stale_test',
      email: 'stale@example.com',
      getVerified: () => true,
      onReload: async () => {
        await firebaseAuth.signOut();
      }
    });
    firebaseAuth.currentUser = mockUser;
    store.getState().isAuthenticated = true;
    store.getState().householdSetupStep = 'choice';
    persistentLink.lookupHouseholdForUser = async () => {
      lookupCalls += 1;
      return { householdCode: INVITED_CODE };
    };

    const res = await firebaseAuth.refreshEmailVerification();
    assert.equal(res.stale, true, 'Concurrent signOut during reload marks verification result stale');
    assert.equal(res.verified, false, 'Stale verification does not report verified');
    assert.equal(lookupCalls, 0, 'Stale verification must not run invite discovery');
    assert.equal(store.getState().isAuthenticated, false, 'Signed-out state is preserved');

    console.log('  ✅ Generation guard aborts stale refreshEmailVerification after concurrent signOut');
  }

  // -------------------------------------------------------------------------
  // 6. ParentPortalView Add Parent modal & shareable copy cover both
  //    Continue with Google and Email & Password verification
  // -------------------------------------------------------------------------
  {
    resetToBrandNewState();
    const state = store.getState();
    state.isAuthenticated = true;
    state.isHouseholdConfigured = true;
    state.householdSetupStep = 'ready';
    state.household = {
      name: 'The Hero Family',
      syncCode: INVITED_CODE,
      parentUser: { uid: 'uid_owner', email: 'owner@example.com', displayName: 'Owner', isAnonymous: false, emailVerified: true },
      parents: [{ uid: 'uid_owner', email: 'owner@example.com', displayName: 'Owner', role: 'owner', status: 'active' }],
      parentUids: ['uid_owner'],
      parentEmails: ['owner@example.com'],
      pendingParentEmails: []
    };

    ledgerClient.setCallableForTest(async (payload) => ({
      added: true,
      parent: { uid: null, email: payload.args.email.toLowerCase(), displayName: 'Jordan', role: 'admin', status: 'pending' },
      parents: [
        ...state.household.parents,
        { uid: null, email: payload.args.email.toLowerCase(), displayName: 'Jordan', role: 'admin', status: 'pending' }
      ],
      parentEmails: ['owner@example.com'],
      pendingParentEmails: [payload.args.email.toLowerCase()]
    }));

    const clickHandlers = {};
    const makeBtn = (id) => ({
      id,
      addEventListener: (ev, fn) => { if (ev === 'click') clickHandlers[id] = fn; },
      getAttribute: () => ''
    });
    const openBtn = makeBtn('admin-add-parent-btn');
    const submitBtn = makeBtn('add-parent-submit-btn');
    const closeBtn = makeBtn('add-parent-modal-close-btn');
    const emailInput = { value: INVITED_EMAIL, addEventListener: () => {}, getAttribute: () => null };
    const nameInput = { value: 'Jordan' };
    const roleInput = { value: 'admin' };

    document.getElementById = (id) => {
      if (id === 'admin-add-parent-btn') return openBtn;
      if (id === 'add-parent-submit-btn') return submitBtn;
      if (id === 'add-parent-modal-close-btn') return closeBtn;
      if (id === 'new-parent-email') return emailInput;
      if (id === 'new-parent-name') return nameInput;
      if (id === 'new-parent-role') return roleInput;
      return null;
    };
    document.querySelectorAll = () => [];

    try {
      attachParentPortalListeners();
      clickHandlers['admin-add-parent-btn']();
      attachParentPortalListeners();
      await clickHandlers['add-parent-submit-btn']();
      const portalHtml = renderParentPortalView();

      assert.ok(portalHtml.includes('Continue with Google'), 'Add Parent confirmation mentions Continue with Google');
      assert.match(portalHtml, /Email &amp; Password/i, 'Add Parent confirmation mentions Email & Password');
      assert.match(portalHtml, /verify their email/i, 'Add Parent confirmation explains email verification');
      assert.match(portalHtml, /data-instructions="[^"]*Continue with Google[^"]*Email &amp; Password[^"]*verify your email[^"]*Fallback Household Sync Code:/i, 'Copyable invite instructions cover both Google and Email & Password verification plus fallback code');
      assert.ok(portalHtml.includes(INVITED_CODE), 'Fallback Household Sync Code remains available');

      if (clickHandlers['add-parent-modal-close-btn']) {
        clickHandlers['add-parent-modal-close-btn']();
      }
    } finally {
      document.getElementById = origGetById;
      document.querySelectorAll = origQueryAll;
    }

    console.log('  ✅ ParentPortalView Add Parent modal and shareable instructions cover Google and Email & Password');
  }

  console.log('🎉 All co-parent email verification auto-join checks passed!');
} finally {
  persistentLink.lookupHouseholdForUser = origLookup;
  persistentLink.isSessionCurrent = origIsSessionCurrent;
  persistentLink.establishPersistentLink = origEstablish;
  persistentLink.syncPersistentLinkToCloud = origSyncToCloud;
  firestoreSync.joinHousehold = origJoinHousehold;
  firestoreSync.pushStateToCloud = origPushState;
  firestoreSync.startSync = origStartSync;
  firebaseAuth.authApi.createUserWithEmailAndPassword = origCreateUser;
  firebaseAuth.authApi.sendEmailVerification = origSendVerify;
  firebaseAuth.authApi.signOut = origSignOutApi;
  ledgerClient._resetForTest();
  document.getElementById = origGetById;
  document.querySelectorAll = origQueryAll;
}
process.exit(0);

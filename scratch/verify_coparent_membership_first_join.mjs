import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import './setup_mock_env.js';

const ledgerHandlerUrl = new URL('../functions-ledger/lib/handler.js', import.meta.url);
let dispatchLedgerAction = null;
if (existsSync(ledgerHandlerUrl)) {
  const ledgerRequire = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
  ({ dispatchLedgerAction } = ledgerRequire('./lib/handler.js'));
}

function createMockFirestore() {
  const docs = new Map();
  const clone = (val) => (val === undefined ? undefined : JSON.parse(JSON.stringify(val)));

  function makeDocRef(path) {
    return {
      path,
      id: path.split('/').pop(),
      collection(sub) {
        return makeCollectionRef(`${path}/${sub}`);
      },
      async get() {
        const exists = docs.has(path);
        const data = exists ? clone(docs.get(path)) : undefined;
        return { exists, id: path.split('/').pop(), data: () => data };
      },
      async set(data, opts) {
        const clean = clone(data);
        if (opts?.merge && docs.has(path)) {
          docs.set(path, { ...clone(docs.get(path)), ...clean });
        } else {
          docs.set(path, clean);
        }
      },
      async update(data) {
        if (!docs.has(path)) throw new Error(`Document ${path} does not exist`);
        docs.set(path, { ...clone(docs.get(path)), ...clone(data) });
      },
      async delete() {
        docs.delete(path);
      }
    };
  }

  function makeCollectionRef(path) {
    return {
      path,
      doc(id) {
        return makeDocRef(`${path}/${id}`);
      }
    };
  }

  return {
    _docs: docs,
    collection: (name) => makeCollectionRef(name),
    doc: (path) => makeDocRef(path),
    async getAll(...refs) {
      return Promise.all(refs.filter((ref) => typeof ref.get === 'function').map((ref) => ref.get()));
    },
    async runTransaction(fn) {
      const stagedWrites = [];
      const tx = {
        get: (ref) => ref.get(),
        getAll: (...refs) => Promise.all(refs.filter((ref) => typeof ref.get === 'function').map((ref) => ref.get())),
        set: (ref, data, opts) => stagedWrites.push({ op: 'set', ref, data: clone(data), opts }),
        update: (ref, data) => stagedWrites.push({ op: 'update', ref, data: clone(data) }),
        delete: (ref) => stagedWrites.push({ op: 'delete', ref })
      };
      const result = await fn(tx);
      for (const w of stagedWrites) {
        if (w.op === 'set') await w.ref.set(w.data, w.opts);
        else if (w.op === 'update') await w.ref.update(w.data);
        else if (w.op === 'delete') await w.ref.delete();
      }
      return result;
    }
  };
}

async function expectError(promise, label) {
  let threw = false;
  try {
    await promise;
  } catch (err) {
    threw = true;
  }
  assert.equal(threw, true, `Expected error for: ${label}`);
}

async function testServerLegacyAndAuthoritativeInvites() {
  if (!dispatchLedgerAction) {
    console.log('  ℹ️ Skipping server handler checks (functions-ledger/lib/handler.js not built)');
    return;
  }

  const db = createMockFirestore();
  const LEGACY_CODE = 'HERO-LEG9001';
  const AUTH_CODE = 'HERO-AUT9002';
  const NOW = Date.parse('2026-12-18T12:00:00.000Z');

  const OWNER_GOOGLE = {
    uid: 'uid_legacy_owner',
    email: 'owner@legacy.org',
    emailVerified: true,
    signInProvider: 'google.com'
  };
  const EMAIL_ONLY_PARENT = {
    uid: 'uid_email_matched',
    email: 'secondary@legacy.org',
    emailVerified: true,
    signInProvider: 'google.com'
  };
  const ANON_TABLET = {
    uid: 'uid_legacy_owner',
    email: 'owner@legacy.org',
    emailVerified: true,
    signInProvider: 'anonymous'
  };
  const STRANGER_GOOGLE = {
    uid: 'uid_stranger',
    email: 'stranger@other.org',
    emailVerified: true,
    signInProvider: 'google.com'
  };
  const REVOKED_PARENT = {
    uid: 'uid_revoked_parent',
    email: 'revoked@legacy.org',
    emailVerified: true,
    signInProvider: 'google.com'
  };

  // Seed legacy household (no ledgerMode field, no parent_sessions doc)
  await db.doc(`households/${LEGACY_CODE}`).set({
    syncCode: LEGACY_CODE,
    householdName: 'Legacy Family',
    parents: [
      { uid: OWNER_GOOGLE.uid, email: 'owner@legacy.org', displayName: 'Owner', role: 'owner', status: 'active' }
    ],
    parentUids: [OWNER_GOOGLE.uid, REVOKED_PARENT.uid],
    parentEmails: ['owner@legacy.org', 'secondary@legacy.org', 'revoked@legacy.org'],
    revokedUids: [REVOKED_PARENT.uid],
    revokedDeviceIds: []
  });

  // 1a. Anonymous tablet is still blocked on legacy household
  await expectError(
    dispatchLedgerAction(db, ANON_TABLET, {
      action: 'addParent',
      code: LEGACY_CODE,
      args: { email: 'partner@legacy.org', displayName: 'Partner' }
    }, { nowMs: NOW }),
    'anonymous tablet addParent on legacy household'
  );

  // 1b. Stranger Google account is blocked on legacy household
  await expectError(
    dispatchLedgerAction(db, STRANGER_GOOGLE, {
      action: 'addParent',
      code: LEGACY_CODE,
      args: { email: 'partner@legacy.org', displayName: 'Partner' }
    }, { nowMs: NOW }),
    'stranger Google account addParent on legacy household'
  );

  // 1c. Revoked parent is blocked on legacy household
  await expectError(
    dispatchLedgerAction(db, REVOKED_PARENT, {
      action: 'addParent',
      code: LEGACY_CODE,
      args: { email: 'partner@legacy.org', displayName: 'Partner' }
    }, { nowMs: NOW }),
    'revoked parent addParent on legacy household'
  );

  // 1d. Verified Google parent in legacy household succeeds WITHOUT a server PIN session
  const res1 = await dispatchLedgerAction(db, OWNER_GOOGLE, {
    action: 'addParent',
    code: LEGACY_CODE,
    args: { email: 'partner@legacy.org', displayName: 'Partner' }
  }, { nowMs: NOW });
  assert.equal(res1.added, true);
  assert.equal(res1.parent.status, 'pending');
  assert.equal(res1.parent.email, 'partner@legacy.org');

  const legacyDocAfter = (await db.doc(`households/${LEGACY_CODE}`).get()).data();
  assert.equal(legacyDocAfter.ledgerMode, undefined, 'legacy invite must not force ledgerMode migration');
  assert.ok(legacyDocAfter.pendingParentEmails.includes('partner@legacy.org'));

  const emailLinkDoc = (await db.doc('user_households/email_partner_legacy_org').get()).data();
  assert.equal(emailLinkDoc.householdCode, LEGACY_CODE);
  assert.equal(emailLinkDoc.status, 'pending');

  // 1e. Verified Google parent matched by parentEmails in legacy household also succeeds without PIN session
  const res2 = await dispatchLedgerAction(db, EMAIL_ONLY_PARENT, {
    action: 'addParent',
    code: LEGACY_CODE,
    args: { email: 'grandparent@legacy.org', displayName: 'Grandparent' }
  }, { nowMs: NOW + 1000 });
  assert.equal(res2.added, true);
  const emailLink2 = (await db.doc('user_households/email_grandparent_legacy_org').get()).data();
  assert.equal(emailLink2.householdCode, LEGACY_CODE);
  assert.equal(emailLink2.status, 'pending');

  // 1f. Authoritative household STILL requires requireRealParentSession (fails without parent_sessions)
  await db.doc(`households/${AUTH_CODE}`).set({
    syncCode: AUTH_CODE,
    householdName: 'Authoritative Family',
    ledgerMode: 'authoritative',
    parents: [{ uid: OWNER_GOOGLE.uid, email: 'owner@legacy.org', displayName: 'Owner', role: 'owner', status: 'active' }],
    parentUids: [OWNER_GOOGLE.uid],
    parentEmails: ['owner@legacy.org'],
    revokedDeviceIds: []
  });
  await db.doc(`households/${AUTH_CODE}/members/${OWNER_GOOGLE.uid}`).set({
    uid: OWNER_GOOGLE.uid,
    role: 'parent'
  });

  await expectError(
    dispatchLedgerAction(db, OWNER_GOOGLE, {
      action: 'addParent',
      code: AUTH_CODE,
      args: { email: 'coparent@auth.org', displayName: 'CoParent' }
    }, { nowMs: NOW }),
    'authoritative household addParent without parent_sessions'
  );

  // With valid parent_sessions, authoritative addParent succeeds
  await db.doc(`households/${AUTH_CODE}/parent_sessions/${OWNER_GOOGLE.uid}`).set({
    uid: OWNER_GOOGLE.uid,
    expiresAt: NOW + 15 * 60 * 1000
  });
  const authRes = await dispatchLedgerAction(db, OWNER_GOOGLE, {
    action: 'addParent',
    code: AUTH_CODE,
    args: { email: 'coparent@auth.org', displayName: 'CoParent' }
  }, { nowMs: NOW });
  assert.equal(authRes.added, true);

  console.log('  ✅ Server handleAddParent authorizes legacy Google parents without PIN session and preserves authoritative/anonymous guards');
}

async function testMembershipFirstJoinAndStrictReads() {
  const { store } = await import('../src/state/store.js');
  const { firestoreSync } = await import('../src/services/firestoreSyncService.js');
  const { ledgerClient } = await import('../src/services/ledgerClient.js');

  const origEnsureAuth = firestoreSync._ensureAuthReady;
  const origFetchDoc = firestoreSync._fetchHouseholdDoc;
  const origUpdateDoc = firestoreSync._updateDoc;
  const origDoc = firestoreSync._doc;
  const origStartSync = firestoreSync.startSync.bind(firestoreSync);
  const origStopSync = firestoreSync.stopSync.bind(firestoreSync);

  const events = [];
  let serverMemberCreated = false;

  try {
    ledgerClient.setCallableForTest(async (payload) => {
      if (payload.action === 'joinHousehold') {
        events.push(`ledger:joinHousehold:${payload.code}`);
        serverMemberCreated = true;
        return { joined: true, alreadyMember: false, role: 'parent' };
      }
      return {};
    });

    firestoreSync._ensureAuthReady = async () => ({ uid: 'uid_coparent' });
    firestoreSync._doc = (_db, col, id) => ({ path: `${col}/${id}` });
    firestoreSync._updateDoc = async () => {};
    firestoreSync.stopSync = () => {};
    firestoreSync.startSync = (code, cb) => {
      cb({ exists: () => true, data: () => ({ householdName: 'Strict Family', strictMemberReads: true }) });
    };
    firestoreSync._fetchHouseholdDoc = async (code) => {
      events.push(`firestore:fetchHouseholdDoc:${code}`);
      if (!serverMemberCreated) {
        const err = new Error('Missing or insufficient permissions');
        err.code = 'permission-denied';
        throw err;
      }
      return {
        exists: () => true,
        data: () => ({ householdName: 'Strict Family', strictMemberReads: true })
      };
    };

    // 2a. Direct firestoreSync.joinHousehold creates membership BEFORE fetching household doc
    const res = await firestoreSync.joinHousehold('HERO-STR1CT01', { requireExisting: true });
    assert.equal(res.success, true, 'strictMemberReads household join must succeed on first attempt');
    assert.deepEqual(
      events,
      ['ledger:joinHousehold:HERO-STR1CT01', 'firestore:fetchHouseholdDoc:HERO-STR1CT01'],
      'ledgerClient.joinHouseholdOnStart must complete before _fetchHouseholdDoc'
    );

    // 2b. store.joinExistingHousehold also creates membership before fetching household doc (and only calls once)
    events.length = 0;
    serverMemberCreated = false;
    store.setSyncService(firestoreSync);
    const manualRes = await store.joinExistingHousehold('HERO-STR1CT02');
    assert.equal(manualRes.success, true, 'store.joinExistingHousehold must succeed on first attempt under strictMemberReads');
    assert.deepEqual(
      events,
      ['ledger:joinHousehold:HERO-STR1CT02', 'firestore:fetchHouseholdDoc:HERO-STR1CT02'],
      'store.joinExistingHousehold must call joinHouseholdOnStart once before _fetchHouseholdDoc'
    );
  } finally {
    ledgerClient._resetForTest();
    firestoreSync._ensureAuthReady = origEnsureAuth;
    firestoreSync._fetchHouseholdDoc = origFetchDoc;
    firestoreSync._updateDoc = origUpdateDoc;
    firestoreSync._doc = origDoc;
    firestoreSync.startSync = origStartSync;
    firestoreSync.stopSync = origStopSync;
  }

  console.log('  ✅ Membership-first join creates server membership before _fetchHouseholdDoc (strictMemberReads succeeds on first attempt)');
}

async function testAuthAutoDiscoveryFailureRecoveryAndRetry() {
  const { store } = await import('../src/state/store.js');
  const { firebaseAuth } = await import('../src/services/firebaseAuthService.js');
  const { firestoreSync } = await import('../src/services/firestoreSyncService.js');
  const { persistentLink } = await import('../src/services/persistentLinkService.js');
  const { ledgerClient } = await import('../src/services/ledgerClient.js');
  const { renderLandingAuthModal, attachLandingAuthModalListeners } = await import('../src/components/LandingAuthModal.js');

  const origLookup = persistentLink.lookupHouseholdForUser.bind(persistentLink);
  const origIsCurrent = persistentLink.isSessionCurrent?.bind(persistentLink);
  const origEstablish = persistentLink.establishPersistentLink?.bind(persistentLink);
  const origJoin = firestoreSync.joinHousehold.bind(firestoreSync);
  const origCurrentCode = firestoreSync.currentCode;
  const origUnsub = firestoreSync.unsubscribe;

  const targetCode = 'HERO-8K4M9P2X';
  const coParentUser = {
    uid: 'uid_coparent_recovery',
    email: 'coparent@family.org',
    displayName: 'Jordan',
    photoURL: null,
    isAnonymous: false
  };

  try {
    persistentLink.lookupHouseholdForUser = async (key) => {
      if (key === coParentUser.email) return { householdCode: targetCode, status: 'pending' };
      return null;
    };
    persistentLink.isSessionCurrent = async () => true;
    persistentLink.establishPersistentLink = async () => ({ success: true });
    firestoreSync.currentCode = '';
    firestoreSync.unsubscribe = null;

    // 3a. Each failure mode (TIMEOUT, NETWORK_ERROR, permission-denied) must NOT enter 'ready'
    for (const failCase of [
      { code: 'TIMEOUT', error: 'Timed out while verifying household sync code.' },
      { code: 'NETWORK_ERROR', error: 'Could not verify household sync code.' },
      { code: 'permission-denied', error: 'Missing or insufficient permissions.' }
    ]) {
      const state = store.getState();
      state.isAuthenticated = false;
      state.isHouseholdConfigured = false;
      state.householdSetupStep = 'auth';
      state.household.syncCode = '';
      state.isDeviceRevoked = false;

      const callOrder = [];
      ledgerClient.setCallableForTest(async (payload) => {
        callOrder.push(`ledger:${payload.action}`);
        return { joined: true, role: 'parent' };
      });
      firestoreSync.joinHousehold = async (code, opts) => {
        callOrder.push(`sync:joinHousehold:${code}:skip=${Boolean(opts?.skipLedgerJoin)}`);
        return { success: false, code: failCase.code, error: failCase.error };
      };

      await firebaseAuth.handleAuthUser(coParentUser);

      assert.deepEqual(
        callOrder,
        ['ledger:joinHousehold', `sync:joinHousehold:${targetCode}:skip=true`],
        `handleAuthUser must await joinHouseholdOnStart before joinHousehold (${failCase.code})`
      );
      assert.equal(state.isHouseholdConfigured, false, `isHouseholdConfigured must stay false on ${failCase.code}`);
      assert.equal(state.householdSetupStep, 'join', `householdSetupStep must be 'join' on ${failCase.code}`);
      assert.notEqual(state.household.syncCode, targetCode, `syncCode must not be committed on ${failCase.code}`);

      const html = renderLandingAuthModal();
      assert.ok(html.includes(`value="${targetCode}"`), `LandingAuthModal must pre-fill ${targetCode} on ${failCase.code}`);
      assert.ok(html.includes('id="join-error-banner"'), `LandingAuthModal must show join-error-banner on ${failCase.code}`);
      assert.ok(html.includes('id="btn-join-retry"'), `LandingAuthModal must show btn-join-retry on ${failCase.code}`);
      if (failCase.code === 'TIMEOUT') {
        assert.ok(
          html.includes('We found your invited household, but the connection timed out before syncing. Tap Retry to connect.'),
          'TIMEOUT recovery banner should match approved recovery copy'
        );
      }
    }

    // 3a-bis. A device already paired and ready on this same household is NOT demoted to the
    // Join screen by a transient boot-time join failure (existing family devices keep working).
    {
      const readyState = store.getState();
      readyState.isAuthenticated = true;
      readyState.isHouseholdConfigured = true;
      readyState.householdSetupStep = 'ready';
      readyState.household.syncCode = targetCode;
      readyState.isDeviceRevoked = false;
      store.clearPendingJoinRecovery();
      ledgerClient.setCallableForTest(async () => ({ joined: true, role: 'parent' }));
      firestoreSync.joinHousehold = async () => ({ success: false, code: 'TIMEOUT', error: 'Timed out while verifying household sync code.' });

      await firebaseAuth.handleAuthUser(coParentUser);

      assert.equal(readyState.isHouseholdConfigured, true, 'Already-ready device must stay configured on a transient join timeout');
      assert.equal(readyState.householdSetupStep, 'ready', 'Already-ready device must stay ready on a transient join timeout');
      assert.equal(readyState.household.syncCode, targetCode, 'Already-ready device keeps its household code');
      assert.equal(store.getPendingJoinRecovery(), null, 'No join recovery prompt for an already-ready device');
    }

    // 3b. Clicking Retry on the pre-filled Join screen recovers and connects
    const state = store.getState();
    let retryCodeReceived = '';
    store.setSyncService({
      getDeviceId: () => 'dev_retry_1',
      getDeviceName: () => 'Jordan Phone',
      joinHousehold: async (code) => {
        retryCodeReceived = code;
        return { success: true, ledgerJoined: true, householdName: 'The Hero Family' };
      },
      pushStateToCloud: () => {}
    });

    const retryListeners = [];
    const mockRetryBtn = {
      addEventListener: (ev, fn) => { if (ev === 'click') retryListeners.push(fn); }
    };
    const mockCodeInput = { value: targetCode, addEventListener: () => {} };
    const mockJoinBtn = { disabled: false };
    const origGetById = document.getElementById;
    document.getElementById = (id) => {
      if (id === 'btn-join-retry') return mockRetryBtn;
      if (id === 'input-join-code') return mockCodeInput;
      if (id === 'btn-join-family') return mockJoinBtn;
      return null;
    };
    try {
      attachLandingAuthModalListeners();
      assert.equal(retryListeners.length, 1, 'Retry button click listener should be attached');
      await retryListeners[0]();
    } finally {
      document.getElementById = origGetById;
    }

    assert.equal(retryCodeReceived, targetCode, 'Retry should submit the pre-filled targetCode');
    assert.equal(state.isHouseholdConfigured, true, 'Successful retry must configure household');
    assert.equal(state.householdSetupStep, 'ready', 'Successful retry must transition to ready');
  } finally {
    ledgerClient._resetForTest();
    persistentLink.lookupHouseholdForUser = origLookup;
    if (origIsCurrent) persistentLink.isSessionCurrent = origIsCurrent;
    if (origEstablish) persistentLink.establishPersistentLink = origEstablish;
    firestoreSync.joinHousehold = origJoin;
    firestoreSync.currentCode = origCurrentCode;
    firestoreSync.unsubscribe = origUnsub;
  }

  console.log('  ✅ Auto-discovery join failures route to pre-filled Join recovery screen and Retry succeeds');
}

async function testParentPortalOnlineLegacyAndOfflineFallbackUI() {
  const { store } = await import('../src/state/store.js');
  const { walletService } = await import('../src/services/walletService.js');
  const { ledgerClient } = await import('../src/services/ledgerClient.js');
  const { renderParentPortalView, attachParentPortalListeners } = await import('../src/views/ParentPortalView.js');

  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origGetById = document.getElementById;
  const origQueryAll = document.querySelectorAll;

  const setOnline = (online) => {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: { onLine: online, userAgent: 'test-agent' }
    });
  };

  try {
    walletService.setLedgerMode('legacy');
    assert.equal(walletService.isLegacyLedger(), true, 'test starts in legacy ledger mode');

    const state = store.getState();
    state.household = {
      name: 'Legacy Hero Family',
      syncCode: 'HERO-LEG4455',
      parentUser: { uid: 'uid_owner', email: 'owner@legacy.org', displayName: 'Owner', isAnonymous: false },
      parents: [{ uid: 'uid_owner', email: 'owner@legacy.org', displayName: 'Owner', role: 'owner', status: 'active' }],
      parentUids: ['uid_owner'],
      parentEmails: ['owner@legacy.org'],
      pendingParentEmails: []
    };

    const runInviteFlow = async ({ email, online }) => {
      setOnline(online);
      const clickHandlers = {};
      const makeBtn = (id) => ({
        id,
        addEventListener: (ev, fn) => {
          if (ev === 'click') clickHandlers[id] = fn;
        },
        getAttribute: () => ''
      });
      const openBtn = makeBtn('admin-add-parent-btn');
      const submitBtn = makeBtn('add-parent-submit-btn');
      const closeBtn = makeBtn('add-parent-modal-close-btn');
      const emailInput = { value: email, addEventListener: () => {}, getAttribute: () => null };
      const nameInput = { value: 'Partner' };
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

      attachParentPortalListeners();
      clickHandlers['admin-add-parent-btn']();
      attachParentPortalListeners();
      await clickHandlers['add-parent-submit-btn']();
      const html = renderParentPortalView();
      if (clickHandlers['add-parent-modal-close-btn']) {
        clickHandlers['add-parent-modal-close-btn']();
      }
      return html;
    };

    // 4a. Online legacy household routes through ledgerClient.run('addParent') and confirms auto-discovery
    const ledgerCalls = [];
    ledgerClient.setCallableForTest(async (payload) => {
      ledgerCalls.push(payload);
      return {
        added: true,
        parent: { uid: null, email: payload.args.email.toLowerCase(), displayName: 'Partner', role: 'admin', status: 'pending' },
        parents: [
          ...state.household.parents,
          { uid: null, email: payload.args.email.toLowerCase(), displayName: 'Partner', role: 'admin', status: 'pending' }
        ],
        parentEmails: ['owner@legacy.org'],
        pendingParentEmails: [payload.args.email.toLowerCase()]
      };
    });

    const onlineHtml = await runInviteFlow({ email: 'online-partner@legacy.org', online: true });
    assert.equal(
      ledgerCalls.some((c) => c.action === 'addParent' && c.code === 'HERO-LEG4455' && c.args.email === 'online-partner@legacy.org'),
      true,
      'Online legacy household must route addParent through ledgerClient.run'
    );
    assert.ok(onlineHtml.includes('Co-Parent Authorized!'), 'Online server invite must show Co-Parent Authorized! title');
    assert.ok(onlineHtml.includes('Continue with Google'), 'Online server invite must confirm automatic Google sign-in');
    assert.equal(onlineHtml.includes('id="add-parent-offline-handoff-notice"'), false, 'Online server invite must not show offline notice');

    // 4b. Offline legacy household falls back locally and omits automatic Google join promise
    ledgerCalls.length = 0;
    const offlineHtml = await runInviteFlow({ email: 'offline-partner@legacy.org', online: false });
    assert.equal(ledgerCalls.length, 0, 'Offline legacy household must not call ledgerClient.run');
    assert.ok(offlineHtml.includes('id="add-parent-offline-handoff-notice"'), 'Offline fallback must render manual handoff notice');
    assert.ok(offlineHtml.includes('Co-Parent Saved Locally'), 'Offline fallback must display local save heading');
    assert.ok(offlineHtml.includes('Join Existing Household'), 'Offline fallback must guide manual sync-code entry');
    assert.equal(offlineHtml.includes('join automatically'), false, 'Offline fallback must NOT promise automatic Google join');
    assert.equal(offlineHtml.includes('Continue with Google'), false, 'Offline fallback must NOT promise Continue with Google auto-join');

    // 4c. Online legacy household whose server addParent is refused (e.g. anonymous/PIN-only parent)
    // keeps the pre-existing local co-parent behaviour instead of failing.
    ledgerCalls.length = 0;
    ledgerClient.setCallableForTest(async (payload) => {
      ledgerCalls.push(payload);
      const err = new Error('Only a parent can manage parents');
      err.code = 'functions/permission-denied';
      throw err;
    });
    const refusedHtml = await runInviteFlow({ email: 'refused-partner@legacy.org', online: true });
    assert.equal(ledgerCalls.some((c) => c.action === 'addParent'), true, 'Online legacy household still tries the server first');
    assert.ok(refusedHtml.includes('Co-Parent Saved Locally'), 'Legacy server refusal must fall back to the local co-parent list');
    assert.equal(refusedHtml.includes('Continue with Google'), false, 'Legacy local fallback must NOT promise automatic Google join');
    assert.ok(
      (store.getState().household.parents || []).some((p) => String(p?.email || '').toLowerCase() === 'refused-partner@legacy.org'),
      'Legacy fallback must add the co-parent locally'
    );
  } finally {
    ledgerClient._resetForTest();
    document.getElementById = origGetById;
    document.querySelectorAll = origQueryAll;
    if (origNavDesc) {
      Object.defineProperty(globalThis, 'navigator', origNavDesc);
    }
  }

  console.log('  ✅ ParentPortalView routes online legacy invites to server and shows honest manual handoff when offline');
}

async function main() {
  console.log('🧪 Running Co-Parent Invites & Membership-First Join Verification...');
  await testServerLegacyAndAuthoritativeInvites();
  await testMembershipFirstJoinAndStrictReads();
  await testAuthAutoDiscoveryFailureRecoveryAndRetry();
  await testParentPortalOnlineLegacyAndOfflineFallbackUI();
  console.log('🎉 All co-parent invite & membership-first join checks passed!');
  process.exit(0);
}

main().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});

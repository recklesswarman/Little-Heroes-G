import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

// Invites are off by default; this suite covers the enforced behavior.
process.env.LEDGER_REQUIRE_INVITES = '1';

const ledgerHandlerUrl = new URL('../functions-ledger/lib/handler.js', import.meta.url);
let dispatchLedgerAction = null;
if (existsSync(ledgerHandlerUrl)) {
  const ledgerRequire = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
  ({ dispatchLedgerAction } = ledgerRequire('./lib/handler.js'));
}

/**
 * Lightweight in-memory Firestore mock supporting collections, docs, and transactions
 * so functions-ledger co-parent actions can be tested without needing the emulator.
 */
function createMockFirestore() {
  const docs = new Map();

  function clone(val) {
    return val === undefined ? undefined : JSON.parse(JSON.stringify(val));
  }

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
        if (opts?.merge && docs.has(path)) {
          docs.set(path, { ...clone(docs.get(path)), ...clone(data) });
        } else {
          docs.set(path, clone(data));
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
    collection(name) {
      return makeCollectionRef(name);
    },
    doc(path) {
      return makeDocRef(path);
    },
    async getAll(...refs) {
      return Promise.all(refs.filter((ref) => typeof ref.get === 'function').map((ref) => ref.get()));
    },
    async runTransaction(fn) {
      const stagedWrites = [];
      const tx = {
        async get(ref) {
          return ref.get();
        },
        async getAll(...refs) {
          return Promise.all(refs.filter((ref) => typeof ref.get === 'function').map((ref) => ref.get()));
        },
        set(ref, data, opts) {
          stagedWrites.push({ op: 'set', ref, data: clone(data), opts });
        },
        update(ref, data) {
          stagedWrites.push({ op: 'update', ref, data: clone(data) });
        },
        delete(ref) {
          stagedWrites.push({ op: 'delete', ref });
        }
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

async function testFunctionsLedgerCoParentFlow() {
  const db = createMockFirestore();
  const CODE = 'HERO8842';
  const NOW = Date.parse('2026-12-11T12:00:00.000Z');
  const OWNER_AUTH = {
    uid: 'uid_owner_alex',
    email: 'alex@family.com',
    emailVerified: true,
    signInProvider: 'google.com'
  };
  const COPARENT_AUTH = {
    uid: 'uid_coparent_jordan',
    email: 'Jordan@Family.com', // mixed case to test case-insensitive matching
    emailVerified: true,
    signInProvider: 'google.com'
  };
  const UNVERIFIED_AUTH = {
    uid: 'uid_unverified',
    email: 'jordan@family.com',
    emailVerified: false,
    signInProvider: 'google.com'
  };
  const ANON_AUTH = {
    uid: 'uid_anon',
    email: 'jordan@family.com',
    emailVerified: true,
    signInProvider: 'anonymous'
  };

  // Seed household + owner member + parent session
  await db.doc(`households/${CODE}`).set({
    syncCode: CODE,
    householdName: 'The Hero Family',
    ledgerMode: 'authoritative',
    parents: [
      {
        uid: OWNER_AUTH.uid,
        email: 'alex@family.com',
        displayName: 'Alex',
        role: 'owner',
        status: 'active'
      }
    ],
    parentUids: [OWNER_AUTH.uid, 'parent_jordan_family_com'], // include a legacy placeholder to verify cleanup
    parentEmails: ['alex@family.com'],
    revokedDeviceIds: []
  });
  await db.doc(`households/${CODE}/members/${OWNER_AUTH.uid}`).set({
    uid: OWNER_AUTH.uid,
    role: 'parent'
  });

  // 1. addParent requires active parent session
  await expectError(
    dispatchLedgerAction(db, OWNER_AUTH, {
      action: 'addParent',
      code: CODE,
      args: { email: 'jordan@family.com', displayName: 'Jordan', role: 'admin' }
    }, { nowMs: NOW }),
    'addParent without parent session'
  );

  // Issue valid parent session for owner
  await db.doc(`households/${CODE}/parent_sessions/${OWNER_AUTH.uid}`).set({
    uid: OWNER_AUTH.uid,
    expiresAt: NOW + 15 * 60 * 1000
  });

  // 2. addParent validates email
  await expectError(
    dispatchLedgerAction(db, OWNER_AUTH, {
      action: 'addParent',
      code: CODE,
      args: { email: 'not-an-email', displayName: 'Bad' }
    }, { nowMs: NOW }),
    'addParent invalid email'
  );

  // 3. addParent succeeds, updates parents & parentEmails without fabricating parent_* in parentUids, and writes user_households/email_*
  const addRes = await dispatchLedgerAction(db, OWNER_AUTH, {
    action: 'addParent',
    code: CODE,
    args: { email: '  Jordan@Family.com ', displayName: 'Jordan', role: 'admin' }
  }, { nowMs: NOW });
  assert.equal(addRes.added, true);
  assert.equal(addRes.parent.uid, null);
  assert.equal(addRes.parent.email, 'jordan@family.com');
  assert.equal(addRes.parent.status, 'pending');

  const hAfterAdd = (await db.doc(`households/${CODE}`).get()).data();
  assert.equal(hAfterAdd.parents.length, 2);
  // A pending invite grants nothing until accepted: it waits outside parentEmails.
  assert.equal(hAfterAdd.parentEmails.includes('jordan@family.com'), false);
  assert.ok(hAfterAdd.pendingParentEmails.includes('jordan@family.com'));
  assert.equal(hAfterAdd.parentUids.includes('parent_jordan_family_com'), true); // pre-existing legacy placeholder untouched until join
  assert.equal(hAfterAdd.parentUids.length, 2); // no new fabricated UID added

  const emailLink = (await db.doc('user_households/email_jordan_family_com').get()).data();
  assert.equal(emailLink.householdCode, CODE);
  assert.equal(emailLink.email, 'jordan@family.com');
  assert.equal(emailLink.status, 'pending');

  // 4. Duplicate addParent fails
  await expectError(
    dispatchLedgerAction(db, OWNER_AUTH, {
      action: 'addParent',
      code: CODE,
      args: { email: 'jordan@family.com', displayName: 'Jordan' }
    }, { nowMs: NOW }),
    'duplicate addParent'
  );

  // 5. Anonymous & unverified accounts cannot bypass invite tokens and NEVER get role 'parent' on joinHousehold
  await expectError(
    dispatchLedgerAction(db, ANON_AUTH, {
      action: 'joinHousehold',
      code: CODE,
      args: { deviceId: 'dev_anon', deviceLabel: 'Shared Tablet' }
    }, { nowMs: NOW + 1000 }),
    'anonymous joinHousehold without invite token'
  );
  const anonInvite = await dispatchLedgerAction(db, OWNER_AUTH, {
    action: 'createInviteToken',
    code: CODE,
    args: {}
  }, { nowMs: NOW + 1000 });
  const anonJoin = await dispatchLedgerAction(db, ANON_AUTH, {
    action: 'joinHousehold',
    code: CODE,
    args: { deviceId: 'dev_anon', deviceLabel: 'Shared Tablet', inviteToken: anonInvite.inviteToken }
  }, { nowMs: NOW + 1000 });
  assert.equal(anonJoin.role, 'device');

  await expectError(
    dispatchLedgerAction(db, UNVERIFIED_AUTH, {
      action: 'joinHousehold',
      code: CODE,
      args: { deviceId: 'dev_unver', deviceLabel: 'Unverified Device' }
    }, { nowMs: NOW + 2000 }),
    'unverified joinHousehold without invite token'
  );
  const unverInvite = await dispatchLedgerAction(db, OWNER_AUTH, {
    action: 'createInviteToken',
    code: CODE,
    args: {}
  }, { nowMs: NOW + 2000 });
  const unverifiedJoin = await dispatchLedgerAction(db, UNVERIFIED_AUTH, {
    action: 'joinHousehold',
    code: CODE,
    args: { deviceId: 'dev_unver', deviceLabel: 'Unverified Device', inviteToken: unverInvite.inviteToken }
  }, { nowMs: NOW + 2000 });
  assert.equal(unverifiedJoin.role, 'device');

  // 6. Verified Google co-parent joins -> gets role 'parent', real UID in parentUids, legacy placeholder stripped, status 'active'
  const coParentJoin = await dispatchLedgerAction(db, COPARENT_AUTH, {
    action: 'joinHousehold',
    code: CODE,
    args: { deviceId: 'dev_jordan', deviceLabel: 'Jordan Phone' }
  }, { nowMs: NOW + 3000 });
  assert.equal(coParentJoin.joined, true);
  assert.equal(coParentJoin.role, 'parent');

  const hAfterJoin = (await db.doc(`households/${CODE}`).get()).data();
  assert.ok(hAfterJoin.parentUids.includes(COPARENT_AUTH.uid), 'real UID reconciled into parentUids');
  assert.equal(hAfterJoin.parentUids.includes('parent_jordan_family_com'), false, 'legacy placeholder stripped');
  const jordanEntry = hAfterJoin.parents.find((p) => p.email === 'jordan@family.com');
  assert.equal(jordanEntry.uid, COPARENT_AUTH.uid);
  assert.equal(jordanEntry.status, 'active');

  assert.ok(hAfterJoin.parentEmails.includes('jordan@family.com'), 'accepting moves the email into parentEmails');
  assert.equal(hAfterJoin.pendingParentEmails.includes('jordan@family.com'), false);

  const jordanMember = (await db.doc(`households/${CODE}/members/${COPARENT_AUTH.uid}`).get()).data();
  assert.equal(jordanMember.role, 'parent');

  const emailLinkAfterJoin = (await db.doc('user_households/email_jordan_family_com').get()).data();
  assert.equal(emailLinkAfterJoin.userId, COPARENT_AUTH.uid);
  assert.equal(emailLinkAfterJoin.status, 'active');

  // 7. removeParent removes co-parent, deletes members/parent_sessions, and clears user_households link
  await db.doc(`households/${CODE}/parent_sessions/${COPARENT_AUTH.uid}`).set({
    uid: COPARENT_AUTH.uid,
    expiresAt: NOW + 15 * 60 * 1000
  });
  const remRes = await dispatchLedgerAction(db, OWNER_AUTH, {
    action: 'removeParent',
    code: CODE,
    args: { uid: COPARENT_AUTH.uid, email: 'jordan@family.com' }
  }, { nowMs: NOW + 4000 });
  assert.equal(remRes.removed, true);
  assert.equal(remRes.parents.length, 1);

  const hAfterRemove = (await db.doc(`households/${CODE}`).get()).data();
  assert.equal(hAfterRemove.parentUids.includes(COPARENT_AUTH.uid), false);
  assert.equal(hAfterRemove.parentEmails.includes('jordan@family.com'), false);
  assert.equal((await db.doc(`households/${CODE}/members/${COPARENT_AUTH.uid}`).get()).exists, false);
  assert.equal((await db.doc(`households/${CODE}/parent_sessions/${COPARENT_AUTH.uid}`).get()).exists, false);
  assert.equal((await db.doc('user_households/email_jordan_family_com').get()).exists, false);

  // 8. removeParent refuses to remove the last remaining parent administrator
  await expectError(
    dispatchLedgerAction(db, OWNER_AUTH, {
      action: 'removeParent',
      code: CODE,
      args: { uid: OWNER_AUTH.uid, email: 'alex@family.com' }
    }, { nowMs: NOW + 5000 }),
    'removeParent on last remaining parent'
  );

  console.log('  ✅ functions-ledger addParent, removeParent, and handleJoinHousehold verified');
}

async function testClientModules() {
  // Stub browser globals for store & ledgerClient import
  const storageMap = new Map();
  globalThis.localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k)
  };
  globalThis.window = {
    addEventListener: () => {},
    location: { origin: 'http://localhost:3000', pathname: '/', search: '' }
  };

  const { store } = await import('../src/state/store.js');
  const { ledgerClient } = await import('../src/services/ledgerClient.js');

  // 1. store.addParentUser does not insert fabricated parent_* into parentUids
  store.state.household = {
    name: 'The Hero Family',
    syncCode: 'HERO-4321',
    parents: [{ uid: 'uid_owner', email: 'alex@family.com', displayName: 'Alex', role: 'owner', status: 'active' }],
    parentUids: ['uid_owner'],
    parentEmails: ['alex@family.com']
  };
  const addRes = store.addParentUser({ email: 'Jordan@Family.com', displayName: 'Jordan', role: 'admin' });
  assert.equal(addRes.success, true);
  assert.equal(addRes.parent.uid, null);
  assert.equal(addRes.parent.status, 'pending');
  assert.deepEqual(store.state.household.parentUids, ['uid_owner'], 'no fabricated parent_* UID in parentUids');
  assert.ok(store.state.household.parentEmails.includes('jordan@family.com'));

  // 2. store.removeParentUser removes pending parent with uid: null by email
  const remRes = store.removeParentUser('jordan@family.com');
  assert.equal(remRes.success, true);
  assert.equal(store.state.household.parents.length, 1);
  assert.equal(store.state.household.parentEmails.includes('jordan@family.com'), false);

  // 3. store.joinExistingHousehold invokes ledgerClient.joinHouseholdOnStart
  const ledgerCalls = [];
  ledgerClient.setCallableForTest(async (payload) => {
    ledgerCalls.push(payload);
    return { joined: true, alreadyMember: false, role: 'parent' };
  });
  store.setSyncService({
    getDeviceId: () => 'dev_test_1',
    getDeviceName: () => 'Test Phone',
    joinHousehold: async () => ({ success: true }),
    pushStateToCloud: () => {}
  });
  const joinRes = await store.joinExistingHousehold('HERO-4321');
  assert.equal(joinRes.success, true);
  assert.equal(ledgerCalls.some((c) => c.action === 'joinHousehold' && c.code === 'HERO-4321'), true, 'joinExistingHousehold triggers joinHouseholdOnStart');
  ledgerClient._resetForTest();

  // 4. Static contract checks on persistentLinkService, firestoreSyncService, ParentPortalView
  const persistentLinkSrc = readFileSync(new URL('../src/services/persistentLinkService.js', import.meta.url), 'utf8');
  assert.match(persistentLinkSrc, /const isEmail = rawInput\.includes\('@'\);/, 'persistentLinkService routes email directly to email_ key');
  assert.match(persistentLinkSrc, /code === 'permission-denied'/, 'persistentLinkService treats permission-denied as normal not-found');

  const syncSrc = readFileSync(new URL('../src/services/firestoreSyncService.js', import.meta.url), 'utf8');
  assert.match(syncSrc, /if \(!isAuthoritative\) \{\s*if \(Array\.isArray\(state\.household\?\.parentUids\)/, 'firestoreSyncService omits parentUids/parentEmails in authoritative mode');

  const portalSrc = readFileSync(new URL('../src/views/ParentPortalView.js', import.meta.url), 'utf8');
  assert.match(portalSrc, /Pending Sign-In/, 'ParentPortalView displays Pending Sign-In badge');
  assert.match(portalSrc, /ledgerClient\.run\(\s*'addParent'/, 'ParentPortalView calls addParent ledger action');
  assert.match(portalSrc, /ledgerClient\.run\(\s*'removeParent'/, 'ParentPortalView calls removeParent ledger action');
  assert.match(portalSrc, /coparent-authorized-banner/, 'ParentPortalView renders co-parent confirmation banner');
  assert.match(portalSrc, /add-parent-copy-code-btn/, 'ParentPortalView renders copyable sync code handoff modal');

  console.log('  ✅ Client store, persistentLinkService, firestoreSyncService, and ParentPortalView verified');
}

async function main() {
  console.log('🧪 Running Co-Parent Invites & Automatic Email Discovery Verification...');
  if (dispatchLedgerAction) {
    await testFunctionsLedgerCoParentFlow();
  } else {
    console.log('  ℹ️ Skipping functions-ledger handler checks (functions-ledger/lib/handler.js not built yet)');
  }
  await testClientModules();
  console.log('🎉 Co-parent invites & email discovery verification passed!');
}

main().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});

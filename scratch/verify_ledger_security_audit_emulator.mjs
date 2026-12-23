/**
 * scratch/verify_ledger_security_audit_emulator.mjs
 *
 * Firestore emulator + functions-ledger unit/integration tests for:
 *  - households/{code}/security_audit/{id} immutable audit documents + 90-day expireAt TTL
 *  - Structured Cloud Logging output via firebase-functions/logger
 *  - auth.ts: join, revoked rejoin, device revocation, PIN outcomes (not_configured, wrong,
 *    just_locked, locked, ok), first-PIN claim, PIN change (never leaking raw PINs/hashes)
 *  - passkeys.ts: registration, verification failure, lockout, WebAuthn clone counter detection,
 *    successful auth, and passkey removal
 *  - handler.ts: unauthenticated call structured log and authorization failure audit record
 *  - Best-effort error handling: audit write failures never block unlock or hide rejections
 *  - firestore.rules: clients cannot create/update/delete security_audit docs; non-parent devices
 *    cannot read them; signed-in household parent members can read them.
 *
 * Run inside `firebase emulators:exec --only firestore`.
 */
import './_require_firestore_emulator.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';

const ledgerRequire = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp, deleteApp } = ledgerRequire('firebase-admin/app');
const { getFirestore, Timestamp } = ledgerRequire('firebase-admin/firestore');
const { dispatchLedgerAction } = ledgerRequire('./lib/handler.js');
const { AUDIT_TTL_MS, recordSecurityEvent } = ledgerRequire('./lib/securityAudit.js');
const loggerMod = ledgerRequire('firebase-functions/logger');

const PROJECT_ID = 'little-heroes-quest-8842';
const [HOST, PORT] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
const CODE = 'AUDIT01';
const NOW = Date.parse('2026-12-11T15:00:00.000Z');

const TABLET = { uid: 'anon_tablet', email: null, emailVerified: false, signInProvider: 'anonymous' };
const KID = { uid: 'anon_kid', email: null, emailVerified: false, signInProvider: 'anonymous' };
const OUTSIDER = { uid: 'google_outsider', email: 'outsider@example.com', emailVerified: true, signInProvider: 'google.com' };
const GOOGLE_PARENT = { uid: 'google_parent', email: 'parent@example.com', emailVerified: true, signInProvider: 'google.com' };

async function rejects(promise, codeWanted, label) {
  try {
    await promise;
  } catch (err) {
    if (codeWanted) assert.equal(err.code, codeWanted, `${label}: wrong error (${err.code}: ${err.message})`);
    return err;
  }
  assert.fail(`${label}: expected an error`);
}

async function run() {
  console.log(`🧪 Running security audit & Firestore rules suite against ${HOST}:${PORT}...`);

  // Capture structured logs emitted via firebase-functions/logger
  const capturedLogs = [];
  const origInfo = loggerMod.info;
  const origWarn = loggerMod.warn;
  const origError = loggerMod.error;
  loggerMod.info = (msg, payload) => { capturedLogs.push({ level: 'INFO', msg, payload }); };
  loggerMod.warn = (msg, payload) => { capturedLogs.push({ level: 'WARNING', msg, payload }); };
  loggerMod.error = (msg, payload) => { capturedLogs.push({ level: 'ERROR', msg, payload }); };

  const testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { host: HOST, port: Number(PORT) || 8080, rules: readFileSync('firestore.rules', 'utf8') }
  });
  await testEnv.clearFirestore();

  const adminApp = initializeApp({ projectId: PROJECT_ID }, 'security-audit-admin');
  const db = getFirestore(adminApp);
  const hRef = db.collection('households').doc(CODE);
  const auditCol = hRef.collection('security_audit');
  const call = (auth, action, args = {}, nowMs = NOW, extraOpts = {}) =>
    dispatchLedgerAction(db, auth, { action, code: CODE, args }, { nowMs, ...extraOpts });

  const allAuditDocs = async () => {
    const snap = await auditCol.orderBy('createdAt', 'asc').get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  };

  try {
    // 1. Unauthenticated call emits structured log
    await rejects(
      dispatchLedgerAction(db, null, { action: 'verifyParentPin', code: CODE }, { nowMs: NOW }),
      'unauthenticated',
      'unauthenticated dispatch'
    );
    const unauthLog = capturedLogs.find((l) => l.payload?.event === 'auth_unauthenticated');
    assert.ok(unauthLog, 'unauthenticated call must emit structured log');
    assert.ok(unauthLog.payload.householdTag && unauthLog.payload.householdTag !== CODE, 'household code is tagged, not raw');
    assert.ok(!JSON.stringify(unauthLog.payload).includes(CODE), 'raw household code never logged');
    assert.equal(unauthLog.payload.details.action, 'verifyParentPin');
    console.log('  ✅ unauthenticated dispatch emits structured log');

    // Setup household & members
    await call(GOOGLE_PARENT, 'createHousehold', {
      name: 'Audit Family',
      timeZone: 'America/New_York',
      firstHero: { id: 'hero_a', name: 'Hero A', coins: 100, points: 50, level: 1 }
    });
    await hRef.update({
      parentUids: [TABLET.uid, GOOGLE_PARENT.uid],
      parentEmails: ['parent@example.com']
    });
    await call(TABLET, 'joinHousehold', { deviceId: 'tablet_1', deviceLabel: 'Family Tablet' }, NOW + 100);
    await call(GOOGLE_PARENT, 'joinHousehold', { deviceId: 'parent_phone', deviceLabel: 'Parent Phone' }, NOW + 200);
    const { inviteToken: kidInvite } = await call(GOOGLE_PARENT, 'createInviteToken', {}, NOW + 250);
    await call(KID, 'joinHousehold', { deviceId: 'kid_1', deviceLabel: 'Kid Tablet', inviteToken: kidInvite }, NOW + 300);
    // Re-joining on every app start is not an audit event.
    await call(KID, 'joinHousehold', { deviceId: 'kid_1', deviceLabel: 'Kid Tablet' }, NOW + 310);

    // 2. Authorization failure in dispatchLedgerAction (non-member calling recordActivity)
    await rejects(
      call(OUTSIDER, 'recordActivity', { heroId: 'hero_a', activityType: 'habit', activityId: 'brush_teeth' }, NOW + 400),
      'permission-denied',
      'outsider recordActivity'
    );

    // 3. PIN verify when not_configured
    await rejects(
      call(TABLET, 'verifyParentPin', { pin: '7391', deviceId: 'tablet_1' }, NOW + 500),
      'failed-precondition',
      'PIN not configured'
    );

    // 4. First-PIN claim & PIN change
    const FIRST_PIN = '7391';
    const SECOND_PIN = '8426';
    await call(TABLET, 'setParentPin', { newPin: FIRST_PIN, deviceId: 'tablet_1' }, NOW + 600);
    await call(TABLET, 'verifyParentPin', { pin: FIRST_PIN, deviceId: 'tablet_1' }, NOW + 700);
    await call(TABLET, 'setParentPin', { newPin: SECOND_PIN, deviceId: 'tablet_1' }, NOW + 800);

    // 5. Wrong PIN attempts -> just_locked -> locked -> Google parent bypass ok
    for (let i = 0; i < 5; i++) {
      await rejects(
        call(KID, 'verifyParentPin', { pin: '0000', deviceId: 'kid_1' }, NOW + 1000 + i * 10),
        null,
        `wrong PIN #${i + 1}`
      );
    }
    await rejects(
      call(TABLET, 'verifyParentPin', { pin: SECOND_PIN, deviceId: 'tablet_1' }, NOW + 2000),
      'resource-exhausted',
      'locked tablet attempt'
    );
    // Repeated taps on a locked PIN pad keep one audit document per actor per window.
    await rejects(
      call(TABLET, 'verifyParentPin', { pin: SECOND_PIN, deviceId: 'tablet_1' }, NOW + 2050),
      'resource-exhausted',
      'locked tablet attempt (repeat)'
    );
    const bypass = await call(GOOGLE_PARENT, 'verifyParentPin', { pin: SECOND_PIN, deviceId: 'parent_phone' }, NOW + 2100);
    assert.equal(bypass.unlocked, true);

    // 6. Device revocation & revoked rejoin block
    await call(GOOGLE_PARENT, 'revokeDevice', { deviceId: 'kid_1', actorDeviceId: 'parent_phone' }, NOW + 2200);
    await rejects(
      call(KID, 'joinHousehold', { deviceId: 'kid_new_id', deviceLabel: 'Kid Tablet' }, NOW + 2300),
      'permission-denied',
      'revoked kid rejoin'
    );

    // 7. Passkey register, clone detection, lockout, auth ok, and remove
    const RP_ID = 'littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app';
    const ORIGIN = `https://${RP_ID}`;
    await call(GOOGLE_PARENT, 'passkeyRegisterBegin', { rpId: RP_ID, origin: ORIGIN }, NOW + 2400);
    const reg = await call(
      GOOGLE_PARENT,
      'passkeyRegisterFinish',
      {
        rpId: RP_ID,
        origin: ORIGIN,
        label: 'Parent iPhone',
        deviceId: 'parent_phone',
        response: { id: 'cred-1' }
      },
      NOW + 2500,
      {
        verifyPasskeyRegister: async () => ({
          verified: true,
          registrationInfo: {
            credential: {
              id: 'cred-1',
              publicKey: new Uint8Array([1, 2, 3, 4]),
              counter: 10,
              transports: ['internal']
            }
          }
        })
      }
    );
    assert.equal(reg.registered, true);

    // Clone counter detection (stored counter is 10, authenticator returns 10)
    await call(GOOGLE_PARENT, 'passkeyAuthBegin', { rpId: RP_ID, origin: ORIGIN }, NOW + 2600);
    await rejects(
      call(
        GOOGLE_PARENT,
        'passkeyAuthFinish',
        { rpId: RP_ID, origin: ORIGIN, deviceId: 'parent_phone', response: { id: 'cred-1' } },
        NOW + 2700,
        {
          verifyPasskeyAuth: async () => ({
            verified: true,
            authenticationInfo: { newCounter: 10 }
          })
        }
      ),
      'permission-denied',
      'cloned passkey counter'
    );

    // Successful passkey auth (counter increases to 11)
    await call(GOOGLE_PARENT, 'passkeyAuthBegin', { rpId: RP_ID, origin: ORIGIN }, NOW + 2800);
    const pkOk = await call(
      GOOGLE_PARENT,
      'passkeyAuthFinish',
      { rpId: RP_ID, origin: ORIGIN, deviceId: 'parent_phone', response: { id: 'cred-1' } },
      NOW + 2900,
      {
        verifyPasskeyAuth: async () => ({
          verified: true,
          authenticationInfo: { newCounter: 11 }
        })
      }
    );
    assert.equal(pkOk.unlocked, true);

    // Trigger passkey lockout (5 failed verifications)
    for (let i = 0; i < 5; i++) {
      await call(GOOGLE_PARENT, 'passkeyAuthBegin', { rpId: RP_ID, origin: ORIGIN }, NOW + 3000 + i * 20);
      await rejects(
        call(
          GOOGLE_PARENT,
          'passkeyAuthFinish',
          { rpId: RP_ID, origin: ORIGIN, deviceId: 'parent_phone', response: { id: 'cred-1' } },
          NOW + 3010 + i * 20,
          { verifyPasskeyAuth: async () => ({ verified: false }) }
        ),
        'permission-denied',
        `passkey fail #${i + 1}`
      );
    }
    // Attempt while locked
    await rejects(
      call(
        GOOGLE_PARENT,
        'passkeyAuthFinish',
        { rpId: RP_ID, origin: ORIGIN, deviceId: 'parent_phone', response: { id: 'cred-1' } },
        NOW + 3500,
        { verifyPasskeyAuth: async () => ({ verified: true, authenticationInfo: { newCounter: 12 } }) }
      ),
      'resource-exhausted',
      'passkey locked attempt'
    );

    // Remove passkey
    await call(GOOGLE_PARENT, 'removePasskey', { credentialId: 'cred-1', deviceId: 'parent_phone' }, NOW + 3600);

    // Verify all expected security_audit documents exist and have 90-day expireAt TTL
    const docs = await allAuditDocs();
    const byEventOutcome = (ev, oc) => docs.filter((d) => d.event === ev && (!oc || d.outcome === oc));

    // TABLET and KID are new members on joinHousehold; GOOGLE_PARENT is already a "parent" member from
    // createHousehold, and KID's repeat join (same role) does not write another audit document.
    assert.equal(byEventOutcome('household_join', 'allowed').length, 2, 'new memberships and role changes audited, repeat joins skipped');
    // A denial for a caller-supplied household code is logged, never written under that household.
    assert.equal(byEventOutcome('auth_denied', 'denied').length, 0, 'catch-all denials are log-only');
    const deniedLog = capturedLogs.find((l) => l.payload?.event === 'auth_denied');
    assert.ok(deniedLog, 'unauthorized action logged');
    assert.equal(deniedLog.payload.details.action, 'recordActivity');
    assert.equal(byEventOutcome('pin_verify', 'not_configured').length, 1, 'pin not_configured audited');
    assert.equal(byEventOutcome('pin_first_claim', 'allowed').length, 1, 'first-PIN claim audited');
    assert.equal(byEventOutcome('pin_change', 'allowed').length, 1, 'PIN change audited');
    assert.equal(byEventOutcome('pin_verify', 'wrong').length, 4, '4 wrong PIN attempts audited');
    assert.equal(byEventOutcome('pin_verify', 'just_locked').length, 1, '5th wrong PIN lockout audited');
    assert.equal(byEventOutcome('pin_verify', 'locked').length, 1, 'locked PIN attempt audited');
    assert.equal(byEventOutcome('pin_verify', 'ok').length, 2, 'PIN unlocks audited');
    assert.equal(byEventOutcome('device_revoke', 'allowed').length, 1, 'device revocation audited');
    assert.equal(byEventOutcome('household_join_revoked', 'denied').length, 1, 'revoked rejoin block audited');
    assert.equal(byEventOutcome('passkey_register', 'allowed').length, 1, 'passkey registration audited');
    assert.equal(byEventOutcome('passkey_clone_detected', 'clone_detected').length, 1, 'passkey clone counter audited');
    assert.equal(byEventOutcome('passkey_clone_detected', 'clone_detected')[0].severity, 'ERROR');
    assert.equal(byEventOutcome('passkey_clone_detected', 'clone_detected')[0].details.storedCounter, 10);
    assert.equal(byEventOutcome('passkey_clone_detected', 'clone_detected')[0].details.newCounter, 10);
    assert.equal(byEventOutcome('passkey_auth', 'ok').length, 1, 'passkey auth ok audited');
    assert.equal(byEventOutcome('passkey_auth', 'failed').length, 4, '4 passkey failures audited');
    assert.equal(byEventOutcome('passkey_auth', 'just_locked').length, 1, 'passkey lockout audited');
    assert.equal(byEventOutcome('passkey_auth', 'locked').length, 1, 'passkey locked attempt audited');
    assert.equal(byEventOutcome('passkey_remove', 'allowed').length, 1, 'passkey removal audited');

    // Verify 90-day expireAt TTL and zero secret leakage across all audit docs & logs
    // Exclude randomly generated Firestore document IDs and requestId/latencyMs so a 4-digit PIN cannot false-positive.
    const docsWithoutId = docs.map(({ id: _docId, ...rest }) => rest);
    const logsWithoutRandomMeta = capturedLogs.map((entry) => {
      if (!entry || typeof entry.payload !== 'object' || entry.payload === null) return entry;
      const { requestId: _requestId, latencyMs: _latencyMs, ...payloadRest } = entry.payload;
      return { ...entry, payload: payloadRest };
    });
    const serializedDocs = JSON.stringify(docsWithoutId);
    const serializedLogs = JSON.stringify(logsWithoutRandomMeta);
    assert.ok(!serializedDocs.includes(FIRST_PIN), 'audit docs must never contain raw first PIN');
    assert.ok(!serializedDocs.includes(SECOND_PIN), 'audit docs must never contain raw second PIN');
    assert.ok(!serializedLogs.includes(FIRST_PIN), 'structured logs must never contain raw first PIN');
    assert.ok(!serializedLogs.includes(SECOND_PIN), 'structured logs must never contain raw second PIN');
    const securityLogs = JSON.stringify(capturedLogs.filter((l) => l.msg === 'security_event' || l.msg === 'security_audit_write_failed'));
    for (const secret of [CODE, TABLET.uid, KID.uid, GOOGLE_PARENT.uid, 'parent@example.com', 'kid_1', 'parent_phone', 'Parent iPhone']) {
      assert.ok(!securityLogs.includes(secret), `security logs must not contain raw ${secret}`);
      assert.ok(!serializedDocs.includes(secret), `audit docs must not contain raw ${secret}`);
    }

    for (const d of docs) {
      assert.ok(d.createdAt instanceof Timestamp, `doc ${d.event} missing createdAt Timestamp`);
      assert.ok(d.expireAt instanceof Timestamp, `doc ${d.event} missing expireAt Timestamp`);
      assert.equal(
        d.expireAt.toMillis() - d.createdAt.toMillis(),
        AUDIT_TTL_MS,
        `doc ${d.event} expireAt must be exactly 90 days after createdAt`
      );
    }
    console.log(`  ✅ verified ${docs.length} immutable security_audit documents with 90-day TTL and zero PIN leakage`);

    // 8. Best-effort resilience: audit write failure does not throw
    const failingDb = {
      collection() {
        return {
          doc() {
            return {
              collection() {
                return {
                  async add() { throw new Error('Simulated Firestore write outage'); }
                };
              }
            };
          }
        };
      }
    };
    await recordSecurityEvent(failingDb, CODE, GOOGLE_PARENT, {
      event: 'pin_verify',
      outcome: 'ok',
      nowMs: NOW + 4000
    });
    console.log('  ✅ recordSecurityEvent swallows audit write errors without blocking callers');

    // 9. Firestore rules tests on households/{code}/security_audit/{id}
    const sampleDocId = docs[0].id;
    const unauthDb = testEnv.unauthenticatedContext().firestore();
    const kidDb = testEnv.authenticatedContext(KID.uid, { firebase: { sign_in_provider: 'anonymous' } }).firestore();
    const tabletDb = testEnv.authenticatedContext(TABLET.uid, { firebase: { sign_in_provider: 'anonymous' } }).firestore();
    const outsiderDb = testEnv.authenticatedContext(OUTSIDER.uid, {
      email: OUTSIDER.email, email_verified: true, firebase: { sign_in_provider: 'google.com' }
    }).firestore();
    const parentDb = testEnv.authenticatedContext(GOOGLE_PARENT.uid, {
      email: GOOGLE_PARENT.email, email_verified: true, firebase: { sign_in_provider: 'google.com' }
    }).firestore();

    // Non-parent devices & outsiders cannot read
    await assertFails(getDoc(doc(unauthDb, `households/${CODE}/security_audit/${sampleDocId}`)));
    await assertFails(getDoc(doc(kidDb, `households/${CODE}/security_audit/${sampleDocId}`)));
    await assertFails(getDoc(doc(tabletDb, `households/${CODE}/security_audit/${sampleDocId}`)));
    await assertFails(getDoc(doc(outsiderDb, `households/${CODE}/security_audit/${sampleDocId}`)));
    await assertFails(getDocs(collection(tabletDb, `households/${CODE}/security_audit`)));

    // Signed-in household parent member CAN read (get + list)
    await assertSucceeds(getDoc(doc(parentDb, `households/${CODE}/security_audit/${sampleDocId}`)));
    await assertSucceeds(getDocs(collection(parentDb, `households/${CODE}/security_audit`)));

    // NO client (including signed-in parent) can create, update, or delete security_audit docs
    for (const [label, clientDb] of [['parent', parentDb], ['tablet', tabletDb], ['kid', kidDb], ['unauth', unauthDb]]) {
      await assertFails(setDoc(doc(clientDb, `households/${CODE}/security_audit/tamper_${label}`), { event: 'fake' }));
      await assertFails(updateDoc(doc(clientDb, `households/${CODE}/security_audit/${sampleDocId}`), { outcome: 'tampered' }));
      await assertFails(deleteDoc(doc(clientDb, `households/${CODE}/security_audit/${sampleDocId}`)));
    }
    console.log('  ✅ firestore.rules enforces server-only writes and parent-only reads on security_audit');

    console.log('\n🎉 All ledger security audit & Firestore rules tests passed!');
  } finally {
    loggerMod.info = origInfo;
    loggerMod.warn = origWarn;
    loggerMod.error = origError;
    await deleteApp(adminApp);
    await testEnv.cleanup();
  }
}

run().then(() => process.exit(0)).catch((err) => {
  console.error('❌ Security audit emulator test failed:', err);
  process.exit(1);
});

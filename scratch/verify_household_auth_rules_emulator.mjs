/**
 * scratch/verify_household_auth_rules_emulator.mjs
 *
 * Automated @firebase/rules-unit-testing suite running against the real Firebase Firestore
 * emulator using firestore.rules. Verifies:
 * 1. Unauthenticated get, create, and update on /households/{CODE} and get on
 *    /households/{CODE}/public/{id} fail with PERMISSION_DENIED (even when strictMemberReads is unset/false).
 * 2. Authenticated non-member get and update on /households/{CODE} fail with PERMISSION_DENIED
 *    regardless of lastWriterDeviceId or affectedKeys (including devices/revokedDeviceIds rejoin spoof).
 * 3. Anonymous users cannot claim parentUids via isBootstrapParentClaim() or create households
 *    (with or without parentUids); real (Google/email) accounts can create and bootstrap-claim when members.
 * 4. After handleRevokeDevice deletes members/{uid}, that UID cannot read or write
 *    /households/{CODE}, read /households/{CODE}/public/{id}, or modify revokedDeviceIds.
 * 5. Active authenticated members (including parents) cannot directly modify revokedDeviceIds
 *    from the client, while still being able to read and sync allowed household fields.
 *
 * Run inside `npx firebase-tools emulators:exec --only firestore --project little-heroes-quest-8842`.
 */

import './_require_firestore_emulator.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';

const ledgerRequire = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp, getApps } = ledgerRequire('firebase-admin/app');
const { getFirestore } = ledgerRequire('firebase-admin/firestore');
const { dispatchLedgerAction } = ledgerRequire('./lib/handler.js');

const PROJECT_ID = 'little-heroes-quest-8842';
const [HOST, PORT_STR] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
const PORT = Number(PORT_STR) || 8080;

const CODE = 'AUTHENF1';
const UNCLAIMED_CODE = 'UNCLAIM1';
const NOW = Date.parse('2026-12-09T18:00:00.000Z');

const PARENT_AUTH = {
  uid: 'uid_real_parent',
  email: 'parent@example.com',
  emailVerified: true,
  signInProvider: 'google.com'
};
const KID_AUTH = {
  uid: 'uid_kid_tablet',
  email: null,
  emailVerified: false,
  signInProvider: 'anonymous'
};
const OUTSIDER_AUTH = {
  uid: 'uid_outsider',
  email: 'stranger@example.com',
  emailVerified: true,
  signInProvider: 'google.com'
};
const ANON_MEMBER_AUTH = {
  uid: 'uid_anon_member',
  email: null,
  emailVerified: false,
  signInProvider: 'anonymous'
};

async function expectPermissionDenied(promise, label) {
  const err = await assertFails(promise);
  assert.match(
    String(err?.code || err?.message || ''),
    /permission-denied|PERMISSION_DENIED/i,
    `${label}: expected PERMISSION_DENIED, got ${err?.code || err?.message}`
  );
}

async function run() {
  console.log(`🧪 Running Household Auth & Membership Rules Suite against ${HOST}:${PORT}...`);

  const testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: HOST,
      port: PORT,
      rules: readFileSync('firestore.rules', 'utf8')
    }
  });
  await testEnv.clearFirestore();

  process.env.FIRESTORE_EMULATOR_HOST = `${HOST}:${PORT}`;
  const adminApp = getApps().find((a) => a.name === 'household-auth-rules-admin')
    || initializeApp({ projectId: PROJECT_ID }, 'household-auth-rules-admin');
  const adminDb = getFirestore(adminApp);

  try {
    // Seed primary household via authoritative createHousehold (strictMemberReads intentionally omitted/false)
    await dispatchLedgerAction(
      adminDb,
      PARENT_AUTH,
      {
        action: 'createHousehold',
        code: CODE,
        args: {
          name: 'Protected Family',
          timeZone: 'America/New_York',
          firstHero: { id: 'hero_1', name: 'Nova', coins: 100, points: 20, level: 1 }
        }
      },
      { nowMs: NOW }
    );
    await adminDb.doc(`households/${CODE}/public/walletSummary`).set({
      heroes: { hero_1: { coins: 100, points: 20, level: 1 } }
    });

    // Family tablet joins via joinHousehold Cloud Function with a parent-issued invite token
    const { inviteToken: kidInvite } = await dispatchLedgerAction(
      adminDb,
      PARENT_AUTH,
      { action: 'createInviteToken', code: CODE, args: {} },
      { nowMs: NOW }
    );
    await dispatchLedgerAction(
      adminDb,
      KID_AUTH,
      {
        action: 'joinHousehold',
        code: CODE,
        args: { deviceId: 'dev_kid_tablet', deviceLabel: 'Shared Kid Tablet', inviteToken: kidInvite }
      },
      { nowMs: NOW }
    );

    // Seed an unclaimed legacy household (no parentUids, no parentEmails, strictMemberReads: false)
    // with an already-enrolled anonymous member doc so joinHousehold re-joins cleanly.
    await adminDb.doc(`households/${UNCLAIMED_CODE}`).set({
      syncCode: UNCLAIMED_CODE,
      householdName: 'Unclaimed Legacy Family',
      ledgerMode: 'legacy',
      strictMemberReads: false,
      parentUids: [],
      parentEmails: [],
      revokedDeviceIds: [],
      devices: {}
    });
    await adminDb.doc(`households/${UNCLAIMED_CODE}/members/${ANON_MEMBER_AUTH.uid}`).set({
      uid: ANON_MEMBER_AUTH.uid,
      role: 'device',
      deviceId: 'dev_anon_unclaimed',
      deviceLabel: 'Anon Tablet'
    });
    await dispatchLedgerAction(
      adminDb,
      ANON_MEMBER_AUTH,
      {
        action: 'joinHousehold',
        code: UNCLAIMED_CODE,
        args: { deviceId: 'dev_anon_unclaimed', deviceLabel: 'Anon Tablet' }
      },
      { nowMs: NOW }
    );

    const unauthDb = testEnv.unauthenticatedContext().firestore();
    const outsiderDb = testEnv.authenticatedContext(OUTSIDER_AUTH.uid, {
      email: OUTSIDER_AUTH.email,
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' }
    }).firestore();
    const anonOutsiderDb = testEnv.authenticatedContext('uid_anon_outsider', {
      firebase: { sign_in_provider: 'anonymous' }
    }).firestore();
    const kidDb = testEnv.authenticatedContext(KID_AUTH.uid, {
      firebase: { sign_in_provider: 'anonymous' }
    }).firestore();
    const parentDb = testEnv.authenticatedContext(PARENT_AUTH.uid, {
      email: PARENT_AUTH.email,
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' }
    }).firestore();
    const anonMemberDb = testEnv.authenticatedContext(ANON_MEMBER_AUTH.uid, {
      firebase: { sign_in_provider: 'anonymous' }
    }).firestore();

    // -------------------------------------------------------------------------
    // 1. Unauthenticated get, create, update denied on /households & /public
    // -------------------------------------------------------------------------
    await expectPermissionDenied(getDoc(doc(unauthDb, 'households', CODE)), 'unauth get authoritative household');
    await expectPermissionDenied(getDoc(doc(unauthDb, 'households', UNCLAIMED_CODE)), 'unauth get legacy household');
    await expectPermissionDenied(getDoc(doc(unauthDb, 'households', 'DOESNOTEXIST')), 'unauth get non-existent household');
    await expectPermissionDenied(getDoc(doc(unauthDb, `households/${CODE}/public/walletSummary`)), 'unauth get public/walletSummary');
    await expectPermissionDenied(
      setDoc(doc(unauthDb, 'households', 'UNAUTH01'), { syncCode: 'UNAUTH01', householdName: 'Evil' }),
      'unauth create household'
    );
    await expectPermissionDenied(
      updateDoc(doc(unauthDb, 'households', CODE), { householdName: 'Hacked' }),
      'unauth update authoritative household'
    );
    await expectPermissionDenied(
      updateDoc(doc(unauthDb, 'households', UNCLAIMED_CODE), { householdName: 'Hacked', lastWriterDeviceId: 'spoofed' }),
      'unauth update legacy household'
    );
    await expectPermissionDenied(
      updateDoc(doc(unauthDb, 'households', UNCLAIMED_CODE), { devices: { dev_x: { revoked: false } }, revokedDeviceIds: [] }),
      'unauth rejoin bypass update'
    );
    console.log('  ✅ Unauthenticated get, create, update on /households and get on /public denied');

    // -------------------------------------------------------------------------
    // 2. Authenticated non-member get and update denied regardless of payload
    // -------------------------------------------------------------------------
    await expectPermissionDenied(getDoc(doc(outsiderDb, 'households', CODE)), 'non-member get authoritative household');
    await expectPermissionDenied(getDoc(doc(outsiderDb, 'households', UNCLAIMED_CODE)), 'non-member get legacy household');
    await expectPermissionDenied(getDoc(doc(outsiderDb, `households/${CODE}/public/walletSummary`)), 'non-member get public/walletSummary');
    await expectPermissionDenied(
      updateDoc(doc(outsiderDb, 'households', CODE), { householdName: 'Intruder', lastWriterDeviceId: 'brand_new_device' }),
      'non-member update authoritative household'
    );
    await expectPermissionDenied(
      updateDoc(doc(outsiderDb, 'households', UNCLAIMED_CODE), { householdName: 'Intruder', lastWriterDeviceId: 'brand_new_device' }),
      'non-member update legacy household'
    );
    await expectPermissionDenied(
      updateDoc(doc(outsiderDb, 'households', UNCLAIMED_CODE), { devices: { dev_intruder: { revoked: false } }, revokedDeviceIds: [] }),
      'non-member rejoin bypass update'
    );
    await expectPermissionDenied(
      updateDoc(doc(outsiderDb, 'households', UNCLAIMED_CODE), { parentUids: [OUTSIDER_AUTH.uid] }),
      'non-member bootstrap parentUids claim'
    );
    console.log('  ✅ Authenticated non-member get and update denied regardless of lastWriterDeviceId or affectedKeys');

    // -------------------------------------------------------------------------
    // 3. Anonymous create & isBootstrapParentClaim denied; real accounts work
    // -------------------------------------------------------------------------
    await expectPermissionDenied(
      setDoc(doc(anonOutsiderDb, 'households', 'ANONCRT1'), {
        syncCode: 'ANONCRT1',
        householdName: 'Anon Family'
      }),
      'anonymous create household without parentUids'
    );
    await expectPermissionDenied(
      setDoc(doc(anonOutsiderDb, 'households', 'ANONCRT2'), {
        syncCode: 'ANONCRT2',
        householdName: 'Anon Claimed',
        parentUids: ['uid_anon_outsider']
      }),
      'anonymous create household with parentUids'
    );
    await expectPermissionDenied(
      updateDoc(doc(anonMemberDb, 'households', UNCLAIMED_CODE), {
        parentUids: [ANON_MEMBER_AUTH.uid]
      }),
      'anonymous member bootstrap parentUids claim'
    );

    // Real account CAN create a household with its own uid in parentUids
    await assertSucceeds(
      setDoc(doc(parentDb, 'households', 'REALCRT1'), {
        syncCode: 'REALCRT1',
        householdName: 'Real Parent Family',
        parentUids: [PARENT_AUTH.uid],
        parentEmails: [PARENT_AUTH.email]
      })
    );
    // Real account CANNOT pre-claim someone else's uid on create
    await expectPermissionDenied(
      setDoc(doc(parentDb, 'households', 'REALCRT2'), {
        syncCode: 'REALCRT2',
        householdName: 'Spoofed Parent',
        parentUids: ['someone_else_uid']
      }),
      'real account create household claiming another uid'
    );

    // Real account who is a member of UNCLAIMED_CODE CAN bootstrap-claim parentUids
    await adminDb.doc(`households/${UNCLAIMED_CODE}/members/${PARENT_AUTH.uid}`).set({
      uid: PARENT_AUTH.uid,
      role: 'device',
      deviceId: 'dev_parent_phone',
      deviceLabel: 'Parent Phone'
    });
    await dispatchLedgerAction(
      adminDb,
      PARENT_AUTH,
      {
        action: 'joinHousehold',
        code: UNCLAIMED_CODE,
        args: { deviceId: 'dev_parent_phone', deviceLabel: 'Parent Phone' }
      },
      { nowMs: NOW }
    );
    await assertSucceeds(
      updateDoc(doc(parentDb, 'households', UNCLAIMED_CODE), {
        parentUids: [PARENT_AUTH.uid]
      })
    );
    console.log('  ✅ Anonymous create and bootstrap parentUids claim denied; real account create and claim succeed');

    // -------------------------------------------------------------------------
    // 4. Authenticated member positive read & sync flows + revokedDeviceIds lock
    // -------------------------------------------------------------------------
    await assertSucceeds(getDoc(doc(kidDb, 'households', CODE)));
    await assertSucceeds(getDoc(doc(kidDb, `households/${CODE}/public/walletSummary`)));
    await assertSucceeds(getDoc(doc(parentDb, 'households', CODE)));
    await assertSucceeds(updateDoc(doc(kidDb, 'households', CODE), { mealPlan: { wednesday: 'Soup' } }));
    await assertSucceeds(updateDoc(doc(parentDb, 'households', CODE), { householdName: 'Protected Family v2' }));

    // Neither kid nor real parent may directly modify revokedDeviceIds (in either authoritative or legacy mode)
    await expectPermissionDenied(
      updateDoc(doc(kidDb, 'households', CODE), { revokedDeviceIds: ['dev_fake'] }),
      'kid direct edit to revokedDeviceIds in authoritative mode'
    );
    await expectPermissionDenied(
      updateDoc(doc(parentDb, 'households', CODE), { revokedDeviceIds: ['dev_fake'] }),
      'parent direct edit to revokedDeviceIds in authoritative mode'
    );
    await expectPermissionDenied(
      updateDoc(doc(parentDb, 'households', UNCLAIMED_CODE), { revokedDeviceIds: ['dev_fake'] }),
      'parent direct edit to revokedDeviceIds in legacy mode'
    );
    console.log('  ✅ Authenticated members can read and sync allowed fields; client edits to revokedDeviceIds denied');

    // -------------------------------------------------------------------------
    // 5. handleRevokeDevice removes members/{uid} -> immediate PERMISSION_DENIED
    // -------------------------------------------------------------------------
    await dispatchLedgerAction(
      adminDb,
      PARENT_AUTH,
      { action: 'setParentPin', code: CODE, args: { newPin: '4321' } },
      { nowMs: NOW }
    );
    await dispatchLedgerAction(
      adminDb,
      PARENT_AUTH,
      { action: 'verifyParentPin', code: CODE, args: { pin: '4321' } },
      { nowMs: NOW }
    );
    await dispatchLedgerAction(
      adminDb,
      PARENT_AUTH,
      { action: 'revokeDevice', code: CODE, args: { targetUid: KID_AUTH.uid, deviceId: 'dev_kid_tablet' } },
      { nowMs: NOW }
    );

    const memberAfterRevoke = await adminDb.doc(`households/${CODE}/members/${KID_AUTH.uid}`).get();
    assert.equal(memberAfterRevoke.exists, false, 'handleRevokeDevice must delete members/{uid}');

    await expectPermissionDenied(getDoc(doc(kidDb, 'households', CODE)), 'revoked UID get household');
    await expectPermissionDenied(getDoc(doc(kidDb, `households/${CODE}/public/walletSummary`)), 'revoked UID get public/walletSummary');
    await expectPermissionDenied(
      updateDoc(doc(kidDb, 'households', CODE), { householdName: 'Revoked Write' }),
      'revoked UID update household'
    );
    await expectPermissionDenied(
      updateDoc(doc(kidDb, 'households', CODE), { householdName: 'Spoofed Device Write', lastWriterDeviceId: 'brand_new_unrevoked_id' }),
      'revoked UID update with spoofed lastWriterDeviceId'
    );
    await expectPermissionDenied(
      updateDoc(doc(kidDb, 'households', CODE), { devices: { dev_kid_tablet: { revoked: false } }, revokedDeviceIds: [] }),
      'revoked UID rejoin bypass modifying revokedDeviceIds'
    );
    console.log('  ✅ Revoked UID immediately denied all reads, writes, spoofed device updates, and revokedDeviceIds edits');

    console.log('🎉 All household auth & membership Firestore rules tests passed!');
  } finally {
    await testEnv.cleanup();
  }
}

run().then(() => process.exit(0)).catch((err) => {
  console.error('❌ Household auth & membership rules test failed:', err);
  process.exit(1);
});

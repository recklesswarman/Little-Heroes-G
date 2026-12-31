import './_require_firestore_emulator.mjs'; // must stay first: refuses to run outside the emulator
import { GOLDEN_VILLAIN_BONUS_TOKENS, isGoldenVillain } from '../shared/ledger/goldenVillain.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs } from 'firebase/firestore';

const ledgerRequire = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp, deleteApp } = ledgerRequire('firebase-admin/app');
const { getFirestore } = ledgerRequire('firebase-admin/firestore');
const { dispatchLedgerAction, reconcileWalletIncremental } = ledgerRequire('./lib/handler.js');

const PROJECT_ID = 'little-heroes-quest-8842';
const HOST_PORT = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
const EMULATOR_HOST = HOST_PORT[0];
const EMULATOR_PORT = Number(HOST_PORT[1] || 8080);

async function expectHttpsError(promise, label) {
  let threw = false;
  try {
    await promise;
  } catch (err) {
    threw = true;
  }
  assert.equal(threw, true, `Expected error for: ${label}`);
}

// How the handler reports a transaction that Firestore aborted, e.g. "Transaction lock timeout.":
// it was rolled back because others held the locks, not refused by a ledger rule.
const LOCK_CONTENTION_CODE = 'unavailable';

// Settles many calls that race for the same documents. Every call starts at once. On a slow
// machine the emulator can time out some of them on locks even after the SDK's own retries, so
// only those are sent again, unchanged (same idempotency key), in narrower rounds that end one
// at a time. Refusals and any other error are final on first sight, and a call still aborted
// after the last round stays rejected, so the caller's assertions see it.
async function settleRacingCalls(label, calls) {
  const results = new Array(calls.length);
  let pending = calls.map((_, i) => i);
  for (const width of [calls.length, 10, 5, 1]) {
    for (let start = 0; start < pending.length; start += width) {
      const batch = pending.slice(start, start + width);
      const settled = await Promise.allSettled(batch.map((i) => calls[i]()));
      batch.forEach((i, n) => { results[i] = settled[n]; });
    }
    pending = pending.filter((i) => results[i].status === 'rejected' && results[i].reason?.code === LOCK_CONTENTION_CODE);
    if (pending.length === 0) break;
    console.log(`  ↻ ${label}: ${pending.length} of ${calls.length} calls aborted on lock contention`);
  }
  return results;
}

async function run() {
  console.log(`🧪 Running Phase 2 Ledger Emulator Suite against ${EMULATOR_HOST}:${EMULATOR_PORT}...`);

  const testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: EMULATOR_HOST,
      port: EMULATOR_PORT,
      rules: readFileSync('firestore.rules', 'utf8')
    }
  });
  await testEnv.clearFirestore();

  const adminApp = initializeApp({ projectId: PROJECT_ID }, 'ledger-emulator-admin');
  const adminDb = getFirestore(adminApp);

  const CODE = 'EMUTEST1';
  const PARENT_AUTH = { uid: 'uid_parent', email: 'parent@example.com', emailVerified: true, signInProvider: 'google.com' };
  const KID_AUTH = { uid: 'uid_kid', email: null, emailVerified: false };
  const OUTSIDER_AUTH = { uid: 'uid_outsider', email: null, emailVerified: false };
  const BASE_NOW = Date.parse('2026-11-25T15:00:00.000Z');

  try {
    // 1. createHousehold + joinHousehold idempotency
    const created = await dispatchLedgerAction(
      adminDb,
      PARENT_AUTH,
      {
        action: 'createHousehold',
        code: CODE,
        args: {
          name: 'Emulator Family',
          timeZone: 'America/New_York',
          firstHero: { id: 'hero_a', name: 'Hero A', coins: 100, points: 50, level: 1 }
        }
      },
      { nowMs: BASE_NOW }
    );
    assert.equal(created.created, true);

    const { inviteToken: kidInvite } = await dispatchLedgerAction(adminDb, PARENT_AUTH, {
      action: 'createInviteToken',
      code: CODE,
      args: {}
    }, { nowMs: BASE_NOW });

    const j1 = await dispatchLedgerAction(adminDb, KID_AUTH, {
      action: 'joinHousehold',
      code: CODE,
      args: { deviceId: 'dev_kid_1', deviceLabel: 'Kid Tablet', inviteToken: kidInvite }
    }, { nowMs: BASE_NOW });
    assert.equal(j1.joined, true);
    assert.equal(j1.alreadyMember, false);

    const j2 = await dispatchLedgerAction(adminDb, KID_AUTH, {
      action: 'joinHousehold',
      code: CODE,
      args: { deviceId: 'dev_kid_1', deviceLabel: 'Kid Tablet' }
    }, { nowMs: BASE_NOW + 1000 });
    assert.equal(j2.alreadyMember, true);
    console.log('  ✅ createHousehold & idempotent joinHousehold verified');

    // 2. Security rules: non-member denied, member read-only on ledger, heroes/{heroId}, authoritative & migrating guards, public/walletSummary
    const kidDb = testEnv.authenticatedContext(KID_AUTH.uid).firestore();
    const outsiderDb = testEnv.authenticatedContext(OUTSIDER_AUTH.uid).firestore();
    const unauthDb = testEnv.unauthenticatedContext().firestore();

    await assertFails(getDoc(doc(outsiderDb, `households/${CODE}/wallets/hero_a`)));
    await assertSucceeds(getDoc(doc(kidDb, `households/${CODE}/wallets/hero_a`)));
    await assertFails(updateDoc(doc(kidDb, `households/${CODE}/wallets/hero_a`), { version: 999 }));
    await assertFails(setDoc(doc(kidDb, `households/${CODE}/ledger_transactions/fake_txn`), { txnId: 'fake_txn' }));
    await assertFails(getDoc(doc(kidDb, `households/${CODE}/private/parentAuth`)));
    // Refused offline chores (#1059): members read, only the server writes.
    await assertSucceeds(getDoc(doc(kidDb, `households/${CODE}/missed_chores/key-0000001`)));
    await assertFails(getDoc(doc(outsiderDb, `households/${CODE}/missed_chores/key-0000001`)));
    await assertFails(getDoc(doc(unauthDb, `households/${CODE}/missed_chores/key-0000001`)));
    await assertFails(setDoc(doc(kidDb, `households/${CODE}/missed_chores/key-0000001`), { status: 'counted' }));

    // heroes/{heroId}: member can update profile fields and valid profileFieldStamps,
    // cannot create/delete, cannot write LEDGER_HERO_FIELDS (including fieldStamps)
    await assertSucceeds(updateDoc(doc(kidDb, `households/${CODE}/heroes/hero_a`), { avatar: 'dino_green' }));
    await assertSucceeds(updateDoc(doc(kidDb, `households/${CODE}/heroes/hero_a`), {
      interests: ['dinosaurs', 'space'],
      readingLevel: 'independent',
      profileFieldStamps: {
        interests: BASE_NOW,
        readingLevel: BASE_NOW,
        gameDifficulty: BASE_NOW,
        storyAgeBand: BASE_NOW,
        focusHabits: BASE_NOW
      }
    }));
    await assertFails(updateDoc(doc(kidDb, `households/${CODE}/heroes/hero_a`), { coins: 99999 }));
    await assertFails(updateDoc(doc(kidDb, `households/${CODE}/heroes/hero_a`), { fieldStamps: { coins: BASE_NOW } }));
    await assertFails(updateDoc(doc(kidDb, `households/${CODE}/heroes/hero_a`), { profileFieldStamps: { coins: BASE_NOW } }));
    await assertFails(updateDoc(doc(kidDb, `households/${CODE}/heroes/hero_a`), { profileFieldStamps: { unknownKey: BASE_NOW } }));
    await assertFails(updateDoc(doc(kidDb, `households/${CODE}/heroes/hero_a`), { profileFieldStamps: { interests: -1 } }));
    await assertFails(updateDoc(doc(kidDb, `households/${CODE}/heroes/hero_a`), { profileFieldStamps: { interests: 'not_a_number' } }));
    await assertFails(setDoc(doc(kidDb, `households/${CODE}/heroes/hero_orphan`), { id: 'hero_orphan', name: 'Orphan' }));
    await assertFails(deleteDoc(doc(kidDb, `households/${CODE}/heroes/hero_a`)));

    // Authoritative mode household guards (including regression test for clientSchemaVersion: 2 merge bypass)
    await adminDb.doc(`households/${CODE}`).update({ clientSchemaVersion: 2, stateSnapshot: { heroes: [], parentSettings: {} } });
    await assertSucceeds(setDoc(doc(kidDb, `households/${CODE}`), { householdName: 'Updated Name' }, { merge: true }));
    await assertFails(setDoc(doc(kidDb, `households/${CODE}`), { heroesMap: { hero_a: { coins: 999 } } }, { merge: true }));
    await assertFails(setDoc(doc(kidDb, `households/${CODE}`), { heroes: [{ id: 'hero_a', coins: 999 }] }, { merge: true }));
    await assertFails(setDoc(doc(kidDb, `households/${CODE}`), { stateSnapshot: { heroes: [{ id: 'hero_a', coins: 999 }] } }, { merge: true }));
    await assertFails(setDoc(doc(kidDb, `households/${CODE}`), { selectedHero: { id: 'hero_a' } }, { merge: true }));
    await assertFails(setDoc(doc(kidDb, `households/${CODE}`), { petXpMap: { 1: 500 } }, { merge: true }));
    await assertFails(setDoc(doc(kidDb, `households/${CODE}`), { heroHQ: { unlockedFurnitureIds: ['x'] } }, { merge: true }));
    await assertFails(setDoc(doc(kidDb, `households/${CODE}`), { parentSettings: { pin: '1234' } }, { merge: true }));
    await assertFails(setDoc(doc(kidDb, `households/${CODE}`), { stateSnapshot: { parentSettings: { pin: '1234' } } }, { merge: true }));
    await assertFails(setDoc(doc(kidDb, `households/${CODE}`), { ledgerMode: 'legacy' }, { merge: true }));

    // Migrating mode also denies ledger keys
    await adminDb.doc(`households/${CODE}`).update({ ledgerMode: 'migrating' });
    await assertFails(setDoc(doc(kidDb, `households/${CODE}`), { heroesMap: { hero_a: { coins: 1 } } }, { merge: true }));
    await adminDb.doc(`households/${CODE}`).update({ ledgerMode: 'authoritative' });

    // public/walletSummary readable only by household members, not unauthenticated/non-members, and not listable or writable
    await adminDb.doc(`households/${CODE}/public/walletSummary`).set({ heroes: { hero_a: { points: 50 } } });
    await assertSucceeds(getDoc(doc(kidDb, `households/${CODE}/public/walletSummary`)));
    await assertFails(getDoc(doc(unauthDb, `households/${CODE}/public/walletSummary`)));
    await assertFails(getDoc(doc(outsiderDb, `households/${CODE}/public/walletSummary`)));
    await assertFails(getDocs(collection(unauthDb, `households/${CODE}/public`)));
    await assertFails(setDoc(doc(kidDb, `households/${CODE}/public/walletSummary`), { heroes: {} }));
    console.log('  ✅ Firestore security rules (member read, deny direct writes, heroes, migrating/authoritative, PIN, public/walletSummary) verified');

    // 3. PIN setup, 5-attempt lockout, Google parent bypass, 20-min session expiry
    await dispatchLedgerAction(adminDb, PARENT_AUTH, {
      action: 'setParentPin',
      code: CODE,
      args: { newPin: '4821' }
    }, { nowMs: BASE_NOW });

    // Kid fails PIN 5 times -> locked for 15 minutes
    for (let i = 0; i < 5; i++) {
      await expectHttpsError(
        dispatchLedgerAction(adminDb, KID_AUTH, { action: 'verifyParentPin', code: CODE, args: { pin: '0000' } }, { nowMs: BASE_NOW + i * 1000 }),
        `wrong PIN attempt ${i + 1}`
      );
    }
    // 6th attempt even with right PIN is locked for kid
    await expectHttpsError(
      dispatchLedgerAction(adminDb, KID_AUTH, { action: 'verifyParentPin', code: CODE, args: { pin: '4821' } }, { nowMs: BASE_NOW + 10_000 }),
      'kid blocked during PIN lockout'
    );
    // Google-signed-in parent bypasses PIN lockout!
    const unlocked = await dispatchLedgerAction(adminDb, PARENT_AUTH, {
      action: 'verifyParentPin',
      code: CODE,
      args: { pin: '4821' }
    }, { nowMs: BASE_NOW + 10_000 });
    assert.equal(unlocked.unlocked, true);

    // Parent action fails after 20-minute session expires
    await expectHttpsError(
      dispatchLedgerAction(adminDb, PARENT_AUTH, {
        action: 'openWallet',
        code: CODE,
        args: { heroId: 'hero_b', starting: { coins: 100 } }
      }, { nowMs: BASE_NOW + 21 * 60 * 1000 }),
      'expired parent session must be rejected'
    );
    // Re-unlock and open hero_b
    await dispatchLedgerAction(adminDb, PARENT_AUTH, { action: 'verifyParentPin', code: CODE, args: { pin: '4821' } }, { nowMs: BASE_NOW });
    await dispatchLedgerAction(adminDb, PARENT_AUTH, {
      action: 'openWallet',
      code: CODE,
      args: { heroId: 'hero_b', starting: { coins: 200, points: 40, level: 1 } }
    }, { nowMs: BASE_NOW });
    console.log('  ✅ PIN 5-try lockout, Google parent bypass, and 20-min session expiry verified');

    const CANON_RP_ID = 'littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app';
    const CANON_ORIGIN = `https://${CANON_RP_ID}`;
    // 4. Passkeys: synced counter=0 allowed on repeat, non-increasing non-zero counter rejected, PIN lockout does NOT block passkey
    await adminDb.doc(`households/${CODE}/private/passkeys`).set({
      credentials: {
        cred_synced: { id: 'cred_synced', publicKey: Buffer.from('k1').toString('base64url'), counter: 0, label: 'iPhone', rpId: CANON_RP_ID, createdAt: new Date(BASE_NOW).toISOString() },
        cred_hw: { id: 'cred_hw', publicKey: Buffer.from('k2').toString('base64url'), counter: 5, label: 'YubiKey', rpId: CANON_RP_ID, createdAt: new Date(BASE_NOW).toISOString() }
      }
    });
    // Re-trigger PIN lockout via kid
    for (let i = 0; i < 5; i++) {
      await expectHttpsError(
        dispatchLedgerAction(adminDb, KID_AUTH, { action: 'verifyParentPin', code: CODE, args: { pin: '9999' } }, { nowMs: BASE_NOW + i }),
        'trigger PIN lockout'
      );
    }
    // Passkey STILL works while PIN is locked, AND counter 0 -> 0 succeeds twice!
    for (let repeat = 0; repeat < 2; repeat++) {
      await dispatchLedgerAction(adminDb, KID_AUTH, {
        action: 'passkeyAuthBegin',
        code: CODE,
        args: { rpId: CANON_RP_ID, origin: CANON_ORIGIN }
      }, { nowMs: BASE_NOW + 100 });
      const res = await dispatchLedgerAction(
        adminDb,
        KID_AUTH,
        {
          action: 'passkeyAuthFinish',
          code: CODE,
          args: { rpId: CANON_RP_ID, origin: CANON_ORIGIN, response: { id: 'cred_synced' } }
        },
        {
          nowMs: BASE_NOW + 100,
          verifyPasskeyAuth: async () => ({ verified: true, authenticationInfo: { newCounter: 0 } })
        }
      );
      assert.equal(res.unlocked, true, `Synced passkey counter=0 login #${repeat + 1} must succeed`);
    }
    // Replayed challenge rejected (challenge was consumed)
    await expectHttpsError(
      dispatchLedgerAction(adminDb, KID_AUTH, {
        action: 'passkeyAuthFinish',
        code: CODE,
        args: { rpId: CANON_RP_ID, origin: CANON_ORIGIN, response: { id: 'cred_synced' } }
      }, { nowMs: BASE_NOW + 100, verifyPasskeyAuth: async () => ({ verified: true, authenticationInfo: { newCounter: 0 } }) }),
      'replayed challenge must be rejected'
    );
    // Non-increasing non-zero counter rejected (stored=5, new=5)
    await dispatchLedgerAction(adminDb, KID_AUTH, {
      action: 'passkeyAuthBegin',
      code: CODE,
      args: { rpId: CANON_RP_ID, origin: CANON_ORIGIN }
    }, { nowMs: BASE_NOW + 100 });
    await expectHttpsError(
      dispatchLedgerAction(adminDb, KID_AUTH, {
        action: 'passkeyAuthFinish',
        code: CODE,
        args: { rpId: CANON_RP_ID, origin: CANON_ORIGIN, response: { id: 'cred_hw' } }
      }, { nowMs: BASE_NOW + 100, verifyPasskeyAuth: async () => ({ verified: true, authenticationInfo: { newCounter: 5 } }) }),
      'non-increasing non-zero counter must be rejected'
    );
    console.log('  ✅ Passkeys (counter 0->0 repeat, replay rejected, non-increasing non-zero rejected, independent of PIN lockout) verified');

    // 4b. listPasskeys: returns non-sensitive metadata only (no publicKey/counter), supports rpId filter, rejects non-members
    const listedAll = await dispatchLedgerAction(adminDb, KID_AUTH, {
      action: 'listPasskeys',
      code: CODE,
      args: {}
    }, { nowMs: BASE_NOW + 120 });
    // KID_AUTH unlocked with a passkey above, so it has a parent session: passkeys from before owners
    // were recorded (no ownerUid) are listed to any unlocked parent session.
    assert.equal(listedAll.passkeys.length, 2, 'listPasskeys should return both unowned (legacy) passkeys to an unlocked session');
    assert.equal(listedAll.householdPasskeyCount, 2);
    for (const pk of listedAll.passkeys) {
      assert.deepEqual(Object.keys(pk).sort(), ['createdAt', 'id', 'label', 'legacy', 'rpId'], 'listPasskeys must only return non-sensitive metadata');
      assert.equal(pk.legacy, true);
      assert.equal('publicKey' in pk, false, 'publicKey must never be returned');
      assert.equal('counter' in pk, false, 'counter must never be returned');
    }
    const listedFiltered = await dispatchLedgerAction(adminDb, KID_AUTH, {
      action: 'listPasskeys',
      code: CODE,
      args: { rpId: 'other.example.com' }
    }, { nowMs: BASE_NOW + 120 });
    assert.equal(listedFiltered.passkeys.length, 0, 'listPasskeys rpId filter should exclude non-matching hosts');
    await expectHttpsError(
      dispatchLedgerAction(adminDb, { uid: 'stranger_uid' }, { action: 'listPasskeys', code: CODE, args: {} }, { nowMs: BASE_NOW + 120 }),
      'non-member listPasskeys must be rejected'
    );
    console.log('  ✅ listPasskeys (metadata-only, rpId filter, member-gated) verified');

    // 4c. Owner-only list/remove, and removal really deletes the credential
    await adminDb.doc(`households/${CODE}/private/passkeys`).set({
      credentials: {
        cred_owned: { id: 'cred_owned', publicKey: Buffer.from('k3').toString('base64url'), counter: 0, label: 'Dad Phone', rpId: CANON_RP_ID, createdAt: new Date(BASE_NOW).toISOString(), ownerUid: PARENT_AUTH.uid }
      }
    }, { merge: true });
    const kidList = await dispatchLedgerAction(adminDb, KID_AUTH, { action: 'listPasskeys', code: CODE, args: {} }, { nowMs: BASE_NOW + 130 });
    assert.equal(kidList.passkeys.some((pk) => pk.id === 'cred_owned'), false, "another parent's passkey is never listed");
    assert.equal(kidList.householdPasskeyCount, 3, 'the count still includes it (the lock screen needs it)');
    await expectHttpsError(
      dispatchLedgerAction(adminDb, KID_AUTH, { action: 'removePasskey', code: CODE, args: { credentialId: 'cred_owned' } }, { nowMs: BASE_NOW + 130 }),
      "removing another parent's passkey must be rejected"
    );
    const ownerList = await dispatchLedgerAction(adminDb, PARENT_AUTH, { action: 'listPasskeys', code: CODE, args: {} }, { nowMs: BASE_NOW + 130 });
    assert.ok(ownerList.passkeys.some((pk) => pk.id === 'cred_owned' && pk.legacy === false), 'the owner sees their passkey');
    await dispatchLedgerAction(adminDb, PARENT_AUTH, { action: 'removePasskey', code: CODE, args: { credentialId: 'cred_owned' } }, { nowMs: BASE_NOW + 130 });
    const afterRemove = (await adminDb.doc(`households/${CODE}/private/passkeys`).get()).data()?.credentials || {};
    assert.equal('cred_owned' in afterRemove, false, 'removePasskey must delete the credential, not merge it back');
    console.log('  ✅ owner-only passkey list/remove, and removal deletes the credential');

    // 5. Seed reward_rules & catalog via parent session
    await dispatchLedgerAction(adminDb, PARENT_AUTH, { action: 'verifyParentPin', code: CODE, args: { pin: '4821' } }, { nowMs: BASE_NOW });
    await dispatchLedgerAction(adminDb, PARENT_AUTH, {
      action: 'upsertRewardRules',
      code: CODE,
      args: { activityType: 'habit', activityId: 'morning_brush', tokens: 20, xp: 30, sparks: 5, points: 15, dailyCap: 2, maxBuffPercent: 50 }
    }, { nowMs: BASE_NOW });
    await dispatchLedgerAction(adminDb, PARENT_AUTH, {
      action: 'upsertRewardRules',
      code: CODE,
      args: { activityType: 'bedtime_story', tokens: 10, xp: 10, points: 10, approvalGated: true }
    }, { nowMs: BASE_NOW });
    await dispatchLedgerAction(adminDb, PARENT_AUTH, {
      action: 'upsertRewardRules',
      code: CODE,
      args: { activityType: 'habit', activityId: 'sleep_on_time', tokens: 10, xp: 10, points: 10 }
    }, { nowMs: BASE_NOW });
    await dispatchLedgerAction(adminDb, PARENT_AUTH, {
      action: 'upsertRewardRules',
      code: CODE,
      args: { activityType: 'dance_party', tokens: 5, xp: 5, points: 0, dailyCap: 2 }
    }, { nowMs: BASE_NOW });
    await dispatchLedgerAction(adminDb, PARENT_AUTH, {
      action: 'upsertCatalog',
      code: CODE,
      args: { kind: 'reward', itemId: 'ice_cream', title: 'Ice Cream', costPoints: 30 }
    }, { nowMs: BASE_NOW });
    await dispatchLedgerAction(adminDb, PARENT_AUTH, {
      action: 'upsertCatalog',
      code: CODE,
      args: { kind: 'fee', itemId: 'expedition', title: 'Expedition Fuel', costCoins: 30 }
    }, { nowMs: BASE_NOW });
    await dispatchLedgerAction(adminDb, PARENT_AUTH, {
      action: 'upsertCatalog',
      code: CODE,
      args: { kind: 'hq_furniture', itemId: 'dino_throne', title: 'Dino Throne', costCoins: 50 }
    }, { nowMs: BASE_NOW });
    await dispatchLedgerAction(adminDb, PARENT_AUTH, {
      action: 'upsertCatalog',
      code: CODE,
      args: { kind: 'digital_gear', itemId: 'spark_helm', title: 'Spark Helm', costSparks: 10 }
    }, { nowMs: BASE_NOW });

    // New items of the app are added once, and never change what a parent chose.
    const catalogRow = async (id) => (await adminDb.doc(`households/${CODE}/catalog/digital_gear:${id}`).get()).data();
    const newItems = (auth, items) => dispatchLedgerAction(adminDb, auth, { action: 'addCatalogItems', code: CODE, args: { items } }, { nowMs: BASE_NOW });
    await dispatchLedgerAction(adminDb, PARENT_AUTH, {
      action: 'upsertCatalog', code: CODE, args: { kind: 'digital_gear', itemId: 'old_cape', title: 'Old Cape', costCoins: 30, active: false }
    }, { nowMs: BASE_NOW });
    const asked = [['spark_helm', 77], ['old_cape', 77], ['new_boots', 120]].map(([itemId, costCoins]) => ({ itemId, title: itemId, costCoins }));
    const kept = [await catalogRow('spark_helm'), await catalogRow('old_cape')];
    // A parent unlocked this tablet earlier in this test. Without that, it is a kid's.
    const session = adminDb.doc(`households/${CODE}/parent_sessions/${KID_AUTH.uid}`);
    const unlockedBefore = (await session.get()).data();
    await session.delete();
    await assert.rejects(newItems(KID_AUTH, asked), (err) => err.code === 'permission-denied', 'a kid cannot add items to the shop');
    if (unlockedBefore) await session.set(unlockedBefore);
    assert.equal(await catalogRow('new_boots'), undefined);
    // Two parents at once: the item is made by one of them.
    const twice = await Promise.all([newItems(PARENT_AUTH, asked), newItems(PARENT_AUTH, asked)]);
    assert.deepEqual(twice.flatMap(({ added }) => added), ['new_boots']);
    assert.deepEqual(twice.map(({ turnedOff }) => turnedOff), [['old_cape'], ['old_cape']]);
    assert.deepEqual([await catalogRow('spark_helm'), await catalogRow('old_cape')], kept);
    assert.equal((await catalogRow('new_boots')).costCoins, 120);
    console.log('  ✅ New shop items are added once, and changed or turned-off ones stay');

    // 6. Concurrency: 20 parallel recordActivity calls with same cycleId produce exactly 1 transaction
    const settledActs = await settleRacingCalls(
      'parallel recordActivity',
      Array.from({ length: 20 }, () => () =>
        dispatchLedgerAction(adminDb, KID_AUTH, {
          action: 'recordActivity',
          code: CODE,
          args: { heroId: 'hero_a', activityType: 'habit', activityId: 'morning_brush', cycleId: 'cyc_par_1', petId: '1' }
        }, { nowMs: BASE_NOW })
      )
    );
    for (const r of settledActs) {
      assert.equal(r.status, 'fulfilled', `Every parallel recordActivity call must succeed, got: ${r.reason}`);
    }
    const createdCount = settledActs.filter((r) => !r.value.alreadyDone).length;
    assert.equal(createdCount, 1, `Expected exactly 1 created txn out of 20 parallel calls, got ${createdCount}`);
    // Once per household day per kid: a second completion the same day (any client
    // cycleId, any alias of the habit, as a habit or a task) pays nothing.
    for (const [activityType, activityId, cycleId] of [
      ['habit', 'morning_brush', 'cyc_par_2'],
      ['habit', 'brush_teeth', 'cyc_alias'],
      ['task', 'wp_morning_teeth', 'cyc_task_alias']
    ]) {
      const repeat = await dispatchLedgerAction(adminDb, KID_AUTH, {
        action: 'recordActivity',
        code: CODE,
        args: { heroId: 'hero_a', activityType, activityId, cycleId, petId: '1' }
      }, { nowMs: BASE_NOW + 60_000 });
      assert.equal(repeat.alreadyDone, true, `same-day repeat ${activityType}:${activityId} must not pay again`);
    }
    const claimDocs = await adminDb.collection(`households/${CODE}/daily_claims`).get();
    assert.equal(claimDocs.size, 1, 'one daily claim for hero_a morning brush');
    const brushTxns = (await adminDb.collection(`households/${CODE}/ledger_transactions`).get()).docs
      .filter((d) => d.data().type !== 'BACKFILL' && d.data().heroId === 'hero_a' && String(d.id).includes('morning_brush'));
    assert.equal(brushTxns.length, 1, 'exactly one morning_brush earn txn today');

    // Cross-activity alias lock: pending bedtime_story refuses sleep_on_time
    await dispatchLedgerAction(adminDb, KID_AUTH, {
      action: 'recordActivity',
      code: CODE,
      args: { heroId: 'hero_a', activityType: 'bedtime_story', activityId: 'bedtime_story', cycleId: 'cyc_bs_1' }
    }, { nowMs: BASE_NOW });
    await expectHttpsError(
      dispatchLedgerAction(adminDb, KID_AUTH, {
        action: 'recordActivity',
        code: CODE,
        args: { heroId: 'hero_a', activityType: 'habit', activityId: 'sleep_on_time', cycleId: 'cyc_sl_1' }
      }, { nowMs: BASE_NOW }),
      'cross-activity alias lock bedtime_story -> sleep_on_time must refuse'
    );
    console.log('  ✅ 20-way parallel recordActivity idempotency & cross-activity alias locks verified');

    // 7. 20 parallel purchases with funds for 3 produce exactly 3
    // hero_a has 100 + 20 + 10 = 130 tokens; fee:expedition costs 30 -> can buy 4? Let's use hero_b (200 tokens -> spend 100 first or check 3x30=90)
    // Adjust hero_b to exactly 90 tokens
    await dispatchLedgerAction(adminDb, PARENT_AUTH, {
      action: 'adjust',
      code: CODE,
      args: { heroId: 'hero_b', currency: 'HABIT_TOKENS', amount: -110, memo: 'set to 90', clientUuid: 'adj_90' }
    }, { nowMs: BASE_NOW });
    const parallelBuys = await settleRacingCalls(
      'parallel purchases',
      Array.from({ length: 20 }, (_, i) => () =>
        dispatchLedgerAction(adminDb, KID_AUTH, {
          action: 'purchase',
          code: CODE,
          args: { heroId: 'hero_b', kind: 'fee', itemId: 'expedition', clientUuid: `par_buy_${i}` }
        }, { nowMs: BASE_NOW })
      )
    );
    for (const r of parallelBuys.filter((b) => b.status === 'rejected')) {
      assert.equal(r.reason?.code, 'failed-precondition', `A purchase may only be refused for lack of funds, got: ${r.reason}`);
      assert.match(r.reason.message, /^Not enough Habit Tokens \(need 30, have 0\)$/);
    }
    const boughtTxnIds = parallelBuys.filter((r) => r.status === 'fulfilled').map((r) => r.value.txnId).sort();
    assert.equal(new Set(boughtTxnIds).size, boughtTxnIds.length, 'each succeeded purchase has its own transaction');
    assert.equal(boughtTxnIds.length, 3, `Expected exactly 3 succeeded purchases with 90 tokens at 30 each, got ${boughtTxnIds.length}`);
    // The stored ledger and wallet must agree with what the callers were told.
    const buyTxnIds = (await adminDb.collection(`households/${CODE}/ledger_transactions`).where('heroId', '==', 'hero_b').get()).docs
      .filter((d) => d.data().type === 'SHOP_PURCHASE')
      .map((d) => d.id)
      .sort();
    assert.deepEqual(buyTxnIds, boughtTxnIds, 'the ledger holds exactly the 3 succeeded purchases');
    const walletB = (await adminDb.doc(`households/${CODE}/wallets/hero_b`).get()).data();
    assert.equal(walletB.balances.HABIT_TOKENS, 0, '3 purchases at 30 spend all 90 tokens');
    console.log('  ✅ 20-way parallel purchases with funds for 3 produced exactly 3');

    // 8. Reward hold -> approve captures; hold -> reject voids
    await dispatchLedgerAction(adminDb, KID_AUTH, {
      action: 'requestReward',
      code: CODE,
      args: { heroId: 'hero_a', rewardId: 'ice_cream', requestId: 'rew_cap_1' }
    }, { nowMs: BASE_NOW });
    const afterCap = await dispatchLedgerAction(adminDb, PARENT_AUTH, {
      action: 'approveReward',
      code: CODE,
      args: { requestId: 'rew_cap_1' }
    }, { nowMs: BASE_NOW });
    assert.equal(afterCap.wallet.balances.GOLD_POINTS, 20);
    assert.equal(afterCap.wallet.held.GOLD_POINTS, 0);

    await dispatchLedgerAction(adminDb, KID_AUTH, {
      action: 'requestReward',
      code: CODE,
      args: { heroId: 'hero_b', rewardId: 'ice_cream', requestId: 'rew_void_1' }
    }, { nowMs: BASE_NOW });
    const afterVoid = await dispatchLedgerAction(adminDb, PARENT_AUTH, {
      action: 'rejectReward',
      code: CODE,
      args: { requestId: 'rew_void_1' }
    }, { nowMs: BASE_NOW });
    assert.equal(afterVoid.wallet.balances.GOLD_POINTS, 40);
    assert.equal(afterVoid.wallet.held.GOLD_POINTS, 0);
    // A parent's own account says no without an open session. Saying yes still needs one, and a kid's device may do neither.
    // (The kid's device was unlocked with the PIN above, so both sessions are put aside.)
    const sessionRefs = [PARENT_AUTH, KID_AUTH].map(({ uid }) => adminDb.doc(`households/${CODE}/parent_sessions/${uid}`));
    const openSessions = await adminDb.getAll(...sessionRefs);
    await Promise.all(sessionRefs.map((ref) => ref.delete()));
    await dispatchLedgerAction(adminDb, KID_AUTH, {
      action: 'requestReward',
      code: CODE,
      args: { heroId: 'hero_b', rewardId: 'ice_cream', requestId: 'rew_no_pin' }
    }, { nowMs: BASE_NOW });
    const answerReward = (auth, action) => dispatchLedgerAction(adminDb, auth, { action, code: CODE, args: { requestId: 'rew_no_pin' } }, { nowMs: BASE_NOW });
    await expectHttpsError(answerReward(PARENT_AUTH, 'approveReward'), 'approving without a session must be refused');
    await expectHttpsError(answerReward(KID_AUTH, 'rejectReward'), 'a kid device must not reject');
    await expectHttpsError(answerReward({ ...PARENT_AUTH, signInProvider: 'anonymous' }, 'rejectReward'), 'an anonymous sign-in must not reject');
    const noPin = await answerReward(PARENT_AUTH, 'rejectReward');
    assert.equal(noPin.wallet.balances.GOLD_POINTS, 40);
    assert.equal(noPin.wallet.held.GOLD_POINTS, 0);
    assert.equal((await answerReward(PARENT_AUTH, 'rejectReward')).alreadyDone, true, 'a second no changes nothing');
    await Promise.all(openSessions.filter((s) => s.exists).map((s) => s.ref.set(s.data())));
    console.log('  ✅ Reward holds (capture & void) verified');

    // 9. Per-kid HQ furniture + Pet Sparks requires petId + clamped-at-0 denial + needsRedo cleared on next earn
    await dispatchLedgerAction(adminDb, KID_AUTH, {
      action: 'purchase',
      code: CODE,
      args: { heroId: 'hero_a', kind: 'hq_furniture', itemId: 'dino_throne', clientUuid: 'hq_a_1' }
    }, { nowMs: BASE_NOW });
    // Buying same one-time furniture twice refused
    await expectHttpsError(
      dispatchLedgerAction(adminDb, KID_AUTH, {
        action: 'purchase',
        code: CODE,
        args: { heroId: 'hero_a', kind: 'hq_furniture', itemId: 'dino_throne', clientUuid: 'hq_a_2' }
      }, { nowMs: BASE_NOW }),
      'buying one-time HQ furniture twice must be refused'
    );
    // Kid-called grantItem for paid item refused
    await expectHttpsError(
      dispatchLedgerAction(adminDb, KID_AUTH, {
        action: 'grantItem',
        code: CODE,
        args: { heroId: 'hero_b', kind: 'hq_furniture', itemId: 'dino_throne', reason: 'hq_milestone' }
      }, { nowMs: BASE_NOW }),
      'kid grantItem for paid item must be refused'
    );
    // Pet Sparks purchase without petId refused
    await expectHttpsError(
      dispatchLedgerAction(adminDb, KID_AUTH, {
        action: 'purchase',
        code: CODE,
        args: { heroId: 'hero_a', kind: 'digital_gear', itemId: 'spark_helm', clientUuid: 'sp_no_pet' }
      }, { nowMs: BASE_NOW }),
      'Pet Sparks purchase without petId must be refused'
    );

    // Spend remaining tokens on hero_a so denial clamps at 0
    await dispatchLedgerAction(adminDb, PARENT_AUTH, {
      action: 'adjust',
      code: CODE,
      args: { heroId: 'hero_a', currency: 'HABIT_TOKENS', amount: -75, memo: 'drain to 5', clientUuid: 'drain_a' }
    }, { nowMs: BASE_NOW });
    const pendingReqs = await adminDb.collection(`households/${CODE}/approval_requests`)
      .where('heroId', '==', 'hero_a')
      .where('taskId', '==', 'morning_brush')
      .where('status', '==', 'pending')
      .get();
    assert.equal(pendingReqs.size, 1);
    const rejRes = await dispatchLedgerAction(adminDb, PARENT_AUTH, {
      action: 'rejectTask',
      code: CODE,
      args: { requestId: pendingReqs.docs[0].id }
    }, { nowMs: BASE_NOW });
    assert.equal(rejRes.wallet.balances.HABIT_TOKENS, 0, 'Clamped at 0');
    assert.ok(rejRes.txnDoc.metadata.clampedShortfall.HABIT_TOKENS > 0, 'Shortfall recorded');
    assert.ok(rejRes.wallet.needsRedo.morning_brush, 'needsRedo set');
    // Needs Redo reopens the habit for the same day, once
    const redoEarn = await dispatchLedgerAction(adminDb, KID_AUTH, {
      action: 'recordActivity',
      code: CODE,
      args: { heroId: 'hero_a', activityType: 'habit', activityId: 'morning_brush', cycleId: 'cyc_redo', petId: '1' }
    }, { nowMs: BASE_NOW + 120_000 });
    assert.equal(redoEarn.alreadyDone, false, 'redo after rejection pays the same day');
    assert.ok(redoEarn.txnId.includes('_redo_'), 'redo uses its own cycle');
    assert.equal(redoEarn.wallet.needsRedo.morning_brush, undefined, 'Redo completion clears needsRedo');
    const afterRedo = await dispatchLedgerAction(adminDb, KID_AUTH, {
      action: 'recordActivity',
      code: CODE,
      args: { heroId: 'hero_a', activityType: 'habit', activityId: 'morning_brush', cycleId: 'cyc_after_redo', petId: '1' }
    }, { nowMs: BASE_NOW + 180_000 });
    assert.equal(afterRedo.alreadyDone, true, 'no further payout the same day after the redo');

    // The pet's clothes and the hero's gear are added together in the app. Whatever comes, the server
    // pays its own amount and at most the rule's maxBuffPercent on top (#1034).
    await adminDb.doc(`households/${CODE}/reward_rules/habit:gear_limit`).set({
      ruleId: 'habit:gear_limit', activityType: 'habit', activityId: 'gear_limit', tokens: 0, xp: 100, sparks: 0, points: 0, maxBuffPercent: 50, active: true
    });
    for (const [day, percent, paid] of [[1, 12, 112], [2, 50, 150], [3, 62, 150], [4, 5000, 150]]) {
      const worn = await dispatchLedgerAction(adminDb, KID_AUTH, {
        action: 'recordActivity',
        code: CODE,
        args: { heroId: 'hero_b', activityType: 'habit', activityId: 'gear_limit', cycleId: `gear_${day}`, petId: '1', buffPercentXp: percent }
      }, { nowMs: BASE_NOW + day * 86_400_000 });
      const txn = (await adminDb.doc(`households/${CODE}/ledger_transactions/${worn.txnId}`).get()).data();
      assert.equal(txn.delta.HERO_XP, paid, `${percent}% from clothes and gear pays ${paid} XP`);
    }
    console.log("  ✅ Clothes and hero gear together stay within the rule's limit");

    // Pajamas and bedtime stories open again after "one more try" too, as often as a parent says so
    await adminDb.doc(`households/${CODE}/reward_rules/pajamas_tidy`).set({
      ruleId: 'pajamas_tidy', activityType: 'pajamas_tidy', tokens: 15, xp: 10, sparks: 0, points: 8, approvalGated: true, active: true
    });
    const tidyPajamas = (at) => dispatchLedgerAction(adminDb, KID_AUTH, {
      action: 'recordActivity',
      code: CODE,
      args: { heroId: 'hero_a', activityType: 'pajamas_tidy', activityId: 'pajamas_tidy', taskId: 'pajamas_tidy', cycleId: 'pj_day', petId: '1' }
    }, { nowMs: BASE_NOW + at });
    const tries = [await tidyPajamas(200_000)];
    assert.equal(tries[0].alreadyDone, false);
    assert.equal((await tidyPajamas(201_000)).alreadyDone, true, 'a retry does not pay again');
    for (const at of [210_000, 220_000, 230_000]) {
      await dispatchLedgerAction(adminDb, PARENT_AUTH, {
        action: 'rejectTask',
        code: CODE,
        args: { requestId: tries.at(-1).requestId || `req_${tries.at(-1).txnId}` }
      }, { nowMs: BASE_NOW + at });
      tries.push(await tidyPajamas(at + 1_000));
      assert.equal(tries.at(-1).alreadyDone, false, 'one more try opens the pajamas again');
      assert.equal((await tidyPajamas(at + 2_000)).alreadyDone, true, 'but only once');
    }
    assert.equal(new Set(tries.map((t) => t.txnId)).size, 4, 'each try has its own record');
    console.log('  ✅ Per-kid HQ furniture, Pet Sparks petId guard, clamped-at-0 denial, and needsRedo lifecycle verified');

    // 10. Timezone daily cap: 11:30 pm vs 12:30 am America/New_York are different days!
    // 2026-11-26 04:30 UTC = 2026-11-25 23:30 EST; 2026-11-26 05:30 UTC = 2026-11-26 00:30 EST
    const lateNight = Date.parse('2026-11-26T04:30:00.000Z');
    const afterMidnight = Date.parse('2026-11-26T05:30:00.000Z');
    await dispatchLedgerAction(adminDb, KID_AUTH, {
      action: 'recordActivity', code: CODE, args: { heroId: 'hero_b', activityType: 'dance_party', activityId: 'dp1', cycleId: 'c1' }
    }, { nowMs: lateNight });
    await dispatchLedgerAction(adminDb, KID_AUTH, {
      action: 'recordActivity', code: CODE, args: { heroId: 'hero_b', activityType: 'dance_party', activityId: 'dp2', cycleId: 'c2' }
    }, { nowMs: lateNight + 1000 });
    // 3rd on same local day hits dailyCap=2
    await expectHttpsError(
      dispatchLedgerAction(adminDb, KID_AUTH, {
        action: 'recordActivity', code: CODE, args: { heroId: 'hero_b', activityType: 'dance_party', activityId: 'dp3', cycleId: 'c3' }
      }, { nowMs: lateNight + 2000 }),
      '3rd dance_party on same local day must hit dailyCap=2'
    );
    // 12:30 am local is a new day -> succeeds!
    const newLocalDay = await dispatchLedgerAction(adminDb, KID_AUTH, {
      action: 'recordActivity', code: CODE, args: { heroId: 'hero_b', activityType: 'dance_party', activityId: 'dp4', cycleId: 'c4' }
    }, { nowMs: afterMidnight });
    assert.equal(newLocalDay.alreadyDone, false);
    console.log('  ✅ Household-timezone daily cap (11:30 pm vs 12:30 am local) verified');

    // 11. Incremental reconciliation catches out-of-order createdAt via walletVersionAfter
    const recOk = await reconcileWalletIncremental(adminDb, CODE, 'hero_a');
    assert.equal(recOk.ok, true, `Expected clean reconciliation, got drift: ${JSON.stringify(recOk.drift)}`);
    // Inject a txn with an OLDER createdAt but NEWER walletVersionAfter -> reconcile still finds it!
    const wBefore = (await adminDb.doc(`households/${CODE}/wallets/hero_a`).get()).data();
    await adminDb.doc(`households/${CODE}/ledger_transactions/out_of_order_txn`).set({
      txnId: 'out_of_order_txn',
      type: 'PARENT_ADJUSTMENT',
      heroId: 'hero_a',
      delta: { GOLD_POINTS: 5, HABIT_TOKENS: 0, HERO_XP: 0, PET_XP: 0, PET_SPARKS: 0 },
      counterAccount: 'adjustment',
      walletVersionBefore: wBefore.version,
      walletVersionAfter: wBefore.version + 1,
      createdAt: '2020-01-01T00:00:00.000Z'
    });
    const recDrift = await reconcileWalletIncremental(adminDb, CODE, 'hero_a');
    assert.equal(recDrift.ok, false, 'Reconcile must detect out-of-order createdAt txn with newer walletVersionAfter');
    assert.equal(recDrift.checkedCount, 1);
    console.log('  ✅ Incremental walletVersionAfter reconciliation catches out-of-order createdAt');

    // Brushing waits for a parent once a day: yesterday's unanswered brush never stands in today's way.
    {
      const DAY = 24 * 3_600_000;
      const MORNING = Date.parse('2026-12-07T13:00:00.000Z');
      const brush = (day, cycle) => dispatchLedgerAction(adminDb, KID_AUTH, {
        action: 'recordActivity',
        code: CODE,
        args: { heroId: 'hero_a', petId: '1', activityType: 'toothbrush_battle', activityId: 'sugar_bandit', taskId: 'morning_brush', cycleId: cycle }
      }, { nowMs: MORNING + day * DAY });
      const answer = async (action, requestId, day) => {
        const at = { nowMs: MORNING + day * DAY + 3_600_000 };
        await dispatchLedgerAction(adminDb, PARENT_AUTH, { action: 'verifyParentPin', code: CODE, args: { pin: '4821' } }, at);
        return dispatchLedgerAction(adminDb, PARENT_AUTH, { action, code: CODE, args: { requestId } }, at);
      };
      const wallet = async () => (await adminDb.doc(`households/${CODE}/wallets/hero_a`).get()).data();
      await adminDb.doc(`households/${CODE}/reward_rules/toothbrush_battle`).set({
        ruleId: 'toothbrush_battle', activityType: 'toothbrush_battle', tokens: 50, xp: 75, points: 15, dailyCap: 2, maxBuffPercent: 100, active: true
      });
      const requestOf = (result) => `req_${result.txnId}`;

      const first = await brush(0, 'a');
      assert.equal(first.alreadyDone, false);
      const sameDay = await brush(0, 'b');
      assert.equal(sameDay.alreadyDone, true, 'a second brush on the same day pays nothing while the first waits');

      const second = await brush(1, 'c');
      assert.equal(second.alreadyDone, false, "yesterday's unanswered brush does not block today's");
      assert.notEqual(second.txnId, first.txnId);

      const beforeGold = (await wallet()).balances.GOLD_POINTS;
      await answer('approveTaskPoints', requestOf(first), 1);
      await answer('approveTaskPoints', requestOf(second), 1);
      await answer('approveTaskPoints', requestOf(second), 1);
      const points = (await wallet()).balances.GOLD_POINTS - beforeGold;
      assert.ok(points > 0 && points % 2 === 0, `both approvals pay once each, got ${points}`);
      assert.equal((await brush(1, 'd')).alreadyDone, true, 'still once a day after the answers');

      // Turned down the next day: that day's own brush is still paid once, not twice.
      const third = await brush(2, 'e');
      const fourth = await brush(3, 'f');
      assert.equal(fourth.alreadyDone, false);
      await answer('rejectTask', requestOf(third), 3);
      assert.equal((await brush(3, 'g')).alreadyDone, true, "rejecting yesterday's brush does not reopen today's");
      await answer('rejectTask', requestOf(fourth), 3);
      assert.equal((await brush(3, 'h')).alreadyDone, false, "rejecting today's brush does reopen it");
      console.log('  ✅ Brushing approvals are kept apart by day');
    }

    // Villains that a parent made have a rule of their own, for the coins alone.
    {
      const DAY = 86_400_000;
      const MORNING = Date.parse('2026-12-14T13:00:00.000Z');
      const at = (day) => ({ nowMs: MORNING + day * DAY });
      const dayName = (day) => new Date(MORNING + day * DAY).toISOString().slice(0, 10);
      const parentSaves = async (ruleId, rule, day) => {
        await dispatchLedgerAction(adminDb, PARENT_AUTH, { action: 'verifyParentPin', code: CODE, args: { pin: '4821' } }, at(day));
        await dispatchLedgerAction(adminDb, PARENT_AUTH, { action: 'upsertRewardRules', code: CODE, args: { ruleId, activityType: 'toothbrush_battle', ...rule } }, at(day));
      };
      const allBattles = { tokens: 50, xp: 75, sparks: 15, points: 15, dailyCap: 2, maxBuffPercent: 50, approvalGated: true };
      const ofVillain = (id, tokens, day) => parentSaves(`toothbrush_battle:${id}`, { ...allBattles, tokens }, day);
      const walletOf = async (kid) => (await adminDb.doc(`households/${CODE}/wallets/${kid}`).get()).data();
      /** The coins of one brush, without what a new level gives. */
      const brush = async (kid, villain, taskId, day, golden = false) => {
        const before = await walletOf(kid);
        await dispatchLedgerAction(adminDb, KID_AUTH, {
          action: 'recordActivity', code: CODE,
          args: {
            heroId: kid, petId: '1', activityType: 'toothbrush_battle', activityId: villain, taskId, cycleId: `${kid}_${villain}_${taskId}_${day}_${Math.random()}`,
            metadata: { bossId: villain, combatStats: { goldenVillain: golden } }
          }
        }, at(day));
        const after = await walletOf(kid);
        return after.balances.HABIT_TOKENS - before.balances.HABIT_TOKENS - 50 * (after.heroLevel - before.heroLevel);
      };
      await parentSaves('toothbrush_battle', allBattles, 0);
      for (const [id, tokens] of [['made_a', 90], ['made_b', 120], ['made_c', 20]]) await ofVillain(id, tokens, 0);

      // Two brushes a day, however many villains there are, as with the built-in ones.
      assert.equal(await brush('hero_a', 'made_a', 'morning_brush', 0), 90, 'a homemade villain pays what the parent chose');
      assert.equal(await brush('hero_a', 'made_b', 'morning_brush', 0), 0, 'another villain in the same morning pays nothing');
      assert.equal(await brush('hero_a', 'made_b', 'bedtime_brush', 0), 120);
      for (const villain of ['made_a', 'made_c', 'sugar_bandit', 'made_without_rule']) {
        for (const brushTask of ['morning_brush', 'bedtime_brush', 'another_task']) assert.equal(await brush('hero_a', villain, brushTask, 0), 0, `${villain} at ${brushTask}: no third battle`);
      }
      assert.equal((await walletOf('hero_a')).activityCounts.toothbrush_battle.count, 2);

      // Without a rule it pays what all battles pay. The rule that comes later pays the next brush, not this one again.
      assert.equal(await brush('hero_a', 'made_later', 'morning_brush', 1), 50);
      await ofVillain('made_later', 110, 1);
      assert.equal(await brush('hero_a', 'made_later', 'morning_brush', 1), 0, 'a new rule does not pay the same brush twice');
      assert.equal(await brush('hero_a', 'made_later', 'morning_brush', 2), 110);

      // A golden one adds its 50, and only on a golden brush.
      let golden = 3;
      while (!isGoldenVillain(dayName(golden), 'morning_brush')) golden += 1;
      let plain = golden + 1;
      while (isGoldenVillain(dayName(plain), 'morning_brush')) plain += 1;
      assert.equal(await brush('hero_a', 'made_a', 'morning_brush', golden, true), 90 + GOLDEN_VILLAIN_BONUS_TOKENS);
      assert.equal(await brush('hero_a', 'made_a', 'morning_brush', plain, true), 90);

      // Brush together: the same villain pays both kids in full.
      await dispatchLedgerAction(adminDb, PARENT_AUTH, { action: 'verifyParentPin', code: CODE, args: { pin: '4821' } }, at(plain + 1));
      await dispatchLedgerAction(adminDb, PARENT_AUTH, { action: 'openWallet', code: CODE, args: { heroId: 'hero_mate', starting: {} } }, at(plain + 1));
      assert.deepEqual([await brush('hero_a', 'made_b', 'bedtime_brush', plain + 1), await brush('hero_mate', 'made_b', 'bedtime_brush', plain + 1)], [120, 120]);
      console.log('  ✅ Homemade villains pay their own coins, two brushes a day at most');
    }

    // 12. revokeDevice removes read access immediately
    await dispatchLedgerAction(adminDb, PARENT_AUTH, {
      action: 'revokeDevice',
      code: CODE,
      args: { targetUid: KID_AUTH.uid, deviceId: 'dev_kid_1' }
    }, { nowMs: BASE_NOW });
    await assertFails(getDoc(doc(kidDb, `households/${CODE}/wallets/hero_a`)));
    console.log('  ✅ revokeDevice removes member read access immediately');

    console.log('✅ All Phase 2 emulator rules and handler tests passed!');
  } finally {
    await deleteApp(adminApp);
    await testEnv.cleanup();
  }
  process.exit(0);
}

run().catch((err) => {
  console.error('❌ Phase 2 emulator test failed:', err);
  process.exit(1);
});

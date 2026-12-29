/**
 * Each day's screen minutes (saveScreenMinutes), against the real ledger handler and
 * firestore.rules on the Firestore emulator.
 *
 * Run inside `firebase emulators:exec --only firestore --project little-heroes-quest-8842`.
 */
import './_require_firestore_emulator.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';

const ledgerRequire = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp, getApps } = ledgerRequire('firebase-admin/app');
const { getFirestore } = ledgerRequire('firebase-admin/firestore');
const { dispatchLedgerAction } = ledgerRequire('./lib/handler.js');

const PROJECT_ID = 'little-heroes-quest-8842';
const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
const CODE = 'MINUTES1';
const PARENT = { uid: 'sm_parent', email: 'parent@example.com', emailVerified: true, signInProvider: 'google.com' };
const TABLET = { uid: 'sm_tablet', email: null, emailVerified: false, signInProvider: 'anonymous' };
const STRANGER = { uid: 'sm_other', email: null, emailVerified: false, signInProvider: 'anonymous' };
const DAY_MS = 86_400_000;
const START = Date.parse('2026-12-24T17:00:00.000Z'); // noon on December 24 in New York
const at = (day) => START + (day - 24) * DAY_MS;
const PHONE = 'counter_phone';
const PAD = 'counter_tablet';

const db = getFirestore(getApps()[0] || initializeApp({ projectId: PROJECT_ID }));
const hRef = db.collection('households').doc(CODE);
const call = (auth, action, args = {}, nowMs = START) => dispatchLedgerAction(db, auth, { action, code: CODE, args }, { nowMs });
const save = (counter, days, nowMs, auth = TABLET) =>
  call(auth, 'saveScreenMinutes', { counter, deviceId: 'dev', days: days.map(([heroId, day, minutes]) => ({ heroId, day, minutes })) }, nowMs);
const rejects = (promise, code) => assert.rejects(promise, (err) => err.code === code || assert.fail(`${err.code}: ${err.message}`));
const kids = async () => (await hRef.collection('ledger_config').doc('screenMinutes').get()).data()?.kids;

const env = await initializeTestEnvironment({
  projectId: PROJECT_ID,
  firestore: { host, port: Number(port), rules: readFileSync('firestore.rules', 'utf8') }
});

try {
  await db.recursiveDelete(hRef);
  await call(PARENT, 'createHousehold', { timeZone: 'America/New_York', firstHero: { id: 'kid_a', name: 'Kid A' } });
  await call(PARENT, 'openWallet', { heroId: 'kid_b', profile: { name: 'Kid B' } });
  const { inviteToken } = await call(PARENT, 'createInviteToken');
  await call(TABLET, 'joinHousehold', { deviceId: 'tablet', inviteToken });
  const walletBefore = (await hRef.collection('wallets').doc('kid_a').get()).data();
  const heroBefore = (await hRef.collection('heroes').doc('kid_a').get()).data();

  // --- Only devices of this household, and only a list that makes sense ---
  await rejects(save(PHONE, [['kid_a', '2026-12-24', 5]], START, STRANGER), 'permission-denied');
  for (const args of [
    {}, { counter: 'short', days: [{}] }, { counter: 'rest', days: [{}] }, { counter: 'a.b/c.d.e', days: [{}] }, { counter: PHONE },
    { counter: PHONE, days: [] }, { counter: PHONE, days: {} }, { counter: PHONE, days: Array(101).fill({}) }
  ]) await rejects(call(TABLET, 'saveScreenMinutes', args), 'invalid-argument');
  assert.equal(await kids(), undefined);

  // --- The first day may be missing minutes, so every kid's record starts with the next one ---
  await save(PAD, [['kid_a', '2026-12-24', 5]]);
  assert.deepEqual(await kids(), { kid_a: { from: '2026-12-25', days: {} }, kid_b: { from: '2026-12-25', days: {} } });

  // --- Two devices on one day add up, and a repeated or late total counts once ---
  await save(PAD, [['kid_a', '2026-12-25', 10]], at(25));
  await save(PAD, [['kid_a', '2026-12-25', 10]], at(25));
  await save(PAD, [['kid_a', '2026-12-25', 7]], at(25));
  await Promise.all([
    save(PHONE, [['kid_a', '2026-12-25', 20], ['kid_b', '2026-12-25', 3]], at(25), PARENT),
    save(PAD, [['kid_a', '2026-12-25', 12], ['kid_b', '2026-12-25', 0]], at(25))
  ]);
  assert.deepEqual((await kids()).kid_a.days, { '2026-12-25': { [PAD]: 12, [PHONE]: 20 } });
  assert.deepEqual((await kids()).kid_b.days, { '2026-12-25': { [PHONE]: 3 } }, 'a day without play needs no entry');

  // --- One entry that can't be kept doesn't hold back the others ---
  const mixed = await call(TABLET, 'saveScreenMinutes', {
    counter: PAD,
    days: [
      { heroId: 'nobody', day: '2026-12-26', minutes: 4 },
      { heroId: 'kid_a', day: '2026-11-20', minutes: 4 },
      { heroId: 'kid_a', day: '2026-12-28', minutes: 4 },
      { heroId: 'kid_a', day: 'today', minutes: 4 },
      { heroId: 'kid_a', day: '2026-12-26', minutes: 1441 },
      { heroId: 'kid_a', day: '2026-12-26', minutes: 1.5 },
      { heroId: '__proto__', day: '2026-12-26', minutes: 4 },
      null,
      { heroId: 'kid_a', day: '2026-12-26', minutes: 9 },
      { heroId: 'kid_a', day: '2026-12-27', minutes: 2 }
    ]
  }, at(26));
  assert.equal(mixed.saved, 2);
  assert.deepEqual(mixed.refused.map(({ index, reason }) => `${index} ${reason}`),
    ['0 kid', '1 day', '2 day', '3 day', '4 minutes', '5 minutes', '6 kid', '7 kid']);
  const days = (await kids()).kid_a.days;
  assert.deepEqual([days['2026-12-26'], days['2026-12-27']], [{ [PAD]: 9 }, { [PAD]: 2 }], 'one day ahead is fine');

  // --- A counter named like something every object has is still a number ---
  await save('toString', [['kid_b', '2026-12-27', 7]], at(26));
  assert.deepEqual((await kids()).kid_b.days['2026-12-27'], { toString: 7 });

  // --- Too many counters keep the day's number ---
  for (let i = 0; i < 20; i += 1) await save(`counter_${String(i).padStart(3, '0')}`, [['kid_b', '2026-12-26', 10 + i]], at(26));
  await save('counter_new', [['kid_b', '2026-12-26', 5]], at(26));
  const full = (await kids()).kid_b.days['2026-12-26'];
  assert.equal(Object.keys(full).length, 21);
  assert.equal(full.rest, 10, 'the smallest one made room');
  assert.equal(full.counter_new, 5);
  assert.equal(Object.values(full).reduce((a, b) => a + b, 0), 20 * 10 + 190 + 5);

  // --- A new kid's record starts later; a removed kid's is gone ---
  await call(PARENT, 'openWallet', { heroId: 'kid_c', profile: { name: 'Kid C' } }, at(24));
  await call(PARENT, 'closeWallet', { heroId: 'kid_b', clientUuid: 'bye' }, at(24));
  const without = await save(PAD, [['kid_b', '2026-12-26', 50], ['kid_a', '2026-12-26', 11]], at(26));
  assert.deepEqual([without.saved, without.refused.length], [1, 1]);
  const now = await kids();
  assert.deepEqual(Object.keys(now).sort(), ['kid_a', 'kid_c']);
  assert.deepEqual(now.kid_c, { from: '2026-12-27', days: {} });
  assert.equal(now.kid_a.from, '2026-12-25', 'a record starts once');

  // --- Days older than 35 days go ---
  await save(PAD, [['kid_a', '2027-01-30', 6]], at(24 + 37));
  assert.deepEqual(Object.keys((await kids()).kid_a.days).sort(), ['2026-12-26', '2026-12-27', '2027-01-30']);

  // --- The minutes a kid has left and today's limit are somewhere else ---
  assert.deepEqual((await hRef.collection('wallets').doc('kid_a').get()).data(), walletBefore);
  assert.deepEqual((await hRef.collection('heroes').doc('kid_a').get()).data(), heroBefore);

  // --- Everyone in the household reads it; only the server writes it ---
  const as = (auth) => doc(env.authenticatedContext(auth.uid).firestore(), `households/${CODE}/ledger_config/screenMinutes`);
  await assertSucceeds(getDoc(as(TABLET)));
  await assertFails(getDoc(as(STRANGER)));
  await assertFails(setDoc(as(TABLET), { kids: {} }));

  console.log("Each day's screen minutes: all checks passed.");
} finally {
  await env.cleanup();
}

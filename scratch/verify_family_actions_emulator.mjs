/**
 * Late chores (occurredAt), the household bedtime, and parent messages, against the real
 * ledger handler and firestore.rules on the Firestore emulator.
 *
 * Run inside `firebase emulators:exec --only firestore --project little-heroes-quest-8842`.
 */
import './_require_firestore_emulator.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore';

const ledgerRequire = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp, getApps } = ledgerRequire('firebase-admin/app');
const { getFirestore } = ledgerRequire('firebase-admin/firestore');
const { dispatchLedgerAction } = ledgerRequire('./lib/handler.js');

const PROJECT_ID = 'little-heroes-quest-8842';
const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
const CODE = 'FAMILY01';
const PARENT = { uid: 'fam_parent', email: 'parent@example.com', emailVerified: true, signInProvider: 'google.com' };
const KID = { uid: 'fam_tablet', email: null, emailVerified: false, signInProvider: 'anonymous' };
const OUTSIDER = { uid: 'fam_outsider', email: null, emailVerified: false, signInProvider: 'anonymous' };
const { GOLDEN_VILLAIN_BONUS_TOKENS, isGoldenVillain } = await import('../shared/ledger/goldenVillain.js');
// 7 AM on December 25 in New York.
const MORNING = Date.parse('2026-12-25T12:00:00.000Z');
const LAST_NIGHT = '2026-12-25T01:00:00.000Z'; // 8 PM on December 24

const db = getFirestore(getApps()[0] || initializeApp({ projectId: PROJECT_ID }));
const hRef = db.collection('households').doc(CODE);
const call = (auth, action, args = {}, nowMs = MORNING) =>
  dispatchLedgerAction(db, auth, { action, code: CODE, args }, { nowMs });
const rejects = (promise, code) => assert.rejects(promise, (err) => err.code === code || assert.fail(`${err.code}: ${err.message}`));

const env = await initializeTestEnvironment({
  projectId: PROJECT_ID,
  firestore: { host, port: Number(port), rules: readFileSync('firestore.rules', 'utf8') }
});

try {
  await db.recursiveDelete(hRef);
  await call(PARENT, 'createHousehold', { timeZone: 'America/New_York', firstHero: { id: 'kid_a', name: 'Kid A' } });
  await call(PARENT, 'openWallet', { heroId: 'kid_b', profile: { name: 'Kid B' } });
  const { inviteToken } = await call(PARENT, 'createInviteToken');
  await call(KID, 'joinHousehold', { deviceId: 'tablet', inviteToken });
  for (const activityType of ['habit', 'task']) {
    await call(PARENT, 'upsertRewardRules', {
      activityType, activityId: activityType === 'habit' ? 'brush_teeth' : 'clean_room', tokens: 5, points: activityType === 'task' ? 5 : 0
    });
  }

  // --- Late chores ---
  const habit = (extra) => ({ heroId: 'kid_a', activityType: 'habit', activityId: 'brush_teeth', ...extra });
  const late = await call(KID, 'recordActivity', habit({ occurredAt: LAST_NIGHT }));
  assert.equal(late.alreadyDone, false);
  assert.match(late.txnId, /2026-12-24/, 'a chore done at 8 PM counts for that day');
  const retry = await call(KID, 'recordActivity', habit({ occurredAt: LAST_NIGHT }), MORNING + 60_000);
  assert.equal(retry.alreadyDone, true, 'sending it again pays nothing');
  const today = await call(KID, 'recordActivity', habit());
  assert.equal(today.alreadyDone, false, "last night's brush leaves today's open");
  assert.match(today.txnId, /2026-12-25/);
  const fastClock = await call(KID, 'recordActivity', habit({ occurredAt: '2026-12-27T12:00:00.000Z' }));
  assert.equal(fastClock.txnId, today.txnId, 'a clock that runs fast means today, never a future day');
  await rejects(call(KID, 'recordActivity', habit({ occurredAt: '2026-12-22T11:59:00.000Z' })), 'invalid-argument');
  await rejects(call(KID, 'recordActivity', habit({ occurredAt: 'yesterday' })), 'invalid-argument');
  await rejects(call(KID, 'recordActivity', habit({ occurredAt: 5 })), 'invalid-argument');

  const task = await call(KID, 'recordActivity', {
    heroId: 'kid_b', activityType: 'task', activityId: 'clean_room', cycleId: 'c1', occurredAt: LAST_NIGHT
  });
  const request = (await hRef.collection('approval_requests').doc(task.txnDoc.refs.requestId).get()).data();
  assert.equal(request.occurredAt, LAST_NIGHT, 'the parent can see when it was done');
  assert.equal(request.createdAt, new Date(MORNING).toISOString());

  // --- Golden villains: 50 more coins, only when that brush really is golden ---
  await call(PARENT, 'upsertRewardRules', { activityType: 'toothbrush_battle', tokens: 60 });
  const DAY = 24 * 60 * 60 * 1000;
  const dayOf = (ms) => new Date(ms - 5 * 60 * 60 * 1000).toISOString().slice(0, 10); // New York in winter
  const findDay = (golden, from) => {
    for (let ms = from; ; ms += DAY) if (isGoldenVillain(dayOf(ms), 'morning_brush') === golden) return ms;
  };
  const battle = (heroId, goldenVillain, nowMs) =>
    call(KID, 'recordActivity', {
      heroId, petId: '1', activityType: 'toothbrush_battle', activityId: 'sugar_bandit', taskId: 'morning_brush',
      cycleId: `win_${heroId}_${nowMs}`, metadata: { combatStats: { goldenVillain } }
    }, nowMs);
  const coinsOf = async (heroId) => (await hRef.collection('wallets').doc(heroId).get()).data().balances.HABIT_TOKENS;
  const paid = async (...args) => {
    const before = await coinsOf(args[0]);
    await battle(...args);
    return (await coinsOf(args[0])) - before;
  };
  const goldenDay = findDay(true, MORNING);
  const plainDay = findDay(false, goldenDay + DAY);
  const plain = await paid('kid_a', false, goldenDay);
  assert.ok(plain > 0);
  assert.equal(await paid('kid_b', true, goldenDay), plain + GOLDEN_VILLAIN_BONUS_TOKENS, 'a golden brush pays the bonus');
  assert.equal(await paid('kid_b', true, goldenDay + 60_000), 0, 'the same brush is paid once');
  assert.equal(await paid('kid_a', true, plainDay), await paid('kid_b', false, plainDay), 'claiming gold on an ordinary brush pays nothing more');

  // --- Bedtime ---
  assert.deepEqual((await call(PARENT, 'setBedtime', { start: '20:30', end: '06:45' })).bedtime, { enabled: true, start: '20:30', end: '06:45' });
  const settings = (await hRef.collection('ledger_config').doc('household').get()).data();
  assert.deepEqual(settings, { timeZone: 'America/New_York', bedtime: { enabled: true, start: '20:30', end: '06:45' } });
  await rejects(call(KID, 'setBedtime', { start: '23:00', end: '05:00' }), 'permission-denied');
  await rejects(call(PARENT, 'setBedtime', { start: '9pm', end: '07:00' }), 'invalid-argument');
  await rejects(call(PARENT, 'setBedtime', { start: '07:00', end: '07:00' }), 'invalid-argument');
  await rejects(call(PARENT, 'setBedtime', { start: '21:00', end: '07:00', enabled: 'no' }), 'invalid-argument');

  // --- Messages ---
  const all = await call(PARENT, 'sendKidMessage', { clientUuid: 'm1', text: '  Great job today!  ' });
  assert.deepEqual(all.messageIds.sort(), ['m1_kid_a', 'm1_kid_b']);
  const saved = (await hRef.collection('kid_messages').doc('m1_kid_a').get()).data();
  assert.equal(saved.text, 'Great job today!');
  assert.equal(saved.expireAt.toMillis() - MORNING, 30 * 24 * 60 * 60 * 1000);
  const one = await call(PARENT, 'sendKidMessage', { clientUuid: 'm2', text: 'Dinner!', heroId: 'kid_b' });
  assert.deepEqual(one.messageIds, ['m2_kid_b']);

  const reply = (extra, nowMs) => call(KID, 'replyToMessage', { messageId: 'm1_kid_a', heroId: 'kid_a', reply: 'heart', ...extra }, nowMs);
  await rejects(reply({ heroId: 'kid_b' }), 'not-found');
  await rejects(reply({ messageId: 'nope' }), 'not-found');
  await rejects(reply({ messageId: 'a/b' }), 'invalid-argument');
  await rejects(reply({ reply: 'any text' }), 'invalid-argument');
  await rejects(reply({ reply: 'constructor' }), 'invalid-argument');
  await rejects(reply({}, MORNING + 31 * 24 * 60 * 60 * 1000), 'not-found');
  assert.deepEqual(await reply(), { replied: true, alreadyDone: false });
  assert.deepEqual(await reply(), { replied: true, alreadyDone: true });
  await rejects(reply({ reply: 'party' }), 'failed-precondition');
  assert.equal((await call(PARENT, 'sendKidMessage', { clientUuid: 'm1', text: 'Changed' })).alreadyDone, true);
  const after = (await hRef.collection('kid_messages').doc('m1_kid_a').get()).data();
  assert.equal(after.reply, 'heart', 'sending again keeps the answer');
  assert.equal(after.text, 'Great job today!');

  await rejects(call(KID, 'sendKidMessage', { clientUuid: 'm3', text: 'hi' }), 'permission-denied');
  await rejects(call(OUTSIDER, 'replyToMessage', { messageId: 'm2_kid_b', heroId: 'kid_b', reply: 'heart' }), 'permission-denied');
  await rejects(call(PARENT, 'sendKidMessage', { clientUuid: 'm3', text: 'x'.repeat(201) }), 'invalid-argument');
  await rejects(call(PARENT, 'sendKidMessage', { clientUuid: 'm3', text: '   ' }), 'invalid-argument');
  await rejects(call(PARENT, 'sendKidMessage', { clientUuid: 'a/b', text: 'hi' }), 'invalid-argument');
  await rejects(call(PARENT, 'sendKidMessage', { clientUuid: 'm3', text: 'hi', heroId: 'nobody' }), 'not-found');
  await rejects(call(PARENT, 'sendKidMessage', { clientUuid: 'm3', text: 'hi', heroId: '' }), 'invalid-argument');

  // --- Removing a kid closes what they still wait for ---
  await call(PARENT, 'openWallet', { heroId: 'kid_c', profile: { name: 'Kid C' }, starting: { points: 50 } });
  await call(PARENT, 'upsertCatalog', { kind: 'reward', itemId: 'movie', title: 'Movie night', costPoints: 20 });
  await call(KID, 'requestReward', { heroId: 'kid_c', rewardId: 'movie', requestId: 'c_movie' });
  await call(KID, 'recordActivity', { heroId: 'kid_c', activityType: 'task', activityId: 'clean_room', cycleId: 'c1' });
  const mine = (name) => hRef.collection(name).where('heroId', '==', 'kid_c').get().then((snap) => snap.docs.map((d) => d.data().status));
  assert.deepEqual(await mine('approval_requests'), ['pending', 'pending']);
  assert.deepEqual(await mine('holds'), ['authorized']);
  const alertsFor = () => hRef.collection('push_queue').where('heroId', '==', 'kid_c').get().then((snap) => snap.size);
  const alertsBefore = await alertsFor();
  await call(PARENT, 'closeWallet', { heroId: 'kid_c', clientUuid: 'bye' });
  assert.deepEqual(await mine('approval_requests'), ['rejected', 'rejected'], 'nothing of theirs waits in the inbox');
  assert.deepEqual(await mine('holds'), ['voided']);
  assert.equal(await alertsFor(), alertsBefore, 'and the kid gets no alert about it');
  assert.equal((await hRef.collection('approval_requests').doc(request.requestId).get()).data().status, 'pending', "a sibling's request stays");
  const without = await call(PARENT, 'sendKidMessage', { clientUuid: 'm4', text: 'Hi all' });
  assert.deepEqual(without.messageIds.sort(), ['m4_kid_a', 'm4_kid_b'], 'every kid means those still in the family');
  await rejects(call(PARENT, 'sendKidMessage', { clientUuid: 'm5', text: 'Hi', heroId: 'kid_c' }), 'not-found');

  // --- Passkeys: an Android app that isn't signed with our key is turned away ---
  const rpId = 'littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app';
  await rejects(call(PARENT, 'passkeyRegisterBegin', { rpId, origin: `android:apk-key-hash:${'A'.repeat(43)}` }), 'permission-denied');
  await call(PARENT, 'passkeyRegisterBegin', { rpId, origin: `https://${rpId}` });

  // --- Who can read and write messages directly ---
  const as = (auth) => env.authenticatedContext(auth.uid).firestore();
  const path = `households/${CODE}/kid_messages`;
  await assertSucceeds(getDocs(collection(as(KID), path)));
  await assertFails(getDocs(collection(as(OUTSIDER), path)));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), `${path}/m1_kid_a`)));
  await assertFails(updateDoc(doc(as(KID), `${path}/m2_kid_b`), { reply: 'heart' }));
  await assertFails(setDoc(doc(as(PARENT), `${path}/fake`), { text: 'hi' }));

  console.log('Late chores, bedtime and messages: all checks passed.');
} finally {
  await env.cleanup();
}

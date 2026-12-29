/**
 * Alerts for the Android app: who gets what, bedtime, grouping, retries and removed devices,
 * against the real ledger handler and firestore.rules on the Firestore emulator. Nothing is
 * sent to Firebase Cloud Messaging: a stand-in records what would have been.
 *
 * Run inside `firebase emulators:exec --only firestore --project little-heroes-quest-8842`.
 */
import './_require_firestore_emulator.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { initializeTestEnvironment, assertFails } from '@firebase/rules-unit-testing';
import { collection, doc, getDocs, setDoc } from 'firebase/firestore';

const ledgerRequire = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp, getApps } = ledgerRequire('firebase-admin/app');
const { FieldValue, getFirestore } = ledgerRequire('firebase-admin/firestore');
const { dispatchLedgerAction } = ledgerRequire('./lib/handler.js');
const { deliverAlerts, sweepAlerts } = ledgerRequire('./lib/push.js');
const { queueSpellingReminders } = ledgerRequire('./lib/spellingReminder.js');
const { queueAppUpdateAlerts } = ledgerRequire('./lib/appUpdateAlert.js');

const PROJECT_ID = 'little-heroes-quest-8842';
const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
const CODE = 'PUSHFAM1';
const PARENT = { uid: 'push_parent', email: 'parent@example.com', emailVerified: true, signInProvider: 'google.com' };
const tablet = (uid) => ({ uid, email: null, emailVerified: false, signInProvider: 'anonymous' });
const KID_A = tablet('push_tablet_a');
const KID_B = tablet('push_tablet_b');
const MINUTE = 60_000;
const NOON = Date.parse('2026-12-25T17:00:00.000Z'); // noon in New York
const NIGHT = Date.parse('2026-12-26T03:00:00.000Z'); // 10 PM
const MORNING = Date.parse('2026-12-26T12:00:00.000Z'); // 7 AM

const db = getFirestore(getApps()[0] || initializeApp({ projectId: PROJECT_ID }));
const hRef = db.collection('households').doc(CODE);
const call = (auth, action, args = {}, nowMs = NOON) =>
  dispatchLedgerAction(db, auth, { action, code: CODE, args }, { nowMs });
const rejects = (promise, code) => assert.rejects(promise, (err) => err.code === code || assert.fail(`${err.code}: ${err.message}`));
const queued = async () => (await hRef.collection('push_queue').get()).size;

let outbox = [];
let failWith = null; // an error code for every device, or a function (fid) => code | null
const send = async (message) => {
  if (failWith === 'throw') throw new Error('no connection');
  const responses = message.fids.map((fid) => {
    const code = typeof failWith === 'function' ? failWith(fid) : failWith;
    if (!code) outbox.push({ fid, ...message.data });
    return code ? { success: false, error: { code } } : { success: true };
  });
  const successCount = responses.filter((r) => r.success).length;
  return { responses, successCount, failureCount: responses.length - successCount };
};
const deliver = async (nowMs = NOON, options = {}) => {
  outbox = [];
  await deliverAlerts(db, CODE, nowMs, send, options);
  return outbox.map((m) => `${m.fid}:${m.kind}:${m.count}:${m.text}`).sort();
};

const env = await initializeTestEnvironment({
  projectId: PROJECT_ID,
  firestore: { host, port: Number(port), rules: readFileSync('firestore.rules', 'utf8') }
});

try {
  await db.recursiveDelete(hRef);
  await call(PARENT, 'createHousehold', { timeZone: 'America/New_York', firstHero: { id: 'kid_a', name: 'Kid A', points: 100 } });
  await call(PARENT, 'openWallet', { heroId: 'kid_b', profile: { name: 'Kid B' } });
  for (const kid of [KID_A, KID_B]) {
    const { inviteToken } = await call(PARENT, 'createInviteToken');
    await call(kid, 'joinHousehold', { deviceId: kid.uid, inviteToken });
  }
  for (const activityId of ['clean_room', 'feed_cat', 'dishes']) {
    await call(PARENT, 'upsertRewardRules', { activityType: 'task', activityId, tokens: 5, points: 5 });
  }

  // --- Signing up ---
  const register = (auth, installationId, role, heroId) => call(auth, 'registerPush', { installationId, role, heroId });
  await register(PARENT, 'fid_parent_phone', 'parent');
  await register(KID_A, 'fid_tablet_a', 'kid', 'kid_a');
  await register(KID_B, 'fid_tablet_b', 'kid', 'kid_b');
  await rejects(register(KID_A, 'fid_tablet_a', 'parent'), 'permission-denied');
  await rejects(register(tablet('stranger'), 'fid_stranger', 'kid', 'kid_a'), 'permission-denied');
  await rejects(register(KID_A, 'fid_tablet_a', 'kid', 'nobody'), 'not-found');
  await rejects(register(KID_A, 'a/b', 'kid', 'kid_a'), 'invalid-argument');
  await rejects(register(KID_A, 'fid_tablet_a', 'admin'), 'invalid-argument');

  // --- Quests ---
  let cycle = 0;
  const doTask = async (auth, heroId, activityId, nowMs = NOON) => {
    const res = await call(auth, 'recordActivity', { heroId, activityType: 'task', activityId, cycleId: `c${++cycle}`, title: activityId }, nowMs);
    return res.txnDoc.refs.requestId;
  };
  const room = await doTask(KID_A, 'kid_a', 'clean_room');
  assert.deepEqual(await deliver(), ['fid_parent_phone:request:1:clean_room'], 'only the parent hears of a new request');
  assert.deepEqual(await deliver(), [], 'an alert goes out once');
  const cat = await doTask(KID_B, 'kid_b', 'feed_cat');
  assert.deepEqual(await deliver(), ['fid_parent_phone:request:2:feed_cat'], 'the count is every open request');
  await call(PARENT, 'approveTaskPoints', { requestId: room });
  await call(PARENT, 'approveTaskPoints', { requestId: room });
  await call(PARENT, 'rejectTask', { requestId: cat });
  assert.deepEqual(await deliver(), ['fid_tablet_a:approved:1:clean_room', 'fid_tablet_b:redo:1:feed_cat']);

  // --- Rewards: a new one is announced once, and can be asked for ---
  const reward = { kind: 'reward', itemId: 'reward_1', title: 'Movie night', costPoints: 10, announce: true };
  await call(PARENT, 'upsertCatalog', reward);
  await call(PARENT, 'upsertCatalog', { ...reward, itemId: 'reward_2', title: 'Pizza', heroIds: ['kid_b'] }, NOON + MINUTE);
  assert.deepEqual(await deliver(), [], 'shop alerts wait for more items');
  assert.deepEqual(await deliver(NOON + 5 * MINUTE), [
    'fid_tablet_a:shop:1:Movie night', 'fid_tablet_b:shop:1:Movie night', 'fid_tablet_b:shop:1:Pizza'
  ]);
  await call(PARENT, 'upsertCatalog', reward);
  await call(PARENT, 'upsertCatalog', { kind: 'reward', itemId: 'reward_1', costPoints: 20 });
  assert.equal(await queued(), 0, 'saving it again or changing the price alerts nobody');
  const saved = (await hRef.collection('catalog').doc('reward:reward_1').get()).data();
  assert.deepEqual([saved.title, saved.costPoints], ['Movie night', 20], 'a price change keeps the name');
  await call(PARENT, 'upsertCatalog', { ...reward, itemId: 'reward_3', title: 'Park' });
  await call(PARENT, 'upsertCatalog', { ...reward, itemId: 'reward_4', title: 'Zoo' });
  assert.equal((await deliver(NOON + 5 * MINUTE)).filter((m) => m.startsWith('fid_tablet_a:shop:2:')).length, 1, 'items added together are one alert');
  await call(KID_A, 'requestReward', { heroId: 'kid_a', rewardId: 'reward_1', requestId: 'ask_1' });
  assert.deepEqual(await deliver(), ['fid_parent_phone:request:1:Movie night']);
  await call(PARENT, 'rejectReward', { requestId: 'ask_1' });
  assert.deepEqual(await deliver(), ['fid_tablet_a:reward_rejected:1:Movie night']);

  // --- Messages and answers ---
  const message = await call(PARENT, 'sendKidMessage', { clientUuid: 'm1', text: 'Well done!' });
  assert.equal(message.alertWaitsUntil, null);
  await call(PARENT, 'sendKidMessage', { clientUuid: 'm1', text: 'Well done!' });
  assert.deepEqual(await deliver(), ['fid_tablet_a:message:1:Well done!', 'fid_tablet_b:message:1:Well done!']);
  await call(KID_B, 'replyToMessage', { messageId: 'm1_kid_b', heroId: 'kid_b', reply: 'hug' });
  assert.deepEqual(await deliver(), ['fid_parent_phone:reply:1:hug']);

  // --- Bedtime holds everything until morning ---
  // The parent unlocks the Parent Portal again: the session from noon has run out.
  await hRef.collection('parent_sessions').doc(PARENT.uid).update({ expiresAt: new Date(MORNING) });
  const nightMessage = await call(PARENT, 'sendKidMessage', { clientUuid: 'm2', text: 'Sleep well', heroId: 'kid_a' }, NIGHT);
  assert.equal(nightMessage.alertWaitsUntil, new Date(MORNING).toISOString());
  const nightRoom = await doTask(KID_A, 'kid_a', 'clean_room', NIGHT);
  await doTask(KID_A, 'kid_a', 'dishes', NIGHT);
  await doTask(KID_B, 'kid_b', 'dishes', NIGHT);
  assert.deepEqual(await deliver(NIGHT), []);
  assert.deepEqual(await deliver(MORNING - MINUTE), []);
  assert.equal(await queued(), 4);
  // One was answered in the night, so the morning count leaves it out.
  await call(PARENT, 'approveTaskPoints', { requestId: nightRoom }, NIGHT + MINUTE);
  outbox = [];
  await sweepAlerts(db, MORNING, send);
  assert.deepEqual(outbox.map((m) => `${m.fid}:${m.kind}:${m.count}`).sort(), [
    'fid_parent_phone:request:2', 'fid_tablet_a:approved:1', 'fid_tablet_a:message:1'
  ]);
  assert.equal(await queued(), 0);

  // --- The Monday reminder to add spelling words ---
  const MONDAY = Date.parse('2026-12-28T23:00:00.000Z'); // 6 PM in New York
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;
  const heroes = hRef.collection('heroes');
  const spelling = (addedAt, settings = {}) => ({
    settings: { newWordsReminder: true, ...settings },
    week: { id: 'w', startedAt: addedAt, addedAt, words: [{ id: 'w1', text: 'garden' }] }
  });
  const remind = (nowMs) => queueSpellingReminders(db, nowMs);
  // It looks at every household, and other scripts leave theirs in this emulator.
  for (const kid of (await db.collectionGroup('heroes').get()).docs) {
    if (kid.data().spelling && !kid.ref.path.startsWith(`${hRef.path}/`)) await kid.ref.update({ spelling: FieldValue.delete() });
  }
  const saveSpelling = (heroId, op, args, nowMs) => call(PARENT, 'saveSpelling', { heroId, op, deviceId: 'phone', ...args }, nowMs);
  // It is on from the first list. A kid without a list needs no reminder, and a parent can switch it off.
  assert.equal(await remind(MONDAY - 7 * DAY), 0, 'no kid has a list');
  await saveSpelling('kid_a', 'addWords', { words: ['garden'] }, MONDAY - 7 * DAY + 2 * HOUR); // last Monday, 8 PM
  await saveSpelling('kid_a', 'settings', { settings: { newWordsReminder: false } }, MONDAY - 7 * DAY + 2 * HOUR);
  assert.equal(await remind(MONDAY), 0, 'switched off');
  await heroes.doc('kid_a').update({ spelling: FieldValue.delete() });
  await saveSpelling('kid_a', 'addWords', { words: ['garden'] }, MONDAY - 7 * DAY + 2 * HOUR); // nothing switched
  await heroes.doc('kid_b').update({ spelling: spelling(MONDAY - 20 * DAY) });
  for (const other of [MONDAY - HOUR, MONDAY + HOUR, MONDAY - DAY, MONDAY + DAY]) assert.equal(await remind(other), 0, 'only at 6 PM on Monday');
  assert.deepEqual((await Promise.all([remind(MONDAY), remind(MONDAY)])).sort(), [0, 1], 'two runs at once queue one');
  assert.deepEqual(await deliver(MONDAY), ['fid_parent_phone:spelling:1:'], 'one alert for two kids, only for the parent');
  assert.deepEqual([outbox[0].heroId, JSON.stringify(outbox).includes('garden')], ['', false], 'it names no kid and no word');
  assert.equal(await remind(MONDAY + 5 * MINUTE), 0, 'once a Monday');
  await heroes.doc('kid_b').update({ spelling: spelling(MONDAY) });
  assert.equal(await remind(MONDAY + 7 * DAY), 1, 'the next Monday is a new one');
  await deliver(MONDAY + 7 * DAY);
  // Words from this Monday at 4 PM, the switch off, Spelling Words off: nothing.
  const later = MONDAY + 14 * DAY;
  await heroes.doc('kid_b').update({ spelling: spelling(0, { newWordsReminder: false }) });
  for (const quiet of [spelling(later - 2 * HOUR), spelling(0, { on: false })]) {
    await heroes.doc('kid_a').update({ spelling: quiet });
    assert.equal(await remind(later), 0);
  }
  // A removed kid needs no words.
  await heroes.doc('kid_a').update({ spelling: spelling(0) });
  await hRef.collection('wallets').doc('kid_a').update({ archived: true });
  assert.equal(await remind(later), 0);
  await hRef.collection('wallets').doc('kid_a').update({ archived: false });
  // The family's own clock and bedtime: 6 PM in Los Angeles is 9 PM in New York.
  const config = hRef.collection('ledger_config').doc('household');
  const bedtimeBefore = (await config.get()).data().bedtime ?? null;
  await config.update({ timeZone: 'America/Los_Angeles', bedtime: { enabled: true, start: '17:30', end: '19:00' } });
  assert.deepEqual([await remind(later), await remind(later + 3 * HOUR)], [0, 1]);
  assert.deepEqual(await deliver(later + 3 * HOUR), [], 'it waits for the end of bedtime');
  assert.deepEqual(await deliver(later + 4 * HOUR), ['fid_parent_phone:spelling:1:']);
  await config.update({ timeZone: 'America/New_York', bedtime: bedtimeBefore });
  assert.equal(await queued(), 0);

  // --- A new version of the app, for parents' phones that have an older one ---
  // It looks at every household, and other scripts leave theirs in this emulator.
  for (const each of (await db.collectionGroup('push_devices').get()).docs) {
    if (!each.ref.path.startsWith(`${hRef.path}/`)) await each.ref.delete();
  }
  const withVersion = (auth, installationId, role, appVersion, heroId) => call(auth, 'registerPush', { installationId, role, heroId, appVersion });
  const devicesNow = async () => Object.fromEntries((await hRef.collection('push_devices').get()).docs.map((d) => [d.id, d.data().appVersion ?? null]));
  const offer = (versionCode, nowMs = NOON) => queueAppUpdateAlerts(db, nowMs, async () => versionCode);
  const hears = async (versionCode, nowMs = NOON) => (await deliver(nowMs, { readAppVersion: async () => versionCode })).map((line, i) => `${line}${outbox[i].refId}`);
  await rejects(withVersion(PARENT, 'fid_parent_phone', 'parent', 'four'), 'invalid-argument');
  await rejects(withVersion(PARENT, 'fid_parent_phone', 'parent', 0), 'invalid-argument');
  assert.equal(await offer(9), 0, 'phones that never said their version hear nothing');
  await withVersion(PARENT, 'fid_parent_phone', 'parent', 3);
  await withVersion(PARENT, 'fid_parent_new', 'parent', 4);
  await withVersion(KID_A, 'fid_tablet_a', 'kid', 1, 'kid_a');
  assert.deepEqual(await devicesNow(), { fid_parent_phone: 3, fid_parent_new: 4, fid_tablet_a: null, fid_tablet_b: null }, "a kid's tablet keeps no version");
  assert.equal(await offer(null), 0, 'no build, or it could not be read');
  assert.equal(await offer(3), 0, 'every phone has it');
  assert.deepEqual((await Promise.all([offer(4), offer(4)])).sort(), [0, 1], 'two runs at once queue one');
  assert.deepEqual(await hears(4), ['fid_parent_phone:app_update:1:4'], 'not the phone that has it, and no tablet');
  assert.equal(outbox[0].text + outbox[0].heroId, '');
  assert.equal(await offer(4), 0, 'once a version');
  // Pulled back: nothing. The same one again: nothing. A higher one: once.
  assert.equal(await offer(5), 1);
  assert.deepEqual(await hears(4), [], 'pulled back before it was sent');
  assert.deepEqual([await offer(4), await offer(5)], [0, 0]);
  assert.deepEqual([await offer(6), await offer(6)], [1, 0]);
  assert.deepEqual(await hears(6), ['fid_parent_new:app_update:1:6', 'fid_parent_phone:app_update:1:6']);
  // At night it waits. A phone that updates meanwhile is left out, and two versions are one alert.
  assert.deepEqual([await offer(9, NIGHT), await offer(10, NIGHT)], [1, 1]);
  assert.deepEqual(await hears(10, NIGHT), []);
  await withVersion(PARENT, 'fid_parent_new', 'parent', 10);
  assert.deepEqual(await hears(null, MORNING), ['fid_parent_phone:app_update:1:10'], 'it still goes out when the file cannot be read then');
  // A tablet where a parent was signed in for a moment, back on the kids' side.
  await call(PARENT, 'unregisterPush', { installationId: 'fid_parent_new' });
  await withVersion(PARENT, 'fid_tablet_a', 'parent', 2);
  await withVersion(KID_A, 'fid_tablet_a', 'kid', 2, 'kid_a');
  await withVersion(PARENT, 'fid_parent_phone', 'parent', 11);
  assert.equal(await offer(11), 0, 'no parent has an older one');
  await withVersion(PARENT, 'fid_parent_phone', 'parent', 10);
  assert.equal(await offer(11), 1);
  assert.deepEqual(await hears(11), ['fid_parent_phone:app_update:1:11']);
  assert.equal(await queued(), 0);

  // --- Two runs at once deliver an alert once ---
  await call(PARENT, 'sendKidMessage', { clientUuid: 'm3', text: 'Lunch', heroId: 'kid_a' });
  outbox = [];
  await Promise.all([deliverAlerts(db, CODE, NOON, send), deliverAlerts(db, CODE, NOON, send)]);
  assert.equal(outbox.length, 1);

  // --- Trouble sending: try again, but never twice to a device that got it ---
  for (const failure of ['messaging/server-unavailable', 'throw']) {
    await call(PARENT, 'sendKidMessage', { clientUuid: `retry_${failure.length}`, text: 'Dinner', heroId: 'kid_a' });
    failWith = failure;
    assert.deepEqual(await deliver(), []);
    failWith = null;
    assert.deepEqual(await deliver(NOON + MINUTE), [], 'it waits a little first');
    assert.deepEqual(await deliver(NOON + 5 * MINUTE), ['fid_tablet_a:message:1:Dinner']);
  }
  await register(KID_A, 'fid_tablet_a2', 'kid', 'kid_a');
  await call(PARENT, 'sendKidMessage', { clientUuid: 'part', text: 'Bath', heroId: 'kid_a' });
  failWith = (fid) => (fid === 'fid_tablet_a2' ? 'messaging/server-unavailable' : null);
  assert.deepEqual(await deliver(), ['fid_tablet_a:message:1:Bath']);
  assert.equal(await queued(), 0);

  // --- Devices that are gone ---
  await call(PARENT, 'sendKidMessage', { clientUuid: 'gone', text: 'Hi', heroId: 'kid_a' });
  failWith = (fid) => (fid === 'fid_tablet_a2' ? 'messaging/installation-id-not-registered' : null);
  await deliver();
  failWith = null;
  const device = (id) => hRef.collection('push_devices').doc(id).get();
  assert.equal((await device('fid_tablet_a2')).exists, false, 'an uninstalled app is forgotten');
  await call(KID_A, 'unregisterPush', { installationId: 'fid_tablet_b' });
  assert.equal((await device('fid_tablet_b')).exists, true, "a device can't sign another one off");
  await call(PARENT, 'revokeDevice', { targetUid: KID_B.uid });
  await call(PARENT, 'sendKidMessage', { clientUuid: 'after', text: 'Secret' });
  assert.deepEqual(await deliver(), ['fid_tablet_a:message:1:Secret'], 'a removed tablet gets nothing');
  assert.equal((await device('fid_tablet_b')).exists, false);
  await call(KID_A, 'unregisterPush', { installationId: 'fid_tablet_a' });
  assert.equal((await device('fid_tablet_a')).exists, false);

  // --- A time zone that doesn't exist must not hold alerts back for good ---
  await hRef.collection('ledger_config').doc('household').set({ timeZone: 'Mars/Base' }, { merge: true });
  await doTask(KID_A, 'kid_a', 'clean_room');
  assert.equal((await deliver()).length, 1);

  // --- Nobody reads devices or the queue directly ---
  const parentDb = env.authenticatedContext(PARENT.uid).firestore();
  for (const name of ['push_devices', 'push_queue', 'push_state']) {
    await assertFails(getDocs(collection(parentDb, `households/${CODE}/${name}`)));
    await assertFails(setDoc(doc(parentDb, `households/${CODE}/${name}/x`), { a: 1 }));
  }

  console.log('Alerts: all checks passed.');
} finally {
  await env.cleanup();
}

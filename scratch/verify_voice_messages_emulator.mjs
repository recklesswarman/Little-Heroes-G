/**
 * Voice messages both ways, a kid's messages to the parents, the unread mark and deleting,
 * against the real ledger handler and firestore.rules on the Firestore emulator.
 *
 * Run inside `firebase emulators:exec --only firestore --project little-heroes-quest-8842`.
 */
import './_require_firestore_emulator.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, setDoc } from 'firebase/firestore';
import { makeAac } from './_make_aac.mjs';

const ledgerRequire = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp, getApps } = ledgerRequire('firebase-admin/app');
const { getFirestore } = ledgerRequire('firebase-admin/firestore');
const { dispatchLedgerAction } = ledgerRequire('./lib/handler.js');
const { deliverAlerts, sweepAlerts } = ledgerRequire('./lib/push.js');

const PROJECT_ID = 'little-heroes-quest-8842';
const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
const CODE = 'VOICE001';
const PARENT = { uid: 'vm_parent', email: 'parent@example.com', emailVerified: true, signInProvider: 'google.com' };
const KID_A = { uid: 'vm_tablet_a', email: null, emailVerified: false, signInProvider: 'anonymous' };
const OUTSIDER = { uid: 'vm_outsider', email: null, emailVerified: false, signInProvider: 'anonymous' };
const DAY = 24 * 60 * 60 * 1000;
const NOON = Date.parse('2026-12-25T17:00:00.000Z'); // 12 PM in New York
const NIGHT = Date.parse('2026-12-26T03:00:00.000Z'); // 10 PM
const MORNING = Date.parse('2026-12-26T12:00:00.000Z'); // 7 AM

const db = getFirestore(getApps()[0] || initializeApp({ projectId: PROJECT_ID }));
const hRef = db.collection('households').doc(CODE);
const call = (auth, action, args = {}, nowMs = NOON) => dispatchLedgerAction(db, auth, { action, code: CODE, args }, { nowMs });
const rejects = (promise, code) => assert.rejects(promise, (err) => err.code === code || assert.fail(`${err.code}: ${err.message}`));
const get = async (path) => (await hRef.collection(path.split('/')[0]).doc(path.split('/')[1]).get()).data();
const audio = makeAac(5).toString('base64');

let outbox = [];
const send = async ({ fids, data }) => {
  fids.forEach((fid) => outbox.push(`${fid}:${data.kind}:${data.count}:${data.text}:${data.heroId}`));
  return { successCount: fids.length, failureCount: 0, responses: fids.map(() => ({ success: true })) };
};
const deliver = async (nowMs = NOON) => {
  outbox = [];
  await deliverAlerts(db, CODE, nowMs, send);
  return outbox.sort();
};

const env = await initializeTestEnvironment({
  projectId: PROJECT_ID,
  firestore: { host, port: Number(port), rules: readFileSync('firestore.rules', 'utf8') }
});

try {
  await db.recursiveDelete(hRef);
  await call(PARENT, 'createHousehold', { timeZone: 'America/New_York', firstHero: { id: 'kid_a', name: 'Kid A' } });
  await call(PARENT, 'openWallet', { heroId: 'kid_b', profile: { name: 'Kid B' } });
  const { inviteToken } = await call(PARENT, 'createInviteToken');
  await call(KID_A, 'joinHousehold', { deviceId: 'tablet', inviteToken });
  await call(PARENT, 'registerPush', { role: 'parent', installationId: 'fid_parent_phone' });
  await call(KID_A, 'registerPush', { role: 'kid', heroId: 'kid_a', installationId: 'fid_tablet_a' });

  // --- A parent's voice message: one recording, one message for each kid ---
  const sent = await call(PARENT, 'sendKidMessage', { clientUuid: 'v1', audio });
  assert.deepEqual(sent.messageIds.sort(), ['v1_kid_a', 'v1_kid_b']);
  assert.equal((await call(PARENT, 'sendKidMessage', { clientUuid: 'v1', audio })).alreadyDone, true);
  const toA = await get('kid_messages/v1_kid_a');
  assert.deepEqual([toA.text, toA.voice], ['Voice message', { clipId: 'v1', seconds: 5 }], 'older apps show and read these words');
  const clip = await get('voice_clips/v1');
  assert.deepEqual(clip.heroIds, ['kid_a', 'kid_b']);
  assert.equal(clip.expireAt.toMillis(), NOON + 30 * DAY, 'the recording goes after 30 days, with its message');
  assert.equal(toA.expireAt.toMillis(), clip.expireAt.toMillis());
  assert.deepEqual(await deliver(), ['fid_tablet_a:message:1:Voice message:kid_a']);
  await rejects(call(KID_A, 'sendKidMessage', { clientUuid: 'v2', audio }), 'permission-denied');
  await rejects(call(PARENT, 'sendKidMessage', { clientUuid: 'v2', audio: makeAac(40, { frameBytes: 20 }).toString('base64') }), 'invalid-argument');
  await rejects(call(PARENT, 'sendKidMessage', { clientUuid: 'v2', audio: 'bm90IGFhYw==' }), 'invalid-argument');

  // --- Who can hear it ---
  const hear = (auth, args, nowMs) => call(auth, 'getVoiceMessage', args, nowMs);
  assert.deepEqual(await hear(KID_A, { messageId: 'v1_kid_a', heroId: 'kid_a' }), { audio, seconds: 5 });
  await rejects(hear(KID_A, { messageId: 'v1_kid_b', heroId: 'kid_a' }), 'not-found');
  await rejects(hear(KID_A, { messageId: 'v1_kid_a' }), 'permission-denied');
  await rejects(hear(OUTSIDER, { messageId: 'v1_kid_a', heroId: 'kid_a' }), 'permission-denied');
  await rejects(hear(KID_A, { messageId: 'v1_kid_a', heroId: 'kid_a' }, NOON + 31 * DAY), 'not-found');
  const later = NOON + 3 * 60 * 60 * 1000; // The session from noon has run out.
  assert.equal((await hear(PARENT, { messageId: 'v1_kid_a' }, later)).seconds, 5, "a parent's own account needs no PIN to listen");

  // --- A kid's voice answer, and a kid's own messages ---
  const tell = (args, nowMs) => call(KID_A, 'sendParentMessage', { heroId: 'kid_a', ...args }, nowMs);
  await rejects(tell({ clientUuid: 'a0', audio, replyTo: 'v1_kid_b' }), 'not-found');
  await rejects(tell({ clientUuid: 'a0', text: 'hi', replyTo: 'v1_kid_a' }), 'invalid-argument');
  const answer = await tell({ clientUuid: 'a1', audio, replyTo: 'v1_kid_a' });
  assert.equal(answer.messageId, 'a1_from_kid_a');
  assert.equal((await tell({ clientUuid: 'a1', audio, replyTo: 'v1_kid_a' })).alreadyDone, true, 'sending again after a lost reply');
  assert.equal((await get('kid_messages/v1_kid_a')).reply, 'voice');
  await rejects(tell({ clientUuid: 'a2', audio, replyTo: 'v1_kid_a' }), 'failed-precondition');
  await rejects(call(KID_A, 'replyToMessage', { messageId: 'v1_kid_a', heroId: 'kid_a', reply: 'heart' }), 'failed-precondition');
  const saved = await get('kid_messages/a1_from_kid_a');
  assert.equal(saved.heroId, undefined, "older apps don't take it for a parent's message");
  assert.deepEqual([saved.fromHeroId, saved.replyTo, saved.replyToText, saved.seenBy], ['kid_a', 'v1_kid_a', 'Voice message', []]);
  assert.deepEqual(await deliver(), ['fid_parent_phone:kid_message:1::kid_a'], 'one alert, for the recording');
  await tell({ clientUuid: 'w1', text: '  Can we go to the park?  ' });
  assert.deepEqual(await deliver(), ['fid_parent_phone:kid_message:1:Can we go to the park?:kid_a']);
  await rejects(tell({ clientUuid: 'w2', text: 'x'.repeat(201) }), 'invalid-argument');
  await rejects(tell({ clientUuid: 'w2', text: ' ' }), 'invalid-argument');
  await rejects(tell({ clientUuid: 'w2', text: 'hi', heroId: 'nobody' }), 'not-found');
  await rejects(call(OUTSIDER, 'sendParentMessage', { clientUuid: 'w2', text: 'hi', heroId: 'kid_a' }), 'permission-denied');

  // --- 20 voice messages a day for each kid; writing still works ---
  for (let i = 2; i <= 20; i += 1) await tell({ clientUuid: `many_${i}`, audio });
  await rejects(tell({ clientUuid: 'many_21', audio }), 'resource-exhausted');
  assert.equal((await tell({ clientUuid: 'many_20', audio })).alreadyDone, true);
  await tell({ clientUuid: 'w3', text: 'Still here' });
  await call(KID_A, 'sendParentMessage', { heroId: 'kid_b', clientUuid: 'b1', audio });
  await tell({ clientUuid: 'tomorrow', audio }, NOON + DAY);
  await deliver(NOON + DAY);

  // --- Bedtime holds the alert, not the message ---
  await tell({ clientUuid: 'night', audio }, NIGHT);
  assert.ok(await get('kid_messages/night_from_kid_a'));
  assert.deepEqual(await deliver(NIGHT), []);
  outbox = [];
  await sweepAlerts(db, MORNING, send);
  assert.deepEqual(outbox, ['fid_parent_phone:kid_message:1::kid_a']);

  // --- The unread mark ---
  const seen = (auth, messageIds, nowMs = later) => call(auth, 'markMessagesSeen', { messageIds }, nowMs);
  assert.deepEqual(await seen(PARENT, ['a1_from_kid_a', 'v1_kid_a', 'gone']), { seen: 2 });
  await seen(PARENT, ['a1_from_kid_a']);
  assert.deepEqual((await get('kid_messages/a1_from_kid_a')).seenBy, [PARENT.uid]);
  assert.equal(await get('kid_messages/gone'), undefined);
  await rejects(seen(KID_A, ['a1_from_kid_a']), 'permission-denied');
  await rejects(seen(PARENT, []), 'invalid-argument');
  await rejects(seen(PARENT, ['a/b']), 'invalid-argument');

  // --- Deleting takes the recording with it ---
  const remove = (auth, messageIds, nowMs) => call(auth, 'deleteMessages', { messageIds }, nowMs);
  await rejects(remove(KID_A, ['a1_from_kid_a']), 'permission-denied');
  await rejects(remove(PARENT, ['a1_from_kid_a'], later), 'permission-denied');
  await tell({ clientUuid: 'oops', audio }, NOON + 2 * DAY);
  await remove(PARENT, ['a1_from_kid_a', 'v1_kid_a', 'oops_from_kid_a']);
  assert.equal(await get('kid_messages/a1_from_kid_a'), undefined);
  assert.equal(await get('voice_clips/a1_from_kid_a'), undefined);
  assert.deepEqual((await get('voice_clips/v1')).heroIds, ['kid_b'], 'the other kid can still hear theirs');
  assert.deepEqual(await deliver(NOON + 2 * DAY), [], 'nobody is alerted about a message that is gone');
  await remove(PARENT, ['v1_kid_b']);
  assert.equal(await get('voice_clips/v1'), undefined);

  // --- No device reads a recording or a count directly ---
  const as = (auth) => env.authenticatedContext(auth.uid).firestore();
  const path = `households/${CODE}`;
  await assertSucceeds(getDocs(collection(as(KID_A), `${path}/kid_messages`)));
  for (const auth of [PARENT, KID_A, OUTSIDER]) {
    await assertFails(getDoc(doc(as(auth), `${path}/voice_clips/night_from_kid_a`)));
    await assertFails(getDocs(collection(as(auth), `${path}/voice_clips`)));
    await assertFails(getDoc(doc(as(auth), `${path}/voice_counts/kid_a`)));
    await assertFails(setDoc(doc(as(auth), `${path}/voice_counts/kid_a`), { count: 0 }));
    await assertFails(setDoc(doc(as(auth), `${path}/kid_messages/fake_from_kid_b`), { fromHeroId: 'kid_b', text: 'hi' }));
  }
  console.log('PASS verify_voice_messages_emulator');
} finally {
  await env.cleanup();
}

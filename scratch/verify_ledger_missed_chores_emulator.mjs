/**
 * scratch/verify_ledger_missed_chores_emulator.mjs
 *
 * Chores done offline that the server refused (#1059): a tablet reports them, a parent counts
 * or removes them. Run inside `firebase emulators:exec --only firestore`.
 */
import './_require_firestore_emulator.mjs'; // must stay first: refuses to run outside the emulator
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const requireFromLedger = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp, getApps } = requireFromLedger('firebase-admin/app');
const { getFirestore, Timestamp } = requireFromLedger('firebase-admin/firestore');
const { dispatchLedgerAction } = requireFromLedger('./lib/handler.js');

const CODE = 'MISSEDTEST1';
const NOW = Date.parse('2026-12-06T17:00:00Z'); // noon in New York
const DAY = 24 * 60 * 60 * 1000;
const TABLET = { uid: 'anon_tablet', email: null, emailVerified: false, signInProvider: 'anonymous' };
const PARENT = { uid: 'u_parent', email: 'parent@example.com', emailVerified: true, signInProvider: 'google.com' };
const STRANGER = { uid: 'u_stranger', email: null, emailVerified: false, signInProvider: 'anonymous' };

const app = getApps().find((a) => a.name === 'missed-admin') || initializeApp({ projectId: 'little-heroes-quest-8842' }, 'missed-admin');
const db = getFirestore(app);
const hRef = db.collection('households').doc(CODE);

const run = (auth, action, args, nowMs = NOW) => dispatchLedgerAction(db, auth, { action, code: CODE, args }, { nowMs });
const refused = (promise, code) => assert.rejects(promise, (err) => err.code === code);
const doc = async (path) => (await hRef.collection(path.split('/')[0]).doc(path.split('/')[1]).get()).data();
const coins = async () => (await doc('wallets/hero_a')).balances.HABIT_TOKENS;

const call = (activityId, more = {}) => ({
  heroId: 'hero_a', activityType: 'habit', activityId, taskId: activityId, title: activityId,
  occurredAt: new Date(NOW - 4 * DAY).toISOString(), ...more
});

async function seed() {
  await db.recursiveDelete(hRef);
  await hRef.set({ ledgerMode: 'authoritative', syncCode: CODE, parentUids: [PARENT.uid] });
  await hRef.collection('members').doc(TABLET.uid).set({ role: 'device' });
  await hRef.collection('members').doc(PARENT.uid).set({ role: 'parent' });
  await hRef.collection('wallets').doc('hero_a').set({
    heroId: 'hero_a', version: 0, archived: false, balances: { GOLD_POINTS: 0, HABIT_TOKENS: 0, HERO_XP: 0 },
    held: { GOLD_POINTS: 0 }, heroLevel: 1, pets: {}, activityCounts: {}, needsRedo: {}
  });
  const rule = { tokens: 20, xp: 5, sparks: 0, petXp: 0, points: 0, dailyCap: 20, approvalGated: false, active: true };
  await hRef.collection('reward_rules').doc('habit:feed_fish').set(rule);
  await hRef.collection('reward_rules').doc('habit:make_bed').set({ ...rule, points: 5, approvalGated: true });
}

async function openParentSession(nowMs = NOW) {
  await hRef.collection('parent_sessions').doc(PARENT.uid).set({ expiresAt: Timestamp.fromMillis(nowMs + 60_000) });
}

async function tests() {
  await seed();
  const late = call('feed_fish');

  await refused(run(TABLET, 'recordActivity', { ...late, cycleId: 'x' }), 'invalid-argument');
  await refused(run(STRANGER, 'reportMissedChore', { key: 'key-late-0001', call: late }), 'permission-denied');
  await refused(run(TABLET, 'reportMissedChore', { key: 'key-late-0001', call: { ...late, heroId: 'hero_x' } }), 'not-found');
  await hRef.collection('task_logs').doc('compl_key-late-0001').set({ status: 'pending', coinsAwarded: 0 });
  const reported = { key: 'key-late-0001', call: { ...late, requestedTokens: 999, extra: 'x'.repeat(10_000) } };
  await run(TABLET, 'reportMissedChore', reported);
  await run(TABLET, 'reportMissedChore', reported);
  const card = await doc('missed_chores/key-late-0001');
  assert.equal(card.reason, 'late');
  assert.equal(card.coins, 20);
  assert.equal(card.status, 'open');
  assert.equal(card.call.extra, undefined);
  assert.equal(card.call.requestedTokens, undefined);
  assert.equal((await hRef.collection('missed_chores').get()).size, 1);
  assert.equal((await hRef.collection('push_queue').get()).docs.filter((d) => d.data().kind === 'missed').length, 1);
  assert.equal(await coins(), 0, 'reporting pays nothing');
  console.log('  ✅ a report is stored once, cut to its fields, and pays nothing');

  // Nothing a tablet sends lets a normal call past the limits, and it may not count or remove.
  await refused(run(TABLET, 'recordActivity', { ...late, cycleId: 'x', parentCount: { key: 'key-late-0001' }, ignoreDailyCap: true }), 'invalid-argument');
  await refused(run(TABLET, 'countMissedChore', { key: 'key-late-0001' }), 'permission-denied');
  await refused(run(TABLET, 'removeMissedChore', { key: 'key-late-0001' }), 'permission-denied');
  await refused(run(PARENT, 'countMissedChore', { key: 'key-late-0001' }), 'permission-denied');
  console.log('  ✅ counting needs a parent session and removing needs a parent');

  await openParentSession();
  await Promise.all([run(PARENT, 'countMissedChore', { key: 'key-late-0001' }), run(PARENT, 'countMissedChore', { key: 'key-late-0001' })]);
  await run(PARENT, 'countMissedChore', { key: 'key-late-0001' });
  assert.equal(await coins(), 20, 'paid once');
  assert.equal((await doc('missed_chores/key-late-0001')).status, 'counted');
  assert.equal((await doc('task_logs/compl_key-late-0001')).coinsAwarded, 20);
  assert.equal((await hRef.collection('ledger_transactions').get()).size, 1);
  console.log('  ✅ two parents counting a 4 day old chore pay it once');

  // A chore that needs approval is approved by counting it, without asking the parent again.
  await hRef.collection('task_logs').doc('compl_key-bed-00001').set({ status: 'pending' });
  await run(TABLET, 'reportMissedChore', { key: 'key-bed-00001', call: call('make_bed') });
  await run(PARENT, 'countMissedChore', { key: 'key-bed-00001' });
  const wallet = await doc('wallets/hero_a');
  assert.equal(wallet.balances.GOLD_POINTS, 5);
  assert.equal((await doc('task_logs/compl_key-bed-00001')).status, 'approved');
  assert.equal((await hRef.collection('approval_requests').where('status', '==', 'pending').get()).size, 0);
  assert.equal((await hRef.collection('push_queue').get()).docs.filter((d) => d.data().kind === 'request').length, 0);
  console.log('  ✅ counting approves a chore that needs approval');

  // Past the day's limit, only through Count it.
  const today = '2026-12-06';
  await hRef.collection('wallets').doc('hero_a').update({ 'activityCounts.habit': { day: today, count: 20 } });
  await hRef.collection('reward_rules').doc('habit:sweep_porch').set({ tokens: 3, xp: 1, dailyCap: 20, active: true });
  const water = call('sweep_porch', { occurredAt: new Date(NOW - 1000).toISOString() });
  await refused(run(TABLET, 'recordActivity', water), 'failed-precondition');
  await run(TABLET, 'reportMissedChore', { key: 'key-cap-00001', call: water });
  assert.equal((await doc('missed_chores/key-cap-00001')).reason, 'day_limit');
  const before = await coins();
  await run(PARENT, 'countMissedChore', { key: 'key-cap-00001' });
  assert.equal(await coins(), before + 3);
  console.log('  ✅ counting goes past the day\'s limit');

  // Already paid that day: counting answers the card and pays nothing.
  await run(TABLET, 'reportMissedChore', { key: 'key-again-001', call: water });
  await run(PARENT, 'countMissedChore', { key: 'key-again-001' });
  assert.equal(await coins(), before + 3);
  assert.equal((await doc('missed_chores/key-again-001')).status, 'counted');
  assert.equal((await doc('missed_chores/key-again-001')).alsoThatDay, true, 'the card can say so');
  assert.equal((await doc('missed_chores/key-cap-00001')).alsoThatDay, false);
  console.log('  ✅ a chore already paid that day is not paid again');

  // Removing, on a parent's own account without a session.
  await hRef.collection('parent_sessions').doc(PARENT.uid).delete();
  await hRef.collection('task_logs').doc('compl_key-gone-0001').set({ status: 'pending' });
  await run(TABLET, 'reportMissedChore', { key: 'key-gone-0001', call: call('water_plant') });
  assert.equal((await doc('missed_chores/key-gone-0001')).reason, 'gone');
  await run(PARENT, 'removeMissedChore', { key: 'key-gone-0001' });
  assert.equal((await doc('missed_chores/key-gone-0001')).status, 'removed');
  assert.equal((await doc('task_logs/compl_key-gone-0001')).status, 'rejected');
  await openParentSession();
  await refused(run(PARENT, 'countMissedChore', { key: 'key-gone-0001' }), 'failed-precondition');
  console.log('  ✅ a removed chore stays removed');

  // A limit on open cards, and old ones make room.
  for (let i = 0; i < 20; i++) await run(TABLET, 'reportMissedChore', { key: `key-many-${1000 + i}`, call: late });
  await refused(run(TABLET, 'reportMissedChore', { key: 'key-many-9999', call: late }), 'resource-exhausted');
  const later = NOW + 31 * DAY;
  await openParentSession(later);
  await refused(run(PARENT, 'countMissedChore', { key: 'key-many-1000' }, later), 'not-found');
  await run(TABLET, 'reportMissedChore', { key: 'key-many-9999', call: late }, later);
  assert.equal((await hRef.collection('missed_chores').where('status', '==', 'open').get()).size, 1);
  console.log('  ✅ at most 20 open cards a kid, gone after 30 days');
}

console.log('🧪 Running refused offline chores suite...');
await tests();
console.log('✅ Refused offline chores suite passed');
process.exit(0);

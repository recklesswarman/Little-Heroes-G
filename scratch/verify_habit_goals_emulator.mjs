/**
 * Goals for days in a row, against the real ledger handler on the Firestore emulator.
 *
 * Run inside `firebase emulators:exec --only firestore --project little-heroes-quest-8842`.
 */
import './_require_firestore_emulator.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { daysInARow } from '../shared/ledger/habitGoals.js';

const ledgerRequire = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp, getApps } = ledgerRequire('firebase-admin/app');
const { getFirestore } = ledgerRequire('firebase-admin/firestore');
const { dispatchLedgerAction } = ledgerRequire('./lib/handler.js');

const PARENT = { uid: 'hg_parent', email: 'parent@example.com', emailVerified: true, signInProvider: 'google.com' };
const TABLET = { uid: 'hg_tablet', email: null, emailVerified: false, signInProvider: 'anonymous' };
const STRANGER = { uid: 'hg_other', email: 'other@example.com', emailVerified: true, signInProvider: 'google.com' };
/** 9 in the morning in New York on a day of December 2026. */
const on = (day, hour = 14, minute = 0) => Date.UTC(2026, 11, day, hour, minute);

const db = getFirestore(getApps()[0] || initializeApp({ projectId: 'little-heroes-quest-8842' }));
const rejects = (promise, code, words = /./) => assert.rejects(promise, (err) => (err.code === code && words.test(err.message)) || assert.fail(`${err.code}: ${err.message}`));

/** A family of two kids, a parent's phone and a kids' tablet. */
async function family(code, { household = {}, at = on(1) } = {}) {
  const hRef = db.collection('households').doc(code);
  await db.recursiveDelete(hRef);
  const call = (auth, action, args = {}, nowMs = at) => dispatchLedgerAction(db, auth, { action, code, args: { deviceId: 'x', ...args } }, { nowMs });
  await call(PARENT, 'createHousehold', { timeZone: 'America/New_York', firstHero: { id: 'a', name: 'Kid A' } });
  await call(PARENT, 'openWallet', { heroId: 'b', profile: { name: 'Kid B' } });
  const { inviteToken } = await call(PARENT, 'createInviteToken');
  await call(TABLET, 'joinHousehold', { inviteToken });
  if (Object.keys(household).length) await hRef.update(household);
  const rule = (activityType, activityId, points) => hRef.collection('reward_rules').doc(activityId ? `${activityType}:${activityId}` : activityType)
    .set({ activityType, tokens: 5, xp: 5, sparks: 0, petXp: 0, points, dailyCap: 0, maxBuffPercent: 50, approvalGated: points > 0, active: true });
  await Promise.all([rule('habit', 'drink_water', 0), rule('habit', 'morning_brush', 0), rule('task', 'make_bed', 10), rule('toothbrush_battle', '', 10), rule('learning_game', '', 0)]);
  const parent = async (action, args, nowMs) => {
    // Days pass between the calls, and the parent types the PIN again.
    await hRef.collection('parent_sessions').doc(PARENT.uid).update({ expiresAt: new Date(nowMs + 60_000) });
    return call(PARENT, action, args, nowMs);
  };
  const does = (type, id, nowMs, heroId = 'a', more = {}) => call(TABLET, 'recordActivity', { heroId, activityType: type, activityId: id, cycleId: `c${nowMs}`, ...more }, nowMs);
  return {
    hRef, call, parent, does,
    drinks: (nowMs, heroId, more) => does('habit', 'drink_water', nowMs, heroId, more),
    set: (itemId, more = {}, nowMs = at) => parent('setHabitGoal', { itemId, kind: 'studio_item', title: `The ${itemId}`, habitId: 'drink_water', targetDays: 3, ...more }, nowMs),
    claim: (itemId, heroId = 'a', nowMs = on(20)) => call(TABLET, 'claimHabitGoal', { itemId, heroId }, nowMs),
    goal: async (itemId) => (await hRef.collection('ledger_config').doc('habit_goals').get()).data()?.goals?.[itemId],
    has: async (itemId, heroId = 'a') => (await hRef.collection('inventory').doc(`${heroId}__${itemId}`).get()).data()?.qty ?? 0
  };
}

// --- Only a parent sets and takes back a goal ---
{
  const f = await family('HGAUTH');
  const args = { itemId: 'hat', kind: 'studio_item', title: 'Hat', habitId: 'drink_water', targetDays: 3 };
  for (const who of [TABLET, STRANGER]) {
    await rejects(f.call(who, 'setHabitGoal', args), 'permission-denied');
    await rejects(f.call(who, 'removeHabitGoal', { itemId: 'hat' }), 'permission-denied');
  }
  await rejects(f.call(STRANGER, 'claimHabitGoal', { itemId: 'hat', heroId: 'a' }), 'permission-denied');
  await rejects(f.call(PARENT, 'setHabitGoal', args, on(9)), 'permission-denied');
  for (const wrong of [{ itemId: '' }, { itemId: 'a.b' }, { itemId: '__x' }, { kind: 'pet' }, { habitId: '../x' }, { title: ' ' }, { targetDays: 0 }, { targetDays: 8 }, { targetDays: 2.5 }, { servings: 0 }, { heroId: 7 }]) {
    await rejects(f.set('hat', { ...wrong }), 'invalid-argument');
  }
  await rejects(f.set('hat', { heroId: 'nobody' }), 'not-found');
  assert.equal(await f.goal('hat'), undefined);
}

// --- Days in a row, once a day, one gift for one kid ---
{
  const f = await family('HGROW');
  await f.set('hat', { heroId: 'a' });
  assert.equal((await f.set('hat', { targetDays: 1 })).alreadyDone, true, 'again for the same thing changes nothing');
  assert.equal((await f.goal('hat')).targetDays, 3);
  await rejects(f.call(TABLET, 'purchase', { heroId: 'a', kind: 'studio_item', itemId: 'hat', clientUuid: 'u' }), 'failed-precondition');
  await rejects(f.call(TABLET, 'grantItem', { heroId: 'a', kind: 'studio_item', itemId: 'hat', reason: 'habit_goal', isGoalReached: true }), 'failed-precondition', /invalid grantItem reason/);

  await f.drinks(on(1));
  await f.drinks(on(1, 20));
  await f.drinks(on(2));
  await f.drinks(on(2), 'b');
  let goal = await f.goal('hat');
  assert.deepEqual([goal.kids.a.days, goal.kids.b], [['2026-12-01', '2026-12-02'], undefined]);
  assert.equal(daysInARow(goal.kids.a, 3, '2026-12-03'), 2);
  await rejects(f.claim('hat'), 'failed-precondition');
  // The 3rd is missed. 11 at night in New York is the next day in UTC.
  await f.drinks(on(5, 4, 30));
  await f.drinks(on(6));
  goal = await f.goal('hat');
  assert.deepEqual(goal.kids.a.days, ['2026-12-01', '2026-12-02', '2026-12-04', '2026-12-06'], "the household's own days");
  assert.equal(goal.kids.a.reachedAt, undefined);
  // Done offline on the 5th and sent on the 6th.
  await f.drinks(on(6, 18), 'a', { occurredAt: new Date(on(5, 20)).toISOString() });
  assert.ok((await f.goal('hat')).kids.a.reachedAt, 'the late day closes the row');
  await f.drinks(on(8));
  assert.ok((await f.goal('hat')).kids.a.reachedAt, 'and a missed day after that takes nothing away');

  await rejects(f.claim('hat', 'b'), 'failed-precondition');
  await rejects(f.claim('scarf'), 'failed-precondition');
  await rejects(f.claim('hat', 'nobody'), 'failed-precondition');
  const claims = await Promise.all([f.claim('hat'), f.claim('hat'), f.claim('hat')]);
  assert.equal(claims.filter((c) => !c.alreadyDone).length, 1);
  assert.equal((await f.claim('hat')).alreadyDone, true, 'a resend after the goal has ended');
  assert.deepEqual([await f.has('hat'), await f.goal('hat')], [1, undefined]);
}

// --- Something a parent approves ---
{
  const f = await family('HGASK');
  await f.set('hat', { habitId: 'make_bed', heroId: 'a' });
  await f.set('cape', { habitId: 'brush_teeth' });
  const requestOf = (res) => res.txnDoc.refs.requestId;
  const makesBed = async (day, more) => requestOf(await f.does('task', 'wp_wake_up', on(day), 'a', { cycleId: `done_${day}`, ...more }));
  const answer = (action, requestId, day) => f.parent(action, { requestId }, on(day, 23));
  const bed = async () => (await f.goal('hat')).kids.a;

  const second = await makesBed(2);
  assert.deepEqual([(await bed()).days, (await bed()).waiting], [[], { [second]: '2026-12-02' }], 'it waits, under the name of the same chore');
  assert.equal(daysInARow(await bed(), 3, '2026-12-03'), 0);
  // The morning after, before breakfast: it still counts for the 2nd.
  await answer('approveTaskPoints', second, 3);
  assert.deepEqual([(await bed()).days, (await bed()).waiting], [['2026-12-02'], {}]);
  assert.equal((await answer('approveTaskPoints', second, 3)).alreadyDone, true);

  const third = await makesBed(3);
  await answer('rejectTask', third, 3);
  assert.deepEqual([(await bed()).days, (await bed()).waiting], [['2026-12-02'], {}], 'a rejected one does not count');
  const again = await makesBed(3, { cycleId: 'again' });
  await answer('approveTaskPoints', again, 5);
  await answer('approveTaskPoints', await makesBed(4, { cycleId: 'fourth' }), 6);
  assert.ok((await bed()).reachedAt, 'done again the same day, and approved days later');

  // Brushing battles: every day waits by itself, and the answers come in the wrong order.
  const brush = async (day, slot) => requestOf(await f.does('toothbrush_battle', 'sugar_bandit', on(day), 'a', { petId: '1', taskId: slot, cycleId: `b${day}${slot}` }));
  const brushes = [await brush(7, 'morning_brush'), await brush(8, 'bedtime_brush'), await brush(9, 'morning_brush')];
  const evening = await brush(9, 'bedtime_brush');
  for (const requestId of [brushes[2], evening, brushes[0]]) await answer('approveTaskPoints', requestId, 9);
  let kid = (await f.goal('cape')).kids.a;
  assert.deepEqual([kid.days, kid.reachedAt, daysInARow(kid, 3, '2026-12-09')], [['2026-12-07', '2026-12-09'], undefined, 2]);
  await answer('approveTaskPoints', brushes[1], 9);
  kid = (await f.goal('cape')).kids.a;
  assert.ok(kid.reachedAt);

  // For all kids: it stays for the other one, and ends with the last.
  await f.claim('cape');
  assert.ok((await f.goal('cape')).kids.a.claimedAt);
  assert.equal((await f.claim('cape')).alreadyDone, true);
  await rejects(f.claim('cape', 'b'), 'failed-precondition');
  for (const day of [10, 11, 12]) await f.does('habit', 'brush_teeth', on(day), 'b');
  await f.claim('cape', 'b');
  assert.deepEqual([await f.has('cape'), await f.has('cape', 'b'), await f.goal('cape')], [1, 1, undefined]);

  // Taken back before it is unwrapped.
  assert.ok((await f.goal('hat')).kids.a.reachedAt);
  await f.parent('removeHabitGoal', { itemId: 'hat' }, on(13));
  await rejects(f.claim('hat'), 'failed-precondition');
  await f.parent('removeHabitGoal', { itemId: 'hat' }, on(13));
  assert.equal(await f.has('hat'), 0);
}

// --- Two kids at the same moment, a snack, and done before the goal was set ---
{
  const f = await family('HGMORE');
  await f.set('snack', { targetDays: 1, servings: 4 }, on(2));
  await f.drinks(on(2, 18), 'a', { occurredAt: new Date(on(2, 13)).toISOString() });
  assert.deepEqual((await f.goal('snack')).kids, {}, 'done before there was a goal');
  await Promise.all([f.drinks(on(3), 'a'), f.drinks(on(3), 'b')]);
  const { a, b } = (await f.goal('snack')).kids;
  assert.ok(a.reachedAt && b.reachedAt);
  await f.claim('snack');
  assert.equal((await f.hRef.collection('inventory').doc('a__snack').get()).data().servingsRemaining, 4);
  // The other kid moved away, so nobody is left who could reach it.
  await f.parent('closeWallet', { heroId: 'b' }, on(4));
  await rejects(f.claim('snack', 'b'), 'failed-precondition');

  // The kid has it from a gift already.
  await f.set('bed', { kind: 'hq_furniture', targetDays: 1 }, on(4));
  await f.parent('grantItem', { heroId: 'a', kind: 'hq_furniture', itemId: 'bed', reason: 'parent_gift' }, on(4));
  await f.drinks(on(5));
  assert.equal((await f.claim('bed')).alreadyDone, true);
  assert.deepEqual([await f.has('bed'), await f.goal('bed')], [1, undefined]);
}

// --- The goals from before ---
{
  const old = (id, more) => ({ item: { id, name: id }, category: 'gear', targetChildProfile: 'all', habitId: 'drink_water', targetStreakDays: 3, createdAt: '2026-11-20T00:00:00.000Z', ...more });
  const pendingBounties = [
    old('hat', { progressByHero: { a: 2 }, lastProgressDate: { a: '2026-11-30' } }),
    old('boots', { completedHeroIds: ['a', 'gone'] }),
    old('shop_sword', { completedHeroIds: ['a'] }),
    old('forged', { completedHeroIds: ['a'] })
  ];
  const f = await family('HGOLD', { household: { stateSnapshot: { pendingBounties, parentCustomGear: ['hat', 'boots', 'shop_sword'].map((id) => ({ id })) } } });
  await f.hRef.collection('catalog').doc('digital_gear:shop_sword').set({ itemId: 'shop_sword', kind: 'digital_gear', costCoins: 90, active: true });
  assert.equal(await f.goal('hat'), undefined);
  await Promise.all([f.drinks(on(1)), f.drinks(on(1), 'b')]);
  assert.ok((await f.goal('hat')).kids.a.reachedAt, 'two days from before and today');
  assert.deepEqual((await f.goal('hat')).kids.b.days, ['2026-12-01'], 'and the other kid begins');
  assert.equal(await f.goal('forged'), undefined);
  await f.claim('hat');
  await f.claim('boots');
  assert.deepEqual([await f.has('hat'), await f.has('boots')], [1, 1]);
  await rejects(f.claim('boots', 'b'), 'failed-precondition');
  await rejects(f.claim('shop_sword'), 'failed-precondition', /for sale/);
  // Only once: what a device writes there later is not read.
  await f.hRef.update({ 'stateSnapshot.pendingBounties': [old('hat', { completedHeroIds: ['b'] }), old('late')], 'stateSnapshot.parentCustomGear': [{ id: 'hat' }, { id: 'late' }] });
  await f.drinks(on(2), 'b');
  assert.deepEqual([await f.goal('late'), (await f.goal('hat')).kids.b.reachedAt], [undefined, undefined]);
}

// --- A family can't have goals without end ---
{
  const f = await family('HGMANY');
  for (let i = 0; i < 30; i += 1) await f.set(`thing_${i}`);
  await rejects(f.set('one_more'), 'failed-precondition');
  // The refused call lets go of its locks a moment later. This write waits for that, so the next test isn't held up.
  await f.hRef.collection('ledger_config').doc('habit_goals').update({ checked: true });
}

console.log('Habit goals on the server: all checks passed');
process.exit(0);

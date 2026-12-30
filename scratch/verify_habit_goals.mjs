/** Goals for days in a row: the rules in shared/ledger/habitGoals.js, without a database. */
import assert from 'node:assert/strict';
import {
  countsForGoal, daysInARow, goalHabitId, isGoalFor, takeOverGoals, withAnswer, withDay
} from '../shared/ledger/habitGoals.js';
import { plan } from '../shared/ledger/core.js';

const AT = '2026-12-29T12:00:00.000Z';
const d = (n) => `2026-12-${String(n).padStart(2, '0')}`;
const done = (days, target = 5, kid = null) => days.reduce((k, n) => withDay(k, { day: d(n) }, target, AT), kid);

// --- In a row ---
let kid = done([26, 27, 28]);
assert.equal(daysInARow(kid, 5, d(28)), 3);
assert.equal(daysInARow(kid, 5, d(29)), 3, 'today not done yet is not a missed day');
assert.equal(daysInARow(kid, 5, d(30)), 0, 'a missed day is');
assert.equal(daysInARow(done([30], 5, kid), 5, d(30)), 1, 'and the count starts at 1 again');
assert.equal(daysInARow(null, 5, d(29)), 0);
assert.deepEqual(done([28, 28, 28]).days, [d(28)], 'a day counts once');
assert.equal(done([1, 2, 4, 5], 3).reachedAt, undefined, 'four days, but not three in a row');
assert.equal(done([5, 1, 4, 3], 3).reachedAt, AT, 'in any order');
assert.equal(daysInARow(done([5, 4, 3], 3), 3, d(20)), 3, 'a reached goal stays reached');
kid = withDay(withDay(null, { day: '2026-12-31' }, 3, AT), { day: '2027-01-01' }, 3, AT);
assert.equal(daysInARow(kid, 3, '2027-01-01'), 2, 'over the new year');
assert.equal(done([5], 1).reachedAt, AT, 'a goal of one day');

// --- Waiting for a parent ---
kid = withDay(done([26, 27], 3), { day: d(28), requestId: 'r1' }, 3, AT);
assert.equal(kid.reachedAt, undefined, 'a day that waits does not count');
assert.equal(daysInARow(kid, 3, d(29)), 2, 'and does not end the row');
assert.equal(withAnswer(kid, 'r1', true, 3, AT).reachedAt, AT);
const no = withAnswer(kid, 'r1', false, 3, AT);
assert.deepEqual([no.days, no.waiting, no.reachedAt], [[d(26), d(27)], {}, undefined]);
assert.equal(daysInARow(no, 3, d(29)), 0);
assert.equal(withAnswer(no, 'r1', true, 3, AT), null, 'a second answer changes nothing');
kid = done([26, 28], 2, withDay(null, { day: d(27), requestId: 'r2' }, 2, AT));
assert.equal(kid.reachedAt, undefined, 'a waiting day never closes a gap');
assert.equal(daysInARow(kid, 2, d(28)), 1, 'so the kid never sees all days done without a gift');
assert.equal(withAnswer(kid, 'r2', true, 2, AT).reachedAt, AT, 'approved late, on the day it was done');

// --- What counts ---
for (const [habit, type, id, expected] of [
  ['brush_teeth', 'toothbrush_battle', 'morning_brush', true], ['brush_teeth', 'toothbrush_battle', 'bedtime_brush', true],
  ['brush_teeth', 'habit', 'brush_teeth_pm', true], ['brush_teeth_pm', 'habit', 'brush_teeth_am', false], ['brush_teeth_pm', 'habit', 'bedtime_brush', true],
  ['make_bed', 'task', 'make_bed', true], ['make_bed', 'task', 'wp_wake_up', true], ['make_bed', 'toothbrush_battle', 'morning_brush', false],
  ['tidy_toys', 'task', 'clean_toys', true], ['clean_toys', 'task', 'clean_room', true], ['eat_healthy_snack', 'habit', 'healthy_snack', true],
  ['any', 'habit', 'whatever', true], ['any', 'toothbrush_battle', 'morning_brush', true], ['any', 'task', 'make_bed', false],
  ['any', 'learning_game', 'x', false], ['make_bed', 'exercise', 'make_bed', false]
]) assert.equal(countsForGoal(habit, type, id), expected, `${habit} / ${type} / ${id}`);
assert.equal(goalHabitId('tidy_toys'), 'clean_toys');
assert.deepEqual([isGoalFor({ heroId: null }, 'a'), isGoalFor({ heroId: 'a' }, 'a'), isGoalFor({ heroId: 'b' }, 'a'), isGoalFor(undefined, 'a')], [true, true, false, false]);

// --- Taking over the older goals ---
const item = (id) => ({ id, name: `The ${id}`, quantityPerPurchase: 4 });
const old = (id, more) => ({ item: item(id), category: 'gear', targetChildProfile: 'all', habitId: 'make_bed', targetStreakDays: 5, createdAt: '2026-12-01T00:00:00.000Z', ...more });
const family = (pendingBounties, made = pendingBounties.map((b) => b?.item)) => ({ stateSnapshot: { pendingBounties, parentCustomGear: made } });
const take = (list, made) => takeOverGoals(family(list, made), ['a', 'b'], d(29), AT);
let goal = take([old('hat', { progressByHero: { a: 3, gone: 4 }, lastProgressDate: { a: d(27) }, habitId: 'tidy_toys' })]).hat;
assert.deepEqual([goal.habitId, goal.heroId, goal.kind, goal.title, Object.keys(goal.kids)], ['clean_toys', null, 'studio_item', 'The hat', ['a']]);
assert.equal(daysInARow(goal.kids.a, 5, d(29)), 3, 'the days a kid had are kept');
assert.equal(daysInARow(goal.kids.a, 5, d(30)), 3, 'the day of the takeover is never a missed day');
assert.equal(daysInARow(goal.kids.a, 5, d(31)), 0, 'the new rule holds from the next day');
assert.equal(done([29, 30], 5, goal.kids.a).reachedAt, AT);
assert.equal(done([30], 5, goal.kids.a).reachedAt, undefined);
goal = take([old('hat', { progressByHero: { a: 3 }, lastProgressDate: { a: d(29) } })]).hat;
assert.equal(daysInARow(done([29], 5, goal.kids.a), 5, d(29)), 3, "today's day is not counted twice");
goal = take([old('hat', { progressByHero: { a: 99, b: 1 }, targetChildProfile: 'a' })]).hat;
assert.deepEqual([goal.kids.a.carried.count, goal.kids.a.reachedAt, goal.kids.b], [4, undefined, undefined], 'a made-up number still needs a real day');
goal = take([old('hat', { completedHeroIds: ['a', 'gone'], progressByHero: { b: 2 } })]).hat;
assert.deepEqual([goal.kids.a.reachedAt, Object.keys(goal.kids)], [AT, ['a', 'b']], 'a kid who had reached it gets the gift, one who left does not');
assert.deepEqual(take([old('sword')], []), {}, 'only what a parent made');
assert.deepEqual(take([null, {}, old('__x'), old('a/b'), old('hat', { targetChildProfile: 'gone' })]), {});
assert.deepEqual(takeOverGoals({}, ['a'], d(29), AT), {});
goal = take([old('snack', { category: 'food', targetStreakDays: 40 }), old('snack', { targetStreakDays: 1 })]).snack;
assert.deepEqual([goal.servings, goal.targetDays], [4, 7]);
assert.equal(take([old('bed', { category: 'furniture' })]).bed.kind, 'hq_furniture');

// --- A device can't use the reason itself ---
const wallet = { heroId: 'a', version: 1, balances: {}, heroLevel: 1 };
const grant = (more) => plan('grantItem', { wallet, itemId: 'hat', kind: 'studio_item', reason: 'habit_goal', now: AT, ...more });
assert.match(grant({}).error, /invalid grantItem reason/);
assert.match(grant({ isParentSession: true }).error, /invalid grantItem reason/);
assert.equal(grant({ isGoalReached: true }).txnDoc.metadata.reason, 'habit_goal');

console.log('Habit goals: all checks passed');

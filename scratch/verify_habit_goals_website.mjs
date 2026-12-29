// Goals for days in a row on the website: the parent's choice, the kid's card and "My goals", the gift box,
// and the count of families that aren't on the ledger. The server's part is in verify_habit_goals_emulator.mjs.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { goalSentence, renderHabitGoalCard, renderHabitGoalsDialog } from '../src/components/habitGoalsCard.js';
import { goalsForKid, pickableGoalHabits } from '../src/services/habitGoals.js';
import { ledgerClient } from '../src/services/ledgerClient.js';
import { walletService } from '../src/services/walletService.js';
import { store } from '../src/state/store.js';
import { renderDashboardView } from '../src/views/DashboardView.js';

const DAY_MS = 86_400_000;
const daysAgo = (n) => store.householdDayKey(Date.now() - n * DAY_MS);
const state = store.getState();
state.heroes = [{ id: 'a', name: 'Juniper', activePetId: 'rex' }, { id: 'b', name: 'Otis', activePetId: 'rex' }];
state.selectedHero = state.heroes[0];
state.household = { ...(state.household || {}), syncCode: 'GOAL01', onboardingStage: 'completed' };
ledgerClient.setActiveHouseholdCode('GOAL01');

const calls = [];
ledgerClient.setCallableForTest(async ({ action, args }) => { calls.push({ action, args }); return { data: {} }; });

const boots = { id: 'boots', name: 'Rocket <Jump> Boots', image: '', icon: 'redeem', socket: 'boots' };
state.parentCustomGear = [boots, { id: 'goggles', name: 'Space Walk Goggles', socket: 'masks' }];
const goal = (itemId, more) => ({ itemId, kind: 'studio_item', title: itemId, habitId: 'make_bed', targetDays: 5, heroId: null, createdAt: '2026-12-01T00:00:00Z', kids: {}, ...more });
const setGoals = (...goals) => walletService._injectSnapshotForTest({ habitGoals: { goals: Object.fromEntries(goals.map((one) => [one.itemId, one])) } });

// 1. The words.
const words = (more) => goalSentence({ prize: 'Rocket Jump Boots', count: 0, targetDays: 5, ...more });
assert.equal(words({ count: 3 }), 'Do it 2 more days in a row to get the Rocket Jump Boots.');
assert.equal(words({ count: 4 }), 'Do it 1 more day to get the Rocket Jump Boots.');
assert.equal(words({}), 'Do it 5 days in a row to get the Rocket Jump Boots.');
assert.equal(words({ isNewStart: true }), 'A new start! Do it 5 days in a row to get the Rocket Jump Boots.');
assert.equal(words({ prize: 'The Moon Ball', targetDays: 1 }), 'Do it 1 day to get The Moon Ball.');

// 2. The server's goals.
walletService.setLedgerMode('authoritative');
assert.equal(renderHabitGoalCard(store, 'a'), '', 'no goal, no card');
assert.ok(!renderDashboardView().includes('habit-goal-card'));
setGoals(
  goal('goggles', { habitId: 'brush_teeth', targetDays: 7, kids: { a: { days: [daysAgo(2), daysAgo(1)] } } }),
  goal('boots', { kids: { a: { days: [daysAgo(3), daysAgo(2), daysAgo(1)], waiting: { r: daysAgo(0) } }, b: { days: [daysAgo(5)] } } })
);
assert.deepEqual(goalsForKid(store, 'a').map(({ itemId, count }) => [itemId, count]), [['boots', 3], ['goggles', 2]], 'fewest days left first, and a waiting day is no bar');
const card = renderHabitGoalCard(store, 'a');
assert.ok(card.includes('aria-label="Goal: Make the bed, 3 of 5 days in a row"'));
assert.equal(card.split('rounded-full bg-primary"').length - 1, 3);
assert.ok(renderDashboardView().includes('id="habit-goal-card"'));
assert.equal(renderHabitGoalsDialog(store, 'a'), '', 'closed until the card is tapped');
const [forB] = goalsForKid(store, 'b');
assert.deepEqual([forB.count, forB.isNewStart], [0, true], 'a missed day starts again');
setGoals(goal('boots', { heroId: 'b' }));
assert.equal(renderHabitGoalCard(store, 'a'), '', 'another kid\'s goal is not shown');

// 3. Reached: the card is the gift, and opening it asks the server, once.
setGoals(goal('goggles', { targetDays: 1 }), goal('boots', { kids: { a: { days: [], reachedAt: 'x' } } }));
const [reached] = goalsForKid(store, 'a');
assert.equal(reached.itemId, 'boots');
assert.ok(renderHabitGoalCard(store, 'a').includes('You did it! Open your gift'));
const [box] = store.getGiftCratesForHero('a');
assert.equal(store.findGiftCrate(box.id), box);
assert.equal(store.getGiftCratesForHero('b').length, 0);
store.openGiftCrate(box.id, 'a');
store.openGiftCrate(box.id, 'a');
await new Promise((resolve) => setTimeout(resolve, 20));
assert.deepEqual(calls.filter(({ action }) => action === 'claimHabitGoal').map(({ args }) => [args.heroId, args.itemId]), [['a', 'boots']]);
assert.equal(store.getGiftCratesForHero('a').length, 0);
assert.ok(store.isGiftCrateOpenFor(store.findGiftCrate(box.id), 'a'), 'the opened box stays on screen');

// 4. The parent's choice goes to the server, and comes back with "take back".
calls.length = 0;
store.publishCustomAIGear({ id: 'cape', name: 'Star Cape', socket: 'capes', deliveryMethod: 'habit_bounty', targetChildProfile: 'a', bountyRequirement: { habitId: 'make_bed', targetStreakDays: 4 } });
await store.__lastLedgerOp;
const sent = calls.find(({ action }) => action === 'setHabitGoal').args;
assert.deepEqual([sent.itemId, sent.kind, sent.title, sent.habitId, sent.targetDays, sent.heroId], ['cape', 'studio_item', 'Star Cape', 'make_bed', 4, 'a']);
assert.ok(!(state.pendingBounties || []).some((b) => b.item?.id === 'cape'), 'the server counts, not this device');
setGoals(goal('cape'));
store.deleteCustomAIGear('cape');
await store.__lastLedgerOp;
assert.ok(calls.some(({ action, args }) => action === 'removeHabitGoal' && args.itemId === 'cape'));
const turnedOff = (itemId) => calls.filter(({ action, args }) => action === 'upsertCatalog' && args.itemId === itemId).map(({ args }) => [args.kind, args.active]);
assert.deepEqual(turnedOff('cape'), [['studio_item', false]], 'the entry that the goal made, and no second one');
store.publishCustomAIFurniture({ id: 'goal_bed', name: 'Goal Bed', slot: 'bed', deliveryMethod: 'habit_bounty', targetChildProfile: 'a', bountyRequirement: { habitId: 'make_bed', targetStreakDays: 2 } });
await store.__lastLedgerOp;
setGoals(goal('goal_bed'));
store.deleteCustomAIFurniture('goal_bed');
await store.__lastLedgerOp;
assert.ok(calls.some(({ action, args }) => action === 'removeHabitGoal' && args.itemId === 'goal_bed'));
assert.deepEqual(turnedOff('goal_bed'), [], 'furniture has no entry for a goal');

// 5. Only habits the family has, and none that rests on days without school.
state.habitIslands = [{ id: 'drink_water' }];
state.taskForest = [{ id: 'clean_toys' }, { id: 'make_bed', schoolDaysOnly: true }];
assert.deepEqual(pickableGoalHabits(state).map(({ id }) => id), ['brush_teeth', 'drink_water', 'clean_toys', 'any']);

// 6. A family that isn't on the ledger: the same rule, counted here.
walletService.setLedgerMode('legacy');
state.pendingGiftCrates = [];
state.pendingBounties = [];
store.publishCustomAIGear({ id: 'mask', name: 'Moon Mask', socket: 'masks', deliveryMethod: 'habit_bounty', targetChildProfile: 'a', bountyRequirement: { habitId: 'tidy_toys', targetStreakDays: 3 } });
const [old] = state.pendingBounties;
const does = (id = 'clean_toys', type = 'task') => store.checkAndAwardHabitBounties(id, state.heroes[0], type);
const local = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return new Intl.DateTimeFormat('en-CA').format(d); };
does('make_bed');
assert.equal(old.progressByHero, undefined, 'another chore does not count');
does();
does();
assert.equal(old.progressByHero.a, 1, 'once a day');
old.lastProgressDate.a = local(1);
does();
assert.equal(old.progressByHero.a, 2);
old.lastProgressDate.a = local(2);
does();
assert.equal(old.progressByHero.a, 1, 'a missed day starts again');
Object.assign(old, { progressByHero: { a: 2 }, lastProgressDate: { a: local(9) }, rowSince: {} });
does();
assert.equal(state.pendingBounties.length, 0, 'days from before the rule are kept once');
assert.ok(renderHabitGoalCard(store, 'a').includes('You did it!'));

console.log('🎉 Goals for days in a row on the website: all checks passed');
process.exit(0);

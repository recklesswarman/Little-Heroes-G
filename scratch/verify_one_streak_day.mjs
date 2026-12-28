/** Brushing twice on one day makes one streak day: once, next day, "Brush together" and a second device. */
import assert from 'node:assert/strict';
import './setup_mock_env.js';
import { store } from '../src/state/store.js';
import { completeBattleForPartner } from '../src/state/workflows/battleWorkflow.js';
import { mergeHeroProfile } from '../src/utils/heroProfileMerge.js';
import { walletService } from '../src/services/walletService.js';

walletService.setLedgerMode('legacy');

// The test's own clock, so that "tomorrow" is one.
const RealDate = Date;
let now = new RealDate(2027, 0, 10, 8, 0).getTime();
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return now; }
};
const at = (day, hour) => {
  now = new RealDate(2027, 0, day, hour, 0).getTime();
};

const kid = (id) => ({
  id, name: id, coins: 0, xp: 0, level: 1, streak: 4, brushStreakData: { count: 0, lastDate: null, morningDate: null, eveningDate: null },
  activePetId: '1', unlockedPetIds: ['1'], dentalBadges: [], dentalBattleHistory: []
});
store.state.heroes = [kid('a'), kid('b')];
store.state.selectedHero = store.state.heroes[0];
store.state.taskCompletionLogs = [];
store.state.pendingApprovals = [];
const hero = (id = 'a') => store.state.heroes.find((h) => h.id === id);

const brush = async (slot) => {
  store.state.activeWaypointChoreKey = slot;
  store.initColosseumBattle('sugar_bandit', 60);
  await store.completeToothbrushBattle('sugar_bandit', 60, 85, { quietCelebration: true });
};

await store.completeToothbrushBattle('sugar_bandit', 1, 85, { quietCelebration: true }); // loads the battle code
Object.assign(hero(), kid('a'));
store.state.taskCompletionLogs = [];
store.state.pendingApprovals = [];

at(10, 8);
await brush('brush_teeth_am');
assert.equal(hero().streak, 5);
at(10, 20);
await brush('brush_teeth_pm');
assert.equal(hero().streak, 5, 'the second brush of a day adds nothing');
assert.equal(hero().brushStreakData.count, 1);
assert.equal(hero().brushStreakData.eveningDate !== null, true, 'but it is recorded');
console.log('✅ twice in one day is one streak day');

at(11, 8);
await brush('brush_teeth_am');
assert.equal(hero().streak, 6);
at(14, 8);
await brush('brush_teeth_am');
assert.equal(hero().streak, 7, 'as before, missed days take nothing away');
console.log('✅ the next brushing day adds one');
assert.ok(store.state.pendingApprovals.some((r) => r.status === 'pending'), 'no parent has answered so far');
const paidBefore = hero().coins;
await brush('brush_teeth_am');
assert.equal(hero().coins, paidBefore, 'today\'s own unanswered brush still closes the morning');
const waiting = store.state.pendingApprovals.filter((r) => r.status === 'pending').length;
at(15, 8);
assert.equal(store.isTaskPendingApproval('brush_teeth_am', 'a'), false, 'yesterday\'s does not');
assert.equal(store.getTodayTaskStatusSnapshot('a').isPending('brush_teeth_am'), false);
assert.equal(store.isTaskPendingApproval('clean_toys', 'a'), false);
await brush('brush_teeth_am');
assert.equal(hero().streak, 8, 'so today counts');
assert.ok(hero().coins > paidBefore, 'and pays');
assert.equal(store.state.pendingApprovals.filter((r) => r.status === 'pending').length, waiting + 1, 'both wait for the parent');
assert.equal(store.isTaskPendingApproval('brush_teeth_am', 'a'), true);
console.log('✅ an unanswered brush from yesterday does not block today');

at(16, 8);
const partner = async () => completeBattleForPartner(store, 'b', 'morning_brush', 'sugar_bandit', 60, 85, { quietCelebration: true });
await brush('brush_teeth_am');
await partner();
assert.equal(hero('b').streak, 5);
at(16, 20);
store.switchHero('a', { quiet: true });
await brush('brush_teeth_pm');
await completeBattleForPartner(store, 'b', 'bedtime_brush', 'sugar_bandit', 60, 85, { quietCelebration: true });
assert.equal(hero('b').streak, 5);
console.log('✅ "Brush together" counts a day once for both kids');

// Two devices that start from the same profile.
const base = JSON.parse(JSON.stringify(hero()));
at(17, 8);
store.switchHero('a', { quiet: true });
await brush('brush_teeth_am');
const tablet = JSON.parse(JSON.stringify(hero()));
Object.assign(hero(), JSON.parse(JSON.stringify(base)));
store.state.taskCompletionLogs = [];
store.state.pendingApprovals = [];
at(17, 20);
await brush('brush_teeth_pm');
const { merged } = mergeHeroProfile(hero(), tablet);
assert.equal(merged.streak, base.streak + 1, 'one day, whichever device brushed');
console.log('✅ two devices on one day make one streak day');
process.exit(0);

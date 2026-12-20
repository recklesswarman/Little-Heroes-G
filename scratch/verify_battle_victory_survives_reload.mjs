import './setup_mock_env.js';
import { store } from '../src/state/store.js';

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { console.log(`  ✅ PASS: ${msg}`); passed++; }
  else { console.error(`  ❌ FAIL: ${msg}`); failed++; }
}

// Regression test for a toothbrush-battle audit finding: a page reload landing
// right after a victory should restore the victory modal / awarded-reward
// state from localStorage, never drop the kid back into a brand-new battle
// (which would both lose the celebration screen and open the door to the
// same duplicate-reward bug class fixed in PR #108).
console.log('\n--- Victory state survives a page reload ---');

store.initColosseumBattle('sugar_bandit', 120);
const reward = store.completeToothbrushBattle('sugar_bandit', 120, 85, {});
const colBefore = store.getBossColosseumState();
assert(colBefore.hasAwardedVictory === true, 'hasAwardedVictory set immediately after completeToothbrushBattle');
assert(colBefore.isVictoryModalOpen === true, 'isVictoryModalOpen set immediately after completeToothbrushBattle');
assert(Boolean(reward?.coins), 'A reward payload was returned');

// Local saves are coalesced onto a microtask (see _scheduleLocalSave in
// store.js) rather than written synchronously. A real page reload can only
// happen after that microtask has drained -- JS never yields to navigation
// mid-synchronous-call -- so flush it explicitly here to model that, rather
// than racing the microtask the way calling loadState() back-to-back would.
store.flushPendingLocalSave();

// Simulate a page reload: re-derive state the same way the Store constructor
// does (this.state = this.loadState()), reading back whatever saveState()
// persisted to localStorage during completeToothbrushBattle().
store.state = store.loadState();

const colAfter = store.getBossColosseumState();
assert(colAfter.hasAwardedVictory === true, `hasAwardedVictory survives a reload (got ${colAfter.hasAwardedVictory})`);
assert(colAfter.isVictoryModalOpen === true, `isVictoryModalOpen survives a reload (got ${colAfter.isVictoryModalOpen})`);
assert(
  colAfter.victoryReward && colAfter.victoryReward.coins === reward.coins,
  `victoryReward payload survives a reload (got ${colAfter.victoryReward?.coins}, expected ${reward.coins})`
);

// A stray re-entry into completeToothbrushBattle() after reload (e.g. an
// auto-launch guard failing to see hasAwardedVictory) must still not mint a
// second reward -- the existing duplicate-payout guard should hold.
const rewardAgain = store.completeToothbrushBattle('sugar_bandit', 120, 85, {});
assert(rewardAgain === colAfter.victoryReward, 'Duplicate-payout guard still holds after a reload');

console.log('\n=============================================');
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================');
process.exit(failed > 0 ? 1 : 0);

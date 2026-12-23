import './setup_mock_env.js';
import { store } from '../src/state/store.js';

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) {
    console.log(`  ✅ PASS: ${msg}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${msg}`);
    failed++;
  }
}

function freshHero() {
  return {
    id: 'hero_1',
    name: 'Test Hero',
    coins: 0,
    points: 0,
    xp: 0,
    stars: 0,
    streak: 5,
    activePetId: '1',
    bedtimeHistory: [],
    unlockedThemes: ['theme_dragon_emerald']
  };
}

function resetState() {
  store.state.heroes = [freshHero()];
  store.state.selectedHero = store.state.heroes[0];
  store.state.pendingApprovals = [];
  store.state.taskCompletionLogs = [];
  store.state.worldAdventureMap = undefined;
  store.state.pets = [{ id: '1', name: 'Rex' }];
  store.state.activeExpeditions = [];
  store.state.gameMasteryMap = {};
}

function findApproval(taskId) {
  return store.state.pendingApprovals.find(a => a.taskId === taskId);
}

function findLog(taskId) {
  return store.state.taskCompletionLogs.find(l => l.taskId === taskId);
}

// --- 1. discoverWorldSecret() ---
console.log('\n--- 1. discoverWorldSecret() queues points for approval instead of self-granting ---');
resetState();
const beforeShrinePoints = store.state.selectedHero.points;
const shrineResult = store.discoverWorldSecret('shrine_orchard');
assert(shrineResult.success, 'discoverWorldSecret() reports success');
assert(store.state.selectedHero.points === beforeShrinePoints, 'hero.points is NOT incremented synchronously by the call');
assert(store.state.selectedHero.coins === 35, 'hero.coins IS auto-issued immediately (shrine_orchard rewardCoins)');
const shrineApproval = findApproval('shrine_orchard');
assert(Boolean(shrineApproval), 'A pendingApprovals entry was created for the shrine discovery');
assert(shrineApproval && shrineApproval.type === 'task_point_approval', 'Approval entry has type "task_point_approval"');
assert(shrineApproval && shrineApproval.pendingPoints === 18, `Approval entry has the correct pendingPoints (18, got ${shrineApproval && shrineApproval.pendingPoints})`);
assert(shrineApproval && shrineApproval.status === 'pending', 'Approval entry has status "pending"');
const shrineLog = findLog('shrine_orchard');
assert(Boolean(shrineLog) && shrineLog.status === 'pending', 'Matching taskCompletionLogs entry has status "pending"');

if (shrineApproval) {
  store.approveParentRequest(shrineApproval.id);
  assert(store.state.selectedHero.points === beforeShrinePoints + 18, 'approveParentRequest() credits hero.points by the full pendingPoints amount');
  assert(store.state.pendingApprovals.length === 0, 'Approved request is removed from pendingApprovals');
}

// --- 2. unlockParentWorldChest() ---
console.log('\n--- 2. unlockParentWorldChest() queues points for approval instead of self-granting ---');
resetState();
const beforeChestPoints = store.state.selectedHero.points;
const chestResult = store.unlockParentWorldChest('chest_streak_starter');
assert(chestResult.success, 'unlockParentWorldChest() reports success');
assert(store.state.selectedHero.points === beforeChestPoints, 'hero.points is NOT incremented synchronously by the call');
assert(store.state.selectedHero.coins === 100, 'hero.coins IS auto-issued immediately (default chest rewardCoins)');
const chestApproval = findApproval('chest_streak_starter');
assert(Boolean(chestApproval), 'A pendingApprovals entry was created for the chest unlock');
assert(chestApproval && chestApproval.pendingPoints === 50, `Approval entry has the correct pendingPoints (50, got ${chestApproval && chestApproval.pendingPoints})`);
const chestLog = findLog('chest_streak_starter');
assert(Boolean(chestLog) && chestLog.status === 'pending', 'Matching taskCompletionLogs entry has status "pending"');

if (chestApproval) {
  store.approveParentRequest(chestApproval.id);
  assert(store.state.selectedHero.points === beforeChestPoints + 50, 'approveParentRequest() credits hero.points correctly');
}

// --- 3. interactWithCustomLandmark() ---
console.log('\n--- 3. interactWithCustomLandmark() queues points for approval instead of self-granting ---');
resetState();
const beforeLandmarkPoints = store.state.selectedHero.points;
const landmark = store.addCustomWorldLandmark({ name: 'Test Starlight Fort', rewardCoins: 40, rewardSparks: 15 });
const landmarkResult = store.interactWithCustomLandmark(landmark.id);
assert(landmarkResult.success && !landmarkResult.alreadyClaimed, 'interactWithCustomLandmark() reports a fresh claim');
assert(store.state.selectedHero.points === beforeLandmarkPoints, 'hero.points is NOT incremented synchronously by the call');
assert(store.state.selectedHero.coins === 40, 'hero.coins IS auto-issued immediately');
const landmarkApproval = findApproval(landmark.id);
assert(Boolean(landmarkApproval), 'A pendingApprovals entry was created for the landmark interaction');
assert(landmarkApproval && landmarkApproval.pendingPoints === 20, `Approval entry has the correct pendingPoints (20, got ${landmarkApproval && landmarkApproval.pendingPoints})`);
const landmarkLog = findLog(landmark.id);
assert(Boolean(landmarkLog) && landmarkLog.status === 'pending', 'Matching taskCompletionLogs entry has status "pending"');

if (landmarkApproval) {
  store.approveParentRequest(landmarkApproval.id);
  assert(store.state.selectedHero.points === beforeLandmarkPoints + 20, 'approveParentRequest() credits hero.points correctly');
}

// --- 4. completeAdventureGame() ---
console.log('\n--- 4. completeAdventureGame() queues points for approval instead of fabricating an "approved" log ---');
resetState();
const beforeGamePoints = store.state.selectedHero.points;
const gameResult = store.completeAdventureGame('phonics_forest', 3, 3);
assert(gameResult.stars === 3, 'completeAdventureGame() reports a 3-star win');
assert(store.state.selectedHero.points === beforeGamePoints, 'hero.points is NOT incremented synchronously by the call');
assert(store.state.selectedHero.coins === 40, 'hero.coins IS auto-issued immediately (25 base + 15 three-star bonus)');
const gameApproval = findApproval('phonics_forest');
assert(Boolean(gameApproval), 'A pendingApprovals entry was created for the Adventure Game');
assert(gameApproval && gameApproval.pendingPoints === 15, `Approval entry has the correct pendingPoints (15, got ${gameApproval && gameApproval.pendingPoints})`);
const gameLog = findLog('phonics_forest');
assert(Boolean(gameLog) && gameLog.status === 'pending', 'Matching taskCompletionLogs entry has status "pending" (was falsely "approved" before the fix)');

if (gameApproval) {
  store.approveParentRequest(gameApproval.id);
  assert(store.state.selectedHero.points === beforeGamePoints + 15, 'approveParentRequest() credits hero.points correctly (previously these points were never credited at all)');
}

// --- 5. claimExpeditionRewards() ---
console.log('\n--- 5. claimExpeditionRewards() queues points for approval instead of fabricating an "approved" log ---');
resetState();
store.state.activeExpeditions = [{
  id: 'exp_test_1',
  petId: '1',
  biomeId: 'whispering_meadows',
  biomeName: 'Whispering Meadows',
  durationMinutes: 30,
  startTime: Date.now() - 1000000,
  endTime: Date.now() - 1,
  snackPacked: false
}];
const beforeExpPoints = store.state.selectedHero.points;
const beforeExpCoins = store.state.selectedHero.coins;
const expResult = store.claimExpeditionRewards('exp_test_1');
assert(Boolean(expResult && expResult.rewards), 'claimExpeditionRewards() returns a rewards payload');
assert(store.state.selectedHero.points === beforeExpPoints, 'hero.points is NOT incremented synchronously by the call');
assert(store.state.selectedHero.coins > beforeExpCoins, 'hero.coins IS auto-issued immediately');
const expApproval = findApproval('expedition_whispering_meadows');
assert(Boolean(expApproval), 'A pendingApprovals entry was created for the expedition claim');
assert(expApproval && expApproval.pendingPoints === 10, `Approval entry has the correct pendingPoints (10, got ${expApproval && expApproval.pendingPoints})`);
const expLog = findLog('expedition_whispering_meadows');
assert(Boolean(expLog) && expLog.status === 'pending', 'Matching taskCompletionLogs entry has status "pending" (was falsely "approved" before the fix)');

if (expApproval) {
  store.approveParentRequest(expApproval.id);
  assert(store.state.selectedHero.points === beforeExpPoints + 10, 'approveParentRequest() credits hero.points correctly (previously these points were never credited at all)');
}

// --- 6. _recordTaskCompletionAndApproval invariants: 200-item cap, dirty-domain marking, append order, and exact field keys ---
console.log('\n--- 6. Completion log cap, dirty-domain marking, append order, and unchanged field keys across all 7 callers ---');

function sameKeys(obj, expectedKeys) {
  const actual = Object.keys(obj || {}).sort();
  const expected = [...expectedKeys].sort();
  return actual.length === expected.length && actual.every((k, i) => k === expected[i]);
}

const BASE_LOG_KEYS = [
  'id', 'taskId', 'taskTitle', 'zone', 'heroId', 'heroName',
  'completedAt', 'timestamp', 'dateString', 'timeString',
  'coinsAwarded', 'pointsAwarded', 'status', 'approvalRequestId',
  'approvedAt', 'rejectedAt'
];
const BASE_APPROVAL_KEYS = [
  'id', 'logId', 'kidId', 'kidName', 'type', 'taskId', 'title',
  'zone', 'pendingPoints', 'tokensAwarded', 'date', 'timestamp', 'status'
];
const EXTENDED_APPROVAL_KEYS = [
  ...BASE_APPROVAL_KEYS, 'taskTitle', 'xpAwarded', 'sparksAwarded'
];

// 6a. 200-item log cap + dirty-domain marking
resetState();
store.state.taskCompletionLogs = Array.from({ length: 200 }, (_, i) => ({ id: `seed_${i}`, taskId: `seed_task_${i}` }));
store.clearDirtyDomains();
assert(!store.getDirtyDomains().includes('task_logs'), 'task_logs domain starts clean before completion');
store.discoverWorldSecret('shrine_orchard');
assert(store.state.taskCompletionLogs.length === 200, `taskCompletionLogs stays capped at 200 items (got ${store.state.taskCompletionLogs.length})`);
assert(store.state.taskCompletionLogs[0].taskId === 'shrine_orchard', 'Newest completion log is unshifted to index 0');
assert(store.state.taskCompletionLogs[199].id === 'seed_198', 'Oldest completion log (seed_199) was evicted by the 200-item cap');
assert(store.getDirtyDomains().includes('task_logs'), 'markDomainDirty("task_logs") marks task_logs dirty');

// 6b. Append order (FIFO push) & repeat submissions not deduplicated
resetState();
store.completeAdventureGame('phonics_forest', 3, 3);
store.completeAdventureGame('phonics_forest', 2, 3);
store.completeMovementRoutine('morning_wake_up', 2, 4, 1);
store.completeMovementRoutine('morning_wake_up', 3, 5, 2);
assert(store.state.pendingApprovals.length === 4, `Repeat adventure & movement submissions are appended without deduplication (got ${store.state.pendingApprovals.length})`);
assert(
  store.state.pendingApprovals[0].taskId === 'phonics_forest' &&
  store.state.pendingApprovals[1].taskId === 'phonics_forest' &&
  store.state.pendingApprovals[2].taskId === 'morning_wake_up' &&
  store.state.pendingApprovals[3].taskId === 'morning_wake_up',
  'pendingApprovals preserves FIFO append order'
);

// 6c. Exact key sets across all 7 callers
resetState();
const customLandmark = store.addCustomWorldLandmark({ name: 'Key Check Fort', rewardCoins: 40, rewardSparks: 15 });

const callerChecks = [
  {
    name: 'discoverWorldSecret',
    run: () => store.discoverWorldSecret('shrine_orchard'),
    taskId: 'shrine_orchard',
    logKeys: BASE_LOG_KEYS,
    approvalKeys: BASE_APPROVAL_KEYS
  },
  {
    name: 'unlockParentWorldChest',
    run: () => store.unlockParentWorldChest('chest_streak_starter'),
    taskId: 'chest_streak_starter',
    logKeys: BASE_LOG_KEYS,
    approvalKeys: BASE_APPROVAL_KEYS
  },
  {
    name: 'interactWithCustomLandmark',
    run: () => store.interactWithCustomLandmark(customLandmark.id),
    taskId: customLandmark.id,
    logKeys: BASE_LOG_KEYS,
    approvalKeys: BASE_APPROVAL_KEYS
  },
  {
    name: 'completeAdventureGame',
    run: () => store.completeAdventureGame('phonics_forest', 3, 3),
    taskId: 'phonics_forest',
    logKeys: [...BASE_LOG_KEYS, 'subject', 'realm', 'starsEarned', 'score', 'maxScore', 'xpAwarded'],
    approvalKeys: EXTENDED_APPROVAL_KEYS
  },
  {
    name: 'completeMovementRoutine',
    run: () => store.completeMovementRoutine('morning_wake_up', 2, 4, 1),
    taskId: 'morning_wake_up',
    logKeys: [...BASE_LOG_KEYS, 'category', 'pediatricMarker', 'durationMinutes', 'posesCompleted', 'feverBursts', 'xpAwarded', 'sparksAwarded'],
    approvalKeys: EXTENDED_APPROVAL_KEYS
  },
  {
    name: 'completeWaypointChore',
    run: () => store.completeWaypointChore('wp_wake_up'),
    taskId: 'make_bed',
    logKeys: [...BASE_LOG_KEYS, 'xpAwarded', 'sparksAwarded'],
    approvalKeys: EXTENDED_APPROVAL_KEYS
  },
  {
    name: 'completePajamasTidyStep',
    run: () => store.completePajamasTidyStep(),
    taskId: 'pajamas_tidy',
    logKeys: [...BASE_LOG_KEYS, 'xpAwarded', 'sparksAwarded'],
    approvalKeys: EXTENDED_APPROVAL_KEYS
  }
];

for (const check of callerChecks) {
  store.clearDirtyDomains();
  check.run();
  const log = store.state.taskCompletionLogs[0];
  const approval = store.state.pendingApprovals[store.state.pendingApprovals.length - 1];
  assert(log && log.taskId === check.taskId && sameKeys(log, check.logKeys), `${check.name} produces exact ${check.logKeys.length}-key completionLog`);
  assert(approval && approval.taskId === check.taskId && sameKeys(approval, check.approvalKeys), `${check.name} produces exact ${check.approvalKeys.length}-key pendingApproval`);
  assert(store.getDirtyDomains().includes('task_logs'), `${check.name} marks task_logs domain dirty`);
}

assert(
  store.state.pendingApprovals.map(a => a.taskId).join(',') === callerChecks.map(c => c.taskId).join(','),
  'All 7 callers append to pendingApprovals in exact invocation order'
);

console.log(`\n=============================================`);
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================\n`);

process.exit(failed > 0 ? 1 : 0);

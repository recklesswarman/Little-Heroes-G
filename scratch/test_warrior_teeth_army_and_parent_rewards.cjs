/**
 * Verification Test Suite:
 * AI Toothbrush Battle Cinematic 3D Revamp, Warrior Teeth Army & Parent Rewards
 */
const assert = require('assert');

async function runTests() {
  console.log('🧪 Running AI Toothbrush Battle & Warrior Teeth Army Verification Tests...\n');

  // Load mocks
  await import('./setup_mock_env.js');

  const { store } = await import('../src/state/store.js');
  const {
    renderBattleView,
    startBattle,
    quitBattle,
    abandonBattleIfRunning,
    ROTATING_VILLAINS,
    setExplicitBossSelection,
    getActiveCombatWeapon,
    attachBattleListeners
  } = await import('../src/views/BattleView.js');
  const { renderParentPortalView, attachParentPortalListeners, setActiveAdminTab } = await import('../src/views/ParentPortalView.js');

  // --- Test 1: Dedicated toothbrush_adventure_battle in HABIT_ISLANDS & Parent Settings ---
  console.log('--- Test 1: Task System & Parent Settings Verification ---');
  const state = store.getState();
  const tbHabit = (state.habitIslands || []).find(h => h.id === 'toothbrush_adventure_battle');
  assert.ok(tbHabit, 'toothbrush_adventure_battle must be registered in habitIslands');
  assert.strictEqual(tbHabit.icon, 'dentistry', 'Task should have dentistry icon');
  assert.ok(state.parentSettings, 'parentSettings must exist');
  assert.strictEqual(typeof state.parentSettings.toothbrushBattlePoints, 'number', 'parentSettings.toothbrushBattlePoints must be a number');
  assert.strictEqual(typeof state.parentSettings.toothbrushBattleTokens, 'number', 'parentSettings.toothbrushBattleTokens must be a number');
  console.log(`  ✅ Dedicated task registered: ${tbHabit.title} (Points: ${tbHabit.points}, Tokens: ${tbHabit.coins})`);

  // --- Test 2: Parent Portal Task Editing & Syncing ---
  console.log('\n--- Test 2: Parent Portal Task List Input Rendering & Live Sync ---');
  state.parentSettings.toothbrushBattleTokens = 45;
  state.parentSettings.toothbrushBattlePoints = 25;
  setActiveAdminTab('tasks');
  const parentHtml = renderParentPortalView();
  assert.ok(parentHtml.includes('task-tokens-input'), 'Tokens input must be rendered');
  assert.ok(parentHtml.includes('task-points-input'), 'Points input must be rendered');
  assert.ok(parentHtml.includes('value="45"'), 'Tokens input must reflect parentSettings value (45)');
  assert.ok(parentHtml.includes('value="25"'), 'Points input must reflect parentSettings value (25)');
  console.log('  ✅ Parent Portal actively displays parent-configured habit tokens and points');

  // --- Test 3: Villain Rotation & Explicit Selection Lifecycle ---
  console.log('\n--- Test 3: Villain Rotation & Reset Lifecycle ---');
  setExplicitBossSelection(false);
  
  // Render battle view multiple times across fresh sessions without explicit selection
  const sampledVillains = new Set();
  for (let i = 0; i < 20; i++) {
    quitBattle(); // resets session
    renderBattleView();
    sampledVillains.add(store.getSelectedBossId());
  }
  assert.ok(sampledVillains.size >= 2, `Should rotate through multiple villains randomly (got ${sampledVillains.size})`);
  console.log(`  ✅ Random villain rotation sampled: ${[...sampledVillains].join(', ')}`);

  startBattle();
  const currentBossId = store.getSelectedBossId();
  assert.ok(ROTATING_VILLAINS.includes(currentBossId), 'Active boss must be one of the rotating villains');

  // --- Test 4: Equipped Weapon Synergy & Stat Multiplier ---
  console.log('\n--- Test 4: Equipped Weapon Synergy & Stat Multiplier ---');
  // Equip a weapon on the selected hero
  const hero = store.getSelectedHero();
  hero.equippedGear = ['laser_toothbrush'];
  const combatWeapon = getActiveCombatWeapon();
  assert.strictEqual(combatWeapon.hasWeapon, true, 'Hero has combat weapon equipped');
  assert.strictEqual(combatWeapon.multiplier, 1.3, 'Laser toothbrush gives 1.3x (+30%) multiplier');


  // --- Test 6: Final Modal (#colosseum-visit-hq-btn) does NOT double-award ---
  console.log('\n--- Test 6: Final Modal "#colosseum-visit-hq-btn" Reward Flow ---');
  // Configure parent points and tokens
  state.parentSettings.toothbrushBattleTokens = 40;
  state.parentSettings.toothbrushBattlePoints = 20;

  // The real reward flow (coins/XP/sparks auto-awarded, toothbrush_adventure_battle
  // marked completed, and parent-configured points submitted for approval) happens
  // the instant the timer hits zero, in concludeVictory() -> store.
  // completeToothbrushBattle() -- BEFORE the victory modal's button is ever
  // clickable. This is what actually makes the modal/button appear.
  store.initColosseumBattle('sugar_bandit', 120);
  store.completeToothbrushBattle('sugar_bandit', 120, 85);

  const refreshedHabit = state.habitIslands.find(h => h.id === 'toothbrush_adventure_battle');
  assert.strictEqual(refreshedHabit.completed, true, 'toothbrush_adventure_battle marked completed by completeToothbrushBattle');
  assert.strictEqual(store.getBossColosseumState().isVictoryModalOpen, true, 'completeToothbrushBattle opens the victory modal itself');

  const coinsAfterCompletion = hero.coins;
  const pendingApprovalsAfterCompletion = state.pendingApprovals.length;
  assert.ok(pendingApprovalsAfterCompletion > 0, 'completeToothbrushBattle already queued a pending points approval');

  const battleViewHtml = renderBattleView();
  assert.ok(battleViewHtml.includes('id="colosseum-visit-hq-btn"'), 'Modal must contain #colosseum-visit-hq-btn');
  assert.ok(battleViewHtml.includes('My trophy'), 'Button text must match');

  // Mock DOM click event on #colosseum-visit-hq-btn
  const domContainer = document.createElement('div');
  domContainer.setMockHtml(battleViewHtml);
  document.body.appendChild(domContainer);

  attachBattleListeners();

  const visitHqBtn = document.getElementById('colosseum-visit-hq-btn');
  assert.ok(visitHqBtn, 'Visit HQ button found in DOM');

  // Trigger click -- this must NOT grant a second reward. The reward already
  // happened above; clicking this button only closes the modal and navigates.
  visitHqBtn.click();

  assert.strictEqual(hero.coins, coinsAfterCompletion, 'Clicking My trophy must not award coins a second time');
  assert.strictEqual(state.pendingApprovals.length, pendingApprovalsAfterCompletion, 'Clicking My trophy must not submit a second pending approval');
  assert.strictEqual(store.getBossColosseumState().isVictoryModalOpen, false, 'Clicking the button closes the victory modal');

  // Clean up DOM
  document.body.removeChild(domContainer);
  console.log('  ✅ Reward granted exactly once by completeToothbrushBattle(); the modal button only closes/navigates, no double-award');

  abandonBattleIfRunning();

  console.log('\n===============================================================');
  console.log('🎉 ALL TOOTHBRUSH BATTLE & PARENT REWARD TESTS PASSED! 🎉');
  console.log('===============================================================\n');
  process.exit(0);
}

runTests().catch(err => {
  console.error('\n❌ Test Failed with Error:\n', err);
  process.exit(1);
});

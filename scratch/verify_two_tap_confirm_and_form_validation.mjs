// Verifies shared attachTwoTapConfirm helper, all 15 previously unprotected destructive/bulk
// parent controls across ParentPortalView, MealPlannerPanel, TabletInternetCard, and
// ParentStudioView, pending-approval warnings before deleting tasks/rewards, and inline
// empty-title validation on task and reward creation forms.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { attachTwoTapConfirm } from '../src/utils/twoTapConfirm.js';
import {
  attachTwoTapConfirm as portalReExportedAttachTwoTapConfirm,
  renderParentPortalView,
  attachParentPortalListeners,
  setActiveAdminTab
} from '../src/views/ParentPortalView.js';
import { renderMealPlannerTab, bindMealPlannerTab } from '../src/views/MealPlannerPanel.js';
import { localDayKey, weekStart } from '../src/services/schoolMenuService.js';
import {
  renderTabletInternetCard,
  bindTabletInternetCard,
  _resetTabletInternetCard
} from '../src/views/TabletInternetCard.js';
import {
  renderParentStudioContent,
  attachParentStudioListeners,
  setStudioCategoryForTest
} from '../src/views/ParentStudioView.js';
import { initLiveRegions, LIVE_REGION_POLITE_ID } from '../src/utils/liveAnnouncer.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
    failed += 1;
  }
}

if (typeof globalThis.CSS === 'undefined') {
  globalThis.CSS = { escape: (s) => String(s) };
}

async function withStub(obj, key, impl, fn) {
  const orig = obj[key];
  obj[key] = impl;
  try {
    return await fn();
  } finally {
    obj[key] = orig;
  }
}

function findCancelBtn(btn) {
  const parent = btn.parentNode || btn.parentElement;
  if (!parent || !Array.isArray(parent.children)) return null;
  return parent.children.find((c) => c.getAttribute?.('data-confirm-cancel') === '1') || null;
}

function flushPoliteLiveRegion() {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

console.log('🧪 Standardized Two-Tap Confirmation & Inline Form Validation');

// Ensure polite live region exists on body
initLiveRegions();

await test('attachTwoTapConfirm is exported from src/utils/twoTapConfirm.js and re-exported by ParentPortalView.js', () => {
  assert.equal(typeof attachTwoTapConfirm, 'function');
  assert.equal(portalReExportedAttachTwoTapConfirm, attachTwoTapConfirm);
});

await test('shared attachTwoTapConfirm supports dynamic labels, Cancel, Escape, focus restore, and stopPropagation', async () => {
  store.updateParentSettings({ timerMode: 'off' });
  const wrap = document.createElement('div');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.setAttribute('aria-label', 'Delete item');
  btn.innerHTML = '<span>Delete</span>';
  let focused = 0;
  btn.focus = () => { focused += 1; };
  wrap.appendChild(btn);
  document.body.appendChild(wrap);

  let runs = 0;
  let pending = 2;
  attachTwoTapConfirm(btn, () => { runs += 1; }, {
    armedHtml: () => `<span>Confirm delete (${pending} pending)</span>`,
    armedAriaLabel: () => `Confirm delete (${pending} pending)`,
    armedAnnouncement: () => `Delete armed (${pending} pending child requests will also be removed).`,
    stopPropagation: true
  });

  let propagated = true;
  btn.dispatchEvent({
    type: 'click',
    stopPropagation() { propagated = false; }
  });
  assert.equal(propagated, false, 'stopPropagation prevents bubbling');
  assert.equal(runs, 0, 'first tap does not run action');
  assert.equal(btn.dataset.confirmArmed, '1', 'first tap arms button');
  assert.ok(btn.innerHTML.includes('Confirm delete (2 pending)'), 'dynamic armedHtml rendered');
  assert.equal(btn.getAttribute('aria-label'), 'Confirm delete (2 pending)', 'dynamic armedAriaLabel applied');

  await flushPoliteLiveRegion();
  const politeEl = document.getElementById(LIVE_REGION_POLITE_ID);
  assert.ok(politeEl?.textContent.includes('2 pending child requests'), 'polite announcement mentions pending count');

  const cancelBtn = findCancelBtn(btn);
  assert.ok(cancelBtn, 'Cancel button mounted');
  assert.ok(cancelBtn.className.includes('min-h-[44px]'), 'Cancel button meets 44px touch target');

  // Cancel disarms, restores aria-label & focus
  cancelBtn.click();
  assert.equal(btn.dataset.confirmArmed, undefined);
  assert.equal(btn.getAttribute('aria-label'), 'Delete item', 'original aria-label restored');
  assert.equal(focused, 1, 'focus restored on Cancel');

  // Arm again and disarm via Escape
  pending = 1;
  btn.click();
  assert.ok(btn.innerHTML.includes('Confirm delete (1 pending)'));
  btn.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() {}, stopPropagation() {} });
  assert.equal(btn.dataset.confirmArmed, undefined);
  assert.equal(focused, 2, 'focus restored on Escape');

  // Arm and confirm on second tap
  btn.click();
  btn.click();
  assert.equal(runs, 1, 'second tap executes action');

  wrap.remove();
  store.updateParentSettings({ timerMode: 'standard' });
});

await test('ParentPortalView .admin-delete-task-btn arms with pending approval count and protects store.deleteTask', async () => {
  store.unlockParentSession();
  store.updateParentSettings({ timerMode: 'off' });
  const testTaskId = 'task_two_tap_test_1';
  const origTasks = [...(store.state.taskForest || [])];
  const origPending = [...(store.state.pendingApprovals || [])];

  store.state.taskForest = [
    { id: testTaskId, title: 'Fold Laundry', zone: 'Task Forest', timeWindow: 'Afternoon 4:00 PM', coins: 25, points: 10, icon: 'checkroom' }
  ];
  store.state.pendingApprovals = [
    { id: 'req_1', type: 'task', taskId: testTaskId, heroId: 'h1', title: 'Fold Laundry' },
    { id: 'req_2', type: 'task', taskId: testTaskId, heroId: 'h2', title: 'Fold Laundry' }
  ];

  let deletedCalls = [];
  await withStub(store, 'deleteTask', (id, zone) => { deletedCalls.push({ id, zone }); }, async () => {
    setActiveAdminTab('tasks');
    document.body.setMockHtml(renderParentPortalView());
    attachParentPortalListeners();

    const btn = document.querySelector(`.admin-delete-task-btn[data-delete-task-id="${testTaskId}"]`);
    assert.ok(btn, 'delete task button rendered');

    // First tap arms with pending count
    btn.click();
    assert.equal(deletedCalls.length, 0, 'first tap must not call store.deleteTask');
    assert.equal(btn.dataset.confirmArmed, '1');
    assert.ok(btn.innerHTML.includes('Confirm delete (2 pending)'), `expected pending count in armed label, got: ${btn.innerHTML}`);
    assert.ok(btn.classList.contains('min-h-[44px]'), 'armed pill has min-h-[44px]');
    const cancelBtn = findCancelBtn(btn);
    assert.ok(cancelBtn, 'Cancel button mounted next to armed task delete button');

    await flushPoliteLiveRegion();
    const politeEl = document.getElementById(LIVE_REGION_POLITE_ID);
    assert.ok(politeEl?.textContent.includes('2 pending child requests'), 'screen reader announcement includes pending count');

    // Cancel disarms cleanly
    cancelBtn.click();
    assert.equal(btn.dataset.confirmArmed, undefined);
    assert.equal(deletedCalls.length, 0);

    // Second tap after arming executes deleteTask
    btn.click();
    btn.click();
    assert.equal(deletedCalls.length, 1);
    assert.equal(deletedCalls[0].id, testTaskId);
  });

  store.state.taskForest = origTasks;
  store.state.pendingApprovals = origPending;
  store.updateParentSettings({ timerMode: 'standard' });
});

await test('ParentPortalView .admin-delete-reward-btn arms with pending approval count and protects store.deleteRealLifeReward', async () => {
  store.unlockParentSession();
  store.updateParentSettings({ timerMode: 'off' });
  const testRewardId = 'reward_two_tap_test_1';
  const origRewards = [...(store.state.realLifeRewards || [])];
  const origPending = [...(store.state.pendingApprovals || [])];

  store.state.realLifeRewards = [
    { id: testRewardId, title: 'Movie Night', costPoints: 50, category: 'Experience', desc: 'Pick a movie', icon: 'movie' }
  ];
  store.state.pendingApprovals = [
    { id: 'rreq_1', type: 'reward', rewardId: testRewardId, heroId: 'h1', title: 'Movie Night' }
  ];

  let deletedIds = [];
  await withStub(store, 'deleteRealLifeReward', (id) => { deletedIds.push(id); }, async () => {
    setActiveAdminTab('rewards');
    document.body.setMockHtml(renderParentPortalView());
    attachParentPortalListeners();

    const btn = document.querySelector(`.admin-delete-reward-btn[data-delete-reward-id="${testRewardId}"]`);
    assert.ok(btn, 'delete reward button rendered');

    btn.click();
    assert.equal(deletedIds.length, 0, 'first tap must not delete reward');
    assert.ok(btn.innerHTML.includes('Confirm delete (1 pending)'), `expected pending count in armed label, got: ${btn.innerHTML}`);
    assert.ok(findCancelBtn(btn), 'Cancel button mounted');

    await flushPoliteLiveRegion();
    const politeEl = document.getElementById(LIVE_REGION_POLITE_ID);
    assert.ok(politeEl?.textContent.includes('1 pending child request'), 'screen reader announcement includes singular pending count');

    btn.click();
    assert.deepEqual(deletedIds, [testRewardId]);
  });

  store.state.realLifeRewards = origRewards;
  store.state.pendingApprovals = origPending;
  store.updateParentSettings({ timerMode: 'standard' });
});

await test('ParentPortalView bulk actions (#admin-approve-all-btn, #admin-remove-test-data-btn, .kid-reset-adaptive-tiers-btn) require two taps', async () => {
  store.unlockParentSession();
  store.updateParentSettings({ timerMode: 'off' });
  const origPending = [...(store.state.pendingApprovals || [])];
  const origHeroes = [...(store.state.heroes || [])];

  // 1. #admin-approve-all-btn
  store.state.pendingApprovals = [
    { id: 'p1', type: 'task', taskId: 't1', heroId: origHeroes[0]?.id || 'h1', title: 'Brush Teeth' }
  ];
  let approveAllCalls = 0;
  await withStub(store, 'approveAllPendingRequests', () => { approveAllCalls += 1; }, () => {
    setActiveAdminTab('approvals');
    document.body.setMockHtml(renderParentPortalView());
    attachParentPortalListeners();
    const btn = document.getElementById('admin-approve-all-btn');
    assert.ok(btn, '#admin-approve-all-btn rendered');
    btn.click();
    assert.equal(approveAllCalls, 0, 'first tap arms #admin-approve-all-btn');
    assert.equal(btn.dataset.confirmArmed, '1');
    assert.ok(findCancelBtn(btn), 'Cancel mounted for #admin-approve-all-btn');
    findCancelBtn(btn).click();
    assert.equal(btn.dataset.confirmArmed, undefined);
    btn.click();
    btn.click();
    assert.equal(approveAllCalls, 1, 'second tap executes approveAllPendingRequests');
  });

  // 2. #admin-remove-test-data-btn (shown inside expanded Household & Devices accordion on Kids tab)
  const origSyncCode = store.state.household?.syncCode;
  store.state.household = { ...(store.state.household || {}), name: 'Test Family', syncCode: 'HERO-TEST1234' };
  let removeTestCalls = 0;
  await withStub(store, 'removeTestKids', () => { removeTestCalls += 1; }, () => {
    setActiveAdminTab('kids');
    document.body.setMockHtml(renderParentPortalView());
    attachParentPortalListeners();
    const toggle = document.getElementById('admin-household-devices-toggle');
    if (toggle && toggle.getAttribute('aria-expanded') !== 'true') {
      toggle.click();
      document.body.setMockHtml(renderParentPortalView());
      attachParentPortalListeners();
    }
    const btn = document.getElementById('admin-remove-test-data-btn');
    assert.ok(btn, '#admin-remove-test-data-btn rendered');
    btn.click();
    assert.equal(removeTestCalls, 0, 'first tap arms #admin-remove-test-data-btn');
    assert.equal(btn.dataset.confirmArmed, '1');
    assert.ok(findCancelBtn(btn), 'Cancel mounted for #admin-remove-test-data-btn');
    btn.click();
    assert.equal(removeTestCalls, 1, 'second tap executes removeTestKids');
  });
  store.state.household.syncCode = origSyncCode;

  // 3. .kid-reset-adaptive-tiers-btn (rendered inside Kids tab when auto-adaptive is on)
  const targetHeroId = store.state.heroes[0]?.id;
  if (targetHeroId) {
    store.setHeroAutoAdaptive(targetHeroId, true);
  }
  let resetTierCalls = [];
  await withStub(store, 'resetHeroAdaptiveTiers', (kidId) => { resetTierCalls.push(kidId); }, () => {
    setActiveAdminTab('kids');
    document.body.setMockHtml(renderParentPortalView());
    attachParentPortalListeners();
    const btn = document.querySelector('.kid-reset-adaptive-tiers-btn');
    assert.ok(btn, '.kid-reset-adaptive-tiers-btn rendered');
    btn.click();
    assert.equal(resetTierCalls.length, 0, 'first tap arms .kid-reset-adaptive-tiers-btn');
    assert.equal(btn.dataset.confirmArmed, '1');
    assert.ok(findCancelBtn(btn), 'Cancel mounted for .kid-reset-adaptive-tiers-btn');
    btn.click();
    assert.equal(resetTierCalls.length, 1, 'second tap executes resetHeroAdaptiveTiers');
  });

  store.state.pendingApprovals = origPending;
  store.state.heroes = origHeroes;
  store.updateParentSettings({ timerMode: 'standard' });
});

await test('ParentPortalView task and reward creation forms validate empty/whitespace titles inline', async () => {
  store.unlockParentSession();

  // Task creation form
  let addedTasks = [];
  await withStub(store, 'addNewTask', (t) => { addedTasks.push(t); }, () => {
    setActiveAdminTab('tasks');
    document.body.setMockHtml(renderParentPortalView());
    attachParentPortalListeners();

    const titleInput = document.getElementById('new-task-title');
    const errorEl = document.getElementById('new-task-title-error');
    const submitBtn = document.getElementById('admin-create-task-btn');
    assert.ok(titleInput && errorEl && submitBtn, 'task form controls rendered');
    assert.equal(errorEl.getAttribute('role'), 'status');
    assert.equal(errorEl.getAttribute('aria-live'), 'polite');

    let focused = 0;
    titleInput.focus = () => { focused += 1; };

    // Empty submit
    titleInput.value = '   ';
    submitBtn.click();
    assert.equal(addedTasks.length, 0, 'empty title does not create task');
    assert.equal(errorEl.textContent, 'Type a task title first.');
    assert.equal(errorEl.classList.contains('hidden'), false, 'error message is visible');
    assert.equal(titleInput.getAttribute('aria-invalid'), 'true');
    assert.ok(titleInput.classList.contains('border-error'));
    assert.equal(focused, 1, 'focus moved to task title input');

    // Typing clears error state
    titleInput.value = 'Put away dishes';
    titleInput.dispatchEvent({ type: 'input' });
    assert.equal(errorEl.textContent, '');
    assert.equal(errorEl.classList.contains('hidden'), true);
    assert.equal(titleInput.getAttribute('aria-invalid'), null);
    assert.equal(titleInput.classList.contains('border-error'), false);

    // Valid submit succeeds
    submitBtn.click();
    assert.equal(addedTasks.length, 1);
    assert.equal(addedTasks[0].title, 'Put away dishes');
  });

  // Reward creation form
  let addedRewards = [];
  await withStub(store, 'addNewRealLifeReward', (r) => { addedRewards.push(r); }, () => {
    setActiveAdminTab('rewards');
    document.body.setMockHtml(renderParentPortalView());
    attachParentPortalListeners();

    const titleInput = document.getElementById('new-reward-title');
    const errorEl = document.getElementById('new-reward-title-error');
    const submitBtn = document.getElementById('admin-create-reward-btn');
    assert.ok(titleInput && errorEl && submitBtn, 'reward form controls rendered');
    assert.equal(errorEl.getAttribute('role'), 'status');
    assert.equal(errorEl.getAttribute('aria-live'), 'polite');

    let focused = 0;
    titleInput.focus = () => { focused += 1; };

    titleInput.value = '';
    submitBtn.click();
    assert.equal(addedRewards.length, 0, 'empty title does not create reward');
    assert.equal(errorEl.textContent, 'Type a reward title first.');
    assert.equal(errorEl.classList.contains('hidden'), false);
    assert.equal(titleInput.getAttribute('aria-invalid'), 'true');
    assert.ok(titleInput.classList.contains('border-error'));
    assert.equal(focused, 1, 'focus moved to reward title input');

    titleInput.value = 'Ice Cream Trip';
    titleInput.dispatchEvent({ type: 'input' });
    assert.equal(errorEl.textContent, '');
    assert.equal(errorEl.classList.contains('hidden'), true);
    assert.equal(titleInput.getAttribute('aria-invalid'), null);

    submitBtn.click();
    assert.equal(addedRewards.length, 1);
    assert.equal(addedRewards[0].title, 'Ice Cream Trip');
  });
});

await test('MealPlannerPanel [data-meal-delete] requires two taps before deleting meal', async () => {
  store.updateParentSettings({ timerMode: 'off' });
  // The planner opens on the coming week at weekends, so use a day it shows rather than today.
  const shownDay = weekStart(localDayKey());
  const saved = store.saveMealEntry({ date: shownDay, mealType: 'dinner', title: 'Taco Night' });
  const mealId = saved.id;

  let deletedMealIds = [];
  await withStub(store, 'deleteMealEntry', (id) => { deletedMealIds.push(id); }, () => {
    document.body.setMockHtml(renderMealPlannerTab());
    bindMealPlannerTab(document);

    const btn = document.querySelector(`[data-meal-delete="${mealId}"]`);
    assert.ok(btn, 'meal delete button rendered');

    btn.click();
    assert.equal(deletedMealIds.length, 0, 'first tap must not delete meal');
    assert.equal(btn.dataset.confirmArmed, '1');
    assert.ok(btn.innerHTML.includes('Confirm'));
    const cancelBtn = findCancelBtn(btn);
    assert.ok(cancelBtn, 'Cancel button mounted for meal delete');

    cancelBtn.click();
    assert.equal(btn.dataset.confirmArmed, undefined);
    assert.equal(deletedMealIds.length, 0);

    btn.click();
    btn.click();
    assert.deepEqual(deletedMealIds, [mealId]);
  });

  store.deleteMealEntry(mealId);
  store.updateParentSettings({ timerMode: 'standard' });
});

await test('TabletInternetCard [data-netguard-remove] requires two taps before saving removal', async () => {
  store.updateParentSettings({ timerMode: 'off' });
  const origSyncCode = store.state.household?.syncCode;
  store.state.household = { ...(store.state.household || {}), syncCode: 'HERO-TEST1234' };
  _resetTabletInternetCard();

  const fetchCalls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const body = opts?.body ? JSON.parse(opts.body) : {};
    fetchCalls.push({ url, body });
    return {
      ok: true,
      status: 200,
      headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json' : '') },
      json: async () => ({
        configured: true,
        settings: { youtube: 'strict', safeSearch: true, alerts: true },
        tablets: [{ id: 'tab_kid_1', name: "Maya's tablet", heroId: '', client: '192.168.1.50', offAt: '20:00', onAt: '07:00', online: true }],
        devices: []
      })
    };
  };

  try {
    // First render + bind triggers initial status load
    document.body.setMockHtml(renderTabletInternetCard());
    bindTabletInternetCard();
    await new Promise((r) => setTimeout(r, 20));

    // Re-render now that view.data is populated
    document.body.setMockHtml(renderTabletInternetCard());
    bindTabletInternetCard();
    const saveCallsBefore = fetchCalls.filter((c) => c.body?.action === 'save').length;

    const btn = document.querySelector('[data-netguard-remove="tab_kid_1"]');
    assert.ok(btn, 'tablet remove button rendered');

    // First tap arms without calling save
    btn.click();
    assert.equal(btn.dataset.confirmArmed, '1');
    assert.equal(btn.textContent.trim(), 'Confirm remove');
    assert.ok(findCancelBtn(btn), 'Cancel button mounted for tablet remove');
    assert.equal(fetchCalls.filter((c) => c.body?.action === 'save').length, saveCallsBefore, 'first tap must not call save');

    // Cancel disarms
    findCancelBtn(btn).click();
    assert.equal(btn.dataset.confirmArmed, undefined);

    // Second tap executes removal
    btn.click();
    btn.click();
    await new Promise((r) => setTimeout(r, 20));
    const saveCallsAfter = fetchCalls.filter((c) => c.body?.action === 'save');
    assert.equal(saveCallsAfter.length, saveCallsBefore + 1, 'second tap calls save to remove tablet');
    assert.deepEqual(saveCallsAfter[saveCallsAfter.length - 1].body.tablets, []);
  } finally {
    globalThis.fetch = origFetch;
    store.state.household.syncCode = origSyncCode;
    _resetTabletInternetCard();
    store.updateParentSettings({ timerMode: 'standard' });
  }
});

await test('ParentStudioView all 8 custom asset delete selectors require two taps', () => {
  store.updateParentSettings({ timerMode: 'off' });
  const mapState = store.getWorldAdventureMapState();
  const origChests = [...(mapState.parentHiddenChests || [])];
  const origLandmarks = [...(mapState.customLandmarks || [])];

  mapState.parentHiddenChests = [{ id: 'c1', title: 'Secret Chest', description: 'Hidden', requiredStreak: 2, rewardCoins: 50, rewardSparks: 10 }];
  mapState.customLandmarks = [{ id: 'l1', name: 'Tree Fort', description: 'Lookout', type: 'fort', rewardCoins: 30, rewardSparks: 10 }];

  const called = [];
  const getterStubs = [
    ['getParentCustomWeapons', () => [{ id: 'w1', name: 'Star Blade', costCoins: 50 }]],
    ['getParentCustomGear', () => [{ id: 'g1', name: 'Dino Cape', socket: 'back', costCoins: 40, statBonusPercent: 10 }]],
    ['getParentCustomFurniture', () => [{ id: 'f1', name: 'Cloud Sofa', costCoins: 60 }]],
    ['getParentCustomToys', () => [{ id: 't1', name: 'Bouncy Ball', costCoins: 30 }]],
    ['getParentCustomFood', () => [{ id: 'fd1', name: 'Berry Pie', costCoins: 15 }]],
    ['getParentCustomBosses', () => [{ id: 'b1', name: 'Plaque King', maxHp: 200 }]]
  ];
  const deleteStubs = [
    ['deleteCustomAIWeapon', 'weapon'],
    ['deleteCustomAIGear', 'gear'],
    ['deleteCustomAIFurniture', 'furniture'],
    ['deleteCustomAIToy', 'toy'],
    ['deleteCustomAIFood', 'food'],
    ['deleteCustomAIBoss', 'boss'],
    ['removeCustomWorldLandmark', 'landmark']
  ];
  const savedMethods = new Map();
  for (const [method, fn] of getterStubs) {
    savedMethods.set(method, store[method]);
    store[method] = fn;
  }
  for (const [method, tag] of deleteStubs) {
    savedMethods.set(method, store[method]);
    store[method] = (id) => called.push(`${tag}:${id}`);
  }
  const origSaveState = store.saveState;
  store.saveState = () => {};

  try {
    setStudioCategoryForTest('gear');
    document.body.setMockHtml(renderParentStudioContent());
    attachParentStudioListeners();

    const cases = [
      { sel: '.delete-custom-weapon-btn', expect: 'weapon:w1' },
      { sel: '.delete-custom-gear-btn', expect: 'gear:g1' },
      { sel: '.delete-custom-furniture-btn', expect: 'furniture:f1' },
      { sel: '.delete-custom-toy-btn', expect: 'toy:t1' },
      { sel: '.delete-custom-food-btn', expect: 'food:fd1' },
      { sel: '.delete-custom-boss-btn', expect: 'boss:b1' },
      { sel: '.delete-custom-landmark-btn', expect: 'landmark:l1' }
    ];

    for (const c of cases) {
      const btn = document.querySelector(c.sel);
      assert.ok(btn, `${c.sel} rendered`);
      const before = called.length;
      btn.click();
      assert.equal(called.length, before, `${c.sel} first tap must not delete`);
      assert.equal(btn.dataset.confirmArmed, '1', `${c.sel} armed on first tap`);
      assert.ok(findCancelBtn(btn), `${c.sel} mounts Cancel`);
      btn.click();
      assert.equal(called.length, before + 1, `${c.sel} second tap deletes`);
      assert.equal(called[called.length - 1], c.expect);
    }

    // Chest delete mutates mapState.parentHiddenChests directly
    const chestBtn = document.querySelector('.delete-parent-chest-btn');
    assert.ok(chestBtn, '.delete-parent-chest-btn rendered');
    chestBtn.click();
    assert.equal(mapState.parentHiddenChests.length, 1, 'chest first tap must not delete');
    assert.equal(chestBtn.dataset.confirmArmed, '1');
    assert.ok(findCancelBtn(chestBtn), 'chest delete mounts Cancel');
    chestBtn.click();
    assert.equal(mapState.parentHiddenChests.length, 0, 'chest second tap deletes');
  } finally {
    for (const [method, origFn] of savedMethods) store[method] = origFn;
    store.saveState = origSaveState;
    mapState.parentHiddenChests = origChests;
    mapState.customLandmarks = origLandmarks;
    store.updateParentSettings({ timerMode: 'standard' });
  }
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
process.exit(failed ? 1 : 0);

import './setup_mock_env.js';
import assert from 'node:assert/strict';

import { store } from '../src/state/store.js';
import * as ParentPortalView from '../src/views/ParentPortalView.js';
import {
  renderMealPlannerTab,
  bindMealPlannerTab
} from '../src/views/MealPlannerPanel.js';
import {
  renderStoryControlsTab,
  bindStoryControlsTab
} from '../src/views/StoryControlsPanel.js';
import {
  clearAllParentPortalDirtyForms,
  hasDirtyParentPortalForms
} from '../src/utils/parentPortalDirtyState.js';

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
  }
}

// Wire a lightweight harness that mimics main.js calling ParentPortalView.mount/update on store.notify
let mountCount = 0;
let currentHtml = '';
const rootStub = {
  contains(el) {
    return Boolean(el && document.getElementById(el.id) === el);
  }
};
const ctxStub = {
  setMainContent(html) {
    mountCount += 1;
    currentHtml = html;
    document.body.setMockHtml(html);
  }
};

function mountPortal(tab) {
  if (tab) ParentPortalView.setActiveAdminTab(tab);
  ParentPortalView.mount(rootStub, ctxStub);
}

const unsubscribe = store.subscribe((state, changedSlices) => {
  ParentPortalView.update(state, changedSlices, rootStub, ctxStub);
});

function ensureTwoHeroes() {
  const heroes = store.getState().heroes || [];
  if (heroes.length < 2) {
    store.state.heroes = [
      {
        id: 'hero_1',
        name: 'Maya',
        role: 'Star Explorer',
        avatar: 'assets/avatars/hero1.png',
        level: 3,
        coins: 40,
        points: 15,
        gameDifficulty: 'easy',
        readingLevel: 'early',
        focusHabits: ['kindness'],
        interests: ['Space']
      },
      {
        id: 'hero_2',
        name: 'Leo',
        role: 'Dino Ranger',
        avatar: 'assets/avatars/hero2.png',
        level: 4,
        coins: 75,
        points: 30,
        gameDifficulty: 'medium',
        readingLevel: 'growing',
        focusHabits: ['patience'],
        interests: ['Dinosaurs']
      }
    ];
    store.state.selectedHero = store.state.heroes[0];
  }
}

function resetPortalHarness() {
  ParentPortalView.resetSession();
  clearAllParentPortalDirtyForms();
  document.activeElement = null;
  ensureTwoHeroes();
}

console.log('🧪 --- Verifying Parent Portal Dirty-Form Render Deferral & Controlled Drafts --- 🧪');

await check('1. Background sync defers render and shows banner while typing in Add New Task, and flushes on submit', () => {
  resetPortalHarness();
  mountPortal('tasks');

  const titleInput = document.getElementById('new-task-title');
  assert.ok(titleInput, 'Add New Task title input exists');
  titleInput.value = 'Water the garden';
  titleInput.dispatchEvent({ type: 'input', target: titleInput });
  document.activeElement = titleInput;

  const beforeSyncMounts = mountCount;
  store.notify(['cloud', 'wallet', 'approvals']);

  assert.equal(mountCount, beforeSyncMounts, 'Background sync must NOT remount while Add New Task is dirty/focused');
  assert.equal(titleInput.value, 'Water the garden', 'Typed task title must be preserved');
  assert.equal(document.activeElement, titleInput, 'Focus must remain on task title input');
  assert.equal(ParentPortalView.isBackgroundRenderDeferredForTest(), true, 'Deferral flag must be set');
  const banner = document.getElementById('parent-portal-deferred-banner');
  assert.ok(banner && !banner.classList.contains('hidden'), 'Deferred update banner must be visible');

  // Submitting flushes the deferred render and clears dirty state
  document.getElementById('admin-create-task-btn').click();
  assert.ok(mountCount > beforeSyncMounts, 'Submitting Add New Task must flush deferred render');
  assert.equal(ParentPortalView.isBackgroundRenderDeferredForTest(), false, 'Deferral flag must clear after submit');
  assert.equal(hasDirtyParentPortalForms(), false, 'Dirty form state must clear after submit');
});

await check('2. Background sync defers render while typing in Add Real-Life Reward and flushes on Refresh Now', () => {
  resetPortalHarness();
  mountPortal('rewards');

  const rewardTitle = document.getElementById('new-reward-title');
  assert.ok(rewardTitle, 'Add Reward title input exists');
  rewardTitle.value = 'Family Movie Night';
  rewardTitle.dispatchEvent({ type: 'input', target: rewardTitle });

  const beforeSyncMounts = mountCount;
  store.notify(['cloud', 'devices']);
  assert.equal(mountCount, beforeSyncMounts, 'Background device/cloud sync must defer while Add Reward is dirty');
  assert.equal(rewardTitle.value, 'Family Movie Night', 'Typed reward title must stay intact');
  assert.equal(ParentPortalView.isBackgroundRenderDeferredForTest(), true);

  // Explicit Refresh Now button flushes queued render
  document.getElementById('parent-portal-deferred-refresh-btn').click();
  assert.ok(mountCount > beforeSyncMounts, 'Refresh Now button must flush deferred render');
  assert.equal(ParentPortalView.isBackgroundRenderDeferredForTest(), false, 'Deferral flag must clear on explicit refresh');
  assert.equal(hasDirtyParentPortalForms(), false, 'Dirty forms must clear on explicit refresh');
});

await check('3. Background sync defers render while editing Meal Planner inputs and flushes on submit', () => {
  resetPortalHarness();
  mountPortal('meals');
  // Render & bind lazy MealPlannerPanel directly into DOM to simulate loaded chunk
  document.body.setMockHtml(`
    <div id="parent-portal-deferred-banner" class="hidden"></div>
    ${renderMealPlannerTab()}
  `);
  bindMealPlannerTab(document);

  const mealDate = document.getElementById('meal-add-date');
  const mealType = document.getElementById('meal-add-type');
  const mealTitle = document.getElementById('meal-add-title');
  assert.ok(mealDate && mealType && mealTitle, 'Meal form inputs exist');
  mealDate.value = '2026-12-23';
  mealType.value = 'dinner';
  mealTitle.value = 'Homemade Tacos';
  mealTitle.dispatchEvent({ type: 'input', target: mealTitle });

  const beforeSyncMounts = mountCount;
  store.notify(['cloud', 'wallet', 'approvals']);
  assert.equal(mountCount, beforeSyncMounts, 'Background sync must defer while Meal Planner form is dirty');
  assert.equal(mealTitle.value, 'Homemade Tacos', 'Meal title input must be preserved');
  assert.equal(ParentPortalView.isBackgroundRenderDeferredForTest(), true);

  // Submitting meal form clears dirty flag and flushes
  const form = document.getElementById('meal-add-form');
  form.dispatchEvent({ type: 'submit', preventDefault() {} });
  assert.ok(mountCount > beforeSyncMounts, 'Submitting meal form must flush deferred render');
  assert.equal(ParentPortalView.isBackgroundRenderDeferredForTest(), false);
  assert.equal(hasDirtyParentPortalForms(), false);
});

await check('4. Background sync defers render while typing in Story Controls inputs and flushes on add', () => {
  resetPortalHarness();
  mountPortal('story');
  document.body.setMockHtml(`
    <div id="parent-portal-deferred-banner" class="hidden"></div>
    ${renderStoryControlsTab()}
  `);
  bindStoryControlsTab(document);

  const avoidInput = document.getElementById('story-avoid-input');
  assert.ok(avoidInput, 'Story avoid input exists');
  avoidInput.value = 'spiders';
  avoidInput.dispatchEvent({ type: 'input', target: avoidInput });

  const beforeSyncMounts = mountCount;
  store.notify(['cloud', 'wallet', 'approvals']);
  assert.equal(mountCount, beforeSyncMounts, 'Background sync must defer while Story Controls input is dirty');
  assert.equal(avoidInput.value, 'spiders', 'Story avoid input value must be preserved');
  assert.equal(ParentPortalView.isBackgroundRenderDeferredForTest(), true);

  document.getElementById('story-avoid-add').click();
  assert.ok(mountCount > beforeSyncMounts, 'Adding blocked topic must flush deferred render');
  assert.equal(ParentPortalView.isBackgroundRenderDeferredForTest(), false);
  assert.equal(hasDirtyParentPortalForms(), false);
});

await check('5. Edit Kid Modal keeps all unsaved text/number/difficulty fields intact when toggling Focus Habits or Interests, and defers background sync until close', () => {
  resetPortalHarness();
  mountPortal('kids');

  const editBtns = document.querySelectorAll('.admin-edit-kid-btn');
  assert.ok(editBtns.length > 0, 'Edit Kid button exists');
  editBtns[0].click();

  // Edit name, role, level, coins, points, and difficulty radio
  const nameInput = document.getElementById('edit-kid-name');
  const roleInput = document.getElementById('edit-kid-role');
  const levelInput = document.getElementById('edit-kid-level');
  const coinsInput = document.getElementById('edit-kid-coins');
  const pointsInput = document.getElementById('edit-kid-points');
  assert.ok(nameInput && roleInput && levelInput && coinsInput && pointsInput, 'All Edit Kid inputs exist');

  nameInput.value = 'Maya Supernova';
  nameInput.dispatchEvent({ type: 'input', target: nameInput });
  roleInput.value = 'Galaxy Captain';
  roleInput.dispatchEvent({ type: 'input', target: roleInput });
  levelInput.value = '9';
  levelInput.dispatchEvent({ type: 'input', target: levelInput });
  coinsInput.value = '250';
  coinsInput.dispatchEvent({ type: 'input', target: coinsInput });
  pointsInput.value = '88';
  pointsInput.dispatchEvent({ type: 'input', target: pointsInput });

  const diffRadios = Array.from(document.querySelectorAll('input[name="edit-kid-diff"]'));
  const hardRadio = diffRadios.find((el) => (el.value || el.getAttribute('value')) === 'hard');
  assert.ok(hardRadio, 'Hard difficulty radio exists');
  for (const r of diffRadios) r.checked = r === hardRadio;
  hardRadio.value = 'hard';
  hardRadio.dispatchEvent({ type: 'change', target: hardRadio });

  // Background sync arrives while modal is open -> must defer!
  const mountsBeforeBg = mountCount;
  store.notify(['cloud', 'wallet', 'approvals']);
  assert.equal(mountCount, mountsBeforeBg, 'Background sync must defer while Edit Kid Modal is open');
  assert.equal(ParentPortalView.isBackgroundRenderDeferredForTest(), true);

  // Now click a Focus Habit chip -> triggers modal re-render, all unsaved edits MUST remain!
  const habitChip = document.querySelector('.edit-kid-habit-chip');
  assert.ok(habitChip, 'Focus Habit chip exists');
  habitChip.click();

  assert.equal(document.getElementById('edit-kid-name')?.value, 'Maya Supernova', 'Name preserved after Focus Habit chip click');
  assert.equal(document.getElementById('edit-kid-role')?.value, 'Galaxy Captain', 'Role preserved after Focus Habit chip click');
  assert.equal(document.getElementById('edit-kid-level')?.value, '9', 'Level preserved after Focus Habit chip click');
  assert.equal(document.getElementById('edit-kid-coins')?.value, '250', 'Coins preserved after Focus Habit chip click');
  assert.equal(document.getElementById('edit-kid-points')?.value, '88', 'Points preserved after Focus Habit chip click');
  assert.ok(currentHtml.includes('value="hard" checked') || Array.from(document.querySelectorAll('input[name="edit-kid-diff"]')).some((el) => el.value === 'hard' && el.checked), 'Hard difficulty radio preserved after Focus Habit chip click');

  // Add an Adventure Interest -> triggers modal re-render, all unsaved edits MUST remain!
  const interestInput = document.getElementById('edit-kid-add-interest-input');
  interestInput.value = 'Robotics';
  interestInput.dispatchEvent({ type: 'input', target: interestInput });
  document.getElementById('edit-kid-add-interest-btn').click();

  assert.equal(document.getElementById('edit-kid-name')?.value, 'Maya Supernova', 'Name preserved after adding Adventure Interest');
  assert.equal(document.getElementById('edit-kid-coins')?.value, '250', 'Coins preserved after adding Adventure Interest');
  assert.ok(currentHtml.includes('Robotics'), 'Added Adventure Interest rendered');

  // Trigger another background sync while modal is open, then close modal -> must flush!
  const mountsBeforeCloseSync = mountCount;
  store.notify(['cloud', 'wallet', 'approvals']);
  assert.equal(mountCount, mountsBeforeCloseSync, 'Background sync deferred again while modal open');
  assert.equal(ParentPortalView.isBackgroundRenderDeferredForTest(), true);

  document.getElementById('edit-kid-cancel-btn').click();
  assert.ok(mountCount > mountsBeforeCloseSync, 'Closing Edit Kid Modal must flush deferred render');
  assert.equal(ParentPortalView.isBackgroundRenderDeferredForTest(), false);
  assert.equal(document.getElementById('edit-kid-modal-backdrop'), null, 'Edit Kid Modal closed');
});

await check('6. Switching .report-kid-pill preserves per-child Journey Steering drafts on return', () => {
  resetPortalHarness();
  ParentPortalView.setSelectedReportKidIdForTest('hero_1');
  mountPortal('reports');

  // Edit Hero 1's reading level to 'independent'
  const independentBtn = Array.from(document.querySelectorAll('.steering-reading-btn')).find(
    (b) => b.getAttribute('data-reading-level') === 'independent'
  );
  assert.ok(independentBtn, 'Independent reading level button exists for Hero 1');
  independentBtn.click();

  // Switch to Hero 2 via .report-kid-pill
  const hero2Pill = Array.from(document.querySelectorAll('.report-kid-pill')).find(
    (p) => p.getAttribute('data-report-kid') === 'hero_2'
  );
  assert.ok(hero2Pill, 'Hero 2 report pill exists');
  hero2Pill.click();

  // Switch back to Hero 1 via .report-kid-pill
  const hero1Pill = Array.from(document.querySelectorAll('.report-kid-pill')).find(
    (p) => p.getAttribute('data-report-kid') === 'hero_1'
  );
  assert.ok(hero1Pill, 'Hero 1 report pill exists');
  hero1Pill.click();

  // Hero 1's unsaved 'independent' reading level selection must still be active
  const independentBtnAfterReturn = Array.from(document.querySelectorAll('.steering-reading-btn')).find(
    (b) => b.getAttribute('data-reading-level') === 'independent'
  );
  assert.ok(independentBtnAfterReturn, 'Independent reading level button exists after returning to Hero 1');
  assert.ok(
    String(independentBtnAfterReturn.className || '').includes('bg-primary'),
    'Hero 1 unsaved Journey Steering draft must be preserved when switching child pills and returning'
  );
});

await check('7. Explicit tab switching is never blocked by the deferral queue', () => {
  resetPortalHarness();
  mountPortal('tasks');
  const titleInput = document.getElementById('new-task-title');
  titleInput.value = 'Unsaved task';
  titleInput.dispatchEvent({ type: 'input', target: titleInput });
  store.notify(['cloud', 'wallet']);
  assert.equal(ParentPortalView.isBackgroundRenderDeferredForTest(), true);

  const mountsBeforeTabSwitch = mountCount;
  const rewardsDomainBtn = document.getElementById('admin-domain-rewards');
  assert.ok(rewardsDomainBtn, 'Rewards domain tab button exists');
  rewardsDomainBtn.click();

  assert.ok(mountCount > mountsBeforeTabSwitch, 'Explicit tab switch must render immediately');
  assert.equal(ParentPortalView.isBackgroundRenderDeferredForTest(), false, 'Deferral flag cleared on tab switch');
});

await check('8. Analytics tab in-place chart updates continue without DOM replacement or deferral', () => {
  resetPortalHarness();
  mountPortal('analytics');
  document.body.setMockHtml(`
    <div id="chart-routine-consistency"></div>
    <div id="chart-screentime-balance"></div>
  `);

  const beforeMounts = mountCount;
  ParentPortalView.update(store.getState(), new Set(['cloud', 'wallet', 'approvals']), rootStub, ctxStub);
  assert.equal(mountCount, beforeMounts, 'Analytics in-place chart update must not replace DOM');
  assert.equal(ParentPortalView.isBackgroundRenderDeferredForTest(), false, 'Analytics safe update must not set deferral banner');
});

await check('9. abandonSession(), resetSession(), and unmount() clear queued render flags, dirty flags, and drafts', () => {
  resetPortalHarness();
  mountPortal('tasks');
  const titleInput = document.getElementById('new-task-title');
  titleInput.value = 'Draft task';
  titleInput.dispatchEvent({ type: 'input', target: titleInput });
  store.notify(['cloud']);
  assert.equal(ParentPortalView.isBackgroundRenderDeferredForTest(), true);
  assert.equal(hasDirtyParentPortalForms(), true);

  ParentPortalView.abandonSession();
  assert.equal(ParentPortalView.isBackgroundRenderDeferredForTest(), false, 'abandonSession clears deferred flag');
  assert.equal(hasDirtyParentPortalForms(), false, 'abandonSession clears dirty forms');

  // Re-dirty and test unmount()
  mountPortal('tasks');
  const titleInput2 = document.getElementById('new-task-title');
  titleInput2.value = 'Draft task 2';
  titleInput2.dispatchEvent({ type: 'input', target: titleInput2 });
  store.notify(['wallet']);
  assert.equal(ParentPortalView.isBackgroundRenderDeferredForTest(), true);

  ParentPortalView.unmount();
  assert.equal(ParentPortalView.isBackgroundRenderDeferredForTest(), false, 'unmount clears deferred flag');
  assert.equal(hasDirtyParentPortalForms(), false, 'unmount clears dirty forms');
});

unsubscribe();

console.log('\n=============================================');
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================');
process.exit(failed > 0 ? 1 : 0);

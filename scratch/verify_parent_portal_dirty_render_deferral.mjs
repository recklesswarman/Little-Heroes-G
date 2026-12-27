import './setup_mock_env.js';
import assert from 'node:assert/strict';

import { store } from '../src/state/store.js';
import { firestoreSync } from '../src/services/firestoreSyncService.js';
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
  renderTabletInternetCard,
  bindTabletInternetCard,
  _resetTabletInternetCard
} from '../src/views/TabletInternetCard.js';
import {
  renderSecuritySection,
  renderRexSection
} from '../src/views/SettingsTabPanel.js';
import {
  clearAllParentPortalDirtyForms,
  getDirtyParentPortalForms,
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

await check('10. Untagged store.notify() defers when dirty, focused, or modal open; [\'parent_portal\'] renders immediately', () => {
  resetPortalHarness();
  mountPortal('tasks');

  // (a) Dirty form (blurred)
  const titleInput = document.getElementById('new-task-title');
  titleInput.value = 'Pack backpack';
  titleInput.dispatchEvent({ type: 'input', target: titleInput });
  document.activeElement = null;

  const mountsBeforeDirty = mountCount;
  store.notify();
  assert.equal(mountCount, mountsBeforeDirty, 'Untagged store.notify() must defer when a form is dirty');
  assert.equal(ParentPortalView.isBackgroundRenderDeferredForTest(), true);
  assert.ok(!document.getElementById('parent-portal-deferred-banner').classList.contains('hidden'), 'Deferred banner revealed on untagged notify');

  // Foreground ['parent_portal'] renders immediately even while dirty
  store.notify(['parent_portal']);
  assert.equal(mountCount, mountsBeforeDirty + 1, 'Foreground parent_portal notify must render immediately');
  assert.equal(ParentPortalView.isBackgroundRenderDeferredForTest(), false);

  // (b) Focused form control (not dirty yet)
  resetPortalHarness();
  mountPortal('tasks');
  const focusedInput = document.getElementById('new-task-title');
  document.activeElement = focusedInput;
  const mountsBeforeFocused = mountCount;
  store.notify();
  assert.equal(mountCount, mountsBeforeFocused, 'Untagged store.notify() must defer when a form control is focused');
  assert.equal(ParentPortalView.isBackgroundRenderDeferredForTest(), true);
  assert.ok(!document.getElementById('parent-portal-deferred-banner').classList.contains('hidden'));

  // (c) Open modal
  resetPortalHarness();
  mountPortal('kids');
  ParentPortalView.openAddKidModalForTest();
  mountPortal('kids');
  document.activeElement = null;
  const mountsBeforeModal = mountCount;
  store.notify();
  assert.equal(mountCount, mountsBeforeModal, 'Untagged store.notify() must defer while a modal is open');
  assert.equal(ParentPortalView.isBackgroundRenderDeferredForTest(), true);
});

await check('11. firestoreSyncService background notifications use explicit [\'sync\'] or [\'devices\'] slices and never wipe dirty forms', async () => {
  resetPortalHarness();
  mountPortal('tasks');
  const titleInput = document.getElementById('new-task-title');
  titleInput.value = 'Unsaved chore during sync';
  titleInput.dispatchEvent({ type: 'input', target: titleInput });

  const seenSlices = [];
  const origNotify = store.notify.bind(store);
  store.notify = (slices = null) => {
    seenSlices.push(slices);
    return origNotify(slices);
  };

  const mountsBefore = mountCount;
  try {
    // Quota cooldown
    firestoreSync.markQuotaExhausted({ code: 'resource-exhausted', message: 'quota' });
    // Local / quota syncNow
    await firestoreSync.syncNow({ force: false });
    // Device removal (non-current device)
    await firestoreSync.removeDevice('dev_other_test');
  } finally {
    store.notify = origNotify;
    firestoreSync.quotaExhaustedUntil = 0;
  }

  assert.equal(mountCount, mountsBefore, 'Background sync/device notifications must not remount while form is dirty');
  assert.equal(titleInput.value, 'Unsaved chore during sync', 'Typed input must stay intact');
  assert.ok(seenSlices.length >= 2, 'Expected at least two notifications from sync service');
  for (const s of seenSlices) {
    assert.ok(Array.isArray(s) && s.length > 0, `Expected explicit slice array, got ${JSON.stringify(s)}`);
    assert.ok(
      s.every((slice) => slice === 'sync' || slice === 'devices' || slice === 'header'),
      `Expected only background sync/devices slices, got ${JSON.stringify(s)}`
    );
  }
});

await check('12. Join Another Household preserves drafts across errors & loading, defers background sync, and clears on success', async () => {
  resetPortalHarness();
  mountPortal('kids');

  // Open household devices hub & switch disclosure
  const hubToggle = document.getElementById('admin-household-devices-toggle');
  if (hubToggle) hubToggle.click();
  const switchToggle = document.getElementById('admin-household-switch-toggle');
  if (switchToggle) switchToggle.click();

  const codeInput = document.getElementById('admin-join-household-input');
  assert.ok(codeInput, 'Join household code input exists');
  const initialDraftKey = codeInput.getAttribute('data-keep-draft');
  assert.ok(initialDraftKey && initialDraftKey.startsWith('join-household-'), 'Join household input has data-keep-draft');

  codeInput.value = 'HERO-9942';
  codeInput.dispatchEvent({ type: 'input', target: codeInput });
  assert.ok(getDirtyParentPortalForms().includes('join-household'), 'Typing marks join-household dirty');

  // Background sync defers while blurred
  const mountsBeforeBg = mountCount;
  store.notify();
  assert.equal(mountCount, mountsBeforeBg, 'Untagged notify defers while Join Household is dirty');
  assert.equal(document.getElementById('admin-join-household-input')?.value, 'HERO-9942');

  // Submit with failing joinHousehold (two-tap confirm)
  const origJoin = firestoreSync.joinHousehold;
  firestoreSync.joinHousehold = async () => ({ success: false, error: 'Household not found.' });
  try {
    const joinBtn = document.getElementById('admin-join-household-btn');
    joinBtn.click(); // arm
    joinBtn.click(); // confirm
    await new Promise((r) => setTimeout(r, 10));
  } finally {
    firestoreSync.joinHousehold = origJoin;
  }

  assert.ok(document.getElementById('admin-join-household-error'), 'Join error banner rendered immediately');
  assert.equal(document.getElementById('admin-join-household-input')?.value, 'HERO-9942', 'Sync code preserved after error');
  assert.equal(
    document.getElementById('admin-join-household-input')?.getAttribute('data-keep-draft'),
    initialDraftKey,
    'Draft key unchanged on error'
  );

  // Submit with successful joinHousehold clears draft & bumps data-keep-draft key
  firestoreSync.joinHousehold = async () => ({ success: true, isNew: false });
  try {
    const joinBtn = document.getElementById('admin-join-household-btn');
    joinBtn.click(); // arm
    joinBtn.click(); // confirm
    await new Promise((r) => setTimeout(r, 10));
  } finally {
    firestoreSync.joinHousehold = origJoin;
  }

  assert.equal(document.getElementById('admin-join-household-input')?.value, '', 'Sync code cleared after successful join');
  assert.ok(!getDirtyParentPortalForms().includes('join-household'), 'join-household dirty flag cleared on success');
  assert.notEqual(
    document.getElementById('admin-join-household-input')?.getAttribute('data-keep-draft'),
    initialDraftKey,
    'data-keep-draft key incremented on successful join so restoreFieldDrafts skips stale values'
  );
});

await check('13. Add Parent modal preserves email/name/role across validation errors, defers background sync, and clears on cancel', () => {
  resetPortalHarness();
  mountPortal('kids');

  const openBtn = document.getElementById('admin-add-parent-btn');
  assert.ok(openBtn, 'Add Parent button exists');
  openBtn.click();

  const emailInput = document.getElementById('new-parent-email');
  const nameInput = document.getElementById('new-parent-name');
  const roleSelect = document.getElementById('new-parent-role');
  assert.ok(emailInput && nameInput && roleSelect, 'Add Parent modal fields exist');
  const initialDraftKey = emailInput.getAttribute('data-keep-draft');
  assert.ok(initialDraftKey && initialDraftKey.startsWith('add-parent-'), 'Add Parent inputs have data-keep-draft');

  emailInput.value = 'not-an-email';
  emailInput.dispatchEvent({ type: 'input', target: emailInput });
  nameInput.value = 'Grandma';
  nameInput.dispatchEvent({ type: 'input', target: nameInput });
  roleSelect.value = 'owner';
  roleSelect.dispatchEvent({ type: 'change', target: roleSelect });
  assert.ok(getDirtyParentPortalForms().includes('add-parent'), 'Editing Add Parent marks add-parent dirty');

  // Background notify defers while modal is open
  const mountsBeforeBg = mountCount;
  store.notify();
  assert.equal(mountCount, mountsBeforeBg, 'Background notify defers while Add Parent modal is open');

  // Invalid email submit renders error immediately and preserves all three fields
  const mountsBeforeSubmit = mountCount;
  document.getElementById('add-parent-submit-btn').click();
  assert.ok(mountCount > mountsBeforeSubmit, 'Validation error renders immediately via parent_portal slice');
  assert.ok(document.getElementById('add-parent-error'), 'Add Parent validation error banner rendered');
  assert.equal(document.getElementById('new-parent-email')?.value, 'not-an-email', 'Email preserved on validation error');
  assert.equal(document.getElementById('new-parent-name')?.value, 'Grandma', 'Name preserved on validation error');
  assert.ok(currentHtml.includes('value="owner" selected'), 'Role selection preserved on validation error');

  // Cancel closes modal and clears drafts
  document.getElementById('add-parent-cancel-btn').click();
  assert.equal(document.getElementById('add-parent-modal-backdrop'), null, 'Add Parent modal closed on cancel');
  assert.ok(!getDirtyParentPortalForms().includes('add-parent'), 'add-parent dirty flag cleared on cancel');

  // Reopen confirms drafts are empty and key incremented
  document.getElementById('admin-add-parent-btn').click();
  assert.equal(document.getElementById('new-parent-email')?.value, '', 'Email reset after cancel');
  assert.equal(document.getElementById('new-parent-name')?.value, '', 'Name reset after cancel');
  assert.notEqual(
    document.getElementById('new-parent-email')?.getAttribute('data-keep-draft'),
    initialDraftKey,
    'Add Parent draft key incremented on cancel/reopen'
  );
  document.getElementById('add-parent-cancel-btn').click();
});

await check('14. TabletInternetCard tags background refreshes with [\'devices\'], wires dirty state, and preserves drafts on validation error', () => {
  resetPortalHarness();
  _resetTabletInternetCard({
    configured: true,
    now: Date.now(),
    settings: { youtube: 'strict', safeSearch: true, alerts: true },
    tablets: [{ id: 'tab_1', name: 'Nova iPad', heroId: 'hero_1', client: '192.168.1.50', online: true, offAt: '20:00', onAt: '07:00', bedtime: true }],
    devices: []
  });

  const renderCardIntoDom = () => {
    currentHtml = `
      <div id="parent-portal-deferred-banner" class="hidden"></div>
      ${renderTabletInternetCard()}
    `;
    document.body.setMockHtml(currentHtml);
    bindTabletInternetCard();
  };
  renderCardIntoDom();

  // Verify data-keep-draft on all required controls
  for (const id of [
    'netguard-add-device',
    'netguard-add-hero',
    'netguard-add-name',
    'netguard-add-client',
    'netguard-youtube',
    'netguard-safesearch',
    'netguard-alerts',
    'netguard-morning-tab_1'
  ]) {
    const el = document.getElementById(id);
    assert.ok(el, `TabletInternetCard control #${id} exists`);
    assert.ok(el.getAttribute('data-keep-draft'), `Control #${id} has data-keep-draft`);
  }

  // Type into tablet name & leave client empty -> marks tablet-internet dirty
  const nameInput = document.getElementById('netguard-add-name');
  nameInput.value = 'Leo Tablet';
  nameInput.dispatchEvent({ type: 'input', target: nameInput });
  assert.ok(getDirtyParentPortalForms().includes('tablet-internet'), 'Editing TabletInternetCard marks tablet-internet dirty');

  // Background devices notification defers while dirty
  const mountsBeforeBg = mountCount;
  store.notify(['devices']);
  assert.equal(mountCount, mountsBeforeBg, 'Background devices refresh defers while tablet-internet is dirty');

  // Click Add tablet with missing client -> notifies ['parent_portal'] and preserves typed name on re-render
  const seenSlices = [];
  const origNotify = store.notify.bind(store);
  store.notify = (slices = null) => {
    seenSlices.push(slices);
    return origNotify(slices);
  };
  try {
    document.getElementById('netguard-add-btn').click();
  } finally {
    store.notify = origNotify;
  }

  assert.deepEqual(seenSlices[0], ['parent_portal'], 'Validation error in TabletInternetCard notifies [\'parent_portal\']');
  renderCardIntoDom();
  assert.equal(document.getElementById('netguard-add-name')?.value, 'Leo Tablet', 'Typed tablet name preserved after validation error');
  assert.ok(currentHtml.includes('Pick a device or type its IP or MAC address.'), 'Validation error message shown');
  _resetTabletInternetCard(null);
});

await check('15. SettingsTabPanel Parent PIN & Companion Phrases have data-keep-draft, dirty tracking, and never persist PIN to localStorage', async () => {
  resetPortalHarness();

  // Render Security section (Parent PIN) and attach ParentPortalView listeners
  const secHtml = `
    <div id="parent-portal-deferred-banner" class="hidden"></div>
    ${renderSecuritySection({ settings: store.getState().parentSettings || {}, pinDraftVersion: 1 })}
  `;
  document.body.setMockHtml(secHtml);
  ParentPortalView.attachParentPortalListeners();

  const pinInput = document.getElementById('parent-setting-pin-input');
  assert.ok(pinInput, 'Parent PIN input exists');
  assert.equal(pinInput.getAttribute('data-keep-draft'), 'parent-pin-1', 'Parent PIN input has data-keep-draft');

  pinInput.value = '4829';
  pinInput.dispatchEvent({ type: 'input', target: pinInput });
  assert.ok(getDirtyParentPortalForms().includes('settings-pin'), 'Typing PIN marks settings-pin dirty');

  // Verify PIN draft is never stored in localStorage
  const lsSnapshot = JSON.stringify(globalThis.localStorage || {});
  assert.ok(!lsSnapshot.includes('4829'), 'Parent PIN draft must never be persisted in localStorage');

  // Background untagged notify defers even when PIN input is blurred
  document.activeElement = null;
  const mountsBeforePinBg = mountCount;
  store.notify();
  assert.equal(mountCount, mountsBeforePinBg, 'Untagged notify defers while settings-pin is dirty');
  assert.equal(pinInput.value, '4829', 'Unsaved PIN preserved in DOM memory');

  // Render Rex section (Companion Phrases) with an active inline editor
  const phrases = store.getCompanionPhrases?.() || [];
  const firstPhraseId = phrases[0]?.id || 'p1';
  const rexHtml = `
    <div id="parent-portal-deferred-banner" class="hidden"></div>
    ${renderRexSection({
      heroes: store.getState().heroes || [],
      settings: store.getState().parentSettings || {},
      editingCompanionPhraseId: firstPhraseId,
      newPhraseDraftVersion: 2,
      editPhraseDraftVersion: 3
    })}
  `;
  document.body.setMockHtml(rexHtml);
  ParentPortalView.attachParentPortalListeners();

  const newPhraseInput = document.getElementById('parent-new-phrase-input');
  const editPhraseInput = document.getElementById('parent-edit-phrase-input');
  assert.ok(newPhraseInput, 'New companion phrase input exists');
  assert.equal(newPhraseInput.getAttribute('data-keep-draft'), 'companion-new-phrase-2');
  if (editPhraseInput) {
    assert.equal(editPhraseInput.getAttribute('data-keep-draft'), `companion-edit-phrase-${firstPhraseId}-3`);
  }

  newPhraseInput.value = 'Way to go, {name}!';
  newPhraseInput.dispatchEvent({ type: 'input', target: newPhraseInput });
  assert.ok(getDirtyParentPortalForms().includes('settings-phrases'), 'Typing companion phrase marks settings-phrases dirty');

  const mountsBeforePhraseBg = mountCount;
  store.notify();
  assert.equal(mountCount, mountsBeforePhraseBg, 'Untagged notify defers while settings-phrases is dirty');

  // Canceling edit clears settings-phrases dirty flag and renders immediately via ['parent_portal']
  const cancelEditBtn = document.getElementById('parent-cancel-edit-phrase-btn');
  if (cancelEditBtn) {
    cancelEditBtn.click();
    assert.ok(!getDirtyParentPortalForms().includes('settings-phrases'), 'Cancel edit clears settings-phrases dirty flag');
  }
});

unsubscribe();

console.log('\n=============================================');
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================');
process.exit(failed > 0 ? 1 : 0);

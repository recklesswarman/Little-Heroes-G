import './setup_mock_env.js';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

let nativeDialogCalls = 0;
globalThis.alert = () => { nativeDialogCalls += 1; throw new Error('Unexpected alert() call'); };
globalThis.confirm = () => { nativeDialogCalls += 1; throw new Error('Unexpected confirm() call'); };
globalThis.prompt = () => { nativeDialogCalls += 1; throw new Error('Unexpected prompt() call'); };
globalThis.window.alert = globalThis.alert;
globalThis.window.confirm = globalThis.confirm;
globalThis.window.prompt = globalThis.prompt;

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

// 1. Static check: zero native alert/confirm/prompt calls in target files
const TARGET_FILES = [
  'src/views/ParentPortalView.js',
  'src/components/HouseholdLinkModal.js',
  'src/state/store.js'
];
const NATIVE_DIALOG_RE = /\b(?:window\.)?(?:alert|confirm|prompt)\s*\(/;
for (const rel of TARGET_FILES) {
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  assert.equal(NATIVE_DIALOG_RE.test(src), false, `${rel} must not contain native alert/confirm/prompt calls`);
}
console.log('PASS: Zero native alert/confirm/prompt calls in target files');

const { store } = await import('../src/state/store.js');
const {
  renderFeedbackNoticeModal,
  attachFeedbackNoticeModalListeners
} = await import('../src/components/FeedbackNoticeModal.js');
const {
  renderHouseholdLinkModal,
  setHouseholdLinkModalState,
  attachHouseholdLinkModalListeners
} = await import('../src/components/HouseholdLinkModal.js');
const {
  attachTwoTapConfirm
} = await import('../src/views/ParentPortalView.js');

const app = document.getElementById('app') || (() => {
  const el = document.createElement('div');
  el.id = 'app';
  document.body.appendChild(el);
  return el;
})();

// 2. store.showNotice() actionLabel/onAction + FeedbackNoticeModal + originView guard
{
  const state = store.getState();
  state.activeView = 'sanctuary';
  let actionTriggered = false;
  store.showNotice({
    title: 'Actionable Notice',
    message: 'Tap the button to proceed.',
    tone: 'info',
    actionLabel: 'Proceed Now',
    buttonLabel: 'Cancel',
    onAction: () => {
      actionTriggered = true;
      store.showNotice({
        title: 'Chained Notice',
        message: 'Still open after action.',
        tone: 'success'
      });
    }
  });

  const html = renderFeedbackNoticeModal();
  assert.ok(html.includes('id="feedback-notice-action-btn"'), 'Kid modal renders action button');
  assert.ok(html.includes('Proceed Now'), 'Action button renders actionLabel');
  assert.ok(html.includes('id="feedback-notice-dismiss-btn"'), 'Kid modal renders dismiss button');

  const app = document.getElementById('app');
  app.innerHTML = html;
  attachFeedbackNoticeModalListeners();
  document.getElementById('feedback-notice-action-btn').click();
  assert.equal(actionTriggered, true, 'Clicking action button runs onAction');
  assert.equal(store.getState().feedbackNotice?.title, 'Chained Notice', 'Chained notice remains visible after action');
  store.closeNotice();

  // originView guard: parent_portal notice must not render in kid views
  state.activeView = 'parent_portal';
  store.showNotice({ title: 'Parent Only', message: 'Secret', tone: 'success' });
  state.activeView = 'dashboard';
  assert.equal(renderFeedbackNoticeModal(), '', 'Parent portal notice must not leak into kid views');
  store.closeNotice();
}
console.log('PASS: FeedbackNoticeModal supports actionLabel/onAction and preserves originView guard');

// 3. buyHabitatSlot() with < 250 coins shows warning notice without alert()
{
  const state = store.getState();
  state.activeView = 'sanctuary';
  const hero = state.heroes[0];
  state.selectedHero = hero;
  hero.coins = 100;
  hero.habitatSlots = 1;
  hero.unlockedPetIds = ['rex'];

  const ok = store.buyHabitatSlot();
  assert.equal(ok, false, 'buyHabitatSlot returns false when coins < 250');
  const notice = store.getState().feedbackNotice;
  assert.ok(notice, 'buyHabitatSlot opens FeedbackNoticeModal');
  assert.equal(notice.tone, 'warning', 'buyHabitatSlot notice uses warning tone');
  assert.ok(notice.message.includes('250'), 'buyHabitatSlot notice includes 250 coin cost');
  store.closeNotice();
}
console.log('PASS: buyHabitatSlot() uses warning FeedbackNoticeModal when coins < 250');

// 4. adoptPetIntoSlot() when full opens actionable FeedbackNoticeModal without confirm()
{
  const state = store.getState();
  state.activeView = 'sanctuary';
  const hero = state.heroes[0];
  state.selectedHero = hero;
  hero.coins = 50;
  hero.habitatSlots = 1;
  hero.unlockedPetIds = ['rex'];

  store.adoptPetIntoSlot('draco');
  const notice = store.getState().feedbackNotice;
  assert.ok(notice, 'adoptPetIntoSlot opens FeedbackNoticeModal when slots are full');
  assert.ok(notice.actionLabel && notice.actionLabel.includes('250'), 'Actionable notice includes 250 coin unlock label');
  assert.equal(typeof notice.onAction, 'function', 'Actionable notice includes onAction callback');

  // Clicking action with insufficient coins chains cleanly to warning notice
  const app = document.getElementById('app');
  app.innerHTML = renderFeedbackNoticeModal();
  attachFeedbackNoticeModalListeners();
  document.getElementById('feedback-notice-action-btn').click();
  assert.equal(store.getState().feedbackNotice?.tone, 'warning', 'Insufficient coins chains to warning notice');
  assert.equal(hero.unlockedPetIds.includes('draco'), false, 'Pet not adopted without enough coins');
  store.closeNotice();

  // Clicking action with >= 250 coins unlocks slot and adopts pet
  hero.coins = 300;
  store.adoptPetIntoSlot('draco');
  app.innerHTML = renderFeedbackNoticeModal();
  attachFeedbackNoticeModalListeners();
  document.getElementById('feedback-notice-action-btn').click();
  assert.equal(hero.habitatSlots, 2, 'Habitat slot unlocked');
  assert.equal(hero.coins, 50, '250 Habit Coins deducted');
  assert.equal(hero.unlockedPetIds.includes('draco'), true, 'Pet adopted into newly unlocked slot');
  store.closeNotice();
}
console.log('PASS: adoptPetIntoSlot() uses actionable FeedbackNoticeModal and chains cleanly');

// 5. HouseholdLinkModal inline household creation form (no prompt())
{
  const state = store.getState();
  state.activeView = 'parent_portal';
  store.isParentSessionUnlocked = true;
  setHouseholdLinkModalState({ isOpen: true, isCreateOpen: false, createError: '', createSuccess: '' });
  app.innerHTML = renderHouseholdLinkModal();
  attachHouseholdLinkModalListeners();

  // Click New -> opens inline form without prompt()
  document.getElementById('household-create-fresh-btn').click();
  const formHtml = renderHouseholdLinkModal();
  assert.ok(formHtml.includes('id="household-create-form"'), 'Clicking New opens inline household creation form');
  assert.ok(formHtml.includes('id="household-create-name-input"'), 'Inline form renders name input');

  // Empty submit shows inline validation error
  app.innerHTML = formHtml;
  attachHouseholdLinkModalListeners();
  const nameInput = document.getElementById('household-create-name-input');
  nameInput.value = '   ';
  const createForm = document.getElementById('household-create-form');
  const submitEv1 = new CustomEvent('submit');
  submitEv1.preventDefault = () => {};
  createForm.dispatchEvent(submitEv1);
  const errHtml = renderHouseholdLinkModal();
  assert.ok(errHtml.includes('Please enter a household name.'), 'Empty submission renders inline validation error');

  // Valid submit creates household asynchronously and shows inline success status
  const prevCreate = store.createNewHousehold;
  store.createNewHousehold = async (name) => {
    store.state.household.name = name;
    store.state.household.syncCode = 'HERO-TEST1234';
    return { success: true, householdName: name, syncCode: 'HERO-TEST1234', offline: false, persistentLinkError: null };
  };
  try {
    app.innerHTML = errHtml;
    attachHouseholdLinkModalListeners();
    const nameInput2 = document.getElementById('household-create-name-input');
    nameInput2.value = 'The Rivera Family';
    const submitEv2 = new CustomEvent('submit');
    submitEv2.preventDefault = () => {};
    document.getElementById('household-create-form').dispatchEvent(submitEv2);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(store.getState().household.name, 'The Rivera Family', 'Inline form creates new household');
    const successHtml = renderHouseholdLinkModal();
    assert.ok(successHtml.includes('id="household-create-success"'), 'Household creation renders inline success status');
    assert.ok(successHtml.includes('The Rivera Family'), 'Inline success status includes new household name');
  } finally {
    store.createNewHousehold = prevCreate;
    setHouseholdLinkModalState({ isOpen: false, isCreateOpen: false, createError: '', createSuccess: '' });
  }
}
console.log('PASS: HouseholdLinkModal inline creation form works without prompt()');

// 6. attachTwoTapConfirm armedClass, inline Cancel, Escape, and second-tap execution
{
  const wrapper = document.createElement('div');
  const btn = document.createElement('button');
  btn.textContent = 'Sign Out';
  wrapper.appendChild(btn);

  let ran = 0;
  attachTwoTapConfirm(btn, () => { ran += 1; }, {
    windowMs: 4000,
    armedLabel: 'Tap again to confirm',
    armedClass: 'bg-error/30 border-error'
  });

  // First tap arms button, swaps label, adds armedClass, mounts Cancel
  btn.click();
  assert.equal(ran, 0, 'First tap does not execute action');
  assert.equal(btn.textContent.trim(), 'Tap again to confirm', 'First tap updates label');
  assert.ok(btn.classList.contains('border-error'), 'First tap applies armedClass');
  const cancelBtn = wrapper.children.find((c) => c.getAttribute?.('data-confirm-cancel') === '1');
  assert.ok(cancelBtn, 'Inline Cancel button mounted');

  // Clicking Cancel disarms
  cancelBtn.click();
  assert.equal(btn.textContent.trim(), 'Sign Out', 'Cancel restores original label');
  assert.equal(btn.classList.contains('border-error'), false, 'Cancel removes armedClass');

  // Re-arm and confirm on second tap
  btn.click();
  btn.click();
  assert.equal(ran, 1, 'Second tap executes action');
}
console.log('PASS: attachTwoTapConfirm supports armedClass, Cancel, and second-tap confirmation');

assert.equal(nativeDialogCalls, 0, 'Zero native browser dialogs were invoked');
console.log('ALL CHECKS PASSED: verify_no_native_dialogs.mjs');
process.exit(0);

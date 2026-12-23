/**
 * scratch/verify_step1_avatar_picker_focus_sync.mjs
 *
 * Regression test for Create Household Step 1 avatar picker UI synchronization:
 * 1. Step 1 renders data-child-row-index hooks and #landing-avatar-picker-heading
 * 2. Focusing (click or Tab) between Child 1 and Child 2 name inputs updates:
 *    - #landing-avatar-picker-heading text
 *    - [data-child-row-index] active/inactive highlight classes
 *    - .landing-select-child-btn active/inactive ring classes
 *    - .landing-avatar-btn aria-pressed, classes, and .landing-avatar-check visibility
 *    without calling store.notify() or dropping keyboard focus
 * 3. Typing in the active child's name input updates #landing-avatar-picker-heading
 *    immediately and falls back to "Child N" when blank/whitespace
 * 4. Selecting a starter avatar updates only the focused child's avatar & thumbnail
 *    without overwriting the other child
 * 5. Out-of-range data-child-index values are ignored safely
 */

import assert from 'node:assert/strict';

class LocalStorageMock {
  constructor() {
    this.data = {};
  }
  getItem(k) {
    return Object.prototype.hasOwnProperty.call(this.data, k) ? this.data[k] : null;
  }
  setItem(k, v) {
    this.data[k] = String(v);
  }
  removeItem(k) {
    delete this.data[k];
  }
  clear() {
    this.data = {};
  }
}

function makeClassList(initial = []) {
  const set = new Set(initial.filter(Boolean));
  return {
    add(...cls) {
      cls.forEach((c) => {
        if (c) set.add(c);
      });
    },
    remove(...cls) {
      cls.forEach((c) => set.delete(c));
    },
    contains(c) {
      return set.has(c);
    },
    toArray() {
      return [...set];
    }
  };
}

function makeMockEl({ id = '', value = '', attrs = {}, classes = [], children = {}, textContent = '' } = {}) {
  const listeners = {};
  const attrMap = { ...attrs };
  const classList = makeClassList(classes);
  const el = {
    id,
    value,
    disabled: false,
    textContent,
    classList,
    className: classes.join(' '),
    src: '',
    focus() {
      global.document.activeElement = el;
      el.dispatch('focus');
    },
    addEventListener(type, fn) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(fn);
    },
    dispatch(type, event = {}) {
      const fns = listeners[type] || [];
      for (const fn of fns) {
        fn({ preventDefault() {}, target: el, ...event });
      }
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(attrMap, name) ? attrMap[name] : null;
    },
    setAttribute(name, val) {
      attrMap[name] = String(val);
    },
    querySelector(sel) {
      return children[sel] || null;
    }
  };
  return el;
}

let mockElementsById = {};
let mockQueryOne = {};
let mockQueryAll = {};

global.localStorage = new LocalStorageMock();
global.window = {
  location: { hostname: 'localhost', origin: 'http://localhost:3000' },
  addEventListener: () => {},
  dispatchEvent: () => {},
  matchMedia: () => ({ matches: false }),
  speechSynthesis: { cancel: () => {}, speak: () => {}, getVoices: () => [] }
};
global.document = {
  activeElement: null,
  getElementById: (id) => mockElementsById[id] || null,
  querySelector: (sel) => mockQueryOne[sel] || null,
  querySelectorAll: (sel) => mockQueryAll[sel] || [],
  addEventListener: () => {},
  visibilityState: 'visible'
};

const { store, KID_AVATARS } = await import('../src/state/store.js');
const {
  renderLandingAuthModal,
  attachLandingAuthModalListeners,
  resetCreateHouseholdDraft
} = await import('../src/components/LandingAuthModal.js');

console.log('\n🧪 --- Running Step 1 Avatar Picker Focus Sync Tests --- 🧪\n');

const state = store.getState();
state.isAuthenticated = false;
state.isHouseholdConfigured = false;
state.householdSetupStep = 'create';
resetCreateHouseholdDraft();

// 1. Verify initial rendered HTML includes the required DOM hooks
const initialHtml = renderLandingAuthModal();
assert.ok(initialHtml.includes('data-child-row-index="0"'), 'Step 1 must render data-child-row-index="0" on child row container');
assert.ok(initialHtml.includes('id="landing-avatar-picker-heading"'), 'Step 1 must render #landing-avatar-picker-heading');
assert.ok(initialHtml.includes('Choose Starter Avatar for Child 1'), 'Initial heading must default to Child 1');
console.log('  ✅ PASS: Step 1 renders data-child-row-index and #landing-avatar-picker-heading');

// 2. Add a second child using #btn-add-setup-child so draftChildren has 2 children (activeChildAvatarIndex = 1)
const addChildBtn = makeMockEl({ id: 'btn-add-setup-child' });
mockElementsById = { 'btn-add-setup-child': addChildBtn };
mockQueryOne = {};
mockQueryAll = {};
attachLandingAuthModalListeners();
addChildBtn.dispatch('click');

const twoChildHtml = renderLandingAuthModal();
assert.ok(twoChildHtml.includes('data-child-row-index="0"'), 'Two-child Step 1 must render row 0 hook');
assert.ok(twoChildHtml.includes('data-child-row-index="1"'), 'Two-child Step 1 must render row 1 hook');
assert.ok(twoChildHtml.includes('Choose Starter Avatar for Child 2'), 'Adding sibling must activate Child 2 heading');
console.log('  ✅ PASS: Adding a sibling renders both child rows and activates Child 2');

// 3. Build interactive mock DOM for the 2-child Step 1 screen (starting with Child 2 active)
const row0 = makeMockEl({
  attrs: { 'data-child-row-index': '0' },
  classes: ['flex', 'items-center', 'gap-2', 'p-2', 'rounded-2xl', 'border-2', 'transition-all', 'bg-surface-container-low', 'border-outline-variant/60']
});
const row1 = makeMockEl({
  attrs: { 'data-child-row-index': '1' },
  classes: ['flex', 'items-center', 'gap-2', 'p-2', 'rounded-2xl', 'border-2', 'transition-all', 'bg-primary/10', 'border-primary/60']
});

const thumbImg0 = { src: KID_AVATARS[0].url };
const thumbImg1 = { src: KID_AVATARS[1].url };

const thumbBtn0 = makeMockEl({
  attrs: { 'data-select-child-index': '0' },
  classes: ['landing-select-child-btn', 'border-outline-variant']
});
const thumbBtn1 = makeMockEl({
  attrs: { 'data-select-child-index': '1' },
  classes: ['landing-select-child-btn', 'border-primary', 'ring-2', 'ring-primary/40']
});

const input0 = makeMockEl({
  id: 'input-child-name',
  value: '',
  attrs: { 'data-child-index': '0' },
  classes: ['landing-child-name-input']
});
const input1 = makeMockEl({
  id: 'input-child-name-1',
  value: '',
  attrs: { 'data-child-index': '1' },
  classes: ['landing-child-name-input']
});
const invalidInput = makeMockEl({
  id: 'input-child-name-invalid',
  value: '',
  attrs: { 'data-child-index': '99' },
  classes: ['landing-child-name-input']
});

const headingEl = makeMockEl({
  id: 'landing-avatar-picker-heading',
  textContent: 'Choose Starter Avatar for Child 2'
});

const avatarChecks = [0, 1, 2].map((i) => makeMockEl({
  classes: i === 1 ? ['landing-avatar-check'] : ['landing-avatar-check', 'hidden']
}));
const avatarBtns = [0, 1, 2].map((i) => makeMockEl({
  attrs: { 'data-avatar-url': KID_AVATARS[i].url, 'aria-pressed': i === 1 ? 'true' : 'false' },
  classes: i === 1
    ? ['landing-avatar-btn', 'border-primary', 'bg-primary/20', 'scale-105', 'shadow-md', 'ring-2', 'ring-primary/50']
    : ['landing-avatar-btn', 'border-surface-container-highest', 'bg-surface-container-high', 'hover:border-surface-bright'],
  children: { '.landing-avatar-check': avatarChecks[i] }
}));

mockElementsById = {
  'input-child-name': input0,
  'input-child-name-1': input1,
  'landing-avatar-picker-heading': headingEl
};
mockQueryOne = {
  '[data-select-child-index="0"] img': thumbImg0,
  '[data-select-child-index="1"] img': thumbImg1
};
mockQueryAll = {
  '.landing-child-name-input': [input0, input1, invalidInput],
  '[data-child-row-index]': [row0, row1],
  '.landing-select-child-btn': [thumbBtn0, thumbBtn1],
  '.landing-avatar-btn': avatarBtns
};

let notifyCount = 0;
const unsubscribe = store.subscribe(() => {
  notifyCount += 1;
});

try {
  attachLandingAuthModalListeners();

  // Focus Child 1 input (simulating mouse click or Shift+Tab)
  input0.focus();

  assert.strictEqual(notifyCount, 0, 'Focusing Child 1 input must not call store.notify()');
  assert.strictEqual(global.document.activeElement, input0, 'Focus must stay in Child 1 input');
  assert.strictEqual(headingEl.textContent, 'Choose Starter Avatar for Child 1', 'Heading must sync to Child 1 on focus');
  assert.ok(row0.classList.contains('bg-primary/10') && row0.classList.contains('border-primary/60'), 'Row 0 must have active highlight classes');
  assert.ok(!row1.classList.contains('bg-primary/10') && row1.classList.contains('bg-surface-container-low'), 'Row 1 must have inactive highlight classes');
  assert.ok(thumbBtn0.classList.contains('border-primary') && thumbBtn0.classList.contains('ring-2'), 'Thumb 0 must have active ring classes');
  assert.ok(!thumbBtn1.classList.contains('ring-2') && thumbBtn1.classList.contains('border-outline-variant'), 'Thumb 1 must have inactive border class');
  assert.strictEqual(avatarBtns[0].getAttribute('aria-pressed'), 'true', 'Avatar 0 must be pressed for Child 1');
  assert.strictEqual(avatarBtns[1].getAttribute('aria-pressed'), 'false', 'Avatar 1 must be unpressed for Child 1');
  assert.ok(!avatarChecks[0].classList.contains('hidden'), 'Avatar 0 checkmark must be visible');
  assert.ok(avatarChecks[1].classList.contains('hidden'), 'Avatar 1 checkmark must be hidden');
  console.log('  ✅ PASS: Focusing Child 1 syncs heading, row highlight, thumbnail ring, and pressed avatar without losing focus');

  // Type Maya in Child 1 input -> heading updates immediately
  input0.value = 'Maya';
  input0.dispatch('input');
  assert.strictEqual(notifyCount, 0, 'Typing in Child 1 input must not call store.notify()');
  assert.strictEqual(headingEl.textContent, 'Choose Starter Avatar for Maya', 'Heading must reflect typed Child 1 name immediately');
  console.log('  ✅ PASS: Typing in active child input updates heading immediately');

  // Focus Child 2 input (simulating Tab or click)
  input1.focus();
  assert.strictEqual(notifyCount, 0, 'Focusing Child 2 input must not call store.notify()');
  assert.strictEqual(global.document.activeElement, input1, 'Focus must stay in Child 2 input');
  assert.strictEqual(headingEl.textContent, 'Choose Starter Avatar for Child 2', 'Heading must sync to Child 2 fallback on focus');
  assert.ok(row1.classList.contains('bg-primary/10') && row1.classList.contains('border-primary/60'), 'Row 1 must have active highlight classes');
  assert.ok(!row0.classList.contains('bg-primary/10') && row0.classList.contains('bg-surface-container-low'), 'Row 0 must have inactive highlight classes');
  assert.ok(thumbBtn1.classList.contains('border-primary') && thumbBtn1.classList.contains('ring-2'), 'Thumb 1 must have active ring classes');
  assert.ok(!thumbBtn0.classList.contains('ring-2') && thumbBtn0.classList.contains('border-outline-variant'), 'Thumb 0 must have inactive border class');
  assert.strictEqual(avatarBtns[0].getAttribute('aria-pressed'), 'false', 'Avatar 0 must be unpressed for Child 2');
  assert.strictEqual(avatarBtns[1].getAttribute('aria-pressed'), 'true', 'Avatar 1 must be pressed for Child 2');
  assert.ok(avatarChecks[0].classList.contains('hidden'), 'Avatar 0 checkmark must be hidden');
  assert.ok(!avatarChecks[1].classList.contains('hidden'), 'Avatar 1 checkmark must be visible');
  console.log('  ✅ PASS: Focusing Child 2 syncs all avatar picker UI elements without losing focus');

  // Type name in Child 2, then clear to whitespace to verify fallback
  input1.value = '  Leo  ';
  input1.dispatch('input');
  assert.strictEqual(headingEl.textContent, 'Choose Starter Avatar for Leo', 'Heading must trim typed Child 2 name');
  input1.value = '   ';
  input1.dispatch('input');
  assert.strictEqual(headingEl.textContent, 'Choose Starter Avatar for Child 2', 'Blank/whitespace name must fall back to Child 2');
  input1.value = 'Leo';
  input1.dispatch('input');
  assert.strictEqual(headingEl.textContent, 'Choose Starter Avatar for Leo', 'Heading must update back to Leo');
  console.log('  ✅ PASS: Blank/whitespace child name falls back to Child N');

  // Select Avatar 2 while Child 2 is focused -> updates only Child 2
  avatarBtns[2].dispatch('click');
  assert.strictEqual(notifyCount, 0, 'Clicking starter avatar must not call store.notify()');
  assert.strictEqual(thumbImg1.src, KID_AVATARS[2].url, 'Child 2 thumbnail must update to Avatar 2');
  assert.strictEqual(thumbImg0.src, KID_AVATARS[0].url, 'Child 1 thumbnail must remain Avatar 0');
  assert.strictEqual(avatarBtns[2].getAttribute('aria-pressed'), 'true', 'Avatar 2 must be pressed');
  assert.strictEqual(avatarBtns[1].getAttribute('aria-pressed'), 'false', 'Avatar 1 must be unpressed');
  assert.ok(!avatarChecks[2].classList.contains('hidden'), 'Avatar 2 checkmark must be visible');

  // Out-of-range index focus is ignored safely
  invalidInput.focus();
  assert.strictEqual(headingEl.textContent, 'Choose Starter Avatar for Leo', 'Out-of-range focus must leave active child UI unchanged');

  // Focus back to Child 1 -> Child 1 still has Avatar 0 and Maya heading
  input0.focus();
  assert.strictEqual(headingEl.textContent, 'Choose Starter Avatar for Maya', 'Focusing back to Child 1 must restore Maya heading');
  assert.strictEqual(avatarBtns[0].getAttribute('aria-pressed'), 'true', 'Child 1 must still have Avatar 0 pressed');
  assert.strictEqual(avatarBtns[2].getAttribute('aria-pressed'), 'false', 'Avatar 2 must not be pressed for Child 1');
  assert.strictEqual(notifyCount, 0, 'All focus/typing/avatar interactions must avoid store.notify()');
  console.log('  ✅ PASS: Selecting an avatar updates only the focused child and preserves sibling state');
} finally {
  unsubscribe();
  resetCreateHouseholdDraft();
}

console.log('\n🎉 All Step 1 avatar picker focus sync checks passed!\n');
process.exit(0);

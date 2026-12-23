import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Wire a real event bus on window before importing modules that register window listeners.
const listeners = new Map();
window.addEventListener = (type, fn) => {
  if (!listeners.has(type)) listeners.set(type, new Set());
  listeners.get(type).add(fn);
};
window.removeEventListener = (type, fn) => {
  listeners.get(type)?.delete(fn);
};
window.dispatchEvent = (ev) => {
  const type = typeof ev === 'string' ? ev : ev?.type;
  const set = listeners.get(type);
  if (set) {
    for (const fn of [...set]) fn(ev);
  }
  return true;
};
if (typeof globalThis.CustomEvent !== 'function') {
  globalThis.CustomEvent = class CustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init?.detail;
    }
  };
}

const { store } = await import('../src/state/store.js');
const { renderProfileView, attachProfileListeners, resetProfileViewState } = await import('../src/views/ProfileView.js');
const {
  initParentLockModal,
  renderParentLockModal,
  attachParentLockListeners,
  closeParentModal
} = await import('../src/components/ParentLockModal.js');
const { renderParentPortalView, attachParentPortalListeners } = await import('../src/views/ParentPortalView.js');
const {
  renderOnboardingWizardModal,
  resetOnboardingWizardDraft,
  attachOnboardingWizardModalListeners
} = await import('../src/components/OnboardingWizardModal.js');

initParentLockModal();

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
    failed += 1;
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
    failed += 1;
  }
}

const root = document.createElement('div');
root.id = 'test-edit-hero-shortcut-root';

function mountHtml(html) {
  root.innerHTML = html;
  return html;
}

// Seed deterministic two-hero household in legacy PIN mode (offline)
localStorage.clear();
store.loadState();
store.completeOnboarding({ name: 'Maya', gameDifficulty: 'medium', petId: '1' });
store.completeOnboarding();
store.addHero({ name: 'Leo', role: 'Star Scout', gameDifficulty: 'easy', level: 2, switchToHero: false });
const heroMaya = store.getState().heroes.find((h) => h.name === 'Maya');
const heroLeo = store.getState().heroes.find((h) => h.name === 'Leo');
store.updateParentSettings({ pin: '2468', pinConfigured: true, pinLockEnabled: true, biometricsEnabled: false });
store.lockParentSession();
store.switchHero(heroMaya.id);
store.navigate('profile');
resetProfileViewState();

console.log('\n=== Verifying PIN-Gated Edit Hero Profile Shortcut ===');

test('1. ProfileView renders Edit Hero Profile button (shield_lock, 44px+), tier badge lock/edit hint, and Parents & Settings helper sublabel', () => {
  const html = mountHtml(renderProfileView());
  assert.ok(html.includes('id="profile-edit-hero-btn"'), 'renders #profile-edit-hero-btn');
  assert.ok(html.includes('Edit Hero Profile'), 'button displays Edit Hero Profile copy');
  assert.ok(html.includes('shield_lock'), 'button renders shield_lock icon');
  assert.ok(html.includes('min-h-[44px]'), 'button meets 44px minimum touch target');
  assert.ok(html.includes('id="profile-tier-badge"'), 'renders #profile-tier-badge');
  assert.ok(html.includes('id="profile-parent-portal-hint"'), 'renders #profile-parent-portal-hint');
  assert.ok(html.includes('Hero details, reading level &amp; safety'), 'footer helper sublabel describes hero details and safety');

  const src = fs.readFileSync('src/views/ProfileView.js', 'utf8');
  assert.ok(!/\b(?:pink|purple|fuchsia|violet|magenta|rose)-\d+/.test(src), 'ProfileView uses Explorer Color Palette without pink/purple');
});

await testAsync('2. Tapping Edit Hero Profile while locked opens ParentLockModal with routing intent; canceling clears intent and stays on Profile', async () => {
  store.lockParentSession();
  store.switchHero(heroMaya.id);
  store.navigate('profile');

  mountHtml(renderProfileView());
  attachProfileListeners();

  const editBtn = document.getElementById('profile-edit-hero-btn');
  assert.ok(editBtn, 'Edit Hero Profile button found');
  editBtn.click();
  await new Promise((r) => setTimeout(r, 20));

  const lockHtml = renderParentLockModal();
  assert.ok(lockHtml.includes('id="parent-modal-backdrop"'), 'ParentLockModal opened when locked');
  assert.deepEqual(store.getPendingParentIntent(), {
    targetAction: 'edit-hero',
    heroId: heroMaya.id,
    returnView: 'profile'
  });

  // Cancel PIN modal -> stays on Profile and clears pending intent
  closeParentModal();
  assert.equal(store.getPendingParentIntent(), null, 'canceling ParentLockModal clears pendingParentIntent');
  assert.equal(store.getState().activeView, 'profile', 'canceling keeps user on Profile');
  assert.equal(renderParentLockModal(), '', 'ParentLockModal is closed');
});

await testAsync('3. Switching heroes before unlocking clears pending routing intent', async () => {
  store.lockParentSession();
  store.switchHero(heroMaya.id);
  store.navigate('profile');

  mountHtml(renderProfileView());
  attachProfileListeners();
  document.getElementById('profile-edit-hero-btn').click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(store.getPendingParentIntent()?.heroId, heroMaya.id, 'pending intent set for Maya');

  store.switchHero(heroLeo.id);
  assert.equal(store.getPendingParentIntent(), null, 'switching heroes clears pendingParentIntent');
  closeParentModal();
});

await testAsync('4. Unlocking via PIN from Profile shortcut lands directly on Edit Kid modal for active hero and saving returns to Profile with updated data', async () => {
  store.lockParentSession();
  store.switchHero(heroMaya.id);
  store.navigate('profile');

  mountHtml(renderProfileView());
  attachProfileListeners();
  document.getElementById('profile-edit-hero-btn').click();
  await new Promise((r) => setTimeout(r, 20));

  const lockHtml = mountHtml(renderParentLockModal());
  assert.ok(lockHtml.includes('id="parent-pin-input"'), 'PIN input rendered');
  attachParentLockListeners();

  const pinInput = document.getElementById('parent-pin-input');
  pinInput.value = '2468';
  document.getElementById('parent-pin-submit').click();
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(store.isParentUnlocked(), true, 'parent session unlocked after valid PIN');
  assert.equal(store.getState().activeView, 'parent_portal', 'navigated to parent_portal');

  const portalHtml = mountHtml(renderParentPortalView());
  assert.ok(portalHtml.includes('id="edit-kid-modal-backdrop"'), 'Edit Kid modal opens immediately on unlock');
  assert.ok(portalHtml.includes('Edit Maya'), 'Edit Kid modal targets active hero Maya');
  assert.ok(portalHtml.includes('id="edit-kid-name"'), 'name field is editable');
  assert.ok(portalHtml.includes('name="edit-kid-diff"'), 'learning tier is editable');
  assert.ok(portalHtml.includes('name="edit-kid-reading"'), 'reading level is editable');
  assert.ok(portalHtml.includes('id="edit-kid-focus-habits-group"'), 'focus habits are editable');
  assert.ok(portalHtml.includes('id="edit-kid-add-interest-input"'), 'adventure interests are editable');
  assert.equal(store.getPendingParentIntent(), null, 'pending intent consumed on render');

  // Edit name and learning tier, then save -> returns to Profile with updated values
  attachParentPortalListeners();
  document.getElementById('edit-kid-name').value = 'Maya Star';
  const origQuerySelector = document.querySelector;
  document.querySelector = (sel) => {
    if (sel === 'input[name="edit-kid-diff"]:checked') return { value: 'hard', checked: true };
    return origQuerySelector(sel);
  };
  try {
    document.getElementById('edit-kid-submit-btn').click();
  } finally {
    document.querySelector = origQuerySelector;
  }
  assert.equal(store.getState().activeView, 'profile', 'saving deep-linked Edit Kid modal returns to Profile');
  assert.equal(store.getState().selectedHero.name, 'Maya Star', 'updated hero name persisted');
  assert.equal(store.getState().selectedHero.gameDifficulty, 'hard', 'updated learning tier persisted');

  const updatedProfileHtml = renderProfileView();
  assert.ok(updatedProfileHtml.includes('Maya Star'), 'Profile displays updated hero name');
  assert.ok(updatedProfileHtml.includes('Hard (7-9)'), 'Profile displays updated learning tier');
});

test('5. When parent session is already unlocked, tapping Edit Hero Profile skips PIN gate and opens Edit Kid modal immediately; canceling returns to Profile', () => {
  store.switchHero(heroLeo.id);
  store.navigate('profile');
  // Simulate an active unlocked parent session while on Profile
  store.isParentSessionUnlocked = true;
  store.touchParentActivity();
  assert.equal(store.isParentUnlocked(), true, 'parent session is already unlocked');

  let openParentModalFired = false;
  const spy = () => { openParentModalFired = true; };
  window.addEventListener('open-parent-modal', spy);
  try {
    mountHtml(renderProfileView());
    attachProfileListeners();
    document.getElementById('profile-edit-hero-btn').click();
  } finally {
    window.removeEventListener('open-parent-modal', spy);
  }

  assert.equal(openParentModalFired, false, 'skips PIN prompt when already unlocked');
  assert.equal(store.getState().activeView, 'parent_portal', 'navigated directly to parent_portal');

  const portalHtml = mountHtml(renderParentPortalView());
  assert.ok(portalHtml.includes('id="edit-kid-modal-backdrop"'), 'Edit Kid modal opens immediately');
  assert.ok(portalHtml.includes('Edit Leo'), 'Edit Kid modal targets active hero Leo');

  attachParentPortalListeners();
  document.getElementById('edit-kid-cancel-btn').click();
  assert.equal(store.getState().activeView, 'profile', 'canceling deep-linked Edit Kid modal returns to Profile');
});

test('6. Normal unlock opens Action Inbox and normal Edit Kid from Parent Portal stays in Parent Portal on cancel', () => {
  store.unlockParentSession();
  assert.equal(store.isParentUnlocked(), true, 'parent session is unlocked');
  store.navigate('parent_portal');
  const inboxHtml = mountHtml(renderParentPortalView());
  assert.ok(!inboxHtml.includes('id="edit-kid-modal-backdrop"'), 'Edit Kid modal is closed on normal unlock');
  attachParentPortalListeners();

  // Switch to Family & Habits (Kids & Household) tab
  const familyTab = document.getElementById('admin-domain-family');
  assert.ok(familyTab, 'Family & Habits tab button found');
  familyTab.click();

  mountHtml(renderParentPortalView());
  attachParentPortalListeners();
  const editKidBtn = document.querySelectorAll('.admin-edit-kid-btn').find((b) => b.getAttribute('data-kid-id') === heroLeo.id);
  assert.ok(editKidBtn, 'Parent Portal Edit Kid button found');
  editKidBtn.click();

  const openModalHtml = mountHtml(renderParentPortalView());
  assert.ok(openModalHtml.includes('id="edit-kid-modal-backdrop"'), 'Edit Kid modal opened from Parent Portal');
  attachParentPortalListeners();
  document.getElementById('edit-kid-cancel-btn').click();

  assert.equal(store.getState().activeView, 'parent_portal', 'canceling normal Edit Kid modal stays in Parent Portal');
});

test('7. OnboardingWizardModal Step 1 and Step 2 copy references Profile with parent PIN and replaces Rex coaching with companion coaching', () => {
  localStorage.clear();
  store.loadState();
  resetOnboardingWizardDraft();

  const step1Html = mountHtml(renderOnboardingWizardModal());
  assert.ok(
    step1Html.includes('Profile (parent PIN required)'),
    'Step 1 copy mentions Profile (parent PIN required)'
  );

  // Advance to Step 2
  attachOnboardingWizardModalListeners();
  const nextBtn = document.getElementById('onboarding-next-btn');
  assert.ok(nextBtn, 'Onboarding Step 1 Next button found');
  nextBtn.click();

  const step2Html = renderOnboardingWizardModal();
  assert.ok(step2Html.includes('companion coaching'), 'Step 2 refers to companion coaching');
  assert.ok(!step2Html.includes('Rex coaching'), 'Step 2 does not hardcode Rex coaching');
  assert.ok(
    step2Html.includes('Profile (parent PIN required)'),
    'Step 2 copy mentions Profile (parent PIN required)'
  );
});

test('8. Store state preserves exact 78 schema keys (pendingParentIntent is transient)', () => {
  localStorage.clear();
  store.loadState();
  assert.equal(Object.keys(store.getState()).length, 78, 'store.state preserves exact 78 keys');
});

console.log(`\nEdit Hero Profile Shortcut Summary: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);

import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { store, KID_AVATARS } from '../src/state/store.js';
import { renderProfileView, attachProfileListeners, resetProfileViewState } from '../src/views/ProfileView.js';
import { renderParentStorySheet } from '../src/views/ParentPortalView.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.message}`);
    failed += 1;
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.message}`);
    failed += 1;
  }
}

const testRoot = document.createElement('div');
testRoot.id = 'test-profile-root';
function mountAndAttach() {
  const html = renderProfileView();
  testRoot.innerHTML = html;
  return html;
}

console.log('\n=== Verifying Kid-Only Hero Passport & Parent Portal Relocation ===');

// Prepare two heroes for deterministic testing
const initialHeroes = store.getState().heroes;
if (initialHeroes.length < 2) {
  store.addHero({ name: 'Maya', role: 'Star Scout', gameDifficulty: 'easy', level: 2 });
}
const heroA = store.getState().heroes[0];
const heroB = store.getState().heroes[1];
store.switchHero(heroA.id);
resetProfileViewState();

test('1. Hero Passport shows only the 3 child-focused sections + Parents & Settings button and omits ungated adult controls', () => {
  const html = renderProfileView();
  // Present child sections
  assert.ok(html.includes('aria-label="Hero Identity"'), 'renders Hero Identity section');
  assert.ok(html.includes('aria-label="Switch Adventurer"'), 'renders Switch Adventurer section');
  assert.ok(html.includes('aria-label="Active Companion"'), 'renders Active Companion section');
  assert.ok(html.includes('aria-label="Hero Profile Themes"'), 'renders Hero Profile Themes section');
  assert.ok(html.includes('id="profile-parent-portal-btn"'), 'renders Parents & Settings button');
  assert.ok(html.includes('Parents &amp; Settings'), 'footer button displays Parents & Settings');

  // Removed adult/overloaded workflows
  assert.ok(!html.includes('id="profile-hero-name-input"'), 'no inline hero name input');
  assert.ok(!html.includes('id="profile-save-name-btn"'), 'no inline save name button');
  assert.ok(!html.includes('data-profile-difficulty='), 'no ungated difficulty tier pills');
  assert.ok(!html.includes('id="profile-add-interest-input"'), 'no ungated adventure interest input');
  assert.ok(!html.includes('id="profile-preview-story-btn"'), 'no story live preview strip');
  assert.ok(!html.includes('id="profile-preview-library-btn"'), 'no library live preview strip');
  assert.ok(!html.includes('data-story-sheet'), 'no AI Story Look card on kid screen');
});

test('2. Source contains zero blocking alert() calls and zero pink/purple Tailwind classes', () => {
  const src = fs.readFileSync('src/views/ProfileView.js', 'utf8');
  assert.ok(!/\balert\s*\(/.test(src), 'ProfileView.js must not call window.alert/alert');
  assert.ok(!/\b(?:pink|purple|fuchsia|violet|magenta|rose)-\d+/.test(src), 'ProfileView.js must not use pink or purple hues');
});

test('3. Streak 0 displays "Start your streak!" instead of hardcoded "5 Day Streak!"', () => {
  const state = store.getState();
  state.selectedHero.streak = 0;
  const htmlZero = renderProfileView();
  assert.ok(!htmlZero.includes('5 Day Streak!'), 'never falls back to 5 Day Streak!');
  assert.ok(htmlZero.includes('Start your streak!'), 'shows Start your streak! when streak is 0');

  state.selectedHero.streak = 3;
  const htmlThree = renderProfileView();
  assert.ok(htmlThree.includes('3 Day Streak!'), 'shows actual streak count when > 0');
});

test('4. Active Hero badge and Switch Adventurer card both use resolveHeroPersonalization (unset gameDifficulty + readingLevel: independent => Hard)', () => {
  const state = store.getState();
  const h = state.heroes[0];
  delete h.gameDifficulty;
  h.readingLevel = 'independent';
  delete state.selectedHero.gameDifficulty;
  state.selectedHero.readingLevel = 'independent';

  const html = renderProfileView();
  assert.ok(html.includes('Hard (7-9)'), 'Hero Identity badge shows resolved Hard (7-9)');
  assert.ok(html.includes('Hard · Lvl'), 'Switch Adventurer card shows resolved Hard tier');
});

test('5. Preset Avatars opens 9-avatar picker from KID_AVATARS and requires confirmation before replacing a custom photo', () => {
  const state = store.getState();
  const customPhoto = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';
  store.editHero(state.selectedHero.id, { avatar: customPhoto, avatarDesign: null });

  // Open Preset Avatars panel
  mountAndAttach();
  attachProfileListeners();
  const toggleBtn = document.getElementById('profile-preset-avatars-btn');
  assert.ok(toggleBtn, 'Preset Avatars toggle button exists');
  toggleBtn.click();

  const openHtml = mountAndAttach();
  attachProfileListeners();
  assert.ok(openHtml.includes('id="preset-avatar-panel"'), 'Preset Avatars panel opens');
  for (const av of KID_AVATARS) {
    assert.ok(openHtml.includes(`data-preset-avatar-id="${av.id}"`), `renders preset avatar ${av.id}`);
  }
  assert.equal(KID_AVATARS.length, 9, 'KID_AVATARS has 9 options');

  // Tap a preset avatar while custom photo is active -> must NOT overwrite yet, must show confirm bar
  const targetAv = KID_AVATARS[2];
  const optionBtn = document.querySelector(`[data-preset-avatar-id="${targetAv.id}"]`);
  assert.ok(optionBtn, 'preset avatar button found');
  optionBtn.click();

  assert.equal(store.getState().selectedHero.avatar, customPhoto, 'custom photo is NOT overwritten without confirmation');
  const confirmHtml = mountAndAttach();
  attachProfileListeners();
  assert.ok(confirmHtml.includes('id="preset-avatar-confirm-bar"'), 'confirmation bar appears for custom photo');
  assert.ok(confirmHtml.includes(`data-confirm-preset-avatar="${targetAv.id}"`), 'confirm button targets selected preset');

  // Cancel keeps custom photo
  document.querySelector('[data-cancel-preset-avatar]').click();
  assert.equal(store.getState().selectedHero.avatar, customPhoto, 'cancel keeps custom photo');

  // Re-select and confirm replaces custom photo
  mountAndAttach();
  attachProfileListeners();
  document.querySelector(`[data-preset-avatar-id="${targetAv.id}"]`).click();
  mountAndAttach();
  attachProfileListeners();
  document.querySelector('[data-confirm-preset-avatar]').click();
  assert.equal(store.getState().selectedHero.avatar, targetAv.url, 'confirm applies selected preset avatar');
});

await testAsync('6. Photo upload failure shows inline role="alert" banner and dismiss button without window.alert', async () => {
  let alertCalled = false;
  const origAlert = globalThis.alert;
  globalThis.alert = () => { alertCalled = true; };
  try {
    mountAndAttach();
    attachProfileListeners();
    const fileInput = document.getElementById('profile-avatar-file-input');
    assert.ok(fileInput, 'avatar file input exists');
    // Trigger change with a non-image file (processProfilePhoto rejects non-image types)
    fileInput.dispatchEvent({ type: 'change', target: { files: [{ type: 'application/pdf', size: 100 }] } });
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(alertCalled, false, 'window.alert was never called');
    const errHtml = mountAndAttach();
    attachProfileListeners();
    assert.ok(errHtml.includes('id="profile-upload-error-banner"'), 'inline error banner rendered');
    assert.ok(errHtml.includes('role="alert"'), 'error banner uses role="alert"');

    // Dismiss clears the error banner
    document.getElementById('profile-upload-error-dismiss-btn').click();
    const afterDismiss = renderProfileView();
    assert.ok(!afterDismiss.includes('id="profile-upload-error-banner"'), 'dismiss removes error banner');
  } finally {
    globalThis.alert = origAlert;
  }
});

await testAsync('7. Switching heroes resets open designer, preset picker, and upload error state (both via button and store.switchHero)', async () => {
  resetProfileViewState();
  // Open preset picker and trigger upload error
  mountAndAttach();
  attachProfileListeners();
  document.getElementById('profile-preset-avatars-btn').click();
  const fileInput = document.getElementById('profile-avatar-file-input');
  fileInput.dispatchEvent({ type: 'change', target: { files: [{ type: 'text/plain', size: 10 }] } });
  await new Promise((r) => setTimeout(r, 20));

  let htmlBefore = renderProfileView();
  assert.ok(htmlBefore.includes('id="preset-avatar-panel"'), 'preset panel is open before switch');
  assert.ok(htmlBefore.includes('id="profile-upload-error-banner"'), 'upload error banner is visible before switch');

  // Switch hero programmatically via store.switchHero
  store.switchHero(heroB.id);
  const htmlAfterStoreSwitch = renderProfileView();
  assert.ok(!htmlAfterStoreSwitch.includes('id="preset-avatar-panel"'), 'preset panel closed after store.switchHero');
  assert.ok(!htmlAfterStoreSwitch.includes('id="profile-upload-error-banner"'), 'upload error cleared after store.switchHero');

  // Open designer and switch back via .select-hero-btn
  mountAndAttach();
  attachProfileListeners();
  document.getElementById('profile-design-hero-btn').click();
  assert.ok(renderProfileView().includes('data-hero-designer'), 'designer open before button switch');

  mountAndAttach();
  attachProfileListeners();
  const switchToABtn = document.querySelector(`.select-hero-btn[data-hero-id="${heroA.id}"]`);
  assert.ok(switchToABtn, 'hero A switch button found');
  switchToABtn.click();
  const htmlAfterBtnSwitch = renderProfileView();
  assert.ok(!htmlAfterBtnSwitch.includes('data-hero-designer'), 'designer closed after .select-hero-btn click');
});

test('8. Active Companion card safely handles unsafe avatar URL and missing element/habitBonus', () => {
  const state = store.getState();
  const origGetAllPets = store.getAllPets;
  store.getAllPets = () => ([
    { id: '999', name: 'Mystery Sprout', avatar: 'javascript:alert(1)', element: '', habitBonus: '' }
  ]);
  const prevPetId = state.selectedHero.activePetId;
  state.selectedHero.activePetId = '999';
  try {
    const html = renderProfileView();
    assert.ok(!html.includes('javascript:alert(1)'), 'unsafe pet avatar URL is sanitized by safeImageUrl');
    assert.ok(html.includes('Explorer Companion'), 'missing pet element falls back to Explorer');
    assert.ok(html.includes('Cheerful Quest Buddy'), 'missing pet habitBonus falls back to Cheerful Quest Buddy');
  } finally {
    store.getAllPets = origGetAllPets;
    state.selectedHero.activePetId = prevPetId;
  }
});

test('9. Parents & Settings button dispatches open-parent-modal and ParentPortalView renders relocated AI Story Look controls', () => {
  let openedParentModal = false;
  const origDispatch = window.dispatchEvent;
  window.dispatchEvent = (ev) => {
    if (ev?.type === 'open-parent-modal') openedParentModal = true;
    return true;
  };
  try {
    mountAndAttach();
    attachProfileListeners();
    document.getElementById('profile-parent-portal-btn').click();
    assert.equal(openedParentModal, true, 'Parents & Settings dispatches open-parent-modal');
  } finally {
    window.dispatchEvent = origDispatch;
  }

  const sheetHtml = renderParentStorySheet(heroA);
  assert.ok(sheetHtml.includes('data-story-sheet'), 'ParentPortalView renders Story Look card');
  assert.ok(sheetHtml.includes('data-story-sheet-draw'), 'ParentPortalView renders Draw Story Look button');
  assert.ok(sheetHtml.includes(`data-story-sheet-hero-id="${heroA.id}"`), 'Story Look button targets the specific child');
});

console.log(`\nKid-Only Hero Passport Summary: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);

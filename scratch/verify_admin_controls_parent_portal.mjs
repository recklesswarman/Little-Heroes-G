// Verifies admin controls are moved out of the sticky kid TopHeader into ParentPortalView
// and that HouseholdLinkModal cannot open while the parent session is locked.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { store } from '../src/state/store.js';
import { renderTopHeader, getBuildLabel } from '../src/components/TopHeader.js';
import { initHouseholdModal, renderHouseholdLinkModal } from '../src/components/HouseholdLinkModal.js';
import { renderParentPortalView, setActiveAdminTab } from '../src/views/ParentPortalView.js';
import { setActiveSettingsSection } from '../src/views/SettingsTabPanel.js';

let failures = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures += 1;
    console.error(`  ❌ ${name}\n     ${err.message}`);
  }
}

console.log('🧪 Admin controls moved to Parent Portal');

test('TopHeader omits Household Sync, Fridge Mode, and Build SHA buttons', () => {
  const html = renderTopHeader();
  assert.ok(!html.includes('id="header-sync-btn"'), 'header-sync-btn must not render');
  assert.ok(!html.includes('id="header-fridge-btn"'), 'header-fridge-btn must not render');
  assert.ok(!html.includes('id="header-version-btn"'), 'header-version-btn must not render');
});

test('TopHeader preserves all kid-safe controls and the Parent Portal shield button', () => {
  store.completeOnboarding();
  const html = renderTopHeader();
  for (const id of [
    'header-profile-btn',
    'header-hero-hq-btn',
    'header-bedtime-btn',
    'header-points',
    'header-coins',
    'header-sound-btn',
    'header-lock-btn'
  ]) {
    assert.ok(html.includes(`id="${id}"`), `TopHeader must retain #${id}`);
  }
  assert.equal(typeof getBuildLabel, 'function', 'getBuildLabel export must remain in TopHeader.js');
});

test('TopHeader.js keeps #header-lock-btn locking the session and removes admin click listeners', () => {
  const src = fs.readFileSync(new URL('../src/components/TopHeader.js', import.meta.url), 'utf8');
  assert.ok(!src.includes('header-sync-btn'), 'no sync listener in TopHeader.js');
  assert.ok(!src.includes('header-fridge-btn'), 'no fridge listener in TopHeader.js');
  assert.ok(!src.includes('header-version-btn'), 'no version listener in TopHeader.js');
  assert.match(src, /lockBtn\.addEventListener\('click'[\s\S]*store\.lockParentSession\(\)[\s\S]*open-parent-modal/);
});

test('ParentPortalView settings tab includes Fridge Display, Reload Latest, and retains Device Link', () => {
  store.unlockParentSession();
  setActiveAdminTab('settings');
  setActiveSettingsSection('maintenance'); // fridge and reload live under Maintenance
  const html = renderParentPortalView();
  assert.ok(html.includes('id="parent-fridge-mode-btn"'), 'ParentPortalView settings must render Fridge Display button');
  assert.ok(html.includes('id="parent-reload-latest-btn"'), 'ParentPortalView settings must render Reload Latest button');
  setActiveAdminTab('kids');
  const kidsHtml = renderParentPortalView();
  assert.ok(kidsHtml.includes('id="admin-link-household-btn"'), 'ParentPortalView must retain Device Link button');
  store.lockParentSession();
});

test('open-household-modal is ignored while parent session is locked and opens when unlocked', () => {
  const windowListeners = new Map();
  window.addEventListener = (type, fn) => {
    if (!windowListeners.has(type)) windowListeners.set(type, []);
    windowListeners.get(type).push(fn);
  };
  window.dispatchEvent = (evt) => {
    const type = typeof evt === 'string' ? evt : evt?.type;
    for (const fn of windowListeners.get(type) || []) fn(evt);
    return true;
  };

  initHouseholdModal();
  store.lockParentSession();
  assert.equal(store.isParentUnlocked(), false, 'parent session starts locked');

  window.dispatchEvent(new CustomEvent('open-household-modal'));
  assert.equal(renderHouseholdLinkModal(), '', 'HouseholdLinkModal must stay closed when locked');

  store.unlockParentSession();
  assert.equal(store.isParentUnlocked(), true, 'parent session is unlocked');
  window.dispatchEvent(new CustomEvent('open-household-modal'));
  assert.ok(
    renderHouseholdLinkModal().includes('id="household-modal-backdrop"'),
    'HouseholdLinkModal must open when parent session is unlocked'
  );

  // Locking again closes/hides the modal
  store.lockParentSession();
  assert.equal(renderHouseholdLinkModal(), '', 'HouseholdLinkModal must not render once parent session locks');
});

if (failures) {
  console.error(`\n❌ ${failures} admin controls check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All admin controls Parent Portal checks passed');
process.exit(0);

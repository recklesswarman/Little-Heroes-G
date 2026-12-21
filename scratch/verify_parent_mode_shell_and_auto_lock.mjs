// Verifies dedicated Parent Mode shell, sticky top bar, Sync Status popover in Parent Mode,
// removal of kid chrome and duplicate in-page exit buttons, and auto-lock on exit / idle watch scoping.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { store } from '../src/state/store.js';
import {
  shouldHideBottomNav,
  getActiveNavTarget
} from '../src/routing/routeManifest.js';
import { renderBottomNav } from '../src/components/BottomNav.js';
import {
  renderParentTopHeader,
  attachParentTopHeaderListeners,
  setSyncStatusPopoverOpen
} from '../src/components/TopHeader.js';
import { renderAppShell } from '../src/components/AppShell.js';
import { renderParentPortalView } from '../src/views/ParentPortalView.js';
import { renderParentStudioView } from '../src/views/ParentStudioView.js';
import {
  renderHouseholdLinkModal,
  setHouseholdLinkModalState
} from '../src/components/HouseholdLinkModal.js';
import { getViewTitle } from '../src/views/viewRegistry.js';

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    failed++;
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
  }
}

console.log('🛡️ --- Verifying Dedicated Parent Mode Shell & Auto-Lock on Exit --- 🛡️');

await check('routeManifest hides BottomNav and clears activeNav for parent_portal and parent_studio', () => {
  for (const route of ['parent_portal', 'parent-portal', 'approvals', 'parent_studio', 'parent-studio']) {
    assert.equal(shouldHideBottomNav(route), true, `shouldHideBottomNav(${route}) must be true`);
    assert.equal(getActiveNavTarget(route), null, `getActiveNavTarget(${route}) must be null`);
  }

  for (const view of ['parent_portal', 'parent_studio']) {
    store.state.activeView = view;
    assert.equal(renderBottomNav(), '', `BottomNav must not render on ${view}`);
  }
});

await check('renderParentTopHeader omits all kid controls and renders parent identity, switcher, utilities, and Lock & Exit', () => {
  store.state.household = { ...store.state.household, name: 'The Rivera Family', syncCode: '' };
  store.state.activeView = 'parent_portal';
  const portalHeader = renderParentTopHeader();

  assert.ok(portalHeader.includes('id="parent-mode-header"'), 'renders #parent-mode-header');
  assert.ok(portalHeader.includes('sticky top-0'), 'header is sticky');
  assert.ok(portalHeader.includes('Parent Admin Portal'), 'shows Parent Admin Portal title');
  assert.ok(portalHeader.includes('The Rivera Family • Not linked yet'), 'shows household subtitle');
  assert.match(portalHeader, /id="parent-mode-portal-btn"[^>]*aria-current="page"/, 'Parent Portal active in switcher');
  assert.doesNotMatch(portalHeader, /id="parent-mode-studio-btn"[^>]*aria-current="page"/, '3D Studio inactive on portal');
  assert.ok(portalHeader.includes('id="header-motion-btn"'), 'renders Calm Motion toggle');
  assert.ok(portalHeader.includes('id="header-sound-btn"'), 'renders Sound toggle');
  assert.ok(portalHeader.includes('id="parent-mode-lock-exit-btn"'), 'renders Lock & Exit to Kids button');
  assert.ok(portalHeader.includes('Lock &amp; Exit to Kids'), 'renders Lock & Exit label');

  for (const kidId of [
    'header-profile-btn',
    'header-hero-hq-btn',
    'header-bedtime-btn',
    'header-currency-pill',
    'header-lock-btn'
  ]) {
    assert.ok(!portalHeader.includes(`id="${kidId}"`), `must not render kid control #${kidId}`);
  }

  // All interactive buttons enforce >=44px tap targets
  const buttonTags = portalHeader.match(/<button\b[^>]*>/g) || [];
  assert.ok(buttonTags.length >= 5, 'expected at least 5 interactive buttons in parent top bar');
  for (const tag of buttonTags) {
    assert.ok(tag.includes('min-h-[44px]'), `button must enforce min-h-[44px]: ${tag}`);
  }

  // Switching to parent_studio flips aria-current="page" to Reward Studio
  store.state.activeView = 'parent_studio';
  const studioHeader = renderParentTopHeader();
  assert.ok(studioHeader.includes('Reward Studio'), 'shows Reward Studio title');
  assert.match(studioHeader, /id="parent-mode-studio-btn"[^>]*aria-current="page"/, 'Reward Studio active in switcher');
  assert.doesNotMatch(studioHeader, /id="parent-mode-portal-btn"[^>]*aria-current="page"/, 'Parent Portal inactive on studio');
});

await check('Sync Status pill and popover remain functional in Parent Mode', () => {
  const origSyncService = store.syncService;
  try {
    store.syncService = { getSyncHealth: () => ({ mode: 'error' }) };
    store.state.activeView = 'parent_portal';
    setSyncStatusPopoverOpen(true, { notify: false });
    const html = renderParentTopHeader();
    assert.ok(html.includes('id="header-sync-status-pill"'), 'renders sync status pill in Parent Mode');
    assert.ok(html.includes('id="shell-sync-status-popover"'), 'renders sync status popover in Parent Mode');
    assert.ok(html.includes('id="shell-sync-retry-btn"'), 'renders Retry Sync action in Parent Mode popover');
    assert.match(html, /id="header-sync-status-pill"[\s\S]*?min-h-\[44px\]/, 'sync status pill is at least 44px tall');
  } finally {
    setSyncStatusPopoverOpen(false, { notify: false });
    store.syncService = origSyncService;
  }
});

await check('AppShell preserves skip link, single <main id="main-content">, and single <h1> for both parent views', () => {
  for (const [view, html] of [
    ['parent_portal', renderParentPortalView()],
    ['parent_studio', renderParentStudioView()]
  ]) {
    store.state.activeView = view;
    const shell = renderAppShell({
      mode: 'standard',
      content: html,
      pageTitle: getViewTitle(view),
      srOnlyHeading: 'auto',
      headerHtml: renderParentTopHeader(),
      navHtml: ''
    });
    assert.ok(shell.includes('data-skip-link'), `${view}: skip-to-main-content link present`);
    assert.equal((shell.match(/<main\b/gi) || []).length, 1, `${view}: exactly one <main>`);
    assert.ok(shell.includes('id="main-content"'), `${view}: main has id="main-content"`);
    assert.equal((shell.match(/<h1[\s>]/gi) || []).length, 1, `${view}: exactly one <h1>`);
  }
});

await check('src/main.js renders renderParentTopHeader and attachParentTopHeaderListeners when isParentView is true', () => {
  const mainSrc = fs.readFileSync('src/main.js', 'utf8');
  assert.ok(mainSrc.includes('isParentView ? renderParentTopHeader() : renderTopHeader()'), 'main.js swaps TopHeader for Parent Mode');
  assert.ok(mainSrc.includes('attachParentTopHeaderListeners()'), 'main.js attaches parent top header listeners');
});

await check('Switching between parent_portal and parent_studio keeps session unlocked; exiting to any kid route locks immediately and stops idle timer', () => {
  store.unlockParentSession();
  assert.equal(store.isParentUnlocked(), true, 'unlocked after unlockParentSession');
  assert.equal(store.getState().activeView, 'parent_portal');

  // Switch to 3D Studio -> stays unlocked
  store.navigate('parent_studio');
  assert.equal(store.getState().activeView, 'parent_studio');
  assert.equal(store.isParentUnlocked(), true, 'switching to parent_studio keeps session unlocked');

  // Switch back to Parent Portal -> stays unlocked
  store.navigate('parent_portal');
  assert.equal(store.getState().activeView, 'parent_portal');
  assert.equal(store.isParentUnlocked(), true, 'switching back to parent_portal keeps session unlocked');

  // Exit via store.navigate() to a kid route (shop) -> locks immediately and stops timer
  store.navigate('shop');
  assert.equal(store.getState().activeView, 'shop');
  assert.equal(store.isParentUnlocked(), false, 'leaving parent_portal for shop locks parent session');
  assert.equal(store._parentSessionTimer, null, 'idle watcher interval is cleared on exit');

  // Parent-gated HouseholdLinkModal cannot open after exit
  setHouseholdLinkModalState({ isOpen: true });
  assert.equal(renderHouseholdLinkModal(), '', 'HouseholdLinkModal must refuse to render after exiting Parent Mode');

  // Exit from parent_studio via popstate (historyMode: 'none') to dashboard -> locks immediately
  store.unlockParentSession();
  store.navigate('parent_studio');
  assert.equal(store.isParentUnlocked(), true);
  store.navigate('dashboard', { historyMode: 'none' });
  assert.equal(store.getState().activeView, 'dashboard');
  assert.equal(store.isParentUnlocked(), false, 'browser Back from parent_studio to dashboard locks parent session');
  assert.equal(store._parentSessionTimer, null, 'idle watcher interval is cleared on browser Back');
});

await check('_startParentSessionWatch only resets parentLastActivityMs on parent routes', () => {
  const listeners = new Map();
  const origAdd = window.addEventListener;
  const origSetInterval = window.setInterval;
  const origClearInterval = window.clearInterval;
  const origAddedFlag = store._parentActivityListenersAdded;

  window.addEventListener = (type, fn) => {
    listeners.set(type, fn);
  };
  window.setInterval = () => 999;
  window.clearInterval = () => {};
  store._parentActivityListenersAdded = false;

  try {
    store.unlockParentSession();
    const pointerHandler = listeners.get('pointerdown');
    assert.equal(typeof pointerHandler, 'function', 'pointerdown listener registered');

    // On parent route: activity resets parentLastActivityMs
    store.parentLastActivityMs = 1000;
    store.state.activeView = 'parent_portal';
    pointerHandler();
    assert.ok(store.parentLastActivityMs > 1000, 'activity on parent_portal resets parentLastActivityMs');

    // On kid route: activity does NOT reset parentLastActivityMs
    store.parentLastActivityMs = 2000;
    store.state.activeView = 'dashboard';
    pointerHandler();
    assert.equal(store.parentLastActivityMs, 2000, 'activity on dashboard must NOT reset parentLastActivityMs');
  } finally {
    store.lockParentSession();
    store._parentActivityListenersAdded = origAddedFlag;
    window.addEventListener = origAdd;
    window.setInterval = origSetInterval;
    window.clearInterval = origClearInterval;
  }
});

await check('attachParentTopHeaderListeners wires switcher and Lock & Exit button', () => {
  store.unlockParentSession();
  store.state.activeView = 'parent_portal';
  document.body.setMockHtml(renderParentTopHeader());
  attachParentTopHeaderListeners();

  const studioBtn = document.getElementById('parent-mode-studio-btn');
  assert.ok(studioBtn, 'studio switcher button found');
  studioBtn.click();
  assert.equal(store.getState().activeView, 'parent_studio', 'clicking 3D Studio navigates to parent_studio');
  assert.equal(store.isParentUnlocked(), true, 'session stays unlocked after clicking 3D Studio');

  document.body.setMockHtml(renderParentTopHeader());
  attachParentTopHeaderListeners();
  const lockExitBtn = document.getElementById('parent-mode-lock-exit-btn');
  assert.ok(lockExitBtn, 'Lock & Exit button found');
  lockExitBtn.click();
  assert.equal(store.isParentUnlocked(), false, 'clicking Lock & Exit locks session');
  assert.equal(store.getState().activeView, 'dashboard', 'clicking Lock & Exit returns to dashboard');
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
process.exit(failed ? 1 : 0);

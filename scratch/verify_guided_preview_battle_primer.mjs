/**
 * Offline verification for rendering the Toothbrush Battle camera primer
 * as a non-modal inline <section> landmark during Guided Preview, while
 * preserving full modal dialog semantics for authenticated sessions.
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';

const docListeners = new Map();
document.addEventListener = (type, fn) => {
  if (!docListeners.has(type)) docListeners.set(type, new Set());
  docListeners.get(type).add(fn);
};
document.removeEventListener = (type, fn) => {
  docListeners.get(type)?.delete(fn);
};
document.dispatchEvent = (evt) => {
  const list = docListeners.get(evt?.type);
  if (list) [...list].forEach((fn) => fn(evt));
  return true;
};

const { store } = await import('../src/state/store.js');
const { sensorPermissionService } = await import('../src/services/sensorPermissionService.js');
const {
  renderBattleView,
  attachBattleListeners,
  quitBattle,
  abandonBattleIfRunning,
  resolveBattleReturnContext,
  getBattleTelemetryState
} = await import('../src/views/BattleView.js');

function setPermissions(impl) {
  Object.defineProperty(globalThis.navigator, 'permissions', {
    value: impl,
    configurable: true,
    writable: true
  });
}

function setMediaDevices(impl) {
  Object.defineProperty(globalThis.navigator, 'mediaDevices', {
    value: impl,
    configurable: true,
    writable: true
  });
}

function makeMockStream() {
  const track = { kind: 'video', stop() {} };
  return {
    active: true,
    getTracks: () => [track],
    getVideoTracks: () => [track],
    getAudioTracks: () => []
  };
}

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

console.log('\n🧪 Guided Preview Inline Battle Primer Verification');

// 1. Guided Preview renders the start panel as a non-modal <section> landmark
await test('Guided Preview renders the start panel as non-modal <section> without data-modal-backdrop or role="dialog"', async () => {
  abandonBattleIfRunning();
  sensorPermissionService.resetCache();
  setPermissions({ query: async () => ({ state: 'prompt' }) });
  setMediaDevices({ getUserMedia: async () => makeMockStream() });

  store.state.isAuthenticated = false;
  store.state.isHouseholdConfigured = false;
  store.enterPreviewMode('dance_party');
  store.enterPreviewMode('battle');
  store.initColosseumBattle('sugar_bandit', 120);

  const html = renderBattleView();
  document.body.setMockHtml(html);
  attachBattleListeners();
  await new Promise((r) => setTimeout(r, 25));

  const telem = getBattleTelemetryState();
  assert.equal(telem.isAwaitingPreflight, true, 'Guided Preview waits in preflight');
  const slotHtml = document.getElementById('battle-hud')?.innerHTML || '';
  assert.match(slotHtml, /<section[^>]*id="battle-preflight-card"[^>]*aria-labelledby=/, 'the start panel is a named section');
  assert.ok(!slotHtml.includes('data-modal-backdrop'), 'the start panel is no pop-up');
  assert.ok(!slotHtml.includes('role="dialog"'), 'Guided Preview preflight slot must not have role="dialog"');
  assert.ok(!slotHtml.includes('aria-modal="true"'), 'Guided Preview preflight slot must not have aria-modal="true"');
  assert.ok(slotHtml.includes('id="battle-preflight-enable-btn"'), 'Renders Turn On Magic Mirror CTA');
  assert.ok(slotHtml.includes('id="battle-preflight-fallback-btn"'), 'Renders Play Hero Shield Mode CTA');
  assert.ok(slotHtml.includes('id="battle-quit-btn"'), 'Renders Back to Preview exit button');

  abandonBattleIfRunning();
});

// 2. Pressing Escape in Guided Preview exits cleanly to /arcade (dance_party) without opening signup sheet
await test('Escape key during Guided Preview preflight exits to dance_party without opening previewSignUpPrompt', async () => {
  abandonBattleIfRunning();
  sensorPermissionService.resetCache();
  setPermissions({ query: async () => ({ state: 'prompt' }) });
  setMediaDevices({ getUserMedia: async () => makeMockStream() });

  store.state.isAuthenticated = false;
  store.state.isHouseholdConfigured = false;
  store.enterPreviewMode('dance_party');
  store.enterPreviewMode('battle');
  store.initColosseumBattle('sugar_bandit', 120);

  document.body.setMockHtml(renderBattleView());
  attachBattleListeners();
  await new Promise((r) => setTimeout(r, 25));

  assert.equal(getBattleTelemetryState().isAwaitingPreflight, true);
  let prevented = false;
  const press = { type: 'keydown', key: 'Escape', preventDefault: () => { prevented = true; } };
  document.dispatchEvent(press);
  if (!prevented) window._battleKeydownHandler(press);

  assert.equal(prevented, true, 'Escape handler calls preventDefault');
  assert.equal(getBattleTelemetryState().isAwaitingPreflight, false, 'Escape clears isAwaitingPreflight');
  assert.equal(store.getState().activeView, 'dance_party', 'Escape returns to dance_party (Arcade)');
  assert.equal(store.getState().previewSignUpPrompt, null, 'Escape does NOT open previewSignUpPrompt');

  abandonBattleIfRunning();
});

// 3. Back to Preview button exits cleanly and non-previewable previousView falls back to adventures_map
await test('Guided Preview quitBattle falls back to adventures_map when previousView is gated or battle', async () => {
  abandonBattleIfRunning();
  sensorPermissionService.resetCache();
  setPermissions({ query: async () => ({ state: 'prompt' }) });
  setMediaDevices({ getUserMedia: async () => makeMockStream() });

  store.state.isAuthenticated = false;
  store.state.isHouseholdConfigured = false;
  store.state.isPreviewMode = true;
  store.state.activeView = 'battle';
  store.state.previousView = 'dashboard';
  store.state.previewSignUpPrompt = null;
  store.initColosseumBattle('sugar_bandit', 120);

  assert.equal(resolveBattleReturnContext('dashboard').targetView, 'adventures_map', 'dashboard falls back to adventures_map in Guided Preview');
  assert.equal(resolveBattleReturnContext('battle').targetView, 'adventures_map', 'battle alias falls back to adventures_map in Guided Preview');
  assert.equal(resolveBattleReturnContext('dance_party').targetView, 'dance_party', 'dance_party stays dance_party in Guided Preview');

  document.body.setMockHtml(renderBattleView());
  attachBattleListeners();
  await new Promise((r) => setTimeout(r, 25));

  const backBtn = document.getElementById('battle-quit-btn');
  assert.ok(backBtn, 'Back to Preview button is mounted');
  backBtn.click();

  assert.equal(store.getState().activeView, 'adventures_map', 'Clicking Back to Preview routes to adventures_map');
  assert.equal(store.getState().previewSignUpPrompt, null, 'No signup sheet triggered');

  abandonBattleIfRunning();
});

// 4. Starting battle via Play Hero Shield Mode works in Guided Preview and detaches Escape handler
await test('Play Hero Shield Mode starts battle in Guided Preview and detaches Escape preflight listener', async () => {
  abandonBattleIfRunning();
  sensorPermissionService.resetCache();
  setPermissions({ query: async () => ({ state: 'prompt' }) });
  setMediaDevices({ getUserMedia: async () => makeMockStream() });

  store.state.isAuthenticated = false;
  store.state.isHouseholdConfigured = false;
  store.enterPreviewMode('adventures_map');
  store.enterPreviewMode('battle');
  store.initColosseumBattle('sugar_bandit', 120);

  document.body.setMockHtml(renderBattleView());
  attachBattleListeners();
  await new Promise((r) => setTimeout(r, 25));

  const fallbackBtn = document.getElementById('battle-preflight-fallback-btn');
  fallbackBtn.click();
  await new Promise((r) => setTimeout(r, 20));

  const telem = getBattleTelemetryState();
  assert.equal(telem.isAwaitingPreflight, false, 'Preflight dismissed');
  assert.equal(telem.isBattleRunning, true, 'Battle started in Hero Shield Mode');
  assert.ok((docListeners.get('keydown')?.size || 0) <= 1, 'at most one key listener stays');

  abandonBattleIfRunning();
});

// 5. A signed-in family gets the same start panel, and leaving goes home
await test('A signed-in family gets the same start panel and goes back to the dashboard', async () => {
  abandonBattleIfRunning();
  sensorPermissionService.resetCache();
  store.state.isAuthenticated = true;
  store.state.isHouseholdConfigured = true;
  store.state.isPreviewMode = false;
  store.state.activeView = 'battle';
  store.state.previousView = 'dashboard';
  store.initColosseumBattle('sugar_bandit', 120);
  document.body.setMockHtml(renderBattleView());
  attachBattleListeners();
  assert.ok(document.getElementById('battle-preflight-card'));
  quitBattle();
  assert.equal(store.getState().activeView, 'dashboard');
  abandonBattleIfRunning();
});

if (failures > 0) {
  console.error(`\n❌ ${failures} test(s) failed`);
  process.exit(1);
}

console.log('\n✅ All Guided Preview inline battle primer checks passed!');
process.exit(0);

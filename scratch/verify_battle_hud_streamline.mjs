/**
 * Offline verification for streamlined active Toothbrush Battle HUD:
 * 1. Two-band #battle-top-hud + single-row #battle-bottom-dock
 * 2. Collapsible #battle-options-drawer (closed by default, toggle/close/outside-tap/Escape, no timer restart)
 * 3. Child-friendly sensor copy across camera, audio, fallback, denied, and simulation modes
 * 4. Shared return-context resolver syncing #battle-quit-btn, quitBattle(), and #colosseum-defeat-return-btn
 * 5. Single rotating caption line (Rex coach tip vs live hype caption)
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';

// Enable real window/document event dispatch in the lightweight mock DOM
// BEFORE BattleView registers its top-level 'battle-hype-start' listener.
const winListeners = new Map();
window.addEventListener = (type, fn) => {
  if (!winListeners.has(type)) winListeners.set(type, new Set());
  winListeners.get(type).add(fn);
};
window.removeEventListener = (type, fn) => {
  winListeners.get(type)?.delete(fn);
};
window.dispatchEvent = (evt) => {
  const list = winListeners.get(evt?.type);
  if (list) [...list].forEach((fn) => fn(evt));
  return true;
};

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
const {
  renderBattleView,
  attachBattleListeners,
  startBattle,
  quitBattle,
  abandonBattleIfRunning,
  resolveBattleReturnContext,
  getVisionHudCopy,
  getBattleTelemetryState
} = await import('../src/views/BattleView.js');

let failures = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

console.log('\n🪥 Streamlined Battle HUD & Options Drawer Verification');

// 1. Two-band top HUD + single-row bottom dock + closed drawer by default
test('Top HUD renders two compact bands and bottom dock renders one slim action row without villain switcher', () => {
  abandonBattleIfRunning();
  store.state.previousView = 'bedtime_story';
  const html = renderBattleView();

  const topHudMatch = html.match(/<section id="battle-top-hud"[\s\S]*?<\/section>/);
  const bottomDockMatch = html.match(/<footer id="battle-bottom-dock"[\s\S]*?<\/footer>/);
  assert.ok(topHudMatch, '#battle-top-hud exists');
  assert.ok(bottomDockMatch, '#battle-bottom-dock exists');

  const topHudHtml = topHudMatch[0];
  const bottomDockHtml = bottomDockMatch[0];

  assert.ok(topHudHtml.includes('id="battle-top-bar"'), 'Band 1 (#battle-top-bar) exists');
  assert.ok(topHudHtml.includes('id="battle-status-card"'), 'Band 2 (#battle-status-card) exists');
  assert.ok(topHudHtml.includes('id="battle-options-toggle-btn"'), 'Options trigger button exists in Band 1');
  assert.ok(topHudHtml.includes('aria-expanded="false"'), 'Options drawer is closed by default');
  assert.ok(topHudHtml.includes('id="battle-options-drawer"'), 'Battle Options drawer exists inside #battle-top-hud');

  // Drawer contains all secondary controls
  const drawerIdx = topHudHtml.indexOf('id="battle-options-drawer"');
  const pipWindowIdx = topHudHtml.indexOf('id="pip-window"');
  const drawerHtml = topHudHtml.slice(drawerIdx, pipWindowIdx);
  assert.ok(drawerHtml.includes('id="battle-video-pip-toggle"'), 'Song play/pause is inside drawer');
  assert.ok(drawerHtml.includes('id="battle-video-pip-mute"'), 'Song mute is inside drawer');
  assert.ok(drawerHtml.includes('id="rhythm-toggle-btn"'), 'Rhythm toggle is inside drawer');
  assert.ok(drawerHtml.includes('id="camera-flip-btn"'), 'Camera flip is inside drawer');
  assert.ok(drawerHtml.includes('id="vision-fallback-toggle-btn"'), 'Magic Mirror / Hero Shield toggle is inside drawer');
  assert.ok(drawerHtml.includes('id="villain-switcher-dock"'), 'Villain switcher is inside drawer');

  // Bottom dock only has active combat row (no villain switcher)
  assert.ok(bottomDockHtml.includes('id="supernova-blast-btn"'), 'BLAST! in bottom dock');
  assert.ok(bottomDockHtml.includes('id="fallback-scrub-btn"'), 'SCRUB! in bottom dock');
  assert.ok(bottomDockHtml.includes('id="battle-deflect-sweep-btn"'), 'DEFLECT & SWEEP in bottom dock');
  assert.ok(bottomDockHtml.includes('id="minty-shield-btn"'), 'SHIELD in bottom dock');
  assert.ok(!bottomDockHtml.includes('id="villain-switcher-dock"'), 'Villain switcher removed from bottom dock');
});

// 2. Child-friendly sensor copy across all modes
test('Child-friendly sensor copy contains zero internal telemetry jargon', () => {
  const cases = [
    {
      label: 'camera ready',
      args: { cameraActive: true, brushing: false, mode: 'vision', fallbackOverride: false },
      expectedStatus: 'Magic Mirror: Ready',
      expectedToggle: '🛡️ Hero Shield Mode'
    },
    {
      label: 'camera brushing',
      args: { cameraActive: true, brushing: true, mode: 'vision', fallbackOverride: false },
      expectedStatus: 'Magic Mirror: Brushing!',
      expectedToggle: '🛡️ Hero Shield Mode'
    },
    {
      label: 'audio ready',
      args: { cameraActive: false, micActive: true, micScrubbing: false, mode: 'audio', fallbackOverride: false },
      expectedStatus: 'Listening: Ready',
      expectedToggle: '📷 Turn On Magic Mirror'
    },
    {
      label: 'audio brushing',
      args: { cameraActive: false, micActive: true, micScrubbing: true, mode: 'audio', fallbackOverride: false },
      expectedStatus: 'Listening: Brushing!',
      expectedToggle: '📷 Turn On Magic Mirror'
    },
    {
      label: 'fallback mode',
      args: { cameraActive: false, micActive: false, mode: 'fallback', simulation: false, fallbackOverride: true },
      expectedStatus: 'Hero Shield Mode',
      expectedToggle: '📷 Turn On Magic Mirror'
    },
    {
      label: 'camera denied',
      args: { cameraActive: false, micActive: false, mode: 'fallback', fallbackOverride: true, errorKind: 'denied' },
      expectedStatus: 'Hero Shield Mode',
      expectedToggle: '📷 Unlock Camera'
    },
    {
      label: 'simulation mode',
      args: { cameraActive: false, micActive: false, mode: 'fallback', simulation: true, fallbackOverride: true },
      expectedStatus: 'Practice Battle',
      expectedToggle: '📷 Turn On Magic Mirror'
    }
  ];

  const bannedPattern = /AI VISION|AUDIO SENSE|Non-Camera Mode|SIMULATING BATTLE|HERO SHIELD AUTO-MODE/i;
  for (const c of cases) {
    const res = getVisionHudCopy(c.args);
    assert.equal(res.statusLabel, c.expectedStatus, `${c.label}: statusLabel`);
    assert.equal(res.toggleLabel, c.expectedToggle, `${c.label}: toggleLabel`);
    assert.doesNotMatch(res.statusLabel, bannedPattern, `${c.label}: no jargon in status`);
    assert.doesNotMatch(res.toggleLabel, bannedPattern, `${c.label}: no jargon in toggle`);
  }

  const html = renderBattleView();
  assert.doesNotMatch(html, bannedPattern, 'Rendered BattleView HTML contains zero internal sensor telemetry strings');
});

// 3. Options drawer open/close interactions without restarting battle timer
test('Options drawer opens, closes via Escape/outside-tap/close-btn, and preserves battle timer', () => {
  abandonBattleIfRunning();
  store.state.previousView = 'dashboard';
  document.body.setMockHtml(renderBattleView());
  attachBattleListeners();
  startBattle({ manualMode: true });

  const toggleBtn = document.getElementById('battle-options-toggle-btn');
  const closeBtn = document.getElementById('battle-options-close-btn');
  const drawer = document.getElementById('battle-options-drawer');
  assert.ok(toggleBtn && closeBtn && drawer, 'Drawer elements exist');
  assert.ok(drawer.classList.contains('hidden'), 'Drawer starts hidden');
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');

  const secBefore = getBattleTelemetryState().secondsRemaining;
  toggleBtn.click();
  assert.ok(!drawer.classList.contains('hidden'), 'Drawer opens on toggle click');
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
  assert.equal(getBattleTelemetryState().isBattleRunning, true, 'Battle remains running when drawer opens');
  assert.equal(getBattleTelemetryState().secondsRemaining, secBefore, 'Timer is not reset when opening drawer');

  // Escape closes drawer
  document.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault: () => {} });
  assert.ok(drawer.classList.contains('hidden'), 'Drawer closes on Escape key');
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');

  // Reopen and close via outside tap
  toggleBtn.click();
  assert.ok(!drawer.classList.contains('hidden'), 'Drawer reopens');
  const outsideNode = document.getElementById('battle-webgl-canvas');
  document.dispatchEvent({ type: 'pointerdown', target: outsideNode });
  assert.ok(drawer.classList.contains('hidden'), 'Drawer closes on outside tap');

  // Reopen and close via close button
  toggleBtn.click();
  assert.ok(!drawer.classList.contains('hidden'), 'Drawer reopens again');
  closeBtn.click();
  assert.ok(drawer.classList.contains('hidden'), 'Drawer closes via close button');

  abandonBattleIfRunning();
});

// 4. Shared return-context resolver across all four launch origins
test('Return-context resolver syncs top exit button, quitBattle(), and defeat modal across all 4 launch origins', () => {
  const origins = [
    { prev: 'dashboard', expectedTarget: 'dashboard', expectedShort: 'Quests', expectedDefeat: 'RETURN TO QUESTS' },
    { prev: 'bedtime_story', expectedTarget: 'bedtime_story', expectedShort: 'Bedtime', expectedDefeat: 'RETURN TO BEDTIME' },
    { prev: 'bedtime_sanctuary', expectedTarget: 'bedtime_story', expectedShort: 'Bedtime', expectedDefeat: 'RETURN TO BEDTIME' },
    { prev: 'quest_map', expectedTarget: 'quest_map', expectedShort: 'World Map', expectedDefeat: 'RETURN TO WORLD MAP' },
    { prev: 'world_map', expectedTarget: 'quest_map', expectedShort: 'World Map', expectedDefeat: 'RETURN TO WORLD MAP' },
    { prev: 'adventures_map', expectedTarget: 'quest_map', expectedShort: 'World Map', expectedDefeat: 'RETURN TO WORLD MAP' },
    { prev: 'hero_hq', expectedTarget: 'hero_hq', expectedShort: 'Hero HQ', expectedDefeat: 'RETURN TO HERO HQ' }
  ];

  const origNavigate = store.navigate;
  let lastNavigated = null;
  store.navigate = (view) => { lastNavigated = view; };

  try {
    for (const o of origins) {
      abandonBattleIfRunning();
      store.state.previousView = o.prev;
      const ctx = resolveBattleReturnContext(o.prev);
      assert.equal(ctx.targetView, o.expectedTarget, `${o.prev}: targetView`);
      assert.equal(ctx.shortLabel, o.expectedShort, `${o.prev}: shortLabel`);
      assert.equal(ctx.returnLabel, o.expectedDefeat, `${o.prev}: returnLabel`);

      // Top exit button label + title + non-mid-battle quit navigation
      const html = renderBattleView();
      document.body.setMockHtml(html);
      const quitBtnHtml = html.match(/<button id="battle-quit-btn"[\s\S]*?<\/button>/)?.[0] || '';
      assert.ok(quitBtnHtml.includes(`title="Return to ${o.expectedShort}"`), `${o.prev}: #battle-quit-btn title`);
      assert.ok(quitBtnHtml.includes(`>${o.expectedShort}<`), `${o.prev}: #battle-quit-btn shows ${o.expectedShort}`);
      lastNavigated = null;
      quitBattle();
      assert.equal(lastNavigated, o.expectedTarget, `${o.prev}: quitBattle() navigates to ${o.expectedTarget}`);

      // Defeat modal button label + click navigation
      store.openColosseumDefeatModal({ bossId: 'sugar_bandit', bossName: 'Sugar Bandit', bossAvatar: '🍬' });
      const defeatHtml = renderBattleView();
      document.body.setMockHtml(defeatHtml);
      attachBattleListeners();
      const defeatBtn = document.getElementById('colosseum-defeat-return-btn');
      const defeatBtnHtml = defeatHtml.match(/<button id="colosseum-defeat-return-btn"[\s\S]*?<\/button>/)?.[0] || '';
      assert.ok(defeatBtn, `${o.prev}: #colosseum-defeat-return-btn rendered`);
      assert.ok(defeatBtnHtml.includes(o.expectedDefeat), `${o.prev}: defeat button shows ${o.expectedDefeat}`);
      lastNavigated = null;
      defeatBtn.click();
      assert.equal(lastNavigated, o.expectedTarget, `${o.prev}: defeat return navigates to ${o.expectedTarget}`);
    }
  } finally {
    store.navigate = origNavigate;
    abandonBattleIfRunning();
  }
});

// 5. Single rotating caption line swaps between Rex coach tip and live hype caption
test('Single rotating caption line shows only one pill at a time for Rex tip vs live hype caption', () => {
  abandonBattleIfRunning();
  document.body.setMockHtml(renderBattleView());

  const rexStrip = document.getElementById('rex-coach-strip');
  const hypePill = document.getElementById('battle-hype-caption-pill');
  const hypeText = document.getElementById('battle-hype-caption-text');
  assert.ok(!rexStrip.classList.contains('hidden'), 'Rex coach strip visible initially');
  assert.ok(hypePill.classList.contains('hidden'), 'Hype caption pill hidden initially');

  window.dispatchEvent(new CustomEvent('battle-hype-start', { detail: { line: 'Minty mega combo!' } }));
  assert.equal(hypeText.textContent, 'Minty mega combo!');
  assert.ok(!hypePill.classList.contains('hidden'), 'Hype caption pill shown on battle-hype-start');
  assert.ok(rexStrip.classList.contains('hidden'), 'Rex coach strip hidden while hype caption is active');

  abandonBattleIfRunning();
});

if (failures > 0) {
  console.error(`\n❌ ${failures} streamlined Battle HUD check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All streamlined Battle HUD checks passed!');
process.exit(0);

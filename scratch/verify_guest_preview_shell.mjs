// Verifies the dedicated Guided Preview Shell:
// - Single sticky preview <header> replaces TopHeader + #narrow-companion-strip
// - Keeps Guest Preview badge, Calm Motion toggle, Sound toggle, Create Family Account CTA (>= 44px)
// - Persistent 3-tab preview switcher across adventures_map, battle, and dance_party
// - Zero [data-preview-gated="true"] tabs or gated header controls in Guest Preview
// - Authenticated layout (TopHeader, #narrow-companion-strip, 5-tab BottomNav) preserved when not in Guest Preview
// - Single <main id="main-content"> and skip link preserved in AppShell
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { store } from '../src/state/store.js';
import { Sound } from '../src/audio/sfx.js';
import {
  isGuestPreviewSession,
  renderPreviewBanner,
  attachPreviewBannerListeners,
  renderPreviewBottomNav,
  attachPreviewBottomNavListeners
} from '../src/components/PreviewOverlay.js';
import { renderTopHeader } from '../src/components/TopHeader.js';
import { renderBottomNav } from '../src/components/BottomNav.js';
import { renderAppShell } from '../src/components/AppShell.js';

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.message}`);
    failed++;
  }
}

console.log('\n🧭 === Guided Preview Shell Verification === 🧭\n');

// Setup Guest Preview state
store.state.isAuthenticated = false;
store.state.isHouseholdConfigured = false;
store.enterPreviewMode('adventures_map');

check('isGuestPreviewSession returns true in Guest Preview', () => {
  assert.equal(isGuestPreviewSession(store.getState()), true);
});

check('renderPreviewBanner renders a single sticky <header> with required controls and 44px targets', () => {
  const html = renderPreviewBanner();
  assert.match(html, /<header\b[^>]*id="guest-preview-banner"[^>]*class="[^"]*sticky top-0/);
  assert.ok(html.includes('Guest Preview'), 'shows Guest Preview badge');
  assert.ok(html.includes('id="header-motion-btn"'), 'shows Calm Motion toggle');
  assert.ok(html.includes('id="header-sound-btn"'), 'shows Sound toggle');
  assert.ok(html.includes('id="preview-create-account-btn"'), 'shows Create Family Account button');
  assert.ok(!html.includes('narrow-companion-strip'), 'does not render #narrow-companion-strip');
  assert.ok(!html.includes('header-profile-btn'), 'hides gated profile button');
  assert.ok(!html.includes('header-hero-hq-btn'), 'hides gated Hero HQ button');
  assert.ok(!html.includes('header-bedtime-btn'), 'hides gated bedtime button');
  assert.ok(!html.includes('header-lock-btn'), 'hides gated parent lock button');
  assert.ok(!html.includes('header-currency-pill'), 'hides zero coin badge');

  // Verify 44px minimum touch target classes on every interactive button
  for (const id of ['header-motion-btn', 'header-sound-btn', 'preview-create-account-btn']) {
    const tagMatch = html.match(new RegExp(`<button\\b[^>]*id="${id}"[^>]*>`));
    assert.ok(tagMatch, `${id} button element must exist`);
    const cls = (tagMatch[0].match(/class="([^"]*)"/) || [])[1] || '';
    assert.ok(cls.includes('min-h-[44px]') && cls.includes('min-w-[44px]'), `${id} must declare 44px min touch target`);
  }
});

check('Preview header controls toggle sound and exit preview to auth', () => {
  document.body.setMockHtml(renderPreviewBanner());
  attachPreviewBannerListeners();

  const initialMuted = Sound.isMuted();
  const soundBtn = document.getElementById('header-sound-btn');
  assert.ok(soundBtn, 'sound button mounted');
  soundBtn.click();
  assert.equal(Sound.isMuted(), !initialMuted, 'clicking sound toggle flips mute state');
  // Restore sound state
  Sound.toggleMute();

  const createBtn = document.getElementById('preview-create-account-btn');
  assert.ok(createBtn, 'create account button mounted');
  createBtn.click();
  assert.equal(store.state.isPreviewMode, false, 'Create Family Account exits preview mode');
  assert.equal(store.state.householdSetupStep, 'auth', 'Create Family Account routes to auth step');
});

check('renderPreviewBottomNav renders 3 unlocked tabs across adventures_map, battle, and dance_party', () => {
  const cases = [
    { view: 'adventures_map', activeNavId: 'quest_map', label: 'Adventures' },
    { view: 'battle', activeNavId: 'battle', label: 'Toothbrush Battle' },
    { view: 'dance_party', activeNavId: 'dance_party', label: 'Arcade' }
  ];

  for (const c of cases) {
    store.enterPreviewMode(c.view);
    const navHtml = renderPreviewBottomNav();
    assert.ok(navHtml.includes('<nav id="guest-preview-nav"'), `${c.view}: renders <nav>`);
    assert.ok(!navHtml.includes('data-preview-gated="true"'), `${c.view}: zero gated tabs`);
    assert.ok(navHtml.includes('data-preview-view="adventures_map"'), `${c.view}: has Adventures switch`);
    assert.ok(navHtml.includes('data-preview-view="battle"'), `${c.view}: has Toothbrush Battle switch`);
    assert.ok(navHtml.includes('data-preview-view="dance_party"'), `${c.view}: has Arcade switch`);
    assert.equal((navHtml.match(/class="nav-tab-btn/g) || []).length, 3, `${c.view}: exactly 3 tabs`);
    assert.match(navHtml, new RegExp(`data-nav-id="${c.activeNavId}"[^>]*aria-current="page"`), `${c.view}: highlights ${c.label}`);
  }
});

check('Clicking preview switcher tabs switches views via store.enterPreviewMode()', () => {
  store.enterPreviewMode('adventures_map');
  document.body.setMockHtml(renderPreviewBottomNav());
  attachPreviewBottomNavListeners();

  document.querySelector('[data-preview-view="battle"]').click();
  assert.equal(store.state.activeView, 'battle');
  assert.equal(store.state.isPreviewMode, true);

  document.body.setMockHtml(renderPreviewBottomNav());
  attachPreviewBottomNavListeners();
  document.querySelector('[data-preview-view="dance_party"]').click();
  assert.equal(store.state.activeView, 'dance_party');
  assert.equal(store.state.isPreviewMode, true);

  document.body.setMockHtml(renderPreviewBottomNav());
  attachPreviewBottomNavListeners();
  document.querySelector('[data-preview-view="adventures_map"]').click();
  assert.equal(store.state.activeView, 'adventures_map');
  assert.equal(store.state.isPreviewMode, true);
});

check('Guest Preview AppShell preserves single <main id="main-content"> landmark and skip link', () => {
  store.enterPreviewMode('adventures_map');
  const shellHtml = renderAppShell({
    mode: 'standard',
    content: '<h1>World Adventure Map</h1>',
    pageTitle: 'World Adventure Map',
    headerHtml: renderPreviewBanner(),
    navHtml: renderPreviewBottomNav()
  });

  assert.equal((shellHtml.match(/<main\b/g) || []).length, 1, 'exactly one <main>');
  assert.ok(shellHtml.includes('id="main-content"'), 'preserves #main-content');
  assert.ok(shellHtml.includes('data-skip-link'), 'preserves skip link');
  assert.equal((shellHtml.match(/<header\b/g) || []).length, 1, 'exactly one <header>');
  assert.equal((shellHtml.match(/<nav\b/g) || []).length, 1, 'exactly one <nav>');
});

check('main.js replaces TopHeader with PreviewBanner and BottomNav with PreviewBottomNav in Guest Preview', () => {
  const mainSrc = fs.readFileSync(path.resolve('src/main.js'), 'utf8');
  assert.ok(
    mainSrc.includes('isGuestPreview\n      ? `${previewBannerHtml}${updateReadyPromptHtml}`\n      : `${isParentView ? renderParentTopHeader() : renderTopHeader()}${updateReadyPromptHtml}`'),
    'main.js swaps headerHtml based on isGuestPreview'
  );
  assert.ok(
    /navHtml\s*[:=]\s*isGuestPreview \? renderPreviewBottomNav\(\) : \(isParentView \? '' : renderBottomNav\(\)\)/.test(mainSrc),
    'main.js swaps navHtml based on isGuestPreview'
  );
});

check('Authenticated session preserves TopHeader, #narrow-companion-strip, and 5-tab BottomNav unchanged', () => {
  store.state.isAuthenticated = true;
  store.state.isHouseholdConfigured = true;
  store.state.isPreviewMode = false;
  store.completeOnboarding?.({ save: false });
  store.state.activeView = 'dashboard';

  assert.equal(isGuestPreviewSession(store.getState()), false);
  assert.equal(renderPreviewBanner(), '', 'PreviewBanner hidden when authenticated');
  assert.equal(renderPreviewBottomNav(), '', 'PreviewBottomNav hidden when authenticated');

  const narrowHeader = renderTopHeader({ viewportWidth: 390 });
  assert.ok(narrowHeader.includes('id="header-profile-btn"'), 'TopHeader profile preserved');
  assert.ok(narrowHeader.includes('id="narrow-companion-strip"'), '#narrow-companion-strip preserved on narrow viewport');

  const navHtml = renderBottomNav();
  assert.equal((navHtml.match(/class="nav-tab-btn/g) || []).length, 5, 'Authenticated BottomNav keeps 5 tabs');
  assert.ok(navHtml.includes('data-nav-id="dashboard"'), 'Quests tab present');
  assert.ok(navHtml.includes('data-nav-id="pet_sanctuary"'), 'Sanctuary tab present');
  assert.ok(navHtml.includes('data-nav-id="shop"'), 'Shop tab present');
});

console.log(`\n=============================================================`);
console.log(`GUIDED PREVIEW SHELL TESTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================================\n`);

process.exit(failed > 0 ? 1 : 0);

// Verifies edge-to-edge safe-area viewport metadata, shared CSS tokens & @utility rules,
// and safe-area padding/clearance across chrome, overlays, drawers, and primary scrollable views.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderBottomNav, renderPreviewBottomNav } from '../src/components/BottomNav.js';
import { renderTopHeader, renderParentTopHeader } from '../src/components/TopHeader.js';
import { renderAppShell } from '../src/components/AppShell.js';
import { renderUpdateReadyPrompt } from '../src/components/UpdateReadyPrompt.js';
import { notifyUpdateReady, resetPwaUpdateStateForTest } from '../src/pwa/pwaUpdateState.js';
import { store } from '../src/state/store.js';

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

console.log('📱 Verifying Edge-to-Edge Safe-Area Tokens & Chrome Padding...\n');

const indexHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const manifestJson = JSON.parse(fs.readFileSync(new URL('../public/manifest.json', import.meta.url), 'utf8'));
const themeCss = fs.readFileSync(new URL('../src/styles/theme.css', import.meta.url), 'utf8');

check('index.html declares viewport-fit=cover and standalone iOS status bar metadata matching manifest.json', () => {
  assert.match(
    indexHtml,
    /<meta\s+name="viewport"\s+content="width=device-width,\s*initial-scale=1\.0,\s*viewport-fit=cover"\s*\/?>/i
  );
  assert.match(indexHtml, /<meta\s+name="apple-mobile-web-app-capable"\s+content="yes"\s*\/?>/i);
  assert.match(indexHtml, /<meta\s+name="apple-mobile-web-app-status-bar-style"\s+content="black-translucent"\s*\/?>/i);
  assert.match(
    indexHtml,
    new RegExp(`<meta\\s+name="theme-color"\\s+content="${manifestJson.theme_color}"\\s*/?>`, 'i')
  );
  assert.ok(
    indexHtml.includes('top:calc(16px + var(--safe-area-top, env(safe-area-inset-top, 0px)))'),
    'Reload banner toast must offset below safe-area-inset-top'
  );
});

check('src/styles/theme.css defines --safe-area-* tokens with 0px fallbacks and shared @utility rules', () => {
  for (const edge of ['top', 'right', 'bottom', 'left']) {
    assert.ok(
      themeCss.includes(`--safe-area-${edge}: env(safe-area-inset-${edge}, 0px);`),
      `Missing --safe-area-${edge} token`
    );
  }
  const requiredUtilities = [
    'pt-safe',
    'pb-safe',
    'px-safe',
    'pt-safe-parent',
    'pb-safe-nav',
    'pb-safe-5',
    'pb-safe-8',
    'pb-safe-24',
    'pb-safe-28',
    'px-safe-tight',
    'px-safe-2',
    'px-safe-3',
    'px-safe-4',
    'px-safe-5',
    'px-safe-6',
    'px-safe-8',
    'min-h-safe-16',
    'min-h-safe-18',
    'min-h-safe-20',
    'scroll-mt-safe-20',
    'scroll-mt-sticky',
    'top-safe-2',
    'left-safe-2',
    'top-safe-18',
    'top-safe-20',
    'top-safe-22',
    'right-safe-3',
    'right-safe-6'
  ];
  for (const util of requiredUtilities) {
    assert.ok(themeCss.includes(`@utility ${util} {`), `Missing @utility ${util}`);
  }
});

check('BottomNav applies bottom and horizontal safe-area padding while keeping fixed edge-to-edge surface', () => {
  store.completeOnboarding({ save: false });
  store.state.activeView = 'dashboard';
  const navHtml = renderBottomNav();
  assert.match(navHtml, /fixed bottom-0 left-0 right-0[^"]*pt-1\.5 pb-safe-nav px-safe-2/);
  assert.match(navHtml, /min-w-\[44px\] min-h-\[50px\]/);

  const prevPreview = store.state.isGuestPreview;
  store.state.isGuestPreview = true;
  store.state.activeView = 'adventures_map';
  try {
    const previewNavHtml = renderPreviewBottomNav();
    assert.match(previewNavHtml, /fixed bottom-0 left-0 right-0[^"]*pt-1\.5 pb-safe-nav px-safe-2 sm:px-safe-4/);
  } finally {
    store.state.isGuestPreview = prevPreview;
    store.state.activeView = 'dashboard';
  }
});

check('TopHeader applies top/horizontal safe-area padding and replaces fixed height with min-height', () => {
  store.state.activeView = 'dashboard';
  const headerHtml = renderTopHeader();
  assert.match(headerHtml, /px-safe-tight sm:px-safe-4 md:px-safe-8 pt-safe min-h-safe-16 sm:min-h-safe-18 md:min-h-safe-20/);
  assert.ok(!/\bh-16 sm:h-18 md:h-20\b/.test(headerHtml), 'renderTopHeader must not use fixed h-16 sm:h-18 md:h-20');

  store.state.activeView = 'parent_portal';
  const parentHeaderHtml = renderParentTopHeader();
  assert.match(parentHeaderHtml, /px-safe-3 sm:px-safe-6 pt-safe-parent pb-2\.5/);
  store.state.activeView = 'dashboard';
});

check('AppShell skip link and standard main container use safe-area offsets and clearance', () => {
  const html = renderAppShell({
    mode: 'standard',
    content: '<h1>Test</h1>',
    headerHtml: '<header></header>',
    navHtml: '<nav></nav>'
  });
  assert.match(html, /focus:top-safe-2 focus:left-safe-2/);
  assert.match(html, /<main\b[^>]*scroll-mt-sticky pb-safe/);
});

check('UpdateReadyPrompt anchors above bottom safe-area inset on kid and parent screens', () => {
  notifyUpdateReady(() => {});
  try {
    const kidHtml = renderUpdateReadyPrompt({ hasBottomNav: true });
    assert.match(kidHtml, /bottom-safe-20/);
    const parentHtml = renderUpdateReadyPrompt({ hasBottomNav: false });
    assert.match(parentHtml, /bottom-safe-4/);
  } finally {
    resetPwaUpdateStateForTest();
  }
});

check('Edge-anchored sheets and all six primary scrollable views use safe-area utilities', () => {
  const petSanctuarySrc = fs.readFileSync(new URL('../src/views/PetSanctuaryView.js', import.meta.url), 'utf8');
  assert.ok(petSanctuarySrc.includes('pb-safe-24 sm:pb-safe-28'), 'PetSanctuaryView root should use pb-safe-24 sm:pb-safe-28');
  assert.ok(
    petSanctuarySrc.includes('pb-safe-8 px-safe animate-slide-up flex flex-col max-w-2xl mx-auto lg:top-[152px] lg:bottom-24 lg:right-5 lg:left-auto lg:w-[380px] lg:max-w-[34vw] lg:max-h-none lg:rounded-3xl lg:border-2 lg:border-surface-container-highest lg:mx-0 lg:px-0 lg:pb-4'),
    'PetSanctuaryView docked wardrobe must apply mobile safe-area padding while preserving desktop lg: positioning'
  );
  assert.ok(
    petSanctuarySrc.includes('pb-safe-8 px-safe animate-slide-up flex flex-col max-w-2xl mx-auto\''),
    'PetSanctuaryView modal drawer sheet must apply pb-safe-8 px-safe'
  );

  const heroHQSrc = fs.readFileSync(new URL('../src/views/HeroHQView.js', import.meta.url), 'utf8');
  assert.ok(heroHQSrc.includes('hero-hq-container max-w-5xl mx-auto px-3 pt-3 pb-safe-28'), 'HeroHQView should use pb-safe-28');
  assert.ok(heroHQSrc.includes('rounded-t-[36px] pt-5 pb-safe-5 px-safe-5'), 'HeroHQView #hq-redecorate-panel should use pt-5 pb-safe-5 px-safe-5');

  const dashboardSrc = fs.readFileSync(new URL('../src/views/DashboardView.js', import.meta.url), 'utf8');
  assert.ok(dashboardSrc.includes('pb-safe-24'), 'Starter DashboardView should use pb-safe-24');
  assert.ok(dashboardSrc.includes('pb-safe-28'), 'Main DashboardView should use pb-safe-28');

  const storyLibrarySrc = fs.readFileSync(new URL('../src/views/StoryLibraryView.js', import.meta.url), 'utf8');
  assert.ok(storyLibrarySrc.includes('pb-safe-28'), 'StoryLibraryView should use pb-safe-28');

  const dinoWorkoutSrc = fs.readFileSync(new URL('../src/views/DinoWorkoutView.js', import.meta.url), 'utf8');
  assert.ok(dinoWorkoutSrc.includes('pb-safe-28'), 'DinoWorkoutView should use pb-safe-28');

  const dancePartySrc = fs.readFileSync(new URL('../src/views/DancePartyView.js', import.meta.url), 'utf8');
  // The Arcade hub (Games | Move) outer container; its top padding is a layout choice, the safe-area bottom padding is required.
  assert.ok(/max-w-4xl mx-auto px-4 pt-\d+ pb-safe-28/.test(dancePartySrc), 'DancePartyView arcade hub should use pb-safe-28');
  assert.ok(!/max-w-4xl mx-auto px-4 pt-\d+ pb-28/.test(dancePartySrc), 'DancePartyView arcade hub must not fall back to plain pb-28');
});

console.log(`\n=============================================`);
console.log(`SAFE-AREA CHROME VERIFICATION: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================`);
process.exit(failed > 0 ? 1 : 0);

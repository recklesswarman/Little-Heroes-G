// Automated DOM landmark, heading, skip-link, and route-announcer invariants
// for the shared AppShell wrapper and all standard/standalone views.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { renderAppShell, attachAppShellListeners, announceRouteChange, focusMainHeading, ROUTE_ANNOUNCER_ID } from '../src/components/AppShell.js';
import { renderTopHeader } from '../src/components/TopHeader.js';
import { renderBottomNav } from '../src/components/BottomNav.js';
import { renderLandingAuthModal } from '../src/components/LandingAuthModal.js';
import { LAZY_VIEW_KEYS, loadView, renderViewLoading, getViewTitle } from '../src/views/viewRegistry.js';
import { formatDocumentTitle } from '../src/routing/routeManifest.js';
import { renderDashboardView } from '../src/views/DashboardView.js';
import { store } from '../src/state/store.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

function countTag(html, tag) {
  const re = new RegExp(`<${tag}(?:\\s|>|/)`, 'gi');
  return (String(html).match(re) || []).length;
}

function assertShellInvariants(html, label) {
  const mainCount = countTag(html, 'main');
  const h1Count = countTag(html, 'h1');
  assert.equal(mainCount, 1, `${label}: expected mainCount === 1, got ${mainCount}`);
  assert.equal(h1Count, 1, `${label}: expected h1Count === 1, got ${h1Count}`);
  assert.match(html, /<main\b[^>]*\bid="main-content"[^>]*\btabindex="-1"/i, `${label}: <main> must have id="main-content" and tabindex="-1"`);
  // The one live region lives on <body> (ensureRouteAnnouncer), never inside the re-rendered shell.
  assert.ok(!html.includes(`id="${ROUTE_ANNOUNCER_ID}"`), `${label}: shell must not render its own route live region`);
  assert.ok(!/aria-live=/.test(html.replace(/<main\b[\s\S]*<\/main>/i, '')), `${label}: shell chrome must not add live regions`);
}

console.log('🧪 Running AppShell & Landmark Invariant Tests...\n');

await test('AppShell standard mode renders skip link first, single <main>, <header> and <nav>, no live region in the shell', () => {
  const html = renderAppShell({
    mode: 'standard',
    content: '<h1>Test Heading</h1><p>Body</p>',
    pageTitle: 'Test Page',
    headerHtml: renderTopHeader(),
    navHtml: renderBottomNav(),
    modalsHtml: ''
  });
  assertShellInvariants(html, 'standard shell');
  const skipIdx = html.indexOf('data-skip-link');
  const headerIdx = html.indexOf('<header');
  const mainIdx = html.indexOf('<main');
  assert.ok(skipIdx > 0 && skipIdx < headerIdx, 'skip link must appear before <header>');
  assert.ok(headerIdx < mainIdx, '<header> must appear before <main>');
  assert.match(html, /<a\b[^>]*href="#main-content"[^>]*data-skip-link[^>]*>Skip to main content<\/a>/);
  assert.match(html, /<main\b[^>]*class="[^"]*\bscroll-mt-sticky\b[^"]*"/i, 'standard shell <main> must include scroll-mt-sticky for dynamic sticky header clearance');
  assert.ok(countTag(html, 'nav') >= 1, 'BottomNav preserves its <nav> landmark');
});

await test('AppShell escapes pageTitle in sr-only <h1> and supports auto/explicit modes', () => {
  const explicitHtml = renderAppShell({
    mode: 'standalone',
    content: '<p>No heading</p>',
    pageTitle: 'Boss <script>alert(1)</script>',
    srOnlyHeading: true
  });
  assertShellInvariants(explicitHtml, 'srOnlyHeading true');
  assert.ok(!explicitHtml.includes('<script>alert(1)</script>'), 'pageTitle must be HTML-escaped');
  assert.ok(explicitHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'escaped title rendered');

  const autoWithH1 = renderAppShell({
    mode: 'standalone',
    content: '<h1>Already Present</h1>',
    pageTitle: 'Fallback',
    srOnlyHeading: 'auto'
  });
  assertShellInvariants(autoWithH1, 'srOnlyHeading auto with existing h1');
  assert.ok(!autoWithH1.includes('Fallback'), 'must not duplicate <h1> when view provides one');

  const autoWithoutH1 = renderAppShell({
    mode: 'standalone',
    content: '<h2>Subheading Only</h2>',
    pageTitle: 'Fallback Title',
    srOnlyHeading: 'auto'
  });
  assertShellInvariants(autoWithoutH1, 'srOnlyHeading auto without h1');
  assert.ok(autoWithoutH1.includes('<h1 class="sr-only">Fallback Title</h1>'));
});

await test('attachAppShellListeners intercepts skip-link click without changing location.hash', () => {
  let defaultPrevented = false;
  const callOrder = [];

  const skipEl = {
    dataset: {},
    handlers: {},
    addEventListener(type, fn) { this.handlers[type] = fn; }
  };
  const mainEl = {
    id: 'main-content',
    focus(opts) { callOrder.push(['focus', opts]); },
    scrollIntoView(opts) { callOrder.push(['scrollIntoView', opts]); }
  };
  const mockRoot = {
    querySelector(sel) {
      if (sel === '[data-skip-link]') return skipEl;
      if (sel === '#main-content') return mainEl;
      return null;
    }
  };
  const origGetById = document.getElementById;
  const origHash = window.location.hash;
  window.location.hash = '#/dashboard';
  document.getElementById = (id) => (id === 'main-content' ? mainEl : origGetById.call(document, id));
  try {
    attachAppShellListeners(mockRoot);
    assert.equal(typeof skipEl.handlers.click, 'function', 'click handler bound');
    skipEl.handlers.click({ preventDefault() { defaultPrevented = true; } });
    assert.equal(defaultPrevented, true, 'preventDefault() called');
    assert.deepEqual(
      callOrder,
      [
        ['focus', { preventScroll: true }],
        ['scrollIntoView', { block: 'start' }]
      ],
      '#main-content focused with preventScroll: true before scrollIntoView({ block: "start" })'
    );
    assert.equal(window.location.hash, '#/dashboard', 'location.hash untouched');

    // Verify fallback to plain focus() when focus options are rejected
    callOrder.length = 0;
    mainEl.focus = (opts) => {
      if (opts !== undefined) throw new TypeError('focus options unsupported');
      callOrder.push(['focus-fallback']);
    };
    skipEl.handlers.click({ preventDefault() {} });
    assert.deepEqual(
      callOrder,
      [
        ['focus-fallback'],
        ['scrollIntoView', { block: 'start' }]
      ],
      'falls back to plain main.focus() before scrollIntoView when options throw'
    );
  } finally {
    document.getElementById = origGetById;
    window.location.hash = origHash;
  }
});

await test('announceRouteChange updates the shared polite live region text', () => {
  const announcer = { id: ROUTE_ANNOUNCER_ID, textContent: '' };
  const origGetById = document.getElementById;
  const origRaf = globalThis.requestAnimationFrame;
  document.getElementById = (id) => (id === ROUTE_ANNOUNCER_ID ? announcer : origGetById.call(document, id));
  globalThis.requestAnimationFrame = (cb) => cb();
  try {
    announceRouteChange('Pet Sanctuary');
    assert.equal(announcer.textContent, 'Pet Sanctuary');
  } finally {
    document.getElementById = origGetById;
    globalThis.requestAnimationFrame = origRaf;
  }
});

await test('getViewTitle covers dashboard and all lazy view keys and matches document.title', () => {
  for (const key of ['dashboard', ...LAZY_VIEW_KEYS]) {
    const title = getViewTitle(key);
    assert.ok(title && title !== 'Little Hero Adventures', `expected specific title for ${key}, got "${title}"`);
    assert.equal(formatDocumentTitle(key), `${title} - Little Hero Adventures`, `${key}: heading/announcement title must match document.title`);
  }
});

await test('announceRouteChange creates one persistent live region on <body> and reuses it', () => {
  const created = [];
  const origCreate = document.createElement;
  const origGetById = document.getElementById;
  const origBody = document.body;
  const origRaf = globalThis.requestAnimationFrame;
  let region = null;
  document.createElement = (tag) => {
    const el = { tagName: String(tag).toUpperCase(), attrs: {}, textContent: '', setAttribute(k, v) { this.attrs[k] = String(v); } };
    created.push(el);
    return el;
  };
  document.getElementById = (id) => (id === ROUTE_ANNOUNCER_ID ? region : null);
  Object.defineProperty(document, 'body', { configurable: true, writable: true, value: { appendChild(el) { region = el; } } });
  globalThis.requestAnimationFrame = (cb) => cb();
  try {
    announceRouteChange('Hero Shop');
    announceRouteChange('Pet Sanctuary');
    assert.equal(created.length, 1, 'only one live region is ever created');
    assert.equal(region.id, ROUTE_ANNOUNCER_ID);
    assert.equal(region.attrs.role, 'status');
    assert.equal(region.attrs['aria-live'], 'polite');
    assert.equal(region.attrs['aria-atomic'], 'true');
    assert.equal(region.textContent, 'Pet Sanctuary');
  } finally {
    document.createElement = origCreate;
    document.getElementById = origGetById;
    Object.defineProperty(document, 'body', { configurable: true, writable: true, value: origBody });
    globalThis.requestAnimationFrame = origRaf;
  }
});

await test('focusMainHeading focuses the <h1> inside <main> (tabindex -1), falling back to <main>', () => {
  const calls = [];
  const heading = {
    attrs: {},
    classList: { add() {} },
    hasAttribute(k) { return k in this.attrs; },
    setAttribute(k, v) { this.attrs[k] = v; },
    focus(opts) { calls.push(['h1', opts]); }
  };
  const main = { querySelector: (sel) => (sel === 'h1' ? heading : null), focus() { calls.push(['main']); } };
  const root = { querySelector: (sel) => (sel === '#main-content' ? main : null) };
  assert.equal(focusMainHeading(root), heading);
  assert.equal(heading.attrs.tabindex, '-1');
  assert.deepEqual(calls, [['h1', { preventScroll: true }]]);

  const bareMain = { querySelector: () => null, focus() { calls.push(['main']); } };
  assert.equal(focusMainHeading({ querySelector: () => bareMain }), bareMain);
  assert.deepEqual(calls.at(-1), ['main']);
});

await test('Four target views (pet_sanctuary, bedtime_story, battle, fridge) satisfy mainCount=1 and h1Count=1', async () => {
  const petMod = await loadView('pet_sanctuary');
  const petRaw = petMod.renderPetSanctuaryView();
  assert.equal(countTag(petRaw, 'main'), 0, 'PetSanctuaryView must not render nested <main>');
  assert.equal(countTag(petRaw, 'h1'), 1, 'PetSanctuaryView must render 1 <h1>');
  assertShellInvariants(
    renderAppShell({
      mode: 'standard',
      content: petRaw,
      pageTitle: getViewTitle('pet_sanctuary'),
      srOnlyHeading: 'auto',
      headerHtml: renderTopHeader(),
      navHtml: renderBottomNav()
    }),
    'pet_sanctuary'
  );

  const bedtimeMod = await loadView('bedtime_story');
  const bedtimeRaw = bedtimeMod.renderBedtimeStoryView();
  assert.equal(countTag(bedtimeRaw, 'main'), 0, 'BedtimeStoryView must not render nested <main>');
  assert.equal(countTag(bedtimeRaw, 'h1'), 1, 'BedtimeStoryView must render 1 <h1>');
  assertShellInvariants(
    renderAppShell({
      mode: 'standard',
      content: bedtimeRaw,
      pageTitle: getViewTitle('bedtime_story'),
      srOnlyHeading: 'auto',
      headerHtml: renderTopHeader(),
      navHtml: renderBottomNav()
    }),
    'bedtime_story'
  );

  const battleMod = await loadView('battle');
  const battleRaw = battleMod.renderBattleView();
  assert.equal(countTag(battleRaw, 'main'), 0, 'BattleView must not render nested <main>');
  assertShellInvariants(
    renderAppShell({
      mode: 'standard',
      content: battleRaw,
      pageTitle: getViewTitle('battle'),
      srOnlyHeading: true,
      headerHtml: renderTopHeader(),
      navHtml: renderBottomNav()
    }),
    'battle'
  );

  const fridgeMod = await loadView('fridge');
  const fridgeFull = fridgeMod.renderFridgeDisplayView();
  assertShellInvariants(fridgeFull, 'fridge standalone empty');
  assert.match(fridgeFull, /id="fridge-display-root"/, 'Fridge retains #fridge-display-root');
  assert.match(fridgeFull, /<main\b[^>]*data-fridge-body/i, 'Fridge places data-fridge-body on shell <main>');
  assert.match(fridgeFull, /data-skip-link/, 'Fridge includes skip link because header controls exist');

  // Verify all Fridge body states (empty, daytime, evening, night) guarantee h1Count=1 on partial refresh
  const sampleSnap = {
    today: '2026-11-23',
    bedtimeHour: 20,
    heroes: [{ id: '1', name: 'Leo', stars: 10, streak: 3, done: 1, total: 2, chores: [{ title: 'Brush teeth', status: 'done' }] }],
    events: [],
    meals: null,
    weather: null,
    extras: { sun: { sunset: '17:00' } },
    challenge: null,
    familyDone: 0,
    familyTotal: 2
  };
  assert.equal(countTag(fridgeMod.renderFridgeBody(null), 'h1'), 1, 'fridge empty state h1Count=1');
  assert.equal(countTag(fridgeMod.renderFridgeBody(sampleSnap, { now: new Date(2026, 10, 23, 10, 0) }), 'h1'), 1, 'fridge daytime h1Count=1');
  assert.equal(countTag(fridgeMod.renderFridgeBody(sampleSnap, { now: new Date(2026, 10, 23, 17, 30) }), 'h1'), 1, 'fridge evening h1Count=1');
  assert.equal(countTag(fridgeMod.renderFridgeBody(sampleSnap, { now: new Date(2026, 10, 23, 21, 0) }), 'h1'), 1, 'fridge night h1Count=1');
});

await test('Loading cards and all LandingAuthModal steps satisfy mainCount=1 and h1Count=1', () => {
  const loadingHtml = renderAppShell({
    mode: 'standalone',
    content: renderViewLoading('fridge'),
    pageTitle: getViewTitle('fridge'),
    srOnlyHeading: true,
    showSkipLink: false
  });
  assertShellInvariants(loadingHtml, 'fridge loading card');

  const standardLoadingHtml = renderAppShell({
    mode: 'standard',
    content: renderViewLoading('shop'),
    pageTitle: getViewTitle('shop'),
    srOnlyHeading: true,
    headerHtml: renderTopHeader(),
    navHtml: renderBottomNav()
  });
  assertShellInvariants(standardLoadingHtml, 'standard loading card');

  const origStep = store.state.householdSetupStep;
  const origAuth = store.state.isAuthenticated;
  const origConfig = store.state.isHouseholdConfigured;
  try {
    store.state.isAuthenticated = false;
    store.state.isHouseholdConfigured = false;
    for (const step of ['auth', 'choice', 'create', 'join']) {
      store.state.householdSetupStep = step;
      const authHtml = renderAppShell({
        mode: 'standalone',
        content: renderLandingAuthModal(),
        pageTitle: 'Little Hero Adventures',
        srOnlyHeading: 'auto',
        showSkipLink: false
      });
      assertShellInvariants(authHtml, `LandingAuthModal step=${step}`);
    }
  } finally {
    store.state.householdSetupStep = origStep;
    store.state.isAuthenticated = origAuth;
    store.state.isHouseholdConfigured = origConfig;
  }
});

await test('All standard views satisfy mainCount=1 and h1Count=1 when wrapped in AppShell', async () => {
  const dashboardHtml = renderAppShell({
    mode: 'standard',
    content: renderDashboardView(),
    pageTitle: getViewTitle('dashboard'),
    srOnlyHeading: 'auto',
    headerHtml: renderTopHeader(),
    navHtml: renderBottomNav()
  });
  assertShellInvariants(dashboardHtml, 'dashboard');

  const viewRenderers = [
    ['world_map', 'renderWorldAdventureMapView'],
    ['dino_workout', 'renderDinoWorkoutView'],
    ['shop', 'renderShopView'],
    ['dance_party', 'renderDancePartyView'],
    ['profile', 'renderProfileView'],
    ['hero_hq', 'renderHeroHQView'],
    ['parent_portal', 'renderParentPortalView'],
    ['letter_sounds', 'renderLetterSoundsView'],
    ['math_lab', 'renderMathLabView'],
    ['story_library', 'renderStoryLibraryView']
  ];

  for (const [key, fnName] of viewRenderers) {
    const mod = await loadView(key);
    const raw = mod[fnName]();
    assert.equal(countTag(raw, 'main'), 0, `${key} must not contain nested <main>`);
    const wrapped = renderAppShell({
      mode: 'standard',
      content: raw,
      pageTitle: getViewTitle(key),
      srOnlyHeading: 'auto',
      headerHtml: renderTopHeader(),
      navHtml: renderBottomNav()
    });
    assertShellInvariants(wrapped, key);
  }
});

await test('src/main.js routes all render branches through renderAppShell and gates focus on isViewChange', () => {
  const main = readFileSync('src/main.js', 'utf8');
  assert.match(main, /import \{ renderAppShell, attachAppShellListeners, announceRouteChange, focusMainHeading, ensureRouteAnnouncer \} from '\.\/components\/AppShell\.js';/);
  assert.ok(!main.includes('<main class="flex-1 w-full max-w-7xl mx-auto">'), 'inline <main> removed from main.js');
  assert.ok(main.includes('transition.updateCallbackDone'), 'post-transition focus waits for startViewTransition DOM update');
  assert.ok(main.includes('if (savedFocusedField)'), 'in-view focus preservation takes precedence');
  assert.ok(main.includes('if (isViewChange)'), 'route focus/announcement gated on isViewChange');
  assert.ok(/if \(isModalOpen\(\)\) return;\s*focusMainHeading\(document\)/.test(main), 'route focus skipped while a modal is open');
  assert.ok(main.includes('const focusRoute = routeFocusAwaitingView === key;'), 'a lazy screen only takes focus when the user navigated to it (not on first load)');
  assert.ok(!/document\.title\s*=/.test(main), 'main.js never sets document.title (the store/route manifest owns it)');
  assert.ok(main.includes('ensureRouteAnnouncer();'), 'live region exists before the first route change');
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
process.exit(failed ? 1 : 0);

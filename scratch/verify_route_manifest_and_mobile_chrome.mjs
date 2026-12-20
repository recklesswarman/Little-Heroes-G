// Verifies centralized route manifest, History API & document.title sync,
// BottomNav hide/active rules, TopHeader aria-current & compact mobile chrome.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  ROUTE_MANIFEST,
  APP_TITLE_SUFFIX,
  resolveRouteEntry,
  resolveCanonicalView,
  formatDocumentTitle,
  shouldHideBottomNav,
  getActiveNavTarget,
  getBasePath,
  buildRouteUrl,
  resolveRouteFromLocation
} from '../src/routing/routeManifest.js';
import { LAZY_VIEW_KEYS } from '../src/views/viewRegistry.js';
import { FRIDGE_VIEW_NAMES } from '../src/views/fridgeViewNames.js';
import { store } from '../src/state/store.js';
import { renderBottomNav } from '../src/components/BottomNav.js';
import { renderTopHeader } from '../src/components/TopHeader.js';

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

console.log('🧭 Verifying Route Manifest, History Sync & Compact Mobile Chrome...\n');

// 1. Manifest completeness
check('ROUTE_MANIFEST covers dashboard and all 15 lazy views in viewRegistry.js', () => {
  const manifestIds = new Set(ROUTE_MANIFEST.map((r) => r.id));
  assert.equal(ROUTE_MANIFEST.length, 16, 'Expected exactly 16 canonical views');
  assert.ok(manifestIds.has('dashboard'), 'Manifest must include dashboard');
  for (const key of LAZY_VIEW_KEYS) {
    assert.ok(manifestIds.has(key), `Manifest missing lazy view "${key}"`);
  }
  const uniquePaths = new Set(ROUTE_MANIFEST.map((r) => r.path));
  assert.equal(uniquePaths.size, 16, 'Every canonical view must have a unique path');
  const uniqueTitles = new Set(ROUTE_MANIFEST.map((r) => r.title));
  assert.equal(uniqueTitles.size, 16, 'Every canonical view must have a distinct title');
});

// 2. Path & shortcut resolution (root + GH Pages + hash fallback)
check('resolveRouteFromLocation resolves /, all 16 canonical paths, and legacy shortcuts', () => {
  assert.equal(resolveRouteFromLocation('/', ''), 'dashboard');
  assert.equal(resolveRouteFromLocation('/index.html', ''), 'dashboard');
  assert.equal(resolveRouteFromLocation('/Little-Heroes-G/', ''), 'dashboard');

  for (const entry of ROUTE_MANIFEST) {
    assert.equal(resolveRouteFromLocation(entry.path, ''), entry.id, `Canonical path ${entry.path}`);
    assert.equal(
      resolveRouteFromLocation(`/Little-Heroes-G${entry.path === '/' ? '/' : entry.path}`, ''),
      entry.id,
      `GH Pages canonical path ${entry.path}`
    );
    if (entry.path !== '/') {
      assert.equal(
        resolveRouteFromLocation('/Little-Heroes-G/', `#${entry.path.slice(1)}`),
        entry.id,
        `GH Pages 404 hash fallback for ${entry.path}`
      );
    }
  }

  // Five legacy shortcuts
  assert.equal(resolveRouteFromLocation('/fridge', ''), 'fridge');
  assert.equal(resolveRouteFromLocation('/approvals', ''), 'parent_portal');
  assert.equal(resolveRouteFromLocation('/learn', ''), 'world_map');
  assert.equal(resolveRouteFromLocation('/boost', ''), 'battle');
  assert.equal(resolveRouteFromLocation('/teamwork-preview', ''), 'dance_party');
  assert.equal(resolveRouteFromLocation('/Little-Heroes-G/', '#teamwork-preview'), 'dance_party');
  assert.equal(resolveRouteFromLocation('/Little-Heroes-G/', '#/approvals'), 'parent_portal');
  assert.equal(resolveRouteFromLocation('/pet', ''), 'pet_sanctuary');
  assert.equal(resolveRouteFromLocation('/Little-Heroes-G/pet', ''), 'pet_sanctuary');
  assert.equal(resolveRouteFromLocation('/Little-Heroes-G/', '#pet'), 'pet_sanctuary');
  assert.equal(resolveRouteFromLocation('/pet_detail', ''), 'pet_sanctuary');
  assert.equal(resolveRouteFromLocation('/pet-detail', ''), 'pet_sanctuary');
  assert.equal(resolveRouteFromLocation('/unknown-path-xyz', ''), null);
});

check('buildRouteUrl preserves GitHub Pages base path and query string while stripping route hash', () => {
  assert.equal(getBasePath('/Little-Heroes-G/shop'), '/Little-Heroes-G');
  assert.equal(getBasePath('/shop'), '');
  assert.equal(
    buildRouteUrl('shop', { pathname: '/Little-Heroes-G/', search: '?sync=abc' }),
    '/Little-Heroes-G/shop?sync=abc'
  );
  assert.equal(
    buildRouteUrl('dashboard', { pathname: '/Little-Heroes-G/shop', search: '' }),
    '/Little-Heroes-G/'
  );
  assert.equal(
    buildRouteUrl('world_map', { pathname: '/', search: '?tab=island' }),
    '/map?tab=island'
  );
});

// 3. History push/replace/none & document.title sync via store.navigate()
check('store.navigate() updates document.title and pushes/replaces history without duplicates on popstate', () => {
  const pushCalls = [];
  const replaceCalls = [];
  const origHistory = window.history;
  const origLocation = window.location;

  const mockLocation = { pathname: '/', search: '', hash: '' };
  window.location = mockLocation;
  window.history = {
    pushState(state, title, url) {
      pushCalls.push({ state, title, url });
      const u = new URL(url, 'http://localhost');
      mockLocation.pathname = u.pathname;
      mockLocation.search = u.search;
      mockLocation.hash = u.hash;
    },
    replaceState(state, title, url) {
      replaceCalls.push({ state, title, url });
      const u = new URL(url, 'http://localhost');
      mockLocation.pathname = u.pathname;
      mockLocation.search = u.search;
      mockLocation.hash = u.hash;
    }
  };

  try {
    store.state.activeView = 'dashboard';
    store.navigate('dashboard', { historyMode: 'replace' });
    assert.equal(document.title, `Daily Quests - ${APP_TITLE_SUFFIX}`);
    assert.equal(replaceCalls.length, 1);
    assert.equal(pushCalls.length, 0);

    store.navigate('quest_map');
    assert.equal(document.title, `World Adventure Map - ${APP_TITLE_SUFFIX}`);
    assert.equal(pushCalls.at(-1).url, '/map');

    store.navigate('shop');
    assert.equal(document.title, `Hero Shop - ${APP_TITLE_SUFFIX}`);
    assert.equal(pushCalls.at(-1).url, '/shop');

    store.navigate('hero_hq');
    assert.equal(document.title, `Hero HQ - ${APP_TITLE_SUFFIX}`);
    assert.equal(pushCalls.at(-1).url, '/hero-hq');

    store.navigate('bedtime_sanctuary');
    assert.equal(document.title, `Bedtime Sanctuary - ${APP_TITLE_SUFFIX}`);
    assert.equal(pushCalls.at(-1).url, '/bedtime');

    const pushCountBeforePopstate = pushCalls.length;
    store.navigate('world_map', { historyMode: 'none' });
    assert.equal(document.title, `World Adventure Map - ${APP_TITLE_SUFFIX}`);
    assert.equal(pushCalls.length, pushCountBeforePopstate, 'popstate navigation must not push duplicate history');
  } finally {
    window.history = origHistory;
    window.location = origLocation;
  }
});

// 4. Parent lock guard replaces URL with dashboard and opens modal
check('Locked parent_portal navigation blocks entry, replaces URL with /, and dispatches open-parent-modal', () => {
  const replaceCalls = [];
  const events = [];
  const origHistory = window.history;
  const origLocation = window.location;
  const origDispatch = window.dispatchEvent;

  window.location = { pathname: '/approvals', search: '', hash: '' };
  window.history = {
    pushState() {},
    replaceState(state, title, url) {
      replaceCalls.push({ state, title, url });
    }
  };
  window.dispatchEvent = (evt) => {
    events.push(evt?.type);
    return true;
  };

  try {
    store.lockParentSession();
    store.state.activeView = 'shop';
    store.navigate('parent_portal', { historyMode: 'none' });
    assert.equal(resolveCanonicalView(store.state.activeView), 'dashboard');
    assert.equal(replaceCalls.at(-1)?.url, '/');
    assert.equal(document.title, formatDocumentTitle('dashboard'));
    assert.ok(events.includes('open-parent-modal'), 'open-parent-modal must be dispatched');
  } finally {
    window.history = origHistory;
    window.location = origLocation;
    window.dispatchEvent = origDispatch;
  }
});

// 4b. Back/Forward into the portal asks for a fresh PIN even while the session is unlocked
check('Back/Forward (popstate) into parent_portal locks the session and asks for the PIN again', () => {
  const events = [];
  const origHistory = window.history;
  const origLocation = window.location;
  const origDispatch = window.dispatchEvent;

  window.location = { pathname: '/parent-portal', search: '', hash: '' };
  window.history = { pushState() {}, replaceState() {} };
  window.dispatchEvent = (evt) => {
    events.push(evt?.type);
    return true;
  };

  try {
    store.state.activeView = 'shop';
    store.isParentSessionUnlocked = true; // parent left the portal via the bottom nav
    store.navigate('parent_portal', { historyMode: 'none' });
    assert.equal(store.isParentUnlocked(), false, 'history navigation must lock the parent session');
    assert.equal(resolveCanonicalView(store.state.activeView), 'dashboard', 'portal must not open from history');
    assert.ok(events.includes('open-parent-modal'), 'PIN modal must be requested');

    // A popstate that stays inside the portal (e.g. an in-page #anchor) must not lock it.
    events.length = 0;
    store.isParentSessionUnlocked = true;
    store.state.activeView = 'parent_portal';
    store.navigate('parent_portal', { historyMode: 'none' });
    assert.equal(store.isParentUnlocked(), true, 'staying in the portal keeps the session');
    assert.equal(store.state.activeView, 'parent_portal');
    assert.ok(!events.includes('open-parent-modal'));

    // The in-app unlock path (default push) still opens the portal directly.
    store.state.activeView = 'dashboard';
    store.navigate('parent_portal');
    assert.equal(store.state.activeView, 'parent_portal');
  } finally {
    store.lockParentSession();
    store.state.activeView = 'dashboard';
    window.history = origHistory;
    window.location = origLocation;
    window.dispatchEvent = origDispatch;
  }
});

check('main.js re-syncs URL and title after each render for screens changed without navigate()', () => {
  const main = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const renderAppBody = main.slice(main.indexOf('function renderApp('), main.indexOf('function _renderAppInternal('));
  assert.ok(renderAppBody.includes('syncUrlAndTitleWithView()'), 'renderApp must call syncUrlAndTitleWithView()');
  assert.match(main, /function syncUrlAndTitleWithView\(\)[\s\S]*?_syncBrowserRoute\(activeView, \{ historyMode: 'replace' \}\)/);
});

// 5. BottomNav hide rules and active tab indicators
check('BottomNav hides on all battle aliases and fridge views', () => {
  const hiddenViews = ['battle', 'ar_battle', 'dental_battle', 'boost', '/boost', ...FRIDGE_VIEW_NAMES];
  for (const v of hiddenViews) {
    assert.equal(shouldHideBottomNav(v), true, `shouldHideBottomNav(${v}) must be true`);
    store.state.activeView = v;
    assert.equal(renderBottomNav(), '', `BottomNav must return empty string on ${v}`);
  }
});

check('Every non-battle, non-fridge canonical view has exactly one aria-current="page" across BottomNav + TopHeader', () => {
  store.completeOnboarding({ save: false });
  store.unlockParentSession();
  try {
    for (const entry of ROUTE_MANIFEST) {
      if (entry.hideBottomNav) continue;
      store.state.activeView = entry.id;
      const navHtml = renderBottomNav();
      const headerHtml = renderTopHeader();
      const navMatches = navHtml.match(/aria-current="page"/g) || [];
      const headerMatches = headerHtml.match(/aria-current="page"/g) || [];
      assert.equal(
        navMatches.length + headerMatches.length,
        1,
        `View "${entry.id}" expected 1 aria-current="page" indicator, got nav=${navMatches.length}, header=${headerMatches.length}`
      );
      const target = getActiveNavTarget(entry.id);
      if (target.region === 'bottom') {
        assert.match(navHtml, new RegExp(`data-nav-id="${target.id}"[^>]*aria-current="page"`));
      } else {
        assert.match(headerHtml, new RegExp(`id="${target.id}"[^>]*aria-current="page"`));
      }
    }

    // Verify letters / letter_sounds / math_lab / story_library highlight Map tab and clear header highlights
    for (const v of ['letters', 'letter_sounds', 'math_lab', 'story_library']) {
      store.state.activeView = v;
      const navHtml = renderBottomNav();
      const headerHtml = renderTopHeader();
      assert.match(navHtml, /data-nav-id="quest_map"[^>]*aria-current="page"/, `${v} should highlight Map tab`);
      assert.ok(!headerHtml.includes('aria-current="page"'), `${v} should clear header highlights`);
    }

    // Verify bedtime_sanctuary / bedtime_story highlight #header-bedtime-btn
    for (const v of ['bedtime_sanctuary', 'bedtime_story']) {
      store.state.activeView = v;
      const headerHtml = renderTopHeader();
      assert.match(headerHtml, /id="header-bedtime-btn"[^>]*aria-current="page"/, `${v} should highlight #header-bedtime-btn`);
    }

    // Verify profile highlights #header-profile-btn and clears bottom tab highlights
    store.state.activeView = 'profile';
    const profileHeaderHtml = renderTopHeader();
    const profileNavHtml = renderBottomNav();
    assert.match(profileHeaderHtml, /id="header-profile-btn"[^>]*aria-current="page"/, 'profile should highlight #header-profile-btn');
    assert.ok(!profileNavHtml.includes('aria-current="page"'), 'profile should clear bottom tab highlights');
  } finally {
    store.lockParentSession();
  }
});

// 6. TopHeader compact mobile chrome & FridgeDisplayView cleanup
check('TopHeader shows Hero HQ on mobile, merges Gold Points + Habit Coins into one pill, and keeps >=44px height', () => {
  store.completeOnboarding({ save: false });
  store.state.activeView = 'world_map';
  const html = renderTopHeader();
  assert.ok(html.includes('id="header-hero-hq-btn"'), 'Hero HQ button rendered');
  const hqStart = html.indexOf('id="header-hero-hq-btn"');
  const hqTag = html.slice(hqStart, html.indexOf('>', hqStart));
  assert.ok(!hqTag.includes('hidden md:flex'), 'Hero HQ button must not have hidden md:flex');
  assert.ok(hqTag.includes('min-h-[44px]'), 'Hero HQ button must have min-h-[44px]');
  assert.ok(html.includes('id="header-currency-pill"'), 'Unified dual-currency pill rendered');
  assert.ok(html.includes('id="header-points"') && html.includes('id="header-coins"'), 'Both points and coins rendered');
});

check('FridgeDisplayView no longer calls manual history.replaceState on exit', () => {
  const src = fs.readFileSync(new URL('../src/views/FridgeDisplayView.js', import.meta.url), 'utf8');
  assert.ok(!src.includes('history.replaceState'), 'FridgeDisplayView should delegate history cleanup to store.navigate');
});

console.log(`\n=============================================`);
console.log(`ROUTE MANIFEST & MOBILE CHROME: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================`);
process.exit(failed > 0 ? 1 : 0);

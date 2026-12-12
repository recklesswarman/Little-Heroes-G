import './setup_mock_env.js';
import assert from 'node:assert/strict';

import {
  renderNavItem,
  renderTabList,
  renderToggleButton,
  renderToggleGroup,
  attachTabListKeyboard
} from '../src/utils/ariaControls.js';
import { store } from '../src/state/store.js';
import { renderBottomNav } from '../src/components/BottomNav.js';
import { renderTopHeader } from '../src/components/TopHeader.js';
import { renderShopView } from '../src/views/ShopView.js';
import { renderHeroHQView } from '../src/views/HeroHQView.js';
import { renderWorldAdventureMapView } from '../src/views/WorldAdventureMapView.js';
import { renderBedtimeStoryView } from '../src/views/BedtimeStoryView.js';
import { renderParentPortalView, setActiveAdminTab } from '../src/views/ParentPortalView.js';
import { renderLandingAuthModal } from '../src/components/LandingAuthModal.js';

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`  ✅ ${name}`);
}

console.log('🧪 Running ARIA Primitives & Roving Tabindex Unit Suite...\n');

// 1. Primitive helper unit tests
check('renderNavItem sets type="button" and aria-current="page" only when active', () => {
  const activeHtml = renderNavItem({ active: true, dataAttrs: { 'data-nav-id': 'dashboard' }, className: 'nav-tab-btn', content: 'Quests' });
  const inactiveHtml = renderNavItem({ active: false, dataAttrs: { 'data-nav-id': 'shop' }, className: 'nav-tab-btn', content: 'Shop' });
  assert.match(activeHtml, /^<button type="button"/);
  assert.match(activeHtml, /aria-current="page"/);
  assert.match(activeHtml, /data-nav-id="dashboard"/);
  assert.match(inactiveHtml, /^<button type="button"/);
  assert.doesNotMatch(inactiveHtml, /aria-current=/);
});

check('renderTabList emits role="tablist", role="tab", aria-selected, roving tabindex, aria-controls, and never aria-pressed', () => {
  const html = renderTabList({
    id: 'test-tabs',
    ariaLabel: 'Test sections',
    items: [
      { id: 't1', controls: 'p1', selected: false, content: 'One' },
      { id: 't2', controls: 'p2', selected: true, content: 'Two' },
      { id: 't3', controls: 'p3', selected: false, content: 'Three' }
    ]
  });
  assert.match(html, /id="test-tabs" role="tablist" aria-label="Test sections"/);
  assert.match(html, /id="t1"[^>]*aria-selected="false" tabindex="-1" aria-controls="p1"/);
  assert.match(html, /id="t2"[^>]*aria-selected="true" tabindex="0" aria-controls="p2"/);
  assert.match(html, /id="t3"[^>]*aria-selected="false" tabindex="-1" aria-controls="p3"/);
  assert.doesNotMatch(html, /aria-pressed=/);
});

check('renderToggleButton supports aria-pressed and role="switch" + aria-checked without aria-selected', () => {
  const pressedBtn = renderToggleButton({ id: 'b1', pressed: true, content: 'On' });
  const unpressedBtn = renderToggleButton({ id: 'b2', pressed: false, content: 'Off' });
  const switchBtn = renderToggleButton({ id: 's1', role: 'switch', checked: true, content: 'Switch' });
  assert.match(pressedBtn, /type="button"[^>]*aria-pressed="true"/);
  assert.match(unpressedBtn, /type="button"[^>]*aria-pressed="false"/);
  assert.match(switchBtn, /type="button"[^>]*role="switch" aria-checked="true"/);
  assert.doesNotMatch(pressedBtn + unpressedBtn + switchBtn, /aria-selected=/);
});

check('renderToggleGroup emits role="group" with aria-label and aria-pressed buttons', () => {
  const html = renderToggleGroup({
    id: 'grp1',
    ariaLabel: 'Options',
    items: [
      { pressed: true, dataAttrs: { 'data-opt': 'a' }, content: 'A' },
      { pressed: false, dataAttrs: { 'data-opt': 'b' }, content: 'B' }
    ]
  });
  assert.match(html, /id="grp1" role="group" aria-label="Options"/);
  assert.match(html, /data-opt="a" aria-pressed="true"/);
  assert.match(html, /data-opt="b" aria-pressed="false"/);
});

check('attachTabListKeyboard supports ArrowRight, ArrowLeft, Home, End with wrapping and roving tabindex', () => {
  const host = document.createElement('div');
  host.innerHTML = renderTabList({
    id: 'kbd-tablist',
    ariaLabel: 'Keyboard test',
    items: [
      { id: 'kt-0', controls: 'kp-0', selected: true, content: 'Zero' },
      { id: 'kt-1', controls: 'kp-1', selected: false, content: 'One' },
      { id: 'kt-2', controls: 'kp-2', selected: false, content: 'Two' }
    ]
  });
  const container = document.getElementById('kbd-tablist');
  const tabs = container.querySelectorAll('[role="tab"]');
  assert.equal(tabs.length, 3);

  const selectedIds = [];
  const focusedIds = [];
  tabs.forEach((t) => {
    t.focus = () => focusedIds.push(t.id);
  });

  attachTabListKeyboard('kbd-tablist', (tabEl) => {
    selectedIds.push(tabEl.id);
  });

  const fireKey = (target, key) => {
    let prevented = false;
    container.dispatchEvent({
      type: 'keydown',
      key,
      target,
      preventDefault: () => { prevented = true; }
    });
    assert.equal(prevented, true, `Expected preventDefault for ${key}`);
  };

  fireKey(tabs[0], 'ArrowRight');
  assert.equal(selectedIds.at(-1), 'kt-1');
  assert.equal(focusedIds.at(-1), 'kt-1');
  assert.equal(tabs[1].getAttribute('tabindex'), '0');
  assert.equal(tabs[0].getAttribute('tabindex'), '-1');

  fireKey(tabs[1], 'End');
  assert.equal(selectedIds.at(-1), 'kt-2');
  assert.equal(tabs[2].getAttribute('tabindex'), '0');

  fireKey(tabs[2], 'ArrowRight');
  assert.equal(selectedIds.at(-1), 'kt-0', 'ArrowRight should wrap to first tab');

  fireKey(tabs[0], 'ArrowLeft');
  assert.equal(selectedIds.at(-1), 'kt-2', 'ArrowLeft should wrap to last tab');

  fireKey(tabs[2], 'Home');
  assert.equal(selectedIds.at(-1), 'kt-0', 'Home should jump to first tab');
});

// 2. View markup verification
check('BottomNav renders aria-label="Primary navigation" and aria-current="page" only on active tab', () => {
  store.state.activeView = 'shop';
  const html = renderBottomNav();
  assert.match(html, /<nav aria-label="Primary navigation"/);
  const currentMatches = html.match(/aria-current="page"/g) || [];
  assert.equal(currentMatches.length, 1);
  assert.match(html, /data-nav-id="shop" aria-current="page"/);
});

check('TopHeader #header-sound-btn exposes role="switch" and aria-checked', () => {
  const html = renderTopHeader();
  assert.match(html, /id="header-sound-btn"[^>]*role="switch" aria-checked="(true|false)"/);
});

check('ShopView #shop-category-pill-bar exposes role="group", aria-label, and 13 aria-pressed pills', () => {
  const html = renderShopView();
  assert.match(html, /id="shop-category-pill-bar" role="group" aria-label="Shop categories"/);
  const pillMatches = html.match(/class="cat-pill-btn[^"]*"[^>]*aria-pressed="(true|false)"/g) || [];
  assert.equal(pillMatches.length, 13);
});

check('HeroHQView exposes aria-pressed on #hq-toggle-night-btn and role="tablist"/role="tab"/role="tabpanel" in redecorate drawer', () => {
  store.setHQRedecorateDrawer(true, 'themes');
  const html = renderHeroHQView();
  assert.match(html, /id="hq-toggle-night-btn"[^>]*aria-pressed="(true|false)"/);
  assert.match(html, /id="hq-cat-tab-bar" role="tablist"/);
  const hqTabs = html.match(/class="hq-cat-tab[^"]*"[^>]*aria-selected="(true|false)"/g) || [];
  assert.equal(hqTabs.length, 6);
  assert.match(html, /id="hq-cat-tabpanel-themes" role="tabpanel" aria-labelledby="hq-cat-tab-themes"/);
});

check('WorldAdventureMapView exposes role="tablist" with #tab-btn-path/#tab-btn-island and role="tabpanel"', () => {
  store.setWorldMapTab('path');
  const html = renderWorldAdventureMapView();
  assert.match(html, /id="world-map-tab-bar" role="tablist"/);
  assert.match(html, /id="tab-btn-path"[^>]*aria-selected="true" tabindex="0" aria-controls="world-map-tabpanel-path"/);
  assert.match(html, /id="tab-btn-island"[^>]*aria-selected="false" tabindex="-1" aria-controls="world-map-tabpanel-island"/);
  assert.match(html, /id="world-map-tabpanel-path" role="tabpanel" aria-labelledby="tab-btn-path"/);
});

check('BedtimeStoryView exposes aria-pressed on #toggle-story-lullaby-btn and #view-bookshelf-tab-btn', () => {
  const html = renderBedtimeStoryView();
  assert.match(html, /id="toggle-story-lullaby-btn"[^>]*aria-pressed="(true|false)"/);
  assert.match(html, /id="view-bookshelf-tab-btn"[^>]*aria-pressed="(true|false)"/);
});

check('ParentPortalView exposes 5 domain navigation items, role="tablist" sub-navigation, and role="tabpanel"', () => {
  store.state.activeView = 'parent_portal';
  setActiveAdminTab('approvals');
  const inboxHtml = renderParentPortalView();
  assert.match(inboxHtml, /<nav id="admin-tab-bar" aria-label="Parent Portal Sections"/);
  const domainBtns = inboxHtml.match(/class="admin-tab-btn[^"]*"/g) || [];
  assert.equal(domainBtns.length, 5);
  assert.match(inboxHtml, /id="admin-tabpanel-approvals" role="tabpanel" aria-labelledby="admin-domain-inbox"/);

  for (const [subTab, expectedSubCount] of [['kids', 3], ['screentime', 3], ['analytics', 2]]) {
    setActiveAdminTab(subTab);
    const html = renderParentPortalView();
    assert.match(html, /id="admin-subtab-bar" role="tablist"/);
    const subTabs = html.match(/class="admin-subtab-btn[^"]*"[^>]*aria-selected="(true|false)"/g) || [];
    assert.equal(subTabs.length, expectedSubCount, `Expected ${expectedSubCount} sub-tabs for ${subTab}, got ${subTabs.length}`);
    assert.match(html, new RegExp(`id="admin-tabpanel-${subTab}" role="tabpanel" aria-labelledby="admin-tab-${subTab}"`));
  }
  setActiveAdminTab('approvals');
});

check('LandingAuthModal exposes role="group" with aria-pressed on .landing-avatar-btn', () => {
  store.state.household.isInitialized = false;
  store.setHouseholdSetupStep('create');
  const html = renderLandingAuthModal();
  assert.match(html, /role="group" aria-label="Choose starter hero avatar"/);
  const avatarBtns = html.match(/class="landing-avatar-btn[^"]*"[^>]*aria-pressed="(true|false)"/g) || [];
  assert.ok(avatarBtns.length >= 4, `Expected avatar toggle buttons, got ${avatarBtns.length}`);
});

console.log(`\n✅ All ${passed} ARIA unit checks passed!\n`);
process.exit(0);

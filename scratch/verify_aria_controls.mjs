import './setup_mock_env.js';
import assert from 'node:assert/strict';

import {
  renderNavItem,
  renderTabList,
  renderTabPanel,
  renderToggleButton,
  renderToggleGroup,
  disclosureTriggerAttrs,
  renderDisclosureButton,
  syncToggleButton,
  attachTabListKeyboard,
  bindTabList
} from '../src/utils/ariaControls.js';
import { store } from '../src/state/store.js';
import { Sound } from '../src/audio/sfx.js';
import { renderBottomNav } from '../src/components/BottomNav.js';
import {
  renderTopHeader,
  renderParentTopHeader
} from '../src/components/TopHeader.js';
import { renderPetLockerModal, attachPetLockerModalListeners } from '../src/components/PetLockerModal.js';
import { ArcadeModal } from '../src/arcade/ArcadeModal.js';
import { scanAriaControlsSource } from '../scripts/check_aria_controls.mjs';
import { renderShopView, setShopMode, resetShopViewState } from '../src/views/ShopView.js';
import { renderHeroHQView, attachHeroHQListeners, teardownHeroHQView } from '../src/views/HeroHQView.js';
import { renderPetSanctuaryView } from '../src/views/PetSanctuaryView.js';
import { renderBattleView, attachBattleListeners, abandonBattleIfRunning } from '../src/views/BattleView.js';
import { renderWorldAdventureMapView } from '../src/views/WorldAdventureMapView.js';
import { renderBedtimeStoryView, setupBedtimeStoryListeners } from '../src/views/BedtimeStoryView.js';
import { renderParentPortalView, setActiveAdminTab } from '../src/views/ParentPortalView.js';
import { renderLandingAuthModal, attachLandingAuthModalListeners } from '../src/components/LandingAuthModal.js';
import {
  renderHouseholdLinkModal,
  attachHouseholdLinkModalListeners,
  setHouseholdLinkModalState
} from '../src/components/HouseholdLinkModal.js';
import {
  renderParentStudioContent,
  setStudioCategoryForTest
} from '../src/views/ParentStudioView.js';
import {
  renderDinoWorkoutView,
  attachDinoWorkoutListeners,
  abandonDinoWorkoutIfRunning
} from '../src/views/DinoWorkoutView.js';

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
  host.innerHTML = '';
});

check('renderToggleButton and renderToggleGroup escape optional style attribute', () => {
  const btn = renderToggleButton({
    id: 'swatch-1',
    pressed: true,
    style: 'background-color: #ef4444;',
    ariaLabel: 'Crimson Red dye color',
    content: ''
  });
  assert.match(btn, /style="background-color: #ef4444;"/);
  assert.match(btn, /aria-label="Crimson Red dye color"/);
  assert.match(btn, /aria-pressed="true"/);

  const escaped = renderToggleButton({
    pressed: false,
    style: 'color: "red"',
    content: 'X'
  });
  assert.match(escaped, /style="color: &quot;red&quot;"/);
});

check('renderTabPanel emits role="tabpanel", aria-labelledby, class, and dataAttrs', () => {
  const html = renderTabPanel({
    id: 'panel-a',
    labelledBy: 'tab-a',
    className: 'flex flex-col',
    dataAttrs: { 'data-panel-key': 'a' },
    content: '<p>Hello</p>'
  });
  assert.match(html, /^<div id="panel-a" role="tabpanel" aria-labelledby="tab-a" class="flex flex-col" data-panel-key="a"><p>Hello<\/p><\/div>$/);
});

check('bindTabList binds both click and keyboard navigation without duplicate listeners', () => {
  const host = document.createElement('div');
  host.innerHTML = renderTabList({
    id: 'bound-tablist',
    ariaLabel: 'Bound tabs',
    items: [
      { id: 'bt-0', controls: 'bp-0', selected: true, dataAttrs: { 'data-tab-key': 'zero' }, content: 'Zero' },
      { id: 'bt-1', controls: 'bp-1', selected: false, dataAttrs: { 'data-tab-key': 'one' }, content: 'One' },
      { id: 'bt-2', controls: 'bp-2', selected: false, dataAttrs: { 'data-tab-key': 'two' }, content: 'Two' }
    ]
  });
  const container = document.getElementById('bound-tablist');
  const tabs = container.querySelectorAll('[role="tab"]');
  const picks = [];

  bindTabList('bound-tablist', {
    tabSelector: '[data-tab-key]',
    onSelect: (el) => picks.push(el.getAttribute('data-tab-key'))
  });
  // Calling a second time must not double-bind
  bindTabList('bound-tablist', {
    tabSelector: '[data-tab-key]',
    onSelect: (el) => picks.push(el.getAttribute('data-tab-key'))
  });

  tabs[1].click();
  assert.deepEqual(picks, ['one']);

  let prevented = false;
  container.dispatchEvent({
    type: 'keydown',
    key: 'ArrowRight',
    target: tabs[1],
    preventDefault: () => { prevented = true; }
  });
  assert.equal(prevented, true);
  assert.deepEqual(picks, ['one', 'two']);
  host.innerHTML = '';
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

check('Parent header #header-sound-btn exposes role="switch" and aria-checked', () => {
  const html = renderParentTopHeader();
  assert.match(html, /id="header-sound-btn"[^>]*role="switch" aria-checked="(true|false)"/);
});

check('ShopView exposes mode switcher tablist and Digital Gear #shop-category-pill-bar with 5 aria-pressed pills', () => {
  resetShopViewState();
  const realLifeHtml = renderShopView();
  assert.match(realLifeHtml, /id="shop-mode-switcher" role="tablist" aria-label="Hero Shop modes"/);
  assert.match(realLifeHtml, /id="shop-mode-tab-real-life"[^>]*aria-selected="true"/);

  setShopMode('digital');
  const html = renderShopView();
  assert.match(html, /id="shop-category-pill-bar" role="group" aria-label="Shop categories"/);
  const pillMatches = html.match(/class="cat-pill-btn[^"]*"[^>]*aria-pressed="(true|false)"/g) || [];
  assert.equal(pillMatches.length, 5);
  resetShopViewState();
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

check('BedtimeStoryView exposes aria-pressed across sanctuary, bookshelf, and favorite toggles with aria-labels', () => {
  // Seed a saved bedtime story so bookshelf & saved-story favorite buttons render
  const savedStory = {
    id: 'story-aria-1',
    title: 'Starlight Dragon Rescue',
    realmName: 'Starlight Valley',
    realmEmoji: '🌌',
    isFavorite: false,
    savedAt: Date.now(),
    acts: [{ title: 'Chapter 1', text: 'Once upon a starry night.' }]
  };
  store.state.bedtimeStoryLibrary = [savedStory];

  const html = renderBedtimeStoryView();
  assert.match(html, /id="toggle-story-lullaby-btn"[^>]*aria-pressed="(true|false)"/);
  assert.match(html, /id="bedtime-view-tabs" role="tablist"/);
  assert.match(html, /id="bedtime-tab-routine"[^>]*aria-selected="true"/);
  assert.match(html, /id="bedtime-tab-saved"[^>]*aria-selected="false"/);
  assert.match(html, /role="group" aria-label="Story narration mode"/);
  assert.match(html, /id="toggle-narration-rex"[^>]*aria-pressed="(true|false)"/);
  assert.match(html, /id="toggle-narration-parent"[^>]*aria-pressed="(true|false)"/);
  assert.match(html, /role="group" aria-label="Fantasy realm"/);
  assert.match(html, /data-select-realm="[^"]+" aria-pressed="(true|false)"/);
  assert.match(html, /role="group" aria-label="Today&#39;s bedtime moral"/);
  assert.match(html, /data-select-moral="[^"]+" aria-pressed="(true|false)"/);

  // Switch to Saved Stories tab via listener click and verify filters + icon-only favorite aria-label
  const host = document.createElement('div');
  host.innerHTML = html;
  setupBedtimeStoryListeners();
  document.getElementById('bedtime-tab-saved').click();
  const bookshelfHtml = renderBedtimeStoryView();
  assert.match(bookshelfHtml, /id="bedtime-tab-saved"[^>]*aria-selected="true"/);
  assert.match(bookshelfHtml, /role="group" aria-label="Filter bedtime bookshelf"/);
  assert.match(bookshelfHtml, /id="filter-bookshelf-all"[^>]*aria-pressed="true"/);
  assert.match(bookshelfHtml, /id="filter-bookshelf-favs"[^>]*aria-pressed="false"/);
  assert.match(bookshelfHtml, /aria-label="Add Starlight Dragon Rescue to favorites"[^>]*data-toggle-fav="story-aria-1" aria-pressed="false"/);

  // Open saved story and verify reader favorite button
  host.innerHTML = bookshelfHtml;
  setupBedtimeStoryListeners();
  const openBtn = host.querySelector('[data-open-saved-story="story-aria-1"]');
  assert.ok(openBtn, 'Expected open saved story button');
  openBtn.click();
  const readerHtml = renderBedtimeStoryView();
  assert.match(readerHtml, /aria-label="Add Starlight Dragon Rescue to favorites"[^>]*data-toggle-fav="story-aria-1" aria-pressed="false"/);

  // Return to routine tab so later tests see default state
  host.innerHTML = readerHtml;
  setupBedtimeStoryListeners();
  document.getElementById('bedtime-tab-routine').click();
  host.innerHTML = '';
});

check('ParentPortalView exposes 5 domain navigation items, role="tablist" sub-navigation, and role="tabpanel"', () => {
  store.state.activeView = 'parent_portal';
  setActiveAdminTab('approvals');
  const inboxHtml = renderParentPortalView();
  assert.match(inboxHtml, /<nav id="admin-tab-bar" aria-label="Parent Portal Sections"/);
  const domainBtns = inboxHtml.match(/class="admin-tab-btn[^"]*"/g) || [];
  assert.equal(domainBtns.length, 5);
  assert.match(inboxHtml, /id="admin-tabpanel-approvals" role="tabpanel" aria-labelledby="admin-domain-inbox"/);

  for (const [subTab, expectedSubCount] of [['kids', 3], ['screentime', 4], ['analytics', 4], ['standards', 4], ['ledger', 4], ['reports', 4]]) {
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

check('LandingAuthModal Google/Email tablist exposes ARIA tab/tabpanel wiring and keyboard navigation', () => {
  store.state.household.isInitialized = false;
  store.setHouseholdSetupStep('auth');
  const html = renderLandingAuthModal();
  assert.match(html, /id="auth-method-tablist" role="tablist" aria-label="Parent sign-in method"/);
  assert.match(html, /id="auth-tab-google"[^>]*aria-selected="true" tabindex="0" aria-controls="auth-tabpanel-google"/);
  assert.match(html, /id="auth-tab-email"[^>]*aria-selected="false" tabindex="-1" aria-controls="auth-tabpanel-email"/);
  assert.match(html, /id="auth-tabpanel-google" role="tabpanel" aria-labelledby="auth-tab-google"/);

  const host = document.createElement('div');
  host.innerHTML = html;
  attachLandingAuthModalListeners();
  const tablist = document.getElementById('auth-method-tablist');
  const googleTab = document.getElementById('auth-tab-google');
  let prevented = false;
  tablist.dispatchEvent({
    type: 'keydown',
    key: 'ArrowRight',
    target: googleTab,
    preventDefault: () => { prevented = true; }
  });
  assert.equal(prevented, true);
  const emailHtml = renderLandingAuthModal();
  assert.match(emailHtml, /id="auth-tab-email"[^>]*aria-selected="true" tabindex="0" aria-controls="auth-tabpanel-email"/);
  assert.match(emailHtml, /id="auth-tabpanel-email" role="tabpanel" aria-labelledby="auth-tab-email"/);

  // Switch back to Google via ArrowLeft
  host.innerHTML = emailHtml;
  attachLandingAuthModalListeners();
  const tablist2 = document.getElementById('auth-method-tablist');
  const emailTab = document.getElementById('auth-tab-email');
  tablist2.dispatchEvent({
    type: 'keydown',
    key: 'ArrowLeft',
    target: emailTab,
    preventDefault: () => {}
  });
  assert.match(renderLandingAuthModal(), /id="auth-tabpanel-google" role="tabpanel" aria-labelledby="auth-tab-google"/);
  host.innerHTML = '';
});

check('HouseholdLinkModal Google/Email tablist exposes ARIA tab/tabpanel wiring and keyboard navigation', () => {
  store.isParentSessionUnlocked = true;
  setHouseholdLinkModalState({ isOpen: true, authTab: 'google' });
  const html = renderHouseholdLinkModal();
  assert.match(html, /id="household-auth-tablist" role="tablist" aria-label="Household parent sign-in method"/);
  assert.match(html, /id="household-tab-google"[^>]*aria-selected="true" tabindex="0" aria-controls="household-tabpanel-google"/);
  assert.match(html, /id="household-tab-email"[^>]*aria-selected="false" tabindex="-1" aria-controls="household-tabpanel-email"/);
  assert.match(html, /id="household-tabpanel-google" role="tabpanel" aria-labelledby="household-tab-google"/);

  const host = document.createElement('div');
  host.innerHTML = html;
  attachHouseholdLinkModalListeners();
  const tablist = document.getElementById('household-auth-tablist');
  const googleTab = document.getElementById('household-tab-google');
  let prevented = false;
  tablist.dispatchEvent({
    type: 'keydown',
    key: 'ArrowRight',
    target: googleTab,
    preventDefault: () => { prevented = true; }
  });
  assert.equal(prevented, true);
  const emailHtml = renderHouseholdLinkModal();
  assert.match(emailHtml, /id="household-tab-email"[^>]*aria-selected="true" tabindex="0" aria-controls="household-tabpanel-email"/);
  assert.match(emailHtml, /id="household-tabpanel-email" role="tabpanel" aria-labelledby="household-tab-email"/);
  setHouseholdLinkModalState({ isOpen: false, authTab: 'google' });
  host.innerHTML = '';
});

check('ParentPortalView Safety & Screen Time #admin-subtab-bar cycles all 4 sibling tabs via ArrowRight, ArrowLeft, Home, and End with no third-level pill bar', () => {
  store.state.activeView = 'parent_portal';
  store.state.isParentUnlocked = true;
  let currentTab = 'screentime';
  setActiveAdminTab(currentTab);
  const tabOrder = ['screentime', 'rex', 'story', 'security'];
  const host = document.createElement('div');

  const mountAndPress = (key) => {
    const html = renderParentPortalView();
    assert.ok(!html.includes('id="settings-section-tabs"'), 'Third-level #settings-section-tabs pill bar must not render');
    host.innerHTML = html;
    let changed = null;
    bindTabList('admin-subtab-bar', {
      tabSelector: '.admin-subtab-btn',
      onSelect: (el) => {
        const id = el.getAttribute('data-admin-subtab');
        currentTab = id;
        setActiveAdminTab(id);
        changed = id;
      }
    });
    const tablist = document.getElementById('admin-subtab-bar');
    const activeTab = document.getElementById(`admin-tab-${currentTab}`);
    let prevented = false;
    tablist.dispatchEvent({
      type: 'keydown',
      key,
      target: activeTab,
      preventDefault: () => { prevented = true; }
    });
    assert.equal(prevented, true, `Expected preventDefault on ${key}`);
    return changed;
  };

  for (let i = 1; i < tabOrder.length; i++) {
    assert.equal(mountAndPress('ArrowRight'), tabOrder[i]);
    assert.equal(currentTab, tabOrder[i]);
  }
  // Wrap around from security -> screentime
  assert.equal(mountAndPress('ArrowRight'), 'screentime');
  // Wrap backward from screentime -> security
  assert.equal(mountAndPress('ArrowLeft'), 'security');
  // Home -> screentime
  assert.equal(mountAndPress('Home'), 'screentime');
  // End -> security
  assert.equal(mountAndPress('End'), 'security');

  const finalHtml = renderParentPortalView();
  assert.match(finalHtml, /id="admin-tabpanel-security" role="tabpanel" aria-labelledby="admin-tab-security"/);
  assert.ok(!finalHtml.includes('id="settings-section-tabs"'));
  setActiveAdminTab('screentime');
  host.innerHTML = '';
});

check('ParentPortalView studio tab exposes role="group", aria-pressed, style, and aria-label on lighting and dye controls', () => {
  store.state.activeView = 'parent_portal';
  setActiveAdminTab('studio');
  const html = renderParentPortalView();
  assert.match(html, /role="group" aria-label="Studio lighting preset"/);
  const lightingBtns = html.match(/class="studio-lighting-btn[^"]*"[^>]*aria-pressed="(true|false)"/g) || [];
  assert.ok(lightingBtns.length >= 2, `Expected studio lighting toggle buttons, got ${lightingBtns.length}`);

  assert.match(html, /role="group" aria-label="Hero gear dye color"/);
  const dyeBtns = html.match(/class="studio-dye-btn[^"]*" style="background-color: [^"]+;" aria-label="[^"]+ dye color"[^>]*aria-pressed="(true|false)"/g) || [];
  assert.ok(dyeBtns.length >= 4, `Expected studio dye swatch toggle buttons with style and aria-label, got ${dyeBtns.length}`);
  setActiveAdminTab('approvals');
});

check('ParentStudioView migrates all 14 selector and toggle groups to renderToggleGroup / renderToggleButton with pet aria-labels', () => {
  const prevSpeech = globalThis.window?.SpeechRecognition;
  if (globalThis.window) {
    globalThis.window.SpeechRecognition = function MockSpeechRecognition() {};
  }
  try {
    // 1. Gear category: workflow tabs, category pills, quick sparks, voice mic, viewport modes, pet buttons, 3D assets, wear slots, lighting, dye
    setStudioCategoryForTest('gear');
    const gearHtml = renderParentStudioContent();
    assert.match(gearHtml, /role="group" aria-label="Studio workflow"/);
    assert.equal((gearHtml.match(/class="studio-workflow-tab[^"]*"[^>]*aria-pressed="(true|false)"/g) || []).length, 3);
    assert.match(gearHtml, /role="group" aria-label="Reward category"/);
    assert.equal((gearHtml.match(/class="studio-category-pill[^"]*"[^>]*aria-pressed="(true|false)"/g) || []).length, 5);
    assert.match(gearHtml, /data-category="gear" aria-pressed="true"/);

    assert.match(gearHtml, /role="group" aria-label="Quick Sparks presets"/);
    assert.ok((gearHtml.match(/class="studio-spark-chip[^"]*"[^>]*aria-pressed="(true|false)"/g) || []).length >= 5);

    assert.match(gearHtml, /id="studio-voice-mic-btn"[^>]*aria-label="[^"]+"[^>]*aria-pressed="false"/);

    assert.match(gearHtml, /role="group" aria-label="Studio viewport mode"/);
    assert.match(gearHtml, /id="studio-mode-canvas-btn"[^>]*aria-pressed="(true|false)"/);
    assert.match(gearHtml, /id="studio-mode-concept-btn"[^>]*aria-pressed="false"/);

    assert.match(gearHtml, /role="group" aria-label="Preview companion pet"/);
    const petBtns = gearHtml.match(/class="studio-pet-btn[^"]*" aria-label="Preview on [^"]+"[^>]*aria-pressed="(true|false)"><span aria-hidden="true">/g) || [];
    assert.equal(petBtns.length, 5, `Expected 5 named pet preview toggle buttons with aria-hidden emojis, got ${petBtns.length}`);

    assert.match(gearHtml, /role="group" aria-label="Ready-Made 3D Models"/);
    assert.ok((gearHtml.match(/class="studio-3d-asset-card[^"]*"[^>]*aria-pressed="(true|false)"/g) || []).length >= 1);

    assert.match(gearHtml, /role="group" aria-label="Wear slot"/);
    assert.equal((gearHtml.match(/class="studio-socket-btn[^"]*"[^>]*aria-pressed="(true|false)"/g) || []).length, 4);

    // 2. Furniture category: room zones
    setStudioCategoryForTest('furniture');
    const furnitureHtml = renderParentStudioContent();
    assert.match(furnitureHtml, /role="group" aria-label="Hero HQ room zone"/);
    assert.equal((furnitureHtml.match(/class="studio-zone-btn[^"]*"[^>]*aria-pressed="(true|false)"/g) || []).length, 4);

    // 3. Toy category: pet need refills
    setStudioCategoryForTest('toy');
    const toyHtml = renderParentStudioContent();
    assert.match(toyHtml, /role="group" aria-label="Pet need refill"/);
    assert.equal((toyHtml.match(/class="studio-toy-stat-btn[^"]*"[^>]*aria-pressed="(true|false)"/g) || []).length, 4);

    // 4. Food category: snack themes
    setStudioCategoryForTest('food');
    const foodHtml = renderParentStudioContent();
    assert.match(foodHtml, /role="group" aria-label="Snack flavor theme"/);
    assert.equal((foodHtml.match(/class="studio-food-theme-btn[^"]*"[^>]*aria-pressed="(true|false)"/g) || []).length, 4);

    // 5. Pet category: pet styles
    setStudioCategoryForTest('pet');
    const petHtml = renderParentStudioContent();
    assert.match(petHtml, /role="group" aria-label="Pet style"/);
    assert.equal((petHtml.match(/class="studio-pet-arch-btn[^"]*"[^>]*aria-pressed="(true|false)"/g) || []).length, 6);

    // 6. Boss category: habit domain, dental timer, dental attack
    setStudioCategoryForTest('boss');
    const bossHtml = renderParentStudioContent();
    assert.match(bossHtml, /role="group" aria-label="Boss habit domain"/);
    assert.equal((bossHtml.match(/class="studio-boss-domain-btn[^"]*"[^>]*aria-pressed="(true|false)"/g) || []).length, 4);
    assert.match(bossHtml, /role="group" aria-label="Dental battle duration"/);
    assert.equal((bossHtml.match(/class="studio-boss-duration-btn[^"]*"[^>]*aria-pressed="(true|false)"/g) || []).length, 3);
    assert.match(bossHtml, /role="group" aria-label="Boss dental attack type"/);
    assert.equal((bossHtml.match(/class="studio-boss-attack-btn[^"]*"[^>]*aria-pressed="(true|false)"/g) || []).length, 2);

    // 7. World Stash category: world mode and landmark styles
    setStudioCategoryForTest('world_stash');
    const worldHtml = renderParentStudioContent();
    assert.match(worldHtml, /role="group" aria-label="3D island configuration mode"/);
    assert.equal((worldHtml.match(/class="studio-world-mode-btn[^"]*"[^>]*aria-pressed="(true|false)"/g) || []).length, 2);
    assert.match(worldHtml, /role="group" aria-label="Landmark style"/);
    assert.ok((worldHtml.match(/class="studio-landmark-arch-btn[^"]*"[^>]*aria-pressed="(true|false)"/g) || []).length >= 4);
  } finally {
    setStudioCategoryForTest('gear');
    if (globalThis.window) {
      if (prevSpeech === undefined) delete globalThis.window.SpeechRecognition;
      else globalThis.window.SpeechRecognition = prevSpeech;
    }
  }
});

check('DinoWorkoutView exposes ARIA states on all 5 control groups, names completed steps, and updates #btn-pause-resume in place', () => {
  const scheduled = new Map();
  let nextId = 1;
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  globalThis.setInterval = (fn) => {
    const id = nextId++;
    scheduled.set(id, fn);
    return id;
  };
  globalThis.clearInterval = (id) => {
    scheduled.delete(id);
  };

  try {
    abandonDinoWorkoutIfRunning();
    let html = renderDinoWorkoutView();

    // 1. Mode toggle group
    assert.match(html, /role="group" aria-label="Workout mode"/);
    assert.match(html, /id="btn-mode-circuit"[^>]*aria-pressed="true"/);
    assert.match(html, /id="btn-mode-practice"[^>]*aria-pressed="false"/);

    // 2. Circuit step dots (initial step 1 current)
    assert.match(html, /role="group" aria-label="Circuit workout steps"/);
    assert.match(html, /data-index="0"[^>]*aria-current="step"[^>]*aria-label="Move 1: [^"]+, current move"/);

    // 3. Duration tier toggle group
    assert.match(html, /role="group" aria-label="Workout Duration Tier"/);
    assert.equal((html.match(/class="duration-tier-btn[^"]*"[^>]*aria-pressed="(true|false)"/g) || []).length, 3);

    // Jump to Move 3 and verify Move 1 & 2 expose completed aria-label alongside check icon
    document.body.setMockHtml(html);
    attachDinoWorkoutListeners();
    document.querySelector('.circuit-step-dot[data-index="2"]').click();
    html = renderDinoWorkoutView();
    assert.match(html, /data-index="0"[^>]*aria-label="Move 1: [^"]+, completed"/);
    assert.match(html, /data-index="1"[^>]*aria-label="Move 2: [^"]+, completed"/);
    assert.match(html, /data-index="2"[^>]*aria-current="step"[^>]*aria-label="Move 3: [^"]+, current move"/);

    // 4. Switch to Practice mode and verify practice move chips
    document.body.setMockHtml(html);
    attachDinoWorkoutListeners();
    document.getElementById('btn-mode-practice').click();
    html = renderDinoWorkoutView();
    assert.match(html, /id="btn-mode-practice"[^>]*aria-pressed="true"/);
    assert.match(html, /role="group" aria-label="Practice workout moves"/);
    assert.equal((html.match(/class="practice-select-btn[^"]*"[^>]*aria-pressed="(true|false)"/g) || []).length, 8);

    // 5. Pause/Resume button in-place aria-pressed updates on pause, resume, and restart
    assert.match(html, /id="btn-pause-resume"[^>]*aria-pressed="false"/);
    document.body.setMockHtml(html);
    attachDinoWorkoutListeners();
    document.getElementById('btn-start-workout').click();
    // Advance ready countdown: 3 -> 2 -> 1 -> GO! -> active
    for (let i = 0; i < 4; i++) {
      for (const [id, fn] of Array.from(scheduled.entries())) {
        if (scheduled.has(id)) fn();
      }
    }
    const pauseBtn = document.getElementById('btn-pause-resume');
    assert.equal(pauseBtn.getAttribute('aria-pressed'), 'false');
    assert.ok(scheduled.size > 0, 'Expected active workout timer interval');

    pauseBtn.click();
    assert.equal(pauseBtn.getAttribute('aria-pressed'), 'true');
    assert.ok(scheduled.size > 0, 'Pausing must keep the live timer interval attached');

    pauseBtn.click();
    assert.equal(pauseBtn.getAttribute('aria-pressed'), 'false');

    pauseBtn.click();
    assert.equal(pauseBtn.getAttribute('aria-pressed'), 'true');
    document.getElementById('btn-repeat-move').click();
    assert.equal(pauseBtn.getAttribute('aria-pressed'), 'false', 'Restarting move must reset aria-pressed to false');
    assert.ok(scheduled.size > 0, 'Restarting move must maintain an active timer interval');

    // Return to circuit mode for clean state
    abandonDinoWorkoutIfRunning();
    document.body.setMockHtml(renderDinoWorkoutView());
    attachDinoWorkoutListeners();
    document.getElementById('btn-mode-circuit').click();
    abandonDinoWorkoutIfRunning();
  } finally {
    abandonDinoWorkoutIfRunning();
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
  }
});

check('syncToggleButton atomically updates aria-pressed, aria-label, title, icon glyph, and inner markup', () => {
  const host = document.createElement('div');
  host.innerHTML = renderToggleButton({
    id: 'sync-test-btn',
    pressed: false,
    ariaLabel: 'Pause Game',
    title: 'Pause Game',
    content: '<span id="sync-test-icon" class="material-symbols-outlined" aria-hidden="true">pause</span>'
  });
  const btn = document.getElementById('sync-test-btn');
  const icon = document.getElementById('sync-test-icon');
  assert.equal(btn.getAttribute('aria-pressed'), 'false');
  assert.equal(btn.getAttribute('aria-label'), 'Pause Game');

  syncToggleButton(btn, {
    pressed: true,
    ariaLabel: 'Resume Game',
    title: 'Resume Game',
    icon: 'play_arrow',
    iconSelector: '#sync-test-icon'
  });
  assert.equal(btn.getAttribute('aria-pressed'), 'true');
  assert.equal(btn.getAttribute('aria-label'), 'Resume Game');
  assert.equal(btn.getAttribute('title'), 'Resume Game');
  assert.equal(icon.textContent, 'play_arrow');

  syncToggleButton(btn, {
    pressed: false,
    content: '<span><span aria-hidden="true">🚀</span> Big Kid</span>'
  });
  assert.equal(btn.getAttribute('aria-pressed'), 'false');
  assert.match(btn.innerHTML, /Big Kid/);

  // Safely handles null elements without throwing
  assert.equal(syncToggleButton(null, { pressed: true }), null);
  host.innerHTML = '';
});

check('PetLockerModal exposes gear tablist, tabpanel, arrow-key navigation, and companion toggle group', () => {
  const host = document.createElement('div');
  const prevHero = store.state.selectedHero;
  const prevUnlocked = prevHero?.unlockedPetIds;
  try {
    if (store.state.selectedHero) {
      store.state.selectedHero.unlockedPetIds = ['1', '2', '3'];
    }
    store.openPetLockerModal('1');

    const html = renderPetLockerModal();
    assert.match(html, /id="pet-locker-companion-switcher"/);
    assert.match(html, /role="group" aria-label="Choose companion"/);
    const pressedCompanions = html.match(/data-switch-pet="[^"]+" aria-pressed="true"/g) || [];
    const unpressedCompanions = html.match(/data-switch-pet="[^"]+" aria-pressed="false"/g) || [];
    assert.equal(pressedCompanions.length, 1, 'Only active companion should have aria-pressed="true"');
    assert.equal(unpressedCompanions.length, 2, 'Inactive companions should have aria-pressed="false"');
    assert.match(html, /data-switch-pet="1" aria-pressed="true"/);

    assert.match(html, /id="pet-locker-gear-tabs" role="tablist" aria-label="Gear categories"/);
    assert.match(html, /id="pet-locker-tab-hat"[^>]*aria-selected="true" tabindex="0" aria-controls="pet-locker-tabpanel-hat"/);
    assert.match(html, /id="pet-locker-tab-cape"[^>]*aria-selected="false" tabindex="-1" aria-controls="pet-locker-tabpanel-cape"/);
    assert.match(html, /id="pet-locker-tab-aura"[^>]*aria-selected="false" tabindex="-1" aria-controls="pet-locker-tabpanel-aura"/);
    assert.match(html, /id="pet-locker-tabpanel-hat" role="tabpanel" aria-labelledby="pet-locker-tab-hat"/);

    const mountAndPress = (key, currentTabId) => {
      host.innerHTML = renderPetLockerModal();
      attachPetLockerModalListeners();
      const tablist = document.getElementById('pet-locker-gear-tabs');
      const currentTab = document.getElementById(currentTabId);
      let prevented = false;
      tablist.dispatchEvent({
        type: 'keydown',
        key,
        target: currentTab,
        preventDefault: () => { prevented = true; }
      });
      assert.equal(prevented, true, `Expected preventDefault for ${key}`);
      return renderPetLockerModal();
    };

    const capeHtml = mountAndPress('ArrowRight', 'pet-locker-tab-hat');
    assert.match(capeHtml, /id="pet-locker-tab-cape"[^>]*aria-selected="true" tabindex="0"/);
    assert.match(capeHtml, /id="pet-locker-tabpanel-cape" role="tabpanel" aria-labelledby="pet-locker-tab-cape"/);

    const auraHtml = mountAndPress('End', 'pet-locker-tab-cape');
    assert.match(auraHtml, /id="pet-locker-tab-aura"[^>]*aria-selected="true" tabindex="0"/);
    assert.match(auraHtml, /id="pet-locker-tabpanel-aura" role="tabpanel" aria-labelledby="pet-locker-tab-aura"/);

    const backToCapeHtml = mountAndPress('ArrowLeft', 'pet-locker-tab-aura');
    assert.match(backToCapeHtml, /id="pet-locker-tab-cape"[^>]*aria-selected="true" tabindex="0"/);

    const homeHtml = mountAndPress('Home', 'pet-locker-tab-cape');
    assert.match(homeHtml, /id="pet-locker-tab-hat"[^>]*aria-selected="true" tabindex="0"/);
    assert.match(homeHtml, /id="pet-locker-tabpanel-hat" role="tabpanel" aria-labelledby="pet-locker-tab-hat"/);
  } finally {
    store.closePetLockerModal();
    if (store.state.selectedHero) {
      store.state.selectedHero.unlockedPetIds = prevUnlocked;
    }
    host.innerHTML = '';
  }
});

check('ArcadeModal header toggles expose type="button", synchronized aria-pressed, and accurate pause/resume labels', () => {
  const initialMuted = Sound.isMuted();
  const modal = new ArcadeModal('starlight_runner');
  let pausedCalls = 0;
  let resumedCalls = 0;
  let toddlerUpdates = [];

  try {
    modal.renderModal();
    modal.gameInstance = {
      pause: () => { pausedCalls += 1; },
      resume: () => { resumedCalls += 1; },
      setToddlerMode: (val) => { toddlerUpdates.push(val); },
      restart: () => {},
      destroy: () => {}
    };

    const modeBtn = document.getElementById('arcade-mode-toggle-btn');
    const soundBtn = document.getElementById('arcade-sound-btn');
    const pauseBtn = document.getElementById('arcade-pause-btn');
    const soundIcon = document.getElementById('arcade-sound-icon');
    const pauseIcon = document.getElementById('arcade-pause-icon');

    assert.ok(modeBtn && soundBtn && pauseBtn, 'Expected all three Arcade header toggle buttons');
    assert.equal(modeBtn.getAttribute('type'), 'button');
    assert.equal(soundBtn.getAttribute('type'), 'button');
    assert.equal(pauseBtn.getAttribute('type'), 'button');

    // Initial states
    const initialDifficulty = modal.difficulty;
    const initialToddler = Boolean(modal.toddlerMode);
    assert.equal(modeBtn.getAttribute('data-difficulty'), initialDifficulty);
    assert.equal(modeBtn.getAttribute('aria-pressed'), initialToddler ? 'true' : 'false');
    assert.equal(soundBtn.getAttribute('aria-pressed'), initialMuted ? 'true' : 'false');
    assert.equal(pauseBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(pauseBtn.getAttribute('aria-label'), 'Pause Game');
    assert.equal(pauseBtn.getAttribute('title'), 'Pause Game');
    assert.equal(soundIcon.getAttribute('aria-hidden'), 'true');
    assert.equal(pauseIcon.getAttribute('aria-hidden'), 'true');

    // Mode toggle clicks cycle through easy -> medium -> hard -> easy with synchronized aria-pressed
    const tiers = ['easy', 'medium', 'hard'];
    let expectedIdx = tiers.indexOf(initialDifficulty);
    for (let step = 0; step < tiers.length; step++) {
      modeBtn.click();
      expectedIdx = (expectedIdx + 1) % tiers.length;
      const expectedTier = tiers[expectedIdx];
      const expectedToddler = expectedTier === 'easy';
      assert.equal(modeBtn.getAttribute('data-difficulty'), expectedTier);
      assert.equal(modeBtn.getAttribute('aria-pressed'), expectedToddler ? 'true' : 'false');
      assert.equal(toddlerUpdates.at(-1), expectedToddler);
    }

    // Sound toggle click
    soundBtn.click();
    const afterFirstSoundClick = Sound.isMuted();
    assert.equal(afterFirstSoundClick, !initialMuted);
    assert.equal(soundBtn.getAttribute('aria-pressed'), afterFirstSoundClick ? 'true' : 'false');
    assert.equal(soundBtn.getAttribute('aria-label'), afterFirstSoundClick ? 'Unmute Sound' : 'Mute Sound');
    assert.equal(soundIcon.textContent, afterFirstSoundClick ? 'volume_off' : 'volume_up');

    // Pause and resume via togglePause(true) / togglePause(false)
    modal.togglePause(true);
    assert.equal(pausedCalls, 1);
    assert.equal(pauseBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(pauseBtn.getAttribute('aria-label'), 'Resume Game');
    assert.equal(pauseBtn.getAttribute('title'), 'Resume Game');
    assert.equal(pauseIcon.textContent, 'play_arrow');

    modal.togglePause(false);
    assert.equal(resumedCalls, 1);
    assert.equal(pauseBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(pauseBtn.getAttribute('aria-label'), 'Pause Game');
    assert.equal(pauseBtn.getAttribute('title'), 'Pause Game');
    assert.equal(pauseIcon.textContent, 'pause');

    // Clicking pause button toggles pause on and off
    pauseBtn.click();
    assert.equal(pauseBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(pauseBtn.getAttribute('aria-label'), 'Resume Game');
    pauseBtn.click();
    assert.equal(pauseBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(pauseBtn.getAttribute('aria-label'), 'Pause Game');
  } finally {
    modal.close();
    if (Sound.isMuted() !== initialMuted) {
      Sound.toggleMute();
    }
  }
});

check('scripts/check_aria_controls.mjs rejects unmigrated custom tab attributes and unsynced toggle handlers', () => {
  const badTabMarkup = `
    export function renderBad() {
      return '<button data-slot-tab="hat">Hats</button>';
    }
    export function bindBad() {
      document.querySelectorAll('[data-slot-tab]').forEach((b) => b.addEventListener('click', () => {}));
    }
  `;
  const tabViolations = scanAriaControlsSource(badTabMarkup, 'src/components/BadModal.js');
  assert.ok(tabViolations.some((v) => v.rule === 'raw-custom-tab-button'), 'Expected raw-custom-tab-button violation');
  assert.ok(tabViolations.some((v) => v.rule === 'click-only-custom-tab-listener'), 'Expected click-only-custom-tab-listener violation');

  const badToggleHandler = `
    export function onToggle(icon, isPaused) {
      icon.textContent = isPaused ? 'play_arrow' : 'pause';
    }
  `;
  const toggleViolations = scanAriaControlsSource(badToggleHandler, 'src/components/BadToggle.js');
  assert.ok(toggleViolations.some((v) => v.rule === 'toggle-handler-without-aria-sync'), 'Expected toggle-handler-without-aria-sync violation');

  const badFilterAndDrawerMarkup = `
    export function renderBadControls() {
      return \`
        <button class="roster-filter-btn" data-filter="all">All</button>
        <button class="villain-switch-btn" data-villain-id="sugar_king">King</button>
        <button id="action-feed-btn" class="sanctuary-dock-btn">Feed</button>
        <button type="button" data-inspect-artifact-id="star_coral">Relic</button>
      \`;
    }
  `;
  const extraViolations = scanAriaControlsSource(badFilterAndDrawerMarkup, 'src/views/BadControlsView.js');
  assert.equal(
    extraViolations.filter((v) => v.rule === 'raw-filter-toggle-button').length,
    2,
    'Expected raw-filter-toggle-button violations for unmigrated filter and selector buttons'
  );
  assert.equal(
    extraViolations.filter((v) => v.rule === 'raw-drawer-disclosure-button').length,
    2,
    'Expected raw-drawer-disclosure-button violations for unmigrated drawer and relic disclosure buttons'
  );

  const goodSource = `
    import { renderTabList, bindTabList, syncToggleButton, renderToggleGroup, renderDisclosureButton, disclosureTriggerAttrs } from '../utils/ariaControls.js';
    export function renderGood(isOpen) {
      return renderTabList({ id: 'tabs', items: [{ dataAttrs: { 'data-slot-tab': 'hat' } }] })
        + renderToggleGroup({ id: 'filters', ariaLabel: 'Filters', items: [{ pressed: true, dataAttrs: { 'data-filter': 'all' }, content: 'All' }] })
        + renderDisclosureButton({ id: 'action-feed-btn', expanded: isOpen, controls: 'sanctuary-drawer-sheet', content: 'Feed' })
        + \`<button \${disclosureTriggerAttrs({ expanded: isOpen, controls: 'panel' })} data-drawer="feed">Open</button>\`;
    }
    export function bindGood(btn, paused) {
      bindTabList('tabs', { onSelect: () => {} });
      syncToggleButton(btn, { pressed: paused, icon: paused ? 'play_arrow' : 'pause' });
    }
  `;
  assert.deepEqual(scanAriaControlsSource(goodSource, 'src/components/GoodModal.js'), []);
});

check('disclosureTriggerAttrs and renderDisclosureButton emit type="button", aria-expanded, and safe conditional aria-controls', () => {
  assert.equal(
    disclosureTriggerAttrs({ expanded: false, controls: 'sanctuary-drawer-sheet' }),
    'type="button" aria-expanded="false"'
  );
  assert.equal(
    disclosureTriggerAttrs({ expanded: true, controls: 'sanctuary-drawer-sheet' }),
    'type="button" aria-expanded="true" aria-controls="sanctuary-drawer-sheet"'
  );
  assert.equal(
    disclosureTriggerAttrs({ expanded: false, controls: 'sanctuary-mobile-more-tray', alwaysMounted: true }),
    'type="button" aria-expanded="false" aria-controls="sanctuary-mobile-more-tray"'
  );
  assert.equal(
    disclosureTriggerAttrs({ expanded: true, controls: '   ' }),
    'type="button" aria-expanded="true"'
  );

  const collapsedBtn = renderDisclosureButton({
    id: 'disc-1',
    expanded: false,
    controls: 'panel-1',
    className: 'drawer-btn',
    ariaLabel: 'Open panel',
    dataAttrs: { 'data-drawer': 'feed' },
    content: 'Feed'
  });
  assert.match(collapsedBtn, /^<button type="button" aria-expanded="false" id="disc-1" class="drawer-btn" aria-label="Open panel" data-drawer="feed">Feed<\/button>$/);
  assert.doesNotMatch(collapsedBtn, /aria-controls=/);

  const expandedBtn = renderDisclosureButton({
    id: 'disc-2',
    expanded: true,
    controls: 'panel-"quoted"',
    content: 'Open'
  });
  assert.match(expandedBtn, /^<button type="button" aria-expanded="true" aria-controls="panel-&quot;quoted&quot;" id="disc-2">Open<\/button>$/);
});

check('PetSanctuaryView exposes disclosure ARIA on all 12 drawer buttons without dangling aria-controls and renderToggleGroup on wardrobe/roster filters', () => {
  const mobileIds = [
    'mobile-action-roster-btn',
    'mobile-action-expedition-btn',
    'mobile-action-workout-btn',
    'mobile-action-feed-btn',
    'mobile-action-bath-btn',
    'mobile-action-wardrobe-btn'
  ];
  const desktopIds = [
    'action-feed-btn',
    'action-bath-btn',
    'action-wardrobe-btn',
    'action-roster-dock-btn',
    'action-expedition-btn',
    'action-workout-btn'
  ];
  const allDrawerIds = [...mobileIds, ...desktopIds];

  try {
    // Closed state: zero dangling aria-controls="sanctuary-drawer-sheet"
    store.closeSanctuaryDrawer();
    const closedHtml = renderPetSanctuaryView();
    assert.ok(!closedHtml.includes('id="sanctuary-drawer-sheet"'), 'Drawer sheet must not render when closed');
    assert.ok(!closedHtml.includes('aria-controls="sanctuary-drawer-sheet"'), 'Closed drawer buttons must not emit dangling aria-controls');
    for (const id of allDrawerIds) {
      assert.match(
        closedHtml,
        new RegExp(`<button type="button" aria-expanded="false" id="${id}"`),
        `Expected closed disclosure button #${id}`
      );
    }

    // Open wardrobe drawer: active pair has aria-expanded="true" + aria-controls="sanctuary-drawer-sheet"
    store.openSanctuaryDrawer('wardrobe');
    const wardrobeHtml = renderPetSanctuaryView();
    assert.ok(wardrobeHtml.includes('id="sanctuary-drawer-sheet"'), 'Drawer sheet renders when wardrobe is open');
    assert.match(wardrobeHtml, /<button type="button" aria-expanded="true" aria-controls="sanctuary-drawer-sheet" id="mobile-action-wardrobe-btn"/);
    assert.match(wardrobeHtml, /<button type="button" aria-expanded="true" aria-controls="sanctuary-drawer-sheet" id="action-wardrobe-btn"/);
    assert.match(wardrobeHtml, /<button type="button" aria-expanded="false" id="action-feed-btn"/);
    assert.match(wardrobeHtml, /role="group" aria-label="Wardrobe gear categories"/);
    const wardrobeTabs = wardrobeHtml.match(/<button type="button" class="wardrobe-category-tab[^"]*" data-category="[^"]+" aria-pressed="(true|false)"/g) || [];
    assert.equal(wardrobeTabs.length, 4, `Expected 4 wardrobe category toggle buttons, got ${wardrobeTabs.length}`);

    // Open roster drawer: #sanctuary-roster-filter-bar renders via renderToggleGroup
    store.openSanctuaryDrawer('roster');
    const rosterHtml = renderPetSanctuaryView();
    assert.match(rosterHtml, /<button type="button" aria-expanded="true" aria-controls="sanctuary-drawer-sheet" id="mobile-action-roster-btn"/);
    assert.match(rosterHtml, /<button type="button" aria-expanded="true" aria-controls="sanctuary-drawer-sheet" id="action-roster-dock-btn"/);
    assert.match(rosterHtml, /id="sanctuary-roster-filter-bar" role="group" aria-label="Filter companion roster by archetype"/);
    const rosterFilters = rosterHtml.match(/<button type="button" class="roster-filter-btn[^"]*" data-filter="[^"]+" aria-pressed="(true|false)"/g) || [];
    assert.ok(rosterFilters.length >= 4, `Expected roster archetype filter toggle buttons, got ${rosterFilters.length}`);
  } finally {
    store.closeSanctuaryDrawer();
  }
});

check('BattleView #villain-switcher-dock uses renderToggleGroup and syncs aria-pressed live on click', () => {
  try {
    abandonBattleIfRunning();
    const html = renderBattleView();
    assert.match(html, /<div id="villain-switcher-dock" role="group" aria-label="Villain switcher"/);
    assert.doesNotMatch(html, /<nav id="villain-switcher-dock"/);

    document.body.setMockHtml(html);
    attachBattleListeners();
    const dock = document.getElementById('villain-switcher-dock');
    assert.ok(dock, 'Expected #villain-switcher-dock');
    const buttons = Array.from(dock.querySelectorAll('.villain-switch-btn'));
    assert.ok(buttons.length >= 2, `Expected at least 2 villain switcher buttons, got ${buttons.length}`);

    const initiallyPressed = buttons.filter((b) => b.getAttribute('aria-pressed') === 'true');
    assert.equal(initiallyPressed.length, 1, 'Exactly one villain should initially have aria-pressed="true"');
    const targetBtn = buttons.find((b) => b.getAttribute('aria-pressed') === 'false');
    assert.ok(targetBtn, 'Expected an unselected villain button');

    targetBtn.click();
    assert.equal(targetBtn.getAttribute('aria-pressed'), 'true', 'Clicked villain button must update aria-pressed to true');
    assert.equal(initiallyPressed[0].getAttribute('aria-pressed'), 'false', 'Previously selected villain button must update aria-pressed to false');
  } finally {
    abandonBattleIfRunning();
    document.body.setMockHtml('');
  }
});

check('ParentPortalView #screentime-kid-pill-bar and #report-kid-pill-bar render via renderToggleGroup with aria-pressed', () => {
  store.state.activeView = 'parent_portal';
  try {
    setActiveAdminTab('screentime');
    const screentimeHtml = renderParentPortalView();
    assert.match(screentimeHtml, /id="screentime-kid-pill-bar" role="group" aria-label="Filter screen time by child"/);
    const screentimePills = screentimeHtml.match(/<button type="button" class="screentime-kid-pill[^"]*" data-screentime-kid="[^"]+" aria-pressed="(true|false)"/g) || [];
    assert.ok(screentimePills.length >= 2, `Expected screen time child filter pills with aria-pressed, got ${screentimePills.length}`);

    setActiveAdminTab('reports');
    const reportsHtml = renderParentPortalView();
    assert.match(reportsHtml, /id="report-kid-pill-bar" role="group" aria-label="Filter weekly report by child"/);
    const reportPills = reportsHtml.match(/<button type="button" class="report-kid-pill[^"]*" data-report-kid="[^"]+" aria-pressed="(true|false)"/g) || [];
    assert.ok(reportPills.length >= 2, `Expected weekly report child filter pills with aria-pressed, got ${reportPills.length}`);
  } finally {
    setActiveAdminTab('approvals');
  }
});

check('HeroHQView Expedition Relic buttons expose aria-expanded and conditional aria-controls="hq-artifact-inspect-panel"', () => {
  try {
    teardownHeroHQView();
    document.body.setMockHtml(renderHeroHQView());
    attachHeroHQListeners();
    const openShowcaseBtn = document.getElementById('hq-view-all-trophies-btn');
    assert.ok(openShowcaseBtn, 'Expected All Trophies button');
    openShowcaseBtn.click();

    // Panel closed initially: all relic buttons have aria-expanded="false" and no aria-controls
    const closedModalHtml = renderHeroHQView();
    assert.ok(!closedModalHtml.includes('id="hq-artifact-inspect-panel"'), 'Inspect panel must not render before a relic is selected');
    assert.ok(!closedModalHtml.includes('aria-controls="hq-artifact-inspect-panel"'), 'Closed relic buttons must not emit dangling aria-controls');
    const closedRelicBtns = closedModalHtml.match(/<button type="button" aria-expanded="false"[^>]*data-inspect-artifact-id="[^"]+"/g) || [];
    assert.ok(closedRelicBtns.length >= 4, `Expected at least 4 collapsed relic disclosure buttons, got ${closedRelicBtns.length}`);

    // Click first relic button -> panel opens and only that button has aria-expanded="true" + aria-controls
    document.body.setMockHtml(closedModalHtml);
    attachHeroHQListeners();
    const firstRelicBtn = document.querySelector('[data-inspect-artifact-id]');
    assert.ok(firstRelicBtn, 'Expected relic button in DOM');
    const selectedId = firstRelicBtn.getAttribute('data-inspect-artifact-id');
    firstRelicBtn.click();

    const openModalHtml = renderHeroHQView();
    assert.ok(openModalHtml.includes('id="hq-artifact-inspect-panel"'), 'Inspect panel renders after clicking a relic');
    assert.match(
      openModalHtml,
      new RegExp(`<button type="button" aria-expanded="true" aria-controls="hq-artifact-inspect-panel"[^>]*data-inspect-artifact-id="${selectedId}"`)
    );
    const expandedRelicBtns = openModalHtml.match(/aria-expanded="true" aria-controls="hq-artifact-inspect-panel"/g) || [];
    assert.equal(expandedRelicBtns.length, 1, 'Only the selected relic button should be expanded');

    // Cleanly close modal
    document.body.setMockHtml(openModalHtml);
    attachHeroHQListeners();
    const closeBtn = document.getElementById('hq-close-all-trophies-btn');
    if (closeBtn) closeBtn.click();
  } finally {
    teardownHeroHQView();
    document.body.setMockHtml('');
  }
});

console.log(`\n✅ All ${passed} ARIA unit checks passed!\n`);
process.exit(0);

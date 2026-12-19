// Verifies Hero HQ 2D figurine stage, empty trophy pedestal one-tap pinning,
// timer teardown on view exit, dead code removal, and per-hero ledger parity.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { store } from '../src/state/store.js';
import { walletService } from '../src/services/walletService.js';
import {
  renderHeroHQView,
  attachHeroHQListeners,
  teardownHeroHQView,
  resolveHeroHQViewModel
} from '../src/views/HeroHQView.js';

let passed = 0;
let failed = 0;

function check(desc, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${desc}`);
    passed += 1;
  } catch (err) {
    failed += 1;
    console.error(`  ❌ FAIL: ${desc}\n     ${err.message}`);
  }
}

function mountHQ() {
  const html = renderHeroHQView();
  document.body.setMockHtml(html);
  attachHeroHQListeners();
  return html;
}

console.log('🧪 Verifying Hero HQ 2D stage, trophy pinning, timer teardown, and per-hero ledger state...\n');

// ---------------------------------------------------------------------------
// 1. Source hygiene: zero orphaned 3D viewer or unreachable preview references
// ---------------------------------------------------------------------------
check('HeroHQView.js has no references to #hq-roaming-pet-3d, initPet3DViewer, Pet3DViewer, or activePreviewItem', () => {
  const src = fs.readFileSync('src/views/HeroHQView.js', 'utf8');
  assert.equal(src.includes('hq-roaming-pet-3d'), false, 'must not reference hq-roaming-pet-3d');
  assert.equal(src.includes('initPet3DViewer'), false, 'must not reference initPet3DViewer');
  assert.equal(src.includes('Pet3DViewer'), false, 'must not import Pet3DViewer');
  assert.equal(src.includes('activePreviewItem'), false, 'must not reference activePreviewItem');
  assert.equal(src.includes('hq-cancel-preview-btn'), false, 'must not reference hq-cancel-preview-btn');
});

// ---------------------------------------------------------------------------
// 2. Empty trophy pedestal pinning workflow
// ---------------------------------------------------------------------------
store.init();
walletService._resetForTest();
store.state.heroes = [
  {
    id: 'hero_1',
    name: 'Milo',
    coins: 200,
    points: 0,
    xp: 0,
    level: 2,
    streak: 5,
    featuredTrophyIds: ['rookie_hero_crest', null, null, null]
  }
];
store.state.selectedHero = store.state.heroes[0];
store.state.heroHQ = {
  ...store.state.heroHQ,
  featuredTrophyIds: ['rookie_hero_crest', null, null, null],
  redecorateDrawerOpen: false
};
store.state.choresCompletedCount = 10;
store.state.brushStreak = 7;

check('Clicking an empty [data-pin-slot] pedestal opens All Trophies Showcase targeting that exact slot', () => {
  mountHQ();
  const slot1Btn = document.querySelector('[data-pin-slot="1"]');
  assert.ok(slot1Btn, 'empty spotlight slot #2 (data-pin-slot="1") must exist');

  slot1Btn.click();
  const modalHtml = mountHQ();

  assert.ok(modalHtml.includes('id="hq-all-trophies-modal-backdrop"'), 'All Trophies modal must open');
  assert.ok(modalHtml.includes('id="hq-pin-target-banner"'), 'amber target slot banner must render');
  assert.ok(modalHtml.includes('Pinning to Spotlight Trophy #2'), 'banner must indicate Spotlight Trophy #2');
  assert.ok(modalHtml.includes('Pin to #2'), 'trophy cards must render direct Pin to #2 buttons');

  const directPinBtn = document.querySelector('.hq-showcase-direct-pin-btn');
  assert.ok(directPinBtn, 'direct pin button must exist on earned trophy card');
  const chosenTrophyId = directPinBtn.getAttribute('data-pin-trophy-id');
  assert.ok(chosenTrophyId, 'direct pin button must carry data-pin-trophy-id');
  assert.equal(directPinBtn.getAttribute('data-target-slot'), '1', 'direct pin button must target slot 1');

  directPinBtn.click();
  const afterPinHtml = mountHQ();
  assert.equal(afterPinHtml.includes('id="hq-all-trophies-modal-backdrop"'), false, 'modal closes after one-tap pin');
  assert.equal(store.state.selectedHero.featuredTrophyIds[1], chosenTrophyId, 'selected trophy is pinned to slot index 1');
  assert.ok(afterPinHtml.includes(`data-inspect-trophy-id="${chosenTrophyId}"`), 'pinned trophy renders on back-wall pedestal');
});

// ---------------------------------------------------------------------------
// 3. Figurine CSS reaction state transitions & timer cleanup on view exit
// ---------------------------------------------------------------------------
const activeReactionTimeouts = new Set();
const realSetTimeout = global.setTimeout;
const realClearTimeout = global.clearTimeout;
global.setTimeout = (fn, delay, ...args) => {
  const id = realSetTimeout(fn, delay, ...args);
  if (delay === 3500 || delay === 2500) {
    activeReactionTimeouts.add(id);
  }
  return id;
};
global.clearTimeout = (id) => {
  activeReactionTimeouts.delete(id);
  return realClearTimeout(id);
};

check('Tapping #hq-slot-bed and #hq-slot-petLounge triggers CSS reaction classes on #hq-roaming-pet and teardown clears timers', () => {
  teardownHeroHQView();
  activeReactionTimeouts.clear();

  let html = mountHQ();
  assert.ok(html.includes('id="hq-roaming-pet" data-pet-reaction="idle"'), 'companion starts in idle reaction state');

  // Tap Bed -> napping
  const bedBtn = document.getElementById('hq-slot-bed');
  assert.ok(bedBtn, '#hq-slot-bed must exist');
  bedBtn.click();
  html = mountHQ();
  assert.ok(html.includes('data-pet-reaction="napping"'), 'bed tap transitions #hq-roaming-pet to napping');
  assert.ok(html.includes('hq-pet-napping'), 'bed tap applies hq-pet-napping CSS animation class');
  assert.equal(activeReactionTimeouts.size, 1, 'bed tap schedules a 3500ms nap timeout');

  // Tap Pet Lounge -> bouncing (cancels nap cleanly)
  const loungeBtn = document.getElementById('hq-slot-petLounge');
  assert.ok(loungeBtn, '#hq-slot-petLounge must exist');
  loungeBtn.click();
  html = mountHQ();
  assert.ok(html.includes('data-pet-reaction="bouncing"'), 'lounge tap transitions #hq-roaming-pet to bouncing');
  assert.ok(html.includes('hq-pet-bouncing'), 'lounge tap applies hq-pet-bouncing CSS animation class');
  assert.equal(html.includes('hq-pet-napping'), false, 'lounge tap clears napping class');
  assert.equal(activeReactionTimeouts.size, 1, 'lounge tap replaces nap timeout with 2500ms bounce timeout');

  // Navigate away -> teardown clears pending timers and resets reaction
  teardownHeroHQView();
  assert.equal(activeReactionTimeouts.size, 0, `teardownHeroHQView must clear all pending reaction timeouts (remaining: ${activeReactionTimeouts.size})`);

  html = mountHQ();
  assert.ok(html.includes('data-pet-reaction="idle"'), 'teardown resets companion figurine to idle state');
  assert.equal(html.includes('hq-pet-bouncing'), false, 'teardown clears bouncing class');
});

global.setTimeout = realSetTimeout;
global.clearTimeout = realClearTimeout;

// ---------------------------------------------------------------------------
// 4. Per-hero ledger parity in Hero HQ header, Redecorate drawer, and store
// ---------------------------------------------------------------------------
check('Hero HQ header and Redecorate drawer display identical per-hero ledger balance, theme, and furniture ownership', () => {
  walletService._resetForTest();
  walletService.setLedgerMode('authoritative');

  const heroA = { id: 'hero_a', name: 'Ava', coins: 999, points: 0, xp: 0, level: 2 };
  const heroB = { id: 'hero_b', name: 'Leo', coins: 999, points: 0, xp: 0, level: 2 };
  store.state.heroes = [heroA, heroB];
  // Deliberately stale legacy state to prove drawer & HQ ignore it in ledger mode
  store.state.heroHQ = {
    themeId: 'dino_treehouse',
    isNightMode: false,
    equippedFurniture: { bed: 'dino_leaf_canopy', petLounge: 'dino_moss_trampoline', desk: 'dino_holo_desk', decor: 'starlight_projector_lamp', rug: 'hero_road_rug' },
    unlockedFurnitureIds: ['dino_leaf_canopy', 'starship_sleep_pod'],
    featuredTrophyIds: ['rookie_hero_crest'],
    redecorateDrawerOpen: true,
    redecorateActiveCategory: 'bed'
  };

  walletService._injectSnapshotForTest({
    wallets: {
      hero_a: { balances: { HABIT_TOKENS: 125, GOLD_POINTS: 0, HERO_XP: 0 } },
      hero_b: { balances: { HABIT_TOKENS: 40, GOLD_POINTS: 0, HERO_XP: 0 } }
    },
    heroes: [
      {
        id: 'hero_a',
        name: 'Ava',
        hq: {
          activeTheme: 'galactic_starship',
          isNightMode: true,
          placedFurniture: { bed: 'starship_sleep_pod' }
        }
      },
      {
        id: 'hero_b',
        name: 'Leo',
        hq: {
          activeTheme: 'wizard_spire',
          isNightMode: false,
          placedFurniture: { bed: 'dino_leaf_canopy' }
        }
      }
    ],
    inventory: [
      { heroId: 'hero_a', kind: 'hq_furniture', itemId: 'starship_sleep_pod', qty: 1 }
    ]
  });

  // Hero A: 125 tokens, owns & has equipped starship_sleep_pod
  store.state.selectedHero = heroA;
  const vmA = resolveHeroHQViewModel(store.getState());
  assert.equal(vmA.coins, 125, 'Hero A view model reads 125 Habit Tokens from ledger');
  assert.equal(vmA.heroHQ.themeId, 'galactic_starship', 'Hero A view model reads galactic_starship theme');
  assert.equal(vmA.equipped.bed, 'starship_sleep_pod', 'Hero A view model reads starship_sleep_pod');
  assert.equal(store.isHQFurnitureOwnedByHero('hero_a', 'starship_sleep_pod'), true, 'Hero A owns starship_sleep_pod');
  assert.equal(store.isHQFurnitureOwnedByHero('hero_b', 'starship_sleep_pod'), false, 'Hero B does NOT own starship_sleep_pod');

  const htmlA = renderHeroHQView();
  const drawerIdxA = htmlA.indexOf('id="hq-redecorate-backdrop"');
  assert.ok(drawerIdxA > 0, 'Redecorate drawer renders when open');
  const headerHtmlA = htmlA.slice(0, drawerIdxA);
  const drawerHtmlA = htmlA.slice(drawerIdxA);
  assert.ok(headerHtmlA.includes('>125<'), 'Hero HQ header shows 125 Habit Tokens for Hero A');
  assert.ok(drawerHtmlA.includes('>125<'), 'Redecorate drawer shows 125 Habit Tokens for Hero A');
  assert.equal(drawerHtmlA.includes('>999<'), false, 'Redecorate drawer must NOT show stale legacy 999 coins');
  assert.ok(drawerHtmlA.includes('IN ROOM'), 'Drawer marks Hero A equipped bed as IN ROOM');

  // Hero B: 40 tokens, does NOT own starship_sleep_pod (cost 80), cannot unlock or equip it
  store.state.selectedHero = heroB;
  const vmB = resolveHeroHQViewModel(store.getState());
  assert.equal(vmB.coins, 40, 'Hero B view model reads 40 Habit Tokens from ledger');
  assert.equal(vmB.heroHQ.themeId, 'wizard_spire', 'Hero B view model reads wizard_spire theme');
  assert.equal(vmB.equipped.bed, 'dino_leaf_canopy', 'Hero B view model reads dino_leaf_canopy');

  const htmlB = renderHeroHQView();
  const drawerIdxB = htmlB.indexOf('id="hq-redecorate-backdrop"');
  const headerHtmlB = htmlB.slice(0, drawerIdxB);
  const drawerHtmlB = htmlB.slice(drawerIdxB);
  assert.ok(headerHtmlB.includes('>40<'), 'Hero HQ header shows 40 Habit Tokens for Hero B');
  assert.ok(drawerHtmlB.includes('>40<'), 'Redecorate drawer shows 40 Habit Tokens for Hero B');
  assert.equal(drawerHtmlB.includes('>999<'), false, 'Redecorate drawer must NOT show stale legacy 999 coins for Hero B');

  // Store mutations read ledger balance (40 < 80) instead of legacy heroB.coins (999)
  const unlockResB = store.unlockHQFurniture('starship_sleep_pod', true);
  assert.equal(unlockResB.success, false, 'Hero B with 40 ledger tokens cannot unlock 80-token bed even though legacy coins=999');
  const equipResB = store.equipHQFurniture('bed', 'starship_sleep_pod');
  assert.equal(equipResB, false, 'Hero B cannot equip unowned starship_sleep_pod');

  // Hero A can equip an owned item and getHeroHQ reflects it immediately
  store.state.selectedHero = heroA;
  const equipStarterA = store.equipHQFurniture('bed', 'dino_leaf_canopy');
  assert.equal(equipStarterA, true, 'Hero A can equip owned starter bed');
  assert.equal(store.getHeroHQ('hero_a').placedFurniture.bed, 'dino_leaf_canopy', 'getHeroHQ(hero_a) immediately reflects new placement');
  const equipOwnedA = store.equipHQFurniture('bed', 'starship_sleep_pod');
  assert.equal(equipOwnedA, true, 'Hero A can re-equip owned starship_sleep_pod');
  assert.equal(store.getHeroHQ('hero_a').placedFurniture.bed, 'starship_sleep_pod', 'getHeroHQ(hero_a) immediately reflects re-equipped bed');

  walletService._resetForTest();
});

console.log('\n=============================================');
console.log(`HERO HQ VERIFICATION: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================');
process.exit(failed > 0 ? 1 : 0);

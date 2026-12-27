/**
 * scratch/verify_recently_unlocked_per_hero_and_heroforge_sync.mjs
 *
 * Verifies:
 *  1. Single-hero households retain the 4 starter items in recentlyUnlocked and ShopView carousel.
 *  2. Battle trophy unlocks write only to the active hero's recentlyUnlocked (no sibling leakage).
 *  3. A second sibling defeating the same boss independently unlocks that trophy.
 *  4. switchHero swaps selectedHero.recentlyUnlocked and state.recentlyUnlocked cleanly.
 *  5. Legacy top-level recentlyUnlocked migrates ONLY to heroes[0], leaving siblings with starter items.
 *  6. Per-hero cloud hydration merges recentlyUnlocked by item ID, caps at 100 entries, ignores
 *     household-root cloudData.recentlyUnlocked when heroes carry per-hero arrays, and migrates
 *     legacy top-level cloudData.recentlyUnlocked only to heroes[0].
 *  7. Dormant heroForge is omitted from outbound cloud sync payloads/snapshots and ignored by cloud hydration.
 */
import assert from 'node:assert/strict';
import './setup_mock_env.js';
import { store } from '../src/state/store.js';
import { registerCatalog } from '../src/state/storeCatalogs.js';
import * as hygieneBossesCatalog from '../src/data/hygieneBossesData.js';
import * as heroHQCatalog from '../src/data/heroHQData.js';
import * as cloudHydration from '../src/state/workflows/cloudHydration.js';
import { completeToothbrushBattle } from '../src/state/workflows/battleWorkflow.js';
import { renderShopView, setShopMode, resetShopViewState } from '../src/views/ShopView.js';
import { buildCloudStateSnapshot } from '../src/services/firestoreSyncService.js';
import { mergeRecentlyUnlocked, RECENTLY_UNLOCKED_CAP } from '../src/utils/heroProfileMerge.js';

registerCatalog('hygieneBosses', hygieneBossesCatalog);
registerCatalog('heroHQ', heroHQCatalog);
registerCatalog('cloudHydration', cloudHydration);

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}`);
    console.error('    ', err?.stack || err?.message || err);
    failed++;
  }
}

console.log('\n🧪 Verifying per-hero recentlyUnlocked scoping and heroForge sync removal\n');

// 1. Single-hero starter items preserved in store and ShopView
test('Single-hero household keeps the 4 starter items in recentlyUnlocked and ShopView carousel', () => {
  localStorage.clear();
  store.init();
  const state = store.getState();
  const hero = store.getSelectedHero();

  assert.equal(Array.isArray(hero.recentlyUnlocked), true, 'selectedHero.recentlyUnlocked is an array');
  assert.equal(hero.recentlyUnlocked.length, 4, 'Starter hero has 4 starter recentlyUnlocked items');
  assert.deepEqual(
    hero.recentlyUnlocked.map((i) => i.id),
    ['rocket_badge', 'wizard_hat', 'gem_trove', 'star_trophy']
  );
  assert.deepEqual(
    state.recentlyUnlocked.map((i) => i.id),
    ['rocket_badge', 'wizard_hat', 'gem_trove', 'star_trophy']
  );

  resetShopViewState();
  setShopMode('digital');
  const html = renderShopView();
  assert.ok(html.includes('id="shop-recent-unlocked-carousel"'), 'Carousel renders in Digital Gear mode');
  assert.ok(html.includes('Hero Rocket Badge'), 'Starter item Hero Rocket Badge renders');
  assert.ok(html.includes('Awesome Job Star'), 'Starter item Awesome Job Star renders');
});

// 2 & 3 & 4. Independent sibling battle unlocks, duplicate trophy unlock for second sibling, and hero switching
test('Siblings earn boss trophies independently and switchHero swaps recentlyUnlocked and ShopView', () => {
  localStorage.clear();
  store.init();

  const heroA = store.getSelectedHero();
  const heroB = store.addHero({ name: 'Maya', role: 'Star Ranger', switchToHero: false });
  assert.ok(heroA && heroB && heroA.id !== heroB.id, 'Two distinct siblings exist');

  // Sibling A defeats sugar_bandit
  store.switchHero(heroA.id);
  const colA = store.getBossColosseumState();
  colA.hasAwardedVictory = false;
  colA.victoryReward = null;
  const rewardA = completeToothbrushBattle(store, 'sugar_bandit', 120, 90, { flawlessZones: 4 });
  assert.ok(rewardA && rewardA.trophyId, 'Sibling A earned a boss trophy');
  const trophyId = rewardA.trophyId;

  assert.ok(
    store.getSelectedHero().recentlyUnlocked.some((r) => r.id === trophyId),
    'Sibling A selectedHero.recentlyUnlocked contains the boss trophy'
  );
  assert.ok(
    store.getState().recentlyUnlocked.some((r) => r.id === trophyId),
    'state.recentlyUnlocked mirrors Sibling A trophy'
  );

  const heroBInListBefore = store.getState().heroes.find((h) => h.id === heroB.id);
  assert.equal(
    heroBInListBefore.recentlyUnlocked.some((r) => r.id === trophyId),
    false,
    'Sibling B does NOT receive Sibling A trophy'
  );
  assert.equal(heroBInListBefore.recentlyUnlocked.length, 4, 'Sibling B still has only the 4 starter items');

  // Switch to Sibling B: ShopView should NOT show Sibling A's trophy
  store.switchHero(heroB.id);
  assert.equal(
    store.getSelectedHero().recentlyUnlocked.some((r) => r.id === trophyId),
    false,
    'After switching to Sibling B, selectedHero.recentlyUnlocked does not contain Sibling A trophy'
  );
  assert.equal(
    store.getState().recentlyUnlocked.some((r) => r.id === trophyId),
    false,
    'After switching to Sibling B, state.recentlyUnlocked mirrors Sibling B'
  );

  resetShopViewState();
  setShopMode('digital');
  const shopHtmlB = renderShopView();
  assert.ok(!shopHtmlB.includes(`/assets/rewards/${trophyId}.svg`), 'Sibling B ShopView hides Sibling A trophy');

  // Sibling B defeats the SAME boss (sugar_bandit) and must independently unlock the same trophy
  const colB = store.getBossColosseumState();
  colB.hasAwardedVictory = false;
  colB.victoryReward = null;
  const rewardB = completeToothbrushBattle(store, 'sugar_bandit', 120, 88, {});
  assert.equal(rewardB.trophyId, trophyId, 'Sibling B defeats the same boss');
  assert.ok(
    store.getSelectedHero().recentlyUnlocked.some((r) => r.id === trophyId),
    'Sibling B independently unlocks the same boss trophy'
  );

  const shopHtmlBAfter = renderShopView();
  assert.ok(shopHtmlBAfter.includes(`/assets/rewards/${trophyId}.svg`), 'Sibling B ShopView now displays their newly earned trophy');

  // Switch back to Sibling A and verify A still has their trophy intact
  store.switchHero(heroA.id);
  assert.ok(
    store.getSelectedHero().recentlyUnlocked.some((r) => r.id === trophyId),
    'Sibling A still has their boss trophy after switching back'
  );

  // Verify localStorage reload preserves per-hero recentlyUnlocked without duplicating top-level mirror
  store.flushPendingLocalSave();
  store.init();
  const reloadedA = store.getState().heroes.find((h) => h.id === heroA.id);
  const reloadedB = store.getState().heroes.find((h) => h.id === heroB.id);
  assert.ok(reloadedA.recentlyUnlocked.some((r) => r.id === trophyId), 'Sibling A trophy survives localStorage reload');
  assert.ok(reloadedB.recentlyUnlocked.some((r) => r.id === trophyId), 'Sibling B trophy survives localStorage reload');
});

// 5. Legacy top-level recentlyUnlocked migration copies ONLY to heroes[0]
test('Legacy top-level recentlyUnlocked migrates only to heroes[0] during reconcileCatalogsAndHeroFields', () => {
  localStorage.clear();
  store.init();

  const legacyState = store.getState();
  legacyState.recentlyUnlocked = [
    { id: 'legacy_boss_trophy', title: 'Legacy Boss Trophy', type: 'Trophy', image: '/assets/rewards/legacy_boss_trophy.svg' },
    { id: 'rocket_badge', title: 'Hero Rocket Badge', type: 'Sticker', image: '/assets/rewards/rocket_badge.svg' }
  ];
  legacyState.heroes = [
    { id: 'hero_legacy_0', name: 'Leo', role: 'Knight', coins: 10, points: 5, level: 1 },
    { id: 'hero_legacy_1', name: 'Aria', role: 'Mage', coins: 10, points: 5, level: 1 }
  ];
  legacyState.selectedHero = { ...legacyState.heroes[1] };

  store.reconcileCatalogsAndHeroFields(legacyState);

  const h0 = legacyState.heroes[0];
  const h1 = legacyState.heroes[1];
  assert.ok(h0.recentlyUnlocked.some((r) => r.id === 'legacy_boss_trophy'), 'heroes[0] receives legacy top-level recentlyUnlocked');
  assert.equal(h1.recentlyUnlocked.some((r) => r.id === 'legacy_boss_trophy'), false, 'heroes[1] does NOT receive legacy top-level recentlyUnlocked');
  assert.deepEqual(
    h1.recentlyUnlocked.map((r) => r.id),
    ['rocket_badge', 'wizard_hat', 'gem_trove', 'star_trophy'],
    'heroes[1] gets cloned starter items'
  );
  // Active hero is heroes[1], so top-level mirror matches heroes[1]
  assert.equal(legacyState.recentlyUnlocked.some((r) => r.id === 'legacy_boss_trophy'), false, 'Mirror matches active sibling heroes[1]');
});

// 6. Per-hero cloud hydration, legacy cloud fallback, deduplication, and 100-entry cap
test('Cloud hydration merges recentlyUnlocked per hero, ignores top-level overwrite when per-hero exists, and caps at 100', () => {
  localStorage.clear();
  store.init();

  const state = store.getState();
  state.heroes = [
    {
      id: 'hero_a',
      name: 'Leo',
      recentlyUnlocked: [
        { id: 'trophy_local_a', title: 'Local A Trophy', type: 'Trophy' },
        { id: 'rocket_badge', title: 'Hero Rocket Badge', type: 'Sticker' }
      ]
    },
    {
      id: 'hero_b',
      name: 'Maya',
      recentlyUnlocked: [
        { id: 'trophy_local_b', title: 'Local B Trophy', type: 'Trophy' }
      ]
    }
  ];
  state.selectedHero = { ...state.heroes[1] };

  store.hydrateFromCloud({
    heroes: [
      {
        id: 'hero_a',
        name: 'Leo',
        recentlyUnlocked: [
          { id: 'trophy_cloud_a', title: 'Cloud A Trophy', type: 'Trophy' },
          { id: 'rocket_badge', title: 'Hero Rocket Badge', type: 'Sticker' }
        ]
      },
      {
        id: 'hero_b',
        name: 'Maya',
        recentlyUnlocked: [
          { id: 'trophy_cloud_b', title: 'Cloud B Trophy', type: 'Trophy' }
        ]
      }
    ],
    // Stale household-root recentlyUnlocked from an older client should NOT overwrite per-hero arrays
    recentlyUnlocked: [
      { id: 'stale_household_trophy', title: 'Stale Root Trophy', type: 'Trophy' }
    ]
  });

  const hydrated = store.getState();
  const hA = hydrated.heroes.find((h) => h.id === 'hero_a');
  const hB = hydrated.heroes.find((h) => h.id === 'hero_b');

  assert.deepEqual(
    hA.recentlyUnlocked.map((r) => r.id),
    ['trophy_local_a', 'rocket_badge', 'trophy_cloud_a'],
    'Hero A merges local + cloud recentlyUnlocked deduplicated by id'
  );
  assert.deepEqual(
    hB.recentlyUnlocked.map((r) => r.id),
    ['trophy_local_b', 'trophy_cloud_b'],
    'Hero B merges its own local + cloud recentlyUnlocked'
  );
  assert.equal(
    hA.recentlyUnlocked.some((r) => r.id === 'stale_household_trophy') ||
    hB.recentlyUnlocked.some((r) => r.id === 'stale_household_trophy') ||
    hydrated.recentlyUnlocked.some((r) => r.id === 'stale_household_trophy'),
    false,
    'Stale top-level cloudData.recentlyUnlocked does not overwrite per-hero records'
  );

  // Verify 100-entry cap on mergeRecentlyUnlocked
  const bigLocal = Array.from({ length: 70 }, (_, i) => ({ id: `item_l_${i}`, title: `L ${i}` }));
  const bigRemote = Array.from({ length: 70 }, (_, i) => ({ id: `item_r_${i}`, title: `R ${i}` }));
  const mergedCapped = mergeRecentlyUnlocked(bigLocal, bigRemote);
  assert.equal(mergedCapped.length, RECENTLY_UNLOCKED_CAP, 'mergeRecentlyUnlocked caps at 100 entries');
});

test('Legacy cloud document with only top-level recentlyUnlocked migrates only to heroes[0]', () => {
  localStorage.clear();
  store.init();

  const state = store.getState();
  state.heroes = [
    { id: 'hero_0', name: 'Leo' },
    { id: 'hero_1', name: 'Maya' }
  ];
  state.selectedHero = { ...state.heroes[0] };

  store.hydrateFromCloud({
    heroes: [
      { id: 'hero_0', name: 'Leo' },
      { id: 'hero_1', name: 'Maya' }
    ],
    recentlyUnlocked: [
      { id: 'old_cloud_trophy', title: 'Old Cloud Trophy', type: 'Trophy' }
    ]
  });

  const hydrated = store.getState();
  const h0 = hydrated.heroes.find((h) => h.id === 'hero_0');
  const h1 = hydrated.heroes.find((h) => h.id === 'hero_1');
  assert.ok(h0.recentlyUnlocked.some((r) => r.id === 'old_cloud_trophy'), 'heroes[0] receives legacy cloud recentlyUnlocked');
  assert.equal(h1.recentlyUnlocked.some((r) => r.id === 'old_cloud_trophy'), false, 'heroes[1] does not receive legacy cloud recentlyUnlocked');
  assert.equal(h1.recentlyUnlocked.length, 4, 'heroes[1] gets 4 starter items');
});

// 7. heroForge is dropped from outbound cloud sync and ignored by cloud hydration
test('Dormant heroForge is omitted from cloud stateSnapshot and ignored by hydrateFromCloud', () => {
  localStorage.clear();
  store.init();

  const state = store.getState();
  state.heroForge = {
    customDyes: { local_armor: '#112233' },
    craftedHistory: ['local_craft_1']
  };

  const snap = buildCloudStateSnapshot(state, { includeDeletes: false, authoritative: false });
  assert.equal('heroForge' in snap, false, 'heroForge is omitted from buildCloudStateSnapshot');

  store.hydrateFromCloud({
    heroForge: {
      customDyes: { cloud_armor: '#FF5500' },
      craftedHistory: ['cloud_craft_1']
    },
    stateSnapshot: {
      heroForge: {
        customDyes: { snap_armor: '#00FF00' },
        craftedHistory: ['snap_craft_1']
      }
    }
  });

  const after = store.getState();
  assert.equal(after.heroForge?.customDyes?.cloud_armor, undefined, 'cloudData.heroForge is not merged');
  assert.equal(after.heroForge?.customDyes?.snap_armor, undefined, 'stateSnapshot.heroForge is not merged');
  assert.equal(after.heroForge?.customDyes?.local_armor, '#112233', 'Local dormant heroForge object untouched');
});

resetShopViewState();

console.log(`\n=============================================`);
console.log(`RECENTLY UNLOCKED & HEROFORGE: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================\n`);

process.exit(failed > 0 ? 1 : 0);

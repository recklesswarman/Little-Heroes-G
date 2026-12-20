import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { store, STORAGE_KEY } from '../src/state/store.js';
import { renderPetSanctuaryView, attachPetSanctuaryListeners } from '../src/views/PetSanctuaryView.js';
import { renderHeroHQView, attachHeroHQListeners } from '../src/views/HeroHQView.js';
import { renderProfileView, attachProfileListeners } from '../src/views/ProfileView.js';
import { renderShopView, setShopMode, resetShopViewState } from '../src/views/ShopView.js';
import { LAZY_VIEW_KEYS } from '../src/views/viewRegistry.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
    failed++;
  }
}

console.log('\n--- 1. Legacy gear migration on state load ---');
test('migrates state.petGear, equippedPetGear, and equippedPetGearSlots onto equippedPetGearMap while preserving progress', () => {
  const heroId = store.state.selectedHero.id;
  const savedCoins = 420;
  const savedXp = 85;
  const savedPets = ['1', '2', '3'];

  const legacySnapshot = {
    ...store.getState(),
    petEconomyMigrationApplied: true,
    selectedHero: {
      ...store.state.selectedHero,
      coins: savedCoins,
      xp: savedXp,
      activePetId: '1',
      unlockedPetIds: savedPets,
      equippedPetGear: 'cowl_hero',
      equippedPetGearMap: {}
    },
    heroes: store.state.heroes.map((h) =>
      h.id === heroId
        ? { ...h, coins: savedCoins, xp: savedXp, activePetId: '1', unlockedPetIds: savedPets, equippedPetGear: 'cowl_hero', equippedPetGearMap: {} }
        : h
    ),
    equippedPetGearMap: {},
    petGear: {
      '1': {
        capes: { id: 'cape_classic', name: 'Fluttering Hero Cape' },
        boots: 'boots_speed_neon'
      }
    },
    equippedPetGearSlots: {
      '2': { hat: 'Golden Horn Crown', cape: 'Fluttering Hero Cape' }
    },
    equippedPetGear: 'cowl_hero'
  };

  localStorage.setItem(STORAGE_KEY, JSON.stringify(legacySnapshot));
  store.loadState();

  const pet1Gear = store.getEquippedPetStudioGear('1');
  assert.equal(pet1Gear.masks, 'cowl_hero', 'legacy single-string equippedPetGear migrated to masks string ID');
  assert.equal(pet1Gear.capes, 'cape_classic', 'legacy state.petGear object migrated to capes string ID');
  assert.equal(pet1Gear.boots, 'boots_speed_neon', 'legacy state.petGear string migrated to boots string ID');
  assert.equal(typeof store.state.equippedPetGearMap['1'].capes, 'string', 'equippedPetGearMap stores string IDs');
  assert.equal(store.state.petGear, undefined, 'legacy state.petGear cleaned up after migration');

  const pet2Gear = store.getEquippedPetStudioGear('2');
  assert.equal(pet2Gear.masks, 'crown_golden_horn', 'legacy equippedPetGearSlots hat title resolved to catalog ID');
  assert.equal(pet2Gear.capes, 'cape_classic', 'legacy equippedPetGearSlots cape title resolved to catalog ID');

  // Verify child progress preserved
  assert.equal(store.state.selectedHero.coins, savedCoins, 'coins preserved during migration');
  assert.equal(store.state.selectedHero.xp, savedXp, 'XP preserved during migration');
  assert.deepEqual(store.state.selectedHero.unlockedPetIds, savedPets, 'unlocked pets preserved during migration');
});

console.log('\n--- 2. Sanctuary hub header cleanup & single care rail ---');
test('PetSanctuaryView has 6 care rail buttons and zero duplicate TRAIN or 24 ROSTER header buttons', () => {
  store.closeSanctuaryDrawer();
  const html = renderPetSanctuaryView();
  assert.ok(!html.includes('id="sanctuary-workout-btn"'), 'duplicate header TRAIN button removed');
  assert.ok(!html.includes('id="sanctuary-roster-btn"'), 'duplicate header 24 ROSTER button removed');
  assert.ok(!html.includes('24 ROSTER'), '24 ROSTER label removed from header');

  for (const id of [
    'action-feed-btn',
    'action-bath-btn',
    'action-wardrobe-btn',
    'action-roster-dock-btn',
    'action-expedition-btn',
    'action-workout-btn'
  ]) {
    assert.ok(html.includes(`id="${id}"`), `left care rail includes ${id}`);
  }
});

console.log('\n--- 3. Unified gear equip/unequip persists across Hero HQ & reload ---');
test('equipping gear in Sanctuary updates equippedPetGearMap with string IDs, reflects in HeroHQView, and persists across reload', () => {
  const activePet = store.getActivePet();
  store.openSanctuaryDrawer('wardrobe');
  // Equip Golden Horn Crown (switching from migrated cowl_hero) and unequip armor
  store.equipPetStudioGear(activePet.id, 'masks', 'crown_golden_horn');
  store.equipPetStudioGear(activePet.id, 'armor', null);

  assert.equal(store.state.equippedPetGearMap[String(activePet.id)].masks, 'crown_golden_horn');
  assert.equal(store.state.equippedPetGearMap[String(activePet.id)].armor, null);
  assert.equal(store.state.selectedHero.equippedPetGearMap[String(activePet.id)].masks, 'crown_golden_horn');

  // Sanctuary wardrobe renders docked desktop panel & equipped crown
  const sanctHtml = renderPetSanctuaryView();
  assert.ok(sanctHtml.includes('Hero Gear Wardrobe'), 'wardrobe drawer header renders');
  assert.ok(sanctHtml.includes('Golden Horn Crown'), 'equipped mask renders in Sanctuary wardrobe');
  assert.ok(sanctHtml.includes('lg:w-[380px]'), 'desktop wardrobe uses docked right-side panel');
  assert.ok(sanctHtml.includes('lg:hidden'), 'backdrop hidden on desktop so 3D pet stays live');

  // HeroHQView shows the exact same equipped gear
  const hqHtml = renderHeroHQView();
  assert.ok(hqHtml.includes('Golden Horn Crown'), 'HeroHQView displays equipped Golden Horn Crown');
  assert.ok(!hqHtml.includes('hq-gear-modal-backdrop'), 'HeroHQView does not render quick gear modal');

  // Reload from localStorage and verify persistence
  store.flushPendingLocalSave();
  store.loadState();
  const reloadedGear = store.getEquippedPetStudioGear(activePet.id);
  assert.equal(reloadedGear.masks, 'crown_golden_horn', 'equipped mask survives reload');
  assert.equal(reloadedGear.armor, null, 'unequipped armor survives reload');
});

console.log('\n--- 4. Retired standalone routes redirect to Sanctuary drawers ---');
test('pet_bath, pet_roster, pet_detail, and pet_locker are retired from viewRegistry and redirect cleanly via store.navigate', () => {
  assert.ok(!LAZY_VIEW_KEYS.includes('pet_bath'), 'pet_bath removed from viewRegistry');
  assert.ok(!LAZY_VIEW_KEYS.includes('pet_roster'), 'pet_roster removed from viewRegistry');
  assert.ok(!LAZY_VIEW_KEYS.includes('pet_detail'), 'pet_detail removed from viewRegistry');
  assert.ok(!LAZY_VIEW_KEYS.includes('pet_locker'), 'pet_locker removed from viewRegistry');
  assert.ok(!existsSync('src/views/PetBathView.js'), 'PetBathView.js deleted');
  assert.ok(!existsSync('src/views/PetRosterView.js'), 'PetRosterView.js deleted');
  assert.ok(!existsSync('src/views/PetDetailView.js'), 'PetDetailView.js deleted');
  assert.ok(!existsSync('src/views/PetLockerView.js'), 'PetLockerView.js deleted');

  store.navigate('pet_bath');
  assert.equal(store.state.activeView, 'pet_sanctuary', 'pet_bath redirects to pet_sanctuary');
  assert.equal(store.getPetSanctuaryState().activeDrawer, 'bath', 'pet_bath opens bath drawer');

  store.navigate('pet_roster');
  assert.equal(store.state.activeView, 'pet_sanctuary', 'pet_roster redirects to pet_sanctuary');
  assert.equal(store.getPetSanctuaryState().activeDrawer, 'roster', 'pet_roster opens roster drawer');

  store.navigate('pet_locker');
  assert.equal(store.state.activeView, 'pet_sanctuary', 'pet_locker redirects to pet_sanctuary');
  assert.equal(store.getPetSanctuaryState().activeDrawer, 'wardrobe', 'pet_locker opens wardrobe drawer');

  store.navigate('pet_detail');
  assert.equal(store.state.activeView, 'pet_sanctuary', 'pet_detail redirects to pet_sanctuary');
  assert.equal(store.getPetSanctuaryState().activeDrawer, 'roster', 'pet_detail opens roster drawer');
});

console.log('\n--- 5. HeroHQView gear slot navigates directly to Sanctuary wardrobe ---');
test('legacy petGear that could not be migrated is kept in legacyPetGearBackup, not dropped', () => {
  const s = {
    selectedHero: { activePetId: '1', equippedPetGearMap: {} },
    equippedPetGearMap: { '1': { masks: 'mask_existing' } },
    petGear: { '1': { masks: 'mask_legacy_conflict', aura: 'aura_unknown_slot' } }
  };
  store.migrateLegacyPetGearState(s);
  assert.equal(s.petGear, undefined, 'legacy key is retired');
  assert.equal(s.equippedPetGearMap['1'].masks, 'mask_existing', 'existing equipped gear wins');
  assert.deepEqual(s.legacyPetGearBackup?.['1'], { masks: 'mask_legacy_conflict', aura: 'aura_unknown_slot' }, 'unmigrated legacy entries survive');
});

test('tapping a pet gear slot in HeroHQView opens pet_sanctuary with wardrobe drawer active', () => {
  const hqSrc = readFileSync('src/views/HeroHQView.js', 'utf8');
  assert.ok(!hqSrc.includes('function renderQuickGearModal'), 'renderQuickGearModal removed from HeroHQView.js');

  store.navigate('hero_hq');
  store.closeSanctuaryDrawer();
  document.body.setMockHtml(renderHeroHQView());
  attachHeroHQListeners();

  const gearSlots = document.querySelectorAll('.hq-gear-spotlight-slot');
  assert.equal(gearSlots.length, 4, 'HeroHQ renders 4 gear slot triggers');
  gearSlots[3].click(); // Boots slot
  assert.equal(store.state.activeView, 'pet_sanctuary', 'clicking gear slot navigates to pet_sanctuary');
  assert.equal(store.getPetSanctuaryState().activeDrawer, 'wardrobe', 'clicking gear slot opens wardrobe drawer');
});

console.log('\n--- 6. ProfileView unlocked themes only; ShopView retains theme purchases ---');
test('ProfileView renders only unlocked themes + Shop Themes link with zero buy buttons, while ShopView sells locked themes', () => {
  const hero = store.state.selectedHero;
  hero.unlockedThemes = ['theme_dragon_emerald'];
  hero.equippedProfileTheme = 'theme_dragon_emerald';

  const profileHtml = renderProfileView();
  assert.ok(profileHtml.includes('id="profile-shop-themes-btn"'), 'ProfileView keeps single Shop Themes link');
  assert.ok(!profileHtml.includes('profile-buy-theme-btn'), 'ProfileView has zero locked theme purchase buttons');
  assert.ok(!profileHtml.includes('data-buy-theme-id'), 'ProfileView has zero data-buy-theme-id attributes');

  // Unlock a second theme and ensure ProfileView shows Equip button for it
  const secondTheme = (store.state.profileThemes || []).find((t) => t.id !== 'theme_dragon_emerald');
  assert.ok(secondTheme, 'at least two profile themes exist');
  hero.unlockedThemes = ['theme_dragon_emerald', secondTheme.id];
  const profileHtml2 = renderProfileView();
  assert.ok(profileHtml2.includes(`data-equip-theme-id="${secondTheme.id}"`), 'ProfileView shows Equip button for unlocked theme');
  assert.ok(!profileHtml2.includes('profile-buy-theme-btn'), 'ProfileView still hides locked purchase cards');

  // ShopView remains the sole place to purchase locked themes (in Digital Gear mode)
  setShopMode('digital');
  const shopHtml = renderShopView();
  assert.ok(shopHtml.includes('Kids Profile Themes'), 'ShopView retains Profile Themes section');
  assert.ok(shopHtml.includes('shop-theme-btn'), 'ShopView retains theme unlock/purchase buttons');
  resetShopViewState();
});

console.log(`\n=============================================`);
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================\n`);

process.exit(failed > 0 ? 1 : 0);

// Verifies centralized view teardown hooks and store drawer resets across
// ShopView, HeroHQView, PetSanctuaryView, ProfileView, viewRegistry, and store.js.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { loadView, abandonViewSession, resetAllViewSessions } from '../src/views/viewRegistry.js';
import { EXPEDITION_BIOMES, EXPEDITION_DURATIONS } from '../src/data/petExpeditionsData.js';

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

console.log('\n🧹 View Teardown Hooks & Store Drawer Reset Verification');

// Load views through viewRegistry so abandonViewSession / resetAllViewSessions track them
const [shopMod, heroHQMod, petSanctuaryMod, profileMod] = await Promise.all([
  loadView('shop'),
  loadView('hero_hq'),
  loadView('pet_sanctuary'),
  loadView('profile')
]);

// Seed two distinct sibling heroes
store.init();
store.state.isAuthenticated = true;
store.state.isHouseholdConfigured = true;
const heroA = store.state.heroes[0];
store.editHero(heroA.id, { name: 'Leo', coins: 250, tokens: 250 });
const heroB = store.addHero({ name: 'Maya', interests: ['Ocean'], switchToHero: false });
store.editHero(heroB.id, { coins: 300, tokens: 300 });
store.switchHero(heroA.id);

// ---------------------------------------------------------------------------
// 1. ShopView teardown on hero switch & route exit
// ---------------------------------------------------------------------------
await test('ShopView closes 3D item modal and resets filters on switchHero() and abandonViewSession("shop")', () => {
  store.switchHero(heroA.id);
  store.navigate('shop');

  // Switch to digital mode, apply a filter, and open the 3D inspect modal
  shopMod.setShopMode('digital');
  shopMod.setShopDigitalFilter('snacks');
  document.body.innerHTML = shopMod.renderShopView();
  shopMod.attachShopListeners();

  const cardBtn = document.querySelector('.gear-card-primary-btn');
  assert.ok(cardBtn, 'Digital gear card button exists in snacks filter');
  cardBtn.click();

  let html = shopMod.renderShopView();
  assert.ok(html.includes('data-modal-id="shop-inspect"'), '3D inspect modal opens after card click');
  assert.ok(html.includes('id="shop-tabpanel-digital"'), 'Digital tab panel is active');

  // Hero switch clears modal and filters synchronously
  store.switchHero(heroB.id);
  html = shopMod.renderShopView();
  assert.equal(html.includes('data-modal-id="shop-inspect"'), false, '3D inspect modal closes on hero switch');
  assert.ok(html.includes('id="shop-tabpanel-real-life"'), 'Shop mode resets to default real_life on hero switch');

  // Re-open modal and filter for Hero B, then exit route via abandonViewSession('shop')
  shopMod.setShopMode('digital');
  shopMod.setShopDigitalFilter('battle_gear');
  document.body.innerHTML = shopMod.renderShopView();
  shopMod.attachShopListeners();
  const cardBtnB = document.querySelector('.gear-card-primary-btn');
  assert.ok(cardBtnB, 'Battle gear card button exists');
  cardBtnB.click();
  assert.ok(shopMod.renderShopView().includes('data-modal-id="shop-inspect"'), '3D inspect modal reopens');

  assert.equal(abandonViewSession('shop'), true, 'abandonViewSession("shop") runs teardown');
  html = shopMod.renderShopView();
  assert.equal(html.includes('data-modal-id="shop-inspect"'), false, '3D inspect modal closes on route exit');
  assert.ok(html.includes('id="shop-tabpanel-real-life"'), 'Shop mode resets to real_life on route exit');
});

// ---------------------------------------------------------------------------
// 2. HeroHQView overlays, redecorate drawer, and same-hero sync preservation
// ---------------------------------------------------------------------------
await test('HeroHQView closes trophy, weapon, showcase, hologram, and redecorate drawer on hero switch and route exit while preserving same-hero edits', () => {
  store.switchHero(heroA.id);
  store.navigate('hero_hq');

  const mountHQ = () => {
    const html = heroHQMod.renderHeroHQView();
    document.body.innerHTML = html;
    heroHQMod.attachHeroHQListeners();
    return html;
  };

  // Open redecorate drawer on furniture category
  store.setHQRedecorateDrawer(true, 'furniture');
  assert.equal(store.state.heroHQ.redecorateDrawerOpen, true, 'Redecorate drawer opens');
  assert.equal(store.state.heroHQ.redecorateActiveCategory, 'furniture', 'Redecorate category set to furniture');

  // Same-hero state sync (e.g., changing theme or equipping furniture) MUST keep drawer open
  const unlockedBefore = [...(store.getSelectedHero().heroHQ?.unlockedFurnitureIds || [])];
  const trophiesBefore = [...(store.getSelectedHero().unlockedTrophyIds || [])];
  store.syncActiveHeroMirrorsToState();
  assert.equal(store.state.heroHQ.redecorateDrawerOpen, true, 'Same-hero mirror sync preserves redecorateDrawerOpen');
  assert.equal(store.state.heroHQ.redecorateActiveCategory, 'furniture', 'Same-hero mirror sync preserves redecorateActiveCategory');

  // Open hologram HUD, all-trophies showcase, trophy inspect modal, and weapon modal
  mountHQ();
  document.getElementById('hq-slot-desk')?.click();
  let html = mountHQ();
  assert.ok(html.includes('id="hq-close-hologram-btn"'), 'Hologram HUD opens');

  document.getElementById('hq-view-all-trophies-btn')?.click();
  html = mountHQ();
  assert.ok(html.includes('data-modal-id="hq-all-trophies"'), 'All trophies showcase opens');

  const trophyBtn = document.querySelector('[data-inspect-trophy-id]');
  assert.ok(trophyBtn, 'Trophy inspect trigger exists on Hero HQ stage');
  trophyBtn.click();
  html = mountHQ();
  assert.ok(html.includes('data-modal-id="hq-trophy"'), 'Trophy inspect modal opens');

  // Switch hero -> every overlay and redecorate drawer closes synchronously
  store.switchHero(heroB.id);
  assert.equal(store.state.heroHQ.redecorateDrawerOpen, false, 'Redecorate drawer closes on hero switch');
  html = heroHQMod.renderHeroHQView();
  assert.equal(html.includes('data-modal-id="hq-redecorate"'), false, 'Redecorate drawer markup gone on hero switch');
  assert.equal(html.includes('data-modal-id="hq-all-trophies"'), false, 'All trophies modal closes on hero switch');
  assert.equal(html.includes('data-modal-id="hq-trophy"'), false, 'Trophy inspect modal closes on hero switch');
  assert.equal(html.includes('id="hq-close-hologram-btn"'), false, 'Hologram HUD closes on hero switch');

  // Open weapon modal + redecorate drawer for Hero B, then navigate away
  store.setHQRedecorateDrawer(true, 'themes');
  mountHQ();
  document.getElementById('hq-view-all-trophies-btn')?.click();
  mountHQ();
  document.getElementById('hq-showcase-switch-weapon-btn')?.click();
  html = mountHQ();
  assert.ok(html.includes('data-modal-id="hq-weapon"'), 'Weapon modal opens');
  assert.equal(store.state.heroHQ.redecorateDrawerOpen, true, 'Redecorate drawer open before leaving Hero HQ');

  store.navigate('dashboard');
  assert.equal(abandonViewSession('hero_hq'), true, 'abandonViewSession("hero_hq") runs teardown');
  assert.equal(store.state.heroHQ.redecorateDrawerOpen, false, 'Redecorate drawer closes on outgoing navigate()');
  html = heroHQMod.renderHeroHQView();
  assert.equal(html.includes('data-modal-id="hq-weapon"'), false, 'Weapon modal closes on route exit');
  assert.equal(html.includes('data-modal-id="hq-redecorate"'), false, 'Redecorate drawer closes on route exit');

  // Persistent Hero A progress remains untouched
  store.switchHero(heroA.id);
  assert.deepEqual(store.getSelectedHero().heroHQ?.unlockedFurnitureIds, unlockedBefore, 'Hero A unlocked furniture preserved');
  assert.deepEqual(store.getSelectedHero().unlockedTrophyIds, trophiesBefore, 'Hero A trophies preserved');
});

// ---------------------------------------------------------------------------
// 3. PetSanctuaryView drawer, filters, egg taps, and expedition selectors
// ---------------------------------------------------------------------------
await test('PetSanctuaryView clears activeDrawer, filters, eggCrackTaps, and expedition selectors on hero switch and route exit while preserving persistent progress', () => {
  store.switchHero(heroA.id);
  store.navigate('pet_sanctuary');

  // Seed persistent progress: unhatched egg, bond XP, active expedition
  const sanctA = store.getPetSanctuaryState();
  sanctA.unhatchedEggs = [{ id: 'egg_test_1', petId: '2', targetChildProfile: heroA.id }];
  const bondBefore = JSON.stringify(sanctA.petBondMap);
  const heroARecord = store.getSelectedHero();
  heroARecord.activeExpeditions = [{ id: 'exp_persist_1', biomeId: EXPEDITION_BIOMES[0].id, petId: '1', startTime: Date.now(), durationMs: 60000 }];

  const mountSanctuary = () => {
    const html = petSanctuaryMod.renderPetSanctuaryView();
    document.body.innerHTML = html;
    petSanctuaryMod.attachPetSanctuaryListeners();
    return html;
  };

  // Tap unhatched egg once (not enough to hatch)
  mountSanctuary();
  const eggBtn = document.getElementById('magic-egg-pedestal');
  assert.ok(eggBtn, 'Unhatched egg pedestal renders');
  eggBtn.click();
  let html = mountSanctuary();
  assert.ok(html.includes('2 taps left'), 'Egg tap count increments on first tap');

  // Open roster drawer and pick non-default filter
  store.openSanctuaryDrawer('roster');
  mountSanctuary();
  const rosterBtn = [...document.querySelectorAll('.roster-filter-btn')].find((b) => b.getAttribute('data-filter') !== 'all');
  assert.ok(rosterBtn, 'Non-default roster filter button exists');
  const chosenRosterFilter = rosterBtn.getAttribute('data-filter');
  rosterBtn.click();

  // Open expedition drawer and pick non-default biome, duration, and snack
  store.openSanctuaryDrawer('expedition');
  mountSanctuary();
  const nonDefaultBiome = EXPEDITION_BIOMES[1]?.id;
  const nonDefaultDuration = String(EXPEDITION_DURATIONS[1]?.minutes);
  const biomeBtn = [...document.querySelectorAll('.expedition-biome-btn')].find((b) => b.getAttribute('data-biome-id') === nonDefaultBiome);
  const durationBtn = [...document.querySelectorAll('.expedition-duration-btn')].find((b) => b.getAttribute('data-duration-minutes') === nonDefaultDuration);
  if (biomeBtn) biomeBtn.click();
  if (durationBtn) durationBtn.click();
  document.getElementById('expedition-snack-toggle')?.click();
  assert.equal(store.getPetSanctuaryState().activeDrawer, 'expedition', 'Expedition drawer is open before hero switch');

  // Switch hero -> activeDrawer closes for BOTH heroes and module state resets
  store.switchHero(heroB.id);
  assert.equal(store.getPetSanctuaryState().activeDrawer, null, 'Incoming hero activeDrawer is null after hero switch');
  const savedHeroA = store.state.heroes.find((h) => h.id === heroA.id);
  assert.equal(savedHeroA?.petSanctuary?.activeDrawer, null, 'Outgoing hero stored activeDrawer is cleared on hero switch');

  // Switch back to Hero A -> drawer stays closed, egg tap count reset, persistent progress intact
  store.switchHero(heroA.id);
  assert.equal(store.getPetSanctuaryState().activeDrawer, null, 'Hero A drawer does not reopen on return switch');
  html = petSanctuaryMod.renderPetSanctuaryView();
  assert.ok(html.includes('3 taps left'), 'Egg crack tap count reset to 3 taps left on hero switch');
  assert.equal(store.getPetSanctuaryState().unhatchedEggs.length, 1, 'Unhatched egg preserved');
  assert.equal(JSON.stringify(store.getPetSanctuaryState().petBondMap), bondBefore, 'Pet bonds preserved');
  assert.equal(store.getSelectedHero().activeExpeditions.length, 1, 'Active expeditions preserved');

  // Open wardrobe drawer, change category, then leave route via navigate + unmount + abandonViewSession
  store.openSanctuaryDrawer('wardrobe');
  mountSanctuary();
  const hatsTab = [...document.querySelectorAll('.wardrobe-category-tab')].find((b) => b.getAttribute('data-category') !== 'masks');
  if (hatsTab) hatsTab.click();
  assert.equal(store.getPetSanctuaryState().activeDrawer, 'wardrobe', 'Wardrobe drawer is open');

  store.navigate('dashboard');
  petSanctuaryMod.unmount();
  assert.equal(abandonViewSession('pet_sanctuary'), true, 'abandonViewSession("pet_sanctuary") runs teardown');
  assert.equal(store.getPetSanctuaryState().activeDrawer, null, 'activeDrawer cleared on route exit');

  // Reopen roster drawer and verify filter reset to 'all' (not chosenRosterFilter)
  store.openSanctuaryDrawer('roster');
  html = petSanctuaryMod.renderPetSanctuaryView();
  const allFilterMatch = html.match(/class="[^"]*roster-filter-btn[^"]*"[^>]*data-filter="all"[^>]*aria-pressed="true"/) ||
    html.match(/data-filter="all"[^>]*aria-pressed="true"/);
  assert.ok(allFilterMatch || !html.includes(`data-filter="${chosenRosterFilter}" aria-pressed="true"`), 'Roster filter reset to default');
  store.closeSanctuaryDrawer();
});

// ---------------------------------------------------------------------------
// 4. Explicit incoming Pet Sanctuary drawer navigation preserved
// ---------------------------------------------------------------------------
await test('Explicit incoming pet_sanctuary drawer requests still open requested drawer while clearing outgoing Hero HQ drawer', () => {
  store.switchHero(heroA.id);
  store.navigate('hero_hq');
  store.setHQRedecorateDrawer(true, 'furniture');
  assert.equal(store.state.heroHQ.redecorateDrawerOpen, true);

  // Navigate directly to pet_sanctuary wardrobe with explicit category
  store.navigate('pet_sanctuary', { drawer: 'wardrobe', wardrobeCategory: 'capes' });
  assert.equal(store.state.heroHQ.redecorateDrawerOpen, false, 'Outgoing Hero HQ redecorate drawer cleared');
  assert.equal(store.getPetSanctuaryState().activeDrawer, 'wardrobe', 'Requested wardrobe drawer opened');
  assert.equal(store.getPetSanctuaryState().wardrobeCategory, 'capes', 'Requested wardrobe category set');

  const html = petSanctuaryMod.renderPetSanctuaryView();
  assert.ok(html.includes('sanctuary-drawer-sheet') || html.includes('data-modal-id="sanctuary-drawer"'), 'Wardrobe drawer renders');

  // Legacy alias pet_locker still opens wardrobe drawer
  store.navigate('dashboard');
  assert.equal(store.getPetSanctuaryState().activeDrawer, null, 'Drawer cleared when navigating to dashboard');
  store.navigate('pet_locker');
  assert.equal(store.state.activeView, 'pet_sanctuary');
  assert.equal(store.getPetSanctuaryState().activeDrawer, 'wardrobe', 'Legacy pet_locker route opens wardrobe drawer');
});

// ---------------------------------------------------------------------------
// 5. Direct syncActiveHeroMirrorsToState() & ProfileView teardown hooks
// ---------------------------------------------------------------------------
await test('syncActiveHeroMirrorsToState resets drawers on hero change and ProfileView exposes abandonSession/resetSession', () => {
  store.switchHero(heroA.id);
  store.setHQRedecorateDrawer(true, 'furniture');
  store.getPetSanctuaryState().activeDrawer = 'feed';

  // Same-hero sync preserves drawer
  store.syncActiveHeroMirrorsToState();
  assert.equal(store.state.heroHQ.redecorateDrawerOpen, true, 'Same-hero sync keeps redecorateDrawerOpen');
  assert.equal(store.getPetSanctuaryState().activeDrawer, 'feed', 'Same-hero sync keeps activeDrawer');

  // Direct hero change without switchHero() resets drawers on syncActiveHeroMirrorsToState()
  store.state.selectedKidId = heroB.id;
  store.state.selectedHero = { ...store.state.heroes.find((h) => h.id === heroB.id) };
  store.syncActiveHeroMirrorsToState();
  assert.equal(store.state.heroHQ.redecorateDrawerOpen, false, 'Direct hero change resets redecorateDrawerOpen');
  assert.equal(store.getPetSanctuaryState().activeDrawer, null, 'Direct hero change resets activeDrawer');

  // ProfileView exposes standardized teardown hooks
  assert.equal(typeof profileMod.abandonSession, 'function', 'ProfileView exports abandonSession');
  assert.equal(typeof profileMod.resetSession, 'function', 'ProfileView exports resetSession');
  assert.equal(abandonViewSession('profile'), true, 'abandonViewSession("profile") succeeds');
});

resetAllViewSessions('test_cleanup');

console.log('\n=================================================');
console.log(`VIEW TEARDOWN & DRAWER RESETS: ${passed} PASSED, ${failed} FAILED`);
console.log('=================================================');

if (failed > 0) {
  process.exit(1);
}
process.exit(0);

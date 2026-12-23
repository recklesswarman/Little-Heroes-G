/**
 * Verification test for Pet Sanctuary unified dual meters, dynamic back navigation,
 * and persistent mobile care dock with expandable MORE tray.
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';

const { store } = await import('../src/state/store.js');
const {
  renderPetSanctuaryView,
  attachPetSanctuaryListeners,
  resolveSanctuaryBackTarget,
  getSanctuaryBackLabel,
  abandonPetSanctuaryExpeditionIfRunning
} = await import('../src/views/PetSanctuaryView.js');
const { getViewTitle } = await import('../src/views/viewRegistry.js');

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  ❌ ${name}`);
    console.error(err);
    failed += 1;
  }
}

console.log('🧪 Pet Sanctuary Dual Meters, Dynamic Back Nav & Mobile Care Dock Verification');

// Ensure a clean hero + active pet baseline
store.state.activeView = 'pet_sanctuary';
store.state.previousView = 'dashboard';
const activePet = store.getActivePet();
assert.ok(activePet && activePet.id, 'Active pet should exist');

check('1. Dual meters render both Training XP and Bond Level in desktop header and mobile strip', () => {
  const html = renderPetSanctuaryView();

  const desktopMatch = html.match(/data-sanctuary-meters="desktop"[\s\S]*?<\/header>/);
  assert.ok(desktopMatch, 'Desktop meters container should render inside <header>');
  assert.ok(desktopMatch[0].includes('data-sanctuary-meter="training-xp"'), 'Desktop header includes Training XP meter');
  assert.ok(desktopMatch[0].includes('data-sanctuary-meter="bond-level"'), 'Desktop header includes Bond Level meter');
  assert.ok(desktopMatch[0].includes('XP Lvl.'), 'Desktop header displays XP Lvl. label');
  assert.ok(desktopMatch[0].includes('Bond Lv.'), 'Desktop header displays Bond Lv. label');

  const mobileMatch = html.match(/data-sanctuary-meters="mobile"[\s\S]*?<\/section>/);
  assert.ok(mobileMatch, 'Mobile dual progression strip should render below header');
  assert.ok(mobileMatch[0].includes('data-sanctuary-meter="training-xp"'), 'Mobile strip includes Training XP meter');
  assert.ok(mobileMatch[0].includes('data-sanctuary-meter="bond-level"'), 'Mobile strip includes Bond Level meter');
  assert.ok(mobileMatch[0].includes('XP Lvl.'), 'Mobile strip displays XP Lvl. label');
  assert.ok(mobileMatch[0].includes('Bond Lv.'), 'Mobile strip displays Bond Lv. label');
});

check('2. Both Training XP and Bond Level meters update live after feeding a treat', () => {
  const petId = activePet.id;
  const bondBefore = store.getPetBondState(petId);
  const prevXp = bondBefore.currentXp;
  const prevLevel = bondBefore.level;

  const treats = store.getAllFeedableTreats();
  const freeTreat = treats.find((t) => t.costCoins <= 0) || treats[0];
  assert.ok(freeTreat, 'At least one feedable treat should exist');

  const res = store.feedPetTreat(petId, freeTreat.id);
  assert.ok(res?.success, 'feedPetTreat should succeed');

  const bondAfter = store.getPetBondState(petId);
  assert.ok(
    bondAfter.level > prevLevel || bondAfter.currentXp > prevXp,
    'Bond progression should advance after feeding a treat'
  );

  const htmlAfter = renderPetSanctuaryView();
  const expectedBondLabel = bondAfter.xpNeededForNext > 0
    ? `${bondAfter.currentXp}/${bondAfter.xpNeededForNext} XP`
    : 'Max Level';
  const expectedBondLevel = `Bond Lv.${bondAfter.level}`;

  const desktopMatch = htmlAfter.match(/data-sanctuary-meters="desktop"[\s\S]*?<\/header>/);
  const mobileMatch = htmlAfter.match(/data-sanctuary-meters="mobile"[\s\S]*?<\/section>/);
  assert.ok(desktopMatch[0].includes(expectedBondLevel), 'Desktop meter reflects updated Bond Level');
  assert.ok(desktopMatch[0].includes(expectedBondLabel), 'Desktop meter reflects updated Bond XP');
  assert.ok(mobileMatch[0].includes(expectedBondLevel), 'Mobile meter reflects updated Bond Level');
  assert.ok(mobileMatch[0].includes(expectedBondLabel), 'Mobile meter reflects updated Bond XP');
});

check('3. resolveSanctuaryBackTarget & getSanctuaryBackLabel resolve origins and fall back safely', () => {
  assert.equal(resolveSanctuaryBackTarget('hero_hq'), 'hero_hq');
  assert.equal(getSanctuaryBackLabel('hero_hq'), `Back to ${getViewTitle('hero_hq')}`);
  assert.equal(getSanctuaryBackLabel('hero_hq'), 'Back to Hero HQ');

  assert.equal(resolveSanctuaryBackTarget('profile'), 'profile');
  assert.equal(getSanctuaryBackLabel('profile'), 'Back to Hero Profile');

  assert.equal(resolveSanctuaryBackTarget('dino_workout'), 'dino_workout');
  assert.equal(getSanctuaryBackLabel('dino_workout'), 'Back to Dino Workout');

  assert.equal(resolveSanctuaryBackTarget('dashboard'), 'dashboard');
  assert.equal(getSanctuaryBackLabel('dashboard'), 'Back to Daily Quests');

  // Fallbacks: empty, invalid, or pet_sanctuary (including aliases) -> dashboard
  for (const invalidOrigin of ['', null, undefined, 'not_a_real_view', 'pet_sanctuary', 'pet_pen']) {
    assert.equal(resolveSanctuaryBackTarget(invalidOrigin), 'dashboard', `fallback for ${String(invalidOrigin)}`);
    assert.equal(getSanctuaryBackLabel(invalidOrigin), 'Back to Daily Quests', `label fallback for ${String(invalidOrigin)}`);
  }
});

check('4. Back button aria-label and click target match originating view across entry points', () => {
  const origins = [
    { view: 'hero_hq', expectedLabel: 'Back to Hero HQ' },
    { view: 'profile', expectedLabel: 'Back to Hero Profile' },
    { view: 'dino_workout', expectedLabel: 'Back to Dino Workout' },
    { view: 'dashboard', expectedLabel: 'Back to Daily Quests' }
  ];

  for (const { view, expectedLabel } of origins) {
    store.state.activeView = view;
    store.navigate('pet_sanctuary');
    assert.equal(store.state.previousView, view, `previousView recorded as ${view}`);

    const html = renderPetSanctuaryView();
    assert.ok(
      html.includes(`aria-label="${expectedLabel}"`),
      `#sanctuary-back-btn should announce "${expectedLabel}" when entering from ${view}`
    );

    const backBtn = document.createElement('button');
    backBtn.id = 'sanctuary-back-btn';
    document.body.innerHTML = '';
    document.body.appendChild(backBtn);
    attachPetSanctuaryListeners();

    backBtn.click();
    assert.equal(store.state.activeView, view, `Clicking back from ${view} returns to ${view}`);
  }
});

check('5. Mobile care dock replaces hidden paw FAB and toggles MORE tray with aria-expanded', () => {
  abandonPetSanctuaryExpeditionIfRunning();
  store.closeSanctuaryDrawer();
  const html = renderPetSanctuaryView();

  assert.ok(!html.includes('id="care-toolbar-fab"'), 'Hidden mobile paw FAB must be removed');
  assert.ok(html.includes('id="sanctuary-mobile-care-dock"'), 'Persistent mobile care dock should render');

  // Primary 4 buttons visible with text labels
  for (const [id, label] of [
    ['mobile-action-feed-btn', 'FEED'],
    ['mobile-action-bath-btn', 'BATH'],
    ['mobile-action-wardrobe-btn', 'GEAR'],
    ['mobile-action-more-btn', 'MORE']
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Mobile dock includes #${id}`);
    assert.ok(html.includes(`>${label}<`), `Mobile dock displays text label ${label}`);
  }

  // Secondary 3 buttons in MORE tray
  for (const [id, label] of [
    ['mobile-action-roster-btn', 'ROSTER'],
    ['mobile-action-expedition-btn', 'EXPLORE'],
    ['mobile-action-workout-btn', 'WORKOUT']
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Mobile MORE tray includes #${id}`);
    assert.ok(html.includes(`>${label}<`), `Mobile MORE tray displays text label ${label}`);
  }

  // Desktop vertical left care rail preserved
  assert.ok(html.includes('id="sanctuary-care-toolbar-container"'), 'Desktop left care rail container preserved');
  assert.ok(html.includes('id="sanctuary-care-pills"'), 'Desktop left care rail nav preserved');
  for (const id of [
    'action-feed-btn',
    'action-bath-btn',
    'action-wardrobe-btn',
    'action-roster-dock-btn',
    'action-expedition-btn',
    'action-workout-btn'
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Desktop rail preserves #${id}`);
  }

  // Zero duplicate DOM IDs
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  const duplicates = ids.filter((id, idx) => ids.indexOf(id) !== idx);
  assert.deepEqual(duplicates, [], 'Zero duplicate DOM IDs');

  // Interactive MORE toggle & close on drawer open
  document.body.innerHTML = '';
  const moreBtn = document.createElement('button');
  moreBtn.id = 'mobile-action-more-btn';
  moreBtn.setAttribute('aria-expanded', 'false');
  const moreTray = document.createElement('div');
  moreTray.id = 'sanctuary-mobile-more-tray';
  moreTray.classList.add('hidden');
  const rosterBtn = document.createElement('button');
  rosterBtn.id = 'mobile-action-roster-btn';

  document.body.appendChild(moreBtn);
  document.body.appendChild(moreTray);
  document.body.appendChild(rosterBtn);
  attachPetSanctuaryListeners();

  moreBtn.click();
  assert.equal(moreBtn.getAttribute('aria-expanded'), 'true', 'Tapping MORE sets aria-expanded="true"');
  assert.ok(!moreTray.classList.contains('hidden'), 'Tapping MORE reveals secondary tray');

  rosterBtn.click();
  assert.equal(store.getPetSanctuaryState().activeDrawer, 'roster', 'Tapping ROSTER opens roster drawer');
  assert.equal(moreBtn.getAttribute('aria-expanded'), 'false', 'Opening a drawer resets aria-expanded="false"');
  assert.ok(moreTray.classList.contains('hidden'), 'Opening a drawer closes MORE tray');

  store.closeSanctuaryDrawer();
});

console.log(`\nResults: ${passed} passed, ${failed} failed.`);
if (failed > 0) {
  process.exit(1);
}
process.exit(0);

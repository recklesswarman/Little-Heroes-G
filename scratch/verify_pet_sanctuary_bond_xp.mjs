import './setup_mock_env.js';
import { store } from '../src/state/store.js';
import { renderPetSanctuaryView } from '../src/views/PetSanctuaryView.js';

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) {
    console.log(`  ✅ PASS: ${msg}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${msg}`);
    failed++;
  }
}

function extractMobileBondStrip(html) {
  const start = html.indexOf('MOBILE BOND STRIP');
  const end = html.indexOf('MAIN 3D LIVING SANCTUARY HABITAT STAGE');
  if (start === -1 || end === -1 || end <= start) {
    return '';
  }
  return html.slice(start, end);
}

const activePet = store.getActivePet();
const petId = String(activePet.id);
const sanct = store.getPetSanctuaryState();

console.log('\n--- 1. Default state renders real bond level, XP fraction, and 60% bar width ---');
const defaultBond = store.getPetBondState(petId);
const defaultHtml = renderPetSanctuaryView();
const defaultStrip = extractMobileBondStrip(defaultHtml);
assert(defaultStrip.length > 0, 'Mobile bond strip section is present in rendered HTML');
assert(defaultBond.level === 3 && defaultBond.currentXp === 180 && defaultBond.xpNeededForNext === 300,
  `Default bond state matches expected baseline (lv=${defaultBond.level}, xp=${defaultBond.currentXp}/${defaultBond.xpNeededForNext})`);
assert(defaultStrip.includes('Bond Lv.3'), 'Mobile bond strip shows Bond Lv.3');
assert(defaultStrip.includes('style="width: 60%"'), 'Mobile bond strip sets progress bar width to 60%');
assert(defaultStrip.includes('180/300 XP'), 'Mobile bond strip shows 180/300 XP');
assert(!defaultStrip.includes('NaN'), 'Mobile bond strip does not contain NaN');

console.log('\n--- 2. Post-care XP gains update mobile bond strip width and label ---');
if (!store.state.selectedHero.consumables) store.state.selectedHero.consumables = {};
store.state.selectedHero.consumables.moonlit_pear = 2;
const feedResult = store.feedPetTreat(petId, 'moonlit_pear');
assert(feedResult.success, 'feedPetTreat() succeeds and awards +20 bond XP');
const afterFeedStrip = extractMobileBondStrip(renderPetSanctuaryView());
assert(afterFeedStrip.includes('Bond Lv.3'), 'Bond level stays Lv.3 at 200/300 XP');
assert(afterFeedStrip.includes('style="width: 66%"'), 'Progress bar width updates to 66% (floor(200/300*100))');
assert(afterFeedStrip.includes('200/300 XP'), 'XP label updates to 200/300 XP');
assert(!afterFeedStrip.includes('NaN'), 'Post-care mobile bond strip does not contain NaN');

console.log('\n--- 3. Overflow XP above level threshold clamps bar width to 100% ---');
sanct.petBondMap[petId] = { level: 10, xp: 1450, pearlyGleamUntil: 0 };
const overflowStrip = extractMobileBondStrip(renderPetSanctuaryView());
assert(overflowStrip.includes('Bond Lv.10'), 'Overflow test renders Bond Lv.10');
assert(overflowStrip.includes('style="width: 100%"'), 'Overflow XP clamps bar width to 100%');
assert(overflowStrip.includes('1450/1000 XP'), 'Overflow XP displays actual currentXp/xpNeededForNext');
assert(!overflowStrip.includes('NaN'), 'Overflow mobile bond strip does not contain NaN');

console.log('\n--- 4. Cloud-synced numeric strings coerce cleanly ---');
sanct.petBondMap[petId] = { level: '4', xp: '250', pearlyGleamUntil: 0 };
const stringStrip = extractMobileBondStrip(renderPetSanctuaryView());
assert(stringStrip.includes('Bond Lv.4'), 'Numeric string level renders Bond Lv.4');
assert(stringStrip.includes('style="width: 62%"'), 'Numeric string XP renders width: 62% (floor(250/400*100))');
assert(stringStrip.includes('250/400 XP'), 'Numeric string XP renders 250/400 XP');
assert(!stringStrip.includes('NaN'), 'Numeric string mobile bond strip does not contain NaN');

console.log('\n--- 5. Invalid cloud strings and negative values degrade safely without NaN ---');
sanct.petBondMap[petId] = { level: 3, xp: 'not-a-number', pearlyGleamUntil: 0 };
const badXpStrip = extractMobileBondStrip(renderPetSanctuaryView());
assert(badXpStrip.includes('Bond Lv.3'), 'Invalid XP string preserves valid Bond Lv.3');
assert(badXpStrip.includes('style="width: 0%"'), 'Invalid XP string coerces bar width to 0%');
assert(badXpStrip.includes('0/300 XP'), 'Invalid XP string coerces label to 0/300 XP');
assert(!badXpStrip.includes('NaN') && !badXpStrip.includes('Infinity'), 'Invalid XP string renders no NaN/Infinity');

sanct.petBondMap[petId] = { level: 'corrupt', xp: 'also-bad', pearlyGleamUntil: 0 };
const corruptStrip = extractMobileBondStrip(renderPetSanctuaryView());
assert(corruptStrip.includes('Bond Lv.1'), 'Corrupt level string falls back to Bond Lv.1');
assert(corruptStrip.includes('style="width: 100%"'), 'Corrupt level with zero threshold clamps width to 100%');
assert(!corruptStrip.includes('NaN') && !corruptStrip.includes('Infinity'), 'Corrupt cloud strings render no NaN/Infinity');

sanct.petBondMap[petId] = { level: 2, xp: -40, pearlyGleamUntil: 0 };
const negativeStrip = extractMobileBondStrip(renderPetSanctuaryView());
assert(negativeStrip.includes('Bond Lv.2'), 'Negative XP preserves Bond Lv.2');
assert(negativeStrip.includes('style="width: 0%"'), 'Negative XP clamps bar width to 0%');
assert(negativeStrip.includes('0/200 XP'), 'Negative XP clamps displayed XP to 0/200 XP');

console.log('\n--- 6. Max level (level 25, xpNeededForNext === 0) avoids division by zero ---');
sanct.petBondMap[petId] = { level: 25, xp: 500, pearlyGleamUntil: 0 };
const maxBond = store.getPetBondState(petId);
assert(maxBond.xpNeededForNext === 0, 'Level 25 returns xpNeededForNext === 0');
const maxLevelStrip = extractMobileBondStrip(renderPetSanctuaryView());
assert(maxLevelStrip.includes('Bond Lv.25'), 'Level 25 renders Bond Lv.25');
assert(maxLevelStrip.includes('style="width: 100%"'), 'Zero threshold renders full 100% progress bar width');
assert(maxLevelStrip.includes('Max Level'), 'Zero threshold renders Max Level label');
assert(!maxLevelStrip.includes('NaN') && !maxLevelStrip.includes('Infinity'), 'Level 25 renders no NaN or Infinity');

console.log(`\n=============================================`);
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================\n`);

process.exit(failed > 0 ? 1 : 0);

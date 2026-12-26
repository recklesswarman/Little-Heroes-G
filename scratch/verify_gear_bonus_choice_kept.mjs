// A bonus the parent chose for a piece of gear stays, with a matching label, when the app loads again.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { DIGITAL_REWARDS_CATALOG } from '../src/data/digitalRewardsCatalog.js';

const builtIn = DIGITAL_REWARDS_CATALOG.find((g) => g.statBonusType === 'damage_boost' && g.statBonusLabel);
const gear = () => store.getState().digitalGear.find((g) => g.id === builtIn.id);
const reload = () => store.reconcileCatalogsAndHeroFields();

reload();
assert.equal(gear().statBonusLabel, builtIn.statBonusLabel, 'untouched gear keeps its built-in label');

assert.equal(store.updateDigitalGearPricing(builtIn.id, { statBonusType: 'joy_boost', statBonusPercent: 60 }).ok, true);
assert.match(gear().statBonusLabel, /^\+60% .*Joy/, 'the shop label follows the edit');
reload();
assert.equal(gear().statBonusType, 'joy_boost', 'the chosen benefit is kept');
assert.equal(gear().statBonusPercent, 60);
assert.match(gear().statBonusLabel, /^\+60% .*Joy/);

// Saved by another device that wrote only the numbers.
Object.assign(gear(), { statBonusPercent: 80, statBonusType: 'coin_boost' });
reload();
assert.match(gear().statBonusLabel, /^\+80% .*Coins/, 'an old label is replaced');

store.updateDigitalGearPricing(builtIn.id, { statBonusType: builtIn.statBonusType, statBonusPercent: builtIn.statBonusPercent });
const label = gear().statBonusLabel;
store.updateDigitalGearPricing(builtIn.id, { costCoins: 77 });
assert.equal(gear().statBonusLabel, label, 'a price change leaves the label alone');
reload();
assert.equal(gear().statBonusLabel, builtIn.statBonusLabel, 'the built-in values get the built-in label back');
console.log('✅ A parent\'s gear bonus is kept');
process.exit(0);

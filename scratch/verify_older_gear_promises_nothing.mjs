// The older gear named bonuses that nothing counts. Only an item whose bonus works may promise one, in the catalog and
// in what a family saved before.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
const { DIGITAL_REWARDS_CATALOG } = await import('../src/data/digitalRewardsCatalog.js');
const { PET_GEAR_CATALOG } = await import('../src/data/petGearStudioData.js');
const { bonusWorks } = await import('../src/data/gearBonus.js');
const { store } = await import('../src/state/store.js');

const idle = [];
for (const item of [...DIGITAL_REWARDS_CATALOG, ...Object.values(PET_GEAR_CATALOG).flat()]) {
  if (bonusWorks(item)) continue;
  idle.push(item.id);
  for (const field of ['statBonusType', 'statBonusPercent', 'statBonusLabel']) assert.ok(!(field in item), `${item.id} has ${field}`);
}
for (const id of ['hero_cape', 'wizard_hat', 'cape_shadow_wing', 'visor_cyber_tech']) assert.ok(idle.includes(id), id);
for (const id of ['laser_toothbrush', 'minty_frost_brush', 'crown_golden_horn', 'toy3d_gear_knight_armor']) assert.ok(!idle.includes(id), `${id} keeps its bonus`);

const saved = (id, bonus) => ({ id, costCoins: 77, ...bonus });
const speed = { statBonusType: 'speed_boost', statBonusPercent: 20, statBonusLabel: '+20% Hero Speed' };
const coins = { statBonusType: 'coin_boost', statBonusPercent: 20, statBonusLabel: '+20% Habit Coins' };
const state = { digitalGear: [saved('hero_cape', speed), saved('cape_shadow_wing', coins)] };
store.reconcileCatalogsAndHeroFields(state);
const gear = (list, id) => list.find((g) => g.id === id);
assert.ok(!('statBonusLabel' in gear(state.digitalGear, 'hero_cape')), 'the saved promise is gone');
assert.equal(gear(state.digitalGear, 'hero_cape').costCoins, 77, 'the price stays');
assert.equal(gear(state.digitalGear, 'cape_shadow_wing').statBonusLabel, '+20% Habit Coins', 'a bonus that works stays');

store.state.digitalGear = state.digitalGear;
assert.equal(store.updateDigitalGearPricing('hero_cape', { costCoins: 80 }).ok, true);
assert.ok(!gear(store.state.digitalGear, 'hero_cape').statBonusType, 'a new price gives no bonus');
console.log(`ok: ${idle.length} items promise nothing`);

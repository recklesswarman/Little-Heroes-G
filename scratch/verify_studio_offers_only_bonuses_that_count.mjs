// The website's studio must not offer or save a pet gear bonus that nothing counts (Speed, Defense).
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const { bonusWorks } = await import('../src/data/gearBonus.js');
const { store } = await import('../src/state/store.js');

let n = 0;
for (const socket of ['head', 'back', 'chest', 'feet']) {
  for (const statBonusType of [undefined, 'speed_boost', 'defense_boost']) {
    const gear = store.publishCustomAIGear({
      id: `gear_${n += 1}`, name: 'Visor', category: 'Pet Gear', socket, statBonusType,
      statBonusLabel: statBonusType ? '+25% Runway & Habit Speed' : undefined, deliveryMethod: 'hero_shop'
    });
    assert.ok(bonusWorks(gear), `${socket}/${statBonusType} saved ${gear.statBonusType}`);
    assert.doesNotMatch(gear.statBonusLabel, /Speed|Defense|Hero Power/, gear.statBonusLabel);
  }
}
const coins = store.publishCustomAIGear({ id: 'gear_x', name: 'Cap', category: 'Pet Gear', socket: 'head', statBonusType: 'xp_boost', deliveryMethod: 'hero_shop' });
assert.equal(coins.statBonusType, 'xp_boost', 'a bonus that counts is kept');

for (const file of ['src/views/ParentStudioView.js', 'src/services/firebaseAILogicService.js']) {
  const source = fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/case '(speed|defense)_boost':.*$/gm, '');
  assert.doesNotMatch(source, /(speed|defense)_boost/, `${file} still offers a bonus nothing counts`);
}
console.log('✅ The studio offers only bonuses that count');
process.exit(0); // the store leaves timers running

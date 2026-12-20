import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { store } from '../src/state/store.js';
import { calculatePetStatBonus, PETS_DATABASE } from '../src/data/petsData.js';

let passed = 0;
function check(label, fn) {
  fn();
  console.log(`  ✅ PASS: ${label}`);
  passed += 1;
}

console.log('🛡️ --- Verifying Pet Stat Numeric Coercion & Clamping (PetDetailView Retired) --- 🛡️');

// 1. Retired PetDetailView is absent (eliminates its former DOM surface)
check('PetDetailView.js and petDetail.css remain retired', () => {
  assert.ok(!existsSync('src/views/PetDetailView.js'), 'src/views/PetDetailView.js should remain deleted');
  assert.ok(!existsSync('src/styles/petDetail.css'), 'src/styles/petDetail.css should remain deleted');
});

// 2. Numeric coercion in calculatePetStatBonus
check('calculatePetStatBonus coerces baseBonusPercent and falls back to 15 when non-finite', () => {
  assert.equal(calculatePetStatBonus({ baseBonusPercent: '<script>' }, 1).label, '+15%');
  assert.equal(calculatePetStatBonus({ baseBonusPercent: null }, 1).label, '+15%');
  assert.equal(calculatePetStatBonus({ baseBonusPercent: undefined }, 1).label, '+15%');
  assert.equal(calculatePetStatBonus({ baseBonusPercent: '' }, 1).label, '+15%');
  assert.equal(calculatePetStatBonus({ baseBonusPercent: NaN }, 1).label, '+15%');
  assert.equal(calculatePetStatBonus({ baseBonusPercent: Infinity }, 1).label, '+15%');
  assert.equal(calculatePetStatBonus({ baseBonusPercent: '25' }, 1).label, '+25%');
  assert.equal(calculatePetStatBonus({ baseBonusPercent: '25' }, 2).label, '+27%');
  const rex = PETS_DATABASE[0];
  assert.equal(calculatePetStatBonus(rex, 1).bonusPercent, rex.baseBonusPercent);
});

// 3. Numeric clamping in store.getPetStats
check('store.getPetStats clamps vitals to finite integers between 0 and 100', () => {
  const clampPetId = 'custom-pet-clamp';
  if (store.state.selectedHero) {
    store.state.selectedHero.petStatsMap = {
      ...(store.state.selectedHero.petStatsMap || {}),
      [clampPetId]: {
        hunger: -25,
        hygiene: 142.8,
        energy: '72.6',
        joy: 'not-a-number'
      }
    };
  }
  const stats = store.getPetStats(clampPetId, { hunger: 75, hygiene: 85, energy: 90, joy: 80 });
  assert.equal(stats.hunger, 0);
  assert.equal(stats.hygiene, 100);
  assert.equal(stats.energy, 73);
  assert.equal(stats.joy, 80);
});

console.log(`\n🎉 All ${passed} pet stat numeric coercion & retirement checks passed!`);
process.exit(0);

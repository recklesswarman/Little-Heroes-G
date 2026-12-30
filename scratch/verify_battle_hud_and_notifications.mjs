import './setup_mock_env.js';
import { store } from '../src/state/store.js';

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

// =========================================================================
// 1. store.addCoins and store.acknowledgeHygieneReminder skipNotify support
// =========================================================================
console.log('\n--- 1. store.addCoins & acknowledgeHygieneReminder skipNotify ---');
{
  const hero = store.getState().selectedHero;
  const startCoins = Number(hero.coins) || 0;
  let notifyCount = 0;
  const unsub = store.subscribe(() => { notifyCount++; });

  store.addCoins(10, { skipNotify: true });
  assert((Number(hero.coins) || 0) === startCoins + 10, 'addCoins(10, { skipNotify: true }) increments hero coins');
  assert(notifyCount === 0, 'addCoins(10, { skipNotify: true }) does not notify subscribers');

  store.acknowledgeHygieneReminder(hero.id, 'floss', { skipNotify: true });
  assert(store.hasAcknowledgedHygieneReminderToday(hero.id, 'floss'), 'acknowledgeHygieneReminder(..., { skipNotify: true }) marks floss acknowledged');
  assert(notifyCount === 0, 'acknowledgeHygieneReminder(..., { skipNotify: true }) does not notify subscribers');

  store.addCoins(5);
  assert(notifyCount === 1, 'addCoins(5) without skipNotify still notifies subscribers');

  unsub();
}

console.log('\n=============================================');
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================');
process.exit(failed > 0 ? 1 : 0);

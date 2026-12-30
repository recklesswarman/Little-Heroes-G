// New seed items: unique ids, complete fields, kid-safe words, prices in range, art exists, they reach the catalog and Shop.
import './setup_mock_env.js';
import { SEED_2026_ITEMS } from '../src/data/seedItems2026.js';
import { DIGITAL_REWARDS_CATALOG, getAllRewardsByCategory } from '../src/data/digitalRewardsCatalog.js';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { realModelUrl } from '../src/utils/itemModel.js';
import { renderRewardImage } from '../src/utils/rewardGraphics.js';

let passed = 0, failed = 0;
const assert = (c, m) => { if (c) { passed++; } else { console.error(`  ❌ FAIL: ${m}`); failed++; } };

console.log('🌱 --- Seed catalog integrity --- 🌱');
const cats = ['Weapons', 'Avatar Gear', 'Pet Gear', 'Accessories', 'Badges', 'Trophies', 'Stickers', 'Loot', 'Snacks'];
const originals = DIGITAL_REWARDS_CATALOG.filter((i) => !i.isSeeded);
const ids = new Set();
for (const item of SEED_2026_ITEMS) {
  assert(/^seed26_[a-z_]+$/.test(item.id) && !ids.has(item.id), `${item.id} has a stable unique id`);
  ids.add(item.id);
  assert(item.name && item.desc && item.category && item.rarity && item.price > 0, `${item.id} has the required fields`);
  assert(item.price === item.costCoins, `${item.id} price matches costCoins`);
  assert(!/pink|purple|magenta|violet/i.test(`${item.name} ${item.desc}`), `${item.id} follows the palette rule`);
  assert(!/candy|soda|chips|cookie|sugar(?!\s*bug)/i.test(`${item.name} ${item.desc}`) || item.category !== 'Snacks', `${item.id} is a healthy snack`);
  assert(!item.modelUrl, `${item.id} shows its picture, not a model that looks different`);
  assert(DIGITAL_REWARDS_CATALOG.filter((i) => i.id === item.id).length === 1, `${item.id} is in the catalog exactly once`);
  const same = originals.filter((i) => i.category === item.category).map((i) => i.price);
  assert(item.price >= Math.min(...same) * 0.5 && item.price <= Math.max(...same), `${item.id} price is inside the ${item.category} range`);
}
// 3 per tab, plus the real-model seeds added later (4 foam blasters, 4 healthy snacks).
const EXPECTED = { Weapons: 7, Snacks: 7 };
for (const c of cats) assert(SEED_2026_ITEMS.filter((i) => i.category === c).length === (EXPECTED[c] || 3), `${EXPECTED[c] || 3} seeds in ${c}`);
for (const c of cats) assert(getAllRewardsByCategory(c).filter((i) => i.isSeeded).length === (EXPECTED[c] || 3), `the ${c} tab lists its ${EXPECTED[c] || 3} seeds`);
// The items from before the new series show a drawn picture too: their own file, each one different.
const older = DIGITAL_REWARDS_CATALOG.filter((i) => !i.id.startsWith('toy3d_'));
assert(older.length === 91, `91 older items (${older.length})`);
const seen = new Map();
for (const item of older) {
  assert(item.image === `/assets/rewards/${item.id}.webp` && item.assetUrl === item.image, `${item.id} shows its own picture`);
  const bytes = fs.readFileSync(new URL(`../public${item.image}`, import.meta.url));
  assert(bytes.subarray(8, 12).toString() === 'WEBP' && bytes.length < 80_000, `${item.id} is a small WebP`);
  const hash = createHash('sha256').update(bytes).digest('hex');
  assert(!seen.has(hash), `${item.id} doesn't share its picture with ${seen.get(hash)}`);
  seen.set(hash, item.id);
}
assert(realModelUrl({ ...older[0], modelUrl: '/models/kenney/blasters/blaster-o.glb' }) === '', 'a model saved earlier does not hide the picture');
assert(renderRewardImage(SEED_2026_ITEMS[0], 'x').includes(SEED_2026_ITEMS[0].image), 'the card shows the picture');
assert(SEED_2026_ITEMS.length === 35, '35 seeds in total');
console.log(failed ? `\nTEST RESULTS: ${passed} PASSED, ${failed} FAILED` : `\nTEST RESULTS: ${passed} PASSED, 0 FAILED`);
process.exit(failed ? 1 : 0);

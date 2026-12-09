/**
 * scratch/verify_item_pictures.mjs
 *
 * Every rewards-shop item shows a picture of its own: no two items share one, no item
 * falls back to the generic reward picture, every picture file ships with the app, and
 * no item opens the old stand-in astronaut model (also not a saved copy that still has it).
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DIGITAL_REWARDS_CATALOG } from '../src/data/digitalRewardsCatalog.js';
import { renderItemVisual } from '../src/utils/itemVisual.js';
import { renderRewardImage } from '../src/utils/rewardGraphics.js';
import { realModelUrl } from '../src/utils/itemModel.js';

const src = (html) => (html.match(/<(?:img|model-viewer)[^>]*\ssrc="([^"]+)"/) || [])[1] || '';
const STAND_IN = 'https://modelviewer.dev/shared-assets/models/Astronaut.glb';

console.log('🧪 Checking every shop item has its own picture...');
for (const [label, render] of [
  ['card', (it) => src(renderItemVisual(it, { size: 'card' }))],
  ['shop', (it) => src(renderRewardImage(it))]
]) {
  const byPic = new Map();
  for (const it of DIGITAL_REWARDS_CATALOG) {
    const pic = render(it);
    assert.ok(pic, `${it.id} has a ${label} picture`);
    assert.ok(!pic.includes('reward_fallback'), `${it.id} has its own ${label} picture, not the generic one`);
    if (pic.startsWith('/assets/')) assert.ok(fs.existsSync(`public${pic}`), `${pic} ships with the app`);
    byPic.set(pic, [...(byPic.get(pic) || []), it.id]);
  }
  const shared = [...byPic].filter(([, ids]) => ids.length > 1).map(([pic, ids]) => `${pic}: ${ids.join(', ')}`);
  assert.deepEqual(shared, [], `no two items share a ${label} picture`);
  console.log(`  ✅ ${DIGITAL_REWARDS_CATALOG.length} items, each with its own ${label} picture`);
}

assert.equal(DIGITAL_REWARDS_CATALOG.filter((it) => it.modelUrl === STAND_IN).length, 0, 'no built-in item has the stand-in model');
const savedCopy = { ...DIGITAL_REWARDS_CATALOG.find((it) => it.id === 'starlight_dino'), modelUrl: STAND_IN };
assert.equal(realModelUrl(savedCopy), '', 'a saved copy with the stand-in model has no model');
const studio = renderItemVisual(savedCopy, { size: 'studio' });
assert.ok(!studio.includes('model-viewer') && studio.includes('starlight_dino'), 'the detail view shows the sticker\'s own picture');
console.log('  ✅ the stand-in astronaut model is gone, even from saved copies');
console.log('🎉 Item pictures check passed.');

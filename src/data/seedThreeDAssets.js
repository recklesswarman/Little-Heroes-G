import { resolvePublicAssetUrl } from '../utils/assetUrl.js';

const model = (path) => resolvePublicAssetUrl(`models/${path}.glb`);
const thumb = (path) => resolvePublicAssetUrl(`assets/rewards/seed/models/${path}.webp`);
export const KENNEY_CREDIT = { author: 'Kenney', license: 'CC0', sourceUrl: 'https://kenney.nl' };

// Real models added 2026-11 (CC0 packs by Kenney). Kept in a small module so
// seedItems2026.js can reference them without pulling the full deferred
// threeDAssetCatalog.js into the cold-start main entry chunk.

// Weapons: foam-dart style blasters, no realistic guns.
export const SEED_FOAM_BLASTER_ASSETS = [
  ['weapon_foam_blaster_a', 'blaster-a', 'Splash Foam Blaster', 'A cyan foam-dart blaster. Safe, loud and very splashy.', 1.2, 50],
  ['weapon_foam_blaster_d', 'blaster-d', 'Turbo Foam Blaster', 'Rapid-fire foam darts that pop plaque bubbles.', 1.25, 60],
  ['weapon_foam_blaster_h', 'blaster-h', 'Mini Foam Blaster', 'Small, quick and easy to carry on any quest.', 1.15, 40],
  ['weapon_foam_blaster_o', 'blaster-o', 'Mega Foam Blaster', 'The biggest foam blaster in the hero toy box.', 1.3, 75]
].map(([id, file, name, description, mult, price]) => ({
  id, category: 'weapon', name, emoji: '🔫', badge: 'Foam Blaster', description, format: 'glb',
  modelUrl: model(`kenney/blasters/${file}`), thumbnail: thumb(`kenney/blasters/${file}`), credit: KENNEY_CREDIT,
  defaultStat: 'damage_boost', defaultMultiplier: mult, defaultPrice: price,
  tags: ['blaster', 'foam', 'dart', 'toy', 'weapon', 'water'],
  defaultVoiceLine: 'Rex says: Pop pop pop! Those plaque bubbles never stood a chance!'
}));

// Pet snacks (healthy only).
export const SEED_HEALTHY_SNACK_ASSETS = [
  ['food_banana', 'banana', 'Sunny Banana', '🍌', 'Soft and sweet, a perfect energy snack.', ['banana', 'fruit', 'yellow']],
  ['food_carrot', 'carrot', 'Crunchy Carrot', '🥕', 'Crunchy carrot for strong eyes and happy teeth.', ['carrot', 'vegetable', 'orange']],
  ['food_broccoli', 'broccoli', 'Tiny Tree Broccoli', '🥦', 'Little green trees full of hero vitamins.', ['broccoli', 'vegetable', 'green']],
  ['food_watermelon', 'watermelon', 'Watermelon Slice', '🍉', 'Cool, juicy and great on a hot day.', ['watermelon', 'fruit', 'juicy']],
  ['food_grapes', 'grapes', 'Grape Bunch', '🍇', 'A juicy bunch of grapes for a happy tummy.', ['grapes', 'fruit']],
  ['food_corn', 'corn', 'Golden Corn', '🌽', 'Sweet golden corn straight from the field.', ['corn', 'vegetable', 'yellow']]
].map(([id, file, name, emoji, description, tags]) => ({
  id, category: 'food', name, emoji, badge: 'Healthy Snack', description, format: 'glb',
  modelUrl: model(`kenney/food/${file}`), thumbnail: thumb(`kenney/food/${file}`), credit: KENNEY_CREDIT,
  defaultStat: 'hunger', defaultMultiplier: 1.2, defaultPrice: 20, tags: ['snack', 'food', 'healthy', ...tags],
  defaultVoiceLine: 'Rex says: Yum! Healthy food makes a big, strong hero!'
}));

export const SEED_THREE_D_ASSETS = [
  ...SEED_FOAM_BLASTER_ASSETS,
  ...SEED_HEALTHY_SNACK_ASSETS
];

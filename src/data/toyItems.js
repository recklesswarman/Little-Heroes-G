// The new Shop items in one soft 3D toy style (#1034). The owner approved every name, price and bonus here:
// change them only with the owner's yes. An item comes in when its picture was looked at and found right.
// Normal catalog entries, merged by id on every device.

const PICTURES = '/assets/rewards/toy3d';

const item = (id, category, subCategory, rarity, price, name, desc, more) => ({
  id: `toy3d_${id}`,
  name,
  title: name,
  desc,
  category,
  subCategory,
  subcategory: subCategory,
  rarity,
  price,
  costCoins: price,
  image: `${PICTURES}/${id}.webp`,
  assetUrl: `${PICTURES}/${id}.webp`,
  renderGradient: 'from-cyan-900/60 via-slate-900 to-slate-950',
  isUnlocked: false,
  // Kids see it once it is in the family's list on the server (src/services/newShopItems.js).
  waitsForServer: true,
  voiceLine: `Wow, the ${name}! That looks great on you, hero!`,
  ...more
});

// The hero wears one piece at a time. `hero_xp` counts for habits, chores and the brushing battle, and only for
// these items: older hero gear that promises XP keeps giving none.
const heroGear = (id, rarity, price, percent, name, desc) => item(`gear_${id}`, 'Avatar Gear', 'hero', rarity, price, name, desc, {
  statBonusType: 'hero_xp', statBonusPercent: percent, statBonusLabel: `+${percent}% XP`
});

export const TOY_ITEMS = [
  heroGear('firefighter_helmet', 'common', 120, 5, 'Firefighter Helmet', 'A shiny red helmet with a yellow star.'),
  heroGear('rainy_day_boots', 'common', 120, 5, 'Rainy Day Boots', 'Yellow rubber boots with a little blue wave.'),
  heroGear('dino_hoodie', 'common', 120, 5, 'Dino Hoodie', 'A green hoodie with soft orange spikes on the back.'),
  heroGear('builder_vest', 'common', 120, 5, 'Builder Vest', 'An orange vest with two pockets and a small wrench.'),
  heroGear('space_helmet', 'rare', 200, 8, 'Space Helmet', 'A white helmet with a big clear blue visor.'),
  heroGear('butterfly_wings', 'rare', 200, 8, 'Butterfly Wings', 'Big orange and blue wings with round tips.'),
  heroGear('roller_skates', 'rare', 200, 8, 'Roller Skates', 'Teal skates with yellow wheels.')
];

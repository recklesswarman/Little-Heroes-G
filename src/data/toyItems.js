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

// One battle tool at a time. It hits harder in the brushing battle and pays no extra coins.
const weapon = (id, rarity, price, percent, name, desc) => item(`weapon_${id}`, 'Weapons', 'weapon', rarity, price, name, desc, {
  equipSlot: 'weapon',
  statBonusType: 'damage_boost', statBonusPercent: percent, statBonusLabel: `+${percent}% Sugar Bug Damage`,
  voiceLine: `Wow, the ${name}! Now the sugar bugs had better run, hero!`
});

export const TOY_ITEMS = [
  weapon('rubber_duck_splasher', 'common', 120, 10, 'Rubber Duck Splasher', 'A yellow duck that sprays water from its beak.'),
  weapon('fluffy_mop_lance', 'common', 120, 10, 'Fluffy Mop Lance', 'A long blue handle with a soft white mop on top.'),
  weapon('bubble_trumpet', 'common', 120, 10, 'Bubble Trumpet', 'A brass-yellow trumpet that blows big soap bubbles.'),
  weapon('snowball_tosser', 'rare', 220, 15, 'Snowball Tosser', 'A light blue launcher with round snowballs in a basket.'),
  weapon('thunder_cloud_hammer', 'epic', 340, 20, 'Thunder Cloud Hammer', 'A puffy gray cloud on a handle, with a yellow lightning bolt.'),
  weapon('toothpaste_squirter', 'common', 120, 10, 'Toothpaste Squirter', 'A fat red and white tube with a trigger that squirts mint foam.'),
  weapon('floss_lasso', 'rare', 220, 15, 'Floss Lasso', 'A white rope of dental floss on a teal reel.'),
  weapon('pinwheel_fan', 'rare', 220, 15, 'Pinwheel Fan', 'A handheld fan with colorful blades that blows crumbs away.'),
  weapon('dino_roar_horn', 'epic', 340, 20, 'Dino Roar Horn', 'A green horn shaped like a T-Rex head.'),
  weapon('comet_toothbrush', 'legendary', 460, 25, 'Comet Toothbrush', 'A giant golden toothbrush with a blue comet tail.'),
  heroGear('knight_armor', 'epic', 300, 10, 'Knight Armor', 'Rounded silver chest armor with a tooth on the front.'),
  heroGear('kite_cape', 'epic', 300, 10, 'Kite Cape', 'A red and yellow cape shaped like a kite, with a tail.'),
  heroGear('golden_lion_helmet', 'legendary', 400, 12, 'Golden Lion Helmet', "A golden helmet with a lion's mane."),
  heroGear('firefighter_helmet', 'common', 120, 5, 'Firefighter Helmet', 'A shiny red helmet with a yellow star.'),
  heroGear('rainy_day_boots', 'common', 120, 5, 'Rainy Day Boots', 'Yellow rubber boots with a little blue wave.'),
  heroGear('dino_hoodie', 'common', 120, 5, 'Dino Hoodie', 'A green hoodie with soft orange spikes on the back.'),
  heroGear('builder_vest', 'common', 120, 5, 'Builder Vest', 'An orange vest with two pockets and a small wrench.'),
  heroGear('space_helmet', 'rare', 200, 8, 'Space Helmet', 'A white helmet with a big clear blue visor.'),
  heroGear('butterfly_wings', 'rare', 200, 8, 'Butterfly Wings', 'Big orange and blue wings with round tips.'),
  heroGear('roller_skates', 'rare', 200, 8, 'Roller Skates', 'Teal skates with yellow wheels.')
];

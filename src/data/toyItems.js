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

// Clothes for the pet, one piece per place. The bonus counts like that of the older pet clothes.
const LEVELS = { common: [1, 'Common'], rare: [3, 'Rare'], epic: [4, 'Epic'], legendary: [5, 'Legendary'] };
const petGear = (id, rarity, price, socket, kind, percent, color, name, desc) => item(`petgear_${id}`, 'Pet Gear', socket, rarity, price, name, desc, {
  socket, equipSlot: socket, targetPetSocket: socket, defaultColor: color,
  level: LEVELS[rarity][0], levelLabel: `Lv.${LEVELS[rarity][0]} ${LEVELS[rarity][1]}`,
  statBonusType: `${kind}_boost`, statBonusPercent: percent, statBonusLabel: `+${percent}% ${kind === 'coin' ? 'Habit Coins' : 'Quest XP'}`,
  voiceLine: `Wow, the ${name}! Your pet looks great, hero!`
});

// Makes every Minty Shield last longer. All that a kid has count together.
const accessory = (id, rarity, price, seconds, name, desc) => item(`acc_${id}`, 'Accessories', 'shield_upgrade', rarity, price, name, desc, {
  equipSlot: 'shield', shieldDurationBonusSec: seconds,
  statBonusType: 'shield_duration', statBonusPercent: seconds * 20, statBonusLabel: `+${seconds}s Minty Shield Duration`,
  voiceLine: `Wow, the ${name}! Now your Minty Shield lasts longer, hero!`
});

// Eaten by the pet in three bites, so a kid can buy it again (servingsPerBuy in shared/ledger/currencies.js knows them by id).
const NEEDS = { hunger: 'Full Tummy', energy: 'Energy', joy: 'Joy' };
const snack = (id, rarity, price, need, amount, name, desc) => item(`snack_${id}`, 'Snacks', 'food', rarity, price, name, desc, {
  usageType: 'multi_use', servingsMax: 3, maxServings: 3,
  statBonusType: `${need}_boost`, statBonusPercent: amount, statBonusLabel: `+${amount} ${NEEDS[need]}`,
  voiceLine: `Yum, ${name}! Your pet will love it, hero!`
});

// Plays in the brushing battle, one at a time. Each has a tune of its own (battleTunes.js).
const music = (id, rarity, price, name, desc) => item(`music_${id}`, 'Music', 'music_track', rarity, price, name, desc, {
  equipSlot: 'music',
  voiceLine: `New tune! ${name} will play in your next battle, hero!`
});

// The pet plays with it and gets joy, as often as it likes.
const petToy = (id, rarity, price, joy, name, desc) => item(`toy_${id}`, 'Pet Toys', 'toy', rarity, price, name, desc, {
  statRefillType: 'joy', statRefillTarget: 'joy', statRefillAmount: joy,
  statBonusType: 'joy_boost', statBonusPercent: joy, statBonusLabel: `+${joy} Joy`,
  voiceLine: `Wow, the ${name}! Your pet wants to play with it right away, hero!`
});

// The kid puts it on the shelf in Hero HQ. It gives no bonus.
const SHELF = { badge: 'Badges', trophy: 'Trophies', sticker: 'Stickers', loot: 'Loot' };
const collectible = (kind, id, rarity, price, name, desc) => item(`${kind}_${id}`, SHELF[kind], kind, rarity, price, name, desc, {
  voiceLine: `Wow, the ${name}! Put it on your shelf in Hero HQ, hero!`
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
  heroGear('roller_skates', 'rare', 200, 8, 'Roller Skates', 'Teal skates with yellow wheels.'),
  petGear('sailor_hat', 'common', 180, 'head', 'xp', 5, '#f8fafc', 'Sailor Hat', 'A white hat with a blue band and a small anchor.'),
  petGear('polka_dot_bow_tie', 'common', 180, 'chest', 'coin', 5, '#ef4444', 'Polka Dot Bow Tie', 'A red bow tie with white dots.'),
  petGear('cozy_mittens', 'common', 180, 'feet', 'xp', 5, '#f97316', 'Cozy Mittens', 'Four orange mittens with white cuffs.'),
  petGear('little_backpack', 'common', 180, 'back', 'coin', 5, '#14b8a6', 'Little Backpack', 'A teal backpack with a yellow flap.'),
  petGear('propeller_hat', 'rare', 220, 'head', 'xp', 10, '#ef4444', 'Propeller Hat', 'A red and blue cap with a yellow propeller.'),
  petGear('ladybug_wings', 'rare', 220, 'back', 'coin', 10, '#ef4444', 'Ladybug Wings', 'Round red wings with black dots.'),
  petGear('detective_hat', 'rare', 220, 'head', 'xp', 10, '#92400e', 'Detective Hat', 'A brown checked hat with a magnifying glass.'),
  petGear('pirate_hat', 'epic', 300, 'head', 'coin', 15, '#1e293b', 'Pirate Hat', 'A black hat with a gold rim and a smiling tooth.'),
  petGear('robot_boots', 'epic', 300, 'feet', 'xp', 15, '#94a3b8', 'Robot Boots', 'Chunky silver boots with green lights.'),
  petGear('sun_king_crown', 'legendary', 380, 'head', 'coin', 20, '#fbbf24', 'Sun King Crown', 'A golden crown with sun rays and orange stones.'),
  accessory('mint_leaf_pin', 'common', 90, 1, 'Mint Leaf Pin', 'A round pin with two green mint leaves.'),
  accessory('snowflake_scarf', 'common', 90, 1, 'Snowflake Scarf', 'A light blue scarf with white snowflakes.'),
  accessory('water_bottle', 'common', 90, 1, 'Water Bottle', 'A blue bottle with a green cap and a drop on it.'),
  accessory('magnifying_glass', 'common', 90, 1, 'Magnifying Glass', 'A round glass with a wooden handle.'),
  accessory('toothbrush_belt', 'rare', 160, 1, 'Toothbrush Belt', 'A brown belt that holds two little toothbrushes.'),
  accessory('star_glasses', 'rare', 160, 1, 'Star Glasses', 'Yellow glasses shaped like two stars.'),
  accessory('walkie_talkie', 'rare', 160, 1, 'Walkie-Talkie', 'An orange walkie-talkie with a short antenna.'),
  accessory('penguin_umbrella', 'epic', 260, 2, 'Penguin Umbrella', 'An open umbrella that looks like a penguin.'),
  accessory('dragon_gloves', 'epic', 260, 2, 'Dragon Gloves', 'Green gloves with small orange claws.'),
  accessory('crystal_tooth_shield', 'legendary', 360, 3, 'Crystal Tooth Shield', 'A round shield of clear blue crystal with a tooth.'),
  snack('crunchy_apple', 'common', 25, 'hunger', 25, 'Crunchy Apple', 'A red apple with a green leaf.'),
  snack('orange_slices', 'common', 25, 'energy', 25, 'Orange Slices', 'Three juicy orange slices.'),
  snack('pea_pod', 'common', 25, 'hunger', 25, 'Pea Pod', 'An open green pod with round peas.'),
  snack('cucumber_coins', 'common', 25, 'joy', 25, 'Cucumber Coins', 'A little stack of cucumber slices.'),
  snack('pear', 'common', 25, 'hunger', 25, 'Pear', 'A yellow-green pear with a brown stem.'),
  snack('watermelon_star', 'rare', 30, 'joy', 30, 'Watermelon Star', 'A piece of watermelon cut like a star.'),
  snack('cheese_moon', 'rare', 30, 'energy', 30, 'Cheese Moon', 'A yellow cheese shaped like a half moon.'),
  snack('little_sandwich', 'rare', 30, 'hunger', 30, 'Little Sandwich', 'A small sandwich with cheese and salad.'),
  snack('fruit_rainbow', 'epic', 40, 'joy', 35, 'Fruit Rainbow', 'Fruit pieces laid out like a rainbow.'),
  snack('golden_pineapple', 'legendary', 50, 'energy', 40, 'Golden Pineapple', 'A shiny golden pineapple with green leaves.'),
  music('jungle_drums', 'common', 80, 'Jungle Drums', 'A wooden drum with a green leaf pattern.'),
  music('marching_feet', 'common', 80, 'Marching Feet', 'Two red boots on a small drum.'),
  music('beach_ukulele', 'common', 80, 'Beach Ukulele', 'A light wooden ukulele with a yellow sun.'),
  music('banjo_hop', 'common', 80, 'Banjo Hop', 'A round banjo with an orange strap.'),
  music('robot_dance', 'rare', 120, 'Robot Dance', 'A silver robot with headphones.'),
  music('pirate_sea_song', 'rare', 120, 'Pirate Sea Song', 'A red accordion with a small anchor.'),
  music('dino_stomp', 'rare', 120, 'Dino Stomp', 'A green dinosaur on a drum.'),
  music('night_train', 'rare', 120, 'Night Train', 'A dark blue train with yellow windows.'),
  music('space_synth', 'epic', 160, 'Space Synth', 'A small white keyboard with colorful keys.'),
  music('hero_parade', 'legendary', 200, 'Hero Parade', 'A golden tuba with a red flag.'),
  petToy('star_ball', 'common', 60, 20, 'Star Ball', 'A blue ball with yellow stars and an orange stripe.'),
  petToy('squeaky_bone', 'common', 60, 20, 'Squeaky Bone', 'A teal rubber bone.'),
  petToy('jump_rope', 'common', 60, 20, 'Jump Rope', 'A red rope with yellow handles.'),
  petToy('yarn_ball', 'common', 60, 20, 'Yarn Ball', 'A round ball of green yarn.'),
  petToy('wind_up_mouse', 'rare', 90, 20, 'Wind-Up Mouse', 'A gray mouse with a golden key.'),
  petToy('flying_disc', 'rare', 90, 20, 'Flying Disc', 'An orange disc with a smiling face.'),
  petToy('bubble_machine', 'rare', 90, 20, 'Bubble Machine', 'A small blue box that blows bubbles.'),
  petToy('toy_train', 'rare', 90, 20, 'Toy Train', 'A red engine with two little wagons.'),
  petToy('remote_control_car', 'epic', 120, 25, 'Remote Control Car', 'A green car with big black wheels.'),
  petToy('bouncy_castle', 'legendary', 160, 30, 'Bouncy Castle', 'A small yellow and blue castle to jump in.'),
  collectible('badge', 'kind_heart', 'common', 90, 'Kind Heart Badge', 'A red heart with a golden edge.'),
  collectible('badge', 'early_bird', 'common', 90, 'Early Bird Badge', 'A small blue bird in front of a rising sun.'),
  collectible('badge', 'tidy_room', 'common', 90, 'Tidy Room Badge', 'A green broom on a white shield.'),
  collectible('badge', 'garden_helper', 'common', 90, 'Garden Helper Badge', 'A sprout in an orange pot.'),
  collectible('badge', 'book_worm', 'rare', 150, 'Book Worm Badge', 'A happy green worm in an open book.'),
  collectible('badge', 'math_star', 'rare', 150, 'Math Star Badge', 'A yellow star with a plus sign.'),
  collectible('badge', 'dance_star', 'rare', 150, 'Dance Star Badge', 'Two teal dance shoes on a star.'),
  collectible('badge', 'good_sleeper', 'rare', 150, 'Good Sleeper Badge', 'A sleeping moon with a blue nightcap.'),
  collectible('badge', 'super_speller', 'epic', 220, 'Super Speller Badge', 'The letters A, B and C on a round badge.'),
  collectible('badge', 'hero_of_the_year', 'legendary', 300, 'Hero of the Year Badge', 'A big golden medal with a red ribbon.'),
  collectible('trophy', 'sock_finder_cup', 'common', 120, 'Sock Finder Cup', 'A small bronze cup with a striped sock in it.'),
  collectible('trophy', 'clean_plate', 'common', 120, 'Clean Plate Trophy', 'A silver plate on a stand, with a spoon.'),
  collectible('trophy', 'block_tower', 'common', 120, 'Block Tower Trophy', 'Colorful wooden blocks on a blue base.'),
  collectible('trophy', 'golden_toothbrush', 'rare', 200, 'Golden Toothbrush', 'A golden toothbrush standing on a round base.'),
  collectible('trophy', 'soccer_star_cup', 'rare', 200, 'Soccer Star Cup', 'A silver cup with a soccer ball on top.'),
  collectible('trophy', 'reading_owl', 'rare', 200, 'Reading Owl Trophy', 'A golden owl with a small book.'),
  collectible('trophy', 'bike_rider', 'rare', 200, 'Bike Rider Trophy', 'A golden bike on a green base.'),
  collectible('trophy', 'dino_egg', 'epic', 300, 'Dino Egg Trophy', 'A big spotted egg in a golden nest.'),
  collectible('trophy', 'rocket', 'epic', 300, 'Rocket Trophy', 'A silver rocket on a cloud of white steam.'),
  collectible('trophy', 'tooth_castle', 'legendary', 380, 'Tooth Castle Trophy', 'A white castle with golden towers, shaped like a tooth.'),
  collectible('sticker', 'smiling_sun', 'common', 35, 'Smiling Sun Sticker', 'A round yellow sun with a big smile.'),
  collectible('sticker', 'silly_frog', 'common', 35, 'Silly Frog Sticker', 'A green frog with its tongue out.'),
  collectible('sticker', 'race_car', 'common', 35, 'Race Car Sticker', 'A red race car with the number 1.'),
  collectible('sticker', 'sleepy_cat', 'common', 35, 'Sleepy Cat Sticker', 'An orange cat curled up asleep.'),
  collectible('sticker', 'little_octopus', 'common', 35, 'Little Octopus Sticker', 'A blue octopus that waves.'),
  collectible('sticker', 'rainbow_whale', 'rare', 45, 'Rainbow Whale Sticker', 'A blue whale with a rainbow over its back.'),
  collectible('sticker', 'robot_buddy', 'rare', 45, 'Robot Buddy Sticker', 'A silver robot that gives a thumbs-up.'),
  collectible('sticker', 'fire_truck', 'rare', 45, 'Fire Truck Sticker', 'A red fire truck with a long ladder.'),
  collectible('sticker', 'flying_fox', 'epic', 55, 'Flying Fox Sticker', 'An orange fox with a wide blue cape.'),
  collectible('sticker', 'golden_dragon', 'legendary', 70, 'Golden Dragon Sticker', 'A small golden dragon with sparkles.'),
  collectible('loot', 'pirate_treasure_map', 'common', 180, 'Pirate Treasure Map', 'A rolled map with a red X.'),
  collectible('loot', 'picnic_basket', 'common', 180, 'Picnic Basket', 'A wicker basket with a red checked cloth.'),
  collectible('loot', 'jar_of_fireflies', 'common', 180, 'Jar of Fireflies', 'A glass jar with small yellow lights.'),
  collectible('loot', 'sea_shell_box', 'rare', 240, 'Sea Shell Box', 'An open blue shell with a pearl.'),
  collectible('loot', 'dino_bone_box', 'rare', 240, 'Dino Bone Box', 'A wooden box with a white bone and a brush.'),
  collectible('loot', 'clockwork_egg', 'rare', 240, 'Clockwork Egg', 'A brass egg with small gears.'),
  collectible('loot', 'volcano_rock', 'rare', 240, 'Volcano Rock', 'A dark rock with glowing orange cracks.'),
  collectible('loot', 'snow_globe', 'epic', 350, 'Snow Globe', 'A glass ball with a tiny snowy village.'),
  collectible('loot', 'meteor_stone', 'epic', 350, 'Meteor Stone', 'A gray space stone with blue crystals.'),
  collectible('loot', 'golden_treasure_chest', 'legendary', 450, 'Golden Treasure Chest', 'A wooden chest full of gold coins.')
];

export const TOY_PET_GEAR = TOY_ITEMS.filter((i) => i.category === 'Pet Gear');

// Furniture for the room in Hero HQ. The server sells it as `hq_furniture` (src/data/heroHQData.js has the older pieces).
export const TOY_FURNITURE = [
  ['moon_lamp', 'decor', 80, '🌙', 'nightlight_toggle', 'Toggle Moon Light', 'Moon Lamp', 'A yellow crescent moon on a navy base.'],
  ['cloud_rug', 'rug', 80, '☁️', 'rug', 'Roll on the Cloud', 'Cloud Rug', 'A soft white rug shaped like a cloud.'],
  ['pillow_fort', 'petLounge', 80, '🏕️', 'pet_nap', 'Hide in the Fort', 'Pillow Fort', 'Blue and orange pillows built into a small cave.'],
  ['crayon_desk', 'desk', 80, '🖍️', 'hologram_spin', 'Draw a Picture', 'Crayon Desk', 'A wooden desk with legs like big crayons.'],
  ['race_car_bed', 'bed', 120, '🏎️', 'sleep', 'Take a Hero Snooze', 'Race Car Bed', 'A red bed shaped like a race car.'],
  ['pond_rug', 'rug', 120, '🐸', 'rug', 'Hop on the Lily Pads', 'Pond Rug', 'A round blue rug with green lily pads.'],
  ['fish_tank', 'decor', 120, '🐠', 'nightlight_toggle', 'Light Up the Tank', 'Fish Tank', 'A round tank with two orange fish.'],
  ['hammock', 'petLounge', 120, '🏝️', 'pet_nap', 'Swing Together', 'Hammock', 'A striped green hammock between two posts.'],
  ['explorer_desk', 'desk', 160, '🌍', 'hologram_spin', 'Plan a Trip', 'Explorer Desk', 'A desk with a globe, a map and a lamp.'],
  ['pirate_ship_bed', 'bed', 220, '⛵', 'sleep', 'Sail to Dreamland', 'Pirate Ship Bed', 'A wooden ship with a white sail and a soft mattress.']
].map(([id, slot, costCoins, emoji, interactiveType, actionPrompt, name, desc]) => ({
  id: `toy3d_furniture_${id}`, name, slot, desc, icon: emoji, emoji, costCoins, interactiveType, actionPrompt,
  themeId: 'dino_treehouse', thumbnail: `${PICTURES}/furniture_${id}.webp`, waitsForServer: true, ledgerKind: 'hq_furniture'
}));

/**
 * The 24 stories of the story evaluation: a fixed grid, so two runs are comparable. Each row varies the realm, moral,
 * companion, hero look, age band, tone and pronouns, so every part of the story engine and the picture pipeline is
 * exercised (all ten realms, a dozen morals, ten companions, every built-in avatar plus a custom one, all age bands and tones).
 *
 * Hero ids are evaluation-only ("eval_01"...); the kid's hair and the pet's colour follow from them exactly as for a real kid
 * (shared/storyEngine/characterSheet.js), so the four pet colours are all covered. Pure data: no imports.
 */

export const REALMS = [
  'space', 'dino_jungle', 'pirate_lagoon', 'enchanted_castle', 'whispering_woods',
  'starlight_cove', 'cloud_kingdom', 'crystal_caverns', 'coral_sanctuary', 'dino_slumber_valley'
];

export const MORALS = [
  'brave_dark', 'kindness_sharing', 'first_day_school', 'calm_feelings', 'trying_new_things', 'helping_friends',
  'listening_ears', 'gentle_patience', 'honest_hero', 'gratitude_heart', 'teamwork_together', 'self_belief'
];

// id + catalogue name (src/data/petsData.js): the app sends the short name and "the <species>" part.
export const PETS = [
  { id: '1', name: 'Rex the T-Rex' },
  { id: '2', name: 'Raptor the Velociraptor' },
  { id: '3', name: 'Stego the Stegosaurus' },
  { id: '4', name: 'Pterry the Pterodactyl' },
  { id: '9', name: 'Sparky the Dragon' },
  { id: '13', name: 'Luna the Unicorn' },
  { id: '17', name: 'Leo the Lion' },
  { id: '20', name: 'Scout the Eagle' },
  { id: '23', name: 'Barnaby the Bear' },
  { id: '24', name: 'Ollie the Otter' }
];

// Built-in avatars (shared/storyEngine/avatarLook.js) and '' for a custom/uploaded avatar (the plain default look).
export const AVATARS = [
  'avatar_dragon', 'avatar_cyber', 'avatar_superpup', 'avatar_space', 'avatar_ninja',
  'avatar_wizard', 'avatar_robot', 'avatar_lion', 'avatar_falcon', ''
];

export const HERO_NAMES = ['Milo', 'Ada', 'Theo', 'Nia', 'Sam', 'Ivy', 'Leo', 'Zara', 'Finn', 'Maya', 'Remy', 'Kai'];
export const AGE_BANDS = ['3-4', '5-6', '7-8'];
export const TONES = ['calm', 'cozy', 'silly', 'adventurous'];
export const PRONOUNS = ['they', 'she', 'he'];
export const PET_PRONOUNS = ['they', 'it', 'she', 'he'];

export const STORY_COUNT = 24;

/**
 * The fixed grid. Strides are chosen so neighbouring rows differ in every field and pairs repeat as little as possible.
 * Returns plain objects: { id, heroId, heroName, avatarId, petId, petName, realmId, moralId, ageBand, tone, pronouns,
 * petPronouns, researchEnabled }.
 */
export function evalCases(count = STORY_COUNT) {
  const n = Math.max(1, Math.min(STORY_COUNT, Math.floor(Number(count) || STORY_COUNT)));
  const rows = [];
  for (let i = 0; i < STORY_COUNT; i++) {
    const pet = PETS[(i * 3) % PETS.length];
    rows.push({
      id: `story_${String(i + 1).padStart(2, '0')}`,
      heroId: `eval_${String(i + 1).padStart(2, '0')}`,
      heroName: HERO_NAMES[i % HERO_NAMES.length],
      avatarId: AVATARS[(i * 7) % AVATARS.length],
      petId: pet.id,
      petName: pet.name,
      realmId: REALMS[i % REALMS.length],
      moralId: MORALS[(i * 5) % MORALS.length],
      ageBand: AGE_BANDS[i % AGE_BANDS.length],
      tone: TONES[Math.floor(i / 3) % TONES.length],
      pronouns: PRONOUNS[(i + Math.floor(i / 3)) % PRONOUNS.length],
      petPronouns: PET_PRONOUNS[(i * 3 + 1) % PET_PRONOUNS.length],
      researchEnabled: i % 2 === 0
    });
  }
  // A shorter run takes an even spread of the grid, not just its first rows.
  return evenSpread(rows, n);
}

/** `n` items spread evenly over `list` (all of it when n >= its length, none when n <= 0). */
export function evenSpread(list, n) {
  const count = Math.max(0, Math.min(list.length, Math.floor(Number(n) || 0)));
  if (count === list.length) return [...list];
  const step = list.length / Math.max(1, count);
  return Array.from({ length: count }, (_, k) => list[Math.floor(k * step)]);
}

/**
 * The stories that get pictures when only some do (the free picture allowance is 10,000 units a day, and a picture story
 * uses about 1,500): six realms, all four pet colours, the unicorn (the most likely to drift pink or green), the custom
 * avatar and every age band. The first three are the default run: the unicorn, the amber orange raptor and the honey
 * brown bear, the pets whose colour has slipped most.
 */
export const PICTURE_STORY_IDS = ['story_06', 'story_08', 'story_17', 'story_01', 'story_03', 'story_15'];

/** The `n` stories of `cases` that get pictures: the fixed set above first, then an even spread of the rest. */
export function pictureCases(cases, n) {
  const count = Math.max(0, Math.min(cases.length, Math.floor(Number(n) || 0)));
  const fixed = PICTURE_STORY_IDS.map((id) => cases.find((c) => c.id === id)).filter(Boolean);
  const rest = cases.filter((c) => !PICTURE_STORY_IDS.includes(c.id));
  return [...fixed, ...evenSpread(rest, Math.max(0, count - fixed.length))].slice(0, count);
}

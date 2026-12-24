/**
 * scratch/verify_hero_defaults_factory.mjs
 *
 * Verifies src/state/heroDefaults.js (`createDefaultHero`) and all seven hero
 * initialization sites across src/state/store.js and src/state/workflows/cloudHydration.js.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import './setup_mock_env.js';

import {
  createDefaultHero,
  DEFAULT_HERO_AVATAR,
  DEFAULT_HERO_ROLE,
  DEFAULT_HERO_SCREEN_TIME_LOCK_MESSAGE
} from '../src/state/heroDefaults.js';
import {
  store,
  KID_AVATARS,
  DEFAULT_PET_LEVEL_MAP,
  DEFAULT_PET_XP_MAP,
  DEFAULT_SCREEN_TIME_LOCK_MESSAGE
} from '../src/state/store.js';
import { ensureCatalog } from '../src/state/storeCatalogs.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function assertCompleteHeroSchema(hero, label) {
  assert.ok(hero && typeof hero === 'object', `${label}: hero should be an object`);
  assert.equal(typeof hero.id, 'string', `${label}: id is string`);
  assert.ok(hero.id.length > 0, `${label}: id is non-empty`);
  assert.equal(typeof hero.name, 'string', `${label}: name is string`);
  assert.equal(typeof hero.role, 'string', `${label}: role is string`);
  assert.ok(hero.role.length > 0, `${label}: role is non-empty`);
  assert.equal(typeof hero.title, 'string', `${label}: title is string`);
  assert.ok(hero.title.length > 0, `${label}: title is non-empty`);
  assert.equal(typeof hero.avatar, 'string', `${label}: avatar is string`);

  // Onboarding & reading & story fields
  assert.equal(typeof hero.hasChosenStarterPet, 'boolean', `${label}: hasChosenStarterPet`);
  assert.equal(typeof hero.hasCompletedOnboarding, 'boolean', `${label}: hasCompletedOnboarding`);
  assert.equal(typeof hero.onboardingStage, 'string', `${label}: onboardingStage`);
  assert.equal(typeof hero.readingLevel, 'string', `${label}: readingLevel`);
  assert.ok(Array.isArray(hero.practicedLetters), `${label}: practicedLetters is array`);
  assert.ok(Array.isArray(hero.interests), `${label}: interests is array`);
  assert.ok(Array.isArray(hero.focusHabits), `${label}: focusHabits is array`);
  assert.ok(hero.storyProfile && typeof hero.storyProfile === 'object', `${label}: storyProfile is object`);
  assert.ok(hero.pictureBookLibrary && typeof hero.pictureBookLibrary === 'object', `${label}: pictureBookLibrary is object`);
  assert.ok(Array.isArray(hero.pictureBookLibrary.savedSlugs), `${label}: pictureBookLibrary.savedSlugs is array`);
  assert.ok(Array.isArray(hero.pictureBookLibrary.recentlyOpened), `${label}: pictureBookLibrary.recentlyOpened is array`);

  // Screen time & arcade fields
  assert.equal(typeof hero.screenTimeMinutes, 'number', `${label}: screenTimeMinutes`);
  assert.equal(typeof hero.screenTimeUsedToday, 'number', `${label}: screenTimeUsedToday`);
  assert.equal(typeof hero.dailyMaxScreenTime, 'number', `${label}: dailyMaxScreenTime`);
  assert.equal(typeof hero.bedtimeCurfew, 'string', `${label}: bedtimeCurfew`);
  assert.equal(typeof hero.screenTimeRate, 'number', `${label}: screenTimeRate`);
  assert.equal(typeof hero.isScreenTimePaused, 'boolean', `${label}: isScreenTimePaused`);
  assert.equal(typeof hero.screenTimeLockMessage, 'string', `${label}: screenTimeLockMessage`);
  assert.ok(hero.arcadeHighScores && typeof hero.arcadeHighScores === 'object', `${label}: arcadeHighScores`);
  assert.ok(Array.isArray(hero.arcadeSessionHistory), `${label}: arcadeSessionHistory`);

  // Inventory & consumables (object map, not array)
  assert.ok(Array.isArray(hero.inventory), `${label}: inventory is array`);
  assert.ok(
    hero.consumables && typeof hero.consumables === 'object' && !Array.isArray(hero.consumables),
    `${label}: consumables is a plain object map`
  );
  assert.ok(hero.equippedGear && typeof hero.equippedGear === 'object', `${label}: equippedGear`);

  // Dental & trophy fields
  assert.ok(Array.isArray(hero.dentalBadges), `${label}: dentalBadges`);
  assert.ok(Array.isArray(hero.dentalBattleHistory), `${label}: dentalBattleHistory`);
  assert.ok(hero.cleanseAlbum && typeof hero.cleanseAlbum === 'object', `${label}: cleanseAlbum`);
  assert.ok(hero.brushStreakData && typeof hero.brushStreakData === 'object', `${label}: brushStreakData`);
  assert.ok(hero.weeklyChallenges && typeof hero.weeklyChallenges === 'object', `${label}: weeklyChallenges`);
  assert.ok(Array.isArray(hero.unlockedTrophyIds), `${label}: unlockedTrophyIds`);
  assert.ok(Array.isArray(hero.featuredTrophyIds), `${label}: featuredTrophyIds`);
  assert.ok(Array.isArray(hero.colosseumBossesDefeated), `${label}: colosseumBossesDefeated`);
  assert.ok(Array.isArray(hero.bossRotationQueue), `${label}: bossRotationQueue`);
  assert.ok(hero.dentalHabits && typeof hero.dentalHabits === 'object', `${label}: dentalHabits`);
  assert.ok(Array.isArray(hero.hazardRotationQueue), `${label}: hazardRotationQueue`);
  assert.equal(typeof hero.brushStreak, 'number', `${label}: brushStreak`);
  assert.equal(typeof hero.flawlessZonesBest, 'number', `${label}: flawlessZonesBest`);
}

// 1. Static guardrail: heroDefaults.js has zero imports from store.js or heavy catalogs
{
  const src = fs.readFileSync(path.join(repoRoot, 'src/state/heroDefaults.js'), 'utf8');
  assert.equal(/^\s*import\s+/m.test(src), false, 'src/state/heroDefaults.js must not have static imports');
  assert.equal(/store\.js/.test(src.replace(/\/\*[\s\S]*?\*\//g, '')), false, 'heroDefaults.js code must not reference store.js');
  assert.equal(DEFAULT_HERO_AVATAR, KID_AVATARS[0].url, 'DEFAULT_HERO_AVATAR matches KID_AVATARS[0].url');
  assert.equal(DEFAULT_HERO_SCREEN_TIME_LOCK_MESSAGE, DEFAULT_SCREEN_TIME_LOCK_MESSAGE, 'lock message matches store export');
  console.log('PASS 1: heroDefaults.js is lightweight with zero imports');
}

// 2. Direct createDefaultHero: schema completeness & fresh nested references
{
  const heroA = createDefaultHero();
  const heroB = createDefaultHero();
  assertCompleteHeroSchema(heroA, 'createDefaultHero() A');
  assertCompleteHeroSchema(heroB, 'createDefaultHero() B');

  const nestedKeys = [
    'petSparkMap',
    'practicedLetters',
    'unlockedPetIds',
    'interests',
    'focusHabits',
    'storyProfile',
    'pictureBookLibrary',
    'unlockedThemes',
    'equippedGear',
    'equippedPetGearMap',
    'customGearDyesMap',
    'inventory',
    'consumables',
    'savedHeroCards',
    'arcadeHighScores',
    'arcadeSessionHistory',
    'dentalBadges',
    'dentalBattleHistory',
    'cleanseAlbum',
    'brushStreakData',
    'weeklyChallenges',
    'unlockedTrophyIds',
    'featuredTrophyIds',
    'colosseumBossesDefeated',
    'bossRotationQueue',
    'dentalHabits',
    'hazardRotationQueue'
  ];
  for (const key of nestedKeys) {
    assert.notStrictEqual(heroA[key], heroB[key], `createDefaultHero must allocate fresh ${key}`);
  }
  assert.notStrictEqual(
    heroA.consumables.flame_kibble_bowl,
    heroB.consumables.flame_kibble_bowl,
    'createDefaultHero must allocate fresh nested consumables entry'
  );
  assert.notStrictEqual(
    heroA.pictureBookLibrary.savedSlugs,
    heroB.pictureBookLibrary.savedSlugs,
    'createDefaultHero must allocate fresh pictureBookLibrary.savedSlugs'
  );
  assert.notStrictEqual(
    heroA.pictureBookLibrary.recentlyOpened,
    heroB.pictureBookLibrary.recentlyOpened,
    'createDefaultHero must allocate fresh pictureBookLibrary.recentlyOpened'
  );

  // Mutating heroA must not affect heroB
  heroA.inventory.push('test_item');
  heroA.consumables.flame_kibble_bowl.servingsRemaining = 0;
  heroA.dentalBadges.push('extra_badge');
  assert.deepEqual(heroB.inventory, ['laser_toothbrush', 'cowl_hero']);
  assert.equal(heroB.consumables.flame_kibble_bowl.servingsRemaining, 3);
  assert.deepEqual(heroB.dentalBadges, ['enamel_guardian']);
  console.log('PASS 2: createDefaultHero allocates fresh nested arrays/objects on every call');
}

// 3. Role and title consistency & undefined override handling
{
  const def = createDefaultHero();
  assert.equal(def.role, DEFAULT_HERO_ROLE);
  assert.equal(def.title, DEFAULT_HERO_ROLE);

  const byRole = createDefaultHero({ role: 'Star Scout' });
  assert.equal(byRole.role, 'Star Scout');
  assert.equal(byRole.title, 'Star Scout');

  const byTitle = createDefaultHero({ title: 'Dragon Knight' });
  assert.equal(byTitle.role, 'Dragon Knight');
  assert.equal(byTitle.title, 'Dragon Knight');

  const both = createDefaultHero({ role: 'Scout', title: 'Grand Scout' });
  assert.equal(both.role, 'Scout');
  assert.equal(both.title, 'Grand Scout');

  const withUndefined = createDefaultHero({ avatar: undefined, color: undefined, role: '   ', equippedWeapon: null });
  assert.equal(withUndefined.avatar, DEFAULT_HERO_AVATAR);
  assert.equal(withUndefined.color, '#2ecc71');
  assert.equal(withUndefined.role, DEFAULT_HERO_ROLE);
  assert.equal(withUndefined.title, DEFAULT_HERO_ROLE);
  assert.equal(withUndefined.equippedWeapon, null);
  console.log('PASS 3: role/title synchronization and override semantics work correctly');
}

// 4. defaultState initial hero preservation (habitatSlots=24, petLevelMap/petXpMap, distinct refs)
{
  const initialSelected = store.getState().selectedHero;
  const initialListHero = store.getState().heroes[0];
  assertCompleteHeroSchema(initialSelected, 'defaultState.selectedHero');
  assertCompleteHeroSchema(initialListHero, 'defaultState.heroes[0]');
  assert.equal(initialSelected.habitatSlots, 24);
  assert.equal(initialListHero.habitatSlots, 24);
  assert.deepEqual(initialSelected.petLevelMap, DEFAULT_PET_LEVEL_MAP);
  assert.deepEqual(initialSelected.petXpMap, DEFAULT_PET_XP_MAP);
  assert.deepEqual(initialListHero.petLevelMap, DEFAULT_PET_LEVEL_MAP);
  assert.deepEqual(initialListHero.petXpMap, DEFAULT_PET_XP_MAP);
  assert.notStrictEqual(initialSelected.inventory, initialListHero.inventory);
  console.log('PASS 4: defaultState.selectedHero and defaultState.heroes[0] preserve defaults');
}

// 5. addHero normalizes consumables to {} and preserves overrides
{
  const added = store.addHero({
    name: 'Maya',
    role: 'Sky Explorer',
    gameDifficulty: 'easy',
    coins: 25,
    points: 10
  });
  assertCompleteHeroSchema(added, 'addHero');
  assert.equal(added.name, 'Maya');
  assert.equal(added.role, 'Sky Explorer');
  assert.equal(added.title, 'Sky Explorer');
  assert.equal(added.habitatSlots, 1);
  assert.deepEqual(added.inventory, []);
  assert.deepEqual(added.consumables, {});
  assert.equal(Array.isArray(added.consumables), false, 'addHero consumables must be an object map, not an array');
  assert.equal(added.equippedWeapon, null);
  assert.equal(added.equippedPetGear, null);
  assert.equal(added.readingLevel, 'pre_reader');
  assert.equal(added.storyProfile.ageBand, '3-4');
  assert.equal(store.getState().selectedHero.title, 'Sky Explorer');
  console.log('PASS 5: addHero delegates to createDefaultHero with normalized consumables map');
}

// 6. _buildStarterHero resolves starter pet and keeps starter inventory/consumables
{
  const starterWithPet = store._buildStarterHero({
    id: 'starter_1',
    name: 'Leo',
    gameDifficulty: 'hard',
    hasCompletedOnboarding: true
  });
  assertCompleteHeroSchema(starterWithPet, '_buildStarterHero (with pet)');
  assert.equal(starterWithPet.role, DEFAULT_HERO_ROLE);
  assert.equal(starterWithPet.title, DEFAULT_HERO_ROLE);
  assert.equal(starterWithPet.habitatSlots, 1);
  assert.ok(starterWithPet.activePetId, '_buildStarterHero assigns starter pet when onboarding complete');
  assert.deepEqual(starterWithPet.unlockedPetIds, [starterWithPet.activePetId]);
  assert.equal(starterWithPet.hasChosenStarterPet, true);
  assert.deepEqual(starterWithPet.inventory, ['laser_toothbrush', 'cowl_hero']);
  assert.equal(starterWithPet.consumables.flame_kibble_bowl.servingsRemaining, 3);

  const starterDeferred = store._buildStarterHero({
    id: 'starter_2',
    name: 'Zoe',
    hasCompletedOnboarding: false,
    petId: null
  });
  assertCompleteHeroSchema(starterDeferred, '_buildStarterHero (deferred)');
  assert.equal(starterDeferred.activePetId, null);
  assert.deepEqual(starterDeferred.unlockedPetIds, []);
  assert.equal(starterDeferred.hasChosenStarterPet, false);
  console.log('PASS 6: _buildStarterHero preserves starter pet resolution and inventory');
}

// 7. deleteHero fallback when removing the last hero
{
  const allHeroIds = store.getState().heroes.map((h) => h.id);
  for (const id of allHeroIds) {
    store.deleteHero(id);
  }
  const activeFallbackId = store.getState().selectedHero.id;
  assert.equal(allHeroIds.includes(activeFallbackId), false, 'deleteHero creates a new fallback hero when last hero is deleted');
  const fallbackHero = store.getState().heroes.find((h) => h.id === activeFallbackId);
  assertCompleteHeroSchema(fallbackHero, 'deleteHero fallback');
  assert.equal(fallbackHero.habitatSlots, 1);
  assert.deepEqual(fallbackHero.inventory, []);
  assert.deepEqual(fallbackHero.consumables, {});
  assert.equal(fallbackHero.equippedWeapon, null);
  assert.equal(fallbackHero.equippedPetGear, null);
  console.log('PASS 7: deleteHero fallback hero includes complete schema');
}

// 8. removeTestKids clean hero
{
  const prevId = store.getState().selectedHero.id;
  store.removeTestKids();
  const cleanId = store.getState().selectedHero.id;
  assert.notEqual(cleanId, prevId, 'removeTestKids switches to a newly created clean hero');
  const cleanHero = store.getState().heroes.find((h) => h.id === cleanId);
  assertCompleteHeroSchema(cleanHero, 'removeTestKids cleanHero');
  assert.equal(cleanHero.habitatSlots, 1);
  assert.deepEqual(cleanHero.inventory, []);
  assert.deepEqual(cleanHero.consumables, {});
  assert.equal(cleanHero.equippedWeapon, null);
  assert.equal(cleanHero.equippedPetGear, null);
  console.log('PASS 8: removeTestKids cleanHero includes complete schema');
}

// 9. hydrateFromCloud fallback when mergedHeroes.length === 0
{
  await ensureCatalog('cloudHydration');
  const existingIds = store.getState().heroes.map((h) => h.id);
  const allDeleted = [...existingIds, 'deleted_cloud_hero'];
  store.state.deletedHeroIds = [...allDeleted];
  store.hydrateFromCloud({
    heroes: [{ id: 'deleted_cloud_hero', name: 'Deleted Cloud Kid' }],
    deletedHeroIds: [...allDeleted]
  });
  const hydratedHeroes = store.getState().heroes;
  assert.equal(hydratedHeroes.length, 1, 'hydrateFromCloud guarantees at least 1 fallback hero');
  assertCompleteHeroSchema(hydratedHeroes[0], 'hydrateFromCloud fallback');
  assertCompleteHeroSchema(store.getState().selectedHero, 'hydrateFromCloud selectedHero');
  assert.equal(hydratedHeroes[0].habitatSlots, 1);
  assert.deepEqual(hydratedHeroes[0].inventory, []);
  assert.deepEqual(hydratedHeroes[0].consumables, {});
  assert.equal(hydratedHeroes[0].equippedWeapon, null);
  assert.equal(hydratedHeroes[0].equippedPetGear, null);
  console.log('PASS 9: hydrateFromCloud fallback hero includes complete schema');
}

// 10. switchHero remains compatible with legacy persisted array consumables
{
  const legacyHero = createDefaultHero({
    id: 'legacy_consumables_hero',
    name: 'Legacy Kid',
    role: 'Time Traveler',
    consumables: ['legacy_snack']
  });
  store.state.heroes.push(legacyHero);
  store.switchHero('legacy_consumables_hero');
  assert.deepEqual(store.getState().selectedHero.consumables, ['legacy_snack']);
  assert.notStrictEqual(store.getState().selectedHero.consumables, legacyHero.consumables);
  assert.equal(store.getState().selectedHero.title, 'Time Traveler');
  console.log('PASS 10: switchHero remains compatible with legacy array consumables');
}

console.log('ALL HERO DEFAULTS FACTORY CHECKS PASSED');
process.exit(0);

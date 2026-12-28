export const DEFAULT_HQ_THEME_ID = 'dino_treehouse';

const PROFILE_THEME_TO_HQ_THEME = Object.freeze({
  theme_dragon_emerald: 'dino_treehouse',
  theme_spring_sprout_ranger: 'dino_treehouse',
  theme_cosmic_blaster: 'galactic_starship',
  theme_deep_sea_diver: 'coral_grotto',
  theme_solstice_surf_hero: 'coral_grotto',
  theme_harvest_ember_warden: 'wizard_spire',
  theme_frostpeak_guardian: 'wizard_spire',
  theme_cyber_knight: 'superhero_neon',
  theme_solar_titan: 'superhero_neon',
  theme_shadow_ninja: 'superhero_neon'
});

const INTEREST_THEME_RULES = Object.freeze([
  {
    themeId: 'galactic_starship',
    pattern: /\b(space|rocket|rockets|star|stars|galaxy|galactic|astronaut|planet|planets|cosmic|alien|aliens|sci[\s-]?fi|robot|robots|ufo|moon|mars|nebula|starship)\b/i
  },
  {
    themeId: 'coral_grotto',
    pattern: /\b(ocean|sea|coral|underwater|marine|shark|sharks|whale|whales|dolphin|dolphins|mermaid|mermaids|fish|beach|surf|aqua|tide|octopus|submarine|water)\b/i
  },
  {
    themeId: 'wizard_spire',
    pattern: /\b(magic|magical|wizard|wizards|witch|spell|spells|potion|potions|fantasy|fairy|fairies|unicorn|unicorns|castle|mystic|arcane|wand|enchant|enchanted|crystal|dragon|dragons)\b/i
  },
  {
    themeId: 'superhero_neon',
    pattern: /\b(superhero|superheroes|super[\s-]?hero|hero|heroes|comic|comics|neon|ninja|ninjas|cyber|laser|metro|cape|avenger|avengers|spider|batman|tech)\b/i
  },
  {
    themeId: 'dino_treehouse',
    pattern: /\b(dino|dinos|dinosaur|dinosaurs|jungle|forest|treehouse|nature|animal|animals|safari|bug|bugs|plant|plants|garden|wild|rex|fossil|fossils)\b/i
  }
]);

function matchThemeFromText(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  for (const rule of INTEREST_THEME_RULES) {
    if (rule.pattern.test(trimmed)) {
      return rule.themeId;
    }
  }
  return null;
}

export function resolveDefaultHQThemeId(hero = null) {
  if (!hero || typeof hero !== 'object') return DEFAULT_HQ_THEME_ID;

  const rawInterests = Array.isArray(hero.interests)
    ? hero.interests
    : (typeof hero.interests === 'string' ? [hero.interests] : []);

  for (const interest of rawInterests) {
    const matched = matchThemeFromText(interest);
    if (matched) return matched;
  }

  const profileTheme = typeof hero.equippedProfileTheme === 'string'
    ? hero.equippedProfileTheme.trim()
    : '';
  if (profileTheme) {
    if (PROFILE_THEME_TO_HQ_THEME[profileTheme]) {
      return PROFILE_THEME_TO_HQ_THEME[profileTheme];
    }
    const matchedTheme = matchThemeFromText(profileTheme.replace(/_/g, ' '));
    if (matchedTheme) return matchedTheme;
  }

  return DEFAULT_HQ_THEME_ID;
}

export function createDefaultHeroHQ(hero = null) {
  return {
    themeId: resolveDefaultHQThemeId(hero),
    isNightMode: false,
    equippedFurniture: {
      bed: 'dino_leaf_canopy',
      petLounge: 'giant_beanbag',
      desk: 'hologram_mission_table',
      decor: 'starlight_projector_lamp',
      rug: 'hero_road_rug'
    },
    unlockedFurnitureIds: [
      'dino_leaf_canopy',
      'giant_beanbag',
      'hologram_mission_table',
      'starlight_projector_lamp',
      'hero_road_rug'
    ],
    furnitureOwners: {},
    featuredTrophyIds: ['rookie_hero_crest'],
    redecorateDrawerOpen: false,
    redecorateActiveCategory: 'themes'
  };
}

export function computeHeroHQProgressionStats(state = {}, heroId = null, options = {}) {
  const safeState = (state && typeof state === 'object') ? state : {};
  const heroes = Array.isArray(safeState.heroes) ? safeState.heroes : [];
  const targetHeroId = heroId || safeState.selectedHero?.id || heroes[0]?.id || null;
  const matchedHero = (safeState.selectedHero?.id === targetHeroId ? safeState.selectedHero : null)
    || heroes.find((h) => h && h.id === targetHeroId)
    || (!heroId ? (safeState.selectedHero || heroes[0] || null) : null);
  const resolvedHeroId = matchedHero?.id || targetHeroId;
  const primaryHeroId = heroes[0]?.id || null;
  const isPrimaryHero = Boolean(resolvedHeroId && primaryHeroId && resolvedHeroId === primaryHeroId);
  const isSingleHeroHousehold = heroes.length <= 1;

  // 1. Hero-scoped brushing streak
  const hasHeroBrushData = Boolean(
    matchedHero?.brushStreakData &&
    typeof matchedHero.brushStreakData === 'object' &&
    !Array.isArray(matchedHero.brushStreakData) &&
    Number.isFinite(Number(matchedHero.brushStreakData.count))
  );
  const heroBrushDataCount = hasHeroBrushData
    ? Math.max(0, Number(matchedHero.brushStreakData.count) || 0)
    : null;
  const hasHeroBrushNum = Boolean(
    matchedHero &&
    matchedHero.brushStreak !== undefined &&
    matchedHero.brushStreak !== null &&
    Number.isFinite(Number(matchedHero.brushStreak))
  );
  const heroBrushNum = hasHeroBrushNum
    ? Math.max(0, Number(matchedHero.brushStreak) || 0)
    : null;

  let brushStreak = 0;
  if (heroBrushDataCount !== null || heroBrushNum !== null) {
    brushStreak = Math.max(heroBrushDataCount ?? 0, heroBrushNum ?? 0);
  } else if (isSingleHeroHousehold) {
    brushStreak = Math.max(0, Number(safeState.brushStreak) || Number(safeState.habitStreak) || 0);
  }

  // 2. Hero-filtered chore completions from taskCompletionLogs
  const allLogs = Array.isArray(safeState.taskCompletionLogs) ? safeState.taskCompletionLogs : [];
  const heroLogs = resolvedHeroId
    ? allLogs.filter((log) => {
        if (!log || typeof log !== 'object') return false;
        if (log.heroId) return log.heroId === resolvedHeroId;
        return isPrimaryHero;
      })
    : [];

  let choreCount = heroLogs.length + Math.max(0, Number(matchedHero?.choresCompletedCount) || 0);
  if (choreCount === 0 && allLogs.length === 0 && isSingleHeroHousehold) {
    choreCount = Math.max(0, Number(safeState.choresCompletedCount) || Number(safeState.completedTasksCount) || 0);
  }

  // 3. Per-hero movement sessions
  let movementSessions;
  if (options.movementStats && typeof options.movementStats === 'object') {
    movementSessions = Math.max(0, Number(options.movementStats.totalSessions) || 0);
  } else {
    const allMovement = Array.isArray(safeState.movementSessionHistory) ? safeState.movementSessionHistory : [];
    const heroMovement = resolvedHeroId
      ? allMovement.filter((s) => {
          if (!s || typeof s !== 'object') return false;
          if (s.heroId) return s.heroId === resolvedHeroId;
          return isPrimaryHero;
        })
      : (isSingleHeroHousehold ? allMovement : []);
    movementSessions = heroMovement.length;
  }

  // 4. Per-hero learning stars & completed subjects from hero.gameMasteryMap
  const masteryMap = (matchedHero?.gameMasteryMap && typeof matchedHero.gameMasteryMap === 'object' && !Array.isArray(matchedHero.gameMasteryMap))
    ? matchedHero.gameMasteryMap
    : (isSingleHeroHousehold && safeState.gameMasteryMap && typeof safeState.gameMasteryMap === 'object' && !Array.isArray(safeState.gameMasteryMap)
      ? safeState.gameMasteryMap
      : {});

  let learningStars = 0;
  const completedSubjects = [];
  let hasMathMastery = false;
  let hasScienceMastery = false;
  let hasHardTierMastery = false;

  Object.entries(masteryMap).forEach(([gameId, entry]) => {
    if (!entry || typeof entry !== 'object') return;
    const stars = Math.max(0, Number(entry.stars) || 0);
    const completedCount = Math.max(0, Number(entry.completedCount) || 0);
    learningStars += stars;
    if (stars > 0 || completedCount > 0) {
      completedSubjects.push(gameId);
      if (/math|number_galaxy|counting_castle/i.test(gameId)) {
        hasMathMastery = true;
      }
      if (/science|science_lab/i.test(gameId)) {
        hasScienceMastery = true;
      }
    }
    if (stars >= 3 && matchedHero?.gameDifficulty === 'hard') {
      hasHardTierMastery = true;
    }
  });

  // 5. Per-hero boss defeats from hero.dentalBattleHistory & hero.colosseumBossesDefeated
  const dentalBattleHistory = Array.isArray(matchedHero?.dentalBattleHistory)
    ? matchedHero.dentalBattleHistory
    : (isSingleHeroHousehold && Array.isArray(safeState.dentalBattleHistory) ? safeState.dentalBattleHistory : []);
  const heroAlbum = (matchedHero?.cleanseAlbum && typeof matchedHero.cleanseAlbum === 'object')
    ? matchedHero.cleanseAlbum
    : (isSingleHeroHousehold && safeState.cleanseAlbum && typeof safeState.cleanseAlbum === 'object' ? safeState.cleanseAlbum : {});
  const albumDefeatedIds = Object.keys(heroAlbum).filter((id) => (Number(heroAlbum[id]?.cleansedCount) || 0) > 0);
  const rawColosseumDefeated = Array.isArray(matchedHero?.colosseumBossesDefeated)
    ? matchedHero.colosseumBossesDefeated
    : (isSingleHeroHousehold && Array.isArray(safeState.bossColosseum?.bossesDefeated) ? safeState.bossColosseum.bossesDefeated : []);
  const colosseumBossesDefeated = Array.from(new Set([...rawColosseumDefeated, ...albumDefeatedIds]));
  const bossDefeatCount = Math.max(dentalBattleHistory.length, colosseumBossesDefeated.length);

  const dentalBadges = Array.isArray(matchedHero?.dentalBadges)
    ? matchedHero.dentalBadges
    : (isSingleHeroHousehold && Array.isArray(safeState.dentalBadges) ? safeState.dentalBadges : []);
  // The sugarfang and cavity_crusher checks keep unlocks earned from an older villain that is no longer in battles.
  const hasDefeatedCavityKnight = Boolean(
    colosseumBossesDefeated.includes('cavity_knight') ||
    dentalBattleHistory.some((b) => b && b.bossId === 'cavity_knight') ||
    dentalBadges.includes('cavity_crusher') ||
    colosseumBossesDefeated.includes('sugarfang') ||
    dentalBattleHistory.some((b) => b && b.bossId === 'sugarfang') ||
    (isSingleHeroHousehold && safeState.hygieneBattle?.sugarfangDefeated)
  );

  // 6. Per-hero expeditions, artifacts, and level
  const expeditionHistory = Array.isArray(matchedHero?.expeditionHistory)
    ? matchedHero.expeditionHistory
    : (isSingleHeroHousehold && Array.isArray(safeState.expeditionHistory) ? safeState.expeditionHistory : []);
  const unlockedArtifacts = Array.isArray(matchedHero?.unlockedArtifacts)
    ? matchedHero.unlockedArtifacts
    : (isSingleHeroHousehold && Array.isArray(safeState.unlockedArtifacts) ? safeState.unlockedArtifacts : []);
  const heroLevel = Math.max(1, Number(matchedHero?.level) || 1);

  return {
    heroId: resolvedHeroId,
    brushStreak,
    choreCount,
    movementSessions,
    learningStars,
    completedSubjects,
    hasMathMastery,
    hasScienceMastery,
    hasHardTierMastery,
    bossDefeatCount,
    colosseumBossesDefeated,
    dentalBadges,
    hasDefeatedCavityKnight,
    expeditionCount: expeditionHistory.length,
    unlockedArtifacts,
    heroLevel
  };
}


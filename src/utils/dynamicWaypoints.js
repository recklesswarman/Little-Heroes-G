/**
 * dynamicWaypoints.js
 * Builds per-child daily World Adventure Map waypoints directly from active
 * household chores (`habitIslands` + `taskForest`), applying:
 *   - `isChoreForHeroToday` (heroIds, calendarShowOn, schoolDaysOnly + schoolCalendar)
 *   - Age-tier filter (`easy` / Audio Guided 3-4 hides default homework unless custom or explicitly assigned)
 *   - Built-in alias matching to `PATH_OF_VALOR_WAYPOINTS` metadata
 *   - Deterministic, non-overlapping 3D island coordinate placement within biome bounds
 *
 * Strictly adheres to the Explorer Palette: emerald, solar orange, amber, starlight cyan, slate.
 */

import { isChoreForHeroToday, dayKey } from '../../shared/familyInsights.js';
import { BUNDLED_SCHOOL_CALENDAR } from '../../shared/schoolCalendar.js';
import { resolveHeroPersonalization } from '../../shared/heroPersonalization.js';
import {
  WORLD_BIOMES,
  PATH_OF_VALOR_WAYPOINTS,
  SECRET_SHRINES,
  TOY_BOX_ENTITIES,
  BIOME_PLACEMENT_PRESETS
} from '../data/worldMapData.js';

const PHASE_ORDER = {
  morning: 0,
  afternoon: 1,
  evening: 2,
  bedtime: 3
};

const BIOME_BY_PHASE = {
  morning: 'whispering_meadows',
  afternoon: 'sunken_lagoon',
  evening: 'molten_volcano',
  bedtime: 'crystal_summit'
};

const BIOME_ELEVATION = {
  whispering_meadows: 2.0,
  sunken_lagoon: 2.1,
  molten_volcano: 3.8,
  crystal_summit: 5.8
};

const HOMEWORK_DEFAULT_IDS = new Set(['homework', 'homework_reading', 'wp_homework', 'reading']);

function defaultAliasGroup(id) {
  if (!id) return [];
  if (id === 'bedtime_brush' || id === 'brush_teeth_pm' || id === 'wp_night_teeth' || id === 'sugar_fortress_night_showdown' || id === 'toothbrush_adventure_battle' || id === 'teeth_pm') {
    return ['bedtime_brush', 'brush_teeth_pm', 'wp_night_teeth', 'sugar_fortress_night_showdown', 'toothbrush_adventure_battle', 'teeth_pm'];
  }
  if (id === 'morning_brush' || id === 'brush_teeth_am' || id === 'wp_morning_teeth' || id === 'brush_teeth' || id === 'teeth_am') {
    return ['morning_brush', 'brush_teeth_am', 'wp_morning_teeth', 'brush_teeth', 'teeth_am'];
  }
  if (id === 'make_bed' || id === 'wp_wake_up' || id === 'bed') {
    return ['make_bed', 'wp_wake_up', 'bed'];
  }
  if (id === 'drink_water' || id === 'wp_hydration' || id === 'water') {
    return ['drink_water', 'wp_hydration', 'water'];
  }
  if (id === 'clean_room' || id === 'clean_toys' || id === 'wp_tidy_room' || id === 'pajamas_tidy' || id === 'toys') {
    return ['clean_room', 'clean_toys', 'wp_tidy_room', 'pajamas_tidy', 'toys'];
  }
  if (id === 'homework' || id === 'homework_reading' || id === 'wp_homework' || id === 'reading') {
    return ['homework', 'homework_reading', 'wp_homework', 'reading'];
  }
  if (id === 'exercise' || id === 'wp_workout' || id === 'workout') {
    return ['exercise', 'wp_workout', 'workout'];
  }
  if (id === 'sleep_on_time' || id === 'night_bedtime' || id === 'wp_bedtime' || id === 'bedtime_story' || id === 'sleep') {
    return ['sleep_on_time', 'night_bedtime', 'wp_bedtime', 'bedtime_story', 'sleep'];
  }
  return [id];
}

function hashString(str) {
  let hash = 2166136261;
  const text = String(str || '');
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Determine whether a chore should be hidden by the age-tier filter.
 * `easy` difficulty (`Audio Guided (3-4)`) hides default homework chores
 * unless a parent explicitly adds a custom chore (`task_*`) or explicitly
 * assigns the chore to this child via `heroIds`.
 */
export function isHiddenByAgeTier(chore, hero, getTaskAliasGroup = defaultAliasGroup) {
  if (!chore || !hero) return false;
  const difficulty = hero.gameDifficulty || hero.difficulty || 'medium';
  if (difficulty !== 'easy') return false;

  const choreId = String(chore.id || '');
  if (choreId.startsWith('task_') || choreId.startsWith('cal_')) return false;

  const aliases = getTaskAliasGroup(choreId);
  const isHomeworkDefault = aliases.some((a) => HOMEWORK_DEFAULT_IDS.has(a));
  if (!isHomeworkDefault) return false;

  const explicitlyAssignedToHero = Array.isArray(chore.heroIds) && hero.id && chore.heroIds.includes(hero.id);
  return !explicitlyAssignedToHero;
}

/**
 * Map a chore's `timeWindow` and `zone` to one of the four daily phases/biomes.
 */
export function resolveChoreBiome(chore) {
  const id = String(chore?.id || '');
  const timeWindow = String(chore?.timeWindow || '').toLowerCase();
  const zone = String(chore?.zone || '').toLowerCase();
  const isCalendar = Boolean(chore?.fromCalendar || chore?.calendarShowOn || id.startsWith('cal_'));

  let phase = 'afternoon';
  if (isCalendar) {
    phase = 'evening';
  } else if (
    timeWindow.includes('bedtime') ||
    timeWindow.includes('sleep') ||
    timeWindow.includes('night') ||
    /7:30\s*pm|8:\d{2}\s*pm|9:\d{2}\s*pm/.test(timeWindow)
  ) {
    phase = 'bedtime';
  } else if (
    timeWindow.includes('evening') ||
    timeWindow.includes('tonight') ||
    timeWindow.includes('dinner') ||
    timeWindow.includes('after school') ||
    /[3-6]:\d{2}\s*pm/.test(timeWindow)
  ) {
    phase = 'evening';
  } else if (
    timeWindow.includes('morning') ||
    timeWindow.includes('wake') ||
    timeWindow.includes('breakfast') ||
    /\bam\b/.test(timeWindow)
  ) {
    phase = 'morning';
  } else if (
    timeWindow.includes('afternoon') ||
    timeWindow.includes('lunch') ||
    timeWindow.includes('midday') ||
    /(12|1|2):\d{2}\s*pm/.test(timeWindow)
  ) {
    phase = 'afternoon';
  } else if (zone.includes('habit')) {
    phase = 'afternoon';
  } else {
    phase = 'afternoon';
  }

  const biomeId = BIOME_BY_PHASE[phase] || 'sunken_lagoon';
  const biome = WORLD_BIOMES.find((b) => b.id === biomeId) || WORLD_BIOMES[1];
  return { phase, biome };
}

/**
 * Generate a deterministic grid of candidate coordinates inside a biome's bounds
 * (padded slightly from the cliff edges) and pick the best slot clear of shrines,
 * toy-box entities, landmarks, and already-placed waypoints.
 */
function pickBiomeCoordinates(biome, choreId, occupiedPoints) {
  const bounds = biome?.bounds || { xMin: 5, xMax: 40, zMin: -40, zMax: -5 };
  const pad = 4;
  const xMin = bounds.xMin + pad;
  const xMax = bounds.xMax - pad;
  const zMin = bounds.zMin + pad;
  const zMax = bounds.zMax - pad;
  const baseY = BIOME_ELEVATION[biome?.id] ?? 2.2;

  const candidates = [];
  const cols = 6;
  const rows = 6;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const tx = cols > 1 ? c / (cols - 1) : 0.5;
      const tz = rows > 1 ? r / (rows - 1) : 0.5;
      const x = Math.round((xMin + tx * (xMax - xMin)) * 10) / 10;
      const z = Math.round((zMin + tz * (zMax - zMin)) * 10) / 10;
      candidates.push({ x, y: baseY, z });
    }
  }

  const startIdx = hashString(choreId) % candidates.length;
  const minClearance = 6.2;

  let bestCandidate = candidates[startIdx];
  let bestMinDist = -1;

  for (let offset = 0; offset < candidates.length; offset++) {
    const cand = candidates[(startIdx + offset) % candidates.length];
    let minDist = Infinity;
    for (const pt of occupiedPoints) {
      if (!pt) continue;
      const dx = cand.x - pt.x;
      const dz = cand.z - pt.z;
      const d = Math.hypot(dx, dz);
      if (d < minDist) minDist = d;
    }
    if (minDist >= minClearance) {
      return cand;
    }
    if (minDist > bestMinDist) {
      bestMinDist = minDist;
      bestCandidate = cand;
    }
  }

  return bestCandidate;
}

function collectStaticObstacles(customLandmarks = []) {
  const pts = [];
  for (const s of SECRET_SHRINES) {
    if (s?.coordinates) pts.push(s.coordinates);
  }
  for (const e of TOY_BOX_ENTITIES) {
    if (e?.coordinates) pts.push(e.coordinates);
  }
  for (const p of BIOME_PLACEMENT_PRESETS) {
    if (p?.coordinates) pts.push(p.coordinates);
  }
  if (Array.isArray(customLandmarks)) {
    for (const lm of customLandmarks) {
      if (lm?.coordinates) pts.push(lm.coordinates);
    }
  }
  return pts;
}

function findMatchingStaticTemplate(chore, getTaskAliasGroup, usedTemplateIds) {
  const aliases = getTaskAliasGroup(chore.id);
  for (const tpl of PATH_OF_VALOR_WAYPOINTS) {
    if (usedTemplateIds.has(tpl.id)) continue;
    if (aliases.includes(tpl.id) || aliases.includes(tpl.choreKey)) {
      return tpl;
    }
  }
  return null;
}

const FOCUS_HABIT_MATCHERS = {
  brushing_teeth: {
    ids: new Set(['morning_brush', 'bedtime_brush', 'brush_teeth_am', 'brush_teeth_pm', 'wp_morning_teeth', 'wp_night_teeth', 'brush_teeth', 'teeth_am', 'teeth_pm', 'sugar_fortress_night_showdown', 'toothbrush_adventure_battle']),
    pattern: /brush|teeth|dental|floss/i
  },
  cleaning_toys: {
    ids: new Set(['clean_room', 'clean_toys', 'wp_tidy_room', 'pajamas_tidy', 'toys', 'make_bed', 'wp_wake_up']),
    pattern: /toy|clean|tidy|room/i
  },
  healthy_meals: {
    ids: new Set(['healthy_meals', 'eat_veggies', 'veggies']),
    pattern: /veggie|meal|eat|food|dinner|breakfast|lunch|fruit|healthy/i
  },
  drinking_water: {
    ids: new Set(['drink_water', 'wp_hydration', 'water']),
    pattern: /water|hydrat|drink/i
  },
  reading_homework: {
    ids: new Set(['homework', 'homework_reading', 'wp_homework', 'reading']),
    pattern: /read|homework|book|study|phonics/i
  },
  bedtime_rest: {
    ids: new Set(['sleep_on_time', 'night_bedtime', 'wp_bedtime', 'bedtime_story', 'sleep']),
    pattern: /bedtime|sleep|rest|wind[\s_-]?down/i
  }
};

function matchFocusHabitForChore(chore, tpl, focusHabits, getTaskAliasGroup) {
  if (!Array.isArray(focusHabits) || focusHabits.length === 0) return null;
  const aliases = new Set([
    ...getTaskAliasGroup(chore?.id),
    ...(tpl?.id ? [tpl.id] : []),
    ...(tpl?.choreKey ? [tpl.choreKey] : []),
    ...(chore?.id ? [String(chore.id)] : [])
  ]);
  const text = `${chore?.id || ''} ${chore?.title || ''} ${tpl?.id || ''} ${tpl?.title || ''}`;
  for (const slug of focusHabits) {
    const matcher = FOCUS_HABIT_MATCHERS[slug];
    if (matcher) {
      for (const alias of aliases) {
        if (matcher.ids.has(alias)) return slug;
      }
      if (matcher.pattern.test(text)) return slug;
    } else if (slug && text.toLowerCase().includes(slug.replace(/_/g, ' '))) {
      return slug;
    }
  }
  return null;
}

/**
 * Build the ordered list of dynamic waypoints for `hero` on `todayKey`.
 */
export function buildDynamicWaypoints({
  habitIslands = [],
  taskForest = [],
  hero = null,
  parentSettings = null,
  todayKey = dayKey(Date.now()),
  schoolCalendar = BUNDLED_SCHOOL_CALENDAR,
  getTaskAliasGroup = defaultAliasGroup,
  customLandmarks = []
} = {}) {
  const heroId = hero?.id || null;
  const { focusHabits } = resolveHeroPersonalization(hero, parentSettings);
  const choreOpts = { hero, schoolCalendar: schoolCalendar || BUNDLED_SCHOOL_CALENDAR };

  // Collect active chores from both zones, deduplicating by chore.id
  const combined = [...(Array.isArray(taskForest) ? taskForest : []), ...(Array.isArray(habitIslands) ? habitIslands : [])];
  const seenIds = new Set();
  const eligibleChores = [];

  for (const chore of combined) {
    if (!chore || !chore.id || seenIds.has(chore.id)) continue;
    seenIds.add(chore.id);
    if (!isChoreForHeroToday(chore, heroId, todayKey, choreOpts)) continue;
    if (isHiddenByAgeTier(chore, hero, getTaskAliasGroup)) continue;
    eligibleChores.push(chore);
  }

  const usedTemplateIds = new Set();
  const occupiedPoints = collectStaticObstacles(customLandmarks);
  const rawWaypoints = [];

  // First pass: match built-in templates so their fixed coordinates reserve space first
  const matchedEntries = [];
  const dynamicEntries = [];

  for (let idx = 0; idx < eligibleChores.length; idx++) {
    const chore = eligibleChores[idx];
    const tpl = findMatchingStaticTemplate(chore, getTaskAliasGroup, usedTemplateIds);
    if (tpl) {
      usedTemplateIds.add(tpl.id);
      if (tpl.coordinates) occupiedPoints.push(tpl.coordinates);
      matchedEntries.push({ chore, tpl, originalIdx: idx });
    } else {
      dynamicEntries.push({ chore, originalIdx: idx });
    }
  }

  for (const { chore, tpl, originalIdx } of matchedEntries) {
    const isCalendar = Boolean(chore.fromCalendar || chore.calendarShowOn || String(chore.id).startsWith('cal_'));
    const isCustom = Boolean(!isCalendar && String(chore.id).startsWith('task_'));
    const sourceType = isCalendar ? 'calendar' : isCustom ? 'custom' : 'builtin';
    const rewardCoins = tpl.id === 'wp_bedtime' ? 30 : tpl.rewardCoins;
    const rewardPoints = tpl.id === 'wp_bedtime' ? 15 : Math.round(rewardCoins / 2);
    const rewardXp = tpl.id === 'wp_bedtime' ? 20 : tpl.rewardXp;
    const rewardSparks = tpl.id === 'wp_bedtime' ? 15 : tpl.rewardSparks;

    const matchedFocusHabit = matchFocusHabitForChore(chore, tpl, focusHabits, getTaskAliasGroup);
    const isPriorityFocus = Boolean(matchedFocusHabit);

    rawWaypoints.push({
      id: tpl.id,
      staticTemplateId: tpl.id,
      choreId: chore.id,
      choreKey: tpl.choreKey || chore.id,
      title: tpl.title,
      shortTitle: tpl.shortTitle,
      biomeId: tpl.biomeId,
      category: tpl.category,
      icon: tpl.icon,
      color: tpl.color,
      rewardCoins,
      rewardPoints,
      rewardXp,
      rewardSparks,
      linkedBossId: tpl.linkedBossId || null,
      isBedtimeStory: tpl.id === 'wp_bedtime',
      coordinates: { ...tpl.coordinates },
      speechPrompt: tpl.speechPrompt,
      sourceType,
      isCustom,
      isCalendar,
      isPriorityFocus,
      focusHabitSlug: matchedFocusHabit,
      focusBadgeLabel: isPriorityFocus ? 'Priority Focus' : null,
      schoolDaysOnly: Boolean(chore.schoolDaysOnly),
      zone: chore.zone || 'Task Forest',
      _phaseRank: PHASE_ORDER[tpl.category] ?? 1,
      _focusRank: isPriorityFocus && tpl.id !== 'wp_bedtime' ? 0 : 1,
      _subRank: tpl.id === 'wp_bedtime' ? 999 : tpl.stepNumber,
      _origIdx: originalIdx
    });
  }

  for (const { chore, originalIdx } of dynamicEntries) {
    const id = String(chore.id);
    const isCalendar = Boolean(chore.fromCalendar || chore.calendarShowOn || id.startsWith('cal_'));
    const isCustom = Boolean(!isCalendar && id.startsWith('task_'));
    const sourceType = isCalendar ? 'calendar' : isCustom ? 'custom' : 'builtin';

    const { phase, biome } = resolveChoreBiome(chore);
    const coords = pickBiomeCoordinates(biome, id, occupiedPoints);
    occupiedPoints.push(coords);

    const coins = Number.isFinite(Number(chore.coins)) && Number(chore.coins) > 0 ? Number(chore.coins) : 15;
    const points = Number.isFinite(Number(chore.points)) && Number(chore.points) >= 0 ? Number(chore.points) : Math.round(coins / 2);
    const xp = Number.isFinite(Number(chore.xp)) && Number(chore.xp) > 0 ? Number(chore.xp) : 20;
    const sparks = Number.isFinite(Number(chore.sparks)) && Number(chore.sparks) > 0 ? Number(chore.sparks) : Math.max(5, Math.round(coins / 2));

    const matchedFocusHabit = matchFocusHabitForChore(chore, null, focusHabits, getTaskAliasGroup);
    const isPriorityFocus = Boolean(matchedFocusHabit);

    rawWaypoints.push({
      id,
      staticTemplateId: null,
      choreId: id,
      choreKey: id,
      title: String(chore.title || 'Hero Chore'),
      shortTitle: String(chore.title || 'Hero Chore').slice(0, 18),
      biomeId: biome.id,
      category: phase,
      icon: chore.icon || (isCalendar ? 'event' : 'task_alt'),
      color: biome.color,
      rewardCoins: coins,
      rewardPoints: points,
      rewardXp: xp,
      rewardSparks: sparks,
      linkedBossId: chore.isAR ? 'sugar_gremlin' : null,
      isBedtimeStory: false,
      coordinates: coords,
      speechPrompt: chore.desc || (isCalendar ? "Get ready tonight for tomorrow's adventure!" : 'Complete this hero stop to claim your tokens and sparks!'),
      sourceType,
      isCustom,
      isCalendar,
      isPriorityFocus,
      focusHabitSlug: matchedFocusHabit,
      focusBadgeLabel: isPriorityFocus ? 'Priority Focus' : null,
      schoolDaysOnly: Boolean(chore.schoolDaysOnly),
      zone: chore.zone || 'Task Forest',
      _phaseRank: PHASE_ORDER[phase] ?? 1,
      _focusRank: isPriorityFocus ? 0 : 1,
      _subRank: isCalendar ? 50 : 100 + originalIdx,
      _origIdx: originalIdx
    });
  }

  rawWaypoints.sort((a, b) => {
    if (a._phaseRank !== b._phaseRank) return a._phaseRank - b._phaseRank;
    if (a._focusRank !== b._focusRank) return a._focusRank - b._focusRank;
    if (a._subRank !== b._subRank) return a._subRank - b._subRank;
    return a._origIdx - b._origIdx;
  });

  return rawWaypoints.map((wp, index) => {
    const { _phaseRank, _focusRank, _subRank, _origIdx, ...clean } = wp;
    return {
      ...clean,
      stepNumber: index + 1
    };
  });
}

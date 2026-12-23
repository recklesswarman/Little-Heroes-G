/**
 * Daily Journey Coordinator Service
 *
 * Sequences Little Hero Adventures around four local-time phases aligned with
 * WORLD_BIOMES and PATH_OF_VALOR_WAYPOINTS:
 *   morning   (05:00-11:59) -> Whispering Meadows (Morning Trailhead)
 *   afternoon (12:00-16:59) -> Sunken Lagoon & Falls (Afternoon Questing)
 *   evening   (17:00-19:59) -> Molten Volcano & Forge (Evening Forge)
 *   bedtime   (20:00-04:59) -> Crystal Peak & Citadel (Bedtime Sanctuary)
 *
 * Offline-first: persists hero-scoped daily progress inside existing store state
 * (`state.dailyJourneyByHero`) without introducing a new backend database or
 * directly mutating hero currency balances.
 */

import { PETS_DATABASE } from '../data/petsData.js';
import { getCatalog } from '../state/storeCatalogs.js';
import { buildHeroContextPayload } from '../../shared/heroContextPayload.js';
import { resolveHeroPersonalization } from '../../shared/heroPersonalization.js';
import {
  buildFallbackMicroQuests,
  matchesFallbackAvoidTopic,
  resolveFallbackReadingLevel
} from '../../shared/fallbackMicroQuests.js';

const WORLD_BIOMES_FALLBACK = [
  { id: 'whispering_meadows', name: 'Whispering Meadows', subtitle: 'Morning Trailhead & Orchard', timePhase: 'morning' },
  { id: 'sunken_lagoon', name: 'Sunken Lagoon & Falls', subtitle: 'Afternoon Hydration Oasis', timePhase: 'afternoon' },
  { id: 'molten_volcano', name: 'Molten Volcano & Forge', subtitle: 'Evening Activity & Hearth', timePhase: 'evening' },
  { id: 'crystal_summit', name: 'Crystal Peak & Citadel', subtitle: 'Bedtime Twilight & Boss Summit', timePhase: 'bedtime' }
];

const PATH_OF_VALOR_WAYPOINTS_FALLBACK = [
  { id: 'wp_wake_up', stepNumber: 1, title: 'Hero Awakening & Bed Making', shortTitle: 'Make Bed', biomeId: 'whispering_meadows', category: 'morning', icon: 'bed', rewardCoins: 15, choreKey: 'make_bed', speechPrompt: 'Good morning Little Hero! Stretch tall, make your bed neat, and claim your first trail badge!' },
  { id: 'wp_morning_teeth', stepNumber: 2, title: 'Morning Toothbrushing Shield', shortTitle: 'Morning Brush', biomeId: 'whispering_meadows', category: 'morning', icon: 'dentistry', rewardCoins: 25, choreKey: 'brush_teeth_am', speechPrompt: 'Time to shine those hero teeth! Two minutes of brushing to defeat the Plaque Gremlin!' },
  { id: 'wp_hydration', stepNumber: 3, title: 'Dragon Sip Hydration', shortTitle: 'Drink Water', biomeId: 'sunken_lagoon', category: 'afternoon', icon: 'water_drop', rewardCoins: 15, choreKey: 'drink_water', speechPrompt: 'Splish splash! Power up your pet companion with a cool glass of freshwater!' },
  { id: 'wp_tidy_room', stepNumber: 4, title: 'Loot Stash Room Tidy', shortTitle: 'Tidy Toys', biomeId: 'sunken_lagoon', category: 'afternoon', icon: 'cleaning_services', rewardCoins: 20, choreKey: 'clean_room', speechPrompt: 'Sort your legendary toys and books into their hero chest! Tidy spaces make strong heroes!' },
  { id: 'wp_homework', stepNumber: 5, title: 'Scholar Forge Learning', shortTitle: 'Study & Read', biomeId: 'molten_volcano', category: 'evening', icon: 'auto_stories', rewardCoins: 25, choreKey: 'homework', speechPrompt: 'Read 15 minutes or complete your adventure puzzle! Knowledge is your sharpest blade!' },
  { id: 'wp_workout', stepNumber: 6, title: 'Titan Dino Workout', shortTitle: 'Get Moving', biomeId: 'molten_volcano', category: 'evening', icon: 'directions_run', rewardCoins: 20, choreKey: 'exercise', speechPrompt: 'Jump, stretch, and stomp like Rex! Burn off that energy before sundown!' },
  { id: 'wp_night_teeth', stepNumber: 7, title: 'Sugar Fortress Night Showdown', shortTitle: 'Night Brush', biomeId: 'crystal_summit', category: 'bedtime', icon: 'shield_moon', rewardCoins: 35, choreKey: 'brush_teeth_pm', speechPrompt: 'The Sugar Boss is retreating! Brush away the day to keep your smile gleaming all night long!' },
  { id: 'wp_bedtime', stepNumber: 8, title: 'Starlight Dream Slumber', shortTitle: 'Bedtime', biomeId: 'crystal_summit', category: 'bedtime', icon: 'bedtime', rewardCoins: 25, choreKey: 'sleep_on_time', speechPrompt: 'Pyjamas on, lights dimmed, and soft lullaby playing. Rest well, hero!' }
];

function getWorldBiomes() {
  return getCatalog('worldMap')?.WORLD_BIOMES || WORLD_BIOMES_FALLBACK;
}

function getPathOfValorWaypoints() {
  return getCatalog('worldMap')?.PATH_OF_VALOR_WAYPOINTS || PATH_OF_VALOR_WAYPOINTS_FALLBACK;
}

const LEARNING_GAME_SUBJECTS_FALLBACK = [
  { id: 'phonics_forest', subject: 'Phonics & Reading' },
  { id: 'number_galaxy', subject: 'Math & Numbers' },
  { id: 'shape_kingdom', subject: 'Geometry & Shapes' },
  { id: 'emotion_safari', subject: 'Social-Emotional & Feelings' },
  { id: 'science_lab', subject: 'Science & Nature' },
  { id: 'counting_castle', subject: 'Math & Numbers' },
  { id: 'shape_shifter', subject: 'Geometry & Shapes' },
  { id: 'rex_reading_rocket', subject: 'Reading Skills (Grade Level)' },
  { id: 'rex_math_mountain', subject: 'Math Skills (Grade Level)' },
  { id: 'rex_read_along', subject: 'Reading Out Loud (Grade Level)' },
  { id: 'rex_word_wall', subject: 'Sight Words & Phonics (Grade Level)' },
  { id: 'rex_number_dash', subject: 'Math Facts (Grade Level)' }
];

export const JOURNEY_PHASES = [
  {
    id: 'morning',
    index: 0,
    stepNumber: 1,
    label: 'Morning Trailhead',
    shortLabel: 'Morning',
    biomeId: 'whispering_meadows',
    hoursLabel: '5 AM – 12 PM',
    icon: 'wb_sunny'
  },
  {
    id: 'afternoon',
    index: 1,
    stepNumber: 2,
    label: 'Afternoon Questing',
    shortLabel: 'Afternoon',
    biomeId: 'sunken_lagoon',
    hoursLabel: '12 PM – 5 PM',
    icon: 'cloud'
  },
  {
    id: 'evening',
    index: 2,
    stepNumber: 3,
    label: 'Evening Forge',
    shortLabel: 'Evening',
    biomeId: 'molten_volcano',
    hoursLabel: '5 PM – 8 PM',
    icon: 'dark_mode'
  },
  {
    id: 'bedtime',
    index: 3,
    stepNumber: 4,
    label: 'Bedtime Stories',
    shortLabel: 'Bedtime',
    biomeId: 'crystal_summit',
    hoursLabel: '8 PM – 5 AM',
    icon: 'star'
  }
];

function getBiomeForPhase(phaseId) {
  const biomes = getWorldBiomes();
  return biomes.find((b) => b.timePhase === phaseId) || biomes[0];
}

function getLocalDayKey(when = new Date(), storeOrState = null) {
  if (storeOrState && typeof storeOrState.householdDayKey === 'function') {
    const key = storeOrState.householdDayKey(when);
    if (key) return key;
  }
  const d = when instanceof Date ? when : new Date(when);
  if (Number.isNaN(d.getTime())) {
    return new Date().toISOString().split('T')[0];
  }
  try {
    return new Intl.DateTimeFormat('en-CA').format(d);
  } catch {
    return d.toISOString().split('T')[0];
  }
}

function resolveState(storeOrState) {
  if (!storeOrState) return {};
  if (typeof storeOrState.getState === 'function') return storeOrState.getState() || {};
  if (storeOrState.state) return storeOrState.state;
  return storeOrState;
}

function resolveHero(storeOrState, heroId = null) {
  const state = resolveState(storeOrState);
  const heroes = Array.isArray(state.heroes) ? state.heroes : [];
  if (heroId) {
    const found = heroes.find((h) => h.id === heroId);
    if (found) return found;
  }
  return state.selectedHero || heroes[0] || { id: 'hero_1', name: 'Little Hero', age: 6, level: 1 };
}

function resolveActivePet(storeOrState, hero) {
  const state = resolveState(storeOrState);
  const isSelectedHero = !hero?.id || !state.selectedHero?.id || hero.id === state.selectedHero.id;
  if (isSelectedHero && storeOrState && typeof storeOrState.getActivePet === 'function') {
    const pet = storeOrState.getActivePet();
    if (pet) {
      const dbMatch = PETS_DATABASE.find(
        (p) => String(p.id) === String(pet.id) || p.key === pet.key
      );
      return { ...(dbMatch || {}), ...pet, archetype: pet.archetype || dbMatch?.archetype || 'dino' };
    }
  }
  const petId = String(hero?.activePetId || '1');
  return (
    PETS_DATABASE.find((p) => String(p.id) === petId || p.key === petId) ||
    PETS_DATABASE[0]
  );
}

/**
 * Computes the active daily phase from local time and aligns it with WORLD_BIOMES.
 * @param {Date|number|string} [now=new Date()]
 * @param {string|null} [phaseOverride=null]
 */
export function getActiveTimePhase(now = new Date(), phaseOverride = null) {
  let phaseMeta = null;
  if (phaseOverride) {
    phaseMeta = JOURNEY_PHASES.find((p) => p.id === phaseOverride) || null;
  }
  if (!phaseMeta) {
    const date = now instanceof Date ? now : new Date(now);
    const hour = Number.isNaN(date.getTime()) ? 9 : date.getHours();
    let phaseId = 'morning';
    if (hour >= 5 && hour < 12) phaseId = 'morning';
    else if (hour >= 12 && hour < 17) phaseId = 'afternoon';
    else if (hour >= 17 && hour < 20) phaseId = 'evening';
    else phaseId = 'bedtime';
    phaseMeta = JOURNEY_PHASES.find((p) => p.id === phaseId) || JOURNEY_PHASES[0];
  }
  const biome = getBiomeForPhase(phaseMeta.id);
  return {
    ...phaseMeta,
    totalSteps: JOURNEY_PHASES.length,
    biome
  };
}

/**
 * Normalizes a habit/task/quest string for completion comparison.
 */
function normalizeKey(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Maps an activity (AI Spark Quest, habit, chore, or learning mini-game) to
 * a matching PATH_OF_VALOR_WAYPOINTS entry.
 */
export function matchWaypointForActivity(activity = {}, activePhaseId = 'morning') {
  const id = String(activity.taskId || activity.id || '').toLowerCase();
  const choreKey = String(activity.choreKey || '').toLowerCase();
  const text = normalizeKey(
    [activity.title, activity.targetAction, activity.description, activity.category, activity.zone]
      .filter(Boolean)
      .join(' ')
  );

  const waypoints = getPathOfValorWaypoints();

  // Direct id or choreKey match first
  const direct = waypoints.find(
    (wp) =>
      wp.id === id ||
      wp.choreKey === id ||
      (choreKey && (wp.id === choreKey || wp.choreKey === choreKey))
  );
  if (direct) return direct;

  // Toothbrushing -> morning or night brush based on cue or active phase
  if (
    id.includes('brush') ||
    id.includes('teeth') ||
    text.includes('brush') ||
    text.includes('teeth') ||
    text.includes('tooth') ||
    text.includes('plaque')
  ) {
    const isNight =
      id.includes('pm') ||
      id.includes('night') ||
      id.includes('bedtime') ||
      text.includes('night') ||
      text.includes('bedtime') ||
      activePhaseId === 'bedtime' ||
      activePhaseId === 'evening';
    return waypoints.find(
      (wp) => wp.id === (isNight ? 'wp_night_teeth' : 'wp_morning_teeth')
    );
  }

  if (id.includes('bed') && !id.includes('bedtime') || text.includes('make bed') || text.includes('wake up')) {
    return waypoints.find((wp) => wp.id === 'wp_wake_up');
  }
  if (id.includes('water') || id.includes('hydrat') || text.includes('water') || text.includes('drink') || text.includes('hydrat')) {
    return waypoints.find((wp) => wp.id === 'wp_hydration');
  }
  if (id.includes('toy') || id.includes('tidy') || id.includes('clean') || text.includes('toy') || text.includes('tidy') || text.includes('clean room') || text.includes('blocks')) {
    return waypoints.find((wp) => wp.id === 'wp_tidy_room');
  }
  if (
    activity.zone === 'Adventure Learning Games' ||
    activity.kind === 'learning' ||
    id.includes('homework') ||
    id.includes('read') ||
    id.includes('letter') ||
    id.includes('math') ||
    id.includes('phonics') ||
    text.includes('read') ||
    text.includes('book') ||
    text.includes('homework') ||
    text.includes('learn') ||
    text.includes('math') ||
    text.includes('letter')
  ) {
    return waypoints.find((wp) => wp.id === 'wp_homework');
  }
  if (
    id.includes('workout') ||
    id.includes('exercise') ||
    text.includes('workout') ||
    text.includes('exercise') ||
    text.includes('stomp') ||
    text.includes('jump') ||
    text.includes('stretch') ||
    text.includes('dance') ||
    text.includes('move')
  ) {
    return waypoints.find((wp) => wp.id === 'wp_workout');
  }
  if (id.includes('sleep') || id.includes('bedtime') || text.includes('pajama') || text.includes('bedtime') || text.includes('sleep') || text.includes('slumber')) {
    return waypoints.find((wp) => wp.id === 'wp_bedtime');
  }

  return null;
}

/**
 * Returns (without mutating) the hero's journey record for a given day key.
 */
export function getHeroJourneyDayRecord(storeOrState, heroId = null, dayKeyStr = null) {
  const state = resolveState(storeOrState);
  const hero = resolveHero(storeOrState, heroId);
  const effectiveHeroId = hero?.id || 'hero_1';
  const todayStr = dayKeyStr || getLocalDayKey(new Date(), storeOrState);
  const record = state.dailyJourneyByHero?.[effectiveHeroId]?.[todayStr];
  return {
    completedWaypointIds: Array.isArray(record?.completedWaypointIds) ? record.completedWaypointIds : [],
    completedActivities: Array.isArray(record?.completedActivities) ? record.completedActivities : [],
    storyHighlights: Array.isArray(record?.storyHighlights) ? record.storyHighlights : []
  };
}

export function isJourneyWaypointCompletedToday(storeOrState, waypointId, heroId = null, dayKeyStr = null) {
  const rec = getHeroJourneyDayRecord(storeOrState, heroId, dayKeyStr);
  return rec.completedWaypointIds.includes(waypointId);
}

function isWaypointCompletedForHero(storeOrState, wp, heroId, todayStr, todayStatus = null) {
  if (!wp) return false;
  if (isJourneyWaypointCompletedToday(storeOrState, wp.id, heroId, todayStr)) {
    return true;
  }
  if (
    todayStatus &&
    typeof todayStatus.getCompletionsToday === 'function' &&
    (!todayStr || !todayStatus.todayStr || todayStatus.todayStr === todayStr) &&
    (!heroId || !todayStatus.heroId || todayStatus.heroId === heroId)
  ) {
    return (
      todayStatus.getCompletionsToday(wp.choreKey).length > 0 ||
      (wp.id && wp.id !== wp.choreKey && todayStatus.getCompletionsToday(wp.id).length > 0)
    );
  }
  if (storeOrState && typeof storeOrState.getTaskCompletionsToday === 'function') {
    if (storeOrState.getTaskCompletionsToday(wp.choreKey, heroId).length > 0) {
      return true;
    }
  }
  const state = resolveState(storeOrState);
  const logs = Array.isArray(state.taskCompletionLogs) ? state.taskCompletionLogs : [];
  return logs.some((l) => {
    if (!l || l.status === 'rejected') return false;
    if (heroId && l.heroId && l.heroId !== heroId) return false;
    const logDay = getLocalDayKey(l.completedAt || l.timestamp, storeOrState);
    if (logDay !== todayStr) return false;
    return l.taskId === wp.choreKey || l.taskId === wp.id;
  });
}

/**
 * Shared coordinator hook called whenever a child completes an AI Spark Quest,
 * Habit Island, Task Forest chore, learning mini-game, or World Map waypoint.
 *
 * Updates matching PATH_OF_VALOR_WAYPOINTS progress, boosts active pet expeditions
 * when requested, and records daily story highlights for Bedtime Sanctuary.
 * Never mutates hero balance fields or calls saveState (caller owns persistence).
 */
export function recordJourneyCompletion(storeInstance, event = {}) {
  if (!storeInstance || !storeInstance.state) return null;
  const state = storeInstance.state;
  const hero = resolveHero(storeInstance, event.heroId);
  const heroId = hero?.id || 'hero_1';
  const now = event.now ? new Date(event.now) : new Date();
  const todayStr = getLocalDayKey(now, storeInstance);
  const activePhase = getActiveTimePhase(now, event.phaseOverride || null);

  if (!state.dailyJourneyByHero || typeof state.dailyJourneyByHero !== 'object') {
    state.dailyJourneyByHero = {};
  }
  if (!state.dailyJourneyByHero[heroId] || typeof state.dailyJourneyByHero[heroId] !== 'object') {
    state.dailyJourneyByHero[heroId] = {};
  }
  if (!state.dailyJourneyByHero[heroId][todayStr]) {
    state.dailyJourneyByHero[heroId][todayStr] = {
      completedWaypointIds: [],
      completedActivities: [],
      storyHighlights: []
    };
  }
  const dayRec = state.dailyJourneyByHero[heroId][todayStr];

  // Keep only recent 7 days per hero to keep localStorage & Firestore lean
  const dayKeys = Object.keys(state.dailyJourneyByHero[heroId]).sort();
  if (dayKeys.length > 7) {
    dayKeys.slice(0, dayKeys.length - 7).forEach((oldKey) => {
      delete state.dailyJourneyByHero[heroId][oldKey];
    });
  }

  const matchedWaypoint = event.waypointId
    ? getPathOfValorWaypoints().find((w) => w.id === event.waypointId)
    : matchWaypointForActivity(event, activePhase.id);

  let waypointAdvanced = false;
  if (matchedWaypoint && !dayRec.completedWaypointIds.includes(matchedWaypoint.id)) {
    dayRec.completedWaypointIds.push(matchedWaypoint.id);
    waypointAdvanced = true;
  }

  // Keep legacy completedWaypointIds array synced for proactive triggers
  if (matchedWaypoint) {
    if (!Array.isArray(state.completedWaypointIds)) state.completedWaypointIds = [];
    if (!state.completedWaypointIds.includes(matchedWaypoint.id)) {
      state.completedWaypointIds.push(matchedWaypoint.id);
    }
  }

  const activityTitle = String(event.title || matchedWaypoint?.title || event.taskId || 'Hero Adventure').trim();
  const zone = event.zone || (event.kind === 'ai_quest' ? 'AI Spark Quests' : 'Daily Journey');
  const activityEntry = {
    id: event.taskId || event.id || `act_${Date.now()}`,
    kind: event.kind || 'activity',
    title: activityTitle,
    zone,
    phase: activePhase.id,
    waypointId: matchedWaypoint?.id || null,
    waypointTitle: matchedWaypoint?.title || null,
    completedAt: now.toISOString()
  };

  dayRec.completedActivities.unshift(activityEntry);
  if (dayRec.completedActivities.length > 40) {
    dayRec.completedActivities.pop();
  }

  if (activityTitle && !dayRec.storyHighlights.some((h) => h.title === activityTitle && h.zone === zone)) {
    dayRec.storyHighlights.unshift({
      title: activityTitle,
      zone,
      kind: event.kind || 'activity',
      waypointId: matchedWaypoint?.id || null,
      waypointTitle: matchedWaypoint?.title || null,
      completedAt: now.toISOString()
    });
    if (dayRec.storyHighlights.length > 15) {
      dayRec.storyHighlights.pop();
    }
  }

  // Boost active pet expeditions when the caller has not already invoked awardTaskCareSynergy
  let expeditionBoost = null;
  if (event.boostExpedition && typeof storeInstance.applyChoreTurboBoost === 'function') {
    expeditionBoost = storeInstance.applyChoreTurboBoost(15, activityTitle, true);
  }

  return {
    heroId,
    dayKey: todayStr,
    phase: activePhase.id,
    matchedWaypoint: matchedWaypoint || null,
    waypointAdvanced,
    expeditionBoost
  };
}

/**
 * Returns hero-scoped daily story highlights (completed habits, AI Spark Quests,
 * learning games, and completed map stops) for bedtimeStoryService.buildChildStoryContext.
 */
export function getDailyStoryHighlights(storeOrState, heroId = null, dayKeyStr = null, todayStatus = null) {
  const state = resolveState(storeOrState);
  const hero = resolveHero(storeOrState, heroId);
  const effectiveHeroId = hero?.id || 'hero_1';
  const todayStr = dayKeyStr || getLocalDayKey(new Date(), storeOrState);
  const dayRec = getHeroJourneyDayRecord(storeOrState, effectiveHeroId, todayStr);

  const effectiveTodayStatus = (
    todayStatus &&
    typeof todayStatus.getCompletionsToday === 'function' &&
    (!todayStr || !todayStatus.todayStr || todayStatus.todayStr === todayStr) &&
    (!effectiveHeroId || !todayStatus.heroId || todayStatus.heroId === effectiveHeroId)
  )
    ? todayStatus
    : (!dayKeyStr && typeof storeOrState?.getTodayTaskStatusSnapshot === 'function'
        ? storeOrState.getTodayTaskStatusSnapshot(effectiveHeroId)
        : null);

  const useSnapshot = Boolean(
    effectiveTodayStatus &&
    typeof effectiveTodayStatus.getCompletionsToday === 'function' &&
    (!todayStr || !effectiveTodayStatus.todayStr || effectiveTodayStatus.todayStr === todayStr) &&
    (!effectiveHeroId || !effectiveTodayStatus.heroId || effectiveTodayStatus.heroId === effectiveHeroId)
  );

  const logsToday = useSnapshot
    ? effectiveTodayStatus.getCompletionsToday().filter((log) => {
        if (!log || log.status === 'rejected') return false;
        if (log.category === 'companion_exploration' || String(log.taskId || '').startsWith('expedition_')) return false;
        return true;
      })
    : (state.taskCompletionLogs || []).filter((log) => {
        if (!log || log.status === 'rejected') return false;
        if (log.category === 'companion_exploration' || String(log.taskId || '').startsWith('expedition_')) return false;
        if (effectiveHeroId && log.heroId !== effectiveHeroId) return false;
        return getLocalDayKey(log.completedAt || log.timestamp, storeOrState) === todayStr;
      });

  const completedHabits = [];
  const aiSparkQuests = [];
  const learningActivities = [];

  logsToday.forEach((log) => {
    const title = log.taskTitle || log.taskId;
    if (!title) return;
    if (log.zone === 'AI Spark Quests') {
      if (!aiSparkQuests.includes(title)) aiSparkQuests.push(title);
    } else if (log.zone === 'Adventure Learning Games') {
      if (!learningActivities.includes(title)) learningActivities.push(title);
    } else if (!completedHabits.includes(title)) {
      completedHabits.push(title);
    }
  });

  dayRec.storyHighlights.forEach((h) => {
    if (!h?.title) return;
    if (h.zone === 'AI Spark Quests' || h.kind === 'ai_quest') {
      if (!aiSparkQuests.includes(h.title)) aiSparkQuests.push(h.title);
    } else if (h.zone === 'Adventure Learning Games' || h.kind === 'learning') {
      if (!learningActivities.includes(h.title)) learningActivities.push(h.title);
    } else if (!completedHabits.includes(h.title)) {
      completedHabits.push(h.title);
    }
  });

  const completedMapStops = getPathOfValorWaypoints()
    .filter((wp) => isWaypointCompletedForHero(storeOrState, wp, effectiveHeroId, todayStr, useSnapshot ? effectiveTodayStatus : null))
    .map((wp) => wp.title);

  const allHighlights = Array.from(
    new Set([...aiSparkQuests, ...completedHabits, ...learningActivities, ...completedMapStops])
  );

  return {
    completedHabits,
    aiSparkQuests,
    learningActivities,
    completedMapStops,
    allHighlights
  };
}

/**
 * Builds the canonical payload for cloudFunctionsService.generateDailyMicroQuests:
 * - Resolves hero personalization via resolveHeroPersonalization and buildHeroContextPayload
 * - Filters taskCompletionLogs, dynamic waypoints, and game mastery strictly by requested heroId
 * - Sends dedicated interests, readingLevel, gameDifficulty, focusHabits, tone, and avoidTopics
 */
export function buildAiMicroQuestPayload(storeOrState, options = {}) {
  const state = resolveState(storeOrState);
  const hero = resolveHero(storeOrState, options.heroId);
  const heroId = hero?.id || 'hero_1';
  const now = options.now ? new Date(options.now) : new Date();
  const todayStr = getLocalDayKey(now, storeOrState);
  const activePhase = getActiveTimePhase(now, options.phaseOverride || null);

  const parentSettings = state.parentSettings || null;
  const companionRules = typeof storeOrState?.getCompanionRules === 'function'
    ? storeOrState.getCompanionRules(heroId)
    : (state.companionRules || parentSettings?.companionRules || null);
  const rawAvoidTopics = [
    ...(typeof storeOrState?.getUnifiedBlockedTopics === 'function'
      ? storeOrState.getUnifiedBlockedTopics()
      : []),
    ...(Array.isArray(parentSettings?.storyControls?.avoidTopics)
      ? parentSettings.storyControls.avoidTopics
      : []),
    ...(Array.isArray(parentSettings?.storyAvoidTopics)
      ? parentSettings.storyAvoidTopics
      : []),
    ...(Array.isArray(parentSettings?.restrictedTopics)
      ? parentSettings.restrictedTopics
      : []),
    ...(Array.isArray(companionRules?.restrictedTopics)
      ? companionRules.restrictedTopics
      : [])
  ];

  const personalization = resolveHeroPersonalization(hero, parentSettings);
  const heroContext = buildHeroContextPayload({
    hero,
    parentSettings,
    companionRules,
    avoidTopics: rawAvoidTopics,
    now
  });

  const heroName = heroContext.childName;
  const readingLevel = personalization.readingLevel;
  const gameDifficulty = personalization.gameDifficulty;
  const isToddler = readingLevel === 'pre_reader' || gameDifficulty === 'easy';
  const ageTier = isToddler ? 'toddler' : 'kid';
  const childAge = readingLevel === 'pre_reader' ? 3 : (readingLevel === 'independent' ? 7 : 6);

  const activePet = resolveActivePet(storeOrState, hero);

  // Hero-filtered completion logs (today first, then recent for this hero only)
  const heroLogs = (state.taskCompletionLogs || []).filter(
    (l) => l && l.heroId === heroId && l.status !== 'rejected'
  );
  const todayLogs = heroLogs.filter(
    (l) => getLocalDayKey(l.completedAt || l.timestamp, storeOrState) === todayStr
  );
  const completedHabitsToday = Array.from(
    new Set(todayLogs.map((l) => l.taskTitle || l.taskId).filter(Boolean))
  );
  const completedTaskIdsToday = Array.from(
    new Set(todayLogs.map((l) => l.taskId).filter(Boolean))
  );

  // Focus areas: hero-scoped dynamic waypoints (falling back to static waypoints) + focusHabits.
  // Child interests stay in their own dedicated field so waypoints never truncate interests.
  const dynamicWaypoints = typeof storeOrState?.getDynamicWaypoints === 'function'
    ? storeOrState.getDynamicWaypoints(hero, { now, todayKey: todayStr })
    : [];
  const allWaypoints = Array.isArray(dynamicWaypoints) && dynamicWaypoints.length > 0
    ? dynamicWaypoints
    : getPathOfValorWaypoints();
  const normalizeWaypoint = (wp) => ({
    ...wp,
    choreKey: wp?.choreKey || wp?.choreId || wp?.id
  });
  const normalizedWaypoints = allWaypoints.map(normalizeWaypoint);
  const phaseWaypoints = normalizedWaypoints.filter((wp) => wp.category === activePhase.id);
  const uncompletedPhaseWaypoints = phaseWaypoints.filter(
    (wp) => !isWaypointCompletedForHero(storeOrState, wp, heroId, todayStr)
  );
  const uncompletedAnyWaypoints = normalizedWaypoints.filter(
    (wp) => !isWaypointCompletedForHero(storeOrState, wp, heroId, todayStr)
  );
  const focusWaypoints = uncompletedPhaseWaypoints.length > 0 ? uncompletedPhaseWaypoints : uncompletedAnyWaypoints;
  const focusAreas = Array.from(
    new Set([
      ...focusWaypoints.map((wp) => wp.choreKey).filter(Boolean),
      ...heroContext.focusHabits
    ])
  ).slice(0, 6);

  // Learning gaps: per-hero game mastery via store.getGameMastery(game.id, heroId)
  // (never reading top-level state.gameMasteryMap directly to prevent sibling leakage).
  const adventureGames = getCatalog('learningGames')?.ADVENTURE_GAMES || LEARNING_GAME_SUBJECTS_FALLBACK;
  const getHeroGameStars = (gameId) => {
    if (typeof storeOrState?.getGameMastery === 'function') {
      return storeOrState.getGameMastery(gameId, heroId)?.stars || 0;
    }
    const perHero = state.gameProgress?.[heroId]?.games?.[gameId];
    if (perHero) return perHero.stars || 0;
    return hero?.gameMasteryMap?.[gameId]?.stars || 0;
  };
  const learningGaps = Array.from(
    new Set(
      adventureGames
        .filter((g) => getHeroGameStars(g.id) < 2)
        .map((g) => g.subject)
        .filter(Boolean)
    )
  ).slice(0, 4);

  return {
    heroId,
    heroName,
    childName: heroName,
    childAge,
    ageTier,
    readingLevel,
    gameDifficulty,
    interests: heroContext.interests,
    focusHabits: heroContext.focusHabits,
    tone: heroContext.tone,
    avoidTopics: heroContext.avoidTopics,
    petId: activePet?.key || String(activePet?.id || 'rex'),
    petName: activePet?.shortName || activePet?.name || 'Rex',
    petArchetype: activePet?.archetype || 'dino',
    completedHabits: completedHabitsToday,
    completedTaskIds: completedTaskIdsToday,
    focusAreas: focusAreas.length > 0 ? focusAreas : ['drink_water', 'clean_room', 'homework'],
    learningGaps: learningGaps.length > 0 ? learningGaps : ['Phonics', 'Math'],
    timePhase: activePhase.id
  };
}

const ARCHETYPE_FLAVOR = {
  dino: { prefix: 'Dino', verb: 'stomp', cheer: '*Happy dino stomp!*' },
  mystic: { prefix: 'Dragon', verb: 'soar', cheer: '*Sparkling wing flap!*' },
  beast: { prefix: 'Wild', verb: 'pounce', cheer: '*Proud hero roar!*' },
  aquatic: { prefix: 'Splash', verb: 'glide', cheer: '*Big happy splash!*' },
  mech: { prefix: 'Turbo', verb: 'boost', cheer: '*Beep-boop high five!*' }
};

const NEUTRAL_FLAVOR = { prefix: 'Hero', verb: 'stretch', cheer: '*Happy hero cheer!*' };

const OFFLINE_QUEST_TEMPLATES = [
  {
    key: 'make_bed',
    phases: ['morning'],
    habitSlugs: ['cleaning_toys'],
    learningTags: [],
    interestTags: ['building', 'forts', 'space', 'cozy'],
    matchTokens: ['make bed', 'make_bed', 'bed', 'wake up', 'wp_wake_up'],
    toddlerTitle: (f, pet) => `${f.prefix} Blanket Pull with ${pet}`,
    kidTitle: (f) => `${f.prefix} Basecamp Bed Reset`,
    independentTitle: (f) => `${f.prefix} Morning Quarters Reset`,
    toddlerDesc: (pet) => `Pull your blanket up nice and flat so ${pet} has a cozy launchpad!`,
    kidDesc: (pet) => `Straighten your pillow and blanket to launch ${pet}'s morning trail!`,
    independentDesc: (pet) => `Smooth your blanket, align your pillows, and prep basecamp with ${pet} for today's mission!`,
    targetAction: 'Make bed',
    category: 'morning',
    timeWindow: 'Morning',
    coinReward: 20,
    pointReward: 10,
    xpReward: 30,
    icon: 'bed'
  },
  {
    key: 'brush_teeth_am',
    phases: ['morning'],
    habitSlugs: ['brushing_teeth'],
    learningTags: ['health'],
    interestTags: ['superheroes', 'dinosaurs', 'music', 'sparkle'],
    matchTokens: ['brush', 'teeth', 'morning_brush', 'brush_teeth_am', 'brushing_teeth', 'wp_morning_teeth', 'plaque'],
    toddlerTitle: (f, pet) => `${f.prefix} Sparkle Smile with ${pet}`,
    kidTitle: (f, pet) => `Morning Shield Brush with ${pet}`,
    independentTitle: (_f, pet) => `Morning Dental Defense with ${pet}`,
    toddlerDesc: (pet) => `Brush your teeth in tiny circles so ${pet} can cheer at your shiny smile!`,
    kidDesc: (pet) => `Brush for 2 full minutes to charge ${pet}'s morning adventure shield!`,
    independentDesc: (pet) => `Complete a thorough 2-minute brush reaching every corner to power up ${pet}'s morning shield!`,
    targetAction: 'Brush morning teeth',
    category: 'morning',
    timeWindow: 'Morning',
    coinReward: 25,
    pointReward: 15,
    xpReward: 35,
    icon: 'dentistry'
  },
  {
    key: 'drink_water',
    phases: ['morning', 'afternoon', 'evening'],
    habitSlugs: ['drinking_water'],
    learningTags: ['science', 'health'],
    interestTags: ['ocean', 'swimming', 'sports', 'dinosaurs'],
    matchTokens: ['water', 'drink', 'hydrat', 'drink_water', 'drinking_water', 'wp_hydration'],
    toddlerTitle: (f, pet) => `${f.prefix} Water Splash with ${pet}`,
    kidTitle: (f, pet) => `${f.prefix} Hydration Boost with ${pet}`,
    independentTitle: (_f, pet) => `Hydration Mission Checkpoint with ${pet}`,
    toddlerDesc: (pet) => `Drink a fresh cup of cool water to boost ${pet}'s expedition!`,
    kidDesc: (pet) => `Finish a full glass of water to power up ${pet} for the next map stop!`,
    independentDesc: (pet) => `Refuel with a full glass of cool water to keep ${pet}'s expedition energy at peak level!`,
    targetAction: 'Drink water',
    category: 'active',
    timeWindow: 'Anytime',
    coinReward: 25,
    pointReward: 10,
    xpReward: 35,
    icon: 'local_drink'
  },
  {
    key: 'clean_room',
    phases: ['afternoon', 'evening', 'morning'],
    habitSlugs: ['cleaning_toys'],
    learningTags: ['shapes', 'geometry', 'sorting'],
    interestTags: ['lego', 'blocks', 'robots', 'cars', 'building'],
    matchTokens: ['toy', 'tidy', 'clean', 'clean_room', 'clean_toys', 'cleaning_toys', 'wp_tidy_room'],
    toddlerTitle: (f) => `5-Toy ${f.prefix} Rescue`,
    kidTitle: (_f, pet) => `Loot Stash Tidy Sprint with ${pet}`,
    independentTitle: (_f, pet) => `Basecamp Gear Organization with ${pet}`,
    toddlerDesc: (pet) => `Put 5 toys back into their bin before ${pet} finishes counting to ten!`,
    kidDesc: (pet) => `Clear and organize your play area so ${pet} has room to explore!`,
    independentDesc: (pet) => `Sort and return gear, books, and supplies to their home spots so ${pet}'s basecamp is mission-ready!`,
    targetAction: 'Tidy toys',
    category: 'afternoon',
    timeWindow: 'Afternoon',
    coinReward: 30,
    pointReward: 15,
    xpReward: 40,
    icon: 'toys'
  },
  {
    key: 'healthy_snack',
    phases: ['afternoon', 'morning', 'evening'],
    habitSlugs: ['healthy_meals'],
    learningTags: ['science', 'nature'],
    interestTags: ['cooking', 'baking', 'garden', 'animals', 'plants'],
    matchTokens: ['veggie', 'meal', 'eat', 'food', 'snack', 'fruit', 'healthy_meals', 'healthy_snack'],
    toddlerTitle: (f, pet) => `${f.prefix} Rainbow Crunch with ${pet}`,
    kidTitle: (_f, pet) => `Hero Fuel Snack Quest with ${pet}`,
    independentTitle: (_f, pet) => `Explorer Nutrition Boost with ${pet}`,
    toddlerDesc: (pet) => `Take crunchy bites of a colorful fruit or veggie snack with ${pet}!`,
    kidDesc: (pet) => `Enjoy a colorful fruit or veggie snack to recharge ${pet} for adventure!`,
    independentDesc: (pet) => `Choose a balanced, colorful snack to power your focus alongside ${pet}!`,
    targetAction: 'Eat healthy snack',
    category: 'active',
    timeWindow: 'Anytime',
    coinReward: 25,
    pointReward: 15,
    xpReward: 35,
    icon: 'nutrition'
  },
  {
    key: 'homework',
    phases: ['afternoon', 'evening'],
    habitSlugs: ['reading_homework'],
    learningTags: ['phonics', 'reading', 'sight words', 'letters'],
    interestTags: ['books', 'stories', 'space', 'animals', 'magic', 'dinosaurs'],
    matchTokens: ['read', 'book', 'homework', 'learn', 'letter', 'phonics', 'reading_homework', 'wp_homework'],
    toddlerTitle: (_f, pet) => `Picture Book Safari with ${pet}`,
    kidTitle: () => `Scholar Forge Reading Quest`,
    independentTitle: (_f, pet) => `Chapter Quest Investigation with ${pet}`,
    toddlerDesc: (pet) => `Open a favorite picture book and point out 3 cool things to ${pet}!`,
    kidDesc: (pet) => `Read for 10 minutes or complete a learning lab challenge with ${pet}!`,
    independentDesc: (pet) => `Read a chapter on your own and share your favorite discovery or clue with ${pet}!`,
    targetAction: 'Read or practice learning',
    category: 'learning',
    timeWindow: 'Afternoon',
    coinReward: 30,
    pointReward: 20,
    xpReward: 45,
    icon: 'menu_book'
  },
  {
    key: 'math_practice',
    phases: ['afternoon', 'morning', 'evening'],
    habitSlugs: ['reading_homework'],
    learningTags: ['math', 'numbers', 'counting', 'geometry', 'shapes'],
    interestTags: ['space', 'robots', 'puzzles', 'coding', 'sports'],
    matchTokens: ['math', 'number', 'count', 'puzzle', 'shape', 'geometry'],
    toddlerTitle: (_f, pet) => `Count-to-5 Hunt with ${pet}`,
    kidTitle: (_f, pet) => `Number Explorer Challenge with ${pet}`,
    independentTitle: (_f, pet) => `Math Trailblazer Sprint with ${pet}`,
    toddlerDesc: (pet) => `Find and count 5 matching things around the room out loud with ${pet}!`,
    kidDesc: (pet) => `Solve 3 quick number or shape puzzles to level up ${pet}'s map skills!`,
    independentDesc: (pet) => `Tackle 5 mental math or pattern puzzles and check your own answers with ${pet}!`,
    targetAction: 'Practice math',
    category: 'learning',
    timeWindow: 'Afternoon',
    coinReward: 30,
    pointReward: 20,
    xpReward: 45,
    icon: 'calculate'
  },
  {
    key: 'exercise',
    phases: ['afternoon', 'evening', 'morning'],
    habitSlugs: [],
    learningTags: ['movement', 'active'],
    interestTags: ['sports', 'dance', 'music', 'dinosaurs', 'superheroes'],
    matchTokens: ['exercise', 'workout', 'stomp', 'jump', 'stretch', 'move', 'wp_workout'],
    toddlerTitle: (f) => `${f.prefix} Wiggle & Stomp`,
    kidTitle: (_f, pet) => `Hero Movement Circuit with ${pet}`,
    independentTitle: (_f, pet) => `Agility Warm-Up Circuit with ${pet}`,
    toddlerDesc: (pet, f) => `Do 5 big ${f.verb}s and stretch your arms to the sky with ${pet}!`,
    kidDesc: (pet) => `Complete 10 jumping jacks and a superhero stretch to energize ${pet}!`,
    independentDesc: (pet) => `Complete 12 jumping jacks, 5 balance holds, and a full-body stretch circuit with ${pet}!`,
    targetAction: 'Get moving',
    category: 'active',
    timeWindow: 'Evening',
    coinReward: 25,
    pointReward: 15,
    xpReward: 40,
    icon: 'directions_run'
  },
  {
    key: 'kindness',
    phases: ['morning', 'afternoon', 'evening'],
    habitSlugs: [],
    learningTags: ['social', 'feelings', 'emotion'],
    interestTags: ['art', 'drawing', 'music', 'family', 'pets'],
    matchTokens: ['kind', 'share', 'help', 'thank', 'hug', 'gentle'],
    toddlerTitle: () => `Hero High-Five & Kind Words`,
    kidTitle: () => `Kindness Beacon Helper`,
    independentTitle: () => `Kindness Leadership Mission`,
    toddlerDesc: (pet) => `Give someone a big smile or say thank you to make ${pet} beam!`,
    kidDesc: (pet) => `Do one helpful act for a family member to light up ${pet}'s beacon!`,
    independentDesc: (pet) => `Notice one way to help someone at home without being asked to light up ${pet}'s beacon!`,
    targetAction: 'Practice kindness',
    category: 'active',
    timeWindow: 'Anytime',
    coinReward: 25,
    pointReward: 15,
    xpReward: 35,
    icon: 'volunteer_activism'
  },
  {
    key: 'brush_teeth_pm',
    phases: ['evening', 'bedtime'],
    habitSlugs: ['brushing_teeth'],
    learningTags: ['health'],
    interestTags: ['stars', 'space', 'superheroes'],
    matchTokens: ['brush_teeth_pm', 'bedtime_brush', 'night brush', 'brushing_teeth', 'wp_night_teeth'],
    toddlerTitle: () => `Starlight Sparkle Brush`,
    kidTitle: () => `Sugar Fortress Night Shield`,
    independentTitle: () => `Evening Dental Defense`,
    toddlerDesc: (pet) => `Brush away today's sugar bugs so ${pet} can guard your dreams!`,
    kidDesc: () => `Complete your evening brush to unlock the Crystal Peak summit!`,
    independentDesc: () => `Finish a full 2-minute evening brush to lock in your Crystal Peak dental shield!`,
    targetAction: 'Night brush',
    category: 'bedtime',
    timeWindow: 'Bedtime',
    coinReward: 35,
    pointReward: 20,
    xpReward: 45,
    icon: 'shield_moon'
  },
  {
    key: 'sleep_on_time',
    phases: ['bedtime', 'evening'],
    habitSlugs: ['bedtime_rest'],
    learningTags: ['social', 'feelings'],
    interestTags: ['stars', 'space', 'moon', 'music', 'cozy'],
    matchTokens: ['sleep', 'bedtime', 'pajama', 'bedtime_rest', 'sleep_on_time', 'wp_bedtime'],
    toddlerTitle: (_f, pet) => `Cozy Pajama Snuggle with ${pet}`,
    kidTitle: () => `Starlight Wind-Down Ready`,
    independentTitle: () => `Twilight Recharge Routine`,
    toddlerDesc: (pet) => `Put on cozy pajamas and pick tonight's bedtime story with ${pet}!`,
    kidDesc: () => `Get into pajamas, dim the lights, and open tonight's bedtime adventure!`,
    independentDesc: () => `Complete your evening checklist, step away from screens early, and recharge for tomorrow!`,
    targetAction: 'Bedtime wind-down',
    category: 'bedtime',
    timeWindow: 'Bedtime',
    coinReward: 25,
    pointReward: 15,
    xpReward: 35,
    icon: 'bedtime'
  }
];

/**
 * Completion-aware offline micro-quest generator.
 * Excludes habits already completed today and parent avoidTopics, personalizes by
 * readingLevel, focusHabits, learningGaps, interests, pet archetype, and current time phase,
 * and explicitly marks `source: 'offline'`.
 */
export function generateOfflineMicroQuests(params = {}) {
  const readingLevel = resolveFallbackReadingLevel(params);
  const avoidTopics = Array.isArray(params.avoidTopics)
    ? params.avoidTopics.map((t) => (typeof t === 'string' ? t.trim() : '')).filter(Boolean)
    : [];
  const petArchetype = ARCHETYPE_FLAVOR[params.petArchetype] ? params.petArchetype : 'dino';
  const rawFlavor = ARCHETYPE_FLAVOR[petArchetype];
  const flavor =
    matchesFallbackAvoidTopic(`${rawFlavor.prefix} ${rawFlavor.verb} ${rawFlavor.cheer}`, avoidTopics)
      ? NEUTRAL_FLAVOR
      : rawFlavor;
  const rawPetName = params.petName || (params.petId && params.petId !== '1' ? String(params.petId).charAt(0).toUpperCase() + String(params.petId).slice(1) : 'Rex');
  const petName = matchesFallbackAvoidTopic(rawPetName, avoidTopics) ? 'your buddy' : rawPetName;
  const heroName = params.heroName || params.childName || 'Little Hero';
  const timePhase = params.timePhase || getActiveTimePhase().id;
  const focusAreas = Array.isArray(params.focusAreas) ? params.focusAreas.map((f) => normalizeKey(f)).filter(Boolean) : [];
  const focusHabits = Array.isArray(params.focusHabits) ? params.focusHabits.map((h) => String(h || '').trim().toLowerCase()).filter(Boolean) : [];
  const learningGaps = Array.isArray(params.learningGaps) ? params.learningGaps.map((g) => normalizeKey(g)).filter(Boolean) : [];
  const interests = Array.isArray(params.interests)
    ? params.interests
        .map((i) => (typeof i === 'string' ? i.trim() : ''))
        .filter((i) => i && !matchesFallbackAvoidTopic(i, avoidTopics))
    : [];
  const interestsNorm = interests.map((i) => normalizeKey(i)).filter(Boolean);

  const completedNorm = [
    ...(Array.isArray(params.completedHabits) ? params.completedHabits : []),
    ...(Array.isArray(params.completedTaskIds) ? params.completedTaskIds : [])
  ].map(normalizeKey).filter(Boolean);

  const isCompletedToday = (tpl) =>
    completedNorm.some((done) =>
      tpl.matchTokens.some((tok) => done.includes(normalizeKey(tok)) || normalizeKey(tok).includes(done))
    );

  // Filter out habits already completed today
  let candidates = OFFLINE_QUEST_TEMPLATES.filter((tpl) => !isCompletedToday(tpl));
  if (candidates.length < 3) {
    // Fallback only if almost every single template was completed today
    const extras = OFFLINE_QUEST_TEMPLATES.filter((tpl) => !candidates.includes(tpl));
    candidates = [...candidates, ...extras];
  }

  // Score by time phase, focusHabits, learningGaps, focusAreas, and interests
  const scored = candidates.map((tpl, idx) => {
    let score = 0;
    if (tpl.phases[0] === timePhase) score += 20;
    else if (tpl.phases.includes(timePhase)) score += 10;
    if (focusHabits.some((slug) => (tpl.habitSlugs || []).includes(slug))) {
      score += 14;
    }
    if (
      learningGaps.some((gap) =>
        (tpl.learningTags || []).some((tag) => gap.includes(tag) || tag.includes(gap))
      )
    ) {
      score += 12;
    }
    if (focusAreas.some((fa) => tpl.matchTokens.some((tok) => fa.includes(normalizeKey(tok)) || normalizeKey(tok).includes(fa)))) {
      score += 8;
    }
    if (
      interestsNorm.some((interest) =>
        (tpl.interestTags || []).some((tag) => interest.includes(tag) || tag.includes(interest))
      )
    ) {
      score += 6;
    }
    return { tpl, score, idx };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);

  const stamp = Date.now();
  const quests = [];
  for (const { tpl } of scored) {
    if (quests.length >= 3) break;
    const title =
      readingLevel === 'pre_reader'
        ? tpl.toddlerTitle(flavor, petName)
        : readingLevel === 'independent'
          ? tpl.independentTitle(flavor, petName)
          : tpl.kidTitle(flavor, petName);
    let description =
      readingLevel === 'pre_reader'
        ? tpl.toddlerDesc(petName, flavor)
        : readingLevel === 'independent'
          ? tpl.independentDesc(petName, flavor)
          : tpl.kidDesc(petName, flavor);
    if (quests.length === 0 && interests.length > 0) {
      const fav = interests[0];
      description =
        readingLevel === 'pre_reader'
          ? `${description} Pretend it is a ${fav} game!`
          : `${description} Add a fun ${fav} twist!`;
    }
    const petCheer = `${flavor.cheer} Way to go, ${heroName}!`;
    const combined = `${tpl.key} ${title} ${description} ${tpl.targetAction} ${petCheer} ${tpl.category}`;
    if (matchesFallbackAvoidTopic(combined, avoidTopics)) {
      continue;
    }
    quests.push({
      id: `offline_quest_${tpl.key}_${stamp}_${quests.length}`,
      choreKey: tpl.key,
      title,
      description,
      category: tpl.category,
      timeWindow: tpl.timeWindow,
      targetAction: tpl.targetAction,
      coinReward: tpl.coinReward,
      pointReward: tpl.pointReward,
      xpReward: tpl.xpReward,
      petCheer,
      icon: tpl.icon,
      source: 'offline'
    });
  }

  if (quests.length < 3) {
    const safeFallbacks = buildFallbackMicroQuests({
      ...params,
      readingLevel,
      avoidTopics,
      interests,
      focusHabits,
      learningGaps
    }).quests;
    for (const fb of safeFallbacks) {
      if (quests.length >= 3) break;
      if (quests.some((q) => q.targetAction === fb.targetAction)) continue;
      quests.push({ ...fb, source: 'offline' });
    }
  }

  return {
    success: true,
    source: 'offline',
    quests,
    generatedAt: new Date().toISOString()
  };
}

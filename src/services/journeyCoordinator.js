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
import { escapeHtml } from '../utils/escapeHtml.js';
import { COINS, formatWeekLabel } from '../utils/userCopy.js';
import { renderIcon } from '../utils/icon.js';
import { buildLabelInName } from '../utils/ariaControls.js';
import { getCurrentWeeklyChallenge } from '../data/weeklyChallengesData.js';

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
    label: 'Bedtime Sanctuary',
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
  if (storeOrState && typeof storeOrState.getActivePet === 'function') {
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
 * Builds the repaired payload for cloudFunctionsService.generateDailyMicroQuests:
 * - Filters taskCompletionLogs strictly by active hero.id
 * - Sends heroName + childName (never raw heroId)
 * - Sends real hero.age, petArchetype, focusAreas, learningGaps, and timePhase
 */
export function buildAiMicroQuestPayload(storeOrState, options = {}) {
  const state = resolveState(storeOrState);
  const hero = resolveHero(storeOrState, options.heroId);
  const heroId = hero?.id || 'hero_1';
  const heroName = (hero?.name && String(hero.name).trim()) || 'Little Hero';
  const isEasy = typeof storeOrState?.isEasyMode === 'function' ? storeOrState.isEasyMode() : Number(hero?.age) <= 4;

  const parsedAge = Number(hero?.age);
  const childAge = Number.isFinite(parsedAge) && parsedAge > 0 ? parsedAge : (isEasy ? 3 : 6);
  const ageTier = childAge <= 4 || isEasy ? 'toddler' : 'kid';

  const activePet = resolveActivePet(storeOrState, hero);
  const now = options.now ? new Date(options.now) : new Date();
  const todayStr = getLocalDayKey(now, storeOrState);
  const activePhase = getActiveTimePhase(now, options.phaseOverride || null);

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

  // Focus areas: uncompleted waypoints in the active phase (or across the day) + hero interests
  const allWaypoints = getPathOfValorWaypoints();
  const phaseWaypoints = allWaypoints.filter((wp) => wp.category === activePhase.id);
  const uncompletedPhaseWaypoints = phaseWaypoints.filter(
    (wp) => !isWaypointCompletedForHero(storeOrState, wp, heroId, todayStr)
  );
  const uncompletedAnyWaypoints = allWaypoints.filter(
    (wp) => !isWaypointCompletedForHero(storeOrState, wp, heroId, todayStr)
  );
  const focusWaypoints = uncompletedPhaseWaypoints.length > 0 ? uncompletedPhaseWaypoints : uncompletedAnyWaypoints;
  const focusAreas = Array.from(
    new Set([
      ...focusWaypoints.map((wp) => wp.choreKey),
      ...(Array.isArray(hero?.interests) ? hero.interests : [])
    ])
  ).slice(0, 5);

  // Learning gaps: subjects from ADVENTURE_GAMES with 0 or < 2 stars in gameMasteryMap
  const masteryMap = state.gameMasteryMap || {};
  const adventureGames = getCatalog('learningGames')?.ADVENTURE_GAMES || LEARNING_GAME_SUBJECTS_FALLBACK;
  const learningGaps = Array.from(
    new Set(
      adventureGames.filter((g) => (masteryMap[g.id]?.stars || 0) < 2)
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

const OFFLINE_QUEST_TEMPLATES = [
  {
    key: 'make_bed',
    phases: ['morning'],
    matchTokens: ['make bed', 'make_bed', 'bed', 'wake up', 'wp_wake_up'],
    toddlerTitle: (f, pet) => `${f.prefix} Blanket Pull with ${pet}`,
    kidTitle: (f) => `${f.prefix} Basecamp Bed Reset`,
    toddlerDesc: (pet) => `Pull your blanket up nice and flat so ${pet} has a cozy launchpad!`,
    kidDesc: (pet) => `Straighten your pillow and blanket to launch ${pet}'s morning trail!`,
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
    matchTokens: ['brush', 'teeth', 'morning_brush', 'brush_teeth_am', 'wp_morning_teeth', 'plaque'],
    toddlerTitle: (f, pet) => `${f.prefix} Sparkle Smile with ${pet}`,
    kidTitle: (f, pet) => `Morning Shield Brush with ${pet}`,
    toddlerDesc: (pet) => `Brush your teeth in tiny circles so ${pet} can cheer at your shiny smile!`,
    kidDesc: (pet) => `Brush for 2 full minutes to charge ${pet}'s morning adventure shield!`,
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
    matchTokens: ['water', 'drink', 'hydrat', 'drink_water', 'wp_hydration'],
    toddlerTitle: (f, pet) => `${f.prefix} Water Splash with ${pet}`,
    kidTitle: (f, pet) => `${f.prefix} Hydration Boost with ${pet}`,
    toddlerDesc: (pet) => `Drink a fresh cup of cool water to boost ${pet}'s expedition!`,
    kidDesc: (pet) => `Finish a full glass of water to power up ${pet} for the next map stop!`,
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
    matchTokens: ['toy', 'tidy', 'clean', 'clean_room', 'clean_toys', 'wp_tidy_room'],
    toddlerTitle: (f) => `5-Toy ${f.prefix} Rescue`,
    kidTitle: (f, pet) => `Loot Stash Tidy Sprint with ${pet}`,
    toddlerDesc: (pet) => `Put 5 toys back into their bin before ${pet} finishes counting to ten!`,
    kidDesc: (pet) => `Clear and organize your play area so ${pet} has room to explore!`,
    targetAction: 'Tidy toys',
    category: 'afternoon',
    timeWindow: 'Afternoon',
    coinReward: 30,
    pointReward: 15,
    xpReward: 40,
    icon: 'toys'
  },
  {
    key: 'homework',
    phases: ['afternoon', 'evening'],
    matchTokens: ['read', 'book', 'homework', 'learn', 'letter', 'math', 'wp_homework'],
    toddlerTitle: (f, pet) => `Picture Book Safari with ${pet}`,
    kidTitle: () => `Scholar Forge Reading Quest`,
    toddlerDesc: (pet) => `Open a favorite picture book and point out 3 cool things to ${pet}!`,
    kidDesc: (pet) => `Read for 10 minutes or complete a learning lab challenge with ${pet}!`,
    targetAction: 'Read or practice learning',
    category: 'learning',
    timeWindow: 'Afternoon',
    coinReward: 30,
    pointReward: 20,
    xpReward: 45,
    icon: 'menu_book'
  },
  {
    key: 'exercise',
    phases: ['afternoon', 'evening', 'morning'],
    matchTokens: ['exercise', 'workout', 'stomp', 'jump', 'stretch', 'move', 'wp_workout'],
    toddlerTitle: (f) => `${f.prefix} Wiggle & Stomp`,
    kidTitle: (f, pet) => `Hero Movement Circuit with ${pet}`,
    toddlerDesc: (pet, f) => `Do 5 big ${f.verb}s and stretch your arms to the sky with ${pet}!`,
    kidDesc: (pet) => `Complete 10 jumping jacks and a superhero stretch to energize ${pet}!`,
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
    matchTokens: ['kind', 'share', 'help', 'thank', 'hug', 'gentle'],
    toddlerTitle: () => `Hero High-Five & Kind Words`,
    kidTitle: () => `Kindness Beacon Helper`,
    toddlerDesc: (pet) => `Give someone a big smile or say thank you to make ${pet} beam!`,
    kidDesc: (pet) => `Do one helpful act for a family member to light up ${pet}'s beacon!`,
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
    matchTokens: ['brush_teeth_pm', 'bedtime_brush', 'night brush', 'wp_night_teeth'],
    toddlerTitle: () => `Starlight Sparkle Brush`,
    kidTitle: () => `Sugar Fortress Night Shield`,
    toddlerDesc: (pet) => `Brush away today's sugar bugs so ${pet} can guard your dreams!`,
    kidDesc: () => `Complete your evening brush to unlock the Crystal Peak summit!`,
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
    matchTokens: ['sleep', 'bedtime', 'pajama', 'sleep_on_time', 'wp_bedtime'],
    toddlerTitle: (f, pet) => `Cozy Pajama Snuggle with ${pet}`,
    kidTitle: () => `Starlight Wind-Down Ready`,
    toddlerDesc: (pet) => `Put on cozy pajamas and pick tonight's bedtime story with ${pet}!`,
    kidDesc: () => `Get into pajamas, dim the lights, and open tonight's bedtime adventure!`,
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
 * Excludes habits already completed today, personalizes by age tier, pet archetype,
 * focus areas, and current time phase, and explicitly marks `source: 'offline'`.
 */
export function generateOfflineMicroQuests(params = {}) {
  const childAge = Number(params.childAge);
  const isToddler = params.ageTier === 'toddler' || (Number.isFinite(childAge) && childAge > 0 && childAge <= 4);
  const petArchetype = ARCHETYPE_FLAVOR[params.petArchetype] ? params.petArchetype : 'dino';
  const flavor = ARCHETYPE_FLAVOR[petArchetype];
  const petName = params.petName || (params.petId && params.petId !== '1' ? String(params.petId).charAt(0).toUpperCase() + String(params.petId).slice(1) : 'Rex');
  const heroName = params.heroName || params.childName || 'Little Hero';
  const timePhase = params.timePhase || getActiveTimePhase().id;
  const focusAreas = Array.isArray(params.focusAreas) ? params.focusAreas.map((f) => normalizeKey(f)) : [];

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

  // Score by current time phase and requested focus areas
  const scored = candidates.map((tpl, idx) => {
    let score = 0;
    if (tpl.phases[0] === timePhase) score += 20;
    else if (tpl.phases.includes(timePhase)) score += 10;
    if (focusAreas.some((fa) => tpl.matchTokens.some((tok) => fa.includes(normalizeKey(tok)) || normalizeKey(tok).includes(fa)))) {
      score += 8;
    }
    return { tpl, score, idx };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);

  const stamp = Date.now();
  const quests = scored.slice(0, 3).map(({ tpl }, i) => ({
    id: `offline_quest_${tpl.key}_${stamp}_${i}`,
    choreKey: tpl.key,
    title: isToddler ? tpl.toddlerTitle(flavor, petName) : tpl.kidTitle(flavor, petName),
    description: isToddler ? tpl.toddlerDesc(petName, flavor) : tpl.kidDesc(petName, flavor),
    category: tpl.category,
    timeWindow: tpl.timeWindow,
    targetAction: tpl.targetAction,
    coinReward: tpl.coinReward,
    pointReward: tpl.pointReward,
    xpReward: tpl.xpReward,
    petCheer: `${flavor.cheer} Way to go, ${heroName}!`,
    icon: tpl.icon,
    source: 'offline'
  }));

  return {
    success: true,
    source: 'offline',
    quests,
    generatedAt: new Date().toISOString()
  };
}

/**
 * Computes the complete Daily Journey snapshot for the DashboardView:
 * - activePhase (aligned with WORLD_BIOMES)
 * - 4-stop phase progress strip
 * - single primary nextAdventure CTA
 * - isEveningOrBedtime gate for Evening Wind-Down
 * - highlightedAiQuest & storyHighlights
 */
export function getDailyJourneySnapshot(storeOrState, options = {}) {
  const state = resolveState(storeOrState);
  const hero = resolveHero(storeOrState, options.heroId);
  const heroId = hero?.id || 'hero_1';
  const now = options.now ? new Date(options.now) : new Date();
  const todayStr = getLocalDayKey(now, storeOrState);
  const activePhase = getActiveTimePhase(now, options.phaseOverride || null);
  const activePet = resolveActivePet(storeOrState, hero);
  const providedTodayStatus = options.todayStatus;
  const todayStatus = (
    providedTodayStatus &&
    typeof providedTodayStatus.getCompletionsToday === 'function' &&
    (!providedTodayStatus.todayStr || providedTodayStatus.todayStr === todayStr) &&
    (!providedTodayStatus.heroId || providedTodayStatus.heroId === heroId)
  )
    ? providedTodayStatus
    : (typeof storeOrState?.getTodayTaskStatusSnapshot === 'function'
        ? storeOrState.getTodayTaskStatusSnapshot(heroId, now)
        : null);

  const allWaypoints = getPathOfValorWaypoints();
  const phases = JOURNEY_PHASES.map((p) => {
    const biome = getBiomeForPhase(p.id);
    const waypoints = allWaypoints.filter((wp) => wp.category === p.id);
    const completedCount = waypoints.filter((wp) =>
      isWaypointCompletedForHero(storeOrState, wp, heroId, todayStr, todayStatus)
    ).length;
    const isCompleted = waypoints.length > 0 && completedCount >= waypoints.length;
    const isActive = p.id === activePhase.id;
    return {
      ...p,
      biome,
      completedCount,
      totalCount: waypoints.length,
      status: isActive ? 'active' : isCompleted ? 'completed' : 'upcoming',
      isActive,
      isCompleted
    };
  });

  // Determine the single primary Next Adventure for the active phase
  const phaseWaypoints = allWaypoints.filter((wp) => wp.category === activePhase.id);
  const nextPhaseWaypoint = phaseWaypoints.find(
    (wp) => !isWaypointCompletedForHero(storeOrState, wp, heroId, todayStr, todayStatus)
  );

  const aiQuests = typeof storeOrState?.getAiQuests === 'function'
    ? storeOrState.getAiQuests(heroId)
    : (state.heroAiQuestsMap?.[heroId] || state.aiQuests || []);
  const uncompletedAiQuest = aiQuests.find((q) => {
    if (!q || q.completed) return false;
    if (todayStatus) {
      return todayStatus.getCompletionsToday(q.id).length === 0;
    }
    if (typeof storeOrState?.getTaskCompletionsToday === 'function') {
      return storeOrState.getTaskCompletionsToday(q.id, heroId).length === 0;
    }
    return true;
  }) || null;

  let nextAdventure;

  if (nextPhaseWaypoint) {
    const biome = getBiomeForPhase(nextPhaseWaypoint.category);
    const isToothbrush = nextPhaseWaypoint.choreKey === 'brush_teeth_am' || nextPhaseWaypoint.choreKey === 'brush_teeth_pm';
    const isBedtimeSlumber = nextPhaseWaypoint.id === 'wp_bedtime';
    const isLearningWp = nextPhaseWaypoint.id === 'wp_homework';
    const isWorkoutWp = nextPhaseWaypoint.id === 'wp_workout';

    let actionType = 'complete_waypoint';
    let actionTarget = nextPhaseWaypoint.id;
    let ctaLabel = `Start ${nextPhaseWaypoint.shortTitle}`;

    if (isToothbrush) {
      actionType = 'navigate';
      actionTarget = 'ar_battle';
      ctaLabel = nextPhaseWaypoint.id === 'wp_night_teeth' ? 'Start Night Brush' : 'Start Morning Brush';
    } else if (isBedtimeSlumber) {
      actionType = 'navigate';
      actionTarget = 'bedtime_sanctuary';
      ctaLabel = 'Open Bedtime Story';
    } else if (isLearningWp) {
      actionType = 'navigate';
      actionTarget = Number(hero?.age) <= 5 ? 'letters' : 'math_lab';
      ctaLabel = Number(hero?.age) <= 5 ? 'Play Letter Sounds' : 'Open Math Lab';
    } else if (isWorkoutWp) {
      actionType = 'navigate';
      actionTarget = 'dino_workout';
      ctaLabel = 'Start Dino Workout';
    }

    nextAdventure = {
      id: nextPhaseWaypoint.id,
      kind: isBedtimeSlumber ? 'bedtime' : isLearningWp ? 'learning' : 'waypoint',
      title: nextPhaseWaypoint.title,
      description: isToothbrush
        ? `Defeat the Plaque Gremlin to advance ${biome.name} on the Map`
        : `${nextPhaseWaypoint.speechPrompt.split('!')[0]}! Advance ${biome.name} on the Map.`,
      ctaLabel,
      rewardCoins: nextPhaseWaypoint.rewardCoins || 25,
      mapStopDelta: 1,
      actionType,
      actionTarget,
      waypointId: nextPhaseWaypoint.id,
      choreKey: nextPhaseWaypoint.choreKey,
      biomeName: biome.name
    };
  } else if (activePhase.id === 'bedtime') {
    nextAdventure = {
      id: 'bedtime_story_adventure',
      kind: 'bedtime',
      title: 'Starlight Bedtime Storybook',
      description: `Wind down with ${activePet?.shortName || 'Rex'} and celebrate today's adventures in tonight's story.`,
      ctaLabel: 'Open Bedtime Sanctuary',
      rewardCoins: 25,
      mapStopDelta: 0,
      actionType: 'navigate',
      actionTarget: 'bedtime_sanctuary',
      waypointId: 'wp_bedtime',
      choreKey: 'sleep_on_time',
      biomeName: activePhase.biome.name
    };
  } else if (uncompletedAiQuest) {
    nextAdventure = {
      id: uncompletedAiQuest.id,
      kind: 'ai_quest',
      title: uncompletedAiQuest.title,
      description: uncompletedAiQuest.description || `Complete this spark quest to boost ${activePet?.shortName || 'Rex'}!`,
      ctaLabel: 'Complete Spark Quest',
      rewardCoins: uncompletedAiQuest.coinReward || 25,
      mapStopDelta: matchWaypointForActivity(uncompletedAiQuest, activePhase.id) ? 1 : 0,
      actionType: 'complete_ai_quest',
      actionTarget: uncompletedAiQuest.id,
      waypointId: matchWaypointForActivity(uncompletedAiQuest, activePhase.id)?.id || null,
      choreKey: uncompletedAiQuest.choreKey || null,
      biomeName: activePhase.biome.name
    };
  } else {
    // All phase waypoints & AI quests done -> guide into Learning Lab or World Map
    const targetRoute = Number(hero?.age) <= 5 ? 'letters' : 'math_lab';
    nextAdventure = {
      id: `phase_bonus_${activePhase.id}`,
      kind: 'learning',
      title: Number(hero?.age) <= 5 ? 'Letter Sounds with Rex' : 'Math Lab & Number Dash',
      description: `All ${activePhase.shortLabel.toLowerCase()} stops cleared! Keep exploring with ${activePet?.shortName || 'Rex'}.`,
      ctaLabel: Number(hero?.age) <= 5 ? 'Play Letter Sounds' : 'Launch Math Lab',
      rewardCoins: 25,
      mapStopDelta: 0,
      actionType: 'navigate',
      actionTarget: targetRoute,
      waypointId: null,
      choreKey: null,
      biomeName: activePhase.biome.name
    };
  }

  const completedStopsCount = allWaypoints.filter((wp) =>
    isWaypointCompletedForHero(storeOrState, wp, heroId, todayStr, todayStatus)
  ).length;

  const currentPhaseInfo = phases.find((p) => p.isActive) || phases[0];
  const stepDisplay = Math.min(4, Math.max(1, activePhase.stepNumber));

  return {
    heroId,
    dayKey: todayStr,
    activePhase: {
      ...activePhase,
      stepDisplay,
      completedCount: currentPhaseInfo.completedCount,
      totalCount: currentPhaseInfo.totalCount
    },
    phases,
    nextAdventure,
    isEveningOrBedtime: activePhase.id === 'evening' || activePhase.id === 'bedtime',
    highlightedAiQuest: uncompletedAiQuest || aiQuests[0] || null,
    aiQuests,
    completedStopsCount,
    totalStopsCount: allWaypoints.length,
    storyHighlights: getDailyStoryHighlights(storeOrState, heroId, todayStr, todayStatus)
  };
}

/**
 * Renders the Today's Adventure Arc card, Highlighted AI Spark Quest Spotlight,
 * and Time-Gated Evening Wind-Down Sanctuary Banner for DashboardView.
 */
export function renderDashboardJourneyMarkup(journey, hero) {
  if (!journey || !hero) return '';
  const safeNum = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };
  const activePhase = journey.activePhase;
  const nextAdventure = journey.nextAdventure;
  const highlightedAiQuest = journey.highlightedAiQuest;
  return `
      <!-- TODAY'S ADVENTURE ARC (Guided Daily Journey Coordinator) -->
      <section id="dash-adventure-arc-card" data-purpose="today-adventure-arc" data-time-phase="${escapeHtml(activePhase.id)}" class="bg-slate-900 border-2 border-emerald-500/35 rounded-3xl p-4 sm:p-5 shadow-xl w-full max-w-full min-w-0">
        <!-- Kicker & Title -->
        <div class="flex items-start justify-between gap-2">
          <div>
            <p class="text-[11px] font-headline font-black uppercase tracking-wider text-emerald-400">
              ${escapeHtml(activePhase.label.toUpperCase())} · STEP ${activePhase.stepDisplay} OF ${activePhase.totalSteps}
            </p>
            <h2 class="font-headline text-xl sm:text-2xl font-black text-white tracking-tight mt-0.5">
              Today's Adventure Arc
            </h2>
          </div>
          <span class="bg-slate-950/80 border border-cyan-400/35 text-cyan-300 font-headline text-[10px] font-black px-2.5 py-1 rounded-full whitespace-nowrap">
            ${journey.completedStopsCount} / ${journey.totalStopsCount} Map Stops
          </span>
        </div>

        <!-- Four-Stop Horizontal Progress Stepper -->
        <div class="mt-4 relative flex items-center justify-between px-1" data-purpose="adventure-stepper" role="tablist" aria-label="Daily adventure phases">
          <div class="absolute left-7 right-7 top-5 h-0.5 bg-slate-800 pointer-events-none"></div>
          ${journey.phases.map((phase) => {
            const isPhaseActive = phase.isActive;
            const isPhaseDone = phase.isCompleted && !isPhaseActive;
            const circleClass = isPhaseActive
              ? 'bg-emerald-400 text-slate-950 ring-2 ring-emerald-400/40 shadow-[0_0_16px_rgba(52,211,153,0.3)]'
              : isPhaseDone
              ? 'bg-emerald-500/20 border border-emerald-400/60 text-emerald-300'
              : 'bg-slate-800 border border-slate-700 text-slate-400';
            const labelClass = isPhaseActive
              ? 'text-emerald-300 font-black'
              : isPhaseDone
              ? 'text-emerald-400/90 font-bold'
              : 'text-slate-400 font-semibold';
            return `
              <button type="button" data-phase-step="${phase.id}" role="tab" aria-selected="${isPhaseActive ? 'true' : 'false'}" class="dash-phase-step-btn relative z-10 flex flex-col items-center justify-center gap-1 min-w-[56px] min-h-[48px] px-1 rounded-xl focus-visible:ring-2 focus-visible:ring-emerald-400 cursor-pointer transition-transform active:scale-95">
                <span class="w-10 h-10 rounded-full flex items-center justify-center ${circleClass}">
                  ${renderIcon(isPhaseDone ? 'check' : phase.icon, { className: 'text-lg', filled: isPhaseActive || isPhaseDone })}
                </span>
                <span class="text-[11px] leading-tight ${labelClass}">${escapeHtml(phase.shortLabel)}</span>
              </button>
            `;
          }).join('')}
        </div>

        <!-- Focused Next Adventure Highlight Box -->
        <div class="mt-4 bg-slate-950/85 border border-cyan-400/30 rounded-2xl p-3.5 sm:p-4" data-purpose="next-adventure-box">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[10px] font-headline font-black uppercase tracking-wider text-cyan-300">Next Adventure</span>
            <span class="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" aria-hidden="true"></span>
          </div>
          <h3 class="font-headline text-base sm:text-lg font-black text-white mt-1">
            ${escapeHtml(nextAdventure.title)}
          </h3>
          <p class="text-xs sm:text-sm text-slate-300 leading-relaxed mt-0.5">
            ${escapeHtml(nextAdventure.description)}
          </p>
          <div class="flex flex-wrap items-center gap-2 mt-2.5">
            <span class="inline-flex items-center gap-1 bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[11px] font-black px-2.5 py-0.5 rounded-full">
              +${safeNum(nextAdventure.rewardCoins)} ${COINS}
            </span>
            ${safeNum(nextAdventure.mapStopDelta) > 0 ? `
              <span class="inline-flex items-center gap-1 bg-cyan-500/15 border border-cyan-400/40 text-cyan-300 text-[11px] font-black px-2.5 py-0.5 rounded-full">
                +${safeNum(nextAdventure.mapStopDelta)} Map Stop
              </span>
            ` : ''}
          </div>
        </div>

        <!-- Single Primary Action CTA Button (44px+ touch target) -->
        <button id="dash-adventure-arc-cta-btn" type="button" data-arc-action-type="${escapeHtml(nextAdventure.actionType)}" data-arc-action-target="${escapeHtml(nextAdventure.actionTarget)}" class="mt-3.5 w-full min-h-[48px] bg-emerald-400 hover:bg-emerald-300 active:scale-[0.99] text-slate-950 font-headline font-black text-sm sm:text-base py-3.5 px-4 rounded-2xl shadow-[0_0_16px_rgba(52,211,153,0.28)] transition-all flex items-center justify-center gap-2 cursor-pointer">
          <span>${escapeHtml(nextAdventure.ctaLabel)}</span>
          ${renderIcon('arrow_forward', { className: 'text-lg' })}
        </button>
      </section>

      <!-- Highlighted AI Spark Quest Spotlight Card -->
      ${highlightedAiQuest ? `
        <section data-purpose="ai-spark-quest-spotlight" class="bg-slate-900 border-2 border-amber-500/55 rounded-2xl p-3.5 sm:p-4 shadow-[0_0_14px_rgba(245,158,11,0.14)] flex items-center justify-between gap-3 w-full max-w-full min-w-0">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2 flex-wrap">
              <p class="text-[10px] font-headline font-black uppercase tracking-wider text-amber-400">
                ✨ AI Spark Quest for ${escapeHtml(hero.name)}
              </p>
              ${highlightedAiQuest.source === 'offline' ? `
                <span class="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/40 text-cyan-300">
                  Local Mode
                </span>
              ` : ''}
            </div>
            <h3 class="font-headline text-sm sm:text-base font-black text-white mt-0.5 truncate">
              ${escapeHtml(highlightedAiQuest.title)}
            </h3>
            <p class="text-xs text-slate-300 mt-0.5 leading-snug line-clamp-2">
              ${escapeHtml(highlightedAiQuest.description || '')}
            </p>
            <span class="inline-block mt-1.5 text-[11px] font-black text-amber-300">
              +${safeNum(highlightedAiQuest.coinReward) || 25} ${COINS}
            </span>
          </div>
          <button type="button" data-ai-quest-id="${escapeHtml(highlightedAiQuest.id)}" aria-label="Mark ${escapeHtml(highlightedAiQuest.title)} Done" class="ai-quest-check-btn shrink-0 w-14 h-14 min-w-[56px] min-h-[56px] rounded-xl bg-emerald-400 hover:bg-emerald-300 active:scale-95 text-slate-950 flex items-center justify-center transition-all shadow-[0_0_14px_rgba(52,211,153,0.25)] cursor-pointer">
            ${renderIcon('check', { className: 'text-2xl font-black' })}
          </button>
        </section>
      ` : ''}

      <!-- Time-Gated Evening Wind-Down Sanctuary Banner (surfaces automatically in evening & bedtime phases) -->
      ${journey.isEveningOrBedtime ? `
      <div id="dashboard-evening-sanctuary-banner" class="bg-linear-to-r from-[#091e2b] via-[#0f2d40] to-[#091e2b] border-2 border-[#00d2d3]/50 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 animate-fade-in card-shadow">
        <div class="flex items-center gap-3">
          <div class="w-12 h-12 rounded-2xl bg-surface-container-lowest text-[#00d2d3] border-2 border-[#00d2d3] flex items-center justify-center text-2xl shrink-0 shadow-inner">
            🌙
          </div>
          <div>
            <div class="flex items-center gap-2">
              <span class="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-[#00d2d3]/20 text-[#00d2d3] border border-[#00d2d3]/40">
                Evening Wind-Down
              </span>
              <span class="text-xs text-amber-300 font-bold">✨ Bedtime Sanctuary</span>
            </div>
            <h3 class="font-headline text-sm font-black text-white mt-0.5">
              Ready for bedtime, ${escapeHtml(hero.name)}?
            </h3>
            <p class="text-[11px] text-slate-300">
              Brush teeth, put on cozy pajamas, and embark on tonight's 4-chapter AI storybook!
            </p>
          </div>
        </div>

        <button id="dashboard-goto-bedtime-btn" class="w-full sm:w-auto px-4 py-2.5 min-w-[44px] min-h-[44px] rounded-xl bg-linear-to-r from-[#00d2d3] to-primary-container text-surface-container-lowest font-headline font-black text-xs flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition-all shrink-0 cursor-pointer">
          ${renderIcon('auto_stories', { className: 'text-sm' })}
          <span>Open Bedtime Sanctuary 🌙</span>
        </button>
      </div>
      ` : ''}
  `;
}

/**
 * Attaches event listeners for the Adventure Arc phase stepper and primary CTA.
 */
export function attachDashboardJourneyListeners({
  store,
  Sound,
  speakRex,
  launchToothbrushBattle,
  onTogglePhasePreview,
  onToggleExploreMore
}) {
  document.querySelectorAll('.dash-phase-step-btn').forEach((btn) => {
    if (btn.dataset?.bound === '1') return;
    if (btn.dataset) btn.dataset.bound = '1';
    btn.addEventListener('click', () => {
      const clickedPhase = btn.getAttribute('data-phase-step');
      Sound.tap();
      onTogglePhasePreview(clickedPhase);
      store.notify();
    });
  });

  const exploreMoreToggle = document.getElementById('dash-explore-more-toggle');
  if (exploreMoreToggle && exploreMoreToggle.dataset?.bound !== '1' && typeof onToggleExploreMore === 'function') {
    if (exploreMoreToggle.dataset) exploreMoreToggle.dataset.bound = '1';
    exploreMoreToggle.addEventListener('click', () => {
      Sound.tap();
      const open = onToggleExploreMore();
      const panel = document.getElementById('dash-explore-more-panel');
      const chevron = document.getElementById('dash-explore-more-chevron');
      exploreMoreToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (panel) {
        panel.classList.toggle('hidden', !open);
        panel.classList.toggle('flex', open);
      }
      if (chevron) {
        chevron.classList.toggle('rotate-90', open);
      }
    });
  }

  const arcCtaBtn = document.getElementById('dash-adventure-arc-cta-btn');
  if (arcCtaBtn && arcCtaBtn.dataset?.bound !== '1') {
    if (arcCtaBtn.dataset) arcCtaBtn.dataset.bound = '1';
    arcCtaBtn.addEventListener('click', () => {
      const actionType = arcCtaBtn.getAttribute('data-arc-action-type');
      const actionTarget = arcCtaBtn.getAttribute('data-arc-action-target');
      Sound.click();
      if (actionType === 'navigate' && actionTarget) {
        if (actionTarget === 'ar_battle') {
          launchToothbrushBattle();
        } else {
          store.navigate(actionTarget);
        }
      } else if (actionType === 'complete_waypoint' && actionTarget) {
        const res = store.completeWaypointChore(actionTarget);
        if (res?.success) {
          Sound.fanfare();
          speakRex(`Awesome job finishing ${res.waypoint?.title || 'your adventure stop'}!`);
        } else {
          store.navigate('world_map');
        }
      } else if (actionType === 'complete_ai_quest' && actionTarget) {
        store.completeAiQuest(actionTarget);
        speakRex('Hooray! Spark quest complete!');
      } else {
        store.navigate('world_map');
      }
    });
  }

  const gotoBedtimeBtn = document.getElementById('dashboard-goto-bedtime-btn');
  if (gotoBedtimeBtn && gotoBedtimeBtn.dataset?.bound !== '1') {
    if (gotoBedtimeBtn.dataset) gotoBedtimeBtn.dataset.bound = '1';
    gotoBedtimeBtn.addEventListener('click', () => {
      Sound.bloop();
      store.navigate('bedtime_sanctuary');
    });
  }
}

/**
 * Renders ZONE 3 (AI Spark Quests) inside DashboardView's collapsible Explore More panel.
 */
export function renderDashboardAiSparkQuestsSection({
  store,
  hero,
  aiQuests = [],
  aiStatus = 'idle',
  hasOfflineAiQuests = false,
  isEveningOrBedtime = false,
  recoveryBannerHtml = '',
  todayStatus = null
}) {
  const safeNum = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };
  const effectiveTodayStatus = todayStatus || (
    typeof store?.getTodayTaskStatusSnapshot === 'function'
      ? store.getTodayTaskStatusSnapshot(hero?.id)
      : null
  );
  const isGeneratingAi = aiStatus === 'loading';
  const isAiError = aiStatus === 'error';
  return `
        ${!isEveningOrBedtime ? `
        <button id="dashboard-goto-bedtime-btn" class="w-full min-h-[56px] rounded-2xl p-4 flex items-center gap-3 bg-linear-to-r from-[#091e2b] to-[#0f2d40] border-2 border-[#00d2d3]/45 text-left active:scale-[0.99] transition-transform card-shadow cursor-pointer">
          <span class="w-12 h-12 rounded-2xl bg-slate-950 text-[#00d2d3] border-2 border-[#00d2d3] flex items-center justify-center text-2xl shrink-0">🌙</span>
          <span class="flex-1 min-w-0">
            <span class="block font-headline text-sm font-black text-white">Bedtime Sanctuary</span>
            <span class="block text-[11px] text-slate-300">Open tonight's 4-chapter AI storybook anytime</span>
          </span>
          ${renderIcon('auto_stories', { className: 'text-cyan-300' })}
        </button>` : ''}
        <div class="flex flex-col gap-3.5 w-full max-w-full min-w-0" data-ai-quests-status="${aiStatus}">
        <div class="flex flex-wrap justify-between items-center gap-2 px-1">
          <div class="flex items-center flex-wrap gap-2 min-w-0">
            ${renderIcon('auto_awesome', { className: 'text-tertiary text-2xl shrink-0', filled: true })}
            <h2 class="font-headline text-xl font-black text-inverse-surface">AI Spark Quests</h2>
            <span class="${hasOfflineAiQuests ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/40' : 'bg-tertiary/20 text-tertiary border-tertiary/40'} text-[9px] font-black uppercase px-2 py-0.5 rounded-full border whitespace-nowrap">${hasOfflineAiQuests ? 'Local Mode' : "Rex's Quest Ideas"}</span>
          </div>
          <button id="dash-generate-ai-quests-btn" type="button" ${isGeneratingAi ? 'disabled' : ''} class="bg-linear-to-r from-tertiary to-amber-500 text-slate-900 font-headline text-xs font-black px-3.5 py-2 min-w-[44px] min-h-[44px] rounded-xl chunky-btn-sm border border-tertiary shadow-xs hover:brightness-110 active:scale-95 flex items-center gap-1.5 transition-transform shrink-0 max-w-full ${isGeneratingAi ? 'opacity-75 cursor-wait' : ''}" title="Get fun daily quest ideas from Rex tailored to your hero">
            ${renderIcon('auto_awesome', { id: 'ai-quest-btn-icon', className: `text-sm ${isGeneratingAi ? 'animate-spin' : ''}` })}
            <span id="ai-quest-btn-text">${isGeneratingAi ? 'Sparking...' : 'Generate Quests'}</span>
          </button>
        </div>

        ${recoveryBannerHtml}

        ${aiQuests.length === 0 ? (isAiError ? '' : `
          <div class="bg-surface-container/60 border-2 border-dashed border-tertiary/30 rounded-3xl p-5 text-center flex flex-col items-center gap-2.5 w-full max-w-full min-w-0">
            <div class="w-12 h-12 rounded-2xl bg-tertiary/20 text-tertiary flex items-center justify-center text-2xl">
              ${renderIcon(isGeneratingAi ? 'progress_activity' : 'psychology', { className: `text-2xl ${isGeneratingAi ? 'animate-spin' : ''}`, filled: true })}
            </div>
            <h4 class="font-headline text-sm font-black text-inverse-surface">${isGeneratingAi ? 'Rex is crafting new Spark Quests...' : 'No Spark Quests Generated Yet'}</h4>
            <p class="text-xs text-on-surface-variant max-w-md">${isGeneratingAi ? 'Hang tight! Rex is picking fun mini-missions for you.' : 'Tap "Generate Quests" above for Rex\'s Quest Ideas tailored to your hero\'s age and daily habits!'}</p>
          </div>
        `) : `
          <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5 w-full min-w-0">
            ${aiQuests.map((q) => {
              const isPending = effectiveTodayStatus ? effectiveTodayStatus.isPending(q.id) : store.isTaskPendingApproval(q.id, hero.id);
              const completionsToday = effectiveTodayStatus ? effectiveTodayStatus.getCompletionsToday(q.id) : store.getTaskCompletionsToday(q.id, hero.id);
              const isCompleted = q.completed || completionsToday.length > 0;

              let btnClass = 'tactile-check-ready';
              let statusBadge = '';
              let btnTitle = 'Complete AI Quest';
              let pendingBadgeHtml = '';

              if (isPending) {
                btnClass = 'tactile-check-pending animate-pulse';
                btnTitle = 'Waiting for Parent Approval';
                pendingBadgeHtml = `<span class="absolute -top-1.5 -right-1.5 bg-amber-400 text-slate-900 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-black shadow-sm border border-amber-200" title="Pending Parent Approval">⏳</span>`;
                statusBadge = `
                  <span class="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1 shadow-xs whitespace-nowrap">
                    ${renderIcon('hourglass_empty', { className: 'text-[11px] animate-spin' })} Pending Parent ⭐
                  </span>
                `;
              } else if (isCompleted) {
                btnClass = 'tactile-check-ready';
                btnTitle = 'Completed today • Tap to log again';
                pendingBadgeHtml = `<span class="absolute -top-1.5 -right-1.5 bg-primary text-slate-900 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-black shadow-sm border border-emerald-200" title="Completed Today">⭐</span>`;
                statusBadge = `
                  <span class="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-primary/20 text-primary border border-primary/40 flex items-center gap-1 shadow-xs whitespace-nowrap">
                    ${renderIcon('verified', { className: 'text-[11px]' })} Verified ⭐
                  </span>
                `;
              }

              const escapedQuestId = escapeHtml(q.id);
              return `
                <div data-ai-quest-card-id="${escapedQuestId}" class="ai-quest-card-item interactive-card tactile-card bg-surface-container rounded-3xl p-3.5 sm:p-4 flex items-center justify-between gap-2.5 sm:gap-3.5 border-2 ${
                  isPending
                    ? 'border-amber-500/50 bg-surface-container'
                    : isCompleted
                    ? 'border-primary/40 bg-surface-container'
                    : 'border-tertiary/40 bg-surface-container'
                } w-full max-w-full min-w-0 transition-all cursor-pointer">
                  <div class="flex items-center gap-2.5 sm:gap-3 flex-1 min-w-0">
                    <div class="relative shrink-0">
                      <div class="flex items-center justify-center w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-slate-800 text-tertiary border border-slate-700/50 shadow-inner">
                        ${renderIcon(q.icon || 'auto_awesome', { className: 'text-2xl select-none', filled: true })}
                      </div>
                      <span class="quest-speaker-badge absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-emerald-500 border-2 border-surface-container flex items-center justify-center text-[#062419] shadow-xs overflow-hidden" aria-hidden="true" title="Tap card to hear Rex">
                        ${renderIcon('volume_up', { className: 'font-black leading-none select-none', style: 'font-size: 12px; line-height: 1;', filled: true })}
                      </span>
                    </div>
                    <div class="flex flex-col min-w-0 flex-1">
                      <div class="flex items-center gap-1.5 flex-wrap">
                        <span class="text-[9px] font-black uppercase text-tertiary bg-tertiary/10 px-2 py-0.5 rounded-md border border-tertiary/20">${escapeHtml(q.timeWindow || 'Daily')}</span>
                        ${q.source === 'offline' ? `<span class="text-[9px] font-black uppercase text-cyan-300 bg-cyan-500/15 px-2 py-0.5 rounded-md border border-cyan-400/35">Local Mode</span>` : ''}
                        <span class="text-[9px] font-bold text-on-surface-variant italic truncate max-w-[140px]">${escapeHtml(q.petCheer || "Let's do it!")}</span>
                      </div>
                      <div class="flex items-center gap-2 min-w-0 mt-0.5">
                        <h3 class="font-headline text-sm sm:text-base font-bold text-inverse-surface leading-snug truncate min-w-0">
                          <button type="button" data-ai-quest-card-id="${escapedQuestId}" aria-label="${escapeHtml(q.title)}, hear Rex explain" title="Tap card to hear Rex" class="stretched-action btn-reset ai-quest-card-primary-btn w-full truncate text-left">${escapeHtml(q.title)}</button>
                        </h3>
                        <span class="quest-speaking-pill hidden items-center gap-1 bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 text-[10px] font-black px-2 py-0.5 rounded-full shrink-0 whitespace-nowrap" aria-hidden="true">
                          <span aria-hidden="true" class="flex items-end gap-0.5 h-2.5">
                            <span class="w-0.5 h-1.5 bg-emerald-400 rounded-full animate-pulse"></span>
                            <span class="w-0.5 h-2.5 bg-emerald-400 rounded-full animate-pulse"></span>
                            <span class="w-0.5 h-1 bg-emerald-400 rounded-full animate-pulse"></span>
                          </span>
                          <span>Rex is speaking...</span>
                        </span>
                      </div>
                      <p class="text-xs text-on-surface-variant line-clamp-1 mt-0.5">${escapeHtml(q.description)}</p>

                      <div class="flex items-center flex-wrap gap-1.5 sm:gap-2 text-[11px] sm:text-xs font-black mt-1">
                        <span class="text-secondary flex items-center gap-0.5 whitespace-nowrap">
                          ${renderIcon('monetization_on', { className: 'text-sm' })} +${safeNum(q.coinReward) || 25} ${COINS}
                        </span>
                        <span class="text-tertiary flex items-center gap-0.5 whitespace-nowrap">
                          ${renderIcon('star', { className: 'text-sm' })} +${safeNum(q.pointReward) || 10} Points
                        </span>
                        ${statusBadge}
                      </div>
                    </div>
                  </div>

                  <div class="flex items-center justify-center shrink-0 pl-2.5 sm:pl-3 border-l border-slate-700/70">
                    <button type="button" data-ai-quest-id="${escapedQuestId}" aria-label="${escapeHtml(buildLabelInName(isPending ? 'Pending' : 'Done', isPending ? `Waiting for parent approval on ${q.title}` : `Mark ${q.title} as Done`))}" class="ai-quest-check-btn tactile-check-btn ${btnClass} rounded-2xl w-14 h-14 min-w-[56px] min-h-[56px] sm:w-16 sm:h-16 sm:min-w-xl sm:min-h-xl flex flex-col items-center justify-center gap-0.5 shrink-0 active:scale-95 shadow-chunky-sm relative z-10" title="${btnTitle}">
                      ${renderIcon(isPending ? 'hourglass_top' : 'check', { className: `text-xl sm:text-2xl font-black leading-none ${isPending ? 'text-slate-950' : 'text-white'}`, filled: true })}
                      <span class="font-headline font-black uppercase leading-none ${isPending ? 'text-[8px] sm:text-[9px] tracking-tight text-slate-950' : 'text-[9px] sm:text-[10px] tracking-wider text-white'}">${isPending ? 'Pending' : 'Done'}</span>
                      ${pendingBadgeHtml}
                    </button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        `}
        </div>
  `;
}

export function renderDashboardBonusStreaksHtml({
  dailyBrushStreakCount = 0,
  brushStreakMultiplier = 1,
  activeWeeklyChallengeInfo = null,
  activeWeeklyChallenge = null,
  weeklyChallengeState = { progress: 0, target: 3, completed: false }
} = {}) {
  const streakNum = Number.isFinite(Number(dailyBrushStreakCount)) ? Number(dailyBrushStreakCount) : 0;
  const progressNum = Number.isFinite(Number(weeklyChallengeState?.progress)) ? Number(weeklyChallengeState.progress) : 0;
  const targetNum = Number.isFinite(Number(weeklyChallengeState?.target)) ? Number(weeklyChallengeState.target) : 0;
  const rewardCoins = Number.isFinite(Number(activeWeeklyChallenge?.rewardCoins)) ? Number(activeWeeklyChallenge.rewardCoins) : 75;
  return `
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5 w-full max-w-full min-w-0">
          <!-- Daily Brush Streak Card -->
          <div class="bg-surface-container rounded-2xl p-4 border-2 border-cyan-500/40 card-shadow flex items-center justify-between gap-3">
            <div class="flex items-center gap-3 min-w-0">
              <div class="w-12 h-12 rounded-2xl bg-cyan-950/80 border-2 border-cyan-400 flex items-center justify-center text-2xl shrink-0">
                🪥🔥
              </div>
              <div class="flex flex-col min-w-0">
                <span class="text-[10px] font-black uppercase tracking-wider text-cyan-300 font-headline">
                  Daily Brush Streak
                </span>
                <span class="font-headline text-base sm:text-lg font-black text-inverse-surface truncate">
                  ${streakNum} Day Brush Streak
                </span>
                <span class="text-[11px] font-bold text-emerald-400">
                  ${brushStreakMultiplier.toFixed(2).replace(/0$/, '')}x Bonus Multiplier Active (+${Math.round((brushStreakMultiplier - 1) * 100)}%)
                </span>
              </div>
            </div>
            <span class="bg-cyan-500/20 text-cyan-300 border border-cyan-400/50 font-headline text-xs font-black px-3 py-1.5 rounded-xl shrink-0">
              ${streakNum} 🔥
            </span>
          </div>

          <!-- Rotating Weekly Challenge Card -->
          <div class="bg-surface-container rounded-2xl p-4 border-2 border-amber-500/40 card-shadow flex items-center justify-between gap-3">
            <div class="flex items-center gap-3 min-w-0">
              <div class="w-12 h-12 rounded-2xl bg-amber-950/80 border-2 border-amber-400 flex items-center justify-center text-2xl shrink-0">
                🏆⚡
              </div>
              <div class="flex flex-col min-w-0">
                <span class="text-[10px] font-black uppercase tracking-wider text-amber-300 font-headline">
                  Weekly Challenge • ${escapeHtml(formatWeekLabel(activeWeeklyChallengeInfo?.weekKey))}
                </span>
                <span class="font-headline text-sm sm:text-base font-black text-inverse-surface truncate">
                  ${escapeHtml(activeWeeklyChallenge?.title || 'Minty Shield Defender')}
                </span>
                <span class="text-[11px] text-on-surface-variant font-medium line-clamp-1">
                  ${escapeHtml(activeWeeklyChallenge?.description || 'Complete toothbrush boss battles this week!')}
                </span>
              </div>
            </div>
            <div class="flex flex-col items-end shrink-0">
              <span class="bg-amber-500/20 text-amber-300 border border-amber-400/50 font-headline text-xs font-black px-3 py-1 rounded-xl">
                ${progressNum} / ${targetNum}
              </span>
              <span class="text-[9px] font-black text-emerald-400 mt-1">
                ${weeklyChallengeState?.completed ? 'Completed ✓' : `+${rewardCoins} 🪙`}
              </span>
            </div>
          </div>
        </div>`;
}

export function attachDashboardAiQuestListeners({
  store,
  Sound,
  speakRex,
  requestAiSparkQuests,
  loadCloudFunctionsService,
  aiQuestCompletionsInFlight,
  clearSpeakingCardHighlight,
  highlightSpeakingCard,
  triggerQuestVoice
}) {
  const triggerAiQuestGeneration = () => requestAiSparkQuests?.();
  const generateQuestsBtn = document.getElementById('dash-generate-ai-quests-btn');
  if (generateQuestsBtn && generateQuestsBtn.dataset?.bound !== '1') {
    if (generateQuestsBtn.dataset) generateQuestsBtn.dataset.bound = '1';
    generateQuestsBtn.addEventListener('click', triggerAiQuestGeneration);
  }

  const retryQuestsBtn = document.getElementById('dash-retry-ai-quests-btn');
  if (retryQuestsBtn && retryQuestsBtn.dataset?.bound !== '1') {
    if (retryQuestsBtn.dataset) retryQuestsBtn.dataset.bound = '1';
    retryQuestsBtn.addEventListener('click', triggerAiQuestGeneration);
  }

  document.querySelectorAll('.ai-quest-check-btn').forEach((btn) => {
    if (btn.dataset?.bound === '1') return;
    if (btn.dataset) btn.dataset.bound = '1';
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const questId = btn.getAttribute('data-ai-quest-id');
      const quest = (store.getAiQuests() || []).find((q) => q.id === questId);
      if (!quest) return;
      if (aiQuestCompletionsInFlight.has(questId)) return;
      aiQuestCompletionsInFlight.add(questId);
      btn.disabled = true;
      clearSpeakingCardHighlight();

      const hero = store.getState().selectedHero;
      Sound.click();

      try {
        const { cloudFunctionsService } = await loadCloudFunctionsService();
        const result = await cloudFunctionsService.verifyChoreSubmission({
          heroId: hero?.id,
          taskId: quest.id,
          taskTitle: quest.title,
          evidenceText: `Completed AI Spark Quest: ${quest.description}`,
          petId: store.getActivePet()?.id || 'rex'
        });
        store.completeAiQuest(questId, result);
        speakRex(result.feedbackForKid || quest.petCheer || 'Super job on your spark quest!');
      } catch (subagentErr) {
        console.warn('Subagent verification fallback:', subagentErr);
        store.completeAiQuest(questId);
        speakRex(quest.petCheer || 'Awesome work completing your spark quest!');
      } finally {
        aiQuestCompletionsInFlight.delete(questId);
        btn.disabled = false;
      }
    });
  });

  document.querySelectorAll('.ai-quest-card-primary-btn').forEach((btn) => {
    if (btn.dataset?.bound === '1') return;
    if (btn.dataset) btn.dataset.bound = '1';
    btn.addEventListener('click', () => {
      const questId = btn.getAttribute('data-ai-quest-card-id');
      const quest = (store.getAiQuests() || []).find((q) => q.id === questId);
      if (quest) {
        const escapedId = questId
          ? (typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(questId) : questId.replace(/["\\]/g, '\\$&'))
          : '';
        const card = btn.closest?.('.ai-quest-card-item')
          || (escapedId ? document.querySelector(`.ai-quest-card-item[data-ai-quest-card-id="${escapedId}"]`) : null);
        const onSpeechEnd = highlightSpeakingCard(card);
        triggerQuestVoice(quest.title, quest.id, quest.description, onSpeechEnd);
      }
    });
  });
}

/**
 * Hydrates #dash-journey-slot and #dash-ai-quests-slot in-place after the lazy
 * journeyCoordinator chunk finishes loading in the browser, without triggering
 * a full AppShell re-render.
 */
export function hydrateDashboardJourneySlots({
  store,
  expectedHeroId,
  dashboardPhasePreview,
  aiQuestGenState,
  Sound,
  speakRex,
  launchToothbrushBattle,
  onTogglePhasePreview,
  onToggleExploreMore,
  requestAiSparkQuests,
  loadCloudFunctionsService,
  aiQuestCompletionsInFlight,
  clearSpeakingCardHighlight,
  highlightSpeakingCard,
  triggerQuestVoice
}) {
  if (store.getState().activeView !== 'dashboard') return;
  const activeHero = store.getState().selectedHero;
  if (!activeHero || (expectedHeroId && activeHero.id !== expectedHeroId)) return;

  const snap = getDailyJourneySnapshot(store, {
    heroId: activeHero.id,
    phaseOverride: dashboardPhasePreview
  });

  const shouldHydrateSlot = (slot) => {
    if (!slot) return false;
    const state = slot.getAttribute?.('data-slot-state');
    return state === 'loading' || state === 'error';
  };

  const journeySlot = document.getElementById('dash-journey-slot');
  if (shouldHydrateSlot(journeySlot)) {
    const journeyHtml = renderDashboardJourneyMarkup(snap, activeHero);
    journeySlot.innerHTML = journeyHtml;
    journeySlot.setAttribute('data-slot-state', journeyHtml && journeyHtml.trim() ? 'ready' : 'empty');
  }

  const bonusStreaksSlot = document.getElementById('dash-bonus-streaks-slot');
  if (shouldHydrateSlot(bonusStreaksSlot)) {
    const dashState = store.getState();
    const dailyBrushStreakCount = typeof store.getBrushStreak === 'function'
      ? store.getBrushStreak(activeHero.id)
      : (activeHero?.brushStreakData?.count ?? activeHero?.brushStreak ?? dashState?.brushStreak ?? 0);
    const brushStreakMultiplier = typeof store.getBrushStreakMultiplier === 'function'
      ? store.getBrushStreakMultiplier(activeHero)
      : 1.0;
    const activeWeeklyChallengeInfo = typeof store.getActiveWeeklyChallenge === 'function'
      ? store.getActiveWeeklyChallenge()
      : getCurrentWeeklyChallenge();
    const activeWeeklyChallenge = activeWeeklyChallengeInfo?.challenge;
    const weeklyChallengeState = typeof store.getWeeklyChallengeState === 'function'
      ? store.getWeeklyChallengeState(activeHero.id)
      : { progress: 0, target: activeWeeklyChallenge?.targetCount || 3, completed: false };
    const bonusHtml = renderDashboardBonusStreaksHtml({
      dailyBrushStreakCount,
      brushStreakMultiplier,
      activeWeeklyChallengeInfo,
      activeWeeklyChallenge,
      weeklyChallengeState
    });
    bonusStreaksSlot.innerHTML = bonusHtml;
    bonusStreaksSlot.setAttribute('data-slot-state', bonusHtml && bonusHtml.trim() ? 'ready' : 'empty');
  }

  const aiSlot = document.getElementById('dash-ai-quests-slot');
  if (shouldHydrateSlot(aiSlot)) {
    const quests = store.getAiQuests(activeHero.id);
    const aiHtml = renderDashboardAiSparkQuestsSection({
      store,
      hero: activeHero,
      aiQuests: quests,
      aiStatus: aiQuestGenState.heroId === activeHero.id ? aiQuestGenState.status : 'idle',
      hasOfflineAiQuests: quests.some((q) => q && q.source === 'offline'),
      isEveningOrBedtime: snap.isEveningOrBedtime
    });
    aiSlot.innerHTML = aiHtml;
    aiSlot.setAttribute('data-slot-state', aiHtml && aiHtml.trim() ? 'ready' : 'empty');
  }

  attachDashboardJourneyListeners({
    store,
    Sound,
    speakRex,
    launchToothbrushBattle,
    onTogglePhasePreview,
    onToggleExploreMore
  });

  attachDashboardAiQuestListeners({
    store,
    Sound,
    speakRex,
    requestAiSparkQuests,
    loadCloudFunctionsService,
    aiQuestCompletionsInFlight,
    clearSpeakingCardHighlight,
    highlightSpeakingCard,
    triggerQuestVoice
  });
}

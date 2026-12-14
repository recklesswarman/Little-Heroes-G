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

import { WORLD_BIOMES, PATH_OF_VALOR_WAYPOINTS } from '../data/worldMapData.js';
import { PETS_DATABASE } from '../data/petsData.js';
import { getCatalog } from '../state/storeCatalogs.js';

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
  return WORLD_BIOMES.find((b) => b.timePhase === phaseId) || WORLD_BIOMES[0];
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

  // Direct id or choreKey match first
  const direct = PATH_OF_VALOR_WAYPOINTS.find(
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
    return PATH_OF_VALOR_WAYPOINTS.find(
      (wp) => wp.id === (isNight ? 'wp_night_teeth' : 'wp_morning_teeth')
    );
  }

  if (id.includes('bed') && !id.includes('bedtime') || text.includes('make bed') || text.includes('wake up')) {
    return PATH_OF_VALOR_WAYPOINTS.find((wp) => wp.id === 'wp_wake_up');
  }
  if (id.includes('water') || id.includes('hydrat') || text.includes('water') || text.includes('drink') || text.includes('hydrat')) {
    return PATH_OF_VALOR_WAYPOINTS.find((wp) => wp.id === 'wp_hydration');
  }
  if (id.includes('toy') || id.includes('tidy') || id.includes('clean') || text.includes('toy') || text.includes('tidy') || text.includes('clean room') || text.includes('blocks')) {
    return PATH_OF_VALOR_WAYPOINTS.find((wp) => wp.id === 'wp_tidy_room');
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
    return PATH_OF_VALOR_WAYPOINTS.find((wp) => wp.id === 'wp_homework');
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
    return PATH_OF_VALOR_WAYPOINTS.find((wp) => wp.id === 'wp_workout');
  }
  if (id.includes('sleep') || id.includes('bedtime') || text.includes('pajama') || text.includes('bedtime') || text.includes('sleep') || text.includes('slumber')) {
    return PATH_OF_VALOR_WAYPOINTS.find((wp) => wp.id === 'wp_bedtime');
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

function isWaypointCompletedForHero(storeOrState, wp, heroId, todayStr) {
  if (!wp) return false;
  if (isJourneyWaypointCompletedToday(storeOrState, wp.id, heroId, todayStr)) {
    return true;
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
    ? PATH_OF_VALOR_WAYPOINTS.find((w) => w.id === event.waypointId)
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
export function getDailyStoryHighlights(storeOrState, heroId = null, dayKeyStr = null) {
  const state = resolveState(storeOrState);
  const hero = resolveHero(storeOrState, heroId);
  const effectiveHeroId = hero?.id || 'hero_1';
  const todayStr = dayKeyStr || getLocalDayKey(new Date(), storeOrState);
  const dayRec = getHeroJourneyDayRecord(storeOrState, effectiveHeroId, todayStr);

  const logsToday = (state.taskCompletionLogs || []).filter((log) => {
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

  const completedMapStops = PATH_OF_VALOR_WAYPOINTS
    .filter((wp) => isWaypointCompletedForHero(storeOrState, wp, effectiveHeroId, todayStr))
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
  const phaseWaypoints = PATH_OF_VALOR_WAYPOINTS.filter((wp) => wp.category === activePhase.id);
  const uncompletedPhaseWaypoints = phaseWaypoints.filter(
    (wp) => !isWaypointCompletedForHero(storeOrState, wp, heroId, todayStr)
  );
  const uncompletedAnyWaypoints = PATH_OF_VALOR_WAYPOINTS.filter(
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
    kidTitle: (f, pet) => `${f.prefix} Basecamp Bed Reset`,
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
    toddlerTitle: (f, pet) => `5-Toy ${f.prefix} Rescue`,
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
    kidTitle: (f, pet) => `Scholar Forge Reading Quest`,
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
    toddlerTitle: (f, pet) => `${f.prefix} Wiggle & Stomp`,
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
    toddlerTitle: (f, pet) => `Hero High-Five & Kind Words`,
    kidTitle: (f, pet) => `Kindness Beacon Helper`,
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
    toddlerTitle: (f, pet) => `Starlight Sparkle Brush`,
    kidTitle: (f, pet) => `Sugar Fortress Night Shield`,
    toddlerDesc: (pet) => `Brush away today's sugar bugs so ${pet} can guard your dreams!`,
    kidDesc: (pet) => `Complete your evening brush to unlock the Crystal Peak summit!`,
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
    kidTitle: (f, pet) => `Starlight Wind-Down Ready`,
    toddlerDesc: (pet) => `Put on cozy pajamas and pick tonight's bedtime story with ${pet}!`,
    kidDesc: (pet) => `Get into pajamas, dim the lights, and open tonight's bedtime adventure!`,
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

  const phases = JOURNEY_PHASES.map((p) => {
    const biome = getBiomeForPhase(p.id);
    const waypoints = PATH_OF_VALOR_WAYPOINTS.filter((wp) => wp.category === p.id);
    const completedCount = waypoints.filter((wp) =>
      isWaypointCompletedForHero(storeOrState, wp, heroId, todayStr)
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
  const phaseWaypoints = PATH_OF_VALOR_WAYPOINTS.filter((wp) => wp.category === activePhase.id);
  const nextPhaseWaypoint = phaseWaypoints.find(
    (wp) => !isWaypointCompletedForHero(storeOrState, wp, heroId, todayStr)
  );

  const aiQuests = typeof storeOrState?.getAiQuests === 'function'
    ? storeOrState.getAiQuests(heroId)
    : (state.heroAiQuestsMap?.[heroId] || state.aiQuests || []);
  const uncompletedAiQuest = aiQuests.find((q) => {
    if (!q || q.completed) return false;
    if (typeof storeOrState?.getTaskCompletionsToday === 'function') {
      return storeOrState.getTaskCompletionsToday(q.id, heroId).length === 0;
    }
    return true;
  }) || null;

  let nextAdventure = null;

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

  const completedStopsCount = PATH_OF_VALOR_WAYPOINTS.filter((wp) =>
    isWaypointCompletedForHero(storeOrState, wp, heroId, todayStr)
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
    totalStopsCount: PATH_OF_VALOR_WAYPOINTS.length,
    storyHighlights: getDailyStoryHighlights(storeOrState, heroId, todayStr)
  };
}

import { speakCompanion } from "./voiceService.js";
import { store } from "../state/store.js";
import { registerCatalog } from "../state/storeCatalogs.js";
import * as worldMapMod from "../data/worldMapData.js";
import * as dynamicWaypointsMod from "../utils/dynamicWaypoints.js";
import { getPetById, PETS_DATABASE } from "../data/petsData.js";

// Register the whole module: the store also reads SECRET_SHRINES from this catalog.
registerCatalog("worldMap", worldMapMod);
registerCatalog("dynamicWaypoints", dynamicWaypointsMod);
import { askRexAgent, applyRexActions } from './rexAgentClient.js';
import { rexUrl } from "./serverApi.js";
import { guardOutgoingMessage, guardRexData, guardReplyText, guardTextField, householdAvoidTopics, logServerSafetyEvents, admitCompanionTurn } from './companionSafety.js';
import { buildHeroContextPayload } from '../../shared/heroPersonalization.js';
import { ignoreExpectedError } from './telemetryService.js';

// ── AGY Rex microservice URL ──────────────────────────────────────────────────
// In development, VITE_AGY_REX_URL can point at a local uvicorn server (python main.py).
// Otherwise every host calls the app's own server (same origin on the Pi and App Hosting,
// VITE_SERVER_API_BASE on GitHub Pages / web.app), which relays to the AGY Cloud Run
// service server-side (server/rexAgyRelay.js).
const AGY_REX_URL = import.meta.env?.VITE_AGY_REX_URL || '';

/**
 * Returns request headers with the current Firebase user's ID token attached
 * as `Authorization: Bearer <token>` when available.
 */
async function getRexAuthHeaders(extraHeaders = {}) {
  const headers = { ...extraHeaders };
  try {
    if (auth && !auth.currentUser && typeof auth.authStateReady === 'function') {
      await auth.authStateReady();
    }
    if (auth?.currentUser && typeof auth.currentUser.getIdToken === 'function') {
      const token = await auth.currentUser.getIdToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    }
  } catch (err) {
    console.warn("[heroAgentService] Could not obtain Firebase ID token:", err?.message || err);
  }
  return headers;
}

/**
 * Builds the app-state snapshot the AGY Rex service needs to be app-aware.
 * Reads live state from the store so Rex knows exactly what the child has done.
 */
export function buildAppState(heroId) {
  const state = store.getState?.() || {};
  const currentHero = store.getSelectedHero?.() || state.selectedHero || {};
  const heroes = state.heroes || [];
  let hero = currentHero;
  if (heroId && heroId !== 'hero_demo_1' && currentHero.id !== heroId) {
    hero = heroes.find(h => h.id === heroId) || currentHero;
  }
  const rawName = hero.name || currentHero.name || (heroes[0] && heroes[0].name) || '';
  const heroName = (rawName && rawName.trim()) ? rawName.trim() : 'Little Hero';
  const effectiveHeroId = hero.id || heroId || 'hero_1';
  const isSelectedHero = !currentHero?.id || effectiveHeroId === currentHero.id;

  let activePet;
  let petId;
  let petStats;
  let petLevel;
  if (isSelectedHero) {
    activePet = store.getActivePet?.() || {};
    petId = String(activePet.id || hero.activePetId || '1');
    petStats = store.getPetStats?.(petId) || {};
    petLevel = store.getPetLevel?.(petId) ?? activePet.level ?? 1;
  } else {
    petId = String(hero.activePetId || '1');
    activePet = (state.pets || []).find(p => String(p.id) === petId) || getPetById(petId) || PETS_DATABASE[0] || {};
    petStats = hero.petStatsMap?.[petId] || state.petStatsMap?.[petId] || {};
    const rawLvl = hero.petLevelMap?.[petId] ?? state.petLevelMap?.[petId] ?? 1;
    petLevel = Math.max(1, Math.min(25, Math.floor(rawLvl)));
  }

  // Quest progress snapshot derived from live per-hero daily task completions
  // (the same per-child waypoints the World Adventure Map shows today)
  const waypoints = store.getDynamicWaypoints?.(hero) || worldMapMod.PATH_OF_VALOR_WAYPOINTS;
  const completedQuestIds = waypoints
    .filter(wp => (store.getTaskCompletionsToday?.(wp.choreId || wp.choreKey, effectiveHeroId) || []).length > 0)
    .map(wp => wp.id);
  const completedSet = new Set(completedQuestIds);
  const nextWaypoint = waypoints.find(wp => !completedSet.has(wp.id)) || null;
  const questProgress = {
    currentWaypointId: nextWaypoint ? nextWaypoint.id : null,
    currentWaypointTitle: nextWaypoint ? nextWaypoint.title : null,
    completedWaypointCount: completedQuestIds.length,
    totalWaypoints: waypoints.length,
    completedQuestIds,
    nextQuestTitle: nextWaypoint ? nextWaypoint.title : null,
    nextQuestDescription: nextWaypoint ? nextWaypoint.speechPrompt : null,
  };

  // Dental habits snapshot resolved from the target hero record
  const dentalHabits = {
    lastBrushedMorning: hero.lastBrushedMorning !== undefined
      ? hero.lastBrushedMorning
      : (isSelectedHero ? (state.lastBrushedMorning || null) : null),
    lastBrushedEvening: hero.lastBrushedEvening !== undefined
      ? hero.lastBrushedEvening
      : (isSelectedHero ? (state.lastBrushedEvening || null) : null),
    consecutiveStreak: hero.streak || 0,
    dentalBadges: Array.isArray(hero.dentalBadges)
      ? hero.dentalBadges
      : (isSelectedHero ? (state.dentalBadges || []) : []),
    lastFlossDate: (store.getHygieneReminderDate ? store.getHygieneReminderDate(effectiveHeroId, 'floss') : state.hygieneReminders?.[effectiveHeroId]?.flossDate) || null,
    lastMouthwashDate: (store.getHygieneReminderDate ? store.getHygieneReminderDate(effectiveHeroId, 'mouthwash') : state.hygieneReminders?.[effectiveHeroId]?.mouthwashDate) || null,
  };

  const heroContext = buildHeroContextPayload({
    hero: { ...hero, name: heroName },
    parentSettings: state.parentSettings,
    companionRules: store.getCompanionRules?.(effectiveHeroId),
    avoidTopics: householdAvoidTopics(),
  });

  return {
    hero: {
      id: effectiveHeroId,
      name: heroContext.childName,
      level: hero.level || 1,
      xp: hero.xp || 0,
      xpNext: hero.xpNext || 100,
      points: hero.points || 0,
      coins: hero.coins || 0,
      streak: hero.streak || 0,
      gameDifficulty: heroContext.gameDifficulty,
      readingLevel: heroContext.readingLevel,
      interests: heroContext.interests,
      focusHabits: heroContext.focusHabits,
    },
    heroContext,
    parentRules: {
      tone: heroContext.tone,
      focusHabits: heroContext.focusHabits,
      avoidTopics: heroContext.avoidTopics,
    },
    localDate: heroContext.localDate,
    timezoneOffsetMinutes: heroContext.timezoneOffsetMinutes,
    activePet: {
      id: activePet.id || petId || 'rex',
      name: activePet.name || 'Rex',
      species: activePet.species || activePet.archetype || 'Dino',
      level: petLevel,
      evolutionStage: activePet.evolutionStage || 1,
    },
    petVitals: {
      hunger: petStats.hunger ?? 75,
      hygiene: petStats.hygiene ?? 90,
      energy: petStats.energy ?? 65,
      joy: petStats.joy ?? 85,
      lastBathDate: null,
      onExpedition: (state.activeExpeditions || []).some(e => String(e.petId) === String(petId)),
    },
    questProgress,
    dentalHabits,
    dentalBattleHistory: Array.isArray(hero.dentalBattleHistory)
      ? hero.dentalBattleHistory
      : (isSelectedHero ? (state.dentalBattleHistory || []) : []),
    movementHistory: state.movementSessionHistory || [],
  };
}

/**
 * Sends a message to the AGY persistent Rex companion and returns a full
 * structured response ({ reply, emotion, voiceTone, suggestedAction, ... }).
 *
 * Falls back directly to the chatWithPet Cloud Function if the AGY service is unavailable.
 */
export async function talkToRexAGY(message, heroId = null, petId = null) {
  const state = store.getState?.() || {};
  const currentHero = store.getSelectedHero?.() || state.selectedHero || {};
  const effectiveHeroId = heroId || currentHero.id || store.getSelectedKidId?.() || "hero_1";
  const activePet = store.getActivePet?.();
  const effectivePetId = petId || activePet?.id || "rex";
  // Households are keyed by their sync code (households/{code}); the service checks membership.
  const householdId = state.household?.id || String(state.household?.syncCode || "").trim().toUpperCase() || null;
  const householdCode = String(state.household?.syncCode || "").trim().toUpperCase();
  const appState = buildAppState(effectiveHeroId);
  const heroName = appState.hero.name || "Little Hero";
  const safetyCtx = { petName: activePet?.shortName || activePet?.name || 'Rex', childName: heroName, heroId: effectiveHeroId };

  // A message about a topic the parent asked to avoid never leaves the app: Rex redirects kindly.
  const outgoing = guardOutgoingMessage(message, safetyCtx);
  if (!outgoing.ok) return { reply: outgoing.reply, emotion: 'calm', voiceTone: 'gentle' };

  // The parent's Rex rules (bedtime, daily chat turns, Rex on/off) apply on every route below.
  const gate = admitCompanionTurn({ heroId: effectiveHeroId, petName: safetyCtx.petName, childName: heroName });
  if (!gate.ok) return { reply: gate.reply, emotion: 'calm', voiceTone: 'gentle', blockedByRule: gate.reason };

  // ── 0. Rex with function calling (server/rexAgentService.js) ──────────────
  // Looks up chores/points/rewards/week via Gemini tools and can submit a chore for parent
  // approval, ask for a reward, or open a kid screen. Falls through to AGY if unavailable.
  const agent = await askRexAgent({ message, hero: currentHero.id === effectiveHeroId ? currentHero : null, petId: effectivePetId, childName: heroName, appState });
  if (agent?.reply) {
    const checked = guardReplyText(agent.reply, safetyCtx);
    if (checked.blocked) return { reply: checked.text, emotion: 'calm', voiceTone: 'gentle' };
    const applied = applyRexActions(agent.actions);
    return { reply: checked.text, emotion: agent.emotion || 'happy', voiceTone: agent.voiceTone || 'energetic', actions: applied, source: 'rex-agent' };
  }

  // ── 1. AGY Rex microservice (primary) ──────────────────────────────────────
  const agyEndpoint = rexUrl('/api/rex/chat');

  try {
    const headers = await getRexAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch(agyEndpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        message,
        heroId: effectiveHeroId,
        childId: effectiveHeroId,
        heroName,
        childName: heroName,
        householdId,
        petId: effectivePetId,
        appState,
      }),
      signal: AbortSignal.timeout(12000), // 12s timeout
    });

    if (res.ok) {
      const data = await res.json();
      const hasErrorNote = typeof data?.parentNote === 'string' && data.parentNote.toLowerCase().includes('error');
      if (data?.reply && !hasErrorNote) {
        // Handle optional habit award
        if (data.habitAwarded) {
          store.toggleHabitIsland?.(data.habitAwarded);
        }
        // Handle suggested navigation action
        if (data.suggestedAction) {
          const [action, target] = data.suggestedAction.split(':');
          if (action === 'navigate' && target) {
            store.dispatchCustomEvent?.('rex-navigate', { view: target });
          }
        }
        return guardRexData(data, safetyCtx); // Full structured response, checked before a child sees it
      }
    }
  } catch (err) {
    console.warn("[heroAgentService] AGY Rex service unavailable, falling back:", err?.message || err);
  }

  // ── 2. Cloud Function fallback (chatWithPet directly) ──────────────────────
  try {
    if (!householdCode) {
      throw new Error("No active household code for chatWithPet");
    }
    const [fb, { httpsCallable }] = await Promise.all([
      import("../config/firebase.js"),
      import("firebase/functions")
    ]);
    const user = (await fb.ensureAuthReady?.()) || fb.auth?.currentUser || null;
    if (!user && fb.auth) {
      try {
        const { signInAnonymously } = await import("firebase/auth");
        await signInAnonymously(fb.auth);
      } catch (err) {
        ignoreExpectedError('anonymous sign-in failed; the auth check below throws a clear error', err);
      }
    }
    if (fb.auth && !fb.auth.currentUser) {
      throw new Error("Firebase auth required for chatWithPet");
    }
    const functions = await fb.getFirebaseFunctions("us-central1");
    if (!functions) throw new Error("Firebase Functions unavailable");
    const isToddler = store.isEasyMode?.() ?? true;
    const chatWithPetFn = httpsCallable(functions, "chatWithPet");
    const now = new Date();
    const targetHero = (state.heroes || []).find((h) => h && h.id === effectiveHeroId) || state.selectedHero || {};
    const heroRules = store.getCompanionRules?.(effectiveHeroId) || {};
    const result = await chatWithPetFn({
      householdCode,
      heroId: effectiveHeroId,
      message,
      petId: effectivePetId,
      childName: heroName,
      heroName,
      ageTier: isToddler ? "toddler" : "kid",
      clientHour: now.getHours(),
      timezoneOffsetMinutes: now.getTimezoneOffset(),
      avoidTopics: householdAvoidTopics(),
      focusHabits: heroRules.focusAreas,
      interests: Array.isArray(targetHero.interests) ? targetHero.interests : [],
      readingLevel: targetHero.readingLevel || 'early',
    });
    logServerSafetyEvents(result.data.safetyEvents, effectiveHeroId);
    const safe = guardReplyText(result.data.reply, safetyCtx);
    return { reply: safe.text, emotion: safe.blocked ? 'calm' : 'excited', voiceTone: safe.blocked ? 'gentle' : 'energetic' };
  } catch {
    return {
      reply: `*Happy cheer!* Rawr! Great job, ${heroName}! Let's explore and have fun together! 🦖✨`,
      emotion: 'excited',
      voiceTone: 'energetic',
    };
  }
}

/**
 * Sends a recorded audio blob directly to the Cloud Run AGY Rex service (/api/rex/audio)
 * for multimodal audio comprehension and returns structured Rex response.
 */
export async function sendRexAudioAGY(audioBlob, heroId = null, petId = null) {
  const state = store.getState?.() || {};
  const currentHero = store.getSelectedHero?.() || state.selectedHero || {};
  const effectiveHeroId = heroId || currentHero.id || store.getSelectedKidId?.() || "hero_1";
  const activePet = store.getActivePet?.();
  const effectivePetId = petId || activePet?.id || "rex";
  // Households are keyed by their sync code (households/{code}); the service checks membership.
  const householdId = state.household?.id || String(state.household?.syncCode || "").trim().toUpperCase() || null;
  const appState = buildAppState(effectiveHeroId);
  const heroName = appState.hero.name || "Little Hero";
  const safetyCtx = { petName: activePet?.shortName || activePet?.name || 'Rex', childName: heroName, heroId: effectiveHeroId };

  // Enforce the same parent companion rules (Rex on/off, bedtime, daily turn cap) as talkToRexAGY.
  const gate = admitCompanionTurn({ heroId: effectiveHeroId, petName: safetyCtx.petName, childName: heroName });
  if (!gate.ok) return { reply: gate.reply, emotion: 'calm', voiceTone: 'gentle', blockedByRule: gate.reason };

  const agyAudioEndpoint = rexUrl('/api/rex/audio');

  try {
    const formData = new FormData();
    formData.append('audio', audioBlob, 'toddler_voice.webm');
    formData.append('heroId', effectiveHeroId);
    formData.append('childId', effectiveHeroId);
    formData.append('heroName', heroName);
    formData.append('childName', heroName);
    if (householdId) formData.append('householdId', householdId);
    formData.append('petId', effectivePetId);
    formData.append('appState', JSON.stringify(appState));

    const headers = await getRexAuthHeaders();
    const res = await fetch(agyAudioEndpoint, {
      method: 'POST',
      headers,
      body: formData,
      signal: AbortSignal.timeout(15000), // 15s timeout
    });

    if (res.ok) {
      const data = await res.json();
      if (data?.reply) {
        if (data.habitAwarded) {
          store.toggleHabitIsland?.(data.habitAwarded);
        }
        if (data.suggestedAction) {
          const [action, target] = data.suggestedAction.split(':');
          if (action === 'navigate' && target) {
            store.dispatchCustomEvent?.('rex-navigate', { view: target });
          }
        }
        return guardRexData(data, safetyCtx);
      }
    }
  } catch (err) {
    console.warn("[heroAgentService] AGY audio endpoint notice, falling back:", err?.message || err);
  }

  // Graceful fallback if audio processing had a network hiccup
  return {
    userTranscript: "I want to explore with Rex!",
    reply: `Rawr! Rex heard your super voice, ${heroName}! Let's have fun adventures together! 🦖✨`,
    emotion: 'excited',
    voiceTone: 'energetic',
  };
}

/**
 * Convenience wrapper — sends a message to Rex and returns just the reply text.
 * Backwards-compatible with all existing callers of talkToRex().
 */
export async function talkToRex(message, heroId = "hero_demo_1", currentHabit = null, petId = null) {
  const result = await talkToRexAGY(message, heroId, petId);
  return result?.reply || `*Happy cheer!* Great job, Little Hero!`;
}

/**
 * Speaks pet companion's dialogue aloud using the unified Spoken Voice Service
 */
export function playRexVoice(text, petId = null) {
  const activePetId = petId || store.getActivePet?.()?.id || "rex";
  speakCompanion(text, activePetId);
}

/**
 * Invokes the Battle Coach AGY agent for tactical brushing guidance
 */
export async function getBattleCoachAdvice(bossId, bossHpPercent, currentQuadrant, cadenceScore, equippedWeapon = "laser_toothbrush", heroName = null) {
  const state = store.getState?.() || {};
  const currentHero = store.getSelectedHero?.() || state.selectedHero || {};
  const effectiveHeroName = heroName || currentHero.name || "Little Hero";
  const isLocalStaticPreview = typeof window !== 'undefined' &&
    !AGY_REX_URL &&
    (window.location?.hostname === '127.0.0.1' || window.location?.hostname === 'localhost') &&
    window.location?.port !== '8000' &&
    window.location?.port !== '5173';
  if (!isLocalStaticPreview) {
    const endpoint = rexUrl('/api/rex/battle-coach');
    try {
      const headers = await getRexAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          bossId,
          bossHpPercent,
          currentQuadrant,
          cadenceScore,
          equippedWeapon,
          heroName: effectiveHeroName,
          childName: effectiveHeroName,
        }),
        signal: AbortSignal.timeout(6000)
      });
      if (res.ok) {
        return guardTextField(await res.json(), 'coach_text', { petName: 'Rex', childName: effectiveHeroName, heroId: currentHero.id });
      }
    } catch (err) {
      console.warn("[heroAgentService] Battle coach unavailable:", err?.message || err);
    }
  }
  return {
    coach_text: `ENAMEL POWER SURGE! Keep scrubbing those sweet treats away, ${effectiveHeroName}!`,
    suggested_move: "scrub",
    target_quadrant: currentQuadrant,
    urgency: "normal"
  };
}

/**
 * Invokes the Quest Guide AGY agent for Path of Valor directions
 */
export async function getQuestGuideDirections(heroName = null, level = 1, completedWaypoints = [], currentWaypointId = null) {
  const state = store.getState?.() || {};
  const currentHero = store.getSelectedHero?.() || state.selectedHero || {};
  const effectiveHeroName = heroName || currentHero.name || "Little Hero";
  const endpoint = rexUrl('/api/rex/quest-guide');
  try {
    const headers = await getRexAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        heroName: effectiveHeroName,
        childName: effectiveHeroName,
        level,
        completedWaypoints,
        currentWaypointId
      }),
      signal: AbortSignal.timeout(6000)
    });
    if (res.ok) {
      return guardTextField(await res.json(), 'guidance_text', { petName: 'Rex', childName: effectiveHeroName, heroId: currentHero.id });
    }
  } catch (err) {
    console.warn("[heroAgentService] Quest guide unavailable:", err?.message || err);
  }
  return {
    guidance_text: `Onward ${effectiveHeroName}! Check your map for the next glowing waypoint!`,
    recommended_waypoint_id: currentWaypointId || "wp_night_teeth",
    unlocked_biome: "Dino Meadow",
    required_habit_or_chore: "Daily Quest"
  };
}

/**
 * Invokes the Bedtime Story Narrator AGY agent
 */
export async function generateBedtimeChapterAGY(params) {
  const endpoint = rexUrl('/api/rex/bedtime-story');
  try {
    const headers = await getRexAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(10000)
    });
    if (res.ok) {
      return await res.json();
    }
  } catch (err) {
    console.warn("[heroAgentService] AGY Bedtime story unavailable:", err?.message || err);
  }
  return null;
}

/**
 * Invokes the Proactive Trigger AGY agent
 */
export async function checkProactiveTriggerAGY(params) {
  const isLocalStaticPreview = typeof window !== 'undefined' &&
    !AGY_REX_URL &&
    (window.location?.hostname === '127.0.0.1' || window.location?.hostname === 'localhost') &&
    window.location?.port !== '8000' &&
    window.location?.port !== '5173';
  if (isLocalStaticPreview) {
    return null;
  }
  const endpoint = rexUrl('/api/rex/proactive');
  try {
    const headers = await getRexAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(6000)
    });
    if (res.ok) {
      return await res.json();
    }
  } catch (err) {
    console.warn("[heroAgentService] AGY Proactive check unavailable:", err?.message || err);
  }
  return null;
}

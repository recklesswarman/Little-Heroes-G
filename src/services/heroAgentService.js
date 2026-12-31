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
import { rexUrl, tracedFetch } from "./serverApi.js";
import { checkProactiveTriggerAGY as runProactiveTriggerAGY } from "./proactiveCheckinService.js";
import { cloudFunctionsService } from "./cloudFunctionsService.js";
import { guardOutgoingMessage, guardRexData, guardReplyText, guardTextField, householdAvoidTopics, admitCompanionTurn } from './companionSafety.js';
import { buildHeroContextPayload } from '../../shared/heroContextPayload.js';
import { ignoreExpectedError } from './telemetryService.js';

// ── AGY Rex microservice URL ──────────────────────────────────────────────────
// In development, VITE_AGY_REX_URL can point at a local uvicorn server (python main.py).
// Otherwise every host calls the app's own server (same origin on the Pi and App Hosting,
// VITE_SERVER_API_BASE on GitHub Pages / web.app), which relays to the AGY Cloud Run
// service server-side (server/rexAgyRelay.js).
const AGY_REX_URL = import.meta.env?.VITE_AGY_REX_URL || '';

function getActiveHouseholdId(state = store.getState?.() || {}) {
  const id = String(state?.household?.id || '').trim();
  if (id) return id;
  const syncCode = String(state?.household?.syncCode || '').trim().toUpperCase();
  return syncCode || null;
}

/**
 * Returns request headers with the current Firebase user's ID token attached
 * as `Authorization: Bearer <token>` when available.
 */
async function getRexAuthHeaders(extraHeaders = {}) {
  const headers = { ...extraHeaders };
  try {
    const { auth } = await import("../config/firebase.js");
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
      ...(activePet.isCustom === true ? {
        isCustom: true,
        archetype: activePet.archetype || activePet.species || 'dino',
        backstory: activePet.backstory || '',
        assignedHabit: activePet.assignedHabit || '',
        customVoiceLines: Array.isArray(activePet.customVoiceLines) ? activePet.customVoiceLines.slice(0, 2) : []
      } : {}),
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
  const configuredTone = appState.parentRules?.tone || 'energetic';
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
    return { reply: checked.text, emotion: agent.emotion || 'happy', voiceTone: agent.voiceTone || configuredTone, actions: applied, source: 'rex-agent' };
  }

  // ── 1. AGY Rex microservice (primary) ──────────────────────────────────────
  // AGY requires a verified household membership; skip the network call when no household is linked.
  if (householdId) {
    const agyEndpoint = rexUrl('/api/rex/chat');

    try {
      const headers = await getRexAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await tracedFetch(agyEndpoint, {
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
          // Checked first: a blocked reply loses its habit award and navigation before either can run.
          const safe = guardRexData(data, safetyCtx);
          // Handle optional habit award
          if (safe.habitAwarded) {
            store.toggleHabitIsland?.(safe.habitAwarded);
          }
          // Handle suggested navigation action
          if (safe.suggestedAction) {
            const [action, target] = safe.suggestedAction.split(':');
            if (action === 'navigate' && target) {
              store.dispatchCustomEvent?.('rex-navigate', { view: target });
            }
          }
          return safe;
        }
      }
    } catch (err) {
      console.warn("[heroAgentService] AGY Rex service unavailable, falling back:", err?.message || err);
    }
  }

  // ── 2. Cloud Function fallback (via unified cloudFunctionsService.chatWithPet) ──
  try {
    if (!householdCode) {
      throw new Error("No active household code for chatWithPet");
    }
    await cloudFunctionsService.ensureAuthReady?.();
    const now = new Date();
    const targetHero = (state.heroes || []).find((h) => h && h.id === effectiveHeroId) || state.selectedHero || {};
    const heroRules = store.getCompanionRules?.(effectiveHeroId) || {};
    const cfRes = await cloudFunctionsService.chatWithPet({
      householdCode,
      heroId: effectiveHeroId,
      message,
      petId: effectivePetId,
      petName: safetyCtx.petName,
      childName: heroName,
      heroName,
      clientHour: now.getHours(),
      timezoneOffsetMinutes: now.getTimezoneOffset(),
      focusHabits: heroRules.focusAreas,
      interests: Array.isArray(targetHero.interests) ? targetHero.interests : [],
      readingLevel: targetHero.readingLevel || 'early',
    });
    if (cfRes?.reply && !cfRes.offline && !cfRes.fallback) {
      return { reply: cfRes.reply, emotion: cfRes.blocked ? 'calm' : 'excited', voiceTone: cfRes.blocked ? 'gentle' : 'energetic' };
    }
  } catch (err) {
    ignoreExpectedError('chatWithPet Cloud Function fallback unavailable; using local cheer', err);
  }
  return {
    reply: `*Happy cheer!* ${safetyCtx.petName} is cheering for you, ${heroName}! Let's explore and have fun together! ✨`,
    emotion: 'excited',
    voiceTone: configuredTone,
  };
}

/**
 * Convenience wrapper — sends a message to Rex and returns just the reply text.
 * Backwards-compatible with all existing callers of talkToRex().
 */
export async function talkToRex(message, heroId = "hero_demo_1", currentHabit, petId = null) {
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

function buildCompactBossMeta(boss) {
  if (!boss || typeof boss !== 'object') return undefined;
  const name = typeof boss.name === 'string' ? boss.name.trim().slice(0, 60) : '';
  const title = typeof boss.title === 'string' ? boss.title.trim().slice(0, 80) : '';
  const shieldName = typeof boss.shieldName === 'string' ? boss.shieldName.trim().slice(0, 60) : '';
  const rawAttack = typeof boss.attackName === 'string' && boss.attackName.trim()
    ? boss.attackName
    : (typeof boss.bombName === 'string' ? boss.bombName : '');
  const attackName = rawAttack.trim().slice(0, 60);
  const weakness = typeof boss.weakness === 'string' ? boss.weakness.trim().slice(0, 60) : '';
  const description = typeof boss.description === 'string' ? boss.description.trim().slice(0, 140) : '';
  const isCustom = Boolean(boss.isCustom || boss.isCustomAI || boss.isParentCrafted);
  if (!name && !title && !shieldName && !attackName && !weakness && !description && !isCustom) {
    return undefined;
  }
  return {
    ...(name ? { name } : {}),
    ...(title ? { title } : {}),
    ...(shieldName ? { shieldName } : {}),
    ...(attackName ? { attackName } : {}),
    ...(weakness ? { weakness } : {}),
    ...(description ? { description } : {}),
    isCustom,
  };
}

function buildCompactCustomPet(activePet, petId) {
  if (!activePet || typeof activePet !== 'object' || activePet.isCustom !== true) {
    return undefined;
  }
  const name = typeof activePet.name === 'string' ? activePet.name.trim().slice(0, 40) : '';
  const shortName = typeof activePet.shortName === 'string' ? activePet.shortName.trim().slice(0, 30) : '';
  const species = typeof activePet.species === 'string' ? activePet.species.trim().slice(0, 30) : '';
  const archetype = typeof activePet.archetype === 'string' ? activePet.archetype.trim().slice(0, 30) : '';
  const backstory = typeof activePet.backstory === 'string' ? activePet.backstory.trim().slice(0, 120) : '';
  const assignedHabit = typeof activePet.assignedHabit === 'string' ? activePet.assignedHabit.trim().slice(0, 40) : '';
  const customVoiceLines = Array.isArray(activePet.customVoiceLines)
    ? activePet.customVoiceLines
        .filter((line) => typeof line === 'string' && line.trim())
        .slice(0, 2)
        .map((line) => line.trim().slice(0, 80))
    : [];
  return {
    id: String(activePet.id || petId || 'custom_pet').slice(0, 40),
    ...(name ? { name } : {}),
    ...(shortName ? { shortName } : {}),
    ...(species ? { species } : {}),
    ...(archetype ? { archetype } : {}),
    ...(backstory ? { backstory } : {}),
    ...(assignedHabit ? { assignedHabit } : {}),
    ...(customVoiceLines.length > 0 ? { customVoiceLines } : {}),
    isCustom: true,
  };
}

/**
 * Invokes the Battle Coach AGY agent for tactical brushing guidance
 */
export async function getBattleCoachAdvice(bossId, bossHpPercent, currentQuadrant, cadenceScore, equippedWeapon = "laser_toothbrush", heroName = null, boss = null) {
  const state = store.getState?.() || {};
  const currentHero = store.getSelectedHero?.() || state.selectedHero || {};
  const effectiveHeroId = currentHero.id || store.getSelectedKidId?.() || null;
  const effectiveHeroName = heroName || currentHero.name || "Little Hero";
  const fallbackPetId = String(currentHero.activePetId || '1');
  const activePet = store.getActivePet?.()
    || (state.pets || []).find((p) => String(p.id) === fallbackPetId)
    || getPetById(fallbackPetId)
    || {};
  const effectivePetId = String(activePet.id || fallbackPetId || '1');
  const activePetName = activePet.shortName || activePet.name || 'Rex';
  const compactCustomPet = buildCompactCustomPet(activePet, effectivePetId);
  const fullHeroContext = buildHeroContextPayload({
    hero: { ...currentHero, name: effectiveHeroName },
    parentSettings: state.parentSettings,
    companionRules: store.getCompanionRules?.(effectiveHeroId),
    avoidTopics: householdAvoidTopics(),
  });
  const heroContext = {
    gameDifficulty: fullHeroContext.gameDifficulty,
    readingLevel: fullHeroContext.readingLevel,
    interests: fullHeroContext.interests,
    focusHabits: fullHeroContext.focusHabits,
    tone: fullHeroContext.tone,
    avoidTopics: fullHeroContext.avoidTopics,
  };
  const resolvedBossObj = boss && typeof boss === 'object' && boss.boss && typeof boss.boss === 'object'
    ? boss.boss
    : boss;
  const bossMeta = buildCompactBossMeta(resolvedBossObj);
  const householdId = getActiveHouseholdId(state);
  const isLocalStaticPreview = typeof window !== 'undefined' &&
    !AGY_REX_URL &&
    (window.location?.hostname === '127.0.0.1' || window.location?.hostname === 'localhost') &&
    window.location?.port !== '8000' &&
    window.location?.port !== '5173';
  if (!isLocalStaticPreview && householdId) {
    const endpoint = rexUrl('/api/rex/battle-coach');
    try {
      const headers = await getRexAuthHeaders({ 'Content-Type': 'application/json' });
      const payload = {
        bossId,
        bossHpPercent,
        currentQuadrant,
        cadenceScore,
        equippedWeapon,
        heroName: effectiveHeroName,
        childName: effectiveHeroName,
        householdId,
        petId: effectivePetId,
        ...(compactCustomPet ? { activePet: compactCustomPet } : {}),
        heroContext,
        ...(bossMeta ? { bossMeta } : {}),
      };
      const res = await tracedFetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(6000)
      });
      if (res.ok) {
        return guardTextField(await res.json(), 'coach_text', {
          petName: activePetName,
          childName: effectiveHeroName,
          heroId: effectiveHeroId,
        });
      }
    } catch (err) {
      console.warn("[heroAgentService] Battle coach unavailable:", err?.message || err);
    }
  }
  return {
    coach_text: `${activePetName} cheers: Keep scrubbing strong, ${effectiveHeroName}! Raise your enamel shield!`,
    suggested_move: "scrub",
    target_quadrant: currentQuadrant,
    urgency: "normal"
  };
}

/**
 * Invokes the Proactive Trigger AGY agent
 */
export async function checkProactiveTriggerAGY(params) {
  return runProactiveTriggerAGY(params);
}

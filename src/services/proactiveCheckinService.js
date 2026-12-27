import { store } from '../state/store.js';
import { rexUrl, tracedFetch, getBearerAuthHeaders } from './serverApi.js';
import { guardRexData, householdAvoidTopics } from './companionSafety.js';
import { buildHeroContextPayload } from '../../shared/heroContextPayload.js';

const AGY_REX_URL = import.meta.env?.VITE_AGY_REX_URL || '';

function isCompanionEnabled(state = store.getState?.() || {}) {
  if (state?.parentSettings && typeof state.parentSettings.companionEnabled === 'boolean') {
    return state.parentSettings.companionEnabled;
  }
  const rules = typeof store.getCompanionRules === 'function' ? store.getCompanionRules() : null;
  if (rules && typeof rules.companionEnabled === 'boolean') {
    return rules.companionEnabled;
  }
  return true;
}

function resolveProactivePetMeta(params = null, state = store.getState?.() || {}) {
  const hero = store.getSelectedHero?.() || state?.selectedHero || {};
  const activePet = params?.activePet || (typeof store.getActivePet === 'function' ? store.getActivePet() : null);
  const petId = String(params?.petId || hero?.activePetId || activePet?.id || 'rex');
  const rawPetName = String(activePet?.shortName || activePet?.name || 'Rex').trim();
  const petName = rawPetName.split(/\s+the\s+/i)[0].trim() || 'Rex';
  return { hero, activePet, petId, petName };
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
 * Resolves the active household identifier for proactive check-in requests,
 * preferring an explicit `params.householdId` and falling back to store state.
 */
export function getProactiveHouseholdId(params = null, state = store.getState?.() || {}) {
  const paramId = String(params?.householdId || '').trim();
  if (paramId) return paramId;
  const id = String(state?.household?.id || '').trim();
  if (id) return id;
  const syncCode = String(state?.household?.syncCode || '').trim().toUpperCase();
  return syncCode || null;
}

/**
 * Returns true on local static preview ports where no AGY relay server is running.
 */
export function isLocalStaticPreviewHost(win = typeof window !== 'undefined' ? window : null) {
  if (!win || AGY_REX_URL) return false;
  const hostname = win.location?.hostname;
  const port = win.location?.port;
  return (
    (hostname === '127.0.0.1' || hostname === 'localhost') &&
    port !== '8000' &&
    port !== '5173'
  );
}

/**
 * Lightweight eligibility check so callers can skip proactive check-in work
 * when the companion is disabled, on unlinked households, or on local static preview hosts.
 */
export function canRunProactiveCheckin(state = store.getState?.() || {}, { params = null, win } = {}) {
  if (state?.selectedHero?.isScreenTimePaused) return false;
  if (!isCompanionEnabled(state)) return false;
  if (isLocalStaticPreviewHost(win)) return false;
  return Boolean(getProactiveHouseholdId(params, state));
}

/**
 * Guards a proactive trigger response's `rex_message` through `guardRexData`
 * before caching or rendering so blocked topics are replaced and unsafe actions dropped.
 */
export function guardProactiveResult(result, { params = null, state = store.getState?.() || {} } = {}) {
  if (!result || typeof result !== 'object' || !result.rex_message || typeof result.rex_message !== 'object') {
    return result;
  }
  const { hero, petName } = resolveProactivePetMeta(params, state);
  const childName = params?.heroContext?.childName || params?.heroName || hero?.name || 'Little Hero';
  const guardedMessage = guardRexData(result.rex_message, {
    petName,
    childName,
    heroId: hero?.id || null
  });
  return { ...result, rex_message: guardedMessage };
}

/**
 * Invokes the Proactive Trigger AGY agent via POST /api/rex/proactive.
 * Kept behind DashboardView's deferred dynamic import so cold-start bundles
 * never pull in companion safety, hero context, voice, map, pet, or Firebase chunks.
 */
export async function checkProactiveTriggerAGY(params) {
  const state = store.getState?.() || {};
  if (!canRunProactiveCheckin(state, { params })) {
    return null;
  }
  if (params && Object.prototype.hasOwnProperty.call(params, 'triggerType') && !params.triggerType) {
    return null;
  }
  const householdId = getProactiveHouseholdId(params, state);
  if (!householdId) {
    return null;
  }
  const { hero, activePet, petId } = resolveProactivePetMeta(params, state);
  const compactCustomPet = buildCompactCustomPet(activePet, petId);
  const companionRules = typeof store.getCompanionRules === 'function'
    ? store.getCompanionRules(hero?.id || null)
    : null;
  const heroContext = params?.heroContext || buildHeroContextPayload({
    hero,
    parentSettings: state?.parentSettings || null,
    companionRules,
    avoidTopics: householdAvoidTopics()
  });

  const requestBody = {
    ...(params || {}),
    petId,
    heroContext,
    householdId
  };
  if (compactCustomPet) {
    requestBody.activePet = compactCustomPet;
  } else {
    delete requestBody.activePet;
  }

  const endpoint = rexUrl('/api/rex/proactive');
  try {
    const authHeaders = await getBearerAuthHeaders({ ensureAuth: false });
    const headers = { 'Content-Type': 'application/json', ...authHeaders };
    const res = await tracedFetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(6000)
    });
    if (res.ok) {
      const data = await res.json();
      return guardProactiveResult(data, {
        params: {
          ...(params || {}),
          petId,
          heroContext,
          ...(compactCustomPet ? { activePet: compactCustomPet } : {})
        },
        state
      });
    }
  } catch (err) {
    console.warn('[proactiveCheckinService] AGY Proactive check unavailable:', err?.message || err);
  }
  return null;
}

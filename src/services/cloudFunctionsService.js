import { guardReplyText, householdAvoidTopics, logServerSafetyEvents } from './companionSafety.js';
import { auth, ensureAuthReady, getFirebaseFunctions } from "../config/firebase.js";
import { store } from "../state/store.js";
import { buildFallbackMicroQuests } from "../../shared/fallbackMicroQuests.js";
import { sanitizeCustomPetMetadata } from "../../shared/petPersonas.js";
import { createCallableTracePayload } from "./serverApi.js";
import { generateOfflineMicroQuests } from "./journeyCoordinator.js";
import { reportError } from "./telemetryService.js";

function getActiveHouseholdCode() {
  try {
    const code = store.getState()?.household?.syncCode;
    return typeof code === "string" && code.trim() ? code.trim().toUpperCase() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Build the unified payload sent to the chatWithPet Cloud Function so every client caller
 * sends the same contract (householdCode, heroId, petId, childName, ageTier, clientHour,
 * clientMinute, timezoneOffsetMinutes, avoidTopics, and message).
 * @param {Object} [params]
 * @param {Object} [deps]
 */
export function buildChatWithPetPayload(params = {}, deps = {}) {
  const storeRef = deps.store || store;
  const now = deps.now instanceof Date ? deps.now : new Date();
  const avoidTopicsFn = deps.householdAvoidTopics || householdAvoidTopics;

  const state = storeRef?.getState?.() || {};
  const currentHero = storeRef?.getSelectedHero?.() || state.selectedHero || {};
  const activePet = storeRef?.getActivePet?.() || {};

  const householdCode = String(params.householdCode || state?.household?.syncCode || "").trim().toUpperCase();
  const heroId = params.heroId || currentHero.id || storeRef?.getSelectedKidId?.() || "hero_1";
  const petId = params.petId !== undefined && params.petId !== null && String(params.petId).trim() !== ""
    ? String(params.petId).trim()
    : String(activePet?.id || "1");
  const childName = (typeof params.childName === "string" && params.childName.trim())
    || (typeof params.heroName === "string" && params.heroName.trim())
    || (typeof currentHero.name === "string" && currentHero.name.trim())
    || "Little Hero";

  let ageTier;
  if (typeof params.ageTier === "string" && (params.ageTier === "toddler" || params.ageTier === "kid")) {
    ageTier = params.ageTier;
  } else {
    const isEasy = typeof storeRef?.isEasyMode === "function" ? storeRef.isEasyMode() : true;
    ageTier = isEasy ? "toddler" : "kid";
  }

  const clientHour = typeof params.clientHour === "number" && Number.isFinite(params.clientHour)
    ? params.clientHour
    : now.getHours();
  const clientMinute = typeof params.clientMinute === "number" && Number.isFinite(params.clientMinute)
    ? params.clientMinute
    : now.getMinutes();
  const timezoneOffsetMinutes = typeof params.timezoneOffsetMinutes === "number" && Number.isFinite(params.timezoneOffsetMinutes)
    ? params.timezoneOffsetMinutes
    : now.getTimezoneOffset();
  const avoidTopics = Array.isArray(params.avoidTopics) ? params.avoidTopics : avoidTopicsFn();

  const targetHero = (Array.isArray(state.heroes) ? state.heroes.find((h) => h && h.id === heroId) : null) || currentHero || {};
  const heroRules = storeRef?.getCompanionRules?.(heroId) || {};
  const focusHabits = Array.isArray(params.focusHabits)
    ? params.focusHabits
    : (Array.isArray(heroRules.focusAreas) ? heroRules.focusAreas : undefined);
  const interests = Array.isArray(params.interests)
    ? params.interests
    : (Array.isArray(targetHero.interests) ? targetHero.interests : []);
  const readingLevel = typeof params.readingLevel === "string" && params.readingLevel.trim()
    ? params.readingLevel.trim()
    : (targetHero.readingLevel || "early");

  const customPetSource = params.customPet
    || (activePet?.isCustom === true && (!params.petId || String(params.petId).trim() === String(activePet.id || '').trim())
      ? activePet
      : null);
  const sanitizedCustomPet = customPetSource ? sanitizeCustomPetMetadata(customPetSource) : null;

  const payload = {
    householdCode,
    heroId,
    petId,
    ...(sanitizedCustomPet ? { customPet: sanitizedCustomPet } : {}),
    childName,
    heroName: childName,
    ageTier,
    clientHour,
    clientMinute,
    timezoneOffsetMinutes,
    avoidTopics,
    ...(focusHabits !== undefined ? { focusHabits } : {}),
    interests,
    readingLevel,
    message: params.message
  };
  if (params.currentHabit) {
    payload.currentHabit = params.currentHabit;
  }
  return payload;
}

/**
 * Service to call server-side Firebase Cloud Functions powered by Gemini 3.7 Flash (@google/genai).
 */
class CloudFunctionsService {
  constructor() {
    this._functionsLoaded = false;
    this._functionsInstance = null;
    this._httpsCallable = null;
    this.callableFactory = null;
    this.ensureAuthReady = ensureAuthReady;
    this.getFirebaseFunctions = getFirebaseFunctions;
  }

  get functionsInstance() {
    return this._functionsInstance;
  }

  set functionsInstance(value) {
    this._functionsInstance = value;
    this._functionsLoaded = true;
  }

  // Loads the Functions SDK on first use. A failed load (offline before the chunk was
  // ever cached) returns null so callers take their offline fallback, and is retried
  // on the next call instead of being remembered.
  async _getCallable(name) {
    if (this._functionsInstance && typeof this.callableFactory === 'function') {
      return this.callableFactory(this._functionsInstance, name);
    }
    try {
      if (!this._functionsLoaded) {
        const [fnInstance, fnMod] = await Promise.all([
          this.getFirebaseFunctions(),
          import("firebase/functions")
        ]);
        this._httpsCallable = fnMod?.httpsCallable || null;
        if (fnInstance) {
          this._functionsInstance = fnInstance;
          this._functionsLoaded = true;
        }
      } else if (this._functionsInstance && !this._httpsCallable) {
        const fnMod = await import("firebase/functions");
        this._httpsCallable = fnMod?.httpsCallable || null;
      }
    } catch (err) {
      console.warn("Cloud Functions SDK unavailable (offline mode):", err?.message || err);
      const safeName = /^[A-Za-z0-9_-]{1,48}$/.test(String(name || '')) ? name : 'unknown';
      reportError(err, { service: 'cloudFunctionsService', op: `getCallable.${safeName}`, severity: 'warning', code: err?.code });
      return null;
    }
    if (!this._functionsInstance || typeof this._httpsCallable !== 'function') {
      return null;
    }
    return this._httpsCallable(this._functionsInstance, name);
  }

  /**
   * Interact with the child's pet companion.
   * @param {Object} params
   * @param {string} [params.householdCode]
   * @param {string} [params.petId]
   * @param {string} [params.petName]
   * @param {string} params.message
   * @param {string} [params.heroId]
   * @param {string} [params.childName]
   * @param {string} [params.heroName]
   * @param {string} [params.ageTier]
   * @param {number} [params.clientHour]
   * @param {number} [params.timezoneOffsetMinutes]
   * @param {string[]} [params.avoidTopics]
   * @param {string[]} [params.focusHabits]
   * @param {string[]} [params.interests]
   * @param {string} [params.readingLevel]
   * @param {string} [params.currentHabit]
   * @returns {Promise<{reply: string, petName?: string, safetyEvents?: Array<Object>, blocked?: boolean, offline?: boolean, fallback?: boolean}>}
   */
  async chatWithPet(params = {}) {
    const payload = buildChatWithPetPayload(params);
    const fallbackPetName = params.petName || store.getActivePet?.()?.name || "Hero Pet";

    const callable = payload.householdCode ? await this._getCallable("chatWithPet") : null;
    if (!callable || !payload.householdCode) {
      return {
        reply: `*${fallbackPetName} gives a warm happy purr!* (Offline mode)`,
        petName: fallbackPetName,
        timestamp: new Date().toISOString(),
        offline: true,
        fallback: true
      };
    }

    try {
      const user = (await this.ensureAuthReady?.()) || auth?.currentUser || null;
      if (auth && !user && !auth.currentUser) {
        throw new Error("Firebase auth required for chatWithPet");
      }
      const result = await callable({ ...payload, _trace: createCallableTracePayload() });
      const rawData = result?.data || {};
      logServerSafetyEvents(rawData.safetyEvents, payload.heroId);
      // Checked again here so a reply from any version of the function is safe to show and speak.
      const safe = guardReplyText(rawData.reply, {
        petName: rawData.petName || fallbackPetName,
        childName: payload.childName,
        heroId: payload.heroId
      });
      const response = { ...rawData, reply: safe.text, blocked: safe.blocked };
      if (safe.blocked) delete response.awardedHabit;
      return response;
    } catch (err) {
      console.warn("Cloud function chatWithPet error, falling back:", err);
      reportError(err, { service: 'cloudFunctionsService', op: 'chatWithPet', severity: 'warning', code: err?.code });
      return {
        reply: `*${fallbackPetName} bounces enthusiastically!* "Let's go on an adventure!"`,
        petName: fallbackPetName,
        timestamp: new Date().toISOString(),
        fallback: true
      };
    }
  }

  /**
   * Verify chore completion using the AI Chore Supervisor subagent.
   * Throws on unavailable Functions or backend errors so callers can apply their
   * own fallback policy (e.g. quest reward fallback in DashboardView or unverified
   * manual-review payload in aiVisionChoreService).
   * @param {Object} params
   * @param {string} [params.heroId]
   * @param {string} [params.taskId]
   * @param {string} [params.taskTitle]
   * @param {number} [params.childAge]
   * @param {string} [params.petId]
   * @param {string} [params.evidenceText]
   * @param {string} [params.evidenceImageBase64]
   * @returns {Promise<{verified: boolean, confidenceScore: number, feedbackForKid: string, parentRecommendation: string, xpEarned: number, coinsEarned: number, badgeEarned?: string}>}
   */
  async verifyChoreSubmission(params) {
    const callable = await this._getCallable("verifyChoreSubmission");
    if (!callable) {
      throw new Error("Cloud function verifyChoreSubmission unavailable (offline mode)");
    }

    try {
      await ensureAuthReady();
      const resolvedHouseholdCode = params?.householdCode || getActiveHouseholdCode();
      const result = await callable({
        ...(params && typeof params === "object" ? params : {}),
        ...(resolvedHouseholdCode ? { householdCode: resolvedHouseholdCode } : {}),
        _trace: createCallableTracePayload()
      });
      return result.data;
    } catch (err) {
      console.error("Cloud function verifyChoreSubmission error:", {
        code: err?.code,
        message: err?.message,
        details: err?.details
      });
      reportError(err, { service: 'cloudFunctionsService', op: 'verifyChoreSubmission', severity: 'error', code: err?.code });
      throw err;
    }
  }

  /**
   * Fetch AI-generated parent insights for the household.
   * @param {Object} params
   * @param {string} [params.householdCode]
   * @param {string} [params.householdName]
   * @param {string} [params.weekLabel]
   * @param {Array} [params.heroes]
   * @param {number} [params.completedHabitsCount]
   * @param {number} [params.pendingApprovalsCount]
   * @param {Object} [params.metricsSummary]
   * @returns {Promise<{household: string, insights: Object, generatedAt: string}>}
   */
  async getParentInsights(params) {
    const callable = await this._getCallable("getParentInsights");
    if (!callable) {
      throw new Error("Parent insights service is currently unavailable.");
    }

    try {
      await this.ensureAuthReady?.();
      const resolvedHouseholdCode = params?.householdCode || getActiveHouseholdCode();
      const result = await callable({
        ...(params && typeof params === "object" ? params : {}),
        ...(resolvedHouseholdCode ? { householdCode: resolvedHouseholdCode } : {}),
        _trace: createCallableTracePayload()
      });
      return result.data;
    } catch (err) {
      console.warn("Cloud function getParentInsights error:", err);
      reportError(err, { service: 'cloudFunctionsService', op: 'getParentInsights', severity: 'error', code: err?.code });
      throw err;
    }
  }

  /**
   * Update parental settings and restrictions for the child's companion.
   * @param {Object} params
   * @param {string} params.householdCode
   * @param {string} params.heroId
   * @param {Object} params.settings
   * @returns {Promise<{status: string, updated: Object}>}
   */
  async updateCompanionSettings({ householdCode, heroId, settings }) {
    const callable = await this._getCallable("updateCompanionSettings");
    if (!callable) {
      return { status: "offline", updated: settings };
    }
    try {
      const result = await callable({ householdCode, heroId, settings, _trace: createCallableTracePayload() });
      return result.data;
    } catch (err) {
      console.warn("Cloud function updateCompanionSettings notice, falling back:", err);
      reportError(err, { service: 'cloudFunctionsService', op: 'updateCompanionSettings', severity: 'warning', code: err?.code });
      return { status: "local", updated: settings };
    }
  }
  /**
   * Autonomous Quest Generation via Gemini 3.7 Flash SDK subagent.
   * Dynamically generates personalized micro-quests based on child age tier, pet archetype,
   * time phase, focus areas, learning gaps, and hero-filtered habit history.
   * @param {Object} params
   * @param {string} [params.heroId]
   * @param {string} [params.heroName]
   * @param {string} [params.childName]
   * @param {number} [params.childAge]
   * @param {string} [params.ageTier]
   * @param {string} [params.petId]
   * @param {string} [params.petName]
   * @param {string} [params.petArchetype]
   * @param {Array<string>} [params.completedHabits]
   * @param {Array<string>} [params.completedTaskIds]
   * @param {Array<string>} [params.focusAreas]
   * @param {Array<string>} [params.learningGaps]
   * @param {string} [params.timePhase]
   * @param {Object} [options]
   * @param {Function} [options.callableFn]
   * @returns {Promise<{success: boolean, source: string, quests: Array<Object>, generatedAt: string}>}
   */
  async generateDailyMicroQuests(params = {}, options = {}) {
    const buildOfflineResult = () => {
      const hasJourneyContext =
        (Array.isArray(params?.completedHabits) && params.completedHabits.length > 0) ||
        (Array.isArray(params?.completedTaskIds) && params.completedTaskIds.length > 0) ||
        Boolean(params?.petArchetype) ||
        Boolean(params?.timePhase);
      if (hasJourneyContext) {
        return generateOfflineMicroQuests(params);
      }
      const canonical = buildFallbackMicroQuests(params);
      return {
        ...canonical,
        source: "offline",
        quests: (canonical.quests || []).map((q) => ({ ...q, source: "offline" }))
      };
    };

    const callable = options?.callableFn || (await this._getCallable("generateDailyMicroQuests"));
    if (!callable) {
      return buildOfflineResult();
    }

    try {
      if (!options?.callableFn) {
        await ensureAuthReady();
      }
      const resolvedHouseholdCode = params?.householdCode || getActiveHouseholdCode();
      const result = await callable({
        ...(params && typeof params === "object" ? params : {}),
        ...(resolvedHouseholdCode ? { householdCode: resolvedHouseholdCode } : {}),
        _trace: createCallableTracePayload()
      });
      const data = result?.data || result || {};
      if (Array.isArray(data.quests) && data.quests.length > 0) {
        const source = data.source || "cloud";
        return {
          ...data,
          success: data.success !== false,
          source,
          quests: data.quests.map((q) => ({ ...q, source: q.source || source })),
          generatedAt: data.generatedAt || new Date().toISOString()
        };
      }
      return buildOfflineResult();
    } catch (err) {
      console.warn("Cloud function generateDailyMicroQuests error, falling back:", err);
      reportError(err, { service: 'cloudFunctionsService', op: 'generateDailyMicroQuests', severity: 'warning', code: err?.code });
      return buildOfflineResult();
    }
  }
}

export const cloudFunctionsService = new CloudFunctionsService();
export const cloudFunctions = cloudFunctionsService;

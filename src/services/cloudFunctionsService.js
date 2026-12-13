import { httpsCallable } from "firebase/functions";
import { guardReplyText, householdAvoidTopics, logServerSafetyEvents } from './companionSafety.js';
import { auth, ensureAuthReady, functions } from "../config/firebase.js";
import { store } from "../state/store.js";
import { buildFallbackMicroQuests } from "../../shared/fallbackMicroQuests.js";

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
 * timezoneOffsetMinutes, avoidTopics, and message).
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

  const payload = {
    householdCode,
    heroId,
    petId,
    childName,
    heroName: childName,
    ageTier,
    clientHour,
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
    this.functionsInstance = functions;
    this.callableFactory = httpsCallable;
    this.ensureAuthReady = ensureAuthReady;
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

    if (!this.functionsInstance || !payload.householdCode) {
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
      const callable = this.callableFactory(this.functionsInstance, "chatWithPet");
      const result = await callable(payload);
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
    if (!this.functionsInstance) {
      throw new Error("Cloud function verifyChoreSubmission unavailable (offline mode)");
    }

    try {
      await ensureAuthReady();
      const resolvedHouseholdCode = params?.householdCode || getActiveHouseholdCode();
      const callable = httpsCallable(this.functionsInstance, "verifyChoreSubmission");
      const result = await callable({
        ...params,
        ...(resolvedHouseholdCode ? { householdCode: resolvedHouseholdCode } : {})
      });
      return result.data;
    } catch (err) {
      console.error("Cloud function verifyChoreSubmission error:", {
        code: err?.code,
        message: err?.message,
        details: err?.details
      });
      throw err;
    }
  }

  /**
   * Fetch AI-generated parent insights for the household.
   * @param {Object} params
   * @param {string} [params.householdName]
   * @param {Array} [params.heroes]
   * @param {number} [params.completedHabitsCount]
   * @param {number} [params.pendingApprovalsCount]
   * @returns {Promise<{household: string, insights: Object, generatedAt: string}>}
   */
  async getParentInsights(params) {
    if (!this.functionsInstance) {
      return {
        household: params.householdName || "The Hero Family",
        insights: {
          executiveSummary: "Your household is showing wonderful consistency with daily routines!",
          praiseHighlights: ["Consistent morning routine completion", "Proactive quest participation"],
          parentTips: ["Acknowledge effort and consistency", "Offer choice between two positive rewards"],
          recommendedReward: "Family picnic or special reading night"
        },
        generatedAt: new Date().toISOString()
      };
    }

    try {
      const callable = httpsCallable(this.functionsInstance, "getParentInsights");
      const result = await callable(params);
      return result.data;
    } catch (err) {
      console.warn("Cloud function getParentInsights error, falling back:", err);
      return {
        household: params.householdName || "The Hero Family",
        insights: {
          executiveSummary: "Your little heroes are steadily building life-long positive habits.",
          praiseHighlights: ["Great momentum across core tasks"],
          parentTips: ["Celebrate small steps forward together"],
          recommendedReward: "Special weekend family outing"
        },
        generatedAt: new Date().toISOString()
      };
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
    if (!this.functionsInstance) {
      return { status: "offline", updated: settings };
    }
    try {
      const callable = httpsCallable(this.functionsInstance, "updateCompanionSettings");
      const result = await callable({ householdCode, heroId, settings });
      return result.data;
    } catch (err) {
      console.warn("Cloud function updateCompanionSettings notice, falling back:", err);
      return { status: "local", updated: settings };
    }
  }

  /**
   * Autonomous Quest Generation via Gemini 2.5 Flash SDK subagent.
   * Dynamically generates personalized micro-quests based on child age tier and habit history.
   * @param {Object} params
   * @param {string} [params.heroId]
   * @param {string} [params.heroName]
   * @param {number} [params.childAge]
   * @param {string} [params.ageTier]
   * @param {string} [params.petId]
   * @param {Array<string>} [params.completedHabits]
   * @returns {Promise<{success: boolean, quests: Array<Object>, generatedAt: string}>}
   */
  async generateDailyMicroQuests(params = {}) {
    if (!this.functionsInstance) {
      return buildFallbackMicroQuests(params);
    }

    try {
      await ensureAuthReady();
      const resolvedHouseholdCode = params?.householdCode || getActiveHouseholdCode();
      const callable = httpsCallable(this.functionsInstance, "generateDailyMicroQuests");
      const result = await callable({
        ...params,
        ...(resolvedHouseholdCode ? { householdCode: resolvedHouseholdCode } : {})
      });
      return result.data;
    } catch (err) {
      console.warn("Cloud function generateDailyMicroQuests error, falling back:", err);
      return buildFallbackMicroQuests(params);
    }
  }
}

export const cloudFunctionsService = new CloudFunctionsService();
export const cloudFunctions = cloudFunctionsService;

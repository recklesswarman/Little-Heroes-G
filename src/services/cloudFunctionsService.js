import { guardReplyText, householdAvoidTopics, logServerSafetyEvents } from './companionSafety.js';
import * as firebaseConfigMod from "../config/firebase.js";
import { ensureAuthReady } from "../config/firebase.js";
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
 * Service to call server-side Firebase Cloud Functions powered by Gemini 3.7 Flash (@google/genai).
 */
class CloudFunctionsService {
  constructor() {
    this._functionsInstance = firebaseConfigMod.functions || null;
    this._functionsExplicitlyCleared = false;
  }

  get functionsInstance() {
    return this._functionsInstance;
  }

  set functionsInstance(value) {
    this._functionsInstance = value;
    this._functionsExplicitlyCleared = value === null;
  }

  async _getCallable(name) {
    if (!firebaseConfigMod.isFirebaseAvailable || this._functionsExplicitlyCleared) return null;
    if (!this._functionsInstance) {
      this._functionsInstance = typeof firebaseConfigMod.getFunctionsAsync === 'function'
        ? await firebaseConfigMod.getFunctionsAsync()
        : (firebaseConfigMod.functions || null);
    }
    if (!this._functionsInstance) return null;
    const { httpsCallable } = await import("firebase/functions");
    return httpsCallable(this._functionsInstance, name);
  }

  /**
   * Interact with the child's pet companion.
   * @param {Object} params
   * @param {string} params.petId - "rex" | "bella" | "barnaby" | "pip"
   * @param {string} params.petName
   * @param {string} params.message
   * @param {Object} [params.petStats]
   * @param {number} [params.childAge]
   * @returns {Promise<{reply: string, petName: string, timestamp: string}>}
   */
  async chatWithPet({ petId, petName, message, petStats, childAge, heroId, householdCode, focusHabits, interests, readingLevel }) {
    const resolvedHouseholdCode = String(householdCode || store.getState?.()?.household?.syncCode || "").trim().toUpperCase();
    const callable = resolvedHouseholdCode ? await this._getCallable("chatWithPet") : null;
    if (!callable || !resolvedHouseholdCode) {
      return {
        reply: `*${petName || "Your pet"} gives a warm happy purr!* (Offline mode)`,
        petName: petName || "Hero Pet",
        timestamp: new Date().toISOString()
      };
    }

    try {
      const auth = firebaseConfigMod.auth;
      const user = (await firebaseConfigMod.ensureAuthReady?.()) || auth?.currentUser || null;
      if (auth && !user && !auth.currentUser) {
        throw new Error("Firebase auth required for chatWithPet");
      }
      const result = await callable({
        householdCode: resolvedHouseholdCode,
        petId,
        petName,
        message,
        petStats,
        childAge,
        heroId,
        focusHabits,
        interests,
        readingLevel,
        avoidTopics: householdAvoidTopics()
      });
      logServerSafetyEvents(result.data?.safetyEvents);
      // Checked again here so a reply from any version of the function is safe to show and speak.
      return { ...result.data, reply: guardReplyText(result.data?.reply, { petName }).text };
    } catch (err) {
      console.warn("Cloud function chatWithPet error, falling back:", err);
      return {
        reply: `*${petName || "Your pet"} bounces enthusiastically!* "Let's go on an adventure!"`,
        petName: petName || "Hero Pet",
        timestamp: new Date().toISOString()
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
    if (!firebaseConfigMod.isFirebaseAvailable || this._functionsExplicitlyCleared) {
      throw new Error("Cloud function verifyChoreSubmission unavailable (offline mode)");
    }

    try {
      await ensureAuthReady();
      const callable = await this._getCallable("verifyChoreSubmission");
      if (!callable) {
        throw new Error("Cloud function verifyChoreSubmission unavailable (offline mode)");
      }
      const resolvedHouseholdCode = params?.householdCode || getActiveHouseholdCode();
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
    const callable = await this._getCallable("getParentInsights");
    if (!callable) {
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
    const callable = await this._getCallable("updateCompanionSettings");
    if (!callable) {
      return { status: "offline", updated: settings };
    }
    try {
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
    if (!firebaseConfigMod.isFirebaseAvailable || this._functionsExplicitlyCleared) {
      return buildFallbackMicroQuests(params);
    }

    try {
      await ensureAuthReady();
      const callable = await this._getCallable("generateDailyMicroQuests");
      if (!callable) {
        return buildFallbackMicroQuests(params);
      }
      const resolvedHouseholdCode = params?.householdCode || getActiveHouseholdCode();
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

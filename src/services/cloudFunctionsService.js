import { guardReplyText, householdAvoidTopics, logServerSafetyEvents } from './companionSafety.js';
import { auth, ensureAuthReady, getFirebaseFunctions } from "../config/firebase.js";
import { store } from "../state/store.js";
import { buildFallbackMicroQuests } from "../../shared/fallbackMicroQuests.js";
import { generateOfflineMicroQuests } from "./journeyCoordinator.js";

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
    this._functionsLoaded = false;
    this._functionsInstance = null;
    this._httpsCallable = null;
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
    try {
      if (!this._functionsLoaded) {
        const [fnInstance, fnMod] = await Promise.all([
          getFirebaseFunctions(),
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
   * @param {string} params.petId - "rex" | "bella" | "barnaby" | "pip"
   * @param {string} params.petName
   * @param {string} params.message
   * @param {Object} [params.petStats]
   * @param {number} [params.childAge]
   * @returns {Promise<{reply: string, petName: string, timestamp: string}>}
   */
  async chatWithPet({ petId, petName, message, petStats, childAge, heroId, householdCode, focusHabits, interests, readingLevel }) {
    const resolvedHouseholdCode = String(householdCode || store.getState?.()?.household?.syncCode || "").trim().toUpperCase();
    const callable = await this._getCallable("chatWithPet");
    if (!callable || !resolvedHouseholdCode) {
      return {
        reply: `*${petName || "Your pet"} gives a warm happy purr!* (Offline mode)`,
        petName: petName || "Hero Pet",
        timestamp: new Date().toISOString()
      };
    }

    try {
      const user = (await ensureAuthReady?.()) || auth?.currentUser || null;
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
    const callable = await this._getCallable("verifyChoreSubmission");
    if (!callable) {
      throw new Error("Cloud function verifyChoreSubmission unavailable (offline mode)");
    }

    try {
      await ensureAuthReady();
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
        ...params,
        ...(resolvedHouseholdCode ? { householdCode: resolvedHouseholdCode } : {})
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
      return buildOfflineResult();
    }
  }
}

export const cloudFunctionsService = new CloudFunctionsService();
export const cloudFunctions = cloudFunctionsService;

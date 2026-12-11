import { httpsCallable } from "firebase/functions";
import { guardReplyText, householdAvoidTopics, logServerSafetyEvents } from './companionSafety.js';
import { auth, ensureAuthReady, functions } from "../config/firebase.js";
import { store } from "../state/store.js";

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
   * @param {Object} params
   * @param {string} params.taskId
   * @param {string} params.taskTitle
   * @param {string} [params.heroName]
   * @param {number} [params.childAge]
   * @param {string} [params.evidenceText]
   * @param {string} [params.evidenceImageBase64]
   * @returns {Promise<{verified: boolean, confidenceScore: number, feedbackForKid: string, parentRecommendation: string, badgeEarned?: string}>}
   */
  async verifyChoreSubmission(params) {
    if (!this.functionsInstance) {
      return {
        verified: false,
        confidenceScore: 0,
        feedbackForKid: `Nice work on "${params.taskTitle}", ${params.heroName || "Little Hero"}! Rex will check with a grown-up!`,
        parentRecommendation: "AI verification unavailable (offline mode) -- please review manually.",
        badgeEarned: undefined
      };
    }

    try {
      const callable = httpsCallable(this.functionsInstance, "verifyChoreSubmission");
      const result = await callable(params);
      return result.data;
    } catch (err) {
      console.warn("Cloud function verifyChoreSubmission error, falling back:", err);
      return {
        verified: false,
        confidenceScore: 0,
        feedbackForKid: `Great work on "${params.taskTitle}"! Rex will check with a grown-up!`,
        parentRecommendation: "AI verification unavailable (connection error) -- please review manually.",
        badgeEarned: undefined
      };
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
      return {
        success: true,
        quests: [
          {
            id: `ai_quest_water_${Date.now()}`,
            title: "Hydration Hero Checkpoint",
            description: "Drink a full fresh cup of cool water to supercharge your hero energy!",
            category: "active",
            timeWindow: "Anytime",
            targetAction: "Drink water",
            coinReward: 25,
            pointReward: 10,
            xpReward: 35,
            petCheer: "*Splish splash!* High five for drinking water!",
            icon: "local_drink"
          },
          {
            id: `ai_quest_toys_${Date.now()}`,
            title: "Toy Chest Speed Clear",
            description: "Put away 5 toys or blocks neatly into the hero toy bin!",
            category: "afternoon",
            timeWindow: "Afternoon",
            targetAction: "Clean toys",
            coinReward: 30,
            pointReward: 15,
            xpReward: 40,
            petCheer: "*Happy stomp!* The playroom looks amazing!",
            icon: "toys"
          },
          {
            id: `ai_quest_story_${Date.now()}`,
            title: "Storybook Scholar",
            description: "Flip through a favorite hero book and discover 3 colorful pictures!",
            category: "learning",
            timeWindow: "Evening",
            targetAction: "Read book",
            coinReward: 35,
            pointReward: 20,
            xpReward: 45,
            petCheer: "*Flap flap!* Reading makes your brain so strong!",
            icon: "menu_book"
          }
        ],
        generatedAt: new Date().toISOString()
      };
    }

    try {
      const callable = httpsCallable(this.functionsInstance, "generateDailyMicroQuests");
      const result = await callable(params);
      return result.data;
    } catch (err) {
      console.warn("Cloud function generateDailyMicroQuests error, falling back:", err);
      return {
        success: true,
        quests: [
          {
            id: `ai_quest_water_${Date.now()}`,
            title: "Hydration Hero Checkpoint",
            description: "Drink a full fresh cup of cool water to supercharge your hero energy!",
            category: "active",
            timeWindow: "Anytime",
            targetAction: "Drink water",
            coinReward: 25,
            pointReward: 10,
            xpReward: 35,
            petCheer: "*Splish splash!* High five for drinking water!",
            icon: "local_drink"
          },
          {
            id: `ai_quest_toys_${Date.now()}`,
            title: "Toy Chest Speed Clear",
            description: "Put away 5 toys or blocks neatly into the hero toy bin!",
            category: "afternoon",
            timeWindow: "Afternoon",
            targetAction: "Clean toys",
            coinReward: 30,
            pointReward: 15,
            xpReward: 40,
            petCheer: "*Happy stomp!* The playroom looks amazing!",
            icon: "toys"
          }
        ],
        generatedAt: new Date().toISOString()
      };
    }
  }
}

export const cloudFunctionsService = new CloudFunctionsService();
export const cloudFunctions = cloudFunctionsService;

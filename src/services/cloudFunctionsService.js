import { guardReplyText, householdAvoidTopics, logServerSafetyEvents } from './companionSafety.js';
import { auth, ensureAuthReady, getFirebaseFunctions } from "../config/firebase.js";
import { store } from "../state/store.js";

/**
 * Service to call server-side Firebase Cloud Functions powered by Gemini 3.7 Flash (@google/genai).
 */
class CloudFunctionsService {
  constructor() {
    this.functionsInstance = null;
    this._httpsCallable = null;
  }

  async _getCallable(name) {
    if (!this.functionsInstance || !this._httpsCallable) {
      const [fnInstance, fnMod] = await Promise.all([
        getFirebaseFunctions(),
        import("firebase/functions")
      ]);
      this.functionsInstance = fnInstance;
      this._httpsCallable = fnMod?.httpsCallable || null;
    }
    if (!this.functionsInstance || typeof this._httpsCallable !== 'function') {
      return null;
    }
    return this._httpsCallable(this.functionsInstance, name);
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
  async chatWithPet({ petId, petName, message, petStats, childAge, heroId, householdCode }) {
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
    const callable = await this._getCallable("verifyChoreSubmission");
    if (!callable) {
      return {
        verified: false,
        confidenceScore: 0,
        feedbackForKid: `Nice work on "${params.taskTitle}", ${params.heroName || "Little Hero"}! Rex will check with a grown-up!`,
        parentRecommendation: "AI verification unavailable (offline mode) -- please review manually.",
        badgeEarned: undefined
      };
    }

    try {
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
    const callable = await this._getCallable("generateDailyMicroQuests");
    if (!callable) {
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

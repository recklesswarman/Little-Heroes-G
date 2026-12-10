import { httpsCallable } from "firebase/functions";
import { guardReplyText, householdAvoidTopics, logServerSafetyEvents } from './companionSafety.js';
import { functions } from "../config/firebase.js";

/**
 * Service to call server-side Firebase Cloud Functions powered by Gemini 3.7 Flash (@google/genai).
 */
class CloudFunctionsService {
  constructor() {
    this.functionsInstance = functions;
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
  async chatWithPet({ petId, petName, message, petStats, childAge, heroId }) {
    if (!this.functionsInstance) {
      return {
        reply: `*${petName || "Your pet"} gives a warm happy purr!* (Offline mode)`,
        petName: petName || "Hero Pet",
        timestamp: new Date().toISOString()
      };
    }

    try {
      const callable = httpsCallable(this.functionsInstance, "chatWithPet");
      const result = await callable({ petId, petName, message, petStats, childAge, heroId, avoidTopics: householdAvoidTopics() });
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
   * @param {string} params.heroId
   * @param {Object} params.settings
   * @returns {Promise<{status: string, updated: Object}>}
   */
  async updateCompanionSettings({ heroId, settings }) {
    if (!this.functionsInstance) {
      return { status: "offline", updated: settings };
    }
    try {
      const callable = httpsCallable(this.functionsInstance, "updateCompanionSettings");
      const result = await callable({ heroId, settings });
      return result.data;
    } catch (err) {
      console.warn("Cloud function updateCompanionSettings notice, falling back:", err);
      return { status: "local", updated: settings };
    }
  }
}

export const cloudFunctionsService = new CloudFunctionsService();
export const cloudFunctions = cloudFunctionsService;

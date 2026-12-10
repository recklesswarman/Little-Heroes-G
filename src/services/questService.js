import { getFunctions, httpsCallable } from "firebase/functions";
import { app, functions as existingFunctions } from "../config/firebase.js";
import { generateOfflineMicroQuests } from "./journeyCoordinator.js";

const functions = existingFunctions || (app ? getFunctions(app, "us-central1") : getFunctions());

/**
 * Submits a daily habit or chore quest to the AI Quest Arbiter Subagent for multimodal verification.
 * @param {string} heroId
 * @param {string} questTitle
 * @param {string} [childNotes=""]
 * @param {string|null} [photoBase64=null]
 * @returns {Promise<{approved: boolean, reasoning: string, xpEarned: number, coinsEarned: number, petReaction: string}>}
 */
export async function submitDailyQuest(heroId, questTitle, childNotes = "", photoBase64 = null) {
  try {
    const verifyFn = httpsCallable(functions, "verifyChoreSubmission");
    const result = await verifyFn({
      heroId,
      questTitle,
      childNotes,
      photoBase64
    });

    return result.data; // Returns { approved, reasoning, xpEarned, coinsEarned, petReaction }
  } catch (err) {
    console.error("Quest evaluation subagent cloud call error [verifyChoreSubmission]:", {
      code: err?.code,
      message: err?.message,
      details: err?.details,
      region: "us-central1"
    });
    // Do NOT fabricate a fake "verified" result here -- let the caller
    // fall back to the quest's own defined reward instead of inventing an
    // AI approval that never happened.
    throw err;
  }
}

/**
 * Dynamically generates personalized daily micro-quests based on child age tier and completed habits.
 * @param {Object} params
 * @param {string} [params.heroId]
 * @param {string} [params.heroName]
 * @param {number} [params.childAge]
 * @param {string} [params.ageTier]
 * @param {string} [params.petId]
 * @param {Array<string>} [params.completedHabits]
 * @returns {Promise<{success: boolean, quests: Array<Object>}>}
 */
export async function requestAutonomousMicroQuests(params = {}, options = {}) {
  try {
    const generateFn = typeof options.callableFn === "function"
      ? options.callableFn
      : httpsCallable(functions, "generateDailyMicroQuests");
    const result = await generateFn(params);
    const data = result?.data || {};
    const source = data.source || "cloud";
    const quests = Array.isArray(data.quests)
      ? data.quests.map((q) => ({ ...q, source: q.source || source }))
      : [];
    if (quests.length > 0) {
      return {
        ...data,
        success: true,
        source,
        quests
      };
    }
    return generateOfflineMicroQuests(params);
  } catch (err) {
    console.error("Autonomous micro-quest generation error [generateDailyMicroQuests]:", {
      code: err?.code,
      message: err?.message,
      details: err?.details,
      region: "us-central1"
    });
    return generateOfflineMicroQuests(params);
  }
}

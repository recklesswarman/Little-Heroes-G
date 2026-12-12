/**
 * Canonical fallback daily micro-quests shared between frontend
 * (src/services/cloudFunctionsService.js) and Firebase Cloud Functions
 * (functions/src/subagents.ts via synced copy functions/src/fallbackMicroQuests.js).
 *
 * After editing this file, sync the Functions copy with:
 *   node scripts/sync-fallback-micro-quests.mjs
 */

/**
 * @typedef {Object} FallbackMicroQuestParams
 * @property {string} [ageTier]
 * @property {number} [childAge]
 */

/**
 * @typedef {Object} FallbackMicroQuest
 * @property {string} id
 * @property {string} title
 * @property {string} description
 * @property {string} category
 * @property {string} timeWindow
 * @property {string} targetAction
 * @property {number} coinReward
 * @property {number} pointReward
 * @property {number} xpReward
 * @property {string} petCheer
 * @property {string} icon
 */

/**
 * @param {FallbackMicroQuestParams} [params]
 * @returns {boolean}
 */
export function isToddlerProfile(params = {}) {
  const { ageTier, childAge } = params || {};
  if (ageTier === "toddler") return true;
  return typeof childAge === "number" && Number.isFinite(childAge) && childAge <= 4;
}

/**
 * @param {FallbackMicroQuestParams} [params]
 * @returns {{ success: boolean, quests: FallbackMicroQuest[], generatedAt: string }}
 */
export function buildFallbackMicroQuests(params = {}) {
  const isToddler = isToddlerProfile(params);
  const now = Date.now();
  return {
    success: true,
    quests: [
      {
        id: `ai_quest_water_${now}`,
        title: isToddler ? "Dino Water Splash!" : "Hydration Hero Checkpoint",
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
        id: `ai_quest_toys_${now}`,
        title: isToddler ? "5-Toy Tidy Race!" : "Toy Chest Speed Clear",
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
        id: `ai_quest_story_${now}`,
        title: isToddler ? "Picture Book Explorer" : "Storybook Scholar",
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
    generatedAt: new Date(now).toISOString()
  };
}

/**
 * shared/ledger/playRewards.js
 *
 * What play pays: quick games, big arcade games, map quizzes and Dino exercises.
 * The amounts live in code, so they work for a household whose reward_rules were
 * seeded before these activities reached the ledger. A rule a parent sets still wins,
 * and a rule that is turned off stays off.
 *
 * The app says what the kid won and each amount here is the most one play can pay.
 *   dailyCap      paid plays a day (0: no limit). Later plays pay nothing.
 *   dailyTokens   the most coins a day, counted in the wallet under dailyTokensKey.
 *   oncePerDay    each item pays once per kid per household day.
 */

// Kept in step with DINO_WORKOUTS in src/data/petsData.js by a test.
const DINO_EXERCISE_IDS = [
  "velociraptor_run",
  "stegosaurus_walks",
  "pterodactyl_takeoff",
  "trex_run",
  "compsognathus_prance",
  "brachiosaurus_stretch",
  "diplodocus",
  "spinosaurus_stretch"
];

// Quick games and big arcade games share one daily pot of coins. When it is empty a kid
// can play on, for fun. Map quizzes and exercises are not part of it.
export const GAME_COINS_A_DAY = 50;
export const GAME_COINS_KEY = "game_coins";
const gamePot = { dailyTokens: GAME_COINS_A_DAY, dailyTokensKey: GAME_COINS_KEY };

// The coins a day are the limit here, so rounds don't need one of their own.
const quickGame = (tokens) => ({ tokens, dailyCap: 0, ...gamePot });

const QUICK_GAMES = {
  treat_catcher: quickGame(200),
  memory_match: quickGame(25),
  color_dash: quickGame(65),
  echo_match: quickGame(56),
  disco_challenge: quickGame(30),
  disco_confetti: quickGame(5)
};

const ARCADE = { tokens: 15, sparks: 10, dailyCap: 20, ...gamePot };
const WORLD_MAP = { tokens: 25, xp: 20, dailyCap: 20 };
const DINO_EXERCISE = { tokens: 70, sparks: 20, petXp: 100, dailyCap: 0, oncePerDay: true };
// Hero XP the app gives outside any other activity, such as resting on HQ furniture.
const BONUS_XP = { xp: 40, dailyCap: 30 };

export function playRewardFor(activityType, activityId) {
  const id = String(activityId || "");
  switch (activityType) {
    case "dance_party": return Object.hasOwn(QUICK_GAMES, id) ? QUICK_GAMES[id] : null;
    case "arcade": return ARCADE;
    case "world_map": return WORLD_MAP;
    case "dino_workout": return DINO_EXERCISE_IDS.includes(id) ? DINO_EXERCISE : null;
    case "bonus_xp": return BONUS_XP;
    default: return null;
  }
}

/** True when a play can pay nothing more today. `count` reads the wallet's count for a key and the day. */
export function playIsSpent(play, activityType, count) {
  if (play.dailyCap > 0 && count(activityType).count >= play.dailyCap) return true;
  const onlyCoins = !play.xp && !play.sparks && !play.petXp;
  return Boolean(play.dailyTokens) && onlyCoins && count(play.dailyTokensKey).tokens >= play.dailyTokens;
}

function upTo(most, requested) {
  if (requested === undefined || requested === null) return most;
  const n = Math.trunc(Number(requested));
  return Number.isFinite(n) ? Math.min(most, Math.max(0, n)) : 0;
}

/** The reward rule for one play: what the app asked for, up to the most it can pay. */
export function playRewardRule(play, args = {}) {
  // Sparks and pet XP need a pet to go to. Without one the coins are still paid.
  const hasPet = args.petId !== undefined && args.petId !== null && String(args.petId) !== "";
  return {
    tokens: upTo(play.tokens ?? 0, args.requestedTokens),
    xp: upTo(play.xp ?? 0, args.requestedXp),
    sparks: hasPet ? upTo(play.sparks ?? 0, args.requestedSparks) : 0,
    petXp: hasPet ? upTo(play.petXp ?? 0, args.requestedPetXp) : 0,
    points: 0,
    dailyCap: play.dailyCap,
    ...(play.dailyTokens ? { dailyTokens: play.dailyTokens, dailyTokensKey: play.dailyTokensKey } : {}),
    maxBuffPercent: 0
  };
}

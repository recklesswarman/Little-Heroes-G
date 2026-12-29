// Shared ledger currency constants, counter accounts, transaction types, and integer guards.
// Pure ES module with zero Firebase imports.

export const CURRENCIES = Object.freeze({
  GOLD_POINTS: "GOLD_POINTS",
  HABIT_TOKENS: "HABIT_TOKENS",
  HERO_XP: "HERO_XP",
  PET_XP: "PET_XP",
  PET_SPARKS: "PET_SPARKS"
});

export const WALLET_CURRENCIES = Object.freeze([
  CURRENCIES.GOLD_POINTS,
  CURRENCIES.HABIT_TOKENS,
  CURRENCIES.HERO_XP
]);

export const PET_CURRENCIES = Object.freeze([
  CURRENCIES.PET_XP,
  CURRENCIES.PET_SPARKS
]);

export const ALL_CURRENCIES = Object.freeze([
  ...WALLET_CURRENCIES,
  ...PET_CURRENCIES
]);

export const COUNTER_ACCOUNTS = Object.freeze({
  TREASURY_MINT: "treasury_mint",
  OPENING_BALANCE: "opening_balance",
  SHOP_SINK: "shop_sink",
  REWARD_REDEMPTION_SINK: "reward_redemption_sink",
  PET_TRAINING_SINK: "pet_training_sink",
  SPARK_SINK: "spark_sink",
  CLAWBACK: "clawback",
  ADJUSTMENT: "adjustment"
});

export const TRANSACTION_TYPES = Object.freeze({
  EARN_ACTIVITY: "EARN_ACTIVITY",
  APPROVE_TASK_POINTS: "APPROVE_TASK_POINTS",
  REJECT_TASK_CLAWBACK: "REJECT_TASK_CLAWBACK",
  REWARD_REQUEST_HOLD: "REWARD_REQUEST_HOLD",
  REWARD_APPROVE_CAPTURE: "REWARD_APPROVE_CAPTURE",
  REWARD_REJECT_VOID: "REWARD_REJECT_VOID",
  SHOP_PURCHASE: "SHOP_PURCHASE",
  PET_XP_SPEND: "PET_XP_SPEND",
  SPARK_SPEND: "SPARK_SPEND",
  CONSUME: "CONSUME",
  GIFT_GRANT: "GIFT_GRANT",
  ITEM_REVOKE: "ITEM_REVOKE",
  PARENT_ADJUSTMENT: "PARENT_ADJUSTMENT",
  OPENING_BALANCE: "OPENING_BALANCE",
  // Written by scripts/ledger/backfill.mjs at cutover.
  BACKFILL: "BACKFILL",
  BACKFILL_LEGACY_AWARD: "BACKFILL_LEGACY_AWARD"
});

export const ONE_TIME_INVENTORY_KINDS = new Set([
  "digital_gear",
  "pet_gear",
  "studio_item",
  "theme",
  "pet",
  "hq_furniture",
  "badge"
]);

/**
 * Pet snacks the Shop sells next to gear (catalog kind "digital_gear") and how many
 * servings one buy gives. They get eaten, so a kid can buy them again and again.
 * The new ones (src/data/toyItems.js) all start with `toy3d_snack_` and give 3.
 */
export const SNACK_SERVINGS = Object.freeze({
  flame_kibble_bowl: 3,
  starlight_berry_pod: 5,
  jungle_honey_comb: 1,
  mega_bubble_soap: 4,
  food_starberry_bites: 3,
  glowing_moon_melon: 4,
  thunderclap_tonic: 3,
  seed26_snacks_rainbow_carrots: 3,
  seed26_snacks_blueberry_stack: 3,
  seed26_snacks_melon_moon: 3,
  seed26_snacks_banana: 3,
  seed26_snacks_broccoli: 3,
  seed26_snacks_grapes: 3,
  seed26_snacks_corn: 3
});

/** Servings one buy (or gift) of this item gives; 0 for things that aren't eaten. */
export function servingsPerBuy(itemId, catalogItem) {
  return catalogItem?.servingsPerPurchase
    ?? (Object.hasOwn(SNACK_SERVINGS, itemId) ? SNACK_SERVINGS[itemId] : String(itemId).startsWith('toy3d_snack_') ? 3 : 0);
}

export const PARENT_GRANT_REASONS = new Set([
  "parent_gift",
  "studio_crate",
  "parent_pet",
  "parent_edit"
]);

/** For the gift of a reached habit goal. In neither list, so no device can grant with it. */
export const HABIT_GOAL_REASON = "habit_goal";

export const MEMBER_GRANT_REASONS = new Set([
  "hq_milestone",
  "boss_trophy",
  "battle_badge",
  "expedition_drop",
  "starter_pet",
  "adopt",
  "egg_hatch"
]);

// What a kid's device may be granted for free, per reason. Anything paid in the
// catalog (under any kind) stays paid unless its catalog entry lists the reason
// in grantReasons.
export const MEMBER_GRANT_KINDS = Object.freeze({
  hq_milestone: new Set(["hq_furniture"]),
  boss_trophy: new Set(["badge", "trophy"]),
  battle_badge: new Set(["badge"]),
  expedition_drop: new Set(["pet_gear"]),
  starter_pet: new Set(["pet"]),
  adopt: new Set(["pet"]),
  egg_hatch: new Set(["pet"])
});

export const SPEND_REASONS = new Set([
  "pet_training_reset",
  "pet_evolution_spark_spend",
  "shop_spark_spend",
  "pet_ability_upgrade"
]);

export function isSafeInt(val) {
  return typeof val === "number" && Number.isSafeInteger(val);
}

export function assertSafeInt(val, label = "amount") {
  if (!isSafeInt(val)) {
    throw new Error(`Invalid integer for ${label}: ${String(val)}`);
  }
  return val;
}

export function assertNonNegInt(val, label = "amount") {
  assertSafeInt(val, label);
  if (val < 0) {
    throw new Error(`Negative integer not allowed for ${label}: ${val}`);
  }
  return val;
}

export function emptyDelta() {
  return {
    GOLD_POINTS: 0,
    HABIT_TOKENS: 0,
    HERO_XP: 0,
    PET_XP: 0,
    PET_SPARKS: 0
  };
}

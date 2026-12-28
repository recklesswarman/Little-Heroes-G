/** Pure: what the ledger pays for the chests and landmarks a parent put on the island. The ledger seed uses it too. */
const whole = (value, fallback = 0) => {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number >= 0 ? number : fallback;
};

/** The rule for one chest (`world_chest`) or landmark (`custom_landmark`). Its gold points wait for a parent. */
export function mapRewardRule(activityType, item) {
  const isChest = activityType === 'world_chest';
  // The same fallbacks as unlockParentWorldChest and interactWithCustomLandmark in the store.
  const tokens = isChest ? whole(item.rewardCoins) : whole(item.rewardCoins, 25) || 25;
  return {
    activityType,
    activityId: String(item.id),
    tokens,
    sparks: isChest ? whole(item.rewardSparks ?? 50) : whole(item.rewardSparks, 10) || 10,
    points: Math.round(tokens / 2),
    dailyCap: isChest ? 10 : 20
  };
}

/** The rules for everything on `worldAdventureMap`. */
export function mapRewardRules(worldAdventureMap) {
  const rulesOf = (activityType, items) => (Array.isArray(items) ? items : []).filter((item) => item?.id).map((item) => mapRewardRule(activityType, item));
  return [
    ...rulesOf('world_chest', worldAdventureMap?.parentHiddenChests),
    ...rulesOf('custom_landmark', worldAdventureMap?.customLandmarks)
  ];
}

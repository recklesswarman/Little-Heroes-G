/**
 * Lightweight weekly brushing challenge pool & resolver used by DashboardView and store.
 * Split out of hygieneBossesData.js so the cold-start Dashboard doesn't pull in the
 * full 23 KB boss & hazard catalog.
 */

export const WEEKLY_CHALLENGES_POOL = [
  {
    id: 'cinnamon_barrage',
    title: 'Cinnamon Barrage Week',
    description: 'Defeat 3 bosses firing Spicy Cinnamon Fireballs while keeping your Minty Shield ready!',
    modifierType: 'hazard_focus',
    modifierConfig: { forcedHazardId: 'cinnamon_fireballs', attackRateMult: 1.2 },
    targetCount: 3,
    rewardCoins: 75,
    rewardXp: 100,
    rewardSparks: 25
  },
  {
    id: 'sour_acid_storm',
    title: 'Sour Acid Storm',
    description: 'Cleanse 3 bosses while blocking Sour Apple Acid Drops with your frosty Minty Shield!',
    modifierType: 'hazard_focus',
    modifierConfig: { forcedHazardId: 'sour_apple_acid_drops', attackRateMult: 1.2 },
    targetCount: 3,
    rewardCoins: 80,
    rewardXp: 110,
    rewardSparks: 25
  },
  {
    id: 'sprite_swarm_blitz',
    title: 'Sweet Tooth Swarm Blitz',
    description: 'Clear Sweet Tooth Sprites cleanly across 3 brushing battles with zero sticky hits!',
    modifierType: 'sprite_swarm',
    modifierConfig: { extraSprites: 2, spriteSpeedMult: 1.15 },
    targetCount: 3,
    rewardCoins: 85,
    rewardXp: 115,
    rewardSparks: 30
  },
  {
    id: 'tartar_speed_scrub',
    title: 'Calcified Shell Breaker',
    description: 'Complete 2 battles with rapid scrubbing speed (85%+ cadence) to shatter tough boss shells!',
    modifierType: 'speed_scrub',
    modifierConfig: { minCadence: 85, bonusShellArmor: true },
    targetCount: 2,
    rewardCoins: 90,
    rewardXp: 120,
    rewardSparks: 30
  },
  {
    id: 'minty_shield_fortress',
    title: 'Minty Shield Fortress',
    description: 'Maintain high Minty Shield uptime across 3 full two-minute battles!',
    modifierType: 'shield_endurance',
    modifierConfig: { minShieldAbsorbs: 2 },
    targetCount: 3,
    rewardCoins: 80,
    rewardXp: 105,
    rewardSparks: 25
  },
  {
    id: 'foam_blast_sweep',
    title: 'Effervescent Foam Sweep',
    description: 'Unleash Minty Fresh Blast to sweep away hazards and finish 3 full brushing victories!',
    modifierType: 'foam_blast',
    modifierConfig: { foamChargeBonus: 1.15 },
    targetCount: 3,
    rewardCoins: 75,
    rewardXp: 100,
    rewardSparks: 25
  }
];

export function getCurrentWeeklyChallenge(now = new Date()) {
  const inputDate = now instanceof Date ? now : new Date(now);
  const safeDate = Number.isNaN(inputDate.getTime()) ? new Date() : inputDate;
  const utc = new Date(Date.UTC(safeDate.getUTCFullYear(), safeDate.getUTCMonth(), safeDate.getUTCDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const isoYear = utc.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const isoWeek = Math.ceil((((utc - yearStart) / 86400000) + 1) / 7);
  const weekKey = `${isoYear}-W${String(isoWeek).padStart(2, '0')}`;
  const index = Math.abs((isoYear * 53 + isoWeek)) % WEEKLY_CHALLENGES_POOL.length;
  const challenge = WEEKLY_CHALLENGES_POOL[index];
  return {
    weekKey,
    isoYear,
    isoWeek,
    challenge
  };
}

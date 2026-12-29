/**
 * src/state/workflows/battleWorkflow.js
 *
 * Deferred Toothbrush AR Battle completion workflow extracted from src/state/store.js.
 * Preloaded by src/views/viewRegistry.js when opening the `battle` route.
 */

import { Sound } from '../../audio/soundFacade.js';
import { safeConfetti } from '../../utils/safeConfetti.js';
import { speakCompanion } from '../../services/voiceFacade.js';
import { COINS } from '../../utils/userCopy.js';
import { getCurrentWeeklyChallenge } from '../../data/weeklyChallengesData.js';
import { generateId } from '../../utils/idGenerator.js';
import { getCatalog } from '../storeCatalogs.js';
import { GOLDEN_VILLAIN_BONUS_TOKENS, isGoldenVillain } from '../../../shared/ledger/goldenVillain.js';

const _getHygieneBosses = () => getCatalog('hygieneBosses')?.HYGIENE_BOSSES || [];
const getHygieneBoss = (id) => getCatalog('hygieneBosses')?.getHygieneBoss?.(id) || null;
const getTrophiesForDisplay = (state, progressionStats = null) =>
  getCatalog('heroHQ')?.getTrophiesForDisplay?.(state, progressionStats) || [];

function getLocalCalendarDateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getPreviousCalendarDateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const prev = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);
  return getLocalCalendarDateKey(prev);
}

// One-time bonus coins on the day a brushing streak first reaches each length.
export const BRUSH_STREAK_BONUSES = { 3: 25, 7: 60, 14: 125, 30: 300 };

/** Which brush a battle counts as now: 'morning_brush' or 'bedtime_brush'. */
export function getBrushSlot(store, bossId) {
  const chore = store.state.activeWaypointChoreKey;
  const aliases = chore ? store.getTaskAliasGroup(chore) : [];
  if (aliases.includes('brush_teeth_pm')) return 'bedtime_brush';
  if (aliases.includes('brush_teeth_am')) return 'morning_brush';
  return store.isNighttimeToothbrushBattle() || bossId === 'sugar_boss' || store.state.previousView === 'bedtime_story'
    ? 'bedtime_brush'
    : 'morning_brush';
}

const brushTaskId = (slot) => (slot === 'morning_brush' ? 'morning_brush' : 'brush_teeth_pm');

/**
 * True when this kid's brush already paid today, or waits for a parent. A brush pays at
 * most once per household day per kid: a repeat battle is recorded but earns nothing.
 */
export function isBrushPaidToday(store, heroId, slot) {
  const taskId = brushTaskId(slot);
  const hasPendingHabitBrush = (store.state.pendingApprovals || []).some(
    (r) => r.taskId === 'toothbrush_adventure_battle' && (!heroId || r.kidId === heroId) && r.status === 'pending' && !store.isEarlierBrushRequest(r)
  );
  return store.isTaskPendingApproval(taskId, heroId) || hasPendingHabitBrush || store.hasTaskPaidOutToday(taskId, heroId);
}

/** True when this brush meets a golden villain. The server works out the same answer. */
export function isGoldenBattle(store, slot) {
  return isGoldenVillain(store.householdDayKey(), slot);
}

/**
 * Two kids brushed together: pay the second kid exactly as if they had won their own
 * battle (coins, XP, sparks, and points sent to the parent), then come back to the first.
 * Returns the second kid's reward, or null.
 */
export function completeBattleForPartner(store, partnerId, slot, bossId, durationSec, avgCadence, combatStats) {
  const col = store.getBossColosseumState();
  const firstReward = col.victoryReward;
  const firstHeroId = store.getSelectedHero()?.id;
  if (!firstHeroId || partnerId === firstHeroId || !(store.state.heroes || []).some((h) => h?.id === partnerId)) return null;
  const firstRewardModal = store.state.rewardModal;
  try {
    store.switchHero(partnerId, { quiet: true });
    col.hasAwardedVictory = false;
    col.victoryReward = null;
    store.state.activeWaypointChoreKey = brushTaskId(slot);
    store.completeToothbrushBattle(bossId, durationSec, avgCadence, combatStats);
    return store.getBossColosseumState().victoryReward;
  } finally {
    store.switchHero(firstHeroId, { quiet: true });
    const after = store.getBossColosseumState();
    after.hasAwardedVictory = true;
    after.victoryReward = firstReward;
    after.isVictoryModalOpen = true;
    store.state.activeWaypointChoreKey = null;
    // The second kid's level-up card would congratulate the wrong kid.
    store.state.rewardModal = firstRewardModal;
  }
}

// TOOTHBRUSH AR BATTLE COMPLETION 2.0
export function completeToothbrushBattle(store, bossId = 'sugar_bandit', durationSec = 120, avgCadence = 85, combatStats = {}) {
  const col = store.getBossColosseumState();
  // Guard against duplicate reward minting
  if (col.hasAwardedVictory && col.victoryReward) {
    return col.victoryReward;
  }

  const stats = (combatStats && typeof combatStats === 'object') ? combatStats : {};
  const parentCustomBosses = store.state.parentCustomBosses || [];
  const customMatch = parentCustomBosses.find(b => b.id === bossId);
  const boss = customMatch || getHygieneBoss(bossId) || _getHygieneBosses()[0] || {
    id: bossId || 'sugar_bandit',
    name: 'The Sugar Bandit',
    cleansedTitle: 'Minty Bandit',
    rewardCoins: 50,
    rewardXP: 75,
    rewardSparks: 15,
    trophyId: `trophy_${bossId || 'sugar_bandit'}`,
    avatar: '🍬'
  };
  const currentHero = store.getSelectedHero() || store.state.selectedHero || (store.state.heroes && store.state.heroes[0]);
  if (currentHero) {
    store._ensureHeroHygieneFields(currentHero);
  }
  const heroId = currentHero?.id || store.getSelectedKidId() || 'hero_1';
  const heroInArray = (store.state.heroes || []).find((h) => h && h.id === heroId);
  if (heroInArray && heroInArray !== currentHero) {
    store._ensureHeroHygieneFields(heroInArray);
  }

  const nowDate = new Date();
  const nowIso = nowDate.toISOString();
  const todayStr = nowDate.toDateString();
  const todayKey = getLocalCalendarDateKey(nowDate);
  const yesterdayKey = getPreviousCalendarDateKey(nowDate);

  const baseCoins = boss.rewardCoins || 50;
  const baseXp = boss.rewardXP || 75;
  const baseSparks = boss.rewardSparks || 15;

  const activePet = store.getActivePet();
  const petId = String(
    currentHero?.activePetId ||
    (Array.isArray(currentHero?.unlockedPetIds) && currentHero.unlockedPetIds[0]) ||
    activePet?.id ||
    '1'
  );
  const petBuffs = store.getActivePetGearBuffs ? store.getActivePetGearBuffs(petId) : { damage_boost: 0, xp_boost: 0, coin_boost: 0 };

  const damageBonusCoins = petBuffs.damage_boost > 0 ? Math.ceil(baseCoins * (petBuffs.damage_boost / 100)) : 0;
  const coinsEarned = baseCoins + damageBonusCoins;
  const xpBonus = Math.ceil(baseXp * ((petBuffs.xp_boost || 0) + (store.getHeroGearXp?.(currentHero) || 0)) / 100);
  const xpEarned = baseXp + xpBonus;

  // Laser Toothbrush Shop Gear Buff (+30% boost)
  const heroGear = currentHero?.equippedGear || {};
  const hasLaserToothbrush = (Array.isArray(heroGear) && heroGear.includes('laser_toothbrush')) ||
                             (typeof heroGear === 'object' && Object.values(heroGear).includes('laser_toothbrush')) ||
                             (heroGear.weapon === 'laser_toothbrush') ||
                             (Array.isArray(currentHero?.inventory) && currentHero.inventory.includes('laser_toothbrush')) ||
                             (Array.isArray(store.state.inventory) && store.state.inventory.includes('laser_toothbrush'));
  const laserMult = hasLaserToothbrush ? 1.3 : 1.0;

  // Speed Scrub Multiplier (1x / 2x / 3x from combatStats or Tartar Tyrant thresholds)
  let speedScrubMult = 1;
  if (typeof stats.speedScrubMultiplier === 'number' && Number.isFinite(stats.speedScrubMultiplier)) {
    speedScrubMult = Math.max(1, Math.min(3, Math.round(stats.speedScrubMultiplier)));
  } else if (boss.armorShell?.speedScrubThresholds && typeof stats.speedScrubMs === 'number' && stats.speedScrubMs > 0) {
    const { tripleMs, doubleMs } = boss.armorShell.speedScrubThresholds;
    if (tripleMs && stats.speedScrubMs <= tripleMs) speedScrubMult = 3;
    else if (doubleMs && stats.speedScrubMs <= doubleMs) speedScrubMult = 2;
  }

  // Morning vs Evening detection (consumes activeWaypointChoreKey)
  const brushSlot = getBrushSlot(store, bossId);
  store.state.activeWaypointChoreKey = null;
  const isMorning = brushSlot === 'morning_brush';
  const taskIdForLog = brushTaskId(brushSlot);
  const hasPendingBattleApproval = isBrushPaidToday(store, heroId, brushSlot);
  const goldenBonusCoins =
    !hasPendingBattleApproval && stats.goldenVillain && isGoldenBattle(store, brushSlot) ? GOLDEN_VILLAIN_BONUS_TOKENS : 0;
  const pointsForParent = hasPendingBattleApproval
    ? 0
    : (store.state.habitIslands?.find(h => h.id === 'toothbrush_adventure_battle')?.points !== undefined
      ? Number(store.state.habitIslands.find(h => h.id === 'toothbrush_adventure_battle').points)
      : (store.state.parentSettings?.toothbrushBattlePoints !== undefined ? Number(store.state.parentSettings.toothbrushBattlePoints) : 15));

  // Escalating Calendar-Day Daily Brush Streak (deduplicated per calendar day; skip on duplicate pending battle)
  // The streak bonus is never paid again for repeat battles the same day, since
  // nextCount only advances on a genuinely new calendar day below.
  let dailyStreakMilestoneBonusCoins = 0;
  let dailyStreakMilestoneHit = null;
  if (currentHero && !hasPendingBattleApproval) {
    const prevStreak = currentHero.brushStreakData || { count: 0, lastDate: null, morningDate: null, eveningDate: null };
    let nextCount = Number(prevStreak.count) || 0;
    const isNewStreakDay = prevStreak.lastDate !== todayKey;
    if (prevStreak.lastDate === todayKey) {
      nextCount = Math.max(1, nextCount);
    } else if (prevStreak.lastDate === yesterdayKey) {
      nextCount = Math.max(1, nextCount) + 1;
    } else {
      nextCount = 1;
    }
    if (isNewStreakDay && BRUSH_STREAK_BONUSES[nextCount]) {
      dailyStreakMilestoneBonusCoins = BRUSH_STREAK_BONUSES[nextCount];
      dailyStreakMilestoneHit = nextCount;
    }
    currentHero.brushStreakData = {
      count: nextCount,
      lastDate: todayKey,
      morningDate: isMorning ? todayKey : (prevStreak.morningDate || null),
      eveningDate: !isMorning ? todayKey : (prevStreak.eveningDate || null)
    };
    currentHero.brushStreak = nextCount;
    // A second brush on the same day does not make the streak longer.
    if (isNewStreakDay) currentHero.streak = (currentHero.streak || 0) + 1;
  }
  const streakMult = store.getBrushStreakMultiplier(currentHero);

  // Weekly Challenge Progress & Bonus Payout (skip on duplicate pending battle so bonus isn't burned for 0 payout)
  const weeklyInfo = getCurrentWeeklyChallenge(nowDate);
  const weekKey = weeklyInfo.weekKey;
  const challenge = weeklyInfo.challenge;
  let weeklyBonusCoins = 0;
  let weeklyBonusXp = 0;
  let weeklyBonusSparks = 0;
  let weeklyCompletedNow = false;
  if (currentHero && !hasPendingBattleApproval) {
    if (!currentHero.weeklyChallenges || typeof currentHero.weeklyChallenges !== 'object') {
      currentHero.weeklyChallenges = {};
    }
    const prevEntry = currentHero.weeklyChallenges[weekKey] || {
      challengeId: challenge.id,
      progress: 0,
      target: challenge.targetCount || 3,
      completed: false,
      completedAt: null,
      claimedAt: null
    };
    const entry = { ...prevEntry, target: Number(prevEntry.target) || challenge.targetCount || 3 };
    if (!entry.completed) {
      let qualifiesForProgress = durationSec >= 60;
      if (qualifiesForProgress) {
        if (challenge.modifierType === 'hazard_focus' && stats.hazardId) {
          qualifiesForProgress = stats.hazardId === challenge.modifierConfig?.forcedHazardId;
        } else if (challenge.modifierType === 'sprite_swarm' && stats.spritesSpawned > 0) {
          qualifiesForProgress = Boolean(stats.spritesClearedNoDamage || stats.spritesCleared > 0);
        } else if (challenge.modifierType === 'speed_scrub' && avgCadence > 0) {
          qualifiesForProgress = avgCadence >= (challenge.modifierConfig?.minCadence || 85) || Boolean(stats.shellShatteredBeforeRecharge);
        } else if (challenge.modifierType === 'shield_endurance' && stats.shieldAbsorbs !== undefined) {
          qualifiesForProgress = Boolean(stats.mintyShieldFullBattleUptime) || Number(stats.shieldAbsorbs) >= (challenge.modifierConfig?.minShieldAbsorbs || 1);
        }
      }
      if (stats.weeklyChallengeCompleted === true && durationSec >= 60) {
        entry.progress = entry.target;
        qualifiesForProgress = true;
      } else if (qualifiesForProgress) {
        entry.progress = Math.min(entry.target, (Number(entry.progress) || 0) + 1);
      }
      if (qualifiesForProgress && entry.progress >= entry.target) {
        entry.completed = true;
        entry.completedAt = nowIso;
        entry.claimedAt = nowIso;
        weeklyCompletedNow = true;
        weeklyBonusCoins = Number(challenge.rewardCoins) || 0;
        weeklyBonusXp = Number(challenge.rewardXp) || 0;
        weeklyBonusSparks = Number(challenge.rewardSparks) || 0;
      }
    }
    currentHero.weeklyChallenges[weekKey] = entry;
  }

  const finalCoinsEarned = hasPendingBattleApproval
    ? 0
    : (Math.round(coinsEarned * laserMult * speedScrubMult * streakMult) + weeklyBonusCoins + dailyStreakMilestoneBonusCoins + goldenBonusCoins);
  const finalXpEarned = hasPendingBattleApproval
    ? 0
    : (Math.round(xpEarned * laserMult * speedScrubMult * streakMult) + weeklyBonusXp);
  const finalSparksEarned = hasPendingBattleApproval
    ? 0
    : (Math.round(baseSparks * speedScrubMult * streakMult) + weeklyBonusSparks);
  const trophyRelic = boss.trophyRelicId || 'trophy_sugar_bandit';

  // Set victory flags & reward payload BEFORE any sub-calls that trigger saveState()/notify(),
  // preventing re-entrant startBattle() from launching behind the Victory Modal.
  col.isVictoryModalOpen = true;
  col.hasAwardedVictory = true;
  col.victoryReward = {
    bossId: boss.id,
    bossName: boss.name,
    cleansedTitle: boss.cleansedTitle || 'Minty Friend 🍬',
    trophyId: trophyRelic,
    isNewTrophy: !(currentHero?.unlockedTrophyIds || []).includes(trophyRelic),
    paid: !hasPendingBattleApproval,
    points: pointsForParent,
    goldenBonusCoins,
    coins: finalCoinsEarned,
    xp: finalXpEarned,
    sparks: finalSparksEarned,
    speedScrubMultiplier: speedScrubMult,
    streakMultiplier: streakMult,
    brushStreakCount: currentHero?.brushStreakData?.count || 1,
    dailyStreakMilestoneHit,
    dailyStreakMilestoneBonusCoins: hasPendingBattleApproval ? 0 : dailyStreakMilestoneBonusCoins,
    newlyAwardedBadges: [],
    weeklyChallengeCompleted: weeklyCompletedNow,
    weeklyChallengeBonusCoins: hasPendingBattleApproval ? 0 : weeklyBonusCoins
  };

  // 1. Award Currency and Hero XP (Tokens credited immediately; gated if approval already pending)
  const preBattleLevel = currentHero ? (Number(currentHero.level) || 1) : 1;
  const preBattleXp = currentHero ? (Number(currentHero.xp) || 0) : 0;
  const preBattleXpNext = currentHero ? (Number(currentHero.xpNext) || 100) : 100;
  let levelUpBonusCoins = 0;
  let levelsGained = 0;
  let petTrainingXpAwarded = 0;
  if (!hasPendingBattleApproval) {
    if (currentHero) {
      currentHero.coins = (currentHero.coins || 0) + finalCoinsEarned;
      currentHero.tokens = currentHero.coins;
    }
    if (finalXpEarned > 0) {
      const xpRes = store.addXP(finalXpEarned);
      levelUpBonusCoins = Number(xpRes?.bonusCoinsEarned) || 0;
      levelsGained = Number(xpRes?.levelsGained) || 0;
    }
    if (currentHero) {
      currentHero.tokens = currentHero.coins;
    }

    // 2. Active Companion Pet Sparks & Max 100% Hygiene Boost (skipSave = true so single saveState at end; addPetSparks already grants addPetCareXp)
    if (finalSparksEarned > 0) {
      petTrainingXpAwarded = finalSparksEarned * 2;
      store._quietPetLevelUp = Boolean(stats.quietCelebration);
      try {
        store.addPetSparks(petId, finalSparksEarned, currentHero?.id, true);
      } finally {
        store._quietPetLevelUp = false;
      }
    }
  }
  const pStats = store.ensurePetStats(petId);
  pStats.hygiene = 100;
  pStats.joy = Math.min(100, (pStats.joy || 80) + 20);

  // 3. Morning / Bedtime Habit Auto-Verification (Pending parent sign-off for Gold Points)
  if (isMorning) {
    if (currentHero) {
      currentHero.lastBrushedMorning = todayStr;
      if (!currentHero.dentalHabits) currentHero.dentalHabits = {};
      currentHero.dentalHabits.morningBrushDate = todayStr;
    }
    store.state.lastBrushedMorning = todayStr;
    const morningTask = store.state.taskForest ? store.state.taskForest.find(t => t.id === 'morning_brush' || t.id === 'brush_teeth_am' || t.id === 'brush_teeth' || t.id === 'wp_morning_teeth') : null;
    if (morningTask) {
      morningTask.completed = true;
      morningTask.pointsApproved = false;
      store.markDomainDirty('tasks');
    }
  } else {
    if (currentHero) {
      currentHero.lastBrushedEvening = todayStr;
      if (!currentHero.dentalHabits) currentHero.dentalHabits = {};
      currentHero.dentalHabits.bedtimeBrushDate = todayStr;
    }
    store.state.lastBrushedEvening = todayStr;
    const eveningTask = store.state.taskForest ? store.state.taskForest.find(t => t.id === 'bedtime_brush' || t.id === 'brush_teeth_pm' || t.id === 'wp_night_teeth' || t.id === 'brush_teeth') : null;
    if (eveningTask) {
      eveningTask.completed = true;
      eveningTask.pointsApproved = false;
      store.markDomainDirty('tasks');
    }
    if (!hasPendingBattleApproval) {
      store.syncHabitPetCare('brush_teeth', 'daily_routine', petId, false, true);
    }
  }
  const habitBrush = store.state.habitIslands ? store.state.habitIslands.find(h => h.id === 'toothbrush_adventure_battle' || h.id === 'brush_teeth' || h.id === 'brush_teeth_am' || h.id === 'brush_teeth_pm') : null;
  if (habitBrush) {
    habitBrush.completed = true;
    habitBrush.pointsApproved = false;
    store.markDomainDirty('habits');
  }
  const dedicatedToothTask = store.state.habitIslands ? store.state.habitIslands.find(h => h.id === 'toothbrush_adventure_battle') : null;
  if (dedicatedToothTask) {
    dedicatedToothTask.completed = true;
    dedicatedToothTask.pointsApproved = false;
    store.markDomainDirty('habits');
  }

  // 4. Per-Kid Dental Badges Evaluation (all 8 badges)
  const heroBadges = currentHero ? currentHero.dentalBadges : (store.state.dentalBadges || []);
  const newlyAwardedBadges = [];
  const awardBadge = (badgeId) => {
    if (!heroBadges.includes(badgeId)) {
      heroBadges.push(badgeId);
      newlyAwardedBadges.push(badgeId);
    }
  };

  if (durationSec >= 90) awardBadge('enamel_guardian');
  if (boss.id === 'plaque_kraken' || bossId === 'plaque_kraken') awardBadge('plaque_buster');
  if (avgCadence >= 80) awardBadge('diamond_grin');
  const brushedMorningVal = currentHero ? currentHero.lastBrushedMorning : store.state.lastBrushedMorning;
  const brushedEveningVal = currentHero ? currentHero.lastBrushedEvening : store.state.lastBrushedEvening;
  if (brushedMorningVal === todayStr && brushedEveningVal === todayStr) {
    awardBadge('twice_a_day');
  }
  if (stats.spritesClearedNoDamage === true && (Number(stats.spritesSpawned) || 0) > 0) awardBadge('plaque_whisperer');
  if (stats.shellShatteredBeforeRecharge === true) awardBadge('shell_shatter');
  if (stats.mintyShieldFullBattleUptime === true) awardBadge('minty_master');
  if (stats.victoryBurstOnPhaseShift === true) awardBadge('perfect_synergy');

  store.state.dentalBadges = [...heroBadges];
  col.victoryReward.newlyAwardedBadges = [...newlyAwardedBadges];

  // Also add Mint Knight Badge / Dental Badges to Inventory if not present
  if (!store.state.inventory) store.state.inventory = [];
  if (!store.state.inventory.includes('Mint Knight Badge')) {
    store.state.inventory.push('Mint Knight Badge');
  }
  if (currentHero) {
    if (!currentHero.inventory) currentHero.inventory = [];
    if (!currentHero.inventory.includes('Mint Knight Badge')) {
      currentHero.inventory.push('Mint Knight Badge');
    }
  }

  // 5. Record Per-Kid Dental Battle History & Cleanse Album
  const battleRecord = {
    id: generateId('dental_', 6),
    bossId: boss.id,
    bossName: boss.name,
    bossAvatar: boss.avatar,
    durationSec: durationSec,
    avgCadence: avgCadence,
    quadrantsCleaned: 4,
    sparksAwarded: finalSparksEarned,
    coinsAwarded: finalCoinsEarned,
    xpAwarded: finalXpEarned,
    speedScrubMultiplier: speedScrubMult,
    speedScrubMs: typeof stats.speedScrubMs === 'number' ? stats.speedScrubMs : null,
    streakMultiplier: streakMult,
    newlyAwardedBadges: newlyAwardedBadges,
    timestamp: Date.now(),
    dateIso: nowIso,
    dateString: nowDate.toLocaleDateString(),
    timeString: nowDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  };
  if (currentHero) {
    currentHero.dentalBattleHistory.unshift(battleRecord);
    if (currentHero.dentalBattleHistory.length > 100) {
      currentHero.dentalBattleHistory.pop();
    }
    store.state.dentalBattleHistory = [...currentHero.dentalBattleHistory];

    // Update Cleanse Album entry for this boss
    const prevAlbum = currentHero.cleanseAlbum[boss.id] || {};
    const incomingScrubMs = (typeof stats.speedScrubMs === 'number' && stats.speedScrubMs > 0) ? stats.speedScrubMs : null;
    const prevBestMs = (typeof prevAlbum.bestSpeedScrubMs === 'number' && prevAlbum.bestSpeedScrubMs > 0) ? prevAlbum.bestSpeedScrubMs : null;
    const isFlawless = Boolean(stats.flawlessBattle || (Number(stats.flawlessZones) || 0) >= 4);
    currentHero.cleanseAlbum[boss.id] = {
      cleansedCount: (Number(prevAlbum.cleansedCount) || 0) + 1,
      bestSpeedScrubMs: incomingScrubMs !== null
        ? (prevBestMs !== null ? Math.min(prevBestMs, incomingScrubMs) : incomingScrubMs)
        : prevBestMs,
      bestSpeedScrubMultiplier: Math.max(Number(prevAlbum.bestSpeedScrubMultiplier) || 1, speedScrubMult),
      bestCadence: Math.max(Number(prevAlbum.bestCadence) || 0, Number(avgCadence) || 0),
      flawlessCount: (Number(prevAlbum.flawlessCount) || 0) + (isFlawless ? 1 : 0),
      lastCleansedAt: nowIso
    };

    // Update Per-Kid Trophies & Bosses Defeated
    if (!currentHero.colosseumBossesDefeated.includes(boss.id)) {
      currentHero.colosseumBossesDefeated.push(boss.id);
    }
    if (!currentHero.unlockedTrophyIds.includes(trophyRelic)) {
      currentHero.unlockedTrophyIds.push(trophyRelic);
    }
    const flawlessZones = Number(stats.flawlessZones) || (stats.flawlessBattle ? 4 : 0);
    if (flawlessZones >= 1) {
      currentHero.flawlessZonesBest = Math.max(Number(currentHero.flawlessZonesBest) || 0, flawlessZones);
      if (!currentHero.unlockedTrophyIds.includes('trophy_flawless_zones')) {
        currentHero.unlockedTrophyIds.push('trophy_flawless_zones');
      }
    }
    if (flawlessZones >= 4) {
      if (!currentHero.unlockedTrophyIds.includes('trophy_flawless_sweep')) {
        currentHero.unlockedTrophyIds.push('trophy_flawless_sweep');
      }
    }
  } else {
    if (!store.state.dentalBattleHistory) store.state.dentalBattleHistory = [];
    store.state.dentalBattleHistory.unshift(battleRecord);
  }

  // 6. Audit Log for Parent Portal Pillar 1 & Pillar 2 (Queued for Parent Verification of Points)
  const targetTaskAliases = store.getTaskAliasGroup(taskIdForLog);
  const targetTaskAliasesForLog = Array.from(new Set([...targetTaskAliases, 'toothbrush_adventure_battle']));
  const todayIsoPrefix = nowIso.split('T')[0];
  const hasExistingCompletionLog = (store.state.taskCompletionLogs || []).some(
    (l) => l && targetTaskAliasesForLog.includes(l.taskId) && l.heroId === (currentHero?.id || heroId) && l.status !== 'rejected' && (l.completedAt || '').split('T')[0] === todayIsoPrefix
  );
  if (!hasPendingBattleApproval || !hasExistingCompletionLog) {
    const logId = generateId('brush_log_', 7);
    const existingPendingReq = hasPendingBattleApproval
      ? (store.state.pendingApprovals || []).find((r) => targetTaskAliasesForLog.includes(r.taskId) && r.kidId === (currentHero?.id || heroId) && r.status === 'pending')
      : null;
    const approvalReqId = existingPendingReq ? existingPendingReq.id : ('task_brush_' + taskIdForLog + '_' + Date.now());
    const completionLog = {
      id: logId,
      taskId: taskIdForLog,
      taskTitle: `Toothbrush AR Battle: Defeated ${boss.name}`,
      zone: 'Hygiene AR Battle',
      category: 'hygiene',
      durationMinutes: Math.round(durationSec / 60),
      durationSec: durationSec,
      avgCadence: avgCadence,
      bossId: boss.id,
      heroId: currentHero?.id || heroId,
      heroName: currentHero?.name || 'Little Hero',
      petId: petId,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: nowDate.toLocaleDateString(),
      timeString: nowDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: finalCoinsEarned,
      levelUpBonusCoins: levelUpBonusCoins,
      pointsAwarded: pointsForParent,
      xpAwarded: finalXpEarned,
      sparksAwarded: finalSparksEarned,
      petTrainingXpAwarded: petTrainingXpAwarded,
      status: 'pending',
      approvalRequestId: approvalReqId,
      approvedAt: null,
      rejectedAt: null
    };

    if (!store.state.taskCompletionLogs) {
      store.state.taskCompletionLogs = [];
    }
    store.state.taskCompletionLogs.unshift(completionLog);
    if (store.state.taskCompletionLogs.length > 200) {
      store.state.taskCompletionLogs.pop();
    }
    store.markDomainDirty('task_logs');

    if (!hasPendingBattleApproval) {
      store.enqueuePendingApproval({
        id: approvalReqId,
        logId: logId,
        kidId: currentHero?.id || heroId,
        kidName: currentHero?.name || 'Little Hero',
        petId: petId,
        type: 'task_point_approval',
        taskId: completionLog.taskId,
        taskTitle: completionLog.taskTitle,
        title: completionLog.taskTitle,
        zone: 'Hygiene AR Battle',
        pendingPoints: completionLog.pointsAwarded,
        tokensAwarded: finalCoinsEarned,
        levelUpBonusCoins: levelUpBonusCoins,
        levelsGained: levelsGained,
        preBattleLevel: preBattleLevel,
        preBattleXp: preBattleXp,
        preBattleXpNext: preBattleXpNext,
        xpAwarded: finalXpEarned,
        sparksAwarded: finalSparksEarned,
        petTrainingXpAwarded: petTrainingXpAwarded,
        date: nowDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        timestamp: nowIso,
        status: 'pending'
      });
    }
  }

  // 7. Unlock Trophy Relic in HQ (structured object matching ShopView.js expectations)
  let targetRecentlyUnlocked;
  if (currentHero) {
    if (typeof store._ensureHeroJourneyFields === 'function') {
      store._ensureHeroJourneyFields(currentHero);
    }
    if (!Array.isArray(currentHero.recentlyUnlocked)) {
      currentHero.recentlyUnlocked = [];
    }
    targetRecentlyUnlocked = currentHero.recentlyUnlocked;
  } else {
    if (!Array.isArray(store.state.recentlyUnlocked)) store.state.recentlyUnlocked = [];
    targetRecentlyUnlocked = store.state.recentlyUnlocked;
  }
  const alreadyInRecent = targetRecentlyUnlocked.some((r) => r === trophyRelic || r?.id === trophyRelic);
  if (!alreadyInRecent) {
    const displayTrophy = getTrophiesForDisplay(
      { ...store.state, selectedHero: currentHero },
      store.getHeroHQProgressionStats(currentHero?.id)
    ).find((t) => t.id === trophyRelic);
    const trophyTitle = displayTrophy?.title || `${boss.name} Trophy`;
    targetRecentlyUnlocked.unshift({
      id: trophyRelic,
      title: trophyTitle,
      name: trophyTitle,
      type: 'Trophy',
      category: 'Trophies',
      image: `/assets/rewards/${trophyRelic}.svg`,
      assetUrl: `/assets/rewards/${trophyRelic}.svg`
    });
    if (targetRecentlyUnlocked.length > 100) {
      targetRecentlyUnlocked.length = 100;
    }
  }
  if (store.state.heroHQ && store.state.heroHQ.unlockedFurnitureIds) {
    if (!store.state.heroHQ.unlockedFurnitureIds.includes(trophyRelic)) {
      store.state.heroHQ.unlockedFurnitureIds.push(trophyRelic);
    }
    store._recordFurnitureOwner(trophyRelic, currentHero?.id || store.state.selectedHero?.id);
  }

  // Mark boss defeated in colosseum state and hygiene battle state
  if (!col.bossesDefeated) col.bossesDefeated = [];
  if (!col.bossesDefeated.includes(boss.id)) {
    col.bossesDefeated.push(boss.id);
  }
  if (!store.state.hygieneBattle) store.state.hygieneBattle = {};
  if (!store.state.hygieneBattle.colosseumBossesDefeated) store.state.hygieneBattle.colosseumBossesDefeated = [];
  if (!store.state.hygieneBattle.colosseumBossesDefeated.includes(boss.id)) {
    store.state.hygieneBattle.colosseumBossesDefeated.push(boss.id);
  }

  // Flush per-kid updates back into heroes[] if separate reference
  if (heroInArray && heroInArray !== currentHero) {
    heroInArray.coins = currentHero.coins;
    heroInArray.tokens = currentHero.tokens;
    heroInArray.level = currentHero.level;
    heroInArray.xp = currentHero.xp;
    heroInArray.xpNext = currentHero.xpNext;
    if (currentHero.petLevelMap) heroInArray.petLevelMap = { ...currentHero.petLevelMap };
    if (currentHero.petXpMap) heroInArray.petXpMap = { ...currentHero.petXpMap };
    heroInArray.streak = currentHero.streak;
    heroInArray.brushStreak = currentHero.brushStreak;
    heroInArray.brushStreakData = { ...currentHero.brushStreakData };
    heroInArray.dentalBadges = [...currentHero.dentalBadges];
    heroInArray.dentalBattleHistory = [...currentHero.dentalBattleHistory];
    heroInArray.cleanseAlbum = Object.fromEntries(
      Object.entries(currentHero.cleanseAlbum || {}).map(([k, v]) => [k, (v && typeof v === 'object') ? { ...v } : v])
    );
    heroInArray.weeklyChallenges = Object.fromEntries(
      Object.entries(currentHero.weeklyChallenges || {}).map(([k, v]) => [k, (v && typeof v === 'object') ? { ...v } : v])
    );
    heroInArray.unlockedTrophyIds = [...currentHero.unlockedTrophyIds];
    heroInArray.colosseumBossesDefeated = [...currentHero.colosseumBossesDefeated];
    heroInArray.lastBrushedMorning = currentHero.lastBrushedMorning;
    heroInArray.lastBrushedEvening = currentHero.lastBrushedEvening;
    heroInArray.dentalHabits = { ...currentHero.dentalHabits };
    heroInArray.flawlessZonesBest = currentHero.flawlessZonesBest;
    if (Array.isArray(currentHero.recentlyUnlocked)) {
      heroInArray.recentlyUnlocked = currentHero.recentlyUnlocked.slice(0, 100);
    }
  }

  store.checkAndAwardHabitBounties('brush_teeth', currentHero);

  store.applyChoreTurboBoost(15, 'Toothbrush AR Battle', true);
  store.logAction(
    `${currentHero?.name || 'Little Hero'} defeated ${boss.name} in Toothbrush Battle! 🪥🦷`,
    `+${finalCoinsEarned} ${COINS} 🪙, +${finalXpEarned} XP, +${finalSparksEarned} Sparks ⚡ for active companion pet, 100% Hygiene!`
  );

  // 8. Audio & Confetti Celebration (the battle screen plays its own ending instead)
  if (!stats.quietCelebration) {
    Sound.battleCheer();
    safeConfetti({
      particleCount: 160,
      spread: 110,
      origin: { y: 0.5 },
      colors: ['#54e98a', '#ffb961', '#38bdf8', '#f1c40f', '#06b6d4']
    });

    // No villain name: the safety filter blocks words like "ghost", and would log it for the parent.
    speakCompanion('ROAR! That villain is squeaky clean! Your smile is gleaming like diamond armor!');
  }

  if (typeof store.syncSelectedHeroWithHeroes === 'function') {
    store.syncSelectedHeroWithHeroes();
  }
  store.syncActiveHeroMirrorsToState();
  store.completeOnboarding({ save: false });
  store.saveState();

  return col.victoryReward;
}

import { Sound } from '../../audio/sfx.js';
import confetti from 'canvas-confetti';
import { safeConfetti } from '../../utils/safeConfetti.js';
import { HYGIENE_BOSSES, DENTAL_BADGES, getHygieneBoss, SUGAR_ATTACK_HAZARDS, WEEKLY_CHALLENGES_POOL, getCurrentWeeklyChallenge } from '../../data/hygieneBossesData.js';
import {
  ROOM_THEMES,
  DEFAULT_HQ_THEME_ID,
  FURNITURE_SLOTS,
  FURNITURE_ITEMS,
  createDefaultHeroHQ,
  getHQTheme,
  getFurnitureItem,
  getTrophiesForDisplay
} from '../../data/heroHQData.js';
import { PET_GEAR_CATALOG, calculateActiveGearBuffs, formatStatBonusName, normalizeGearSlot, getGearHaloStyle } from '../../data/petGearStudioData.js';
import { speakCompanion } from '../../services/voiceService.js';
import { generateId } from '../../utils/idGenerator.js';
import { DIGITAL_REWARDS_CATALOG } from '../../data/digitalRewardsCatalog.js';
import { THREE_D_ASSETS } from '../../data/threeDAssetCatalog.js';
import {
  getLocalCalendarDateKey,
  getPreviousCalendarDateKey
} from './shared.js';

export const battlesSlice = {
  getBrushStreakMultiplier(heroOrId = null) {
    let hero = null;
    if (heroOrId && typeof heroOrId === 'object') {
      hero = heroOrId;
    } else {
      const targetId = heroOrId || this.state.selectedHero?.id || this.getSelectedKidId();
      hero = (this.state.heroes || []).find((h) => h && h.id === targetId) ||
             (this.state.selectedHero?.id === targetId ? this.state.selectedHero : null) ||
             this.getSelectedHero();
    }
    const count = Math.max(1, Number(hero?.brushStreakData?.count ?? hero?.brushStreak ?? 1) || 1);
    return Number((1 + Math.min(0.5, Math.max(0, count - 1) * 0.1)).toFixed(2));
  },

  getCleanseAlbum(heroId = null) {
    const targetId = heroId || this.state.selectedHero?.id || this.getSelectedKidId();
    const hero = (this.state.selectedHero?.id === targetId ? this.state.selectedHero : null) ||
                 (this.state.heroes || []).find((h) => h && h.id === targetId) ||
                 this.getSelectedHero();
    if (!hero) return {};
    this._ensureHeroHygieneFields(hero);
    return { ...hero.cleanseAlbum };
  },

  getWeeklyChallengeState(heroId = null, now = new Date()) {
    const targetId = heroId || this.state.selectedHero?.id || this.getSelectedKidId();
    const hero = (this.state.selectedHero?.id === targetId ? this.state.selectedHero : null) ||
                 (this.state.heroes || []).find((h) => h && h.id === targetId) ||
                 this.getSelectedHero();
    const { weekKey, isoYear, isoWeek, challenge } = getCurrentWeeklyChallenge(now);
    const existing = hero?.weeklyChallenges?.[weekKey];
    const entry = existing && typeof existing === 'object'
      ? {
          challengeId: existing.challengeId || challenge.id,
          progress: Math.max(0, Number(existing.progress) || 0),
          target: Number(existing.target) || challenge.targetCount || 3,
          completed: Boolean(existing.completed),
          completedAt: existing.completedAt || null,
          claimedAt: existing.claimedAt || null
        }
      : {
          challengeId: challenge.id,
          progress: 0,
          target: challenge.targetCount || 3,
          completed: false,
          completedAt: null,
          claimedAt: null
        };
    return {
      weekKey,
      isoYear,
      isoWeek,
      challenge,
      ...entry
    };
  },

  // TOOTHBRUSH AR BATTLE COMPLETION 2.0
  completeToothbrushBattle(bossId = 'sugar_bandit', durationSec = 120, avgCadence = 85, combatStats = {}) {
    const col = this.getBossColosseumState();
    // Guard against duplicate reward minting
    if (col.hasAwardedVictory && col.victoryReward) {
      return col.victoryReward;
    }

    const stats = (combatStats && typeof combatStats === 'object') ? combatStats : {};
    const parentCustomBosses = this.state.parentCustomBosses || [];
    const customMatch = parentCustomBosses.find(b => b.id === bossId);
    const boss = customMatch || getHygieneBoss(bossId) || HYGIENE_BOSSES[0];
    const currentHero = this.getSelectedHero() || this.state.selectedHero || (this.state.heroes && this.state.heroes[0]);
    if (currentHero) {
      this._ensureHeroHygieneFields(currentHero);
    }
    const heroId = currentHero?.id || this.getSelectedKidId() || 'hero_1';
    const heroInArray = (this.state.heroes || []).find((h) => h && h.id === heroId);
    if (heroInArray && heroInArray !== currentHero) {
      this._ensureHeroHygieneFields(heroInArray);
    }

    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    const todayStr = nowDate.toDateString();
    const todayKey = getLocalCalendarDateKey(nowDate);
    const yesterdayKey = getPreviousCalendarDateKey(nowDate);

    const baseCoins = boss.rewardCoins || 50;
    const baseXp = boss.rewardXP || 75;
    const baseSparks = boss.rewardSparks || 15;

    const activePet = this.getActivePet();
    const petId = String(
      currentHero?.activePetId ||
      (Array.isArray(currentHero?.unlockedPetIds) && currentHero.unlockedPetIds[0]) ||
      activePet?.id ||
      '1'
    );
    const petBuffs = this.getActivePetGearBuffs ? this.getActivePetGearBuffs(petId) : { damage_boost: 0, xp_boost: 0, coin_boost: 0 };

    const damageBonusCoins = petBuffs.damage_boost > 0 ? Math.ceil(baseCoins * (petBuffs.damage_boost / 100)) : 0;
    const coinsEarned = baseCoins + damageBonusCoins;
    const xpBonus = petBuffs.xp_boost > 0 ? Math.ceil(baseXp * (petBuffs.xp_boost / 100)) : 0;
    const xpEarned = baseXp + xpBonus;

    // Laser Toothbrush Shop Gear Buff (+30% boost)
    const heroGear = currentHero?.equippedGear || {};
    const hasLaserToothbrush = (Array.isArray(heroGear) && heroGear.includes('laser_toothbrush')) ||
                               (typeof heroGear === 'object' && Object.values(heroGear).includes('laser_toothbrush')) ||
                               (heroGear.weapon === 'laser_toothbrush') ||
                               (Array.isArray(currentHero?.inventory) && currentHero.inventory.includes('laser_toothbrush')) ||
                               (Array.isArray(this.state.inventory) && this.state.inventory.includes('laser_toothbrush'));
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
    const waypointChoreKey = this.state.activeWaypointChoreKey;
    this.state.activeWaypointChoreKey = null;
    const waypointAliases = waypointChoreKey ? this.getTaskAliasGroup(waypointChoreKey) : [];
    const isEveningBattle = waypointAliases.includes('brush_teeth_pm')
      ? true
      : waypointAliases.includes('brush_teeth_am')
        ? false
        : (this.isNighttimeToothbrushBattle() || bossId === 'sugar_boss' || this.state.previousView === 'bedtime_story');
    const isMorning = !isEveningBattle;
    const taskIdForLog = isMorning ? 'morning_brush' : 'brush_teeth_pm';
    const hasPendingHabitBrush = (this.state.pendingApprovals || []).some(
      (r) => r.taskId === 'toothbrush_adventure_battle' && (!heroId || r.kidId === heroId) && r.status === 'pending'
    );
    // "Pending" here also covers a brush that already paid out today: a habit
    // pays at most once per household day per kid, so a repeat battle is
    // recorded but earns no tokens, XP, sparks or points.
    const hasPendingBattleApproval = this.isTaskPendingApproval(taskIdForLog, heroId) ||
      hasPendingHabitBrush ||
      this.hasTaskPaidOutToday(taskIdForLog, heroId);

    // Escalating Calendar-Day Daily Brush Streak (deduplicated per calendar day; skip on duplicate pending battle)
    // DAILY_STREAK_MILESTONES: one-time escalating bonus coins awarded the day the
    // streak first reaches each threshold (never re-awarded for repeat battles the
    // same day, since nextCount only advances on a genuinely new calendar day below).
    const DAILY_STREAK_MILESTONES = { 3: 25, 7: 60, 14: 125, 30: 300 };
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
      if (isNewStreakDay && DAILY_STREAK_MILESTONES[nextCount]) {
        dailyStreakMilestoneBonusCoins = DAILY_STREAK_MILESTONES[nextCount];
        dailyStreakMilestoneHit = nextCount;
      }
      currentHero.brushStreakData = {
        count: nextCount,
        lastDate: todayKey,
        morningDate: isMorning ? todayKey : (prevStreak.morningDate || null),
        eveningDate: !isMorning ? todayKey : (prevStreak.eveningDate || null)
      };
      currentHero.brushStreak = nextCount;
      currentHero.streak = (currentHero.streak || 0) + 1;
    }
    const streakMult = this.getBrushStreakMultiplier(currentHero);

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
      : (Math.round(coinsEarned * laserMult * speedScrubMult * streakMult) + weeklyBonusCoins + dailyStreakMilestoneBonusCoins);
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
        const xpRes = this.addXP(finalXpEarned);
        levelUpBonusCoins = Number(xpRes?.bonusCoinsEarned) || 0;
        levelsGained = Number(xpRes?.levelsGained) || 0;
      }
      if (currentHero) {
        currentHero.tokens = currentHero.coins;
      }

      // 2. Active Companion Pet Sparks & Max 100% Hygiene Boost (skipSave = true so single saveState at end; addPetSparks already grants addPetCareXp)
      if (finalSparksEarned > 0) {
        petTrainingXpAwarded = finalSparksEarned * 2;
        this.addPetSparks(petId, finalSparksEarned, currentHero?.id, true);
      }
    }
    const pStats = this.ensurePetStats(petId);
    pStats.hygiene = 100;
    pStats.joy = Math.min(100, (pStats.joy || 80) + 20);

    // 3. Morning / Bedtime Habit Auto-Verification (Pending parent sign-off for Gold Points)
    if (isMorning) {
      if (currentHero) {
        currentHero.lastBrushedMorning = todayStr;
        if (!currentHero.dentalHabits) currentHero.dentalHabits = {};
        currentHero.dentalHabits.morningBrushDate = todayStr;
      }
      this.state.lastBrushedMorning = todayStr;
      const morningTask = this.state.taskForest ? this.state.taskForest.find(t => t.id === 'morning_brush' || t.id === 'brush_teeth_am' || t.id === 'brush_teeth' || t.id === 'wp_morning_teeth') : null;
      if (morningTask) {
        morningTask.completed = true;
        morningTask.pointsApproved = false;
        this.markDomainDirty('tasks');
      }
    } else {
      if (currentHero) {
        currentHero.lastBrushedEvening = todayStr;
        if (!currentHero.dentalHabits) currentHero.dentalHabits = {};
        currentHero.dentalHabits.bedtimeBrushDate = todayStr;
      }
      this.state.lastBrushedEvening = todayStr;
      const eveningTask = this.state.taskForest ? this.state.taskForest.find(t => t.id === 'bedtime_brush' || t.id === 'brush_teeth_pm' || t.id === 'wp_night_teeth' || t.id === 'brush_teeth') : null;
      if (eveningTask) {
        eveningTask.completed = true;
        eveningTask.pointsApproved = false;
        this.markDomainDirty('tasks');
      }
      if (!hasPendingBattleApproval) {
        this.syncHabitPetCare('brush_teeth', 'daily_routine', petId, false, true);
      }
    }
    const habitBrush = this.state.habitIslands ? this.state.habitIslands.find(h => h.id === 'toothbrush_adventure_battle' || h.id === 'brush_teeth' || h.id === 'brush_teeth_am' || h.id === 'brush_teeth_pm') : null;
    if (habitBrush) {
      habitBrush.completed = true;
      habitBrush.pointsApproved = false;
      this.markDomainDirty('habits');
    }
    const dedicatedToothTask = this.state.habitIslands ? this.state.habitIslands.find(h => h.id === 'toothbrush_adventure_battle') : null;
    if (dedicatedToothTask) {
      dedicatedToothTask.completed = true;
      dedicatedToothTask.pointsApproved = false;
      this.markDomainDirty('habits');
    }

    // 4. Per-Kid Dental Badges Evaluation (all 8 badges)
    const heroBadges = currentHero ? currentHero.dentalBadges : (this.state.dentalBadges || []);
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
    const brushedMorningVal = currentHero ? currentHero.lastBrushedMorning : this.state.lastBrushedMorning;
    const brushedEveningVal = currentHero ? currentHero.lastBrushedEvening : this.state.lastBrushedEvening;
    if (brushedMorningVal === todayStr && brushedEveningVal === todayStr) {
      awardBadge('twice_a_day');
    }
    if (stats.spritesClearedNoDamage === true && (Number(stats.spritesSpawned) || 0) > 0) awardBadge('plaque_whisperer');
    if (stats.shellShatteredBeforeRecharge === true) awardBadge('shell_shatter');
    if (stats.mintyShieldFullBattleUptime === true) awardBadge('minty_master');
    if (stats.victoryBurstOnPhaseShift === true) awardBadge('perfect_synergy');

    this.state.dentalBadges = [...heroBadges];
    col.victoryReward.newlyAwardedBadges = [...newlyAwardedBadges];

    // Also add Mint Knight Badge / Dental Badges to Inventory if not present
    if (!this.state.inventory) this.state.inventory = [];
    if (!this.state.inventory.includes('Mint Knight Badge')) {
      this.state.inventory.push('Mint Knight Badge');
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
      this.state.dentalBattleHistory = [...currentHero.dentalBattleHistory];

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
      if (!this.state.dentalBattleHistory) this.state.dentalBattleHistory = [];
      this.state.dentalBattleHistory.unshift(battleRecord);
    }

    // 6. Audit Log for Parent Portal Pillar 1 & Pillar 2 (Queued for Parent Verification of Points)
    const targetTaskAliases = this.getTaskAliasGroup(taskIdForLog);
    const targetTaskAliasesForLog = Array.from(new Set([...targetTaskAliases, 'toothbrush_adventure_battle']));
    const todayIsoPrefix = nowIso.split('T')[0];
    const hasExistingCompletionLog = (this.state.taskCompletionLogs || []).some(
      (l) => l && targetTaskAliasesForLog.includes(l.taskId) && l.heroId === (currentHero?.id || heroId) && l.status !== 'rejected' && (l.completedAt || '').split('T')[0] === todayIsoPrefix
    );
    if (!hasPendingBattleApproval || !hasExistingCompletionLog) {
      const logId = generateId('brush_log_', 7);
      const existingPendingReq = hasPendingBattleApproval
        ? (this.state.pendingApprovals || []).find((r) => targetTaskAliasesForLog.includes(r.taskId) && r.kidId === (currentHero?.id || heroId) && r.status === 'pending')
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
        pointsAwarded: hasPendingBattleApproval
          ? 0
          : (this.state.habitIslands?.find(h => h.id === 'toothbrush_adventure_battle')?.points !== undefined
            ? Number(this.state.habitIslands.find(h => h.id === 'toothbrush_adventure_battle').points)
            : (this.state.parentSettings?.toothbrushBattlePoints !== undefined ? Number(this.state.parentSettings.toothbrushBattlePoints) : 15)),
        xpAwarded: finalXpEarned,
        sparksAwarded: finalSparksEarned,
        petTrainingXpAwarded: petTrainingXpAwarded,
        status: 'pending',
        approvalRequestId: approvalReqId,
        approvedAt: null,
        rejectedAt: null
      };

      if (!this.state.taskCompletionLogs) {
        this.state.taskCompletionLogs = [];
      }
      this.state.taskCompletionLogs.unshift(completionLog);
      if (this.state.taskCompletionLogs.length > 200) {
        this.state.taskCompletionLogs.pop();
      }
      this.markDomainDirty('task_logs');

      if (!hasPendingBattleApproval) {
        this.enqueuePendingApproval({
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
    if (!this.state.recentlyUnlocked) this.state.recentlyUnlocked = [];
    const alreadyInRecent = this.state.recentlyUnlocked.some((r) => r === trophyRelic || r?.id === trophyRelic);
    if (!alreadyInRecent) {
      const displayTrophy = getTrophiesForDisplay({ ...this.state, selectedHero: currentHero }).find((t) => t.id === trophyRelic);
      const trophyTitle = displayTrophy?.title || `${boss.name} Trophy`;
      this.state.recentlyUnlocked.unshift({
        id: trophyRelic,
        title: trophyTitle,
        name: trophyTitle,
        type: 'Trophy',
        category: 'Trophies',
        image: `/assets/rewards/${trophyRelic}.svg`,
        assetUrl: `/assets/rewards/${trophyRelic}.svg`
      });
    }
    if (this.state.heroHQ && this.state.heroHQ.unlockedFurnitureIds) {
      if (!this.state.heroHQ.unlockedFurnitureIds.includes(trophyRelic)) {
        this.state.heroHQ.unlockedFurnitureIds.push(trophyRelic);
      }
      this._recordFurnitureOwner(trophyRelic, currentHero?.id || this.state.selectedHero?.id);
    }

    // Mark boss defeated in colosseum state and hygiene battle state
    if (!col.bossesDefeated) col.bossesDefeated = [];
    if (!col.bossesDefeated.includes(boss.id)) {
      col.bossesDefeated.push(boss.id);
    }
    if (!this.state.hygieneBattle) this.state.hygieneBattle = {};
    if (!this.state.hygieneBattle.colosseumBossesDefeated) this.state.hygieneBattle.colosseumBossesDefeated = [];
    if (!this.state.hygieneBattle.colosseumBossesDefeated.includes(boss.id)) {
      this.state.hygieneBattle.colosseumBossesDefeated.push(boss.id);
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
    }

    this.checkAndAwardHabitBounties('brush_teeth', currentHero);

    this.applyChoreTurboBoost(15, 'Toothbrush AR Battle', true);
    this.logAction(
      `${currentHero?.name || 'Little Hero'} defeated ${boss.name} in Toothbrush Battle! 🪥🦷`,
      `+${finalCoinsEarned} Tokens 🪙, +${finalXpEarned} XP, +${finalSparksEarned} Sparks ⚡ for active companion pet, 100% Hygiene!`
    );

    // 8. Audio & Confetti Celebration
    Sound.fanfare();
    safeConfetti({
      particleCount: 160,
      spread: 110,
      origin: { y: 0.5 },
      colors: ['#54e98a', '#ffb961', '#38bdf8', '#f1c40f', '#06b6d4']
    });

    speakCompanion(`ROAR! You cleansed ${boss.name}! Your smile is gleaming like diamond armor!`);

    this.syncActiveHeroMirrorsToState();
    this.completeOnboarding({ save: false });
    this.saveState();

    return col.victoryReward;
  },

  // RECORD DENTAL BATTLE (Hook for dental battle completion & habit bounty streak progression)
  recordDentalBattle(bossId = 'sugar_bandit', durationSec = 120, avgCadence = 85) {
    const currentHero = this.getSelectedHero() || this.state.selectedHero;
    this.checkAndAwardHabitBounties('brush_teeth', currentHero);
    return this.completeToothbrushBattle(bossId, durationSec, avgCadence);
  },

  getDentalBadges(heroId = null) {
    const targetId = heroId || this.state.selectedHero?.id || this.getSelectedKidId();
    const hero = (this.state.selectedHero?.id === targetId ? this.state.selectedHero : null) ||
                 (this.state.heroes || []).find((h) => h && h.id === targetId) ||
                 this.getSelectedHero();
    const unlockedIds = Array.isArray(hero?.dentalBadges)
      ? hero.dentalBadges
      : (this.state.dentalBadges || ['enamel_guardian']);
    return DENTAL_BADGES.map(b => ({
      ...b,
      unlocked: unlockedIds.includes(b.id)
    }));
  },

  getDentalStats(heroId = null) {
    const targetId = heroId || this.state.selectedHero?.id || this.getSelectedKidId();
    const hero = (this.state.selectedHero?.id === targetId ? this.state.selectedHero : null) ||
                 (this.state.heroes || []).find((h) => h && h.id === targetId) ||
                 this.getSelectedHero();
    const history = Array.isArray(hero?.dentalBattleHistory)
      ? hero.dentalBattleHistory
      : (this.state.dentalBattleHistory || []);
    const totalBattles = history.length;
    const avgCadenceAll = totalBattles > 0
      ? Math.round(history.reduce((sum, h) => sum + (h.avgCadence || 80), 0) / totalBattles)
      : 85;
    const bossesDefeated = {};
    HYGIENE_BOSSES.forEach((b) => {
      bossesDefeated[b.id] = history.filter((h) => h.bossId === b.id).length;
    });
    return {
      totalBattles,
      avgCadence: avgCadenceAll,
      bossesDefeated,
      badges: this.getDentalBadges(targetId),
      recentBattles: history.slice(0, 10)
    };
  },

  getParentCustomBosses() {
    return this.state.parentCustomBosses || [];
  },

  setSelectedBossId(bossId, skipNotify = false) {
    this.state.selectedBossId = bossId;
    this.state.hasExplicitBossSelection = true;
    if (!skipNotify) this.notify();
  },

  getSelectedBossId() {
    return this.state.selectedBossId || 'sugar_bandit';
  },

  publishCustomAIBoss(item) {
    if (!item || (!item.name && !item.title)) return null;
    const name = item.name || item.title || 'Custom AR Villain';
    const boss = {
      ...item,
      id: item.id || `ai_boss_${Date.now()}`,
      name,
      title: item.title || name,
      maxHp: Number(item.hp || item.maxHp) || 200,
      hp: Number(item.hp || item.maxHp) || 200,
      rewardCoins: Number(item.rewardCoins) || 60,
      rewardXP: Number(item.rewardXp || item.rewardXP) || 120,
      rewardSparks: 20,
      shieldHp: 8,
      shieldMilestones: [70, 30],
      shieldName: item.attackName ? `${item.attackName} Barrier` : 'Sugar Shield',
      attackName: item.attackName || 'Sugar Wave Blast',
      isParentCrafted: true,
      isCustomAI: true,
      createdAt: item.createdAt || new Date().toISOString()
    };

    if (!this.state.parentCustomBosses) this.state.parentCustomBosses = [];
    const idx = this.state.parentCustomBosses.findIndex(b => b.id === boss.id);
    if (idx >= 0) {
      this.state.parentCustomBosses[idx] = boss;
    } else {
      this.state.parentCustomBosses.unshift(boss);
    }

    // Inject into HYGIENE_BOSSES
    const bIdx = HYGIENE_BOSSES.findIndex(b => b.id === boss.id);
    if (bIdx >= 0) {
      HYGIENE_BOSSES[bIdx] = boss;
    } else {
      HYGIENE_BOSSES.unshift(boss);
    }

    this.logAction(
      `Parent crafted 3D AR Boss: '${boss.name}'`,
      `Ready for battle in Toothbrush AR Arena! (HP: ${boss.maxHp}, 🪙 ${boss.rewardCoins} Tokens)`
    );

    Sound.fanfare();
    confetti({ particleCount: 70, spread: 80, origin: { y: 0.6 } });
    this.showReward(
      '👾 AR Quest Boss Published!',
      `"${boss.name}" has invaded the AR Battle Arena!\n⚔️ Boss HP: ${boss.maxHp}\n🪙 Bounty: ${boss.rewardCoins} Tokens & ${boss.rewardXP} XP!\n🦷 Grab your toothbrush and defeat the villain!`,
      0,
      0,
      boss.image,
      boss.icon || 'coronavirus'
    );

    this.saveState();
    return boss;
  },

  deleteCustomAIBoss(bossId) {
    if (!bossId) return false;
    if (!this.state.deletedCustomItemIds) this.state.deletedCustomItemIds = [];
    if (!this.state.deletedCustomItemIds.includes(bossId)) {
      this.state.deletedCustomItemIds.push(bossId);
    }
    if (this.state.parentCustomBosses) {
      this.state.parentCustomBosses = this.state.parentCustomBosses.filter(b => b.id !== bossId);
    }
    const bIdx = HYGIENE_BOSSES.findIndex(b => b.id === bossId);
    if (bIdx >= 0) {
      HYGIENE_BOSSES.splice(bIdx, 1);
    }
    this.saveState();
    return true;
  },

  getMintyShieldUpgradeDurationBonusSec(heroId = null) {
    const targetHeroId = heroId || this.state.selectedHero?.id || this.getSelectedKidId();
    const hero = (this.state.selectedHero?.id === targetHeroId ? this.state.selectedHero : null) ||
                 (this.state.heroes || []).find((h) => h && h.id === targetHeroId) ||
                 this.getSelectedHero();
    if (!hero) return 0;

    const inv = Array.isArray(hero.inventory) ? hero.inventory : [];
    const eqGear = hero.equippedGear;
    const eqValues = Array.isArray(eqGear)
      ? eqGear
      : (eqGear && typeof eqGear === 'object' ? Object.values(eqGear) : []);
    const catalogById = new Map();
    [...(this.state.digitalGear || []), ...DIGITAL_REWARDS_CATALOG].forEach((item) => {
      if (item && item.id && Number(item.shieldDurationBonusSec) > 0 && !catalogById.has(item.id)) {
        catalogById.set(item.id, item);
      }
    });

    let totalBonusSec = 0;
    catalogById.forEach((item) => {
      const ownedOrEquipped =
        inv.includes(item.id) ||
        (item.title && inv.includes(item.title)) ||
        (item.name && inv.includes(item.name)) ||
        hero.equippedWeapon === item.id ||
        eqValues.includes(item.id);
      if (ownedOrEquipped) {
        totalBonusSec += Number(item.shieldDurationBonusSec) || 0;
      }
    });
    return Math.max(0, totalBonusSec);
  },

  getMintyShieldUpgradeBonusSec(heroId = null) {
    return this.getMintyShieldUpgradeDurationBonusSec(heroId);
  },

  // Equip a specific weapon owned by the active hero
  equipHeroWeapon(weaponId) {
    const hero = this.state.selectedHero;
    if (!hero) return { success: false, reason: 'No active hero' };
    if (!hero.inventory) hero.inventory = ['laser_toothbrush'];

    const weapon = (this.state.digitalGear || []).find((g) => g.id === weaponId && (g.category === 'Weapons' || g.category === 'weapon')) ||
      (this.state.parentCustomWeapons || []).find((g) => g.id === weaponId) ||
      DIGITAL_REWARDS_CATALOG.find((g) => g.id === weaponId) ||
      (typeof THREE_D_ASSETS !== 'undefined' ? THREE_D_ASSETS.find((g) => g.id === weaponId) : null);

    if (!weapon) return { success: false, reason: 'Weapon not found' };

    const isOwned = hero.inventory.includes(weapon.id) || hero.inventory.includes(weapon.title) || hero.inventory.includes(weapon.name);
    if (!isOwned) return { success: false, reason: 'Weapon not owned' };

    hero.equippedWeapon = weapon.id;
    this.syncSelectedHeroWithHeroes();
    Sound.sparkle();
    try {
      speakCompanion(`Equipped the ${weapon.title || weapon.name}! ${weapon.statBonusLabel || 'Ready for battle!'}`);
    } catch {}
    this.saveState();
    return { success: true, weaponId: weapon.id };
  },

  // Get active hero's currently equipped weapon
  getEquippedHeroWeapon(asObject = false) {
    const hero = this.state.selectedHero;
    const weaponId = hero?.equippedWeapon || null;
    if (!asObject) {
      return weaponId;
    }
    if (!weaponId) return null;
    const weapon = (this.state.digitalGear || []).find((g) => g.id === weaponId && (g.category === 'Weapons' || g.category === 'weapon')) ||
      (this.state.parentCustomWeapons || []).find((g) => g.id === weaponId) ||
      DIGITAL_REWARDS_CATALOG.find((g) => g.id === weaponId) ||
      (typeof THREE_D_ASSETS !== 'undefined' ? THREE_D_ASSETS.find((g) => g.id === weaponId) : null) ||
      null;
    return weapon;
  },

  getEquippedHeroWeaponObject() {
    return this.getEquippedHeroWeapon(true);
  },

  // Draws this kid's next toothbrush-battle boss from a persisted, per-kid
  // shuffle-bag across all HYGIENE_BOSSES IDs so every boss rotates cleanly
  // without repeating the immediately preceding session's boss. Deliberately
  // does NOT call saveState() or notify() so synchronous callers never re-trigger
  // render loops.
  drawNextHygieneBossId(heroId = null) {
    const targetHeroId = heroId || this.state.selectedHero?.id || this.getSelectedKidId();
    const heroInArray = (this.state.heroes || []).find((h) => h && h.id === targetHeroId);
    const selectedMatch = (this.state.selectedHero?.id === targetHeroId) ? this.state.selectedHero : null;
    const hero = heroInArray || selectedMatch || this.state.selectedHero || {};

    const validIds = HYGIENE_BOSSES.map((b) => b.id).filter(Boolean);
    const validSet = new Set(validIds);
    let queue = Array.isArray(hero.bossRotationQueue)
      ? Array.from(new Set(hero.bossRotationQueue.filter((id) => validSet.has(id))))
      : [];

    const buildFreshBag = () => {
      const ids = [...validIds];
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
      if (hero.lastBossId && ids[0] === hero.lastBossId && ids.length > 1) {
        [ids[0], ids[1]] = [ids[1], ids[0]];
      }
      return ids;
    };

    if (queue.length === 0) {
      queue = buildFreshBag();
    } else if (hero.lastBossId && queue[0] === hero.lastBossId) {
      const altIdx = queue.findIndex((id) => id !== hero.lastBossId);
      if (altIdx > 0) {
        [queue[0], queue[altIdx]] = [queue[altIdx], queue[0]];
      } else if (validIds.length > 1) {
        queue = buildFreshBag();
      }
    }

    const nextId = queue.shift() || validIds[0] || 'sugar_bandit';
    hero.bossRotationQueue = queue;
    hero.lastBossId = nextId;

    if (heroInArray && heroInArray !== hero) {
      heroInArray.bossRotationQueue = [...queue];
      heroInArray.lastBossId = nextId;
    }
    if (selectedMatch && selectedMatch !== hero) {
      selectedMatch.bossRotationQueue = [...queue];
      selectedMatch.lastBossId = nextId;
    }
    return nextId;
  },

  // Draws this kid's next toothbrush-battle sugar hazard from a persisted,
  // per-kid shuffle-bag of all 7 SUGAR_ATTACK_HAZARDS ids, so they cycle
  // through every hazard before any repeat (instead of a flat random pick
  // that can repeat the same hazard several battles in a row over a week).
  // Returns a hazard id; look it up via getSugarHazardById(). Deliberately
  // does NOT call saveState()/notify() -- this is called from inside
  // renderBattleView() itself as a defensive fallback, and notifying
  // subscribers synchronously mid-render would re-trigger a render pass
  // (an infinite-loop class of bug this app already has a regression test
  // for). The mutation still lands on the in-memory hero object immediately
  // and rides along on whatever the next real saveState() call persists.
  drawNextSugarHazardId(heroId) {
    const hero = this.state.heroes.find(h => h.id === heroId) || this.state.selectedHero;
    if (!hero.hazardRotationQueue || hero.hazardRotationQueue.length === 0) {
      const ids = SUGAR_ATTACK_HAZARDS.map(h => h.id);
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
      // Avoid repeating the just-used hazard right across the reshuffle boundary.
      if (hero.lastHazardId && ids[0] === hero.lastHazardId && ids.length > 1) {
        [ids[0], ids[1]] = [ids[1], ids[0]];
      }
      hero.hazardRotationQueue = ids;
    }
    const nextId = hero.hazardRotationQueue.shift();
    hero.lastHazardId = nextId;
    return nextId;
  },

  getBossColosseumState() {
    if (!this.state.bossColosseum) {
      this.state.bossColosseum = {
        activeBossId: 'sugar_bandit',
        currentHp: 100,
        maxHp: 100,
        shieldHp: 6,
        maxShieldHp: 6,
        isShieldActive: false,
        shieldMilestonesTriggered: { 90: false, 30: false },
        ammoTank: 100,
        choreSupernovaCharge: 100,
        isDeflecting: false,
        comboCount: 0,
        enamelCleanPercent: 0,
        isVictoryModalOpen: false,
        victoryReward: null,
        isDefeatModalOpen: false,
        defeatInfo: null,
        bossesDefeated: [],
        showPipCam: true
      };
    }
    return this.state.bossColosseum;
  },

  getColosseumPhaseHpFloor(maxHp = 100, secondsRemaining = 120, totalDuration = 120) {
    if (secondsRemaining <= 0) return 0;
    const dur = Math.max(1, totalDuration || 120);
    const timeRatio = Math.max(0, Math.min(1, secondsRemaining / dur));
    if (timeRatio > 0.75) return Math.max(1, Math.ceil(maxHp * 0.75));
    if (timeRatio > 0.50) return Math.max(1, Math.ceil(maxHp * 0.50));
    if (timeRatio > 0.25) return Math.max(1, Math.ceil(maxHp * 0.25));
    if (timeRatio > 0.083) return Math.max(1, Math.ceil(maxHp * 0.10));
    return 1;
  },

  initColosseumBattle(bossId = 'sugar_bandit', durationSec = 120, skipNotify = false) {
    const col = this.getBossColosseumState();
    const boss = getHygieneBoss(bossId) || HYGIENE_BOSSES[0];
    col.activeBossId = boss.id;
    col.maxHp = boss.maxHp || 100;
    col.currentHp = col.maxHp;
    col.totalDuration = durationSec || 120;
    col.secondsRemaining = durationSec || 120;
    col.maxShieldHp = boss.shieldHp || 6;
    col.shieldHp = col.maxShieldHp;
    col.isShieldActive = false;
    col.shieldMilestonesTriggered = { 90: false, 30: false };
    col.ammoTank = 100;
    
    // Calculate Chore Supernova charge based on real chores completed
    const choresDone = (this.state.choresCompletedCount || 0) + (this.state.taskCompletionLogs?.length || 0);
    const brushStreak = this.state.selectedHero?.streak || 1;
    col.choreSupernovaCharge = Math.min(100, Math.max(30, choresDone * 20 + brushStreak * 10));

    col.isDeflecting = false;
    col.comboCount = 0;
    col.enamelCleanPercent = 0;
    col.isVictoryModalOpen = false;
    col.victoryReward = null;
    col.hasAwardedVictory = false;
    col.isDefeatModalOpen = false;
    col.defeatInfo = null;
    this.saveState(false, skipNotify);
    return col;
  },

  updateColosseumTimer(secondsRemaining, totalDuration = 120, skipNotify = true) {
    const col = this.getBossColosseumState();
    col.secondsRemaining = secondsRemaining;
    col.totalDuration = totalDuration;

    if (secondsRemaining <= 0) {
      col.currentHp = 0;
      col.isShieldActive = false;
      col.enamelCleanPercent = 100;
    } else {
      const timeRatio = Math.max(0, secondsRemaining / (totalDuration || 120));
      // 5-stage phase-gated HP floor aligned with DENTAL_QUADRANTS (75% / 50% / 25% / 10% / 1)
      const minHpFloor = this.getColosseumPhaseHpFloor(col.maxHp, secondsRemaining, totalDuration);
      col.currentHp = Math.max(minHpFloor, col.currentHp);
      col.enamelCleanPercent = Math.min(100, Math.round(((col.maxHp - col.currentHp) / (col.maxHp || 100)) * 100));

      // Trigger shield milestones offset slightly from quadrant boundaries (72% / 22% time)
      // to avoid same-tick voice cancellations against Q2 (75%) and Q4 (25%) transitions
      const hpPercent = Math.round((col.currentHp / col.maxHp) * 100);
      if ((hpPercent <= 90 || timeRatio <= 0.72) && !col.shieldMilestonesTriggered[90]) {
        col.shieldMilestonesTriggered[90] = true;
        col.isShieldActive = true;
        col.shieldHp = col.maxShieldHp;
      } else if ((hpPercent <= 30 || timeRatio <= 0.22) && !col.shieldMilestonesTriggered[30]) {
        col.shieldMilestonesTriggered[30] = true;
        col.isShieldActive = true;
        col.shieldHp = col.maxShieldHp;
      }
    }
    if (!skipNotify) {
      this.notify();
    }
  },

  fireColosseumBlaster(customDamage = null, chargeGain = 4, skipNotify = false) {
    const col = this.getBossColosseumState();
    // Do not hit if battle is already concluded at 0s
    if (col.secondsRemaining !== undefined && col.secondsRemaining <= 0) return { hit: false, defeated: true };

    const hero = this.state.selectedHero;
    const activePet = this.getActivePet();
    const equipped = (hero && activePet && hero.equippedPetGearMap) ? (hero.equippedPetGearMap[activePet.id] || {}) : {};
    const buffs = calculateActiveGearBuffs(equipped);

    // Duration-normalized damage with capped gear multiplier (<= 1.5x)
    const dur = Math.max(30, col.totalDuration || 120);
    const defaultShotBase = (col.maxHp || 100) / (dur * 0.95);
    const cappedGearMult = Math.min(1.5, Math.max(1.0, buffs.damageMultiplier || 1.0));
    const bonusDamage = (typeof customDamage === 'number' && Number.isFinite(customDamage))
      ? Math.max(0.25, customDamage)
      : Number((defaultShotBase * cappedGearMult).toFixed(2));

    col.comboCount = (col.comboCount || 0) + 1;

    let shieldBroken = false;
    // Damage shield or boss HP
    if (col.isShieldActive && col.shieldHp > 0) {
      col.shieldHp = Math.max(0, col.shieldHp - 1);
      if (col.shieldHp === 0) {
        col.isShieldActive = false;
        shieldBroken = true;
        if (typeof Sound?.shieldShatter === 'function') Sound.shieldShatter();
        else if (typeof Sound?.sparkle === 'function') Sound.sparkle();
      }
    } else {
      // Phase-gated HP floor keeps boss alive until 0 seconds remain
      const secs = col.secondsRemaining !== undefined ? col.secondsRemaining : dur;
      const minHp = this.getColosseumPhaseHpFloor(col.maxHp || 100, secs, dur);
      col.currentHp = Math.max(minHp, Number((col.currentHp - bonusDamage).toFixed(2)));
    }

    // Charge Foam Power / Chore Supernova from active brushing
    if (chargeGain > 0) {
      col.choreSupernovaCharge = Math.min(100, (col.choreSupernovaCharge || 0) + chargeGain);
    }

    // Update clean enamel percentage
    col.enamelCleanPercent = Math.min(100, Math.round(((col.maxHp - col.currentHp) / (col.maxHp || 100)) * 100));

    // Check shield milestones (at 90% and 30% HP)
    const hpPercent = Math.round((col.currentHp / (col.maxHp || 100)) * 100);
    if (hpPercent <= 90 && !col.shieldMilestonesTriggered[90]) {
      col.shieldMilestonesTriggered[90] = true;
      col.isShieldActive = true;
      col.shieldHp = col.maxShieldHp;
    } else if (hpPercent <= 30 && !col.shieldMilestonesTriggered[30]) {
      col.shieldMilestonesTriggered[30] = true;
      col.isShieldActive = true;
      col.shieldHp = col.maxShieldHp;
    }

    // Ammo drain and refill
    col.ammoTank = Math.max(20, (col.ammoTank || 100) - 1);

    if (!skipNotify) {
      this.notify();
    }
    return { hit: true, damage: bonusDamage, shieldBroken, currentHp: col.currentHp, defeated: false };
  },

  triggerColosseumDeflect(skipNotify = false) {
    const col = this.getBossColosseumState();
    col.isDeflecting = true;

    const hero = this.state.selectedHero;
    const activePet = this.getActivePet();
    const equipped = (hero && activePet && hero.equippedPetGearMap) ? (hero.equippedPetGearMap[activePet.id] || {}) : {};
    const buffs = calculateActiveGearBuffs(equipped);

    // Deflect damage bounced back to boss (capped & phase-floored so boss never dies early)
    const dur = Math.max(30, col.totalDuration || 120);
    const secs = col.secondsRemaining !== undefined ? col.secondsRemaining : dur;
    const deflectDamage = Math.min(12, Math.round(6 * Math.min(1.5, buffs.defenseMultiplier || 1.0)));
    const minHp = this.getColosseumPhaseHpFloor(col.maxHp || 100, secs, dur);
    col.currentHp = Math.max(minHp, Number((col.currentHp - deflectDamage).toFixed(2)));
    col.comboCount = (col.comboCount || 0) + 2;
    col.choreSupernovaCharge = Math.min(100, (col.choreSupernovaCharge || 0) + 12);
    col.enamelCleanPercent = Math.min(100, Math.round(((col.maxHp - col.currentHp) / (col.maxHp || 100)) * 100));

    if (typeof Sound?.hit === 'function') Sound.hit();
    else if (typeof Sound?.click === 'function') Sound.click();

    setTimeout(() => {
      col.isDeflecting = false;
      if (!skipNotify) this.notify();
    }, 800);

    if (!skipNotify) this.notify();
    return { deflected: true, damage: deflectDamage };
  },

  unleashChoreSupernova(skipNotify = false) {
    const col = this.getBossColosseumState();
    if ((col.choreSupernovaCharge || 0) < 40) return { success: false, message: 'Supernova charging!' };

    // Screen clearing blast (respects phase HP floor so boss isn't defeated early)
    col.choreSupernovaCharge = 0;
    col.isShieldActive = false;
    col.shieldHp = 0;
    const dur = Math.max(30, col.totalDuration || 120);
    const secs = col.secondsRemaining !== undefined ? col.secondsRemaining : dur;
    const megaDamage = Math.max(12, Math.round((col.maxHp || 100) * 0.18));
    const minHp = this.getColosseumPhaseHpFloor(col.maxHp || 100, secs, dur);
    col.currentHp = Math.max(minHp, Number((col.currentHp - megaDamage).toFixed(2)));
    col.comboCount = (col.comboCount || 0) + 5;
    col.enamelCleanPercent = Math.min(100, Math.round(((col.maxHp - col.currentHp) / (col.maxHp || 100)) * 100));

    safeConfetti({
      particleCount: 80,
      spread: 100,
      origin: { y: 0.5 },
      colors: ['#00d2d3', '#54e98a', '#ffb961', '#ffffff']
    });

    if (typeof Sound?.fanfare === 'function') Sound.fanfare();

    if (!skipNotify) this.notify();
    return { success: true, damage: megaDamage };
  },

  defeatColosseumBoss() {
    const col = this.getBossColosseumState();
    // Guard against duplicate reward minting
    if (col.hasAwardedVictory && col.victoryReward) {
      return col.victoryReward;
    }
    return this.completeToothbrushBattle(col.activeBossId || 'sugar_bandit');
  },

  toggleColosseumPipCam(show = null) {
    const col = this.getBossColosseumState();
    col.showPipCam = (show !== null) ? Boolean(show) : !col.showPipCam;
    this.notify();
  },

  openColosseumVictoryModal(data = {}) {
    const col = this.getBossColosseumState();
    col.isVictoryModalOpen = true;
    if (data) {
      col.victoryReward = {
        bossId: data.bossId || col.activeBossId || 'sugar_bandit',
        bossName: data.bossName || 'The Sugar Bandit',
        cleansedTitle: data.cleansedTitle || 'Minty Bandit',
        trophyId: data.trophyId || 'trophy_sugar_bandit',
        coins: data.coins !== undefined ? data.coins : 30,
        xp: data.xp !== undefined ? data.xp : 35,
        sparks: data.sparks !== undefined ? data.sparks : 10,
        ...data
      };
    }
    this.notify();
  },

  closeColosseumVictoryModal(skipNotify = false) {
    const col = this.getBossColosseumState();
    col.isVictoryModalOpen = false;
    if (!skipNotify) this.notify();
  },

  // Shown when a kid quits/backs out of a battle before the timer finishes --
  // deliberately carries no reward data (no coins/xp/sparks/trophy): quitting
  // early stays reward-free so finishing the full brush routine still means
  // something, it just no longer silently dumps the kid back to the dashboard
  // with a toast.
  openColosseumDefeatModal(data = {}) {
    const col = this.getBossColosseumState();
    col.isDefeatModalOpen = true;
    col.defeatInfo = {
      bossId: data.bossId || col.activeBossId || 'sugar_bandit',
      bossName: data.bossName || 'The Sugar Bandit',
      bossAvatar: data.bossAvatar || '🍬'
    };
    this.notify();
  },

  closeColosseumDefeatModal(skipNotify = false) {
    const col = this.getBossColosseumState();
    col.isDefeatModalOpen = false;
    if (!skipNotify) this.notify();
  }
};

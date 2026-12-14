import { Sound } from '../../audio/sfx.js';
import confetti from 'canvas-confetti';
import { safeConfetti } from '../../utils/safeConfetti.js';
import { walletService, isLegacyLedger } from '../../services/walletService.js';
import { ledgerClient } from '../../services/ledgerClient.js';
import { CURRENCIES } from '../../../shared/ledger/currencies.js';
import { activityTxnId } from '../../../shared/ledger/ids.js';
import { mergeCustomPets, buildPetList, findCustomPet, resolvePet } from '../customPets.js';
import { PETS_DATABASE, getPetById, getPetArchetype, getPetBondBonus, SANCTUARY_TREATS, makePetSvg, getPetLevelData, calculatePetStatBonus, getDailyRotatingPetCoach, getWorkoutById } from '../../data/petsData.js';
import { ADVENTURE_GAMES } from '../../data/learningGamesData.js';
import {
  normalizeHeroProgress,
  recordSkillAttempt as engineRecordSkillAttempt,
  recordPracticeExposure as engineRecordPracticeExposure,
  recordGameCompletion as engineRecordGameCompletion,
  getRecommendedNextQuest,
  getAllStandardsMastery
} from '../../services/adaptiveMasteryEngine.js';
import { MOVEMENT_ROUTINES, getMovementRoutine } from '../../data/movementRoutinesData.js';
import { speakCompanion } from '../../services/voiceService.js';
import { generateId } from '../../utils/idGenerator.js';
import { WORLD_BIOMES, PATH_OF_VALOR_WAYPOINTS, SECRET_SHRINES, TOY_BOX_ENTITIES } from '../../data/worldMapData.js';
import { BEDTIME_MORALS, CONSTELLATION_STICKERS } from '../../data/bedtimeStoryData.js';
import { normalizeStoryMemory, mergeStoryMemory, commitStory } from '../../../shared/storyEngine/memory.js';
import {
  normalizeStoryProfile, normalizeStoryControls, normalizeSafetyLog, appendSafetyEvent, mergeSafetyLogs, requestFromControls
} from '../../../shared/storyEngine/controls.js';
import {
  PICTURE_BOOK_SAVED_MAX,
  PICTURE_BOOK_RECENT_MAX,
  normalizePictureBookLibrary,
  normalizeRecentPictureBook,
  mergePictureBookLibrary
} from '../../../shared/storyweaver/library.js';

export const storiesAndWorldSlice = {
  getArcadeHighScores(gameId, hero = null) {
    const h = hero || this.state.selectedHero;
    if (!h || !h.arcadeHighScores) return [];
    const list = h.arcadeHighScores[gameId];
    return Array.isArray(list) ? [...list] : [];
  },

  recordArcadeResult(gameId, score = 0, options = {}) {
    const h = this.state.selectedHero;
    if (!h) return { success: false, reason: 'no_hero' };

    if (this.isScreenTimeLocked(h)) {
      return { success: false, locked: true, lockMessage: this.getScreenTimeLockMessage(h) };
    }

    if (!h.arcadeHighScores || typeof h.arcadeHighScores !== 'object') {
      h.arcadeHighScores = {};
    }
    const currentScores = Array.isArray(h.arcadeHighScores[gameId]) ? [...h.arcadeHighScores[gameId]] : [];
    const prevBest = currentScores.length > 0 ? currentScores[0] : 0;
    const isNewHighScore = score > 0 && score > prevBest;

    if (score > 0) {
      currentScores.push(score);
      currentScores.sort((a, b) => b - a);
      h.arcadeHighScores[gameId] = currentScores.slice(0, 3);
      // Sync into this.state.heroes as well
      const matchedHero = (this.state.heroes || []).find(hero => hero.id === h.id);
      if (matchedHero) {
        matchedHero.arcadeHighScores = { ...h.arcadeHighScores };
      }
    }

    // Daily coin cap tracking: 50 coins/day max from arcade games
    const todayStr = new Date().toISOString().slice(0, 10);
    if (h.arcadeCoinsLastDate !== todayStr) {
      h.arcadeCoinsEarnedToday = 0;
      h.arcadeCoinsLastDate = todayStr;
    }

    // Base coins: 5–15 coins based on performance/options
    const requestedCoins = Math.min(15, Math.max(5, options.coinsWon !== undefined ? options.coinsWon : (5 + Math.min(10, Math.floor(score / 50)))));
    const remainingCap = Math.max(0, 50 - (h.arcadeCoinsEarnedToday || 0));
    const actualCoins = Math.min(requestedCoins, remainingCap);
    h.arcadeCoinsEarnedToday = (h.arcadeCoinsEarnedToday || 0) + actualCoins;
    h.coins = (h.coins || 0) + actualCoins;

    // Pet Sparks: 5–10 sparks per round
    const sparksAwarded = Math.min(10, Math.max(5, options.sparksWon !== undefined ? options.sparksWon : (5 + Math.min(5, Math.floor(score / 100)))));
    const activePet = this.getActivePet();
    if (activePet) {
      this.addPetTrainingXp(activePet.id, sparksAwarded);
    }

    // Match in this.state.heroes
    const matchedHero = (this.state.heroes || []).find(hero => hero.id === h.id);
    if (matchedHero) {
      matchedHero.coins = h.coins;
      matchedHero.arcadeCoinsEarnedToday = h.arcadeCoinsEarnedToday;
      matchedHero.arcadeCoinsLastDate = h.arcadeCoinsLastDate;
    }

    this.saveState();
    this.notify();

    // Trigger dynamic companion voice cheers
    try {
      const petId = activePet ? activePet.id : 'rex';
      if (isNewHighScore) {
        speakCompanion("New High Score! You're an arcade superstar!", petId).catch(() => {});
      } else if (options.cleared || score > 0) {
        speakCompanion("Awesome job, Little Hero! That was so much fun!", petId).catch(() => {});
      }
    } catch (e) {}

    return {
      success: true,
      coinsWon: actualCoins,
      coinsCapped: actualCoins < requestedCoins,
      sparksWon: sparksAwarded,
      isNewHighScore,
      highScores: h.arcadeHighScores[gameId] || []
    };
  },

  getHeroGameProgress(heroId = null) {
    const hid = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id || 'default';
    return normalizeHeroProgress(this.state.gameProgress?.[hid]);
  },

  isHeroAutoAdaptive(heroId = null) {
    return this.getHeroGameProgress(heroId).autoAdaptive !== false;
  },

  setHeroAutoAdaptive(heroId, enabled) {
    if (!heroId) return;
    if (!this.state.gameProgress || typeof this.state.gameProgress !== 'object') {
      this.state.gameProgress = {};
    }
    const current = normalizeHeroProgress(this.state.gameProgress[heroId]);
    current.autoAdaptive = Boolean(enabled);
    this.state.gameProgress[heroId] = current;
    const hero = (this.state.heroes || []).find((h) => h.id === heroId);
    if (hero) {
      this.logAction(
        `Parent turned ${current.autoAdaptive ? 'on' : 'off'} Auto-Adaptive learning for ${hero.name}`,
        `Auto-Adaptive: ${current.autoAdaptive ? 'ON' : 'OFF'}`
      );
    }
    Sound.click();
    this.saveState();
  },

  recordSkillAttempt({ skillKey, firstTryCorrect, missedCount = 0, heroId = null, now = Date.now() } = {}) {
    if (!skillKey) return null;
    if (!this.state.gameProgress || typeof this.state.gameProgress !== 'object') {
      this.state.gameProgress = {};
    }
    const hid = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id || 'default';
    const updated = engineRecordSkillAttempt(this.state.gameProgress[hid], {
      skillKey,
      firstTryCorrect: Boolean(firstTryCorrect),
      missedCount,
      now
    });
    this.state.gameProgress[hid] = updated;
    this.saveState(false);
    return updated.skills[skillKey];
  },

  recordPracticeExposure({ skillKeys = [], kind = 'lab', itemId = '', heroId = null, now = Date.now() } = {}) {
    if (!this.state.gameProgress || typeof this.state.gameProgress !== 'object') {
      this.state.gameProgress = {};
    }
    const hid = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id || 'default';
    const updated = engineRecordPracticeExposure(this.state.gameProgress[hid], {
      skillKeys,
      kind,
      itemId,
      now
    });
    this.state.gameProgress[hid] = updated;
    this.saveState(false);
    return updated;
  },

  recordAdventureGameMastery(gameId, score = 3, maxScore = 3, heroId = null) {
    if (!gameId) return null;
    if (!this.state.gameProgress || typeof this.state.gameProgress !== 'object') {
      this.state.gameProgress = {};
    }
    const hid = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id || 'default';
    const updated = engineRecordGameCompletion(this.state.gameProgress[hid], {
      gameId,
      score,
      maxScore
    });
    this.state.gameProgress[hid] = updated;

    // Maintain backwards-compatible legacy gameMasteryMap for trophy/badge ladders
    if (!this.state.gameMasteryMap) {
      this.state.gameMasteryMap = {};
    }
    const heroGame = updated.games[gameId];
    const prevLegacy = this.state.gameMasteryMap[gameId] || { stars: 0, completedCount: 0, highScore: 0 };
    this.state.gameMasteryMap[gameId] = {
      stars: Math.max(prevLegacy.stars || 0, heroGame.stars || 0),
      completedCount: (prevLegacy.completedCount || 0) + 1,
      highScore: Math.max(prevLegacy.highScore || 0, heroGame.highScore || 0),
      lastPlayed: heroGame.lastPlayed
    };
    this.saveState(false);
    return heroGame;
  },

  getRecommendedQuestForHero(heroId = null, now = Date.now()) {
    const hid = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id || 'default';
    const hero = (this.state.heroes || []).find((h) => h.id === hid) || this.state.selectedHero || {};
    const diff = hero.gameDifficulty || 'medium';
    const progress = this.getHeroGameProgress(hid);
    const anyHeroHasGame = Object.values(this.state.gameProgress || {}).some(
      (p) => p && p.games && Object.keys(p.games).length > 0
    );
    return getRecommendedNextQuest(ADVENTURE_GAMES, diff, progress, this.state.gameMasteryMap || {}, {
      now,
      anyHeroHasGame
    });
  },

  getStandardsBreakdownForHero(heroId = null, now = Date.now()) {
    const progress = this.getHeroGameProgress(heroId);
    return getAllStandardsMastery(progress, { now });
  },

  getGameMastery(gameId, heroId = null) {
    if (!this.state.gameMasteryMap) {
      this.state.gameMasteryMap = {};
    }
    const hid = heroId || this.state.selectedHero?.id;
    const perHero = hid ? this.state.gameProgress?.[hid]?.games?.[gameId] : null;
    if (perHero) {
      return {
        stars: 0,
        completedCount: 0,
        highScore: 0,
        ...perHero
      };
    }
    // Prevent sibling leakage: if another hero recorded this game in per-hero storage,
    // do not fall back to legacy global stars for a different sibling.
    const ownedByAnotherHero = Boolean(
      hid &&
      this.state.gameProgress &&
      Object.entries(this.state.gameProgress).some(([k, p]) => k !== hid && p?.games?.[gameId])
    );
    if (ownedByAnotherHero) {
      return { stars: 0, completedCount: 0, highScore: 0 };
    }
    return {
      stars: 0,
      completedCount: 0,
      highScore: 0,
      ...(this.state.gameMasteryMap[gameId] || {})
    };
  },

  setGameDifficulty(difficulty) {
    if (!['easy', 'medium', 'hard'].includes(difficulty)) return;
    if (this.state.selectedHero) {
      this.state.selectedHero.gameDifficulty = difficulty;
    }
    if (this.state.heroes) {
      const hero = this.state.heroes.find(h => h.id === this.state.selectedHero?.id);
      if (hero) hero.gameDifficulty = difficulty;
    }
    Sound.click();
    this.saveState();
  },

  completeAdventureGame(gameId, score = 3, maxScore = 3) {
    const game = ADVENTURE_GAMES.find(g => g.id === gameId);
    if (!game) return { stars: 1, coins: 25, xp: 30, sparks: 10 };

    const currentHero = this.state.selectedHero;
    const activePet = this.getActivePet();
    const petId = activePet.id || 1;

    // Calculate stars earned (1 to 3) from actual accuracy
    const safeMax = Math.max(1, Math.trunc(Number(maxScore) || 1));
    const safeScore = Math.max(0, Math.min(safeMax, Math.trunc(Number(score) || 0)));
    let starsEarned = 1;
    if (safeScore / safeMax >= 0.9) {
      starsEarned = 3;
    } else if (safeScore / safeMax >= 0.6) {
      starsEarned = 2;
    }

    // Persist per-child stars & scores inside state.gameProgress[heroId]
    // and keep legacy gameMasteryMap backwards-compatible
    this.recordAdventureGameMastery(gameId, safeScore, safeMax, currentHero?.id);

    // Calculate rewards
    const baseCoins = game.rewardCoins || 25;
    const bonusCoins = starsEarned === 3 ? 15 : starsEarned === 2 ? 10 : 5;
    const totalCoins = baseCoins + bonusCoins;
    const totalXP = (game.rewardXP || 30) + (starsEarned * 10);
    const sparksEarned = 10;

    // Auto-issue coins & XP
    currentHero.coins = (currentHero.coins || 0) + totalCoins;
    this.addXP(totalXP);

    // Grant Pet Training XP to companion
    this.addPetCareXp(petId, sparksEarned);

    // Boost Joy and Energy of active companion
    const pStats = this.ensurePetStats(petId);
    pStats.joy = Math.min(100, (pStats.joy || 80) + 15);
    pStats.energy = Math.min(100, (pStats.energy || 70) + 10);

    // Log to taskCompletionLogs for Parent Portal Pillar 2 (Cognitive & Motor Milestones)
    // sync. Coins/XP/sparks auto-issue above; Gold Points are queued below
    // for Parent Approval instead of being logged as already-approved.
    const nowIso = new Date().toISOString();
    const logId = generateId('adv_', 6);
    const approvalReqId = 'task_adventure_' + gameId + '_' + Date.now();
    const pendingPoints = starsEarned * 5;
    const completionLog = {
      id: logId,
      taskId: gameId,
      taskTitle: game.title,
      zone: 'Adventure Learning Games',
      subject: game.subject,
      realm: game.realm || game.title,
      starsEarned: starsEarned,
      score: score,
      maxScore: maxScore,
      heroId: currentHero.id,
      heroName: currentHero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: totalCoins,
      pointsAwarded: pendingPoints,
      xpAwarded: totalXP,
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

    if (!this.state.pendingApprovals) this.state.pendingApprovals = [];
    this.state.pendingApprovals.push({
      id: approvalReqId,
      logId,
      kidId: currentHero.id,
      kidName: currentHero.name,
      type: 'task_point_approval',
      taskId: gameId,
      taskTitle: game.title,
      title: game.title,
      zone: 'Adventure Learning Games',
      pendingPoints,
      tokensAwarded: totalCoins,
      xpAwarded: totalXP,
      sparksAwarded: sparksEarned,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending'
    });

    this.logAction(
      `${currentHero.name} mastered ${game.realm || game.title} (${starsEarned}⭐)`,
      `+${totalCoins} Tokens 🪙 auto-issued, +${totalXP} XP, +${sparksEarned * 2} Training XP ⚡ for ${activePet.name} (${pendingPoints} Points ⭐ pending Parent Approval)`
    );

    Sound.fanfare();
    confetti({
      particleCount: 100,
      spread: 90,
      origin: { y: 0.5 },
      colors: ['#f1c40f', '#2ecc71', '#3498db', '#e67e22', '#9b59b6']
    });

    this.saveState();

    return {
      stars: starsEarned,
      coins: totalCoins,
      xp: totalXP,
      sparks: sparksEarned
    };
  },

  completeMovementRoutine(routineId, durationMinutes = 2, posesCompleted = 4, feverBursts = 1) {
    const routine = getMovementRoutine(routineId);
    const currentHero = this.state.selectedHero;
    const activePet = this.getActivePet();
    const petId = activePet.id || 1;

    const coinsEarned = routine.rewardCoins || 40;
    const xpEarned = routine.rewardXP || 60;
    const sparksEarned = (routine.rewardSparks || 10) + (feverBursts > 1 ? 5 : 0);
    const pendingPoints = 10;

    // 1. Rewards to Hero (tokens/XP/sparks auto-issue immediately; Gold
    // Points are queued below for Parent Approval -- previously neither
    // currentHero.points nor the Parent Portal ever saw these points at
    // all, even though the audit log below falsely claimed they were
    // already 'approved').
    currentHero.coins = (currentHero.coins || 0) + coinsEarned;
    this.addXP(xpEarned);
    this.addPetSparks(petId, sparksEarned);

    // 2. Active Pet Training XP & Vitality Boosts
    this.addPetCareXp(petId, sparksEarned);
    const pStats = this.ensurePetStats(petId);
    pStats.joy = Math.min(100, (pStats.joy || 80) + 25);
    pStats.energy = Math.min(100, (pStats.energy || 70) + 20);

    // 3. Movement Session History
    if (!this.state.movementSessionHistory) {
      this.state.movementSessionHistory = [];
    }
    const sessionRecord = {
      id: generateId('move_', 6),
      heroId: this.state.selectedHero?.id || null,
      routineId: routine.id,
      title: routine.title,
      category: routine.category,
      badge: routine.badge,
      durationMinutes: durationMinutes,
      posesCompleted: posesCompleted,
      feverBursts: feverBursts,
      pediatricMarker: routine.pediatricMarker,
      timestamp: Date.now(),
      dateIso: new Date().toISOString(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };
    this.state.movementSessionHistory.unshift(sessionRecord);
    if (this.state.movementSessionHistory.length > 100) {
      this.state.movementSessionHistory.pop();
    }

    // 4. Audit Log for Parent Portal Pillar 2 (Cognitive & Motor Milestones) & Pillar 4
    const logId = 'move_log_' + Date.now();
    const approvalReqId = 'task_movement_' + routine.id + '_' + Date.now();
    const nowIso = new Date().toISOString();
    const completionLog = {
      id: logId,
      taskId: routine.id,
      taskTitle: routine.title,
      zone: 'Gross Motor & Dance Party',
      category: 'gross_motor',
      pediatricMarker: routine.pediatricMarker,
      durationMinutes: durationMinutes,
      posesCompleted: posesCompleted,
      feverBursts: feverBursts,
      heroId: currentHero.id,
      heroName: currentHero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: coinsEarned,
      pointsAwarded: pendingPoints,
      xpAwarded: xpEarned,
      sparksAwarded: sparksEarned,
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

    if (!this.state.pendingApprovals) this.state.pendingApprovals = [];
    this.state.pendingApprovals.push({
      id: approvalReqId,
      logId,
      kidId: currentHero.id,
      kidName: currentHero.name,
      type: 'task_point_approval',
      taskId: routine.id,
      taskTitle: routine.title,
      title: routine.title,
      zone: 'Gross Motor & Dance Party',
      pendingPoints,
      tokensAwarded: coinsEarned,
      xpAwarded: xpEarned,
      sparksAwarded: sparksEarned,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending'
    });

    this.applyChoreTurboBoost(15, 'Movement Routine: ' + routine.title);
    this.logAction(
      `${currentHero.name} rocked ${routine.title}! 🕺💃`,
      `+${coinsEarned} Tokens 🪙 auto-issued, +${xpEarned} XP, +${sparksEarned} Sparks ⚡ for ${activePet.name} (${durationMinutes} mins active). (${pendingPoints} Points ⭐ pending Parent Approval)`
    );

    Sound.fanfare();
    confetti({
      particleCount: 120,
      spread: 100,
      origin: { y: 0.5 },
      colors: ['#f39c12', '#e74c3c', '#9b59b6', '#2ecc71', '#00bcd4']
    });

    this.saveState();

    return {
      coins: coinsEarned,
      xp: xpEarned,
      sparks: sparksEarned,
      durationMinutes: durationMinutes,
      routine: routine
    };
  },

  getMovementStats(heroId = this.state.selectedHero?.id) {
    const allHistory = this.state.movementSessionHistory || [];
    const history = heroId ? allHistory.filter(s => s && s.heroId === heroId) : allHistory;
    const totalMinutes = history.reduce((acc, s) => acc + (s.durationMinutes || 0), 0);
    const morningCount = history.filter(s => s.routineId === 'morning_wake_up').length;
    const afternoonCount = history.filter(s => s.routineId === 'afternoon_wiggle').length;
    const bedtimeCount = history.filter(s => s.routineId === 'bedtime_wind_down').length;
    const freestyleCount = history.filter(s => s.routineId === 'freestyle_disco').length;
    const feverBurstsTotal = history.reduce((acc, s) => acc + (s.feverBursts || 0), 0);

    return {
      totalSessions: history.length,
      totalMinutes,
      morningCount,
      afternoonCount,
      bedtimeCount,
      freestyleCount,
      feverBurstsTotal,
      recentSessions: history.slice(0, 10)
    };
  },

  playAdventureGame(gameId, isWin, score = 3, maxScore = 3) {
    const game = ADVENTURE_GAMES.find(g => g.id === gameId);
    if (!game) return;

    const activePet = this.getActivePet();
    if (activePet.energy < game.energyCost) {
      this.showReward(
        'Pet Needs Energy!',
        'Feed snacks or let your pet rest to restore energy before playing!',
        0,
        0,
        activePet.avatar,
        'battery_low'
      );
      return;
    }

    const id = this.state.selectedHero.activePetId || 1;
    const petStats = this.ensurePetStats(id);
    petStats.energy = Math.max(0, (petStats.energy || 50) - game.energyCost);

    if (isWin) {
      this.completeAdventureGame(gameId, score, maxScore);
    }
  },

  // Which companion voice reads bedtime stories ('' / null = the kid's active pet).
  // A parent setting (parentSettings.bedtimeNarratorPetId); older data kept it in
  // bedtimeSanctuaryState, which a kid's bedtime routine also saves.
  getBedtimeNarratorPetId() {
    const ps = this.state.parentSettings || {};
    if (Object.prototype.hasOwnProperty.call(ps, 'bedtimeNarratorPetId')) return ps.bedtimeNarratorPetId || null;
    return this.state.bedtimeSanctuaryState?.bedtimeVoicePetId || null;
  },

  setBedtimeNarratorPetId(petId) {
    this.updateParentSettings({ bedtimeNarratorPetId: petId ? String(petId) : null });
  },

  getWorldAdventureMapState() {
    if (!this.state.worldAdventureMap) {
      this.state.worldAdventureMap = {
        activeTab: 'path',
        season: 'auto',
        discoveredSecrets: [],
        parentHiddenChests: [
          {
            id: 'chest_streak_starter',
            title: 'Parent Secret Stash: 3-Day Streak Vault',
            description: 'Keep your 3-day habit streak going to crack open this golden crate!',
            rewardCoins: 100,
            rewardSparks: 50,
            requiredStreak: 3,
            unlocked: false,
            biomeId: 'whispering_meadows',
            coordinates: { x: -8, y: 1.8, z: -14 },
            createdAt: Date.now()
          }
        ],
        customLandmarks: [],
        islandTimeOverride: null,
        bedtimeLullabyActive: false,
        selectedWaypointId: null,
        toyBoxInteractions: {
          applesHarvested: 0,
          waterfallSplashes: 0,
          chimesPlayed: 0
        }
      };
    }
    if (!this.state.worldAdventureMap.season) {
      this.state.worldAdventureMap.season = 'auto';
    }
    return this.state.worldAdventureMap;
  },

  setWorldMapTab(tab = 'path') {
    const mapState = this.getWorldAdventureMapState();
    mapState.activeTab = tab === 'island' ? 'island' : 'path';
    if (typeof Sound?.tap === 'function') Sound.tap();
    this.notify();
  },

  setWorldWaypointSelected(waypointId) {
    const mapState = this.getWorldAdventureMapState();
    mapState.selectedWaypointId = waypointId;
    this.notify();
  },

  discoverWorldSecret(shrineId) {
    const mapState = this.getWorldAdventureMapState();
    if (!mapState.discoveredSecrets) mapState.discoveredSecrets = [];
    if (mapState.discoveredSecrets.includes(shrineId)) {
      return { alreadyDiscovered: true };
    }
    const shrine = SECRET_SHRINES.find(s => s.id === shrineId);
    if (!shrine) return { success: false };
    if (shrine.seasonId && shrine.seasonId !== this.getEffectiveSeason()) {
      return { success: false, outOfSeason: true };
    }

    mapState.discoveredSecrets.push(shrineId);

    // Award Rewards (coins/stars/sparks auto-issue immediately; Gold Points
    // are queued below for Parent Approval instead of self-granting)
    const hero = this.state.selectedHero;
    const pendingPoints = Math.round(shrine.rewardCoins / 2);
    hero.coins = (hero.coins || 0) + shrine.rewardCoins;
    hero.stars = (hero.stars || 0) + 1;

    const pId = String(hero.activePetId || '1');
    this.addPetSparks(pId, shrine.rewardSparks || 15);

    const logId = 'shrine_log_' + Date.now();
    const approvalReqId = 'task_shrine_' + shrine.id + '_' + Date.now();
    const nowIso = new Date().toISOString();
    if (!this.state.taskCompletionLogs) this.state.taskCompletionLogs = [];
    this.state.taskCompletionLogs.unshift({
      id: logId,
      taskId: shrine.id,
      taskTitle: shrine.name,
      zone: 'World Map Secrets',
      heroId: hero.id,
      heroName: hero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: shrine.rewardCoins,
      pointsAwarded: pendingPoints,
      status: 'pending',
      approvalRequestId: approvalReqId,
      approvedAt: null,
      rejectedAt: null
    });
    if (this.state.taskCompletionLogs.length > 200) {
      this.state.taskCompletionLogs.pop();
    }
    this.markDomainDirty('task_logs');

    if (!this.state.pendingApprovals) this.state.pendingApprovals = [];
    this.state.pendingApprovals.push({
      id: approvalReqId,
      logId,
      kidId: hero.id,
      kidName: hero.name,
      type: 'task_point_approval',
      taskId: shrine.id,
      title: shrine.name,
      zone: 'World Map Secrets',
      pendingPoints,
      tokensAwarded: shrine.rewardCoins,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending'
    });

    this.logAction(
      `${hero.name} discovered the secret shrine '${shrine.name}'! 🗺️✨`,
      `+${shrine.rewardCoins} Tokens 🪙 auto-issued (${pendingPoints} Points ⭐ pending Parent Approval)`
    );

    if (typeof Sound?.fanfare === 'function') Sound.fanfare();
    safeConfetti({ particleCount: 50, spread: 70, origin: { y: 0.6 } });

    this.saveState();
    return {
      success: true,
      shrine,
      rewardCoins: shrine.rewardCoins,
      rewardSparks: shrine.rewardSparks
    };
  },

  placeParentWorldChest(chestData) {
    const mapState = this.getWorldAdventureMapState();
    if (!mapState.parentHiddenChests) mapState.parentHiddenChests = [];

    const newChest = {
      id: chestData.id || `chest_${Date.now()}`,
      title: chestData.title || 'Parent Mystery Stash',
      description: chestData.description || 'Complete your streaks to unlock!',
      rewardCoins: Number(chestData.rewardCoins) || 100,
      rewardSparks: Number(chestData.rewardSparks) || 50,
      requiredStreak: Number(chestData.requiredStreak) || 3,
      unlocked: false,
      biomeId: chestData.biomeId || 'whispering_meadows',
      coordinates: chestData.coordinates || { x: 0, y: 2, z: 0 },
      createdAt: Date.now()
    };

    mapState.parentHiddenChests.push(newChest);
    this.saveState();
    return newChest;
  },

  unlockParentWorldChest(chestId) {
    const mapState = this.getWorldAdventureMapState();
    const chest = (mapState.parentHiddenChests || []).find(c => c.id === chestId);
    if (!chest || chest.unlocked) return { success: false, reason: 'Already unlocked or not found' };

    const hero = this.state.selectedHero;
    const currentStreak = hero.streak || 1;

    if (currentStreak < chest.requiredStreak) {
      if (typeof Sound?.hit === 'function') Sound.hit();
      return {
        success: false,
        reason: `Need a ${chest.requiredStreak}-day streak! Current streak is ${currentStreak}.`
      };
    }

    chest.unlocked = true;
    // Coins/sparks auto-issue immediately; Gold Points are queued below for
    // Parent Approval instead of self-granting.
    const pendingPoints = Math.round(chest.rewardCoins / 2);
    hero.coins = (hero.coins || 0) + chest.rewardCoins;

    const pId = String(hero.activePetId || '1');
    this.addPetSparks(pId, chest.rewardSparks || 50);

    const logId = 'chest_log_' + Date.now();
    const approvalReqId = 'task_chest_' + chest.id + '_' + Date.now();
    const nowIso = new Date().toISOString();
    if (!this.state.taskCompletionLogs) this.state.taskCompletionLogs = [];
    this.state.taskCompletionLogs.unshift({
      id: logId,
      taskId: chest.id,
      taskTitle: chest.title,
      zone: 'World Map Chests',
      heroId: hero.id,
      heroName: hero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: chest.rewardCoins,
      pointsAwarded: pendingPoints,
      status: 'pending',
      approvalRequestId: approvalReqId,
      approvedAt: null,
      rejectedAt: null
    });
    if (this.state.taskCompletionLogs.length > 200) {
      this.state.taskCompletionLogs.pop();
    }
    this.markDomainDirty('task_logs');

    if (!this.state.pendingApprovals) this.state.pendingApprovals = [];
    this.state.pendingApprovals.push({
      id: approvalReqId,
      logId,
      kidId: hero.id,
      kidName: hero.name,
      type: 'task_point_approval',
      taskId: chest.id,
      title: chest.title,
      zone: 'World Map Chests',
      pendingPoints,
      tokensAwarded: chest.rewardCoins,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending'
    });

    this.logAction(
      `${hero.name} unlocked the chest '${chest.title}'! 📦✨`,
      `+${chest.rewardCoins} Tokens 🪙 auto-issued (${pendingPoints} Points ⭐ pending Parent Approval)`
    );

    if (typeof Sound?.fanfare === 'function') Sound.fanfare();
    safeConfetti({ particleCount: 75, spread: 80, origin: { y: 0.5 } });

    this.saveState();
    return { success: true, chest };
  },

  getEffectiveSeason() {
    const mapState = this.getWorldAdventureMapState();
    const season = mapState.season || mapState.islandSeason || 'auto';
    if (season !== 'auto') return season;
    const month = new Date().getMonth();
    if (month >= 2 && month <= 4) return 'spring';
    if (month >= 5 && month <= 7) return 'summer';
    if (month >= 8 && month <= 10) return 'autumn';
    return 'winter';
  },

  setIslandSeason(season = 'auto') {
    const mapState = this.getWorldAdventureMapState();
    mapState.season = season;
    mapState.islandSeason = season;
    if (typeof Sound?.chirp === 'function') Sound.chirp();
    else if (typeof Sound?.tap === 'function') Sound.tap();
    this.saveState();
    return this.getEffectiveSeason();
  },

  addCustomWorldLandmark(landmarkData) {
    const mapState = this.getWorldAdventureMapState();
    if (!mapState.customLandmarks) mapState.customLandmarks = [];

    const landmark = {
      id: landmarkData.id || `landmark_${Date.now()}`,
      name: landmarkData.name || 'AI Starlight Landmark',
      description: landmarkData.description || 'A magical structure summoned by parent creativity!',
      type: landmarkData.type || 'fort', // 'fort', 'lighthouse', 'observatory', 'fossil_dig', 'launchpad', 'crystal_tree', 'hearth_cabin'
      biomeId: landmarkData.biomeId || 'whispering_meadows',
      icon: landmarkData.icon || 'castle',
      color: landmarkData.color || '#2ecc71',
      coordinates: landmarkData.coordinates || { x: -26, y: 2.2, z: -12 },
      rewardCoins: Number(landmarkData.rewardCoins) || 40,
      rewardSparks: Number(landmarkData.rewardSparks) || 15,
      voiceLine: landmarkData.voiceLine || 'Welcome to our secret hero landmark!',
      interactedCount: 0,
      claimed: false,
      lastInteractedAt: null,
      createdAt: Date.now()
    };

    mapState.customLandmarks.push(landmark);
    this.saveState();
    return landmark;
  },

  removeCustomWorldLandmark(landmarkId) {
    const mapState = this.getWorldAdventureMapState();
    if (!mapState.customLandmarks) return false;
    const initialLen = mapState.customLandmarks.length;
    mapState.customLandmarks = mapState.customLandmarks.filter(l => l.id !== landmarkId);
    if (mapState.customLandmarks.length !== initialLen) {
      this.saveState();
      return true;
    }
    return false;
  },

  interactWithCustomLandmark(landmarkId) {
    const mapState = this.getWorldAdventureMapState();
    const landmark = (mapState.customLandmarks || []).find(l => l.id === landmarkId);
    if (!landmark) return { success: false, reason: 'Landmark not found' };

    const wasClaimed = Boolean(landmark.claimed);
    landmark.interactedCount = (landmark.interactedCount || 0) + 1;
    landmark.lastInteractedAt = Date.now();

    if (wasClaimed) {
      if (typeof Sound?.tap === 'function') Sound.tap();
      return {
        success: true,
        alreadyClaimed: true,
        landmark,
        rewardCoins: 0,
        rewardSparks: 0,
        voiceLine: landmark.voiceLine
      };
    }

    landmark.claimed = true;
    const hero = this.state.selectedHero;
    const coinsAwarded = landmark.rewardCoins || 25;
    const sparksAwarded = landmark.rewardSparks || 10;
    // Coins/sparks auto-issue immediately; Gold Points are queued below for
    // Parent Approval instead of self-granting.
    const pendingPoints = Math.round(coinsAwarded / 2);

    hero.coins = (hero.coins || 0) + coinsAwarded;

    const pId = String(hero.activePetId || '1');
    this.addPetSparks(pId, sparksAwarded);

    const logId = 'landmark_log_' + Date.now();
    const approvalReqId = 'task_landmark_' + landmark.id + '_' + Date.now();
    const nowIso = new Date().toISOString();
    if (!this.state.taskCompletionLogs) this.state.taskCompletionLogs = [];
    this.state.taskCompletionLogs.unshift({
      id: logId,
      taskId: landmark.id,
      taskTitle: landmark.name,
      zone: 'World Map Landmarks',
      heroId: hero.id,
      heroName: hero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded,
      pointsAwarded: pendingPoints,
      status: 'pending',
      approvalRequestId: approvalReqId,
      approvedAt: null,
      rejectedAt: null
    });
    if (this.state.taskCompletionLogs.length > 200) {
      this.state.taskCompletionLogs.pop();
    }
    this.markDomainDirty('task_logs');

    if (!this.state.pendingApprovals) this.state.pendingApprovals = [];
    this.state.pendingApprovals.push({
      id: approvalReqId,
      logId,
      kidId: hero.id,
      kidName: hero.name,
      type: 'task_point_approval',
      taskId: landmark.id,
      title: landmark.name,
      zone: 'World Map Landmarks',
      pendingPoints,
      tokensAwarded: coinsAwarded,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending'
    });

    this.logAction(
      `${hero.name} discovered the landmark '${landmark.name}'! 🏰✨`,
      `+${coinsAwarded} Tokens 🪙 auto-issued (${pendingPoints} Points ⭐ pending Parent Approval)`
    );

    if (typeof Sound?.fanfare === 'function') Sound.fanfare();
    else if (typeof Sound?.chirp === 'function') Sound.chirp();

    this.saveState();

    return {
      success: true,
      alreadyClaimed: false,
      landmark,
      rewardCoins: coinsAwarded,
      rewardSparks: sparksAwarded,
      voiceLine: landmark.voiceLine
    };
  },

  setIslandTimeOverride(override) {
    const mapState = this.getWorldAdventureMapState();
    mapState.islandTimeOverride = override; // null, 'morning', 'day', 'sunset', 'bedtime'
    this.notify();
  },

  toggleBedtimeLullaby(active = null) {
    const mapState = this.getWorldAdventureMapState();
    mapState.bedtimeLullabyActive = active !== null ? Boolean(active) : !mapState.bedtimeLullabyActive;
    if (mapState.bedtimeLullabyActive) {
      if (typeof Sound?.startLullaby === 'function') {
        Sound.startLullaby();
      } else if (typeof Sound?.chirp === 'function') {
        Sound.chirp();
      }
    } else {
      if (typeof Sound?.stopLullaby === 'function') {
        Sound.stopLullaby();
      }
    }
    this.notify();
    return mapState.bedtimeLullabyActive;
  },

  recordToyBoxInteraction(type) {
    const mapState = this.getWorldAdventureMapState();
    if (!mapState.toyBoxInteractions) {
      mapState.toyBoxInteractions = { applesHarvested: 0, waterfallSplashes: 0, chimesPlayed: 0 };
    }
    if (type === 'apple') {
      mapState.toyBoxInteractions.applesHarvested = (mapState.toyBoxInteractions.applesHarvested || 0) + 1;
      const hero = this.state.selectedHero;
      hero.coins = (hero.coins || 0) + 2;
    } else if (type === 'splash') {
      mapState.toyBoxInteractions.waterfallSplashes = (mapState.toyBoxInteractions.waterfallSplashes || 0) + 1;
    } else if (type === 'chime') {
      mapState.toyBoxInteractions.chimesPlayed = (mapState.toyBoxInteractions.chimesPlayed || 0) + 1;
    }
    this.saveState();
  },

  completeWaypointChore(waypointId, opts = {}) {
    const hero = this.state.selectedHero;
    const heroId = hero?.id || this.getSelectedKidId() || 'hero_1';
    const waypoint = this.resolveDynamicWaypoint(waypointId, hero, opts);
    if (!waypoint) return { success: false, ineligible: true };

    const realTaskId = waypoint.choreId || waypoint.choreKey;

    // Prevent duplicate submission while already pending approval OR already done today
    if (this.isTaskPendingApproval(realTaskId, heroId)) {
      return { success: false, alreadyPending: true, waypoint };
    }
    if (this.isChoreClosedForNow(realTaskId, heroId)) {
      return { success: false, alreadyCompleted: true, waypoint };
    }

    const rewards = this.getWaypointRewards(waypoint.id, hero, opts) || {
      coins: waypoint.rewardCoins,
      points: waypoint.rewardPoints ?? Math.round(waypoint.rewardCoins / 2),
      xp: waypoint.rewardXp,
      sparks: waypoint.rewardSparks
    };

    const pId = String(hero.activePetId || '1');
    const pendingPoints = rewards.points;
    const coinsToAward = rewards.coins;
    const xpToAward = rewards.xp;
    const sparksToAward = rewards.sparks;

    // Tokens/XP/Sparks auto-issue immediately; Gold Points are queued below for Parent Approval
    hero.coins = (hero.coins || 0) + coinsToAward;
    hero.xp = (hero.xp || 0) + xpToAward;
    this.addPetSparks(pId, sparksToAward, heroId);

    // 1:1 Parity: Also set matching aliases in habitIslands and taskForest as completed
    const aliases = this.getTaskAliasGroup(realTaskId);
    (this.state.habitIslands || []).forEach(h => {
      if (aliases.includes(h.id)) {
        h.completed = true;
        h.pointsApproved = false;
        this.markDomainDirty('habits');
      }
    });
    (this.state.taskForest || []).forEach(t => {
      if (aliases.includes(t.id)) {
        t.completed = true;
        t.pointsApproved = false;
        this.markDomainDirty('tasks');
      }
    });

    const logId = generateId('compl_', 7);
    const approvalReqId = 'task_waypoint_' + waypoint.id + '_' + Date.now();
    const nowIso = new Date().toISOString();

    if (!this.state.taskCompletionLogs) this.state.taskCompletionLogs = [];
    this.state.taskCompletionLogs.unshift({
      id: logId,
      taskId: realTaskId,
      taskTitle: waypoint.title,
      zone: "Today's Path",
      heroId,
      heroName: hero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: coinsToAward,
      pointsAwarded: pendingPoints,
      xpAwarded: xpToAward,
      sparksAwarded: sparksToAward,
      status: 'pending',
      approvalRequestId: approvalReqId,
      approvedAt: null,
      rejectedAt: null
    });
    if (this.state.taskCompletionLogs.length > 200) this.state.taskCompletionLogs.pop();
    this.markDomainDirty('task_logs');

    if (!this.state.pendingApprovals) this.state.pendingApprovals = [];
    this.state.pendingApprovals.push({
      id: approvalReqId,
      logId,
      kidId: heroId,
      kidName: hero.name,
      type: 'task_point_approval',
      taskId: realTaskId,
      taskTitle: waypoint.title,
      title: waypoint.title,
      zone: "Today's Path",
      pendingPoints,
      tokensAwarded: coinsToAward,
      xpAwarded: xpToAward,
      sparksAwarded: sparksToAward,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending'
    });

    // Sync habit care & pearly gleam if dental
    if (aliases.some((a) => String(a).includes('brush'))) {
      this.syncHabitPetCare('brush_teeth', 'daily_routine');
    }

    this.logAction(
      `${hero.name} completed '${waypoint.title}'`,
      `+${coinsToAward} Tokens 🪙 auto-issued. (${pendingPoints} Points ⭐ pending Parent Approval)`
    );

    if (typeof Sound?.fanfare === 'function') Sound.fanfare();
    safeConfetti({ particleCount: 45, spread: 60, origin: { y: 0.6 } });

    this.saveState();
    return {
      success: true,
      waypoint: {
        ...waypoint,
        rewardCoins: coinsToAward,
        rewardPoints: pendingPoints,
        rewardXp: xpToAward,
        rewardSparks: sparksToAward
      }
    };
  },

  // --- Bedtime AI Storybook Adventure & Bookshelf Library Methods ---
  getBedtimeSanctuaryState() {
    if (!this.state.bedtimeSanctuaryState) {
      this.state.bedtimeSanctuaryState = {
        currentStep: 1,
        pajamasCompletedDate: null,
        selectedMoralId: 'brave_dark',
        customBedtimeWish: '',
        narrationMode: 'rex',
        autoReadMode: true,
        bedtimeVoicePetId: null
      };
    }
    if (this.state.bedtimeSanctuaryState.autoReadMode === undefined) {
      this.state.bedtimeSanctuaryState.autoReadMode = true;
    }
    if (this.state.bedtimeSanctuaryState.bedtimeVoicePetId === undefined) {
      this.state.bedtimeSanctuaryState.bedtimeVoicePetId = null;
    }
    return this.state.bedtimeSanctuaryState;
  },

  updateBedtimeSanctuaryState(partial = {}) {
    this.state.bedtimeSanctuaryState = {
      ...this.getBedtimeSanctuaryState(),
      ...partial
    };
    this.saveState();
    return this.state.bedtimeSanctuaryState;
  },

  completePajamasTidyStep() {
    const today = new Date().toDateString();
    const sanctuary = this.getBedtimeSanctuaryState();
    sanctuary.pajamasCompletedDate = today;
    sanctuary.currentStep = 3;

    const hero = this.state.selectedHero;
    const coinsAwarded = 15;
    const xpAwarded = 10;
    const sparksAwarded = 10;
    const pendingPoints = Math.round(coinsAwarded / 2);
    if (hero) {
      hero.coins = (hero.coins || 0) + coinsAwarded;
      hero.xp = (hero.xp || 0) + xpAwarded;
      this.addPetSparks(hero.activePetId, sparksAwarded, hero.id);

      const logId = generateId('compl_', 7);
      const approvalReqId = 'task_pajamas_' + Date.now();
      const nowIso = new Date().toISOString();

      if (!this.state.taskCompletionLogs) this.state.taskCompletionLogs = [];
      this.state.taskCompletionLogs.unshift({
        id: logId,
        taskId: 'pajamas_tidy',
        taskTitle: 'Pajamas & Tidy Up',
        zone: 'Bedtime Sanctuary',
        heroId: hero.id,
        heroName: hero.name,
        completedAt: nowIso,
        timestamp: Date.now(),
        dateString: new Date().toLocaleDateString(),
        timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        coinsAwarded,
        pointsAwarded: pendingPoints,
        xpAwarded,
        sparksAwarded,
        status: 'pending',
        approvalRequestId: approvalReqId,
        approvedAt: null,
        rejectedAt: null
      });
      if (this.state.taskCompletionLogs.length > 200) this.state.taskCompletionLogs.pop();
      this.markDomainDirty('task_logs');

      if (!this.state.pendingApprovals) this.state.pendingApprovals = [];
      this.state.pendingApprovals.push({
        id: approvalReqId,
        logId,
        kidId: hero.id,
        kidName: hero.name,
        type: 'task_point_approval',
        taskId: 'pajamas_tidy',
        taskTitle: 'Pajamas & Tidy Up',
        title: 'Pajamas & Tidy Up',
        zone: 'Bedtime Sanctuary',
        pendingPoints,
        tokensAwarded: coinsAwarded,
        xpAwarded,
        sparksAwarded,
        date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        timestamp: nowIso,
        status: 'pending'
      });
    }

    this.syncHabitPetCare('clean_toys', 'daily_routine');
    this.logAction('Completed Pajamas & Tidy Up', `+${coinsAwarded} Tokens 🪙 auto-issued. (${pendingPoints} Points ⭐ pending Parent Approval)`);
    if (typeof Sound?.chime === 'function') Sound.chime();
    this.saveState();
    return { success: true, coinsAwarded, xpAwarded };
  },

  getAvailableBedtimeMorals(heroId = null) {
    const targetHeroId = heroId || this.state.selectedHero?.id;
    const heroInArray = (this.state.heroes || []).find(h => h.id === targetHeroId);
    const selected = (this.state.selectedHero?.id === targetHeroId) ? this.state.selectedHero : null;
    const history = selected?.bedtimeHistory || heroInArray?.bedtimeHistory || [];
    const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
    const now = Date.now();

    const recentMoralIds = new Set();
    history.forEach(item => {
      if (item && item.moralId && (now - (item.timestamp || 0)) < THIRTY_DAYS_MS) {
        recentMoralIds.add(item.moralId);
      }
    });

    const currentSeason = this.getEffectiveSeason();
    const inSeasonMorals = BEDTIME_MORALS.filter(m => !m.seasonId || m.seasonId === currentSeason);

    const available = inSeasonMorals.filter(m => !recentMoralIds.has(m.id));
    if (available.length > 0) return available;
    return inSeasonMorals;
  },

  buildChildStoryContext(heroId = null, options = {}) {
    const targetHeroId = heroId || this.state.selectedHero?.id || (this.state.heroes && this.state.heroes[0]?.id) || 'hero_1';
    const hero = (this.state.heroes || []).find(h => h.id === targetHeroId) ||
                 (this.state.selectedHero?.id === targetHeroId ? this.state.selectedHero : null) ||
                 this.state.selectedHero ||
                 (this.state.heroes && this.state.heroes[0]);

    const age = Number(hero?.age) || 5;
    const ageTier = hero?.ageTier || (age <= 4 ? '3-4' : (age <= 6 ? '5-6' : '7+'));

    // 1. Child profile
    const child = {
      heroId: targetHeroId,
      name: hero?.name || 'Little Hero',
      ageTier,
      level: hero?.level || 1,
      title: hero?.title || 'Brave Explorer'
    };

    // 2. Today's completed chores/habits and pet expeditions (household local day)
    const todayStr = this.householdDayKey(options?.now ?? Date.now());
    const completions = this.getTaskCompletionsToday(targetHeroId).filter(
      c => c.category !== 'companion_exploration' && !String(c.taskId || '').startsWith('expedition_')
    );
    const taskTitles = completions.map(c => c.taskTitle || c.taskId).filter(Boolean);
    const uniqueTaskTitles = Array.from(new Set(taskTitles)).slice(0, 4);

    const expeditionsToday = (this.state.expeditionHistory || []).filter(entry =>
      entry &&
      (!entry.heroId || entry.heroId === targetHeroId) &&
      this.householdDayKey(entry.claimedAt || entry.endTime || entry.startTime) === todayStr
    );
    const expeditions = Array.from(new Set(expeditionsToday.map(entry => {
      const rawPet = String(entry.petName || '').trim();
      const shortPet = rawPet ? rawPet.split(/\s+the\s+/i)[0].trim() : '';
      const biome = String(entry.biomeName || entry.postcard?.title || '').trim();
      if (!biome) return '';
      const suffix = /expedition$/i.test(biome) ? '' : ' Expedition';
      return shortPet ? `${shortPet}'s ${biome}${suffix}` : `${biome}${suffix}`;
    }))).filter(Boolean).slice(0, 4);

    const summaryItems = [...uniqueTaskTitles, ...expeditions];
    const summarySentence = summaryItems.length > 0 ? summaryItems.join(', ') : '';

    const daytimeAccomplishments = {
      localDayKey: todayStr,
      completions,
      taskTitles: uniqueTaskTitles,
      expeditions,
      summarySentence
    };

    // 3. Active pet companion details from PETS_DATABASE
    const activePetId = String(hero?.activePetId || '1');
    const petFromDb = resolvePet(this.state.customPets, activePetId) || PETS_DATABASE[0];

    const activePet = {
      id: petFromDb?.id || activePetId,
      key: petFromDb?.key || 'rex',
      name: petFromDb?.name || 'Rex the T-Rex',
      shortName: petFromDb?.shortName || petFromDb?.name || 'Rex',
      title: petFromDb?.title || 'The Apex Stomper',
      element: petFromDb?.element || 'Earth & Thunder',
      archetype: petFromDb?.archetype || 'dino',
      backstory: petFromDb?.backstory || ''
    };

    // 4. Equipped hero gear
    const equippedWeapon = typeof this.getEquippedHeroWeapon === 'function'
      ? (this.getEquippedHeroWeapon(true) || this.getEquippedHeroWeapon(false) || { id: hero?.equippedWeapon || 'laser_toothbrush' })
      : { id: hero?.equippedWeapon || 'laser_toothbrush' };

    // 5. Parent bedtime wish and story preferences
    const parentWish = options?.customWish || options?.parentWish || hero?.bedtimeWish || hero?.parentWish || this.state.parentSettings?.bedtimeWish || this.state.parentSettings?.parentWish || 'Rest peacefully under the glowing starlight';
    const storyPreferences = options?.storyPreferences || hero?.storyPreferences || this.state.parentSettings?.storyPreferences || { theme: 'calm', pace: 'soothing' };

    const gearAndChoices = {
      equippedWeapon,
      parentWish,
      storyPreferences
    };

    return {
      child,
      daytimeAccomplishments,
      activePet,
      gearAndChoices,
      hero: child,
      pet: activePet,
      tasksToday: uniqueTaskTitles,
      parentWish,
      storyPreferences
    };
  },

  getBedtimeStoryLibrary(heroId = null) {
    if (!this.state.bedtimeStoryLibrary) {
      this.state.bedtimeStoryLibrary = [];
    }
    if (!heroId) {
      return this.state.bedtimeStoryLibrary;
    }
    const targetHero = (this.state.heroes || []).find(h => h.id === heroId) ||
                       (this.state.selectedHero?.id === heroId ? this.state.selectedHero : null);
    const targetHeroName = targetHero?.name;

    return this.state.bedtimeStoryLibrary.filter(s => {
      if (s.heroId) {
        return s.heroId === heroId;
      }
      if (targetHeroName && s.heroName) {
        return s.heroName === targetHeroName;
      }
      return this.state.selectedHero?.id === heroId;
    });
  },

  toggleFavoriteBedtimeStory(storyId) {
    if (!this.state.bedtimeStoryLibrary) return false;
    const story = this.state.bedtimeStoryLibrary.find(s => s.id === storyId);
    if (!story) return false;
    story.isFavorite = !story.isFavorite;
    this.markDomainDirty('bedtime_stories');
    this.saveState();
    return story.isFavorite;
  },

  toggleBedtimeStoryFavorite(storyId) {
    return this.toggleFavoriteBedtimeStory(storyId);
  },

  saveBedtimeStory(storyData, heroId = null) {
    if (!this.state.bedtimeStoryLibrary) {
      this.state.bedtimeStoryLibrary = [];
    }
    const storyId = storyData.id || `story_${Date.now()}`;

    // Resolve target child identity for sibling bookshelf isolation
    const targetHeroId = heroId || storyData.heroId || this.state.selectedHero?.id || 'hero_1';
    const targetHero = (this.state.heroes || []).find(h => h.id === targetHeroId) ||
                       (this.state.selectedHero?.id === targetHeroId ? this.state.selectedHero : null);
    const targetHeroName = storyData.heroName || targetHero?.name || 'Little Hero';

    // Assign a constellation star sticker badge if not already present
    let stickerId = storyData.constellationStickerId;
    if (!stickerId) {
      const idx = Math.floor(Math.random() * CONSTELLATION_STICKERS.length);
      stickerId = CONSTELLATION_STICKERS[idx]?.id || 'starlight_dino';
    }

    const newStory = {
      ...storyData,
      id: storyId,
      heroId: targetHeroId,
      heroName: targetHeroName,
      constellationStickerId: stickerId,
      isFavorite: Boolean(storyData.isFavorite),
      savedAt: storyData.savedAt || Date.now()
    };

    const idx = this.state.bedtimeStoryLibrary.findIndex(s => s.id === storyId);
    if (idx >= 0) {
      this.state.bedtimeStoryLibrary[idx] = newStory;
    } else {
      this.state.bedtimeStoryLibrary.unshift(newStory);
    }
    this.markDomainDirty('bedtime_stories');

    // Also mirror to child profile for sibling bookshelf isolation
    if (targetHero) {
      if (!Array.isArray(targetHero.bedtimeStoryLibrary)) {
        targetHero.bedtimeStoryLibrary = [];
      }
      const hStoryIdx = targetHero.bedtimeStoryLibrary.findIndex(s => s.id === storyId);
      if (hStoryIdx >= 0) {
        targetHero.bedtimeStoryLibrary[hStoryIdx] = newStory;
      } else {
        targetHero.bedtimeStoryLibrary.unshift(newStory);
      }
    }

    this.saveState();
    return newStory;
  },

  /** This child's story profile (reading level, tone, pronouns), always valid. */
  getStoryProfile(heroId = null) {
    const id = heroId || this.state.selectedHero?.id;
    const sel = this.state.selectedHero;
    const hero = sel && sel.id === id ? sel : (this.state.heroes || []).find((h) => h.id === id);
    return normalizeStoryProfile(hero?.storyProfile);
  },

  /** Change one child's story profile. Written to the selected child and their heroes[] record. */
  setStoryProfile(heroId, patch = {}) {
    const sel = this.state.selectedHero;
    const inArray = (this.state.heroes || []).find((h) => h.id === heroId);
    const target = sel && sel.id === heroId ? sel : inArray;
    if (!target) return null;
    const next = normalizeStoryProfile({ ...normalizeStoryProfile(target.storyProfile), ...(patch && typeof patch === 'object' ? patch : {}) });
    target.storyProfile = next;
    if (inArray && inArray !== target) inArray.storyProfile = { ...next };
    if (inArray && inArray === target && sel && sel.id === heroId) sel.storyProfile = { ...next };
    this.saveState();
    return next;
  },

  /** This child's Picture Book Library state (level, read-along, bookmarks, recent reads). */
  getPictureBookLibrary(heroId = null) {
    const id = heroId || this.state.selectedHero?.id;
    const sel = this.state.selectedHero;
    const hero = sel && sel.id === id ? sel : (this.state.heroes || []).find((h) => h.id === id);
    return normalizePictureBookLibrary(hero?.pictureBookLibrary, hero);
  },

  /** Persist a hero's pictureBookLibrary to both selectedHero and heroes[] without touching top-level keys. */
  _writePictureBookLibrary(heroId, next) {
    const id = heroId || this.state.selectedHero?.id;
    const sel = this.state.selectedHero;
    const inArray = (this.state.heroes || []).find((h) => h.id === id);
    const clone = {
      preferredLevel: next.preferredLevel,
      readAlongOnly: next.readAlongOnly,
      savedSlugs: [...next.savedSlugs],
      recentlyOpened: next.recentlyOpened.map((item) => ({ ...item }))
    };
    if (sel && sel.id === id) sel.pictureBookLibrary = clone;
    if (inArray) {
      inArray.pictureBookLibrary = {
        preferredLevel: next.preferredLevel,
        readAlongOnly: next.readAlongOnly,
        savedSlugs: [...next.savedSlugs],
        recentlyOpened: next.recentlyOpened.map((item) => ({ ...item }))
      };
    }
    this.saveState();
    return clone;
  },

  /** Update a child's Picture Book Library filter preferences (preferredLevel / readAlongOnly). */
  setPictureBookLibraryPrefs(heroId, patch = {}) {
    const id = heroId || this.state.selectedHero?.id;
    const sel = this.state.selectedHero;
    const inArray = (this.state.heroes || []).find((h) => h.id === id);
    const target = sel && sel.id === id ? sel : inArray;
    if (!target) return null;
    const current = normalizePictureBookLibrary(target.pictureBookLibrary, target);
    const next = normalizePictureBookLibrary(
      { ...current, ...(patch && typeof patch === 'object' ? patch : {}) },
      target
    );
    return this._writePictureBookLibrary(id, next);
  },

  /** Bookmark or unbookmark a StoryWeaver picture book for the active (or specified) hero. */
  toggleSavedPictureBook(slug, heroId = null) {
    const id = heroId || this.state.selectedHero?.id;
    const sel = this.state.selectedHero;
    const inArray = (this.state.heroes || []).find((h) => h.id === id);
    const target = sel && sel.id === id ? sel : inArray;
    if (!target || typeof slug !== 'string') return { saved: false, savedSlugs: [] };
    const cleanSlug = slug.trim();
    if (!/^[0-9]+-[a-z0-9-]+$/i.test(cleanSlug)) return { saved: false, savedSlugs: [] };

    const current = normalizePictureBookLibrary(target.pictureBookLibrary, target);
    const exists = current.savedSlugs.includes(cleanSlug);
    const savedSlugs = exists
      ? current.savedSlugs.filter((s) => s !== cleanSlug)
      : [cleanSlug, ...current.savedSlugs].slice(0, PICTURE_BOOK_SAVED_MAX);

    const next = normalizePictureBookLibrary({ ...current, savedSlugs }, target);
    this._writePictureBookLibrary(id, next);
    return { saved: !exists, savedSlugs: next.savedSlugs };
  },

  /** Record a recently opened StoryWeaver picture book on the hero's shelf (never touches taskCompletionLogs). */
  recordPictureBookOpen(book, heroId = null) {
    const id = heroId || this.state.selectedHero?.id;
    const sel = this.state.selectedHero;
    const inArray = (this.state.heroes || []).find((h) => h.id === id);
    const target = sel && sel.id === id ? sel : inArray;
    if (!target) return null;

    const entry = normalizeRecentPictureBook({
      ...(book && typeof book === 'object' ? book : {}),
      openedAt: Number.isFinite(Number(book?.openedAt)) && Number(book?.openedAt) > 0 ? Number(book.openedAt) : Date.now()
    });
    if (!entry) return null;

    const current = normalizePictureBookLibrary(target.pictureBookLibrary, target);
    const recentlyOpened = [
      entry,
      ...current.recentlyOpened.filter((item) => item.slug !== entry.slug)
    ].slice(0, PICTURE_BOOK_RECENT_MAX);

    const next = normalizePictureBookLibrary({ ...current, recentlyOpened }, target);
    this._writePictureBookLibrary(id, next);
    return entry;
  },

  getStoryControls() {
    return normalizeStoryControls(this.state.parentSettings?.storyControls);
  },

  updateStoryControls(patch = {}) {
    const next = normalizeStoryControls({ ...this.getStoryControls(), ...(patch && typeof patch === 'object' ? patch : {}) });
    this.updateParentSettings({ storyControls: next });
    return next;
  },

  getStorySafetyLog() {
    return normalizeSafetyLog(this.state.parentSettings?.storySafetyLog);
  },

  /** Record what a story filter did (reason codes only). Quietly ignores unknown event kinds. */
  logStorySafetyEvent(event) {
    const log = appendSafetyEvent(this.state.parentSettings?.storySafetyLog, event);
    this.state.parentSettings = { ...this.state.parentSettings, storySafetyLog: log };
    this.saveState();
    return log;
  },

  clearStorySafetyLog() {
    this.updateParentSettings({ storySafetyLog: [] });
  },

  /** The parent-controlled fields a child's story request carries. */
  getStoryRequestFields(heroId = null) {
    return requestFromControls(this.getStoryProfile(heroId), this.getStoryControls());
  },

  /** This child's story memory (plot ledger + friends met), always a valid bounded object. */
  getStoryMemory(heroId = null) {
    const id = heroId || this.state.selectedHero?.id;
    const sel = this.state.selectedHero;
    const hero = sel && sel.id === id ? sel : (this.state.heroes || []).find((h) => h.id === id);
    return normalizeStoryMemory(hero?.storyMemory);
  },

  /**
   * Record a finished story in this child's memory. Idempotent by story id (the app completes a
   * story from two places), and written to the selected child and their heroes[] record so a
   * sibling switch or a cloud merge cannot lose it. Does not save; callers save right after.
   */
  commitStoryMemory(heroId, storyData) {
    if (!storyData) return null;
    const sel = this.state.selectedHero;
    const inArray = (this.state.heroes || []).find((h) => h.id === heroId);
    const target = sel && sel.id === heroId ? sel : inArray;
    if (!target) return null;
    const next = commitStory(normalizeStoryMemory(target.storyMemory), storyData);
    target.storyMemory = next;
    if (inArray && inArray !== target) {
      inArray.storyMemory = mergeStoryMemory(inArray.storyMemory, next);
    }
    return next;
  },

  completeBedtimeStory(storyData) {
    const hero = this.state.selectedHero || (this.state.heroes && this.state.heroes[0]);
    const heroId = hero?.id || 'hero_1';

    // Always save/update the story in the bookshelf first so no story is ever lost,
    // even if today's sleep_on_time reward is already pending parent approval.
    // Remember the plot first: memory must not depend on whether today's reward is pending approval.
    this.commitStoryMemory(heroId, storyData);
    const savedStory = this.saveBedtimeStory(storyData, heroId);

    // Enforce the one completion payout at a time invariant:
    // Call isTaskPendingApproval('sleep_on_time', hero.id). If true, return failure message.
    if (this.isTaskPendingApproval('sleep_on_time', heroId)) {
      return {
        success: false,
        alreadyPending: true,
        story: savedStory,
        message: 'Bedtime story completion is already pending parent approval.'
      };
    }

    // Dynamically calculate rewards from parent-configured settings using getWaypointRewards('wp_bedtime')
    const wpRewards = this.getWaypointRewards('wp_bedtime') || {
      coins: 30,
      points: 15,
      xp: 20,
      sparks: 15
    };
    const coinsAwarded = Number(wpRewards.coins) || 30;
    const pointsToQueue = Number(wpRewards.points) || Math.round(coinsAwarded / 2);
    const xpAwarded = Number(wpRewards.xp) || 20;
    const sparksAwarded = Number(wpRewards.sparks) || 15;

    if (hero) {
      // Auto-issue Tokens (coins), Hero XP, and Pet Sparks immediately upon valid submission
      hero.coins = (hero.coins || 0) + coinsAwarded;
      hero.tokens = (hero.tokens ?? hero.coins ?? 0);
      hero.xp = (hero.xp || 0) + xpAwarded;
      this.addPetSparks(hero.activePetId || '1', sparksAwarded, hero.id);

      // Anti-Repetition Story Memory:
      // Track last 25 story records containing { seed, archetype, title, chapterOpenings, timestamp } per child (heroId)
      const chapterOpenings = Array.isArray(storyData?.chapters)
        ? storyData.chapters.map(ch => (ch.chapterText || ch.text || '').slice(0, 120)).filter(Boolean)
        : (Array.isArray(storyData?.acts) ? storyData.acts.map(a => (a.text || '').slice(0, 120)).filter(Boolean) : []);

      if (!Array.isArray(hero.bedtimeHistory)) {
        hero.bedtimeHistory = [];
      }
      hero.bedtimeHistory.unshift({
        id: storyData?.id || `story_${Date.now()}`,
        seed: storyData?.seed || storyData?.combinatorialSeed || Date.now(),
        archetype: storyData?.archetype || storyData?.archetypeId || storyData?.realmId || 'calm_journey',
        archetypeId: storyData?.archetypeId || storyData?.archetype || storyData?.realmId || 'calm_journey',
        title: storyData?.title || 'Bedtime Story',
        moralId: storyData?.moralId || 'brave_dark',
        chapterOpenings,
        timestamp: Date.now()
      });
      if (hero.bedtimeHistory.length > 25) {
        hero.bedtimeHistory = hero.bedtimeHistory.slice(0, 25);
      }

      // Also mirror to matching hero in heroes array
      const hIdx = (this.state.heroes || []).findIndex(h => h.id === hero.id);
      if (hIdx !== -1) {
        this.state.heroes[hIdx].coins = hero.coins;
        this.state.heroes[hIdx].tokens = hero.tokens;
        this.state.heroes[hIdx].xp = hero.xp;
        this.state.heroes[hIdx].bedtimeHistory = hero.bedtimeHistory;
      }

      const logId = generateId('compl_', 7);
      const approvalReqId = 'task_point_approval_bedtime_story_' + Date.now();
      const nowIso = new Date().toISOString();

      if (!this.state.taskCompletionLogs) this.state.taskCompletionLogs = [];
      this.state.taskCompletionLogs.unshift({
        id: logId,
        taskId: 'bedtime_story',
        taskTitle: storyData?.title || 'Sleep on Time',
        zone: "Today's Path",
        heroId: hero.id,
        heroName: hero.name,
        completedAt: nowIso,
        timestamp: Date.now(),
        dateString: new Date().toLocaleDateString(),
        timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        coinsAwarded: 0,
        pointsAwarded: pointsToQueue,
        xpAwarded,
        sparksAwarded,
        status: 'pending',
        approvalRequestId: approvalReqId,
        approvedAt: null,
        rejectedAt: null
      });
      if (this.state.taskCompletionLogs.length > 200) this.state.taskCompletionLogs.pop();
      this.markDomainDirty('task_logs');

      // Gold Points are NEVER auto-issued. Queue Gold Points in pendingApprovals with full delta schema
      this.enqueuePendingApproval({
        id: approvalReqId,
        logId,
        kidId: hero.id,
        kidName: hero.name,
        type: 'task_point_approval',
        taskId: 'bedtime_story',
        taskTitle: 'Sleep on Time',
        title: storyData?.title || 'Sleep on Time',
        zone: "Today's Path",
        tokensAwarded: coinsAwarded,
        xpAwarded,
        sparksAwarded,
        pendingPoints: pointsToQueue,
        date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        timestamp: nowIso,
        status: 'pending'
      });
    }

    // 1:1 Parity: Mark sleep_on_time aliases in habitIslands and taskForest as completed
    const aliases = this.getTaskAliasGroup('sleep_on_time');
    (this.state.habitIslands || []).forEach(h => {
      if (aliases.includes(h.id)) {
        h.completed = true;
        h.pointsApproved = false;
        this.markDomainDirty('habits');
      }
    });
    (this.state.taskForest || []).forEach(t => {
      if (aliases.includes(t.id)) {
        t.completed = true;
        t.pointsApproved = false;
        this.markDomainDirty('tasks');
      }
    });

    // Quiet habit sync: award pet-care bond/pearly gleam for the bedtime habit (sparks already awarded above).
    const activePet = this.getActivePet ? this.getActivePet() : null;
    const petName = activePet?.name || activePet?.shortName || 'Rex';

    this.syncHabitPetCare('sleep_on_time', 'daily_routine', hero?.activePetId, false);
    this.toggleBedtimeLullaby(true);

    // Non-blocking log per kid_voice_companion_guidelines.md (NO blocking full-screen modal)
    this.logAction('Completed Bedtime Storybook Adventure', `Read "${storyData?.title || 'Bedtime Story'}" with ${petName}. +${coinsAwarded} 🪙 auto-issued, +${sparksAwarded} ⚡. (${pointsToQueue} Points ⭐ pending Parent Approval)`);

    if (typeof Sound?.bloop === 'function') Sound.bloop();

    this.saveState();

    return {
      success: true,
      story: savedStory,
      rewardCoins: coinsAwarded,
      rewardSparks: sparksAwarded,
      sparksAwarded: sparksAwarded,
      rewardXp: xpAwarded,
      pendingPoints: pointsToQueue
    };
  },

  awardDancePartyRewards(coins, sourceKey = 'dance_party') {
    const amt = Math.trunc(Number(coins) || 0);
    if (amt <= 0) return null;
    const hero = this.getSelectedHero() || this.state.selectedHero;
    if (!hero) return null;
    if (isLegacyLedger()) {
      hero.coins = (Number(hero.coins) || 0) + amt; // LEGACY_LEDGER
      return { coins: hero.coins };
    }
    const actId = activityTxnId(hero.id, 'dance_party', sourceKey, String(Date.now()));
    return ledgerClient.run('recordActivity', {
      heroId: hero.id,
      activityType: 'dance_party',
      activityId: actId,
      taskId: sourceKey,
      requestedTokens: amt
    }, {
      idemId: actId,
      optimistic: { heroId: hero.id, txnId: actId, deltas: { [CURRENCIES.HABIT_TOKENS]: amt } }
    });
  },

  awardWorldMapRewards(coins, xp, sourceKey = 'world_map') {
    const c = Math.trunc(Number(coins) || 0);
    const x = Math.trunc(Number(xp) || 0);
    const hero = this.getSelectedHero() || this.state.selectedHero;
    if (!hero) return null;
    if (isLegacyLedger()) {
      if (c > 0) hero.coins = (Number(hero.coins) || 0) + c; // LEGACY_LEDGER
      if (x > 0) hero.xp = (Number(hero.xp) || 0) + x; // LEGACY_LEDGER
      return { coins: hero.coins, xp: hero.xp };
    }
    const actId = activityTxnId(hero.id, 'world_map', sourceKey, String(Date.now()));
    return ledgerClient.run('recordActivity', {
      heroId: hero.id,
      activityType: 'world_map',
      activityId: actId,
      taskId: sourceKey,
      requestedTokens: c,
      requestedXp: x
    }, {
      idemId: actId,
      optimistic: {
        heroId: hero.id,
        txnId: actId,
        deltas: {
          [CURRENCIES.HABIT_TOKENS]: c,
          [CURRENCIES.HERO_XP]: x
        }
      }
    });
  }
};

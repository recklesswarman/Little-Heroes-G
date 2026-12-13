import { Sound } from '../../audio/sfx.js';
import confetti from 'canvas-confetti';
import { safeConfetti } from '../../utils/safeConfetti.js';
import { walletService, isLegacyLedger } from '../../services/walletService.js';
import { ledgerClient } from '../../services/ledgerClient.js';
import {
  sanitizeInterests,
  sanitizeReadingLevel,
  sanitizeFocusHabits,
  resolveEffectiveFocusHabits
} from '../../../shared/heroPersonalization.js';
import { triggerInteractiveCelebration, closeInteractiveCelebration } from '../../components/InteractiveCelebrationOverlay.js';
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
import {
  KID_AVATARS,
  defaultState
} from './shared.js';

export const heroesSlice = {
  getOnboardingStage() {
    return this.state?.household?.onboardingStage === 'completed' ? 'completed' : 'first_quest';
  },

  isOnboardingFirstQuest() {
    return this.getOnboardingStage() === 'first_quest';
  },

  // Complete onboarding: supports both 3-step hero setup wizard payload and progressive first-quest stage unlock
  completeOnboarding({ name, avatar, gameDifficulty, petId, save = true } = {}) {
    if (!this.state) return;
    if (!this.state.household || typeof this.state.household !== 'object') {
      this.state.household = { ...defaultState.household };
    }
    const wasStageCompleted = this.state.household.onboardingStage === 'completed';
    this.state.household.onboardingStage = 'completed';

    const hasWizardPayload =
      name !== undefined ||
      avatar !== undefined ||
      gameDifficulty !== undefined ||
      petId !== undefined;

    if (hasWizardPayload) {
      const hero = (this.state.heroes || []).find((h) => h.id === this.state.selectedHero?.id) || this.state.selectedHero;
      if (!hero) return;
      const trimmedName = typeof name === 'string' ? name.trim() : '';
      if (trimmedName) {
        hero.name = trimmedName;
        this.state.selectedHero.name = trimmedName;
      }
      if (avatar) {
        hero.avatar = avatar;
        this.state.selectedHero.avatar = avatar;
      }
      if (gameDifficulty && ['easy', 'medium', 'hard'].includes(gameDifficulty)) {
        hero.gameDifficulty = gameDifficulty;
        this.state.selectedHero.gameDifficulty = gameDifficulty;
      }
      hero.hasCompletedOnboarding = true;
      this.state.selectedHero.hasCompletedOnboarding = true;

      if (petId) {
        this.choosePet(String(petId), 'starter');
        return;
      }
      if (save) {
        this.saveState();
        this.notify();
      }
      return;
    }

    if (!wasStageCompleted && save) {
      this.saveState();
    }
  },

  getSelectedHero() {
    return this.state?.selectedHero || (this.state?.heroes && this.state.heroes[0]) || null;
  },

  getSelectedKidId() {
    return this.state?.selectedKidId || this.getSelectedHero()?.id || (this.state?.heroes && this.state.heroes[0]?.id) || null;
  },

  navigate(viewName, params = {}) {
    let targetView = viewName;
    let requestedSanctuaryDrawer = params?.drawer || null;
    const requestedWardrobeCategory = params?.wardrobeCategory || null;

    const legacySanctuaryDrawers = {
      pet_bath: 'bath',
      pet_roster: 'roster',
      pet_locker: 'wardrobe'
    };

    if (targetView === 'learn' || targetView === '/learn') {
      targetView = 'adventures_map';
    } else if (targetView === 'boost' || targetView === '/boost') {
      targetView = 'battle';
    } else if (targetView === 'hero_forge' || targetView === 'hero-forge') {
      targetView = 'hero_hq';
    } else if (legacySanctuaryDrawers[targetView]) {
      requestedSanctuaryDrawer = requestedSanctuaryDrawer || legacySanctuaryDrawers[targetView];
      targetView = 'pet_sanctuary';
    }

    if (targetView === 'pet_sanctuary' && (requestedSanctuaryDrawer || requestedWardrobeCategory)) {
      const sanct = this.getPetSanctuaryState();
      if (requestedSanctuaryDrawer) {
        sanct.activeDrawer = requestedSanctuaryDrawer;
      }
      if (requestedWardrobeCategory) {
        sanct.wardrobeCategory = requestedWardrobeCategory;
      }
    }

    if (targetView === 'parent_portal' && !this.isParentUnlocked()) {
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('open-parent-modal'));
      }
      return;
    }

    const isBattleTarget = ['battle', 'ar_battle', 'dental_battle', 'boost', '/boost'].includes(targetView);
    const wasBattleView = ['battle', 'ar_battle', 'dental_battle', 'boost', '/boost'].includes(this.state.activeView);

    if (this.state.activeView !== targetView) {
      if (wasBattleView && !isBattleTarget) {
        const col = this.getBossColosseumState();
        col.isVictoryModalOpen = false;
        col.isDefeatModalOpen = false;
        col.hasAwardedVictory = false;
        col.victoryReward = null;
        col.defeatInfo = null;
        this.state.hasExplicitBossSelection = false;
        this.state.activeWaypointChoreKey = null;
      }
      if (isBattleTarget && !wasBattleView) {
        const col = this.getBossColosseumState();
        if (!col.isVictoryModalOpen && !col.isDefeatModalOpen) {
          col.hasAwardedVictory = false;
          col.victoryReward = null;
        }
      }
      this.state.previousView = this.state.activeView;
      this.state.activeView = targetView;
      if (params.petId) this.state.selectedPetDetailId = params.petId;
      if (params.gameId) this.state.selectedAdventureGameId = params.gameId;
      Sound.click();
      this._persistViewState();
      this.notify();
      if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }

      // When kid selects the pet sanctuary for the first time after profile creation:
      if (targetView === 'hero_hq') {
        this.checkHQMilestoneUnlocks();
      }
      if (targetView === 'pet_pen' || targetView === 'pet_sanctuary') {
        const hero = this.state.selectedHero;
        if (!hero?.hasChosenStarterPet || !hero?.unlockedPetIds || hero.unlockedPetIds.length === 0) {
          setTimeout(() => {
            this.openPetSelectionModal('starter');
          }, 350);
        }
      }
    } else if (targetView === 'pet_pen' || targetView === 'pet_sanctuary') {
      if (requestedSanctuaryDrawer || requestedWardrobeCategory) {
        this.notify();
      }
      const hero = this.state.selectedHero;
      if (!hero?.hasChosenStarterPet || !hero?.unlockedPetIds || hero.unlockedPetIds.length === 0) {
        this.openPetSelectionModal('starter');
      }
    }
  },

  setView(viewName, params = {}) {
    this.navigate(viewName, params);
  },

  setActiveWorkoutId(id) {
    this.state.activeWorkoutId = id;
    this.saveState();
  },

  // Per-kid easy-reading font (Atkinson Hyperlegible) toggle (Parent Portal)
  setKidReadingFont(kidId, enabled) {
    const hero = this.state.heroes.find(h => h.id === kidId);
    if (!hero) return;
    hero.readingFont = Boolean(enabled);
    if (this.state.selectedHero?.id === kidId) {
      this.state.selectedHero.readingFont = hero.readingFont;
    }
    this.logAction(`Parent turned ${hero.readingFont ? 'on' : 'off'} easy-reading font for ${hero.name}`, 'Reading Font');
    Sound.click();
    this.saveState();
  },

  recordLetterPractice(letter) {
    const normalized = String(letter || '').trim().toUpperCase();
    if (!/^[A-Z]$/.test(normalized)) return false;
    const hero = this.state?.selectedHero;
    if (!hero) return false;
    const current = Array.isArray(hero.practicedLetters) ? hero.practicedLetters : [];
    if (current.includes(normalized)) {
      if (!Array.isArray(hero.practicedLetters)) hero.practicedLetters = [...current];
      return false;
    }
    const next = [...current, normalized];
    hero.practicedLetters = next;
    const listHero = Array.isArray(this.state.heroes)
      ? this.state.heroes.find((h) => h.id === hero.id)
      : null;
    if (listHero) {
      listHero.practicedLetters = [...next];
    }
    this.saveState();
    return true;
  },

  // 4. PER-KID DIFFICULTY CONTROLS (Parent Portal)
  setKidDifficulty(kidId, difficultyLevel) {
    const hero = this.state.heroes.find(h => h.id === kidId);
    if (hero) {
      hero.gameDifficulty = difficultyLevel;
      if (this.state.selectedHero?.id === kidId) {
        this.state.selectedHero.gameDifficulty = difficultyLevel;
      }
      this.logAction(`Parent set ${hero.name}'s learning level to ${difficultyLevel.toUpperCase()}`, `Learning Level: ${difficultyLevel}`);
      Sound.click();
      this.saveState();
    }
  },

  // 5. PROFILE THEMES (Buy & Equip)
  buyProfileTheme(themeId) {
    const theme = this.state.profileThemes.find(t => t.id === themeId);
    if (!theme) return;

    if (this.state.selectedHero.unlockedThemes?.includes(themeId)) {
      this.equipProfileTheme(themeId);
      return;
    }

    if (theme.seasonId && theme.seasonId !== this.getEffectiveSeason()) {
      // Defense in depth: never trust client-side visibility alone to gate
      // a purchase -- a season-exclusive theme can't be bought out of season.
      return;
    }

    if (this.state.selectedHero.coins < theme.costCoins) {
      Sound.hit();
      this.showReward('Need More Tokens!', `You need ${theme.costCoins - this.state.selectedHero.coins} more Habit Tokens to unlock this profile theme!`, 0, 0, null, 'palette');
      return;
    }

    this.state.selectedHero.coins -= theme.costCoins;
    if (!this.state.selectedHero.unlockedThemes) this.state.selectedHero.unlockedThemes = [];
    this.state.selectedHero.unlockedThemes.push(themeId);
    this.state.selectedHero.equippedProfileTheme = themeId;
    
    // Update active hero in heroes array
    const h = this.state.heroes.find(hero => hero.id === this.state.selectedHero.id);
    if (h) {
      if (!h.unlockedThemes) h.unlockedThemes = [];
      h.unlockedThemes.push(themeId);
      h.equippedProfileTheme = themeId;
    }

    this.saveState();

    // Mystery Surprise Unboxing: Theme arrives in a Glowing Treasure Chest!
    this.openMysterySurprise({
      type: 'chest',
      title: `${theme.name} Theme`,
      image: null,
      icon: 'palette',
      desc: `"${theme.name}" is now unlocked and equipped on your hero profile!`,
      category: 'Profile Theme',
      xpEarned: 25
    });
  },

  equipProfileTheme(themeId) {
    const theme = this.state.profileThemes.find(t => t.id === themeId);
    if (theme) {
      this.state.selectedHero.equippedProfileTheme = themeId;
      const h = this.state.heroes.find(hero => hero.id === this.state.selectedHero.id);
      if (h) h.equippedProfileTheme = themeId;
      Sound.click();
      this.showReward('Theme Equipped!', `"${theme.name}" is now styling your hero profile!`, 0, 0, null, 'palette');
      this.saveState();
    }
  },

  addXP(amount) {
    const hero = this.state.selectedHero;
    hero.xp += amount;
    let levelsGained = 0;
    let bonusCoinsEarned = 0;
    while (hero.xp >= hero.xpNext) {
      hero.level += 1;
      hero.xp = hero.xp - hero.xpNext;
      hero.xpNext = Math.round(hero.xpNext * 1.35);
      hero.coins += 50;
      levelsGained += 1;
      bonusCoinsEarned += 50;
    }

    if (levelsGained > 0) {
      Sound.levelUp();
      Sound.sparkle();
      Sound.coin();

      safeConfetti({
        particleCount: 120,
        spread: 100,
        origin: { y: 0.5 },
        colors: ['#f1c40f', '#2ecc71', '#54e98a', '#ffffff']
      });

      this.showReward(
        `LEVEL UP! Hero Level ${hero.level}!`,
        levelsGained > 1
          ? `You unlocked new equipment and earned +${bonusCoinsEarned} Bonus Tokens across ${levelsGained} levels!`
          : 'You unlocked new equipment and earned +50 Bonus Tokens!',
        bonusCoinsEarned,
        0,
        hero.avatar,
        'military_tech'
      );
    }

    return { levelsGained, bonusCoinsEarned };
  },

  addCoins(amount) {
    if (!amount || isNaN(amount)) return;
    const hero = this.state.selectedHero;
    if (!hero) return;
    hero.coins = (hero.coins || 0) + Number(amount);
    this.saveState();
  },

  getSavedHeroCards() {
    return this.state.savedHeroCards || [];
  },

  saveHeroCard(cardData) {
    if (!this.state.savedHeroCards) {
      this.state.savedHeroCards = [];
    }
    const newCard = {
      id: 'hero_card_' + Date.now(),
      createdAt: new Date().toISOString(),
      dateStr: new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }),
      ...cardData
    };
    this.state.savedHeroCards.unshift(newCard);
    if (this.state.savedHeroCards.length > 50) {
      this.state.savedHeroCards = this.state.savedHeroCards.slice(0, 50);
    }
    if (this.state.selectedHero) {
      this.state.selectedHero.savedHeroCards = [...this.state.savedHeroCards];
    }
    Sound.cameraShutter();
    confetti({
      particleCount: 50,
      spread: 65,
      origin: { y: 0.5 }
    });
    this.saveState();
    return newCard;
  },

  deleteHeroCard(cardId) {
    if (!this.state.savedHeroCards) return;
    this.state.savedHeroCards = this.state.savedHeroCards.filter(c => c.id !== cardId);
    if (this.state.selectedHero) {
      this.state.selectedHero.savedHeroCards = [...this.state.savedHeroCards];
    }
    Sound.pop();
    this.saveState();
  },

  switchHero(heroId) {
    // 1. Sync outgoing selectedHero state back into heroes array first
    this.syncSelectedHeroWithHeroes();

    const hero = this.state.heroes.find((h) => h.id === heroId);
    if (hero) {
      if (!hero.unlockedPetIds) {
        hero.unlockedPetIds = hero.activePetId ? [hero.activePetId] : [];
      }
      if (hero.hasChosenStarterPet === undefined) {
        hero.hasChosenStarterPet = hero.unlockedPetIds.length > 0;
      }
      if (!hero.habitatSlots) {
        hero.habitatSlots = Math.max(1, hero.unlockedPetIds.length);
      }

      this.state.selectedKidId = hero.id;
      this.state.selectedHero.id = hero.id;
      this.state.selectedHero.name = hero.name;
      this.state.selectedHero.title = hero.role;
      this.state.selectedHero.avatar = hero.avatar;
      this.state.selectedHero.level = hero.level || 1;
      this.state.selectedHero.points = hero.points || 0;
      this.state.selectedHero.coins = hero.coins || 0;
      this.state.selectedHero.tokens = hero.tokens !== undefined ? Number(hero.tokens) : (hero.coins || 0);
      this.state.selectedHero.xp = hero.xp || 0;
      this.state.selectedHero.xpNext = hero.xpNext || 100;
      this.state.selectedHero.sparks = hero.sparks || 0;
      this.state.selectedHero.evolutionSparks = hero.evolutionSparks || hero.sparks || 0;
      this.state.selectedHero.petSparkMap = hero.petSparkMap ? { ...hero.petSparkMap } : {};
      if (hero.hasChosenStarterPet === false) {
        this.state.selectedHero.activePetId = hero.activePetId ? String(hero.activePetId) : null;
        this.state.selectedHero.unlockedPetIds = Array.isArray(hero.unlockedPetIds) ? hero.unlockedPetIds.map(String) : [];
        this.state.selectedHero.hasChosenStarterPet = false;
      } else {
        const rawPetId = hero.activePetId || (hero.unlockedPetIds?.[0] || '1');
        this.state.selectedHero.activePetId = rawPetId ? String(rawPetId) : '1';
        this.state.selectedHero.unlockedPetIds = (hero.unlockedPetIds || ['1']).map(String);
        this.state.selectedHero.hasChosenStarterPet = hero.hasChosenStarterPet ?? (this.state.selectedHero.unlockedPetIds.length > 0);
      }
      this.state.selectedHero.hasCompletedOnboarding = Boolean(hero.hasCompletedOnboarding);
      this.state.selectedHero.habitatSlots = hero.habitatSlots || 1;
      this.state.selectedHero.streak = hero.streak || 1;
      this.state.selectedHero.stars = hero.stars ?? 0;
      this.state.selectedHero.practicedLetters = Array.isArray(hero.practicedLetters) ? [...hero.practicedLetters] : [];
      this.state.selectedHero.gameDifficulty = hero.gameDifficulty || 'medium';
      this.state.selectedHero.readingLevel = sanitizeReadingLevel(hero.readingLevel);
      this.state.selectedHero.interests = sanitizeInterests(hero.interests);
      this.state.selectedHero.focusHabits = sanitizeFocusHabits(hero.focusHabits);
      this.state.selectedHero.readingFont = Boolean(hero.readingFont);
      this.state.selectedHero.equippedProfileTheme = hero.equippedProfileTheme || 'theme_dragon_emerald';
      this.state.selectedHero.unlockedThemes = hero.unlockedThemes || ['theme_dragon_emerald'];
      // This kid's own pet training level/XP, hunger/hygiene/joy/energy, bond
      // levels, and sanctuary state -- never the other kid's, whose data was
      // just flushed out (above) into their own heroes[] record instead.
      if (hero.petLevelMap) {
        this.state.selectedHero.petLevelMap = { ...hero.petLevelMap };
      } else {
        delete this.state.selectedHero.petLevelMap;
      }
      if (hero.petXpMap) {
        this.state.selectedHero.petXpMap = { ...hero.petXpMap };
      } else {
        delete this.state.selectedHero.petXpMap;
      }
      if (hero.petStatsMap) {
        this.state.selectedHero.petStatsMap = Object.fromEntries(
          Object.entries(hero.petStatsMap).map(([k, v]) => [k, (v && typeof v === 'object') ? { ...v } : v])
        );
      } else {
        delete this.state.selectedHero.petStatsMap;
      }
      if (hero.petSanctuary) {
        this.state.selectedHero.petSanctuary = { ...hero.petSanctuary };
      } else {
        delete this.state.selectedHero.petSanctuary;
      }
      this.state.selectedHero.storyMemory = normalizeStoryMemory(hero.storyMemory);
      this.state.selectedHero.storyProfile = normalizeStoryProfile(hero.storyProfile);
      this.state.selectedHero.pictureBookLibrary = normalizePictureBookLibrary(hero.pictureBookLibrary, hero);
      this._ensureHeroHygieneFields(hero);
      this.state.selectedHero.dentalBadges = [...hero.dentalBadges];
      this.state.selectedHero.dentalBattleHistory = [...hero.dentalBattleHistory];
      this.state.selectedHero.cleanseAlbum = Object.fromEntries(
        Object.entries(hero.cleanseAlbum || {}).map(([k, v]) => [k, (v && typeof v === 'object') ? { ...v } : v])
      );
      this.state.selectedHero.brushStreakData = { ...hero.brushStreakData };
      this.state.selectedHero.weeklyChallenges = Object.fromEntries(
        Object.entries(hero.weeklyChallenges || {}).map(([k, v]) => [k, (v && typeof v === 'object') ? { ...v } : v])
      );
      this.state.selectedHero.unlockedTrophyIds = [...hero.unlockedTrophyIds];
      this.state.selectedHero.featuredTrophyIds = [...hero.featuredTrophyIds];
      this.state.selectedHero.colosseumBossesDefeated = [...hero.colosseumBossesDefeated];
      this.state.selectedHero.lastBossId = hero.lastBossId ?? null;
      this.state.selectedHero.bossRotationQueue = [...(hero.bossRotationQueue || [])];
      this.state.selectedHero.lastBrushedMorning = hero.lastBrushedMorning ?? null;
      this.state.selectedHero.lastBrushedEvening = hero.lastBrushedEvening ?? null;
      this.state.selectedHero.brushStreak = Number(hero.brushStreak) || 0;
      this.state.selectedHero.dentalHabits = { ...(hero.dentalHabits || { morningBrushDate: null, bedtimeBrushDate: null }) };
      this.state.selectedHero.hazardRotationQueue = [...(hero.hazardRotationQueue || [])];
      this.state.selectedHero.lastHazardId = hero.lastHazardId ?? null;
      this.state.selectedHero.flawlessZonesBest = Number(hero.flawlessZonesBest) || 0;

      this.state.selectedHero.inventory = Array.isArray(hero.inventory) ? [...hero.inventory] : [];
      this.state.selectedHero.consumables = Array.isArray(hero.consumables) ? [...hero.consumables] : { ...(hero.consumables || {}) };
      this.state.selectedHero.equippedGear = Array.isArray(hero.equippedGear)
        ? [...hero.equippedGear]
        : { ...(hero.equippedGear || {}) };
      this.state.selectedHero.equippedWeapon = hero.equippedWeapon !== undefined ? hero.equippedWeapon : null;
      this.state.selectedHero.equippedPetGear = hero.equippedPetGear !== undefined ? hero.equippedPetGear : null;
      this.state.inventory = [...this.state.selectedHero.inventory];
      this.state.equippedPetGear = this.state.selectedHero.equippedPetGear;

      // Restore hero-specific AI Spark Quests & Hygiene Mirrors
      this.state.aiQuests = this.getAiQuests(hero.id);
      this.syncActiveHeroMirrorsToState();

      Sound.fanfare();
      this.saveState();
    }
  },

  // Add a new Kid Profile
  addHero({
    name,
    role = 'Adventurer',
    avatar,
    gameDifficulty = 'medium',
    readingLevel = 'early',
    interests = [],
    focusHabits = [],
    level = 1,
    coins = 0,
    points = 0
  }) {
    if (!name || !name.trim()) return;
    const newHero = {
      id: 'hero_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
      name: name.trim(),
      role: role.trim() || 'Adventurer',
      avatar: avatar || KID_AVATARS[0].url,
      level: Number(level) || 1,
      points: Number(points) || 0,
      coins: Number(coins) || 0,
      tokens: Number(coins) || 0,
      sparks: 0,
      evolutionSparks: 0,
      petSparkMap: {},
      activePetId: null,
      unlockedPetIds: [],
      hasChosenStarterPet: false,
      habitatSlots: 1,
      streak: 1,
      stars: 0,
      practicedLetters: [],
      completionRate: 100,
      gameDifficulty: gameDifficulty || 'medium',
      readingLevel: sanitizeReadingLevel(readingLevel),
      interests: sanitizeInterests(interests),
      focusHabits: sanitizeFocusHabits(focusHabits),
      equippedProfileTheme: 'theme_dragon_emerald',
      unlockedThemes: ['theme_dragon_emerald'],
      equippedGear: {},
      equippedWeapon: null,
      equippedPetGear: null,
      inventory: [],
      consumables: [],
      dentalBadges: ['enamel_guardian'],
      dentalBattleHistory: [],
      cleanseAlbum: {},
      brushStreakData: { count: 0, lastDate: null, morningDate: null, eveningDate: null },
      weeklyChallenges: {},
      unlockedTrophyIds: ['rookie_hero_crest'],
      featuredTrophyIds: ['rookie_hero_crest'],
      colosseumBossesDefeated: [],
      lastBossId: null,
      bossRotationQueue: [],
      lastBrushedMorning: null,
      lastBrushedEvening: null,
      brushStreak: 0,
      dentalHabits: { morningBrushDate: null, bedtimeBrushDate: null },
      hazardRotationQueue: [],
      lastHazardId: null,
      flawlessZonesBest: 0
    };
    if (this.state.deletedHeroIds) {
      this.state.deletedHeroIds = this.state.deletedHeroIds.filter((id) => id !== newHero.id);
    }
    this.state.heroes.push(newHero);
    this.switchHero(newHero.id);
    return newHero;
  },

  // Edit an existing Kid Profile
  editHero(heroId, updatedData) {
    const hero = this.state.heroes.find((h) => h.id === heroId);
    if (!hero) return;
    if (updatedData.name !== undefined) hero.name = updatedData.name.trim() || hero.name;
    if (updatedData.role !== undefined) hero.role = updatedData.role.trim() || hero.role;
    if (updatedData.avatar !== undefined) hero.avatar = updatedData.avatar;
    if (updatedData.avatarDesign && typeof updatedData.avatarDesign === 'object') {
      const d = updatedData.avatarDesign;
      hero.avatarDesign = { style: String(d.style || '').slice(0, 20), seed: String(d.seed || '').slice(0, 40), background: String(d.background || '').slice(0, 6) };
    }
    if (updatedData.gameDifficulty !== undefined) hero.gameDifficulty = updatedData.gameDifficulty;
    if (updatedData.readingLevel !== undefined) hero.readingLevel = sanitizeReadingLevel(updatedData.readingLevel);
    if (updatedData.interests !== undefined) hero.interests = sanitizeInterests(updatedData.interests);
    if (updatedData.focusHabits !== undefined) hero.focusHabits = sanitizeFocusHabits(updatedData.focusHabits);
    if (updatedData.level !== undefined) hero.level = Math.max(1, Number(updatedData.level));
    if (updatedData.coins !== undefined) {
      hero.coins = Math.max(0, Number(updatedData.coins));
      hero.tokens = hero.coins;
    }
    if (updatedData.points !== undefined) hero.points = Math.max(0, Number(updatedData.points));
    if (updatedData.activePetId !== undefined) {
      hero.activePetId = String(updatedData.activePetId);
      if (!hero.unlockedPetIds) hero.unlockedPetIds = [];
      if (!hero.unlockedPetIds.map(String).includes(hero.activePetId)) {
        hero.unlockedPetIds.push(hero.activePetId);
      }
    }
    if (updatedData.unlockedPetIds !== undefined && Array.isArray(updatedData.unlockedPetIds)) {
      hero.unlockedPetIds = Array.from(new Set(updatedData.unlockedPetIds.map(String)));
    }
    if (updatedData.hasChosenStarterPet !== undefined) hero.hasChosenStarterPet = Boolean(updatedData.hasChosenStarterPet);
    if (updatedData.hasCompletedOnboarding !== undefined) hero.hasCompletedOnboarding = Boolean(updatedData.hasCompletedOnboarding);
    if (updatedData.habitatSlots !== undefined) hero.habitatSlots = Math.max(1, Number(updatedData.habitatSlots));

    // If currently active hero was edited, synchronize selectedHero
    if (this.state.selectedHero.id === heroId) {
      this.state.selectedHero.name = hero.name;
      this.state.selectedHero.title = hero.role;
      this.state.selectedHero.avatar = hero.avatar;
      if (hero.avatarDesign) this.state.selectedHero.avatarDesign = { ...hero.avatarDesign };
      this.state.selectedHero.gameDifficulty = hero.gameDifficulty;
      this.state.selectedHero.readingLevel = sanitizeReadingLevel(hero.readingLevel);
      this.state.selectedHero.interests = sanitizeInterests(hero.interests);
      this.state.selectedHero.focusHabits = sanitizeFocusHabits(hero.focusHabits);
      this.state.selectedHero.level = hero.level;
      this.state.selectedHero.coins = hero.coins;
      this.state.selectedHero.tokens = hero.coins;
      this.state.selectedHero.points = hero.points;
      if (hero.activePetId) this.state.selectedHero.activePetId = hero.activePetId;
      if (hero.unlockedPetIds) this.state.selectedHero.unlockedPetIds = [...hero.unlockedPetIds];
      if (hero.hasChosenStarterPet !== undefined) this.state.selectedHero.hasChosenStarterPet = hero.hasChosenStarterPet;
      if (hero.hasCompletedOnboarding !== undefined) this.state.selectedHero.hasCompletedOnboarding = hero.hasCompletedOnboarding;
      if (hero.habitatSlots !== undefined) this.state.selectedHero.habitatSlots = hero.habitatSlots;
    }

    this.saveState();
    Sound.fanfare();
  },

  // Skip first-visit onboarding while keeping hasChosenStarterPet=false so Sanctuary still prompts
  skipOnboarding({ name, avatar, gameDifficulty } = {}) {
    const hero = this.state.heroes.find((h) => h.id === this.state.selectedHero.id) || this.state.selectedHero;
    if (!hero) return;
    const trimmedName = typeof name === 'string' ? name.trim() : '';
    if (trimmedName) {
      hero.name = trimmedName;
      this.state.selectedHero.name = trimmedName;
    }
    if (avatar) {
      hero.avatar = avatar;
      this.state.selectedHero.avatar = avatar;
    }
    if (gameDifficulty && ['easy', 'medium', 'hard'].includes(gameDifficulty)) {
      hero.gameDifficulty = gameDifficulty;
      this.state.selectedHero.gameDifficulty = gameDifficulty;
    }
    hero.hasCompletedOnboarding = true;
    this.state.selectedHero.hasCompletedOnboarding = true;
    this.saveState();
    this.notify();
  },

  // Delete a Kid Profile
  deleteHero(heroId) {
    if (!this.state.deletedHeroIds) this.state.deletedHeroIds = [];
    if (!this.state.deletedHeroIds.includes(heroId)) {
      this.state.deletedHeroIds.push(heroId);
    }
    if (this.state.pendingApprovals) {
      this.state.pendingApprovals = this.state.pendingApprovals.filter((p) => p.kidId !== heroId);
    }
    this.state.heroes = this.state.heroes.filter((h) => h.id !== heroId);
    if (this.state.heroes.length === 0) {
      // Ensure there's always at least 1 hero
      const freshHero = {
        id: 'hero_' + Date.now(),
        name: 'Little Hero',
        role: 'Brave Adventurer',
        avatar: KID_AVATARS[0].url,
        level: 1,
        points: 0,
        coins: 0,
        tokens: 0,
        sparks: 0,
        evolutionSparks: 0,
        petSparkMap: {},
        activePetId: null,
        unlockedPetIds: [],
        hasChosenStarterPet: false,
        habitatSlots: 1,
        streak: 1,
        completionRate: 100,
        gameDifficulty: 'medium',
        equippedProfileTheme: 'theme_dragon_emerald',
        unlockedThemes: ['theme_dragon_emerald'],
        equippedGear: {},
        inventory: [],
        dentalBadges: ['enamel_guardian'],
        dentalBattleHistory: [],
        cleanseAlbum: {},
        brushStreakData: { count: 0, lastDate: null, morningDate: null, eveningDate: null },
        weeklyChallenges: {},
        unlockedTrophyIds: ['rookie_hero_crest'],
        featuredTrophyIds: ['rookie_hero_crest'],
        colosseumBossesDefeated: [],
        lastBossId: null,
        bossRotationQueue: [],
        lastBrushedMorning: null,
        lastBrushedEvening: null,
        brushStreak: 0,
        dentalHabits: { morningBrushDate: null, bedtimeBrushDate: null },
        hazardRotationQueue: [],
        lastHazardId: null,
        flawlessZonesBest: 0
      };
      this.state.heroes.push(freshHero);
      this.switchHero(freshHero.id);
    } else if (this.state.selectedHero.id === heroId) {
      // Switch active hero to the first remaining kid
      this.switchHero(this.state.heroes[0].id);
    } else {
      this.saveState();
    }
    Sound.hit();
  },

  // Remove test kids and reset to clean state
  removeTestKids() {
    const cleanHero = {
      id: 'hero_' + Date.now(),
      name: 'Little Hero',
      role: 'Brave Adventurer',
      avatar: KID_AVATARS[0].url,
      level: 1,
      points: 0,
      coins: 0,
      tokens: 0,
      sparks: 0,
      evolutionSparks: 0,
      petSparkMap: {},
      activePetId: null,
      unlockedPetIds: [],
      hasChosenStarterPet: false,
      habitatSlots: 1,
      streak: 1,
      completionRate: 100,
      gameDifficulty: 'medium',
      equippedProfileTheme: 'theme_dragon_emerald',
      unlockedThemes: ['theme_dragon_emerald'],
      dentalBadges: ['enamel_guardian'],
      dentalBattleHistory: [],
      cleanseAlbum: {},
      brushStreakData: { count: 0, lastDate: null, morningDate: null, eveningDate: null },
      weeklyChallenges: {},
      unlockedTrophyIds: ['rookie_hero_crest'],
      featuredTrophyIds: ['rookie_hero_crest'],
      colosseumBossesDefeated: [],
      lastBossId: null,
      bossRotationQueue: [],
      lastBrushedMorning: null,
      lastBrushedEvening: null,
      brushStreak: 0,
      dentalHabits: { morningBrushDate: null, bedtimeBrushDate: null },
      hazardRotationQueue: [],
      lastHazardId: null,
      flawlessZonesBest: 0
    };
    this.state.heroes = [cleanHero];
    this.state.pendingApprovals = [];
    this.state.taskLedgerLogs = [];
    this.switchHero(cleanHero.id);
    Sound.fanfare();
  },

  logAction(action, payout) {
    this.state.taskLedgerLogs.unshift({
      id: Date.now(),
      kid: this.state.selectedHero.name,
      action: action,
      payout: payout,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      status: 'Recorded'
    });
    if (this.state.taskLedgerLogs.length > 50) this.state.taskLedgerLogs.pop();
  },

  // Ask the UI to play a LottieFiles-style reward animation ('confetti' | 'trophy' | 'coins').
  // Decoupled through a window event so the store stays free of DOM/animation code;
  // src/services/rewardAnimationService.js listens for it.
  celebrate(kind = 'confetti') {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function' || typeof CustomEvent === 'undefined') return;
    try {
      window.dispatchEvent(new CustomEvent('lh:celebrate', { detail: { kind } }));
    } catch {
      // Never let a celebration break a reward flow.
    }
  },

  // Ask the app to push a parent alert through the family Pi's ntfy server
  // (server/ntfyService.js). Same window-event decoupling as celebrate();
  // src/services/parentNotifyService.js does the network call.
  notifyParents(kind, data = {}) {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function' || typeof CustomEvent === 'undefined') return;
    try {
      window.dispatchEvent(new CustomEvent('lh:parent-notify', { detail: { kind, kidName: data.kidName || '', title: data.title || '' } }));
    } catch {
      // Alerts are best-effort; never block the kid's flow.
    }
  },

  showReward(title, message, coins = 0, xp = 0, image = null, icon = null) {
    if (this._suppressRewardModal) return;
    this.state.rewardModal = { title, message, coins, xp, image, icon };
    this.notify();
  },

  closeReward() {
    this.state.rewardModal = null;
    closeInteractiveCelebration();
    this.notify();
  },

  openMysterySurprise(data) {
    this.state.mysterySurprise = {
      isOpen: true,
      type: data.type || 'chest', // 'egg' for pets, 'chest' for all other digital content
      title: data.title || 'Mystery Reward',
      image: data.image || null,
      icon: data.icon || (data.type === 'egg' ? 'egg' : 'inventory_2'),
      desc: data.desc || '',
      category: data.category || 'Digital Content',
      statBonusPercent: data.statBonusPercent || 0,
      statBonusType: data.statBonusType || '',
      coinsEarned: data.coinsEarned || 0,
      xpEarned: data.xpEarned || 0,
      onComplete: data.onComplete || null
    };
    this.notify();
  },

  closeMysterySurprise() {
    if (this.state.mysterySurprise?.onComplete) {
      try {
        this.state.mysterySurprise.onComplete();
      } catch (e) {
        console.error('Error in onComplete callback:', e);
      }
    }
    this.state.mysterySurprise = null;
    this.notify();
  },

  getHeroBalance(heroId, currency, petId = null) {
    const hid = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id;
    const hero = (this.state.heroes || []).find((h) => h && h.id === hid) || this.state.selectedHero;
    return walletService.balanceOf(hid, currency, petId, hero);
  },

  formatHeroBalance(heroId, currency, petId = null) {
    const hid = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id;
    const hero = (this.state.heroes || []).find((h) => h && h.id === hid) || this.state.selectedHero;
    return walletService.formatBalance(hid, currency, petId, hero);
  },

  updateHeroProfile(heroId, fields = {}, counters = {}) {
    const hid = heroId || this.state.selectedHero?.id;
    if (!hid) return Promise.resolve(false);
    const sanitizedFields = { ...(fields || {}) };
    if ('readingLevel' in sanitizedFields) {
      sanitizedFields.readingLevel = sanitizeReadingLevel(sanitizedFields.readingLevel);
    }
    if ('interests' in sanitizedFields) {
      sanitizedFields.interests = sanitizeInterests(sanitizedFields.interests);
    }
    if ('focusHabits' in sanitizedFields) {
      sanitizedFields.focusHabits = sanitizeFocusHabits(sanitizedFields.focusHabits);
    }
    if (isLegacyLedger()) {
      const hero = (this.state.heroes || []).find((h) => h && h.id === hid);
      if (hero) {
        Object.assign(hero, sanitizedFields);
        for (const [k, delta] of Object.entries(counters || {})) {
          hero[k] = (Number(hero[k]) || 0) + (Number(delta) || 0);
        }
        if (this.state.selectedHero && this.state.selectedHero.id === hid) {
          Object.assign(this.state.selectedHero, sanitizedFields);
          for (const [k, delta] of Object.entries(counters || {})) {
            this.state.selectedHero[k] = (Number(this.state.selectedHero[k]) || 0) + (Number(delta) || 0);
          }
        }
        this.saveState();
      }
      return Promise.resolve(true);
    }
    return ledgerClient.updateHeroProfileFields(this.state.household?.syncCode, hid, sanitizedFields, counters);
  }
};

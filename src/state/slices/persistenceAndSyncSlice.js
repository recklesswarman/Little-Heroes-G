import { Sound } from '../../audio/sfx.js';
import { walletService, isLegacyLedger } from '../../services/walletService.js';
import { ledgerClient } from '../../services/ledgerClient.js';
import { mergeCustomPets, buildPetList, findCustomPet, resolvePet } from '../customPets.js';
import { PETS_DATABASE, getPetById, getPetArchetype, getPetBondBonus, SANCTUARY_TREATS, makePetSvg, getPetLevelData, calculatePetStatBonus, getDailyRotatingPetCoach, getWorkoutById } from '../../data/petsData.js';
import { PROFILE_THEMES } from '../../data/profileThemesData.js';
import { ROUTINES, HABIT_ISLANDS } from '../../constants/routines.js';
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
import { isExistingActiveHousehold, generateHouseholdCodeSuffix } from '../../utils/householdHeuristics.js';
import { DIGITAL_REWARDS_CATALOG } from '../../data/digitalRewardsCatalog.js';
import {
  DEFAULT_REAL_LIFE_REWARDS,
  hydrateRealLifeRewards,
  slimCatalogsForPersistence
} from '../catalogSerialization.js';
import { isStandInModel } from '../../utils/itemModel.js';
import { DEFAULT_COMPANION_PHRASES } from '../../data/companionPhrasesData.js';
import { getRexVoicePersona } from '../../data/rexVoicePersonas.js';
import { defaultMealPlan, normalizeMealPlan, mergeMealPlans, upsertMealEntry, removeMealEntry, updateMealSettings } from '../../../shared/mealPlan.js';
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
  STORAGE_KEY,
  VIEW_STATE_STORAGE_KEY,
  ALL_24_PET_IDS,
  DEFAULT_PET_LEVEL_MAP,
  DEFAULT_PET_XP_MAP,
  HERO_STAMPED_FIELDS,
  PARENT_SETTINGS_UNSTAMPED,
  DEFAULT_SCREEN_TIME_LOCK_MESSAGE,
  HERO_MIRROR_NON_ENUMERABLE_KEYS,
  mergeResolvedApprovals,
  defaultState
} from './shared.js';

export const persistenceAndSyncSlice = {
  // Record every parentSettings value so the next stampParentSettingsChanges()
  // can tell which keys this device changed (including direct mutations).
  resetParentSettingsBaseline() {
    const ps = this.state?.parentSettings || {};
    const snap = {};
    Object.keys(ps).forEach((k) => {
      if (!PARENT_SETTINGS_UNSTAMPED.has(k)) snap[k] = JSON.stringify(ps[k] ?? null);
    });
    this._parentSettingsBaseline = snap;
  },

  stampParentSettingsChanges() {
    const ps = this.state?.parentSettings;
    if (!ps || typeof ps !== 'object') return;
    if (!this._parentSettingsBaseline) {
      this.resetParentSettingsBaseline();
      return;
    }
    const now = Date.now();
    const base = this._parentSettingsBaseline;
    const keys = new Set([...Object.keys(ps), ...Object.keys(base)]);
    const stamps = { ...(ps.fieldStamps || {}) };
    const nextBaseline = {};
    keys.forEach((k) => {
      if (PARENT_SETTINGS_UNSTAMPED.has(k)) return;
      const serialized = JSON.stringify(ps[k] ?? null);
      if (serialized !== (base[k] ?? 'null')) {
        stamps[k] = now;
      } else if (!(k in stamps)) {
        // Every key carries a stamp (0 = never changed here). The cloud doc is
        // deep-merged, so a push without one would leave another device's newer
        // stamp sitting next to this device's stale value.
        stamps[k] = 0;
      }
      if (Object.prototype.hasOwnProperty.call(ps, k)) {
        nextBaseline[k] = serialized;
      }
    });
    ps.fieldStamps = stamps;
    this._parentSettingsBaseline = nextBaseline;
  },

  // Record the current value of every stamped field for every hero, so the
  // next stampHeroFieldChanges() can tell which ones this device changed.
  resetHeroFieldBaseline() {
    this._heroFieldBaseline = {};
    (this.state?.heroes || []).forEach((h) => {
      if (!h || !h.id) return;
      const snap = {};
      HERO_STAMPED_FIELDS.forEach((f) => { snap[f] = h[f]; });
      this._heroFieldBaseline[h.id] = snap;
    });
  },

  // Stamp every stamped field whose value changed since the last baseline.
  // Runs on every save (and before merging inbound cloud data), so it covers
  // every code path that mutates a hero without each one stamping by hand.
  stampHeroFieldChanges() {
    const baseline = this._heroFieldBaseline || {};
    const now = Date.now();
    (this.state?.heroes || []).forEach((h) => {
      if (!h || !h.id) return;
      const prev = baseline[h.id];
      if (!prev) return;
      HERO_STAMPED_FIELDS.forEach((f) => {
        // A field this device had no value for (e.g. balances left out of a save made
        // while the household was on the ledger) is being filled in, not changed:
        // stamping it would make a default 0 beat the real value in the cloud.
        if (prev[f] === undefined || prev[f] === null) return;
        if (String(h[f] ?? '') !== String(prev[f] ?? '')) {
          h.fieldStamps = { ...(h.fieldStamps || {}), [f]: now };
        }
      });
    });
    this.resetHeroFieldBaseline();
  },

  loadState() {
    try {
      const saved = typeof localStorage !== 'undefined' 
        ? (localStorage.getItem(STORAGE_KEY) || localStorage.getItem('little_heroes_adventure_master_v7'))
        : null;
      if (saved) {
        const parsed = JSON.parse(saved);
        const savedOnboardingStage = parsed.household?.onboardingStage || parsed.onboardingStage;
        const testIds = ['leo', 'mia', 'sam', 'alex'];
        const isPureMock = parsed.heroes && parsed.heroes.length === 4 && parsed.heroes.every((h) => testIds.includes(h.id));
        if (isPureMock) {
          parsed.heroes = defaultState.heroes;
          parsed.selectedHero = defaultState.selectedHero;
          parsed.pendingApprovals = [];
        }

        // Pet Progression: Level/XP maps always present for all 24 pets.
        // Rebuild the pet list from the built-in catalog plus the saved Parent
        // Studio pets (older saves only had them inside parsed.pets).
        parsed.customPets = mergeCustomPets(parsed.customPets, parsed.pets);
        parsed.pets = buildPetList(parsed.customPets);
        if (!parsed.petLevelMap) parsed.petLevelMap = { ...DEFAULT_PET_LEVEL_MAP };
        if (!parsed.petXpMap) parsed.petXpMap = { ...DEFAULT_PET_XP_MAP };
        ALL_24_PET_IDS.forEach((pId) => {
          if (!parsed.petLevelMap[pId]) parsed.petLevelMap[pId] = 1;
          if (parsed.petXpMap[pId] === undefined) parsed.petXpMap[pId] = 0;
        });

        // Pet Economy Migration: reverse the old "all 24 pets free" model
        // back into "first pet free, the rest purchased with coins." This
        // runs exactly ONCE per save -- on that one run it retroactively
        // collapses every hero's unlockedPetIds down to just their current
        // active pet (their free first pick); after that, ownership only
        // grows through Store.buyPet().
        if (!parsed.petEconomyMigrationApplied) {
          parsed.petEconomyMigrationApplied = true;
          if (parsed.heroes && parsed.heroes.length > 0) {
            parsed.heroes.forEach((h) => {
              const validActive = h.activePetId ? resolvePet(parsed.customPets, h.activePetId) : null;
              h.activePetId = validActive ? String(validActive.id) : '1';
              h.unlockedPetIds = [h.activePetId];
              h.hasChosenStarterPet = true;
            });
          }
          if (parsed.selectedHero) {
            const validActive = parsed.selectedHero.activePetId ? resolvePet(parsed.customPets, parsed.selectedHero.activePetId) : null;
            parsed.selectedHero.activePetId = validActive ? String(validActive.id) : '1';
            parsed.selectedHero.unlockedPetIds = [parsed.selectedHero.activePetId];
            parsed.selectedHero.hasChosenStarterPet = true;
          }
        }

        // Digital Rewards & Inventory Overhaul Migration (v10):
        // Non-destructively ensures starter items while preserving purchased inventory, gear, and consumables.
        if (!parsed.digitalRewardsOverhaulApplied) {
          parsed.digitalRewardsOverhaulApplied = true;
          if (!Array.isArray(parsed.digitalGear) || parsed.digitalGear.length === 0) {
            parsed.digitalGear = [...DIGITAL_REWARDS_CATALOG];
          }
          const ensureStarterHeroItems = (h) => {
            if (!h || typeof h !== 'object') return;
            const existingInv = Array.isArray(h.inventory) ? h.inventory : [];
            h.inventory = Array.from(new Set([...existingInv, 'laser_toothbrush', 'cowl_hero']));
            if (!h.equippedWeapon) h.equippedWeapon = 'laser_toothbrush';
            if (!h.equippedPetGear) h.equippedPetGear = 'cowl_hero';
            if (!h.consumables || typeof h.consumables !== 'object' || Array.isArray(h.consumables)) {
              h.consumables = {};
            }
            if (!h.consumables['flame_kibble_bowl']) {
              h.consumables['flame_kibble_bowl'] = { servingsRemaining: 3, totalPurchased: 3, title: 'Crunchy Flame Kibble', usageType: 'multi_use' };
            }
          };
          if (parsed.heroes && parsed.heroes.length > 0) {
            parsed.heroes.forEach(ensureStarterHeroItems);
          }
          if (parsed.selectedHero) {
            ensureStarterHeroItems(parsed.selectedHero);
          }
          const existingTopInv = Array.isArray(parsed.inventory) ? parsed.inventory : [];
          parsed.inventory = Array.from(new Set([...existingTopInv, 'laser_toothbrush', 'cowl_hero']));
        }

        // Automatic Schema Sync for Returning Browsers:
        // Ensure all entries in DIGITAL_REWARDS_CATALOG that are missing from parsed.digitalGear
        // are merged in upon initialization regardless of digitalRewardsOverhaulApplied flag
        if (Array.isArray(parsed.digitalGear)) {
          DIGITAL_REWARDS_CATALOG.forEach((catItem) => {
            const existingIdx = parsed.digitalGear.findIndex((d) => d.id === catItem.id);
            if (existingIdx === -1) {
              parsed.digitalGear.push({ ...catItem });
            } else {
              // Ensure assetUrl, image, and normalized schema are updated to local SVG assets
              parsed.digitalGear[existingIdx] = {
                ...catItem,
                ...parsed.digitalGear[existingIdx],
                assetUrl: catItem.assetUrl,
                image: catItem.image,
                // The built-in model, or the saved one unless it is the old stand-in astronaut.
                modelUrl: catItem.modelUrl || (isStandInModel(parsed.digitalGear[existingIdx].modelUrl) ? undefined : parsed.digitalGear[existingIdx].modelUrl),
                name: catItem.name,
                title: catItem.title,
                category: catItem.category,
                subCategory: catItem.subCategory,
                rarity: catItem.rarity
              };
            }
          });
        } else {
          parsed.digitalGear = DIGITAL_REWARDS_CATALOG.map((g) => ({ ...g }));
        }

        if (Array.isArray(parsed.realLifeRewards)) {
          hydrateRealLifeRewards(parsed.realLifeRewards);
        }

        // Ensure parentCustomWeapons, parentCustomFood, and deletedCustomItemIds arrays exist and are preserved
        if (!Array.isArray(parsed.parentCustomWeapons)) {
          parsed.parentCustomWeapons = [];
        }
        if (!Array.isArray(parsed.parentCustomFood)) {
          parsed.parentCustomFood = [];
        }
        if (!Array.isArray(parsed.deletedCustomItemIds)) {
          parsed.deletedCustomItemIds = [];
        }

        if (parsed.heroes && parsed.heroes.length > 0) {
          parsed.heroes.forEach((h) => {
            // resolvePet, not getPetById: the catalog lookup answers Rex for a
            // Parent Studio pet's id, which would swap the kid's pet on every load.
            const validActive = h.activePetId ? resolvePet(parsed.customPets, h.activePetId) : null;
            if (h.hasChosenStarterPet === false) {
              h.activePetId = validActive ? String(validActive.id) : null;
              h.unlockedPetIds = Array.isArray(h.unlockedPetIds) ? h.unlockedPetIds.map(String) : [];
            } else {
              h.activePetId = validActive ? String(validActive.id) : '1';
              // A hero with no ownership record at all starts owning just
              // their active pet as their free first pick.
              if (!Array.isArray(h.unlockedPetIds) || h.unlockedPetIds.length === 0) {
                h.unlockedPetIds = [h.activePetId];
              } else if (!h.unlockedPetIds.map(String).includes(h.activePetId)) {
                h.unlockedPetIds.push(h.activePetId);
              }
              h.unlockedPetIds = h.unlockedPetIds.map(String);
              if (h.hasChosenStarterPet === undefined) {
                h.hasChosenStarterPet = h.unlockedPetIds.length > 0;
              }
            }
            if (h.hasCompletedOnboarding === undefined) {
              const hasUnlockedPets = Array.isArray(h.unlockedPetIds) && h.unlockedPetIds.length > 0;
              const hasCustomHeroName = Boolean(h.name && h.name.trim() !== '' && h.name.trim() !== 'Little Hero');
              h.hasCompletedOnboarding = Boolean(
                parsed.hasCompletedOnboarding === true ||
                h.hasChosenStarterPet === true ||
                hasUnlockedPets ||
                hasCustomHeroName
              );
            }
            if (!h.petLevelMap) h.petLevelMap = { ...DEFAULT_PET_LEVEL_MAP };
            if (!h.petXpMap) h.petXpMap = { ...DEFAULT_PET_XP_MAP };
            ALL_24_PET_IDS.forEach((pId) => {
              if (!h.petLevelMap[pId]) h.petLevelMap[pId] = 1;
              if (h.petXpMap[pId] === undefined) h.petXpMap[pId] = 0;
            });
            // Screen Time Bank Migration
            if (h.screenTimeMinutes === undefined) h.screenTimeMinutes = 45;
            if (h.screenTimeUsedToday === undefined) h.screenTimeUsedToday = 0;
            if (h.dailyMaxScreenTime === undefined) h.dailyMaxScreenTime = 60;
            if (h.bedtimeCurfew === undefined) h.bedtimeCurfew = '20:00';
            if (h.screenTimeRate === undefined) h.screenTimeRate = 2;
            if (h.isScreenTimePaused === undefined) h.isScreenTimePaused = false;
            if (!h.screenTimeLockMessage) h.screenTimeLockMessage = 'Rex says: Great job today! Time to play outside or get cozy for bedtime! 🦖🌙';
            // Per-child story memory (plot ledger + friends met). Always reconciled, never behind a one-time flag.
            h.storyMemory = normalizeStoryMemory(h.storyMemory);
            // Per-child story profile (reading level, tone, pronouns). Always reconciled.
            h.storyProfile = normalizeStoryProfile(h.storyProfile);
            // Per-child Picture Book Library preferences, bookmarks, and recent reads.
            if (h.pictureBookLibrary && typeof h.pictureBookLibrary === 'object') {
              h.pictureBookLibrary = normalizePictureBookLibrary(h.pictureBookLibrary, h);
            }
            if (!h.arcadeHighScores || typeof h.arcadeHighScores !== 'object') h.arcadeHighScores = {};
            if (h.arcadeCoinsEarnedToday === undefined) h.arcadeCoinsEarnedToday = 0;
            if (!h.arcadeCoinsLastDate) h.arcadeCoinsLastDate = '';
          });
        }

        if (parsed.selectedHero) {
          const validActive = parsed.selectedHero.activePetId ? resolvePet(parsed.customPets, parsed.selectedHero.activePetId) : null;
          if (parsed.selectedHero.hasChosenStarterPet === false) {
            parsed.selectedHero.activePetId = validActive ? String(validActive.id) : null;
            parsed.selectedHero.unlockedPetIds = Array.isArray(parsed.selectedHero.unlockedPetIds)
              ? parsed.selectedHero.unlockedPetIds.map(String)
              : [];
          } else {
            parsed.selectedHero.activePetId = validActive ? String(validActive.id) : '1';
            if (!Array.isArray(parsed.selectedHero.unlockedPetIds) || parsed.selectedHero.unlockedPetIds.length === 0) {
              parsed.selectedHero.unlockedPetIds = [parsed.selectedHero.activePetId];
            } else if (!parsed.selectedHero.unlockedPetIds.map(String).includes(parsed.selectedHero.activePetId)) {
              parsed.selectedHero.unlockedPetIds.push(parsed.selectedHero.activePetId);
            }
            parsed.selectedHero.unlockedPetIds = parsed.selectedHero.unlockedPetIds.map(String);
            if (parsed.selectedHero.hasChosenStarterPet === undefined) {
              parsed.selectedHero.hasChosenStarterPet = parsed.selectedHero.unlockedPetIds.length > 0;
            }
          }
          if (parsed.selectedHero.hasCompletedOnboarding === undefined) {
            const hasUnlockedPets = Array.isArray(parsed.selectedHero.unlockedPetIds) && parsed.selectedHero.unlockedPetIds.length > 0;
            const hasCustomHeroName = Boolean(
              parsed.selectedHero.name &&
              parsed.selectedHero.name.trim() !== '' &&
              parsed.selectedHero.name.trim() !== 'Little Hero'
            );
            const matchingHero = Array.isArray(parsed.heroes)
              ? parsed.heroes.find((h) => h && h.id === parsed.selectedHero.id)
              : null;
            parsed.selectedHero.hasCompletedOnboarding = Boolean(
              parsed.hasCompletedOnboarding === true ||
              matchingHero?.hasCompletedOnboarding === true ||
              parsed.selectedHero.hasChosenStarterPet === true ||
              hasUnlockedPets ||
              hasCustomHeroName
            );
          }
          if (!parsed.selectedHero.petLevelMap) parsed.selectedHero.petLevelMap = { ...DEFAULT_PET_LEVEL_MAP };
          if (!parsed.selectedHero.petXpMap) parsed.selectedHero.petXpMap = { ...DEFAULT_PET_XP_MAP };
          ALL_24_PET_IDS.forEach((pId) => {
            if (!parsed.selectedHero.petLevelMap[pId]) parsed.selectedHero.petLevelMap[pId] = 1;
            if (parsed.selectedHero.petXpMap[pId] === undefined) parsed.selectedHero.petXpMap[pId] = 0;
          });
          if (parsed.selectedHero.screenTimeMinutes === undefined) parsed.selectedHero.screenTimeMinutes = 45;
          if (parsed.selectedHero.screenTimeUsedToday === undefined) parsed.selectedHero.screenTimeUsedToday = 0;
          if (parsed.selectedHero.dailyMaxScreenTime === undefined) parsed.selectedHero.dailyMaxScreenTime = 60;
          if (parsed.selectedHero.bedtimeCurfew === undefined) parsed.selectedHero.bedtimeCurfew = '20:00';
          if (parsed.selectedHero.screenTimeRate === undefined) parsed.selectedHero.screenTimeRate = 2;
          if (parsed.selectedHero.isScreenTimePaused === undefined) parsed.selectedHero.isScreenTimePaused = false;
          if (!parsed.selectedHero.screenTimeLockMessage) parsed.selectedHero.screenTimeLockMessage = 'Rex says: Great job today! Time to play outside or get cozy for bedtime! 🦖🌙';
          parsed.selectedHero.storyMemory = normalizeStoryMemory(parsed.selectedHero.storyMemory);
          parsed.selectedHero.storyProfile = normalizeStoryProfile(parsed.selectedHero.storyProfile);
          if (parsed.selectedHero.pictureBookLibrary && typeof parsed.selectedHero.pictureBookLibrary === 'object') {
            parsed.selectedHero.pictureBookLibrary = normalizePictureBookLibrary(parsed.selectedHero.pictureBookLibrary, parsed.selectedHero);
          }
          if (!parsed.selectedHero.arcadeHighScores || typeof parsed.selectedHero.arcadeHighScores !== 'object') parsed.selectedHero.arcadeHighScores = {};
          if (parsed.selectedHero.arcadeCoinsEarnedToday === undefined) parsed.selectedHero.arcadeCoinsEarnedToday = 0;
          if (!parsed.selectedHero.arcadeCoinsLastDate) parsed.selectedHero.arcadeCoinsLastDate = '';
        }

        // Overlay lightweight view-navigation state persisted by navigate()
        this._applyPersistedViewState(parsed);

        // Never restore to parent_portal while locked on reload
        if (parsed.activeView === 'parent_portal') {
          parsed.activeView = 'dashboard';
        }
        parsed.parentUnlocked = false;

        if (!parsed.taskCompletionLogs || !Array.isArray(parsed.taskCompletionLogs)) {
          parsed.taskCompletionLogs = [];
        }
        if (!parsed.movementSessionHistory || !Array.isArray(parsed.movementSessionHistory)) {
          parsed.movementSessionHistory = [];
        }
        if (!parsed.dentalBadges || !Array.isArray(parsed.dentalBadges)) {
          parsed.dentalBadges = ['enamel_guardian'];
        }
        if (!parsed.dentalBattleHistory || !Array.isArray(parsed.dentalBattleHistory)) {
          parsed.dentalBattleHistory = [];
        }
        if (!parsed.activeExpeditions || !Array.isArray(parsed.activeExpeditions)) {
          parsed.activeExpeditions = [];
        }
        if (!parsed.expeditionHistory || !Array.isArray(parsed.expeditionHistory)) {
          parsed.expeditionHistory = [];
        }
        if (!parsed.aiQuests || !Array.isArray(parsed.aiQuests)) {
          parsed.aiQuests = [];
        }
        if (!parsed.heroAiQuestsMap || typeof parsed.heroAiQuestsMap !== 'object') {
          parsed.heroAiQuestsMap = {};
        }
        if (parsed.selectedHero) {
          const sHeroId = parsed.selectedHero.id;
          if (!parsed.selectedHero.aiQuests || !Array.isArray(parsed.selectedHero.aiQuests) || parsed.selectedHero.aiQuests.length === 0) {
            parsed.selectedHero.aiQuests = parsed.heroAiQuestsMap?.[sHeroId] || parsed.aiQuests || [];
          }
        }
        if (parsed.heroes && parsed.heroes.length > 0) {
          parsed.heroes.forEach((h) => {
            if (!h.aiQuests || !Array.isArray(h.aiQuests) || h.aiQuests.length === 0) {
              h.aiQuests = parsed.heroAiQuestsMap?.[h.id] || [];
            }
          });
        }
        if (!parsed.heroHQ || typeof parsed.heroHQ !== 'object') {
          parsed.heroHQ = JSON.parse(JSON.stringify(defaultState.heroHQ));
        } else {
          parsed.heroHQ = {
            ...defaultState.heroHQ,
            ...parsed.heroHQ,
            equippedFurniture: {
              ...defaultState.heroHQ.equippedFurniture,
              ...(parsed.heroHQ.equippedFurniture || {})
            },
            unlockedFurnitureIds: Array.isArray(parsed.heroHQ.unlockedFurnitureIds)
              ? Array.from(new Set([...defaultState.heroHQ.unlockedFurnitureIds, ...parsed.heroHQ.unlockedFurnitureIds]))
              : [...defaultState.heroHQ.unlockedFurnitureIds],
            furnitureOwners: (parsed.heroHQ.furnitureOwners && typeof parsed.heroHQ.furnitureOwners === 'object')
              ? { ...parsed.heroHQ.furnitureOwners }
              : {},
            featuredTrophyIds: Array.isArray(parsed.heroHQ.featuredTrophyIds)
              ? parsed.heroHQ.featuredTrophyIds
              : [...defaultState.heroHQ.featuredTrophyIds]
          };
        }
        if (!parsed.unlockedArtifacts || !Array.isArray(parsed.unlockedArtifacts)) {
          parsed.unlockedArtifacts = [];
        }
        if (!parsed.expeditionModal) {
          parsed.expeditionModal = { isOpen: false, selectedPetId: null, selectedBiomeId: 'fern_woods', selectedDuration: 15, snackPacked: false, activeTab: 'dispatch' };
        }
        if (!parsed.pendingGiftCrates || !Array.isArray(parsed.pendingGiftCrates)) {
          parsed.pendingGiftCrates = [];
        }
        if (!parsed.pendingBounties || !Array.isArray(parsed.pendingBounties)) {
          parsed.pendingBounties = [];
        }
        const deletedInSave = new Set(Array.isArray(parsed.deletedCustomItemIds) ? parsed.deletedCustomItemIds : []);

        if (!parsed.parentCustomWeapons || !Array.isArray(parsed.parentCustomWeapons)) {
          parsed.parentCustomWeapons = [];
        }
        parsed.parentCustomWeapons = parsed.parentCustomWeapons.filter(item => item && !deletedInSave.has(item.id));
        parsed.parentCustomWeapons.forEach(item => {
          if (item && item.id) {
            const inCatalog = DIGITAL_REWARDS_CATALOG.some(w => w.id === item.id);
            if (!inCatalog) {
              DIGITAL_REWARDS_CATALOG.unshift(item);
            }
            if (parsed.digitalGear && Array.isArray(parsed.digitalGear)) {
              const inDigital = parsed.digitalGear.some(g => g.id === item.id);
              if (!inDigital) {
                parsed.digitalGear.unshift(item);
              }
            }
          }
        });

        if (!parsed.parentCustomGear || !Array.isArray(parsed.parentCustomGear)) {
          parsed.parentCustomGear = [];
        }
        parsed.parentCustomGear = parsed.parentCustomGear.filter(item => item && !deletedInSave.has(item.id));
        // Hydrate parent custom gear into PET_GEAR_CATALOG and digitalGear
        parsed.parentCustomGear.forEach(item => {
          if (item && item.socket && PET_GEAR_CATALOG[item.socket]) {
            const inCatalog = PET_GEAR_CATALOG[item.socket].some(g => g.id === item.id);
            if (!inCatalog) {
              PET_GEAR_CATALOG[item.socket].unshift(item);
            }
          }
          if (item && parsed.digitalGear && Array.isArray(parsed.digitalGear)) {
            const inDigital = parsed.digitalGear.some(g => g.id === item.id);
            if (!inDigital) {
              parsed.digitalGear.unshift(item);
            }
          }
        });

        if (!parsed.parentCustomFurniture || !Array.isArray(parsed.parentCustomFurniture)) {
          parsed.parentCustomFurniture = [];
        }
        parsed.parentCustomFurniture = parsed.parentCustomFurniture.filter(item => item && !deletedInSave.has(item.id));
        parsed.parentCustomFurniture.forEach(item => {
          if (item && item.id) {
            const inFurn = FURNITURE_ITEMS.some(f => f.id === item.id);
            if (!inFurn) {
              FURNITURE_ITEMS.unshift(item);
            }
            if (parsed.heroHQ && Array.isArray(parsed.heroHQ.unlockedFurnitureIds)) {
              if (!parsed.heroHQ.unlockedFurnitureIds.includes(item.id)) {
                parsed.heroHQ.unlockedFurnitureIds.push(item.id);
              }
            }
          }
        });

        if (!parsed.parentCustomToys || !Array.isArray(parsed.parentCustomToys)) {
          parsed.parentCustomToys = [];
        }
        parsed.parentCustomToys = parsed.parentCustomToys.filter(item => item && !deletedInSave.has(item.id));

        if (!parsed.parentCustomFood || !Array.isArray(parsed.parentCustomFood)) {
          parsed.parentCustomFood = [];
        }
        parsed.parentCustomFood = parsed.parentCustomFood.filter(item => item && !deletedInSave.has(item.id));
        parsed.parentCustomFood.forEach(item => {
          if (item && item.id) {
            const inCatalog = DIGITAL_REWARDS_CATALOG.some(w => w.id === item.id);
            if (!inCatalog) {
              DIGITAL_REWARDS_CATALOG.unshift(item);
            }
            if (parsed.digitalGear && Array.isArray(parsed.digitalGear)) {
              const inDigital = parsed.digitalGear.some(g => g.id === item.id);
              if (!inDigital) {
                parsed.digitalGear.unshift(item);
              }
            }
          }
        });

        if (!parsed.parentCustomBosses || !Array.isArray(parsed.parentCustomBosses)) {
          parsed.parentCustomBosses = [];
        }
        parsed.parentCustomBosses = parsed.parentCustomBosses.filter(boss => boss && !deletedInSave.has(boss.id));
        parsed.parentCustomBosses.forEach(boss => {
          if (boss && boss.id) {
            const inBosses = HYGIENE_BOSSES.some(b => b.id === boss.id);
            if (!inBosses) {
              HYGIENE_BOSSES.unshift(boss);
            }
          }
        });

        // Determine currently pending task IDs so we only preserve pending flags for active requests
        const pendingTaskIds = new Set(
          (parsed.pendingApprovals || [])
            .filter((r) => r.status === 'pending')
            .map((r) => r.taskId)
        );

        // Upgrade habit & chore icons to ensure Material Symbols render with zero broken images
        // and sanitize legacy permanent lockouts so routines are repeatable
        if (parsed.habitIslands) {
          parsed.habitIslands.forEach((h) => {
            const def = HABIT_ISLANDS.find((d) => d.id === h.id);
            if (def) {
              h.icon = def.icon;
            }
            delete h.image;
            if (!pendingTaskIds.has(h.id)) {
              h.completed = false;
              h.pointsApproved = false;
            }
          });
          HABIT_ISLANDS.forEach((def) => {
            if (!parsed.habitIslands.some((h) => h.id === def.id)) {
              parsed.habitIslands.push({ ...def });
            }
          });
          const tbHabit = parsed.habitIslands.find((h) => h.id === 'toothbrush_adventure_battle');
          if (tbHabit && parsed.parentSettings) {
            if (parsed.parentSettings.toothbrushBattleTokens !== undefined) {
              tbHabit.coins = Number(parsed.parentSettings.toothbrushBattleTokens);
            }
            if (parsed.parentSettings.toothbrushBattlePoints !== undefined) {
              tbHabit.points = Number(parsed.parentSettings.toothbrushBattlePoints);
            }
          }
        } else {
          parsed.habitIslands = HABIT_ISLANDS;
        }

        if (parsed.taskForest) {
          parsed.taskForest.forEach((t) => {
            const def = ROUTINES.find((d) => d.id === t.id);
            if (def) {
              t.icon = def.icon;
            }
            delete t.image;
            if (!pendingTaskIds.has(t.id)) {
              t.completed = false;
              t.pointsApproved = false;
            }
          });
        } else {
          parsed.taskForest = ROUTINES;
        }

        if (!parsed.household) {
          parsed.household = { ...defaultState.household };
        }
        if (!parsed.household.parents || !Array.isArray(parsed.household.parents)) {
          parsed.household.parents = [];
          parsed.household.parentUids = [];
          parsed.household.parentEmails = [];
        }

        // Check if a persistent link session exists in localStorage
        let persistentCode = null;
        try {
          if (typeof localStorage !== 'undefined') {
            const rawSession = localStorage.getItem('stitch_persistent_link_session');
            if (rawSession) {
              const session = JSON.parse(rawSession);
              if (session && session.householdCode && session.householdCode.trim().length >= 4) {
                persistentCode = session.householdCode.trim().toUpperCase();
              }
            }
          }
        } catch {
          // Ignore parse error
        }

        if (persistentCode && (!parsed.household.syncCode || !parsed.household.syncCode.trim())) {
          parsed.household.syncCode = persistentCode;
        }

        // Identify whether this device has an active household configured
        const currentCode = (parsed.household?.syncCode || persistentCode || '').trim().toUpperCase();

        const myDeviceId = typeof localStorage !== 'undefined' ? localStorage.getItem('stitch_device_id') : null;
        const isDeviceRevoked = Boolean(
          parsed.isDeviceRevoked === true ||
          (myDeviceId && (
            parsed.devices?.[myDeviceId]?.revoked === true ||
            (Array.isArray(parsed.revokedDeviceIds) && parsed.revokedDeviceIds.includes(myDeviceId))
          ))
        );

        if (parsed.household?.parentUser?.isAnonymous) {
          delete parsed.household.parentUser;
        }

        const isExistingHousehold = !isDeviceRevoked && isExistingActiveHousehold(parsed);

        if (isExistingHousehold) {
          parsed.isAuthenticated = true;
          parsed.isHouseholdConfigured = true;
          parsed.householdSetupStep = 'ready';
          parsed.isDeviceRevoked = false;
          const resolvedCode = (currentCode || persistentCode || 'HERO-8842').trim().toUpperCase();
          parsed.household.syncCode = resolvedCode;
          if (!parsed.household.name || !parsed.household.name.trim()) {
            parsed.household.name = 'The Hero Family';
          }
        } else {
          // Unauthenticated, unconfigured visitor, or revoked device: show Landing Auth Wall
          parsed.isAuthenticated = false;
          parsed.isHouseholdConfigured = false;
          parsed.householdSetupStep = 'auth';
          parsed.household.syncCode = '';
          if (parsed.household?.parentUser?.isAnonymous) {
            delete parsed.household.parentUser;
          }
          if (isDeviceRevoked) {
            parsed.isDeviceRevoked = true;
          }
        }

        if (!parsed.petStreakShield) {
          parsed.petStreakShield = { ...defaultState.petStreakShield };
        }
        if (!parsed.equippedPetGearSlots || typeof parsed.equippedPetGearSlots !== 'object') {
          parsed.equippedPetGearSlots = { ...defaultState.equippedPetGearSlots };
        }
        if (!parsed.equippedPetGearMap || typeof parsed.equippedPetGearMap !== 'object') {
          parsed.equippedPetGearMap = { ...defaultState.equippedPetGearMap };
        }
        if (!parsed.customGearDyesMap || typeof parsed.customGearDyesMap !== 'object') {
          parsed.customGearDyesMap = { ...defaultState.customGearDyesMap };
        }
        if (!parsed.savedHeroCards || !Array.isArray(parsed.savedHeroCards)) {
          parsed.savedHeroCards = [];
        }
        if (!parsed.activeRunwayModal) {
          parsed.activeRunwayModal = { isOpen: false, petId: null, currentPose: 'idle' };
        }
        if (!parsed.petLockerModal) {
          parsed.petLockerModal = { isOpen: false, petId: null };
        }
        if (!parsed.gameMasteryMap || typeof parsed.gameMasteryMap !== 'object') {
          parsed.gameMasteryMap = {};
        }
        if (!parsed.bedtimeSanctuaryState) {
          parsed.bedtimeSanctuaryState = { ...defaultState.bedtimeSanctuaryState };
        } else {
          parsed.bedtimeSanctuaryState = {
            ...defaultState.bedtimeSanctuaryState,
            ...parsed.bedtimeSanctuaryState
          };
        }
        if (!parsed.bedtimeStoryLibrary || !Array.isArray(parsed.bedtimeStoryLibrary)) {
          parsed.bedtimeStoryLibrary = [];
        }
        if (!parsed.parentSettings || typeof parsed.parentSettings !== 'object') {
          parsed.parentSettings = { ...defaultState.parentSettings };
        }
        if (typeof parsed.parentSettings.pinConfigured !== 'boolean') {
          const savedPin = String(parsed.parentSettings.pin ?? '').trim();
          parsed.parentSettings.pinConfigured = savedPin.length > 0 && savedPin !== '1234';
        }
        if (!Array.isArray(parsed.parentSettings.companionPhrases) || parsed.parentSettings.companionPhrases.length === 0) {
          parsed.parentSettings.companionPhrases = Array.isArray(parsed.companionPhrases) && parsed.companionPhrases.length > 0
            ? parsed.companionPhrases
            : DEFAULT_COMPANION_PHRASES.map(p => ({ ...p }));
        }
        delete parsed.companionPhrases;
        parsed.parentSettings.storyControls = normalizeStoryControls(parsed.parentSettings.storyControls);
        parsed.mealPlan = normalizeMealPlan(parsed.mealPlan);
        parsed.parentSettings.storySafetyLog = normalizeSafetyLog(parsed.parentSettings.storySafetyLog);
        if (!parsed.parentSettings.fieldStamps || typeof parsed.parentSettings.fieldStamps !== 'object') {
          parsed.parentSettings.fieldStamps = {};
        }
        // The voice persona used to live (unused) in liveRex.voiceName.
        if (!parsed.parentSettings.rexVoice) {
          parsed.parentSettings.rexVoice = getRexVoicePersona(parsed.liveRex?.voiceName).id;
        }

        // Progressive Starter Dashboard migration:
        // Existing households with task history or earned points/coins/xp migrate straight to 'completed';
        // brand-new households default to 'first_quest'.
        if (!parsed.household || typeof parsed.household !== 'object') {
          parsed.household = { ...defaultState.household };
        }
        delete parsed.onboardingStage;
        if (savedOnboardingStage === 'first_quest' || savedOnboardingStage === 'completed') {
          parsed.household.onboardingStage = savedOnboardingStage;
        } else {
          const heroesList = Array.isArray(parsed.heroes) ? parsed.heroes : [];
          const hasHeroProgress = [parsed.selectedHero, ...heroesList].some((h) => h && (
            Number(h.points) > 0 ||
            Number(h.coins) > 0 ||
            Number(h.tokens) > 0 ||
            Number(h.xp) > 0 ||
            Number(h.level) > 1
          ));
          const hasTaskHistory = Boolean(
            (Array.isArray(parsed.taskCompletionLogs) && parsed.taskCompletionLogs.length > 0) ||
            (Array.isArray(parsed.taskLedgerLogs) && parsed.taskLedgerLogs.length > 0) ||
            (Array.isArray(parsed.pendingApprovals) && parsed.pendingApprovals.length > 0) ||
            (Array.isArray(parsed.dentalBattleHistory) && parsed.dentalBattleHistory.length > 0) ||
            (Array.isArray(parsed.habitIslands) && parsed.habitIslands.some((h) => h && h.completed)) ||
            (Array.isArray(parsed.taskForest) && parsed.taskForest.some((t) => t && t.completed))
          );
          parsed.household.onboardingStage = (hasTaskHistory || hasHeroProgress) ? 'completed' : 'first_quest';
        }

        const loaded = { ...defaultState, ...parsed };
        this.state = loaded;
        this.reconcileCatalogsAndHeroFields(this.state);
        this.migrateLegacyPetGearState(this.state);
        return this.state;
      }
    } catch (e) {
      console.warn('Failed to load store state', e);
    }
    const fallback = JSON.parse(JSON.stringify(defaultState));
    this._applyPersistedViewState(fallback);
    if (fallback.activeView === 'parent_portal') {
      fallback.activeView = 'dashboard';
    }
    this.state = fallback;
    this.reconcileCatalogsAndHeroFields(this.state);
    return this.state;
  },

  reloadState() {
    return this.loadState();
  },

  _getActiveHeroForMirror(stateObj = this.state) {
    if (!stateObj) return null;
    if (stateObj.selectedHero) return stateObj.selectedHero;
    return (Array.isArray(stateObj.heroes) && stateObj.heroes[0]) || null;
  },

  _ensureHeroHygieneFields(hero, legacyState = null) {
    if (!hero || typeof hero !== 'object') return hero;
    if (hero.sparks === undefined) hero.sparks = 0;
    if (hero.evolutionSparks === undefined) hero.evolutionSparks = hero.sparks;
    if (!hero.petSparkMap || typeof hero.petSparkMap !== 'object' || Array.isArray(hero.petSparkMap)) {
      hero.petSparkMap = {};
    }
    if (!Array.isArray(hero.dentalBadges)) {
      hero.dentalBadges = (legacyState && Array.isArray(legacyState.dentalBadges) && legacyState.dentalBadges.length > 0)
        ? [...legacyState.dentalBadges]
        : ['enamel_guardian'];
    } else if (!hero.dentalBadges.includes('enamel_guardian')) {
      hero.dentalBadges.unshift('enamel_guardian');
    }
    if (!Array.isArray(hero.dentalBattleHistory)) {
      hero.dentalBattleHistory = (legacyState && Array.isArray(legacyState.dentalBattleHistory))
        ? [...legacyState.dentalBattleHistory]
        : [];
    }
    if (!hero.cleanseAlbum || typeof hero.cleanseAlbum !== 'object' || Array.isArray(hero.cleanseAlbum)) {
      hero.cleanseAlbum = {};
    }
    if (!hero.brushStreakData || typeof hero.brushStreakData !== 'object' || Array.isArray(hero.brushStreakData)) {
      hero.brushStreakData = { count: Number(hero.brushStreak) || 0, lastDate: null, morningDate: null, eveningDate: null };
    } else {
      hero.brushStreakData = {
        count: Number(hero.brushStreakData.count) || 0,
        lastDate: hero.brushStreakData.lastDate || null,
        morningDate: hero.brushStreakData.morningDate || null,
        eveningDate: hero.brushStreakData.eveningDate || null
      };
    }
    if (!hero.weeklyChallenges || typeof hero.weeklyChallenges !== 'object' || Array.isArray(hero.weeklyChallenges)) {
      hero.weeklyChallenges = {};
    }
    if (!Array.isArray(hero.unlockedTrophyIds)) {
      hero.unlockedTrophyIds = ['rookie_hero_crest'];
    } else if (!hero.unlockedTrophyIds.includes('rookie_hero_crest')) {
      hero.unlockedTrophyIds.unshift('rookie_hero_crest');
    }
    if (!Array.isArray(hero.featuredTrophyIds)) {
      hero.featuredTrophyIds = (legacyState && Array.isArray(legacyState.heroHQ?.featuredTrophyIds))
        ? [...legacyState.heroHQ.featuredTrophyIds]
        : ['rookie_hero_crest'];
    }
    if (!Array.isArray(hero.colosseumBossesDefeated)) {
      const legacyBosses = legacyState?.hygieneBattle?.colosseumBossesDefeated || legacyState?.bossColosseum?.bossesDefeated;
      hero.colosseumBossesDefeated = Array.isArray(legacyBosses) ? [...legacyBosses] : [];
    }
    if (hero.lastBossId === undefined) hero.lastBossId = null;
    if (!Array.isArray(hero.bossRotationQueue)) hero.bossRotationQueue = [];
    if (hero.lastBrushedMorning === undefined) {
      hero.lastBrushedMorning = legacyState?.lastBrushedMorning ?? null;
    }
    if (hero.lastBrushedEvening === undefined) {
      hero.lastBrushedEvening = legacyState?.lastBrushedEvening ?? null;
    }
    if (hero.brushStreak === undefined) {
      hero.brushStreak = Number(hero.brushStreakData.count) || 0;
    }
    if (!hero.dentalHabits || typeof hero.dentalHabits !== 'object') {
      hero.dentalHabits = { morningBrushDate: null, bedtimeBrushDate: null };
    }
    if (!Array.isArray(hero.hazardRotationQueue)) hero.hazardRotationQueue = [];
    if (hero.lastHazardId === undefined) hero.lastHazardId = null;
    if (hero.flawlessZonesBest === undefined) hero.flawlessZonesBest = 0;
    return hero;
  },

  attachHeroStateMirrors(stateObj = this.state) {
    if (!stateObj || typeof stateObj !== 'object') return;
    ['petEconomyMigrationApplied', 'digitalRewardsOverhaulApplied'].forEach((flagKey) => {
      try {
        const desc = Object.getOwnPropertyDescriptor(stateObj, flagKey);
        if (!desc || desc.enumerable) {
          if (flagKey in stateObj) {
            delete stateObj[flagKey];
          }
          Object.defineProperty(stateObj, flagKey, {
            value: true,
            writable: true,
            enumerable: false,
            configurable: true
          });
        }
      } catch {}
    });
    HERO_MIRROR_NON_ENUMERABLE_KEYS.forEach((prop) => {
      try {
        // Remove any stale own enumerable property so Object.keys(store.state).length remains strictly 76.
        const desc = Object.getOwnPropertyDescriptor(stateObj, prop);
        if (!desc || desc.enumerable || desc.get === undefined) {
          if (prop in stateObj) {
            delete stateObj[prop];
          }
          Object.defineProperty(stateObj, prop, {
            enumerable: false,
            configurable: true,
            get: () => {
              const hero = this._getActiveHeroForMirror(stateObj);
              if (!hero) {
                if (prop === 'cleanseAlbum' || prop === 'weeklyChallenges') return {};
                if (prop === 'brushStreakData') return { count: 0, lastDate: null, morningDate: null, eveningDate: null };
                if (prop === 'unlockedTrophyIds' || prop === 'featuredTrophyIds') return ['rookie_hero_crest'];
                if (prop === 'bossRotationQueue') return [];
                if (prop === 'brushStreak') return 0;
                if (prop === 'hasCompletedOnboarding') return false;
                return null;
              }
              this._ensureHeroHygieneFields(hero);
              return hero[prop];
            },
            set: (val) => {
              const hero = this._getActiveHeroForMirror(stateObj);
              if (!hero) return;
              this._ensureHeroHygieneFields(hero);
              hero[prop] = val;
              if (Array.isArray(stateObj.heroes)) {
                const match = stateObj.heroes.find((h) => h && h.id === hero.id);
                if (match && match !== hero) {
                  match[prop] = val;
                }
              }
              if (prop === 'featuredTrophyIds' && stateObj.heroHQ && Array.isArray(val)) {
                stateObj.heroHQ.featuredTrophyIds = [...val];
              }
            }
          });
        }
      } catch {
        // Safe fallback if stateObj is frozen
      }
    });
  },

  syncActiveHeroMirrorsToState(stateObj = this.state) {
    if (!stateObj) return;
    const hero = this._getActiveHeroForMirror(stateObj);
    if (!hero) return;
    this._ensureHeroHygieneFields(hero);
    stateObj.dentalBadges = [...hero.dentalBadges];
    stateObj.dentalBattleHistory = [...hero.dentalBattleHistory];
    stateObj.lastBrushedMorning = hero.lastBrushedMorning ?? null;
    stateObj.lastBrushedEvening = hero.lastBrushedEvening ?? null;
    if (stateObj.heroHQ && typeof stateObj.heroHQ === 'object') {
      stateObj.heroHQ.featuredTrophyIds = [...hero.featuredTrophyIds];
    }
    if (stateObj.bossColosseum && typeof stateObj.bossColosseum === 'object') {
      stateObj.bossColosseum.bossesDefeated = [...hero.colosseumBossesDefeated];
    }
  },

  reconcileCatalogsAndHeroFields(stateObj = this.state) {
    if (!stateObj || typeof stateObj !== 'object') return stateObj;
    const deletedSet = new Set(Array.isArray(stateObj.deletedCustomItemIds) ? stateObj.deletedCustomItemIds : []);

    // 1. Unconditional non-destructive Digital Rewards Catalog reconciliation
    if (!Array.isArray(stateObj.digitalGear)) {
      stateObj.digitalGear = [];
    }
    stateObj.digitalGear = stateObj.digitalGear.filter((d) => d && d.id && !deletedSet.has(d.id));
    DIGITAL_REWARDS_CATALOG.forEach((catItem) => {
      if (!catItem || !catItem.id || deletedSet.has(catItem.id)) return;
      const existingIdx = stateObj.digitalGear.findIndex((d) => d.id === catItem.id);
      if (existingIdx === -1) {
        stateObj.digitalGear.push({ ...catItem });
      } else {
        const existing = stateObj.digitalGear[existingIdx];
        stateObj.digitalGear[existingIdx] = {
          ...catItem,
          ...existing,
          assetUrl: catItem.assetUrl,
          image: catItem.image,
          name: catItem.name,
          title: catItem.title,
          category: catItem.category,
          subCategory: catItem.subCategory,
          subcategory: catItem.subcategory ?? catItem.subCategory,
          rarity: catItem.rarity,
          statBonusType: catItem.statBonusType ?? existing.statBonusType,
          statBonusLabel: catItem.statBonusLabel ?? existing.statBonusLabel,
          shieldDurationBonusSec: catItem.shieldDurationBonusSec ?? existing.shieldDurationBonusSec,
          costSparks: existing.costSparks ?? catItem.costSparks,
          costCoins: existing.costCoins ?? catItem.costCoins,
          price: existing.price ?? existing.costCoins ?? catItem.price ?? catItem.costCoins
        };
      }
    });

    // 2. Unconditional Habit Islands, Task Forest, Themes, Pets reconciliation
    if (!Array.isArray(stateObj.habitIslands)) {
      stateObj.habitIslands = HABIT_ISLANDS.map((h) => ({ ...h }));
    } else {
      HABIT_ISLANDS.forEach((def) => {
        if (!stateObj.habitIslands.some((h) => h && h.id === def.id)) {
          stateObj.habitIslands.push({ ...def });
        }
      });
    }
    if (!Array.isArray(stateObj.taskForest)) {
      stateObj.taskForest = ROUTINES.map((r) => ({ ...r }));
    } else {
      ROUTINES.forEach((def) => {
        if (!stateObj.taskForest.some((t) => t && t.id === def.id)) {
          stateObj.taskForest.push({ ...def });
        }
      });
    }
    const existingThemes = Array.isArray(stateObj.profileThemes) ? stateObj.profileThemes : [];
    const existingThemeById = new Map();
    const customThemes = [];
    const defaultThemeIds = new Set(PROFILE_THEMES.map((t) => t.id));
    existingThemes.forEach((t) => {
      if (!t || !t.id) return;
      if (defaultThemeIds.has(t.id)) {
        existingThemeById.set(t.id, t);
      } else {
        customThemes.push(t);
      }
    });
    stateObj.profileThemes = [
      ...PROFILE_THEMES.map((theme) => {
        const override = existingThemeById.get(theme.id);
        return override ? { ...theme, ...override } : { ...theme };
      }),
      ...customThemes
    ];
    if (Array.isArray(stateObj.realLifeRewards)) {
      hydrateRealLifeRewards(stateObj.realLifeRewards);
    }
    // Pets: built-in catalog plus every custom pet, every time (never flag-guarded).
    stateObj.customPets = mergeCustomPets(stateObj.customPets, stateObj.pets);
    stateObj.pets = buildPetList(stateObj.customPets);

    // 3. Reconcile per-kid hygiene/progression fields unconditionally (legacy top-level fields migrate ONLY to heroes[0])
    if (Array.isArray(stateObj.heroes)) {
      stateObj.heroes.forEach((h, idx) => {
        this._ensureHeroHygieneFields(h, idx === 0 ? stateObj : null);
      });
    }
    if (stateObj.selectedHero) {
      const heroIdx = Array.isArray(stateObj.heroes)
        ? stateObj.heroes.findIndex((h) => h && h.id === stateObj.selectedHero.id)
        : -1;
      this._ensureHeroHygieneFields(stateObj.selectedHero, heroIdx <= 0 ? stateObj : null);
    }

    this.attachHeroStateMirrors(stateObj);
    this.syncActiveHeroMirrorsToState(stateObj);
    return stateObj;
  },

  /**
   * Keep selectedHero and heroes array 100% in sync at all times.
   * Ensures coins, points, level, xp, active pets, and game stats are never lost or stale.
   */
  syncSelectedHeroWithHeroes() {
    if (!this.state || !this.state.selectedHero || !this.state.heroes) return;
    const heroId = this.state.selectedHero.id;
    const idx = this.state.heroes.findIndex((h) => h.id === heroId);

    const sHero = this.state.selectedHero;
    // A balance missing from selectedHero (a save made in ledger mode leaves them out)
    // falls back to the hero list's value instead of becoming 0.
    const listHero = idx !== -1 ? this.state.heroes[idx] : {};
    const bal = (f) => (sHero[f] !== undefined && sHero[f] !== null ? sHero[f] : listHero?.[f]);
    const updatedHero = {
      ...listHero,
      id: heroId,
      name: sHero.name || 'Little Hero',
      role: sHero.title || sHero.role || 'Adventurer',
      title: sHero.title || sHero.role || 'Adventurer',
      avatar: sHero.avatar,
      level: sHero.level ?? 1,
      xp: bal('xp') ?? 0,
      xpNext: sHero.xpNext || 100,
      coins: Math.max(0, Number(bal('coins')) || 0),
      points: Math.max(0, Number(bal('points')) || 0),
      tokens: Math.max(0, Number(bal('tokens') ?? bal('coins')) || 0),
      activePetId: sHero.activePetId ? String(sHero.activePetId) : null,
      unlockedPetIds: (sHero.unlockedPetIds || []).map(String),
      hasChosenStarterPet: sHero.hasChosenStarterPet ?? ((sHero.unlockedPetIds || []).length > 0),
      hasCompletedOnboarding: Boolean(sHero.hasCompletedOnboarding ?? listHero?.hasCompletedOnboarding),
      habitatSlots: sHero.habitatSlots || 1,
      streak: sHero.streak || 1,
      stars: sHero.stars ?? listHero?.stars ?? 0,
      practicedLetters: Array.isArray(sHero.practicedLetters)
        ? [...sHero.practicedLetters]
        : (Array.isArray(listHero?.practicedLetters) ? [...listHero.practicedLetters] : []),
      completionRate: sHero.completionRate ?? 100,
      gameDifficulty: sHero.gameDifficulty || 'medium',
      readingFont: Boolean(sHero.readingFont),
      equippedProfileTheme: sHero.equippedProfileTheme || 'theme_dragon_emerald',
      unlockedThemes: [...(sHero.unlockedThemes || ['theme_dragon_emerald'])],
      equippedGear: Array.isArray(sHero.equippedGear) ? [...sHero.equippedGear] : { ...(sHero.equippedGear || {}) },
      equippedWeapon: sHero.equippedWeapon !== undefined ? sHero.equippedWeapon : null,
      equippedPetGear: sHero.equippedPetGear !== undefined ? sHero.equippedPetGear : null,
      equippedPetGearMap: { ...(sHero.equippedPetGearMap || this.state.equippedPetGearMap || {}) },
      customGearDyesMap: { ...(sHero.customGearDyesMap || this.state.customGearDyesMap || {}) },
      savedHeroCards: [...(sHero.savedHeroCards || this.state.savedHeroCards || [])],
      inventory: Array.isArray(sHero.inventory) ? [...sHero.inventory] : [],
      consumables: Array.isArray(sHero.consumables) ? [...sHero.consumables] : { ...(sHero.consumables || {}) },
      aiQuests: [...(sHero.aiQuests || this.state.heroAiQuestsMap?.[heroId] || this.state.aiQuests || [])],
      // Per-kid pet progress (training level/XP, hunger/hygiene/joy/energy,
      // bond levels, sanctuary drawer/eggs). Without flushing these back into
      // the heroes[] record here, switching to another kid on a shared
      // device (switchHero) would silently discard whatever this hero's pet
      // just did, since selectedHero is about to be overwritten.
      ...(sHero.petLevelMap
        ? { petLevelMap: { ...sHero.petLevelMap } }
        : (idx !== -1 && this.state.heroes[idx].petLevelMap ? { petLevelMap: { ...this.state.heroes[idx].petLevelMap } } : {})),
      ...(sHero.petXpMap
        ? { petXpMap: { ...sHero.petXpMap } }
        : (idx !== -1 && this.state.heroes[idx].petXpMap ? { petXpMap: { ...this.state.heroes[idx].petXpMap } } : {})),
      ...(sHero.petStatsMap
        ? { petStatsMap: Object.fromEntries(Object.entries(sHero.petStatsMap).map(([k, v]) => [k, (v && typeof v === 'object') ? { ...v } : v])) }
        : (idx !== -1 && this.state.heroes[idx].petStatsMap ? { petStatsMap: Object.fromEntries(Object.entries(this.state.heroes[idx].petStatsMap).map(([k, v]) => [k, (v && typeof v === 'object') ? { ...v } : v])) } : {})),
      ...(sHero.petSanctuary
        ? { petSanctuary: { ...sHero.petSanctuary } }
        : (idx !== -1 && this.state.heroes[idx].petSanctuary ? { petSanctuary: { ...this.state.heroes[idx].petSanctuary } } : {})),
      sparks: Math.max(0, Number(sHero.sparks) || 0),
      evolutionSparks: Math.max(0, Number(sHero.evolutionSparks ?? sHero.sparks) || 0),
      petSparkMap: sHero.petSparkMap
        ? { ...sHero.petSparkMap }
        : (idx !== -1 && this.state.heroes[idx].petSparkMap ? { ...this.state.heroes[idx].petSparkMap } : {}),
      // Story memory is per child: flush this child's copy into their own record (union, never overwrite).
      storyMemory: mergeStoryMemory(idx !== -1 ? this.state.heroes[idx].storyMemory : undefined, sHero.storyMemory),
      storyProfile: normalizeStoryProfile(sHero.storyProfile ?? (idx !== -1 ? this.state.heroes[idx].storyProfile : undefined)),
      ...(sHero.pictureBookLibrary || (idx !== -1 && this.state.heroes[idx].pictureBookLibrary)
        ? {
            pictureBookLibrary: normalizePictureBookLibrary(
              sHero.pictureBookLibrary ?? (idx !== -1 ? this.state.heroes[idx].pictureBookLibrary : undefined),
              sHero
            )
          }
        : {}),
      dentalBadges: Array.isArray(sHero.dentalBadges)
        ? [...sHero.dentalBadges]
        : (idx !== -1 && Array.isArray(this.state.heroes[idx].dentalBadges) ? [...this.state.heroes[idx].dentalBadges] : ['enamel_guardian']),
      dentalBattleHistory: Array.isArray(sHero.dentalBattleHistory)
        ? [...sHero.dentalBattleHistory]
        : (idx !== -1 && Array.isArray(this.state.heroes[idx].dentalBattleHistory) ? [...this.state.heroes[idx].dentalBattleHistory] : []),
      cleanseAlbum: (() => {
        const srcAlbum = (sHero.cleanseAlbum && typeof sHero.cleanseAlbum === 'object' && !Array.isArray(sHero.cleanseAlbum))
          ? sHero.cleanseAlbum
          : (idx !== -1 && this.state.heroes[idx].cleanseAlbum && typeof this.state.heroes[idx].cleanseAlbum === 'object' ? this.state.heroes[idx].cleanseAlbum : {});
        return Object.fromEntries(Object.entries(srcAlbum).map(([k, v]) => [k, (v && typeof v === 'object') ? { ...v } : v]));
      })(),
      brushStreakData: sHero.brushStreakData
        ? { ...sHero.brushStreakData }
        : (idx !== -1 && this.state.heroes[idx].brushStreakData ? { ...this.state.heroes[idx].brushStreakData } : { count: 0, lastDate: null, morningDate: null, eveningDate: null }),
      weeklyChallenges: (() => {
        const srcChallenges = (sHero.weeklyChallenges && typeof sHero.weeklyChallenges === 'object' && !Array.isArray(sHero.weeklyChallenges))
          ? sHero.weeklyChallenges
          : (idx !== -1 && this.state.heroes[idx].weeklyChallenges && typeof this.state.heroes[idx].weeklyChallenges === 'object' ? this.state.heroes[idx].weeklyChallenges : {});
        return Object.fromEntries(Object.entries(srcChallenges).map(([k, v]) => [k, (v && typeof v === 'object') ? { ...v } : v]));
      })(),
      unlockedTrophyIds: Array.isArray(sHero.unlockedTrophyIds)
        ? [...sHero.unlockedTrophyIds]
        : (idx !== -1 && Array.isArray(this.state.heroes[idx].unlockedTrophyIds) ? [...this.state.heroes[idx].unlockedTrophyIds] : ['rookie_hero_crest']),
      featuredTrophyIds: Array.isArray(sHero.featuredTrophyIds)
        ? [...sHero.featuredTrophyIds]
        : (idx !== -1 && Array.isArray(this.state.heroes[idx].featuredTrophyIds) ? [...this.state.heroes[idx].featuredTrophyIds] : ['rookie_hero_crest']),
      colosseumBossesDefeated: Array.isArray(sHero.colosseumBossesDefeated)
        ? [...sHero.colosseumBossesDefeated]
        : (idx !== -1 && Array.isArray(this.state.heroes[idx].colosseumBossesDefeated) ? [...this.state.heroes[idx].colosseumBossesDefeated] : []),
      lastBossId: sHero.lastBossId !== undefined
        ? sHero.lastBossId
        : (idx !== -1 ? (this.state.heroes[idx].lastBossId ?? null) : null),
      bossRotationQueue: Array.isArray(sHero.bossRotationQueue)
        ? [...sHero.bossRotationQueue]
        : (idx !== -1 && Array.isArray(this.state.heroes[idx].bossRotationQueue) ? [...this.state.heroes[idx].bossRotationQueue] : []),
      lastBrushedMorning: sHero.lastBrushedMorning !== undefined
        ? sHero.lastBrushedMorning
        : (idx !== -1 ? (this.state.heroes[idx].lastBrushedMorning ?? null) : null),
      lastBrushedEvening: sHero.lastBrushedEvening !== undefined
        ? sHero.lastBrushedEvening
        : (idx !== -1 ? (this.state.heroes[idx].lastBrushedEvening ?? null) : null),
      brushStreak: sHero.brushStreak !== undefined
        ? Number(sHero.brushStreak) || 0
        : (idx !== -1 ? (Number(this.state.heroes[idx].brushStreak) || 0) : 0),
      dentalHabits: sHero.dentalHabits
        ? { ...sHero.dentalHabits }
        : (idx !== -1 && this.state.heroes[idx].dentalHabits ? { ...this.state.heroes[idx].dentalHabits } : { morningBrushDate: null, bedtimeBrushDate: null }),
      hazardRotationQueue: Array.isArray(sHero.hazardRotationQueue)
        ? [...sHero.hazardRotationQueue]
        : (idx !== -1 && Array.isArray(this.state.heroes[idx].hazardRotationQueue) ? [...this.state.heroes[idx].hazardRotationQueue] : []),
      lastHazardId: sHero.lastHazardId !== undefined
        ? sHero.lastHazardId
        : (idx !== -1 ? (this.state.heroes[idx].lastHazardId ?? null) : null),
      flawlessZonesBest: sHero.flawlessZonesBest !== undefined
        ? Number(sHero.flawlessZonesBest) || 0
        : (idx !== -1 ? (Number(this.state.heroes[idx].flawlessZonesBest) || 0) : 0),
      lastUpdated: Date.now()
    };

    if (idx !== -1) {
      this.state.heroes[idx] = updatedHero;
    } else {
      this.state.heroes.push(updatedHero);
    }
  },

  _persistViewState() {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(VIEW_STATE_STORAGE_KEY, JSON.stringify({
        activeView: this.state?.activeView || 'dashboard',
        selectedPetDetailId: this.state?.selectedPetDetailId ?? null,
        selectedAdventureGameId: this.state?.selectedAdventureGameId ?? null
      }));
    } catch (e) {}
  },

  _applyPersistedViewState(targetState) {
    if (!targetState || typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem(VIEW_STATE_STORAGE_KEY);
      if (!raw) return;
      const viewState = JSON.parse(raw);
      if (!viewState || typeof viewState !== 'object') return;
      if (typeof viewState.activeView === 'string' && viewState.activeView) {
        targetState.activeView = viewState.activeView;
      }
      if ('selectedPetDetailId' in viewState) {
        targetState.selectedPetDetailId = viewState.selectedPetDetailId;
      }
      if ('selectedAdventureGameId' in viewState) {
        targetState.selectedAdventureGameId = viewState.selectedAdventureGameId;
      }
    } catch (e) {}
  },

  _serializeStateForLocalStorage(stateObj = this.state) {
    const slimmed = slimCatalogsForPersistence(stateObj);
    if (!isLegacyLedger()) {
      const cleaned = { ...slimmed };
      delete cleaned.pendingApprovals;
      delete cleaned.resolvedApprovals;
      delete cleaned.inventory;
      delete cleaned.heroHQ;
      delete cleaned.petXpMap;
      delete cleaned.petLevelMap;
      if (cleaned.parentSettings && typeof cleaned.parentSettings === 'object') {
        const ps = { ...cleaned.parentSettings };
        delete ps.pin;
        cleaned.parentSettings = ps;
      }
      if (Array.isArray(cleaned.heroes)) {
        cleaned.heroes = cleaned.heroes.map((h) => {
          if (!h || typeof h !== 'object') return h;
          const copy = { ...h };
          delete copy.coins;
          delete copy.points;
          delete copy.tokens;
          delete copy.xp;
          delete copy.sparks;
          delete copy.evolutionSparks;
          delete copy.petSparkMap;
          delete copy.inventory;
          return copy;
        });
      }
      if (cleaned.selectedHero && typeof cleaned.selectedHero === 'object') {
        const copy = { ...cleaned.selectedHero };
        delete copy.coins;
        delete copy.points;
        delete copy.tokens;
        delete copy.xp;
        delete copy.sparks;
        delete copy.evolutionSparks;
        delete copy.petSparkMap;
        delete copy.inventory;
        cleaned.selectedHero = copy;
      }
      return JSON.stringify({
        ...cleaned,
        petEconomyMigrationApplied: true,
        digitalRewardsOverhaulApplied: true
      });
    }

    return JSON.stringify({
      ...slimmed,
      petEconomyMigrationApplied: true,
      digitalRewardsOverhaulApplied: true
    });
  },

  saveState(immediate = false, skipNotify = false) {
    try {
      this.syncSelectedHeroWithHeroes();
      this.stampHeroFieldChanges();
      this.stampParentSettingsChanges();
      this._domainPersistDirty = false;
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, this._serializeStateForLocalStorage(this.state));
      }
      if (this.syncService) {
        if (typeof this.syncService.broadcastState === 'function') {
          this.syncService.broadcastState(this.state);
        }
        this.syncService.pushStateToCloud(immediate);
      }
    } catch (e) {
      console.warn('Failed to save store state', e);
    }
    if (!skipNotify) this.notify();
  },

  _scheduleDomainListPersist() {
    this._domainPersistDirty = true;
    if (this._domainPersistScheduled) return;
    this._domainPersistScheduled = true;
    const flush = () => {
      this._domainPersistScheduled = false;
      if (!this._domainPersistDirty) return;
      this._domainPersistDirty = false;
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(STORAGE_KEY, this._serializeStateForLocalStorage(this.state));
        }
      } catch (e) {
        console.warn('Could not save synced list to localStorage:', e);
      }
    };
    if (typeof queueMicrotask === 'function') {
      queueMicrotask(flush);
    } else {
      flush();
    }
  },

  /**
   * Phase 5: track which domain subcollections ('tasks', 'habits', 'task_logs', 'bedtime_stories')
   * have local mutations that need to be pushed on the next cloud sync.
   */
  markDomainDirty(domain) {
    if (domain === 'tasks' || domain === 'habits' || domain === 'task_logs' || domain === 'bedtime_stories') {
      this._dirtyDomainSeq = (this._dirtyDomainSeq || 0) + 1;
      this._dirtyDomains.set(domain, this._dirtyDomainSeq);
    }
  },

  getDirtyDomains() {
    return Array.from(this._dirtyDomains.keys());
  },

  getDirtyDomainVersions() {
    return new Map(this._dirtyDomains);
  },

  clearDirtyDomains(domainsOrSnapshot = null) {
    if (domainsOrSnapshot == null) {
      this._dirtyDomains.clear();
      return;
    }
    if (domainsOrSnapshot instanceof Map) {
      for (const [domain, ver] of domainsOrSnapshot.entries()) {
        if (this._dirtyDomains.get(domain) === ver) {
          this._dirtyDomains.delete(domain);
        }
      }
      return;
    }
    for (const domain of domainsOrSnapshot) {
      this._dirtyDomains.delete(domain);
    }
  },

  /**
   * Phase 5: put a list synced from its own subcollection (chores, habits, task logs,
   * bedtime stories) into the state and the local copy, without pushing the household doc.
   */
  applyDomainList(stateKey, items) {
    if (!stateKey || !Array.isArray(items)) return;
    this.state[stateKey] = items;
    this._scheduleDomainListPersist();
    this.notify();
  },

  // Create a brand new household
  createNewHousehold(familyName = 'The Hero Family') {
    const newSyncCode = 'HERO-' + generateHouseholdCodeSuffix();
    this.state.household = {
      syncCode: newSyncCode,
      name: familyName.trim() || 'The Hero Family',
      linkedDevices: 1,
      lastSync: 'Created Just Now'
    };
    this.state.pendingApprovals = [];
    this.saveState(true);
    Sound.fanfare();

    // Connect to new Firestore household document
    if (this.syncService) {
      this.syncService.startSync(newSyncCode);
    }

    return newSyncCode;
  },

  // { mode: 'local' | 'ok' | 'paused' | 'error' } for this device's cloud writes.
  getSyncHealth() {
    return this.syncService?.getSyncHealth?.() || { mode: 'local' };
  },

  setHouseholdSetupStep(step) {
    this.state.householdSetupStep = step;
    this.notify();
  },

  getAuthError() {
    return this.authError || '';
  },

  setAuthError(message) {
    this.authError = message ? String(message) : '';
    this.notify();
  },

  clearAuthError(shouldNotify = false) {
    if (!this.authError) return;
    this.authError = '';
    if (shouldNotify) {
      this.notify();
    }
  },

  /**
   * Initialize a fresh, isolated household for a verified parent user.
   * Generates a unique 13-character sync code (HERO-XXXXXXXX) and starter habits.
   */
  async initNewHousehold({ familyName, childName, avatar, parentUser }) {
    const randomCode = `HERO-${generateHouseholdCodeSuffix(8)}`;
    const user = parentUser || this.state.household?.parentUser;

    const ownerRecord = user ? {
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || 'Parent Admin',
      role: 'owner',
      addedAt: new Date().toISOString()
    } : {
      uid: 'parent_' + Date.now(),
      email: '',
      displayName: 'Parent Admin',
      role: 'owner',
      addedAt: new Date().toISOString()
    };

    this.state.household = {
      syncCode: randomCode,
      name: (familyName || `The ${childName || 'Hero'} Family`).trim(),
      linkedDevices: 1,
      lastSync: 'Cloud Connected',
      parents: [ownerRecord],
      parentUids: [ownerRecord.uid],
      parentEmails: ownerRecord.email ? [ownerRecord.email] : [],
      parentUser: user || ownerRecord
    };

    const starterAvatar = avatar || KID_AVATARS[0].url;
    const heroName = (childName || 'Little Hero').trim();

    const starterHero = {
      id: 'hero_1',
      name: heroName,
      title: 'Brave Adventurer',
      avatar: starterAvatar,
      color: '#2ecc71',
      level: 1,
      xp: 0,
      xpNext: 100,
      points: 0,
      coins: 0,
      tokens: 0,
      sparks: 0,
      evolutionSparks: 0,
      petSparkMap: {},
      streak: 1,
      stars: 0,
      activePetId: '1',
      unlockedPetIds: ['1'],
      hasChosenStarterPet: true,
      habitatSlots: 1,
      gameDifficulty: 'medium',
      equippedProfileTheme: 'theme_dragon_emerald',
      unlockedThemes: ['theme_dragon_emerald'],
      equippedGear: {},
      equippedWeapon: 'laser_toothbrush',
      equippedPetGear: 'cowl_hero',
      equippedPetGearMap: {},
      customGearDyesMap: {},
      inventory: ['laser_toothbrush', 'cowl_hero'],
      consumables: {
        'flame_kibble_bowl': { servingsRemaining: 3, totalPurchased: 3, title: 'Crunchy Flame Kibble', usageType: 'multi_use' }
      },
      savedHeroCards: [],
      screenTimeMinutes: 45,
      screenTimeUsedToday: 0,
      dailyMaxScreenTime: 60,
      bedtimeCurfew: '20:00',
      screenTimeRate: 2,
      isScreenTimePaused: false,
      screenTimeLockMessage: 'Rex says: Great job today! Time to play outside or get cozy for bedtime! 🦖🌙',
      arcadeHighScores: {},
      arcadeCoinsEarnedToday: 0,
      arcadeCoinsLastDate: '',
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

    this.state.selectedHero = starterHero;
    this.state.heroes = [starterHero];
    this.state.deletedHeroIds = [];
    this.state.pendingApprovals = [];
    this.state.taskCompletionLogs = [];
    this.state.taskLedgerLogs = [];
    this.markDomainDirty('task_logs');
    this.markDomainDirty('habits');

    // Clean starter habits (Dentist & Parent Approved)
    this.state.habitIslands = [
      {
        id: 'brush_teeth_am',
        title: 'Morning Toothbrush Quest',
        subtitle: '2 min brush to banish morning sugar bugs',
        icon: 'clean_hands',
        points: 1,
        tokens: 15,
        type: 'hygiene',
        category: 'hygiene',
        targetPerDay: 1,
        timeWindow: 'morning'
      },
      {
        id: 'brush_teeth_pm',
        title: 'Nighttime Toothbrush Quest',
        subtitle: 'Defeat the Plaque Monster before bed',
        icon: 'bedtime',
        points: 1,
        tokens: 15,
        type: 'hygiene',
        category: 'hygiene',
        targetPerDay: 1,
        timeWindow: 'evening'
      },
      {
        id: 'clean_toys',
        title: 'Tidy Toys & Hero Base',
        subtitle: 'Put toys in bins and make bed neat',
        icon: 'toys',
        points: 2,
        tokens: 20,
        type: 'responsibility',
        category: 'chores',
        targetPerDay: 1,
        timeWindow: 'anytime'
      },
      {
        id: 'drink_water',
        title: 'Hero Hydration Power-Up',
        subtitle: 'Drink a glass of water to recharge energy',
        icon: 'water_drop',
        points: 1,
        tokens: 10,
        type: 'health',
        category: 'health',
        targetPerDay: 3,
        timeWindow: 'anytime'
      }
    ];

    this.state.isAuthenticated = true;
    this.state.isHouseholdConfigured = true;
    this.state.householdSetupStep = 'ready';
    this.state.activeView = 'dashboard';

    // Establish persistent linking
    if (this.persistentLinkService && user) {
      try {
        await this.persistentLinkService.establishPersistentLink({
          userId: user.uid,
          email: user.email,
          displayName: user.displayName,
          householdCode: randomCode
        });
      } catch (err) {
        console.warn('Could not establish persistent link:', err);
      }
    }

    this.saveState();

    if (this.syncService) {
      this.syncService.startSync(randomCode);
      this.syncService.pushStateToCloud(true);
    }

    this.notify();
    return { success: true, syncCode: randomCode, householdName: this.state.household.name };
  },

  /**
   * Connect and link this device into an existing household via sync code.
   * Verifies the household exists before mutating local auth/household state.
   */
  async joinExistingHousehold(syncCode) {
    const cleanCode = (syncCode || '').trim().replace(/\s+/g, '').toUpperCase();
    if (!cleanCode || cleanCode.length < 4) {
      return {
        success: false,
        code: 'INVALID_CODE',
        error: 'Please enter a valid household sync code (e.g. HERO-8K4M9P2X or HERO-8842).'
      };
    }

    if (!this.syncService || typeof this.syncService.joinHousehold !== 'function') {
      return {
        success: false,
        code: 'OFFLINE',
        error: 'Cloud sync is unavailable right now. Please connect to the internet and try again.'
      };
    }

    const joinRes = await this.syncService.joinHousehold(cleanCode, { requireExisting: true });
    if (!joinRes || joinRes.success !== true || joinRes.isNew === true) {
      return {
        success: false,
        code: joinRes?.code || ((joinRes?.notFound || joinRes?.isNew) ? 'NOT_FOUND' : 'JOIN_FAILED'),
        notFound: Boolean(joinRes?.notFound || joinRes?.isNew || joinRes?.code === 'NOT_FOUND'),
        error: joinRes?.error || `No household was found for sync code "${cleanCode}". Check the code in your Parent Portal and try again.`
      };
    }

    this.lastRejoinedTimestamp = Date.now();
    this.state.household.syncCode = cleanCode;
    this.state.isDeviceRevoked = false;

    const myDeviceId = this.syncService?.getDeviceId ? this.syncService.getDeviceId() : (typeof localStorage !== 'undefined' ? localStorage.getItem('stitch_device_id') : null);
    if (myDeviceId) {
      if (this.state.devices && this.state.devices[myDeviceId]) {
        this.state.devices[myDeviceId].revoked = false;
      }
      if (Array.isArray(this.state.revokedDeviceIds)) {
        this.state.revokedDeviceIds = this.state.revokedDeviceIds.filter(id => id !== myDeviceId);
      }
    }

    // Reconcile server-side household membership and co-parent role immediately on manual code entry
    const deviceLabel = this.syncService?.getDeviceName ? this.syncService.getDeviceName() : 'Hero Device';
    Promise.resolve()
      .then(() => ledgerClient.joinHouseholdOnStart(cleanCode, myDeviceId || '', deviceLabel))
      .catch((err) => {
        console.warn('Could not reconcile ledger membership on join:', err?.message || err);
      });

    this.state.isAuthenticated = true;
    this.state.isHouseholdConfigured = true;
    this.state.householdSetupStep = 'ready';
    this.state.isDeviceRevoked = false;
    this.state.activeView = 'dashboard';

    const parentUser = this.state.household.parentUser;
    if (this.persistentLinkService && parentUser) {
      try {
        await this.persistentLinkService.establishPersistentLink({
          userId: parentUser.uid,
          email: parentUser.email,
          displayName: parentUser.displayName,
          householdCode: cleanCode
        });
      } catch (err) {
        console.warn('Could not link session on join:', err);
      }
    }

    this.saveState(true);
    this.notify();
    return { success: true, householdName: joinRes.householdName || this.state.household.name || cleanCode };
  },

  /**
   * Handle device session revocation: resets household configuration and prompts for sync code
   */
  handleDeviceRevoked() {
    if (this.persistentLinkService && this.persistentLinkService.clearSession) {
      this.persistentLinkService.clearSession();
    }

    if (this.syncService && this.syncService.stopSync) {
      this.syncService.stopSync();
    }

    if (this.authService && this.authService.signOut) {
      this.authService.signOut().catch(() => {});
    }

    if (this.state.household) {
      delete this.state.household.parentUser;
      this.state.household.syncCode = '';
      this.state.household.lastSync = 'Device Logged Out by Parent';
    }

    this.state.isAuthenticated = false;
    this.state.isHouseholdConfigured = false;
    this.state.householdSetupStep = 'auth';
    this.state.isDeviceRevoked = true;
    this.state.activeView = 'dashboard';

    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, this._serializeStateForLocalStorage(this.state));
        localStorage.removeItem(VIEW_STATE_STORAGE_KEY);
      }
    } catch (e) {
      console.warn('Could not save revoked state:', e);
    }

    this.notify();
  },

  /**
   * Revoke a device from the household
   */
  async revokeDevice(targetDeviceId) {
    if (!targetDeviceId) return { success: false, error: 'No device ID provided' };
    if (this.syncService && typeof this.syncService.revokeDevice === 'function') {
      return await this.syncService.revokeDevice(targetDeviceId);
    }

    const myDeviceId = typeof localStorage !== 'undefined' ? localStorage.getItem('stitch_device_id') : null;
    if (!this.state.devices) this.state.devices = {};
    if (this.state.devices[targetDeviceId]) {
      this.state.devices[targetDeviceId].revoked = true;
      this.state.devices[targetDeviceId].lastSeen = new Date().toISOString();
    } else {
      this.state.devices[targetDeviceId] = {
        deviceId: targetDeviceId,
        name: 'Hero Device',
        revoked: true,
        lastSeen: new Date().toISOString()
      };
    }
    if (!this.state.revokedDeviceIds) this.state.revokedDeviceIds = [];
    if (!this.state.revokedDeviceIds.includes(targetDeviceId)) {
      this.state.revokedDeviceIds.push(targetDeviceId);
    }
    this.saveState(true);
    if (targetDeviceId === myDeviceId) {
      this.handleDeviceRevoked();
    } else {
      this.notify();
    }
    return { success: true };
  },

  /**
   * Remove/delete an old device from household records
   */
  async removeDevice(targetDeviceId) {
    if (!targetDeviceId) return { success: false, error: 'No device ID provided' };
    if (this.syncService && typeof this.syncService.removeDevice === 'function') {
      return await this.syncService.removeDevice(targetDeviceId);
    }
    if (this.state.devices && this.state.devices[targetDeviceId]) {
      delete this.state.devices[targetDeviceId];
    }
    if (Array.isArray(this.state.revokedDeviceIds)) {
      this.state.revokedDeviceIds = this.state.revokedDeviceIds.filter(id => id !== targetDeviceId);
    }
    this.saveState(true);
    return { success: true };
  },

  /**
   * Safe Sign Out: Clears persistent device link, unhooks Firestore, and returns to Auth Wall.
   */
  async signOutHousehold() {
    if (this.persistentLinkService && this.persistentLinkService.clearSession) {
      this.persistentLinkService.clearSession();
    }

    if (this.syncService && this.syncService.stopSync) {
      this.syncService.stopSync();
    }

    if (this.state.household) {
      delete this.state.household.parentUser;
      this.state.household.syncCode = '';
      this.state.household.name = '';
      this.state.household.parents = [];
      this.state.household.parentUids = [];
      this.state.household.parentEmails = [];
      this.state.household.lastSync = 'Not connected';
    }

    this.state.isAuthenticated = false;
    this.state.isHouseholdConfigured = false;
    this.state.householdSetupStep = 'auth';
    this.state.activeView = 'dashboard';

    if (this.authService && this.authService.signOut) {
      await this.authService.signOut().catch(() => {});
    }

    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem(VIEW_STATE_STORAGE_KEY);
      }
    } catch (e) {
      console.warn('Could not remove storage on signout:', e);
    }

    this.notify();
  },

  /**
   * Hydrate store with real-time cloud data from Firestore
   * Automatically updates heroes, tasks, habits, inventory, and persists to localStorage
   */
  hydrateFromCloud(cloudData) {
    if (!cloudData) return;

    // 0. Check if this device has been revoked by a parent
    const myDeviceId = this.syncService?.getDeviceId ? this.syncService.getDeviceId() : (typeof localStorage !== 'undefined' ? localStorage.getItem('stitch_device_id') : null);
    
    // Grace window for device that just successfully re-authenticated with the household code
    const isJustRejoined = Boolean(
      this.lastRejoinedTimestamp && 
      (Date.now() - this.lastRejoinedTimestamp < 15000)
    );

    const isRevoked = !isJustRejoined && Boolean(
      this.state.isDeviceRevoked === true ||
      (myDeviceId && (
        cloudData.devices?.[myDeviceId]?.revoked === true ||
        (Array.isArray(cloudData.revokedDeviceIds) && cloudData.revokedDeviceIds.includes(myDeviceId))
      ))
    );

    if (isRevoked) {
      console.warn(`🚫 Device ${myDeviceId} has been logged out of household by parent.`);
      this.handleDeviceRevoked();
      return;
    }

    if (isJustRejoined && myDeviceId) {
      // Cleanse revoked status from hydrated data
      if (cloudData.devices?.[myDeviceId]) {
        cloudData.devices[myDeviceId].revoked = false;
      }
      if (Array.isArray(cloudData.revokedDeviceIds)) {
        cloudData.revokedDeviceIds = cloudData.revokedDeviceIds.filter(id => id !== myDeviceId);
      }
    }

    this.state.isAuthenticated = true;
    this.state.isHouseholdConfigured = true;
    this.state.householdSetupStep = 'ready';
    this.state.isDeviceRevoked = false;

    // Apply the generic mutable snapshot first so newly added state fields
    // participate in live sync without requiring a second hand-maintained list.
    // Feature-specific merges below retain their conflict-safe behavior.
    if (cloudData.stateSnapshot && typeof cloudData.stateSnapshot === 'object') {
      const localOnlyKeys = new Set([
        'isAuthenticated',
        'isAuthReady',
        'householdSetupStep',
        'activeView',
        'previousView',
        'selectedPetDetailId',
        'selectedAdventureGameId',
        'petSelectionModal',
        'rewardModal',
        'mysterySurprise',
        'activeHygieneReminder',
        'activeUnboxingCrateId',
        'activeDrawer',
        'devices',
        // The story being read belongs to this device; older builds still push theirs.
        'activeBedtimeStory',
        // A live AR Toothbrush Battle is single-device and second-to-second (HP,
        // countdown, victory modal); a wholesale overwrite here would reset or
        // clobber an in-progress battle from a stale/foreign snapshot. The
        // boss that battle is fighting is just as single-device/session-scoped
        // -- without this, a cloud snapshot landing mid-fight could silently
        // swap the active boss for whatever was last explicitly selected on
        // another device.
        'bossColosseum',
        'selectedBossId',
        // These three have dedicated, conflict-safe merges further down in this
        // function (heroes: preferLocalRewards guard; selectedHero: re-derived
        // from the merged heroes array, keyed off this device's own currently
        // active kid; pendingApprovals: preserves not-yet-cloud-confirmed local
        // requests). A blind overwrite here would replace them with the raw
        // cloud copy BEFORE those merges run, so "local" would already equal
        // "cloud" by the time the guards check it -- silently defeating the
        // guard and reverting an in-progress profile switch or a just-issued
        // approval back to a stale snapshot.
        'heroes',
        'selectedHero',
        'pendingApprovals',
        'resolvedApprovals',
        // AI Spark Quests are generated locally and merged safely in Section 6 below;
        // blind snapshot overwrites would wipe active quests with empty arrays.
        'aiQuests',
        'heroAiQuestsMap',
        // parentSettings and liveRex have dedicated merges near the end of this
        // function (parentSettings: per-key fieldStamps; liveRex: only the
        // household-wide auto-listen flag). A blind overwrite here made every
        // stale device's copy win -- e.g. a kid tablet putting the old PIN back.
        'parentSettings',
        'liveRex',
        // Deleted custom item tombstones are unioned cleanly in Section 2b below.
        'deletedCustomItemIds',
        // Meal planner entries merge per entry (newest wins) right after this loop.
        'mealPlan',
        // Per-kid mirrored & hygiene/currency fields merged in Section 3 below;
        // allowing stateSnapshot to set them would bypass Section 3 and mutate selectedHero via non-enumerable setters.
        ...HERO_MIRROR_NON_ENUMERABLE_KEYS,
        'lastBrushedMorning',
        'lastBrushedEvening',
        'dentalBadges',
        'dentalBattleHistory',
        'equippedGear',
        'sparks',
        'evolutionSparks',
        'petSparkMap',
        // digitalGear, profileThemes, realLifeRewards, and heroHQ have dedicated
        // merges below (digitalGear & profileThemes merge defaults + overrides/custom
        // items; realLifeRewards reattaches default icons; heroHQ unions furniture).
        'digitalGear',
        'profileThemes',
        'realLifeRewards',
        'heroHQ',
        // Custom pets are unioned by id further down (section 4), so another
        // device's older list can't drop a pet that was just made here.
        'customPets'
      ]);
      Object.entries(cloudData.stateSnapshot).forEach(([key, value]) => {
        if (!localOnlyKeys.has(key) && value !== undefined && !(value && typeof value === 'object' && (value._methodName || value.__op))) {
          this.state[key] = value;
        }
      });
      if (cloudData.stateSnapshot.mealPlan && typeof cloudData.stateSnapshot.mealPlan === 'object') {
        this.state.mealPlan = mergeMealPlans(this.state.mealPlan, cloudData.stateSnapshot.mealPlan);
      }
    }

    // 1. Household Details & Parent Administrators
    if (cloudData.householdName || cloudData.household?.name) {
      this.state.household.name = cloudData.householdName || cloudData.household?.name;
    }
    const incomingCode = (cloudData.syncCode || cloudData.householdCode || cloudData.household?.syncCode);
    if (incomingCode) {
      this.state.household.syncCode = incomingCode.trim().toUpperCase();
    }
    const incomingParents = cloudData.parents || cloudData.household?.parents;
    if (incomingParents && Array.isArray(incomingParents)) {
      this.state.household.parents = incomingParents;
    }
    const incomingParentUids = cloudData.parentUids || cloudData.household?.parentUids;
    if (incomingParentUids && Array.isArray(incomingParentUids)) {
      this.state.household.parentUids = incomingParentUids;
    }
    const incomingParentEmails = cloudData.parentEmails || cloudData.household?.parentEmails;
    if (incomingParentEmails && Array.isArray(incomingParentEmails)) {
      this.state.household.parentEmails = incomingParentEmails;
    }
    this.state.household.lastSync = 'Synced Just Now';

    // 2. Deleted Heroes Tracking (Prevents resurrecting deleted kids across devices)
    if (cloudData.deletedHeroIds && Array.isArray(cloudData.deletedHeroIds)) {
      this.state.deletedHeroIds = Array.from(new Set([
        ...(this.state.deletedHeroIds || []),
        ...cloudData.deletedHeroIds
      ]));
    }
    const deletedHeroIdsSet = new Set(this.state.deletedHeroIds || []);

    // 2b. Deleted Custom Items Tracking (Prevents resurrecting deleted custom weapons/items across devices)
    const incomingDeletedCustomItems = [
      ...(Array.isArray(cloudData.deletedCustomItemIds) ? cloudData.deletedCustomItemIds : []),
      ...(Array.isArray(cloudData.stateSnapshot?.deletedCustomItemIds) ? cloudData.stateSnapshot.deletedCustomItemIds : [])
    ].filter(Boolean);
    if (incomingDeletedCustomItems.length > 0 || Array.isArray(this.state.deletedCustomItemIds)) {
      this.state.deletedCustomItemIds = Array.from(new Set([
        ...(this.state.deletedCustomItemIds || []).filter(Boolean),
        ...incomingDeletedCustomItems
      ]));
    }
    const deletedCustomItemIdsSet = new Set(this.state.deletedCustomItemIds || []);

    // 3. Heroes & Kid Profiles (Smart Merge from heroesMap AND heroes array)
    let repairPushNeeded = false;
    let incomingHeroes = [];
    if (cloudData.heroesMap && typeof cloudData.heroesMap === 'object') {
      incomingHeroes = Object.values(cloudData.heroesMap).filter(Boolean);
    }
    if (Array.isArray(cloudData.heroes)) {
      cloudData.heroes.forEach((h) => {
        if (h && h.id && !incomingHeroes.some((existing) => existing && existing.id === h.id)) {
          incomingHeroes.push(h);
        }
      });
    }

    if (incomingHeroes.length > 0) {
      // Filter out any hero that was deleted
      incomingHeroes = incomingHeroes.filter((h) => h && h.id && !deletedHeroIdsSet.has(h.id));

      // Give any not-yet-saved local change its stamp first, so it isn't
      // mistaken for an older value by the merge below.
      this.syncSelectedHeroWithHeroes();
      this.stampHeroFieldChanges();

      // Legacy fallback, used only for a field neither side has stamped yet
      // (data from before fieldStamps existed): if this device has a local
      // push queued or in flight, the inbound snapshot may predate it.
      const trustLocalRewards = Boolean(this.syncService?.hasPendingLocalChanges?.());

      // Merge with local heroes so no kids or progress are dropped
      const mergedHeroes = incomingHeroes.map((cloudH) => {
        const localH = (this.state.heroes || []).find((h) => h.id === cloudH.id);
        const preferLocalRewards = trustLocalRewards && Boolean(localH);
        const localStamps = localH?.fieldStamps || {};
        const cloudStamps = cloudH.fieldStamps || {};
        const fieldStamps = {};
        // The most recent real change to a field wins, whichever device made
        // it -- so a device re-saving an old copy (e.g. a kid's tablet that
        // hadn't received a parent's approval yet) can't erase it. If our
        // copy is the newer one, the cloud copy is stale: flag a repair push.
        const resolve = (field, cloudValue, legacyValue) => {
          const ls = Number(localStamps[field]) || 0;
          const cs = Number(cloudStamps[field]) || 0;
          if (!ls && !cs) return legacyValue;
          fieldStamps[field] = Math.max(ls, cs);
          if (localH && ls > cs) {
            if (String(localH[field] ?? '') !== String(cloudValue ?? '')) repairPushNeeded = true;
            return localH[field];
          }
          return cloudValue !== undefined ? cloudValue : localH?.[field];
        };
        const num = (v) => (v !== undefined && v !== null ? Number(v) : undefined);
        const rawUnlocked = Array.from(new Set([
          ...(cloudH.unlockedPetIds || []),
          ...(localH?.unlockedPetIds || [])
        ])).map(String);
        const resolvedActivePet = resolve(
          'activePetId',
          cloudH.activePetId,
          localH?.activePetId || cloudH?.activePetId || rawUnlocked[0] || '1'
        );
        const unlockedPetIds = Array.from(new Set([...rawUnlocked, resolvedActivePet].filter(Boolean))).map(String);
        const resolvedSparks = resolve('sparks', num(cloudH.sparks), preferLocalRewards ? (localH.sparks ?? 0) : (cloudH.sparks !== undefined ? Number(cloudH.sparks) : (localH?.sparks ?? 0)));
        const lsSparks = Number(localStamps.sparks) || 0;
        const csSparks = Number(cloudStamps.sparks) || 0;
        const localSparksWon = Boolean(
          localH && (
            lsSparks > csSparks ||
            (!lsSparks && !csSparks && preferLocalRewards)
          )
        );
        const mergedPetSparkMap = localSparksWon
          ? { ...(cloudH.petSparkMap || {}), ...(localH?.petSparkMap || {}) }
          : { ...(localH?.petSparkMap || {}), ...(cloudH.petSparkMap || {}) };
        if (localSparksWon && resolvedActivePet && localH?.petSparkMap?.[resolvedActivePet] === undefined && resolvedSparks !== undefined) {
          mergedPetSparkMap[resolvedActivePet] = Number(resolvedSparks) || 0;
        } else if (!localSparksWon && resolvedActivePet && cloudH.sparks !== undefined && cloudH.petSparkMap?.[resolvedActivePet] === undefined) {
          mergedPetSparkMap[resolvedActivePet] = Number(resolvedSparks) || 0;
        }
        if (localSparksWon && JSON.stringify(mergedPetSparkMap) !== JSON.stringify(cloudH.petSparkMap || {})) {
          repairPushNeeded = true;
        }
        return {
          ...defaultState.selectedHero,
          ...localH,
          ...cloudH,
          coins: resolve('coins', num(cloudH.coins), preferLocalRewards ? (localH.coins ?? 0) : (cloudH.coins !== undefined ? Number(cloudH.coins) : (localH?.coins ?? 0))),
          points: resolve('points', num(cloudH.points), preferLocalRewards ? (localH.points ?? 0) : (cloudH.points !== undefined ? Number(cloudH.points) : (localH?.points ?? 0))),
          tokens: resolve('tokens', num(cloudH.tokens), preferLocalRewards ? (localH.tokens ?? localH.coins ?? 0) : (cloudH.tokens !== undefined ? Number(cloudH.tokens) : (localH?.tokens ?? (cloudH.coins !== undefined ? Number(cloudH.coins) : 0)))),
          level: resolve('level', num(cloudH.level), Math.max(cloudH.level || 1, localH?.level || 1)),
          xp: resolve('xp', num(cloudH.xp), preferLocalRewards ? (localH.xp ?? 0) : (cloudH.xp !== undefined ? Number(cloudH.xp) : (localH?.xp ?? 0))),
          xpNext: resolve('xpNext', num(cloudH.xpNext), cloudH.xpNext || localH?.xpNext || 100),
          sparks: resolvedSparks,
          evolutionSparks: resolve('evolutionSparks', num(cloudH.evolutionSparks), preferLocalRewards ? (localH.evolutionSparks ?? localH.sparks ?? 0) : (cloudH.evolutionSparks !== undefined ? Number(cloudH.evolutionSparks) : (localH?.evolutionSparks ?? 0))),
          petSparkMap: mergedPetSparkMap,
          storyMemory: mergeStoryMemory(localH?.storyMemory, cloudH.storyMemory),
          // Settings, not history: the cloud copy wins when it has one, otherwise keep this device's.
          storyProfile: normalizeStoryProfile(cloudH.storyProfile ?? localH?.storyProfile),
          pictureBookLibrary: mergePictureBookLibrary(localH?.pictureBookLibrary, cloudH.pictureBookLibrary, {
            gameDifficulty: cloudH.gameDifficulty || localH?.gameDifficulty || 'medium',
            storyProfile: normalizeStoryProfile(cloudH.storyProfile ?? localH?.storyProfile)
          }),
          unlockedPetIds,
          habitatSlots: Math.max(cloudH.habitatSlots || 1, localH?.habitatSlots || 1, unlockedPetIds.length || 1),
          hasChosenStarterPet: cloudH.hasChosenStarterPet ?? (unlockedPetIds.length > 0),
          // Older cloud heroes have no hasCompletedOnboarding. Derive it the way loadState() does,
          // so an established kid never sees the first-visit wizard on a new device; once done, it stays done.
          hasCompletedOnboarding: Boolean(
            cloudH.hasCompletedOnboarding === true ||
            localH?.hasCompletedOnboarding === true ||
            (cloudH.hasCompletedOnboarding === undefined && (
              cloudH.hasChosenStarterPet === true ||
              unlockedPetIds.length > 0 ||
              Boolean((cloudH.name || '').trim() && (cloudH.name || '').trim() !== 'Little Hero')
            ))
          ),
          activePetId: resolvedActivePet,
          fieldStamps,
          streak: Math.max(cloudH.streak || 1, localH?.streak || 1),
          stars: Math.max(cloudH.stars || 0, localH?.stars || 0),
          role: cloudH.role || localH?.role || cloudH.title || 'Brave Adventurer',
          title: cloudH.title || localH?.title || cloudH.role || 'Brave Adventurer',
          avatar: cloudH.avatar || localH?.avatar || defaultState.selectedHero.avatar,
          gameDifficulty: cloudH.gameDifficulty || localH?.gameDifficulty || 'medium',
          equippedProfileTheme: cloudH.equippedProfileTheme || localH?.equippedProfileTheme || 'theme_dragon_emerald',
          unlockedThemes: Array.from(new Set([...(cloudH.unlockedThemes || []), ...(localH?.unlockedThemes || ['theme_dragon_emerald'])])),
          equippedGear: { ...(localH?.equippedGear || {}), ...(cloudH.equippedGear || {}) },
          equippedPetGearMap: cloudH.equippedPetGearMap || localH?.equippedPetGearMap || {},
          customGearDyesMap: cloudH.customGearDyesMap || localH?.customGearDyesMap || {},
          savedHeroCards: cloudH.savedHeroCards || localH?.savedHeroCards || [],
          screenTimeMinutes: resolve('screenTimeMinutes', num(cloudH.screenTimeMinutes), preferLocalRewards ? (localH.screenTimeMinutes ?? 45) : (cloudH.screenTimeMinutes !== undefined ? Number(cloudH.screenTimeMinutes) : (localH?.screenTimeMinutes ?? 45))),
          screenTimeUsedToday: Math.max(0, Number(resolve('screenTimeUsedToday', num(cloudH.screenTimeUsedToday), cloudH.screenTimeUsedToday !== undefined ? Number(cloudH.screenTimeUsedToday) : (localH?.screenTimeUsedToday ?? 0))) || 0),
          screenTimeUsageDate: resolve('screenTimeUsageDate', cloudH.screenTimeUsageDate, cloudH.screenTimeUsageDate ?? localH?.screenTimeUsageDate ?? ''),
          dailyMaxScreenTime: Number(resolve('dailyMaxScreenTime', num(cloudH.dailyMaxScreenTime), cloudH.dailyMaxScreenTime !== undefined ? Number(cloudH.dailyMaxScreenTime) : (localH?.dailyMaxScreenTime ?? 60))),
          bedtimeCurfew: resolve('bedtimeCurfew', cloudH.bedtimeCurfew, cloudH.bedtimeCurfew ?? localH?.bedtimeCurfew ?? '20:00'),
          screenTimeRate: Number(resolve('screenTimeRate', num(cloudH.screenTimeRate), cloudH.screenTimeRate !== undefined ? Number(cloudH.screenTimeRate) : (localH?.screenTimeRate ?? 2))),
          isScreenTimePaused: Boolean(resolve('isScreenTimePaused', cloudH.isScreenTimePaused, cloudH.isScreenTimePaused !== undefined ? Boolean(cloudH.isScreenTimePaused) : (localH?.isScreenTimePaused ?? false))),
          companionTurnsToday: Number(resolve('companionTurnsToday', num(cloudH.companionTurnsToday), cloudH.companionTurnsToday ?? localH?.companionTurnsToday ?? 0)) || 0,
          companionTurnsDate: resolve('companionTurnsDate', cloudH.companionTurnsDate, cloudH.companionTurnsDate ?? localH?.companionTurnsDate ?? ''),
          screenTimeLockMessage: resolve('screenTimeLockMessage', cloudH.screenTimeLockMessage, cloudH.screenTimeLockMessage || localH?.screenTimeLockMessage || DEFAULT_SCREEN_TIME_LOCK_MESSAGE),
          arcadeHighScores: cloudH.arcadeHighScores || localH?.arcadeHighScores || {},
          arcadeCoinsEarnedToday: cloudH.arcadeCoinsEarnedToday !== undefined ? Number(cloudH.arcadeCoinsEarnedToday) : (localH?.arcadeCoinsEarnedToday ?? 0),
          arcadeCoinsLastDate: cloudH.arcadeCoinsLastDate || localH?.arcadeCoinsLastDate || '',
          inventory: Array.from(new Set([...(localH?.inventory || []), ...(cloudH.inventory || [])])).filter(id => !deletedCustomItemIdsSet.has(id)),
          dentalBadges: Array.from(new Set(['enamel_guardian', ...(localH?.dentalBadges || []), ...(cloudH.dentalBadges || [])])),
          unlockedTrophyIds: Array.from(new Set(['rookie_hero_crest', ...(localH?.unlockedTrophyIds || []), ...(cloudH.unlockedTrophyIds || [])])),
          colosseumBossesDefeated: Array.from(new Set([...(localH?.colosseumBossesDefeated || []), ...(cloudH.colosseumBossesDefeated || [])])),
          featuredTrophyIds: Array.isArray(cloudH.featuredTrophyIds)
            ? [...cloudH.featuredTrophyIds]
            : (Array.isArray(localH?.featuredTrophyIds) ? [...localH.featuredTrophyIds] : ['rookie_hero_crest']),
          dentalBattleHistory: (() => {
            const byId = new Map();
            [...(localH?.dentalBattleHistory || []), ...(cloudH.dentalBattleHistory || [])].forEach((entry, idx) => {
              if (!entry || typeof entry !== 'object') return;
              const k = entry.id || `${entry.bossId || 'boss'}_${entry.timestamp || entry.dateIso || idx}`;
              if (!byId.has(k)) byId.set(k, entry);
            });
            return Array.from(byId.values())
              .sort((a, b) => (Number(b.timestamp) || new Date(b.dateIso || 0).getTime() || 0) - (Number(a.timestamp) || new Date(a.dateIso || 0).getTime() || 0))
              .slice(0, 100);
          })(),
          cleanseAlbum: (() => {
            const localAlbum = (localH?.cleanseAlbum && typeof localH.cleanseAlbum === 'object') ? localH.cleanseAlbum : {};
            const cloudAlbum = (cloudH.cleanseAlbum && typeof cloudH.cleanseAlbum === 'object') ? cloudH.cleanseAlbum : {};
            const mergedAlbum = {};
            const bossKeys = new Set([...Object.keys(localAlbum), ...Object.keys(cloudAlbum)]);
            bossKeys.forEach((bId) => {
              const l = localAlbum[bId] || {};
              const c = cloudAlbum[bId] || {};
              const lMs = (typeof l.bestSpeedScrubMs === 'number' && l.bestSpeedScrubMs > 0) ? l.bestSpeedScrubMs : null;
              const cMs = (typeof c.bestSpeedScrubMs === 'number' && c.bestSpeedScrubMs > 0) ? c.bestSpeedScrubMs : null;
              const bestSpeedScrubMs = (lMs !== null && cMs !== null) ? Math.min(lMs, cMs) : (lMs ?? cMs);
              const lAt = l.lastCleansedAt || '';
              const cAt = c.lastCleansedAt || '';
              mergedAlbum[bId] = {
                cleansedCount: Math.max(Number(l.cleansedCount) || 0, Number(c.cleansedCount) || 0),
                bestSpeedScrubMs,
                bestSpeedScrubMultiplier: Math.max(Number(l.bestSpeedScrubMultiplier) || 1, Number(c.bestSpeedScrubMultiplier) || 1),
                bestCadence: Math.max(Number(l.bestCadence) || 0, Number(c.bestCadence) || 0),
                flawlessCount: Math.max(Number(l.flawlessCount) || 0, Number(c.flawlessCount) || 0),
                lastCleansedAt: cAt > lAt ? cAt : (lAt || cAt || null)
              };
            });
            return mergedAlbum;
          })(),
          brushStreakData: (() => {
            const l = (localH?.brushStreakData && typeof localH.brushStreakData === 'object') ? localH.brushStreakData : {};
            const c = (cloudH.brushStreakData && typeof cloudH.brushStreakData === 'object') ? cloudH.brushStreakData : {};
            const lDate = l.lastDate || '';
            const cDate = c.lastDate || '';
            const lCount = Math.max(Number(l.count) || 0, Number(localH?.brushStreak) || 0);
            const cCount = Math.max(Number(c.count) || 0, Number(cloudH.brushStreak) || 0);
            let count = Math.max(lCount, cCount);
            if (lDate && cDate && lDate !== cDate) {
              const lMs = Date.parse(`${lDate}T00:00:00Z`);
              const cMs = Date.parse(`${cDate}T00:00:00Z`);
              const dayDiff = (Number.isFinite(lMs) && Number.isFinite(cMs))
                ? Math.round(Math.abs(lMs - cMs) / 86400000)
                : 999;
              if (dayDiff <= 1) {
                const olderCount = lDate < cDate ? lCount : cCount;
                const newerCount = lDate > cDate ? lCount : cCount;
                count = (newerCount <= 1 && olderCount >= 1)
                  ? (olderCount + 1)
                  : Math.max(lCount, cCount);
              } else {
                count = lDate > cDate ? lCount : cCount;
              }
            }
            const pickNewer = (a, b) => ((a || '') >= (b || '') ? (a || b || null) : (b || null));
            return {
              count,
              lastDate: pickNewer(l.lastDate, c.lastDate),
              morningDate: pickNewer(l.morningDate, c.morningDate),
              eveningDate: pickNewer(l.eveningDate, c.eveningDate)
            };
          })(),
          weeklyChallenges: (() => {
            const lMap = (localH?.weeklyChallenges && typeof localH.weeklyChallenges === 'object') ? localH.weeklyChallenges : {};
            const cMap = (cloudH.weeklyChallenges && typeof cloudH.weeklyChallenges === 'object') ? cloudH.weeklyChallenges : {};
            const merged = {};
            const keys = new Set([...Object.keys(lMap), ...Object.keys(cMap)]);
            keys.forEach((wk) => {
              const l = lMap[wk] || {};
              const c = cMap[wk] || {};
              merged[wk] = {
                challengeId: c.challengeId || l.challengeId || null,
                progress: Math.max(Number(l.progress) || 0, Number(c.progress) || 0),
                target: Math.max(Number(l.target) || 0, Number(c.target) || 0) || 3,
                completed: Boolean(l.completed || c.completed),
                completedAt: l.completedAt || c.completedAt || null,
                claimedAt: l.claimedAt || c.claimedAt || null
              };
            });
            return merged;
          })(),
          bossRotationQueue: (() => {
            const validBossIds = new Set(HYGIENE_BOSSES.map((b) => b.id));
            const rawQ = (Array.isArray(localH?.bossRotationQueue) && localH.bossRotationQueue.length > 0)
              ? localH.bossRotationQueue
              : (Array.isArray(cloudH.bossRotationQueue) ? cloudH.bossRotationQueue : []);
            return rawQ.filter((id) => validBossIds.has(id));
          })(),
          lastBossId: localH?.lastBossId || cloudH.lastBossId || null,
          lastBrushedMorning: localH?.lastBrushedMorning || cloudH.lastBrushedMorning || null,
          lastBrushedEvening: localH?.lastBrushedEvening || cloudH.lastBrushedEvening || null,
          brushStreak: (() => {
            const l = (localH?.brushStreakData && typeof localH.brushStreakData === 'object') ? localH.brushStreakData : {};
            const c = (cloudH.brushStreakData && typeof cloudH.brushStreakData === 'object') ? cloudH.brushStreakData : {};
            const lDate = l.lastDate || '';
            const cDate = c.lastDate || '';
            const lCount = Math.max(Number(l.count) || 0, Number(localH?.brushStreak) || 0);
            const cCount = Math.max(Number(c.count) || 0, Number(cloudH.brushStreak) || 0);
            if (lDate && cDate && lDate !== cDate) {
              const lMs = Date.parse(`${lDate}T00:00:00Z`);
              const cMs = Date.parse(`${cDate}T00:00:00Z`);
              const dayDiff = (Number.isFinite(lMs) && Number.isFinite(cMs))
                ? Math.round(Math.abs(lMs - cMs) / 86400000)
                : 999;
              if (dayDiff <= 1) {
                const olderCount = lDate < cDate ? lCount : cCount;
                const newerCount = lDate > cDate ? lCount : cCount;
                return (newerCount <= 1 && olderCount >= 1) ? (olderCount + 1) : Math.max(lCount, cCount);
              }
              return lDate > cDate ? lCount : cCount;
            }
            return Math.max(lCount, cCount);
          })(),
          dentalHabits: {
            morningBrushDate: localH?.dentalHabits?.morningBrushDate || cloudH.dentalHabits?.morningBrushDate || null,
            bedtimeBrushDate: localH?.dentalHabits?.bedtimeBrushDate || cloudH.dentalHabits?.bedtimeBrushDate || null
          },
          hazardRotationQueue: (Array.isArray(localH?.hazardRotationQueue) && localH.hazardRotationQueue.length > 0)
            ? [...localH.hazardRotationQueue]
            : (Array.isArray(cloudH.hazardRotationQueue) ? [...cloudH.hazardRotationQueue] : []),
          lastHazardId: localH?.lastHazardId || cloudH.lastHazardId || null,
          flawlessZonesBest: Math.max(Number(localH?.flawlessZonesBest) || 0, Number(cloudH.flawlessZonesBest) || 0),
          aiQuests: (localH?.aiQuests && localH.aiQuests.length > 0)
            ? localH.aiQuests
            : (this.state.heroAiQuestsMap?.[cloudH.id]?.length > 0)
              ? this.state.heroAiQuestsMap[cloudH.id]
              : (this.state.selectedHero?.id === cloudH.id && this.state.selectedHero?.aiQuests?.length > 0)
                ? this.state.selectedHero.aiQuests
                : (cloudH?.aiQuests || [])
        };
      });

      // Also preserve any local heroes that aren't yet in incomingHeroes AND not deleted
      (this.state.heroes || []).forEach((localH) => {
        if (localH && localH.id && !deletedHeroIdsSet.has(localH.id) && !mergedHeroes.some((h) => h.id === localH.id)) {
          if (Array.isArray(localH.inventory)) {
            localH.inventory = localH.inventory.filter(id => !deletedCustomItemIdsSet.has(id));
          }
          mergedHeroes.push(localH);
        }
      });

      if (mergedHeroes.length === 0) {
        // Guarantee at least 1 hero
        const freshHero = {
          id: 'hero_' + Date.now(),
          name: 'Little Hero',
          role: 'Brave Adventurer',
          avatar: KID_AVATARS[0]?.url || defaultState.selectedHero.avatar,
          level: 1,
          points: 0,
          coins: 0,
          tokens: 0,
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
          inventory: []
        };
        mergedHeroes.push(freshHero);
      }

      this.state.heroes = mergedHeroes;

      // Update active selectedHero with matching merged data (preserve active kid on this device)
      const currentId = this.state.selectedHero?.id;
      let matchedHero = this.state.heroes.find((h) => h.id === currentId);
      if (!matchedHero) {
        matchedHero = this.state.heroes[0];
      }
      if (matchedHero) {
        const existingHeroQuests = this.state.selectedHero?.aiQuests || [];
        this.state.selectedHero = {
          ...defaultState.selectedHero,
          ...matchedHero
        };
        if ((!this.state.selectedHero.aiQuests || this.state.selectedHero.aiQuests.length === 0) && existingHeroQuests.length > 0) {
          this.state.selectedHero.aiQuests = existingHeroQuests;
        }
      }

      // Values just adopted from the cloud are not local changes.
      this.resetHeroFieldBaseline();
    }

    // 4. Pet Stats, Level/XP Progression & Gear Maps
    // petStatsMap/petLevelMap/petXpMap/petSanctuary started as single shared
    // (household-level) fields and only later grew a per-hero copy on each
    // hero object (kept in sync by section 3's merge above, and by
    // switchHero/syncSelectedHeroWithHeroes locally). The legacy flat cloud
    // copy below is no longer authoritative once a hero has their own copy
    // -- it must never clobber it, or every snapshot from ANY device would
    // reassign whichever kid's progress it happened to carry onto whichever
    // kid is currently selected here. It's only ever used to migrate data
    // saved before per-hero tracking existed.
    if (cloudData.petStatsMap) {
      this.state.petStatsMap = { ...this.state.petStatsMap, ...cloudData.petStatsMap };
      if (this.state.selectedHero && !this.state.selectedHero.petStatsMap) {
        this.state.selectedHero.petStatsMap = { ...cloudData.petStatsMap };
      }
    }
    if (cloudData.petLevelMap && typeof cloudData.petLevelMap === 'object') {
      this.state.petLevelMap = { ...this.state.petLevelMap, ...cloudData.petLevelMap };
      if (this.state.selectedHero && !this.state.selectedHero.petLevelMap) {
        this.state.selectedHero.petLevelMap = { ...cloudData.petLevelMap };
      }
    }
    if (cloudData.petXpMap && typeof cloudData.petXpMap === 'object') {
      this.state.petXpMap = { ...this.state.petXpMap, ...cloudData.petXpMap };
      if (this.state.selectedHero && !this.state.selectedHero.petXpMap) {
        this.state.selectedHero.petXpMap = { ...cloudData.petXpMap };
      }
    }
    if (cloudData.equippedGearMap) {
      this.state.equippedGearMap = { ...this.state.equippedGearMap, ...cloudData.equippedGearMap };
    }
    if (cloudData.equippedPetGear !== undefined) {
      this.state.equippedPetGear = cloudData.equippedPetGear;
      if (this.state.selectedHero) {
        this.state.selectedHero.equippedPetGear = cloudData.equippedPetGear;
      }
    }
    if (cloudData.equippedPetGearSlots && typeof cloudData.equippedPetGearSlots === 'object') {
      this.state.equippedPetGearSlots = { ...(this.state.equippedPetGearSlots || {}), ...cloudData.equippedPetGearSlots };
    }
    if (cloudData.equippedPetGearMap && typeof cloudData.equippedPetGearMap === 'object') {
      this.state.equippedPetGearMap = { ...(this.state.equippedPetGearMap || {}), ...cloudData.equippedPetGearMap };
      if (this.state.selectedHero) {
        this.state.selectedHero.equippedPetGearMap = { ...(this.state.selectedHero.equippedPetGearMap || {}), ...cloudData.equippedPetGearMap };
      }
    }
    if (cloudData.customGearDyesMap && typeof cloudData.customGearDyesMap === 'object') {
      this.state.customGearDyesMap = { ...(this.state.customGearDyesMap || {}), ...cloudData.customGearDyesMap };
      if (this.state.selectedHero) {
        this.state.selectedHero.customGearDyesMap = { ...(this.state.selectedHero.customGearDyesMap || {}), ...cloudData.customGearDyesMap };
      }
    }
    if (cloudData.savedHeroCards && Array.isArray(cloudData.savedHeroCards)) {
      this.state.savedHeroCards = cloudData.savedHeroCards;
      if (this.state.selectedHero) {
        this.state.selectedHero.savedHeroCards = cloudData.savedHeroCards;
      }
    }
    if (cloudData.petStreakShield && typeof cloudData.petStreakShield === 'object') {
      this.state.petStreakShield = { ...(this.state.petStreakShield || {}), ...cloudData.petStreakShield };
    }
    // Custom pets merge by id (local + cloud); the built-in catalog is never taken from the payload.
    if (Array.isArray(cloudData.pets) || Array.isArray(cloudData.customPets) || Array.isArray(cloudData.stateSnapshot?.customPets)) {
      this.state.customPets = mergeCustomPets(
        this.state.customPets,
        this.state.pets,
        cloudData.pets,
        cloudData.customPets,
        cloudData.stateSnapshot?.customPets
      );
      this.state.pets = buildPetList(this.state.customPets);
    }

    // 5. Living Pet Sanctuary, Hero HQ, and Hero Forge
    if (cloudData.petSanctuary && typeof cloudData.petSanctuary === 'object') {
      this.state.petSanctuary = {
        ...(this.state.petSanctuary || {}),
        ...cloudData.petSanctuary,
        petBondMap: {
          ...(this.state.petSanctuary?.petBondMap || {}),
          ...(cloudData.petSanctuary.petBondMap || {})
        },
        petNeedsMap: {
          ...(this.state.petSanctuary?.petNeedsMap || {}),
          ...(cloudData.petSanctuary.petNeedsMap || {})
        }
      };
    }
    if (cloudData.heroHQ && typeof cloudData.heroHQ === 'object') {
      const cloudOwners = (cloudData.heroHQ.furnitureOwners && typeof cloudData.heroHQ.furnitureOwners === 'object')
        ? cloudData.heroHQ.furnitureOwners
        : {};
      const localOwners = (this.state.heroHQ?.furnitureOwners && typeof this.state.heroHQ.furnitureOwners === 'object')
        ? this.state.heroHQ.furnitureOwners
        : {};
      this.state.heroHQ = {
        ...(this.state.heroHQ || {}),
        ...cloudData.heroHQ,
        equippedFurniture: {
          ...(this.state.heroHQ?.equippedFurniture || {}),
          ...(cloudData.heroHQ.equippedFurniture || {})
        },
        unlockedFurnitureIds: Array.from(new Set([
          ...(this.state.heroHQ?.unlockedFurnitureIds || []),
          ...(cloudData.heroHQ.unlockedFurnitureIds || [])
        ])),
        furnitureOwners: {
          ...cloudOwners,
          ...localOwners
        },
        featuredTrophyIds: Array.from(new Set([
          ...(this.state.heroHQ?.featuredTrophyIds || []),
          ...(cloudData.heroHQ.featuredTrophyIds || [])
        ]))
      };
    }
    if (cloudData.heroForge && typeof cloudData.heroForge === 'object') {
      this.state.heroForge = {
        ...(this.state.heroForge || {}),
        ...cloudData.heroForge,
        customDyes: {
          ...(this.state.heroForge?.customDyes || {}),
          ...(cloudData.heroForge.customDyes || {})
        },
        craftedHistory: Array.from(new Set([
          ...(this.state.heroForge?.craftedHistory || []),
          ...(cloudData.heroForge.craftedHistory || [])
        ]))
      };
    }
    if (cloudData.activeExpeditions && Array.isArray(cloudData.activeExpeditions)) {
      this.state.activeExpeditions = cloudData.activeExpeditions;
    }
    if (cloudData.expeditionHistory && Array.isArray(cloudData.expeditionHistory)) {
      this.state.expeditionHistory = cloudData.expeditionHistory;
    }
    if (cloudData.unlockedArtifacts && Array.isArray(cloudData.unlockedArtifacts)) {
      this.state.unlockedArtifacts = Array.from(new Set([...(this.state.unlockedArtifacts || []), ...cloudData.unlockedArtifacts]));
    }
    if (cloudData.gameMasteryMap && typeof cloudData.gameMasteryMap === 'object') {
      this.state.gameMasteryMap = { ...(this.state.gameMasteryMap || {}), ...cloudData.gameMasteryMap };
    }

    // 6. Autonomous Micro-Quests (AI Spark) & Badges/Trophies
    if (cloudData.aiQuests && Array.isArray(cloudData.aiQuests)) {
      if (cloudData.aiQuests.length > 0) {
        const localQuests = this.state.aiQuests || [];
        const cloudQuestIds = new Set(cloudData.aiQuests.map((q) => q.id));
        this.state.aiQuests = [
          ...cloudData.aiQuests,
          ...localQuests.filter((q) => !cloudQuestIds.has(q.id))
        ];

        const currentHeroId = this.state.selectedHero?.id;
        if (currentHeroId) {
          if (!this.state.heroAiQuestsMap) this.state.heroAiQuestsMap = {};
          const localHeroQuests = this.state.heroAiQuestsMap[currentHeroId] || [];
          const existingIds = new Set(localHeroQuests.map((q) => q.id));
          const toAdd = cloudData.aiQuests.filter((q) => !existingIds.has(q.id));
          if (toAdd.length > 0) {
            this.state.heroAiQuestsMap[currentHeroId] = [...localHeroQuests, ...toAdd];
          }
        }
      }
      // If cloudData.aiQuests is empty, preserve existing local active quests
    }
    if (cloudData.heroAiQuestsMap && typeof cloudData.heroAiQuestsMap === 'object') {
      if (!this.state.heroAiQuestsMap) this.state.heroAiQuestsMap = {};
      Object.entries(cloudData.heroAiQuestsMap).forEach(([hId, quests]) => {
        if (Array.isArray(quests) && quests.length > 0) {
          const localHeroQuests = this.state.heroAiQuestsMap[hId] || [];
          const cloudIds = new Set(quests.map((q) => q.id));
          this.state.heroAiQuestsMap[hId] = [
            ...quests,
            ...localHeroQuests.filter((q) => !cloudIds.has(q.id))
          ];
        }
      });
    }
    if (this.state.selectedHero) {
      const activeQuests = this.getAiQuests(this.state.selectedHero.id);
      if (activeQuests.length > 0) {
        this.state.selectedHero.aiQuests = activeQuests;
      }
    }
    if (cloudData.recentlyUnlocked && Array.isArray(cloudData.recentlyUnlocked)) {
      this.state.recentlyUnlocked = cloudData.recentlyUnlocked;
    }

    // 7. Chores, Habits, Rewards, Inventory, Rex Guardrails & Progress
    if (cloudData.taskForest && Array.isArray(cloudData.taskForest)) {
      this.state.taskForest = cloudData.taskForest;
    }
    if (cloudData.habitIslands && Array.isArray(cloudData.habitIslands)) {
      this.state.habitIslands = cloudData.habitIslands;
    }
    if (cloudData.realLifeRewards && Array.isArray(cloudData.realLifeRewards)) {
      this.state.realLifeRewards = cloudData.realLifeRewards;
    }
    if (cloudData.digitalGear && Array.isArray(cloudData.digitalGear)) {
      const cloudById = new Map();
      const extraCloudItems = [];
      cloudData.digitalGear.forEach((d) => {
        if (!d || !d.id || deletedCustomItemIdsSet.has(d.id)) return;
        cloudById.set(d.id, d);
      });
      const defaultIds = new Set();
      const mergedGear = [];
      DIGITAL_REWARDS_CATALOG.forEach((catItem) => {
        if (!catItem || !catItem.id || deletedCustomItemIdsSet.has(catItem.id)) return;
        defaultIds.add(catItem.id);
        const override = cloudById.get(catItem.id);
        mergedGear.push(override ? { ...catItem, ...override } : { ...catItem });
      });
      cloudData.digitalGear.forEach((d) => {
        if (!d || !d.id || deletedCustomItemIdsSet.has(d.id) || defaultIds.has(d.id)) return;
        extraCloudItems.push(d);
      });
      this.state.digitalGear = [...mergedGear, ...extraCloudItems];
    } else if (Array.isArray(this.state.digitalGear)) {
      this.state.digitalGear = this.state.digitalGear.filter(d => d && !deletedCustomItemIdsSet.has(d.id));
      DIGITAL_REWARDS_CATALOG.forEach((catItem) => {
        if (catItem && catItem.id && !deletedCustomItemIdsSet.has(catItem.id) && !this.state.digitalGear.some(d => d.id === catItem.id)) {
          this.state.digitalGear.push({ ...catItem });
        }
      });
    }

    // Prune tombstoned custom items from in-memory DIGITAL_REWARDS_CATALOG
    for (let i = DIGITAL_REWARDS_CATALOG.length - 1; i >= 0; i--) {
      if (deletedCustomItemIdsSet.has(DIGITAL_REWARDS_CATALOG[i]?.id)) {
        DIGITAL_REWARDS_CATALOG.splice(i, 1);
      }
    }
    if (cloudData.parentCustomWeapons && Array.isArray(cloudData.parentCustomWeapons)) {
      this.state.parentCustomWeapons = cloudData.parentCustomWeapons.filter(w => w && !deletedCustomItemIdsSet.has(w.id));
      this.state.parentCustomWeapons.forEach(w => {
        if (w && w.id && !DIGITAL_REWARDS_CATALOG.some(cat => cat.id === w.id)) {
          DIGITAL_REWARDS_CATALOG.unshift(w);
        }
      });
    } else if (Array.isArray(this.state.parentCustomWeapons)) {
      this.state.parentCustomWeapons = this.state.parentCustomWeapons.filter(w => w && !deletedCustomItemIdsSet.has(w.id));
    } else {
      this.state.parentCustomWeapons = [];
    }
    if (cloudData.parentCustomGear && Array.isArray(cloudData.parentCustomGear)) {
      this.state.parentCustomGear = cloudData.parentCustomGear.filter(g => g && !deletedCustomItemIdsSet.has(g.id));
      this.state.parentCustomGear.forEach(g => {
        if (g && g.id && !DIGITAL_REWARDS_CATALOG.some(cat => cat.id === g.id)) {
          DIGITAL_REWARDS_CATALOG.unshift(g);
        }
        if (g && g.id && g.socket && PET_GEAR_CATALOG[g.socket] && !PET_GEAR_CATALOG[g.socket].some(cat => cat.id === g.id)) {
          PET_GEAR_CATALOG[g.socket].unshift(g);
        }
      });
    } else if (Array.isArray(this.state.parentCustomGear)) {
      this.state.parentCustomGear = this.state.parentCustomGear.filter(g => g && !deletedCustomItemIdsSet.has(g.id));
    } else {
      this.state.parentCustomGear = [];
    }
    if (cloudData.parentCustomFood && Array.isArray(cloudData.parentCustomFood)) {
      this.state.parentCustomFood = cloudData.parentCustomFood.filter(f => f && !deletedCustomItemIdsSet.has(f.id));
      this.state.parentCustomFood.forEach(f => {
        if (f && f.id && !DIGITAL_REWARDS_CATALOG.some(cat => cat.id === f.id)) {
          DIGITAL_REWARDS_CATALOG.unshift(f);
        }
      });
    } else if (Array.isArray(this.state.parentCustomFood)) {
      this.state.parentCustomFood = this.state.parentCustomFood.filter(f => f && !deletedCustomItemIdsSet.has(f.id));
    } else {
      this.state.parentCustomFood = [];
    }
    if (cloudData.parentCustomFurniture && Array.isArray(cloudData.parentCustomFurniture)) {
      this.state.parentCustomFurniture = cloudData.parentCustomFurniture.filter(f => f && !deletedCustomItemIdsSet.has(f.id));
      this.state.parentCustomFurniture.forEach(f => {
        if (f && f.id && !FURNITURE_ITEMS.some(cat => cat.id === f.id)) {
          FURNITURE_ITEMS.unshift(f);
        }
        if (f && f.id && this.state.heroHQ && Array.isArray(this.state.heroHQ.unlockedFurnitureIds) && !this.state.heroHQ.unlockedFurnitureIds.includes(f.id)) {
          this.state.heroHQ.unlockedFurnitureIds.push(f.id);
        }
      });
    } else if (Array.isArray(this.state.parentCustomFurniture)) {
      this.state.parentCustomFurniture = this.state.parentCustomFurniture.filter(f => f && !deletedCustomItemIdsSet.has(f.id));
    } else {
      this.state.parentCustomFurniture = [];
    }
    if (cloudData.parentCustomToys && Array.isArray(cloudData.parentCustomToys)) {
      this.state.parentCustomToys = cloudData.parentCustomToys.filter(t => t && !deletedCustomItemIdsSet.has(t.id));
    } else if (Array.isArray(this.state.parentCustomToys)) {
      this.state.parentCustomToys = this.state.parentCustomToys.filter(t => t && !deletedCustomItemIdsSet.has(t.id));
    } else {
      this.state.parentCustomToys = [];
    }
    if (cloudData.parentCustomBosses && Array.isArray(cloudData.parentCustomBosses)) {
      this.state.parentCustomBosses = cloudData.parentCustomBosses.filter(b => b && !deletedCustomItemIdsSet.has(b.id));
      this.state.parentCustomBosses.forEach(b => {
        if (b && b.id && !HYGIENE_BOSSES.some(cat => cat.id === b.id)) {
          HYGIENE_BOSSES.unshift(b);
        }
      });
    } else if (Array.isArray(this.state.parentCustomBosses)) {
      this.state.parentCustomBosses = this.state.parentCustomBosses.filter(b => b && !deletedCustomItemIdsSet.has(b.id));
    } else {
      this.state.parentCustomBosses = [];
    }
    if (deletedCustomItemIdsSet.size > 0) {
      Object.keys(PET_GEAR_CATALOG || {}).forEach((socketKey) => {
        if (Array.isArray(PET_GEAR_CATALOG[socketKey])) {
          PET_GEAR_CATALOG[socketKey] = PET_GEAR_CATALOG[socketKey].filter(g => g && !deletedCustomItemIdsSet.has(g.id));
        }
      });
      for (let i = HYGIENE_BOSSES.length - 1; i >= 0; i--) {
        if (deletedCustomItemIdsSet.has(HYGIENE_BOSSES[i]?.id)) {
          HYGIENE_BOSSES.splice(i, 1);
        }
      }
      for (let i = FURNITURE_ITEMS.length - 1; i >= 0; i--) {
        if (deletedCustomItemIdsSet.has(FURNITURE_ITEMS[i]?.id)) {
          FURNITURE_ITEMS.splice(i, 1);
        }
      }
      if (this.state.equippedPetGearMap && typeof this.state.equippedPetGearMap === 'object') {
        Object.keys(this.state.equippedPetGearMap).forEach((pId) => {
          const petG = this.state.equippedPetGearMap[pId];
          if (typeof petG === 'string' && deletedCustomItemIdsSet.has(petG)) {
            delete this.state.equippedPetGearMap[pId];
          } else if (petG && typeof petG === 'object') {
            Object.keys(petG).forEach((slot) => {
              if (deletedCustomItemIdsSet.has(petG[slot])) {
                delete petG[slot];
              }
            });
          }
        });
      }
    }
    if (cloudData.inventory && Array.isArray(cloudData.inventory)) {
      this.state.inventory = Array.from(new Set([...(this.state.inventory || []), ...cloudData.inventory])).filter(id => !deletedCustomItemIdsSet.has(id));
    } else if (Array.isArray(this.state.inventory)) {
      this.state.inventory = this.state.inventory.filter(id => !deletedCustomItemIdsSet.has(id));
    }
    const pruneHeroTombstonedItems = (hero) => {
      if (!hero || typeof hero !== 'object') return;
      if (Array.isArray(hero.inventory)) {
        hero.inventory = hero.inventory.filter(id => !deletedCustomItemIdsSet.has(id));
      }
      if (deletedCustomItemIdsSet.has(hero.equippedWeapon)) {
        hero.equippedWeapon = 'laser_toothbrush';
      }
      if (Array.isArray(hero.equippedGear)) {
        hero.equippedGear = hero.equippedGear.filter(id => !deletedCustomItemIdsSet.has(id));
      } else if (hero.equippedGear && typeof hero.equippedGear === 'object') {
        if (deletedCustomItemIdsSet.has(hero.equippedGear.shield)) {
          delete hero.equippedGear.shield;
        }
      }
      if (Array.isArray(hero.consumables)) {
        hero.consumables = hero.consumables.filter(c => c && !deletedCustomItemIdsSet.has(c.id || c));
      } else if (hero.consumables && typeof hero.consumables === 'object') {
        Object.keys(hero.consumables).forEach((cId) => {
          if (deletedCustomItemIdsSet.has(cId)) {
            delete hero.consumables[cId];
          }
        });
      }
      if (hero.equippedPetGearMap && typeof hero.equippedPetGearMap === 'object') {
        Object.keys(hero.equippedPetGearMap).forEach((pId) => {
          const petG = hero.equippedPetGearMap[pId];
          if (typeof petG === 'string' && deletedCustomItemIdsSet.has(petG)) {
            delete hero.equippedPetGearMap[pId];
          } else if (petG && typeof petG === 'object') {
            Object.keys(petG).forEach((slot) => {
              if (deletedCustomItemIdsSet.has(petG[slot])) {
                delete petG[slot];
              }
            });
          }
        });
      }
    };
    pruneHeroTombstonedItems(this.state.selectedHero);
    if (Array.isArray(this.state.heroes)) {
      this.state.heroes.forEach(pruneHeroTombstonedItems);
    }
    // liveRex is per-device session state (open/connected/status/transcripts);
    // only the household-wide auto-listen preference comes from the cloud.
    const cloudLiveRex = (cloudData.liveRex && typeof cloudData.liveRex === 'object')
      ? cloudData.liveRex
      : (cloudData.stateSnapshot?.liveRex && typeof cloudData.stateSnapshot.liveRex === 'object' ? cloudData.stateSnapshot.liveRex : null);
    if (cloudLiveRex && typeof cloudLiveRex.autoListenInQuests === 'boolean') {
      this.state.liveRex = { ...(this.state.liveRex || defaultState.liveRex), autoListenInQuests: cloudLiveRex.autoListenInQuests };
    }

    // parentSettings: per-key merge. The most recent real change to each key
    // wins, whichever device made it (parentSettings.fieldStamps). Unstamped
    // keys on both sides (data from before stamps existed, or a new device
    // still on defaults) take the cloud value, as before.
    const cloudPS = (cloudData.parentSettings && typeof cloudData.parentSettings === 'object')
      ? cloudData.parentSettings
      : (cloudData.stateSnapshot?.parentSettings && typeof cloudData.stateSnapshot.parentSettings === 'object' ? cloudData.stateSnapshot.parentSettings : null);
    if (cloudPS) {
      // Anything this device changed but hasn't saved yet counts as a local change.
      this.stampParentSettingsChanges();
      const localPS = this.state.parentSettings || {};
      const ls = localPS.fieldStamps || {};
      const cs = cloudPS.fieldStamps || {};
      const merged = { ...localPS };
      const stamps = { ...ls };
      Object.keys(cloudPS).forEach((k) => {
        if (PARENT_SETTINGS_UNSTAMPED.has(k)) return;
        const l = Number(ls[k]) || 0;
        const c = Number(cs[k]) || 0;
        if (l > c) {
          if (JSON.stringify(localPS[k] ?? null) !== JSON.stringify(cloudPS[k] ?? null)) repairPushNeeded = true;
          return; // our copy is newer: keep it and repair the cloud
        }
        merged[k] = cloudPS[k];
        if (c) stamps[k] = c;
      });
      // Keys this device changed that the cloud copy doesn't have at all yet.
      Object.keys(ls).forEach((k) => {
        if (!(k in cloudPS) && (Number(ls[k]) || 0) > 0) repairPushNeeded = true;
      });
      merged.fieldStamps = stamps;
      if (typeof merged.pinConfigured !== 'boolean') {
        const mergedPin = String(merged.pin ?? '').trim();
        merged.pinConfigured = mergedPin.length > 0 && mergedPin !== '1234';
      } else if (!('pinConfigured' in cloudPS) && merged.pinConfigured === false) {
        const cloudPin = String(cloudPS.pin ?? '').trim();
        if (cloudPin.length > 0 && cloudPin !== '1234') {
          merged.pinConfigured = true;
        }
      }
      merged.storyControls = normalizeStoryControls(merged.storyControls);
      // The safety log is history: two devices' events are unioned, never overwritten.
      merged.storySafetyLog = mergeSafetyLogs(localPS.storySafetyLog, cloudPS.storySafetyLog);
      if (!Array.isArray(merged.companionPhrases) || merged.companionPhrases.length === 0) {
        merged.companionPhrases = Array.isArray(localPS.companionPhrases) && localPS.companionPhrases.length > 0
          ? localPS.companionPhrases
          : DEFAULT_COMPANION_PHRASES.map(p => ({ ...p }));
      }
      this.state.parentSettings = merged;
      // Values just adopted from the cloud are not local changes.
      this.resetParentSettingsBaseline();
    }
    if (cloudData.profileThemes && Array.isArray(cloudData.profileThemes)) {
      this.state.profileThemes = cloudData.profileThemes;
    }
    if (cloudData.gameProgress && typeof cloudData.gameProgress === 'object') {
      const mergedProgress = { ...(this.state.gameProgress || {}) };
      for (const [hid, remoteHeroProg] of Object.entries(cloudData.gameProgress)) {
        if (!remoteHeroProg || typeof remoteHeroProg !== 'object') continue;
        const localHeroProg = mergedProgress[hid];
        if (!localHeroProg || typeof localHeroProg !== 'object') {
          mergedProgress[hid] = remoteHeroProg;
        } else {
          mergedProgress[hid] = {
            ...localHeroProg,
            ...remoteHeroProg,
            skills: { ...(localHeroProg.skills || {}), ...(remoteHeroProg.skills || {}) },
            games: { ...(localHeroProg.games || {}), ...(remoteHeroProg.games || {}) },
            labs: {
              mathSims: { ...(localHeroProg.labs?.mathSims || {}), ...(remoteHeroProg.labs?.mathSims || {}) },
              letters: { ...(localHeroProg.labs?.letters || {}), ...(remoteHeroProg.labs?.letters || {}) }
            }
          };
        }
      }
      this.state.gameProgress = mergedProgress;
    }

    // 8. Smart Merge Completion & Ledger Logs (Prevents dropped concurrent logs across devices)
    if (cloudData.taskCompletionLogs && Array.isArray(cloudData.taskCompletionLogs)) {
      const logMap = new Map();
      (this.state.taskCompletionLogs || []).forEach((log) => {
        if (log && log.id) logMap.set(log.id, log);
      });
      const cloudLogIds = new Set(cloudData.taskCompletionLogs.filter((l) => l && l.id).map((l) => l.id));
      // A log id this device knows about but the cloud snapshot doesn't means
      // this whole-array field was overwritten by another device's concurrent
      // write (e.g. two kids completing tasks on separate devices moments
      // apart -- Firestore {merge:true} replaces an array field wholesale, it
      // doesn't union its entries). We recover it locally below, but unless we
      // also push it back, the cloud (and every other device reading only the
      // cloud, like the Parent Portal) never learns it exists until some
      // unrelated save happens to carry it along.
      logMap.forEach((log, id) => { if (!cloudLogIds.has(id)) repairPushNeeded = true; });
      cloudData.taskCompletionLogs.forEach((log) => {
        if (log && log.id) {
          const existing = logMap.get(log.id);
          // A resolved (approved/rejected) log is terminal -- an older cloud
          // snapshot that still shows 'pending' for this same log id (e.g.
          // pushed by another device, or an earlier in-flight push of our
          // own, before this device's approval happened) must never regress
          // it back to pending. Without this guard the approval "reappears"
          // exactly like the request in pendingApprovals it's tied to.
          const existingResolved = existing && (existing.status === 'approved' || existing.status === 'rejected');
          const incomingResolved = log.status === 'approved' || log.status === 'rejected';
          if (existingResolved && !incomingResolved) {
            logMap.set(log.id, existing);
            repairPushNeeded = true;
          } else {
            logMap.set(log.id, { ...(existing || {}), ...log });
          }
        }
      });
      this.state.taskCompletionLogs = Array.from(logMap.values())
        .sort((a, b) => (new Date(b.completedAt || b.timestamp || 0).getTime()) - (new Date(a.completedAt || a.timestamp || 0).getTime()))
        .slice(0, 300);
    }
    if (cloudData.taskLedgerLogs && Array.isArray(cloudData.taskLedgerLogs)) {
      const ledgerMap = new Map();
      (this.state.taskLedgerLogs || []).forEach((log) => {
        if (log && log.id) ledgerMap.set(log.id, log);
      });
      const cloudLedgerIds = new Set(cloudData.taskLedgerLogs.filter((l) => l && l.id).map((l) => l.id));
      ledgerMap.forEach((log, id) => { if (!cloudLedgerIds.has(id)) repairPushNeeded = true; });
      cloudData.taskLedgerLogs.forEach((log) => {
        if (log && log.id) {
          const existing = ledgerMap.get(log.id);
          ledgerMap.set(log.id, { ...(existing || {}), ...log });
        }
      });
      this.state.taskLedgerLogs = Array.from(ledgerMap.values())
        .sort((a, b) => (new Date(b.timestamp || b.date || 0).getTime()) - (new Date(a.timestamp || a.date || 0).getTime()))
        .slice(0, 300);
    }

    // 9. Approvals Queue (Authoritative Cloud with In-Flight Local Preservation)
    // Union every device's record of already-resolved requests first, so a
    // resolution made anywhere is known here before the queue is merged.
    if (Array.isArray(cloudData.resolvedApprovals)) {
      this.state.resolvedApprovals = mergeResolvedApprovals(this.state.resolvedApprovals, cloudData.resolvedApprovals);
    }
    if (cloudData.pendingApprovals !== undefined && Array.isArray(cloudData.pendingApprovals)) {
      if (!this._confirmedCloudApprovalIds) {
        this._confirmedCloudApprovalIds = new Set();
      }
      cloudData.pendingApprovals.forEach((c) => {
        if (c && c.id) this._confirmedCloudApprovalIds.add(c.id);
      });

      // A request is resolved if any device approved/rejected it -- either via
      // the synced resolvedApprovals list (covers every request type,
      // including reward redemptions, which have no completion log) or via
      // its task completion log.
      const resolvedIds = new Set((this.state.resolvedApprovals || []).map((e) => e.id));
      (this.state.taskCompletionLogs || [])
        .filter((l) => l.status === 'approved' || l.status === 'rejected')
        .forEach((l) => resolvedIds.add(l.approvalRequestId || l.id));

      const unconfirmedLocal = (this.state.pendingApprovals || []).filter((localReq) => {
        if (!localReq || !localReq.id) return false;
        if (resolvedIds.has(localReq.id)) return false;
        const inCloud = cloudData.pendingApprovals.some((c) => c.id === localReq.id);
        if (inCloud) return false;
        // Zero-drop guarantee: NEVER drop an unresolved local pending approval, regardless of whether it was previously seen in cloud!
        return true;
      });
      // The cloud list can still hold a request that's already resolved: it
      // was re-saved by a device (or an in-flight push) from before the
      // approval. Never let that bring it back -- and push our corrected
      // queue so the cloud stops carrying it.
      const freshCloudPending = cloudData.pendingApprovals.filter((c) => c && c.id && !resolvedIds.has(c.id));
      if (freshCloudPending.length !== cloudData.pendingApprovals.length) {
        repairPushNeeded = true;
      }
      if (unconfirmedLocal.length > 0) {
        repairPushNeeded = true;
      }
      this.state.pendingApprovals = this.deduplicatePendingApprovals([...freshCloudPending, ...unconfirmedLocal]);
    }

    // Ensure rejected / needs-redo tasks across habitIslands and taskForest are uncompleted
    const currentHeroId = this.state.selectedHero?.id || 'hero_1';
    (this.state.taskCompletionLogs || []).forEach(log => {
      if (log && log.status === 'rejected' && log.heroId === currentHeroId && log.taskId && !this.isTaskPendingApproval(log.taskId, currentHeroId)) {
        const aliases = this.getTaskAliasGroup(log.taskId);
        const isBrushTask = aliases.includes('morning_brush') || aliases.includes('bedtime_brush');
        (this.state.habitIslands || []).forEach(h => {
          if (aliases.includes(h.id) || (isBrushTask && h.id === 'toothbrush_adventure_battle')) {
            h.completed = false;
            h.pointsApproved = false;
          }
        });
        (this.state.taskForest || []).forEach(t => {
          if (aliases.includes(t.id)) {
            t.completed = false;
            t.pointsApproved = false;
          }
        });
      }
    });

    // 10. Linked Devices Presence Tracking & Revocations
    if (cloudData.devices && typeof cloudData.devices === 'object') {
      this.state.devices = { ...cloudData.devices };
      const now = Date.now();
      const activeDevs = Object.entries(this.state.devices).filter(([, dev]) => {
        if (!dev) return false;
        if (dev.revoked) return false;
        if (!dev.lastSeen) return true;
        return now - new Date(dev.lastSeen).getTime() < 86400000 * 7;
      });
      this.state.household.linkedDevices = Math.max(1, activeDevs.length);
    }
    if (cloudData.revokedDeviceIds && Array.isArray(cloudData.revokedDeviceIds)) {
      this.state.revokedDeviceIds = Array.from(new Set([
        ...(this.state.revokedDeviceIds || []),
        ...cloudData.revokedDeviceIds
      ]));
    }

    // Unconditionally reconcile catalogs & per-kid hygiene fields/mirrors after cloud merge
    this.reconcileCatalogsAndHeroFields(this.state);

    // Persist to actual localStorage key
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, this._serializeStateForLocalStorage(this.state));
      }
    } catch (e) {
      console.warn('Could not save hydrated state to localStorage:', e);
    }

    // The cloud copy was stale somewhere -- a hero field older than ours, or a
    // request that's already resolved (another device re-saved an old copy).
    // Push ours back so every device and the cloud converge.
    // On the ledger, kids' balances and profiles live on the server and the
    // household copy of the kids is never pushed, so it always looks older than
    // ours: a repair push would never fix it and two open devices would answer
    // each other's push forever. Only a legacy household repairs.
    if (repairPushNeeded && isLegacyLedger() && typeof this.syncService?.pushStateToCloud === 'function') {
      this.syncService.pushStateToCloud(true);
    }

    // Notify subscribers and trigger immediate UI re-render
    this.notify();
  },

  resetAllProgress() {
    this.state = JSON.parse(JSON.stringify(defaultState));
    ['tasks', 'habits', 'task_logs', 'bedtime_stories'].forEach((d) => this.markDomainDirty(d));
    this.saveState(true);
  }
};

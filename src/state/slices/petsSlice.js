import { Sound } from '../../audio/sfx.js';
import confetti from 'canvas-confetti';
import { safeConfetti } from '../../utils/safeConfetti.js';
import { mergeCustomPets, buildPetList, findCustomPet, resolvePet } from '../customPets.js';
import { PETS_DATABASE, getPetById, getPetArchetype, getPetBondBonus, SANCTUARY_TREATS, makePetSvg, getPetLevelData, calculatePetStatBonus, getDailyRotatingPetCoach, getWorkoutById } from '../../data/petsData.js';
import {
  EXPEDITION_BIOMES,
  EXPEDITION_DURATIONS,
  EXPEDITION_ARTIFACTS,
  getExpeditionBiome,
  getExpeditionDuration,
  calculateExpeditionAffinity,
  generateExpeditionRewards
} from '../../data/petExpeditionsData.js';
import { PET_GEAR_CATALOG, calculateActiveGearBuffs, formatStatBonusName, normalizeGearSlot, getGearHaloStyle } from '../../data/petGearStudioData.js';
import { speakCompanion } from '../../services/voiceService.js';
import { generateId } from '../../utils/idGenerator.js';
import { secureRandomHex, secureRandomInteger } from '../../utils/secureRandom.js';
import { DIGITAL_REWARDS_CATALOG } from '../../data/digitalRewardsCatalog.js';
import { THREE_D_ASSETS } from '../../data/threeDAssetCatalog.js';
import { DEFAULT_COMPANION_PHRASES } from '../../data/companionPhrasesData.js';
import { getRexVoicePersona } from '../../data/rexVoicePersonas.js';
import {
  PET_PRICE_COINS,
  MAX_COMPANION_PHRASES,
  MAX_COMPANION_PHRASE_LENGTH,
  defaultState
} from './shared.js';

export const petsSlice = {
  getPet(id) {
    if (id === undefined || id === null) return this.getActivePet();
    const petData = findCustomPet(this.state.customPets, id) || getPetById(id) || PETS_DATABASE[0];
    const level = this.getPetLevel(petData.id);
    const xp = this.getPetXp(petData.id);
    const levelData = getPetLevelData(level);
    const statBonus = calculatePetStatBonus(petData, level);
    const stats = this.getPetStats(petData.id);
    const avatar = petData.avatar || `assets/pets/${petData.key || 'rex'}.webp`;
    return { ...petData, level, xp, levelData, statBonus, ...stats, image: avatar, avatar };
  },

  getActivePet() {
    const hero = this.state.selectedHero;
    const petId = hero?.activePetId || '1';
    const petData = findCustomPet(this.state.customPets, petId) || getPetById(petId) || PETS_DATABASE[0];
    const level = this.getPetLevel(petData.id);
    const xp = this.getPetXp(petData.id);
    const levelData = getPetLevelData(level);
    const statBonus = calculatePetStatBonus(petData, level);
    const stats = this.getPetStats(petData.id);
    const avatar = petData.avatar || `assets/pets/${petData.key || 'rex'}.webp`;
    return { ...petData, level, xp, levelData, statBonus, ...stats, image: avatar, avatar };
  },

  // petStatsMap (hunger/hygiene/energy/joy) used to live ONLY in the single
  // shared, household-level this.state.petStatsMap, keyed by pet id -- so if
  // two kids both owned the same pet species, feeding/bathing/playing with
  // one kid's pet silently changed the stats the OTHER kid saw for theirs
  // too. It's now tracked per-hero; these two helpers are the only place
  // that should ever touch petStatsMap, so every pet-care call site reads
  // and writes through the currently selected hero's own copy.
  getPetStats(petId, defaults = { hunger: 75, hygiene: 90, energy: 65, joy: 85 }) {
    const id = String(petId);
    const hero = this.state.selectedHero;
    if (hero?.petStatsMap?.[id]) return hero.petStatsMap[id];
    // Legacy data saved before per-hero tracking existed: fall back to the
    // shared copy once, but never let it override a hero who already has
    // their own value (handled by the branch above).
    return this.state.petStatsMap?.[id] || { ...defaults };
  },

  ensurePetStats(petId, defaults = { hunger: 75, hygiene: 90, energy: 65, joy: 85 }) {
    const id = String(petId);
    const hero = this.state.selectedHero;
    if (!hero) {
      if (!this.state.petStatsMap) this.state.petStatsMap = {};
      if (!this.state.petStatsMap[id]) this.state.petStatsMap[id] = { ...defaults };
      return this.state.petStatsMap[id];
    }
    if (!hero.petStatsMap) hero.petStatsMap = {};
    if (!hero.petStatsMap[id]) {
      hero.petStatsMap[id] = { ...defaults, ...(this.state.petStatsMap?.[id] || {}) };
    }
    return hero.petStatsMap[id];
  },

  getPetLevel(petId) {
    const id = petId !== undefined && petId !== null ? String(petId) : (this.state.selectedHero?.activePetId || '1');
    const hero = this.state.selectedHero;
    // petLevelMap/petXpMap started as a single shared (household-level) map
    // and later grew a per-hero copy alongside it, but reads here still
    // checked the shared copy FIRST -- so if two kids both own the same pet
    // (same id), whichever kid trained it last would silently overwrite the
    // level/XP the OTHER kid sees for their own copy of that pet. The
    // hero-scoped value must always win; the shared map is only a fallback
    // for data saved before per-hero tracking existed.
    const rawLvl = hero?.petLevelMap?.[id] ?? this.state.petLevelMap?.[id] ?? 1;
    return Math.max(1, Math.min(25, Math.floor(rawLvl)));
  },

  getPetXp(petId) {
    const id = petId !== undefined && petId !== null ? String(petId) : (this.state.selectedHero?.activePetId || '1');
    const hero = this.state.selectedHero;
    return hero?.petXpMap?.[id] ?? this.state.petXpMap?.[id] ?? 0;
  },

  addPetTrainingXp(petId, amount = 25, skipSave = false) {
    const id = petId !== undefined && petId !== null ? String(petId) : (this.state.selectedHero?.activePetId || '1');
    const hero = this.state.selectedHero;
    if (hero) {
      if (!hero.petLevelMap) hero.petLevelMap = {};
      if (!hero.petXpMap) hero.petXpMap = {};
    }

    let currentLvl = this.getPetLevel(id);
    let currentXp = this.getPetXp(id) + amount;
    const pet = this.getPet(id);
    let leveledUp = false;

    while (currentLvl < 25) {
      const needed = currentLvl * 100;
      if (currentXp >= needed) {
        currentXp -= needed;
        currentLvl += 1;
        leveledUp = true;
      } else {
        break;
      }
    }

    // Deliberately no longer written into the legacy shared this.state.
    // petLevelMap/petXpMap -- that map is now read-only migration fallback
    // for pre-existing data; continuing to write to it here would let one
    // kid's training progress silently become the "no history yet" default
    // for another kid who later unlocks the same pet id.
    if (hero) {
      hero.petLevelMap[id] = currentLvl;
      hero.petXpMap[id] = currentXp;
    } else {
      if (!this.state.petLevelMap) this.state.petLevelMap = {};
      if (!this.state.petXpMap) this.state.petXpMap = {};
      this.state.petLevelMap[id] = currentLvl;
      this.state.petXpMap[id] = currentXp;
    }

    if (leveledUp) {
      Sound.fanfare();
      Sound.sparkle();
      try {
        confetti({ particleCount: 90, spread: 80, origin: { y: 0.6 } });
      } catch (e) {}

      const lvlData = getPetLevelData(currentLvl);
      this.showReward(
        `Companion Level Up! 🌟`,
        `${pet.name} reached Level ${currentLvl} (${lvlData.title})! +${lvlData.bonusPercent}% Stat Perk Bonus!`,
        50,
        currentLvl * 10,
        pet.avatar,
        'military_tech'
      );
    }

    if (!skipSave) {
      this.saveState();
    }
    return { level: currentLvl, xp: currentXp, leveledUp };
  },

  addPetXP(petId, amount = 15) {
    return this.addPetTrainingXp(petId, amount);
  },

  deductPetTrainingXp(petId, amount = 0, heroId = null, skipSave = false) {
    const xpToDeduct = Math.max(0, Number(amount) || 0);
    if (xpToDeduct <= 0) return null;
    const targetHeroId = heroId || this.state.selectedHero?.id || 'hero_1';
    const selectedMatch = (this.state.selectedHero?.id === targetHeroId) ? this.state.selectedHero : null;
    const heroInArray = (this.state.heroes || []).find(h => h.id === targetHeroId);
    const hero = selectedMatch || heroInArray || this.state.selectedHero;
    const id = petId !== undefined && petId !== null ? String(petId) : String(hero?.activePetId || '1');

    let currentLvl = Math.max(1, Math.min(25, Math.floor(hero?.petLevelMap?.[id] ?? this.state.petLevelMap?.[id] ?? 1)));
    let currentXp = Number(hero?.petXpMap?.[id] ?? this.state.petXpMap?.[id] ?? 0) || 0;
    let remaining = xpToDeduct;

    while (remaining > 0) {
      if (currentXp >= remaining) {
        currentXp -= remaining;
        remaining = 0;
      } else if (currentLvl > 1) {
        remaining -= currentXp;
        currentLvl -= 1;
        currentXp = currentLvl * 100;
      } else {
        currentXp = 0;
        remaining = 0;
      }
    }

    [hero, heroInArray, selectedMatch].forEach((target) => {
      if (!target) return;
      if (!target.petLevelMap) target.petLevelMap = {};
      if (!target.petXpMap) target.petXpMap = {};
      target.petLevelMap[id] = currentLvl;
      target.petXpMap[id] = currentXp;
    });
    if (!hero && !heroInArray && !selectedMatch) {
      if (!this.state.petLevelMap) this.state.petLevelMap = {};
      if (!this.state.petXpMap) this.state.petXpMap = {};
      this.state.petLevelMap[id] = currentLvl;
      this.state.petXpMap[id] = currentXp;
    }

    if (!skipSave) {
      this.saveState();
    }
    return { level: currentLvl, xp: currentXp };
  },

  getDailyCoach() {
    return getDailyRotatingPetCoach();
  },

  isPetUnlocked(petId) {
    if (petId === null || petId === undefined || petId === '') return false;
    const unlocked = this.state.selectedHero?.unlockedPetIds;
    if (!Array.isArray(unlocked)) return false;
    return unlocked.map(String).includes(String(petId));
  },

  setActivePet(petId) {
    const pId = String(petId);
    if (!this.state.selectedHero || !this.isPetUnlocked(pId)) {
      Sound.hit();
      return false;
    }
    const unlockedIds = this.state.selectedHero.unlockedPetIds.map(String);
    this.state.selectedHero.unlockedPetIds = unlockedIds;
    this.state.selectedHero.activePetId = pId;
    this.state.selectedHero.hasChosenStarterPet = true;

    const heroIdx = (this.state.heroes || []).findIndex(h => h.id === this.state.selectedHero.id);
    if (heroIdx !== -1) {
      this.state.heroes[heroIdx].activePetId = pId;
      this.state.heroes[heroIdx].unlockedPetIds = [...unlockedIds];
      this.state.heroes[heroIdx].hasChosenStarterPet = true;
    }

    if (this.state.petSelectionModal?.isOpen) {
      this.closePetSelectionModal();
    }

    Sound.fanfare();
    try {
      confetti({ particleCount: 50, spread: 60, origin: { y: 0.6 } });
    } catch {}

    this.saveState();
    return true;
  },

  selectHeroPet(petId) {
    return this.setActivePet(petId);
  },

  // Pet Economy: purchase an individual companion with Habit Coins.
  buyPet(petId) {
    const id = String(petId);
    if (!this.state.selectedHero) this.state.selectedHero = {};
    const hero = this.state.heroes?.find(h => h.id === this.state.selectedHero.id) || this.state.selectedHero;
    if (!hero.unlockedPetIds) hero.unlockedPetIds = [];
    if (hero.unlockedPetIds.map(String).includes(id)) {
      this.setActivePet(id);
      return true;
    }
    // Parent Studio pets are gifts (instant or in a magic egg), never sold for coins.
    if (findCustomPet(this.state.customPets, id)) {
      Sound.hit();
      return false;
    }
    if ((this.state.selectedHero.coins || 0) < PET_PRICE_COINS) {
      Sound.hit();
      this.showReward(
        'Need More Habit Coins! 🪙',
        `You need ${PET_PRICE_COINS} Habit Coins to unlock this companion. Keep completing habits to earn more!`,
        0,
        0,
        null,
        'lock'
      );
      return false;
    }
    const pet = resolvePet(this.state.customPets, id);
    this.state.selectedHero.coins -= PET_PRICE_COINS;
    hero.coins = this.state.selectedHero.coins;
    hero.unlockedPetIds.push(id);
    this.state.selectedHero.unlockedPetIds = [...hero.unlockedPetIds];
    Sound.fanfare();
    confetti({ particleCount: 100, spread: 90, origin: { y: 0.5 } });
    this.logAction(`${hero.name} unlocked ${pet.name}!`, `-${PET_PRICE_COINS} Habit Coins 🪙`);
    this.showReward(
      'New Companion Unlocked! 🎉',
      `${pet.name} has joined your sanctuary!`,
      0,
      0,
      pet.avatar,
      'pets'
    );
    this.setActivePet(id);
    this.saveState();
    return true;
  },

  openExpeditionModal(petId = null, tab = 'dispatch') {
    if (!this.state.expeditionModal) {
      this.state.expeditionModal = { isOpen: false, selectedPetId: null, selectedBiomeId: 'fern_woods', selectedDuration: 15, snackPacked: false, activeTab: 'dispatch' };
    }
    this.state.expeditionModal.isOpen = true;
    this.state.expeditionModal.activeTab = tab;
    if (petId) {
      this.state.expeditionModal.selectedPetId = petId;
    } else if (!this.state.expeditionModal.selectedPetId) {
      // Pick first idle unlocked pet
      const unlockedIds = this.state.selectedHero?.unlockedPetIds || [1];
      const activeExpeditionPetIds = (this.state.activeExpeditions || []).map(e => e.petId);
      const idlePetId = unlockedIds.find(id => !activeExpeditionPetIds.includes(id));
      this.state.expeditionModal.selectedPetId = idlePetId || unlockedIds[0] || 1;
    }
    this.notify();
  },

  closeExpeditionModal() {
    if (this.state.expeditionModal) {
      this.state.expeditionModal.isOpen = false;
    }
    this.notify();
  },

  setExpeditionModalTab(tab) {
    if (this.state.expeditionModal) {
      this.state.expeditionModal.activeTab = tab;
      this.notify();
    }
  },

  startPetExpedition(petId, biomeId = 'fern_woods', durationMinutes = 15, snackPacked = false) {
    const rawPetId = petId || (this.state.selectedHero && this.state.selectedHero.activePetId) || '1';
    const durationMs = durationMinutes * 60 * 1000;
    const now = Date.now();

    // Set simplified sanctuary state for PetSanctuaryView
    const sanct = this.getPetSanctuaryState();
    sanct.expedition = {
      active: true,
      petId: String(rawPetId),
      startTime: now,
      durationMs: durationMs
    };

    if (!this.state.activeExpeditions) {
      this.state.activeExpeditions = [];
    }

    const heroLevel = this.state.selectedHero?.level || 1;
    const maxSlots = heroLevel >= 3 ? 2 : 1;

    const pId = Number(rawPetId) || rawPetId;
    const isAlreadyExploring = this.state.activeExpeditions.some(e => String(e.petId) === String(pId));
    if (!isAlreadyExploring && this.state.activeExpeditions.length < maxSlots) {
      const pet = this.state.pets.find(p => String(p.id) === String(pId)) || PETS_DATABASE.find(p => String(p.id) === String(pId)) || this.state.pets[0] || PETS_DATABASE[0];
      const biome = getExpeditionBiome(biomeId);
      const affinity = calculateExpeditionAffinity(pet, biomeId);

      // If snack packed, deduct small treat tokens (free if insufficient)
      if (snackPacked && (this.state.selectedHero.coins || 0) >= 5) {
        this.state.selectedHero.coins -= 5;
      }

      const expeditionRecord = {
        id: 'exp_' + now + '_' + secureRandomHex(2),
        petId: pId,
        petName: pet.name,
        petAvatar: pet.avatar,
        biomeId: biome.id,
        biomeName: biome.name,
        biomeEmoji: biome.emoji,
        durationMinutes: durationMinutes,
        startTime: now,
        endTime: now + durationMs,
        snackPacked: snackPacked,
        affinityBonus: affinity.hasAffinity
      };

      this.state.activeExpeditions.push(expeditionRecord);

      this.logAction(
        `${pet.name} departed for ${biome.name}! 🎒🗺️`,
        `${durationMinutes}-min expedition • ${affinity.hasAffinity ? '+35% Affinity Bonus 🌟' : 'Perimeter Exploration'}`
      );
    }

    Sound.tap();
    if (this.state.expeditionModal) {
      this.state.expeditionModal.activeTab = 'active';
    }

    this.saveState();

    return {
      success: true,
      expedition: sanct.expedition
    };
  },

  applyChoreTurboBoost(minutes = 15, sourceTaskTitle = 'Chore Completion', skipSave = false) {
    const active = this.state.activeExpeditions || [];
    const sanct = this.getPetSanctuaryState ? this.getPetSanctuaryState() : this.state.petSanctuary;
    const now = Date.now();
    let completedAny = false;
    let boostedCount = active.length;
    const cutMs = minutes * 60 * 1000;

    active.forEach(exp => {
      exp.endTime = Math.max(now, exp.endTime - cutMs);
      if (exp.endTime <= now) {
        completedAny = true;
      }
    });

    if (sanct && sanct.expedition && sanct.expedition.active) {
      sanct.expedition.durationMs = Math.max(0, (sanct.expedition.durationMs || 0) - cutMs);
      boostedCount++;
    }

    if (boostedCount === 0) return { boostedCount: 0, completedAny: false };

    this.logAction(
      `🚀 Chore Turbo Boost: -${minutes} mins travel time!`,
      `Triggered by ${sourceTaskTitle}. Active expeditions rushed closer to home!`
    );

    if (!skipSave) {
      this.saveState();
    }

    return {
      boostedCount,
      completedAny
    };
  },

  claimExpeditionRewards(expeditionId) {
    const sanct = this.getPetSanctuaryState();
    if (!expeditionId && sanct.expedition && sanct.expedition.active) {
      const exp = sanct.expedition;
      const elapsed = Date.now() - exp.startTime;
      if (elapsed >= exp.durationMs) {
        if (!this.state.selectedHero) this.state.selectedHero = {};
        this.state.selectedHero.coins = (this.state.selectedHero.coins || 0) + 100;
        this.addPetCareXp(exp.petId, 20);
        this.addXP(35);
        sanct.expedition = { active: false };
        if (this.state.activeExpeditions) {
          this.state.activeExpeditions = this.state.activeExpeditions.filter(e => String(e.petId) !== String(exp.petId));
        }
        Sound.fanfare();
        confetti({ particleCount: 80, spread: 80, origin: { y: 0.5 } });
        this.saveState();
        return { coins: 100, sparks: 20, xp: 35 };
      }
      return null;
    }

    if (!expeditionId && this.state.activeExpeditions && this.state.activeExpeditions.length > 0) {
      const now = Date.now();
      const ready = this.state.activeExpeditions.find(e => now >= e.endTime);
      if (ready) expeditionId = ready.id;
    }

    if (!this.state.activeExpeditions) return null;
    const expIdx = this.state.activeExpeditions.findIndex(e => e.id === expeditionId);
    if (expIdx === -1) return null;

    const expedition = this.state.activeExpeditions[expIdx];
    const pet = this.state.pets.find(p => p.id === expedition.petId) || this.state.pets[0];
    const currentHero = this.state.selectedHero;

    const rewards = generateExpeditionRewards(expedition, pet);

    // 1. Award Pet Training XP to exploring pet
    this.addPetCareXp(pet.id, rewards.sparksAwarded);

    // 2. Award Tokens & XP to hero
    currentHero.coins = (currentHero.coins || 0) + rewards.coinsAwarded;
    this.addXP(rewards.xpAwarded);

    // 3. Companion Pet Joy & Energy Boost
    const pStats = this.ensurePetStats(pet.id);
    pStats.joy = Math.min(100, (pStats.joy || 80) + 25);
    pStats.energy = Math.min(100, (pStats.energy || 70) + 15);

    // 4. Artifact Drop
    if (rewards.artifactDropped) {
      if (!this.state.unlockedArtifacts) this.state.unlockedArtifacts = [];
      const alreadyHas = this.state.unlockedArtifacts.some(a => a.id === rewards.artifactDropped.id);
      if (!alreadyHas) {
        this.state.unlockedArtifacts.push(rewards.artifactDropped);
      }
    }

    // 5. Exclusive Pet Gear Drop
    if (rewards.gearDropped) {
      if (!this.state.inventory) this.state.inventory = [];
      if (!this.state.inventory.includes(rewards.gearDropped.name)) {
        this.state.inventory.push(rewards.gearDropped.name);
      }
      if (!currentHero.inventory) currentHero.inventory = [];
      if (!currentHero.inventory.includes(rewards.gearDropped.name)) {
        currentHero.inventory.push(rewards.gearDropped.name);
      }
    }

    // 6. Save Postcard to Expedition History
    if (!this.state.expeditionHistory) this.state.expeditionHistory = [];
    this.state.expeditionHistory.unshift({
      ...expedition,
      claimedAt: Date.now(),
      rewards: rewards,
      postcard: rewards.postcard
    });
    if (this.state.expeditionHistory.length > 100) {
      this.state.expeditionHistory.pop();
    }

    // Remove from active expeditions
    this.state.activeExpeditions.splice(expIdx, 1);
    if (sanct.expedition && String(sanct.expedition.petId) === String(pet.id)) {
      sanct.expedition = { active: false };
    }

    // 7. Audit Log for Parent Portal. Coins/XP/sparks auto-issue above;
    // Gold Points are queued below for Parent Approval instead of being
    // logged as already-approved.
    const nowIso = new Date().toISOString();
    const logId = 'exp_log_' + Date.now();
    const approvalReqId = 'task_expedition_' + expedition.biomeId + '_' + Date.now();
    const pendingPoints = 10;
    const completionLog = {
      id: logId,
      taskId: 'expedition_' + expedition.biomeId,
      taskTitle: `Pet Expedition: ${pet.name} returned from ${expedition.biomeName}`,
      zone: 'Pet Expeditions',
      category: 'companion_exploration',
      durationMinutes: expedition.durationMinutes,
      petId: pet.id,
      petName: pet.name,
      biomeId: expedition.biomeId,
      heroId: currentHero.id,
      heroName: currentHero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: rewards.coinsAwarded,
      pointsAwarded: pendingPoints,
      xpAwarded: rewards.xpAwarded,
      sparksAwarded: rewards.sparksAwarded,
      status: 'pending',
      approvalRequestId: approvalReqId,
      approvedAt: null,
      rejectedAt: null
    };
    if (!this.state.taskCompletionLogs) this.state.taskCompletionLogs = [];
    this.state.taskCompletionLogs.unshift(completionLog);
    if (this.state.taskCompletionLogs.length > 200) {
      this.state.taskCompletionLogs.pop();
    }
    this.markDomainDirty('task_logs');

    this.enqueuePendingApproval({
      id: approvalReqId,
      logId,
      kidId: currentHero.id,
      kidName: currentHero.name,
      type: 'task_point_approval',
      taskId: 'expedition_' + expedition.biomeId,
      title: completionLog.taskTitle,
      zone: 'Pet Expeditions',
      pendingPoints,
      tokensAwarded: rewards.coinsAwarded,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending'
    });

    this.logAction(
      `${pet.name} returned from ${expedition.biomeName}! 🎒✨`,
      `+${rewards.sparksAwarded} Sparks ⚡, +${rewards.coinsAwarded} Coins 🪙 auto-issued, +${rewards.xpAwarded} XP${rewards.artifactDropped ? ' & Found ' + rewards.artifactDropped.name : ''} (${pendingPoints} Points ⭐ pending Parent Approval)`
    );

    Sound.fanfare();
    confetti({
      particleCount: 140,
      spread: 100,
      origin: { y: 0.5 },
      colors: ['#2ecc71', '#3498db', '#9b59b6', '#f39c12', '#00bcd4']
    });

    const dropMessage = rewards.artifactDropped
      ? `\n🏺 DISCOVERED ARTIFACT: "${rewards.artifactDropped.name}" added to Souvenir Shelf!`
      : '';
    const gearMessage = rewards.gearDropped
      ? `\n🧢 EXCLUSIVE GEAR: "${rewards.gearDropped.name}" added to Pet Locker!`
      : '';

    this.showReward(
      `${pet.name.toUpperCase()} RETURNED! 🎒🎉`,
      `⚡ +${rewards.sparksAwarded * 2} Training XP for ${pet.name}!\n🪙 +${rewards.coinsAwarded} Habit Tokens & +${rewards.xpAwarded} XP!\n💌 New illustrated postcard added to your Journal!${dropMessage}${gearMessage}`,
      rewards.coinsAwarded,
      rewards.xpAwarded,
      null,
      'explore'
    );

    this.saveState();

    return {
      rewards,
      pet,
      expedition
    };
  },

  recallPetExpedition(expeditionId) {
    if (!this.state.activeExpeditions) return false;
    const idx = this.state.activeExpeditions.findIndex(e => e.id === expeditionId);
    if (idx === -1) return false;

    const exp = this.state.activeExpeditions[idx];
    this.state.activeExpeditions.splice(idx, 1);

    this.logAction(
      `${exp.petName} was safely recalled home 🏡`,
      `Expedition to ${exp.biomeName} cancelled without penalty.`
    );

    Sound.tap();
    this.saveState();
    return true;
  },

  getExpeditionStats() {
    const history = this.state.expeditionHistory || [];
    const active = this.state.activeExpeditions || [];
    const artifacts = this.state.unlockedArtifacts || [];

    const totalSparksForaged = history.reduce((sum, h) => sum + (h.rewards?.sparksAwarded || 0), 0);
    const totalMinutesExplored = history.reduce((sum, h) => sum + (h.durationMinutes || 0), 0);

    return {
      activeCount: active.length,
      completedCount: history.length,
      totalSparksForaged,
      totalMinutesExplored,
      artifactsCount: artifacts.length,
      recentPostcards: history.map(h => h.postcard).filter(Boolean).slice(0, 10)
    };
  },

  feedPet(petId) {
    const id = String(petId || this.state.selectedHero?.activePetId || '1');
    const stats = this.ensurePetStats(id);
    const activePet = this.getActivePet();

    if (stats.hunger >= 100) {
      this.showReward(
        'Your Pet is Full!',
        'Your companion has plenty of energy right now!',
        0,
        0,
        activePet.avatar,
        'nutrition'
      );
      return;
    }

    stats.hunger = Math.min(100, (stats.hunger || 75) + 25);
    stats.joy = Math.min(100, (stats.joy || 85) + 15);
    stats.energy = Math.min(100, (stats.energy || 65) + 20);

    const sanct = this.getPetSanctuaryState();
    if (!sanct.petNeedsMap[id]) {
      sanct.petNeedsMap[id] = { hunger: stats.hunger, hygiene: stats.hygiene, joy: stats.joy, energy: stats.energy };
    } else {
      sanct.petNeedsMap[id].hunger = stats.hunger;
      sanct.petNeedsMap[id].joy = stats.joy;
      sanct.petNeedsMap[id].energy = stats.energy;
    }
    this.touchPetNeeds(sanct, id);

    this.addXP(10);
    Sound.crunch();
    Sound.chirp();
    this.saveState();
  },

  playWithPet(petId) {
    const id = String(petId || this.state.selectedHero?.activePetId || '1');
    const stats = this.ensurePetStats(id);

    // Increases BOTH Joy and Energy (not decreasing)
    stats.joy = Math.min(100, (stats.joy || 85) + 20);
    stats.energy = Math.min(100, (stats.energy || 65) + 15);

    const sanct = this.getPetSanctuaryState();
    if (!sanct.petNeedsMap[id]) {
      sanct.petNeedsMap[id] = { hunger: stats.hunger, hygiene: stats.hygiene, joy: stats.joy, energy: stats.energy };
    } else {
      sanct.petNeedsMap[id].joy = stats.joy;
      sanct.petNeedsMap[id].energy = stats.energy;
    }
    this.touchPetNeeds(sanct, id);

    this.addXP(15);
    Sound.cheer();
    this.saveState();
  },

  equipPetGear(gearTitle, petId, gearId) {
    if (['head', 'back', 'chest', 'feet'].includes(petId)) {
      return this.equipPetStudioGear(gearTitle, petId, gearId);
    }
    const id = petId || this.state.selectedHero?.activePetId || 1;
    if (!this.state.equippedGearMap) {
      this.state.equippedGearMap = {};
    }
    this.state.equippedGearMap[id] = gearTitle;
    this.state.equippedPetGear = gearTitle;
    if (this.state.selectedHero) {
      this.state.selectedHero.equippedPetGear = gearTitle;
    }
    Sound.sparkle();
    Sound.fanfare();
    confetti({
      particleCount: 45,
      spread: 60,
      origin: { y: 0.6 },
      colors: ['#f1c40f', '#2ecc71', '#3498db']
    });
    this.saveState();
  },

  unequipPetGear(petId) {
    const id = petId || this.state.selectedHero?.activePetId || 1;
    if (!this.state.equippedGearMap) {
      this.state.equippedGearMap = {};
    }
    this.state.equippedGearMap[id] = null;
    this.state.equippedPetGear = null;
    if (this.state.selectedHero) {
      this.state.selectedHero.equippedPetGear = null;
    }
    Sound.click();
    this.saveState();
  },

  getEquippedPetGear(petId) {
    const id = petId || this.state.selectedHero?.activePetId || 1;
    if (this.state.equippedGearMap && this.state.equippedGearMap[id] !== undefined) {
      return this.state.equippedGearMap[id];
    }
    return this.state.selectedHero?.equippedPetGear || this.state.equippedPetGear || null;
  },

  getEquippedPetGearSlots(petId) {
    const id = petId || this.state.selectedHero?.activePetId || 1;
    if (!this.state.equippedPetGearSlots) {
      this.state.equippedPetGearSlots = {};
    }
    if (!this.state.equippedPetGearSlots[id]) {
      this.state.equippedPetGearSlots[id] = { hat: 'Enchanted Wizard Hat', cape: null, aura: null };
    }
    return { hat: null, cape: null, aura: null, ...this.state.equippedPetGearSlots[id] };
  },

  equipPetSlotGear(petId, slot, itemTitle) {
    const id = petId || this.state.selectedHero?.activePetId || 1;
    if (!this.state.equippedPetGearSlots) {
      this.state.equippedPetGearSlots = {};
    }
    if (!this.state.equippedPetGearSlots[id]) {
      this.state.equippedPetGearSlots[id] = { hat: null, cape: null, aura: null };
    }

    // Toggle off if same item is clicked
    if (this.state.equippedPetGearSlots[id][slot] === itemTitle) {
      this.state.equippedPetGearSlots[id][slot] = null;
    } else {
      this.state.equippedPetGearSlots[id][slot] = itemTitle;
    }

    // Sync legacy equippedPetGear if slot is hat
    if (slot === 'hat') {
      this.state.equippedPetGear = this.state.equippedPetGearSlots[id].hat;
      if (this.state.selectedHero) {
        this.state.selectedHero.equippedPetGear = this.state.equippedPetGearSlots[id].hat;
      }
    }

    Sound.sparkle();
    confetti({
      particleCount: 35,
      spread: 50,
      origin: { y: 0.6 }
    });
    this.saveState();
  },

  openPetLockerModal(petId) {
    const id = petId || this.getActivePet().id;
    this.state.petLockerModal = { isOpen: true, petId: id };
    this.notify();
  },

  closePetLockerModal() {
    this.state.petLockerModal = { isOpen: false, petId: null };
    this.notify();
  },

  _extractGearId(rawVal) {
    if (rawVal === null || rawVal === undefined || rawVal === '') return null;
    if (typeof rawVal === 'string') return rawVal.trim() || null;
    if (typeof rawVal === 'object') {
      const candidate = rawVal.id || rawVal.gearId || rawVal.name || rawVal.title || null;
      return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : null;
    }
    return null;
  },

  _resolveLegacyGearEntry(rawVal, preferredSlot = null, stateObj = this.state) {
    const rawId = this._extractGearId(rawVal);
    if (!rawId) return null;

    const lower = rawId.toLowerCase();
    const categories = ['masks', 'capes', 'armor', 'boots'];

    for (const cat of categories) {
      const list = PET_GEAR_CATALOG[cat] || [];
      const byId = list.find((item) => item && item.id === rawId);
      if (byId) return { slot: cat, id: byId.id };
      const byName = list.find((item) => item && (String(item.name || '').toLowerCase() === lower || String(item.title || '').toLowerCase() === lower));
      if (byName) return { slot: cat, id: byName.id };
    }

    const customGear = Array.isArray(stateObj?.parentCustomGear) ? stateObj.parentCustomGear : [];
    const customHit = customGear.find(
      (item) => item && (item.id === rawId || String(item.name || '').toLowerCase() === lower || String(item.title || '').toLowerCase() === lower)
    );
    if (customHit) {
      const slot = normalizeGearSlot(customHit.socket || customHit.category || preferredSlot || 'masks');
      return { slot, id: customHit.id };
    }

    if (preferredSlot) {
      const slotMap = {
        hat: 'masks',
        head: 'masks',
        helmet: 'masks',
        masks: 'masks',
        cape: 'capes',
        back: 'capes',
        wings: 'capes',
        capes: 'capes',
        chest: 'armor',
        armor: 'armor',
        feet: 'boots',
        legs: 'boots',
        boots: 'boots'
      };
      const mappedSlot = slotMap[String(preferredSlot).toLowerCase()];
      if (mappedSlot) {
        return { slot: mappedSlot, id: rawId };
      }
    }

    return null;
  },

  _normalizePetGearEntry(rawEntry = {}) {
    const masks = this._extractGearId(rawEntry.masks ?? rawEntry.head ?? null);
    const capes = this._extractGearId(rawEntry.capes ?? rawEntry.back ?? null);
    const armor = this._extractGearId(rawEntry.armor ?? rawEntry.chest ?? null);
    const boots = this._extractGearId(rawEntry.boots ?? rawEntry.feet ?? null);
    return {
      masks,
      capes,
      armor,
      boots,
      head: masks,
      back: capes,
      chest: armor,
      feet: boots
    };
  },

  migrateLegacyPetGearState(stateObj = this.state) {
    if (!stateObj || typeof stateObj !== 'object') return {};
    if (!stateObj.equippedPetGearMap || typeof stateObj.equippedPetGearMap !== 'object') {
      stateObj.equippedPetGearMap = {};
    }

    const targetMap = stateObj.equippedPetGearMap;

    const ensureEntry = (petId) => {
      const pId = String(petId || stateObj.selectedHero?.activePetId || '1');
      if (!targetMap[pId] || typeof targetMap[pId] !== 'object') {
        targetMap[pId] = this._normalizePetGearEntry({});
      } else {
        targetMap[pId] = this._normalizePetGearEntry(targetMap[pId]);
      }
      return targetMap[pId];
    };

    const assignIfEmpty = (petId, slot, gearId) => {
      if (!slot || !gearId) return;
      const entry = ensureEntry(petId);
      const norm = normalizeGearSlot(slot);
      if (!entry[norm]) {
        entry[norm] = gearId;
        if (norm === 'masks') entry.head = gearId;
        if (norm === 'capes') entry.back = gearId;
        if (norm === 'armor') entry.chest = gearId;
        if (norm === 'boots') entry.feet = gearId;
      }
    };

    // 1. Normalize any existing entries in equippedPetGearMap (coercing objects -> string IDs)
    Object.keys(targetMap).forEach((pId) => {
      if (targetMap[pId] && typeof targetMap[pId] === 'object') {
        targetMap[pId] = this._normalizePetGearEntry(targetMap[pId]);
      }
    });

    // 2. Merge hero-level equippedPetGearMap if present
    const heroMap = stateObj.selectedHero?.equippedPetGearMap;
    if (heroMap && typeof heroMap === 'object') {
      Object.keys(heroMap).forEach((pId) => {
        const normalized = this._normalizePetGearEntry(heroMap[pId] || {});
        ['masks', 'capes', 'armor', 'boots'].forEach((slot) => {
          if (normalized[slot]) assignIfEmpty(pId, slot, normalized[slot]);
        });
      });
    }

    // 3. Migrate legacy state.petGear ({ [petId]: { masks|head|capes|back|armor|chest|boots|feet } })
    if (stateObj.petGear && typeof stateObj.petGear === 'object') {
      Object.keys(stateObj.petGear).forEach((pId) => {
        const legacyPet = stateObj.petGear[pId];
        if (!legacyPet || typeof legacyPet !== 'object') return;
        Object.entries(legacyPet).forEach(([slotKey, rawVal]) => {
          const resolved = this._resolveLegacyGearEntry(rawVal, slotKey, stateObj);
          if (resolved) assignIfEmpty(pId, resolved.slot, resolved.id);
        });
      });
      // Keep the old record: an item whose slot was already filled, or whose slot key is unknown,
      // was not migrated, and the parent should not lose it silently.
      stateObj.legacyPetGearBackup = { ...(stateObj.legacyPetGearBackup || {}), ...stateObj.petGear };
      delete stateObj.petGear;
    }

    // 4. Migrate legacy state.equippedPetGearSlots ({ [petId]: { hat, cape, aura } })
    if (stateObj.equippedPetGearSlots && typeof stateObj.equippedPetGearSlots === 'object') {
      Object.keys(stateObj.equippedPetGearSlots).forEach((pId) => {
        const legacySlots = stateObj.equippedPetGearSlots[pId];
        if (!legacySlots || typeof legacySlots !== 'object') return;
        Object.entries(legacySlots).forEach(([slotKey, rawVal]) => {
          const resolved = this._resolveLegacyGearEntry(rawVal, slotKey, stateObj);
          if (resolved) assignIfEmpty(pId, resolved.slot, resolved.id);
        });
      });
    }

    // 5. Migrate legacy single-string state.equippedGearMap / equippedPetGear
    const activePetId = String(stateObj.selectedHero?.activePetId || '1');
    if (stateObj.equippedGearMap && typeof stateObj.equippedGearMap === 'object') {
      Object.entries(stateObj.equippedGearMap).forEach(([pId, rawVal]) => {
        const resolved = this._resolveLegacyGearEntry(rawVal, null, stateObj);
        if (resolved) assignIfEmpty(pId, resolved.slot, resolved.id);
      });
    }

    const legacySingle = stateObj.equippedPetGear ?? stateObj.selectedHero?.equippedPetGear ?? null;
    if (legacySingle) {
      if (typeof legacySingle === 'object') {
        Object.entries(legacySingle).forEach(([slotKey, rawVal]) => {
          const resolved = this._resolveLegacyGearEntry(rawVal, slotKey, stateObj);
          if (resolved) assignIfEmpty(activePetId, resolved.slot, resolved.id);
        });
      } else {
        const resolved = this._resolveLegacyGearEntry(legacySingle, null, stateObj);
        if (resolved) assignIfEmpty(activePetId, resolved.slot, resolved.id);
      }
    }

    // 6. Mirror normalized equippedPetGearMap onto selectedHero for cloud sync compatibility
    if (stateObj.selectedHero) {
      if (!stateObj.selectedHero.equippedPetGearMap || typeof stateObj.selectedHero.equippedPetGearMap !== 'object') {
        stateObj.selectedHero.equippedPetGearMap = {};
      }
      Object.keys(targetMap).forEach((pId) => {
        stateObj.selectedHero.equippedPetGearMap[pId] = { ...targetMap[pId] };
      });
    }

    return targetMap;
  },

  getEquippedPetStudioGear(petId) {
    const id = String(petId || this.state.selectedHero?.activePetId || '1');
    if (!this.state.equippedPetGearMap) {
      this.state.equippedPetGearMap = {};
    }
    if (!this.state.equippedPetGearMap[id] && this.state.selectedHero?.equippedPetGearMap?.[id]) {
      this.state.equippedPetGearMap[id] = this._normalizePetGearEntry(this.state.selectedHero.equippedPetGearMap[id]);
    }
    if (!this.state.equippedPetGearMap[id]) {
      this.state.equippedPetGearMap[id] = {
        masks: 'crown_golden_horn',
        capes: 'cape_classic',
        armor: 'collar_titan',
        boots: 'boots_speed_neon',
        head: 'crown_golden_horn',
        back: 'cape_classic',
        chest: 'collar_titan',
        feet: 'boots_speed_neon'
      };
    }
    const normalized = this._normalizePetGearEntry(this.state.equippedPetGearMap[id]);
    this.state.equippedPetGearMap[id] = normalized;
    return { ...normalized };
  },

  equipPetStudioGear(petId, slot, gearId) {
    const id = String(petId || this.state.selectedHero?.activePetId || '1');
    const norm = normalizeGearSlot(slot);
    if (!this.state.equippedPetGearMap) {
      this.state.equippedPetGearMap = {};
    }
    if (!this.state.equippedPetGearMap[id]) {
      this.getEquippedPetStudioGear(id);
    } else {
      this.state.equippedPetGearMap[id] = this._normalizePetGearEntry(this.state.equippedPetGearMap[id]);
    }

    const normalizedGearId = this._extractGearId(gearId);

    // Toggle off if already equipped; explicit null always unequips
    const isEquipped = normalizedGearId !== null && this.state.equippedPetGearMap[id][norm] === normalizedGearId;
    const nextVal = normalizedGearId === null || isEquipped ? null : normalizedGearId;
    this.state.equippedPetGearMap[id][norm] = nextVal;

    // Keep legacy socket keys in sync
    if (norm === 'masks') this.state.equippedPetGearMap[id].head = nextVal;
    if (norm === 'capes') this.state.equippedPetGearMap[id].back = nextVal;
    if (norm === 'armor') this.state.equippedPetGearMap[id].chest = nextVal;
    if (norm === 'boots') this.state.equippedPetGearMap[id].feet = nextVal;

    if (this.state.selectedHero) {
      if (!this.state.selectedHero.equippedPetGearMap) this.state.selectedHero.equippedPetGearMap = {};
      this.state.selectedHero.equippedPetGearMap[id] = { ...this.state.equippedPetGearMap[id] };
      this.syncSelectedHeroWithHeroes();
    }

    Sound.gearSnap();
    safeConfetti({
      particleCount: 25,
      spread: 45,
      origin: { y: 0.6 }
    });
    this.saveState();
    return { ...this.state.equippedPetGearMap[id] };
  },

  getCustomGearDyes(petId) {
    const id = petId || this.state.selectedHero?.activePetId || 1;
    if (!this.state.customGearDyesMap) {
      this.state.customGearDyesMap = {};
    }
    if (!this.state.customGearDyesMap[id]) {
      this.state.customGearDyesMap[id] = { head: '#f59e0b', back: '#ef4444', chest: '#475569', feet: '#10b981' };
    }
    return { head: null, back: null, chest: null, feet: null, ...this.state.customGearDyesMap[id] };
  },

  setCustomGearDye(petId, slot, colorHex) {
    const id = petId || this.state.selectedHero?.activePetId || 1;
    if (!this.state.customGearDyesMap) {
      this.state.customGearDyesMap = {};
    }
    if (!this.state.customGearDyesMap[id]) {
      this.state.customGearDyesMap[id] = {};
    }
    this.state.customGearDyesMap[id][slot] = colorHex;

    if (this.state.selectedHero) {
      if (!this.state.selectedHero.customGearDyesMap) this.state.selectedHero.customGearDyesMap = {};
      this.state.selectedHero.customGearDyesMap[id] = { ...this.state.customGearDyesMap[id] };
    }

    Sound.sparkle();
    this.saveState();
    return this.state.customGearDyesMap[id];
  },

  getActivePetGearBuffs(petId = null) {
    const id = petId || this.state.selectedHero?.activePetId || 1;
    const equipped = this.getEquippedPetStudioGear(id);
    return calculateActiveGearBuffs(equipped);
  },

  openPetRunwayModal(petId) {
    const id = petId || this.getActivePet().id;
    this.state.activeRunwayModal = { isOpen: true, petId: id, currentPose: 'hero_landing' };
    Sound.whoosh();
    this.notify();
  },

  closePetRunwayModal() {
    this.state.activeRunwayModal = { isOpen: false, petId: null, currentPose: 'idle' };
    Sound.pop();
    this.notify();
  },

  // Grants Level 1-25 Pet Training XP progression (replaces the old
  // sparks/evolution-stage reward pipeline).
  addPetCareXp(petId, amount = 15, skipSave = false) {
    const id = petId || this.state.selectedHero?.activePetId || '1';
    return this.addPetTrainingXp(id, amount * 2, skipSave);
  },

  getPetStreakShield() {
    if (!this.state.petStreakShield) {
      this.state.petStreakShield = { available: true, usedThisWeek: false, lastProtectedDate: null };
    }
    const activePet = this.getActivePet();
    const stats = activePet?.id ? this.getPetStats(activePet.id) : { joy: 85 };
    const isHappy = (stats.joy || 80) >= 60;
    return {
      ...this.state.petStreakShield,
      isActive: isHappy && this.state.petStreakShield.available && !this.state.petStreakShield.usedThisWeek
    };
  },

  feedAllPetsPicnic() {
    const hero = this.state.selectedHero;
    const cost = 15;
    if (hero.coins < cost) {
      Sound.hit();
      this.showReward(
        'Need 15 Habit Tokens! 🧺',
        `You need 15 Tokens 🪙 to host a Group Treat Picnic! Complete a chore or brush teeth to earn more tokens!`,
        0,
        0,
        null,
        'shopping_basket'
      );
      return false;
    }

    hero.coins -= cost;
    Sound.picnicChime();
    Sound.snackMunch();

    const unlockedIds = hero.unlockedPetIds && hero.unlockedPetIds.length > 0
      ? hero.unlockedPetIds
      : [hero.activePetId || 1];

    unlockedIds.forEach(pId => {
      const s = this.ensurePetStats(pId, { hunger: 70, hygiene: 85, energy: 65, joy: 80 });
      s.hunger = Math.min(100, (s.hunger || 70) + 30);
      s.joy = Math.min(100, (s.joy || 80) + 25);
      s.energy = Math.min(100, (s.energy || 65) + 20);
      this.addPetCareXp(pId, 10);
    });

    this.addXP(25);
    confetti({
      particleCount: 80,
      spread: 90,
      origin: { y: 0.6 },
      colors: ['#2ecc71', '#f1c40f', '#e67e22', '#e74c3c', '#9b59b6']
    });

    this.logAction(
      `${hero.name} hosted a Sanctuary Group Treat Picnic!`,
      `All companions ate fresh fruit snacks: +30 Fullness, +25 Joy, +20 Energy & +20 Training XP!`
    );

    this.showReward(
      'Group Treat Picnic Time! 🧺🍎',
      `All ${unlockedIds.length} companion(s) gathered at the picnic clearing! Everyone gained +20 Training XP ⚡ and full bellies!`,
      0,
      25,
      null,
      'restaurant'
    );

    this.saveState();
    return true;
  },

  feedSinglePet(petId) {
    const id = petId || this.state.selectedHero?.activePetId || 1;
    const hero = this.state.selectedHero;
    const cost = 5;

    if (hero.coins < cost) {
      Sound.hit();
      this.showReward(
        'Need 5 Habit Tokens! 🍎',
        `You need 5 Tokens 🪙 for a crunchy snack treat! Complete a chore to earn tokens!`,
        0,
        0,
        null,
        'nutrition'
      );
      return false;
    }

    hero.coins -= cost;
    const stats = this.ensurePetStats(id, { hunger: 70, hygiene: 85, energy: 65, joy: 80 });
    stats.hunger = Math.min(100, (stats.hunger || 70) + 25);
    stats.joy = Math.min(100, (stats.joy || 80) + 15);
    stats.energy = Math.min(100, (stats.energy || 65) + 10);
    this.addPetCareXp(id, 5);
    this.addXP(10);

    Sound.snackMunch();
    Sound.chirp();
    confetti({
      particleCount: 35,
      spread: 50,
      origin: { y: 0.7 }
    });

    const pet = this.state.pets.find(p => p.id === id) || PETS_DATABASE.find(p => p.id === id);
    this.logAction(
      `${hero.name} fed ${pet?.name || 'companion'} a snack`,
      `+25 Fullness, +15 Joy, +10 Training XP ⚡`
    );

    this.saveState();
    return true;
  },

  petHugPet(petId) {
    const id = petId || this.state.selectedHero?.activePetId || 1;
    const stats = this.ensurePetStats(id);
    stats.joy = Math.min(100, (stats.joy || 80) + 20);
    stats.energy = Math.min(100, (stats.energy || 65) + 10);
    this.addPetCareXp(id, 5);
    this.addXP(15);
    Sound.boing();
    Sound.chirp();
    this.saveState();
  },

  setActiveCompanion(petId) {
    this.setActivePet(petId);
  },

  awardTaskCareSynergy(taskId, type = 'chore') {
    const activePet = this.getActivePet();
    if (!activePet || !activePet.id) return;
    const petId = activePet.id;
    const sparkAmount = type === 'ar_battle' ? 10 : 15;
    this.addPetCareXp(petId, sparkAmount);

    const stats = this.ensurePetStats(petId);
    stats.joy = Math.min(100, (stats.joy || 80) + 5);
    stats.energy = Math.min(100, (stats.energy || 70) + 5);
    this.applyChoreTurboBoost(15, taskId);
    this.saveState();
  },

  bathPetProgress(amount = 20, petId) {
    const id = String(petId || this.state.selectedHero?.activePetId || '1');
    const stats = this.ensurePetStats(id, { hunger: 75, hygiene: 60, energy: 65, joy: 85 });
    stats.hygiene = Math.min(100, (stats.hygiene || 60) + amount);

    // Sync with Pet Sanctuary state
    const sanct = this.getPetSanctuaryState();
    if (!sanct.petNeedsMap[id]) {
      sanct.petNeedsMap[id] = { hunger: stats.hunger, hygiene: stats.hygiene, joy: stats.joy, energy: stats.energy };
    } else {
      sanct.petNeedsMap[id].hygiene = stats.hygiene;
    }
    this.touchPetNeeds(sanct, id);

    this.saveState();
  },

  completePetBathReward(petId) {
    const id = String(petId || this.state.selectedHero?.activePetId || '1');
    const stats = this.ensurePetStats(id, { hunger: 75, hygiene: 60, energy: 65, joy: 85 });
    const activePet = this.getActivePet();

    stats.hygiene = 100;
    stats.joy = 100;

    // Sync with Pet Sanctuary state
    const sanct = this.getPetSanctuaryState();
    if (!sanct.petNeedsMap[id]) {
      sanct.petNeedsMap[id] = { hunger: stats.hunger, hygiene: 100, joy: 100, energy: stats.energy };
    } else {
      sanct.petNeedsMap[id].hygiene = 100;
      sanct.petNeedsMap[id].joy = 100;
    }
    this.touchPetNeeds(sanct, id);

    if (!this.state.selectedHero) this.state.selectedHero = {};
    this.state.selectedHero.coins = (this.state.selectedHero.coins || 0) + 25;
    this.addXP(35);
    Sound.sparkle();
    Sound.coin();
    Sound.fanfare();
    confetti({
      particleCount: 80,
      spread: 90,
      origin: { y: 0.6 },
      colors: ['#2ecc71', '#3498db', '#f1c40f', '#00d2d3']
    });

    this.logAction(
      `${this.state.selectedHero?.name || 'Hero'} washed and blow-dried ${activePet.name}`,
      `+25 Tokens 🪙 & +35 XP awarded! Pet is 100% clean and fluffy warm.`
    );

    this.showReward(
      'Sparkling Squeaky Clean & Fluffy!',
      `You fully washed and blow-dried ${activePet.name}!\n🪙 +25 Habit Tokens auto-added to your wallet!\n⭐ +35 Adventure XP!`,
      25,
      35,
      activePet.avatar || activePet.image,
      'bathtub'
    );
    this.saveState();
  },

  openPetSelectionModal(type = 'starter') {
    this.state.petSelectionModal = { isOpen: true, type };
    this.notify();
  },

  closePetSelectionModal() {
    this.state.petSelectionModal = { isOpen: false, type: null };
    this.notify();
  },

  choosePet(petId, type = 'starter') {
    const pId = String(petId);
    const hero = this.state.heroes.find(h => h.id === this.state.selectedHero.id) || this.state.selectedHero;
    if (!hero.unlockedPetIds) hero.unlockedPetIds = [];
    hero.unlockedPetIds = hero.unlockedPetIds.map(String);

    const isAlreadyUnlocked = hero.unlockedPetIds.includes(pId);
    if (!isAlreadyUnlocked) {
      hero.unlockedPetIds.push(pId);
    }
    hero.activePetId = pId;

    if (type === 'starter') {
      hero.hasChosenStarterPet = true;
      hero.habitatSlots = Math.max(1, hero.habitatSlots || 1);
    } else if (type === 'second_pet') {
      hero.habitatSlots = Math.max(2, hero.habitatSlots || 2);
    } else if (type === 'third_pet') {
      hero.habitatSlots = Math.max(3, hero.habitatSlots || 3);
    }

    this.state.selectedHero.activePetId = pId;
    this.state.selectedHero.unlockedPetIds = [...hero.unlockedPetIds];
    this.state.selectedHero.hasChosenStarterPet = true;
    this.state.selectedHero.habitatSlots = hero.habitatSlots;

    const heroIdx = this.state.heroes.findIndex(h => h.id === hero.id);
    if (heroIdx !== -1) {
      this.state.heroes[heroIdx].activePetId = pId;
      this.state.heroes[heroIdx].unlockedPetIds = [...hero.unlockedPetIds];
      this.state.heroes[heroIdx].hasChosenStarterPet = true;
      this.state.heroes[heroIdx].habitatSlots = hero.habitatSlots;
    }

    this.closePetSelectionModal();
    this.saveState();

    // Mystery Surprise Unboxing: Pet arrives in a Glowing Mystic Egg only for new milestone unlocks!
    if (type !== 'switch' && !isAlreadyUnlocked) {
      const allPets = this.state.pets || PETS_DATABASE;
      const pet = allPets.find(p => String(p.id) === pId || p.key === pId) || getPetById(pId) || PETS_DATABASE[0];
      this.openMysterySurprise({
        type: 'egg',
        title: `${pet?.name || 'Companion'} Hatched!`,
        image: pet?.avatar,
        icon: 'egg',
        desc: `Welcome ${pet?.name || 'your pet'}! They start at Stage 1 (Mystic Hatchling). Complete habits and brush to evolve together!`,
        category: 'Pet Companion',
        coinsEarned: 50,
        xpEarned: 35
      });
    } else {
      Sound.fanfare();
      try {
        confetti({ particleCount: 50, spread: 60, origin: { y: 0.6 } });
      } catch {}
      this.notify();
    }
  },

  buyHabitatSlot() {
    const hero = this.state.heroes.find(h => h.id === this.state.selectedHero.id) || this.state.selectedHero;
    const currentSlots = hero.habitatSlots || Math.max(1, hero.unlockedPetIds?.length || 1);
    const cost = 250;

    if (this.state.selectedHero.coins < cost) {
      alert(`You need ${cost} Habit Coins (🪙) to unlock a new Habitat Slot! Complete your daily habits and routines to earn more coins.`);
      return false;
    }

    this.state.selectedHero.coins -= cost;
    hero.coins = this.state.selectedHero.coins;
    hero.habitatSlots = currentSlots + 1;
    this.state.selectedHero.habitatSlots = hero.habitatSlots;

    Sound.fanfare();
    confetti({ particleCount: 90, spread: 80, origin: { y: 0.5 } });
    this.showReward(
      'Habitat Slot Unlocked! 🏠',
      `You unlocked Habitat Slot #${hero.habitatSlots}! You can now adopt an additional companion into your sanctuary!`,
      0,
      0,
      null,
      'holiday_village'
    );
    this.saveState();
    return true;
  },

  adoptPetIntoSlot(petId) {
    const pId = String(petId);
    const hero = this.state.heroes.find(h => h.id === this.state.selectedHero.id) || this.state.selectedHero;
    if (!hero.unlockedPetIds) hero.unlockedPetIds = [];
    hero.unlockedPetIds = hero.unlockedPetIds.map(String);

    const currentSlots = hero.habitatSlots || 1;
    if (hero.unlockedPetIds.includes(pId)) {
      this.setActivePet(pId);
      return;
    }

    if (hero.unlockedPetIds.length >= currentSlots) {
      if (confirm(`Your Habitat Slots are full (${hero.unlockedPetIds.length}/${currentSlots})! Would you like to unlock a new Habitat Slot for 250 Habit Coins (🪙)?`)) {
        if (this.buyHabitatSlot()) {
          this.adoptPetIntoSlot(pId);
        }
      }
      return;
    }

    hero.unlockedPetIds.push(pId);
    this.state.selectedHero.unlockedPetIds = [...hero.unlockedPetIds];
    const heroIdx = this.state.heroes.findIndex(h => h.id === hero.id);
    if (heroIdx !== -1) {
      this.state.heroes[heroIdx].unlockedPetIds = [...hero.unlockedPetIds];
    }

    const allPets = this.state.pets || PETS_DATABASE;
    const pet = allPets.find(p => String(p.id) === pId || p.key === pId) || getPetById(pId) || PETS_DATABASE[0];
    Sound.fanfare();
    confetti({ particleCount: 100, spread: 80, origin: { y: 0.5 } });
    this.showReward(
      'New Companion Adopted! 🐾',
      `${pet?.name || 'Your new companion'} has moved into your Habitat at Stage 1!`,
      0,
      0,
      pet?.avatar,
      'pets'
    );
    this.setActivePet(pId);
    this.saveState();
  },

  // Feed a consumable snack from kid profile's inventory to the active pet
  feedPetConsumableSnack(snackId) {
    const hero = this.state.selectedHero;
    if (!hero) return { success: false, reason: 'No active hero' };
    if (!hero.consumables) hero.consumables = [];

    if (!Array.isArray(hero.consumables)) {
      const oldObj = hero.consumables || {};
      const oldKeys = Object.keys(oldObj);
      const arr = oldKeys.map(k => {
        const entry = oldObj[k];
        return typeof entry === 'object' && entry !== null ? { id: k, ...entry } : { id: k, servingsRemaining: entry };
      });
      oldKeys.forEach(k => { arr[k] = arr.find(x => x.id === k); });
      hero.consumables = arr;
    }

    const consumable = hero.consumables.find(c => c.id === snackId) || hero.consumables[snackId];
    if (!consumable) {
      Sound.deny();
      return { success: false, reason: 'Out of treats' };
    }

    let remaining = 0;
    if (typeof consumable === 'object' && consumable !== null) {
      remaining = consumable.servingsRemaining !== undefined ? consumable.servingsRemaining : 0;
    } else if (typeof consumable === 'number') {
      remaining = consumable;
    }

    if (remaining <= 0) {
      Sound.deny();
      this.showReward('Out of Treats!', 'No servings remaining for this snack! Buy more in the Hero Shop.', 0, 0, null, 'nutrition');
      return { success: false, reason: 'Out of treats' };
    }

    const newRemaining = Math.max(0, remaining - 1);
    if (typeof consumable === 'object' && consumable !== null) {
      consumable.servingsRemaining = newRemaining;
    }
    hero.consumables[snackId] = consumable;

    // When 0 servings remain, remove from active consumables
    if (newRemaining === 0) {
      hero.consumables = hero.consumables.filter(c => c.id !== snackId);
      delete hero.consumables[snackId];
    }

    const item = (this.state.digitalGear || []).find(g => g.id === snackId) ||
                 DIGITAL_REWARDS_CATALOG.find(g => g.id === snackId) ||
                 (typeof THREE_D_ASSETS !== 'undefined' ? THREE_D_ASSETS.find(g => g.id === snackId) : null);

    // Feed active pet
    const activePet = this.getActivePet() || { id: '1', name: 'Rex the T-Rex' };
    const pId = String(activePet.id);
    const stats = this.ensurePetStats(pId);
    stats.hunger = Math.min(100, (stats.hunger || 50) + 35);
    stats.joy = Math.min(100, (stats.joy || 50) + 20);
    stats.energy = Math.min(100, (stats.energy || 50) + 15);

    if (this.state.petSanctuary) {
      this.state.petSanctuary.hunger = Math.min(100, (this.state.petSanctuary.hunger || 50) + 35);
      this.state.petSanctuary.joy = Math.min(100, (this.state.petSanctuary.joy || 50) + 20);
      this.state.petSanctuary.energy = Math.min(100, (this.state.petSanctuary.energy || 50) + 15);
    }

    this.addPetXP(pId, 15);
    this.addXP(10);
    Sound.snackMunch();
    try {
      confetti({ particleCount: 30, spread: 45, origin: { y: 0.6 } });
    } catch {}

    const voiceMsg = item?.voiceLine || item?.defaultVoiceLine || `Munch munch! ${activePet.name} loved the ${item?.title || item?.name || 'snack'}! Super tasty!`;
    try {
      speakCompanion(voiceMsg);
    } catch {}

    this.showReward(
      'Yum! Snack Time! 🍎',
      `Fed ${item?.title || item?.name || 'treat'} to ${activePet.name}! (+35 Hunger, +20 Joy, +15 Energy)\n${newRemaining} servings remaining.`,
      0,
      0,
      item?.image || null,
      'nutrition'
    );

    this.syncSelectedHeroWithHeroes();
    this.saveState();
    return { success: true, servingsRemaining: newRemaining };
  },

  // Auto-Wake Rex in Easy Mode quests (parentSettings.rexAutoWake; older data: liveRex.autoListenInQuests).
  getRexAutoWake() {
    const v = this.state.parentSettings?.rexAutoWake;
    if (typeof v === 'boolean') return v;
    return this.state.liveRex?.autoListenInQuests !== false;
  },

  setRexAutoWake(enabled) {
    const on = Boolean(enabled);
    if (this.state.liveRex) this.state.liveRex = { ...this.state.liveRex, autoListenInQuests: on };
    this.updateParentSettings({ rexAutoWake: on });
  },

  toggleLiveRexModal(forceOpen) {
    if (!this.state.liveRex) {
      this.state.liveRex = { ...defaultState.liveRex };
    }
    this.state.liveRex.isOpen = typeof forceOpen === 'boolean' ? forceOpen : !this.state.liveRex.isOpen;
    this.notify();
  },

  setLiveRexState(partial, skipNotify = false) {
    if (!this.state.liveRex) {
      this.state.liveRex = { ...defaultState.liveRex };
    }
    this.state.liveRex = { ...this.state.liveRex, ...partial };
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('live-rex-state-update', { detail: this.state.liveRex }));
    }
    if (!skipNotify) {
      this.notify();
    }
  },

  setLiveRexApiKey(_key) {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('gemini_api_key');
    }
    if (this.state.liveRex) {
      delete this.state.liveRex.geminiApiKey;
    }
    this.saveState();
  },

  // Rex's voice persona is a household setting (parentSettings.rexVoice), read by
  // voiceService (Web Speech / previews) and geminiLiveService (Live voice name).
  setRexVoicePersona(voice) {
    const persona = getRexVoicePersona(voice);
    this.updateParentSettings({ rexVoice: persona.id });
    return persona;
  },

  getRexVoicePersona() {
    return getRexVoicePersona(this.state?.parentSettings?.rexVoice);
  },

  // Older name kept for existing callers.
  setLiveRexVoice(voice) {
    return this.setRexVoicePersona(voice);
  },

  getPetSanctuaryState() {
    // petSanctuary (pet bond levels, hunger/hygiene/joy/energy needs, eggs,
    // bath/picnic state) used to live ONLY in the single shared, household-
    // level this.state.petSanctuary -- so two kids who both owned the same
    // pet id would see and silently overwrite each other's bond XP and
    // needs bars. It's now tracked per-hero; this getter is the only place
    // that should ever touch petSanctuary, so every call site above reads
    // and writes through the currently selected hero's own copy.
    const defaults = () => ({
      activeDrawer: null,
      petBondMap: {
        '1': { level: 3, xp: 180, pearlyGleamUntil: 0 },
        '2': { level: 4, xp: 240, pearlyGleamUntil: 0 },
        'rex': { level: 4, xp: 240, pearlyGleamUntil: 0 },
        'sparky': { level: 3, xp: 180, pearlyGleamUntil: 0 }
      },
      petNeedsMap: {
        '1': { hunger: 85, hygiene: 80, joy: 90, energy: 90 },
        '2': { hunger: 90, hygiene: 85, joy: 95, energy: 90 },
        'rex': { hunger: 90, hygiene: 85, joy: 95, energy: 90 },
        'sparky': { hunger: 85, hygiene: 80, joy: 90, energy: 90 }
      },
      unhatchedEggs: [],
      hatchingEggModal: null,
      activeBathLather: 0,
      activePicnicSnack: null
    });
    const hero = this.state.selectedHero;
    if (!hero) {
      if (!this.state.petSanctuary) this.state.petSanctuary = defaults();
      return this.state.petSanctuary;
    }
    if (!hero.petSanctuary) {
      // Legacy data saved before per-hero tracking existed: migrate the
      // shared copy in once, then never again -- each hero's own copy
      // evolves independently from here on.
      hero.petSanctuary = this.state.petSanctuary ? { ...defaults(), ...this.state.petSanctuary } : defaults();
    }
    return hero.petSanctuary;
  },

  // Marks a pet's needs as freshly tended, resetting the decay clock used by
  // getPetNeedsWithDecay(). Called by every feed/bath/play/workout method
  // that already touches petNeedsMap, so the gentle decay always measures
  // from the most recent real care action.
  touchPetNeeds(sanct, petId) {
    if (!sanct.needsLastTendedAt) sanct.needsLastTendedAt = {};
    sanct.needsLastTendedAt[String(petId)] = Date.now();
  },

  // Read-only, gentle needs decay: the 4 pet-need meters (hunger/hygiene/
  // joy/energy) used to be flat values that, once filled, never needed
  // attention again. This computes a softened "current" view based on real
  // elapsed time since the pet was last tended (same offline-elapsed-time
  // pattern already used by claimExpeditionRewards -- a plain timestamp
  // diff, no setInterval loop) without ever mutating the stored values, and
  // never below a comfortable floor so a forgotten pet is never blocked
  // from anything it already earned -- only a nudge to go say hello.
  getPetNeedsWithDecay(petId) {
    const sanct = this.getPetSanctuaryState();
    const id = String(petId || this.getActivePet()?.id || '2');
    if (!sanct.petNeedsMap[id]) {
      sanct.petNeedsMap[id] = { hunger: 75, hygiene: 80, joy: 85, energy: 90 };
    }
    const raw = sanct.petNeedsMap[id];
    if (!sanct.needsLastTendedAt) sanct.needsLastTendedAt = {};
    if (!sanct.needsLastTendedAt[id]) {
      // First time this pet's needs have ever been read: treat "now" as
      // freshly tended so a pet that's simply never been visited doesn't
      // instantly look neglected.
      sanct.needsLastTendedAt[id] = Date.now();
      return { ...raw };
    }
    const hoursSinceTended = Math.max(0, (Date.now() - sanct.needsLastTendedAt[id]) / (60 * 60 * 1000));
    const DECAY_PER_HOUR = { hunger: 1.5, energy: 1, joy: 0.75, hygiene: 0.5 };
    const FLOOR = 35;
    const decayed = {};
    for (const stat of ['hunger', 'hygiene', 'joy', 'energy']) {
      const base = raw[stat] ?? 75;
      const lost = DECAY_PER_HOUR[stat] * hoursSinceTended;
      decayed[stat] = Math.max(FLOOR, Math.round(base - lost));
    }
    return decayed;
  },

  getPetBondState(petId = null) {
    const sanct = this.getPetSanctuaryState();
    const pId = String(petId || this.getActivePet()?.id || '2');
    if (!sanct.petBondMap[pId]) {
      sanct.petBondMap[pId] = { level: 1, xp: 0, pearlyGleamUntil: 0 };
    }
    const bond = sanct.petBondMap[pId];
    const bonus = getPetBondBonus(bond.level);
    const isPearly = (bond.pearlyGleamUntil || 0) > Date.now();
    return {
      ...bonus,
      currentXp: bond.xp,
      pearlyGleamActive: isPearly,
      isPearlyGleamActive: isPearly
    };
  },

  getPearlyGleamStatus(petId = null) {
    const bond = this.getPetBondState(petId);
    return bond.pearlyGleamActive;
  },

  openSanctuaryDrawer(drawerName) {
    const sanct = this.getPetSanctuaryState();
    sanct.activeDrawer = drawerName;
    if (typeof Sound?.tap === 'function') Sound.tap();
    this.notify();
  },

  closeSanctuaryDrawer() {
    const sanct = this.getPetSanctuaryState();
    sanct.activeDrawer = null;
    this.notify();
  },

  // Pet Economy: how many single-use portions of a treat this hero has in
  // stock (always Infinity-equivalent for the free fallback treat).
  // Every feedable item: the 4 built-in SANCTUARY_TREATS plus any
  // parent-published AI food packs.
  getAllFeedableTreats() {
    return [...SANCTUARY_TREATS, ...this.getParentCustomFood()];
  },

  getTreatStock(treatId) {
    const treat = this.getAllFeedableTreats().find(t => t.id === treatId);
    if (treat && treat.costCoins <= 0) return Infinity;
    if (!this.state.selectedHero?.consumables) return 0;
    const consumables = this.state.selectedHero.consumables;
    let entry = consumables[treatId];
    if (entry === undefined && Array.isArray(consumables)) {
      entry = consumables.find(c => c && c.id === treatId);
    }
    if (entry === undefined || entry === null) return 0;
    if (typeof entry === 'object') {
      return entry.servingsRemaining !== undefined ? (Number(entry.servingsRemaining) || 0) : 0;
    }
    if (typeof entry === 'number') {
      return isNaN(entry) ? 0 : entry;
    }
    const num = Number(entry);
    return isNaN(num) ? 0 : num;
  },

  // Buy a pack of a purchasable treat (grants quantityPerPurchase uses).
  buyTreatPack(treatId) {
    const treat = this.getAllFeedableTreats().find(t => t.id === treatId);
    if (!treat || treat.costCoins <= 0) return false;
    if ((this.state.selectedHero.coins || 0) < treat.costCoins) {
      if (typeof Sound?.hit === 'function') Sound.hit();
      this.showReward(
        'Need More Habit Coins! 🪙',
        `You need ${treat.costCoins} Habit Coins for a pack of ${treat.name}.`,
        0,
        0,
        null,
        'lock'
      );
      return false;
    }
    this.state.selectedHero.coins -= treat.costCoins;
    if (!this.state.selectedHero.consumables) this.state.selectedHero.consumables = {};
    const qty = treat.quantityPerPurchase || 1;
    this.state.selectedHero.consumables[treatId] = (this.state.selectedHero.consumables[treatId] || 0) + qty;
    if (typeof Sound?.fanfare === 'function') Sound.fanfare();
    this.showReward(
      'Treat Pack Purchased! 🛒',
      `You bought ${qty}x ${treat.name}! Feed your companions in the Sanctuary.`,
      0,
      0,
      null,
      'nutrition'
    );
    this.saveState();
    return true;
  },

  feedPetTreat(petId = null, treatId = 'crunchy_apple') {
    const sanct = this.getPetSanctuaryState();
    const pId = String(petId || this.getActivePet()?.id || '2');
    const treat = this.getAllFeedableTreats().find(t => t.id === treatId) || SANCTUARY_TREATS[0];

    // Consumable stock check (the free fallback treat has unlimited stock)
    const hero = this.state.selectedHero;
    if (treat.costCoins > 0) {
      if (!hero.consumables) hero.consumables = {};
      const stock = this.getTreatStock(treatId);
      if (stock <= 0) {
        if (typeof Sound?.hit === 'function') Sound.hit();
        this.showReward(
          'Out of Stock! 📦',
          `You're out of ${treat.name}! Buy another pack for ${treat.costCoins} Habit Coins.`,
          0,
          0,
          null,
          'nutrition'
        );
        return { success: false, message: 'Out of stock for this treat!' };
      }

      let entry = hero.consumables[treatId];
      if (entry === undefined && Array.isArray(hero.consumables)) {
        entry = hero.consumables.find(c => c && c.id === treatId);
      }

      if (typeof entry === 'object' && entry !== null) {
        if (typeof entry.servingsRemaining === 'number' && !isNaN(entry.servingsRemaining)) {
          entry.servingsRemaining--;
        } else {
          entry.servingsRemaining = Math.max(0, (Number(stock) || 1) - 1);
        }
        if (entry.servingsRemaining <= 0) {
          if (Array.isArray(hero.consumables)) {
            hero.consumables = hero.consumables.filter(c => c && c.id !== treatId);
          }
          delete hero.consumables[treatId];
        }
      } else {
        const count = typeof entry === 'number' && !isNaN(entry) ? entry : (Number(stock) || 0);
        hero.consumables[treatId] = Math.max(0, count - 1);
      }
    }

    // Refill hunger & energy
    if (!sanct.petNeedsMap[pId]) {
      sanct.petNeedsMap[pId] = { hunger: 70, hygiene: 80, joy: 80, energy: 80 };
    }
    const needs = sanct.petNeedsMap[pId];
    needs.hunger = Math.min(100, (needs.hunger || 70) + treat.hungerFill);
    needs.energy = Math.min(100, (needs.energy || 70) + treat.energyFill);
    needs.joy = Math.min(100, (needs.joy || 70) + treat.joyBoost);

    // Boost Bond XP (+20 XP)
    if (!sanct.petBondMap[pId]) {
      sanct.petBondMap[pId] = { level: 1, xp: 0, pearlyGleamUntil: 0 };
    }
    const bond = sanct.petBondMap[pId];
    bond.xp = (bond.xp || 0) + 20;
    const requiredXp = bond.level * 100;
    if (bond.xp >= requiredXp && bond.level < 10) {
      bond.level += 1;
      bond.xp -= requiredXp;
      if (typeof Sound?.fanfare === 'function') Sound.fanfare();
    } else {
      if (typeof Sound?.bloop === 'function') Sound.bloop();
    }

    sanct.activePicnicSnack = treat;
    this.touchPetNeeds(sanct, pId);
    this.ensurePetStats(pId);
    this.state.selectedHero.petStatsMap[pId] = {
      hunger: needs.hunger,
      hygiene: needs.hygiene,
      joy: needs.joy,
      energy: needs.energy
    };
    this.saveState();
    return { success: true, treat, needs, bond };
  },

  bathPetScrub(petId = null, scrubAmount = 15) {
    const sanct = this.getPetSanctuaryState();
    const pId = String(petId || this.getActivePet()?.id || '2');
    if (!sanct.petNeedsMap[pId]) {
      sanct.petNeedsMap[pId] = { hunger: 70, hygiene: 80, joy: 80, energy: 80 };
    }
    const needs = sanct.petNeedsMap[pId];
    needs.hygiene = Math.min(100, (needs.hygiene || 70) + scrubAmount);
    needs.joy = Math.min(100, (needs.joy || 70) + 10);

    // Boost Bond XP (+15 XP)
    if (!sanct.petBondMap[pId]) {
      sanct.petBondMap[pId] = { level: 1, xp: 0, pearlyGleamUntil: 0 };
    }
    const bond = sanct.petBondMap[pId];
    bond.xp = (bond.xp || 0) + 15;
    const requiredXp = bond.level * 100;
    if (bond.xp >= requiredXp && bond.level < 10) {
      bond.level += 1;
      bond.xp -= requiredXp;
      if (typeof Sound?.fanfare === 'function') Sound.fanfare();
    } else {
      if (typeof Sound?.sparkle === 'function') Sound.sparkle();
    }

    sanct.activeBathLather = Math.min(100, (sanct.activeBathLather || 0) + 20);
    this.touchPetNeeds(sanct, pId);
    this.ensurePetStats(pId);
    this.state.selectedHero.petStatsMap[pId] = {
      hunger: needs.hunger,
      hygiene: needs.hygiene,
      joy: needs.joy,
      energy: needs.energy
    };
    this.saveState();
    return { success: true, needs, bond };
  },

  equipPetForgeGear(petId, slot, gearItem) {
    const pId = String(petId || this.getActivePet()?.id || '1');
    const gearId = this._extractGearId(gearItem);
    return this.equipPetStudioGear(pId, slot, gearId);
  },

  addCustomAIPet(petConfig, deliveryMode = 'egg') {
    const petId = petConfig.id || ('ai_pet_' + Date.now());
    const newPet = {
      id: petId,
      name: petConfig.name || 'Starfire Companion',
      title: petConfig.title || 'The AI Guardian',
      element: petConfig.element || 'Starlight',
      color: petConfig.primaryColor || petConfig.color || '#2ecc71',
      accentColor: petConfig.accentColor || '#f39c12',
      archetype: petConfig.archetype || 'dragon',
      avatar: petConfig.avatar || makePetSvg('🐾', 'pet', petConfig.primaryColor || petConfig.color || '#2ecc71'),
      targetChildProfile: petConfig.targetChildProfile || 'all',
      craftedBy: petConfig.craftedBy || '',
      backstory: petConfig.backstory || 'Born from creative stardust in the Parent Studio.',
      habitBonus: petConfig.habitBonus || '+25% Coins on Daily Routine',
      assignedHabit: petConfig.assignedHabit || 'brush_teeth',
      modelUrl: petConfig.modelUrl || null,
      splineUrl: petConfig.splineUrl || null,
      isCustom: true,
      customVoiceLines: petConfig.customVoiceLines || []
    };

    this.state.customPets = mergeCustomPets(this.state.customPets, this.state.pets, [newPet]);
    this.state.pets = buildPetList(this.state.customPets);

    const sanct = this.getPetSanctuaryState();
    if (deliveryMode === 'egg' || deliveryMode === 'magic_egg') {
      sanct.unhatchedEggs.push({
        id: petConfig.id || ('egg_' + Date.now()),
        petId: newPet.id,
        petName: newPet.name,
        petColor: newPet.color,
        archetype: newPet.archetype,
        targetChildProfile: newPet.targetChildProfile,
        tapsRemaining: 3
      });
    } else {
      // Instant unlock for the chosen kid (or every kid), never just whoever is selected.
      const heroes = this.state.heroes || [];
      const targets = newPet.targetChildProfile && newPet.targetChildProfile !== 'all'
        ? heroes.filter(h => String(h.id) === String(newPet.targetChildProfile))
        : heroes;
      const selected = this.state.selectedHero;
      const unlockFor = targets.length ? [...targets] : [selected];
      // selectedHero is a separate copy that saveState() writes back over its
      // heroes entry, so the selected kid has to be unlocked there as well.
      if (selected && targets.some(h => h && String(h.id) === String(selected.id))) unlockFor.push(selected);
      unlockFor.forEach(h => {
        if (!h) return;
        if (!h.unlockedPetIds) h.unlockedPetIds = [];
        if (!h.unlockedPetIds.includes(newPet.id)) h.unlockedPetIds.push(newPet.id);
      });
    }

    this.saveState();
    return newPet;
  },

  hatchMagicEgg(eggId) {
    const sanct = this.getPetSanctuaryState();
    const eggIdx = (sanct.unhatchedEggs || []).findIndex(e => e.id === eggId);
    if (eggIdx === -1) return { success: false };

    const egg = sanct.unhatchedEggs[eggIdx];
    sanct.unhatchedEggs.splice(eggIdx, 1);

    // Unlock pet for hero
    if (!this.state.selectedHero.unlockedPetIds) this.state.selectedHero.unlockedPetIds = [];
    if (!this.state.selectedHero.unlockedPetIds.includes(egg.petId)) {
      this.state.selectedHero.unlockedPetIds.push(egg.petId);
    }
    this.state.selectedHero.activePetId = egg.petId;

    safeConfetti({
      particleCount: 150,
      spread: 120,
      origin: { y: 0.5 },
      colors: ['#2ecc71', '#00d2d3', '#f39c12', '#ffb961', '#ffffff']
    });

    if (typeof Sound?.fanfare === 'function') Sound.fanfare();
    speakCompanion(`Hooray! ${egg.petName} hatched from the Magic Egg! Welcome to our sanctuary!`);

    this.saveState();
    return { success: true, petId: egg.petId, petName: egg.petName };
  },

  getPetSparks(petId, heroId = null) {
    const targetHeroId = heroId || this.state.selectedHero?.id || 'hero_1';
    const selectedMatch = (this.state.selectedHero?.id === targetHeroId) ? this.state.selectedHero : null;
    const heroInArray = (this.state.heroes || []).find(h => h.id === targetHeroId);
    const hero = selectedMatch || heroInArray || this.state.selectedHero;
    const pId = String(petId || hero?.activePetId || '1');
    const partitionKey = `${targetHeroId}_${pId}`;

    if (hero?.petSparkMap?.[pId] !== undefined) {
      return Number(hero.petSparkMap[pId]) || 0;
    }
    if (this.state.petSparkMap?.[partitionKey] !== undefined) {
      return Number(this.state.petSparkMap[partitionKey]) || 0;
    }
    if (hero?.sparks !== undefined) {
      return Number(hero.sparks) || 0;
    }
    if (this.state.petSparkMap?.[pId] !== undefined) {
      return Number(this.state.petSparkMap[pId]) || 0;
    }
    return 0;
  },

  getActivePetSparks(heroId = null) {
    const targetHeroId = heroId || this.state.selectedHero?.id || 'hero_1';
    const selectedMatch = (this.state.selectedHero?.id === targetHeroId) ? this.state.selectedHero : null;
    const heroInArray = (this.state.heroes || []).find(h => h.id === targetHeroId);
    const hero = selectedMatch || heroInArray || this.state.selectedHero;
    const petId = String(hero?.activePetId || '1');
    return this.getPetSparks(petId, targetHeroId);
  },

  addPetSparks(petId, amount = 15, heroId = null, skipSave = false) {
    const targetHeroId = heroId || this.state.selectedHero?.id || 'hero_1';
    const selectedMatch = (this.state.selectedHero?.id === targetHeroId) ? this.state.selectedHero : null;
    const heroInArray = (this.state.heroes || []).find(h => h.id === targetHeroId);
    const hero = selectedMatch || heroInArray || this.state.selectedHero;
    const pId = String(petId || hero?.activePetId || '1');
    const partitionKey = `${targetHeroId}_${pId}`;

    if (!this.state.petSparkMap) this.state.petSparkMap = {};
    if (hero && !hero.petSparkMap) hero.petSparkMap = {};

    const current = this.getPetSparks(pId, targetHeroId);
    const next = current + amount;

    this.state.petSparkMap[partitionKey] = next;
    this.state.petSparkMap[pId] = next;
    [hero, heroInArray, selectedMatch].forEach((target) => {
      if (!target) return;
      if (!target.petSparkMap) target.petSparkMap = {};
      target.petSparkMap[pId] = next;
      target.sparks = next;
      target.evolutionSparks = next;
    });
    if (typeof this.addPetCareXp === 'function') {
      this.addPetCareXp(pId, amount, skipSave);
    }
    if (!skipSave) {
      this.saveState();
    }
    return next;
  },

  deductPetSparks(petId, amount = 100, heroId = null, skipSave = false) {
    const targetHeroId = heroId || this.state.selectedHero?.id || 'hero_1';
    const selectedMatch = (this.state.selectedHero?.id === targetHeroId) ? this.state.selectedHero : null;
    const heroInArray = (this.state.heroes || []).find(h => h.id === targetHeroId);
    const hero = selectedMatch || heroInArray || this.state.selectedHero;
    const pId = String(petId || hero?.activePetId || '1');
    const partitionKey = `${targetHeroId}_${pId}`;

    if (!this.state.petSparkMap) this.state.petSparkMap = {};
    if (hero && !hero.petSparkMap) hero.petSparkMap = {};

    const current = this.getPetSparks(pId, targetHeroId);
    const next = Math.max(0, current - amount);

    this.state.petSparkMap[partitionKey] = next;
    this.state.petSparkMap[pId] = next;
    [hero, heroInArray, selectedMatch].forEach((target) => {
      if (!target) return;
      if (!target.petSparkMap) target.petSparkMap = {};
      target.petSparkMap[pId] = next;
      target.sparks = next;
      target.evolutionSparks = next;
    });
    if (!skipSave) {
      this.saveState();
    }
    return next;
  },

  addEvolutionSparks(petId, amount = 15) {
    return this.addPetSparks(petId, amount);
  },

  getWorkoutStreak() {
    const hero = this.state.selectedHero;
    if (!hero) return { currentStreak: 0, lastDate: null, stamps: [false, false, false, false, false, false, false] };
    if (!hero.workoutStreakData) {
      hero.workoutStreakData = {
        currentStreak: 0,
        lastDate: null,
        stamps: [false, false, false, false, false, false, false]
      };
    }
    return hero.workoutStreakData;
  },

  boostPetJoy(petId) {
    const id = String(petId || this.state.selectedHero?.activePetId || '1');
    const stats = this.ensurePetStats(id);
    stats.joy = 100;
    stats.energy = Math.max(20, (stats.energy || 80) - 10);
    const hero = this.state.selectedHero;
    if (hero) {
      if (!hero.petNeedsMap) hero.petNeedsMap = {};
      if (!hero.petNeedsMap[id]) hero.petNeedsMap[id] = {};
      hero.petNeedsMap[id].joy = 100;
      hero.petNeedsMap[id].energy = stats.energy;
    }
    this.saveState();
    this.notify();
  },

  recordWorkoutCompletion(workoutId, xpAwarded = 50, coinsAwarded = 50, sparksAwarded = 15, meta = {}) {
    const hero = this.state.selectedHero;
    const petId = hero?.activePetId || '1';

    // 1. Award Sparks, XP, and Coins
    this.addPetSparks(petId, sparksAwarded);
    this.addPetTrainingXp(petId, xpAwarded);
    this.addCoins(coinsAwarded);

    // 2. Boost Pet Joy to 100%
    this.boostPetJoy(petId);

    // 3. Update 7-Day Workout Streak Stamp Card using local calendar dates so lastDate matches getDay()
    const formatLocalDate = (d) => {
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    };
    const now = new Date();
    const streakData = this.getWorkoutStreak();
    const todayStr = formatLocalDate(now);
    if (streakData.lastDate !== todayStr) {
      const yesterdayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
      const yesterdayStr = formatLocalDate(yesterdayDate);
      if (streakData.lastDate === yesterdayStr) {
        streakData.currentStreak = (streakData.currentStreak || 0) + 1;
      } else {
        streakData.currentStreak = 1;
      }
      streakData.lastDate = todayStr;
      const dayIdx = now.getDay(); // 0-6 (Sun-Sat)
      if (streakData.stamps && streakData.stamps.length === 7) {
        streakData.stamps[dayIdx] = true;
      }
    }

    // 4. Append per-hero movement session & task completion logs (without pendingApprovals)
    const isCircuit = workoutId === 'circuit_full';
    const workoutInfo = isCircuit ? null : getWorkoutById(workoutId);
    const rawDurationSec = Number(meta?.durationSeconds);
    const durationSeconds = Number.isFinite(rawDurationSec) && rawDurationSec > 0
      ? rawDurationSec
      : (isCircuit ? 480 : 60);
    const rawDurationMin = Number(meta?.durationMinutes);
    const durationMinutes = Number.isFinite(rawDurationMin) && rawDurationMin > 0
      ? rawDurationMin
      : Math.max(1, Math.round(durationSeconds / 60));
    const workoutTitle = meta?.title
      || (isCircuit ? `${durationMinutes}-Min Dino Circuit` : (workoutInfo?.name || 'Dino Workout'));
    const posesCompleted = Number.isFinite(Number(meta?.movesCompleted)) && Number(meta.movesCompleted) > 0
      ? Number(meta.movesCompleted)
      : (isCircuit ? 8 : 1);

    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    const dateString = now.toLocaleDateString();
    const timeString = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const heroId = hero?.id || null;
    const heroName = hero?.name || 'Little Hero';

    if (!Array.isArray(this.state.movementSessionHistory)) {
      this.state.movementSessionHistory = [];
    }
    this.state.movementSessionHistory.unshift({
      id: generateId('move_', 6),
      heroId,
      routineId: workoutId,
      title: workoutTitle,
      category: 'gross_motor',
      badge: isCircuit ? '🦖 Dino Circuit' : `🦖 ${workoutInfo?.coachName || 'Dino'} Workout`,
      durationMinutes,
      durationSeconds,
      durationTier: meta?.tier || null,
      posesCompleted,
      feverBursts: 0,
      pediatricMarker: workoutInfo?.targetMuscles || 'Gross Motor Strength & Coordination',
      timestamp: nowMs,
      dateIso: nowIso,
      dateString,
      timeString
    });
    if (this.state.movementSessionHistory.length > 100) {
      this.state.movementSessionHistory.pop();
    }

    if (!Array.isArray(this.state.taskCompletionLogs)) {
      this.state.taskCompletionLogs = [];
    }
    this.state.taskCompletionLogs.unshift({
      id: generateId('dino_log_', 6),
      taskId: workoutId,
      taskTitle: workoutTitle,
      zone: 'Gross Motor & Dance Party',
      category: 'gross_motor',
      pediatricMarker: workoutInfo?.targetMuscles || 'Gross Motor Strength & Coordination',
      durationMinutes,
      durationSeconds,
      posesCompleted,
      feverBursts: 0,
      heroId,
      heroName,
      completedAt: nowIso,
      timestamp: nowMs,
      dateString,
      timeString,
      coinsAwarded,
      pointsAwarded: 0,
      xpAwarded,
      sparksAwarded,
      status: 'approved',
      approvedAt: nowIso,
      rejectedAt: null
    });
    if (this.state.taskCompletionLogs.length > 200) {
      this.state.taskCompletionLogs.pop();
    }
    this.markDomainDirty('task_logs');

    this.saveState();
    return streakData;
  },

  syncHabitPetCare(habitId, type = 'habit', petId = null, awardSparks = true, skipSave = false) {
    const activePet = this.getActivePet();
    const pId = String(petId || activePet?.id || '2');
    const sanct = this.getPetSanctuaryState();

    // 1. Award +15 Evolution Sparks (if not already awarded by caller)
    if (awardSparks) {
      this.addPetSparks(pId, 15, null, skipSave);
    }

    // 2. Award +35 Bond XP
    if (!sanct.petBondMap[pId]) {
      sanct.petBondMap[pId] = { level: 1, xp: 0, pearlyGleamUntil: 0 };
    }
    const bond = sanct.petBondMap[pId];
    bond.xp = (bond.xp || 0) + 35;
    const requiredXp = bond.level * 100;
    if (bond.xp >= requiredXp && bond.level < 10) {
      bond.level += 1;
      bond.xp -= requiredXp;
    }

    // 3. Activate 24h Pearly Gleam
    bond.pearlyGleamUntil = Date.now() + (24 * 60 * 60 * 1000);

    if (!skipSave) {
      this.saveState();
    }
    return { sparksAwarded: awardSparks ? 15 : 0, bondXpAwarded: 35, pearlyGleam: true };
  },

  // --- Companion Preset Phrases CRUD & Zero-Lag Shuffle Rotation ---
  getCompanionPhrases() {
    if (!this.state.parentSettings || typeof this.state.parentSettings !== 'object') {
      this.state.parentSettings = { ...defaultState.parentSettings };
    }
    if (!Array.isArray(this.state.parentSettings.companionPhrases) || this.state.parentSettings.companionPhrases.length === 0) {
      this.state.parentSettings.companionPhrases = DEFAULT_COMPANION_PHRASES.map(p => ({ ...p }));
    }
    return this.state.parentSettings.companionPhrases;
  },

  addCompanionPhrase(text, category = 'custom') {
    const cleaned = String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_COMPANION_PHRASE_LENGTH);
    if (!cleaned) return null;
    const phrases = this.getCompanionPhrases();
    if (phrases.length >= MAX_COMPANION_PHRASES) return null;
    const newPhrase = {
      id: generateId('cp_', 8),
      category: category || 'custom',
      text: cleaned
    };
    phrases.unshift(newPhrase);
    this.saveState();
    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('companion-phrases-updated', {
          detail: { phrases: [cleaned], petId: this.getActivePet?.()?.id || 'rex' }
        }));
      } catch {}
    }
    return newPhrase;
  },

  updateCompanionPhrase(phraseId, newTextOrPatch, category) {
    const rawText = (newTextOrPatch && typeof newTextOrPatch === 'object')
      ? newTextOrPatch.text
      : newTextOrPatch;
    const rawCategory = (newTextOrPatch && typeof newTextOrPatch === 'object')
      ? newTextOrPatch.category
      : category;
    const cleaned = String(rawText || '').replace(/\s+/g, ' ').trim().slice(0, MAX_COMPANION_PHRASE_LENGTH);
    if (!phraseId || !cleaned) return false;
    const phrases = this.getCompanionPhrases();
    const target = phrases.find(p => p.id === phraseId);
    if (!target) return false;
    target.text = cleaned;
    if (rawCategory && typeof rawCategory === 'string') {
      target.category = rawCategory.trim();
    }
    this.saveState();
    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('companion-phrases-updated', {
          detail: { phrases: [cleaned], petId: this.getActivePet?.()?.id || 'rex' }
        }));
      } catch {}
    }
    return true;
  },

  deleteCompanionPhrase(phraseId) {
    const phrases = this.getCompanionPhrases();
    if (phrases.length <= 1) return false; // Always keep at least 1 phrase
    const next = phrases.filter(p => p.id !== phraseId);
    if (next.length === phrases.length) return false;
    this.state.parentSettings.companionPhrases = next;
    this.saveState();
    return true;
  },

  resetCompanionPhrasesToDefault() {
    if (!this.state.parentSettings || typeof this.state.parentSettings !== 'object') {
      this.state.parentSettings = { ...defaultState.parentSettings };
    }
    this.state.parentSettings.companionPhrases = DEFAULT_COMPANION_PHRASES.map(p => ({ ...p }));
    this._recentCompanionPhraseIds = [];
    this.saveState();
    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('companion-phrases-updated', {
          detail: {
            phrases: this.state.parentSettings.companionPhrases.map(p => p.text),
            petId: this.getActivePet?.()?.id || 'rex'
          }
        }));
      } catch {}
    }
    return this.state.parentSettings.companionPhrases;
  },

  pickRandomCompanionPhrase() {
    const phrases = this.getCompanionPhrases();
    if (phrases.length === 0) {
      return { id: 'cp_fallback', text: 'Rawr! You are doing an amazing job today, Little Hero!' };
    }
    if (phrases.length === 1) return phrases[0];

    if (!Array.isArray(this._recentCompanionPhraseIds)) {
      this._recentCompanionPhraseIds = [];
    }
    const maxRecent = Math.min(8, Math.floor(phrases.length / 2));
    const candidates = phrases.filter(p => !this._recentCompanionPhraseIds.includes(p.id));
    const pool = candidates.length > 0 ? candidates : phrases;
    const chosen = pool[Math.floor(Math.random() * pool.length)];

    this._recentCompanionPhraseIds.push(chosen.id);
    if (this._recentCompanionPhraseIds.length > maxRecent) {
      this._recentCompanionPhraseIds.shift();
    }
    return chosen;
  }
};

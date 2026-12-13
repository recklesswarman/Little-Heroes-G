import { Sound } from '../../audio/sfx.js';
import confetti from 'canvas-confetti';
import { walletService, isLegacyLedger } from '../../services/walletService.js';
import { generate3DIcon } from '../../utils/graphicsGenerator.js';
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
import { getStarterPenToy } from '../../data/penToys.js';
import { PET_GEAR_CATALOG, calculateActiveGearBuffs, formatStatBonusName, normalizeGearSlot, getGearHaloStyle } from '../../data/petGearStudioData.js';
import { speakCompanion } from '../../services/voiceService.js';
import { secureRandomHex, secureRandomInteger } from '../../utils/secureRandom.js';
import { firebaseAI } from '../../services/firebaseAILogicService.js';
import { dayKey } from '../../../shared/familyInsights.js';
import { DIGITAL_REWARDS_CATALOG } from '../../data/digitalRewardsCatalog.js';
import { THREE_D_ASSETS } from '../../data/threeDAssetCatalog.js';
import {
  getLocalCalendarDateKey,
  defaultState
} from './shared.js';

export const rewardsAndShopSlice = {
  // 2. ADD NEW REAL-LIFE REWARD (Parent Portal)
  addNewRealLifeReward(rewardData) {
    const newId = 'reward_' + Date.now();
    const iconName = rewardData.icon || 'card_giftcard';
    const category = rewardData.category || 'Experience';
    const colorTheme = category === 'Treat' ? 'yellow' : category === 'Outing' ? 'green' : 'orange';
    const generatedGraphic = generate3DIcon(iconName, colorTheme, rewardData.title.slice(0, 14));

    const newReward = {
      id: newId,
      title: rewardData.title,
      costPoints: parseInt(rewardData.costPoints) || 50,
      category: category,
      image: generatedGraphic,
      icon: iconName,
      desc: rewardData.desc || 'Custom parent-created privilege.'
    };

    this.state.realLifeRewards.push(newReward);
    this.logAction(`Parent created real-life reward: '${newReward.title}'`, `Cost: ${newReward.costPoints} Points ⭐`);
    Sound.fanfare();
    confetti({ particleCount: 70, spread: 80 });
    this.showReward(
      'Reward Added to Shop!',
      `"${newReward.title}" is now available in the Hero Shop for ${newReward.costPoints} Points ⭐!`,
      0,
      0,
      newReward.image,
      newReward.icon
    );
    this.saveState();
  },

  deleteRealLifeReward(rewardId) {
    this.state.realLifeRewards = this.state.realLifeRewards.filter(r => r.id !== rewardId);
    this.state.pendingApprovals = this.state.pendingApprovals.filter(r => r.rewardId !== rewardId);
    Sound.click();
    this.saveState();
  },

  // 3. EDIT PRICING & INVENTORY FOR ALL ITEMS (Parent Portal)
  updateAllPricing(realLifeMap, digitalMap, themesMap = {}, statBonusMap = {}, foodSettingsMap = {}) {
    // Update real life reward points costs
    this.state.realLifeRewards.forEach(r => {
      if (realLifeMap[r.id] !== undefined) {
        r.costPoints = Math.max(1, parseInt(realLifeMap[r.id]) || r.costPoints);
      }
    });

    // Update digital gear token costs and stat bonus percentages & food settings
    this.state.digitalGear.forEach(g => {
      if (digitalMap[g.id] !== undefined) {
        g.costCoins = Math.max(1, parseInt(digitalMap[g.id]) || g.costCoins);
      }
      if (statBonusMap[g.id] !== undefined) {
        if (typeof statBonusMap[g.id] === 'object') {
          g.statBonusPercent = Math.max(0, parseInt(statBonusMap[g.id].percent) || 0);
          if (statBonusMap[g.id].type) {
            g.statBonusType = statBonusMap[g.id].type;
          }
        } else {
          g.statBonusPercent = Math.max(0, parseInt(statBonusMap[g.id]) || 0);
        }
      }
      if (foodSettingsMap && foodSettingsMap[g.id]) {
        if (foodSettingsMap[g.id].usageType) {
          g.usageType = foodSettingsMap[g.id].usageType;
        }
        if (foodSettingsMap[g.id].maxServings !== undefined) {
          g.maxServings = Math.max(1, parseInt(foodSettingsMap[g.id].maxServings) || 1);
        }
      }
    });

    // Update profile themes token costs
    if (this.state.profileThemes) {
      this.state.profileThemes.forEach(t => {
        if (themesMap[t.id] !== undefined) {
          t.costCoins = Math.max(1, parseInt(themesMap[t.id]) || t.costCoins);
        }
      });
    }

    this.logAction('Parent updated shop pricing & stat bonuses', 'Shop prices, stat bonus percentages, and food usage rules updated');
    Sound.fanfare();
    this.showReward('Pricing & Settings Updated!', 'All reward prices, stat bonus percentages, and food rules have been updated in the Hero Shop!', 0, 0, null, 'payments');
    this.saveState();
  },

  // 6. AI REWARD GENERATOR STUDIO WITH 3D GRAPHIC ENGINE
  async generateAIReward(name, type, description, costCoins) {
    try {
      const newItem = await firebaseAI.generateRewardItem(name, type, costCoins);
      if (description && description.trim()) {
        newItem.desc = description.trim();
      }

      if (type === 'theme') {
        const themeId = 'theme_' + Date.now();
        const customTheme = {
          id: themeId,
          name: newItem.title,
          desc: newItem.desc,
          costCoins: newItem.costCoins,
          primaryColor: newItem.colorTheme === 'blue' ? '#3498db' : newItem.colorTheme === 'yellow' ? '#f1c40f' : newItem.colorTheme === 'orange' ? '#e89300' : '#2ecc71',
          accentColor: newItem.colorTheme === 'blue' ? '#a3d3ff' : newItem.colorTheme === 'yellow' ? '#ffec85' : newItem.colorTheme === 'orange' ? '#ffb961' : '#54e98a',
          bgGradient: newItem.colorTheme === 'blue' 
            ? 'from-[#061826] via-[#0c2b42] to-[#030d14]'
            : newItem.colorTheme === 'yellow'
            ? 'from-[#2b2000] via-[#473600] to-[#140f00]'
            : newItem.colorTheme === 'orange'
            ? 'from-[#291700] via-[#4a2b00] to-[#120a00]'
            : 'from-[#081c15] via-[#0d281e] to-[#040e0b]',
          cardBorder: 'border-primary/50',
          badgeIcon: newItem.iconSymbol || 'palette',
          bannerPattern: '✨'
        };
        this.state.profileThemes.push(customTheme);
      }

      this.state.digitalGear.unshift(newItem);
      this.logAction(`Parent AI Studio generated new ${type}: '${newItem.title}'`, `Price: ${newItem.costCoins} Tokens 🪙`);
      Sound.fanfare();
      confetti({ particleCount: 80, spread: 90 });
      this.showReward(
        '✨ AI Item Published Live!',
        `"${newItem.title}" is now live in the Hero Shop for ${newItem.costCoins} Habit Tokens!`,
        0,
        0,
        newItem.image,
        'auto_awesome'
      );
      this.saveState();
    } catch (e) {
      console.warn("AI generation fallback:", e);
      const iconName = type === 'badge' ? 'military_tech' : type === 'weapon' ? 'colorize' : type === 'snack' ? 'nutrition' : type === 'theme' ? 'palette' : 'shield';
      const colorTheme = type === 'weapon' ? 'blue' : type === 'badge' ? 'yellow' : type === 'snack' ? 'orange' : 'green';
      const generatedGraphic = generate3DIcon(iconName, colorTheme, name.slice(0, 12));

      const newItem = {
        id: 'ai_' + Date.now(),
        title: name,
        desc: description || 'AI Generated custom digital reward created by Parent Admin.',
        category: type === 'gear' ? 'Avatar Gear' : type === 'badge' ? 'Badges' : type === 'weapon' ? 'Weapons' : type === 'theme' ? 'Profile Themes' : 'Snacks',
        costCoins: parseInt(costCoins) || 100,
        image: generatedGraphic,
        isNew: true
      };

      if (type === 'theme') {
        this.state.profileThemes.push({
          id: 'theme_' + Date.now(),
          name: name,
          desc: description,
          costCoins: parseInt(costCoins) || 250,
          primaryColor: '#2ecc71',
          accentColor: '#54e98a',
          bgGradient: 'from-[#081c15] via-[#0d281e] to-[#040e0b]',
          cardBorder: 'border-primary-container/50',
          badgeIcon: 'palette',
          bannerPattern: '🎨'
        });
      }

      this.state.digitalGear.unshift(newItem);
      this.showReward(
        '✨ AI Item Published Live!',
        `"${newItem.title}" is now live in the Hero Shop for ${newItem.costCoins} Habit Tokens!`,
        0,
        0,
        newItem.image,
        'auto_awesome'
      );
      this.saveState();
    }
  },

  getPendingGiftCrates() {
    return this.state.pendingGiftCrates || [];
  },

  getPendingBounties() {
    return this.state.pendingBounties || [];
  },

  /** True when this hero has already opened the crate (a crate for "all kids" is opened once per kid). */
  isGiftCrateOpenFor(crate, heroId) {
    if (!crate) return true;
    if (Array.isArray(crate.openedByHeroIds)) return crate.openedByHeroIds.includes(heroId);
    return Boolean(crate.unboxed); // crates made before per-kid tracking
  },

  /** Unopened gift crates this hero should see (their own, or ones for all kids). */
  getGiftCratesForHero(heroId) {
    const id = heroId || this.state.selectedHero?.id || 'hero_1';
    return (this.state.pendingGiftCrates || []).filter((c) =>
      (!c.targetChildProfile || c.targetChildProfile === 'all' || c.targetChildProfile === id) &&
      !this.isGiftCrateOpenFor(c, id)
    );
  },

  /**
   * Put a parent-crafted item into ONE kid's hands. Used when they open a gift crate or finish a bounty.
   * Weapons go in that kid's inventory (and are equipped), pet gear goes on that kid's active pet,
   * furniture unlocks in the shared Hero HQ. Never touches another kid.
   */
  grantStudioItemToHero(item, category, heroId) {
    if (!item || !item.id) return false;
    const id = heroId || this.state.selectedHero?.id;
    if (!id) return false;
    const targets = [];
    const listed = (this.state.heroes || []).find((h) => h.id === id);
    if (listed) targets.push(listed);
    if (this.state.selectedHero && this.state.selectedHero.id === id && !targets.includes(this.state.selectedHero)) {
      targets.push(this.state.selectedHero);
    }
    const kind = String(item.category || '').toLowerCase() === 'weapons' ? 'weapon' : (category || 'gear');

    if (kind === 'weapon') {
      targets.forEach((h) => {
        if (!h.inventory) h.inventory = ['laser_toothbrush'];
        if (!h.inventory.includes(item.id)) h.inventory.push(item.id);
        h.equippedWeapon = item.id;
      });
    } else if (kind === 'gear' && item.socket) {
      const norm = normalizeGearSlot(item.socket);
      const petId = (listed || this.state.selectedHero || {}).activePetId || 1;
      if (!this.state.equippedPetGearMap) this.state.equippedPetGearMap = {};
      const entry = this.state.equippedPetGearMap[petId] || { masks: null, capes: null, armor: null, boots: null };
      entry[norm] = item.id;
      if (norm === 'masks') entry.head = item.id;
      if (norm === 'capes') entry.back = item.id;
      if (norm === 'armor') entry.chest = item.id;
      if (norm === 'boots') entry.feet = item.id;
      this.state.equippedPetGearMap[petId] = entry;
      targets.forEach((h) => {
        if (!h.equippedPetGearMap) h.equippedPetGearMap = {};
        h.equippedPetGearMap[petId] = { ...entry };
      });
    } else if (kind === 'furniture') {
      if (!this.state.heroHQ) this.state.heroHQ = { unlockedFurnitureIds: [], furnitureOwners: {} };
      if (!this.state.heroHQ.unlockedFurnitureIds) this.state.heroHQ.unlockedFurnitureIds = [];
      if (!this.state.heroHQ.unlockedFurnitureIds.includes(item.id)) this.state.heroHQ.unlockedFurnitureIds.push(item.id);
      this._recordFurnitureOwner(item.id, id);
    }

    // Mark the canonical copies as owned too.
    ['parentCustomWeapons', 'parentCustomGear', 'parentCustomFurniture'].forEach((key) => {
      const hit = (this.state[key] || []).find((x) => x.id === item.id);
      if (hit) hit.unlocked = true;
    });
    Object.values(PET_GEAR_CATALOG || {}).forEach((list) => {
      (Array.isArray(list) ? list : []).forEach((g) => { if (g && g.id === item.id) g.unlocked = true; });
    });
    item.unlocked = true;
    this.syncSelectedHeroWithHeroes();
    return true;
  },

  /** A kid opens a gift crate: the item lands with THAT kid only. */
  openGiftCrate(crateId, heroId) {
    const crate = (this.state.pendingGiftCrates || []).find((c) => c.id === crateId);
    if (!crate) return null;
    const id = heroId || this.state.selectedHero?.id || 'hero_1';
    if (!Array.isArray(crate.openedByHeroIds)) crate.openedByHeroIds = crate.unboxed ? [id] : [];
    if (!crate.openedByHeroIds.includes(id)) {
      crate.openedByHeroIds.push(id);
      this.grantStudioItemToHero(crate.item, crate.category, id);
    }
    crate.isOpened = true;
    const everyone = (this.state.heroes || []).map((h) => h.id);
    const forAll = !crate.targetChildProfile || crate.targetChildProfile === 'all';
    crate.unboxed = forAll ? (everyone.length > 0 && everyone.every((h) => crate.openedByHeroIds.includes(h))) : true;
    this.saveState();
    return crate;
  },

  checkAndAwardHabitBounties(habitId, currentHero) {
    if (!this.state.pendingBounties || !this.state.pendingBounties.length) return;
    const heroId = currentHero?.id || 'hero_1';
    const dayKey = getLocalCalendarDateKey();

    for (let i = this.state.pendingBounties.length - 1; i >= 0; i--) {
      const b = this.state.pendingBounties[i];
      if (b.targetChildProfile && b.targetChildProfile !== 'all' && b.targetChildProfile !== heroId) continue;
      const isHabitMatch = !b.habitId || b.habitId === 'any' || b.habitId === habitId ||
        (b.habitId === 'brush_teeth' && (habitId === 'brush_teeth_am' || habitId === 'brush_teeth_pm' || habitId === 'toothbrush_adventure_battle' || habitId === 'morning_brush' || habitId === 'bedtime_brush')) ||
        ((b.habitId === 'brush_teeth_am' || b.habitId === 'brush_teeth_pm') && habitId === 'brush_teeth');
      if (!isHabitMatch) continue;

      // Progress counts once per calendar day, and per kid when the bounty is for everyone.
      if (!b.progressByHero) b.progressByHero = {};
      if (!b.lastProgressDate) b.lastProgressDate = {};
      if (b.lastProgressDate[heroId] === dayKey) continue;
      b.lastProgressDate[heroId] = dayKey;
      b.progressByHero[heroId] = (b.progressByHero[heroId] || 0) + 1;
      b.currentStreakProgress = b.progressByHero[heroId];
      if (b.progressByHero[heroId] >= (b.targetStreakDays || 1)) {
        if (!b.item || typeof b.item !== 'object' || !b.item.id) {
          console.warn('[Store] Skipping corrupt habit bounty without valid item id:', b);
          this.state.pendingBounties.splice(i, 1);
          continue;
        }

        // The kid who finished the streak gets a crate of their own, and the item goes to them only.
        const crate = {
          id: `crate_${Date.now()}_${secureRandomHex(2)}`,
          item: b.item,
          category: b.category,
          targetChildProfile: heroId,
          isBountyReward: true,
          isOpened: false,
          unboxed: false,
          openedByHeroIds: [],
          createdAt: new Date().toISOString()
        };
        if (!this.state.pendingGiftCrates) this.state.pendingGiftCrates = [];
        this.state.pendingGiftCrates.unshift(crate);
        this.state.activeUnboxingCrateId = crate.id;
        this.grantStudioItemToHero(b.item, b.category, heroId);
        if (b.category === 'weapon') {
          if (!this.state.parentCustomWeapons) this.state.parentCustomWeapons = [];
          if (!this.state.parentCustomWeapons.some(w => w.id === b.item.id)) this.state.parentCustomWeapons.push(b.item);
        }

        // A bounty for everyone stays open for the kids who haven't finished it yet.
        if (!Array.isArray(b.completedHeroIds)) b.completedHeroIds = [];
        if (!b.completedHeroIds.includes(heroId)) b.completedHeroIds.push(heroId);
        const forAll = !b.targetChildProfile || b.targetChildProfile === 'all';
        const allDone = forAll && (this.state.heroes || []).length > 0 && (this.state.heroes || []).every(h => b.completedHeroIds.includes(h.id));
        if (!forAll || allDone) {
          this.state.pendingBounties.splice(i, 1);
        }

        Sound.fanfare();
        confetti({ particleCount: 80, spread: 85, origin: { y: 0.6 } });
        const rewardName = b.item.name || b.item.title || 'Hero Reward';
        this.logAction(
          `🎉 Habit Bounty Unlocked: '${rewardName}'!`,
          `Earned by completing streak goal for '${habitId}'!`
        );
      }
    }
  },

  getParentCustomWeapons() {
    return this.state.parentCustomWeapons || [];
  },

  publishCustomAIWeapon(weaponItem) {
    if (!weaponItem || (!weaponItem.name && !weaponItem.title)) return null;

    const name = weaponItem.name || weaponItem.title || 'Custom Battle Weapon';
    const deliveryMethod = weaponItem.deliveryMethod || 'instant_gift';
    const targetChildProfile = weaponItem.targetChildProfile || 'all';
    const craftedBy = weaponItem.craftedBy || 'Mom & Dad';

    const weapon = {
      ...weaponItem,
      id: weaponItem.id || `parent_weapon_${Date.now()}`,
      name,
      title: name,
      category: 'Weapons',
      isParentCrafted: true,
      isCustomAI: true,
      unlocked: false, // becomes true for the kid who opens the crate (grantStudioItemToHero)
      deliveryMethod,
      targetChildProfile,
      craftedBy,
      archetype: weaponItem.archetype || 'laser_sword',
      statBonusType: weaponItem.statBonusType || 'damage_boost',
      statBonusPercent: Number(weaponItem.statBonusPercent) || 30,
      statBonusLabel: weaponItem.statBonusLabel || `+${weaponItem.statBonusPercent || 30}% Boss Attack Power`,
      costCoins: Number(weaponItem.costCoins || weaponItem.coinPrice) || 200,
      image: weaponItem.image || '',
      icon: weaponItem.icon || 'swords',
      voiceLine: weaponItem.voiceLine || 'Enamel power surge! Ready to vanquish sugar bandits!',
      createdAt: weaponItem.createdAt || new Date().toISOString()
    };

    if (!this.state.parentCustomWeapons) this.state.parentCustomWeapons = [];
    const existingIdx = this.state.parentCustomWeapons.findIndex(w => w.id === weapon.id);
    if (existingIdx >= 0) {
      this.state.parentCustomWeapons[existingIdx] = weapon;
    } else {
      this.state.parentCustomWeapons.unshift(weapon);
    }

    if (!this.state.digitalGear) this.state.digitalGear = [];
    const digIdx = this.state.digitalGear.findIndex(g => g.id === weapon.id);
    if (digIdx >= 0) {
      this.state.digitalGear[digIdx] = weapon;
    } else {
      this.state.digitalGear.unshift(weapon);
    }

    const catIdx = DIGITAL_REWARDS_CATALOG.findIndex(w => w.id === weapon.id);
    if (catIdx >= 0) {
      DIGITAL_REWARDS_CATALOG[catIdx] = weapon;
    } else {
      DIGITAL_REWARDS_CATALOG.unshift(weapon);
    }

    // Handle delivery channels
    if (deliveryMethod === 'instant_gift') {
      const crate = {
        id: `crate_${Date.now()}_${secureRandomHex(2)}`,
        item: weapon,
        category: 'weapon',
        targetChildProfile,
        isOpened: false,
        unboxed: false,
        openedByHeroIds: [],
        createdAt: new Date().toISOString()
      };
      if (!this.state.pendingGiftCrates) this.state.pendingGiftCrates = [];
      this.state.pendingGiftCrates.unshift(crate);
      // The crate waits for the chosen kid. Nothing is granted (or shown) until they open it.
    } else if (deliveryMethod === 'habit_bounty') {
      const bounty = {
        id: `bounty_${Date.now()}_${secureRandomHex(2)}`,
        item: weapon,
        category: 'weapon',
        targetChildProfile,
        habitId: weaponItem.bountyRequirement?.habitId || 'brush_teeth',
        targetStreakDays: Number(weaponItem.bountyRequirement?.targetStreakDays) || 3,
        currentStreakProgress: 0,
        createdAt: new Date().toISOString()
      };
      if (!this.state.pendingBounties) this.state.pendingBounties = [];
      this.state.pendingBounties.unshift(bounty);
    }

    this.logAction(
      `Parent crafted 3D Battle Weapon: '${weapon.name}' (Crafted by: ${craftedBy})`,
      `Published via ${deliveryMethod.toUpperCase()} (Target: ${targetChildProfile}). (${weapon.statBonusLabel})`
    );

    Sound.fanfare();
    try { confetti({ particleCount: 75, spread: 80, origin: { y: 0.6 } }); } catch {}
    this.showReward(
      `⚔️ 3D Battle Weapon Published!`,
      `"${weapon.name}" is now live via ${deliveryMethod === 'instant_gift' ? 'Surprise Gift Delivery 🎁' : deliveryMethod === 'habit_bounty' ? 'Habit Bounty 🎯' : 'Hero Shop 🪙'}!\n⭐ Crafted by: ${craftedBy}\n⚡ Bonus: ${weapon.statBonusLabel}\n⚔️ Combat ready!`,
      0,
      0,
      weapon.image,
      weapon.icon || 'auto_awesome'
    );

    this.saveState();
    return weapon;
  },

  deleteCustomAIWeapon(weaponId) {
    if (!weaponId) return false;

    if (!this.state.deletedCustomItemIds) this.state.deletedCustomItemIds = [];
    if (!this.state.deletedCustomItemIds.includes(weaponId)) {
      this.state.deletedCustomItemIds.push(weaponId);
    }

    let targetItem = null;
    if (this.state.parentCustomWeapons) {
      targetItem = this.state.parentCustomWeapons.find(w => w.id === weaponId);
      this.state.parentCustomWeapons = this.state.parentCustomWeapons.filter(w => w.id !== weaponId);
    }
    if (this.state.digitalGear) {
      this.state.digitalGear = this.state.digitalGear.filter(w => w.id !== weaponId);
    }
    const catIdx = DIGITAL_REWARDS_CATALOG.findIndex(w => w.id === weaponId);
    if (catIdx >= 0) {
      DIGITAL_REWARDS_CATALOG.splice(catIdx, 1);
    }

    // Global Cascade Purge: remove from all hero inventories and reset equipped slot
    const purgeHeroWeapon = (hero) => {
      if (!hero) return;
      if (Array.isArray(hero.inventory)) {
        hero.inventory = hero.inventory.filter(id => id !== weaponId && (targetItem ? id !== targetItem.title && id !== targetItem.name : true));
      }
      if (hero.equippedWeapon === weaponId || (targetItem && (hero.equippedWeapon === targetItem.title || hero.equippedWeapon === targetItem.name))) {
        hero.equippedWeapon = 'laser_toothbrush';
      }
    };

    purgeHeroWeapon(this.state.selectedHero);
    if (Array.isArray(this.state.heroes)) {
      this.state.heroes.forEach(purgeHeroWeapon);
    }

    Sound.click();
    this.saveState();
    return true;
  },

  getParentCustomGear() {
    return this.state.parentCustomGear || [];
  },

  publishCustomAIGear(gearItem) {
    if (!gearItem || (!gearItem.name && !gearItem.title)) return null;

    const socket = gearItem.socket || gearItem.targetPetSocket || 'head';
    const name = gearItem.name || gearItem.title || 'Custom Hero Gear';
    const deliveryMethod = gearItem.deliveryMethod || 'instant_gift';
    const targetChildProfile = gearItem.targetChildProfile || 'all';
    const craftedBy = gearItem.craftedBy || 'Mom & Dad';

    const gear = {
      ...gearItem,
      id: gearItem.id || `ai_gear_${Date.now()}`,
      name,
      title: name,
      socket,
      targetPetSocket: socket,
      isParentCrafted: true,
      isCustomAI: true,
      unlocked: false, // becomes true for the kid who opens the crate (grantStudioItemToHero)
      deliveryMethod,
      targetChildProfile,
      craftedBy,
      statBonusType: gearItem.statBonusType || (socket === 'feet' ? 'speed_boost' : socket === 'chest' ? 'defense_boost' : socket === 'head' ? 'damage_boost' : 'xp_boost'),
      statBonusPercent: Number(gearItem.statBonusPercent) || 25,
      statBonusLabel: gearItem.statBonusLabel || `+${gearItem.statBonusPercent || 25}% ${formatStatBonusName(gearItem.statBonusType)}`,
      costCoins: Number(gearItem.costCoins || gearItem.coinPrice) || 150,
      createdAt: gearItem.createdAt || new Date().toISOString()
    };

    if (!this.state.parentCustomGear) this.state.parentCustomGear = [];
    const existingIdx = this.state.parentCustomGear.findIndex(g => g.id === gear.id);
    if (existingIdx >= 0) {
      this.state.parentCustomGear[existingIdx] = gear;
    } else {
      this.state.parentCustomGear.unshift(gear);
    }

    if (!this.state.digitalGear) this.state.digitalGear = [];
    const digIdx = this.state.digitalGear.findIndex(g => g.id === gear.id);
    if (digIdx >= 0) {
      this.state.digitalGear[digIdx] = gear;
    } else {
      this.state.digitalGear.unshift(gear);
    }

    if (PET_GEAR_CATALOG[socket]) {
      const catIdx = PET_GEAR_CATALOG[socket].findIndex(g => g.id === gear.id);
      if (catIdx >= 0) {
        PET_GEAR_CATALOG[socket][catIdx] = gear;
      } else {
        PET_GEAR_CATALOG[socket].unshift(gear);
      }
    }

    // Handle delivery channels
    if (deliveryMethod === 'instant_gift') {
      const crate = {
        id: `crate_${Date.now()}_${secureRandomHex(2)}`,
        item: gear,
        category: 'gear',
        targetChildProfile,
        isOpened: false,
        unboxed: false,
        openedByHeroIds: [],
        createdAt: new Date().toISOString()
      };
      if (!this.state.pendingGiftCrates) this.state.pendingGiftCrates = [];
      this.state.pendingGiftCrates.unshift(crate);
      // The crate waits for the chosen kid. Nothing is granted (or shown) until they open it.
    } else if (deliveryMethod === 'habit_bounty') {
      const bounty = {
        id: `bounty_${Date.now()}_${secureRandomHex(2)}`,
        item: gear,
        category: 'gear',
        targetChildProfile,
        habitId: gearItem.bountyRequirement?.habitId || 'any',
        targetStreakDays: Number(gearItem.bountyRequirement?.targetStreakDays) || 3,
        currentStreakProgress: 0,
        createdAt: new Date().toISOString()
      };
      if (!this.state.pendingBounties) this.state.pendingBounties = [];
      this.state.pendingBounties.unshift(bounty);
    }

    this.logAction(
      `Parent crafted 3D ${gear.category === 'Weapons' ? 'Battle Weapon' : 'Pet Gear'}: '${gear.name}' (Crafted by: ${craftedBy})`,
      `Published via ${deliveryMethod.toUpperCase()} (Target: ${targetChildProfile}). (${gear.statBonusLabel})`
    );

    Sound.fanfare();
    try { confetti({ particleCount: 75, spread: 80, origin: { y: 0.6 } }); } catch {}
    this.showReward(
      `✨ 3D ${gear.category === 'Weapons' ? 'Weapon' : 'Pet Gear'} Published!`,
      `"${gear.name}" is now live via ${deliveryMethod === 'instant_gift' ? 'Surprise Gift Delivery 🎁' : deliveryMethod === 'habit_bounty' ? 'Habit Bounty 🎯' : 'Hero Shop 🪙'}!\n⭐ Crafted by: ${craftedBy}\n⚡ Bonus: ${gear.statBonusLabel}\n⚔️ Combat ready!`,
      0,
      0,
      gear.image,
      gear.icon || 'auto_awesome'
    );

    this.saveState();
    return gear;
  },

  deleteCustomAIGear(gearId) {
    if (!gearId) return false;

    if (!this.state.deletedCustomItemIds) this.state.deletedCustomItemIds = [];
    if (!this.state.deletedCustomItemIds.includes(gearId)) {
      this.state.deletedCustomItemIds.push(gearId);
    }

    let targetItem = null;
    if (this.state.parentCustomGear) {
      targetItem = this.state.parentCustomGear.find(g => g.id === gearId);
      this.state.parentCustomGear = this.state.parentCustomGear.filter(g => g.id !== gearId);
      if (targetItem && targetItem.socket && PET_GEAR_CATALOG[targetItem.socket]) {
        PET_GEAR_CATALOG[targetItem.socket] = PET_GEAR_CATALOG[targetItem.socket].filter(g => g.id !== gearId);
      }
    }

    if (this.state.digitalGear) {
      this.state.digitalGear = this.state.digitalGear.filter(g => g.id !== gearId);
    }
    const catIdx = DIGITAL_REWARDS_CATALOG.findIndex(g => g.id === gearId);
    if (catIdx >= 0) {
      DIGITAL_REWARDS_CATALOG.splice(catIdx, 1);
    }

    // Global Cascade Purge: remove from all hero inventories and equipped slots
    const purgeHeroGear = (hero) => {
      if (!hero) return;
      if (Array.isArray(hero.inventory)) {
        hero.inventory = hero.inventory.filter(id => id !== gearId && (targetItem ? id !== targetItem.title && id !== targetItem.name : true));
      }
      if (Array.isArray(hero.equippedGear)) {
        hero.equippedGear = hero.equippedGear.filter(id => id !== gearId);
      } else if (hero.equippedGear && typeof hero.equippedGear === 'object') {
        Object.keys(hero.equippedGear).forEach(key => {
          if (hero.equippedGear[key] === gearId || (targetItem && hero.equippedGear[key] === targetItem.title)) {
            delete hero.equippedGear[key];
          }
        });
      }
      if (hero.equippedPetGear && typeof hero.equippedPetGear === 'object') {
        Object.keys(hero.equippedPetGear).forEach(key => {
          if (hero.equippedPetGear[key] === gearId || (targetItem && hero.equippedPetGear[key] === targetItem.title)) {
            delete hero.equippedPetGear[key];
          }
        });
      }
      if (hero.equippedPetGearMap && typeof hero.equippedPetGearMap === 'object') {
        Object.keys(hero.equippedPetGearMap).forEach(pId => {
          const petG = hero.equippedPetGearMap[pId];
          if (petG && typeof petG === 'object') {
            Object.keys(petG).forEach(slot => {
              if (petG[slot] === gearId || (targetItem && petG[slot] === targetItem.title)) {
                delete petG[slot];
              }
            });
          }
        });
      }
    };

    purgeHeroGear(this.state.selectedHero);
    if (Array.isArray(this.state.heroes)) {
      this.state.heroes.forEach(purgeHeroGear);
    }

    Sound.click();
    this.saveState();
    return true;
  },

  getParentCustomFurniture() {
    return this.state.parentCustomFurniture || [];
  },

  publishCustomAIFurniture(item) {
    if (!item || (!item.name && !item.title)) return null;
    const name = item.name || item.title || 'Custom Hero Furniture';
    const slot = item.slot || (item.furnitureType === 'light' || item.furnitureType === 'display' ? 'decor' : item.furnitureType || 'bed');
    const deliveryMethod = item.deliveryMethod || 'instant_gift';
    const targetChildProfile = item.targetChildProfile || 'all';

    const furniture = {
      ...item,
      id: item.id || `ai_furn_${Date.now()}`,
      name,
      title: name,
      slot,
      furnitureType: item.furnitureType || slot,
      isParentCrafted: true,
      isCustomAI: true,
      deliveryMethod,
      targetChildProfile,
      costCoins: Number(item.costCoins || item.coinPrice) || 180,
      comfortBuffPercent: Number(item.comfortBuffPercent) || 25,
      comfortBuffLabel: item.comfortBuffLabel || `+${item.comfortBuffPercent || 25}% HQ Room Comfort & Focus`,
      createdAt: item.createdAt || new Date().toISOString()
    };

    if (!this.state.parentCustomFurniture) this.state.parentCustomFurniture = [];
    const idx = this.state.parentCustomFurniture.findIndex(f => f.id === furniture.id);
    if (idx >= 0) {
      this.state.parentCustomFurniture[idx] = furniture;
    } else {
      this.state.parentCustomFurniture.unshift(furniture);
    }

    if (!this.state.heroHQ) {
      this.state.heroHQ = { ...defaultState.heroHQ };
    }
    if (!this.state.heroHQ.unlockedFurnitureIds) {
      this.state.heroHQ.unlockedFurnitureIds = [];
    }
    if (!this.state.heroHQ.unlockedFurnitureIds.includes(furniture.id)) {
      this.state.heroHQ.unlockedFurnitureIds.push(furniture.id);
    }

    const catIdx = FURNITURE_ITEMS.findIndex(f => f.id === furniture.id);
    if (catIdx >= 0) {
      FURNITURE_ITEMS[catIdx] = furniture;
    } else {
      FURNITURE_ITEMS.unshift(furniture);
    }

    if (deliveryMethod === 'instant_gift') {
      const crate = {
        id: `crate_${Date.now()}_${secureRandomHex(2)}`,
        item: furniture,
        category: 'furniture',
        targetChildProfile,
        isOpened: false,
        unboxed: false,
        openedByHeroIds: [],
        createdAt: new Date().toISOString()
      };
      if (!this.state.pendingGiftCrates) this.state.pendingGiftCrates = [];
      this.state.pendingGiftCrates.unshift(crate);
    } else if (deliveryMethod === 'habit_bounty') {
      const bounty = {
        id: `bounty_${Date.now()}_${secureRandomHex(2)}`,
        item: furniture,
        category: 'furniture',
        targetChildProfile,
        habitId: item.bountyRequirement?.habitId || 'any',
        targetStreakDays: Number(item.bountyRequirement?.targetStreakDays) || 3,
        currentStreakProgress: 0,
        createdAt: new Date().toISOString()
      };
      if (!this.state.pendingBounties) this.state.pendingBounties = [];
      this.state.pendingBounties.unshift(bounty);
    }

    this.logAction(
      `Parent crafted 3D Furniture: '${furniture.name}'`,
      `Unlocked into Hero HQ via ${deliveryMethod.toUpperCase()} (${furniture.comfortBuffLabel})`
    );

    Sound.fanfare();
    confetti({ particleCount: 70, spread: 80 });
    this.showReward(
      '🛋️ 3D HQ Furniture Published!',
      `"${furniture.name}" is now live!\n✨ Comfort: ${furniture.comfortBuffLabel}\n🏠 Placed in your Hero HQ superhero hideout!`,
      0,
      0,
      furniture.image,
      furniture.icon || 'bed'
    );

    this.saveState();
    return furniture;
  },

  deleteCustomAIFurniture(furnitureId) {
    if (!furnitureId) return false;
    if (!this.state.deletedCustomItemIds) this.state.deletedCustomItemIds = [];
    if (!this.state.deletedCustomItemIds.includes(furnitureId)) {
      this.state.deletedCustomItemIds.push(furnitureId);
    }
    if (this.state.parentCustomFurniture) {
      this.state.parentCustomFurniture = this.state.parentCustomFurniture.filter(f => f.id !== furnitureId);
    }
    const catIdx = FURNITURE_ITEMS.findIndex(f => f.id === furnitureId);
    if (catIdx >= 0) {
      FURNITURE_ITEMS.splice(catIdx, 1);
    }
    if (this.state.heroHQ && this.state.heroHQ.unlockedFurnitureIds) {
      this.state.heroHQ.unlockedFurnitureIds = this.state.heroHQ.unlockedFurnitureIds.filter(id => id !== furnitureId);
      Object.keys(this.state.heroHQ.equippedFurniture || {}).forEach(s => {
        if (this.state.heroHQ.equippedFurniture[s] === furnitureId) {
          this.state.heroHQ.equippedFurniture[s] = null;
        }
      });
    }
    this.saveState();
    return true;
  },

  getParentCustomToys() {
    return this.state.parentCustomToys || [];
  },

  publishCustomAIToy(item) {
    if (!item || (!item.name && !item.title)) return null;
    const name = item.name || item.title || 'Custom Hero Toy';
    const toy = {
      ...item,
      id: item.id || `ai_toy_${Date.now()}`,
      name,
      title: name,
      isParentCrafted: true,
      isCustomAI: true,
      costCoins: Number(item.costCoins || item.coinPrice) || 120,
      statRefillType: item.statRefillType || 'joy',
      statRefillAmount: Number(item.statRefillAmount) || 25,
      statRefillLabel: item.statRefillLabel || `+${item.statRefillAmount || 25}% Pet ${item.statRefillType || 'Joy'} Refill`,
      createdAt: item.createdAt || new Date().toISOString()
    };

    if (!this.state.parentCustomToys) this.state.parentCustomToys = [];
    const idx = this.state.parentCustomToys.findIndex(t => t.id === toy.id);
    if (idx >= 0) {
      this.state.parentCustomToys[idx] = toy;
    } else {
      this.state.parentCustomToys.unshift(toy);
    }

    this.logAction(
      `Parent crafted 3D Pet Toy: '${toy.name}'`,
      `Added to Pet Pen playground with ${toy.statRefillLabel}!`
    );

    Sound.fanfare();
    confetti({ particleCount: 60, spread: 70, origin: { y: 0.6 } });
    this.showReward(
      '🎾 Pet Playground Toy Published!',
      `"${toy.name}" is now ready in the Pet Pen!\n⚡ Effect: ${toy.statRefillLabel}\n🐾 Tap it in the sanctuary to watch your companion play!`,
      0,
      0,
      toy.image,
      toy.icon || 'sports_gymnastics'
    );

    this.saveState();
    return toy;
  },

  deleteCustomAIToy(toyId) {
    if (!toyId) return false;
    if (!this.state.deletedCustomItemIds) this.state.deletedCustomItemIds = [];
    if (!this.state.deletedCustomItemIds.includes(toyId)) {
      this.state.deletedCustomItemIds.push(toyId);
    }
    if (this.state.parentCustomToys) {
      this.state.parentCustomToys = this.state.parentCustomToys.filter(t => t.id !== toyId);
    }
    this.saveState();
    return true;
  },

  getParentCustomFood() {
    return this.state.parentCustomFood || [];
  },

  // Publishes a parent-generated limited-use pet food/snack. Lives in
  // parentCustomFood (audit/listing, mirrors the toy trio) AND is unshifted
  // into digitalGear as a 'Snacks' item so it's purchasable through the
  // existing Shop UI -- buying it grants stock in hero.consumables[id],
  // and feedPetTreat spends that stock exactly like a built-in treat.
  publishCustomAIFood(item) {
    if (!item || (!item.name && !item.title)) return null;
    const name = item.name || item.title || 'Custom Pet Snack';
    const craftedBy = item.craftedBy || 'Mom & Dad';
    const food = {
      ...item,
      id: item.id || `ai_food_${Date.now()}`,
      name,
      title: name,
      category: 'Snacks',
      isParentCrafted: true,
      isCustomAI: true,
      craftedBy,
      costCoins: Number(item.costCoins || item.coinPrice) || 20,
      hungerFill: Number(item.hungerFill || item.hunger) || 35,
      energyFill: Number(item.energyFill) || 20,
      joyBoost: Number(item.joyBoost) || 20,
      xpBoost: Number(item.xpBoost) || 20,
      quantityPerPurchase: Number(item.quantityPerPurchase || item.quantity) || 3,
      quantity: Number(item.quantityPerPurchase || item.quantity) || 3,
      usageType: item.usageType || (item.quantityPerPurchase === 1 ? 'single_use' : 'multi_use'),
      maxServings: Number(item.maxServings || item.quantityPerPurchase || item.quantity) || 3,
      voiceLine: item.voiceLine || item.cheerVoiceLine || `Munch munch! ${name} is delicious and full of pet power!`,
      createdAt: item.createdAt || new Date().toISOString()
    };

    if (!this.state.parentCustomFood) this.state.parentCustomFood = [];
    const idx = this.state.parentCustomFood.findIndex(f => f.id === food.id);
    if (idx >= 0) {
      this.state.parentCustomFood[idx] = food;
    } else {
      this.state.parentCustomFood.unshift(food);
    }

    if (!this.state.digitalGear) this.state.digitalGear = [];
    const shopIdx = this.state.digitalGear.findIndex(g => g.id === food.id);
    if (shopIdx >= 0) {
      this.state.digitalGear[shopIdx] = food;
    } else {
      this.state.digitalGear.unshift(food);
    }

    const catIdx = DIGITAL_REWARDS_CATALOG.findIndex(w => w.id === food.id);
    if (catIdx >= 0) {
      DIGITAL_REWARDS_CATALOG[catIdx] = food;
    } else {
      DIGITAL_REWARDS_CATALOG.unshift(food);
    }

    this.logAction(
      `Parent crafted Pet Food: '${food.name}' (Crafted by: ${craftedBy})`,
      `Now purchasable in the Rewards Shop -- ${food.quantityPerPurchase}x uses for ${food.costCoins} coins!`
    );

    Sound.fanfare();
    try { confetti({ particleCount: 60, spread: 70, origin: { y: 0.6 } }); } catch {}
    this.showReward(
      '🍎 Pet Snack Published!',
      `"${food.name}" is now in the Rewards Shop!\n⭐ Crafted by: ${craftedBy}\n🪙 ${food.costCoins} coins for ${food.quantityPerPurchase}x uses\n🐾 Feed it to companions in the Pet Sanctuary!`,
      0,
      0,
      food.image,
      food.icon || 'nutrition'
    );

    this.saveState();
    return food;
  },

  deleteCustomAIFood(foodId) {
    if (!foodId) return false;

    if (!this.state.deletedCustomItemIds) this.state.deletedCustomItemIds = [];
    if (!this.state.deletedCustomItemIds.includes(foodId)) {
      this.state.deletedCustomItemIds.push(foodId);
    }

    let targetItem = null;
    if (this.state.parentCustomFood) {
      targetItem = this.state.parentCustomFood.find(f => f.id === foodId);
      this.state.parentCustomFood = this.state.parentCustomFood.filter(f => f.id !== foodId);
    }
    if (this.state.digitalGear) {
      this.state.digitalGear = this.state.digitalGear.filter(g => g.id !== foodId);
    }
    const catIdx = DIGITAL_REWARDS_CATALOG.findIndex(w => w.id === foodId);
    if (catIdx >= 0) {
      DIGITAL_REWARDS_CATALOG.splice(catIdx, 1);
    }

    // Global Cascade Purge: remove from all hero consumables and inventories
    const purgeHeroFood = (hero) => {
      if (!hero) return;
      if (Array.isArray(hero.inventory)) {
        hero.inventory = hero.inventory.filter(id => id !== foodId && (targetItem ? id !== targetItem.title && id !== targetItem.name : true));
      }
      if (Array.isArray(hero.consumables)) {
        hero.consumables = hero.consumables.filter(c => c && c.id !== foodId && (targetItem ? c.id !== targetItem.title && c.id !== targetItem.name : true));
      }
      if (hero.consumables && typeof hero.consumables === 'object') {
        delete hero.consumables[foodId];
        if (targetItem) {
          delete hero.consumables[targetItem.title];
          delete hero.consumables[targetItem.name];
        }
      }
    };

    purgeHeroFood(this.state.selectedHero);
    if (Array.isArray(this.state.heroes)) {
      this.state.heroes.forEach(purgeHeroFood);
    }

    Sound.click();
    this.saveState();
    return true;
  },

  interactWithHQFurniture(furnitureId, petId = null) {
    const furniture = (this.state.parentCustomFurniture || []).find(f => f.id === furnitureId)
      || FURNITURE_ITEMS.find(f => f.id === furnitureId);
    if (!furniture) return null;

    const pId = petId || this.getActivePet()?.id || this.state.selectedHero?.activePetId || 1;
    const pet = this.getActivePet() || { name: 'Rex' };

    const voiceLine = furniture.petVoiceLine || furniture.companionReaction || `${pet.name} loves resting on the ${furniture.name}!`;
    speakCompanion(voiceLine);
    Sound.sparkle();
    confetti({ particleCount: 25, spread: 45, origin: { y: 0.6 } });

    // Comfort XP award and Pet Energy Refill
    const comfortBoost = furniture.comfortBuffPercent || furniture.comfort || 15;
    const comfortXp = Math.round(15 * (1 + comfortBoost / 100));
    this.addXP(comfortXp);

    const petStats = this.ensurePetStats(pId);
    const energyRefill = Math.min(100, (petStats.energy || 60) + Math.max(10, Math.round(comfortBoost * 0.8)));
    petStats.energy = energyRefill;

    this.logAction(
      `${pet.name} used ${furniture.name} in Hero HQ 🛋️`,
      `Comfort bonus: +${comfortXp} XP! "${voiceLine}"`
    );

    this.saveState();
    return { success: true, furniture, petId: pId, comfortXp, voiceLine };
  },

  playWithPenToy(toyId, petId = null) {
    const toy = (this.state.parentCustomToys || []).find(t => t.id === toyId) || getStarterPenToy(toyId);
    if (!toy) return null;

    const pId = petId || this.getActivePet()?.id || this.state.selectedHero?.activePetId || 1;
    const pet = this.getActivePet() || { name: 'Rex' };

    const petStats = this.ensurePetStats(pId);

    const statType = toy.statRefillType || 'joy';
    const amount = toy.statRefillAmount || 25;
    const currentVal = petStats[statType] || 70;
    petStats[statType] = Math.min(100, currentVal + amount);

    const voiceLine = toy.petVoiceLine || toy.companionReaction || `Wheee! Playing with the ${toy.name} is so much fun!`;
    speakCompanion(voiceLine);
    Sound.sparkle();
    Sound.coin();
    confetti({ particleCount: 30, spread: 50, origin: { y: 0.6 } });

    if (!toy.isStarter) this.addXP(10);
    this.logAction(
      `${pet.name} played with ${toy.name} in Sanctuary 🎾`,
      `+${amount}% ${statType.toUpperCase()}! "${voiceLine}"`
    );

    this.saveState();
    return { success: true, toy, petId: pId, refillStat: statType, refillAmount: amount, voiceLine, cheer: voiceLine };
  },

  redeemRealLifeReward(rewardId) {
    const reward = this.state.realLifeRewards.find(r => r.id === rewardId);
    if (!reward) return;

    if (this.state.selectedHero.points < reward.costPoints) {
      Sound.hit();
      this.showReward(
        'Need More Gold Points!',
        `You have ${this.state.selectedHero.points} Points. Complete more Task Forest chores and have a parent verify them to earn ${reward.costPoints} Points!`,
        0,
        0,
        reward.image,
        reward.icon
      );
      return;
    }

    const newApproval = {
      id: 'req_' + Date.now(),
      kidId: this.state.selectedHero.id,
      kidName: this.state.selectedHero.name,
      type: 'reward',
      rewardId: reward.id,
      title: reward.title,
      costPoints: reward.costPoints,
      date: 'Just now',
      status: 'pending'
    };

    this.state.pendingApprovals.push(newApproval);
    Sound.coin();
    this.logAction(`${this.state.selectedHero.name} requested reward '${reward.title}'`, `Cost: ${reward.costPoints} Points ⭐ (Awaiting Parent Sign-off)`);
    this.celebrate('coins');
    this.notifyParents('reward_requested', { kidName: this.state.selectedHero.name, title: reward.title });
    this.showReward(
      'Request Sent to Parent!',
      `Your request for "${reward.title}" was submitted to the Parent Admin Inbox for sign-off!`,
      0,
      0,
      reward.image,
      reward.icon
    );
    this.saveState();
  },

  // Pet Economy: gear ownership/pricing helpers for the wardrobe-style gear
  // catalog (masks/capes/armor/boots), which has no built-in price field.
  isGearOwned(item) {
    if (!item) return false;
    if (!this.state.inventory) this.state.inventory = [];
    return this.state.inventory.includes(item.name || item.title || item.id);
  },

  getGearPrice(item) {
    if (!item) return 0;
    if (typeof item.costCoins === 'number') return item.costCoins;
    return Math.max(50, (item.level || 1) * 50);
  },

  buyAndEquipGear(petId, slot, item) {
    if (!item) return false;
    const gearId = this._extractGearId(item);
    if (this.isGearOwned(item)) {
      return this.equipPetStudioGear(petId, slot, gearId);
    }
    const price = this.getGearPrice(item);
    if ((this.state.selectedHero.coins || 0) < price) {
      Sound.hit();
      this.showReward(
        'Need More Habit Coins! 🪙',
        `You need ${price} Habit Coins to unlock ${item.name || 'this gear'}. Keep completing habits!`,
        0,
        0,
        null,
        'lock'
      );
      return false;
    }
    if (!this.state.inventory) this.state.inventory = [];
    this.state.selectedHero.coins -= price;
    this.state.inventory.push(item.name || item.title || item.id);
    Sound.fanfare();
    confetti({ particleCount: 60, spread: 70, origin: { y: 0.6 } });
    this.showReward(
      'Gear Unlocked! 🎉',
      `${item.name || 'New gear'} is now yours to equip!`,
      0,
      0,
      null,
      'checkroom'
    );
    this.equipPetStudioGear(petId, slot, gearId);
    this.saveState();
    return true;
  },

  buyDigitalGear(gearId) {
    const item = (this.state.digitalGear || []).find((i) => i.id === gearId) ||
                 DIGITAL_REWARDS_CATALOG.find((i) => i.id === gearId) ||
                 (typeof THREE_D_ASSETS !== 'undefined' ? THREE_D_ASSETS.find((i) => i.id === gearId) : null);
    if (!item) return { success: false, reason: 'Item not found' };

    const hero = this.state.selectedHero;
    if (!hero) return { success: false, reason: 'No active hero' };
    if (!hero.inventory) hero.inventory = ['laser_toothbrush', 'cowl_hero'];
    if (!hero.consumables) hero.consumables = {};

    const sparkCost = Math.max(0, Number(item.costSparks) || 0);
    const rawCoinCost = item.costCoins ?? item.price ?? item.defaultPrice ?? (sparkCost > 0 ? 0 : 50);
    const coinCost = Math.max(0, Number(rawCoinCost) || 0);
    const activePetId = String(this.getActivePet()?.id || hero.activePetId || '1');
    const currentCoins = Math.max(0, Number(hero.coins) || 0);
    const currentSparks = Math.max(0, Number(this.getPetSparks(activePetId, hero.id)) || 0);

    const checkDualBalances = () => {
      if (currentCoins < coinCost) {
        Sound.deny();
        this.showReward(
          'Not Enough Habit Tokens!',
          `You need ${coinCost - currentCoins} more Habit Tokens for ${item.title || item.name}!`,
          0,
          0,
          item.image
        );
        return { ok: false, reason: 'Insufficient coins' };
      }
      if (sparkCost > 0 && currentSparks < sparkCost) {
        Sound.deny();
        this.showReward(
          'Not Enough Pet Sparks!',
          `You need ${sparkCost - currentSparks} more Pet Sparks ⚡ for ${item.title || item.name}!`,
          0,
          0,
          item.image
        );
        return { ok: false, reason: 'Insufficient sparks' };
      }
      return { ok: true };
    };

    const deductDualBalances = () => {
      if (coinCost > 0) {
        hero.coins = Math.max(0, currentCoins - coinCost);
        hero.tokens = hero.coins;
      }
      if (sparkCost > 0) {
        this.deductPetSparks(activePetId, sparkCost, hero.id, true);
      }
    };

    // 1. SNACKS / PET FOOD: Consumable servings engine (single-use vs multi-use)
    if (item.category === 'Snacks' || item.category === 'food') {
      const check = checkDualBalances();
      if (!check.ok) return { success: false, reason: check.reason };

      deductDualBalances();
      const isSingleUse = item.usageType === 'single_use';
      const servingsToAdd = isSingleUse ? 1 : (item.maxServings || item.servingsMax || 3);
      if (!hero.consumables || !Array.isArray(hero.consumables)) {
        const oldObj = hero.consumables || {};
        const oldKeys = Object.keys(oldObj);
        const arr = oldKeys.map(k => {
          const entry = oldObj[k];
          return typeof entry === 'object' && entry !== null ? { id: k, ...entry } : { id: k, servingsRemaining: entry };
        });
        oldKeys.forEach(k => { arr[k] = arr.find(x => x.id === k); });
        hero.consumables = arr;
      }

      let existing = hero.consumables.find(c => c.id === item.id);
      if (!existing) {
        existing = {
          id: item.id,
          servingsRemaining: 0,
          totalPurchased: 0,
          title: item.title || item.name,
          image: item.image,
          usageType: isSingleUse ? 'single_use' : 'multi_use',
          maxServings: servingsToAdd,
          servingsMax: servingsToAdd
        };
        hero.consumables.push(existing);
      }
      existing.servingsRemaining = (existing.servingsRemaining || 0) + servingsToAdd;
      existing.totalPurchased = (existing.totalPurchased || 0) + servingsToAdd;
      hero.consumables[item.id] = existing;

      Sound.fanfare();
      try { confetti({ particleCount: 40, spread: 50 }); } catch {}
      try {
        speakCompanion(item.voiceLine || item.defaultVoiceLine || `Yum! You got ${servingsToAdd}x ${item.title || item.name} to feed your pet companions!`);
      } catch {}

      this.syncSelectedHeroWithHeroes();
      this.saveState(false, true);
      this.showReward(
        isSingleUse ? 'Single-Use Treat Purchased! 🧺' : `${servingsToAdd}x Servings Pack Purchased! 🧺`,
        `You bought ${item.title || item.name}! Feed your companions in the Pet Sanctuary.`,
        0,
        0,
        item.image
      );
      return { success: true, item, servingsRemaining: servingsToAdd };
    }

    // 2. WEAPONS: Equippable 1-at-a-time combat tool for AR Toothbrush / Sugar Bug Battles
    if (item.category === 'Weapons' || item.category === 'weapon') {
      const isOwned = hero.inventory.includes(item.id) || hero.inventory.includes(item.title) || hero.inventory.includes(item.name);
      if (isOwned) {
        hero.equippedWeapon = item.id;
        this.syncSelectedHeroWithHeroes();
        Sound.sparkle();
        try {
          speakCompanion(`Equipped the ${item.title || item.name}! Ready to slash away sugar bugs!`);
        } catch {}
        this.saveState(false, true);
        this.showReward(
          'Weapon Equipped! ⚔️',
          `Your active hero weapon is now the ${item.title || item.name}! (+${item.statBonusPercent || 25}% Damage)`,
          0,
          0,
          item.image
        );
        return { success: true, item, equipped: true };
      }

      const check = checkDualBalances();
      if (!check.ok) return { success: false, reason: check.reason };

      deductDualBalances();
      hero.inventory.push(item.id);
      if (item.title) hero.inventory.push(item.title);
      hero.equippedWeapon = item.id;
      this.state.inventory = [...hero.inventory];

      this.addXP(30);
      Sound.fanfare();
      try { confetti({ particleCount: 60, spread: 70 }); } catch {}
      try {
        speakCompanion(item.voiceLine || item.defaultVoiceLine || `Awesome! You unlocked the ${item.title || item.name}!`);
      } catch {}

      this.logAction(`${hero.name} unlocked ${item.title || item.name}`, `Cost: ${coinCost} Tokens 🪙`);
      this.syncSelectedHeroWithHeroes();
      this.saveState(false, true);

      this.openMysterySurprise({
        type: 'chest',
        title: item.title || item.name,
        image: item.image,
        category: item.category,
        statBonusPercent: item.statBonusPercent || 25,
        statBonusType: item.statBonusType || 'damage_boost',
        xpEarned: 30
      });
      return { success: true, item, isNew: true };
    }

    // 2b. MINTY SHIELD DURATION UPGRADES (Accessories / shield_upgrade — passive & active shield boost, never overwrites weapon or pet gear)
    if (item.subCategory === 'shield_upgrade' || item.statBonusType === 'shield_duration') {
      const isShieldOwned = hero.inventory.includes(item.id) || hero.inventory.includes(item.title) || hero.inventory.includes(item.name);
      if (isShieldOwned) {
        if (!hero.equippedGear || typeof hero.equippedGear !== 'object' || Array.isArray(hero.equippedGear)) {
          hero.equippedGear = {};
        }
        hero.equippedGear.shield = item.id;
        this.syncSelectedHeroWithHeroes();
        Sound.sparkle();
        try {
          speakCompanion(`Minty Shield Upgrade active: ${item.title || item.name}! (+${item.shieldDurationBonusSec || 2}s Shield Duration)`);
        } catch {}
        this.saveState(false, true);
        this.showReward(
          'Minty Shield Upgrade Ready! ❄️',
          `${item.title || item.name} is active! Total Minty Shield bonus: +${this.getMintyShieldUpgradeDurationBonusSec(hero.id)}s.`,
          0,
          0,
          item.image
        );
        return { success: true, item, equipped: true, shieldDurationBonusSec: this.getMintyShieldUpgradeDurationBonusSec(hero.id) };
      }

      const check = checkDualBalances();
      if (!check.ok) return { success: false, reason: check.reason };

      deductDualBalances();
      hero.inventory.push(item.id);
      if (item.title) hero.inventory.push(item.title);
      if (!hero.equippedGear || typeof hero.equippedGear !== 'object' || Array.isArray(hero.equippedGear)) {
        hero.equippedGear = {};
      }
      hero.equippedGear.shield = item.id;
      this.state.inventory = [...hero.inventory];

      this.addXP(25);
      Sound.fanfare();
      try { confetti({ particleCount: 60, spread: 70 }); } catch {}
      try {
        speakCompanion(item.voiceLine || `Roar! You unlocked ${item.title || item.name}!`);
      } catch {}

      this.logAction(
        `${hero.name} unlocked ${item.title || item.name}`,
        `Cost: ${coinCost} Tokens 🪙${sparkCost > 0 ? ` + ${sparkCost} Sparks ⚡` : ''}`
      );
      this.syncSelectedHeroWithHeroes();
      this.saveState(false, true);

      this.openMysterySurprise({
        type: 'chest',
        title: item.title || item.name,
        image: item.image,
        icon: item.icon,
        desc: item.desc,
        category: item.category,
        statBonusPercent: item.statBonusPercent,
        statBonusType: item.statBonusType,
        xpEarned: 25
      });
      return { success: true, item, isNew: true, shieldDurationBonusSec: this.getMintyShieldUpgradeDurationBonusSec(hero.id) };
    }

    // 2c. BATTLE MUSIC TRACKS (Equippable 1-at-a-time procedural battle rhythm style for AR Toothbrush Battles)
    if (item.subCategory === 'music_track' || item.category === 'Music') {
      const isMusicOwned = hero.inventory.includes(item.id) || hero.inventory.includes(item.title) || hero.inventory.includes(item.name);
      if (isMusicOwned) {
        if (!hero.equippedGear || typeof hero.equippedGear !== 'object' || Array.isArray(hero.equippedGear)) {
          hero.equippedGear = {};
        }
        hero.equippedGear.music = item.id;
        this.syncSelectedHeroWithHeroes();
        Sound.sparkle();
        try {
          speakCompanion(`Battle music set to ${item.title || item.name}! Let's brush to the beat!`);
        } catch {}
        this.saveState(false, true);
        this.showReward(
          'Battle Music Equipped! 🎵',
          `Your AR Battle soundtrack is now ${item.title || item.name}!`,
          0,
          0,
          item.image
        );
        return { success: true, item, equipped: true };
      }

      const check = checkDualBalances();
      if (!check.ok) return { success: false, reason: check.reason };

      deductDualBalances();
      hero.inventory.push(item.id);
      if (item.title) hero.inventory.push(item.title);
      if (!hero.equippedGear || typeof hero.equippedGear !== 'object' || Array.isArray(hero.equippedGear)) {
        hero.equippedGear = {};
      }
      hero.equippedGear.music = item.id;
      this.state.inventory = [...hero.inventory];

      this.addXP(15);
      Sound.fanfare();
      try { confetti({ particleCount: 40, spread: 60 }); } catch {}
      try {
        speakCompanion(item.voiceLine || `Sweet new beat unlocked! ${item.title || item.name} is ready to rock your next battle!`);
      } catch {}

      this.logAction(`${hero.name} unlocked ${item.title || item.name}`, `Cost: ${coinCost} Tokens 🪙`);
      this.syncSelectedHeroWithHeroes();
      this.saveState(false, true);

      this.showReward(
        'New Battle Track Unlocked! 🎵',
        `${item.title || item.name} is now in your AR Battle jukebox!`,
        0,
        15,
        item.image
      );
      return { success: true, item, isNew: true };
    }

    // 3. AVATAR & PET GEAR (Masks, Capes, Armor, Boots)
    const isGearOwned = hero.inventory.includes(item.id) || hero.inventory.includes(item.title) || hero.inventory.includes(item.name);
    if (isGearOwned) {
      hero.equippedPetGear = item.title || item.name;
      this.state.equippedPetGear = item.title || item.name;
      const socket = item.targetPetSocket || item.subcategory || item.socket || 'head';
      this.equipPetStudioGear(activePetId, socket, item.id);

      Sound.sparkle();
      try {
        speakCompanion(`Equipped the ${item.title || item.name}! Looking heroic!`);
      } catch {}

      this.syncSelectedHeroWithHeroes();
      this.saveState(false, true);
      this.showReward(
        'Gear Equipped! 🛡️',
        `Your avatar and pet companion are now equipped with ${item.title || item.name}!`,
        0,
        0,
        item.image
      );
      return { success: true, item, equipped: true };
    }

    const check = checkDualBalances();
    if (!check.ok) return { success: false, reason: check.reason };

    deductDualBalances();
    hero.inventory.push(item.id);
    if (item.title) hero.inventory.push(item.title);
    hero.equippedPetGear = item.title || item.name;
    this.state.inventory = [...hero.inventory];
    this.state.equippedPetGear = item.title || item.name;

    if (item.targetPetSocket || item.subcategory || item.socket || item.isParentCrafted) {
      const targetSocket = item.targetPetSocket || item.subcategory || item.socket || 'head';
      this.equipPetStudioGear(activePetId, targetSocket, item.id);
      if (PET_GEAR_CATALOG[targetSocket]) {
        const catItem = PET_GEAR_CATALOG[targetSocket].find(g => g.id === item.id);
        if (catItem) catItem.unlocked = true;
      }
    }

    this.addXP(25);
    Sound.coin();
    try {
      speakCompanion(item.voiceLine || `Roar! You unlocked ${item.title || item.name}!`);
    } catch {}

    this.logAction(`${hero.name} bought ${item.title || item.name}`, `Cost: ${coinCost} Tokens 🪙`);
    this.syncSelectedHeroWithHeroes();
    this.saveState(false, true);

    this.openMysterySurprise({
      type: 'chest',
      title: item.title || item.name,
      image: item.image,
      icon: item.icon,
      desc: item.desc,
      category: item.category,
      statBonusPercent: item.statBonusPercent,
      statBonusType: item.statBonusType,
      xpEarned: 25
    });
    return { success: true, item, isNew: true };
  },

  // --- HERO HQ & SUPERHERO HIDEOUT STUDIO ACTIONS ---
  setHQTheme(themeId) {
    if (!this.state.heroHQ) {
      this.state.heroHQ = JSON.parse(JSON.stringify(defaultState.heroHQ));
    }
    const theme = getHQTheme(themeId);
    this.state.heroHQ.themeId = theme.id;
    Sound.sparkle();
    this.saveState();
    return theme;
  },

  toggleHQNightMode(forceState = null) {
    if (!this.state.heroHQ) {
      this.state.heroHQ = JSON.parse(JSON.stringify(defaultState.heroHQ));
    }
    this.state.heroHQ.isNightMode = forceState !== null ? Boolean(forceState) : !this.state.heroHQ.isNightMode;
    Sound.lightSwitch();
    this.saveState();
    return this.state.heroHQ.isNightMode;
  },

  equipHQFurniture(slot, furnitureId) {
    if (!this.state.heroHQ) {
      this.state.heroHQ = JSON.parse(JSON.stringify(defaultState.heroHQ));
    }
    const item = getFurnitureItem(furnitureId);
    if (!item) return false;

    if (!this.state.heroHQ.unlockedFurnitureIds.includes(furnitureId)) {
      return false;
    }

    this.state.heroHQ.equippedFurniture[slot] = furnitureId;
    Sound.placeFurniture();
    this.saveState();
    return true;
  },

  _recordFurnitureOwner(itemId, heroId) {
    if (!itemId) return;
    const ownerId = heroId || this.state.selectedHero?.id;
    if (!ownerId) return;
    if (!this.state.heroHQ) {
      this.state.heroHQ = JSON.parse(JSON.stringify(defaultState.heroHQ));
    }
    if (!this.state.heroHQ.furnitureOwners || typeof this.state.heroHQ.furnitureOwners !== 'object') {
      this.state.heroHQ.furnitureOwners = {};
    }
    if (!this.state.heroHQ.furnitureOwners[itemId]) {
      this.state.heroHQ.furnitureOwners[itemId] = ownerId;
    }
  },

  unlockHQFurniture(furnitureId, autoEquip = true) {
    if (!this.state.heroHQ) {
      this.state.heroHQ = JSON.parse(JSON.stringify(defaultState.heroHQ));
    }
    const item = getFurnitureItem(furnitureId);
    if (!item) return { success: false, reason: 'Item not found' };

    if (this.state.heroHQ.unlockedFurnitureIds.includes(furnitureId)) {
      if (autoEquip && item.slot) {
        this.equipHQFurniture(item.slot, furnitureId);
      }
      return { success: true, reason: 'Already unlocked' };
    }

    const currentCoins = this.state.selectedHero?.coins || 0;
    const cost = item.costCoins || 0;

    if (cost > 0 && currentCoins < cost) {
      Sound.pop();
      return { success: false, reason: `Need ${cost - currentCoins} more Tokens 🪙` };
    }

    if (cost > 0) {
      this.state.selectedHero.coins = Math.max(0, currentCoins - cost);
    }

    this.state.heroHQ.unlockedFurnitureIds.push(furnitureId);
    this._recordFurnitureOwner(furnitureId, this.state.selectedHero?.id);
    if (autoEquip && item.slot) {
      this.state.heroHQ.equippedFurniture[item.slot] = furnitureId;
    }

    Sound.fanfare();
    Sound.placeFurniture();
    try {
      confetti({
        particleCount: 75,
        spread: 80,
        origin: { y: 0.6 }
      });
    } catch (e) {}

    this.showReward(
      `Unlocked: ${item.name}!`,
      `Your new ${item.name} is ready in Hero HQ!\n🪙 Spent ${cost} Tokens. Tap to interact anytime!`,
      cost,
      25,
      item.emoji,
      'place'
    );

    this.saveState();
    return { success: true, item };
  },

  setFeaturedTrophy(slotIndex, trophyId) {
    if (!this.state.heroHQ) {
      this.state.heroHQ = JSON.parse(JSON.stringify(defaultState.heroHQ));
    }
    const hero = this.getSelectedHero();
    const baseList = Array.isArray(hero?.featuredTrophyIds)
      ? hero.featuredTrophyIds
      : (Array.isArray(this.state.heroHQ.featuredTrophyIds) ? this.state.heroHQ.featuredTrophyIds : ['rookie_hero_crest']);
    const list = [...baseList];
    while (list.length < 4) {
      list.push(null);
    }
    if (slotIndex >= 0 && slotIndex < 4) {
      list[slotIndex] = trophyId;
    }
    if (hero) {
      hero.featuredTrophyIds = [...list];
      const match = (this.state.heroes || []).find((h) => h && h.id === hero.id);
      if (match && match !== hero) {
        match.featuredTrophyIds = [...list];
      }
    }
    this.state.heroHQ.featuredTrophyIds = [...list];
    Sound.sparkle();
    this.saveState();
    return true;
  },

  setHQRedecorateDrawer(isOpen, activeCategory = null) {
    if (!this.state.heroHQ) {
      this.state.heroHQ = JSON.parse(JSON.stringify(defaultState.heroHQ));
    }
    this.state.heroHQ.redecorateDrawerOpen = Boolean(isOpen);
    if (activeCategory) {
      this.state.heroHQ.redecorateActiveCategory = activeCategory;
    }
    Sound.whoosh();
    this.saveState();
  },

  getHQStats() {
    const heroHQ = this.state.heroHQ || defaultState.heroHQ;
    const theme = getHQTheme(heroHQ.themeId);
    const trophies = getTrophiesForDisplay(this.state);
    const unlockedCount = (heroHQ.unlockedFurnitureIds || []).length;
    const totalFurnitureCount = FURNITURE_ITEMS.length;
    return {
      theme,
      themeId: heroHQ.themeId,
      isNightMode: Boolean(heroHQ.isNightMode),
      equippedFurniture: heroHQ.equippedFurniture || {},
      unlockedCount,
      totalFurnitureCount,
      trophiesCount: trophies.length,
      coins: this.state.selectedHero?.coins || 0
    };
  },

  checkHQMilestoneUnlocks() {
    if (!this.state.heroHQ) {
      this.state.heroHQ = JSON.parse(JSON.stringify(defaultState.heroHQ));
    }
    const unlocked = new Set(this.state.heroHQ.unlockedFurnitureIds || []);
    const newlyUnlocked = [];

    const brushStreak = this.state.brushStreak || this.state.selectedHero?.streak || 0;
    const choreCount = (this.state.choresCompletedCount || 0) + (this.state.taskCompletionLogs?.length || 0);
    const danceCount = this.state.movementSessionHistory?.length || 0;
    const expCount = this.state.expeditionHistory?.length || 0;
    const bossDefeatCount = (this.state.dentalBattleHistory?.length || 0) + (this.state.hygieneBattle?.bossesDefeated?.length || 0);
    const learningStars = this.state.learningGames?.totalStars || 0;

    FURNITURE_ITEMS.forEach(item => {
      if (unlocked.has(item.id)) return;
      if (!item.milestoneRequirement) return;

      let qualifies = false;
      switch (item.milestoneRequirement) {
        case '3_day_brush_streak':
          qualifies = brushStreak >= 3;
          break;
        case '4_day_brush_streak':
          qualifies = brushStreak >= 4;
          break;
        case '5_day_brush_streak':
          qualifies = brushStreak >= 5;
          break;
        case '7_day_brush_streak':
          qualifies = brushStreak >= 7;
          break;
        case '5_chores_completed':
          qualifies = choreCount >= 5;
          break;
        case '10_chores_completed':
          qualifies = choreCount >= 10;
          break;
        case '15_chores_completed':
          qualifies = choreCount >= 15;
          break;
        case 'dance_party_1':
          qualifies = danceCount >= 1;
          break;
        case 'dance_party_2':
          qualifies = danceCount >= 2;
          break;
        case 'pet_expedition_1':
          qualifies = expCount >= 1;
          break;
        case 'pet_expedition_2':
          qualifies = expCount >= 2;
          break;
        case 'pet_level_5':
          qualifies = (this.state.selectedHero?.level || 1) >= 5;
          break;
        case 'learning_streak_3':
          qualifies = learningStars >= 3;
          break;
        case 'learning_streak_5':
          qualifies = learningStars >= 5;
          break;
        case 'learning_math_1':
          qualifies = Boolean(this.state.learningGames?.mathPassed || this.state.gameMasteryMap?.math);
          break;
        case 'learning_science_1':
          qualifies = Boolean(this.state.learningGames?.sciencePassed || this.state.gameMasteryMap?.science);
          break;
        case 'boss_defeat_1':
          qualifies = bossDefeatCount >= 1;
          break;
        case 'boss_defeat_3':
          qualifies = bossDefeatCount >= 3;
          break;
        case 'boss_cavity_king':
          qualifies = Boolean(this.state.dentalBadges?.includes('cavity_crusher') || this.state.hygieneBattle?.sugarfangDefeated);
          break;
        default:
          break;
      }

      if (qualifies) {
        this.state.heroHQ.unlockedFurnitureIds.push(item.id);
        this._recordFurnitureOwner(item.id, this.state.selectedHero?.id);
        unlocked.add(item.id);
        newlyUnlocked.push(item);
      }
    });

    if (newlyUnlocked.length > 0) {
      this.saveState();
    }
    return newlyUnlocked;
  },

  getHeroHQ(heroId = null) {
    if (isLegacyLedger()) {
      return this.state.heroHQ || createDefaultHeroHQ();
    }
    const hid = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id;
    const profile = walletService.getHeroProfile(hid);
    return profile?.hq || { activeTheme: DEFAULT_HQ_THEME_ID, placedFurniture: {} };
  },

  isHQFurnitureOwnedByHero(heroId, itemId) {
    if (!itemId) return false;
    const item = getFurnitureItem(itemId);
    if (item && (item.isStarter || (Number(item.cost) || 0) === 0)) {
      return true;
    }
    if (isLegacyLedger()) {
      const unlocked = this.state.heroHQ?.unlockedFurnitureIds || [];
      return unlocked.includes(itemId);
    }
    const hid = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id;
    return walletService.heroOwnsItem(hid, 'hq_furniture', itemId);
  }
};

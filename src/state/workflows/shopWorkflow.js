/**
 * src/state/workflows/shopWorkflow.js
 *
 * Deferred digital gear purchase and pet consumable snack workflows extracted
 * from src/state/store.js. Preloaded by src/views/viewRegistry.js when opening
 * the `shop` route.
 */

import { Sound } from '../../audio/soundFacade.js';
import { safeConfetti } from '../../utils/safeConfetti.js';
import { speakCompanion } from '../../services/voiceFacade.js';
import { HABIT_COINS } from '../../utils/userCopy.js';
import { reportError, ignoreExpectedError } from '../../services/telemetryService.js';
import { getCatalog } from '../storeCatalogs.js';
import { isCollectible } from '../../data/collectibles.js';

const confetti = safeConfetti;
const _getPetGearCatalog = () => getCatalog('petGearStudio')?.PET_GEAR_CATALOG || {};

export function buyDigitalGear(store, gearId) {
  const item = store.findShopItem(gearId, { hero: store.state.selectedHero, visibleOnly: true });
  if (!item) return { success: false, reason: 'Item not found' };

  const hero = store.state.selectedHero;
  if (!hero) return { success: false, reason: 'No active hero' };
  if (!hero.inventory) hero.inventory = ['laser_toothbrush', 'cowl_hero'];
  if (!hero.consumables) hero.consumables = {};

  const sparkCost = Math.max(0, Number(item.costSparks) || 0);
  const rawCoinCost = item.costCoins ?? item.price ?? item.defaultPrice ?? (sparkCost > 0 ? 0 : 50);
  const coinCost = Math.max(0, Number(rawCoinCost) || 0);
  const activePetId = String(store.getActivePet()?.id || hero.activePetId || '1');
  const currentCoins = Math.max(0, Number(hero.coins) || 0);
  const currentSparks = Math.max(0, Number(store.getPetSparks(activePetId, hero.id)) || 0);

  const checkDualBalances = () => {
    if (currentCoins < coinCost) {
      Sound.deny();
      store.showNotice({
        title: `Not Enough ${HABIT_COINS}!`,
        message: `You need ${coinCost - currentCoins} more ${HABIT_COINS} for ${item.title || item.name}! Complete a quest to earn more coins.`,
        tone: 'warning',
        icon: 'generating_tokens',
        pill: `You have ${currentCoins} · Need ${coinCost} ${HABIT_COINS}`
      });
      return { ok: false, reason: 'Insufficient coins' };
    }
    if (sparkCost > 0 && currentSparks < sparkCost) {
      Sound.deny();
      store.showNotice({
        title: 'Not Enough Pet Sparks!',
        message: `You need ${sparkCost - currentSparks} more Pet Sparks for ${item.title || item.name}!`,
        tone: 'warning',
        icon: 'bolt',
        pill: `You have ${currentSparks} · Need ${sparkCost} Pet Sparks`
      });
      return { ok: false, reason: 'Insufficient sparks' };
    }
    return { ok: true };
  };

  const deductDualBalances = () => {
    if (coinCost > 0) {
      hero.coins = Math.max(0, currentCoins - coinCost); // LEGACY_LEDGER (delegated from bridged store method)
      hero.tokens = hero.coins;
    }
    if (sparkCost > 0) {
      store.deductPetSparks(activePetId, sparkCost, hero.id, true);
    }
  };

  // 1. SNACKS / PET FOOD: Consumable servings engine (single-use vs multi-use)
  if (item.category === 'Snacks' || item.category === 'food' || item.subCategory === 'food' || item.subcategory === 'food') {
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
    try { confetti({ particleCount: 40, spread: 50 }); } catch (err) { ignoreExpectedError('consumable purchase confetti skipped when canvas unavailable', err); }
    try {
      speakCompanion(item.voiceLine || item.defaultVoiceLine || `Yum! You got ${servingsToAdd}x ${item.title || item.name} to feed your pet companions!`);
    } catch (err) {
      reportError(err, { service: 'store', op: 'speakCompanionReward' });
    }

    store.syncSelectedHeroWithHeroes();
    store.saveState(false, true);
    store.showReward(
      isSingleUse ? 'Single-Use Treat Purchased! 🧺' : `${servingsToAdd}x Servings Pack Purchased! 🧺`,
      `You bought ${item.title || item.name}! Feed your companions in the Pet Sanctuary.`,
      0,
      0,
      item.image
    );
    return { success: true, item, servingsRemaining: servingsToAdd };
  }

  // 2. WEAPONS: Equippable 1-at-a-time combat tool for AR Toothbrush / Sugar Bug Battles
  if (item.category === 'Weapons' || item.category === 'weapon' || item.subCategory === 'weapon' || item.subcategory === 'weapon') {
    const isOwned = hero.inventory.includes(item.id) || hero.inventory.includes(item.title) || hero.inventory.includes(item.name);
    if (isOwned) {
      hero.equippedWeapon = item.id;
      store.syncSelectedHeroWithHeroes();
      Sound.sparkle();
      try {
        speakCompanion(`Equipped the ${item.title || item.name}! Ready to slash away sugar bugs!`);
      } catch (err) {
        reportError(err, { service: 'store', op: 'speakCompanionReward' });
      }
      store.saveState(false, true);
      store.showReward(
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
    store.state.inventory = [...hero.inventory];

    store.addXP(30);
    Sound.fanfare();
    try { confetti({ particleCount: 60, spread: 70 }); } catch (err) { ignoreExpectedError('weapon unlock confetti skipped when canvas unavailable', err); }
    try {
      speakCompanion(item.voiceLine || item.defaultVoiceLine || `Awesome! You unlocked the ${item.title || item.name}!`);
    } catch (err) {
      reportError(err, { service: 'store', op: 'speakCompanionReward' });
    }

    store.logAction(`${hero.name} unlocked ${item.title || item.name}`, `Cost: ${coinCost} Tokens 🪙`);
    store.syncSelectedHeroWithHeroes();
    store.saveState(false, true);

    store.openMysterySurprise({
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
      store.syncSelectedHeroWithHeroes();
      Sound.sparkle();
      try {
        speakCompanion(`Minty Shield Upgrade active: ${item.title || item.name}! (+${item.shieldDurationBonusSec || 2}s Shield Duration)`);
      } catch (err) {
        reportError(err, { service: 'store', op: 'speakCompanionReward' });
      }
      store.saveState(false, true);
      store.showReward(
        'Minty Shield Upgrade Ready! ❄️',
        `${item.title || item.name} is active! Total Minty Shield bonus: +${store.getMintyShieldUpgradeDurationBonusSec(hero.id)}s.`,
        0,
        0,
        item.image
      );
      return { success: true, item, equipped: true, shieldDurationBonusSec: store.getMintyShieldUpgradeDurationBonusSec(hero.id) };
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
    store.state.inventory = [...hero.inventory];

    store.addXP(25);
    Sound.fanfare();
    try { confetti({ particleCount: 60, spread: 70 }); } catch (err) { ignoreExpectedError('shield unlock confetti skipped when canvas unavailable', err); }
    try {
      speakCompanion(item.voiceLine || `Roar! You unlocked ${item.title || item.name}!`);
    } catch (err) {
      reportError(err, { service: 'store', op: 'speakCompanionReward' });
    }

    store.logAction(
      `${hero.name} unlocked ${item.title || item.name}`,
      `Cost: ${coinCost} Tokens 🪙${sparkCost > 0 ? ` + ${sparkCost} Sparks ⚡` : ''}`
    );
    store.syncSelectedHeroWithHeroes();
    store.saveState(false, true);

    store.openMysterySurprise({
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
    return { success: true, item, isNew: true, shieldDurationBonusSec: store.getMintyShieldUpgradeDurationBonusSec(hero.id) };
  }

  // 2c. BATTLE MUSIC TRACKS (Equippable 1-at-a-time procedural battle rhythm style for AR Toothbrush Battles)
  if (item.subCategory === 'music_track' || item.category === 'Music') {
    const isMusicOwned = hero.inventory.includes(item.id) || hero.inventory.includes(item.title) || hero.inventory.includes(item.name);
    if (isMusicOwned) {
      if (!hero.equippedGear || typeof hero.equippedGear !== 'object' || Array.isArray(hero.equippedGear)) {
        hero.equippedGear = {};
      }
      hero.equippedGear.music = item.id;
      store.syncSelectedHeroWithHeroes();
      Sound.sparkle();
      try {
        speakCompanion(`Battle music set to ${item.title || item.name}! Let's brush to the beat!`);
      } catch (err) {
        reportError(err, { service: 'store', op: 'speakCompanionReward' });
      }
      store.saveState(false, true);
      store.showReward(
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
    store.state.inventory = [...hero.inventory];

    store.addXP(15);
    Sound.fanfare();
    try { confetti({ particleCount: 40, spread: 60 }); } catch (err) { ignoreExpectedError('music unlock confetti skipped when canvas unavailable', err); }
    try {
      speakCompanion(item.voiceLine || `Sweet new beat unlocked! ${item.title || item.name} is ready to rock your next battle!`);
    } catch (err) {
      reportError(err, { service: 'store', op: 'speakCompanionReward' });
    }

    store.logAction(`${hero.name} unlocked ${item.title || item.name}`, `Cost: ${coinCost} Tokens 🪙`);
    store.syncSelectedHeroWithHeroes();
    store.saveState(false, true);

    store.showReward(
      'New Battle Track Unlocked! 🎵',
      `${item.title || item.name} is now in your AR Battle jukebox!`,
      0,
      15,
      item.image
    );
    return { success: true, item, isNew: true };
  }

  // 2d. PET PEN TOYS: Per-hero unlocked playground toys
  const isCustomToy = item.subCategory === 'toy' ||
    item.category === 'Pet Toys' ||
    item.category === 'Toys' ||
    item.category === 'toy' ||
    Boolean(item.toyType) ||
    (store.state.parentCustomToys || []).some((t) => t && t.id === item.id);
  if (isCustomToy) {
    const isToyOwned = hero.inventory.includes(item.id) || hero.inventory.includes(item.title) || hero.inventory.includes(item.name);
    if (isToyOwned) {
      Sound.sparkle();
      store.showReward(
        '🎾 Toy Ready to Play!',
        `${item.title || item.name} is yours! Tap Play in the Shop.`,
        0,
        0,
        item.image
      );
      return { success: true, item, alreadyOwned: true };
    }

    const check = checkDualBalances();
    if (!check.ok) return { success: false, reason: check.reason };

    deductDualBalances();
    hero.inventory.push(item.id);
    store.state.inventory = [...hero.inventory];

    store.addXP(20);
    Sound.fanfare();
    try { confetti({ particleCount: 50, spread: 65 }); } catch (err) { ignoreExpectedError('toy unlock confetti skipped when canvas unavailable', err); }
    try {
      speakCompanion(item.cheerVoiceLine || item.voiceLine || `Yay! You unlocked ${item.title || item.name} for your pet!`);
    } catch (err) {
      reportError(err, { service: 'store', op: 'speakCompanionReward' });
    }

    store.logAction(
      `${hero.name} unlocked Pet Toy ${item.title || item.name}`,
      `Cost: ${coinCost} Tokens 🪙${sparkCost > 0 ? ` + ${sparkCost} Sparks ⚡` : ''}`
    );
    store.syncSelectedHeroWithHeroes();
    store.saveState(false, true);

    store.showReward(
      '🎾 Pet Toy Unlocked!',
      `${item.title || item.name} is yours! Tap Play in the Shop.`,
      0,
      20,
      item.image
    );
    return { success: true, item, isNew: true };
  }

  // 3. BADGES, TROPHIES, STICKERS & LOOT stand on the shelf in Hero HQ. What the hero and the pet wear stays on.
  const isForShelf = isCollectible(item);

  // 4. AVATAR & PET GEAR (Masks, Capes, Armor, Boots)
  // The hero wears these, so the pet keeps its own clothes.
  const isOnlyForHero = item.statBonusType === 'hero_xp';
  const isGearOwned = hero.inventory.includes(item.id) || hero.inventory.includes(item.title) || hero.inventory.includes(item.name);
  if (isGearOwned && isForShelf) {
    Sound.sparkle();
    store.showReward('It is yours!', `Put the ${item.title || item.name} on your shelf in Hero HQ.`, 0, 0, item.image);
    return { success: true, item, alreadyOwned: true };
  }
  if (isGearOwned) {
    hero.equippedPetGear = item.title || item.name;
    store.state.equippedPetGear = item.title || item.name;
    const socket = item.targetPetSocket || item.subcategory || item.socket || 'head';
    if (!isOnlyForHero) store.equipPetStudioGear(activePetId, socket, item.id);

    Sound.sparkle();
    try {
      speakCompanion(`Equipped the ${item.title || item.name}! Looking heroic!`);
    } catch (err) {
      reportError(err, { service: 'store', op: 'speakCompanionReward' });
    }

    store.syncSelectedHeroWithHeroes();
    store.saveState(false, true);
    store.showReward(
      'Gear Equipped! 🛡️',
      isOnlyForHero
        ? `${hero.name} is wearing the ${item.title || item.name}!`
        : `Your avatar and pet companion are now equipped with ${item.title || item.name}!`,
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
  store.state.inventory = [...hero.inventory];
  if (!isForShelf) {
    hero.equippedPetGear = item.title || item.name;
    store.state.equippedPetGear = item.title || item.name;
  }

  if (!isOnlyForHero && !isForShelf && (item.targetPetSocket || item.subcategory || item.socket || item.isParentCrafted)) {
    const targetSocket = item.targetPetSocket || item.subcategory || item.socket || 'head';
    store.equipPetStudioGear(activePetId, targetSocket, item.id);
    const _petGearCat = _getPetGearCatalog();
    if (_petGearCat[targetSocket]) {
      const catItem = _petGearCat[targetSocket].find(g => g.id === item.id);
      if (catItem) catItem.unlocked = true;
    }
  }

  store.addXP(25);
  Sound.coin();
  try {
    speakCompanion(item.voiceLine || `Roar! You unlocked ${item.title || item.name}!`);
  } catch (err) {
    reportError(err, { service: 'store', op: 'speakCompanionReward' });
  }

  store.logAction(`${hero.name} bought ${item.title || item.name}`, `Cost: ${coinCost} Tokens 🪙`);
  store.syncSelectedHeroWithHeroes();
  store.saveState(false, true);

  store.openMysterySurprise({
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
}

const SNACK_NEEDS = { hunger_boost: 'hunger', joy_boost: 'joy', energy_boost: 'energy', hygiene_boost: 'hygiene' };

/**
 * What one bite gives a pet: the same for every snack, and the bonus on its card on top.
 * The Android app does the same in HouseholdKidShop.kt.
 */
export function snackGives(item) {
  const gives = { hunger: 35, hygiene: 0, joy: 20, energy: 15 };
  const need = SNACK_NEEDS[item?.statBonusType];
  if (need) gives[need] += Math.min(100, Math.max(0, Math.trunc(Number(item.statBonusPercent)) || 0));
  return gives;
}

function givePetNeeds(store, pId, gives) {
  const stats = store.ensurePetStats(pId);
  stats.hunger = Math.min(100, (stats.hunger || 50) + gives.hunger);
  stats.joy = Math.min(100, (stats.joy || 50) + gives.joy);
  stats.energy = Math.min(100, (stats.energy || 50) + gives.energy);
  if (gives.hygiene) stats.hygiene = Math.min(100, (stats.hygiene || 50) + gives.hygiene);

  const sanct = store.getPetSanctuaryState();
  if (sanct) {
    if (!sanct.petNeedsMap) sanct.petNeedsMap = {};
    if (!sanct.petNeedsMap[pId]) {
      sanct.petNeedsMap[pId] = { hunger: 70, hygiene: 80, joy: 80, energy: 80 };
    }
    const needs = sanct.petNeedsMap[pId];
    needs.hunger = Math.min(100, (needs.hunger ?? 50) + gives.hunger);
    needs.joy = Math.min(100, (needs.joy ?? 50) + gives.joy);
    needs.energy = Math.min(100, (needs.energy ?? 50) + gives.energy);
    if (gives.hygiene) needs.hygiene = Math.min(100, (needs.hygiene ?? 50) + gives.hygiene);
    store.touchPetNeeds(sanct, pId);
  }
}

/** What a pet gets from playing: the need that a toy names, and joy when it names none. No XP, so it can't be farmed. */
export function toyGives(toy) {
  const need = String(toy?.statRefillTarget || toy?.statRefillType || 'joy').toLowerCase();
  const amount = Math.min(100, Math.max(0, Math.trunc(Number(toy?.statRefillAmount ?? 20)) || 0));
  const gives = { hunger: 0, hygiene: 0, joy: 0, energy: 0 };
  if (need === 'all') return { hunger: amount, hygiene: amount, joy: amount, energy: amount };
  gives[need in gives ? need : 'joy'] = amount;
  return gives;
}

/** The pet that is with the kid plays with a toy the kid has. */
export function playWithPetToy(store, toyId) {
  const hero = store.state.selectedHero;
  const toy = store.findShopItem(toyId);
  const has = [toy?.id, toy?.title, toy?.name].some((name) => name && hero?.inventory?.includes(name));
  if (!has) return { success: false, reason: 'Not owned' };
  const pet = store.getActivePet() || { id: '1', name: 'Rex the T-Rex' };
  const gives = toyGives(toy);
  givePetNeeds(store, String(pet.id), gives);
  Sound.sparkle();
  const words = Object.entries(gives).filter(([, amount]) => amount > 0)
    .map(([need, amount]) => `+${amount} ${need[0].toUpperCase()}${need.slice(1)}`).join(', ');
  store.showReward('Playtime! 🎾', `${pet.name} played with the ${toy.title || toy.name}!${words ? ` (${words})` : ''}`, 0, 0, toy.image || null, 'pets');
  store.syncSelectedHeroWithHeroes();
  store.saveState();
  return { success: true, gives };
}

// Feed a consumable snack from kid profile's inventory to the active pet
export function feedPetConsumableSnack(store, snackId) {
  const hero = store.state.selectedHero;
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
    store.showNotice({
      title: 'Out of Treats!',
      message: 'No servings remaining for this snack! Buy more in the Hero Shop.',
      tone: 'warning',
      icon: 'nutrition'
    });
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

  const item = store.findShopItem(snackId);

  // Feed active pet
  const activePet = store.getActivePet() || { id: '1', name: 'Rex the T-Rex' };
  const pId = String(activePet.id);
  const gives = snackGives(item);
  givePetNeeds(store, pId, gives);

  store.addPetXP(pId, 15);
  store.addXP(10);
  Sound.snackMunch();
  try {
    confetti({ particleCount: 30, spread: 45, origin: { y: 0.6 } });
  } catch (err) {
    ignoreExpectedError('pet snack confetti skipped when canvas unavailable', err);
  }

  const voiceMsg = item?.voiceLine || item?.defaultVoiceLine || `Munch munch! ${activePet.name} loved the ${item?.title || item?.name || 'snack'}! Super tasty!`;
  try {
    speakCompanion(voiceMsg);
  } catch (err) {
    reportError(err, { service: 'store', op: 'speakCompanionReward' });
  }

  store.showReward(
    'Yum! Snack Time! 🍎',
    `Fed ${item?.title || item?.name || 'treat'} to ${activePet.name}! (+${gives.hunger} Hunger, +${gives.joy} Joy, +${gives.energy} Energy${gives.hygiene ? `, +${gives.hygiene} Hygiene` : ''})\n${newRemaining} servings remaining.`,
    0,
    0,
    item?.image || null,
    'nutrition'
  );

  store.syncSelectedHeroWithHeroes();
  store.saveState();
  return { success: true, servingsRemaining: newRemaining };
}

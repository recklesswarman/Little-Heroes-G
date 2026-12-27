/**
 * src/state/workflows/petSanctuaryWorkflow.js
 *
 * Deferred pet expedition reward claiming workflow extracted from src/state/store.js.
 * Preloaded by src/views/viewRegistry.js when opening the `pet_sanctuary` route.
 */

import { Sound } from '../../audio/soundFacade.js';
import { safeConfetti } from '../../utils/safeConfetti.js';
import { HABIT_COINS } from '../../utils/userCopy.js';
import { secureRandomHex } from '../../utils/secureRandom.js';
import { getPetsDatabase } from '../petFallbacks.js';
import { getCatalog } from '../storeCatalogs.js';

const confetti = safeConfetti;
const EXPEDITION_HISTORY_CAP = 50;
const getExpeditionBiome = (id) => getCatalog('petExpeditions')?.getExpeditionBiome?.(id) || null;
const calculateExpeditionAffinity = (...args) =>
  getCatalog('petExpeditions')?.calculateExpeditionAffinity?.(...args) || { multiplier: 1, label: 'Ready' };
const generateExpeditionRewards = (...args) =>
  getCatalog('petExpeditions')?.generateExpeditionRewards?.(...args) || { coins: 25, xp: 30, sparks: 10, artifact: null };

export function startPetExpedition(store, petId, biomeId = 'fern_woods', durationMinutes = 15, snackPacked = false) {
  const hero = store.getSelectedHero();
  store._ensureHeroJourneyFields(hero);
  const rawPetId = petId || (hero && hero.activePetId) || '1';
  const durationMs = durationMinutes * 60 * 1000;
  const now = Date.now();

  const activeList = hero.activeExpeditions;
  const heroLevel = hero?.level || 1;
  const maxSlots = heroLevel >= 3 ? 2 : 1;

  const pId = Number(rawPetId) || rawPetId;
  const isAlreadyExploring = activeList.some((e) => String(e.petId) === String(pId));
  if (!isAlreadyExploring && activeList.length < maxSlots) {
    const builtInPets = getPetsDatabase();
    const pet = store.state.pets.find((p) => String(p.id) === String(pId)) || builtInPets.find((p) => String(p.id) === String(pId)) || store.state.pets[0] || builtInPets[0];
    const biome = getExpeditionBiome(biomeId);
    const affinity = calculateExpeditionAffinity(pet, biomeId);

    // If snack packed, deduct small treat tokens (free if insufficient)
    if (snackPacked && (hero.coins || 0) >= 5) {
      hero.coins -= 5; // LEGACY_LEDGER: intercepted by attachLedgerBridge(store) in authoritative mode
    }

    const expeditionRecord = {
      id: 'exp_' + now + '_' + secureRandomHex(2),
      petId: pId,
      petName: pet.name,
      petAvatar: pet.avatar,
      biomeId: biome.id,
      biomeName: biome.name,
      biomeEmoji: biome.emoji,
      durationMinutes,
      startTime: now,
      endTime: now + durationMs,
      snackPacked,
      affinityBonus: affinity.hasAffinity
    };

    activeList.push(expeditionRecord);

    store.logAction(
      `${pet.name} departed for ${biome.name}! 🎒🗺️`,
      `${durationMinutes}-min expedition • ${affinity.hasAffinity ? '+35% Affinity Bonus 🌟' : 'Perimeter Exploration'}`
    );
  }

  const sanct = store._syncSanctuaryExpeditionForHero(hero);
  store.syncActiveHeroMirrorsToState();

  Sound.tap();
  if (store.state.expeditionModal) {
    store.state.expeditionModal.activeTab = 'active';
  }

  store.saveState();

  return {
    success: true,
    expedition: sanct.expedition
  };
}

export function claimExpeditionRewards(store, expeditionId) {
  const currentHero = store.getSelectedHero();
  store._ensureHeroJourneyFields(currentHero);
  let activeList = currentHero.activeExpeditions;
  if (Array.isArray(store.state.activeExpeditions) && store.state.activeExpeditions !== activeList) {
    const hasInMirror = expeditionId
      ? store.state.activeExpeditions.some(e => e.id === expeditionId)
      : store.state.activeExpeditions.length > 0;
    if (hasInMirror && (!expeditionId || !activeList.some(e => e.id === expeditionId))) {
      currentHero.activeExpeditions = store.state.activeExpeditions;
      activeList = currentHero.activeExpeditions;
    }
  }
  const sanct = store.getPetSanctuaryState();

  if (!expeditionId && activeList.length === 0 && sanct.expedition && sanct.expedition.active) {
    const exp = sanct.expedition;
    const elapsed = Date.now() - exp.startTime;
    if (elapsed >= exp.durationMs) {
      currentHero.coins = (currentHero.coins || 0) + 100;
      store.addPetCareXp(exp.petId, 20);
      store.addXP(35);
      sanct.expedition = { active: false };
      store.syncActiveHeroMirrorsToState();
      Sound.fanfare();
      confetti({ particleCount: 80, spread: 80, origin: { y: 0.5 } });
      store.saveState();
      return { coins: 100, sparks: 20, xp: 35 };
    }
    return null;
  }

  if (!expeditionId && activeList.length > 0) {
    const now = Date.now();
    const ready = activeList.find(e => now >= e.endTime);
    if (ready) expeditionId = ready.id;
  }

  const expIdx = activeList.findIndex(e => e.id === expeditionId);
  if (expIdx === -1) return null;

  const expedition = activeList[expIdx];
  const pet = store.state.pets.find(p => String(p.id) === String(expedition.petId)) || store.state.pets[0];

  const rewards = generateExpeditionRewards(expedition, pet);

  // 1. Award Pet Training XP to exploring pet
  store.addPetCareXp(pet.id, rewards.sparksAwarded);

  // 2. Award Tokens & XP to hero
  currentHero.coins = (currentHero.coins || 0) + rewards.coinsAwarded;
  store.addXP(rewards.xpAwarded);

  // 3. Companion Pet Joy & Energy Boost
  const pStats = store.ensurePetStats(pet.id);
  pStats.joy = Math.min(100, (pStats.joy || 80) + 25);
  pStats.energy = Math.min(100, (pStats.energy || 70) + 15);

  // 4. Artifact Drop (scoped to active hero)
  if (rewards.artifactDropped) {
    const alreadyHas = currentHero.unlockedArtifacts.some(a => a && a.id === rewards.artifactDropped.id);
    if (!alreadyHas) {
      currentHero.unlockedArtifacts.push(rewards.artifactDropped);
    }
  }

  // 5. Exclusive Pet Gear Drop
  if (rewards.gearDropped) {
    if (!store.state.inventory) store.state.inventory = [];
    if (!store.state.inventory.includes(rewards.gearDropped.name)) {
      store.state.inventory.push(rewards.gearDropped.name);
    }
    if (!currentHero.inventory) currentHero.inventory = [];
    if (!currentHero.inventory.includes(rewards.gearDropped.name)) {
      currentHero.inventory.push(rewards.gearDropped.name);
    }
  }

  // 6. Save Postcard to active hero's Expedition History (capped at EXPEDITION_HISTORY_CAP)
  currentHero.expeditionHistory.unshift({
    ...expedition,
    claimedAt: Date.now(),
    rewards: rewards,
    postcard: rewards.postcard
  });
  if (currentHero.expeditionHistory.length > EXPEDITION_HISTORY_CAP) {
    currentHero.expeditionHistory.length = EXPEDITION_HISTORY_CAP;
  }

  // Remove from active hero's active expeditions and resync sanctuary & mirrors
  activeList.splice(expIdx, 1);
  store._syncSanctuaryExpeditionForHero(currentHero);
  store.syncActiveHeroMirrorsToState();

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
  if (!store.state.taskCompletionLogs) store.state.taskCompletionLogs = [];
  store.state.taskCompletionLogs.unshift(completionLog);
  if (store.state.taskCompletionLogs.length > 200) {
    store.state.taskCompletionLogs.pop();
  }
  store.markDomainDirty('task_logs');

  store.enqueuePendingApproval({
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

  store.logAction(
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

  store.showReward(
    `${pet.name.toUpperCase()} RETURNED! 🎒🎉`,
    `⚡ +${rewards.sparksAwarded * 2} Training XP for ${pet.name}!\n🪙 +${rewards.coinsAwarded} ${HABIT_COINS} & +${rewards.xpAwarded} XP!\n💌 New illustrated postcard added to your Journal!${dropMessage}${gearMessage}`,
    rewards.coinsAwarded,
    rewards.xpAwarded,
    null,
    'explore'
  );

  store.saveState();

  return {
    rewards,
    pet,
    expedition
  };
}

/**
 * src/state/workflows/bedtimeStoryWorkflow.js
 *
 * Deferred bedtime story completion workflow extracted from src/state/store.js.
 * Preloaded by src/views/viewRegistry.js when opening the `bedtime_story` route.
 */

import { Sound } from '../../audio/soundFacade.js';
import { generateId } from '../../utils/idGenerator.js';

export function completeBedtimeStory(store, storyData) {
  const requestedHeroId = storyData?.heroId || null;
  const selectedHero = store.state.selectedHero;
  const heroInArray = requestedHeroId
    ? (store.state.heroes || []).find(h => h.id === requestedHeroId)
    : (selectedHero ? (store.state.heroes || []).find(h => h.id === selectedHero.id) : null);
  const isSelectedHeroTarget = Boolean(
    selectedHero && (!requestedHeroId || selectedHero.id === requestedHeroId)
  );
  const hero = isSelectedHeroTarget
    ? selectedHero
    : (heroInArray || selectedHero || (store.state.heroes && store.state.heroes[0]));
  const heroId = requestedHeroId || hero?.id || 'hero_1';

  // Always save/update the story in the bookshelf first so no story is ever lost,
  // even if today's sleep_on_time reward is already pending parent approval.
  // Remember the plot first: memory must not depend on whether today's reward is pending approval.
  store.commitStoryMemory(heroId, storyData);
  const savedStory = store.saveBedtimeStory(storyData, heroId);

  // Anti-Repetition Story Memory:
  // Track last 25 story records containing { seed, archetype, title, chapterOpenings, timestamp } per child (heroId)
  if (hero) {
    const chapterOpenings = Array.isArray(storyData?.chapters)
      ? storyData.chapters.map(ch => (ch.chapterText || ch.text || '').slice(0, 120)).filter(Boolean)
      : (Array.isArray(storyData?.acts) ? storyData.acts.map(a => (a.text || '').slice(0, 120)).filter(Boolean) : []);

    if (!Array.isArray(hero.bedtimeHistory)) {
      hero.bedtimeHistory = [];
    }
    const explicitStoryId = storyData?.id || null;
    const alreadyRecorded = Boolean(
      explicitStoryId && hero.bedtimeHistory.some(entry => entry && entry.id === explicitStoryId)
    );
    if (!alreadyRecorded) {
      hero.bedtimeHistory.unshift({
        id: explicitStoryId || `story_${Date.now()}`,
        seed: storyData?.seed || storyData?.combinatorialSeed || storyData?.childContext?.antiRepetition?.deterministicSeed || Date.now(),
        archetype: storyData?.archetype || storyData?.archetypeId || storyData?.realmId || 'calm_journey',
        archetypeId: storyData?.archetypeId || storyData?.archetype || storyData?.realmId || 'calm_journey',
        realmId: storyData?.realmId || undefined,
        title: storyData?.title || 'Bedtime Story',
        moralId: storyData?.moralId || 'brave_dark',
        chapterOpenings,
        timestamp: Date.now()
      });
      if (hero.bedtimeHistory.length > 25) {
        hero.bedtimeHistory = hero.bedtimeHistory.slice(0, 25);
      }
    }
    if (isSelectedHeroTarget && heroInArray && heroInArray !== hero) {
      heroInArray.bedtimeHistory = hero.bedtimeHistory;
    }
  }

  // Enforce the one completion payout at a time invariant:
  // Call isTaskPendingApproval('sleep_on_time', hero.id). If true, return failure message.
  if (store.isTaskPendingApproval('sleep_on_time', heroId)) {
    return {
      success: false,
      alreadyPending: true,
      story: savedStory,
      message: 'Bedtime story completion is already pending parent approval.'
    };
  }

  // Dynamically calculate rewards from parent-configured settings using getWaypointRewards('wp_bedtime')
  const wpRewards = store.getWaypointRewards('wp_bedtime') || {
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
    hero.coins = (hero.coins || 0) + coinsAwarded; // LEGACY_LEDGER (delegated from bridged store method)
    hero.tokens = (hero.tokens ?? hero.coins ?? 0);
    hero.xp = (hero.xp || 0) + xpAwarded; // LEGACY_LEDGER (delegated from bridged store method)
    store.addPetSparks(hero.activePetId || '1', sparksAwarded, hero.id);

    // Also mirror to matching hero in heroes array when target is selectedHero
    const hIdx = (store.state.heroes || []).findIndex(h => h.id === hero.id);
    if (hIdx !== -1 && store.state.heroes[hIdx] !== hero) {
      store.state.heroes[hIdx].coins = hero.coins;
      store.state.heroes[hIdx].tokens = hero.tokens;
      store.state.heroes[hIdx].xp = hero.xp;
      store.state.heroes[hIdx].bedtimeHistory = hero.bedtimeHistory;
    }

    const logId = generateId('compl_', 7);
    const approvalReqId = 'task_point_approval_bedtime_story_' + Date.now();
    const nowIso = new Date().toISOString();

    if (!store.state.taskCompletionLogs) store.state.taskCompletionLogs = [];
    store.state.taskCompletionLogs.unshift({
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
    if (store.state.taskCompletionLogs.length > 200) store.state.taskCompletionLogs.pop();
    store.markDomainDirty('task_logs');

    // Gold Points are NEVER auto-issued. Queue Gold Points in pendingApprovals with full delta schema
    store.enqueuePendingApproval({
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
  const aliases = store.getTaskAliasGroup('sleep_on_time');
  (store.state.habitIslands || []).forEach(h => {
    if (aliases.includes(h.id)) {
      h.completed = true;
      h.pointsApproved = false;
      store.markDomainDirty('habits');
    }
  });
  (store.state.taskForest || []).forEach(t => {
    if (aliases.includes(t.id)) {
      t.completed = true;
      t.pointsApproved = false;
      store.markDomainDirty('tasks');
    }
  });

  // Quiet habit sync: award pet-care bond/pearly gleam for the bedtime habit (sparks already awarded above).
  const activePet = store.getActivePet ? store.getActivePet() : null;
  const petName = activePet?.name || activePet?.shortName || 'Rex';

  store.syncHabitPetCare('sleep_on_time', 'daily_routine', hero?.activePetId, false);
  store.toggleBedtimeLullaby(true);

  // Non-blocking log per kid_voice_companion_guidelines.md (NO blocking full-screen modal)
  store.logAction('Completed Bedtime Storybook Adventure', `Read "${storyData?.title || 'Bedtime Story'}" with ${petName}. +${coinsAwarded} 🪙 auto-issued, +${sparksAwarded} ⚡. (${pointsToQueue} Points ⭐ pending Parent Approval)`);

  if (typeof Sound?.bloop === 'function') Sound.bloop();

  store.saveState();

  return {
    success: true,
    story: savedStory,
    rewardCoins: coinsAwarded,
    rewardSparks: sparksAwarded,
    sparksAwarded: sparksAwarded,
    rewardXp: xpAwarded,
    pendingPoints: pointsToQueue
  };
}

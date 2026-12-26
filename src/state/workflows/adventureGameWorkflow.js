/**
 * src/state/workflows/adventureGameWorkflow.js
 *
 * Deferred adventure learning game completion workflow extracted from src/state/store.js.
 * Preloaded by src/views/viewRegistry.js when opening the `world_map` route.
 */

import { Sound } from '../../audio/soundFacade.js';
import { safeConfetti } from '../../utils/safeConfetti.js';
import { generateId } from '../../utils/idGenerator.js';
import { getCatalog } from '../storeCatalogs.js';
import { formatCompanionText } from '../../services/offlinePersonalization.js';

const confetti = safeConfetti;
const _getAdventureGames = () => getCatalog('learningGames')?.ADVENTURE_GAMES || [];

export function completeAdventureGame(store, gameId, score = 3, maxScore = 3, deps = {}) {
  const game = _getAdventureGames().find(g => g.id === gameId);
  if (!game) return { stars: 1, coins: 25, xp: 30, sparks: 10 };

  const currentHero = store.state.selectedHero;
  const activePet = store.getActivePet();
  const petId = activePet.id || 1;
  const resolvedGameTitle = formatCompanionText(game.title, activePet);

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
  // and per-hero hero.gameMasteryMap (mirrored onto store.state.gameMasteryMap)
  store.recordAdventureGameMastery(gameId, safeScore, safeMax, currentHero?.id);

  // Calculate rewards
  const baseCoins = game.rewardCoins || 25;
  const bonusCoins = starsEarned === 3 ? 15 : starsEarned === 2 ? 10 : 5;
  const totalCoins = baseCoins + bonusCoins;
  const totalXP = (game.rewardXP || 30) + (starsEarned * 10);
  const sparksEarned = 10;

  // Auto-issue coins & XP
  currentHero.coins = (currentHero.coins || 0) + totalCoins;
  store.addXP(totalXP);

  // Grant Pet Training XP to companion
  store.addPetCareXp(petId, sparksEarned);

  // Boost Joy and Energy of active companion
  const pStats = store.ensurePetStats(petId);
  pStats.joy = Math.min(100, (pStats.joy || 80) + 15);
  pStats.energy = Math.min(100, (pStats.energy || 70) + 10);

  // Log to taskCompletionLogs for Parent Portal Pillar 2 (Cognitive & Motor Milestones)
  // sync. Coins/XP/sparks auto-issue above; Gold Points are queued below
  // for Parent Approval instead of being logged as already-approved.
  const logId = generateId('adv_', 6);
  const approvalReqId = 'task_adventure_' + gameId + '_' + Date.now();
  const pendingPoints = starsEarned * 5;
  store._recordTaskCompletionAndApproval({
    logId,
    approvalReqId,
    taskId: gameId,
    taskTitle: resolvedGameTitle,
    zone: 'Adventure Learning Games',
    heroId: currentHero.id,
    heroName: currentHero.name,
    coinsAwarded: totalCoins,
    pendingPoints,
    logExtra: {
      subject: game.subject,
      realm: game.realm || resolvedGameTitle,
      starsEarned,
      score,
      maxScore,
      xpAwarded: totalXP
    },
    approvalExtra: {
      taskTitle: resolvedGameTitle,
      xpAwarded: totalXP,
      sparksAwarded: sparksEarned
    }
  });

  if (typeof deps.recordJourneyCompletion === 'function') {
    deps.recordJourneyCompletion(store, {
      heroId: currentHero.id,
      kind: 'learning',
      taskId: gameId,
      title: resolvedGameTitle,
      zone: 'Adventure Learning Games',
      boostExpedition: true
    });
  }

  store.logAction(
    `${currentHero.name} mastered ${game.realm || resolvedGameTitle} (${starsEarned}⭐)`,
    `+${totalCoins} Tokens 🪙 auto-issued, +${totalXP} XP, +${sparksEarned * 2} Training XP ⚡ for ${activePet.name} (${pendingPoints} Points ⭐ pending Parent Approval)`
  );

  Sound.fanfare();
  confetti({
    particleCount: 100,
    spread: 90,
    origin: { y: 0.5 },
    colors: ['#f1c40f', '#2ecc71', '#3498db', '#e67e22', '#9b59b6']
  });

  store.saveState(false, false, ['world_map', 'adventure_games', 'adaptive_mastery', 'analytics', 'approvals', 'wallet', 'header']);

  return {
    stars: starsEarned,
    coins: totalCoins,
    xp: totalXP,
    sparks: sparksEarned
  };
}

/**
 * arcadeManager.js
 * 
 * Central manager to launch Starlight Arcade games and query game metadata.
 */

import { ARCADE_GAMES_METADATA } from './arcadeMetadata.js';
import { reportError } from '../services/telemetryService.js';

let activeArcadeModal = null;
let launchToken = 0;

export async function launchArcadeGame(gameId, options = {}) {
  const currentToken = ++launchToken;
  if (activeArcadeModal) {
    const previous = activeArcadeModal;
    activeArcadeModal = null;
    previous.close();
  }

  let ArcadeModal;
  try {
    ({ ArcadeModal } = await import('./ArcadeModal.js'));
  } catch (err) {
    reportError(err, { service: 'arcadeManager', op: 'launchArcadeGame', gameId });
    return null;
  }

  if (currentToken !== launchToken) {
    return null;
  }

  const modal = new ArcadeModal(gameId, options);
  activeArcadeModal = modal;
  modal.open();
  return modal;
}

export function closeActiveArcadeGame() {
  launchToken++;
  if (activeArcadeModal) {
    const previous = activeArcadeModal;
    activeArcadeModal = null;
    previous.close();
  }
}

export function getArcadeGameMeta(gameId) {
  return ARCADE_GAMES_METADATA[gameId] || null;
}

export { ARCADE_GAMES_METADATA };

/**
 * arcadeManager.js
 * 
 * Central manager to launch Starlight Arcade games and query game metadata.
 */

import { ARCADE_GAMES_METADATA } from './arcadeMetadata.js';
import { reportError } from '../services/telemetryService.js';
import { store } from '../state/store.js';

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
    const loadModal = typeof options._loadModal === 'function'
      ? options._loadModal
      : () => import('./ArcadeModal.js');
    ({ ArcadeModal } = await loadModal());
  } catch (err) {
    reportError(err, { service: 'arcadeManager', op: 'launchArcadeGame', gameId });
    if (currentToken === launchToken && typeof store?.showNotice === 'function') {
      const meta = ARCADE_GAMES_METADATA[gameId];
      const gameTitle = meta?.title || 'Starlight Arcade';
      store.showNotice({
        title: 'Could Not Open Game',
        message: `${gameTitle} had trouble starting. Check your connection and try again.`,
        tone: 'warning',
        actionLabel: 'Try Again',
        onAction: () => {
          if (typeof store.closeNotice === 'function') store.closeNotice();
          launchArcadeGame(gameId, options);
        }
      });
    }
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

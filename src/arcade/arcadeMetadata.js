/**
 * arcadeMetadata.js
 *
 * Lightweight metadata for Starlight Arcade mini-games so callers (such as
 * arcadeManager.js and DancePartyView.js) can query game info without
 * statically bundling ArcadeModal.js or any HTML5 Canvas game engines.
 */

export const ARCADE_GAMES_METADATA = {
  starlight_runner: {
    id: 'starlight_runner',
    title: 'Starlight Dino Runner',
    shortTitle: 'Dino Runner',
    subtitle: 'Endless side-scroller with double-jump & fruit collecting',
    icon: '🦖',
    themeColor: '#10b981',
    borderColor: 'border-emerald-500/40',
    bgBadge: 'bg-emerald-500/20 text-emerald-300'
  },
  germ_busters: {
    id: 'germ_busters',
    title: 'Germ Busters',
    shortTitle: 'Germ Busters',
    subtitle: 'Whack-a-mole reflex fun cleansing sugar bugs & tartar',
    icon: '🪥',
    themeColor: '#00d2d3',
    borderColor: 'border-cyan-500/40',
    bgBadge: 'bg-cyan-500/20 text-cyan-300'
  },
  bubble_cannon: {
    id: 'bubble_cannon',
    title: 'Celestial Bubble Cannon',
    shortTitle: 'Bubble Cannon',
    subtitle: 'Aim & launch treat orbs to match 3+ celestial bubbles',
    icon: '🫧',
    themeColor: '#f59e0b',
    borderColor: 'border-amber-500/40',
    bgBadge: 'bg-amber-500/20 text-amber-300'
  },
  maze_explorer: {
    id: 'maze_explorer',
    title: 'Toddler Maze Explorer',
    shortTitle: 'Maze Explorer',
    subtitle: 'Path-tracing labyrinth guiding your pet to treasure',
    icon: '🗺️',
    themeColor: '#ffb961',
    borderColor: 'border-amber-400/40',
    bgBadge: 'bg-amber-400/20 text-amber-200'
  }
};

export const DEFAULT_HQ_THEME_ID = 'dino_treehouse';

export function createDefaultHeroHQ() {
  return {
    themeId: DEFAULT_HQ_THEME_ID,
    isNightMode: false,
    equippedFurniture: {
      bed: 'dino_leaf_canopy',
      petLounge: 'giant_beanbag',
      desk: 'hologram_mission_table',
      decor: 'starlight_projector_lamp',
      rug: 'hero_road_rug'
    },
    unlockedFurnitureIds: [
      'dino_leaf_canopy',
      'giant_beanbag',
      'hologram_mission_table',
      'starlight_projector_lamp',
      'hero_road_rug'
    ],
    furnitureOwners: {},
    featuredTrophyIds: ['rookie_hero_crest'],
    redecorateDrawerOpen: false,
    redecorateActiveCategory: 'themes'
  };
}

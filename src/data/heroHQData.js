import { resolvePublicAssetUrl } from '../utils/assetUrl.js';
// Hero HQ & Superhero Hideout Studio Data Catalog
// Contains Room Themes, Furniture across 5 placement slots, and Trophy generation logic.

import { SECRET_SHRINES } from './worldMapData.js';
import { TOY_FURNITURE } from './toyItems.js';

export const ROOM_THEMES = [
  {
    id: 'dino_treehouse',
    name: '🌿 Dino Treehouse Grotto',
    shortName: 'Dino Treehouse',
    desc: 'Living treetop sanctuary with jungle vines, ancient wooden planks, and glowing canopy fireflies.',
    emoji: '🌿',
    bgGradient: 'from-emerald-950 via-teal-900 to-amber-950',
    floorColor: 'bg-emerald-900/60 border-emerald-700/50',
    wallColor: 'from-emerald-900/40 to-teal-950/80',
    accentColor: 'text-emerald-400',
    bannerBadge: 'Nature Hideout',
    ceilingStars: 'text-amber-200',
    ambientSound: 'nature'
  },
  {
    id: 'galactic_starship',
    name: '🚀 Galactic Starship Command',
    shortName: 'Starship Command',
    desc: 'Deep cosmic bridge with starlight observation viewport, neon cyan bulkheads, and warp thruster glows.',
    emoji: '🚀',
    bgGradient: 'from-slate-950 via-indigo-950 to-cyan-950',
    floorColor: 'bg-slate-900/70 border-cyan-500/40',
    wallColor: 'from-indigo-950/60 to-slate-950/90',
    accentColor: 'text-cyan-400',
    bannerBadge: 'Sci-Fi Bridge',
    ceilingStars: 'text-cyan-200',
    ambientSound: 'scifi'
  },
  {
    id: 'coral_grotto',
    name: '🌊 Starlight Coral Grotto',
    shortName: 'Coral Grotto',
    desc: 'Shimmering underwater palace with iridescent sea glass tiles, glowing pearls, and dancing ocean rays.',
    emoji: '🌊',
    bgGradient: 'from-cyan-950 via-blue-900 to-teal-950',
    floorColor: 'bg-teal-900/60 border-teal-400/40',
    wallColor: 'from-teal-950/50 to-blue-950/90',
    accentColor: 'text-teal-300',
    bannerBadge: 'Ocean Realm',
    ceilingStars: 'text-teal-200',
    ambientSound: 'water'
  },
  {
    id: 'wizard_spire',
    name: '🔮 Enchanted Wizard Spire',
    shortName: 'Wizard Spire',
    desc: 'Floating arcane chamber with mystic purple stonework, golden constellation runes, and floating spellbooks.',
    emoji: '🔮',
    bgGradient: 'from-purple-950 via-fuchsia-950 to-slate-950',
    floorColor: 'bg-purple-900/60 border-fuchsia-500/40',
    wallColor: 'from-purple-950/60 to-slate-950/90',
    accentColor: 'text-fuchsia-400',
    bannerBadge: 'Mystic Spire',
    ceilingStars: 'text-fuchsia-200',
    ambientSound: 'magic'
  },
  {
    id: 'superhero_neon',
    name: '⚡ Metro Superhero Hideout',
    shortName: 'Hero Hideout',
    desc: 'High-tech secret cavern beneath Metro City with yellow warning chevrons, titanium plating, and glowing hero crest.',
    emoji: '⚡',
    bgGradient: 'from-zinc-950 via-slate-900 to-amber-950',
    floorColor: 'bg-zinc-900/70 border-amber-500/40',
    wallColor: 'from-zinc-950/70 to-slate-950/90',
    accentColor: 'text-amber-400',
    bannerBadge: 'Metro HQ',
    ceilingStars: 'text-yellow-200',
    ambientSound: 'tech'
  }
];

import {
  DEFAULT_HQ_THEME_ID,
  resolveDefaultHQThemeId,
  createDefaultHeroHQ,
  computeHeroHQProgressionStats
} from './heroHQDefaults.js';

export {
  DEFAULT_HQ_THEME_ID,
  resolveDefaultHQThemeId,
  createDefaultHeroHQ,
  computeHeroHQProgressionStats
};

export const FURNITURE_SLOTS = [
  { id: 'bed', name: 'Bed & Napping Pod', emoji: '🛏️' },
  { id: 'petLounge', name: 'Pet Play & Lounge', emoji: '🛋️' },
  { id: 'desk', name: 'Mission Desk', emoji: '🖥️' },
  { id: 'decor', name: 'Light & Decor', emoji: '💡' },
  { id: 'rug', name: 'Floor Mat & Rug', emoji: '🧶' }
];

export const FURNITURE_ITEMS = [
  // --- BEDS (Slot: bed) ---
  {
    id: 'dino_leaf_canopy',
    name: 'Dino Leaf Canopy Bed',
    slot: 'bed',
    desc: 'Hand-woven jungle hammock shaded by giant prehistoric palm fronds.',
    icon: '🍃',
    emoji: '🛏️',
    costCoins: 0,
    unlockedByDefault: true,
    interactiveType: 'sleep',
    actionPrompt: 'Take a Hero Snooze',
    themeId: 'dino_treehouse'
  },
  {
    id: 'starship_sleep_pod',
    name: 'Galactic Cryo-Pod',
    slot: 'bed',
    desc: 'Pressurized sleep chamber with bio-monitors and starlight viewscreen.',
    icon: '🚀',
    emoji: '🛸',
    costCoins: 80,
    milestoneRequirement: '3_day_brush_streak',
    reqLabel: '3-Day Brushing Streak',
    interactiveType: 'sleep',
    actionPrompt: 'Recharge Energy Core',
    themeId: 'galactic_starship'
  },
  {
    id: 'coral_shell_hammock',
    name: 'Pearl Oyster Shell Bed',
    slot: 'bed',
    desc: 'Giant gleaming clam shell lined with glowing sea velvet and pearls.',
    icon: '🦪',
    emoji: '🫧',
    costCoins: 120,
    milestoneRequirement: '5_chores_completed',
    reqLabel: 'Complete 5 Real-Life Chores',
    interactiveType: 'sleep',
    actionPrompt: 'Rest in Sea Velvet',
    themeId: 'coral_grotto'
  },
  {
    id: 'wizard_cloud_futon',
    name: 'Floating Arcane Cloud Bed',
    slot: 'bed',
    desc: 'Drifts 3 inches off the ground with soft enchanted golden star dust.',
    icon: '☁️',
    emoji: '✨',
    costCoins: 150,
    milestoneRequirement: 'learning_streak_3',
    reqLabel: '3-Day Learning Realm Streak',
    interactiveType: 'sleep',
    actionPrompt: 'Float on Cloud Nine',
    themeId: 'wizard_spire'
  },
  {
    id: 'superhero_bunker_bunk',
    name: 'Titanium Superhero Bunker Bed',
    slot: 'bed',
    desc: 'Reinforced blast-proof hero bunk with built-in gadget recharge rack.',
    icon: '🛡️',
    emoji: '⚡',
    costCoins: 200,
    milestoneRequirement: 'boss_defeat_1',
    reqLabel: 'Defeat 1 Hygiene Boss',
    interactiveType: 'sleep',
    actionPrompt: 'Power Nap for Next Mission',
    themeId: 'superhero_neon'
  },

  // --- PET LOUNGES (Slot: petLounge) ---
  {
    id: 'giant_beanbag',
    name: 'Cozy Superhero Beanbag',
    slot: 'petLounge',
    desc: 'Ultra-squishy foam beanbag where pets can cuddle up and purr.',
    icon: '🛋️',
    emoji: '🐾',
    costCoins: 0,
    unlockedByDefault: true,
    interactiveType: 'pet_nap',
    actionPrompt: 'Pet Nap Time',
    themeId: 'dino_treehouse'
  },
  {
    id: 'mini_trampoline',
    name: 'Super Boing Trampoline',
    slot: 'petLounge',
    desc: 'Springy mini trampoline! Pets jump up high and do mid-air flips!',
    icon: '🤸',
    emoji: '🎪',
    costCoins: 90,
    milestoneRequirement: 'dance_party_1',
    reqLabel: 'Complete 1 Dance Party Routine',
    interactiveType: 'trampoline_bounce',
    actionPrompt: 'Trampoline High Jump!',
    themeId: 'superhero_neon'
  },
  {
    id: 'coral_bubble_perch',
    name: 'Bioluminescent Jelly Perch',
    slot: 'petLounge',
    desc: 'Wobbly jelly cushion that gently hums ocean waves as pets relax.',
    icon: '🪸',
    emoji: '🌊',
    costCoins: 110,
    milestoneRequirement: 'pet_expedition_1',
    reqLabel: 'Send 1 Pet on an Expedition',
    interactiveType: 'pet_nap',
    actionPrompt: 'Jelly Cushion Snooze',
    themeId: 'coral_grotto'
  },
  {
    id: 'wizard_hover_cushion',
    name: 'Levitating Velvet Pillow',
    slot: 'petLounge',
    desc: 'Velvet pillow surrounded by magic rings that softly floats.',
    icon: '🔮',
    emoji: '✨',
    costCoins: 140,
    milestoneRequirement: 'learning_math_1',
    reqLabel: 'Master 1 Math Challenge',
    interactiveType: 'pet_nap',
    actionPrompt: 'Float in Mystic Comfort',
    themeId: 'wizard_spire'
  },
  {
    id: 'mecha_pet_charging_dock',
    name: 'Robo-Pet Turbo Charger',
    slot: 'petLounge',
    desc: 'High-speed companion resting pad with cute glowing power battery indicators.',
    icon: '⚡',
    emoji: '🔋',
    costCoins: 180,
    milestoneRequirement: '7_day_brush_streak',
    reqLabel: '7-Day Brushing Streak',
    interactiveType: 'pet_nap',
    actionPrompt: 'Fast Recharge Boost',
    themeId: 'galactic_starship'
  },

  // --- DESKS (Slot: desk) ---
  {
    id: 'hologram_mission_table',
    name: 'Hero Mission Desk',
    slot: 'desk',
    desc: 'Tactical wooden desk with a glowing hologram sphere showing today’s heroic quests.',
    icon: '🖥️',
    emoji: '🗺️',
    costCoins: 0,
    unlockedByDefault: true,
    interactiveType: 'hologram_spin',
    actionPrompt: 'Activate Mission Hologram',
    themeId: 'dino_treehouse'
  },
  {
    id: 'galactic_star_chart_desk',
    name: 'Deep Space Holo-Terminal',
    slot: 'desk',
    desc: 'Curved starship workstation projecting interactive galaxy constellations.',
    icon: '🌌',
    emoji: '🛰️',
    costCoins: 100,
    milestoneRequirement: 'learning_science_1',
    reqLabel: 'Pass 1 Science Challenge',
    interactiveType: 'hologram_spin',
    actionPrompt: 'Scan Star Sector',
    themeId: 'galactic_starship'
  },
  {
    id: 'alchemist_potion_bench',
    name: 'Enchanted Potion Bench',
    slot: 'desk',
    desc: 'Bubbling flasks, swirling elixir vials, and ancient spell parchment scrolls.',
    icon: '🧪',
    emoji: '⚗️',
    costCoins: 130,
    milestoneRequirement: '10_chores_completed',
    reqLabel: 'Complete 10 Real-Life Chores',
    interactiveType: 'hologram_spin',
    actionPrompt: 'Brew Sparkling Elixir',
    themeId: 'wizard_spire'
  },
  {
    id: 'underwater_sonar_station',
    name: 'Sonar Bubble Research Table',
    slot: 'desk',
    desc: 'Water-filled cylindrical console projecting deep sea acoustic sonar pings.',
    icon: '🫧',
    emoji: '📡',
    costCoins: 120,
    milestoneRequirement: '5_day_brush_streak',
    reqLabel: '5-Day Brushing Streak',
    interactiveType: 'hologram_spin',
    actionPrompt: 'Ping Ocean Sonar',
    themeId: 'coral_grotto'
  },
  {
    id: 'quantum_supercomputer',
    name: 'Hero AI Supercomputer',
    slot: 'desk',
    desc: 'Quad-screen tactical battle computer loaded with villain threat tracking.',
    icon: '🤖',
    emoji: '💻',
    costCoins: 220,
    milestoneRequirement: 'boss_defeat_3',
    reqLabel: 'Defeat 3 Hygiene Bosses',
    interactiveType: 'hologram_spin',
    actionPrompt: 'Run Global Villain Scan',
    themeId: 'superhero_neon'
  },

  // --- DECORS & LAMPS (Slot: decor) ---
  {
    id: 'starlight_projector_lamp',
    name: 'Cosmic Starlight Projector',
    slot: 'decor',
    desc: 'Projects hundreds of twinkling starlight constellations onto the hideout ceiling!',
    icon: '⭐',
    emoji: '🌟',
    costCoins: 0,
    unlockedByDefault: true,
    interactiveType: 'nightlight_toggle',
    actionPrompt: 'Toggle Starlight Night Mode',
    themeId: 'dino_treehouse'
  },
  {
    id: 'neon_water_fountain',
    name: 'Glow Wave Water Fountain',
    slot: 'decor',
    desc: 'A calming cascade of neon glowing turquoise water with gentle bubble sounds.',
    icon: '⛲',
    emoji: '💧',
    costCoins: 85,
    milestoneRequirement: '3_day_brush_streak',
    reqLabel: '3-Day Brushing Streak',
    interactiveType: 'nightlight_toggle',
    actionPrompt: 'Splash Fountain Stream',
    themeId: 'coral_grotto'
  },
  {
    id: 'jurassic_amber_lamp',
    name: 'Prehistoric Amber Glow Orb',
    slot: 'decor',
    desc: 'Warm golden amber sphere holding a fossilized starlight crystal.',
    icon: '🦕',
    emoji: '🏮',
    costCoins: 95,
    milestoneRequirement: 'pet_level_5',
    reqLabel: 'Reach Companion Pet Level 5',
    interactiveType: 'nightlight_toggle',
    actionPrompt: 'Warm Amber Glow',
    themeId: 'dino_treehouse'
  },
  {
    id: 'arcane_crystal_spire',
    name: 'Mana Crystal Pylon',
    slot: 'decor',
    desc: 'Hovering amethyst obelisk humming with gentle magical chime harmonics.',
    icon: '🔮',
    emoji: '💎',
    costCoins: 140,
    milestoneRequirement: 'learning_streak_5',
    reqLabel: '5-Day Learning Streak',
    interactiveType: 'nightlight_toggle',
    actionPrompt: 'Surge Crystal Energy',
    themeId: 'wizard_spire'
  },
  {
    id: 'superhero_signal_beacon',
    name: 'Skyline Signal Spotlight',
    slot: 'decor',
    desc: 'Heavy industrial searchlight that casts the Little Heroes crest into the sky.',
    icon: '🔦',
    emoji: '🚨',
    costCoins: 190,
    milestoneRequirement: 'boss_cavity_knight',
    reqLabel: 'Defeat the Cavity Knight',
    interactiveType: 'nightlight_toggle',
    actionPrompt: 'Cast Hero Skyline Signal',
    themeId: 'superhero_neon'
  },

  // --- RUGS & PLAY MATS (Slot: rug) ---
  {
    id: 'hero_road_rug',
    name: 'Hero City Play Mat',
    slot: 'rug',
    desc: 'Chunky cartoon roadways, hero towers, and rescue helipads for toy cars.',
    icon: '🛣️',
    emoji: '🚗',
    costCoins: 0,
    unlockedByDefault: true,
    interactiveType: 'rug',
    actionPrompt: 'Play on City Mat',
    themeId: 'superhero_neon'
  },
  {
    id: 'galaxy_spiral_rug',
    name: 'Cosmic Andromeda Rug',
    slot: 'rug',
    desc: 'Woven deep-space swirl with sparkling glitter stardust in spiraling arms.',
    icon: '🌀',
    emoji: '🌌',
    costCoins: 75,
    milestoneRequirement: 'dance_party_2',
    reqLabel: 'Complete 2 Movement Routines',
    interactiveType: 'rug',
    actionPrompt: 'Spin on Stardust Swirl',
    themeId: 'galactic_starship'
  },
  {
    id: 'dino_footprint_mat',
    name: 'T-Rex Tracks Moss Mat',
    slot: 'rug',
    desc: 'Soft living moss woven into huge friendly dinosaur foot outlines.',
    icon: '🐾',
    emoji: '🦖',
    costCoins: 80,
    milestoneRequirement: 'pet_expedition_2',
    reqLabel: 'Complete 2 Pet Expeditions',
    interactiveType: 'rug',
    actionPrompt: 'Step in Dino Footsteps',
    themeId: 'dino_treehouse'
  },
  {
    id: 'ocean_tide_carpet',
    name: 'Lagoon Wave Soft Carpet',
    slot: 'rug',
    desc: 'Plush aquamarine carpet contoured like rolling ocean surf waves.',
    icon: '🌊',
    emoji: '🏄',
    costCoins: 95,
    milestoneRequirement: '4_day_brush_streak',
    reqLabel: '4-Day Brushing Streak',
    interactiveType: 'rug',
    actionPrompt: 'Surf the Soft Carpet',
    themeId: 'coral_grotto'
  },
  {
    id: 'mystic_runic_circle',
    name: 'Arcane Summoning Circle',
    slot: 'rug',
    desc: 'Embroidered velvet circle inscribed with glowing ancient protection glyphs.',
    icon: '🔯',
    emoji: '✨',
    costCoins: 150,
    milestoneRequirement: '15_chores_completed',
    reqLabel: 'Complete 15 Real-Life Chores',
    interactiveType: 'rug',
    actionPrompt: 'Activate Magic Circle',
    themeId: 'wizard_spire'
  },
  // --- REAL 3D MODELS (CC0, Kenney) added 2026-11. Appended at the end: some screens fall back to FURNITURE_ITEMS[15] / [20]. ---
  ...[
    ['classic_bunk_bed', 'bed', 'Cozy Bunk Bed', 'A sturdy bunk bed with room for sleepovers and big dreams.', '🛏️', 90, 'sleep', 'Take a Hero Snooze', 'kenney/furniture/bedBunk'],
    ['relax_lounge_chair', 'petLounge', 'Relaxing Lounge Chair', 'A comfy chair where your companion can kick back and rest.', '🪑', 70, 'pet_nap', 'Relax Together', 'kenney/furniture/loungeChairRelax'],
    ['cuddle_teddy_corner', 'petLounge', 'Cuddle Teddy Corner', 'A soft teddy bear that every companion loves to snuggle.', '🧸', 60, 'pet_nap', 'Snuggle the Teddy', 'littleheroes/teddy'],
    ['study_desk_classic', 'desk', 'Study Desk', 'A tidy desk for drawing, reading and planning the next quest.', '🖥️', 60, 'hologram_spin', 'Plan a Quest', 'kenney/furniture/desk'],
    ['reading_lamp_floor', 'decor', 'Reading Lamp', 'A warm floor lamp that makes story time extra cozy.', '💡', 60, 'nightlight_toggle', 'Toggle Reading Light', 'kenney/furniture/lampRoundFloor'],
    ['story_bookcase', 'decor', 'Story Bookcase', 'Open shelves stacked with adventure books.', '📚', 90, 'nightlight_toggle', 'Browse the Books', 'kenney/furniture/bookcaseOpen'],
    ['leafy_plant_pot', 'decor', 'Leafy Plant', 'A friendly green plant that makes the room feel alive.', '🪴', 50, 'nightlight_toggle', 'Water the Plant', 'kenney/furniture/pottedPlant'],
    ['round_play_rug', 'rug', 'Round Play Rug', 'A big round rug for building, playing and cuddling.', '🟠', 60, 'rug', 'Roll on the Rug', 'kenney/furniture/rugRound']
  ].map(([id, slot, name, desc, emoji, costCoins, interactiveType, actionPrompt, file]) => ({
    id, name, slot, desc, icon: emoji, emoji, costCoins, interactiveType, actionPrompt, themeId: 'dino_treehouse',
    modelUrl: resolvePublicAssetUrl(`models/${file}.glb`),
    thumbnail: resolvePublicAssetUrl(`assets/rewards/seed/models/${file}.webp`),
    credit: file.startsWith('kenney/')
      ? { author: 'Kenney', license: 'CC0', sourceUrl: 'https://kenney.nl' }
      : { author: 'Little Heroes', license: 'own work' }
  })),
  ...TOY_FURNITURE
];

export function getHQTheme(themeId) {
  return ROOM_THEMES.find(t => t.id === themeId) || ROOM_THEMES[0];
}

export function getFurnitureItem(furnitureId) {
  return FURNITURE_ITEMS.find(f => f.id === furnitureId) || null;
}

export function getFurnitureForSlot(slot) {
  return FURNITURE_ITEMS.filter(f => f.slot === slot);
}

/**
 * Compiles a rich list of trophies earned across the app:
 * - Hygiene Bosses Defeated
 * - Dance Party Movement Routines
 * - Learning Realm Badges
 * - Pet Expedition Honors
 * - Habit Streak Milestones
 */
export function getTrophiesForDisplay(storeState = {}, progressionStats = null) {
  const safeState = (storeState && typeof storeState === 'object') ? storeState : {};
  const stats = (progressionStats && typeof progressionStats === 'object')
    ? progressionStats
    : computeHeroHQProgressionStats(safeState);
  const trophies = [];

  // 1. Starter / Rookie Hero Trophy (Always unlocked so the child immediately has proud achievements)
  trophies.push({
    id: 'rookie_hero_crest',
    title: 'Honorary Little Hero Crest',
    category: 'Heroic Journey',
    emoji: '🎖️',
    iconColor: 'from-amber-400 to-yellow-500',
    dateEarned: 'First Day',
    lore: 'Awarded to every brave child who starts their epic quest to build real-world superhero habits!',
    rexPraise: 'ROAR! You are an official member of the Little Heroes League! Wear this badge with pride!'
  });

  // 2. Hygiene Battles Trophies
  const hygiene = safeState.hygieneBattle || {};
  const bossesDefeated = hygiene.bossesDefeated || [];
  if (bossesDefeated.includes('sugarfang') || hygiene.sugarfangDefeated) {
    trophies.push({
      id: 'trophy_sugarfang',
      title: 'Cavity Crusher Cup',
      category: 'Toothbrush Battles',
      emoji: '🏆',
      iconColor: 'from-emerald-400 to-teal-500',
      dateEarned: 'Boss Defeated',
      lore: 'Forged from defeated sugar crystals after vanquishing Cavity King Sugarfang in epic 2-minute combat!',
      rexPraise: 'Cavity King had no chance against your sparkling toothbrush powers! Your smile shines like diamond armor!'
    });
  }
  if (bossesDefeated.includes('plaque_phantom') || hygiene.phantomDefeated) {
    trophies.push({
      id: 'trophy_plaque_phantom',
      title: 'Ghostbuster Gum Goblet',
      category: 'Toothbrush Battles',
      emoji: '👻',
      iconColor: 'from-indigo-400 to-purple-500',
      dateEarned: 'Boss Defeated',
      lore: 'Vanished the sneaky Plaque Phantom who tried hiding between the molars.',
      rexPraise: 'Those back teeth are spotlessly clean! The Plaque Phantom has run away forever!'
    });
  }

  // 2b. 3D Colosseum Boss Trophies (Per-Kid when selectedHero is present, fallback to legacy household state)
  const selectedHero = safeState.selectedHero || null;
  const heroAlbum = selectedHero?.cleanseAlbum || safeState.cleanseAlbum || {};
  const unlockedTrophyIds = new Set(selectedHero?.unlockedTrophyIds || safeState.unlockedTrophyIds || []);
  const hasPerHeroBossTracking = Boolean(
    selectedHero && (
      Array.isArray(selectedHero.colosseumBossesDefeated) ||
      (selectedHero.cleanseAlbum && Object.keys(selectedHero.cleanseAlbum).length > 0) ||
      Array.isArray(selectedHero.unlockedTrophyIds)
    )
  );
  const colosseumBosses = hasPerHeroBossTracking
    ? Array.from(new Set([
        ...(selectedHero.colosseumBossesDefeated || []),
        ...Object.keys(heroAlbum).filter((id) => (heroAlbum[id]?.cleansedCount || 0) > 0)
      ]))
    : (hygiene.colosseumBossesDefeated || safeState.bossColosseum?.bossesDefeated || []);

  const hasDefeatedBoss = (id, trophyId) =>
    colosseumBosses.includes(id) ||
    bossesDefeated.includes(id) ||
    (heroAlbum[id]?.cleansedCount || 0) > 0 ||
    (trophyId && unlockedTrophyIds.has(trophyId));

  if (hasDefeatedBoss('sugar_bandit', 'trophy_sugar_bandit')) {
    trophies.push({
      id: 'trophy_sugar_bandit',
      title: "Sugar Bandit's Golden Candy Crown",
      category: '3D Colosseum Arena',
      emoji: '👑',
      iconColor: 'from-amber-400 to-yellow-500',
      dateEarned: 'Boss Cleansed',
      lore: 'The Sticky Caramel Crown purified into solid gold after melting the Sugar Bandit King in the 3D Colosseum!',
      rexPraise: 'ROAR! You blasted away all that sticky caramel! The Sugar Bandit is now a sweet little minty buddy!'
    });
  }
  if (hasDefeatedBoss('plaque_kraken', 'trophy_plaque_kraken')) {
    trophies.push({
      id: 'trophy_plaque_kraken',
      title: "Plaque Kraken's Pearly Goblet",
      category: '3D Colosseum Arena',
      emoji: '🐙',
      iconColor: 'from-emerald-400 to-teal-500',
      dateEarned: 'Boss Cleansed',
      lore: 'Forged from iridescent sea glass after deflecting the Plaque Kraken’s green biofilm slime tentacles!',
      rexPraise: 'Those back molars are sparkling clean! The Plaque Kraken has released the deep biofilm grip!'
    });
  }
  if (hasDefeatedBoss('cavity_knight', 'trophy_cavity_knight')) {
    trophies.push({
      id: 'trophy_cavity_knight',
      title: "Cavity Knight's Enamel Shield Crest",
      category: '3D Colosseum Arena',
      emoji: '🛡️',
      iconColor: 'from-cyan-400 to-blue-500',
      dateEarned: 'Boss Cleansed',
      lore: 'A master shield crest carved from pure pearly white enamel after shattering the Cavity Knight’s acid lance!',
      rexPraise: 'Invincible enamel! The Cavity Knight’s acid has been completely neutralized by your mint foam blaster!'
    });
  }
  if (hasDefeatedBoss('tartar_titan', 'trophy_tartar_titan')) {
    trophies.push({
      id: 'trophy_tartar_titan',
      title: "Tartar Titan's Crystal Prism",
      category: '3D Colosseum Arena',
      emoji: '💎',
      iconColor: 'from-cyan-400 to-blue-600',
      dateEarned: 'Boss Cleansed',
      lore: 'A gleaming gemstone prism purified from the Tartar Titan’s hardened sugar crystals!',
      rexPraise: 'ROAR! You shattered every sugar crystal and turned the Tartar Titan into a shining Gemstone Golem!'
    });
  }
  if (hasDefeatedBoss('fizz_serpent', 'trophy_fizz_serpent')) {
    trophies.push({
      id: 'trophy_fizz_serpent',
      title: "Fizz Serpent's Spring Crown",
      category: '3D Colosseum Arena',
      emoji: '🥤',
      iconColor: 'from-sky-400 to-cyan-500',
      dateEarned: 'Boss Cleansed',
      lore: 'A sparkling bottlecap crown purified in crystal-clear spring water after calming the Fizz Serpent King!',
      rexPraise: 'Bubble blast victory! The Fizz Serpent now swirls pure refreshing mint spring bubbles!'
    });
  }
  if (hasDefeatedBoss('cookie_colossus', 'trophy_cookie_colossus')) {
    trophies.push({
      id: 'trophy_cookie_colossus',
      title: "Cookie Colossus's Golden Crumb Crest",
      category: '3D Colosseum Arena',
      emoji: '🍪',
      iconColor: 'from-amber-500 to-orange-600',
      dateEarned: 'Boss Cleansed',
      lore: 'Awarded for crumbling the Cookie Colossus’s crusty sugar armor with diamond brushing power!',
      rexPraise: 'Crunchy victory! Not a single cookie crumb remains on your sparkling molars!'
    });
  }
  if (hasDefeatedBoss('gummy_ghost', 'trophy_gummy_ghost')) {
    trophies.push({
      id: 'trophy_gummy_ghost',
      title: "Gummy Ghost's Mint Lantern",
      category: '3D Colosseum Arena',
      emoji: '👻',
      iconColor: 'from-teal-400 to-emerald-500',
      dateEarned: 'Boss Cleansed',
      lore: 'An ethereal mint-glowing lantern left behind when the Gummy Goo Ghost transformed into a friendly spirit!',
      rexPraise: 'Spooky-clean brushing! The Gummy Goo Ghost is now a cheerful minty jelly buddy!'
    });
  }
  if (hasDefeatedBoss('tartar_tyrant', 'trophy_tartar_tyrant')) {
    trophies.push({
      id: 'trophy_tartar_tyrant',
      title: "Tartar Tyrant's Pearl Crown",
      category: '3D Colosseum Arena',
      emoji: '🪨',
      iconColor: 'from-teal-400 to-amber-500',
      dateEarned: 'Boss Cleansed',
      lore: 'Forged from polished pearl armor after shattering the Tartar Tyrant’s calcified rocky shell before it could recharge!',
      rexPraise: 'MEGA ROAR! You shattered the Tartar Tyrant’s toughest shell! You are a true Polished Pearl Paladin!'
    });
  }
  if (hasDefeatedBoss('donut_dragon', 'trophy_donut_dragon')) {
    trophies.push({
      id: 'trophy_donut_dragon',
      title: "Donut Dragon's Frosted Ring",
      category: '3D Colosseum Arena',
      emoji: '🍩',
      iconColor: 'from-pink-400 to-rose-500',
      dateEarned: 'Boss Cleansed',
      lore: 'A sparkling sugar-free ring earned by brushing away the Donut Dragon’s sticky strawberry glaze!',
      rexPraise: 'ROAR! You scrubbed off every sprinkle! The Donut Dragon is now a fresh and friendly flyer!'
    });
  }
  if (hasDefeatedBoss('popcorn_crab', 'trophy_popcorn_crab')) {
    trophies.push({
      id: 'trophy_popcorn_crab',
      title: "Popcorn Crab's Golden Kernel",
      category: '3D Colosseum Arena',
      emoji: '🍿',
      iconColor: 'from-red-400 to-amber-500',
      dateEarned: 'Boss Cleansed',
      lore: 'A shiny golden kernel handed over once every hidden popcorn hull was swept from the gumline!',
      rexPraise: 'Pop pop hooray! Not one kernel is hiding now! The Popcorn Crab gives you a big claw bump!'
    });
  }
  if (hasDefeatedBoss('syrup_snail', 'trophy_syrup_snail')) {
    trophies.push({
      id: 'trophy_syrup_snail',
      title: "Syrup Snail's Shiny Shell",
      category: '3D Colosseum Arena',
      emoji: '🐌',
      iconColor: 'from-amber-400 to-lime-500',
      dateEarned: 'Boss Cleansed',
      lore: 'A polished spiral shell won by brushing away every last drop of the Syrup Snail’s maple trail!',
      rexPraise: 'Slow and steady brushing wins the race! The Syrup Snail is zooming around squeaky clean!'
    });
  }
  if (hasDefeatedBoss('sour_scorpion', 'trophy_sour_scorpion')) {
    trophies.push({
      id: 'trophy_sour_scorpion',
      title: "Sour Scorpion's Lemon Star",
      category: '3D Colosseum Arena',
      emoji: '🦂',
      iconColor: 'from-lime-400 to-yellow-500',
      dateEarned: 'Boss Cleansed',
      lore: 'A bright lemon star that appeared when gentle foam washed away the Sour Scorpion’s acid puddles!',
      rexPraise: 'Zing! You washed all that sour away! The Sour Scorpion is smiling from claw to claw!'
    });
  }
  if (hasDefeatedBoss('marshmallow_mammoth', 'trophy_marshmallow_mammoth')) {
    trophies.push({
      id: 'trophy_marshmallow_mammoth',
      title: "Marshmallow Mammoth's Candy Cane Tusk",
      category: '3D Colosseum Arena',
      emoji: '🐘',
      iconColor: 'from-sky-400 to-pink-400',
      dateEarned: 'Boss Cleansed',
      lore: 'A candy-striped tusk charm given to heroes who scrubbed the tops of every single molar!',
      rexPraise: 'Super stomping scrubbing! The Marshmallow Mammoth is fluffy, fresh and ready for hugs!'
    });
  }
  if (hasDefeatedBoss('jawbreaker_bear', 'trophy_jawbreaker_bear')) {
    trophies.push({
      id: 'trophy_jawbreaker_bear',
      title: "Jawbreaker Bear's Rainbow Medal",
      category: '3D Colosseum Arena',
      emoji: '🐻',
      iconColor: 'from-blue-400 to-fuchsia-500',
      dateEarned: 'Boss Cleansed',
      lore: 'A rainbow medal with one ring for every candy layer you brushed away!',
      rexPraise: 'You brushed through every rainbow layer! The Jawbreaker Bear wants to be your brushing buddy!'
    });
  }

  if (hasDefeatedBoss('slimy_sour_slushie', 'trophy_slimy_sour_slushie')) {
    trophies.push({
      id: 'trophy_slimy_sour_slushie',
      title: "Slimy Sour Slushie's Frosty Cup",
      category: '3D Colosseum Arena',
      emoji: '🥤',
      iconColor: 'from-lime-400 to-sky-500',
      dateEarned: 'Boss Cleansed',
      lore: 'A frosty cup, scrubbed so clean that not one drop of sour slime is left!',
      rexPraise: 'You melted the brain freeze! The Slimy Sour Slushie is cool, clean and your new friend!'
    });
  }

  // 2c. Flawless Zone Transition Trophies
  const maxFlawlessZones = Math.max(
    Number(safeState.flawlessZonesCount) || 0,
    Number(safeState.flawlessZoneCount) || 0,
    Number(safeState.flawlessZones) || 0,
    Number(hygiene.flawlessZones) || 0,
    Number(hygiene.flawlessZoneCount) || 0,
    Number(hygiene.flawlessZonesCount) || 0,
    Number(safeState.bossColosseum?.flawlessZones) || 0,
    Number(selectedHero?.flawlessZonesBest) || 0,
    Number(selectedHero?.flawlessZoneCount) || 0,
    Number(selectedHero?.flawlessZones) || 0,
    Number(selectedHero?.flawlessZonesCount) || 0,
    ...Object.values(heroAlbum).map((entry) => ((entry?.flawlessCount || 0) > 0 ? 4 : 0))
  );
  if (unlockedTrophyIds.has('trophy_flawless_zones') || unlockedTrophyIds.has('trophy_flawless_zone') || maxFlawlessZones >= 1) {
    trophies.push({
      id: 'trophy_flawless_zones',
      title: 'Flawless Quadrant Master Cup',
      category: '3D Colosseum Arena',
      emoji: '✨',
      iconColor: 'from-cyan-400 to-emerald-500',
      dateEarned: 'Flawless Zones',
      lore: 'Presented to heroes who glide smoothly through every oral quadrant transition without losing scrub rhythm!',
      rexPraise: 'Every zone transition was spotless! You brushed all four quadrants like a true dental champion!'
    });
  }
  if (unlockedTrophyIds.has('trophy_flawless_sweep') || maxFlawlessZones >= 4) {
    trophies.push({
      id: 'trophy_flawless_sweep',
      title: 'Perfect 4-Zone Sweep Crest',
      category: '3D Colosseum Arena',
      emoji: '🌟',
      iconColor: 'from-amber-400 to-cyan-500',
      dateEarned: 'Perfect Sweep',
      lore: 'Awarded for achieving a complete 4-quadrant flawless transition sweep in a single heroic toothbrushing battle!',
      rexPraise: 'FOUR FOR FOUR! Zero missed transitions—that is a legendary Perfect 4-Zone Sweep!'
    });
  }

  // 3. Movement / Dance Party Trophies
  const completedRoutinesCount = Math.max(0, Number(stats.movementSessions) || 0);
  if (completedRoutinesCount >= 1 || safeState.danceChampion) {
    trophies.push({
      id: 'trophy_dance_star',
      title: 'Groove Master Disco Star',
      category: 'Movement Routines',
      emoji: '⭐',
      iconColor: 'from-pink-400 to-rose-500',
      dateEarned: `${completedRoutinesCount || 1} Workouts`,
      lore: 'Presented for dancing with heart, burning hero stamina, and showing unmatched rhythm.',
      rexPraise: 'You got some incredible dance moves! My tail was wagging the whole time!'
    });
  }

  // 4. Learning Adventures Trophies
  const completedSubjects = Array.isArray(stats.completedSubjects) ? stats.completedSubjects : [];
  const learningStars = Math.max(0, Number(stats.learningStars) || 0);
  if (completedSubjects.length > 0 || learningStars >= 3) {
    trophies.push({
      id: 'trophy_scholar_owl',
      title: 'Master Brain Golden Owl',
      category: 'Learning Realm',
      emoji: '🦉',
      iconColor: 'from-blue-400 to-cyan-500',
      dateEarned: 'Knowledge Master',
      lore: 'Given to scholars who solve tricky math puzzles, spell word challenges, and explore scientific mysteries.',
      rexPraise: 'Your brain is like a superhero supercomputer! Brilliant thinking, partner!'
    });
  }

  // 5. Pet Companion & Expedition Trophies
  const expeditions = safeState.petExpeditions || {};
  const completedExp = Array.isArray(safeState.selectedHero?.expeditionHistory)
    ? safeState.selectedHero.expeditionHistory
    : (Array.isArray(safeState.expeditionHistory) && safeState.expeditionHistory.length > 0
      ? safeState.expeditionHistory
      : (expeditions.completedExpeditions || []));
  if (completedExp.length >= 1 || safeState.expeditionChampion) {
    trophies.push({
      id: 'trophy_explorer_compass',
      title: 'Pioneer Explorer Golden Compass',
      category: 'Pet Expeditions',
      emoji: '🧭',
      iconColor: 'from-amber-500 to-orange-600',
      dateEarned: `${completedExp.length || 1} Expeditions`,
      lore: 'Earned by dispatching companion pets across the Whispering Woods and Crystal Caverns to find rare treasures.',
      rexPraise: 'A true explorer! You and your pets have uncovered secrets across the whole kingdom!'
    });
  }

  // 5b. World Map Exploration Trophy: every (non-seasonal) shrine found in at least one biome
  const discoveredSecrets = Array.isArray(safeState.selectedHero?.worldMapProgress?.discoveredSecrets)
    ? safeState.selectedHero.worldMapProgress.discoveredSecrets
    : (safeState.worldAdventureMap?.discoveredSecrets || []);
  const shrinesByBiome = {};
  SECRET_SHRINES.filter(s => !s.seasonId).forEach((s) => {
    if (!shrinesByBiome[s.biomeId]) shrinesByBiome[s.biomeId] = [];
    shrinesByBiome[s.biomeId].push(s.id);
  });
  const hasFullyExploredBiome = Object.values(shrinesByBiome).some(
    (ids) => ids.length > 0 && ids.every((id) => discoveredSecrets.includes(id))
  );
  if (hasFullyExploredBiome) {
    trophies.push({
      id: 'trophy_biome_cartographer',
      title: 'Island Cartographer Starlight Map',
      category: 'World Map Exploration',
      emoji: '🗺️',
      iconColor: 'from-emerald-400 to-cyan-500',
      dateEarned: 'Biome Fully Mapped',
      lore: 'Awarded for uncovering every single Secret Shrine hidden across an entire Adventure Island biome.',
      rexPraise: 'You found every secret shrine in that whole biome! Nothing escapes a true island cartographer!'
    });
  }

  // 5c. Learning Realms Hard-Tier Mastery Trophy
  const gameMastery = (safeState.selectedHero?.gameMasteryMap && typeof safeState.selectedHero.gameMasteryMap === 'object')
    ? safeState.selectedHero.gameMasteryMap
    : (safeState.gameMasteryMap || {});
  const hasHardTierMastery = safeState.selectedHero?.gameDifficulty === 'hard'
    && Object.values(gameMastery).some((g) => (g?.stars || 0) >= 3);
  if (hasHardTierMastery) {
    trophies.push({
      id: 'trophy_realm_mastermind',
      title: 'Realm Mastermind Diamond Brain',
      category: 'Learning Realm',
      emoji: '🧠',
      iconColor: 'from-indigo-400 to-purple-500',
      dateEarned: 'Hard Tier Mastered',
      lore: 'Earned by achieving a perfect 3-star score in a Learning Realm at the toughest Hard difficulty tier.',
      rexPraise: 'Whoa, the HARD tier?! Your brain is officially a diamond-powered supercomputer!'
    });
  }

  // 6. Real-life Habit Streak Trophy
  const streak = Math.max(0, Number(stats.brushStreak) || 0);
  if (streak >= 3) {
    trophies.push({
      id: 'trophy_habit_flame',
      title: 'Golden Consistency Torch',
      category: 'Habit Mastery',
      emoji: '🔥',
      iconColor: 'from-red-500 to-amber-500',
      dateEarned: `${streak} Day Streak`,
      lore: 'Honors heroes who complete their real-life morning and bedtime routines every single day without skipping.',
      rexPraise: 'Consistency is what turns heroes into legends! Look at that blazing habit streak!'
    });
  }

  // 7. Chores Hero Trophy
  const choresCompleted = Math.max(0, Number(stats.choreCount) || 0);
  if (choresCompleted >= 3) {
    trophies.push({
      id: 'trophy_chore_shield',
      title: 'Family Champion Silver Shield',
      category: 'Real-Life Chores',
      emoji: '🛡️',
      iconColor: 'from-cyan-400 to-blue-600',
      dateEarned: `${choresCompleted} Chores Done`,
      lore: 'Awarded for helping around the house—making beds, picking up toys, and being an everyday hero!',
      rexPraise: 'You are the most helpful hero in the whole universe! Parents and pets salute you!'
    });
  }

  return trophies;
}

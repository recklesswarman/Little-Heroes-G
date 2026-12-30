import { store } from '../state/store.js';
import { Sound } from '../audio/sfx.js';
import { sensorPermissionService } from '../services/sensorPermissionService.js';
import { renderPermissionPrimerCard } from '../components/PermissionPrimerCard.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { HABIT_COINS, COINS, getCompanionCopy } from '../utils/userCopy.js';
import { householdAvoidTopics } from '../services/companionSafety.js';
import { sanitizeStudioItem } from '../services/studioSafety.js';
import { resolveUnifiedPet } from '../state/petProfileResolver.js';
import { formatSavedLabel } from '../utils/userFacingCopy.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { PetSkeletalBodyCanvas, RUNWAY_POSES } from '../services/petSkeletalBodyService.js';
import { firebaseAI, SPLINE_3D_PRESETS } from '../services/firebaseAILogicService.js';
import { applyModelTints, tintModelViewer, modelViewerLightingAttrs, LIGHTING_PRESETS } from '../utils/modelViewerTint.js';
import { modelViewerMotionAttrs } from '../utils/modelViewerMotion.js';
import { celebrateItem } from '../services/rewardCelebration.js';
import { addMissingRewardRules, dropRewardRule } from '../services/rewardRules.js';
import { findMissingGifts, giveAgain, isGivingAgain, kidsStillWaiting } from '../services/giveAgain.js';
import { isGeneratedPicture, persistStudioImageResult, toThumbnail } from '../services/studioArtService.js';
import { COLOR_DYES, formatStatBonusName } from '../data/petGearStudioData.js';
import { getThreeDAssetsByCategory, getThreeDAssetById } from '../data/threeDAssetCatalog.js';
import { resolvePublicAssetUrl } from '../utils/assetUrl.js';
import { registerActiveCanvas } from '../utils/activeViewCanvasRegistry.js';
import { createCanvasAnimationLoop } from '../utils/canvasAnimationLoop.js';
import {
  LANDMARK_ARCHETYPES,
  BIOME_PLACEMENT_PRESETS
} from '../data/worldMapData.js';
import { renderIcon, renderIconButton } from '../utils/icon.js';
import { announceStatus, buildLabelInName, renderToggleButton, renderToggleGroup } from '../utils/ariaControls.js';
import { reportError, ignoreExpectedError } from '../services/telemetryService.js';
import {
  renderRadioCardGroup,
  renderFileUploadTrigger,
  bindFileUploadTriggers
} from '../utils/formFieldHelpers.js';
import { modalDialogAttrs, registerModalDismissHandler } from '../utils/modalDialogA11y.js';
import { pickableGoalHabits } from '../services/habitGoals.js';
import { MAX_GOAL_DAYS } from '../../shared/ledger/habitGoals.js';
import { attachTwoTapConfirm, ARMED_DELETE_PILL_CLASS } from '../utils/twoTapConfirm.js';

function flashFeedback(id, text, { error = false, ms = 3500 } = {}) {
  announceStatus(text, { politeness: error ? 'assertive' : 'polite' });
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = text;
  el.classList.remove('hidden', 'text-primary', 'text-error');
  el.classList.add(error ? 'text-error' : 'text-primary');
  clearTimeout(el._flashTimer);
  el._flashTimer = setTimeout(() => { if (el.isConnected) el.classList.add('hidden'); }, ms);
}

function savedLabel() {
  const health = store.getSyncHealth ? store.getSyncHealth() : { mode: 'local' };
  return formatSavedLabel(health);
}

const SAFE_HEX_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
function safeHexColor(color, fallback = '#06b6d4') {
  const value = typeof color === 'string' ? color.trim() : '';
  return SAFE_HEX_COLOR_RE.test(value) ? value : fallback;
}

/** Test hook: jump the Studio to a category without clicking. */
export function setStudioCategoryForTest(category) {
  studioActiveCategory = category;
  studioArtworkSaveFailed = false;
}

/** Test hook: inspect or configure artwork/session state in offline unit tests. */
export function setStudioArtworkForTest({ image = null, history = [], hasAlpha = false, persistImpl = null } = {}) {
  studioGeneratedImage = image;
  studioArtHistory = Array.isArray(history) ? [...history] : [];
  studioArtHasAlpha = Boolean(hasAlpha);
  studioArtworkSaveFailed = false;
  studioPersistImageImplForTest = typeof persistImpl === 'function' ? persistImpl : null;
}

/** Test hook: read current Studio session/artwork state in offline unit tests. */
export function getStudioStateForTest() {
  return {
    studioGeneratedImage,
    studioArtHistory: [...studioArtHistory],
    studioArtworkSaveFailed,
    studioDeferredBackgroundRender,
    studioDirtyInputIds: Array.from(studioDirtyInputIds),
    isRecordingVoice,
    hasSpeechRecognition: Boolean(studioSpeechRecognition),
    studioPublishFeedback,
    studioItemName,
    studioItemDesc,
    studioPromptText
  };
}

/**
 * Delivery fields shared by every Studio item type whose store publish method
 * supports delivery (weapon, gear, furniture): how the item reaches the kid,
 * which kid, and the habit streak that unlocks a bounty.
 */
export function studioDeliveryFields() {
  const deliveryMethod = ['instant_gift', 'hero_shop', 'habit_bounty'].includes(studioDeliveryMethod)
    ? studioDeliveryMethod
    : 'instant_gift';
  return {
    deliveryMethod,
    targetChildProfile: studioTargetChildProfile || 'all',
    bountyRequirement: {
      habitId: goalHabit(),
      targetStreakDays: goalDays()
    }
  };
}

const STUDIO_PET_THEMES = [
  { key: 'dino', label: '🦖 Emerald Rex', archetype: 'dino', color: '#2ecc71', desc: 'Armored plates & tough habit resilience' },
  { key: 'dragon', label: '🔥 Ember Drake', archetype: 'dragon', color: '#f39c12', desc: 'Miniature wings & +25% expedition fuel' },
  { key: 'beast', label: '🐻 Barnaby Pup', archetype: 'beast', color: '#ffb961', desc: 'Super soft ears & high treat joy' },
  { key: 'aquatic', label: '🌊 Hydro Turtle', archetype: 'aquatic', color: '#00d2d3', desc: 'Glowing shell & long Pearly Gleam' },
  { key: 'robot', label: '🤖 Byte Bot', archetype: 'robot', color: '#48dbfb', desc: 'LED visor & +30% Colosseum assist' },
  { key: 'mystic', label: '✨ Stella Fawn', archetype: 'mystic', color: '#2ecc71', desc: 'Starlight horns & +1 daily spark' }
];
const STUDIO_PET_SYNERGIES = [
  { key: 'dental', label: '🪥 Brush Teeth' },
  { key: 'bedtime', label: '🌙 Bedtime' },
  { key: 'chores', label: '🧹 Chores' },
  { key: 'nutrition', label: '🥦 Healthy Eating' },
  { key: 'reading', label: '📚 Reading' }
];
const STUDIO_WEAPON_SPARKS = {
  plasma_saber: { archetype: 'laser_sword', color: '#06b6d4', name: 'Star-Plasma Saber', desc: 'Glowing plasma blade with +30% attack power', percent: 30, price: 200 },
  hydro_blaster: { archetype: 'blaster', color: '#3b82f6', name: 'Hydro-Bubble Blaster', desc: 'High-pressure water pulse that blasts plaque', percent: 25, price: 175 },
  phoenix_wand: { archetype: 'laser_sword', color: '#f97316', name: 'Phoenix Ember Wand', desc: 'Fiery sparks that burn away sugar barriers', percent: 30, price: 225 },
  sonic_cleanser: { archetype: 'shield_blaster', color: '#10b981', name: 'Sonic Tooth Cannon', desc: 'Ultrasonic soundwaves for maximum enamel defense', percent: 35, price: 250 },
  starlight_hammer: { archetype: 'hammer', color: '#fbbf24', name: 'Starlight Titan Hammer', desc: 'Heavy starlight mallet delivering critical smashes', percent: 40, price: 275 }
};
const STUDIO_STAGE_LABELS = {
  weapon: 'Battle Arena', gear: 'Companion Catwalk', furniture: 'HQ Stage', toy: 'Playstage',
  food: 'Kitchen Stage', boss: 'Quest Arena', pet: 'Egg Nest', world_stash: 'Island Map'
};
const STUDIO_WORKFLOW_GROUPS = [
  {
    id: 'items',
    label: 'Hero & Pet Items',
    defaultCategory: 'gear',
    categories: ['weapon', 'gear', 'furniture', 'toy', 'food']
  },
  {
    id: 'quests',
    label: 'Quest Adventures',
    defaultCategory: 'boss',
    categories: ['boss']
  },
  {
    id: 'island',
    label: 'Island & Companions',
    defaultCategory: 'pet',
    categories: ['pet', 'world_stash']
  }
];
function getWorkflowForCategory(categoryId) {
  return STUDIO_WORKFLOW_GROUPS.find((group) => group.categories.includes(categoryId)) || STUDIO_WORKFLOW_GROUPS[0];
}

// Multi-Category 3D Studio & AI Crafting State
let studioActiveCategory = 'gear'; // 'gear', 'furniture', 'toy', 'boss'
let studioViewportMode = 'canvas'; // 'canvas', 'spline'
let studioActiveSplineUrl = '';
let studioSelectedPetId = '1';
let studioSelectedSocket = 'head';
let studioSelectedTheme = 'cyber';
let studioSelectedDye = '#06b6d4';
let studioItemName = 'Cyber Sentinel Visor';
let studioItemDesc = 'High-tech neon holographic HUD visor glowing with electric power!';
let studioItemArchetype = 'visor';
let studioItemAura = 'electric';
let studioStatType = 'damage_boost';
let studioStatPercent = 25;
let studioItemPrice = 150;
let studioPetVoiceLine = 'Zap! Ready for hyper-speed hero adventures!';
let studioCraftedBy = '';

// Furniture State
let studioFurnitureType = 'bed';
let studioFurnitureZone = 'bedroom';
let studioFurnitureComfort = 25;

// Toy State
let studioToyType = 'trampoline';
let studioToyStat = 'joy';
let studioToyAmount = 30;

// Food State
let studioFoodTheme = 'orchard';
let studioFoodHungerFill = 35;
let studioFoodEnergyFill = 20;
let studioFoodJoyBoost = 20;
let studioFoodQuantity = 3;

// 3D Pet Companion State
let studioPetArchetype = 'dragon'; // 'dino', 'dragon', 'beast', 'aquatic', 'robot', 'mystic'
let studioPetSynergy = 'dental';
let studioPetSleep = 'Curling my tail into a warm sleep ball...';

// AR Boss State
let studioBossDomain = 'dental';
let studioBossHp = 250;
let studioBossCoins = 60;
let studioBossBattleDuration = 120; // 60s Toddler, 120s Standard, 180s Master
let studioBossAttackType = 'caramel_bomb'; // 'caramel_bomb', 'plaque_slime', 'acid_shard', 'sticky_taffy'
let studioBossFocusQuadrant = 'all'; // 'all', 'upper', 'lower'
let studioBossTaunt = 'You cannot defeat the Plaque Monster!';
let studioBossRally = 'Heroes, brush thoroughly to break its shield!';

let studioPromptText = ''; // the AI prompt box (kept separate from the item name)
let studioGenStatus = 'idle'; // 'idle' | 'writing' | 'painting'
let studioGenerateError = '';
let studioGeneratedImage = null; // raster picture from the AI (shrunk and saved on Publish)
let studioArtHistory = []; // earlier versions of the picture, for Undo after Change it / Remove background
let studioArtHasAlpha = false; // the picture has a see-through background (keep it see-through when saving)
let studioEditText = '';
let studioArtBusy = ''; // '' | 'edit' | 'cutout'
let studioArtMessage = '';
let studioImageFeatures = null; // null = not asked yet, [] = Worker too old, else e.g. ['edit','cutout']
let studioIsPublishing = false;
let studioPublishFeedback = ''; // shown under the Publish button after a successful publish
let studioModelChosen = false; // a real 3D model was picked on purpose (carousel, search or mesh), not just the preview sample
let studioModelSource = '';
let studioModelCredit = null;
let studioLighting = 'studio'; // 'studio' | 'sunny' | 'cozy' | 'forest'
let studioModelTint = ''; // hex picked with the dye swatches for a real 3D model
let studioActiveModelUrl = resolvePublicAssetUrl('models/kenney/space/rover.glb'); // bundled preview sample, works offline
let studioActiveAnimations = null; // { idle, walk, cheer } of the picked model, when it is animated
let studioActive3DAssetId = 'gear_cyber_visor';
let studioDeliveryMethod = 'instant_gift'; // 'instant_gift', 'hero_shop', 'habit_bounty'
let studioTargetChildProfile = 'all';
let studioBountyHabitId = 'brush_teeth';
let studioBountyStreakDays = 3;
/** Never a habit the list doesn't show, such as a chore that has become one for school days only. */
const goalHabit = () => (pickableGoalHabits(store.getState()).some(({ id }) => id === studioBountyHabitId) ? studioBountyHabitId : 'brush_teeth');
/** The same number is up to 14 for a stash on the map. */
const goalDays = () => Math.min(MAX_GOAL_DAYS, Number(studioBountyStreakDays) || 3);
const daysInRow = (days) => (days === 1 ? '1 day' : `${days} days in a row`);
let isRecordingVoice = false;
let studioUploadedImageBase64 = null;
let isChildEyePreviewOpen = false;
let studioSpeechRecognition = null;
let studioVoicePermissionMode = null; // null | 'primer' | 'denied' | 'not_found' | 'busy' | 'unsupported'
let studioVoicePermissionError = null;

// World Stash & 3D Landmark Studio State
let studioWorldStashMode = 'landmark'; // 'landmark', 'mystery_stash'
let studioLandmarkArchetype = 'fort'; // 'fort', 'lighthouse', 'observatory', 'fossil_dig', 'launchpad', 'crystal_tree', 'hearth_cabin'
let studioLandmarkPreset = 'meadow_hillside'; // Preset from BIOME_PLACEMENT_PRESETS
let studioLandmarkCoins = 40;
let studioLandmarkSparks = 15;

let activeStudioCanvasInstance = null;
let activeStudioAnimLoop = null;

// Inline background-sync deferral, voice session lifecycle, and artwork recovery state
const STUDIO_FORM_INPUT_IDS = Object.freeze([
  'studio-ai-prompt',
  'studio-item-name',
  'studio-item-desc',
  'studio-item-voiceline',
  'studio-edit-art-input',
  'studio-crafted-by-input'
]);
const STUDIO_PRIMARY_SLICES = new Set(['parent_studio', 'custom_studio']);
const STUDIO_BACKGROUND_SLICES = new Set(['pets', 'world_map']);
const studioDirtyInputIds = new Set();
let studioDeferredBackgroundRender = false;
let studioMountSessionToken = 0;
let studioArtworkSaveFailed = false;
let studioPersistImageImplForTest = null;

function hasFocusedStudioFormControl(root) {
  if (typeof document === 'undefined') return false;
  const active = document.activeElement;
  if (!active || !active.id || !STUDIO_FORM_INPUT_IDS.includes(active.id)) return false;
  if (root && typeof root.contains === 'function') {
    return root.contains(active);
  }
  return true;
}

function hasStudioActiveSession(root) {
  return (
    studioDirtyInputIds.size > 0 ||
    hasFocusedStudioFormControl(root) ||
    isRecordingVoice ||
    studioGenStatus !== 'idle' ||
    Boolean(studioArtBusy) ||
    studioIsPublishing ||
    isChildEyePreviewOpen ||
    studioArtworkSaveFailed
  );
}

function syncStudioDeferredBannerDom() {
  if (typeof document === 'undefined') return;
  const banner = document.getElementById('studio-deferred-sync-banner');
  if (!banner?.classList) return;
  if (studioDeferredBackgroundRender) {
    banner.classList.remove('hidden');
  } else {
    banner.classList.add('hidden');
  }
}

function stopStudioVoiceRecognition({ abort = true } = {}) {
  const rec = studioSpeechRecognition;
  studioSpeechRecognition = null;
  isRecordingVoice = false;
  if (!rec) return;
  rec.onstart = null;
  rec.onresult = null;
  rec.onend = null;
  rec.onerror = null;
  if (abort && typeof rec.abort === 'function') {
    try {
      rec.abort();
      return;
    } catch (err) {
      ignoreExpectedError('studio speech recognition abort failed during cleanup', err);
    }
  }
  if (typeof rec.stop === 'function') {
    try {
      rec.stop();
    } catch (err) {
      ignoreExpectedError('studio speech recognition stop failed during cleanup', err);
    }
  }
}


/** A gift that hasn't reached every kid it is for, with a button that gives it to exactly those. */
function renderNotReceived(item) {
  const kids = kidsStillWaiting(item.id);
  if (!kids.length) return '';
  const names = kids.join(', ');
  const isBusy = isGivingAgain(item.id);
  const name = item.name || item.title || 'this gift';
  return `
    <div class="flex flex-wrap items-center justify-between gap-2">
      <span class="text-xs font-bold text-inverse-surface min-w-0">Not received: ${escapeHtml(names)}</span>
      <button type="button" class="give-again-btn touch-target-min bg-primary text-on-primary px-3 py-1.5 rounded-xl text-xs font-black shrink-0 disabled:opacity-60"
        data-item-id="${escapeHtml(item.id)}" aria-label="${escapeHtml(`Give again: ${name}, to ${names}`)}" ${isBusy ? 'disabled aria-busy="true"' : ''}>${isBusy ? 'Giving…' : 'Give again'}</button>
    </div>`;
}

/** Renders the inner 3D Studio workspace section (also used by legacy studio tab tests). */
export function renderParentStudioContent() {
  const state = store.getState();
  const heroes = state.heroes || [];
              const notTakenBack = (item) => item?.deliveryMethod !== 'taken_back';
              const publishedCustomWeapons = store.getParentCustomWeapons ? store.getParentCustomWeapons().filter(notTakenBack) : [];
              const publishedCustomGear = store.getParentCustomGear ? store.getParentCustomGear().filter(notTakenBack) : [];
              const publishedCustomFurniture = store.getParentCustomFurniture ? store.getParentCustomFurniture().filter(notTakenBack) : [];
              const publishedCustomToys = store.getParentCustomToys ? store.getParentCustomToys({ includeAll: true }).filter(notTakenBack) : [];
              const publishedCustomBosses = store.getParentCustomBosses ? store.getParentCustomBosses({ includeAll: true }) : [];
              const unhatchedPetEggs = store.getPetSanctuaryState ? (store.getPetSanctuaryState().unhatchedEggs || []) : [];
              const customPetsList = Array.isArray(state.customPets) ? state.customPets : [];
              const publishedPetIds = new Set([
                ...unhatchedPetEggs.map((e) => e?.petId || e?.id).filter(Boolean),
                ...customPetsList.map((p) => p?.id).filter(Boolean)
              ]);
              const publishedCustomPetsCount = Math.max(unhatchedPetEggs.length, publishedPetIds.size);
              const publishedCustomFood = store.getParentCustomFood ? store.getParentCustomFood().filter(notTakenBack) : [];
              const worldMapState = store.getWorldAdventureMapState ? store.getWorldAdventureMapState() : {};
              const publishedMapStashesCount =
                (worldMapState.parentHiddenChests || []).length +
                (worldMapState.customLandmarks || []).length;

              const categoryTabs = [
                { id: 'weapon', shortLabel: 'Weapons', label: 'Combat Battle Weapons', emoji: '⚔️', count: publishedCustomWeapons.length, desc: 'Laser sabers, blasters & shields' },
                { id: 'gear', shortLabel: 'Pet Gear', label: 'Pet Wearable Gear', emoji: '🛡️', count: publishedCustomGear.length, desc: 'Costumes, capes, boots & visors' },
                { id: 'furniture', shortLabel: 'HQ Furniture', label: 'Hero HQ Furniture', emoji: '🛋️', count: publishedCustomFurniture.length, desc: 'Beds, desks, lounges & rugs' },
                { id: 'toy', shortLabel: 'Pet Toys', label: 'Pet Pen Toys', emoji: '🎾', count: publishedCustomToys.length, desc: 'Trampolines, balls & puzzles' },
                { id: 'food', shortLabel: 'Pet Snacks', label: 'Pet Snacks & Food', emoji: '🍎', count: publishedCustomFood.length, desc: 'Limited-use consumable treats' },
                { id: 'boss', shortLabel: 'Quest Bosses', label: 'Quest Bosses', emoji: '👾', count: publishedCustomBosses.length, desc: 'Hygiene, dental & bedtime villains' },
                { id: 'pet', shortLabel: 'Pet Eggs', label: 'Pet Companions', emoji: '🐾', count: publishedCustomPetsCount, desc: 'Hatchable pet eggs & habit bond perks' },
                { id: 'world_stash', shortLabel: 'Map Stashes', label: 'Island Map Stashes', emoji: '🗺️', count: publishedMapStashesCount, desc: 'Island landmarks & streak reward crates' }
              ];
              const categoryById = Object.fromEntries(categoryTabs.map((tab) => [tab.id, tab]));
              const activeCategoryTab = categoryById[studioActiveCategory] || categoryById.gear;
              const activeWorkflowGroup = getWorkflowForCategory(activeCategoryTab.id);
              const visibleCategoryTabs = activeWorkflowGroup.categories.map((id) => categoryById[id]).filter(Boolean);
              const totalPublishedCount = categoryTabs.reduce((sum, tab) => sum + tab.count, 0);

              const weaponThemes = [
                { key: 'plasma_saber', label: '⚔️ Star-Plasma Saber', color: '#06b6d4', desc: 'Glowing plasma blade with +30% attack power' },
                { key: 'hydro_blaster', label: '🔫 Hydro-Bubble Blaster', color: '#3b82f6', desc: 'High-pressure water pulse that blasts plaque' },
                { key: 'phoenix_wand', label: '🪄 Phoenix Ember Wand', color: '#f97316', desc: 'Fiery sparks that burn away sugar barriers' },
                { key: 'sonic_cleanser', label: '⚡ Sonic Tooth Cannon', color: '#10b981', desc: 'Ultrasonic soundwaves for maximum enamel defense' },
                { key: 'starlight_hammer', label: '🔨 Starlight Titan Hammer', color: '#fbbf24', desc: 'Heavy starlight mallet delivering critical smashes' }
              ];

              const petModels = [
                { id: 1, name: 'Rex', emoji: '🦖' },
                { id: 2, name: 'Aqua', emoji: '🌊' },
                { id: 3, name: 'Bella', emoji: '🐰' },
                { id: 4, name: 'Barnaby', emoji: '🐻' },
                { id: 5, name: 'Pip', emoji: '🦅' }
              ];

              const gearThemes = [
                { key: 'cyber', label: '⚡ Cyber Neon', color: '#06b6d4', desc: 'Holographic visors & electric energy' },
                { key: 'fire', label: '🔥 Dragon Fire', color: '#f97316', desc: 'Molten embers & phoenix tiaras' },
                { key: 'rainbow', label: '🦄 Rainbow Sparkle', color: '#ec4899', desc: 'Starlight bands & magical confetti' },
                { key: 'space', label: '🚀 Deep Space', color: '#3b82f6', desc: 'Jetpack thrusters & cosmic cloaks' },
                { key: 'royal', label: '👑 Royal Fantasy', color: '#fbbf24', desc: 'Regal golden crowns & armor' },
                { key: 'ocean', label: '🌊 Ocean Glider', color: '#10b981', desc: 'Aero wings & hydro power harnesses' }
              ];

              const furnitureThemes = [
                { key: 'cozy_bed', label: '🛏️ Cozy Starlight Bed', type: 'bed', zone: 'bedroom', comfort: 30, desc: 'Super soft leaf canopy dream bed' },
                { key: 'gamer_desk', label: '🎮 Holo Gaming Station', type: 'desk', zone: 'command_deck', comfort: 25, desc: 'Neon RGB desk with mission hologram' },
                { key: 'throne_lounge', label: '👑 Royal Pet Throne', type: 'petLounge', zone: 'lounge', comfort: 35, desc: 'Velvet beanbag couch for royal pets' },
                { key: 'hero_rug', label: '🌈 Rainbow Portal Rug', type: 'rug', zone: 'lounge', comfort: 20, desc: 'Vibrant woven floor portal' },
                { key: 'trophy_stand', label: '🏆 Champion Trophy Pedestal', type: 'decor', zone: 'trophy_hall', comfort: 20, desc: 'Golden pedestal displaying heroic deeds' }
              ];

              const toyThemes = [
                { key: 'trampoline', label: '🎪 Anti-Gravity Trampoline', type: 'trampoline', stat: 'joy', amount: 35, desc: 'Super bouncy spring mat' },
                { key: 'ball_launcher', label: '🚀 Turbo Ball Cannon', type: 'ball', stat: 'energy', amount: 30, desc: 'Launches glowing tennis balls' },
                { key: 'laser_mouse', label: '✨ Starlight Laser Pointer', type: 'laser', stat: 'joy', amount: 25, desc: 'Dancing laser beam that pets chase' },
                { key: 'treat_puzzle', label: '🧩 Magic Treat Puzzle Box', type: 'puzzle', stat: 'hunger', amount: 40, desc: 'Brain game dispensing healthy snacks' },
                { key: 'agility_ramp', label: '⚡ Agility Loop Obstacle', type: 'agility', stat: 'all', amount: 25, desc: 'Fun obstacle course for speed practice' }
              ];

              const foodThemes = [
                { key: 'orchard', label: '🍎 Orchard Harvest', type: 'orchard', desc: 'Sun-ripened fruit basket' },
                { key: 'cosmic', label: '🍓 Cosmic Stardust Berries', type: 'cosmic', desc: 'Sparkling stardust berries' },
                { key: 'jungle', label: '🍯 Jungle Honeycomb Feast', type: 'jungle', desc: 'Sweet wild honeycomb cluster' },
                { key: 'ocean', label: '🌊 Tidepool Kelp Crunch', type: 'ocean', desc: 'Crispy sea-kissed kelp snacks' }
              ];

              const bossThemes = [
                { key: 'sugar_monster', label: '🍬 Plaque Sugar King', domain: 'dental', hp: 280, coins: 65, desc: 'Villain made of sticky sugar cubes' },
                { key: 'bedtime_gremlin', label: '⏰ Bedtime Delay Gremlin', domain: 'bedtime', hp: 240, coins: 50, desc: 'Tries to keep kids up past bedtime' },
                { key: 'screen_slime', label: '📱 Screen Slime Fiend', domain: 'screens', hp: 320, coins: 75, desc: 'Zombie screen fiend that hypnotizes' },
                { key: 'veggie_dodger', label: '🥦 Brocc-O-Hater Ghoul', domain: 'nutrition', hp: 200, coins: 45, desc: 'Sneaks sweets to replace crunchy veggies' }
              ];

              const wearSlotPills = [
                { key: 'head', label: 'Head', emoji: '👑' },
                { key: 'back', label: 'Cape', emoji: '🦸' },
                { key: 'chest', label: 'Chest', emoji: '🛡️' },
                { key: 'feet', label: 'Boots', emoji: '⚡' }
              ];

              const presetsForCategory = SPLINE_3D_PRESETS[studioActiveCategory] || [];

              return `
<section class="flex flex-col gap-5 animate-fade-in font-body">
          
          <!-- Top Studio Header Banner -->
          <div class="bg-linear-to-r from-slate-900 via-cyan-950/50 to-slate-900 rounded-3xl p-5 border-2 border-cyan-400/40 shadow-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-white">
            <div class="flex items-center gap-3.5">
              <div class="w-13 h-13 sm:w-14 sm:h-14 rounded-2xl bg-linear-to-br from-cyan-400 to-blue-600 text-slate-950 flex items-center justify-center text-3xl shadow-lg border-2 border-white/20 shrink-0">
                ✨
              </div>
              <div>
                <div class="flex flex-wrap items-center gap-2">
                  <h2 class="font-headline text-lg sm:text-2xl font-black text-cyan-300">
                    Parent Reward Studio
                  </h2>
                  <span class="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-cyan-400/20 text-cyan-300 border border-cyan-400/40">
                    Sparkle Studio
                  </span>
                </div>
                <p class="text-xs text-slate-300 mt-0.5">
                  Craft custom items, quests, and surprises for your kids!
                </p>
              </div>
            </div>

            <!-- Published Summary Badge -->
            <div class="flex items-center gap-2 self-end sm:self-auto bg-slate-800/90 px-3.5 py-1.5 rounded-2xl border border-cyan-400/30 shadow-sm">
              ${renderIcon('inventory_2', { className: 'text-cyan-400 text-sm' })}
              <span id="studio-published-count" class="text-xs font-headline font-black text-cyan-200">
                ${totalPublishedCount} Published
              </span>
            </div>
          </div>

          <!-- Inline Deferred Family Sync Notice Bar -->
          <div id="studio-deferred-sync-banner" role="status" aria-live="polite" class="${studioDeferredBackgroundRender ? '' : 'hidden '}rounded-2xl bg-secondary/15 border border-secondary/40 px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="flex items-center gap-2.5 min-w-0">
              ${renderIcon('sync', { className: 'text-secondary text-lg shrink-0' })}
              <span class="text-xs font-bold text-secondary-fixed">New family updates are ready. Finish your edits or refresh now.</span>
            </div>
            <button id="studio-deferred-refresh-btn" type="button" class="px-4 py-1.5 min-h-[44px] rounded-xl bg-secondary text-on-secondary font-headline text-xs font-black hover:bg-secondary-fixed-dim active:scale-95 transition-all shrink-0 self-start sm:self-center cursor-pointer">
              Refresh Studio
            </button>
          </div>

          <!-- STEP 1: Choose What to Make -->
          <div class="bg-surface-container/90 rounded-3xl p-4 border border-surface-container-highest shadow-xs flex flex-col gap-3">
            <div class="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="w-6 h-6 rounded-full bg-cyan-500/20 text-cyan-400 text-xs font-black flex items-center justify-center border border-cyan-400/40">1</span>
                <span class="font-headline text-xs font-black uppercase tracking-wider text-inverse-surface">
                  Choose What to Make
                </span>
                <span class="text-[11px] text-on-surface-variant font-medium">Active: <b id="studio-active-category-label" class="text-cyan-400">${escapeHtml(activeCategoryTab.shortLabel)}</b></span>
              </div>

              <!-- Top-Level Workflow Group Switcher -->
              ${renderToggleGroup({
                id: 'studio-workflow-tabs',
                ariaLabel: 'Studio workflow',
                className: 'inline-flex flex-wrap items-center gap-1 bg-surface-container-lowest p-1 rounded-2xl border border-surface-container-highest self-start',
                items: STUDIO_WORKFLOW_GROUPS.map((group) => {
                  const isGroupActive = activeWorkflowGroup.id === group.id;
                  return {
                    pressed: isGroupActive,
                    className: `studio-workflow-tab px-3.5 py-2 min-h-[44px] rounded-xl font-headline text-xs font-black transition-all active:scale-95 cursor-pointer ${
                      isGroupActive
                        ? 'bg-secondary-container text-on-secondary-container shadow-sm'
                        : 'text-on-surface-variant hover:text-inverse-surface'
                    }`,
                    dataAttrs: { 'data-workflow': group.id },
                    content: escapeHtml(group.label)
                  };
                })
              })}
            </div>

            <!-- Secondary Subtype Pill Bar -->
            ${renderToggleGroup({
              id: 'studio-category-pills',
              ariaLabel: 'Reward category',
              className: 'flex flex-wrap items-center gap-2',
              items: visibleCategoryTabs.map((tab) => {
                const isSelected = studioActiveCategory === tab.id;
                return {
                  pressed: isSelected,
                  className: `studio-category-pill px-4 py-2 min-h-[44px] rounded-full font-headline text-xs font-black transition-all active:scale-95 inline-flex items-center gap-1.5 border-2 cursor-pointer ${
                    isSelected
                      ? 'bg-linear-to-r from-cyan-500 to-blue-600 text-slate-950 border-white shadow-lg ring-2 ring-cyan-400'
                      : 'bg-surface-container-high hover:bg-surface-bright text-inverse-surface border-surface-container-highest'
                  }`,
                  dataAttrs: { 'data-category': tab.id },
                  title: `${tab.shortLabel}: ${tab.desc}`,
                  ariaLabel: buildLabelInName(`${tab.shortLabel} (${tab.count})`, tab.desc),
                  content: `<span class="text-base" aria-hidden="true">${tab.emoji}</span><span>${escapeHtml(tab.shortLabel)}</span><span class="text-[11px] ${isSelected ? 'text-slate-950 font-black' : 'text-on-surface-variant font-bold'}">(${tab.count})</span>`
                };
              })
            })}
            <p id="studio-active-category-desc" class="text-[11px] text-on-surface-variant font-medium">${escapeHtml(activeCategoryTab.desc)}</p>

            <!-- Curated Sparks Inspiration Bar -->
            <div class="pt-2 border-t border-surface-container-highest flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div class="flex items-center gap-1.5 text-[11px] font-black text-amber-300">
                ${renderIcon('flash_on', { className: 'text-sm text-amber-400' })}
                <span>Quick Sparks (${escapeHtml(activeCategoryTab.shortLabel)}):</span>
              </div>
              ${studioActiveCategory === 'world_stash'
                ? '<div class="flex flex-wrap items-center gap-1.5 flex-1 sm:justify-end"><span class="text-[11px] text-on-surface-variant">Configure the stash on the right.</span></div>'
                : (() => {
                    const sparkConfig = studioActiveCategory === 'weapon'
                      ? { list: weaponThemes, cat: 'weapon', isActive: (t) => studioSelectedTheme === t.key }
                      : studioActiveCategory === 'gear'
                        ? { list: gearThemes, cat: 'gear', isActive: (t) => studioSelectedTheme === t.key }
                        : studioActiveCategory === 'furniture'
                          ? { list: furnitureThemes, cat: 'furniture', isActive: (t) => studioFurnitureType === t.type }
                          : studioActiveCategory === 'toy'
                            ? { list: toyThemes, cat: 'toy', isActive: (t) => studioToyType === t.type }
                            : studioActiveCategory === 'food'
                              ? { list: foodThemes, cat: 'food', isActive: (t) => studioFoodTheme === t.type }
                              : studioActiveCategory === 'pet'
                                ? { list: STUDIO_PET_THEMES, cat: 'pet', isActive: (t) => studioPetArchetype === t.archetype }
                                : { list: bossThemes, cat: 'boss', isActive: (t) => studioBossDomain === t.domain };
                    return renderToggleGroup({
                      ariaLabel: 'Quick Sparks presets',
                      className: 'flex flex-wrap items-center gap-1.5 flex-1 sm:justify-end',
                      items: sparkConfig.list.map((t) => {
                        const active = sparkConfig.isActive(t);
                        return {
                          pressed: active,
                          className: `studio-spark-chip px-2.5 py-1 rounded-xl text-xs font-black transition-all active:scale-95 flex items-center gap-1 border ${active ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-sm' : 'bg-surface-container hover:bg-surface-bright text-inverse-surface border-white/10'}`,
                          dataAttrs: { 'data-spark': t.key, 'data-category': sparkConfig.cat },
                          title: t.desc,
                          content: `<span>${escapeHtml(t.label)}</span>`
                        };
                      })
                    });
                  })()}
            </div>
          </div>

          <!-- STEP 2: AI Prompt & Concept Generator -->
          <div class="bg-surface-container/90 rounded-3xl p-4 sm:p-5 border border-surface-container-highest shadow-xs flex flex-col gap-3">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-2">
                <span class="w-6 h-6 rounded-full bg-cyan-500/20 text-cyan-400 text-xs font-black flex items-center justify-center border border-cyan-400/40">2</span>
                <span class="font-headline text-xs font-black uppercase tracking-wider text-inverse-surface">
                  Describe Your Idea
                </span>
              </div>
              <span class="text-[10px] text-cyan-400 font-bold bg-cyan-500/10 px-2 py-0.5 rounded-full border border-cyan-400/30">
                Quick Creator
              </span>
            </div>

            <!-- Integrated Input Bar -->
            <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              
              <!-- Left Inputs: Voice & Photo -->
              <div class="flex items-center gap-2 shrink-0">
                ${(typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)) ? renderToggleButton({
                  id: 'studio-voice-mic-btn',
                  pressed: isRecordingVoice,
                  className: `px-3 py-2.5 min-h-[44px] rounded-2xl text-xs font-headline font-black flex items-center gap-1.5 bg-slate-800 text-amber-300 border border-amber-400/30 active:scale-95 ${isRecordingVoice ? 'ring-2 ring-amber-400 animate-pulse' : ''}`,
                  ariaLabel: isRecordingVoice ? 'Listening, stop voice dictation' : 'Voice dictation',
                  title: 'Say your idea out loud',
                  content: `<span aria-hidden="true">🎙️</span><span class="hidden sm:inline">${isRecordingVoice ? 'Listening…' : 'Voice'}</span>`
                }) : ''}

                ${renderFileUploadTrigger({
                  inputId: 'studio-photo-upload',
                  ariaLabel: 'Upload photo or drawing',
                  title: "Turn a photo or a child's drawing into a prop",
                  className: 'px-3 py-2.5 min-h-[44px] rounded-2xl text-xs font-headline font-black bg-slate-800 text-cyan-300 border border-cyan-400/30 flex items-center gap-1.5 cursor-pointer active:scale-95',
                  contentHtml: '<span aria-hidden="true">📷</span><span class="hidden sm:inline">Photo</span>',
                  includeInput: true,
                  accept: 'image/*'
                })}

                ${studioUploadedImageBase64 ? `
                  <div class="flex items-center gap-1.5">
                    <img src="${escapeHtml(safeImageUrl(studioUploadedImageBase64))}" class="w-8 h-8 rounded-xl object-cover border border-cyan-400 shadow-sm" alt="Drawing Preview" />
                    <button 
                      type="button"
                      id="studio-vision-generate-btn"
                      class="px-2.5 py-1.5 rounded-xl text-[10px] font-black bg-linear-to-r from-cyan-500 to-blue-500 text-slate-950 shadow-sm active:scale-95 ${studioGenStatus !== 'idle' ? 'opacity-60 cursor-wait' : ''}"
                      title="Redraw this picture as a polished prop"
                    >
                      Turn 3D
                    </button>
                  </div>
                ` : ''}
              </div>

              <!-- Center: Text Prompt -->
              <input 
                id="studio-ai-prompt" 
                type="text" 
                aria-label="Describe the custom item to generate with AI"
                value="${escapeHtml(studioPromptText)}"
                placeholder="${studioActiveCategory === 'weapon' ? 'e.g. Star-Plasma Saber or Hydro Blaster...' : studioActiveCategory === 'gear' ? 'e.g. Phoenix Flame Tiara or Cyber Jetpack...' : studioActiveCategory === 'furniture' ? 'e.g. Starlight Canopy Bed or Holo Gaming Desk...' : studioActiveCategory === 'toy' ? 'e.g. Super Trampoline or Laser Mouse...' : studioActiveCategory === 'food' ? 'e.g. Starberry Bites or Jungle Honeycomb...' : 'e.g. Sugar Plaque Overlord or Bedtime Gremlin...'}"
                class="flex-1 bg-surface-container-high border border-surface-container-highest rounded-2xl px-4 py-2.5 text-xs font-bold text-inverse-surface focus:border-cyan-400 shadow-inner"
              />

              <!-- Right: AI Generate Button -->
              <button 
                type="button"
                id="studio-gear-ai-btn" 
                data-studio-ai-btn="true"
                class="bg-linear-to-r from-cyan-500 via-blue-600 to-emerald-500 text-slate-950 font-headline text-xs font-black px-5 py-2.5 min-h-[44px] rounded-2xl shadow-lg hover:brightness-110 active:scale-95 flex items-center justify-center gap-1.5 shrink-0 border border-white/20 ${
                  studioGenStatus !== 'idle' ? 'opacity-70 cursor-wait' : ''
                }"
                ${studioGenStatus !== 'idle' ? 'disabled aria-busy="true"' : ''}
              >
                ${renderIcon(studioGenStatus !== 'idle' ? 'progress_activity' : 'auto_awesome', { className: `text-base ${studioGenStatus !== 'idle' ? 'animate-spin' : ''}` })}
                <span>${studioGenStatus === 'writing' ? 'Writing the idea…' : studioGenStatus === 'painting' ? 'Painting the picture…' : '✨ Generate with AI'}</span>
              </button>

            </div>
            ${studioVoicePermissionMode ? (() => {
              if (studioVoicePermissionMode === 'primer') {
                return renderPermissionPrimerCard({
                  id: 'studio-voice-permission-card',
                  mode: 'primer',
                  badgeIcon: 'mic',
                  title: 'Use Microphone to Dictate Ideas?',
                  description: 'Speak your prop idea out loud to fill the prompt box. Your family audio stays private.',
                  compact: true,
                  primaryAction: {
                    id: 'studio-voice-allow-btn',
                    label: 'Allow Microphone',
                    icon: 'mic'
                  },
                  secondaryAction: {
                    id: 'studio-voice-type-btn',
                    label: 'Type idea instead',
                    icon: 'edit'
                  }
                });
              }
              const copy = studioVoicePermissionError || sensorPermissionService.getSensorErrorCopy(studioVoicePermissionMode, 'Microphone');
              return renderPermissionPrimerCard({
                id: 'studio-voice-permission-card',
                mode: copy.kind,
                badgeIcon: copy.kind === 'denied' ? 'mic_off' : 'shield',
                title: copy.title,
                description: copy.steps && copy.steps.length > 0 ? '' : copy.message,
                steps: copy.steps || [],
                compact: true,
                primaryAction: copy.canRetry
                  ? { id: 'studio-voice-retry-btn', label: 'Try Again', icon: 'refresh' }
                  : { id: 'studio-voice-type-btn', label: 'Type idea instead', icon: 'edit' },
                secondaryAction: copy.canRetry
                  ? { id: 'studio-voice-type-btn', label: 'Type idea instead', icon: 'edit' }
                  : null
              });
            })() : ''}
            ${studioGenerateError ? `
              <div role="alert" class="flex items-center justify-between gap-2 text-xs font-bold text-error bg-error/10 border border-error/30 rounded-xl px-3 py-2">
                <span>${escapeHtml(studioGenerateError)}</span>
                <button type="button" id="studio-generate-retry-btn" class="px-2.5 py-1 rounded-lg bg-error/20 text-error font-black active:scale-95">Try again</button>
              </div>
            ` : ''}
          </div>

          <!-- STEP 3: Studio Stage & Customization (2-Column Split) -->
          <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            
            <!-- Left Column: 3D Stage & Visualizer (5 cols) -->
            <div class="lg:col-span-5 bg-linear-to-b from-slate-900/95 via-slate-950 to-slate-900/95 rounded-3xl p-4 sm:p-5 border-2 border-cyan-400/40 shadow-2xl flex flex-col items-center gap-3.5 text-white">
              
              <!-- Viewport Switcher -->
              <div class="w-full flex items-center justify-between border-b border-cyan-400/20 pb-2.5">
                <span class="text-xs font-headline font-black text-cyan-300 uppercase tracking-wider">
                  ${STUDIO_STAGE_LABELS[studioActiveCategory] || 'Studio Stage'}
                </span>

                ${renderToggleGroup({
                  ariaLabel: 'Studio viewport mode',
                  className: 'flex items-center gap-1 bg-slate-800/90 p-1 rounded-full border border-white/10',
                  items: [
                    {
                      id: 'studio-mode-canvas-btn',
                      pressed: studioViewportMode !== 'concept',
                      className: `px-3.5 py-2 min-h-[44px] rounded-full text-xs font-black transition-all cursor-pointer ${studioViewportMode !== 'concept' ? 'bg-secondary-container text-on-secondary-container shadow-sm' : 'text-slate-300 hover:text-white'}`,
                      title: 'View interactive live preview',
                      content: 'Live Preview'
                    },
                    {
                      id: 'studio-mode-concept-btn',
                      pressed: studioViewportMode === 'concept' && Boolean(studioGeneratedImage),
                      disabled: !studioGeneratedImage,
                      className: `px-3.5 py-2 min-h-[44px] rounded-full text-xs font-black transition-all ${studioGeneratedImage ? 'cursor-pointer' : 'opacity-40'} ${studioViewportMode === 'concept' && studioGeneratedImage ? 'bg-secondary-container text-on-secondary-container shadow-sm' : 'text-slate-300 hover:text-white'}`,
                      title: studioGeneratedImage ? 'See the AI picture' : 'Generate with AI first to view the AI picture',
                      content: 'AI Picture'
                    }
                  ]
                })}
              </div>

              <!-- Companion Selection (Gear Mode) -->
              ${studioActiveCategory === 'gear' ? `
                <div class="w-full flex items-center justify-between px-1">
                  <span class="text-[11px] text-slate-300 font-bold">Companion:</span>
                  ${renderToggleGroup({
                    ariaLabel: 'Preview companion pet',
                    className: 'flex items-center gap-1',
                    items: petModels.map((p) => {
                      const isPetActive = String(studioSelectedPetId) === String(p.id);
                      return {
                        pressed: isPetActive,
                        className: `studio-pet-btn w-7 h-7 rounded-xl text-sm flex items-center justify-center transition-all active:scale-95 border ${isPetActive ? 'bg-amber-400 text-slate-950 font-black border-white shadow-md scale-110' : 'bg-slate-800/80 hover:bg-slate-700 text-white border-white/20'}`,
                        dataAttrs: { 'data-pet-id': p.id },
                        ariaLabel: `Preview on ${p.name}`,
                        title: p.name,
                        content: `<span aria-hidden="true">${p.emoji}</span>`
                      };
                    })
                  })}
                </div>
              ` : ''}

              <!-- 3D Viewport Frame -->
              <div class="relative w-full max-w-[300px] aspect-square rounded-3xl overflow-hidden bg-radial from-slate-900 via-cyan-950/30 to-black border-2 border-cyan-400/30 shadow-2xl flex items-center justify-center group">
                <div class="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(6,182,212,0.15)_0%,rgba(15,23,42,0.1)_50%,transparent_75%)] pointer-events-none"></div>

                <!-- 1. Live Preview Canvas -->
                <canvas 
                  id="parent-ai-preview-canvas" 
                  width="300" 
                  height="300" 
                  class="relative z-10 w-full h-full object-contain cursor-grab active:cursor-grabbing touch-none ${studioViewportMode === 'canvas' ? 'block' : 'hidden'}"
                  aria-label="Parent Multi-Category 3D Live Stage"
                ></canvas>

                <!-- 1b. The AI picture (what the kid sees on the Shop card and in the gift crate) -->
                <div id="parent-ai-concept-container" class="relative z-10 w-full h-full flex items-center justify-center ${studioViewportMode === 'concept' && studioGeneratedImage ? 'block' : 'hidden'}">
                  ${studioGeneratedImage ? `<img src="${escapeHtml(safeImageUrl(studioGeneratedImage))}" alt="${escapeHtml(studioItemName || 'AI picture')}" class="w-full h-full object-contain bg-slate-100/90 rounded-2xl" />` : ''}
                  ${studioGeneratedImage ? `
                    <button type="button" id="studio-reroll-art-btn" class="absolute bottom-2 right-2 px-2.5 py-1.5 rounded-xl bg-amber-400 text-slate-950 text-[11px] font-black shadow-lg active:scale-95 ${studioGenStatus !== 'idle' ? 'opacity-60 cursor-wait' : ''}" ${studioGenStatus !== 'idle' ? 'disabled' : ''}>🎨 New picture</button>
                  ` : ''}
                </div>

                <!-- 2. Interactive 3D Model Viewer -->
                <div 
                  id="parent-ai-model-viewer-container"
                  class="relative z-10 w-full h-full flex items-center justify-center ${studioViewportMode === 'modelviewer' ? 'block' : 'hidden'}"
                >
                  <model-viewer
                    id="parent-ai-model-viewer"
                    src="${escapeHtml(safeImageUrl(studioActiveModelUrl))}"
                    alt="${escapeHtml(studioItemName || '3D Model')}"
                    ${modelViewerMotionAttrs(studioActiveAnimations?.idle)}
                    ${studioGeneratedImage ? `poster="${escapeHtml(safeImageUrl(studioGeneratedImage))}"` : ''}
                    loading="lazy"
                    camera-controls
                    shadow-intensity="1.2"
                    ${modelViewerLightingAttrs(studioLighting)}
                    ${studioModelChosen && /^#[0-9a-f]{6}$/i.test(studioModelTint) ? `data-tint="${studioModelTint}"` : ''}
                    ar
                    ar-modes="webxr scene-viewer quick-look"
                    style="width: 100%; height: 100%; background: transparent;"
                  >
                    <button slot="ar-button" class="absolute bottom-3 right-3 px-3 py-1.5 rounded-xl bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-1 shadow-lg hover:scale-105 transition-all">
                      📱 AR View
                    </button>
                  </model-viewer>
                </div>

                <!-- 3. Custom 3D Scene View -->
                <div 
                  id="parent-ai-spline-container" 
                  class="relative z-10 w-full h-full flex flex-col items-center justify-center p-2 text-center ${studioViewportMode === 'spline' ? 'block' : 'hidden'}"
                >
                  ${studioActiveSplineUrl ? `
                    <canvas id="parent-ai-spline-canvas" class="w-full h-full rounded-2xl" aria-label="Custom 3D scene"></canvas>
                  ` : `
                    <div class="flex flex-col items-center justify-center gap-2 text-center p-3">
                      <div class="w-12 h-12 rounded-2xl bg-cyan-500/20 text-cyan-300 flex items-center justify-center text-2xl border border-cyan-400/40 animate-pulse">
                        🎨
                      </div>
                      <h4 class="font-headline text-xs font-black text-cyan-300">Custom 3D Scene Preview</h4>
                      <p class="text-[10px] text-slate-300 max-w-[200px]">
                        Choose a 3D scene preset below to preview it here!
                      </p>
                    </div>
                  `}
                </div>

                ${studioViewportMode !== 'concept' ? `
                  <div class="absolute bottom-3 left-3 z-20 px-2.5 py-1 rounded-full bg-slate-900/90 border border-cyan-400/30 text-cyan-300 text-[10px] font-black flex items-center gap-1.5 pointer-events-none">
                    <span class="w-1.5 h-1.5 rounded-full bg-cyan-400"></span>
                    <span>${studioViewportMode === 'modelviewer' ? '3D Interactive Spin' : studioViewportMode === 'spline' ? 'Custom 3D Scene' : '3D Interactive'}</span>
                  </div>
                ` : ''}

                <!-- Stage Floor Reflection -->
                <div class="absolute bottom-3 left-1/2 -translate-x-1/2 w-36 h-2 rounded-full bg-linear-to-r from-transparent via-cyan-400/40 to-transparent blur-xs pointer-events-none"></div>
              </div>

              ${studioGeneratedImage && Array.isArray(studioImageFeatures) && (studioImageFeatures.includes('edit') || studioImageFeatures.includes('cutout')) ? `
              <!-- Change it / Remove background (only when the image Worker supports them) -->
              <div id="studio-art-tools" class="w-full p-2.5 bg-slate-800/80 rounded-2xl border border-amber-400/30 flex flex-col gap-1.5">
                <label for="studio-edit-art-input" class="text-[11px] font-bold text-amber-300">✏️ Change the picture</label>
                ${studioImageFeatures.includes('edit') ? `
                  <div class="flex gap-1.5">
                    <input id="studio-edit-art-input" type="text" maxlength="200" value="${escapeHtml(studioEditText)}" placeholder="make it blue, add stars, bigger handle…" class="flex-1 min-w-0 px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-600 text-xs text-white" ${studioArtBusy ? 'disabled' : ''} />
                    <button type="button" id="studio-edit-art-btn" class="px-3 py-1.5 rounded-xl bg-amber-400 text-slate-950 text-xs font-black active:scale-95 ${studioArtBusy ? 'opacity-60 cursor-wait' : ''}" ${studioArtBusy ? 'disabled' : ''}>${studioArtBusy === 'edit' ? 'Changing…' : 'Change it'}</button>
                  </div>
                  <div class="flex flex-wrap gap-2">
                    ${['Make it blue', 'Add stars', 'Make it shinier', 'Make it bigger'].map(c => `<button type="button" class="studio-edit-chip touch-target-min px-2.5 py-1 rounded-lg bg-slate-700 text-[10px] font-bold text-slate-200 active:scale-95" data-chip="${escapeHtml(c)}" ${studioArtBusy ? 'disabled' : ''}>${escapeHtml(c)}</button>`).join('')}
                  </div>
                ` : ''}
                <div class="flex gap-1.5">
                  ${studioImageFeatures.includes('cutout') ? `<button type="button" id="studio-cutout-art-btn" class="px-2.5 py-1 rounded-xl bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 text-[11px] font-black active:scale-95 ${studioArtBusy ? 'opacity-60 cursor-wait' : ''}" ${studioArtBusy || studioArtHasAlpha ? 'disabled' : ''}>${studioArtBusy === 'cutout' ? 'Cutting…' : '✂️ Remove background'}</button>` : ''}
                  ${studioArtHistory.length ? '<button type="button" id="studio-undo-art-btn" class="px-2.5 py-1 rounded-xl bg-slate-700 text-slate-100 text-[11px] font-black active:scale-95">↩ Undo</button>' : ''}
                </div>
                ${studioArtMessage ? `<p class="text-[10px] text-amber-200" role="status">${escapeHtml(studioArtMessage)}</p>` : ''}
              </div>
              ` : ''}

              <!-- Ready-Made 3D Models Carousel -->
              <div class="w-full p-2.5 bg-slate-800/80 rounded-2xl border border-cyan-400/30 flex flex-col gap-1.5">
                <div class="flex items-center justify-between text-[11px] font-bold text-cyan-300">
                  <span class="flex items-center gap-1">
                    ${renderIcon('view_in_ar', { className: 'text-xs' })}
                    <span>Ready-Made 3D Models</span>
                  </span>
                  <span class="text-[10px] text-slate-400">Tap to spin</span>
                </div>
                ${renderToggleGroup({
                  ariaLabel: 'Ready-Made 3D Models',
                  className: 'grid grid-cols-2 gap-1.5 max-h-36 overflow-y-auto pr-1',
                  items: getThreeDAssetsByCategory(studioActiveCategory).map((asset) => {
                    const isAssetActive = studioActive3DAssetId === asset.id;
                    return {
                      pressed: isAssetActive,
                      className: `studio-3d-asset-card p-1.5 min-h-[44px] rounded-xl text-left transition-all border ${isAssetActive ? 'bg-cyan-500/20 border-cyan-400 shadow-xs' : 'bg-slate-900/80 border-slate-700 hover:border-slate-500'}`,
                      dataAttrs: {
                        'data-asset-id': asset.id,
                        'data-model-url': asset.modelUrl || '',
                        'data-spline-url': asset.splineUrl || '',
                        'data-asset-name': asset.name
                      },
                      content: `<div class="flex items-center gap-1 mb-0.5">${asset.thumbnail ? `<img src="${escapeHtml(safeImageUrl(asset.thumbnail))}" alt="" loading="lazy" class="w-7 h-7 object-contain" />` : `<span class="text-base" aria-hidden="true">${asset.emoji}</span>`}<span class="text-[11px] font-black text-white truncate flex-1">${escapeHtml(asset.name)}</span></div><div class="flex items-center justify-between text-[9px] text-slate-400"><span class="text-cyan-300 font-bold">${escapeHtml(asset.badge)}</span><span>⚡ ${asset.defaultMultiplier ? `+${Math.round((asset.defaultMultiplier - 1) * 100)}%` : '3D'}</span></div>`
                    };
                  })
                })}
              </div>

              <!-- Category Stage Modifiers -->
              ${studioActiveCategory === 'gear' ? `
                <!-- Wear Slot -->
                <div class="w-full">
                  <span class="text-[10px] font-bold text-cyan-300 uppercase tracking-wider mb-1 block">Wear Slot</span>
                  ${renderToggleGroup({
                    ariaLabel: 'Wear slot',
                    className: 'grid grid-cols-4 gap-1.5',
                    items: wearSlotPills.map((s) => {
                      const isSlotActive = studioSelectedSocket === s.key;
                      return {
                        pressed: isSlotActive,
                        className: `studio-socket-btn px-2 py-2 min-h-[44px] rounded-full text-[11px] font-black transition-all active:scale-95 flex items-center justify-center gap-1 border cursor-pointer ${isSlotActive ? 'bg-cyan-400 text-slate-950 border-white shadow-sm' : 'bg-slate-800/80 hover:bg-slate-700 text-slate-200 border-white/20'}`,
                        dataAttrs: { 'data-socket': s.key },
                        content: `<span aria-hidden="true">${s.emoji}</span><span>${s.label}</span>`
                      };
                    })
                  })}
                </div>

                <!-- Lighting for 3D models -->
                <div class="w-full p-2 bg-slate-800/60 rounded-xl border border-slate-700/60 flex items-center justify-between gap-2">
                  <span class="text-[10px] font-bold text-cyan-300 uppercase">Lighting:</span>
                  ${renderToggleGroup({
                    ariaLabel: 'Studio lighting preset',
                    className: 'flex items-center gap-1',
                    items: Object.entries(LIGHTING_PRESETS).map(([key, p]) => ({
                      pressed: studioLighting === key,
                      className: `studio-lighting-btn px-2 py-1 min-h-[32px] rounded-lg text-[10px] font-black border ${studioLighting === key ? 'bg-amber-400 text-slate-950 border-amber-300' : 'bg-slate-900 text-slate-300 border-slate-700'}`,
                      dataAttrs: { 'data-lighting': key },
                      content: escapeHtml(p.label)
                    }))
                  })}
                </div>

                <!-- Superhero Dye Swatch -->
                <div class="w-full p-2.5 bg-slate-800/60 rounded-xl border border-slate-700/60 flex items-center justify-between gap-2">
                  <span class="text-[10px] font-bold text-cyan-300 uppercase shrink-0">Dye Color:</span>
                  ${renderToggleGroup({
                    ariaLabel: 'Hero gear dye color',
                    className: 'flex flex-wrap items-center gap-3.5 py-1',
                    items: COLOR_DYES.map((dye) => {
                      const isDyeActive = studioSelectedDye === dye.hex;
                      return {
                        pressed: isDyeActive,
                        className: `studio-dye-btn touch-target-expand w-5 h-5 rounded-full border transition-transform hover:scale-110 active:scale-95 shadow-sm flex items-center justify-center ${isDyeActive ? 'border-white ring-2 ring-cyan-400 scale-110' : 'border-white/30'}`,
                        style: `background-color: ${dye.hex};`,
                        dataAttrs: { 'data-hex': dye.hex },
                        ariaLabel: `${dye.name} dye color`,
                        title: dye.name,
                        content: isDyeActive ? '<span class="text-white text-[8px] font-black" aria-hidden="true">✓</span>' : ''
                      };
                    })
                  })}
                </div>

                <!-- Poses -->
                <div class="w-full">
                  <span class="text-[10px] font-bold text-cyan-300 uppercase tracking-wider mb-1 block">Poses</span>
                  <div class="grid grid-cols-3 gap-2">
                    <button type="button" class="studio-pose-btn touch-target-min px-2 py-1 rounded-lg bg-slate-800 hover:bg-cyan-500/20 border border-slate-700 text-[10px] font-bold text-slate-200 transition-all active:scale-95 gap-1" data-pose="hero_landing"><span>🦸</span><span>Landing</span></button>
                    <button type="button" class="studio-pose-btn touch-target-min px-2 py-1 rounded-lg bg-slate-800 hover:bg-cyan-500/20 border border-slate-700 text-[10px] font-bold text-slate-200 transition-all active:scale-95 gap-1" data-pose="wing_flare"><span>✨</span><span>Flare</span></button>
                    <button type="button" class="studio-pose-btn touch-target-min px-2 py-1 rounded-lg bg-slate-800 hover:bg-cyan-500/20 border border-slate-700 text-[10px] font-bold text-slate-200 transition-all active:scale-95 gap-1" data-pose="spin_360"><span>🔄</span><span>Spin</span></button>
                  </div>
                </div>
              ` : studioActiveCategory === 'furniture' ? `
                <!-- Target Room Zone -->
                <div class="w-full">
                  <span class="text-[10px] font-bold text-cyan-300 uppercase tracking-wider mb-1 block">Room Zone</span>
                  ${renderToggleGroup({
                    ariaLabel: 'Hero HQ room zone',
                    className: 'grid grid-cols-2 gap-1.5',
                    items: [
                      { key: 'bedroom', emoji: '🛏️', label: 'Bedroom' },
                      { key: 'command_deck', emoji: '💻', label: 'Command' },
                      { key: 'lounge', emoji: '🛋️', label: 'Lounge' },
                      { key: 'trophy_hall', emoji: '🏆', label: 'Trophy Hall' }
                    ].map((z) => ({
                      pressed: studioFurnitureZone === z.key,
                      className: `studio-zone-btn p-1.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 ${studioFurnitureZone === z.key ? 'bg-cyan-400 text-slate-950 border-white shadow-sm' : 'bg-slate-800 text-slate-300 border-slate-700'}`,
                      dataAttrs: { 'data-zone': z.key },
                      content: `<span aria-hidden="true">${z.emoji}</span><span>${z.label}</span>`
                    }))
                  })}
                </div>
              ` : studioActiveCategory === 'toy' ? `
                <!-- Target Stat -->
                <div class="w-full">
                  <span class="text-[10px] font-bold text-cyan-300 uppercase tracking-wider mb-1 block">Pet Need Refill</span>
                  ${renderToggleGroup({
                    ariaLabel: 'Pet need refill',
                    className: 'grid grid-cols-2 gap-1.5',
                    items: [
                      { key: 'joy', emoji: '💖', label: 'Joy' },
                      { key: 'energy', emoji: '⚡', label: 'Energy' },
                      { key: 'hunger', emoji: '🍎', label: 'Hunger' },
                      { key: 'all', emoji: '✨', label: 'All Needs' }
                    ].map((s) => ({
                      pressed: studioToyStat === s.key,
                      className: `studio-toy-stat-btn p-1.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 ${studioToyStat === s.key ? 'bg-cyan-400 text-slate-950 border-white shadow-sm' : 'bg-slate-800 text-slate-300 border-slate-700'}`,
                      dataAttrs: { 'data-stat': s.key },
                      content: `<span aria-hidden="true">${s.emoji}</span><span>${s.label}</span>`
                    }))
                  })}
                </div>
              ` : studioActiveCategory === 'food' ? `
                <!-- Snack Flavor Theme -->
                <div class="w-full">
                  <span class="text-[10px] font-bold text-cyan-300 uppercase tracking-wider mb-1 block">Snack Theme</span>
                  ${renderToggleGroup({
                    ariaLabel: 'Snack flavor theme',
                    className: 'grid grid-cols-2 gap-1.5',
                    items: [
                      { key: 'orchard', emoji: '🍎', label: 'Orchard' },
                      { key: 'cosmic', emoji: '🍓', label: 'Cosmic' },
                      { key: 'jungle', emoji: '🍯', label: 'Jungle' },
                      { key: 'ocean', emoji: '🌊', label: 'Ocean' }
                    ].map((f) => ({
                      pressed: studioFoodTheme === f.key,
                      className: `studio-food-theme-btn p-1.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 ${studioFoodTheme === f.key ? 'bg-cyan-400 text-slate-950 border-white shadow-sm' : 'bg-slate-800 text-slate-300 border-slate-700'}`,
                      dataAttrs: { 'data-theme': f.key },
                      content: `<span aria-hidden="true">${f.emoji}</span><span>${f.label}</span>`
                    }))
                  })}
                </div>
              ` : studioActiveCategory === 'weapon' ? `
                <div class="w-full p-2.5 bg-slate-800/60 rounded-xl border border-slate-700/60 text-[11px] text-slate-300">
                  ⚔️ Pick the weapon type and its battle power on the right. The picture above is what the hero sees in the Shop and the gift crate.
                </div>
              ` : studioActiveCategory === 'pet' ? `
                <!-- Pet Style -->
                <div class="w-full">
                  <span class="text-[10px] font-bold text-cyan-300 uppercase tracking-wider mb-1 block">Pet Style</span>
                  ${renderToggleGroup({
                    ariaLabel: 'Pet style',
                    className: 'grid grid-cols-3 gap-1.5',
                    items: STUDIO_PET_THEMES.map((t) => ({
                      pressed: studioPetArchetype === t.archetype,
                      className: `studio-pet-arch-btn p-1.5 min-h-[44px] rounded-xl text-[11px] font-bold border flex flex-col items-center justify-center gap-0.5 ${studioPetArchetype === t.archetype ? 'bg-cyan-400 text-slate-950 border-white shadow-sm' : 'bg-slate-800 text-slate-300 border-slate-700'}`,
                      dataAttrs: { 'data-arch': t.archetype },
                      content: `<span aria-hidden="true">${t.label.split(' ')[0]}</span><span class="truncate w-full text-center">${escapeHtml(t.label.split(' ').slice(1).join(' '))}</span>`
                    }))
                  })}
                  <label for="studio-pet-synergy-select" class="text-[10px] font-bold text-cyan-300 uppercase tracking-wider mt-2 mb-1 block">Habit Bond Perk</label>
                  <select id="studio-pet-synergy-select" class="w-full bg-slate-900 border border-slate-700 rounded-xl p-2 text-xs font-bold text-amber-300 focus:border-cyan-400">
                    ${STUDIO_PET_SYNERGIES.map(o => `<option value="${o.key}" ${studioPetSynergy === o.key ? 'selected' : ''}>${o.label}</option>`).join('')}
                  </select>
                </div>
              ` : studioActiveCategory === 'world_stash' ? `
                <div class="w-full p-2.5 bg-slate-800/60 rounded-xl border border-slate-700/60 text-[11px] text-slate-300">
                  🗺️ Configure the landmark or streak crate on the right. It appears on the World Adventure Map.
                </div>
              ` : `
                <!-- Boss Habit Domain -->
                <div class="w-full">
                  <span class="text-[10px] font-bold text-cyan-300 uppercase tracking-wider mb-1 block">Habit Domain</span>
                  ${renderToggleGroup({
                    ariaLabel: 'Boss habit domain',
                    className: 'grid grid-cols-2 gap-1.5',
                    items: [
                      { key: 'dental', emoji: '🪥', label: 'Dental Care' },
                      { key: 'bedtime', emoji: '🌙', label: 'Bedtime' },
                      { key: 'screens', emoji: '📱', label: 'Screens' },
                      { key: 'nutrition', emoji: '🥦', label: 'Nutrition' }
                    ].map((d) => ({
                      pressed: studioBossDomain === d.key,
                      className: `studio-boss-domain-btn p-1.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 ${studioBossDomain === d.key ? 'bg-cyan-400 text-slate-950 border-white shadow-sm' : 'bg-slate-800 text-slate-300 border-slate-700'}`,
                      dataAttrs: { 'data-domain': d.key },
                      content: `<span aria-hidden="true">${d.emoji}</span><span>${d.label}</span>`
                    }))
                  })}

                  ${studioBossDomain === 'dental' ? `
                    <div class="mt-2.5 pt-2 border-t border-slate-700/60 flex flex-col gap-2">
                      <div class="flex items-center justify-between text-[10px] font-bold text-cyan-300">
                        <span>Timer:</span>
                        ${renderToggleGroup({
                          ariaLabel: 'Dental battle duration',
                          className: 'flex gap-2',
                          items: [60, 120, 180].map((dur) => ({
                            pressed: studioBossBattleDuration === dur,
                            className: `studio-boss-duration-btn touch-target-min px-2.5 py-1 rounded text-[10px] font-black border ${studioBossBattleDuration === dur ? 'bg-cyan-500 text-slate-950' : 'bg-slate-800 text-slate-300 border-slate-700'}`,
                            dataAttrs: { 'data-duration': String(dur) },
                            content: `${dur}s`
                          }))
                        })}
                      </div>
                      ${renderToggleGroup({
                        ariaLabel: 'Boss dental attack type',
                        className: 'grid grid-cols-2 gap-2',
                        items: [
                          {
                            pressed: studioBossAttackType === 'caramel_bomb',
                            className: `studio-boss-attack-btn touch-target-min px-2 py-1 rounded text-[10px] font-bold border gap-1 ${studioBossAttackType === 'caramel_bomb' ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-300 border-slate-700'}`,
                            dataAttrs: { 'data-attack': 'caramel_bomb' },
                            content: '<span aria-hidden="true">🍬</span><span>Caramel</span>'
                          },
                          {
                            pressed: studioBossAttackType === 'plaque_slime',
                            className: `studio-boss-attack-btn touch-target-min px-2 py-1 rounded text-[10px] font-bold border gap-1 ${studioBossAttackType === 'plaque_slime' ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800 text-slate-300 border-slate-700'}`,
                            dataAttrs: { 'data-attack': 'plaque_slime' },
                            content: '<span aria-hidden="true">🦠</span><span>Slime</span>'
                          }
                        ]
                      })}
                    </div>
                  ` : ''}
                </div>
              `}

              <!-- Custom 3D Scene Disclosure (collapsed by default) -->
              <details id="studio-custom-3d-disclosure" class="w-full pt-1 border-t border-slate-800" ${studioActiveSplineUrl ? 'open' : ''}>
                <summary class="cursor-pointer text-xs font-bold text-slate-300 hover:text-cyan-300 px-1 py-2 min-h-[44px] flex items-center gap-1.5 select-none">
                  <span>Custom 3D Scene</span>
                </summary>
                <div class="w-full p-2.5 bg-slate-800/80 rounded-2xl border border-cyan-400/30 flex flex-col gap-2 mt-1">
                  <div class="flex items-center justify-between text-[11px] font-bold text-cyan-300">
                    <label for="studio-spline-preset-select">3D Scene Presets</label>
                    <span class="text-[10px] text-slate-400">Optional</span>
                  </div>
                  <select id="studio-spline-preset-select" class="w-full bg-slate-900 border border-slate-700 rounded-xl p-2 text-xs font-bold text-amber-300 focus:border-cyan-400">
                    <option value="">Choose a 3D scene preset...</option>
                    ${presetsForCategory.map(p => `
                      <option value="${escapeHtml(p.splineUrl)}" ${studioActiveSplineUrl === p.splineUrl ? 'selected' : ''}>
                        ${escapeHtml(p.name)}
                      </option>
                    `).join('')}
                  </select>
                  <div class="flex gap-1.5 mt-0.5">
                    <input 
                      id="studio-spline-url-input" 
                      type="url" 
                      aria-label="Custom 3D scene URL"
                      value="${escapeHtml(studioActiveSplineUrl)}" 
                      placeholder="Paste a custom 3D scene URL..." 
                      class="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-2 text-[11px] text-white focus:border-cyan-400"
                    />
                    <button 
                      type="button"
                      id="studio-spline-load-btn" 
                      class="bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-black px-3 py-2 min-h-[44px] rounded-xl transition-all active:scale-95 shadow-sm shrink-0"
                    >
                      Load
                    </button>
                    ${studioActiveSplineUrl ? `
                      <button
                        type="button"
                        id="studio-spline-clear-btn"
                        class="bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs font-black px-3 py-2 min-h-[44px] rounded-xl transition-all active:scale-95 shrink-0"
                      >
                        Clear
                      </button>
                    ` : ''}
                  </div>
                  <p id="studio-spline-url-input-msg" class="text-[10px] font-bold text-error"></p>
                </div>
              </details>

            </div>

            <!-- Right Column: Reward Settings & Publishing (7 cols) -->
            <div class="lg:col-span-7 bg-surface-container/90 rounded-3xl p-5 border-2 border-surface-container-highest shadow-xs flex flex-col gap-4">
              
              <!-- Item Details Header -->
              <div class="flex items-center justify-between border-b border-surface-container-highest pb-2.5">
                <span class="font-headline text-xs font-black uppercase tracking-wider text-inverse-surface flex items-center gap-1.5">
                  ${renderIcon('settings', { className: 'text-sm text-cyan-500' })}
                  <span>Reward Settings</span>
                </span>
                <span class="text-xs font-black text-amber-400 flex items-center gap-1">
                  <span>🪙</span>
                  <span id="studio-item-price-label">${escapeHtml(studioItemPrice)} ${COINS}</span>
                </span>
              </div>

              <!-- Name & Item Style in 2 Columns -->
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label for="studio-item-name" class="text-[10px] font-black uppercase text-on-surface-variant block mb-1">Item Name</label>
                  <input 
                    id="studio-item-name" 
                    type="text" 
                    maxlength="60"
                    value="${escapeHtml(studioItemName)}"
                    class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-2.5 text-xs font-bold text-inverse-surface focus:border-cyan-400" 
                  />
                </div>

                <div>
                  <span class="text-[10px] font-black uppercase text-on-surface-variant block mb-1">${studioActiveCategory === 'pet' ? 'Pet Style' : 'Item Style'}</span>
                  ${studioActiveCategory === 'weapon' ? `
                    <select id="studio-weapon-archetype" aria-label="Weapon style" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-2.5 text-xs font-bold text-inverse-surface focus:border-cyan-400">
                      <option value="laser_sword" ${studioItemArchetype === 'laser_sword' ? 'selected' : ''}>⚡ Star-Plasma Saber (Energy Blade)</option>
                      <option value="blaster" ${studioItemArchetype === 'blaster' ? 'selected' : ''}>🔫 Turbo Hydro Blaster (Plaque Dissolver)</option>
                      <option value="hammer" ${studioItemArchetype === 'hammer' ? 'selected' : ''}>🔨 Meteor Shockwave Hammer (Smasher)</option>
                      <option value="shield_blaster" ${studioItemArchetype === 'shield_blaster' ? 'selected' : ''}>🛡️ Aegis Spark Cannon (Counter-Beam)</option>
                    </select>
                  ` : studioActiveCategory === 'gear' ? `
                    <select id="studio-gear-archetype" aria-label="Item style" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-2.5 text-xs font-bold text-inverse-surface focus:border-cyan-400">
                      ${studioSelectedSocket === 'head' ? `
                        <option value="visor" ${studioItemArchetype === 'visor' ? 'selected' : ''}>Cyber HUD Visor (Glow Bar)</option>
                        <option value="crown" ${studioItemArchetype === 'crown' ? 'selected' : ''}>Golden Horn Crown (Spikes)</option>
                        <option value="cowl" ${studioItemArchetype === 'cowl' ? 'selected' : ''}>Hero Cowl (Aerodynamic Mask)</option>
                        <option value="goggles" ${studioItemArchetype === 'goggles' ? 'selected' : ''}>Sky-Captain Goggles (Brass Lenses)</option>
                        <option value="tiara" ${studioItemArchetype === 'tiara' ? 'selected' : ''}>Phoenix Fire Tiara (Solar Crest)</option>
                      ` : studioSelectedSocket === 'back' ? `
                        <option value="wings" ${studioItemArchetype === 'wings' ? 'selected' : ''}>Meteor Glider Wings (Thrusters)</option>
                        <option value="jetpack" ${studioItemArchetype === 'jetpack' ? 'selected' : ''}>Twin Turbo Jetpack (Exhaust Flares)</option>
                        <option value="cape" ${studioItemArchetype === 'cape' ? 'selected' : ''}>Fluttering Hero Cape (Spring Cloth)</option>
                        <option value="cloak" ${studioItemArchetype === 'cloak' ? 'selected' : ''}>Moonlight Star Cloak (Silky Cloth)</option>
                      ` : studioSelectedSocket === 'chest' ? `
                        <option value="collar" ${studioItemArchetype === 'collar' ? 'selected' : ''}>Titan Spiked Collar (Studded Band)</option>
                        <option value="crest_plate" ${studioItemArchetype === 'crest_plate' ? 'selected' : ''}>Golden Crest Plate (Hero Star)</option>
                        <option value="harness" ${studioItemArchetype === 'harness' ? 'selected' : ''}>Power Gem Harness (Prism Core)</option>
                      ` : `
                        <option value="speed_boots" ${studioItemArchetype === 'speed_boots' ? 'selected' : ''}>Neon Speed Boots (Winglet Tabs)</option>
                        <option value="starlight_bands" ${studioItemArchetype === 'starlight_bands' ? 'selected' : ''}>Starlight Ankle Bands (Glow Rings)</option>
                        <option value="lava_greaves" ${studioItemArchetype === 'lava_greaves' ? 'selected' : ''}>Lava Stomp Greaves (Molten Cracks)</option>
                      `}
                    </select>
                  ` : studioActiveCategory === 'furniture' ? `
                    <select id="studio-furniture-type-select" aria-label="Furniture Type" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-2.5 text-xs font-bold text-inverse-surface focus:border-cyan-400">
                      <option value="bed" ${studioFurnitureType === 'bed' ? 'selected' : ''}>🛏️ Hero Sleeping Bed</option>
                      <option value="desk" ${studioFurnitureType === 'desk' ? 'selected' : ''}>💻 Mission Study Desk</option>
                      <option value="petLounge" ${studioFurnitureType === 'petLounge' ? 'selected' : ''}>🛋️ Pet Lounge / Beanbag</option>
                      <option value="decor" ${studioFurnitureType === 'decor' ? 'selected' : ''}>🏆 Floor Decor / Trophy Stand</option>
                      <option value="rug" ${studioFurnitureType === 'rug' ? 'selected' : ''}>🌈 Room Adventure Rug</option>
                    </select>
                  ` : studioActiveCategory === 'toy' ? `
                    <select id="studio-toy-type-select" aria-label="Toy Type" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-2.5 text-xs font-bold text-inverse-surface focus:border-cyan-400">
                      <option value="trampoline" ${studioToyType === 'trampoline' ? 'selected' : ''}>🎪 Anti-Gravity Trampoline</option>
                      <option value="ball" ${studioToyType === 'ball' ? 'selected' : ''}>🚀 Turbo Ball Launcher</option>
                      <option value="laser" ${studioToyType === 'laser' ? 'selected' : ''}>✨ Starlight Laser Pointer</option>
                      <option value="puzzle" ${studioToyType === 'puzzle' ? 'selected' : ''}>🧩 Treat Puzzle Box</option>
                    </select>
                  ` : studioActiveCategory === 'food' ? `
                    <select id="studio-food-theme-select" aria-label="Food Theme" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-2.5 text-xs font-bold text-inverse-surface focus:border-cyan-400">
                      <option value="orchard" ${studioFoodTheme === 'orchard' ? 'selected' : ''}>🍎 Orchard Harvest</option>
                      <option value="cosmic" ${studioFoodTheme === 'cosmic' ? 'selected' : ''}>🍓 Cosmic Stardust Berries</option>
                      <option value="jungle" ${studioFoodTheme === 'jungle' ? 'selected' : ''}>🍯 Jungle Honeycomb Feast</option>
                      <option value="ocean" ${studioFoodTheme === 'ocean' ? 'selected' : ''}>🌊 Tidepool Kelp Crunch</option>
                    </select>
                  ` : studioActiveCategory === 'pet' ? `
                    <select id="studio-pet-archetype-select" aria-label="Pet style" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-2.5 text-xs font-bold text-inverse-surface focus:border-cyan-400">
                      ${STUDIO_PET_THEMES.map(t => `<option value="${t.archetype}" ${studioPetArchetype === t.archetype ? 'selected' : ''}>${t.label}</option>`).join('')}
                    </select>
                  ` : studioActiveCategory === 'world_stash' ? `
                    <div class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-2.5 text-xs font-bold text-on-surface-variant">
                      Set the stash type in the island panel below.
                    </div>
                  ` : `
                    <select id="studio-boss-domain-select" aria-label="Boss Habit Domain" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-2.5 text-xs font-bold text-inverse-surface focus:border-cyan-400">
                      <option value="dental" ${studioBossDomain === 'dental' ? 'selected' : ''}>🪥 Dental & Tooth Brushing</option>
                      <option value="bedtime" ${studioBossDomain === 'bedtime' ? 'selected' : ''}>🌙 Sleep & Bedtime Routine</option>
                      <option value="screens" ${studioBossDomain === 'screens' ? 'selected' : ''}>📱 Screen Time Management</option>
                      <option value="nutrition" ${studioBossDomain === 'nutrition' ? 'selected' : ''}>🥦 Healthy Eating & Veggies</option>
                    </select>
                  `}
                </div>
              </div>

              <!-- Price & Aura in 2 Columns -->
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-surface-container-high/60 p-3 rounded-2xl border border-surface-container-highest">
                <div>
                  <div class="flex items-center justify-between mb-1">
                    <label for="studio-gear-price" class="text-[10px] font-black uppercase text-on-surface-variant">Price in ${COINS}</label>
                    <span class="text-xs font-black text-amber-400">🪙 ${escapeHtml(studioItemPrice)}</span>
                  </div>
                  <input 
                    id="studio-gear-price" 
                    type="range" 
                    min="25" 
                    max="500" 
                    step="25" 
                    value="${escapeHtml(studioItemPrice)}"
                    class="w-full accent-amber-400" 
                  />
                </div>

                <div>
                  <label for="studio-item-aura" class="text-[10px] font-black uppercase text-on-surface-variant block mb-1">Visual Aura</label>
                  <select id="studio-item-aura" class="w-full bg-surface-container border border-surface-container-highest rounded-xl p-2 text-xs font-bold text-inverse-surface focus:border-cyan-400">
                    <option value="none" ${studioItemAura === 'none' ? 'selected' : ''}>None (Metallic)</option>
                    <option value="electric" ${studioItemAura === 'electric' ? 'selected' : ''}>⚡ Electric Spark (Cyan)</option>
                    <option value="fire" ${studioItemAura === 'fire' ? 'selected' : ''}>🔥 Blazing Fire (Orange)</option>
                    <option value="stardust" ${studioItemAura === 'stardust' ? 'selected' : ''}>✨ Stardust Sparkles (Gold)</option>
                    <option value="cosmic" ${studioItemAura === 'cosmic' ? 'selected' : ''}>🌟 Cosmic Aurora (Cyan)</option>
                    <option value="wind" ${studioItemAura === 'wind' ? 'selected' : ''}>🌬️ Wind Swirl (Teal)</option>
                  </select>
                </div>
              </div>

              <!-- Gameplay Buffs / Stat Multipliers Card -->
              ${(studioActiveCategory === 'gear' || studioActiveCategory === 'weapon') ? `
                <div class="p-3.5 bg-surface-container-high/60 rounded-2xl border border-surface-container-highest flex flex-col gap-2.5">
                  <div class="flex items-center justify-between">
                    <span class="text-xs font-headline font-black text-cyan-400 uppercase tracking-wider flex items-center gap-1">
                      ${renderIcon('trending_up', { className: 'text-sm' })}
                      <span>${studioActiveCategory === 'weapon' ? 'Battle Attack Power' : 'Gameplay Stat Buff'}</span>
                    </span>
                    <span id="studio-stat-badge" class="px-2 py-0.5 rounded-full text-xs font-black bg-cyan-400/20 text-cyan-300 border border-cyan-400/40">
                      +${escapeHtml(studioStatPercent)}% ${formatStatBonusName(studioStatType)}
                    </span>
                  </div>

                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <select id="studio-gear-stat-type" aria-label="Gameplay Stat Buff Type" class="w-full bg-surface-container border border-surface-container-highest rounded-xl p-2 text-xs font-bold text-inverse-surface focus:border-cyan-400">
                        <option value="damage_boost" ${studioStatType === 'damage_boost' ? 'selected' : ''}>⚔️ +Boss Battle Damage</option>
                        ${studioActiveCategory === 'gear' ? `
                          <option value="coin_boost" ${studioStatType === 'coin_boost' ? 'selected' : ''}>🪙 +${HABIT_COINS}</option>
                          <option value="xp_boost" ${studioStatType === 'xp_boost' ? 'selected' : ''}>✨ +Adventure XP</option>
                          <option value="speed_boost" ${studioStatType === 'speed_boost' ? 'selected' : ''}>⚡ +Hero Speed</option>
                          <option value="defense_boost" ${studioStatType === 'defense_boost' ? 'selected' : ''}>🛡️ +Defense Vitality</option>
                        ` : ''}
                      </select>
                    </div>

                    <div>
                      <div class="flex items-center justify-between mb-0.5">
                        <label for="studio-gear-stat-percent" class="text-[10px] font-black uppercase text-on-surface-variant">Bonus Power</label>
                        <span id="studio-stat-percent-label" class="text-xs font-black text-cyan-400">+${escapeHtml(studioStatPercent)}%</span>
                      </div>
                      <input 
                        id="studio-gear-stat-percent" 
                        type="range" 
                        min="10" 
                        max="50" 
                        step="5" 
                        value="${escapeHtml(studioStatPercent)}"
                        class="w-full accent-cyan-400" 
                      />
                    </div>
                  </div>
                </div>
              ` : studioActiveCategory === 'furniture' ? `
                <div class="p-3.5 bg-surface-container-high/60 rounded-2xl border border-surface-container-highest flex flex-col gap-2">
                  <div class="flex items-center justify-between">
                    <label for="studio-furniture-comfort-slider" class="text-xs font-headline font-black text-cyan-400 uppercase tracking-wider">HQ Comfort Level</label>
                    <span id="studio-comfort-badge" class="px-2 py-0.5 rounded-full text-xs font-black bg-cyan-400/20 text-cyan-300 border border-cyan-400/40">
                      +${escapeHtml(studioFurnitureComfort)} Comfort XP
                    </span>
                  </div>
                  <div class="flex items-center gap-3">
                    <input 
                      id="studio-furniture-comfort-slider" 
                      type="range" 
                      min="10" 
                      max="50" 
                      step="5" 
                      value="${escapeHtml(studioFurnitureComfort)}"
                      class="flex-1 accent-cyan-400" 
                    />
                    <span id="studio-comfort-val" class="text-xs font-black text-cyan-400 w-24 text-right">+${escapeHtml(studioFurnitureComfort)} Comfort</span>
                  </div>
                </div>
              ` : studioActiveCategory === 'toy' ? `
                <div class="p-3.5 bg-surface-container-high/60 rounded-2xl border border-surface-container-highest flex flex-col gap-2">
                  <div class="flex items-center justify-between">
                    <label for="studio-toy-amount-slider" class="text-xs font-headline font-black text-cyan-400 uppercase tracking-wider">Play Session Refill</label>
                    <span id="studio-toy-badge" class="px-2 py-0.5 rounded-full text-xs font-black bg-cyan-400/20 text-cyan-300 border border-cyan-400/40">
                      +${escapeHtml(studioToyAmount)} ${escapeHtml(String(studioToyStat).toUpperCase())}
                    </span>
                  </div>
                  <div class="flex items-center gap-3">
                    <input
                      id="studio-toy-amount-slider"
                      type="range"
                      min="10"
                      max="50"
                      step="5"
                      value="${escapeHtml(studioToyAmount)}"
                      class="flex-1 accent-cyan-400"
                    />
                    <span id="studio-toy-amount-val" class="text-xs font-black text-cyan-400 w-24 text-right">+${escapeHtml(studioToyAmount)} Pts</span>
                  </div>
                </div>
              ` : studioActiveCategory === 'food' ? `
                <div class="p-3.5 bg-surface-container-high/60 rounded-2xl border border-surface-container-highest flex flex-col gap-2.5">
                  <div class="flex items-center justify-between">
                    <span class="text-xs font-headline font-black text-cyan-400 uppercase tracking-wider">Treat Nutrition & Servings</span>
                    <span id="studio-food-badge" class="px-2 py-0.5 rounded-full text-xs font-black bg-emerald-400/20 text-emerald-300 border border-emerald-400/40">
                      🍗${escapeHtml(studioFoodHungerFill)} ⚡${escapeHtml(studioFoodEnergyFill)} 💖${escapeHtml(studioFoodJoyBoost)}
                    </span>
                  </div>

                  <div class="grid grid-cols-3 gap-2">
                    <div>
                      <label for="studio-food-hunger-slider" class="text-[9px] font-black uppercase text-on-surface-variant block">Hunger</label>
                      <input id="studio-food-hunger-slider" type="range" min="10" max="60" step="5" value="${escapeHtml(studioFoodHungerFill)}" class="w-full accent-cyan-400 mt-1" />
                    </div>
                    <div>
                      <label for="studio-food-energy-slider" class="text-[9px] font-black uppercase text-on-surface-variant block">Energy</label>
                      <input id="studio-food-energy-slider" type="range" min="0" max="50" step="5" value="${escapeHtml(studioFoodEnergyFill)}" class="w-full accent-cyan-400 mt-1" />
                    </div>
                    <div>
                      <label for="studio-food-joy-slider" class="text-[9px] font-black uppercase text-on-surface-variant block">Joy</label>
                      <input id="studio-food-joy-slider" type="range" min="0" max="50" step="5" value="${escapeHtml(studioFoodJoyBoost)}" class="w-full accent-cyan-400 mt-1" />
                    </div>
                  </div>

                  <div class="flex items-center justify-between pt-1 border-t border-surface-container-highest">
                    <label for="studio-food-quantity-slider" class="text-[10px] font-black uppercase text-on-surface-variant">Servings per Purchase:</label>
                    <div class="flex items-center gap-2">
                      <input id="studio-food-quantity-slider" type="range" min="1" max="10" step="1" value="${escapeHtml(studioFoodQuantity)}" class="w-28 accent-cyan-400" />
                      <span id="studio-food-quantity-val" class="text-xs font-black text-cyan-400">${escapeHtml(studioFoodQuantity)}x</span>
                    </div>
                  </div>
                </div>
              ` : studioActiveCategory === 'world_stash' ? `
                <div class="p-3.5 bg-surface-container-high/60 rounded-2xl border border-surface-container-highest flex flex-col gap-2.5">
                  <div class="flex items-center justify-between">
                    <span class="text-xs font-headline font-black text-cyan-400 uppercase tracking-wider">3D Island Configuration</span>
                    <span class="px-2 py-0.5 rounded-full text-xs font-black bg-emerald-400/20 text-emerald-300 border border-emerald-400/40">
                      ${studioWorldStashMode === 'landmark' ? '3D Landmark' : 'Mystery Stash'}
                    </span>
                  </div>

                  ${renderToggleGroup({
                    ariaLabel: '3D island configuration mode',
                    className: 'grid grid-cols-2 gap-2 bg-[#09141e] p-1 rounded-xl border border-surface-container-highest',
                    items: [
                      {
                        pressed: studioWorldStashMode === 'landmark',
                        className: `studio-world-mode-btn py-1.5 px-3 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 transition-all cursor-pointer ${studioWorldStashMode === 'landmark' ? 'bg-primary-container text-surface-container-lowest shadow-sm' : 'text-slate-400 hover:text-white'}`,
                        dataAttrs: { 'data-mode': 'landmark' },
                        content: '<span aria-hidden="true">🏰</span><span>3D Landmark</span>'
                      },
                      {
                        pressed: studioWorldStashMode === 'mystery_stash',
                        className: `studio-world-mode-btn py-1.5 px-3 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 transition-all cursor-pointer ${studioWorldStashMode === 'mystery_stash' ? 'bg-[#f39c12] text-surface-container-lowest shadow-sm' : 'text-slate-400 hover:text-white'}`,
                        dataAttrs: { 'data-mode': 'mystery_stash' },
                        content: '<span aria-hidden="true">📦</span><span>Streak Crate</span>'
                      }
                    ]
                  })}

                  ${studioWorldStashMode === 'landmark' ? `
                    ${renderToggleGroup({
                      ariaLabel: 'Landmark style',
                      className: 'grid grid-cols-4 gap-1.5 mt-1',
                      items: LANDMARK_ARCHETYPES.map((arch) => ({
                        pressed: studioLandmarkArchetype === arch.type,
                        className: `studio-landmark-arch-btn p-1.5 rounded-xl border flex flex-col items-center gap-0.5 text-[10px] font-black transition-all cursor-pointer ${studioLandmarkArchetype === arch.type ? 'bg-primary-container/20 border-primary-container text-white' : 'bg-surface-container border-surface-container-highest text-slate-400 hover:text-white'}`,
                        dataAttrs: { 'data-arch': arch.type },
                        content: `<span aria-hidden="true">${arch.emoji}</span><span class="truncate w-full text-center">${escapeHtml(arch.name.split(' ')[0])}</span>`
                      }))
                    })}
                    <select id="studio-landmark-preset-select" aria-label="Landmark Island Placement" class="w-full bg-surface-container border border-surface-container-highest rounded-xl p-2 text-xs font-bold text-inverse-surface mt-1 focus:border-cyan-400">
                      ${BIOME_PLACEMENT_PRESETS.map(preset => `
                        <option value="${preset.id}" ${studioLandmarkPreset === preset.id ? 'selected' : ''}>
                          ${preset.name} (${preset.biomeId.replace('_', ' ')})
                        </option>
                      `).join('')}
                    </select>
                    <div class="grid grid-cols-2 gap-2 mt-1">
                      <div>
                        <div class="flex items-center justify-between text-[10px] font-black uppercase text-on-surface-variant">
                          <label for="studio-landmark-coins-slider">${COINS}</label>
                          <span id="studio-landmark-coins-val" class="text-cyan-400">🪙 ${escapeHtml(studioLandmarkCoins)}</span>
                        </div>
                        <input id="studio-landmark-coins-slider" type="range" min="15" max="100" step="5" value="${escapeHtml(studioLandmarkCoins)}" class="w-full accent-cyan-400 mt-1" />
                      </div>
                      <div>
                        <div class="flex items-center justify-between text-[10px] font-black uppercase text-on-surface-variant">
                          <label for="studio-landmark-sparks-slider">Sparks</label>
                          <span id="studio-landmark-sparks-val" class="text-cyan-400">⚡ ${escapeHtml(studioLandmarkSparks)}</span>
                        </div>
                        <input id="studio-landmark-sparks-slider" type="range" min="5" max="50" step="5" value="${escapeHtml(studioLandmarkSparks)}" class="w-full accent-cyan-400 mt-1" />
                      </div>
                    </div>
                  ` : `
                    <div class="flex items-center justify-between text-xs font-bold text-amber-400">
                      <label for="studio-stash-streak-slider">Habit Streak Required:</label>
                      <span id="studio-stash-streak-val">🔥 ${escapeHtml(studioBountyStreakDays)}-Day Streak</span>
                    </div>
                    <input id="studio-stash-streak-slider" type="range" min="1" max="14" step="1" value="${escapeHtml(studioBountyStreakDays)}" class="w-full accent-amber-400" />
                    <select id="studio-stash-biome-select" aria-label="Stash Island Biome" class="w-full bg-surface-container border border-surface-container-highest rounded-xl p-2 text-xs font-bold text-inverse-surface focus:border-cyan-400">
                      <option value="whispering_meadows">Whispering Meadows (Morning)</option>
                      <option value="sunken_lagoon">Sunken Lagoon (Afternoon)</option>
                      <option value="molten_volcano">Molten Volcano (Evening)</option>
                      <option value="crystal_summit">Crystal Summit (Bedtime)</option>
                    </select>
                    <input id="studio-stash-coins-slider" aria-label="Stash Bonus ${COINS}" type="range" min="50" max="300" step="25" value="${escapeHtml(studioItemPrice || 100)}" class="w-full accent-cyan-400" />
                  `}
                </div>
              ` : studioActiveCategory === 'pet' ? `
                <div class="p-3.5 bg-surface-container-high/60 rounded-2xl border border-surface-container-highest flex flex-col gap-2">
                  <div class="flex items-center justify-between">
                    <span class="text-xs font-headline font-black text-cyan-400 uppercase tracking-wider">Magic Egg Companion</span>
                    <span class="px-2 py-0.5 rounded-full text-xs font-black bg-cyan-400/20 text-cyan-300 border border-cyan-400/40">🥚 3 taps to hatch</span>
                  </div>
                  <p class="text-[11px] text-on-surface-variant">The companion arrives as a Magic Egg in the Pet Sanctuary. It bonds with the chosen habit.</p>
                  <label for="studio-pet-sleep-input" class="text-[10px] font-black uppercase text-on-surface-variant block">Sleepy voice line</label>
                  <input id="studio-pet-sleep-input" type="text" maxlength="160" value="${escapeHtml(studioPetSleep)}" class="w-full bg-surface-container border border-surface-container-highest rounded-xl p-2 text-xs font-bold text-inverse-surface focus:border-cyan-400" />
                </div>
              ` : `
                <div class="p-3.5 bg-surface-container-high/60 rounded-2xl border border-surface-container-highest flex flex-col gap-2">
                  <div class="flex items-center justify-between">
                    <span class="text-xs font-headline font-black text-cyan-400 uppercase tracking-wider">Quest Battle Boss</span>
                    <span id="studio-boss-badge" class="px-2 py-0.5 rounded-full text-xs font-black bg-cyan-400/20 text-cyan-300 border border-cyan-400/40">
                      HP: ${escapeHtml(studioBossHp)} • Reward: ${escapeHtml(studioBossCoins)} 🪙
                    </span>
                  </div>
                  <div class="grid grid-cols-2 gap-3">
                    <div>
                      <label for="studio-boss-hp-slider" class="text-[9px] font-black uppercase text-on-surface-variant block mb-1">Health (HP)</label>
                      <input id="studio-boss-hp-slider" type="range" min="100" max="500" step="25" value="${escapeHtml(studioBossHp)}" class="w-full accent-cyan-400" />
                    </div>
                    <div>
                      <label for="studio-boss-coins-slider" class="text-[9px] font-black uppercase text-on-surface-variant block mb-1">Coin Bounty</label>
                      <input id="studio-boss-coins-slider" type="range" min="20" max="120" step="10" value="${escapeHtml(studioBossCoins)}" class="w-full accent-cyan-400" />
                    </div>
                  </div>
                </div>
              `}

              <!-- Lore & Voice Line -->
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label for="studio-item-desc" class="text-[10px] font-black uppercase text-on-surface-variant block mb-1">Lore / Description</label>
                  <input 
                    id="studio-item-desc" 
                    type="text" 
                    maxlength="160"
                    value="${escapeHtml(studioItemDesc)}"
                    placeholder="e.g. Forged from starlight for extra courage!"
                    class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-2.5 text-xs font-bold text-inverse-surface focus:border-cyan-400" 
                  />
                </div>

                <div>
                  <label for="studio-item-voiceline" class="text-[10px] font-black uppercase text-on-surface-variant block mb-1 flex items-center gap-1">
                    ${renderIcon('record_voice_over', { className: 'text-xs text-cyan-400' })}
                    <span>${studioActiveCategory === 'boss' ? 'Boss Taunt Rally' : 'Rex Voice Line'}</span>
                  </label>
                  <input 
                    id="studio-item-voiceline" 
                    type="text" 
                    maxlength="160"
                    value="${escapeHtml(studioActiveCategory === 'boss' ? studioBossTaunt : studioPetVoiceLine)}"
                    placeholder="e.g. Woohoo! Super hero power!"
                    class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-2.5 text-xs font-bold text-cyan-300 focus:border-cyan-400" 
                  />
                </div>

                <div>
                  <label for="studio-crafted-by-input" class="text-[10px] font-black uppercase text-on-surface-variant block mb-1 flex items-center gap-1">
                    ${renderIcon('palette', { className: 'text-xs text-amber-400' })}
                    <span>Crafted By (Author Signature Badge)</span>
                  </label>
                  <input 
                    id="studio-crafted-by-input" 
                    type="text" 
                    value="${escapeHtml(studioCraftedBy)}"
                    placeholder="e.g. Mom, Dad, Grandma, Coach..."
                    class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-2.5 text-xs font-bold text-amber-300 focus:border-amber-400" 
                  />
                </div>
              </div>

              <!-- Delivery Channel & Child Target (Clean Card) -->
              ${(() => {
                const supportsDeliveryChannels = studioActiveCategory !== 'boss' && studioActiveCategory !== 'world_stash';
                const targetHeroName = studioTargetChildProfile === 'all'
                  ? 'all kids'
                  : ((heroes.find(h => String(h.id) === String(studioTargetChildProfile)) || {}).name || 'one kid');
                const deliverySummaryText = studioActiveCategory === 'boss'
                  ? `Appears in Battle Arena for ${targetHeroName}.`
                  : studioActiveCategory === 'world_stash'
                    ? (studioWorldStashMode === 'landmark'
                      ? `Placed on the World Map for ${targetHeroName}.`
                      : `Hidden as a World Map stash for ${targetHeroName}.`)
                    : `${studioDeliveryMethod === 'hero_shop' ? 'Goes to the Shop for ' : studioDeliveryMethod === 'habit_bounty' ? `Unlocks after ${daysInRow(goalDays())} for ` : 'Arrives as a gift crate for '}${targetHeroName}.`;
                const childPreviewDeliveryText = studioActiveCategory === 'boss'
                  ? '👾 Appears in Battle Arena'
                  : studioActiveCategory === 'world_stash'
                    ? (studioWorldStashMode === 'landmark'
                      ? '🗺️ Appears on the World Map'
                      : `🗺️ Hidden World Map stash (${Number(studioBountyStreakDays) || 3}-day streak)`)
                    : (studioDeliveryMethod === 'hero_shop'
                      ? `🪙 ${Number(studioItemPrice) || 0} coins`
                      : studioDeliveryMethod === 'habit_bounty'
                        ? `🎯 A goal: ${daysInRow(goalDays())}`
                        : '🎁 A surprise gift crate');
                return `
              <div class="bg-slate-800/80 p-3.5 rounded-2xl border border-cyan-400/30 flex flex-col gap-2.5 text-white">
                ${supportsDeliveryChannels ? renderRadioCardGroup({
                  name: 'studio-delivery-method',
                  legend: 'Delivery Option & Child Profile',
                  legendPrefixHtml: renderIcon('local_shipping', { className: 'text-sm' }),
                  legendClass: 'text-xs font-headline font-black uppercase text-cyan-300 mb-2.5',
                  groupClass: 'grid grid-cols-3 gap-2',
                  selectedValue: studioDeliveryMethod,
                  options: [
                    {
                      value: 'instant_gift',
                      inputClass: 'studio-delivery-radio',
                      labelClass: `flex flex-col items-center gap-0.5 p-2 rounded-xl border cursor-pointer text-center transition-all ${studioDeliveryMethod === 'instant_gift' ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300 font-bold' : 'bg-slate-900/60 border-slate-700 text-slate-400'}`,
                      contentHtml: `<span class="text-lg" aria-hidden="true">🎁</span><span class="text-[10px] font-black">Gift Crate</span>`
                    },
                    {
                      value: 'hero_shop',
                      inputClass: 'studio-delivery-radio',
                      labelClass: `flex flex-col items-center gap-0.5 p-2 rounded-xl border cursor-pointer text-center transition-all ${studioDeliveryMethod === 'hero_shop' ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300 font-bold' : 'bg-slate-900/60 border-slate-700 text-slate-400'}`,
                      contentHtml: `<span class="text-lg" aria-hidden="true">🪙</span><span class="text-[10px] font-black">Hero Shop</span>`
                    },
                    {
                      value: 'habit_bounty',
                      inputClass: 'studio-delivery-radio',
                      labelClass: `flex flex-col items-center gap-0.5 p-2 rounded-xl border cursor-pointer text-center transition-all ${studioDeliveryMethod === 'habit_bounty' ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300 font-bold' : 'bg-slate-900/60 border-slate-700 text-slate-400'}`,
                      contentHtml: `<span class="text-lg" aria-hidden="true">🎯</span><span class="text-[10px] font-black">Habit Goal</span>`
                    }
                  ]
                }) : `
                  <div class="flex flex-col gap-1">
                    <div class="text-xs font-headline font-black uppercase text-cyan-300 flex items-center gap-1.5">
                      ${renderIcon(studioActiveCategory === 'boss' ? 'swords' : 'map', { className: 'text-sm' })}
                      <span>Child Profile &amp; ${studioActiveCategory === 'boss' ? 'Battle Arena Placement' : 'World Map Placement'}</span>
                    </div>
                    <p class="text-[11px] text-slate-300">
                      ${studioActiveCategory === 'boss'
                        ? 'Custom bosses appear directly in the Battle Arena for the selected hero.'
                        : 'Custom map stashes and landmarks are placed directly on the 3D World Map for the selected hero.'}
                    </p>
                  </div>
                `}

                <div class="flex items-center gap-2">
                  <label for="studio-target-child-select" class="text-xs text-slate-300 font-bold">Target Hero:</label>
                  <select id="studio-target-child-select" class="flex-1 bg-slate-900 border border-slate-700 rounded-xl p-1.5 text-xs font-bold text-cyan-300">
                    <option value="all">🌟 All Children in Household</option>
                    ${(store.getState().heroes || []).map(h => `
                      <option value="${escapeHtml(h.id)}" ${studioTargetChildProfile === h.id ? 'selected' : ''}>🦸 ${escapeHtml(h.name)}</option>
                    `).join('')}
                  </select>
                </div>

                ${supportsDeliveryChannels && studioDeliveryMethod === 'habit_bounty' ? `
                  <div class="flex flex-col gap-2 pt-2 border-t border-slate-700">
                    <div class="flex items-center justify-between text-xs text-slate-300 font-bold">
                      <label for="studio-bounty-habit-select">Habit:</label>
                      <select id="studio-bounty-habit-select" class="bg-slate-900 border border-slate-700 rounded-xl p-1.5 text-xs text-cyan-300 font-bold">
                        ${pickableGoalHabits(store.getState()).map(({ id, icon, title }) => `<option value="${id}" ${goalHabit() === id ? 'selected' : ''}>${icon} ${title}</option>`).join('')}
                      </select>
                    </div>
                    <div class="flex items-center justify-between text-xs text-slate-300 font-bold">
                      <label for="studio-bounty-streak-slider">Days in a row:</label>
                      <span id="studio-bounty-streak-val" class="text-cyan-300 font-black">${daysInRow(goalDays())}</span>
                    </div>
                    <input type="range" id="studio-bounty-streak-slider" min="1" max="${MAX_GOAL_DAYS}" value="${goalDays()}" class="w-full accent-cyan-400" />
                    <p class="text-[11px] text-slate-300">After a missed day the count starts again. Your kid sees the days on the Quests page.</p>
                  </div>
                ` : ''}
              </div>

              ${studioArtworkSaveFailed && studioGeneratedImage && studioActiveCategory !== 'world_stash' ? `
                <!-- Inline Artwork Save Recovery Bar -->
                <div id="studio-artwork-recovery-bar" role="alert" class="rounded-2xl border border-error bg-error-container/25 p-4 flex flex-col gap-3">
                  <div class="flex items-start gap-3">
                    ${renderIcon('error', { className: 'text-error text-xl shrink-0 mt-0.5' })}
                    <div class="flex flex-col gap-0.5 min-w-0">
                      <h4 class="font-headline text-sm font-black text-error">We couldn't save your custom artwork</h4>
                      <p class="text-xs text-on-error-container">Your picture is still here. Retry saving it, or publish with the default icon instead.</p>
                    </div>
                  </div>
                  <div class="flex flex-wrap items-center gap-2 sm:pl-8">
                    <button
                      type="button"
                      id="studio-art-recovery-retry-btn"
                      class="px-4 py-2 min-h-[44px] rounded-xl bg-linear-to-r from-cyan-500 to-emerald-500 text-slate-950 font-headline text-xs font-black shadow-sm hover:brightness-110 active:scale-95 transition-all cursor-pointer"
                    >
                      Retry Save &amp; Publish
                    </button>
                    <button
                      type="button"
                      id="studio-art-recovery-without-art-btn"
                      class="px-4 py-2 min-h-[44px] rounded-xl bg-surface-container-low border border-surface-container-highest text-inverse-surface font-headline text-xs font-black hover:bg-surface-container-high active:scale-95 transition-all cursor-pointer"
                    >
                      Publish Without Artwork
                    </button>
                    <button
                      type="button"
                      id="studio-art-recovery-keep-editing-btn"
                      class="px-3 py-2 min-h-[44px] rounded-xl text-on-surface-variant font-headline text-xs font-black hover:text-inverse-surface hover:bg-surface-container-high/50 active:scale-95 transition-all cursor-pointer"
                    >
                      Keep Editing
                    </button>
                  </div>
                </div>
              ` : ''}

              <!-- Publish Action Bar -->
              <div class="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-surface-container-highest">
                <button 
                  type="button" 
                  id="studio-test-as-child-btn"
                  class="w-full sm:w-auto py-2.5 px-4 min-h-[44px] rounded-2xl bg-surface-container-high border border-surface-container-highest text-inverse-surface font-headline text-xs font-black shadow-sm flex items-center justify-center gap-1.5 active:scale-95"
                  title="See it the way your child will"
                >
                  <span>👀</span>
                  <span>Test as Child</span>
                </button>

                <button 
                  type="button" 
                  id="studio-gear-publish-btn" 
                  data-studio-publish="true"
                  ${studioIsPublishing || studioArtworkSaveFailed ? 'disabled' : ''}
                  class="w-full sm:w-auto ${studioIsPublishing || studioArtworkSaveFailed ? 'bg-surface-container-highest text-on-surface-variant/60 border border-surface-container-highest cursor-not-allowed' : 'bg-linear-to-r from-cyan-500 via-blue-600 to-emerald-500 text-slate-950 shadow-xl hover:brightness-110 active:scale-95 border-2 border-white/30 cursor-pointer'} font-headline text-xs sm:text-sm font-black py-3 px-6 min-h-[44px] rounded-2xl transition-all flex items-center justify-center gap-2"
                >
                  <span class="text-base">🚀</span>
                  <span>${studioIsPublishing ? 'Saving…' : 'Publish Reward Live'}</span>
                </button>
              </div>
              <p class="text-[11px] font-bold text-on-surface-variant text-center sm:text-right">
                ${escapeHtml(deliverySummaryText)}
              </p>
              <div id="studio-publish-feedback" role="status" aria-live="polite" class="text-xs font-black text-emerald-500 text-center sm:text-right ${studioPublishFeedback ? '' : 'hidden'}">${escapeHtml(studioPublishFeedback)}</div>
              ${isChildEyePreviewOpen ? `
                <div id="studio-child-preview-backdrop" data-modal-backdrop class="fixed inset-0 z-[200] bg-black/60 flex items-center justify-center p-4">
                  <div ${modalDialogAttrs('studio-child-preview', 'studio-child-preview-title')} class="w-full max-w-xs rounded-3xl bg-surface p-4 shadow-2xl flex flex-col items-center gap-2 text-center">
                    <p class="text-[10px] font-black uppercase tracking-wider text-on-surface-variant">What your child will see</p>
                    <div class="w-32 h-32 rounded-2xl bg-slate-100 flex items-center justify-center overflow-hidden">
                      ${studioGeneratedImage ? `<img src="${escapeHtml(safeImageUrl(studioGeneratedImage))}" alt="" class="w-full h-full object-contain" />` : '<span class="text-5xl">🎁</span>'}
                    </div>
                    <h4 id="studio-child-preview-title" class="font-headline text-base font-black text-inverse-surface">${escapeHtml(studioItemName || 'New reward')}</h4>
                    <p class="text-xs text-on-surface-variant">${escapeHtml(studioItemDesc || '')}</p>
                    <p class="text-xs font-black text-amber-600">${escapeHtml(childPreviewDeliveryText)}</p>
                    ${studioCraftedBy.trim() ? `<p class="text-[10px] text-on-surface-variant">Made by ${escapeHtml(studioCraftedBy.trim())}</p>` : ''}
                    <button type="button" id="studio-child-preview-close" class="mt-1 w-full py-2 rounded-2xl bg-secondary text-on-secondary text-xs font-black active:scale-95">Close</button>
                  </div>
                </div>
              ` : ''}
                `;
              })()}

            </div>

          </div>


          <!-- Published Custom Creations Galleries -->
          <div class="bg-surface-container rounded-3xl p-6 border border-surface-container-highest shadow-xs flex flex-col gap-6">
            <div class="flex items-center justify-between border-b border-surface-container-highest pb-3">
              <div>
                <h3 class="font-headline text-base sm:text-lg font-black text-inverse-surface flex items-center gap-2">
                  ${renderIcon('verified', { className: 'text-amber-500' })}
                  <span>Published Parent Creations Collection</span>
                </h3>
                <p class="text-xs text-on-surface-variant">All custom gear, furniture, toys and bosses crafted in the studio.</p>
              </div>
            </div>

            <!-- 0. Custom Battle Weapons Section -->
            <div class="flex flex-col gap-3">
              <h4 class="text-xs font-black text-secondary uppercase tracking-wider flex items-center gap-1.5">
                <span>⚔️</span><span>Published Custom Battle Weapons (${publishedCustomWeapons.length})</span>
              </h4>
              ${publishedCustomWeapons.length === 0 ? `
                <p class="text-xs text-on-surface-variant italic">No custom battle weapons published yet.</p>
              ` : `
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  ${publishedCustomWeapons.map(item => `
                    <div class="p-3.5 rounded-2xl bg-surface-container-high border-2 border-cyan-400/40 shadow-md flex flex-col justify-between gap-2.5">
                      <div class="flex items-start gap-3">
                        <div class="w-10 h-10 rounded-xl bg-cyan-950/80 border border-cyan-400/40 flex items-center justify-center text-xl shadow-sm shrink-0">
                          ${item.image ? `<img src="${escapeHtml(safeImageUrl(item.image))}" alt="${escapeHtml(item.name || item.title || 'Custom weapon')}" class="w-8 h-8 object-contain" />` : renderIcon('swords', { className: 'text-cyan-300' })}
                        </div>
                        <div class="min-w-0 flex-1">
                          <div class="flex items-center gap-1.5 flex-wrap">
                            <span class="px-2 py-0.2 rounded-full text-[9px] font-black uppercase bg-cyan-400/20 text-cyan-300 border border-cyan-400/30">⚔️ Weapon</span>
                            <span class="text-[9px] font-black uppercase text-secondary">🪙 ${escapeHtml(item.costCoins)} ${COINS}</span>
                          </div>
                          <h5 class="font-headline text-xs font-black text-inverse-surface truncate mt-0.5">${escapeHtml(item.name || item.title)}</h5>
                          ${item.craftedBy ? `<span class="text-[10px] text-amber-300 font-bold block truncate">⭐ Crafted by ${escapeHtml(item.craftedBy)}</span>` : ''}
                        </div>
                      </div>
                      ${renderNotReceived(item)}
                      <div class="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-surface-container-highest">
                        <span class="text-[10px] font-black text-emerald-400">${escapeHtml(item.statBonusLabel || `+${item.statBonusPercent || 30}% Damage`)}</span>
                        <div class="flex flex-wrap items-center gap-1.5 shrink-0">
                          ${renderIconButton({ icon: 'delete', label: `Delete weapon: ${item.name || item.title || item.id}`, className: 'delete-custom-weapon-btn text-error hover:bg-error/15 p-1 rounded-lg', title: 'Delete Weapon', attrs: { 'data-weapon-id': item.id }, iconClass: 'text-sm' })}
                        </div>
                      </div>
                    </div>
                  `).join('')}
                </div>
              `}
            </div>

            <!-- 1. Custom Gear Section -->
            <div class="flex flex-col gap-3">
              <h4 class="text-xs font-black text-secondary uppercase tracking-wider flex items-center gap-1.5">
                <span>🛡️</span><span>Published Custom Pet Gear (${publishedCustomGear.length})</span>
              </h4>
              ${publishedCustomGear.length === 0 ? `
                <p class="text-xs text-on-surface-variant italic">No custom pet gear published yet.</p>
              ` : `
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  ${publishedCustomGear.map(item => `
                    <div class="p-3.5 rounded-2xl bg-surface-container-high border-2 border-amber-400/30 shadow-md flex flex-col justify-between gap-2.5">
                      <div class="flex items-start gap-3">
                        <div class="w-10 h-10 rounded-xl flex items-center justify-center text-xl shadow-sm shrink-0" style="background-color: ${escapeHtml(safeHexColor(item.primaryColor, '#06b6d4'))};">
                          ${item.image ? `<img src="${escapeHtml(safeImageUrl(item.image))}" alt="${escapeHtml(item.name || 'Custom gear')}" class="w-8 h-8 object-contain" />` : renderIcon(item.icon || 'shield', { className: 'text-white' })}
                        </div>
                        <div class="min-w-0 flex-1">
                          <div class="flex items-center gap-1.5">
                            <span class="px-2 py-0.2 rounded-full text-[9px] font-black uppercase bg-amber-400/20 text-amber-400 border border-amber-400/30">${escapeHtml(item.socket || item.category)}</span>
                            <span class="text-[9px] font-black uppercase text-secondary">🪙 ${escapeHtml(item.costCoins)} ${COINS}</span>
                          </div>
                          <h5 class="font-headline text-xs font-black text-inverse-surface truncate mt-0.5">${escapeHtml(item.name)}</h5>
                        </div>
                      </div>
                      ${renderNotReceived(item)}
                      <div class="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-surface-container-highest">
                        <span class="text-[10px] font-black text-amber-400">${escapeHtml(item.statBonusLabel || `+${item.statBonusPercent}% Boost`)}</span>
                        <div class="flex flex-wrap items-center gap-1.5 shrink-0">
                          ${renderIconButton({ icon: 'delete', label: `Delete gear: ${item.name || item.id}`, className: 'delete-custom-gear-btn text-error hover:bg-error/15 p-1 rounded-lg', title: 'Delete Gear', attrs: { 'data-gear-id': item.id }, iconClass: 'text-sm' })}
                        </div>
                      </div>
                    </div>
                  `).join('')}
                </div>
              `}
            </div>

            <!-- 2. Custom HQ Furniture Section -->
            <div class="flex flex-col gap-3 pt-3 border-t border-surface-container-highest">
              <h4 class="text-xs font-black text-secondary uppercase tracking-wider flex items-center gap-1.5">
                <span>🛋️</span><span>Published HQ Furniture (${publishedCustomFurniture.length})</span>
              </h4>
              ${publishedCustomFurniture.length === 0 ? `
                <p class="text-xs text-on-surface-variant italic">No custom HQ furniture published yet.</p>
              ` : `
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  ${publishedCustomFurniture.map(item => `
                    <div class="p-3.5 rounded-2xl bg-surface-container-high border-2 border-emerald-400/30 shadow-md flex flex-col justify-between gap-2.5">
                      <div class="flex items-start gap-3">
                        <div class="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 flex items-center justify-center text-xl shadow-sm shrink-0">
                          ${escapeHtml(item.icon || '🛋️')}
                        </div>
                        <div class="min-w-0 flex-1">
                          <div class="flex items-center gap-1.5">
                            <span class="px-2 py-0.2 rounded-full text-[9px] font-black uppercase bg-emerald-400/20 text-emerald-300 border border-emerald-400/30">${escapeHtml(item.slot || 'Furniture')}</span>
                            <span class="text-[9px] font-black uppercase text-secondary">🪙 ${escapeHtml(item.costCoins || 100)}</span>
                          </div>
                          <h5 class="font-headline text-xs font-black text-inverse-surface truncate mt-0.5">${escapeHtml(item.name)}</h5>
                        </div>
                      </div>
                      ${renderNotReceived(item)}
                      <div class="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-surface-container-highest">
                        <span class="text-[10px] font-black text-emerald-300">+${escapeHtml(item.comfort || 25)} Comfort XP</span>
                        <div class="flex flex-wrap items-center gap-1.5 shrink-0">
                          ${renderIconButton({ icon: 'delete', label: `Delete furniture: ${item.name || item.id}`, className: 'delete-custom-furniture-btn text-error hover:bg-error/15 p-1 rounded-lg', title: 'Delete Furniture', attrs: { 'data-furniture-id': item.id }, iconClass: 'text-sm' })}
                        </div>
                      </div>
                    </div>
                  `).join('')}
                </div>
              `}
            </div>

            <!-- 3. Custom Pet Pen Toys Section -->
            <div class="flex flex-col gap-3 pt-3 border-t border-surface-container-highest">
              <h4 class="text-xs font-black text-secondary uppercase tracking-wider flex items-center gap-1.5">
                <span>🎾</span><span>Published Pet Pen Toys (${publishedCustomToys.length})</span>
              </h4>
              ${publishedCustomToys.length === 0 ? `
                <p class="text-xs text-on-surface-variant italic">No custom toys published yet.</p>
              ` : `
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  ${publishedCustomToys.map(item => `
                    <div class="p-3.5 rounded-2xl bg-surface-container-high border-2 border-purple-400/30 shadow-md flex flex-col justify-between gap-2.5">
                      <div class="flex items-start gap-3">
                        <div class="w-10 h-10 rounded-xl bg-purple-500/20 text-purple-300 border border-purple-400/40 flex items-center justify-center text-xl shadow-sm shrink-0">
                          ${escapeHtml(item.emoji || '🎪')}
                        </div>
                        <div class="min-w-0 flex-1">
                          <div class="flex items-center gap-1.5">
                            <span class="px-2 py-0.2 rounded-full text-[9px] font-black uppercase bg-purple-400/20 text-purple-300 border border-purple-400/30">${escapeHtml(item.toyType || 'Toy')}</span>
                            <span class="text-[9px] font-black uppercase text-secondary">🪙 ${escapeHtml(item.costCoins || 50)}</span>
                          </div>
                          <h5 class="font-headline text-xs font-black text-inverse-surface truncate mt-0.5">${escapeHtml(item.name)}</h5>
                        </div>
                      </div>
                      ${renderNotReceived(item)}
                      <div class="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-surface-container-highest">
                        <span class="text-[10px] font-black text-purple-300">+${Number(item.statRefillAmount) || 30} ${escapeHtml(item.statRefillTarget || 'Joy')}</span>
                        <div class="flex flex-wrap items-center gap-1.5 shrink-0">
                          ${renderIconButton({ icon: 'delete', label: `Delete toy: ${item.name || item.id}`, className: 'delete-custom-toy-btn text-error hover:bg-error/15 p-1 rounded-lg', title: 'Delete Toy', attrs: { 'data-toy-id': item.id }, iconClass: 'text-sm' })}
                        </div>
                      </div>
                    </div>
                  `).join('')}
                </div>
              `}
            </div>

            <!-- 4. Custom AR Quest Bosses Section -->
            <div class="flex flex-col gap-3 pt-3 border-t border-surface-container-highest">
              <h4 class="text-xs font-black text-secondary uppercase tracking-wider flex items-center gap-1.5">
                <span>👾</span><span>Published AR Quest Bosses (${publishedCustomBosses.length})</span>
              </h4>
              ${publishedCustomBosses.length === 0 ? `
                <p class="text-xs text-on-surface-variant italic">No custom quest bosses published yet.</p>
              ` : `
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  ${publishedCustomBosses.map(item => `
                    <div class="p-3.5 rounded-2xl bg-surface-container-high border-2 border-rose-400/30 shadow-md flex flex-col justify-between gap-2.5">
                      <div class="flex items-start gap-3">
                        <div class="w-10 h-10 rounded-xl bg-rose-500/20 text-rose-300 border border-rose-400/40 flex items-center justify-center text-xl shadow-sm shrink-0">
                          ${escapeHtml(item.emoji || '👾')}
                        </div>
                        <div class="min-w-0 flex-1">
                          <div class="flex items-center gap-1.5">
                            <span class="px-2 py-0.2 rounded-full text-[9px] font-black uppercase bg-rose-400/20 text-rose-300 border border-rose-400/30">${escapeHtml(item.domain || 'Villain')}</span>
                            <span class="text-[9px] font-black uppercase text-secondary">HP ${escapeHtml(item.maxHp || 250)}</span>
                          </div>
                          <h5 class="font-headline text-xs font-black text-inverse-surface truncate mt-0.5">${escapeHtml(item.name)}</h5>
                        </div>
                      </div>
                      <div class="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-surface-container-highest">
                        <span class="text-[10px] font-black text-rose-300">Reward: ${escapeHtml(item.rewardCoins || 50)} 🪙</span>
                        <div class="flex flex-wrap items-center gap-1.5">
                          <button class="test-custom-boss-btn bg-primary text-on-primary px-2.5 py-1 rounded-xl text-[10px] font-black flex items-center gap-1 hover:brightness-110 active:scale-95 shadow-xs" data-boss-id="${escapeHtml(item.id)}" title="Test in Toothbrush Battle">
                            ${renderIcon('swords', { className: 'text-xs' })} Battle
                          </button>
                          ${renderIconButton({ icon: 'delete', label: `Delete boss: ${item.name || item.id}`, className: 'delete-custom-boss-btn text-error hover:bg-error/15 p-1 rounded-lg', title: 'Delete Boss', attrs: { 'data-boss-id': item.id }, iconClass: 'text-sm' })}
                        </div>
                      </div>
                    </div>
                  `).join('')}
                </div>
              `}
            </div>

            <!-- 5. Custom Pet Snacks & Food Section -->
            <div class="flex flex-col gap-3 pt-3 border-t border-surface-container-highest">
              <h4 class="text-xs font-black text-secondary uppercase tracking-wider flex items-center gap-1.5">
                <span>🍎</span><span>Published Pet Snacks & Food (${publishedCustomFood.length})</span>
              </h4>
              ${publishedCustomFood.length === 0 ? `
                <p class="text-xs text-on-surface-variant italic">No custom pet food published yet.</p>
              ` : `
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  ${publishedCustomFood.map(item => `
                    <div class="p-3.5 rounded-2xl bg-surface-container-high border-2 border-lime-400/30 shadow-md flex flex-col justify-between gap-2.5">
                      <div class="flex items-start gap-3">
                        <div class="w-10 h-10 rounded-xl bg-lime-500/20 text-lime-300 border border-lime-400/40 flex items-center justify-center text-xl shadow-sm shrink-0">
                          ${escapeHtml(item.emoji || '🍎')}
                        </div>
                        <div class="min-w-0 flex-1">
                          <div class="flex items-center gap-1.5">
                            <span class="px-2 py-0.2 rounded-full text-[9px] font-black uppercase bg-lime-400/20 text-lime-300 border border-lime-400/30">Snack</span>
                            <span class="text-[9px] font-black uppercase text-secondary">🪙 ${escapeHtml(item.costCoins || 20)} • x${escapeHtml(item.quantityPerPurchase || 3)}</span>
                          </div>
                          <h5 class="font-headline text-xs font-black text-inverse-surface truncate mt-0.5">${escapeHtml(item.name)}</h5>
                        </div>
                      </div>
                      ${renderNotReceived(item)}
                      <div class="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-surface-container-highest">
                        <span class="text-[10px] font-black text-lime-300">🍗${escapeHtml(item.hungerFill || 35)} ⚡${escapeHtml(item.energyFill || 20)} 💖${escapeHtml(item.joyBoost || 20)}</span>
                        <div class="flex flex-wrap items-center gap-1.5 shrink-0">
                          ${renderIconButton({ icon: 'delete', label: `Delete food: ${item.name || item.id}`, className: 'delete-custom-food-btn text-error hover:bg-error/15 p-1 rounded-lg', title: 'Delete Food', attrs: { 'data-food-id': item.id }, iconClass: 'text-sm' })}
                        </div>
                      </div>
                    </div>
                  `).join('')}
                </div>
              `}
            </div>

            <!-- 6. Published 3D Map Stashes & Landmarks Section -->
            <div class="flex flex-col gap-3 pt-3 border-t border-surface-container-highest">
              <h4 class="text-xs font-black text-secondary uppercase tracking-wider flex items-center justify-between">
                <span class="flex items-center gap-1.5">
                  <span>🗺️</span>
                  <span>Published 3D Map Stashes & Landmarks (${(store.getWorldAdventureMapState().parentHiddenChests || []).length + (store.getWorldAdventureMapState().customLandmarks || []).length})</span>
                </span>
              </h4>
              ${((store.getWorldAdventureMapState().parentHiddenChests || []).length === 0 && (store.getWorldAdventureMapState().customLandmarks || []).length === 0) ? `
                <p class="text-xs text-on-surface-variant italic">No secret stashes or landmarks published to the 3D map yet.</p>
              ` : `
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <!-- Parent Hidden Chests -->
                  ${(store.getWorldAdventureMapState().parentHiddenChests || []).map(chest => `
                    <div class="p-3.5 rounded-2xl bg-surface-container-high border-2 border-amber-400/30 shadow-md flex flex-col justify-between gap-2.5">
                      <div class="flex items-start gap-3">
                        <div class="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-400/40 flex items-center justify-center text-xl shadow-sm shrink-0">
                          📦
                        </div>
                        <div class="min-w-0 flex-1">
                          <div class="flex items-center gap-1.5">
                            <span class="px-2 py-0.2 rounded-full text-[9px] font-black uppercase bg-amber-400/20 text-amber-300 border border-amber-400/30">Mystery Stash</span>
                            <span class="text-[9px] font-black uppercase text-secondary">🔥 ${escapeHtml(chest.requiredStreak)}-Day Streak</span>
                          </div>
                          <h5 class="font-headline text-xs font-black text-inverse-surface truncate mt-0.5">${escapeHtml(chest.title)}</h5>
                          <p class="text-[10px] text-slate-400 truncate">${escapeHtml(chest.description)}</p>
                        </div>
                      </div>
                      <div class="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-surface-container-highest">
                        <span class="text-[10px] font-black text-amber-400">🪙 +${escapeHtml(chest.rewardCoins)} • ⚡ +${escapeHtml(chest.rewardSparks)}</span>
                        <div class="flex flex-wrap items-center gap-1.5 shrink-0">
                          ${renderIconButton({ icon: 'delete', label: `Delete stash: ${chest.title || chest.id}`, className: 'delete-parent-chest-btn text-error hover:bg-error/15 p-1 rounded-lg', title: 'Delete Stash', attrs: { 'data-chest-id': chest.id }, iconClass: 'text-sm' })}
                        </div>
                      </div>
                    </div>
                  `).join('')}

                  <!-- Custom 3D Landmarks -->
                  ${(store.getWorldAdventureMapState().customLandmarks || []).map(landmark => {
                    const arch = LANDMARK_ARCHETYPES.find(a => a.type === landmark.type) || { emoji: '🏰', name: 'Landmark' };
                    return `
                      <div class="p-3.5 rounded-2xl bg-surface-container-high border-2 border-emerald-400/30 shadow-md flex flex-col justify-between gap-2.5">
                        <div class="flex items-start gap-3">
                          <div class="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 flex items-center justify-center text-xl shadow-sm shrink-0">
                            ${arch.emoji}
                          </div>
                          <div class="min-w-0 flex-1">
                            <div class="flex items-center gap-1.5">
                              <span class="px-2 py-0.2 rounded-full text-[9px] font-black uppercase bg-emerald-400/20 text-emerald-300 border border-emerald-400/30">3D Landmark</span>
                              <span class="text-[9px] font-black uppercase text-secondary">${arch.name.split(' ')[0]}</span>
                            </div>
                            <h5 class="font-headline text-xs font-black text-inverse-surface truncate mt-0.5">${escapeHtml(landmark.name)}</h5>
                            <p class="text-[10px] text-slate-400 truncate">${escapeHtml(landmark.description)}</p>
                          </div>
                        </div>
                        <div class="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-surface-container-highest">
                          <span class="text-[10px] font-black text-emerald-400">🪙 +${escapeHtml(landmark.rewardCoins)} • ⚡ +${escapeHtml(landmark.rewardSparks)}</span>
                          <div class="flex flex-wrap items-center gap-1.5 shrink-0">
                            ${renderIconButton({ icon: 'delete', label: `Delete landmark: ${landmark.name || landmark.id}`, className: 'delete-custom-landmark-btn text-error hover:bg-error/15 p-1 rounded-lg', title: 'Delete Landmark', attrs: { 'data-landmark-id': landmark.id }, iconClass: 'text-sm' })}
                          </div>
                        </div>
                      </div>
                    `;
                  }).join('')}
                </div>
              `}
            </div>

          </div>

        </section>
              `;
}

/** Standalone lazy-loaded Parent 3D Studio screen. */
export function renderParentStudioView() {
  return `
    <div class="max-w-5xl mx-auto px-4 sm:px-6 pt-5 sm:pt-7 pb-16 flex flex-col gap-6 animate-fade-in">
      ${renderParentStudioContent()}
    </div>
  `;
}

export function attachParentStudioListeners() {
  // MULTI-CATEGORY 3D STUDIO & AI CRAFTING LISTENERS
  const studioCanvasEl = document.getElementById('parent-ai-preview-canvas');
    // 1. Cancel any active animation loop
    if (activeStudioAnimLoop) {
      activeStudioAnimLoop.stop();
      activeStudioAnimLoop = null;
    }

    // 2. Destroy prior skeletal canvas instance if present
    if (activeStudioCanvasInstance) {
      try {
        activeStudioCanvasInstance.destroy();
      } catch (e) {
        ignoreExpectedError('prior studio skeletal canvas already destroyed', e);
      }
      activeStudioCanvasInstance = null;
    }

    // 3. Initialize Stage View based on active category
    if (studioCanvasEl && studioViewportMode === 'canvas') {
      if (studioActiveCategory === 'gear') {
        try {
          const equipped = store.getEquippedPetStudioGear(studioSelectedPetId);
          const dyes = store.getCustomGearDyes(studioSelectedPetId);
          equipped[studioSelectedSocket] = studioItemArchetype || (studioSelectedSocket === 'head' ? 'visor_cyber_tech' : studioSelectedSocket === 'back' ? 'wings_meteor' : studioSelectedSocket === 'chest' ? 'harness_power_gem' : 'boots_speed_neon');
          dyes[studioSelectedSocket] = studioSelectedDye;

          activeStudioCanvasInstance = new PetSkeletalBodyCanvas(studioCanvasEl, {
            petId: studioSelectedPetId,
            equippedGear: equipped,
            gearColors: dyes,
            pose: RUNWAY_POSES.HERO_LANDING
          });
          activeStudioCanvasInstance.setWind(2.0, -2.5);
          registerActiveCanvas(activeStudioCanvasInstance);
        } catch (err) {
          console.warn('Parent studio canvas initialization fallback:', err);
        }
      } else {
        // High-performance procedural isometric 3D canvas stage for Furniture, Toy, and Boss
        const ctx = studioCanvasEl.getContext('2d');
        if (ctx) {
          let animAngle = 0;
          const drawIsometricStage = () => {
            if (studioCanvasEl.isConnected === false) {
              if (activeStudioAnimLoop) {
                activeStudioAnimLoop.stop();
              }
              return;
            }
            animAngle += 0.025;
            const w = studioCanvasEl.width;
            const h = studioCanvasEl.height;
            ctx.clearRect(0, 0, w, h);

            // Ambient background glow
            const grad = ctx.createRadialGradient(w/2, h/2, 20, w/2, h/2, 160);
            grad.addColorStop(0, studioActiveCategory === 'furniture' ? 'rgba(16,185,129,0.25)' : studioActiveCategory === 'toy' ? 'rgba(6,182,212,0.25)' : studioActiveCategory === 'food' ? 'rgba(132,204,22,0.25)' : 'rgba(239,68,68,0.3)');
            grad.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, w, h);

            // Isometric Ground Pedestal
            const cx = w / 2;
            const cy = h * 0.72;
            ctx.save();
            ctx.translate(cx, cy);

            // Outer ring
            ctx.beginPath();
            ctx.ellipse(0, 0, 110, 45, 0, 0, Math.PI * 2);
            ctx.fillStyle = '#0f172a';
            ctx.fill();
            ctx.lineWidth = 3;
            ctx.strokeStyle = studioActiveCategory === 'furniture' ? '#10b981' : studioActiveCategory === 'toy' ? '#06b6d4' : studioActiveCategory === 'food' ? '#84cc16' : '#ef4444';
            ctx.stroke();

            // Inner ring
            ctx.beginPath();
            ctx.ellipse(0, 0, 85, 32, 0, 0, Math.PI * 2);
            ctx.fillStyle = '#1e293b';
            ctx.fill();
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = '#fbbf24';
            ctx.stroke();
            ctx.restore();

            // Animated Object Floating Above Pedestal
            const floatY = cy - 60 + Math.sin(animAngle) * 10;
            ctx.save();
            ctx.translate(cx, floatY);

            if (studioActiveCategory === 'furniture') {
              // 3D Isometric Furniture Model
              ctx.fillStyle = '#334155';
              ctx.beginPath();
              ctx.moveTo(0, -25);
              ctx.lineTo(45, 0);
              ctx.lineTo(0, 25);
              ctx.lineTo(-45, 0);
              ctx.closePath();
              ctx.fillStyle = studioSelectedDye || '#10b981';
              ctx.fill();
              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = 2;
              ctx.stroke();

              // Icon/Emoji badge
              ctx.font = '42px sans-serif';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(studioFurnitureType === 'bed' ? '🛏️' : studioFurnitureType === 'desk' ? '💻' : studioFurnitureType === 'petLounge' ? '🛋️' : studioFurnitureType === 'rug' ? '🌈' : '🏆', 0, -10);
            } else if (studioActiveCategory === 'toy') {
              // 3D Bouncing Toy Model with Springs
              const bounceY = Math.abs(Math.sin(animAngle * 1.5)) * 12;
              ctx.font = '48px sans-serif';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(studioToyType === 'trampoline' ? '🎪' : studioToyType === 'ball' ? '🚀' : studioToyType === 'laser' ? '✨' : studioToyType === 'puzzle' ? '🧩' : '⚡', 0, -15 - bounceY);

              // Spring coils below toy
              ctx.strokeStyle = '#fbbf24';
              ctx.lineWidth = 3;
              ctx.beginPath();
              ctx.arc(0, 15, 20 + bounceY * 0.5, 0, Math.PI);
              ctx.stroke();
            } else if (studioActiveCategory === 'food') {
              // 3D Floating Snack Icon
              const bobY = Math.sin(animAngle * 1.2) * 8;
              ctx.font = '48px sans-serif';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(studioFoodTheme === 'orchard' ? '🍎' : studioFoodTheme === 'cosmic' ? '🍓' : studioFoodTheme === 'jungle' ? '🍯' : '🌊', 0, -15 - bobY);

              ctx.strokeStyle = '#84cc16';
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.ellipse(0, 20, 30, 8, 0, 0, Math.PI * 2);
              ctx.stroke();
            } else {
              // 3D AR Villain with Pulsing Corona & Horns
              ctx.font = '54px sans-serif';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(studioBossDomain === 'dental' ? '👾' : studioBossDomain === 'bedtime' ? '⏰' : studioBossDomain === 'screens' ? '📱' : '🥦', 0, -15);

              // Menacing Villain Health Bar Preview
              ctx.fillStyle = 'rgba(0,0,0,0.8)';
              ctx.fillRect(-50, 25, 100, 10);
              ctx.fillStyle = '#ef4444';
              ctx.fillRect(-48, 27, 96, 6);
              ctx.strokeStyle = '#fbbf24';
              ctx.lineWidth = 1;
              ctx.strokeRect(-50, 25, 100, 10);
            }

            ctx.restore();
          };

          activeStudioAnimLoop = createCanvasAnimationLoop({
            maxDt: 32,
            unit: 'ms',
            onFrame: drawIsometricStage
          });
          if (typeof document === 'undefined' || !document.hidden) {
            activeStudioAnimLoop.renderFrame();
          }
          activeStudioAnimLoop.start();
          registerActiveCanvas({
            destroy: () => {
              if (activeStudioAnimLoop) {
                activeStudioAnimLoop.stop();
                activeStudioAnimLoop = null;
              }
            }
          });
        }
      }
    }

    // Helper to refresh live preview on canvas
    const refreshStudioCanvas = () => {
      if (activeStudioCanvasInstance && studioActiveCategory === 'gear') {
        activeStudioCanvasInstance.setGear(studioSelectedSocket, studioItemArchetype);
        activeStudioCanvasInstance.setGearColor(studioSelectedSocket, studioSelectedDye);
      }
    };

    // 4. Workflow Group & Category Switching Pills
    const selectStudioCategory = (cat) => {
      if (!cat || cat === studioActiveCategory) return;
      studioActiveCategory = cat;

      // Auto-configure category defaults
      if (cat === 'gear') {
        studioItemName = 'Cyber Sentinel Visor';
        studioItemDesc = 'High-tech neon holographic HUD visor glowing with electric power!';
        studioItemPrice = 150;
        studioPetVoiceLine = 'Zap! Ready for hyper-speed hero adventures!';
        studioActiveSplineUrl = '';
      } else if (cat === 'furniture') {
        studioItemName = 'Cozy Starlight Leaf Bed';
        studioItemDesc = 'Soft canopy bed designed for deep superhero sleep and sweet dreams!';
        studioItemPrice = 175;
        studioPetVoiceLine = 'Zzz... This cozy bed is the best spot in the whole Hero HQ!';
        studioFurnitureType = 'bed';
        studioFurnitureZone = 'bedroom';
        studioFurnitureComfort = 30;
        studioActiveSplineUrl = '';
      } else if (cat === 'toy') {
        studioItemName = 'Anti-Gravity Trampoline';
        studioItemDesc = 'High-rebound trampoline mat that lets pets do backflips in the air!';
        studioItemPrice = 100;
        studioPetVoiceLine = 'WHEEEEE! Look how high I can bounce! Super flip!';
        studioToyType = 'trampoline';
        studioToyStat = 'joy';
        studioToyAmount = 35;
        studioActiveSplineUrl = '';
      } else if (cat === 'food') {
        studioItemName = 'Golden Orchard Fruit Basket';
        studioItemDesc = 'Sun-ripened fruit picked fresh from the Sanctuary orchard trees!';
        studioItemPrice = 20;
        studioPetVoiceLine = 'Yum yum! Best snack ever!';
        studioFoodTheme = 'orchard';
        studioFoodHungerFill = 35;
        studioFoodEnergyFill = 20;
        studioFoodJoyBoost = 20;
        studioFoodQuantity = 3;
        studioActiveSplineUrl = '';
      } else if (cat === 'pet') {
        const t = STUDIO_PET_THEMES[0];
        studioPetArchetype = t.archetype;
        studioItemName = t.label.split(' ').slice(1).join(' ');
        studioItemDesc = t.desc;
        studioSelectedDye = t.color;
        studioPetVoiceLine = 'Ready for adventures and chores!';
        studioItemPrice = 250;
        studioActiveSplineUrl = '';
      } else if (cat === 'weapon') {
        const w = STUDIO_WEAPON_SPARKS.plasma_saber;
        studioSelectedTheme = 'plasma_saber';
        studioItemArchetype = w.archetype;
        studioSelectedDye = w.color;
        studioItemName = w.name;
        studioItemDesc = w.desc;
        studioStatType = 'damage_boost';
        studioStatPercent = w.percent;
        studioItemPrice = w.price;
        studioPetVoiceLine = 'Power up! Time to zap those plaque bugs!';
        studioActiveSplineUrl = '';
      } else if (cat === 'world_stash') {
        studioItemName = 'Hidden Treasure Crate';
        studioItemDesc = 'A secret stash waiting on the Adventure Map!';
        studioItemPrice = 100;
        studioActiveSplineUrl = '';
      } else if (cat === 'boss') {
        studioItemName = 'Lord Plaque The Sticky';
        studioItemDesc = 'Sneaky tooth-decay overlord lurking in deep enamel crevices!';
        studioItemPrice = 60;
        studioBossTaunt = 'No toothbrush can breach my sticky sugar shield!';
        studioBossRally = 'Heroes, brush in high-speed circles to break the shield!';
        studioBossDomain = 'dental';
        studioBossHp = 300;
        studioBossCoins = 60;
        studioActiveSplineUrl = '';
      }

      if (studioViewportMode === 'spline') {
        studioViewportMode = studioModelChosen ? 'modelviewer' : 'canvas';
      }
      Sound.click();
      store.notify();
    };

    document.querySelectorAll('.studio-workflow-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        const wfId = btn.getAttribute('data-workflow');
        const group = STUDIO_WORKFLOW_GROUPS.find(g => g.id === wfId);
        if (!group || group.categories.includes(studioActiveCategory)) return;
        selectStudioCategory(group.defaultCategory);
      });
    });

    document.querySelectorAll('.studio-category-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        const cat = btn.getAttribute('data-category');
        selectStudioCategory(cat);
      });
    });

    // Custom 3D Scene runtime (only when a custom 3D scene URL is set)
    const splineCanvas = document.getElementById('parent-ai-spline-canvas');
    if (splineCanvas && studioViewportMode === 'spline' && studioActiveSplineUrl) {
      const wantedUrl = studioActiveSplineUrl;
      import('@splinetool/runtime').then(async ({ Application }) => {
        if (studioActiveSplineUrl !== wantedUrl || !document.body.contains(splineCanvas)) return;
        const app = new Application(splineCanvas);
        await app.load(wantedUrl);
      }).catch(() => {
        const box = document.getElementById('parent-ai-spline-container');
        if (box) box.innerHTML = '<p class="text-[11px] font-bold text-amber-300 p-3">This custom 3D scene would not load. Try another link.</p>';
      });
    }

    // 5. Simplified Two-Mode Viewport Toggle (Live Preview vs AI Picture)
    const canvasModeBtn = document.getElementById('studio-mode-canvas-btn');
    if (canvasModeBtn) {
      canvasModeBtn.addEventListener('click', () => {
        studioViewportMode = studioActiveSplineUrl
          ? 'spline'
          : studioModelChosen
            ? 'modelviewer'
            : 'canvas';
        Sound.click();
        store.notify();
      });
    }

    // 6. Custom 3D Scene Presets Dropdown
    const splinePresetSelect = document.getElementById('studio-spline-preset-select');
    if (splinePresetSelect) {
      splinePresetSelect.addEventListener('change', (e) => {
        const url = e.target.value;
        if (url) {
          studioActiveSplineUrl = url;
          studioViewportMode = 'spline';
          Sound.sparkle();
          store.notify();
        }
      });
    }

    // 7. Custom 3D Scene URL Load & Clear Buttons
    const splineLoadBtn = document.getElementById('studio-spline-load-btn');
    if (splineLoadBtn) {
      splineLoadBtn.addEventListener('click', () => {
        const input = document.getElementById('studio-spline-url-input');
        const typed = input ? input.value.trim() : '';
        if (!typed) return;
        if (!/^https:\/\/prod\.spline\.design\/[A-Za-z0-9_-]+\/scene\.splinecode$/.test(typed)) {
          flashFeedback('studio-spline-url-input-msg', 'Paste a scene link that looks like https://prod.spline.design/.../scene.splinecode', { error: true, ms: 5000 });
          return;
        }
        studioActiveSplineUrl = typed;
        studioViewportMode = 'spline';
        Sound.sparkle();
        store.notify();
      });
    }

    const splineClearBtn = document.getElementById('studio-spline-clear-btn');
    if (splineClearBtn) {
      splineClearBtn.addEventListener('click', () => {
        studioActiveSplineUrl = '';
        studioViewportMode = studioModelChosen ? 'modelviewer' : 'canvas';
        Sound.click();
        store.notify();
      });
    }

    // 8. Quick Sparks Theme Chips
    document.querySelectorAll('.studio-spark-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        const sparkKey = btn.getAttribute('data-spark');
        const cat = btn.getAttribute('data-category');
        if (!sparkKey) return;

        if (cat === 'gear') {
          studioSelectedTheme = sparkKey;
          if (sparkKey === 'cyber') {
            studioSelectedSocket = 'head';
            studioItemArchetype = 'visor';
            studioSelectedDye = '#06b6d4';
            studioItemAura = 'electric';
            studioStatType = 'damage_boost';
            studioStatPercent = 25;
            studioItemPrice = 150;
            studioItemName = 'Cyber Sentinel Visor';
            studioItemDesc = 'High-tech neon holographic HUD visor glowing with electric power!';
            studioPetVoiceLine = 'Zap! Ready for hyper-speed hero adventures!';
          } else if (sparkKey === 'fire') {
            studioSelectedSocket = 'head';
            studioItemArchetype = 'tiara';
            studioSelectedDye = '#f97316';
            studioItemAura = 'fire';
            studioStatType = 'damage_boost';
            studioStatPercent = 30;
            studioItemPrice = 200;
            studioItemName = 'Phoenix Fire Tiara';
            studioItemDesc = 'Flaming solar crest radiating blazing hero courage!';
            studioPetVoiceLine = 'Roar! Feel the blazing fire energy!';
          } else if (sparkKey === 'rainbow') {
            studioSelectedSocket = 'feet';
            studioItemArchetype = 'starlight_bands';
            studioSelectedDye = '#ec4899';
            studioItemAura = 'stardust';
            studioStatType = 'coin_boost';
            studioStatPercent = 25;
            studioItemPrice = 150;
            studioItemName = 'Starlight Sparkle Bands';
            studioItemDesc = 'Magical prism bands bursting with colorful confetti bursts!';
            studioPetVoiceLine = 'Sparkle sparkle! Every step is magical!';
          } else if (sparkKey === 'space') {
            studioSelectedSocket = 'back';
            studioItemArchetype = 'jetpack';
            studioSelectedDye = '#3b82f6';
            studioItemAura = 'cosmic';
            studioStatType = 'speed_boost';
            studioStatPercent = 30;
            studioItemPrice = 250;
            studioItemName = 'Cosmic Turbo Thrusters';
            studioItemDesc = 'High-velocity ion thrusters designed for deep space orbits!';
            studioPetVoiceLine = 'Blast off! To infinity and beyond!';
          } else if (sparkKey === 'royal') {
            studioSelectedSocket = 'head';
            studioItemArchetype = 'crown';
            studioSelectedDye = '#fbbf24';
            studioItemAura = 'stardust';
            studioStatType = 'coin_boost';
            studioStatPercent = 30;
            studioItemPrice = 200;
            studioItemName = 'Regal Sun King Crown';
            studioItemDesc = 'Polished golden crown with sovereign stardust crests!';
            studioPetVoiceLine = 'Bow before my regal superhero greatness!';
          } else if (sparkKey === 'ocean') {
            studioSelectedSocket = 'back';
            studioItemArchetype = 'wings';
            studioSelectedDye = '#10b981';
            studioItemAura = 'wind';
            studioStatType = 'speed_boost';
            studioStatPercent = 25;
            studioItemPrice = 175;
            studioItemName = 'Ocean Glider Wings';
            studioItemDesc = 'Hydro-aerodynamic wings built to glide through tidal storms!';
            studioPetVoiceLine = 'Splash! Gliding through the sky like an ocean wave!';
          }
        } else if (cat === 'furniture') {
          if (sparkKey === 'cozy_bed') {
            studioFurnitureType = 'bed';
            studioFurnitureZone = 'bedroom';
            studioFurnitureComfort = 30;
            studioItemName = 'Cozy Starlight Bed';
            studioItemDesc = 'Ultra-plush leaf canopy bed with soothing ambient starlight glow!';
            studioPetVoiceLine = 'Zzz... Sweet superhero dreams engaged!';
          } else if (sparkKey === 'gamer_desk') {
            studioFurnitureType = 'desk';
            studioFurnitureZone = 'command_deck';
            studioFurnitureComfort = 25;
            studioItemName = 'Holo Mission Battle Station';
            studioItemDesc = 'RGB battle station with 3D hologram projector of routine tasks!';
            studioPetVoiceLine = 'Mission table online! All systems operational!';
          } else if (sparkKey === 'throne_lounge') {
            studioFurnitureType = 'petLounge';
            studioFurnitureZone = 'lounge';
            studioFurnitureComfort = 35;
            studioItemName = 'Royal Velvet Pet Throne';
            studioItemDesc = 'Regal cushioned lounge where brave companions rest between quests!';
            studioPetVoiceLine = 'A throne fit for the champion of bedtime routines!';
          } else if (sparkKey === 'hero_rug') {
            studioFurnitureType = 'rug';
            studioFurnitureZone = 'lounge';
            studioFurnitureComfort = 20;
            studioItemName = 'Rainbow Starlight Rug';
            studioItemDesc = 'Braided starlight rug that tickles paws with every step!';
            studioPetVoiceLine = 'So soft! Like walking on a cozy cloud!';
          } else if (sparkKey === 'trophy_stand') {
            studioFurnitureType = 'decor';
            studioFurnitureZone = 'trophy_hall';
            studioFurnitureComfort = 20;
            studioItemName = 'Golden Champion Pedestal';
            studioItemDesc = 'Polished marble stand celebrating consistency and hygiene triumphs!';
            studioPetVoiceLine = 'Look at our gleaming badges! We did it!';
          }
        } else if (cat === 'toy') {
          if (sparkKey === 'trampoline') {
            studioToyType = 'trampoline';
            studioToyStat = 'joy';
            studioToyAmount = 35;
            studioItemName = 'Super Boing Trampoline';
            studioItemDesc = 'Anti-gravity bouncy pad designed for thrilling sky flips!';
            studioPetVoiceLine = 'BOING! Look how high I jumped! Super acrobatic flip!';
          } else if (sparkKey === 'ball_launcher') {
            studioToyType = 'ball';
            studioToyStat = 'energy';
            studioToyAmount = 30;
            studioItemName = 'Turbo Glow-Ball Launcher';
            studioItemDesc = 'High-velocity cannon firing bouncy starlight tennis balls!';
            studioPetVoiceLine = 'FETCH! Going at lightning speed!';
          } else if (sparkKey === 'laser_mouse') {
            studioToyType = 'laser';
            studioToyStat = 'joy';
            studioToyAmount = 25;
            studioItemName = 'Starlight Laser Mouse';
            studioItemDesc = 'Holographic darting stardust mouse that darts across the pen!';
            studioPetVoiceLine = 'I am gonna catch that red dot! Almost got it!';
          } else if (sparkKey === 'treat_puzzle') {
            studioToyType = 'puzzle';
            studioToyStat = 'hunger';
            studioToyAmount = 40;
            studioItemName = 'Enigma Treat Puzzle Box';
            studioItemDesc = 'Interactive slide-and-solve toy dispensing healthy fruit treats!';
            studioPetVoiceLine = 'Solved it! Delicious healthy snack unlocked!';
          } else if (sparkKey === 'agility_ramp') {
            studioToyType = 'agility';
            studioToyStat = 'all';
            studioToyAmount = 25;
            studioItemName = 'Sonic Agility Obstacle Ramp';
            studioItemDesc = 'Looping speed track testing reflexes, coordination and agility!';
            studioPetVoiceLine = 'Speed record broken! Hero stamina recharged!';
          }
        } else if (cat === 'food') {
          studioFoodTheme = sparkKey;
          if (sparkKey === 'orchard') {
            studioItemName = 'Golden Orchard Fruit Basket';
            studioItemDesc = 'Sun-ripened fruit picked fresh from the Sanctuary orchard trees!';
            studioFoodHungerFill = 35;
            studioFoodEnergyFill = 15;
            studioFoodJoyBoost = 20;
            studioItemPrice = 20;
            studioPetVoiceLine = 'Yum yum! Best snack ever!';
          } else if (sparkKey === 'cosmic') {
            studioItemName = 'Starlight Cosmic Berries';
            studioItemDesc = 'Sparkling stardust berries bursting with joyful energy!';
            studioFoodHungerFill = 25;
            studioFoodEnergyFill = 35;
            studioFoodJoyBoost = 25;
            studioItemPrice = 25;
            studioPetVoiceLine = 'Sparkly and delicious! My favorite treat!';
          } else if (sparkKey === 'jungle') {
            studioItemName = 'Jungle Honeycomb Feast';
            studioItemDesc = 'Sweet wild honeycomb cluster gathered from the tallest trees!';
            studioFoodHungerFill = 40;
            studioFoodEnergyFill = 30;
            studioFoodJoyBoost = 10;
            studioItemPrice = 25;
            studioPetVoiceLine = 'So sweet and sticky! I want more!';
          } else if (sparkKey === 'ocean') {
            studioItemName = 'Tidepool Kelp Crunch';
            studioItemDesc = 'Crispy sea-kissed kelp snacks bursting with ocean minerals!';
            studioFoodHungerFill = 30;
            studioFoodEnergyFill = 20;
            studioFoodJoyBoost = 15;
            studioItemPrice = 20;
            studioPetVoiceLine = 'Crunchy and salty, straight from the sea!';
          }
        } else if (cat === 'pet') {
          const t = STUDIO_PET_THEMES.find(x => x.key === sparkKey);
          if (t) {
            studioPetArchetype = t.archetype;
            studioItemName = t.label.split(' ').slice(1).join(' ');
            studioItemDesc = t.desc;
            studioSelectedDye = t.color;
          }
        } else if (cat === 'weapon') {
          const w = STUDIO_WEAPON_SPARKS[sparkKey];
          if (w) {
            studioSelectedTheme = sparkKey;
            studioItemArchetype = w.archetype;
            studioSelectedDye = w.color;
            studioItemName = w.name;
            studioItemDesc = w.desc;
            studioStatPercent = w.percent;
            studioItemPrice = w.price;
          }
        } else if (cat === 'boss') {
          if (sparkKey === 'sugar_monster') {
            studioBossDomain = 'dental';
            studioBossHp = 300;
            studioBossCoins = 65;
            studioItemName = 'Sticky Sugar King';
            studioItemDesc = 'Sweet-toothed villain spreading sticky acid plaque across teeth!';
            studioBossTaunt = 'Your toothbrush cannot break my sugary shield!';
            studioBossRally = 'Heroes, brush thoroughly in circular strokes to dissolve the sugar!';
          } else if (sparkKey === 'bedtime_gremlin') {
            studioBossDomain = 'bedtime';
            studioBossHp = 250;
            studioBossCoins = 50;
            studioItemName = 'Clock-Changer Gremlin';
            studioItemDesc = 'Mischievous imp who sneaks into clocks to delay bedtime!';
            studioBossTaunt = 'Just 5 more minutes! You will never get to sleep!';
            studioBossRally = 'Tuck in and power down! A well-rested hero is invincible!';
          } else if (sparkKey === 'screen_slime') {
            studioBossDomain = 'screens';
            studioBossHp = 350;
            studioBossCoins = 80;
            studioItemName = 'Zombie Screen Glitch';
            studioItemDesc = 'Static-infused goblin that locks eyes onto glowing screens!';
            studioBossTaunt = 'Keep staring at the screen forever!';
            studioBossRally = 'Close the screen, stretch out, and break the digital trance!';
          } else if (sparkKey === 'veggie_dodger') {
            studioBossDomain = 'nutrition';
            studioBossHp = 220;
            studioBossCoins = 45;
            studioItemName = 'Brocc-O-Hater Ghoul';
            studioItemDesc = 'Grumpy shadow-sm that whispers excuses to skip nutritious vegetables!';
            studioBossTaunt = 'Green veggies are boring! Eat junk food!';
            studioBossRally = 'Crunch down on vitamins to unleash unstoppable superhero energy!';
          }
        }

        Sound.bloop();
        store.notify();
      });
    });

    // 9. Companion Pet Switcher (Gear)
    document.querySelectorAll('.studio-pet-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const pId = btn.getAttribute('data-pet-id');
        if (!pId || pId === studioSelectedPetId) return;
        studioSelectedPetId = pId;
        Sound.click();
        store.notify();
      });
    });

    // 10. Target Socket Selector (Gear)
    document.querySelectorAll('.studio-socket-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const socket = btn.getAttribute('data-socket');
        if (!socket || socket === studioSelectedSocket) return;
        studioSelectedSocket = socket;
        if (socket === 'head') studioItemArchetype = 'visor';
        else if (socket === 'back') studioItemArchetype = 'wings';
        else if (socket === 'chest') studioItemArchetype = 'harness';
        else if (socket === 'feet') studioItemArchetype = 'speed_boots';
        Sound.click();
        store.notify();
      });
    });

    // 11. Color Dye Swatches (Gear)
    document.querySelectorAll('.studio-dye-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const hex = btn.getAttribute('data-hex');
        if (!hex) return;
        studioSelectedDye = hex;
        Sound.sparkle();
        if (studioModelChosen) {
          studioModelTint = hex;
          tintModelViewer(document.getElementById('parent-ai-model-viewer'), hex);
        }
        if (activeStudioCanvasInstance && studioActiveCategory === 'gear') {
          activeStudioCanvasInstance.setGearColor(studioSelectedSocket, hex);
        }
        document.querySelectorAll('.studio-dye-btn').forEach(b => {
          b.setAttribute('aria-pressed', 'false');
          b.classList.remove('border-white', 'ring-2', 'ring-cyan-400', 'ring-amber-400', 'scale-110');
          b.classList.add('border-white/30');
          b.innerHTML = '';
        });
        btn.setAttribute('aria-pressed', 'true');
        btn.classList.remove('border-white/30');
        btn.classList.add('border-white', 'ring-2', 'ring-amber-400', 'scale-110');
        btn.innerHTML = '<span class="text-white text-[10px] font-black drop-shadow-sm" aria-hidden="true">✓</span>';
      });
    });

    // 12. Catwalk Poses (Gear)
    document.querySelectorAll('.studio-pose-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const pose = btn.getAttribute('data-pose');
        if (!pose || !activeStudioCanvasInstance) return;
        activeStudioCanvasInstance.setPose(pose);
        Sound.click();
      });
    });

    // 13. Room Zone Buttons (Furniture)
    document.querySelectorAll('.studio-zone-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const zone = btn.getAttribute('data-zone');
        if (zone) {
          studioFurnitureZone = zone;
          Sound.click();
          store.notify();
        }
      });
    });

    // 14. Toy Stat Buttons (Toys)
    document.querySelectorAll('.studio-toy-stat-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const stat = btn.getAttribute('data-stat');
        if (stat) {
          studioToyStat = stat;
          Sound.click();
          store.notify();
        }
      });
    });

    // 15. Boss Domain Buttons (Bosses)
    document.querySelectorAll('.studio-boss-domain-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const dom = btn.getAttribute('data-domain');
        if (dom) {
          studioBossDomain = dom;
          Sound.click();
          store.notify();
        }
      });
    });

    // Boss Dental Battle Controls Listeners
    document.querySelectorAll('.studio-boss-duration-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const dur = parseInt(btn.getAttribute('data-duration'), 10);
        if (dur) {
          studioBossBattleDuration = dur;
          Sound.click();
          store.notify();
        }
      });
    });

    document.querySelectorAll('.studio-boss-attack-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const atk = btn.getAttribute('data-attack');
        if (atk) {
          studioBossAttackType = atk;
          Sound.click();
          store.notify();
        }
      });
    });

    // 16. Sliders & Input Syncs
    const archetypeSelect = document.getElementById('studio-gear-archetype');
    if (archetypeSelect) {
      archetypeSelect.addEventListener('change', (e) => {
        studioItemArchetype = e.target.value;
        refreshStudioCanvas();
      });
    }

    const furnitureTypeSelect = document.getElementById('studio-furniture-type-select');
    if (furnitureTypeSelect) {
      furnitureTypeSelect.addEventListener('change', (e) => {
        studioFurnitureType = e.target.value;
      });
    }

    const toyTypeSelect = document.getElementById('studio-toy-type-select');
    if (toyTypeSelect) {
      toyTypeSelect.addEventListener('change', (e) => {
        studioToyType = e.target.value;
      });
    }

    const bossDomainSelect = document.getElementById('studio-boss-domain-select');
    if (bossDomainSelect) {
      bossDomainSelect.addEventListener('change', (e) => {
        studioBossDomain = e.target.value;
      });
    }

    // Deferred background-sync Refresh Studio button
    const deferredRefreshBtn = document.getElementById('studio-deferred-refresh-btn');
    if (deferredRefreshBtn) {
      deferredRefreshBtn.addEventListener('click', () => {
        Sound.click();
        studioDeferredBackgroundRender = false;
        studioDirtyInputIds.clear();
        syncStudioDeferredBannerDom();
        store.notify(['parent_studio']);
      });
    }

    // Typed text is kept in module state so a re-render never wipes it (no notify while typing).
    document.getElementById('studio-ai-prompt')?.addEventListener('input', (e) => {
      studioPromptText = e.target.value;
      studioDirtyInputIds.add('studio-ai-prompt');
    });
    document.getElementById('studio-item-name')?.addEventListener('input', (e) => {
      studioItemName = e.target.value;
      studioDirtyInputIds.add('studio-item-name');
    });
    document.getElementById('studio-item-desc')?.addEventListener('input', (e) => {
      studioItemDesc = e.target.value;
      studioDirtyInputIds.add('studio-item-desc');
    });
    document.getElementById('studio-item-voiceline')?.addEventListener('input', (e) => {
      if (studioActiveCategory === 'boss') studioBossTaunt = e.target.value;
      else studioPetVoiceLine = e.target.value;
      studioDirtyInputIds.add('studio-item-voiceline');
    });

    // Pet companion controls
    document.querySelectorAll('.studio-pet-arch-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const arch = btn.getAttribute('data-arch');
        const t = STUDIO_PET_THEMES.find(x => x.archetype === arch);
        if (!t) return;
        studioPetArchetype = t.archetype;
        studioSelectedDye = t.color;
        Sound.click();
        store.notify();
      });
    });
    document.getElementById('studio-pet-archetype-select')?.addEventListener('change', (e) => {
      const t = STUDIO_PET_THEMES.find(x => x.archetype === e.target.value);
      if (!t) return;
      studioPetArchetype = t.archetype;
      studioSelectedDye = t.color;
      store.notify();
    });
    document.getElementById('studio-pet-synergy-select')?.addEventListener('change', (e) => {
      studioPetSynergy = e.target.value;
    });
    document.getElementById('studio-pet-sleep-input')?.addEventListener('input', (e) => {
      studioPetSleep = e.target.value;
    });
    const foodThemeSelect = document.getElementById('studio-food-theme-select');
    if (foodThemeSelect) {
      foodThemeSelect.addEventListener('change', (e) => {
        studioFoodTheme = e.target.value;
      });
    }

    document.querySelectorAll('.studio-food-theme-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const theme = btn.getAttribute('data-theme');
        if (theme) {
          studioFoodTheme = theme;
          Sound.click();
          store.notify();
        }
      });
    });

    const auraSelect = document.getElementById('studio-item-aura');
    if (auraSelect) {
      auraSelect.addEventListener('change', (e) => {
        studioItemAura = e.target.value;
      });
    }

    const priceSlider = document.getElementById('studio-gear-price') || document.getElementById('studio-item-price');
    if (priceSlider) {
      priceSlider.addEventListener('input', (e) => {
        studioItemPrice = parseInt(e.target.value, 10) || 100;
        const priceLabel = document.getElementById('studio-item-price-label');
        if (priceLabel) priceLabel.textContent = `🪙 ${studioItemPrice} ${COINS}`;
      });
    }

    const statTypeSelect = document.getElementById('studio-gear-stat-type');
    if (statTypeSelect) {
      statTypeSelect.addEventListener('change', (e) => {
        studioStatType = e.target.value;
        const badge = document.getElementById('studio-stat-badge');
        if (badge) badge.textContent = `+${studioStatPercent}% ${formatStatBonusName(studioStatType)}`;
      });
    }

    const statPercentSlider = document.getElementById('studio-gear-stat-percent');
    if (statPercentSlider) {
      statPercentSlider.addEventListener('input', (e) => {
        studioStatPercent = parseInt(e.target.value, 10) || 25;
        const percentLabel = document.getElementById('studio-stat-percent-label');
        if (percentLabel) percentLabel.textContent = `+${studioStatPercent}%`;
        const badge = document.getElementById('studio-stat-badge');
        if (badge) badge.textContent = `+${studioStatPercent}% ${formatStatBonusName(studioStatType)}`;
      });
    }

    const comfortSlider = document.getElementById('studio-furniture-comfort-slider');
    if (comfortSlider) {
      comfortSlider.addEventListener('input', (e) => {
        studioFurnitureComfort = parseInt(e.target.value, 10) || 25;
        const val = document.getElementById('studio-comfort-val');
        if (val) val.textContent = `+${studioFurnitureComfort} Comfort`;
        const badge = document.getElementById('studio-comfort-badge');
        if (badge) badge.textContent = `+${studioFurnitureComfort} Comfort XP`;
      });
    }

    const toyAmountSlider = document.getElementById('studio-toy-amount-slider');
    if (toyAmountSlider) {
      toyAmountSlider.addEventListener('input', (e) => {
        studioToyAmount = parseInt(e.target.value, 10) || 30;
        const val = document.getElementById('studio-toy-amount-val');
        if (val) val.textContent = `+${studioToyAmount} Points`;
        const badge = document.getElementById('studio-toy-badge');
        if (badge) badge.textContent = `+${studioToyAmount} ${studioToyStat.toUpperCase()}`;
      });
    }

    const bossHpSlider = document.getElementById('studio-boss-hp-slider');
    const bossCoinsSlider = document.getElementById('studio-boss-coins-slider');
    const updateBossBadge = () => {
      const badge = document.getElementById('studio-boss-badge');
      if (badge) badge.textContent = `HP: ${studioBossHp} • Reward: ${studioBossCoins} 🪙`;
    };
    if (bossHpSlider) {
      bossHpSlider.addEventListener('input', (e) => {
        studioBossHp = parseInt(e.target.value, 10) || 250;
        updateBossBadge();
      });
    }
    if (bossCoinsSlider) {
      bossCoinsSlider.addEventListener('input', (e) => {
        studioBossCoins = parseInt(e.target.value, 10) || 50;
        updateBossBadge();
      });
    }

    const foodHungerSlider = document.getElementById('studio-food-hunger-slider');
    const foodEnergySlider = document.getElementById('studio-food-energy-slider');
    const foodJoySlider = document.getElementById('studio-food-joy-slider');
    const updateFoodBadge = () => {
      const badge = document.getElementById('studio-food-badge');
      if (badge) badge.textContent = `🍗${studioFoodHungerFill} ⚡${studioFoodEnergyFill} 💖${studioFoodJoyBoost}`;
    };
    if (foodHungerSlider) {
      foodHungerSlider.addEventListener('input', (e) => {
        studioFoodHungerFill = parseInt(e.target.value, 10) || 35;
        updateFoodBadge();
      });
    }
    if (foodEnergySlider) {
      foodEnergySlider.addEventListener('input', (e) => {
        studioFoodEnergyFill = parseInt(e.target.value, 10) || 20;
        updateFoodBadge();
      });
    }
    if (foodJoySlider) {
      foodJoySlider.addEventListener('input', (e) => {
        studioFoodJoyBoost = parseInt(e.target.value, 10) || 20;
        updateFoodBadge();
      });
    }
    const foodQuantitySlider = document.getElementById('studio-food-quantity-slider');
    if (foodQuantitySlider) {
      foodQuantitySlider.addEventListener('input', (e) => {
        studioFoodQuantity = parseInt(e.target.value, 10) || 3;
        const val = document.getElementById('studio-food-quantity-val');
        if (val) val.textContent = `${studioFoodQuantity}x`;
      });
    }

    // World Stash & 3D Landmark Form Controls
    document.querySelectorAll('.studio-world-mode-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        studioWorldStashMode = btn.getAttribute('data-mode') || 'landmark';
        Sound.tap();
        store.notify();
      });
    });

    document.querySelectorAll('.studio-landmark-arch-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        studioLandmarkArchetype = btn.getAttribute('data-arch') || 'fort';
        const arch = LANDMARK_ARCHETYPES.find(a => a.type === studioLandmarkArchetype);
        if (arch) {
          studioItemName = arch.name;
          studioItemDesc = arch.description;
        }
        Sound.tap();
        store.notify();
      });
    });

    const landmarkPresetSelect = document.getElementById('studio-landmark-preset-select');
    if (landmarkPresetSelect) {
      landmarkPresetSelect.addEventListener('change', (e) => {
        studioLandmarkPreset = e.target.value;
      });
    }

    const landmarkCoinsSlider = document.getElementById('studio-landmark-coins-slider');
    if (landmarkCoinsSlider) {
      landmarkCoinsSlider.addEventListener('input', (e) => {
        studioLandmarkCoins = parseInt(e.target.value, 10) || 40;
        const val = document.getElementById('studio-landmark-coins-val');
        if (val) val.textContent = `🪙 ${studioLandmarkCoins}`;
      });
    }

    const landmarkSparksSlider = document.getElementById('studio-landmark-sparks-slider');
    if (landmarkSparksSlider) {
      landmarkSparksSlider.addEventListener('input', (e) => {
        studioLandmarkSparks = parseInt(e.target.value, 10) || 15;
        const val = document.getElementById('studio-landmark-sparks-val');
        if (val) val.textContent = `⚡ ${studioLandmarkSparks}`;
      });
    }

    // Delivery, targeting and bounty controls (rendered in the Publish panel)
    document.querySelectorAll('.studio-delivery-radio').forEach((r) => {
      r.addEventListener('change', () => {
        if (!r.checked) return;
        const shouldRestoreFocus = typeof document !== 'undefined' && document.activeElement === r;
        const radioName = r.name;
        const radioValue = r.value;
        studioDeliveryMethod = radioValue;
        Sound.click();
        store.notify();
        if (shouldRestoreFocus) {
          const nextRadio = [...document.querySelectorAll('.studio-delivery-radio')].find(
            (el) => el.name === radioName && el.value === radioValue
          );
          if (nextRadio && typeof nextRadio.focus === 'function') {
            nextRadio.focus();
          }
        }
      });
    });
    document.getElementById('studio-target-child-select')?.addEventListener('change', (e) => {
      studioTargetChildProfile = e.target.value || 'all';
    });
    document.getElementById('studio-bounty-habit-select')?.addEventListener('change', (e) => {
      studioBountyHabitId = e.target.value || 'brush_teeth';
    });
    document.getElementById('studio-bounty-streak-slider')?.addEventListener('input', (e) => {
      studioBountyStreakDays = parseInt(e.target.value, 10) || 3;
      const val = document.getElementById('studio-bounty-streak-val');
      if (val) val.textContent = daysInRow(goalDays());
    });
    document.getElementById('studio-weapon-archetype')?.addEventListener('change', (e) => {
      studioItemArchetype = e.target.value;
      refreshStudioCanvas();
    });

    const stashStreakSlider = document.getElementById('studio-stash-streak-slider');
    if (stashStreakSlider) {
      stashStreakSlider.addEventListener('input', (e) => {
        studioBountyStreakDays = parseInt(e.target.value, 10) || 3;
        const val = document.getElementById('studio-stash-streak-val');
        if (val) val.textContent = `🔥 ${studioBountyStreakDays}-Day Streak`;
      });
    }

    function resolveStudioGenerationContext() {
      const state = store.getState();
      const heroes = Array.isArray(state.heroes) ? state.heroes : [];
      const targetHero = studioTargetChildProfile && studioTargetChildProfile !== 'all'
        ? (heroes.find(h => h && String(h.id) === String(studioTargetChildProfile)) || state.selectedHero)
        : state.selectedHero;
      const pet = resolveUnifiedPet(studioSelectedPetId, state.customPets) || store.getActivePet?.() || null;
      const companion = getCompanionCopy(pet);
      return {
        targetChildProfile: studioTargetChildProfile || 'all',
        heroId: targetHero?.id || null,
        childName: targetHero?.name || 'Little Hero',
        readingLevel: targetHero?.readingLevel || 'early',
        interests: Array.isArray(targetHero?.interests) ? targetHero.interests.filter(Boolean) : [],
        petId: pet?.id || studioSelectedPetId,
        pet,
        companion,
        avoidTopics: householdAvoidTopics()
      };
    }

    // 17. AI generation (text idea, photo or re-roll). One run at a time, always ends with a visible result or error.
    async function runStudioGeneration({ fromPhoto = false } = {}) {
      if (studioGenStatus !== 'idle') return;
      studioGenerateError = '';
      studioPublishFeedback = '';
      studioGenStatus = 'writing';
      Sound.sparkle();
      store.notify();

      const category = studioActiveCategory;
      const typed = (studioPromptText || '').trim();
      const studioCtx = resolveStudioGenerationContext();
      const opts = {
        category,
        promptText: typed || studioItemName || studioSelectedTheme,
        theme: category === 'food' ? studioFoodTheme : category === 'weapon' ? studioItemArchetype : studioSelectedTheme,
        archetype: category === 'pet' ? studioPetArchetype : undefined,
        habitSynergy: studioPetSynergy,
        socket: studioSelectedSocket,
        petId: studioCtx.petId,
        pet: studioCtx.pet,
        targetChildProfile: studioCtx.targetChildProfile,
        heroId: studioCtx.heroId,
        childName: studioCtx.childName,
        readingLevel: studioCtx.readingLevel,
        interests: studioCtx.interests,
        avoidTopics: studioCtx.avoidTopics,
        furnitureType: studioFurnitureType,
        toyType: studioToyType,
        domain: studioBossDomain,
        defaultPrice: studioItemPrice,
        deliveryMethod: studioDeliveryMethod,
        onPhase: (phase) => {
          if (studioGenStatus !== 'idle' && studioGenStatus !== phase) {
            studioGenStatus = phase;
            store.notify();
          }
        }
      };
      if (fromPhoto && studioUploadedImageBase64) {
        opts.fileOrBase64 = studioUploadedImageBase64;
        opts.mimeType = (/^data:([^;]+);/.exec(studioUploadedImageBase64) || [])[1] || 'image/jpeg';
        opts.referenceImages = [studioUploadedImageBase64];
      }

      try {
        const work = fromPhoto && studioUploadedImageBase64
          ? firebaseAI.generate3DContentFromImage(opts)
          : firebaseAI.generate3DContent(opts);
        const generated = await Promise.race([
          work,
          new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 50000))
        ]);
        if (!generated) throw new Error('empty');
        mergeStudioGenerated(generated, category);
        studioGeneratedImage = isGeneratedPicture(generated.image) ? generated.image : null;
        studioArtHistory = [];
        studioArtHasAlpha = false;
        studioArtMessage = '';
        if (studioGeneratedImage) studioViewportMode = 'concept';
        if (studioGeneratedImage && studioImageFeatures === null) {
          firebaseAI.getImageFeatures().then((f) => { studioImageFeatures = f; store.notify(); }).catch((err) => {
            reportError(err, { service: 'ParentStudioView', op: 'getImageFeatures' });
          });
        }
        Sound.fanfare();
      } catch (err) {
        console.warn('AI generation failed:', err);
        studioGenerateError = err?.message === 'timeout'
          ? 'That took too long. Please try again.'
          : 'The AI could not finish that one. Please try again.';
      } finally {
        studioGenStatus = 'idle';
        store.notify();
      }
    }

    function mergeStudioGenerated(generated, category) {
      const studioCtx = resolveStudioGenerationContext();
      const safe = sanitizeStudioItem(generated, {
        category,
        petName: studioCtx.companion.shortName,
        childName: studioCtx.childName,
        heroId: studioCtx.heroId,
        avoidTopics: studioCtx.avoidTopics
      }) || {};
      studioItemName = safe.name || studioItemName;
      studioItemDesc = safe.desc || studioItemDesc;
      studioItemPrice = safe.costCoins || safe.rewardCoins || studioItemPrice;
      if (category === 'gear') {
        studioSelectedSocket = safe.socket || studioSelectedSocket;
        studioItemArchetype = safe.meshArchetype || studioItemArchetype;
        studioSelectedDye = safe.primaryColor || studioSelectedDye;
        studioItemAura = safe.aura || studioItemAura;
        studioStatType = safe.statBonusType || studioStatType;
        studioStatPercent = safe.statBonusPercent || studioStatPercent;
        studioPetVoiceLine = safe.petVoiceLine || studioPetVoiceLine;
      } else if (category === 'weapon') {
        studioStatPercent = safe.statBonusPercent || studioStatPercent;
        studioPetVoiceLine = safe.petVoiceLine || studioPetVoiceLine;
      } else if (category === 'furniture') {
        studioFurnitureType = safe.slot || studioFurnitureType;
        studioFurnitureComfort = safe.comfort || studioFurnitureComfort;
        studioPetVoiceLine = safe.petVoiceLine || studioPetVoiceLine;
      } else if (category === 'toy') {
        studioToyType = safe.toyType || studioToyType;
        studioToyStat = safe.statRefillType || safe.statRefillTarget || studioToyStat;
        studioToyAmount = safe.statRefillAmount || studioToyAmount;
        studioPetVoiceLine = safe.cheerVoiceLine || safe.petVoiceLine || studioPetVoiceLine;
      } else if (category === 'food') {
        studioFoodHungerFill = safe.hungerFill || studioFoodHungerFill;
        studioFoodEnergyFill = safe.energyFill || studioFoodEnergyFill;
        studioFoodJoyBoost = safe.joyBoost || studioFoodJoyBoost;
        studioFoodQuantity = safe.quantityPerPurchase || studioFoodQuantity;
        studioPetVoiceLine = safe.petVoiceLine || safe.voiceLine || studioPetVoiceLine;
      } else if (category === 'pet') {
        studioPetArchetype = safe.archetype || studioPetArchetype;
        studioSelectedDye = safe.color || studioSelectedDye;
        studioPetVoiceLine = safe.cheerVoiceLine || studioPetVoiceLine;
        studioPetSleep = safe.sleepVoiceLine || studioPetSleep;
      } else if (category === 'boss') {
        studioBossHp = safe.maxHp || studioBossHp;
        studioBossCoins = safe.rewardCoins || studioBossCoins;
        studioBossTaunt = safe.taunt || studioBossTaunt;
        studioBossRally = safe.rallyCall || studioBossRally;
      }
    }

    const studioAiBtn = document.getElementById('studio-gear-ai-btn') || document.getElementById('studio-ai-btn');
    studioAiBtn?.addEventListener('click', () => runStudioGeneration());
    document.getElementById('studio-generate-retry-btn')?.addEventListener('click', () => runStudioGeneration());
    // Change it / Remove background / Undo (a failure never replaces the picture the child already has).
    async function runStudioArtTool(kind, text) {
      if (studioArtBusy || !studioGeneratedImage) return;
      const before = studioGeneratedImage;
      studioArtBusy = kind;
      studioArtMessage = '';
      Sound.sparkle();
      store.notify();
      try {
        if (kind === 'edit') {
          const out = await firebaseAI.editPicture({ image: before, instruction: text, quality: 'high' });
          if (out && isGeneratedPicture(out)) {
            studioArtHistory.push({ image: before, alpha: studioArtHasAlpha });
            studioGeneratedImage = out;
            studioArtHasAlpha = false;
            studioEditText = '';
            studioArtMessage = 'Changed! Not right? Tap Undo.';
          } else {
            studioArtMessage = 'The picture could not be changed just now. Your picture is still here. Try again in a moment.';
          }
        } else {
          const res = await firebaseAI.cutoutPicture(before);
          if (res && res.cutout && isGeneratedPicture(res.image)) {
            studioArtHistory.push({ image: before, alpha: studioArtHasAlpha });
            studioGeneratedImage = res.image;
            studioArtHasAlpha = true;
            studioArtMessage = 'Background removed.';
          } else {
            studioArtMessage = 'The background could not be removed just now. Your picture is unchanged.';
          }
        }
      } catch (err) {
        console.warn('Studio picture tool failed:', err);
        studioArtMessage = 'That did not work. Your picture is unchanged.';
      } finally {
        studioArtBusy = '';
        store.notify();
      }
    }
    document.getElementById('studio-edit-art-input')?.addEventListener('input', (e) => {
      studioEditText = e.target.value;
      studioDirtyInputIds.add('studio-edit-art-input');
    });
    document.getElementById('studio-edit-art-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); if ((studioEditText || '').trim()) runStudioArtTool('edit', studioEditText.trim()); }
    });
    document.getElementById('studio-edit-art-btn')?.addEventListener('click', () => {
      const text = (document.getElementById('studio-edit-art-input')?.value || studioEditText || '').trim();
      studioEditText = text;
      if (text) runStudioArtTool('edit', text);
    });
    document.querySelectorAll('.studio-edit-chip').forEach(chip => {
      chip.addEventListener('click', () => runStudioArtTool('edit', chip.getAttribute('data-chip') || ''));
    });
    document.getElementById('studio-cutout-art-btn')?.addEventListener('click', () => runStudioArtTool('cutout'));
    document.getElementById('studio-undo-art-btn')?.addEventListener('click', () => {
      const prev = studioArtHistory.pop();
      if (!prev) return;
      studioGeneratedImage = prev.image;
      studioArtHasAlpha = !!prev.alpha;
      studioArtMessage = '';
      Sound.click();
      store.notify();
    });

    document.getElementById('studio-reroll-art-btn')?.addEventListener('click', () => runStudioGeneration({ fromPhoto: !!studioUploadedImageBase64 }));
    document.getElementById('studio-vision-generate-btn')?.addEventListener('click', () => runStudioGeneration({ fromPhoto: true }));

    // Photo or a child's drawing -> small reference picture (kept out of the household document).
    bindFileUploadTriggers();
    document.getElementById('studio-photo-upload')?.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const small = await toThumbnail(file, { size: 512, type: 'image/jpeg', quality: 0.85 });
      if (!small) {
        studioGenerateError = 'That picture could not be opened. Try a different photo.';
      } else {
        studioUploadedImageBase64 = small;
        studioGenerateError = '';
        Sound.click();
      }
      store.notify();
    });

    // Say the idea out loud (button only exists when the browser supports it).
    function startStudioVoiceRecognition() {
      const Rec = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;
      if (!Rec) {
        studioVoicePermissionMode = 'unsupported';
        studioVoicePermissionError = sensorPermissionService.getSensorErrorCopy('unsupported', 'Microphone');
        isRecordingVoice = false;
        store.notify();
        return;
      }
      stopStudioVoiceRecognition({ abort: true });
      studioVoicePermissionMode = null;
      studioVoicePermissionError = null;
      const sessionToken = studioMountSessionToken;
      const rec = new Rec();
      studioSpeechRecognition = rec;
      const isStale = () => sessionToken !== studioMountSessionToken || studioSpeechRecognition !== rec;
      rec.lang = 'en-US';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onstart = () => {
        if (isStale()) return;
        sensorPermissionService.recordGrant('microphone');
      };
      rec.onresult = (ev) => {
        if (isStale()) return;
        sensorPermissionService.recordGrant('microphone');
        const text = ev.results?.[0]?.[0]?.transcript;
        if (text) {
          studioPromptText = text.trim().slice(0, 200);
          studioDirtyInputIds.add('studio-ai-prompt');
        }
      };
      rec.onend = () => {
        if (isStale()) return;
        isRecordingVoice = false;
        studioSpeechRecognition = null;
        store.notify();
      };
      rec.onerror = (ev) => {
        if (isStale()) return;
        isRecordingVoice = false;
        studioSpeechRecognition = null;
        const errCode = String(ev?.error || '').toLowerCase();
        if (errCode && errCode !== 'no-speech' && errCode !== 'aborted') {
          const classified = sensorPermissionService.classifySensorError(errCode, 'Microphone');
          if (classified.kind === 'denied') {
            sensorPermissionService.recordDenial('microphone');
          }
          studioVoicePermissionMode = classified.kind;
          studioVoicePermissionError = classified;
        }
        store.notify();
      };
      isRecordingVoice = true;
      try {
        rec.start();
      } catch (err) {
        if (isStale()) return;
        isRecordingVoice = false;
        studioSpeechRecognition = null;
        const classified = sensorPermissionService.classifySensorError(err, 'Microphone');
        if (classified.kind === 'denied') {
          sensorPermissionService.recordDenial('microphone');
        }
        studioVoicePermissionMode = classified.kind;
        studioVoicePermissionError = classified;
      }
      if (!isStale()) {
        store.notify();
      }
    }

    document.getElementById('studio-voice-mic-btn')?.addEventListener('click', () => {
      const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!Rec) return;
      if (isRecordingVoice && studioSpeechRecognition) {
        try { studioSpeechRecognition.stop(); } catch (err) { ignoreExpectedError('studio speech recognition already stopped', err); }
        return;
      }
      const querySessionToken = studioMountSessionToken;
      sensorPermissionService.queryPermission('microphone').then((permState) => {
        if (querySessionToken !== studioMountSessionToken) return;
        if (permState === 'granted') {
          startStudioVoiceRecognition();
          return;
        }
        if (permState === 'prompt') {
          studioVoicePermissionMode = 'primer';
          studioVoicePermissionError = null;
          store.notify();
          return;
        }
        studioVoicePermissionMode = permState;
        studioVoicePermissionError = sensorPermissionService.getSensorErrorCopy(permState, 'Microphone');
        store.notify();
      }).catch(() => {
        if (querySessionToken !== studioMountSessionToken) return;
        studioVoicePermissionMode = 'primer';
        studioVoicePermissionError = null;
        store.notify();
      });
    });

    document.getElementById('studio-voice-allow-btn')?.addEventListener('click', () => {
      // Runs directly inside click handler to preserve user-gesture activation on Safari/mobile.
      startStudioVoiceRecognition();
    });

    document.getElementById('studio-voice-retry-btn')?.addEventListener('click', () => {
      // Runs directly inside click handler to preserve user-gesture activation on Safari/mobile.
      startStudioVoiceRecognition();
    });

    document.getElementById('studio-voice-type-btn')?.addEventListener('click', () => {
      studioVoicePermissionMode = null;
      studioVoicePermissionError = null;
      Sound.click();
      store.notify();
      document.getElementById('studio-ai-prompt')?.focus?.();
    });

    document.querySelectorAll('.studio-lighting-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-lighting');
        if (!LIGHTING_PRESETS[key]) return;
        studioLighting = key;
        Sound.click();
        store.notify();
      });
    });
    applyModelTints(document);

    // Test as Child preview card
    document.getElementById('studio-test-as-child-btn')?.addEventListener('click', () => {
      isChildEyePreviewOpen = true;
      Sound.click();
      store.notify();
    });
    const closeChildPreview = () => { isChildEyePreviewOpen = false; store.notify(); };
    registerModalDismissHandler('studio-child-preview', () => {
      if (!isChildEyePreviewOpen) return false;
      closeChildPreview();
      return true;
    });
    document.getElementById('studio-child-preview-close')?.addEventListener('click', closeChildPreview);
    document.getElementById('studio-child-preview-backdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'studio-child-preview-backdrop') closeChildPreview();
    });

    // Viewport layer: AI Picture
    document.getElementById('studio-mode-concept-btn')?.addEventListener('click', () => {
      if (!studioGeneratedImage) return;
      studioViewportMode = 'concept';
      Sound.click();
      store.notify();
    });

    // Picking a 3D model from the carousel is a deliberate choice, so it will be saved with the item.
    document.querySelectorAll('.studio-3d-asset-card').forEach(card => {
      card.addEventListener('click', () => {
        const url = card.getAttribute('data-model-url');
        studioActive3DAssetId = card.getAttribute('data-asset-id') || studioActive3DAssetId;
        if (url) {
          const picked = getThreeDAssetById(studioActive3DAssetId);
          studioActiveModelUrl = url;
          studioModelCredit = picked?.credit || null;
          studioActiveAnimations = picked?.animations || null;
          studioModelChosen = true;
          studioModelSource = 'catalog';
          studioViewportMode = 'modelviewer';
        }
        Sound.click();
        store.notify();
      });
    });

    // 18. Unified Publish Live Button & Inline Artwork Recovery Actions
    const publishBtn = document.getElementById('studio-gear-publish-btn') || document.getElementById('studio-publish-btn');
    async function publishStudioItem({ skipArtwork = false } = {}) {
      if (studioIsPublishing) return;
      const nameVal = document.getElementById('studio-item-name')?.value || studioItemName;
      const descVal = document.getElementById('studio-item-desc')?.value || studioItemDesc;
      const voiceVal = document.getElementById('studio-item-voiceline')?.value || (studioActiveCategory === 'boss' ? studioBossTaunt : studioPetVoiceLine);
      const craftedByVal = (document.getElementById('studio-crafted-by-input')?.value ?? studioCraftedBy).trim();
      const category = studioActiveCategory;

      // Preserve current form edits in module state in case image persistence fails and re-renders the recovery bar.
      studioItemName = nameVal;
      studioItemDesc = descVal;
      if (category === 'boss') studioBossTaunt = voiceVal;
      else studioPetVoiceLine = voiceVal;
      studioCraftedBy = craftedByVal;

      // Shrink the AI picture (and keep only a link when Cloud Storage is on) so the household document stays small.
      let publishedImage = '';
      let publishedWithoutArtwork = false;
      if (!skipArtwork && studioGeneratedImage && category !== 'world_stash') {
        studioIsPublishing = true;
        studioArtworkSaveFailed = false;
        if (publishBtn) {
          publishBtn.disabled = true;
          publishBtn.setAttribute('aria-busy', 'true');
        }
        try {
          const persistFn = studioPersistImageImplForTest || persistStudioImageResult;
          const persistResult = await persistFn(studioGeneratedImage, {
            itemId: `${category}_${Date.now()}`,
            householdCode: store.getState().household?.syncCode,
            keepAlpha: studioArtHasAlpha
          });
          if (!persistResult?.ok || !persistResult.image) {
            studioArtworkSaveFailed = true;
            studioIsPublishing = false;
            announceStatus("We couldn't save your custom artwork. Retry saving it, or publish with the default icon instead.", { politeness: 'assertive' });
            store.notify(['parent_studio']);
            return;
          }
          publishedImage = persistResult.image;
        } catch (err) {
          reportError(err, { service: 'ParentStudioView', op: 'persistStudioImage' });
          studioArtworkSaveFailed = true;
          studioIsPublishing = false;
          announceStatus("We couldn't save your custom artwork. Retry saving it, or publish with the default icon instead.", { politeness: 'assertive' });
          store.notify(['parent_studio']);
          return;
        } finally {
          studioIsPublishing = false;
        }
      } else if (skipArtwork && studioGeneratedImage && category !== 'world_stash') {
        publishedWithoutArtwork = true;
        studioArtworkSaveFailed = false;
      }
      const pictureFields = publishedImage ? { image: publishedImage } : {};
      // Only a model the parent picked on purpose is saved; the preview sample never ships.
      const modelFields = studioModelChosen && studioActiveModelUrl
        ? { modelUrl: studioActiveModelUrl, modelSource: studioModelSource || undefined, credit: studioModelCredit || undefined, ...(studioActiveAnimations ? { animations: studioActiveAnimations } : {}), lighting: studioLighting, ...(studioModelTint ? { modelTint: studioModelTint } : {}) }
        : {};
      let publishedName = '';

      if (category === 'weapon') {
        const weaponToPublish = {
          id: `parent_weapon_${Date.now()}`,
          name: nameVal.trim() || 'Hero Battle Saber',
          title: nameVal.trim() || 'Hero Battle Saber',
          desc: descVal.trim() || 'Legendary battle saber handcrafted for toothbrush battles!',
          category: 'Weapons',
          archetype: studioItemArchetype || 'laser_sword',
          statBonusType: studioStatType || 'damage_boost',
          statBonusPercent: studioStatPercent || 30,
          statBonusLabel: `+${studioStatPercent || 30}% Boss Attack Power`,
          costCoins: studioItemPrice || 200,
          craftedBy: craftedByVal,
          ...studioDeliveryFields(),
          voiceLine: voiceVal.trim() || 'Enamel power surge! Ready to vanquish sugar bandits!',
          splineUrl: studioActiveSplineUrl || undefined,
          ...pictureFields,
          ...modelFields,
          icon: 'swords',
          isCustomAI: true,
          isParentCrafted: true
        };
        store.publishCustomAIWeapon(weaponToPublish);
        publishedName = weaponToPublish.name;
      } else if (studioActiveCategory === 'gear') {
        const gearToPublish = {
          id: `parent_gear_${Date.now()}`,
          name: nameVal.trim() || 'Hero Pet Gear',
          title: nameVal.trim() || 'Hero Pet Gear',
          desc: descVal.trim() || 'Legendary 3D superhero gear handcrafted by parent!',
          socket: studioSelectedSocket,
          meshArchetype: studioItemArchetype,
          defaultColor: studioSelectedDye,
          primaryColor: studioSelectedDye,
          secondaryColor: '#fbbf24',
          aura: studioItemAura,
          statBonusType: studioStatType,
          statBonusPercent: studioStatPercent,
          statBonusLabel: `+${studioStatPercent}% ${formatStatBonusName(studioStatType)}`,
          costCoins: studioItemPrice,
          craftedBy: craftedByVal,
          petVoiceLine: voiceVal.trim(),
          splineUrl: studioActiveSplineUrl || undefined,
          ...studioDeliveryFields(),
          category: 'Pet Gear',
          ...pictureFields,
          ...modelFields,
          icon: studioSelectedSocket === 'head' ? 'crown' : studioSelectedSocket === 'back' ? 'shield' : studioSelectedSocket === 'chest' ? 'security' : 'sprint'
        };
        store.publishCustomAIGear(gearToPublish);
        publishedName = gearToPublish.name;
      } else if (studioActiveCategory === 'furniture') {
        const furnitureToPublish = {
          id: `parent_furniture_${Date.now()}`,
          name: nameVal.trim() || 'Hero HQ Furniture',
          slot: studioFurnitureType,
          themeId: 'custom',
          zone: studioFurnitureZone,
          comfort: studioFurnitureComfort,
          costCoins: studioItemPrice,
          craftedBy: craftedByVal,
          desc: descVal.trim() || 'Custom Hero HQ furniture handcrafted by parent!',
          petVoiceLine: voiceVal.trim(),
          splineUrl: studioActiveSplineUrl || undefined,
          icon: studioFurnitureType === 'bed' ? '🛏️' : studioFurnitureType === 'desk' ? '💻' : studioFurnitureType === 'petLounge' ? '🛋️' : studioFurnitureType === 'rug' ? '🌈' : '🏆',
          ...studioDeliveryFields(),
          ...pictureFields,
          ...modelFields,
          isCustom: true
        };
        store.publishCustomAIFurniture(furnitureToPublish);
        publishedName = furnitureToPublish.name;
      } else if (studioActiveCategory === 'toy') {
        const toyToPublish = {
          id: `parent_toy_${Date.now()}`,
          name: nameVal.trim() || 'Pet Pen Toy',
          toyType: studioToyType,
          statRefillType: studioToyStat,
          statRefillTarget: studioToyStat,
          statRefillAmount: studioToyAmount,
          costCoins: studioItemPrice,
          craftedBy: craftedByVal,
          desc: descVal.trim() || 'Interactive pet toy handcrafted by parent!',
          cheerVoiceLine: voiceVal.trim(),
          splineUrl: studioActiveSplineUrl || undefined,
          emoji: studioToyType === 'trampoline' ? '🎪' : studioToyType === 'ball' ? '🚀' : studioToyType === 'laser' ? '✨' : studioToyType === 'puzzle' ? '🧩' : '⚡',
          ...studioDeliveryFields(),
          ...pictureFields,
          ...modelFields,
          isCustom: true
        };
        store.publishCustomAIToy(toyToPublish);
        publishedName = toyToPublish.name;
      } else if (studioActiveCategory === 'food') {
        const foodToPublish = {
          id: `parent_food_${Date.now()}`,
          name: nameVal.trim() || 'Hero Pet Snack',
          title: nameVal.trim() || 'Hero Pet Snack',
          desc: descVal.trim() || 'Custom pet snack handcrafted by parent!',
          emoji: studioFoodTheme === 'orchard' ? '🍎' : studioFoodTheme === 'cosmic' ? '🍓' : studioFoodTheme === 'jungle' ? '🍯' : '🌊',
          hungerFill: studioFoodHungerFill,
          energyFill: studioFoodEnergyFill,
          joyBoost: studioFoodJoyBoost,
          quantityPerPurchase: studioFoodQuantity,
          costCoins: studioItemPrice,
          craftedBy: craftedByVal,
          ...(voiceVal.trim() ? { voiceLine: voiceVal.trim(), petVoiceLine: voiceVal.trim() } : {}),
          ...studioDeliveryFields(),
          ...pictureFields,
          isCustom: true
        };
        store.publishCustomAIFood(foodToPublish);
        publishedName = foodToPublish.name;
      } else if (category === 'pet') {
        const delivery = studioDeliveryFields();
        const cheer = voiceVal.trim() || 'Woohoo! Great job on your chores!';
        const petToPublish = {
          id: `parent_pet_${Date.now()}`,
          name: nameVal.trim() || 'Hero Companion',
          archetype: studioPetArchetype || 'dragon',
          primaryColor: studioSelectedDye || '#2ecc71',
          accentColor: '#f39c12',
          backstory: descVal.trim() || 'A loyal 3D companion crafted with love by a parent!',
          assignedHabit: studioPetSynergy === 'dental' ? 'brush_teeth' : (studioPetSynergy || 'brush_teeth'),
          customVoiceLines: [cheer, studioPetSleep || 'Zzz... peaceful dreams, little hero...'],
          splineUrl: studioActiveSplineUrl || undefined,
          targetChildProfile: delivery.targetChildProfile,
          craftedBy: craftedByVal,
          ...(publishedImage ? { avatar: publishedImage } : {}),
          ...(modelFields.modelUrl ? { modelUrl: modelFields.modelUrl } : {})
        };
        store.addCustomAIPet(petToPublish, delivery.deliveryMethod === 'instant_gift' ? 'instant' : 'magic_egg');
        publishedName = petToPublish.name;
      } else if (studioActiveCategory === 'boss') {
        const delivery = studioDeliveryFields();
        const bossToPublish = {
          id: `parent_boss_${Date.now()}`,
          name: nameVal.trim() || 'Custom Quest Boss',
          domain: studioBossDomain,
          maxHp: studioBossHp,
          currentHp: studioBossHp,
          rewardCoins: studioBossCoins,
          desc: descVal.trim() || 'Custom quest boss created by parent for habit battles!',
          taunt: voiceVal.trim() || studioBossTaunt,
          rallyCall: studioBossRally,
          splineUrl: studioActiveSplineUrl || undefined,
          battleDurationSec: studioBossBattleDuration || 120,
          attackType: studioBossAttackType || 'caramel_bomb',
          focusQuadrant: studioBossFocusQuadrant || 'all',
          emoji: studioBossDomain === 'dental' ? '👾' : studioBossDomain === 'bedtime' ? '⏰' : studioBossDomain === 'screens' ? '📱' : '🥦',
          gradient: studioBossDomain === 'dental' ? 'from-purple-900 to-indigo-950' : studioBossDomain === 'bedtime' ? 'from-blue-900 to-slate-950' : studioBossDomain === 'screens' ? 'from-emerald-900 to-slate-950' : 'from-rose-900 to-amber-950',
          accentBorder: 'border-purple-500',
          craftedBy: craftedByVal,
          targetChildProfile: delivery.targetChildProfile,
          ...pictureFields,
          ...modelFields,
          isCustom: true
        };
        store.publishCustomAIBoss(bossToPublish);
        addMissingRewardRules();
        publishedName = bossToPublish.name;
      } else if (studioActiveCategory === 'world_stash') {
        const delivery = studioDeliveryFields();
        if (studioWorldStashMode === 'landmark') {
          const preset = BIOME_PLACEMENT_PRESETS.find(p => p.id === studioLandmarkPreset) || BIOME_PLACEMENT_PRESETS[0];
          const arch = LANDMARK_ARCHETYPES.find(a => a.type === studioLandmarkArchetype) || LANDMARK_ARCHETYPES[0];
          const landmarkToPublish = {
            id: `landmark_parent_${Date.now()}`,
            name: nameVal.trim() || arch.name,
            description: descVal.trim() || arch.description,
            type: studioLandmarkArchetype,
            biomeId: preset.biomeId,
            icon: arch.icon,
            color: arch.color,
            coordinates: { ...preset.coordinates },
            rewardCoins: studioLandmarkCoins || 40,
            rewardSparks: studioLandmarkSparks || 15,
            voiceLine: voiceVal.trim() || 'Welcome to our secret hero landmark!',
            targetChildProfile: delivery.targetChildProfile
          };
          store.addCustomWorldLandmark(landmarkToPublish);
          addMissingRewardRules();
          publishedName = landmarkToPublish.name;
          store.showNotice({
            title: '3D Landmark Placed on Island!',
            message: `Created ${landmarkToPublish.name} in ${preset.name}!`,
            tone: 'success',
            icon: 'check_circle'
          });
        } else {
          const biomeSelect = document.getElementById('studio-stash-biome-select')?.value || 'whispering_meadows';
          const coinsVal = Number(document.getElementById('studio-stash-coins-slider')?.value) || studioItemPrice || 100;
          const streakVal = Number(document.getElementById('studio-stash-streak-slider')?.value) || studioBountyStreakDays || 3;
          const stashToPublish = {
            id: `chest_parent_${Date.now()}`,
            title: nameVal.trim() || 'Parent Mystery Stash',
            description: descVal.trim() || `Keep your ${streakVal}-day streak alive to unlock this secret treasure!`,
            rewardCoins: coinsVal,
            rewardSparks: 50,
            requiredStreak: streakVal,
            biomeId: biomeSelect,
            coordinates: { x: (Math.random() - 0.5) * 36, y: 2, z: (Math.random() - 0.5) * 36 },
            targetChildProfile: delivery.targetChildProfile
          };
          store.placeParentWorldChest(stashToPublish);
          addMissingRewardRules();
          publishedName = stashToPublish.title;
          store.showNotice({
            title: 'Secret Stash Placed on 3D Map!',
            message: `Hidden with a ${stashToPublish.requiredStreak}-day streak requirement!`,
            tone: 'success',
            icon: 'check_circle'
          });
        }
      }

      if (publishedName) {
        let how;
        if (studioActiveCategory === 'boss') {
          how = 'now live in the Battle Arena';
        } else if (studioActiveCategory === 'world_stash') {
          how = studioWorldStashMode === 'landmark'
            ? 'placed on the World Map'
            : 'hidden as a stash on the World Map';
        } else if (studioDeliveryMethod === 'hero_shop') {
          how = 'now in the Shop';
        } else if (studioDeliveryMethod === 'habit_bounty') {
          how = 'set as a habit goal';
        } else {
          how = 'sent as a gift crate';
        }
        const iconNote = publishedWithoutArtwork ? ' Published with the default icon.' : '';
        studioPublishFeedback = `✓ ${publishedName} is ${how}.${iconNote} ${savedLabel()}`;
        celebrateItem({ category, modelTint: studioModelTint }, { event: 'publish' });
      }
      studioArtworkSaveFailed = false;
      studioDeferredBackgroundRender = false;
      studioDirtyInputIds.clear();
      studioGeneratedImage = null;
      studioArtHistory = [];
      studioArtHasAlpha = false;
      studioEditText = '';
      studioArtMessage = '';
      studioModelChosen = false;
      studioModelSource = '';
      studioModelCredit = null;
      studioModelTint = '';
      if (studioViewportMode === 'concept') studioViewportMode = 'canvas';
      store.notify();
    }

    if (publishBtn) {
      publishBtn.addEventListener('click', () => publishStudioItem({ skipArtwork: false }));
    }
    document.getElementById('studio-art-recovery-retry-btn')?.addEventListener('click', () => {
      Sound.click();
      publishStudioItem({ skipArtwork: false });
    });
    document.getElementById('studio-art-recovery-without-art-btn')?.addEventListener('click', () => {
      Sound.click();
      publishStudioItem({ skipArtwork: true });
    });
    document.getElementById('studio-art-recovery-keep-editing-btn')?.addEventListener('click', () => {
      Sound.click();
      studioArtworkSaveFailed = false;
      store.notify(['parent_studio']);
    });

  // 19. Delete Handlers across all custom categories (two-tap confirmation)
  const studioDeleteConfirmOpts = {
    armedHtml: '<span>Confirm</span>',
    armedTitle: 'Tap again to delete',
    armedAriaLabel: 'Confirm delete',
    armedClass: ARMED_DELETE_PILL_CLASS,
    stopPropagation: true
  };

  document.querySelectorAll('.delete-custom-weapon-btn').forEach(btn => {
    const weaponId = btn.getAttribute('data-weapon-id');
    attachTwoTapConfirm(btn, () => {
      if (weaponId) store.deleteCustomAIWeapon(weaponId);
    }, studioDeleteConfirmOpts);
  });

  const craftedByInput = document.getElementById('studio-crafted-by-input');
  if (craftedByInput) {
    craftedByInput.addEventListener('input', (e) => {
      studioCraftedBy = e.target.value;
      studioDirtyInputIds.add('studio-crafted-by-input');
    });
  }

  document.querySelectorAll('.give-again-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const itemId = btn.getAttribute('data-item-id');
      const names = kidsStillWaiting(itemId).join(', ');
      Sound.tap();
      btn.disabled = true;
      btn.textContent = 'Giving…';
      try {
        await giveAgain(itemId);
        store.showNotice({ title: 'On its way!', message: `A wrapped gift waits for ${names}.`, tone: 'success', icon: 'check_circle' });
      } catch (err) {
        reportError(err, { service: 'ParentStudioView', op: 'giveAgain' });
        store.showNotice({ title: 'Not given yet', message: 'The gift could not be sent. Check your connection and try again.', tone: 'error', icon: 'error' });
        store.notify(['parent_studio']);
      }
    });
  });

  document.querySelectorAll('.delete-custom-gear-btn').forEach(btn => {
    const gearId = btn.getAttribute('data-gear-id');
    attachTwoTapConfirm(btn, () => {
      if (gearId) store.deleteCustomAIGear(gearId);
    }, studioDeleteConfirmOpts);
  });

  document.querySelectorAll('.delete-custom-furniture-btn').forEach(btn => {
    const fId = btn.getAttribute('data-furniture-id');
    attachTwoTapConfirm(btn, () => {
      if (fId) store.deleteCustomAIFurniture(fId);
    }, studioDeleteConfirmOpts);
  });

  document.querySelectorAll('.delete-custom-toy-btn').forEach(btn => {
    const toyId = btn.getAttribute('data-toy-id');
    attachTwoTapConfirm(btn, () => {
      if (toyId) store.deleteCustomAIToy(toyId);
    }, studioDeleteConfirmOpts);
  });

  document.querySelectorAll('.delete-custom-food-btn').forEach(btn => {
    const foodId = btn.getAttribute('data-food-id');
    attachTwoTapConfirm(btn, () => {
      if (foodId) store.deleteCustomAIFood(foodId);
    }, studioDeleteConfirmOpts);
  });

  document.querySelectorAll('.delete-custom-boss-btn').forEach(btn => {
    const bossId = btn.getAttribute('data-boss-id');
    attachTwoTapConfirm(btn, () => {
      if (bossId) store.deleteCustomAIBoss(bossId);
    }, studioDeleteConfirmOpts);
  });

  document.querySelectorAll('.test-custom-boss-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const bossId = btn.getAttribute('data-boss-id');
      if (bossId) {
        if (store.setSelectedBossId) store.setSelectedBossId(bossId);
        Sound.tap();
        store.navigate('ar_battle');
      }
    });
  });

  document.querySelectorAll('.delete-parent-chest-btn').forEach(btn => {
    const chestId = btn.getAttribute('data-chest-id');
    attachTwoTapConfirm(btn, () => {
      if (chestId) {
        const mapState = store.getWorldAdventureMapState();
        mapState.parentHiddenChests = (mapState.parentHiddenChests || []).filter(c => c.id !== chestId);
        Sound.bloop();
        store.saveState();
        store.notify();
        dropRewardRule('world_chest', chestId);
      }
    }, studioDeleteConfirmOpts);
  });

  document.querySelectorAll('.delete-custom-landmark-btn').forEach(btn => {
    const landmarkId = btn.getAttribute('data-landmark-id');
    attachTwoTapConfirm(btn, () => {
      if (landmarkId) {
        Sound.bloop();
        store.removeCustomWorldLandmark(landmarkId);
        dropRewardRule('custom_landmark', landmarkId);
      }
    }, studioDeleteConfirmOpts);
  });
}

export const subscribedSlices = Object.freeze([
  'parent_studio',
  'custom_studio',
  'pets',
  'world_map'
]);

export function mount(root, { setMainContent } = {}) {
  studioDeferredBackgroundRender = false;
  if (typeof setMainContent === 'function') {
    setMainContent(renderParentStudioView());
  } else if (root) {
    root.innerHTML = renderParentStudioView();
  }
  attachParentStudioListeners();
  findMissingGifts();
}

export function update(_state, changedSlices, root, ctx) {
  if (changedSlices) {
    if (!subscribedSlices.some((s) => changedSlices.has(s))) {
      return;
    }
    const hasPrimarySlice = Array.from(changedSlices).some((s) => STUDIO_PRIMARY_SLICES.has(s));
    const hasBackgroundSlice = Array.from(changedSlices).some((s) => STUDIO_BACKGROUND_SLICES.has(s));
    if (!hasPrimarySlice && hasBackgroundSlice && hasStudioActiveSession(root)) {
      studioDeferredBackgroundRender = true;
      syncStudioDeferredBannerDom();
      return;
    }
  }
  studioDeferredBackgroundRender = false;
  mount(root, ctx);
}

export function unmount() {
  studioMountSessionToken += 1;
  stopStudioVoiceRecognition({ abort: true });
  studioDeferredBackgroundRender = false;
  studioDirtyInputIds.clear();
  studioArtworkSaveFailed = false;
  if (activeStudioAnimLoop) {
    activeStudioAnimLoop.stop();
    activeStudioAnimLoop = null;
  }
  if (activeStudioCanvasInstance) {
    if (typeof activeStudioCanvasInstance.destroy === 'function') {
      activeStudioCanvasInstance.destroy();
    }
    activeStudioCanvasInstance = null;
  }
}

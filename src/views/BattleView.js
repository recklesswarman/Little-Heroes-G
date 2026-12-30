// The toothbrush battle screen. The picture, voices and sounds are the engine's
// (src/battle/battleEngine.js) and the buttons are drawn by src/battle/battleHud.js.
// This file runs the battle: which villain, the song before it, the camera and
// microphone, the clock, the rewards and leaving.
import { store } from '../state/store.js';
import { Sound } from '../audio/sfx.js';
import { voicePrompts } from '../utils/voicePrompts.js';
import { HYGIENE_BOSSES, DENTAL_BADGES, getDentalQuadrant } from '../data/hygieneBossesData.js';
import { brushAudioAnalyzer } from '../audio/brushAudioAnalyzer.js';
import { brushVisionTracker } from '../services/brushVisionTracker.js';
import { DIGITAL_REWARDS_CATALOG } from '../data/digitalRewardsCatalog.js';
import { resolveSettingValue } from '../data/parentSettingsSchema.js';
import { resolveBattleVideos } from '../data/battleVideos.js';
import { sensorPermissionService } from '../services/sensorPermissionService.js';
import { reportError, ignoreExpectedError } from '../services/telemetryService.js';
import { renderPermissionPrimerCard } from '../components/PermissionPrimerCard.js';
import { applyCanvasAccessibility, bindCanvasKeydown } from '../utils/canvasAccessibility.js';
import { formatInterestEncouragement, resolveHeroPersonalization } from '../../shared/heroPersonalization.js';
import { battleMediaController } from '../services/battleMediaController.js';
import { isGuestPreviewSession, isPreviewableView } from '../components/previewableViews.js';
import { resolvePublicAssetUrl } from '../utils/assetUrl.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { registerModalDismissHandler } from '../utils/modalDialogA11y.js';
import { speakCompanion } from '../services/voiceFacade.js';
import {
  BRUSH_STREAK_BONUSES,
  completeBattleForPartner,
  getBrushSlot,
  isBrushPaidToday,
  isGoldenBattle
} from '../state/workflows/battleWorkflow.js';
import { VILLAINS } from '../battle/battleData.js';
import { battleLayout } from '../battle/battleLayout.js';
import { createBattleEngine } from '../battle/battleEngine.js';
import { battleHudHtml, battleHudKey, patchBattleHud, patchSongVolume } from '../battle/battleHud.js';

// What a new level pays (store.addXP).
const LEVEL_UP_COINS = 50;
const BATTLE_VIEW_ALIASES = new Set(['battle', 'ar_battle', 'dental_battle', 'boost', '/boost']);

export function resolveBattleReturnContext(previousView = store.state?.previousView) {
  const isActiveGuestPreview = typeof store.isGuestPreviewActive === 'function'
    ? store.isGuestPreviewActive()
    : false;

  if (previousView === 'dance_party') {
    return {
      targetView: 'dance_party',
      shortLabel: 'Arcade',
      returnLabel: 'RETURN TO ARCADE',
      actionLabel: 'Return to Arcade',
      icon: 'sports_esports'
    };
  }

  if (isActiveGuestPreview) {
    if (isPreviewableView(previousView) && !BATTLE_VIEW_ALIASES.has(previousView)) {
      if (['quest_map', 'world_map', 'adventures_map', 'adventure_map', 'learn', '/learn'].includes(previousView)) {
        return {
          targetView: 'adventures_map',
          shortLabel: 'Map',
          returnLabel: 'RETURN TO ADVENTURES',
          actionLabel: 'Return to Adventures',
          icon: 'explore'
        };
      }
      return {
        targetView: previousView,
        shortLabel: 'Preview',
        returnLabel: 'RETURN TO PREVIEW',
        actionLabel: 'Return to Preview',
        icon: 'arrow_back'
      };
    }
    return {
      targetView: 'adventures_map',
      shortLabel: 'Map',
      returnLabel: 'RETURN TO ADVENTURES',
      actionLabel: 'Return to Adventures',
      icon: 'explore'
    };
  }

  if (['quest_map', 'world_map', 'adventures_map'].includes(previousView)) {
    return {
      targetView: 'quest_map',
      shortLabel: 'World Map',
      returnLabel: 'RETURN TO WORLD MAP',
      actionLabel: 'Return to World Map',
      icon: 'explore'
    };
  }
  if (['bedtime_story', 'bedtime_sanctuary'].includes(previousView)) {
    return {
      targetView: 'bedtime_story',
      shortLabel: 'Bedtime',
      returnLabel: 'RETURN TO BEDTIME',
      actionLabel: 'Return to Bedtime',
      icon: 'auto_stories'
    };
  }
  if (previousView === 'hero_hq') {
    return {
      targetView: 'hero_hq',
      shortLabel: 'Hero HQ',
      returnLabel: 'RETURN TO HERO HQ',
      actionLabel: 'Return to Hero HQ',
      icon: 'apartment'
    };
  }
  return {
    targetView: 'dashboard',
    shortLabel: 'Quests',
    returnLabel: 'RETURN TO QUESTS',
    actionLabel: 'Return to Quests',
    icon: 'home'
  };
}
// How long a brushing battle lasts. A boss crafted in the Studio keeps the
// length the parent picked for it; every other boss uses the household default
// from the Parent Panel (parentSettings.arBattleDuration).
export function getBattleDurationSec(boss, parentSettings = store.getState().parentSettings) {
  const own = Number(boss?.battleDurationSec);
  if (own > 0) return own;
  return resolveSettingValue('arBattleDuration', parentSettings || {});
}

// How hard the battle plays comes from each kid's learning level in the Parent
// Panel. When two kids brush together, the harder of their two levels is used.
const LEVEL_ORDER = ['easy', 'medium', 'hard'];
function getDifficultyTier(hero) {
  const parentSettings = typeof store.getState === 'function' ? store.getState()?.parentSettings : null;
  return resolveHeroPersonalization(hero, parentSettings).gameDifficulty;
}
export function getBattleLevel(...heroes) {
  const ranks = heroes.filter(Boolean).map((hero) => LEVEL_ORDER.indexOf(getDifficultyTier(hero)));
  return LEVEL_ORDER[Math.max(0, ...ranks)];
}

// Resolves the currently-selected kid's id the same way across every call
// site that needs it (reward crediting, hazard rotation, etc.) instead of
// each one re-deriving it slightly differently.
function getActiveHeroId() {
  const hero = store.getSelectedHero ? store.getSelectedHero() : store.getState().selectedHero;
  return hero?.id || (store.getSelectedKidId ? store.getSelectedKidId() : store.getState().selectedKidId);
}

function getActiveHero() {
  return (store.getSelectedHero ? store.getSelectedHero() : store.getState().selectedHero) || null;
}

// ================= What is going on right now =================
export const ROTATING_VILLAINS = HYGIENE_BOSSES.map((b) => b.id);
const GUEST_MATE = 'guest';
let hasExplicitBossSelection = false;
let sessionRotatedBossId = null;
let selectedBossId = 'sugar_bandit';
// The villain to bring back if the kid taps "Try again" after stopping a battle that
// was started for one villain on purpose (the map, Hero HQ).
let pendingRetryExplicitBossId = null;
let battleTimer = null;
let secondsRemaining = 120;
let totalDuration = 120;
let battlePhase = 'brush'; // 'floss' (two minutes, when the parent turned it on) | 'brush'
let isBattleRunning = false;
let isBattlePaused = false;
let isConcludingVictory = false;
let isEndingPlaying = false;
let endingTimeoutId = null;
let mouthwashReminderTimeout = null;
let isAwaitingPreflight = false;
let isPickingVillain = false;
let isBattleOptionsOpen = false;
let animatedVictoryRewardKey = null;
let duoMateId = null; // null: one hero; a kid's id or GUEST_MATE: two
let lastMateId = null;
let isGolden = false; // this brush meets a golden villain, which pays bonus coins
let finishedBattle = null; // { golden, mate } shown on the win panel

let engine = null;
let engineCanvas = null;
let hudKey = '';
let hudPatchedAt = 0;
let battleCanvasCleanup = null;

// Song before the battle: it plays for 15 s, then the battle starts and the song goes
// on. A parent can change the wait, and ?battleVideoDelay=<seconds> overrides it.
const DEFAULT_BATTLE_VIDEO_INTRO_DELAY_SEC = 15;
let battleIntroPending = false;
let battleIntroTimeoutId = null;
let battleIntroCountdownTimeoutId = null;
let battleIntroRemainingSec = 0;
let battleIntroTotalSec = DEFAULT_BATTLE_VIDEO_INTRO_DELAY_SEC;
let pendingBattleLaunchOpts = null;

// Voices and sounds: 0 off, 1 soft, 2 loud. Remembered on this device.
const SOUND_CHOICES_KEY = 'littleheroes_battle_sounds';
let soundChoices = readSoundChoices();
function readSoundChoices() {
  const base = { voice: 2, loud: 2, beat: true };
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(SOUND_CHOICES_KEY) || 'null');
    if (!saved || typeof saved !== 'object') return base;
    const level = (v) => ([0, 1, 2].includes(v) ? v : 2);
    return { voice: level(saved.voice), loud: level(saved.loud), beat: saved.beat !== false };
  } catch (err) {
    ignoreExpectedError('saved battle sound choices could not be read', err);
    return base;
  }
}
function setSoundChoice(key, value) {
  soundChoices = { ...soundChoices, [key]: value };
  engine?.setState(soundChoices);
  try {
    globalThis.localStorage?.setItem(SOUND_CHOICES_KEY, JSON.stringify(soundChoices));
  } catch (err) {
    ignoreExpectedError('battle sound choices could not be saved', err);
  }
}

export function setExplicitBossSelection(val = true) {
  hasExplicitBossSelection = val;
  if (!val) sessionRotatedBossId = null;
}
// Helper to determine if current battle is a nighttime battle
export function isNighttimeBattle() {
  if (typeof store.isNighttimeToothbrushBattle === 'function') {
    return store.isNighttimeToothbrushBattle();
  }
  const hour = new Date().getHours();
  return hour >= 17 || hour < 5;
}
export function shouldRunFlossBattle() {
  const hero = store.getSelectedHero ? store.getSelectedHero() : store.getState().selectedHero;
  const kidId = hero?.id || (store.getSelectedKidId ? store.getSelectedKidId() : store.getState().selectedKidId);
  if (!kidId) return false;
  return store.shouldShowHygieneReminder(kidId, 'floss');
}
export function shouldShowMouthwashReminder() {
  const hero = store.getSelectedHero ? store.getSelectedHero() : store.getState().selectedHero;
  const kidId = hero?.id || (store.getSelectedKidId ? store.getSelectedKidId() : store.getState().selectedKidId);
  if (!kidId) return false;
  return store.shouldShowHygieneReminder
    ? store.shouldShowHygieneReminder(kidId, 'mouthwash')
    : store.isHygieneReminderActive(kidId, 'mouthwash');
}

// ================= Camera and microphone =================
let videoStream = null;
let isCameraActive = false;
let cameraError = null;
let cameraFacingMode = 'user';
let isCameraMotionDetected = false;
let motionCanvas = null;
let motionCtx = null;
let motionCheckInterval = null;
let sensorInitToken = 0;
let sensorAbortEpoch = 0;
let sensorMode = 'initializing'; // 'initializing' | 'vision' | 'audio' | 'fallback'
let isFallbackManualOverride = false;
let preflightCheckToken = 0;
let sensorErrorState = null; // normalized result from sensorPermissionService.classifySensorError
let isSensorRecoveryOpen = false;
let visionSnapshot = brushVisionTracker.getSnapshot();
let cadenceSamples = [];
let isMicActive = false;
let isMicScrubbing = false;

// Has the kid stopped brushing? Only asked while the camera or microphone works.
const STOP_AFTER_MS = { easy: 7000, medium: 5000, hard: 5000 };
const STOP_LASTS_MS = 9000;
let lastScrubTimestamp = 0;
let totalScrubHits = 0;
let battleLevel = 'medium';
let stopLimitMs = 5000;
let stoppedAtMs = 0;
let zonesWithStops = new Set();
let shieldUses = 0;

let isSimulationModeActive = false;

// Voice commands, and not hearing the battle's own voices as commands.
let battleSpeechRecognizer = null;
let isCompanionSpeakingNow = false;
let lastCompanionSpeechEndMs = 0;
let lastCompanionSpeechText = '';

export function getBattleTelemetryState() {
  return {
    isBattleRunning,
    isBattlePaused,
    battlePhase,
    secondsRemaining,
    totalDuration,
    sensorMode,
    isCameraActive,
    isMicActive,
    isMicScrubbing,
    isFallbackManualOverride,
    isAwaitingPreflight,
    isIntroPending: battleIntroPending,
    isEndingPlaying,
    sensorErrorKind: sensorErrorState?.kind || null,
    cameraError: cameraError ? { name: cameraError.name || 'Error', message: cameraError.message || '' } : null,
    visionSnapshot: { ...visionSnapshot },
    totalScrubHits,
    isBrushingStopped: stoppedAtMs > 0,
    battleLevel,
    duoMateId,
    golden: isGolden,
    blastCharge: engine?.g.blast ?? 0,
    shieldCharge: engine?.g.shield ?? 0,
    mintyShieldRemainingSec: engine?.g.up ?? 0
  };
}

// ================= Which villain =================

// Helper to check if a boss is visible to the active hero
function isBossVisibleToHero(boss, heroId) {
  if (!boss) return false;
  const target = boss.targetChildProfile;
  if (!target || target === 'all') return true;
  if (!heroId) return false;
  return String(target) === String(heroId);
}
// Helper to retrieve boss data
export function getBattleBoss(bossId) {
  const currentSelectedId = bossId || selectedBossId || (store.getSelectedBossId ? store.getSelectedBossId() : 'sugar_bandit');
  const activeHeroId = store.getState?.()?.selectedHero?.id || null;
  const parentBosses = (store.getParentCustomBosses ? store.getParentCustomBosses() : [])
    .filter(b => isBossVisibleToHero(b, activeHeroId));
  const foundCustom = parentBosses.find(b => b.id === currentSelectedId);
  if (foundCustom) {
    return {
      ...foundCustom,
      title: foundCustom.title || foundCustom.domain || 'Custom AR Villain',
      avatar: foundCustom.emoji || foundCustom.avatar || '👾',
      color: foundCustom.color || '#0284c7',
      accentBorder: foundCustom.accentBorder || 'border-cyan-500',
      gradient: foundCustom.gradient || 'from-cyan-950 via-slate-900 to-indigo-950',
      shieldName: foundCustom.shieldName || 'Biofilm Energy Shell',
      bombName: foundCustom.attackName || (foundCustom.attackType ? foundCustom.attackType.replace('_', ' ') : 'Sugar Slime Bomb'),
      trophyRelicId: foundCustom.trophyRelicId || 'trophy_sugar_bandit',
      rewardCoins: foundCustom.rewardCoins || 60,
      rewardXP: foundCustom.rewardXP || 120,
      rewardSparks: 20,
      cleansedTitle: `Friendly Cleansed ${foundCustom.name} 🌟`,
      // The length the parent picked when crafting this boss (null = household default).
      battleDurationSec: Number(foundCustom.battleDurationSec) || null,
      attackType: foundCustom.attackType || 'caramel_bomb'
    };
  }
  if (currentSelectedId === 'sugar_boss') {
    const bandit = HYGIENE_BOSSES.find(b => b.id === 'sugar_bandit') || HYGIENE_BOSSES[0];
    return {
      ...bandit,
      id: 'sugar_boss',
      title: 'Sugar Fortress Night Showdown',
      name: 'The Sugar Bandit King'
    };
  }
  const preset = HYGIENE_BOSSES.find(b => b.id === currentSelectedId && isBossVisibleToHero(b, activeHeroId));
  return preset || HYGIENE_BOSSES.find(b => isBossVisibleToHero(b, activeHeroId)) || HYGIENE_BOSSES[0];
}
// Resolve the current hero's equipped weapon and battle buff
export function getActiveCombatWeapon() {
  let weapon = null;
  if (typeof store.getEquippedHeroWeaponObject === 'function') {
    weapon = store.getEquippedHeroWeaponObject();
  } else if (typeof store.getEquippedHeroWeapon === 'function') {
    const raw = store.getEquippedHeroWeapon(true);
    if (typeof raw === 'object' && raw !== null) {
      weapon = raw;
    } else if (typeof raw === 'string') {
      weapon = (store.getState().digitalGear || []).find(g => g.id === raw) ||
               DIGITAL_REWARDS_CATALOG.find(g => g.id === raw) ||
               { id: raw, title: raw === 'laser_toothbrush' ? 'Laser Toothbrush Saber' : raw, icon: '⚔️' };
    }
  }

  const hero = store.getState().selectedHero;
  if (!weapon && hero) {
    const weaponId = hero.equippedWeapon ||
      (Array.isArray(hero.equippedGear) && hero.equippedGear.find(g =>
        g === 'laser_toothbrush' ||
        (store.getState().digitalGear || []).some(dg => dg.id === g) ||
        DIGITAL_REWARDS_CATALOG.some(c => c.id === g)
      )) ||
      (Array.isArray(hero.equippedGear) && hero.equippedGear[0]);
    if (weaponId) {
      weapon = (store.getState().digitalGear || []).find(g => g.id === weaponId) ||
               DIGITAL_REWARDS_CATALOG.find(g => g.id === weaponId) ||
               { id: weaponId, title: weaponId === 'laser_toothbrush' ? 'Laser Toothbrush Saber' : weaponId, icon: '⚔️' };
    }
  }

  if (weapon) {
    let multiplier = 1.3;
    if (weapon.id === 'laser_toothbrush' || weapon.title?.toLowerCase().includes('laser toothbrush')) {
      multiplier = 1.3;
    } else if (weapon.statBonusPercent !== undefined) {
      multiplier = 1.0 + (weapon.statBonusPercent / 100);
    } else if (typeof weapon.statBonus === 'string') {
      const match = weapon.statBonus.match(/\+(\d+)%/);
      if (match) multiplier = 1.0 + (parseInt(match[1]) / 100);
    }
    const icon = weapon.icon || (weapon.category === 'Weapons' || weapon.id?.includes('saber') || weapon.id?.includes('toothbrush') ? '⚔️' : '⚡');
    const title = weapon.title || weapon.name || 'Laser Toothbrush Saber';
    return { weapon: { ...weapon, title, icon }, multiplier, hasWeapon: true };
  }

  const inEquipped = Array.isArray(hero?.equippedGear) && hero.equippedGear.includes('laser_toothbrush');
  const inHeroInv = Array.isArray(hero?.inventory) && hero.inventory.includes('laser_toothbrush');
  if (inEquipped || inHeroInv) {
    return { weapon: { id: 'laser_toothbrush', title: 'Laser Toothbrush Saber', icon: '⚔️' }, multiplier: 1.3, hasWeapon: true };
  }
  return { weapon: null, multiplier: 1.0, hasWeapon: false };
}

/** Which of the drawn villains plays this one. A parent's own villain always gets the same one. */
export function getVillainIndex(bossId) {
  const own = VILLAINS.findIndex((v) => v.id === bossId);
  if (own >= 0) return own;
  if (bossId === 'sugar_boss') return 0;
  let sum = 0;
  for (const ch of String(bossId)) sum = (sum * 31 + ch.charCodeAt(0)) % 9973;
  return sum % VILLAINS.length;
}

function villainName(boss) {
  const index = getVillainIndex(boss.id);
  if (boss.id === 'sugar_boss') return 'Sugar Bandit King';
  return VILLAINS[index].id === boss.id ? VILLAINS[index].name : String(boss.name || 'villain').replace(/^The\s+/i, '');
}

/** The picture a parent gave their own villain, or ''. The fight still needs a drawn one. */
function villainPicture(boss) {
  if (boss.id === 'sugar_boss' || VILLAINS.some((v) => v.id === boss.id)) return '';
  return resolvePublicAssetUrl(safeImageUrl(boss.image));
}

/** The four pictures of a parent's painted villain, or none. */
function villainLooks(boss) {
  const looks = Array.isArray(boss?.looks) ? boss.looks.map((url) => resolvePublicAssetUrl(safeImageUrl(url))) : [];
  return looks.length === 4 && looks.every(Boolean) ? looks : null;
}

/** The picture of the kid's weapon, or '' for the toothbrush the warriors hold anyway. */
function weaponPicture() {
  const { weapon } = getActiveCombatWeapon();
  if (!weapon || weapon.id === 'laser_toothbrush') return '';
  return resolvePublicAssetUrl(safeImageUrl(weapon.assetUrl || weapon.image)) || '';
}

function listVillains() {
  const heroId = getActiveHeroId();
  const customs = (store.getParentCustomBosses ? store.getParentCustomBosses() : []) || [];
  const seen = new Set();
  // The catalog keeps copies of parents' villains, also after one was taken back on another device.
  const readyMade = HYGIENE_BOSSES.filter((b) => VILLAINS.some((v) => v.id === b?.id));
  return [...customs, ...readyMade]
    .filter((b) => b?.id && isBossVisibleToHero(b, heroId) && !seen.has(b.id) && seen.add(b.id))
    .map((b) => ({ id: b.id, name: villainName(b), pic: VILLAINS[getVillainIndex(b.id)].pic, own: villainPicture(b) }));
}

function isExplicitBoss() {
  return Boolean(
    hasExplicitBossSelection || store.state?.hasExplicitBossSelection || store.state?.selectedBossId === 'sugar_boss'
  );
}

// Every kid meets all the villains in a shuffled order before one comes back, unless a
// villain was picked on purpose. While a battle runs its villain never changes: a sync
// from another device may write store.state.selectedBossId at any time.
function chooseBoss() {
  if (isBattleRunning) return;
  if (isExplicitBoss()) {
    selectedBossId = store.getSelectedBossId ? store.getSelectedBossId() : store.state?.selectedBossId || selectedBossId;
    return;
  }
  if (!sessionRotatedBossId) {
    sessionRotatedBossId =
      typeof store.drawNextHygieneBossId === 'function'
        ? store.drawNextHygieneBossId(getActiveHeroId())
        : ROTATING_VILLAINS[Math.floor(Math.random() * ROTATING_VILLAINS.length)];
  }
  selectedBossId = sessionRotatedBossId;
  if (store.state) store.state.selectedBossId = selectedBossId;
}

function pickVillain(id) {
  if (!id || id === selectedBossId) return;
  hasExplicitBossSelection = true;
  sessionRotatedBossId = id;
  selectedBossId = id;
  if (store.state) store.state.selectedBossId = id;
  const col = store.getBossColosseumState?.();
  if (col) col.activeBossId = id;
  showVillain();
  if (!isBattleRunning) resetClock();
  syncHud();
}

function showVillain(silent = false) {
  if (!engine) return;
  const index = getVillainIndex(selectedBossId);
  const custom = VILLAINS[index].id !== selectedBossId && selectedBossId !== 'sugar_boss';
  engine.nameVillain(index, custom ? villainName(getBattleBoss(selectedBossId)) : null);
  engine.ownLooks(index, custom ? villainLooks(getBattleBoss(selectedBossId)) : null);
  engine.arm(weaponPicture());
  engine.setBoss(index, silent);
}

function resetClock() {
  battlePhase = shouldRunFlossBattle() ? 'floss' : 'brush';
  totalDuration = battlePhase === 'floss' ? 120 : getBattleDurationSec(getBattleBoss(selectedBossId));
  secondsRemaining = totalDuration;
}

// ================= Brush together =================
function listMates() {
  const heroId = getActiveHeroId();
  const kids = (store.state?.heroes || [])
    .filter((h) => h?.id && h.id !== heroId)
    .map((h) => ({ id: h.id, name: String(h.name || 'Hero'), short: String(h.name || 'Hero') }));
  return [...kids, { id: GUEST_MATE, name: 'A guest', short: 'a guest' }];
}
function getMateHero() {
  if (!duoMateId || duoMateId === GUEST_MATE) return null;
  return (store.state?.heroes || []).find((h) => h?.id === duoMateId) || null;
}
function setMate(id) {
  duoMateId = id;
  if (id) lastMateId = id;
  engine?.setState({ duo: Boolean(id), mate: listMates().find((x) => x.id === id)?.name || 'Friend' });
}

// ================= The song =================

function isBattleVideoEnabled() {
  return resolveSettingValue('battleVideoEnabled', store.getState()?.parentSettings || {}) !== false
    && getBattleVideoIds().length > 0;
}
// The songs the parent listed in the Parent Panel; the battle plays one at random.
function getBattleVideoIds() {
  return resolveBattleVideos(store.getState()?.parentSettings?.battleVideos).map((v) => v.id);
}

// The kid's own battle music (a shop item) is played by the site; the plain beat is the
// engine's. Either one only fills in while the song isn't playing.
function getEquippedMusic() {
  return getActiveHero()?.equippedGear?.music || null;
}
function isSongAudible() {
  return battleMediaController.isPipPlaying() && !battleMediaController.isMuted();
}
let isRhythmOn = false;
function syncBeat() {
  const song = isSongAudible();
  engine?.setState({ song, beat: soundChoices.beat && !getEquippedMusic() });
  const wanted = Boolean(
    getEquippedMusic() && soundChoices.beat && !song && isBattleRunning && !isHeld() && battlePhase === 'brush'
  );
  if (wanted === isRhythmOn) return;
  isRhythmOn = wanted;
  if (wanted) {
    Sound.setBattleMusicTrack?.(getEquippedMusic());
    Sound.startBattleRhythm();
  } else {
    Sound.stopBattleRhythm();
  }
}

function placeSongVideo() {
  if (typeof document === 'undefined') return;
  const root = document.getElementById('battle-video-pip-root');
  const canvas = document.getElementById('battle-webgl-canvas');
  const rect = canvas?.getBoundingClientRect?.();
  if (!root || !rect || !(rect.width > 0)) return;
  root.classList?.add('battle-song');
  root.classList?.toggle('is-away', isBattleOptionsOpen || !battleMediaController.isMusicEnabled());
  const layout = battleLayout(rect.width, rect.height);
  const unit = rect.width / layout.W;
  const [x, y, w, h] = battleIntroPending ? layout.songBig : layout.songSmall;
  // On a phone the buttons at the top are taller than the drawing leaves room for.
  const bar = battleIntroPending ? null : document.getElementById('battle-top-hud')?.getBoundingClientRect?.();
  const top = Math.max(rect.top + y * unit, bar?.height > 0 ? bar.bottom + 6 : 0);
  root.style.right = 'auto';
  root.style.left = `${Math.round(rect.left + x * unit)}px`;
  root.style.top = `${Math.round(top)}px`;
  root.style.width = `${Math.round(w * unit)}px`;
  root.style.height = `${Math.round(h * unit)}px`;
}

function getBattleVideoIntroDelayMs() {
  if (typeof window !== 'undefined' && window.location?.search) {
    const raw = new URLSearchParams(window.location.search).get('battleVideoDelay');
    if (raw !== null) {
      const override = parseFloat(raw);
      if (Number.isFinite(override) && override >= 0) return override * 1000;
    }
  }
  const delaySec = resolveSettingValue('battleVideoIntroDelaySec', store.getState()?.parentSettings || {});
  const safeSec = Number.isFinite(delaySec) && delaySec >= 0 ? delaySec : DEFAULT_BATTLE_VIDEO_INTRO_DELAY_SEC;
  return safeSec * 1000;
}
function clearBattleIntroTimers() {
  if (battleIntroTimeoutId) {
    clearTimeout(battleIntroTimeoutId);
    battleIntroTimeoutId = null;
  }
  if (battleIntroCountdownTimeoutId) {
    clearTimeout(battleIntroCountdownTimeoutId);
    battleIntroCountdownTimeoutId = null;
  }
  battleIntroRemainingSec = 0;
}
function scheduleBattleIntroCountdownTick() {
  if (battleIntroCountdownTimeoutId) {
    clearTimeout(battleIntroCountdownTimeoutId);
    battleIntroCountdownTimeoutId = null;
  }
  if (!battleIntroPending || battleIntroRemainingSec <= 1) return;
  battleIntroCountdownTimeoutId = setTimeout(() => {
    battleIntroCountdownTimeoutId = null;
    if (!battleIntroPending) return;
    battleIntroRemainingSec = Math.max(1, battleIntroRemainingSec - 1);
    engine?.setState({ vid: battleIntroRemainingSec });
    syncHud();
    if (battleIntroRemainingSec > 1) {
      scheduleBattleIntroCountdownTick();
    }
  }, 1000);
}
function skipBattleVideoIntro() {
  if (!battleIntroPending) return;
  const opts = pendingBattleLaunchOpts || {};
  clearBattleIntroTimers();
  battleIntroPending = false;
  pendingBattleLaunchOpts = null;
  startBattle(opts);
}
function cancelBattleIntroTimer() {
  clearBattleIntroTimers();
  battleIntroPending = false;
  pendingBattleLaunchOpts = null;
}
function cancelBattleIntro() {
  cancelBattleIntroTimer();
  battleMediaController.teardown();
}

function mountSong(onFallback) {
  battleMediaController.mountPip({
    videoIds: getBattleVideoIds(),
    onPosition: placeSongVideo,
    onFallback,
    onChange: syncBeat
  });
}

// From the ready panel (or a parent's practice battle): the song first, then the battle.
// Calls while the song is already counting down do nothing.
function scheduleBattleLaunch(opts = {}) {
  if (battleIntroPending) return;
  isAwaitingPreflight = false;
  isPickingVillain = false;
  prepareEngine();
  if (!isBattleVideoEnabled()) {
    battleMediaController.teardown();
    startBattle(opts);
    return;
  }
  // No song (offline, blocked): don't keep the kid waiting for it.
  const handleNoSong = () => {
    const wasPending = battleIntroPending;
    const launchOpts = pendingBattleLaunchOpts || opts;
    cancelBattleIntroTimer();
    if (wasPending && !isBattleRunning) startBattle(launchOpts);
  };
  const delayMs = getBattleVideoIntroDelayMs();
  if (delayMs <= 0) {
    mountSong(handleNoSong);
    startBattle(opts);
    return;
  }
  pendingBattleLaunchOpts = opts;
  battleIntroPending = true;
  battleIntroTotalSec = Math.ceil(delayMs / 1000);
  battleIntroRemainingSec = battleIntroTotalSec;
  engine?.setState({ view: 'song', vid: battleIntroRemainingSec });
  battleIntroTimeoutId = setTimeout(() => {
    const launchOpts = pendingBattleLaunchOpts || opts;
    cancelBattleIntroTimer();
    startBattle(launchOpts);
  }, delayMs);
  mountSong(handleNoSong);
  scheduleBattleIntroCountdownTick();
  syncHud();
}

// ================= The engine =================
function handleEngineSpeech(line) {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  const tell = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));
  if (!line) {
    tell('companion-speech-end', { text: lastCompanionSpeechText });
    tell('battle-hype-end', {});
    return;
  }
  if (line.recorded) {
    tell('companion-speech-start', { text: line.text });
    tell('battle-hype-start', { line: line.text });
  } else if (line.failed && line.who === 'rex' && isBattleRunning && soundChoices.voice) {
    // The recorded voices couldn't load (offline): Rex still talks, with the device's voice.
    speakCompanion(line.text);
  }
}

function ensureEngine() {
  if (engine || typeof document === 'undefined') return engine;
  const hero = getActiveHero();
  engine = createBattleEngine({
    state: { ...soundChoices, boss: getVillainIndex(selectedBossId), hero: hero?.name || 'Hero' },
    level: getBattleLevel(hero),
    muted: () => Sound.isMuted(),
    onSpeak: handleEngineSpeech,
    onPartyOver: finishEnding,
    onFrame: handleEngineFrame
  });
  showVillain(true);
  if (duoMateId) setMate(duoMateId);
  return engine;
}

function dropEngine() {
  battleCanvasCleanup?.();
  battleCanvasCleanup = null;
  engine?.destroy();
  engine = null;
  engineCanvas = null;
}

// Settle what depends on who brushes and when: the harder kid's level, and whether
// today's villain is golden (only when this brush still pays).
function prepareEngine() {
  const hero = getActiveHero();
  battleLevel = getBattleLevel(hero, getMateHero());
  const slot = getBrushSlot(store, selectedBossId);
  isGolden = Boolean(
    hero && !isSimulationModeActive && !isBrushPaidToday(store, hero.id, slot) && isGoldenBattle(store, slot)
  );
  engine?.prepare({
    level: battleLevel,
    golden: isGolden,
    shieldBonus: store.getMintyShieldUpgradeBonusSec?.(hero?.id) || 0
  });
}

function handleEngineFrame() {
  const now = Date.now();
  if (now - hudPatchedAt < 90) return;
  hudPatchedAt = now;
  syncHud();
}

const isHeld = () => isBattlePaused || isBattleOptionsOpen;

function getScreen() {
  const col = store.getBossColosseumState ? store.getBossColosseumState() : {};
  if (isEndingPlaying) return 'ending';
  if (col.isVictoryModalOpen) return 'win';
  if (col.isDefeatModalOpen) return 'away';
  if (isBattleRunning) return 'play';
  if (battleIntroPending) return 'song';
  return sensorErrorState && isAwaitingPreflight ? 'off' : 'ready';
}

// ================= What the buttons and panels show =================
function getOffCopy() {
  const copy = sensorErrorState || {};
  const denied = copy.kind === 'denied';
  return {
    title: denied ? 'The camera is off' : copy.title || 'The camera is off',
    text: denied
      ? 'Ask a grown-up to turn it on. Or play without it. You win just the same!'
      : copy.message || 'You can play without it. You win just the same!',
    steps: Array.isArray(copy.steps) ? copy.steps : [],
    canRetry: copy.canRetry !== false
  };
}

function getStreakNews(reward) {
  const days = Number(reward.brushStreakCount) || 0;
  if (!reward.paid || days < 1) return null;
  const title = days === 1 ? 'Day 1 of a new streak' : `${days} days in a row`;
  if (reward.dailyStreakMilestoneHit) return { title, text: `${reward.dailyStreakMilestoneBonusCoins} bonus coins!` };
  const next = Object.keys(BRUSH_STREAK_BONUSES).map(Number).find((n) => n > days);
  if (!next) return { title, text: 'What a brushing hero!' };
  const more = next - days;
  return { title, text: `${more} more ${more === 1 ? 'day' : 'days'} for ${BRUSH_STREAK_BONUSES[next]} bonus coins` };
}

function getNextStep() {
  const { targetView } = resolveBattleReturnContext();
  if (targetView === 'bedtime_story' || (targetView === 'dashboard' && isNighttimeBattle() && !isGuestPreviewSession(store.getState())))
    return { id: 'colosseum-return-bedtime-btn', icon: 'moon', text: 'Next: story time', view: 'bedtime_story' };
  if (targetView === 'quest_map' || targetView === 'adventures_map')
    return { id: 'colosseum-return-map-btn', icon: 'next', text: 'Back to the map', view: targetView };
  return { id: 'colosseum-return-quests-btn', icon: 'next', text: getBackLabel(), view: targetView };
}

function getBackLabel() {
  const { targetView } = resolveBattleReturnContext();
  return (
    {
      dance_party: 'Back to the arcade',
      quest_map: 'Back to the map',
      adventures_map: 'Back to the map',
      bedtime_story: 'Back to bedtime',
      hero_hq: 'Back to Hero HQ',
      dashboard: 'Back to quests'
    }[targetView] || 'Go back'
  );
}

function getWinModel() {
  const col = store.getBossColosseumState ? store.getBossColosseumState() : {};
  const boss = getBattleBoss(selectedBossId);
  const reward = col.victoryReward || {
    bossId: boss.id,
    coins: boss.rewardCoins || 50,
    xp: boss.rewardXP || 75,
    sparks: boss.rewardSparks || 15,
    paid: true
  };
  // The villain that was beaten, not whatever is picked by now.
  const won = getBattleBoss(reward.bossId || boss.id);
  const villain = VILLAINS[getVillainIndex(won.id)];
  const kidId = getActiveHeroId();
  const mate = finishedBattle?.mate || null;
  const trophy = `${villain.trophy}${reward.goldenBonusCoins ? ' in gold' : ''}`;
  return {
    villain: villainName(won),
    own: villainPicture(won),
    trophy: reward.isNewTrophy === false ? trophy : `New: ${trophy}`,
    paid: reward.paid !== false,
    coins: Number(reward.coins) || 0,
    xp: Number(reward.xp) || 0,
    sparks: Number(reward.sparks) || 0,
    points: Number(reward.points) || 0,
    goldenCoins: Number(reward.goldenBonusCoins) || 0,
    streak: getStreakNews(reward),
    badges: DENTAL_BADGES.filter((b) => (reward.newlyAwardedBadges || []).includes(b.id)).map((b) => b.title || b.name),
    mate,
    level: finishedBattle?.level || null,
    rinse: Boolean(kidId && store.isHygieneReminderActive?.(kidId, 'mouthwash')),
    rinsed: Boolean(kidId && store.hasAcknowledgedHygieneReminderToday?.(kidId, 'mouthwash')),
    next: getNextStep()
  };
}

function getHudModel() {
  const screen = getScreen();
  const g = engine?.g || {};
  const boss = getBattleBoss(selectedBossId);
  const model = {
    screen,
    back: getBackLabel(),
    villain: { index: getVillainIndex(boss.id), name: villainName(boss) },
    phase: battlePhase,
    total: totalDuration,
    sec: secondsRemaining,
    hp: g.boss?.hp ?? secondsRemaining / (totalDuration || 1),
    gold: isGolden,
    paused: isBattlePaused,
    optionsOpen: isBattleOptionsOpen,
    brushing: stoppedAtMs === 0,
    caption: engine?.caption() || '',
    blast: Math.min(100, g.blast || 0),
    shield: Math.min(100, g.shield || 0),
    shieldUp: g.up || 0,
    shieldFor: 5 + (store.getMintyShieldUpgradeBonusSec?.(getActiveHeroId()) || 0),
    combo: g.combo || 0,
    star: g.star || 0,
    starGot: g.starGot || 0,
    vid: battleIntroRemainingSec,
    vidTotal: battleIntroTotalSec
  };
  if (screen === 'ready') {
    const mates = listMates();
    Object.assign(model, {
      hasCamera: sensorPermissionService.isMediaDevicesSupported(),
      floss: battlePhase === 'floss',
      cheer: formatInterestEncouragement(getActiveHero(), 'battle', store.state?.parentSettings),
      pick: isPickingVillain,
      duo: Boolean(duoMateId),
      mates,
      mateId: duoMateId || lastMateId || mates[0].id,
      heroName: getActiveHero()?.name || 'You'
    });
  }
  if (screen === 'off') model.off = getOffCopy();
  if ((screen === 'ready' && isPickingVillain) || (screen === 'play' && isBattleOptionsOpen))
    model.villains = listVillains().map((v) => ({ ...v, on: v.id === selectedBossId }));
  if (screen === 'play' && isBattleOptionsOpen)
    model.options = {
      ...soundChoices,
      song: isBattleVideoEnabled() ? battleMediaController.isMusicEnabled() : null,
      camera: sensorPermissionService.isMediaDevicesSupported() ? isCameraWanted() : null,
      front: cameraFacingMode === 'user'
    };
  if (screen === 'win') model.win = getWinModel();
  if (screen === 'song' || screen === 'play') model.songVolume = battleMediaController.getVolume();
  return model;
}

function syncHud() {
  if (typeof document === 'undefined') return;
  const hud = document.getElementById('battle-hud');
  if (!hud) return;
  const model = getHudModel();
  const key = battleHudKey(model);
  if (key !== hudKey) {
    hudKey = key;
    const focused = document.activeElement?.id || '';
    const hadFocus = Boolean(focused && hud.contains?.(document.activeElement));
    const wasScreen = hud.dataset.screen;
    const screen = `${model.screen}${model.optionsOpen ? '-options' : ''}`;
    hud.dataset.screen = screen;
    hud.innerHTML = battleHudHtml(model);
    bindHud(model);
    const again = hadFocus ? document.getElementById(focused) : null;
    if (again) again.focus?.({ preventScroll: true });
    else if (wasScreen && wasScreen !== screen) hud.querySelector?.('h2')?.focus?.({ preventScroll: true });
    placeSongVideo();
  }
  patchBattleHud(model);
  syncStage();
}

let stageUnit = '';
function syncStage() {
  const stage = document.getElementById('battle-stage');
  const canvas = document.getElementById('battle-webgl-canvas');
  const rect = canvas?.getBoundingClientRect?.();
  if (!stage?.style?.setProperty || !rect || !(rect.width > 0)) return;
  // The app's header is not the same height on every screen.
  const above = Math.round(rect.top + (window.scrollY || 0));
  if (above > 0 && above < 160) stage.style.setProperty('--above', `${above}px`);
  const layout = battleLayout(rect.width, rect.height);
  const unit = `${(rect.width / layout.W).toFixed(4)}px`;
  const next = `${unit}|${rect.height}`;
  if (next === stageUnit && stage.dataset.shape) return;
  stageUnit = next;
  stage.dataset.shape = layout.wide ? 'wide' : 'tall';
  stage.style.setProperty('--u', unit);
  stage.style.setProperty('--song-end', String(layout.songBig[1] + layout.songBig[3]));
  placeSongVideo();
}

const onClick = (id, handler) => {
  const node = document.getElementById(id);
  if (node) node.addEventListener('click', handler);
};

function bindSongVolume() {
  const slider = document.getElementById('battle-song-volume');
  slider?.addEventListener?.('input', () => {
    battleMediaController.setVolume(slider.value);
    patchSongVolume(battleMediaController.getVolume());
  });
}

function bindHud(model) {
  bindSongVolume();
  onClick('battle-quit-btn', quitBattle);
  if (model.screen === 'ready' || model.screen === 'off') {
    onClick('battle-preflight-enable-btn', () => {
      engine?.wake();
      requestPreflightSensors();
    });
    onClick('battle-preflight-fallback-btn', () => {
      engine?.wake();
      preflightCheckToken++;
      sensorErrorState = null;
      scheduleBattleLaunch({ manualMode: true });
    });
    onClick('battle-pick-villain-btn', () => {
      engine?.wake();
      isPickingVillain = !isPickingVillain;
      syncHud();
    });
    onClick('battle-duo-btn', () => {
      engine?.wake();
      const turnOn = !duoMateId;
      setMate(turnOn ? model.mateId : null);
      if (turnOn) engine?.say('rex', 'duo', 3);
      syncHud();
    });
    document.querySelectorAll('.battle-mate-btn').forEach((btn) =>
      btn.addEventListener('click', () => {
        setMate(btn.getAttribute('data-mate-id'));
        syncHud();
      })
    );
  }
  if (model.screen === 'song')
    onClick('battle-skip-intro-btn', () => {
      engine?.wake();
      skipBattleVideoIntro();
    });
  if (model.villains)
    document.querySelectorAll('.villain-switch-btn').forEach((btn) =>
      btn.addEventListener('click', () => {
        engine?.wake();
        pickVillain(btn.getAttribute('data-villain-id'));
      })
    );
  if (model.screen === 'play') bindPlayButtons();
  if (model.screen === 'win') bindWinPanel(model);
  if (model.screen === 'away') bindAwayPanel();
}

function bindPlayButtons() {
  onClick('battle-options-toggle-btn', () => setBattleOptionsOpen(true));
  onClick('battle-options-close-btn', () => setBattleOptionsOpen(false));
  onClick('battle-pause-btn', () => setBattlePaused(!isBattlePaused));
  onClick('supernova-blast-btn', () => useBlast());
  onClick('minty-shield-btn', () => activateMintyShield());
  onClick('battle-done-floss-btn', advanceToBrushPhase);
  onClick('rhythm-toggle-btn', () => {
    battleMediaController.toggleMusic();
    syncBeat();
    placeSongVideo();
    syncHud();
  });
  onClick('battle-voices-btn', () => {
    setSoundChoice('voice', (soundChoices.voice + 2) % 3);
    syncHud();
  });
  onClick('battle-sounds-btn', () => {
    setSoundChoice('loud', (soundChoices.loud + 2) % 3);
    syncHud();
  });
  onClick('battle-beat-btn', () => {
    setSoundChoice('beat', !soundChoices.beat);
    syncBeat();
    syncHud();
  });
  onClick('vision-fallback-toggle-btn', toggleCamera);
  onClick('camera-flip-btn', async () => {
    await flipCamera();
    syncHud();
  });
}

const isCameraWanted = () => isCameraActive || (sensorMode === 'initializing' && !isFallbackManualOverride);

async function toggleCamera() {
  if (isCameraWanted()) {
    isFallbackManualOverride = true;
    isSensorRecoveryOpen = false;
    stopSensors();
    activateFallbackMode();
  } else {
    isFallbackManualOverride = false;
    sensorMode = 'initializing';
    await initSensors();
  }
  syncHud();
}

function setBattleOptionsOpen(open) {
  isBattleOptionsOpen = Boolean(open);
  engine?.setState({ opt: isBattleOptionsOpen });
  if (!isBattleOptionsOpen) holdBrushingWatch();
  syncBeat();
  placeSongVideo();
  syncHud();
  if (typeof document === 'undefined') return;
  document.getElementById(isBattleOptionsOpen ? 'battle-options-close-btn' : 'battle-options-toggle-btn')?.focus?.();
}

function setBattlePaused(paused) {
  if (!isBattleRunning) return;
  isBattlePaused = Boolean(paused);
  engine?.setState({ run: !isBattlePaused });
  if (isBattlePaused) {
    engine?.stopVoice();
  } else {
    holdBrushingWatch();
  }
  battleMediaController.hold(isBattlePaused);
  syncBeat();
  syncHud();
}

// ================= Camera trouble during the battle =================

function renderBattleSensorRecoveryHtml() {
  const copy = sensorErrorState || sensorPermissionService.getSensorErrorCopy('denied', 'Camera');
  return renderPermissionPrimerCard({
    id: 'battle-sensor-recovery-card',
    mode: copy.kind,
    badgeIcon: 'shield',
    title: copy.title,
    description: copy.steps && copy.steps.length > 0 ? '' : copy.message,
    steps: copy.steps || [],
    compact: true,
    primaryAction: copy.canRetry
      ? {
          id: 'battle-recovery-retry-btn',
          label: 'Try Camera Again',
          icon: 'refresh'
        }
      : null,
    secondaryAction: {
      id: 'battle-recovery-dismiss-btn',
      label: 'Play without it',
      icon: 'play_arrow'
    }
  });
}
function updateSensorRecoveryPanel() {
  if (typeof document === 'undefined') return;
  const panel = document.getElementById('battle-sensor-recovery-panel');
  if (!panel) return;

  if (isSensorRecoveryOpen && sensorErrorState && !isAwaitingPreflight && !isCameraActive) {
    panel.classList.remove('hidden');
    panel.innerHTML = renderBattleSensorRecoveryHtml();
    bindSensorRecoveryEvents();
  } else {
    panel.classList.add('hidden');
    panel.innerHTML = '';
  }
}
function bindSensorRecoveryEvents() {
  if (typeof document === 'undefined') return;
  const retryBtn = document.getElementById('battle-recovery-retry-btn');
  if (retryBtn) {
    retryBtn.addEventListener('click', async () => {
      if (typeof Sound?.tap === 'function') Sound.tap();
      isFallbackManualOverride = false;
      sensorMode = 'initializing';
      await initSensors();
      syncHud();
    });
  }
  const dismissBtn = document.getElementById('battle-recovery-dismiss-btn');
  if (dismissBtn) {
    dismissBtn.addEventListener('click', () => {
      if (typeof Sound?.tap === 'function') Sound.tap();
      isSensorRecoveryOpen = false;
      updateSensorRecoveryPanel();
    });
  }
}
async function requestPreflightSensors() {
  const token = ++preflightCheckToken;
  const { stream, error, classification } = await sensorPermissionService.requestCamera(
    {
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: cameraFacingMode },
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false
      }
    },
    'Camera'
  );

  if (token !== preflightCheckToken) {
    stopStreamTracks(stream);
    return;
  }

  if (stream) {
    videoStream = stream;
    cameraError = null;
    sensorErrorState = null;
    isSensorRecoveryOpen = false;
    scheduleBattleLaunch();
    return;
  }

  // Say why, and let the kid play without it. Never ask again on our own.
  cameraError = error || { name: 'NotAllowedError', message: 'Camera unavailable' };
  sensorErrorState = classification || sensorPermissionService.classifySensorError(error, 'Camera');
  isAwaitingPreflight = true;
  syncHud();
}
function stopStreamTracks(stream) {
  if (stream && typeof stream.getTracks === 'function') {
    stream.getTracks().forEach(t => {
      try { t.stop(); } catch (err) { ignoreExpectedError('battle camera MediaStreamTrack already stopped', err); }
    });
  }
}
// Guards against overlapping recovery attempts if multiple tracks on the same
// stream end around the same time (e.g. the OS revokes camera+mic together).
let isRecoveringDeadStream = false;
// One automatic re-acquisition per battle: a device that keeps dropping (or a
// browser that hands back a stream whose tracks end at once) must not turn
// into an endless getUserMedia loop. Reset in startBattle().
const MAX_BATTLE_STREAM_RECOVERIES = 1;
let battleStreamRecoveryCount = 0;
// A track's `ended` event only fires when it stops for a reason outside the
// app's control (device unplugged/reclaimed, OS revokes permission mid-use,
// hardware fault) -- never as a result of our own `track.stop()` calls during
// normal teardown (quit/victory/navigate-away) -- so this only reacts to a
// genuinely unexpected loss of the active camera/mic stream mid-battle.
// Before this, `startOpticalMotionTracker()` would just silently stop seeing
// fresh frames with no detection or recovery attempt.
function handleBattleStreamTrackEnded() {
  if (isRecoveringDeadStream) return;
  if (!isBattleRunning || isBattlePaused || isFallbackManualOverride) return;
  if (battleStreamRecoveryCount >= MAX_BATTLE_STREAM_RECOVERIES) {
    console.warn('A battle camera/mic track ended again; not retrying sensor recovery this battle.');
    return;
  }
  battleStreamRecoveryCount++;
  isRecoveringDeadStream = true;
  console.warn('A battle camera/mic track ended unexpectedly; attempting sensor recovery.');
  // A stream stays `active` while ANY of its tracks is live, so a dead video
  // track next to a live audio track would otherwise hit initSensors()'s
  // "reuse the existing stream" fast path and never re-acquire the camera.
  if (videoStream && typeof videoStream.getTracks === 'function'
      && videoStream.getTracks().some((t) => t && t.readyState === 'ended')) {
    stopStreamTracks(videoStream);
    videoStream = null;
  }
  Promise.resolve(initSensors()).finally(() => {
    isRecoveringDeadStream = false;
  });
}
function wireBattleStreamTrackEndedRecovery(stream) {
  if (!stream || typeof stream.getTracks !== 'function') return;
  stream.getTracks().forEach((t) => {
    t.onended = handleBattleStreamTrackEnded;
  });
}

function activateFallbackMode() {
  isCameraActive = false;
  isCameraMotionDetected = false;
  const micListening = isMicActive || brushAudioAnalyzer.isListening?.();
  sensorMode = micListening ? 'audio' : 'fallback';
  brushVisionTracker.setMode(sensorMode);
  visionSnapshot = brushVisionTracker.getSnapshot();
  updateSensorRecoveryPanel();
}

async function initSensors() {
  if (typeof document === 'undefined') return;
  const token = ++sensorInitToken;
  const isStaleInit = () => token !== sensorInitToken || !isBattleRunning || isFallbackManualOverride;
  const video = document.getElementById('ar-camera-feed');

  if (isFallbackManualOverride) {
    cameraError = null;
    activateFallbackMode();
    return;
  }

  if (videoStream && videoStream.active && typeof videoStream.getVideoTracks === 'function' && videoStream.getVideoTracks().length > 0) {
    if (video) {
      video.srcObject = videoStream;
      if (typeof video.play === 'function') video.play().catch((err) => ignoreExpectedError('battle AR video autoplay blocked or detached', err));
    }
    isCameraActive = true;
    cameraError = null;
    sensorErrorState = null;
    isSensorRecoveryOpen = false;
    sensorMode = 'vision';
    brushVisionTracker.setMode('vision');
    updateSensorRecoveryPanel();
    startOpticalMotionTracker();
    wireBattleStreamTrackEndedRecovery(videoStream);
    if (typeof videoStream.getAudioTracks === 'function' && videoStream.getAudioTracks().length > 0) {
      brushAudioAnalyzer.startListening(handleCadenceUpdate, videoStream).then((ok) => {
        if (!isStaleInit()) {
          isMicActive = Boolean(ok && brushAudioAnalyzer.isListening());
        }
      }).catch((err) => {
        reportError(err, { service: 'BattleView', op: 'startBrushAudioListening' });
      });
      initBattleVoiceRecognition();
    }
    return;
  }

  // Defensively stop any prior non-video stream (e.g. audioStream from 'audio' mode) before acquiring new sensors
  brushAudioAnalyzer.stopListening();
  if (videoStream) {
    stopStreamTracks(videoStream);
    videoStream = null;
  }
  isMicActive = false;
  isMicScrubbing = false;

  if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    cameraError = { name: 'Unsupported', message: 'navigator.mediaDevices.getUserMedia unavailable' };
    sensorErrorState = sensorPermissionService.getSensorErrorCopy('unsupported', 'Camera');
    activateFallbackMode();
    return;
  }

  sensorMode = 'initializing';
  updateSensorRecoveryPanel();

  let acquiredStream = null;
  let lastErr = null;
  let classifiedErr = null;

  // Step 1: Try atomic video + audio
  try {
    acquiredStream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: cameraFacingMode },
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false
      }
    });
  } catch (err) {
    lastErr = err;
    classifiedErr = sensorPermissionService.classifySensorError(err, 'Camera');
    console.warn('Atomic camera + mic failed:', err?.name || err);
  }
  if (isStaleInit()) {
    stopStreamTracks(acquiredStream);
    return;
  }

  // Short-circuit immediately on permission denial or busy hardware -- never
  // cascade into repeated getUserMedia prompts or SpeechRecognition requests.
  if (!acquiredStream && classifiedErr && (classifiedErr.kind === 'denied' || classifiedErr.kind === 'busy')) {
    if (classifiedErr.kind === 'denied') {
      sensorPermissionService.recordDenial('camera');
      sensorPermissionService.recordDenial('microphone');
    }
    cameraError = lastErr;
    sensorErrorState = classifiedErr;
    isSensorRecoveryOpen = true;
    isCameraActive = false;
    activateFallbackMode();
    return;
  }

  // Step 2: Try video-only with preferred facingMode
  if (!acquiredStream) {
    try {
      acquiredStream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: cameraFacingMode }
      });
      lastErr = null;
      classifiedErr = null;
    } catch (err) {
      lastErr = err;
      classifiedErr = sensorPermissionService.classifySensorError(err, 'Camera');
      console.warn('Video-only facingMode failed, checking generic video fallback:', err?.name || err);
    }
    if (isStaleInit()) {
      stopStreamTracks(acquiredStream);
      return;
    }
    if (!acquiredStream && classifiedErr && (classifiedErr.kind === 'denied' || classifiedErr.kind === 'busy')) {
      if (classifiedErr.kind === 'denied') {
        sensorPermissionService.recordDenial('camera');
      }
      cameraError = lastErr;
      sensorErrorState = classifiedErr;
      isSensorRecoveryOpen = true;
      isCameraActive = false;
      activateFallbackMode();
      return;
    }
  }

  // Step 3: If OverconstrainedError (or constraint mismatch), retry basic { video: true }
  if (!acquiredStream && lastErr && (lastErr.name === 'OverconstrainedError' || lastErr.name === 'ConstraintNotSatisfiedError')) {
    try {
      acquiredStream = await navigator.mediaDevices.getUserMedia({ video: true });
      lastErr = null;
      classifiedErr = null;
    } catch (err) {
      lastErr = err;
      classifiedErr = sensorPermissionService.classifySensorError(err, 'Camera');
    }
    if (isStaleInit()) {
      stopStreamTracks(acquiredStream);
      return;
    }
  }

  if (acquiredStream) {
    if (videoStream && videoStream !== acquiredStream) {
      brushAudioAnalyzer.stopListening();
      stopStreamTracks(videoStream);
    }
    videoStream = acquiredStream;
    isCameraActive = true;
    cameraError = null;
    sensorErrorState = null;
    isSensorRecoveryOpen = false;
    sensorMode = 'vision';
    sensorPermissionService.recordGrant('camera');
    brushVisionTracker.reset();
    brushVisionTracker.setMode('vision');

    const liveVideo = typeof document !== 'undefined' ? document.getElementById('ar-camera-feed') : video;
    if (liveVideo) {
      liveVideo.srcObject = acquiredStream;
      if (typeof liveVideo.play === 'function') liveVideo.play().catch((err) => ignoreExpectedError('battle AR live video autoplay blocked or detached', err));
    }
    updateSensorRecoveryPanel();
    startOpticalMotionTracker();
    wireBattleStreamTrackEndedRecovery(acquiredStream);

    const audioTracks = typeof acquiredStream.getAudioTracks === 'function' ? acquiredStream.getAudioTracks() : [];
    if (audioTracks.length > 0) {
      sensorPermissionService.recordGrant('microphone');
      brushAudioAnalyzer.startListening(handleCadenceUpdate, acquiredStream).then((ok) => {
        if (!isStaleInit()) {
          isMicActive = Boolean(ok && brushAudioAnalyzer.isListening());
        }
      }).catch((err) => {
        reportError(err, { service: 'BattleView', op: 'startBrushAudioListening' });
      });
      initBattleVoiceRecognition();
    }
    return;
  }

  // Step 4: Camera hardware unavailable (e.g. NotFoundError) — try audio-only mic, else explicit Non-Camera Fallback
  cameraError = lastErr || { name: 'NotAvailable', message: 'Camera unavailable' };
  sensorErrorState = classifiedErr || sensorPermissionService.classifySensorError(cameraError, 'Camera');
  isCameraActive = false;

  let audioStream = null;
  try {
    audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (isStaleInit()) {
      stopStreamTracks(audioStream);
      return;
    }
    const started = await brushAudioAnalyzer.startListening(handleCadenceUpdate, audioStream);
    if (isStaleInit()) {
      brushAudioAnalyzer.stopListening();
      stopStreamTracks(audioStream);
      return;
    }
    if (!started) {
      stopStreamTracks(audioStream);
      videoStream = null;
      isMicActive = false;
      isSensorRecoveryOpen = true;
      activateFallbackMode();
      return;
    }
    if (videoStream && videoStream !== audioStream) {
      stopStreamTracks(videoStream);
    }
    videoStream = audioStream;
    isMicActive = Boolean(brushAudioAnalyzer.isListening());
    sensorPermissionService.recordGrant('microphone');
    sensorMode = 'audio';
    brushVisionTracker.setMode('audio');
    updateSensorRecoveryPanel();
    wireBattleStreamTrackEndedRecovery(audioStream);
    initBattleVoiceRecognition();
  } catch (e) {
    stopStreamTracks(audioStream);
    if (isStaleInit()) return;
    const micErr = sensorPermissionService.classifySensorError(e, 'Microphone');
    if (micErr.kind === 'denied') {
      sensorPermissionService.recordDenial('microphone');
    }
    isSensorRecoveryOpen = true;
    console.warn('Microphone also unavailable; playing without them.');
    activateFallbackMode();
  }
}

function handleCadenceUpdate({ isScrubbing, cadenceScore }) {
  if (isHeld() || !isBattleRunning || battlePhase !== 'brush') return;
  isMicActive = typeof brushAudioAnalyzer.isListening === 'function' ? brushAudioAnalyzer.isListening() : true;
  isMicScrubbing = Boolean(isScrubbing);
  const cadence = Math.min(100, Math.round(cadenceScore * (getActiveCombatWeapon().multiplier || 1)));
  if (isMicScrubbing) {
    cadenceSamples.push(cadence);
    visionSnapshot = brushVisionTracker.recordAudioSignal(
      { isScrubbing: true, cadenceScore: cadence },
      getDentalQuadrant(secondsRemaining, totalDuration).id,
      Date.now()
    );
    noteBrushing();
  } else if (!isCameraMotionDetected) {
    visionSnapshot = brushVisionTracker.tickIdleCheck(Date.now());
  }
}

async function flipCamera() {
  const prevFacing = cameraFacingMode;
  cameraFacingMode = (cameraFacingMode === 'user') ? 'environment' : 'user';
  isFallbackManualOverride = false;
  stopSensors();
  const abortEpoch = sensorAbortEpoch;
  await initSensors();
  if (abortEpoch !== sensorAbortEpoch || !isBattleRunning || isFallbackManualOverride) return;
  if (!isCameraActive && prevFacing === 'user') {
    cameraFacingMode = 'user';
    stopSensors();
    await initSensors();
  }
}
// Tab-backgrounding handling: browsers throttle or fully suspend
// setInterval-driven timers (and can pause camera/mic tracks) in a hidden
// tab/backgrounded PWA, so the 1 Hz battle loop quietly runs *long* in real
// time rather than on schedule, and sensors can go dead with no detection.
// Rather than rearchitect the whole per-tick loop around a wall-clock
// deadline (touching every zone/mini-challenge/shield tick side effect),
// this corrects the countdown's drift and re-primes sensors specifically at
// the foreground/background transition, which is where the problem occurs.
let wasBattleHiddenAtMs = 0;
let secondsRemainingWhenHidden = 0;
let battlePhaseWhenHidden = null;
let isBattleVisibilityListenerAttached = false;
function handleBattleVisibilityChange() {
  if (typeof document === 'undefined') return;
  if (document.hidden) {
    wasBattleHiddenAtMs = Date.now();
    secondsRemainingWhenHidden = secondsRemaining;
    battlePhaseWhenHidden = battlePhase;
    return;
  }
  const hiddenSinceMs = wasBattleHiddenAtMs;
  wasBattleHiddenAtMs = 0;
  if (!hiddenSinceMs || !isBattleRunning || isHeld() || isConcludingVictory) return;

  const hiddenForMs = Date.now() - hiddenSinceMs;
  if (hiddenForMs < 2000) return; // negligible; the 1 Hz loop already covers this

  // Hidden-tab timers are throttled, not always frozen: the 1 Hz loop may have
  // run some (or all) of its ticks while hidden. Only take away the seconds it
  // missed, measured against where the countdown stood when the tab hid, so
  // ticks that did run are not subtracted twice. If the phase changed while
  // hidden (floss -> brush), the snapshot no longer applies.
  if (battlePhaseWhenHidden !== battlePhase) {
    if (!isFallbackManualOverride) initSensors();
    return;
  }
  const expectedRemaining = secondsRemainingWhenHidden - Math.floor(hiddenForMs / 1000);
  if (expectedRemaining >= secondsRemaining) {
    if (!isFallbackManualOverride) initSensors();
    return;
  }
  secondsRemaining = Math.max(0, expectedRemaining);
  holdBrushingWatch();
  if (secondsRemaining <= 0) {
    if (battlePhase === 'floss') {
      advanceToBrushPhase();
    } else {
      concludeVictory();
      return;
    }
  }

  // Camera/mic/voice are commonly suspended by the OS while backgrounded;
  // re-acquire so the kid isn't silently stuck on auto-assist with no
  // explanation of why brushing input stopped registering.
  if (!isFallbackManualOverride) {
    initSensors();
  }
}
function attachBattleVisibilityListener() {
  if (isBattleVisibilityListenerAttached || typeof document === 'undefined') return;
  document.addEventListener('visibilitychange', handleBattleVisibilityChange);
  isBattleVisibilityListenerAttached = true;
}
function detachBattleVisibilityListener() {
  if (!isBattleVisibilityListenerAttached || typeof document === 'undefined') return;
  document.removeEventListener('visibilitychange', handleBattleVisibilityChange);
  isBattleVisibilityListenerAttached = false;
  wasBattleHiddenAtMs = 0;
  battlePhaseWhenHidden = null;
}
function stopSensors() {
  sensorInitToken++;
  sensorAbortEpoch++;
  stopBattleVoiceRecognition();
  brushAudioAnalyzer.stopListening();
  if (videoStream) {
    stopStreamTracks(videoStream);
    videoStream = null;
  }
  isCameraActive = false;
  isMicActive = false;
  isMicScrubbing = false;
  if (motionCheckInterval) {
    clearInterval(motionCheckInterval);
    motionCheckInterval = null;
  }
  isCameraMotionDetected = false;
  brushVisionTracker.reset();
  visionSnapshot = brushVisionTracker.getSnapshot();
}
function normalizeSpeechPhrase(str) {
  return String(str || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}
function attachCompanionSpeechGateListeners() {
  if (typeof window === 'undefined') return;
  if (window._battleCompanionSpeechStartHandler) {
    window.removeEventListener('companion-speech-start', window._battleCompanionSpeechStartHandler);
  }
  if (window._battleCompanionSpeechEndHandler) {
    window.removeEventListener('companion-speech-end', window._battleCompanionSpeechEndHandler);
  }
  window._battleCompanionSpeechStartHandler = (e) => {
    isCompanionSpeakingNow = true;
    const txt = e?.detail?.text || '';
    if (txt) lastCompanionSpeechText = String(txt);
  };
  window._battleCompanionSpeechEndHandler = (e) => {
    isCompanionSpeakingNow = false;
    lastCompanionSpeechEndMs = Date.now();
    const txt = e?.detail?.text || '';
    if (txt) lastCompanionSpeechText = String(txt);
  };
  window.addEventListener('companion-speech-start', window._battleCompanionSpeechStartHandler);
  window.addEventListener('companion-speech-end', window._battleCompanionSpeechEndHandler);
}
function isVoiceCommandEchoGated(transcript) {
  const now = Date.now();
  if (isCompanionSpeakingNow) return true;
  if (typeof window !== 'undefined' && window.speechSynthesis && window.speechSynthesis.speaking) return true;
  if (lastCompanionSpeechEndMs > 0 && (now - lastCompanionSpeechEndMs) < 350) return true;

  const normTranscript = normalizeSpeechPhrase(transcript);
  if (!normTranscript) return true;
  const normRecent = normalizeSpeechPhrase(lastCompanionSpeechText);
  if (normRecent && normTranscript.length >= 12 && (normRecent.includes(normTranscript) || normTranscript.includes(normRecent))) {
    return true;
  }
  if (normRecent && normTranscript === normRecent && normTranscript !== 'blast' && normTranscript !== 'shield up') {
    return true;
  }
  return false;
}
function handleBattleVoiceTranscript(rawText) {
  if (!isBattleRunning || isHeld() || battlePhase !== 'brush') return false;
  const text = String(rawText || '').trim();
  if (!text) return false;
  if (isVoiceCommandEchoGated(text)) return false;

  const norm = normalizeSpeechPhrase(text);
  if (!norm) return false;

  if (/\bshield\s+up\b|\bshield\b/.test(norm)) {
    return activateMintyShield();
  }
  if (/\bblast\b|\bminty\s+fresh\s+blast\b|\bfoam\s+blast\b/.test(norm)) {
    return useBlast();
  }
  return false;
}
// Restart policy for the battle speech recognizer (see rec.onend below). A
// recognizer that ends almost immediately (offline 'network' error, missing
// mic 'audio-capture', a browser that refuses continuous mode) would
// otherwise be recreated in a tight loop, so restarts are delayed, backed off
// and stop after a few consecutive quick failures.
const BATTLE_VOICE_RESTART_BASE_MS = 500;
const BATTLE_VOICE_QUICK_END_MS = 3000;
const BATTLE_VOICE_MAX_QUICK_RESTARTS = 4;
let battleVoiceQuickRestartCount = 0;
let battleVoiceRestartTimer = null;
function initBattleVoiceRecognition() {
  stopBattleVoiceRecognition();
  if (isFallbackManualOverride) return null;
  if (sensorErrorState?.kind === 'denied') return null;
  if (sensorPermissionService.getCachedState('microphone') === 'denied') return null;
  attachCompanionSpeechGateListeners();
  if (typeof window === 'undefined') return null;
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (typeof SpeechRec !== 'function') return null;

  try {
    const rec = new SpeechRec();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-US';
    const startedAtMs = Date.now();
    rec.onresult = (event) => {
      if (!event || !event.results) return;
      battleVoiceQuickRestartCount = 0;
      const startIdx = typeof event.resultIndex === 'number' ? event.resultIndex : 0;
      for (let i = startIdx; i < event.results.length; i++) {
        const resItem = event.results[i];
        const alt = resItem && resItem[0];
        const transcript = alt?.transcript || '';
        if (transcript) {
          handleBattleVoiceTranscript(transcript);
        }
      }
    };
    rec.onerror = (event) => {
      const classified = sensorPermissionService.classifySensorError(event?.error || event, 'Microphone');
      if (classified.kind === 'denied') {
        sensorPermissionService.recordDenial('microphone');
        stopBattleVoiceRecognition();
      }
    };
    // Chrome stops a `continuous: true` recognizer on its own after a period
    // of silence (and on some non-fatal errors), with no further events.
    // Without restarting it here, voice commands ("shield up", "blast") would
    // silently go dead for the rest of the battle. `battleSpeechRecognizer`
    // is only reassigned to a different instance (or null) by an intentional
    // stop/replace, so comparing identity here is enough to skip restarting
    // one that was deliberately stopped (e.g. on mic denial, above).
    // Restarting is allowed while paused: transcripts are ignored while
    // paused, and otherwise voice would stay dead after the battle resumes.
    rec.onend = () => {
      if (battleSpeechRecognizer !== rec) return;
      battleSpeechRecognizer = null;
      if (!isBattleRunning || isFallbackManualOverride) return;
      if (Date.now() - startedAtMs < BATTLE_VOICE_QUICK_END_MS) {
        battleVoiceQuickRestartCount++;
      } else {
        battleVoiceQuickRestartCount = 0;
      }
      if (battleVoiceQuickRestartCount > BATTLE_VOICE_MAX_QUICK_RESTARTS) {
        console.warn('Battle voice recognition keeps ending right away; leaving voice commands off for this battle.');
        return;
      }
      const delayMs = BATTLE_VOICE_RESTART_BASE_MS * (2 ** battleVoiceQuickRestartCount);
      battleVoiceRestartTimer = setTimeout(() => {
        battleVoiceRestartTimer = null;
        if (battleSpeechRecognizer || !isBattleRunning || isFallbackManualOverride) return;
        initBattleVoiceRecognition();
      }, delayMs);
    };
    battleSpeechRecognizer = rec;
    rec.start();
    return rec;
  } catch (e) {
    const classified = sensorPermissionService.classifySensorError(e, 'Microphone');
    if (classified.kind === 'denied') {
      sensorPermissionService.recordDenial('microphone');
    }
    battleSpeechRecognizer = null;
    return null;
  }
}
function stopBattleVoiceRecognition() {
  if (battleVoiceRestartTimer) {
    clearTimeout(battleVoiceRestartTimer);
    battleVoiceRestartTimer = null;
  }
  if (battleSpeechRecognizer) {
    try {
      if (typeof battleSpeechRecognizer.stop === 'function') battleSpeechRecognizer.stop();
      else if (typeof battleSpeechRecognizer.abort === 'function') battleSpeechRecognizer.abort();
    } catch (err) {
      ignoreExpectedError('battle speech recognizer already stopped', err);
    }
    battleSpeechRecognizer = null;
  }
}

function startOpticalMotionTracker() {
  if (motionCheckInterval) clearInterval(motionCheckInterval);
  if (!motionCanvas && typeof document !== 'undefined') {
    motionCanvas = document.createElement('canvas');
    motionCanvas.width = 64;
    motionCanvas.height = 48;
    motionCtx = motionCanvas.getContext('2d', { willReadFrequently: true });
  }
  motionCheckInterval = setInterval(() => {
    if (!isBattleRunning || isHeld() || !isCameraActive) return;
    const now = Date.now();
    const video = typeof document !== 'undefined' ? document.getElementById('ar-camera-feed') : null;
    if (!video || !(video.readyState >= 2) || video.paused || !motionCtx) {
      visionSnapshot = brushVisionTracker.tickIdleCheck(now);
      isCameraMotionDetected = visionSnapshot.isBrushing;
      return;
    }
    motionCtx.save();
    motionCtx.translate(64, 0);
    motionCtx.scale(-1, 1);
    motionCtx.drawImage(video, 0, 0, 64, 48);
    motionCtx.restore();
    const frame = motionCtx.getImageData(0, 0, 64, 48);
    const zone = getDentalQuadrant(secondsRemaining, totalDuration).id;
    visionSnapshot = brushVisionTracker.processFrame(
      frame.data, 64, 48, zone, store.getParentSetting('motionSensitivity'), now
    );
    isCameraMotionDetected = visionSnapshot.isBrushing;
    if (!visionSnapshot.isBrushing || battlePhase !== 'brush') return;
    if (!isMicScrubbing && visionSnapshot.movementSpeed > 0) {
      cadenceSamples.push(
        Math.max(40, Math.min(100, Math.round(visionSnapshot.movementSpeed * 0.6 + visionSnapshot.confidence * 0.4)))
      );
    }
    noteBrushing();
  }, 100);
}

// ================= Is the kid brushing? =================
function noteBrushing() {
  totalScrubHits++;
  lastScrubTimestamp = Date.now();
}
// Start counting from now: the battle just began, or came back from a pause.
function holdBrushingWatch() {
  lastScrubTimestamp = Date.now();
  if (stoppedAtMs) {
    stoppedAtMs = 0;
    engine?.setBrushing(true);
  }
}
// The tooth warriors shoot the whole time. Only a working camera or microphone that sees
// no brushing for a while stops them, for a few seconds at most; after each stop it waits
// longer before the next one, in case it just can't see the brush well.
function watchBrushing() {
  if (battlePhase !== 'brush' || !(isCameraActive || isMicActive)) return;
  const now = Date.now();
  if (stoppedAtMs) {
    const timedOut = now - stoppedAtMs >= STOP_LASTS_MS;
    if (timedOut) stopLimitMs *= 1.6;
    if (timedOut || lastScrubTimestamp > stoppedAtMs) holdBrushingWatch();
    return;
  }
  if (totalDuration - secondsRemaining < 8 || secondsRemaining < 4) return;
  if (now - lastScrubTimestamp < stopLimitMs) return;
  stoppedAtMs = now;
  zonesWithStops.add(getDentalQuadrant(secondsRemaining, totalDuration).id);
  engine?.setBrushing(false);
}

// ================= Blast and shield =================
function useBlast() {
  if (!isBattleRunning || isHeld() || battlePhase !== 'brush' || !engine) return false;
  engine.wake();
  return engine.useBlast();
}

export function activateMintyShield() {
  if (!isBattleRunning || isHeld() || battlePhase !== 'brush' || !engine) return false;
  engine.wake();
  const worked = engine.useShield();
  if (worked) shieldUses++;
  return worked;
}

// ================= Running the battle =================
function resetBrushingRecord() {
  totalScrubHits = 0;
  cadenceSamples = [];
  zonesWithStops = new Set();
  shieldUses = 0;
  stoppedAtMs = 0;
  stopLimitMs = STOP_AFTER_MS[battleLevel] || 5000;
  lastScrubTimestamp = Date.now();
}

export function advanceToBrushPhase() {
  if (!isBattleRunning || battlePhase !== 'floss') return;
  battlePhase = 'brush';
  totalDuration = getBattleDurationSec(getBattleBoss(selectedBossId));
  secondsRemaining = totalDuration;
  resetBrushingRecord();
  store.initColosseumBattle(selectedBossId, totalDuration, true);
  const kidId = getActiveHeroId();
  if (kidId) store.acknowledgeHygieneReminder(kidId, 'floss', { skipNotify: true });
  engine?.begin(totalDuration);
  syncBeat();
  syncHud();
}

// Synchronous on purpose: everything about the battle is set up when this returns. The
// song that plays first is added around it by scheduleBattleLaunch().
export function startBattle({ manualMode = false, simulate = false } = {}) {
  if (battleTimer) clearInterval(battleTimer);
  if (mouthwashReminderTimeout) clearTimeout(mouthwashReminderTimeout);
  battleTimer = null;
  mouthwashReminderTimeout = null;
  isSimulationModeActive = Boolean(simulate);
  isConcludingVictory = false;
  isEndingPlaying = false;
  isAwaitingPreflight = false;
  isBattleOptionsOpen = false;
  isBattlePaused = false;
  finishedBattle = null;
  isFallbackManualOverride = Boolean(manualMode || simulate);
  sensorMode = isFallbackManualOverride ? 'fallback' : 'initializing';
  isCompanionSpeakingNow = false;
  lastCompanionSpeechEndMs = 0;
  lastCompanionSpeechText = '';
  battleStreamRecoveryCount = 0;
  battleVoiceQuickRestartCount = 0;
  isBattleRunning = false;
  chooseBoss();
  isBattleRunning = true;
  attachBattleVisibilityListener();
  resetClock();
  ensureEngine();
  prepareEngine();
  showVillain(true);
  resetBrushingRecord();
  store.initColosseumBattle(selectedBossId, totalDuration, true);

  engine?.setState({ opt: false, ...soundChoices });
  if (battlePhase === 'floss') engine?.startFloss(totalDuration);
  else engine?.begin(totalDuration);

  if (isFallbackManualOverride) {
    activateFallbackMode();
  } else {
    // Voice commands start only once the microphone is allowed; without a camera API
    // there is no such question, so they start here.
    initSensors();
    if (!sensorPermissionService.isMediaDevicesSupported()) initBattleVoiceRecognition();
  }

  battleTimer = setInterval(tickBattle, 1000);
  syncBeat();
  placeSongVideo();
  syncHud();
}

function tickBattle() {
  if (isHeld() || !isBattleRunning) return;
  secondsRemaining--;
  if (battlePhase === 'floss') {
    if (secondsRemaining <= 0) advanceToBrushPhase();
    else engine?.setClock(secondsRemaining);
    syncHud();
    return;
  }
  store.updateColosseumTimer(secondsRemaining, totalDuration);
  watchBrushing();
  syncBeat();
  if (isSimulationModeActive && engine) {
    if (engine.g.blast >= 100) engine.useBlast();
    if (engine.g.shield >= 100 && !engine.g.up) engine.useShield();
    engine.hit();
  }
  if (secondsRemaining <= 0) {
    concludeVictory();
    return;
  }
  engine?.setClock(secondsRemaining);
  syncHud();
}

function stopTimersAndSensors() {
  detachBattleVisibilityListener();
  if (battleTimer) clearInterval(battleTimer);
  if (mouthwashReminderTimeout) clearTimeout(mouthwashReminderTimeout);
  if (endingTimeoutId) clearTimeout(endingTimeoutId);
  battleTimer = null;
  mouthwashReminderTimeout = null;
  endingTimeoutId = null;
  cancelBattleIntro();
  if (isRhythmOn) Sound.stopBattleRhythm();
  isRhythmOn = false;
  isSimulationModeActive = false;
  isBattleOptionsOpen = false;
  isSensorRecoveryOpen = false;
  isCompanionSpeakingNow = false;
  stopSensors();
  updateSensorRecoveryPanel();
}

function getBattleRecord() {
  const stats = engine?.stats || {};
  return {
    quietCelebration: true,
    goldenVillain: isGolden,
    speedScrubMultiplier: 1,
    spritesSpawned: stats.stars || 0,
    spritesClearedNoDamage: Boolean(stats.stars),
    shellShatteredBeforeRecharge: Boolean(stats.armor),
    mintyShieldFullBattleUptime: shieldUses >= 3,
    victoryBurstOnPhaseShift: Boolean(stats.burst),
    flawlessZones: ['q1', 'q2', 'q3', 'q4'].filter((q) => !zonesWithStops.has(q)).length,
    weeklyChallengeCompleted: true
  };
}

// Two minutes done. The rewards are saved right away, before the ending plays, so
// closing the tablet during the party loses nothing.
function concludeVictory() {
  isConcludingVictory = true;
  try {
    const record = getBattleRecord();
    const avgCadence = cadenceSamples.length
      ? Math.round(cadenceSamples.reduce((a, b) => a + b, 0) / cadenceSamples.length)
      : 85;
    const mateHero = getMateHero();
    const mateName = duoMateId ? listMates().find((x) => x.id === duoMateId)?.name || 'A guest' : null;
    stopTimersAndSensors();
    secondsRemaining = 0;
    isBattleRunning = false;
    isBattlePaused = false;
    // Without the picture there is no ending to wait for.
    isEndingPlaying = Boolean(engine?.live);
    engine?.setState({ opt: false, run: true });
    engine?.setClock(0);
    store.updateColosseumTimer(0, totalDuration);

    const settle = () => {
      // The slot is read before the first reward uses up the map's morning/bedtime marker.
      const slot = getBrushSlot(store, selectedBossId);
      const hero = getActiveHero();
      const levels = [hero, mateHero].map((h) => h?.level || 1);
      const earlierCard = store.state?.rewardModal || null;
      store.completeToothbrushBattle(selectedBossId, totalDuration, avgCadence, record);
      const mateReward = mateHero
        ? completeBattleForPartner(store, mateHero.id, slot, selectedBossId, totalDuration, avgCadence, record)
        : null;
      finishedBattle = {
        mate: mateName ? { name: mateName, text: getMateNews(mateReward, mateName) } : null,
        level: getLevelNews([hero, mateHero], levels)
      };
      // The panel tells about a new level; its own card would cover the party and the panel.
      if (store.state && finishedBattle.level) store.state.rewardModal = earlierCard;
    };
    if (typeof store.batch === 'function') store.batch(settle);
    else settle();
    if (isEndingPlaying) endingTimeoutId = setTimeout(finishEnding, 16000);
    else finishEnding();
    syncHud();
  } finally {
    isConcludingVictory = false;
  }
}

function getLevelNews(heroes, before) {
  const up = heroes
    .map((h, i) => (h ? { name: h.name || 'Hero', level: h.level || 1, gained: (h.level || 1) - before[i] } : null))
    .filter((h) => h?.gained > 0);
  if (!up.length) return null;
  const coins = (h) => `${h.gained * LEVEL_UP_COINS} bonus coins`;
  if (up.length === 1) return { title: `${up[0].name} is level ${up[0].level} now`, text: `${coins(up[0])}!` };
  return {
    title: 'You both reached a new level',
    text: up.map((h) => `${h.name}: level ${h.level}, ${coins(h)}`).join('. ')
  };
}

function getMateNews(reward, name) {
  if (!reward) return 'Great teamwork!';
  if (!reward.paid) return `${name} already won the coins for this brush`;
  const points = reward.points > 0 ? ` and ${reward.points} gold points` : '';
  return `${name} won ${reward.coins} coins${points} too`;
}

function finishEnding() {
  if (endingTimeoutId) clearTimeout(endingTimeoutId);
  endingTimeoutId = null;
  isEndingPlaying = false;
  const col = store.getBossColosseumState ? store.getBossColosseumState() : {};
  if (!col.isVictoryModalOpen) return;
  engine?.setState({ view: 'win' });
  if (shouldShowMouthwashReminder()) {
    mouthwashReminderTimeout = setTimeout(() => {
      mouthwashReminderTimeout = null;
      voicePrompts.speakMouthwashReminder();
    }, 1200);
  }
  syncHud();
}

export function quitBattle() {
  const wasMidBattle = isBattleRunning && secondsRemaining > 0;
  preflightCheckToken++;
  stopTimersAndSensors();
  isAwaitingPreflight = false;
  isBattleRunning = false;
  isBattlePaused = false;
  isEndingPlaying = false;
  isFallbackManualOverride = false;
  sensorErrorState = null;
  // The synced flag never resets on its own and would otherwise keep every later battle
  // on this one villain.
  pendingRetryExplicitBossId = wasMidBattle && isExplicitBoss() ? selectedBossId : null;
  hasExplicitBossSelection = false;
  if (store.state) store.state.hasExplicitBossSelection = false;
  sessionRotatedBossId = null;
  if (wasMidBattle) {
    // activeWaypointChoreKey stays: "Try again" fights the same map stop's battle. No
    // reward either way: finishing the whole brush is what earns one.
    const boss = getBattleBoss(selectedBossId);
    engine?.stopVoice();
    if (engine) Object.assign(engine.g, { leave: 0, candy: [], bugs: [] });
    engine?.setState({ view: 'away', opt: false, run: true });
    store.openColosseumDefeatModal({ bossId: boss.id, bossName: boss.name, bossAvatar: boss.emoji || boss.avatar });
    syncHud();
    return;
  }
  leaveBattle(resolveBattleReturnContext().targetView);
}

function leaveBattle(targetView) {
  stopTimersAndSensors();
  dropEngine();
  isBattleRunning = false;
  hasExplicitBossSelection = false;
  sessionRotatedBossId = null;
  setMate(null);
  if (store.state) {
    store.state.hasExplicitBossSelection = false;
    store.state.activeWaypointChoreKey = null;
  }
  store.navigate(targetView);
}

// The app is moving to another screen without the Stop button. Stops everything, saves
// nothing and never notifies: it is called from inside the app's own redraw.
export function abandonBattleIfRunning() {
  preflightCheckToken++;
  stopTimersAndSensors();
  dropEngine();
  isAwaitingPreflight = false;
  isPickingVillain = false;
  sensorErrorState = null;
  isBattleRunning = false;
  isBattlePaused = false;
  isConcludingVictory = false;
  isEndingPlaying = false;
  isFallbackManualOverride = false;
  hasExplicitBossSelection = false;
  sessionRotatedBossId = null;
  duoMateId = null;
  isGolden = false;
  finishedBattle = null;
  hudKey = '';
  if (store.state) {
    store.state.hasExplicitBossSelection = false;
    store.state.activeWaypointChoreKey = null;
  }
  battlePhase = 'brush';
  const col = store.getBossColosseumState ? store.getBossColosseumState() : store.state?.bossColosseum;
  if (col) {
    col.isVictoryModalOpen = false;
    col.isDefeatModalOpen = false;
    col.hasAwardedVictory = false;
    col.victoryReward = null;
    col.defeatInfo = null;
  }
}

// ================= After the battle =================
// A button that leaves the panel works once, however often it is tapped.
function onceClick(id, handler) {
  let used = false;
  onClick(id, () => {
    if (used) return;
    used = true;
    handler();
  });
}

function bindWinPanel(model) {
  // The rewards were saved when the clock reached zero; these buttons only leave.
  const leaveTo = (view) => () => {
    store.closeColosseumVictoryModal(true);
    leaveBattle(view);
  };
  onceClick('colosseum-visit-hq-btn', leaveTo('hero_hq'));
  onceClick(model.win.next.id, leaveTo(model.win.next.view));
  onceClick('colosseum-play-again-btn', () => {
    const col = store.getBossColosseumState ? store.getBossColosseumState() : null;
    if (col) {
      col.hasAwardedVictory = false;
      col.victoryReward = null;
    }
    // Must run before the panel closes: closing it redraws the screen, which gets the
    // next battle ready right away.
    readyForAnother();
    const hadReward = Boolean(store.state?.rewardModal);
    store.closeColosseumVictoryModal(hadReward);
    if (hadReward) store.closeReward();
    refreshBattle();
  });
  onClick('mouthwash-modal-ack-btn', () => {
    const kidId = getActiveHeroId();
    if (!kidId || store.hasAcknowledgedHygieneReminderToday?.(kidId, 'mouthwash')) return;
    Sound.tap();
    store.acknowledgeHygieneReminder(kidId, 'mouthwash');
    syncHud();
  });
  const reward = store.getBossColosseumState?.().victoryReward || null;
  if (!reward || animatedVictoryRewardKey === reward) return;
  animatedVictoryRewardKey = reward;
  countUpCoins(model.win.coins);
  store.celebrate?.('trophy');
  store.notifyParents?.('boss_defeated', { kidName: getActiveHero()?.name || '', title: reward.bossName || '' });
}

function countUpCoins(target) {
  if (typeof requestAnimationFrame !== 'function' || !(target > 0)) return;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;
  const startedAt = Date.now();
  const step = () => {
    const node = document.getElementById('victory-coin-counter');
    if (!node) return;
    const part = Math.min(1, (Date.now() - startedAt) / 900);
    node.textContent = `+${Math.round(target * (1 - (1 - part) ** 3))}`;
    if (part < 1) requestAnimationFrame(step);
  };
  step();
}

function bindAwayPanel() {
  onceClick('colosseum-defeat-return-btn', () => {
    pendingRetryExplicitBossId = null;
    store.closeColosseumDefeatModal(true);
    leaveBattle(resolveBattleReturnContext().targetView);
  });
  onceClick('colosseum-defeat-retry-btn', () => {
    readyForAnother(pendingRetryExplicitBossId);
    pendingRetryExplicitBossId = null;
    store.closeColosseumDefeatModal(false);
    refreshBattle();
  });
}

// A battle for one villain on purpose is fought against that villain again; any other
// one gets the next villain in the kid's order.
function readyForAnother(explicitBossId = null) {
  isBattleRunning = false;
  finishedBattle = null;
  isGolden = false;
  dropEngine();
  if (explicitBossId) {
    selectedBossId = explicitBossId;
    hasExplicitBossSelection = true;
    if (store.state) {
      store.state.selectedBossId = explicitBossId;
      store.state.hasExplicitBossSelection = true;
    }
  } else if (!isExplicitBoss()) {
    sessionRotatedBossId = null;
  }
}

// ================= The screen =================
// A visitor also has the preview banner and the bottom menu on the page.
const getStageClass = () => `battle-stage ${isGuestPreviewSession(store.getState()) ? 'is-preview' : 'is-full'}`;

const CANVAS_LABEL =
  'The battle. Tap or drag to aim the tooth warriors, or press Space or Enter to hit the nearest target.';

function isBetweenBattles() {
  const col = store.getBossColosseumState ? store.getBossColosseumState() : {};
  return (
    !isBattleRunning &&
    !battleIntroPending &&
    !isConcludingVictory &&
    !isEndingPlaying &&
    !col.isVictoryModalOpen &&
    !col.isDefeatModalOpen &&
    !col.hasAwardedVictory
  );
}

function getNextBattleReady() {
  chooseBoss();
  resetClock();
  isAwaitingPreflight = true;
}

export function renderBattleView() {
  if (isBetweenBattles()) getNextBattleReady();
  return `
    <div id="battle-stage" class="${getStageClass()}">
      <canvas id="battle-webgl-canvas" tabindex="0" role="application" aria-label="${CANVAS_LABEL}"></canvas>
      <video id="ar-camera-feed" autoplay playsinline muted aria-hidden="true" tabindex="-1"></video>
      <div id="battle-hud">${battleHudHtml(getHudModel())}</div>
      <div id="battle-sensor-recovery-panel" class="hidden"></div>
    </div>
  `;
}

function connectCanvas() {
  const canvas = document.getElementById('battle-webgl-canvas');
  if (!canvas || !engine || (canvas === engineCanvas && engine.live)) return;
  battleCanvasCleanup?.();
  engineCanvas = canvas;
  applyCanvasAccessibility(canvas, { label: CANVAS_LABEL });
  const down = (e) => engine?.down(e);
  const move = (e) => engine?.move(e);
  const lift = (e) => engine?.lift(e);
  const ends = ['pointerup', 'pointercancel', 'pointerleave'];
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  ends.forEach((name) => canvas.addEventListener(name, lift));
  const stopKeys = bindCanvasKeydown(
    canvas,
    (e) => {
      if (!['Enter', ' '].includes(e.key) || !isBattleRunning || isHeld()) return;
      e.preventDefault?.();
      engine?.wake();
      if (battlePhase === 'floss') engine?.flossPop(secondsRemaining % 6);
      else engine?.hit();
    },
    { target: canvas }
  );
  battleCanvasCleanup = () => {
    canvas.removeEventListener?.('pointerdown', down);
    canvas.removeEventListener?.('pointermove', move);
    ends.forEach((name) => canvas.removeEventListener?.(name, lift));
    stopKeys?.();
  };
  engine.mount(canvas);
}

// Brings the screen in line with what is going on: called when it opens, and on every
// change in the app while it is open.
function refreshBattle() {
  if (typeof document === 'undefined' || !document.getElementById('battle-webgl-canvas')) return;
  const isIdle = isBetweenBattles();
  const stage = document.getElementById('battle-stage');
  if (stage && stage.className !== getStageClass()) stage.className = getStageClass();
  // Set by the Parent Panel's "Simulate Battle" button just before it comes here.
  const simulate = isIdle && Boolean(store.state?.pendingBattleSimulation);
  if (isIdle) getNextBattleReady();
  ensureEngine();
  if (isIdle) {
    engine?.setState({ view: 'ready', hero: getActiveHero()?.name || 'Hero' });
    showVillain(true);
  }
  connectCanvas();
  if (simulate) {
    store.state.pendingBattleSimulation = false;
    isSimulationModeActive = true;
    scheduleBattleLaunch({ manualMode: true, simulate: true });
  }
  const video = document.getElementById('ar-camera-feed');
  if (video && isCameraActive && videoStream?.active && video.srcObject !== videoStream) {
    video.srcObject = videoStream;
    video.play?.()?.catch?.((err) => ignoreExpectedError('battle camera feed was replaced', err));
  }
  updateSensorRecoveryPanel();
  syncHud();
}

export function attachBattleListeners() {
  hudKey = '';
  stageUnit = '';
  refreshBattle();
  registerModalDismissHandler('battle-options-drawer', () => {
    if (!isBattleOptionsOpen) return false;
    setBattleOptionsOpen(false);
    return true;
  });
  if (typeof window === 'undefined') return;
  // "Foam!" and "Shield!" said to Rex.
  const listen = (name, slot, handler) => {
    if (window[slot]) window.removeEventListener(name, window[slot]);
    window[slot] = handler;
    window.addEventListener(name, handler);
  };
  listen('rex-battle-foam', '_rexBattleFoamHandler', () => {
    if (isBattleRunning && !isHeld() && battlePhase === 'brush') engine?.hit();
  });
  listen('rex-battle-shield', '_rexBattleShieldHandler', () => activateMintyShield());
  listen('keydown', '_battleKeydownHandler', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    const screen = getScreen();
    if (isBattleOptionsOpen) setBattleOptionsOpen(false);
    else if (document.getElementById('battle-hud') && ['ready', 'off', 'song'].includes(screen)) quitBattle();
    else return;
    e.preventDefault?.();
  });
}

// The app keeps this screen's canvas and only tells it when something changed.
export function mount(container) {
  container.innerHTML = renderBattleView();
  attachBattleListeners();
}
export function update() {
  refreshBattle();
}
export function unmount() {
  dropEngine();
  hudKey = '';
}

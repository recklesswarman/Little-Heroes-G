import { hanaBattle3DService } from '../services/hanaBattle3DService.js';
import { store } from '../state/store.js';
import { Sound } from '../audio/sfx.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { voicePrompts } from '../utils/voicePrompts.js';
import { HYGIENE_BOSSES, DENTAL_BADGES, getDentalQuadrant, getSugarHazardById } from '../data/hygieneBossesData.js';
import { brushAudioAnalyzer } from '../audio/brushAudioAnalyzer.js';
import { brushVisionTracker } from '../services/brushVisionTracker.js';
import { DIGITAL_REWARDS_CATALOG } from '../data/digitalRewardsCatalog.js';
import { getBattleCoachAdvice } from '../services/heroAgentService.js';
import { resolvePublicAssetUrl } from '../utils/assetUrl.js';
import { safeConfetti } from '../utils/safeConfetti.js';
import { speakHype, maybeSpeakIdleEncouragement, resetAnnouncerHitCounter } from '../services/announcerService.js';
import { renderIcon, renderIconButton } from '../utils/icon.js';
import { resolveSettingValue } from '../data/parentSettingsSchema.js';
import { resolveBattleVideos } from '../data/battleVideos.js';
import { sensorPermissionService } from '../services/sensorPermissionService.js';
import { reportError, ignoreExpectedError } from '../services/telemetryService.js';
import { renderPermissionPrimerCard } from '../components/PermissionPrimerCard.js';
import { applyCanvasAccessibility, bindCanvasKeydown } from '../utils/canvasAccessibility.js';
import { resolveHeroPersonalization, formatInterestEncouragement } from '../../shared/heroPersonalization.js';
import {
  renderToggleGroup,
  syncToggleButton,
  announceStatus,
  renderDecorativeIcon,
  buildLabelInName,
  syncLabelInName
} from '../utils/ariaControls.js';
import { battleMediaController } from '../services/battleMediaController.js';
import { isGuestPreviewSession, isPreviewableView } from '../components/previewableViews.js';
import { modalDialogAttrs, registerModalDismissHandler, syncModalDialogA11y } from '../utils/modalDialogA11y.js';

let battleCanvasKeydownCleanup = null;
let isBattleOptionsOpen = false;
let battleOptionsOutsideCleanup = null;
let battleOptionsKeydownCleanup = null;
let preflightEscapeKeydownCleanup = null;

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

export function getVisionHudCopy({
  cameraActive = isCameraActive,
  brushing = Boolean(visionSnapshot?.isBrushing),
  micActive = isMicActive,
  micScrubbing = Boolean(isMicScrubbing || micCadenceScore > 15),
  mode = sensorMode,
  simulation = isSimulationModeActive,
  fallbackOverride = isFallbackManualOverride,
  errorKind = sensorErrorState?.kind || null
} = {}) {
  let statusLabel;
  let statusTone;
  if (cameraActive) {
    if (brushing) {
      statusLabel = 'Magic Mirror: Brushing!';
      statusTone = 'emerald';
    } else {
      statusLabel = 'Magic Mirror: Ready';
      statusTone = 'amber';
    }
  } else if (micActive || mode === 'audio') {
    statusLabel = micScrubbing ? 'Listening: Brushing!' : 'Listening: Ready';
    statusTone = 'cyan';
  } else if (simulation) {
    statusLabel = 'Practice Battle';
    statusTone = 'cyan';
  } else {
    statusLabel = 'Hero Shield Mode';
    statusTone = 'cyan';
  }

  const cameraOff = Boolean(fallbackOverride || (!cameraActive && mode !== 'initializing'));
  const toggleLabel = cameraOff
    ? (errorKind === 'denied' ? '📷 Unlock Camera' : '📷 Turn On Magic Mirror')
    : '🛡️ Hero Shield Mode';

  return { statusLabel, statusTone, toggleLabel, cameraOff };
}

function cleanupBattleOptionsListeners() {
  if (typeof battleOptionsOutsideCleanup === 'function') {
    battleOptionsOutsideCleanup();
    battleOptionsOutsideCleanup = null;
  }
  if (typeof battleOptionsKeydownCleanup === 'function') {
    battleOptionsKeydownCleanup();
    battleOptionsKeydownCleanup = null;
  }
}

function setBattleOptionsOpen(nextOpen, { restoreFocus = false } = {}) {
  isBattleOptionsOpen = Boolean(nextOpen);
  if (typeof document === 'undefined') return;
  const drawer = document.getElementById('battle-options-drawer');
  const toggleBtn = document.getElementById('battle-options-toggle-btn');
  if (drawer && drawer.classList) {
    drawer.classList.toggle('hidden', !isBattleOptionsOpen);
    drawer.classList.toggle('flex', isBattleOptionsOpen);
  }
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-expanded', isBattleOptionsOpen ? 'true' : 'false');
    if (!isBattleOptionsOpen && restoreFocus && typeof toggleBtn.focus === 'function') {
      toggleBtn.focus();
    }
  }
}

// How long a brushing battle lasts. A boss crafted in the Studio keeps the
// length the parent picked for it; every other boss uses the household default
// from the Parent Panel (parentSettings.arBattleDuration).
export function getBattleDurationSec(boss, parentSettings = store.getState().parentSettings) {
  const own = Number(boss?.battleDurationSec);
  if (own > 0) return own;
  return resolveSettingValue('arBattleDuration', parentSettings || {});
}

const sugarVillainEscapedImg = new URL('../assets/sugar_villain_escaped.jpg', import.meta.url).href;

// Difficulty tiers reuse each kid's existing gameDifficulty
// (easy = Toddler 3-4, medium = Kids 5-6, hard = Kids 7-9): pacing only
// (how often bombs attack / how forgiving the auto-assist is) varies by
// tier. The battle's total countdown length never varies by kid -- it is
// always exactly the duration the parent selected in the Parent Panel.
const BATTLE_DIFFICULTY = {
  easy: { bombIntervalMs: 26000, autoAssistIdleMs: 1200 },
  medium: { bombIntervalMs: 18000, autoAssistIdleMs: 1800 },
  hard: { bombIntervalMs: 13000, autoAssistIdleMs: 2400 }
};
function getDifficultyTier(hero) {
  const parentSettings = typeof store.getState === 'function' ? store.getState()?.parentSettings : null;
  return resolveHeroPersonalization(hero, parentSettings).gameDifficulty;
}

// Resolves the currently-selected kid's id the same way across every call
// site that needs it (reward crediting, hazard rotation, etc.) instead of
// each one re-deriving it slightly differently.
function getActiveHeroId() {
  const hero = store.getSelectedHero ? store.getSelectedHero() : store.getState().selectedHero;
  return hero?.id || (store.getSelectedKidId ? store.getSelectedKidId() : store.getState().selectedKidId);
}

// =========================================================================
// LIVE-ACTION 3D CARTOON TOOTHBRUSH BATTLE ARENA (100% HANDS-FREE ARCADE)
// =========================================================================

// Battle State Variables
export const ROTATING_VILLAINS = HYGIENE_BOSSES.map(b => b.id);
let hasExplicitBossSelection = false;
let sessionRotatedBossId = null;
let selectedBossId = 'sugar_bandit';
let battleTimer = null;
let bombTimer = null;
let secondsRemaining = 120;
let totalDuration = 120;
let battlePhase = 'brush'; // 'floss' (2-minute preliminary flossing battle) | 'brush' (toothbrush battle)
let lastSpokenQuadId = null;
let isBattleRunning = false;
let isBattlePaused = false;
let isConcludingVictory = false;
let currentSugarHazard = null;

// ================= Battle Launch Timing =================
// Let the brushing song play for 15s before the toothbrush battle (timers/
// sensors/scoring) starts, continuing to play through the battle. Append
// ?battleVideoDelay=<seconds> to the URL to override (0 for tests/previews
// that need the battle timer running synchronously).
const DEFAULT_BATTLE_VIDEO_INTRO_DELAY_SEC = 15;
let battleIntroPending = false;
let battleIntroTimeoutId = null;
let activeHypeCaptionLine = '';
let battleHypeCaptionShownAt = 0;
let battleHypeCaptionHideTimer = null;
let battleIntroCountdownTimeoutId = null;
let battleIntroRemainingSec = 0;
let pendingBattleLaunchOpts = null;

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

// Hardware & Multi-Modal Sensors State (Single Atomic MediaStream)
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
let isAwaitingPreflight = false;
let preflightMode = 'primer'; // 'primer' | 'denied' | 'busy' | 'not_found' | 'unsupported'
let preflightCheckToken = 0;
let sensorErrorState = null; // normalized result from sensorPermissionService.classifySensorError
let isSensorRecoveryOpen = false;
let visionSnapshot = brushVisionTracker.getSnapshot();

// Acoustic Mic State
let micCadenceScore = 0;
let cadenceSamples = [];
let isMicActive = false;
let isMicScrubbing = false;

// Deflect Flurry & Shield State
let isDeflectFlurryActive = false;
let deflectFlurryTimer = null;
let introCountdownInterval = null;
let introCountdownFadeTimeout = null;
let mouthwashReminderTimeout = null;
let lastShieldActiveState = false;

// Cooldown-Gated Firing & Auto-Assist Fallback State
let lastScrubTimestamp = 0;
let lastCounterAttackAt = 0;
let lastZoneFlairConfettiAt = 0;
let lastFoamSplashImpactAt = 0;
let volleyCount = 0;
let autoAssistInterval = null;
// Simulate Battle mode (Parent Portal > Settings): drives the existing
// Hero Shield / Non-Camera fallback auto-assist hands-free, and additionally
// resolves deflect flurries and activates the Minty Shield on its own, so a
// parent can watch a full battle play out -- sound on, no toothbrush or
// camera -- to preview in-progress visual/gameplay changes.
let simulationDriverInterval = null;
let isSimulationModeActive = false;
let totalScrubHits = 0;
let currentCombo = 0;
let isPointerScrubbing = false;
let lastPointerScrubAt = 0;
let isFinaleSpeedActive = false;

// Overhaul Combat State (F1, F2, F3, F4, F5, F7)
let mintyShieldCharge = 0;
let mintyShieldActive = false;
// Victory reward object whose coin count-up + confetti has already played.
let animatedVictoryRewardKey = null;
// Explicit/waypoint boss to relaunch if the kid taps "Battle Again" after quitting mid-battle.
let pendingRetryExplicitBossId = null;
let mintyShieldRemainingSec = 0;
let mintyShieldDurationSec = 5;
let mintyShieldActiveSeconds = 0;
let lastShieldScrubRefreshSec = -1;
let brushPhaseStartTimeMs = 0;
let tartarShellAgeSec = 0;
let tartarShellEverRecharged = false;
let shellShatteredBeforeRecharge = false;
let speedScrubMs = null;
let speedScrubMultiplier = 1;
let spritesSpawnedCount = 0;
let spritesClearedNoDamage = false;
let victoryBurstOnPhaseShift = false;
let lastPhaseShiftAtMs = 0;
let recentFoamBlastAtMs = 0;
let pointerDragMoveCount = 0;

// Brush Streak Meter, Boss Dodge Cue & Mini-Challenge State (Kid-Friendly Mechanics & Pacing)
let brushStreakCount = 0;
let nextDodgeWarningSec = 0;
let nextMiniChallengeSec = 0;
let activeMiniChallenge = null; // { type, label, endSec, hitCountAtStart, targetHits, failed }

// Voice Recognition & Companion TTS Echo Gating State (F3)
let battleSpeechRecognizer = null;
let isCompanionSpeakingNow = false;
let lastCompanionSpeechEndMs = 0;
let lastCompanionSpeechText = '';

function resetOverhaulCombatState() {
  mintyShieldCharge = 0;
  mintyShieldActive = false;
  mintyShieldRemainingSec = 0;
  const bonusSec = typeof store.getMintyShieldUpgradeBonusSec === 'function'
    ? (store.getMintyShieldUpgradeBonusSec(getActiveHeroId()) || 0)
    : 0;
  mintyShieldDurationSec = 5 + bonusSec;
  mintyShieldActiveSeconds = 0;
  lastShieldScrubRefreshSec = -1;
  brushPhaseStartTimeMs = Date.now();
  tartarShellAgeSec = 0;
  tartarShellEverRecharged = false;
  shellShatteredBeforeRecharge = false;
  speedScrubMs = null;
  speedScrubMultiplier = 1;
  spritesSpawnedCount = 0;
  spritesClearedNoDamage = false;
  victoryBurstOnPhaseShift = false;
  lastPhaseShiftAtMs = Date.now();
  recentFoamBlastAtMs = 0;
  pointerDragMoveCount = 0;
  brushStreakCount = 0;
  activeMiniChallenge = null;
  hideMiniChallengeBanner();
  // First dodge-cue and mini-challenge land partway into the battle so the
  // opening seconds stay calm; later ones re-schedule off the current clock.
  nextDodgeWarningSec = scheduleNextDodgeWarning(totalDuration - 8);
  nextMiniChallengeSec = scheduleNextMiniChallenge(totalDuration - 14);
}

// Purely dramatic, zero-mechanical-effect boss "dodge" flash -- picks a next
// trigger time 15-25s before `fromSec` (a secondsRemaining countdown value).
function scheduleNextDodgeWarning(fromSec) {
  return fromSec - (15 + Math.floor(Math.random() * 11));
}

// Mini-challenges need a gap wide enough that two never overlap once a
// 5-6s challenge plus its result flash are accounted for.
function scheduleNextMiniChallenge(fromSec) {
  return fromSec - (24 + Math.floor(Math.random() * 13));
}

export function getBattleTelemetryState() {
  const stickyState = hanaBattle3DService.stickyResidueState || hanaBattle3DService.stickyResidue;
  const shieldState = hanaBattle3DService.mintyShieldState || hanaBattle3DService.mintyShield;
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
    sensorErrorKind: sensorErrorState?.kind || null,
    cameraError: cameraError ? { name: cameraError.name || 'Error', message: cameraError.message || '' } : null,
    visionSnapshot: { ...visionSnapshot },
    currentCombo,
    volleyCount,
    lastCounterAttackAt,
    totalScrubHits,
    quadrantCleanliness: { ...quadrantCleanliness },
    stickyResidueActive: Boolean(stickyState?.active),
    mintyShieldActive: Boolean(shieldState?.active || mintyShieldActive),
    mintyShieldCharge,
    mintyShieldRemainingSec: shieldState?.remainingSec ?? mintyShieldRemainingSec
  };
}

// Quadrant Cleanliness Progress (0% to 100% per zone)
let quadrantCleanliness = {
  q1: 0,
  q2: 0,
  q3: 0,
  q4: 0,
  q5: 0
};
let lastProgressTimestamp = {
  q1: 0,
  q2: 0,
  q3: 0,
  q4: 0,
  q5: 0
};

// Dynamic Companion Dialogue Text
let currentRexCoachText = 'Get ready! Scrub in gentle circles on your top right teeth!';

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
      meshType: 'sugar_bandit',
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

// Check if current hero owns/equipped the Laser Toothbrush or combat weapon
function checkLaserToothbrushEquipped() {
  return getActiveCombatWeapon().hasWeapon;
}

function isBattleVideoEnabled() {
  return resolveSettingValue('battleVideoEnabled', store.getState()?.parentSettings || {}) !== false
    && getBattleVideoIds().length > 0;
}

// The songs the parent listed in the Parent Panel; the battle plays one at random.
function getBattleVideoIds() {
  return resolveBattleVideos(store.getState()?.parentSettings?.battleVideos).map((v) => v.id);
}

// Display live captions in #battle-hype-caption on announcerService.js's
// 'battle-hype-start'/'-end' events so every announcer line is accessible
// to deaf/hard-of-hearing and muted players. (PiP volume ducking is handled
// by battleMediaController.js.)
const BATTLE_HYPE_CAPTION_MIN_MS = 2600;

function clearBattleHypeCaptionTimer() {
  if (battleHypeCaptionHideTimer) {
    clearTimeout(battleHypeCaptionHideTimer);
    battleHypeCaptionHideTimer = null;
  }
}

function renderBattleHypeCaptionDom(line) {
  if (typeof document === 'undefined') return;
  const pill = document.getElementById('battle-hype-caption-pill');
  const textEl = document.getElementById('battle-hype-caption-text');
  const rexStrip = document.getElementById('rex-coach-strip');
  const trimmed = String(line || '').trim();
  if (textEl) textEl.textContent = trimmed;
  if (pill && pill.classList) {
    pill.classList.toggle('hidden', !trimmed);
    pill.classList.toggle('inline-flex', Boolean(trimmed));
  }
  if (rexStrip && rexStrip.classList) {
    rexStrip.classList.toggle('hidden', Boolean(trimmed));
    rexStrip.classList.toggle('inline-flex', !trimmed);
  }
}

function clearBattleHypeCaption() {
  clearBattleHypeCaptionTimer();
  activeHypeCaptionLine = '';
  battleHypeCaptionShownAt = 0;
  renderBattleHypeCaptionDom('');
}

function handleBattleHypeStart(event) {
  const line = String(event?.detail?.line || '').trim();
  if (line) {
    clearBattleHypeCaptionTimer();
    activeHypeCaptionLine = line;
    battleHypeCaptionShownAt = Date.now();
    renderBattleHypeCaptionDom(line);
  }
}

function handleBattleHypeEnd() {
  if (!activeHypeCaptionLine) return;
  clearBattleHypeCaptionTimer();
  const elapsed = Date.now() - battleHypeCaptionShownAt;
  const remaining = Math.max(0, BATTLE_HYPE_CAPTION_MIN_MS - elapsed);
  battleHypeCaptionHideTimer = setTimeout(() => {
    clearBattleHypeCaption();
  }, remaining);
  if (typeof battleHypeCaptionHideTimer?.unref === 'function') {
    battleHypeCaptionHideTimer.unref();
  }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('battle-hype-start', handleBattleHypeStart);
  window.addEventListener('battle-hype-end', handleBattleHypeEnd);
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
    battleMediaController.syncIntroControls({
      pending: battleIntroPending,
      remainingSec: battleIntroRemainingSec
    });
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
  battleMediaController.syncIntroControls({ pending: false, remainingSec: 0 });
  Sound.click();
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

// Called from the production UI flow (preflight callbacks, retry/rematch
// buttons) in place of startBattle() directly. Plays the song intro for 15s
// by default (DEFAULT_BATTLE_VIDEO_INTRO_DELAY_SEC = 15) before the battle
// timer starts, while supporting parent-configured battleVideoIntroDelaySec
// and ?battleVideoDelay=<sec> overrides. Re-entrant
// calls while an intro is already pending are no-ops -- only the first call per
// launch starts the clock.
function scheduleBattleLaunch(opts = {}) {
  if (battleIntroPending) return;
  if (!isBattleVideoEnabled()) {
    battleMediaController.teardown();
    startBattle(opts);
    return;
  }
  const delayMs = getBattleVideoIntroDelayMs();
  const handlePipFallback = () => {
    const wasPending = battleIntroPending;
    const launchOpts = pendingBattleLaunchOpts || opts;
    cancelBattleIntroTimer();
    if (wasPending && !isBattleRunning) {
      startBattle(launchOpts);
    }
  };
  if (delayMs <= 0) {
    battleIntroPending = false;
    pendingBattleLaunchOpts = null;
    battleMediaController.mountPip({
      videoIds: getBattleVideoIds(),
      onPosition: syncCanvasHudInset,
      onFallback: handlePipFallback,
      onSkipIntro: skipBattleVideoIntro,
      introPending: false,
      introRemainingSec: 0
    });
    startBattle(opts);
    return;
  }
  pendingBattleLaunchOpts = opts;
  battleIntroPending = true;
  battleIntroRemainingSec = Math.ceil(delayMs / 1000);
  if (battleIntroTimeoutId) clearTimeout(battleIntroTimeoutId);
  battleIntroTimeoutId = setTimeout(() => {
    const launchOpts = pendingBattleLaunchOpts || opts;
    cancelBattleIntroTimer();
    battleMediaController.syncIntroControls({ pending: false, remainingSec: 0 });
    startBattle(launchOpts);
  }, delayMs);
  battleMediaController.mountPip({
    videoIds: getBattleVideoIds(),
    onPosition: syncCanvasHudInset,
    onFallback: handlePipFallback,
    onSkipIntro: skipBattleVideoIntro,
    introPending: true,
    introRemainingSec: battleIntroRemainingSec
  });
  scheduleBattleIntroCountdownTick();
}

function scheduleLaunchAfterModalClose() {
  const launchIfNeeded = () => {
    if (!isBattleRunning && !battleIntroPending && !isAwaitingPreflight) {
      scheduleBattleLaunch();
    }
  };
  const hasSubscribers = Boolean(store.subscribers && store.subscribers.size > 0);
  if (hasSubscribers && typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      launchIfNeeded();
    });
  } else {
    launchIfNeeded();
  }
}

// =========================================================================
// MAIN BATTLE VIEW RENDER FUNCTION: FULL-SCREEN VIBRANT 3D ARCADE VIEWPORT
// =========================================================================
function renderBrushBossHpContentHtml(boss, hpPercent = 100) {
  return `
    <div id="brush-hp-content" class="flex items-center justify-between gap-2.5 w-full">
      <div class="flex items-center gap-2 min-w-0">
        <span class="w-7 h-7 rounded-full bg-amber-400/15 border border-amber-400/70 flex items-center justify-center text-base shrink-0" aria-hidden="true">
          ${escapeHtml(boss?.emoji || boss?.avatar || '🍬')}
        </span>
        <span id="battle-boss-name-hud" class="text-xs sm:text-sm font-black tracking-wide text-slate-100 truncate">${escapeHtml(boss?.name || 'Sugar Villain')}</span>
        ${currentSugarHazard ? `
          <span id="sugar-hazard-badge" class="hidden md:inline-flex items-center gap-1 text-[11px] font-black text-amber-200 bg-amber-950/85 border border-amber-400/60 px-2 py-0.5 rounded-full shrink-0">
            <span aria-hidden="true">${escapeHtml(currentSugarHazard.emoji)}</span>
            <span>${escapeHtml(currentSugarHazard.name)}</span>
          </span>
        ` : ''}
      </div>
      <div class="flex items-center gap-2 flex-1 max-w-[155px] sm:max-w-[220px] shrink-0">
        <div class="w-full bg-slate-950 h-2.5 rounded-full overflow-hidden border border-slate-700/80 shadow-inner">
          <div id="boss-hp-bar" class="h-full bg-linear-to-r from-rose-500 via-amber-400 to-emerald-400 rounded-full transition-all duration-300 shadow-[0_0_8px_rgba(245,158,11,0.8)]" style="width: ${hpPercent}%;"></div>
        </div>
        <span id="boss-hp-percent" class="text-xs font-extrabold text-emerald-400 shrink-0 tabular-nums">${hpPercent}%</span>
      </div>
    </div>
  `;
}

function renderActiveZoneBannerHtml(activeQuad, streakCount = 0) {
  return `
    <div id="active-zone-banner" class="relative z-20 w-full bg-slate-950/85 border border-cyan-400 px-3 py-1 rounded-full shadow-[0_0_12px_rgba(6,182,212,0.28)] flex items-center justify-between gap-2 pointer-events-none transition-transform duration-300">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="w-2 h-2 rounded-full bg-cyan-400 animate-pulse shrink-0" aria-hidden="true"></span>
        <span class="text-xs font-extrabold text-cyan-300 tracking-wide shrink-0">Brushing Zone:</span>
        <span id="current-zone-status-text" class="text-xs font-bold text-white truncate">${escapeHtml(activeQuad.name)}</span>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <span id="brush-streak-badge" class="text-[11px] font-black text-orange-300 bg-orange-950/90 px-2 py-0.5 rounded-full border border-orange-500/60 ${streakCount >= 2 ? '' : 'hidden'}">🔥 x${streakCount}</span>
        <span id="current-zone-badge" class="bg-amber-400 text-slate-950 text-[11px] font-black px-2 py-0.5 rounded-full tabular-nums">${activeQuad.zone}/5</span>
      </div>
    </div>
  `;
}

export function renderBattleView() {
  const isExplicit = hasExplicitBossSelection || store.state?.hasExplicitBossSelection || store.state?.selectedBossId === 'sugar_boss';
  if (!isExplicit && !isBattleRunning && !store.getBossColosseumState()?.isVictoryModalOpen && !store.getBossColosseumState()?.isDefeatModalOpen) {
    if (!sessionRotatedBossId) {
      if (typeof store.drawNextHygieneBossId === 'function') {
        sessionRotatedBossId = store.drawNextHygieneBossId(getActiveHeroId());
      } else {
        const randomIndex = Math.floor(Math.random() * ROTATING_VILLAINS.length);
        sessionRotatedBossId = ROTATING_VILLAINS[randomIndex];
      }
    }
    selectedBossId = sessionRotatedBossId;
    if (store.state) store.state.selectedBossId = selectedBossId;
  } else if (!isBattleRunning) {
    // Only re-derive from the store when there's no battle actively running.
    // While a battle IS running, selectedBossId is the single source of
    // truth for the boss that was locked in when it started -- re-reading
    // store.state.selectedBossId here on every render tick (HP updates,
    // timer ticks, any store.notify()) let an unrelated write to that field
    // silently swap the active boss mid-fight. The most common unrelated
    // writer is the real-time Firestore sync (hydrateFromCloud), which can
    // land mid-battle and overwrite store.state.selectedBossId with a stale
    // value from another explicit selection.
    selectedBossId = store.getSelectedBossId ? store.getSelectedBossId() : (store.state?.selectedBossId || selectedBossId);
  }
  const currentBoss = getBattleBoss(selectedBossId);
  const colState = store.getBossColosseumState ? store.getBossColosseumState() : {};

  // If a battle is not currently actively running and no end-of-battle modal is open, initialize phase & durations based on floss status
  if (!isBattleRunning && !colState.isVictoryModalOpen && !colState.isDefeatModalOpen) {
    if (shouldRunFlossBattle()) {
      battlePhase = 'floss';
      secondsRemaining = 120;
      totalDuration = 120;
    } else {
      battlePhase = 'brush';
      const bossDuration = getBattleDurationSec(currentBoss);
      secondsRemaining = bossDuration;
      totalDuration = bossDuration;
    }
  }

  if (!currentSugarHazard) {
    currentSugarHazard = getSugarHazardById(store.drawNextSugarHazardId(getActiveHeroId()));
  }

  const elapsed = totalDuration - secondsRemaining;
  const progressRatio = Math.min(1, elapsed / totalDuration);
  const hpPercent = secondsRemaining <= 0
    ? 0
    : Math.max(1, Math.min(100, Math.round(((colState.currentHp || (1 - progressRatio) * 100) / (colState.maxHp || 100)) * 100)));

  const mins = Math.floor(secondsRemaining / 60);
  const secs = secondsRemaining % 60;
  const timeStr = `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;

  const activeQuad = getDentalQuadrant(secondsRemaining, totalDuration);
  const showPip = colState.showPipCam !== false;

  // Parent Panel's per-kid, per-day Floss/Mouthwash toggles (ParentPortalView's
  // "hygiene-reminder-toggle-btn" buttons) -- shown as a persistent badge for
  // the whole battle, not just the pre/post blocking reminder screens, so the
  // kid sees what's expected of them the entire time the timer is running.
  const hygieneKid = store.getSelectedHero ? store.getSelectedHero() : store.getState().selectedHero;
  const hygieneKidId = hygieneKid?.id || (store.getSelectedKidId ? store.getSelectedKidId() : store.getState().selectedKidId);
  const showFlossBadge = hygieneKidId ? store.isHygieneReminderActive(hygieneKidId, 'floss') : false;
  const showMouthwashBadge = hygieneKidId ? store.isHygieneReminderActive(hygieneKidId, 'mouthwash') : false;
  const parentSettings = typeof store.getState === 'function' ? store.getState()?.parentSettings : null;
  const battleEncouragement = formatInterestEncouragement(hygieneKid, 'battle', parentSettings);

  // List of primary hygiene bosses for bottom villain dock
  const activeHeroId = store.getState?.()?.selectedHero?.id || null;
  const availableVillains = HYGIENE_BOSSES
    .filter(b => isBossVisibleToHero(b, activeHeroId))
    .map(b => ({
      id: b.id,
      name: b.name.replace(/^The\s+/i, ''),
      emoji: b.emoji || b.avatar || '🍬',
      color: b.color || '#f59e0b'
    }));
  const parentBosses = (store.getParentCustomBosses ? store.getParentCustomBosses() : [])
    .filter(pb => isBossVisibleToHero(pb, activeHeroId));
  parentBosses.forEach(pb => {
    if (!availableVillains.some(v => v.id === pb.id)) {
      availableVillains.push({
        id: pb.id,
        name: pb.name,
        emoji: pb.emoji || pb.avatar || '👾',
        color: pb.color || '#0284c7'
      });
    }
  });

  const isGuestPreview = isGuestPreviewSession(store.getState());
  const returnCtx = resolveBattleReturnContext();
  const visionCopy = getVisionHudCopy();
  const defaultRexCoachText = 'Get ready! Scrub in gentle circles on your top right teeth!';
  const captionDisplayText = (currentRexCoachText && currentRexCoachText !== defaultRexCoachText)
    ? currentRexCoachText
    : (battleEncouragement || currentRexCoachText || defaultRexCoachText);

  return `
    <div class="relative w-full ${isGuestPreview ? 'h-[calc(100vh-124px)] min-h-[480px]' : 'h-[calc(100vh-64px)] min-h-[540px]'} overflow-hidden bg-linear-to-b from-[#0f172a] via-[#1e1b4b] to-[#081a2e] text-white font-headline select-none">
      
      <!-- ================= 1. FULL VIEWPORT 3D WEBGL ARENA CANVAS ================= -->
      <canvas id="battle-webgl-canvas" tabindex="0" role="application" aria-label="Toothbrush battle arena. Press Space or Enter to deflect falling sugar attacks and sweep Sweet-Tooth sprites." class="absolute inset-0 w-full h-full z-0 block cursor-crosshair focus-visible:ring-2 focus-visible:ring-cyan-400"></canvas>

      <!-- ================= 1B. PULSING DIRECTIONAL ARROW -- POINTS AT THE NEXT ZONE TO BRUSH ================= -->
      ${activeQuad.brushPosition ? `
        <div id="zone-direction-arrow" class="${battlePhase === 'brush' ? 'flex' : 'hidden'} absolute z-10 pointer-events-none flex-col items-center transition-all duration-500" style="left: ${activeQuad.brushPosition.x}%; top: ${activeQuad.brushPosition.y}%; transform: translate(-50%, -50%);">
          <span class="text-2xl sm:text-3xl drop-shadow-[0_0_10px_rgba(6,182,212,0.9)] animate-bounce" style="transform: rotate(${activeQuad.brushPosition.rotation || 0}deg);">⬇️</span>
          <span class="block w-8 h-8 sm:w-10 sm:h-10 rounded-full border-2 border-cyan-300/80 -mt-3 animate-ping"></span>
        </div>
      ` : ''}

      <!-- The rotating YouTube song PiP is NOT rendered here: it lives as a
           body-level node (see ensureBattleVideoPipRoot() below) because
           this whole template is torn down and rebuilt on every store
           re-render, which would otherwise restart the video constantly. -->

      <!-- ================= 2. FLOW-BASED RESPONSIVE HUD OVERLAY ================= -->
      <div class="relative flex flex-col justify-between h-full w-full pointer-events-none">

        <!-- ================= 2A. STREAMLINED TWO-BAND TOP HUD STACK ================= -->
        <section id="battle-top-hud" class="relative w-full max-w-3xl mx-auto px-3 sm:px-4 pt-2.5 sm:pt-3 flex flex-col gap-1.5 sm:gap-2 pointer-events-none">
          <div id="battle-header-rows" class="flex flex-col gap-2">

            <!-- Band 1: Contextual Exit Pill, Centered Countdown Timer, Compact Options Trigger -->
            <div id="battle-top-bar" class="relative z-45 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
              <div class="justify-self-start pointer-events-auto flex items-center">
                <button id="battle-quit-btn" type="button" class="min-w-[44px] min-h-[44px] bg-linear-to-b from-amber-400 to-amber-500 hover:brightness-110 text-slate-950 font-black text-xs sm:text-sm px-3 sm:px-3.5 py-2 rounded-full border-2 border-amber-200 shadow-[0_3px_0_0_#b45309] flex items-center justify-center gap-1 active:translate-y-0.5 active:shadow-none transition-all shrink-0 cursor-pointer" title="${escapeHtml(returnCtx.actionLabel)}" aria-label="${escapeHtml(buildLabelInName(returnCtx.shortLabel, returnCtx.actionLabel))}">
                  ${renderIcon('arrow_back', { className: 'text-lg sm:text-xl font-black' })}
                  <span class="truncate max-w-[92px] sm:max-w-none">${escapeHtml(returnCtx.shortLabel)}</span>
                </button>
              </div>

              <div class="justify-self-center pointer-events-auto">
                <div id="battle-timer-capsule" class="bg-slate-900/90 backdrop-blur-md px-4 sm:px-5 py-1.5 rounded-full border-2 ${battlePhase === 'floss' ? 'border-emerald-400 shadow-[0_0_18px_rgba(16,185,129,0.5)]' : 'border-amber-400 shadow-[0_0_18px_rgba(251,191,36,0.45)]'} flex items-center gap-1.5 sm:gap-2">
                  ${renderIcon('timer', { id: 'battle-timer-icon', className: `${battlePhase === 'floss' ? 'text-emerald-400' : 'text-amber-400'} text-xl sm:text-2xl animate-pulse` })}
                  <span id="battle-timer-display" class="font-headline text-xl sm:text-2xl font-black tabular-nums ${battlePhase === 'floss' ? 'text-emerald-300 drop-shadow-[0_0_10px_rgba(16,185,129,0.85)]' : 'text-amber-300 drop-shadow-[0_0_10px_rgba(251,191,36,0.85)]'} tracking-wider">
                    ${timeStr}
                  </span>
                </div>
              </div>

              <div class="justify-self-end pointer-events-auto flex items-center justify-end">
                <button id="battle-options-toggle-btn" type="button" aria-expanded="${isBattleOptionsOpen ? 'true' : 'false'}" aria-controls="battle-options-drawer" title="Battle Options" aria-label="${escapeHtml(buildLabelInName('Options', 'Battle Options'))}" class="min-w-[44px] min-h-[44px] px-2.5 py-1 rounded-full bg-slate-900/90 backdrop-blur-md border border-slate-600/80 text-slate-100 hover:bg-slate-800 active:scale-95 transition-all flex flex-col items-center justify-center shadow-sm cursor-pointer">
                  ${renderIcon('tune', { className: 'text-[18px] leading-none' })}
                  <span class="text-[10px] font-bold leading-none mt-0.5 text-slate-300">Options</span>
                </button>
              </div>
            </div>

            <!-- Band 2: Combined Boss Health (or Floss Progress) & Active Brushing Zone Card -->
            <div id="battle-status-card" class="relative z-20 w-full bg-slate-900/88 backdrop-blur-md px-3 py-2 sm:px-3.5 sm:py-2.5 rounded-2xl border border-slate-700/80 shadow-lg flex flex-col gap-2 pointer-events-auto">
              <div id="battle-boss-hp-card" class="w-full">
                ${battlePhase === 'floss' ? `
                  <div id="floss-hp-content" class="flex items-center justify-between gap-2.5 w-full">
                    <div class="flex items-center gap-2 min-w-0">
                      <span class="text-lg sm:text-xl shrink-0" aria-hidden="true">🧵</span>
                      <span class="text-xs font-black text-emerald-300 uppercase tracking-wider truncate">FLOSS BATTLE</span>
                    </div>
                    <div class="flex items-center gap-2 flex-1 max-w-[160px] sm:max-w-[220px] shrink-0">
                      <div class="w-full bg-slate-950 h-2.5 rounded-full overflow-hidden border border-emerald-400/40">
                        <div id="floss-progress-bar" class="h-full bg-linear-to-r from-emerald-500 to-teal-400 rounded-full transition-all duration-300 shadow-[0_0_8px_rgba(16,185,129,0.8)]" style="width: ${Math.round(((120 - secondsRemaining) / 120) * 100)}%;"></div>
                      </div>
                      <span class="text-xs font-extrabold text-emerald-400 shrink-0 tabular-nums">${Math.round(((120 - secondsRemaining) / 120) * 100)}%</span>
                    </div>
                  </div>
                ` : renderBrushBossHpContentHtml(currentBoss, hpPercent)}
              </div>

              <div id="battle-phase-banner-slot" class="w-full">
                ${battlePhase === 'floss' ? `
                  <div id="floss-banner-container" class="relative z-20 w-full flex flex-col items-center gap-1.5 pointer-events-none">
                    <div id="floss-active-banner" class="w-full bg-slate-950/90 border border-emerald-400 px-3 py-1 rounded-full shadow-[0_0_12px_rgba(16,185,129,0.35)] flex items-center justify-center gap-2 animate-pulse">
                      <span class="text-sm shrink-0" aria-hidden="true">🧵</span>
                      <span class="text-xs font-black text-emerald-300 uppercase tracking-wide shrink-0">FLOSS BATTLE:</span>
                      <span id="floss-zone-status-text" class="text-xs font-bold text-white truncate">Clean between your teeth!</span>
                    </div>
                    <button id="battle-done-floss-btn" type="button" class="pointer-events-auto min-h-[44px] bg-linear-to-r from-emerald-400 via-teal-400 to-cyan-400 hover:brightness-110 text-slate-950 font-headline font-black text-xs px-5 py-2 rounded-full shadow-lg border-2 border-white/40 active:scale-95 transition-all flex items-center gap-1.5 cursor-pointer">
                      ${renderIcon('check_circle', { className: 'text-base font-black' })} Done Flossing! 🪥
                    </button>
                  </div>
                ` : renderActiveZoneBannerHtml(activeQuad, brushStreakCount)}
              </div>
            </div>

            <!-- Single Rotating Caption Line: Rex Coach Tips / Interest Encouragement / Live Hype Captions -->
            <div id="battle-caption-slot" class="relative z-20 w-full flex justify-center pointer-events-none">
              <div id="rex-coach-strip" ${battleEncouragement ? 'data-interest-encouragement="battle"' : ''} class="${activeHypeCaptionLine ? 'hidden' : 'inline-flex'} max-w-full bg-[#0f1b32]/85 backdrop-blur-md border border-[#00df9f]/50 rounded-full px-3 py-1 items-center gap-1.5 shadow-sm">
                <span class="w-5 h-5 rounded-full bg-[#00df9f]/20 border border-[#00df9f]/80 flex items-center justify-center shrink-0" aria-hidden="true">
                  ${renderIcon('cruelty_free', { className: 'text-[#3ffdb8] text-[13px]', filled: true })}
                </span>
                <p id="rex-dialogue-bubble" aria-live="polite" class="text-xs font-bold text-[#d8e2ff] truncate leading-tight m-0">${escapeHtml(captionDisplayText)}</p>
              </div>
              <div id="battle-hype-caption" role="status" aria-live="polite" aria-atomic="true" class="flex justify-center max-w-full pointer-events-none">
                <div id="battle-hype-caption-pill" class="${activeHypeCaptionLine ? 'inline-flex' : 'hidden'} items-center gap-1.5 bg-slate-900/95 border border-cyan-400/90 text-slate-100 px-3 py-1 rounded-full shadow-[0_0_14px_rgba(6,182,212,0.4)] max-w-full">
                  ${renderIcon('campaign', { className: 'text-sm text-amber-300 shrink-0' })}
                  <span id="battle-hype-caption-text" class="text-xs font-headline font-black tracking-wide text-cyan-100 truncate">${activeHypeCaptionLine ? escapeHtml(activeHypeCaptionLine) : ''}</span>
                </div>
              </div>
            </div>

            <!-- Consolidated Prioritized Alert Slot (Only highest-priority active banner shown) -->
            <div id="battle-priority-alert-slot" class="relative z-20 w-full flex flex-col items-center pointer-events-none empty:hidden">
              <!-- Priority 1: Deflect Flurry Incoming Hazard -->
              <div id="deflect-flurry-banner" class="hidden w-full justify-center transition-all duration-300 opacity-0 scale-90">
                <div class="bg-linear-to-r from-amber-500 via-rose-500 to-amber-500 text-slate-950 font-headline font-black text-xs sm:text-sm px-4 py-1.5 rounded-full shadow-[0_0_24px_rgba(245,158,11,0.9)] border-2 border-white animate-bounce flex items-center gap-2 max-w-full">
                  <span id="deflect-hazard-emoji" class="text-base shrink-0">${currentSugarHazard?.emoji || '🍬'}</span>
                  <span id="deflect-hazard-text" class="truncate">${currentSugarHazard ? `${currentSugarHazard.name.toUpperCase()} INCOMING! DEFLECT!` : 'SUGAR HAZARD! SCRUB TO DEFLECT!'}</span>
                  <span class="text-base shrink-0">🛡️</span>
                </div>
              </div>

              <!-- Priority 2: Boss Sugar Shield Banner -->
              <div id="boss-shield-banner" class="${battlePhase === 'brush' && colState.isShieldActive ? 'flex opacity-100 scale-100' : 'hidden opacity-0 scale-90'} bg-amber-950/95 border-2 border-amber-400 px-3.5 py-1 rounded-full shadow-[0_0_18px_rgba(241,196,15,0.65)] items-center gap-1.5 transition-all duration-300">
                <span class="text-sm shrink-0">🛡️</span>
                <span class="text-[11px] sm:text-xs font-black text-amber-300 uppercase tracking-wide">SUGAR SHIELD! SCRUB TO CRACK IT!</span>
              </div>

              <!-- Priority 3: Timed Mini-Challenge Banner -->
              <div id="mini-challenge-banner" class="hidden w-full justify-center transition-all duration-300 opacity-0 scale-90">
                <div class="bg-linear-to-r from-amber-400 to-cyan-400 text-slate-950 font-headline font-black text-[11px] sm:text-xs px-4 py-1.5 rounded-full shadow-[0_0_18px_rgba(20,216,255,0.45)] border-2 border-amber-200/80 flex items-center gap-2">
                  <span class="text-sm shrink-0" aria-hidden="true">⭐</span>
                  <span id="mini-challenge-label">MINI-CHALLENGE!</span>
                  <span id="mini-challenge-countdown" class="bg-slate-950/90 text-amber-300 px-2 py-0.5 rounded-full tabular-nums">6s</span>
                </div>
              </div>

              <!-- Priority 4: Parent-Set Floss / Mouthwash Reminder Badges (paused during urgent alerts) -->
              ${battlePhase === 'brush' && (showFlossBadge || showMouthwashBadge) ? `
                <div id="hygiene-reminder-hud-badges" class="${colState.isShieldActive ? 'hidden' : 'flex'} flex-wrap items-center justify-center gap-1.5">
                  ${showFlossBadge ? `
                    <span id="floss-reminder-hud-badge" class="flex items-center gap-1 text-[11px] font-black text-emerald-300 bg-emerald-950/85 border border-emerald-400/60 px-2.5 py-0.5 rounded-full shadow-sm backdrop-blur-xs">
                      ${renderIcon('health_and_safety', { className: 'text-sm', filled: true })}
                      Floss Time! 🦷
                    </span>
                  ` : ''}
                  ${showMouthwashBadge ? `
                    <span id="mouthwash-reminder-hud-badge" class="flex items-center gap-1 text-[11px] font-black text-secondary bg-secondary/15 border border-secondary/50 px-2.5 py-0.5 rounded-full shadow-sm backdrop-blur-xs">
                      ${renderIcon('water_drop', { className: 'text-sm', filled: true })}
                      Rinse with Mouthwash after!
                    </span>
                  ` : ''}
                </div>
              ` : ''}
            </div>
          </div>

          <!-- Collapsible Battle Options Drawer (Secondary Controls Tucked Out of Default Stage) -->
          <div id="battle-options-drawer" role="region" aria-label="Battle Options" class="${isBattleOptionsOpen ? 'flex' : 'hidden'} absolute top-14 right-3 sm:right-4 z-50 w-[min(calc(100vw-24px),340px)] bg-slate-950/95 backdrop-blur-xl border-2 border-cyan-400/60 rounded-3xl p-3.5 shadow-[0_20px_50px_rgba(0,0,0,0.85)] flex-col gap-3 pointer-events-auto">
            <div class="flex items-center justify-between gap-2 pb-1 border-b border-slate-800">
              <div class="flex items-center gap-1.5">
                ${renderIcon('tune', { className: 'text-cyan-300 text-lg' })}
                <span class="text-sm font-black text-white tracking-wide">Battle Options</span>
              </div>
              ${renderIconButton({ icon: 'close', label: 'Close Battle Options', id: 'battle-options-close-btn', className: 'min-w-[44px] min-h-[44px] rounded-full bg-slate-900 border border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white flex items-center justify-center active:scale-95 transition-all cursor-pointer', title: 'Close Battle Options', iconClass: 'text-lg' })}
            </div>

            <div class="flex flex-col gap-1.5">
              <span class="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">Song &amp; Rhythm</span>
              <div class="flex items-center justify-between gap-2">
                ${renderToggleGroup({
                  id: 'battle-video-pip-controls',
                  ariaLabel: 'Battle song video controls',
                  className: 'flex items-center gap-2',
                  items: [
                    {
                      id: 'battle-video-pip-toggle',
                      pressed: battleMediaController.isPipPlaying(),
                      ariaLabel: battleMediaController.isPipPlaying() ? 'Pause battle song' : 'Play battle song',
                      title: battleMediaController.isPipPlaying() ? 'Pause battle song' : 'Play battle song',
                      className: 'min-w-[44px] min-h-[44px] rounded-full bg-slate-900/90 border-2 border-cyan-400/80 text-cyan-300 flex items-center justify-center hover:bg-slate-800 active:scale-95 shadow-sm cursor-pointer',
                      content: renderIcon(battleMediaController.isPipPlaying() ? 'pause' : 'play_arrow', { id: 'battle-video-pip-toggle-icon', className: 'text-lg sm:text-xl' })
                    },
                    {
                      id: 'battle-video-pip-mute',
                      pressed: battleMediaController.isPipEffectivelyMuted(),
                      ariaLabel: battleMediaController.isPipEffectivelyMuted() ? 'Unmute battle song' : 'Mute battle song',
                      title: battleMediaController.isPipEffectivelyMuted() ? 'Unmute battle song' : 'Mute battle song',
                      className: `min-w-[44px] min-h-[44px] rounded-full bg-slate-900/90 border-2 ${battleMediaController.isPipEffectivelyMuted() ? 'border-amber-400/80 text-amber-300' : 'border-cyan-400/80 text-cyan-300'} flex items-center justify-center hover:bg-slate-800 active:scale-95 shadow-sm cursor-pointer`,
                      content: renderIcon(battleMediaController.isPipEffectivelyMuted() ? 'volume_off' : 'volume_up', { id: 'battle-video-pip-mute-icon', className: 'text-lg sm:text-xl' })
                    }
                  ]
                })}
                ${renderIconButton({ icon: battleMediaController.isMusicEnabled() ? 'music_note' : 'music_off', label: 'Toggle Rhythm', id: 'rhythm-toggle-btn', className: 'min-w-[44px] min-h-[44px] rounded-full bg-slate-900/90 border-2 border-slate-600 text-sky-400 flex items-center justify-center hover:bg-slate-800 active:scale-95 shadow-sm cursor-pointer', title: 'Toggle Rhythm', attrs: { 'aria-pressed': String(battleMediaController.isMusicEnabled()) }, iconClass: 'text-lg sm:text-xl' })}
              </div>
            </div>

            <div class="flex flex-col gap-1.5">
              <span class="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">Magic Mirror</span>
              <div class="flex items-center gap-2">
                ${renderIconButton({ icon: 'cameraswitch', label: 'Flip Camera', id: 'camera-flip-btn', className: 'min-w-[44px] min-h-[44px] rounded-full bg-slate-900/90 border-2 border-amber-400/80 text-amber-300 flex items-center justify-center hover:bg-slate-800 active:scale-95 shadow-sm cursor-pointer shrink-0', title: 'Flip Camera', iconClass: 'text-lg sm:text-xl' })}
                <button id="vision-fallback-toggle-btn" type="button" class="flex-1 min-h-[44px] bg-slate-900/90 hover:bg-slate-800 border border-amber-500/70 text-amber-200 text-xs font-bold px-3.5 py-2 rounded-full shadow active:scale-95 transition-all cursor-pointer flex items-center justify-center gap-1.5">
                  ${escapeHtml(visionCopy.toggleLabel)}
                </button>
              </div>
            </div>

            <div class="flex flex-col gap-1.5">
              <span class="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">Switch Villain</span>
              ${renderToggleGroup({
                id: 'villain-switcher-dock',
                ariaLabel: 'Villain switcher',
                className: 'w-full bg-slate-900/95 border border-slate-700/90 rounded-2xl p-1.5 flex items-center gap-1.5 overflow-x-auto',
                items: availableVillains.map((v) => {
                  const isSelected = v.id === selectedBossId;
                  return {
                    pressed: isSelected,
                    ariaLabel: v.name,
                    title: v.name,
                    dataAttrs: { 'data-villain-id': v.id },
                    className: `villain-switch-btn shrink-0 min-w-[44px] min-h-[44px] flex items-center justify-center gap-1 px-2.5 py-1 rounded-full text-base font-black transition-all cursor-pointer ${isSelected ? 'bg-linear-to-r from-amber-400 to-amber-500 text-slate-950 shadow-md ring-2 ring-amber-300 scale-105' : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700'}`,
                    content: `${renderDecorativeIcon(v.emoji)}<span class="text-xs whitespace-nowrap">${escapeHtml(v.name)}</span>`
                  };
                })
              })}
            </div>
          </div>

          <!-- Compact Upper-Left Magic Mirror Preview & Plain-Language Status Pill -->
          <div id="pip-window" class="relative z-20 flex flex-col items-start gap-1 max-w-[calc(100%-116px)] pointer-events-none transition-all duration-300 ${showPip ? '' : 'opacity-0 w-px h-px overflow-hidden'}">
            <div id="pip-camera-frame" class="${isCameraActive ? 'flex' : 'hidden'} w-24 sm:w-28 bg-slate-900/88 backdrop-blur-md border-2 border-cyan-400 rounded-2xl p-1 shadow-[0_0_16px_rgba(34,211,238,0.28)] relative flex-col overflow-hidden pointer-events-auto">
              <div class="w-full h-20 sm:h-24 bg-slate-950 rounded-xl flex flex-col items-center justify-center relative overflow-hidden">
                <video id="ar-camera-feed" class="w-full h-full object-cover transform -scale-x-100 ${isCameraActive ? '' : 'hidden'}" autoplay playsinline muted></video>
                <div id="pip-placeholder" class="absolute inset-0 flex flex-col items-center justify-center p-1.5 text-center ${isCameraActive ? 'hidden' : ''}">
                  <span class="text-2xl sm:text-3xl" aria-hidden="true">🛡️</span>
                </div>
                <span id="vision-live-dot" class="absolute bottom-1 right-1 w-2.5 h-2.5 rounded-full border border-slate-950 ${isCameraActive ? 'bg-emerald-400 animate-ping' : 'bg-cyan-400 animate-pulse'}"></span>
              </div>
            </div>

            <div id="vision-status-badge" class="${isCameraActive || isMicActive || sensorMode === 'audio' ? 'inline-flex' : 'sr-only sm:inline-flex'} items-center bg-slate-900/90 border border-cyan-400/60 px-2.5 py-0.5 rounded-full text-[11px] font-bold text-cyan-200 shadow-sm backdrop-blur-xs truncate max-w-full pointer-events-none">
              ${escapeHtml(visionCopy.statusLabel)}
            </div>
          </div>

          <!-- Camera Recovery HUD Panel (shown when camera access is blocked/busy/missing during battle) -->
          <div id="battle-sensor-recovery-panel" class="${isSensorRecoveryOpen && sensorErrorState && !isAwaitingPreflight ? '' : 'hidden'} relative z-35 pointer-events-auto mt-1 w-64 sm:w-72 max-w-[calc(100vw-24px)]">
            ${isSensorRecoveryOpen && sensorErrorState && !isAwaitingPreflight ? renderBattleSensorRecoveryHtml() : ''}
          </div>
        </section>

        <!-- ================= 3. SLIM SINGLE-ROW BOTTOM ACTION DOCK ================= -->
        <footer id="battle-bottom-dock" class="relative z-20 w-full max-w-2xl mx-auto px-3 sm:px-4 pb-3 sm:pb-4 pt-1 flex flex-col items-center pointer-events-none">
          <div id="supernova-hud" class="${battlePhase === 'brush' ? 'flex' : 'hidden'} w-full max-w-xl bg-slate-900/80 backdrop-blur-md border border-slate-700/70 rounded-full p-1.5 items-stretch justify-center gap-1.5 sm:gap-2 shadow-lg pointer-events-auto">
              <!-- Left: Minty Foam Blast Button + Horizontal Charge Bar -->
              <div id="blast-hud-left" class="flex-1 min-w-0">
                <button id="supernova-blast-btn" type="button" title="Minty Fresh Blast" aria-label="${escapeHtml(buildLabelInName('BLAST!', 'Minty Fresh Blast'))}" class="w-full min-h-[48px] rounded-full px-2 sm:px-3 py-2 border-2 flex flex-col items-center justify-center gap-1 shadow-md transition-all ${(colState.choreSupernovaCharge || 0) >= 40 ? 'bg-linear-to-r from-amber-400 to-emerald-400 text-slate-950 border-cyan-200 shadow-[0_0_16px_rgba(16,185,129,0.7)] animate-pulse cursor-pointer' : 'bg-slate-900/95 text-cyan-300 border-cyan-400/70 cursor-not-allowed'}" ${(colState.choreSupernovaCharge || 0) >= 40 ? '' : 'disabled'}>
                  <span id="supernova-blast-label" class="text-[11px] sm:text-xs font-black tracking-wide uppercase leading-none whitespace-nowrap">BLAST! ${renderDecorativeIcon('🌟')}</span>
                  <div class="w-12 sm:w-16 max-w-full h-1.5 bg-slate-950 rounded-full overflow-hidden border border-slate-700">
                    <div id="supernova-charge-bar" class="h-full bg-linear-to-r from-cyan-400 to-emerald-400 rounded-full transition-all duration-300" style="width: ${Math.min(100, Math.round(colState.choreSupernovaCharge || 0))}%;"></div>
                  </div>
                </button>
              </div>

              <!-- Center: Manual Scrub Fallback Trigger (camera-off mode) -->
              <button id="fallback-scrub-btn" type="button" class="${isCameraActive ? 'hidden' : 'flex'} flex-1 min-w-0 min-h-[48px] items-center justify-center gap-1 bg-linear-to-r from-emerald-400 to-cyan-400 hover:brightness-110 text-slate-950 font-black text-[11px] sm:text-xs tracking-wide px-2.5 sm:px-3 py-2 rounded-full border-2 border-white/60 shadow-[0_4px_14px_rgba(16,185,129,0.45)] active:scale-95 transition-all cursor-pointer focus-visible:ring-2 focus-visible:ring-cyan-400 whitespace-nowrap">
                <span aria-hidden="true">🪥</span>
                <span>SCRUB!</span>
              </button>

              <!-- Docked Single-Pointer Deflect & Sweep Button (WCAG 2.2 SC 2.1.1 & 2.5.7) -->
              <button id="battle-deflect-sweep-btn" type="button" title="Deflect sugar attacks and sweep Sweet-Tooth sprites (Space or Enter)" aria-label="${escapeHtml(buildLabelInName('DEFLECT & SWEEP', 'Deflect sugar attacks and sweep Sweet-Tooth sprites'))}" class="flex flex-[1.25] min-w-[44px] min-h-[48px] items-center justify-center gap-1 bg-[#0d1523]/95 hover:bg-[#142033] text-amber-300 font-black text-[11px] sm:text-xs tracking-wide px-2.5 sm:px-3 py-2 rounded-full border-2 border-amber-400/80 shadow-[0_0_16px_rgba(245,158,11,0.3)] active:scale-95 transition-all cursor-pointer focus-visible:ring-2 focus-visible:ring-cyan-400">
                <span aria-hidden="true">🛡️</span>
                <span class="truncate">DEFLECT &amp; SWEEP</span>
              </button>

              <!-- Right: Minty Shield Button + Horizontal Charge Bar -->
              ${(() => {
                const shieldVisibleText = mintyShieldActive ? `${Math.max(1, Math.ceil(mintyShieldRemainingSec))}s` : 'SHIELD';
                const shieldContext = mintyShieldActive ? 'Minty Shield active' : 'Minty Shield';
                return `
              <div id="shield-hud-right" class="flex-1 min-w-0">
                <button id="minty-shield-btn" type="button" data-active="${mintyShieldActive ? 'true' : 'false'}" title="Minty Shield" aria-label="${escapeHtml(buildLabelInName(shieldVisibleText, shieldContext))}" class="w-full min-h-[48px] rounded-full px-2 sm:px-3 py-2 border-2 flex flex-col items-center justify-center gap-1 shadow-md transition-all ${mintyShieldActive ? 'bg-linear-to-r from-cyan-300 to-sky-400 text-slate-950 border-white shadow-[0_0_16px_rgba(56,189,248,0.85)] cursor-pointer' : (mintyShieldCharge >= 40 ? 'bg-linear-to-r from-sky-400 to-cyan-400 text-slate-950 border-cyan-200 shadow-lg animate-pulse cursor-pointer' : 'bg-slate-900/95 text-sky-300 border-sky-400/70 cursor-not-allowed')}" ${(mintyShieldCharge >= 40 || mintyShieldActive) ? '' : 'disabled'}>
                  <span class="text-[11px] sm:text-xs font-black tracking-wide uppercase leading-none whitespace-nowrap"><span id="minty-shield-label">${shieldVisibleText}</span> ${renderDecorativeIcon('❄️')}</span>
                  <div class="w-12 sm:w-16 max-w-full h-1.5 bg-slate-950 rounded-full overflow-hidden border border-slate-700">
                    <div id="minty-shield-charge-bar" class="h-full bg-sky-400 rounded-full transition-all duration-300" style="width: ${mintyShieldActive ? 100 : Math.min(100, Math.round(mintyShieldCharge))}%;"></div>
                  </div>
                </button>
              </div>
                `;
              })()}
          </div>
        </footer>
      </div>

      <!-- Comic Deflect Hit Popup -->
      <div id="comic-hit-badge" class="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 pointer-events-none opacity-0 transition-all duration-300 z-35 text-center">
        <span class="bg-linear-to-r from-emerald-400 via-cyan-400 to-emerald-400 text-slate-950 font-headline text-base sm:text-lg font-black px-6 py-2.5 rounded-full shadow-2xl border-3 border-white scale-125">
          DEFLECTED! 🛡️✨
        </span>
      </div>

      <!-- ================= 9. COUNTDOWN INTRO OVERLAY ("3... 2... 1... BRUSH!") ================= -->
      <div id="battle-intro-countdown" class="absolute inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs pointer-events-none transition-opacity duration-500 opacity-0 hidden">
        <div id="intro-countdown-text" class="text-7xl sm:text-9xl font-black text-amber-300 drop-shadow-[0_0_40px_rgba(251,191,36,0.95)] animate-bounce">
          3
        </div>
      </div>

      <!-- ================= 9B. PRE-FLIGHT SENSOR READINESS OVERLAY ================= -->
      ${isGuestPreview ? `
        <section id="battle-preflight-overlay" aria-labelledby="battle-preflight-title" class="${isAwaitingPreflight ? '' : 'hidden'} absolute inset-0 z-40 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 pt-16 sm:p-4 overflow-y-auto animate-fade-in">
          <div id="battle-preflight-card-slot" class="w-full max-w-sm flex flex-col items-center gap-3">
            ${isAwaitingPreflight ? renderBattlePreflightInlineHtml() : ''}
          </div>
        </section>
      ` : `
        <div id="battle-preflight-overlay" data-modal-backdrop class="${isAwaitingPreflight ? '' : 'hidden'} absolute inset-0 z-40 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 animate-fade-in">
          <div id="battle-preflight-card-slot" class="w-full max-w-sm flex flex-col items-center gap-3">
            ${isAwaitingPreflight ? renderBattlePreflightDialogHtml() : ''}
          </div>
        </div>
      `}

      <!-- ================= 10. CELEBRATORY VICTORY MODAL ================= -->
      ${renderVictoryModal(colState, currentBoss)}

      <!-- ================= 11. REWARD-FREE DEFEAT MODAL (QUIT BEFORE TIMER ENDS) ================= -->
      ${renderDefeatModal(colState)}

    </div>
  `;
}

function renderVictoryModal(colState, selectedBoss) {
  if (!colState.isVictoryModalOpen) return '';
  // Show the boss that was actually defeated (recorded at victory time), not
  // whatever selectedBossId points at now -- it can change while the modal is
  // open (cloud sync removing a custom boss, rotation, ...).
  // getBattleBoss() never returns null -- it falls back to the first hygiene
  // boss for an unknown id -- so only switch when the id actually resolved.
  const defeatedBossId = colState.victoryReward?.bossId;
  const defeatedBoss = (defeatedBossId && defeatedBossId !== selectedBoss?.id)
    ? getBattleBoss(defeatedBossId)
    : null;
  const currentBoss = (defeatedBoss && defeatedBoss.id === defeatedBossId) ? defeatedBoss : selectedBoss;

  const reward = colState.victoryReward || {
    bossName: currentBoss.name,
    cleansedTitle: currentBoss.cleansedTitle || 'Minty Friend 🍬',
    trophyId: currentBoss.trophyRelicId || 'trophy_sugar_bandit',
    coins: currentBoss.rewardCoins || 50,
    xp: currentBoss.rewardXP || 75,
    sparks: currentBoss.rewardSparks || 15
  };

  const trophyTitle = reward.trophyId === 'trophy_sugar_bandit'
    ? "Sugar Bandit's Golden Candy Crown"
    : reward.trophyId === 'trophy_plaque_kraken'
      ? "Plaque Kraken's Pearly Goblet"
      : "Shiny Hero Trophy";
  const hygieneKid = store.getSelectedHero ? store.getSelectedHero() : store.getState().selectedHero;
  const hygieneKidId = hygieneKid?.id || (store.getSelectedKidId ? store.getSelectedKidId() : store.getState().selectedKidId);
  const showMouthwashInModal = hygieneKidId && store.isHygieneReminderActive(hygieneKidId, 'mouthwash');
  const isMouthwashAcknowledged = hygieneKidId ? store.hasAcknowledgedHygieneReminderToday(hygieneKidId, 'mouthwash') : false;
  const unlockedBadgeIds = Array.isArray(reward.badgesUnlocked) && reward.badgesUnlocked.length > 0
    ? reward.badgesUnlocked
    : (Array.isArray(hygieneKid?.dentalBadges) ? hygieneKid.dentalBadges : (store.state?.dentalBadges || []));
  const unlockedBadgeObjects = DENTAL_BADGES.filter(b => unlockedBadgeIds.includes(b.id));
  const validatedCleansedImage = safeImageUrl(currentBoss.cleansedImage);
  const resolvedCleansedImage = validatedCleansedImage ? safeImageUrl(resolvePublicAssetUrl(validatedCleansedImage)) : '';
  const cleansedFallbackAvatar = currentBoss.cleansedAvatar || currentBoss.avatar || '✨';

  return `
    <div id="colosseum-victory-modal" data-modal-backdrop class="fixed inset-0 z-40 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in">
      <div ${modalDialogAttrs('colosseum-victory', 'colosseum-victory-title')} class="w-full max-w-sm bg-[#0b1320] border-4 border-emerald-400 rounded-3xl p-5 sm:p-6 shadow-[0_20px_50px_rgba(0,0,0,0.9)] flex flex-col items-center text-center relative overflow-hidden">
        
        <!-- Transformed Cleansed Boss Hero Avatar with Animated Rainbow Aura -->
        <div class="relative mb-3 flex items-center justify-center">
          <div class="absolute -inset-3 rounded-full bg-linear-to-r from-pink-500 via-amber-400 via-emerald-400 via-cyan-400 to-purple-500 blur-md opacity-85 animate-pulse"></div>
          <div class="relative w-24 h-24 sm:w-28 sm:h-28 rounded-full border-4 border-emerald-400 bg-slate-900/90 overflow-hidden shadow-[0_0_35px_rgba(52,211,153,0.8)] flex items-center justify-center">
            ${resolvedCleansedImage
              ? `<img id="victory-cleansed-boss-img" src="${escapeHtml(resolvedCleansedImage)}" alt="${escapeHtml(reward.cleansedTitle)}" data-fallback-avatar="${escapeHtml(cleansedFallbackAvatar)}" class="w-full h-full object-cover" />`
              : `<span class="text-5xl animate-bounce">${escapeHtml(cleansedFallbackAvatar)}</span>`
            }
          </div>
          <div class="absolute -bottom-1 -right-1 bg-amber-400 text-slate-950 rounded-full p-1 border-2 border-white text-xs font-black shadow-sm flex items-center justify-center">
            ✨
          </div>
        </div>

        <h2 id="colosseum-victory-title" class="font-headline font-black text-xl sm:text-2xl text-emerald-400 tracking-tight uppercase">
          VILLAIN CLEANSED! 🎉
        </h2>
        <p class="font-headline font-bold text-xs text-slate-300 mt-1">
          ${escapeHtml(reward.bossName)} transformed into ${escapeHtml(reward.cleansedTitle)}!
        </p>

        <div class="w-full bg-slate-950/90 rounded-2xl p-3 border-2 border-amber-400/50 flex flex-col items-center gap-1 my-3 shadow-inner">
          <span class="text-[9px] font-black uppercase text-amber-400 tracking-wider">🌟 UNLOCKED 3D HQ TROPHY RELIC</span>
          <span class="font-headline font-black text-xs sm:text-sm text-white">${trophyTitle}</span>
          <span class="text-[10px] text-slate-400">Permanently spotlighted in your Hero HQ hideout!</span>
        </div>

        ${reward.dailyStreakMilestoneHit ? `
          <div class="w-full bg-orange-950/80 rounded-2xl p-2.5 border-2 border-orange-400/60 flex flex-col items-center gap-0.5 mb-3 shadow-[0_0_20px_rgba(251,146,60,0.3)] animate-pulse">
            <span class="text-[9px] font-black uppercase text-orange-300 tracking-wider">🔥 ${reward.dailyStreakMilestoneHit}-DAY BRUSH STREAK!</span>
            <span class="font-headline font-black text-xs text-white">+${reward.dailyStreakMilestoneBonusCoins} BONUS COINS 🪙</span>
          </div>
        ` : ''}

        ${unlockedBadgeObjects.length > 0 ? `
          <div class="w-full bg-slate-950/90 rounded-2xl p-2.5 border border-cyan-400/40 flex flex-wrap items-center justify-center gap-1.5 mb-3">
            ${unlockedBadgeObjects.map(b => `
              <span class="px-2 py-0.5 rounded-full bg-cyan-950/80 border border-cyan-400/50 text-[10px] font-black text-cyan-300 flex items-center gap-1">
                <span>${b.icon || '🏅'}</span>
                <span>${escapeHtml(b.title || b.name)}</span>
              </span>
            `).join('')}
          </div>
        ` : ''}

        <div class="w-full bg-slate-950/90 rounded-2xl p-2.5 border-2 border-slate-800 flex items-center justify-around mb-3 shadow-inner">
          <div class="flex flex-col items-center">
            <span class="text-xs text-slate-400 font-bold">COINS 🪙</span>
            <span id="victory-coin-counter" data-target-coins="${reward.coins}" class="font-headline font-black text-base text-amber-400">+0</span>
          </div>
          <div class="h-6 w-0.5 bg-slate-800"></div>
          <div class="flex flex-col items-center">
            <span class="text-xs text-slate-400 font-bold">XP ⭐</span>
            <span class="font-headline font-black text-base text-cyan-400">+${reward.xp}</span>
          </div>
          <div class="h-6 w-0.5 bg-slate-800"></div>
          <div class="flex flex-col items-center">
            <span class="text-xs text-slate-400 font-bold">SPARKS ⚡</span>
            <span class="font-headline font-black text-base text-emerald-400">+${reward.sparks}</span>
          </div>
        </div>

        ${showMouthwashInModal ? `
          <div id="mouthwash-victory-card" class="w-full bg-secondary/15 rounded-2xl p-3 border-2 border-secondary/50 flex flex-col items-center gap-1.5 mb-3 shadow-[0_0_20px_rgba(6,182,212,0.25)] animate-pulse">
            <div class="flex items-center gap-1.5 text-secondary font-headline font-black text-xs uppercase tracking-wider">
              ${renderIcon('water_drop', { className: 'text-base', filled: true })}
              DON'T FORGET TO RINSE, LITTLE HERO! 💧🦖
            </div>
            <p class="text-[11px] font-bold text-slate-200">
              Swish your mouthwash for a fresh, sparkling clean smile!
            </p>
            <button id="mouthwash-modal-ack-btn" class="mt-1 px-4 py-1.5 rounded-xl ${isMouthwashAcknowledged ? 'bg-emerald-600 text-white cursor-default' : 'bg-secondary text-on-secondary cursor-pointer hover:brightness-110 active:scale-95'} font-headline font-black text-xs transition-all flex items-center gap-1">
              ${renderIcon('check_circle', { className: 'text-sm' })} ${isMouthwashAcknowledged ? 'Rinsed ✓' : 'I Rinsed! 💧✨'}
            </button>
          </div>
        ` : ''}

        <div class="w-full flex flex-col gap-2">
          <button id="colosseum-visit-hq-btn" class="w-full py-3 min-h-[48px] rounded-2xl bg-emerald-500 text-slate-950 font-headline font-black text-sm uppercase tracking-wider shadow-[0_6px_0_0_#047857] hover:brightness-110 active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer">
            ${renderIcon('apartment', { className: 'text-lg font-bold' })} VIEW TROPHY IN HERO HQ
          </button>

          ${resolveBattleReturnContext().targetView === 'bedtime_story' ? `
            <button id="colosseum-return-bedtime-btn" class="w-full py-3 min-h-[44px] rounded-2xl bg-linear-to-r from-[#00d2d3] to-[#0284c7] text-surface-container-lowest font-headline font-black text-xs uppercase tracking-wider shadow-[0_4px_0_0_#05253b] hover:brightness-110 active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer">
              ${renderIcon('auto_stories', { className: 'text-base' })} CONTINUE BEDTIME ROUTINE (STEP 2)
            </button>
          ` : resolveBattleReturnContext().targetView === 'quest_map' ? `
            <button id="colosseum-return-map-btn" class="w-full py-2.5 min-h-[44px] rounded-2xl bg-slate-800 text-amber-400 border border-amber-400/40 font-headline font-bold text-xs uppercase hover:bg-slate-700 active:scale-95 transition-all flex items-center justify-center gap-1 cursor-pointer">
              ${renderIcon('explore', { className: 'text-base' })} RETURN TO WORLD MAP (QUEST 7)
            </button>
          ` : ''}
          
          <button id="colosseum-play-again-btn" class="w-full py-2.5 min-h-[44px] rounded-2xl bg-slate-800 text-cyan-400 border-2 border-slate-700 font-headline font-bold text-xs uppercase hover:bg-slate-700 active:scale-95 transition-all flex items-center justify-center gap-1 cursor-pointer">
            ${renderIcon('replay', { className: 'text-base' })} BATTLE AGAIN
          </button>
        </div>

      </div>
    </div>
  `;
}

// Reward-free modal shown when a kid quits/backs out of a battle before the
// timer finishes. Deliberately has no coins/xp/sparks/trophy row and never
// touches the task/approval system -- finishing the full brush routine is
// what earns those, matching the existing incentive messaging. Mirrors
// renderVictoryModal()'s card shell so the two feel like one cohesive flow.
function renderDefeatModal(colState) {
  if (!colState.isDefeatModalOpen) return '';

  const info = colState.defeatInfo || { bossName: 'The Hygiene Boss', bossAvatar: '🍬' };
  const returnCtx = resolveBattleReturnContext();

  return `
    <div id="colosseum-defeat-modal" data-modal-backdrop class="fixed inset-0 z-40 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in">
      <div ${modalDialogAttrs('colosseum-defeat', 'colosseum-defeat-title')} class="w-full max-w-sm bg-[#1a1207] border-4 border-amber-500 rounded-3xl p-5 sm:p-6 shadow-[0_20px_50px_rgba(0,0,0,0.9)] flex flex-col items-center text-center relative overflow-hidden">

        <div class="relative mb-3 flex items-center justify-center">
          <div class="absolute -inset-3 rounded-full bg-amber-500/30 blur-md"></div>
          <div class="relative w-24 h-24 sm:w-28 sm:h-28 rounded-full border-4 border-amber-500 bg-slate-900/90 overflow-hidden shadow-[0_0_35px_rgba(245,158,11,0.5)] flex items-center justify-center">
            <img id="defeat-boss-img" src="${escapeHtml(sugarVillainEscapedImg)}" alt="${escapeHtml(info.bossName)} escaped" data-fallback-avatar="${escapeHtml(info.bossAvatar || '🍬')}" class="w-full h-full object-cover" />
          </div>
        </div>

        <h2 id="colosseum-defeat-title" class="font-headline font-black text-xl sm:text-2xl text-amber-400 tracking-tight uppercase">
          ${escapeHtml(info.bossName)} Escaped!
        </h2>
        <p class="font-headline font-bold text-xs text-slate-300 mt-1 mb-4">
          Brush for the full routine next time to cleanse the villain, earn your sparks, and unlock your 3D HQ trophy!
        </p>

        <div class="w-full flex flex-col gap-2">
          <button id="colosseum-defeat-return-btn" type="button" title="${escapeHtml(returnCtx.actionLabel)}" class="w-full py-3 min-h-[48px] rounded-2xl bg-amber-500 text-slate-950 font-headline font-black text-sm uppercase tracking-wider shadow-[0_6px_0_0_#b45309] hover:brightness-110 active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer">
            ${renderIcon(returnCtx.icon, { className: 'text-lg font-bold' })} ${escapeHtml(returnCtx.returnLabel)}
          </button>

          <button id="colosseum-defeat-retry-btn" type="button" class="w-full py-2.5 min-h-[44px] rounded-2xl bg-slate-800 text-cyan-400 border-2 border-slate-700 font-headline font-bold text-xs uppercase hover:bg-slate-700 active:scale-95 transition-all flex items-center justify-center gap-1 cursor-pointer">
            ${renderIcon('replay', { className: 'text-base' })} BATTLE AGAIN
          </button>
        </div>

      </div>
    </div>
  `;
}

// =========================================================================
// PRE-FLIGHT SENSOR READINESS & HUD RECOVERY PANEL
// =========================================================================
function renderBattlePreflightDialogHtml() {
  return `<div ${modalDialogAttrs('battle-preflight', 'battle-preflight-title')} class="w-full">${renderBattlePreflightOverlayHtml(false)}</div>`;
}

function renderBattlePreflightInlineHtml() {
  return `<div class="w-full">${renderBattlePreflightOverlayHtml(true)}</div>`;
}

function renderBattlePreflightOverlayHtml(isGuestPreview = false) {
  const previewBackAction = isGuestPreview
    ? {
        id: 'battle-preflight-back-btn',
        label: 'Back to Preview'
      }
    : null;

  if (preflightMode === 'primer') {
    return renderPermissionPrimerCard({
      id: 'battle-preflight-card',
      titleId: 'battle-preflight-title',
      mode: 'primer',
      badgeEmoji: '🦖',
      title: 'Ready for Magic Mirror?',
      description: 'Rex uses your camera and mic to watch your brushing power! You can also play hands-free in Hero Shield Mode.',
      primaryAction: {
        id: 'battle-preflight-enable-btn',
        label: 'Turn On Magic Mirror',
        icon: 'photo_camera'
      },
      secondaryAction: {
        id: 'battle-preflight-fallback-btn',
        label: 'Play Hero Shield Mode',
        icon: 'shield'
      },
      tertiaryAction: previewBackAction
    });
  }

  const copy = sensorErrorState || sensorPermissionService.getSensorErrorCopy(preflightMode, 'Camera');
  return renderPermissionPrimerCard({
    id: 'battle-preflight-card',
    titleId: 'battle-preflight-title',
    mode: copy.kind,
    badgeIcon: 'shield',
    title: copy.title,
    description: copy.steps && copy.steps.length > 0 ? '' : copy.message,
    steps: copy.steps || [],
    primaryAction: {
      id: 'battle-preflight-fallback-btn',
      label: 'Play Hero Shield Mode',
      icon: 'shield'
    },
    secondaryAction: copy.canRetry
      ? {
          id: 'battle-preflight-enable-btn',
          label: 'Try Camera Again',
          icon: 'refresh'
        }
      : null,
    tertiaryAction: previewBackAction
  });
}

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
      label: 'Keep Hero Shield Mode',
      icon: 'shield'
    }
  });
}

function cleanupPreflightEscapeListener() {
  if (typeof preflightEscapeKeydownCleanup === 'function') {
    preflightEscapeKeydownCleanup();
    preflightEscapeKeydownCleanup = null;
  }
}

function syncPreflightEscapeListener(isGuestPreview) {
  cleanupPreflightEscapeListener();
  if (!isAwaitingPreflight || !isGuestPreview) return;
  if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;

  const handlePreflightEscape = (e) => {
    if (e?.key !== 'Escape' || e?.defaultPrevented) return;
    if (!isAwaitingPreflight || !isGuestPreviewSession(store.getState())) return;
    if (isBattleOptionsOpen) return;
    if (store.getState()?.previewSignUpPrompt) return;
    const activeModal = typeof document.querySelector === 'function'
      ? document.querySelector('[role="dialog"][aria-modal="true"]')
      : null;
    if (activeModal && !activeModal.hasAttribute?.('hidden') && !activeModal.classList?.contains?.('hidden')) {
      return;
    }
    if (typeof e.preventDefault === 'function') e.preventDefault();
    quitBattle();
  };

  document.addEventListener('keydown', handlePreflightEscape);
  preflightEscapeKeydownCleanup = () => document.removeEventListener('keydown', handlePreflightEscape);
}

function updateBattlePreflightOverlay() {
  if (typeof document === 'undefined') return;
  const overlay = document.getElementById('battle-preflight-overlay');
  const slot = document.getElementById('battle-preflight-card-slot');
  if (!overlay) return;

  const isGuestPreview = isGuestPreviewSession(store.getState());
  if (isGuestPreview) {
    overlay.removeAttribute?.('data-modal-backdrop');
  } else {
    overlay.setAttribute?.('data-modal-backdrop', '');
  }

  if (isAwaitingPreflight) {
    overlay.classList.remove('hidden');
    if (slot) {
      slot.innerHTML = isGuestPreview
        ? renderBattlePreflightInlineHtml()
        : renderBattlePreflightDialogHtml();
      bindBattlePreflightEvents();
    }
  } else {
    overlay.classList.add('hidden');
    if (slot) slot.innerHTML = '';
  }
  syncPreflightEscapeListener(isGuestPreview);
  syncModalDialogA11y();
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
      updateVisionHudState();
      await initSensors();
      updateVisionHudState();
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
    isAwaitingPreflight = false;
    updateBattlePreflightOverlay();
    scheduleBattleLaunch();
    return;
  }

  // Short-circuit immediately on NotAllowedError / busy without retrying
  cameraError = error || { name: 'NotAllowedError', message: 'Camera unavailable' };
  sensorErrorState = classification || sensorPermissionService.classifySensorError(error, 'Camera');
  preflightMode = sensorErrorState.kind;
  isAwaitingPreflight = true;
  updateBattlePreflightOverlay();
}

function bindBattlePreflightEvents() {
  if (typeof document === 'undefined') return;
  const enableBtn = document.getElementById('battle-preflight-enable-btn');
  if (enableBtn) {
    enableBtn.addEventListener('click', () => {
      if (typeof Sound?.tap === 'function') Sound.tap();
      requestPreflightSensors();
    });
  }
  const fallbackBtn = document.getElementById('battle-preflight-fallback-btn');
  if (fallbackBtn) {
    fallbackBtn.addEventListener('click', () => {
      if (typeof Sound?.tap === 'function') Sound.tap();
      isAwaitingPreflight = false;
      isSensorRecoveryOpen = false;
      updateBattlePreflightOverlay();
      scheduleBattleLaunch({ manualMode: true });
    });
  }
  const backBtn = document.getElementById('battle-preflight-back-btn');
  if (backBtn) {
    backBtn.addEventListener('click', () => {
      if (typeof Sound?.tap === 'function') Sound.tap();
      quitBattle();
    });
  }
}

async function checkBattlePreflight(mountedCanvas) {
  const token = ++preflightCheckToken;
  const cameraState = await sensorPermissionService.queryPermission('camera');
  if (token !== preflightCheckToken) return;
  if (typeof document !== 'undefined' && mountedCanvas && document.getElementById('battle-webgl-canvas') !== mountedCanvas) {
    return;
  }
  const colState = store.getBossColosseumState ? store.getBossColosseumState() : {};
  if (isBattleRunning || battleIntroPending || isConcludingVictory || colState.isVictoryModalOpen || colState.isDefeatModalOpen || colState.hasAwardedVictory) {
    return;
  }

  if (cameraState === 'granted') {
    isAwaitingPreflight = false;
    sensorErrorState = null;
    isSensorRecoveryOpen = false;
    updateBattlePreflightOverlay();
    scheduleBattleLaunch();
    return;
  }

  if (cameraState === 'unsupported') {
    isAwaitingPreflight = false;
    cameraError = { name: 'Unsupported', message: 'navigator.mediaDevices.getUserMedia unavailable' };
    sensorErrorState = sensorPermissionService.getSensorErrorCopy('unsupported', 'Camera');
    updateBattlePreflightOverlay();
    scheduleBattleLaunch();
    return;
  }

  isAwaitingPreflight = true;
  preflightMode = cameraState === 'denied' ? 'denied' : 'primer';
  sensorErrorState = cameraState === 'denied'
    ? sensorPermissionService.getSensorErrorCopy('denied', 'Camera')
    : null;
  updateBattlePreflightOverlay();
}

// =========================================================================
// HARDWARE SENSORS (CAMERA + MIC FUSION + RESILIENT NON-CAMERA FALLBACK)
// =========================================================================
function syncCanvasHudInset() {
  if (typeof document === 'undefined') return;
  const pipRoot = document.getElementById('battle-video-pip-root');
  if (!pipRoot) return;
  const pipWindow = document.getElementById('pip-window');
  const headerRows = document.getElementById('battle-header-rows');
  const pipWindowRect = pipWindow && typeof pipWindow.getBoundingClientRect === 'function'
    ? pipWindow.getBoundingClientRect()
    : null;
  const headerRect = headerRows && typeof headerRows.getBoundingClientRect === 'function'
    ? headerRows.getBoundingClientRect()
    : null;
  const anchorRect = (pipWindowRect && pipWindowRect.height > 8)
    ? pipWindowRect
    : (headerRect && headerRect.height > 0 ? headerRect : null);
  if (!anchorRect) return;
  // getBoundingClientRect() is already viewport-relative, which is exactly
  // what the body-level, position:fixed PiP root needs -- placing it cleanly
  // below the Magic Mirror preview or slimmer two-band top stack.
  pipRoot.style.top = `${Math.ceil(anchorRect.bottom + 8)}px`;
  pipRoot.style.left = `${Math.max(12, Math.floor(anchorRect.left || 12))}px`;
  pipRoot.style.right = 'auto';
}

let lastAnnouncedAlertSlot = null;

function syncPriorityAlertSlot() {
  if (typeof document === 'undefined') return;
  const colState = store.getBossColosseumState ? store.getBossColosseumState() : {};
  const deflectBanner = document.getElementById('deflect-flurry-banner');
  const shieldBanner = document.getElementById('boss-shield-banner');
  const miniBanner = document.getElementById('mini-challenge-banner');
  const hygieneBadges = document.getElementById('hygiene-reminder-hud-badges');

  const isBrushPhase = battlePhase === 'brush';
  const showDeflect = isBrushPhase && Boolean(isDeflectFlurryActive);
  const showShield = isBrushPhase && !showDeflect && Boolean(colState.isShieldActive);
  const showMini = isBrushPhase && !showDeflect && !showShield && Boolean(activeMiniChallenge);
  const showHygiene = isBrushPhase && !showDeflect && !showShield && !showMini;

  if (deflectBanner) {
    if (showDeflect) {
      deflectBanner.classList.remove('hidden', 'opacity-0', 'scale-90');
      deflectBanner.classList.add('flex', 'opacity-100', 'scale-100');
    } else {
      deflectBanner.classList.remove('flex', 'opacity-100', 'scale-100');
      deflectBanner.classList.add('hidden', 'opacity-0', 'scale-90');
    }
  }

  if (shieldBanner) {
    if (showShield) {
      shieldBanner.classList.remove('hidden', 'opacity-0', 'scale-90');
      shieldBanner.classList.add('flex', 'opacity-100', 'scale-100');
    } else {
      shieldBanner.classList.remove('flex', 'opacity-100', 'scale-100');
      shieldBanner.classList.add('hidden', 'opacity-0', 'scale-90');
    }
  }

  if (miniBanner) {
    if (showMini) {
      miniBanner.classList.remove('hidden', 'opacity-0', 'scale-90');
      miniBanner.classList.add('flex', 'opacity-100', 'scale-100');
    } else {
      miniBanner.classList.remove('flex', 'opacity-100', 'scale-100');
      miniBanner.classList.add('hidden', 'opacity-0', 'scale-90');
    }
  }

  if (hygieneBadges) {
    if (showHygiene) {
      hygieneBadges.classList.remove('hidden');
      hygieneBadges.classList.add('flex');
    } else {
      hygieneBadges.classList.remove('flex');
      hygieneBadges.classList.add('hidden');
    }
  }

  let nextSlotKey = null;
  let nextSlotMessage = '';
  let nextSlotPoliteness = 'polite';

  if (showDeflect) {
    const hazardKey = currentSugarHazard?.id || currentSugarHazard?.name || 'hazard';
    const hazardText = document.getElementById('deflect-hazard-text')?.textContent?.trim()
      || (currentSugarHazard ? `${currentSugarHazard.name.toUpperCase()} INCOMING! DEFLECT!` : 'SUGAR HAZARD! SCRUB TO DEFLECT!');
    nextSlotKey = `deflect:${hazardKey}`;
    nextSlotMessage = hazardText;
    nextSlotPoliteness = 'assertive';
  } else if (showShield) {
    nextSlotKey = 'shield';
    nextSlotMessage = 'Sugar shield! Scrub to crack it!';
    nextSlotPoliteness = 'assertive';
  } else if (showMini) {
    const miniLabel = activeMiniChallenge?.label
      || document.getElementById('mini-challenge-label')?.textContent?.trim()
      || 'MINI-CHALLENGE!';
    nextSlotKey = `mini:${activeMiniChallenge?.type || miniLabel}:${activeMiniChallenge?.endSec ?? ''}`;
    nextSlotMessage = miniLabel;
    nextSlotPoliteness = 'polite';
  }

  if (nextSlotKey !== lastAnnouncedAlertSlot) {
    lastAnnouncedAlertSlot = nextSlotKey;
    if (nextSlotKey && nextSlotMessage) {
      announceStatus(nextSlotMessage, { politeness: nextSlotPoliteness });
    }
  }

  syncCanvasHudInset();
}

function updateVisionHudState() {
  if (typeof document === 'undefined') return;
  const video = document.getElementById('ar-camera-feed');
  const pipCameraFrame = document.getElementById('pip-camera-frame');
  const pipPlaceholder = document.getElementById('pip-placeholder');
  const statusBadge = document.getElementById('vision-status-badge');
  const toggleBtn = document.getElementById('vision-fallback-toggle-btn');
  const liveDot = document.getElementById('vision-live-dot');
  const fallbackScrubBtn = document.getElementById('fallback-scrub-btn');

  if (pipCameraFrame) {
    if (isCameraActive) {
      pipCameraFrame.classList.remove('hidden');
      pipCameraFrame.classList.add('flex');
    } else {
      pipCameraFrame.classList.add('hidden');
      pipCameraFrame.classList.remove('flex');
    }
  }
  if (video) {
    if (isCameraActive) video.classList.remove('hidden');
    else video.classList.add('hidden');
  }
  if (pipPlaceholder) {
    if (isCameraActive) pipPlaceholder.classList.add('hidden');
    else pipPlaceholder.classList.remove('hidden');
  }
  if (fallbackScrubBtn) {
    if (isCameraActive) {
      fallbackScrubBtn.classList.add('hidden');
      fallbackScrubBtn.classList.remove('flex');
    } else {
      fallbackScrubBtn.classList.remove('hidden');
      fallbackScrubBtn.classList.add('flex');
    }
  }
  if (liveDot) {
    liveDot.className = isCameraActive
      ? (visionSnapshot.isBrushing ? 'w-2 h-2 rounded-full bg-emerald-400 animate-ping' : 'w-2 h-2 rounded-full bg-amber-400 animate-pulse')
      : 'w-2 h-2 rounded-full bg-cyan-400 animate-pulse';
  }
  const visionCopy = getVisionHudCopy();
  if (statusBadge) {
    statusBadge.textContent = visionCopy.statusLabel;
    if (isCameraActive) {
      statusBadge.className = visionCopy.statusTone === 'emerald'
        ? 'inline-flex items-center bg-slate-900/90 border border-emerald-400/80 px-2.5 py-0.5 rounded-full text-[11px] font-bold text-emerald-300 shadow-sm backdrop-blur-xs truncate max-w-full pointer-events-none'
        : 'inline-flex items-center bg-slate-900/90 border border-amber-400/70 px-2.5 py-0.5 rounded-full text-[11px] font-bold text-amber-300 shadow-sm backdrop-blur-xs truncate max-w-full pointer-events-none';
    } else if (isMicActive || sensorMode === 'audio') {
      statusBadge.className = 'inline-flex items-center bg-slate-900/90 border border-cyan-400/70 px-2.5 py-0.5 rounded-full text-[11px] font-bold text-cyan-200 shadow-sm backdrop-blur-xs truncate max-w-full pointer-events-none';
    } else {
      statusBadge.className = 'sr-only sm:inline-flex items-center bg-slate-900/90 border border-cyan-400/60 px-2.5 py-0.5 rounded-full text-[11px] font-bold text-cyan-200 shadow-sm backdrop-blur-xs truncate max-w-full pointer-events-none';
    }
  }
  if (toggleBtn) {
    toggleBtn.textContent = visionCopy.toggleLabel;
  }
  updateSensorRecoveryPanel();
  syncCanvasHudInset();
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

function activateFallbackMode(reason = 'Camera unavailable') {
  isCameraActive = false;
  isCameraMotionDetected = false;
  const micListening = isMicActive || (typeof brushAudioAnalyzer?.isListening === 'function' && brushAudioAnalyzer.isListening());
  if (!micListening) {
    sensorMode = 'fallback';
    brushVisionTracker.setMode('fallback');
  } else {
    sensorMode = 'audio';
    brushVisionTracker.setMode('audio');
  }
  visionSnapshot = brushVisionTracker.getSnapshot();
  updateVisionHudState();
  return reason;
}

function setSensorIdleState(activeQuad) {
  // A brushing lull breaks the streak and fails any "keep the streak alive"
  // mini-challenge in progress, but never a "land N hits" one -- that type
  // only cares about hits actually landed within its own window.
  brushStreakCount = 0;
  if (activeMiniChallenge && activeMiniChallenge.type === 'focusStreak' && !activeMiniChallenge.failed) {
    activeMiniChallenge.failed = true;
  }
  const colState = store.getBossColosseumState ? store.getBossColosseumState() : {};
  const minFloor = store.getColosseumPhaseHpFloor
    ? store.getColosseumPhaseHpFloor(colState.maxHp || 100, secondsRemaining, totalDuration)
    : 1;
  hanaBattle3DService.updateState({
    bossHp: colState.currentHp,
    maxHp: colState.maxHp,
    minBossHpFloor: minFloor,
    shieldActive: colState.isShieldActive,
    activeQuadrant: activeQuad.id,
    hasLaser: checkLaserToothbrushEquipped(),
    combatWeapon: getActiveCombatWeapon(),
    cadenceScore: 0,
    combo: currentCombo,
    isScrubbing: false,
    quadrantCleanliness: quadrantCleanliness,
    sensorMode,
    movementSpeed: 0,
    visionConfidence: 0,
    isFinale: activeQuad.id === 'q5'
  });
  updateVisionHudState();
}

async function initSensors() {
  if (typeof document === 'undefined') return;
  const token = ++sensorInitToken;
  const isStaleInit = () => token !== sensorInitToken || !isBattleRunning || isFallbackManualOverride;
  const video = document.getElementById('ar-camera-feed');

  if (isFallbackManualOverride) {
    cameraError = null;
    activateFallbackMode('Hero Shield Mode');
    return;
  }

  if (videoStream && videoStream.active && typeof videoStream.getVideoTracks === 'function' && videoStream.getVideoTracks().length > 0) {
    if (video) {
      video.srcObject = videoStream;
      video.classList.remove('hidden');
      if (typeof video.play === 'function') video.play().catch((err) => ignoreExpectedError('battle AR video autoplay blocked or detached', err));
    }
    hanaBattle3DService.setVideoElement(video);
    isCameraActive = true;
    cameraError = null;
    sensorErrorState = null;
    isSensorRecoveryOpen = false;
    sensorMode = 'vision';
    brushVisionTracker.setMode('vision');
    updateVisionHudState();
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
  micCadenceScore = 0;

  if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    cameraError = { name: 'Unsupported', message: 'navigator.mediaDevices.getUserMedia unavailable' };
    sensorErrorState = sensorPermissionService.getSensorErrorCopy('unsupported', 'Camera');
    activateFallbackMode('Camera API unavailable');
    return;
  }

  sensorMode = 'initializing';
  updateVisionHudState();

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
    const currentVideoEl = typeof document !== 'undefined' ? document.getElementById('ar-camera-feed') : video;
    if (currentVideoEl) currentVideoEl.classList.add('hidden');
    activateFallbackMode(classifiedErr.title);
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
      const currentVideoEl = typeof document !== 'undefined' ? document.getElementById('ar-camera-feed') : video;
      if (currentVideoEl) currentVideoEl.classList.add('hidden');
      activateFallbackMode(classifiedErr.title);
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
      liveVideo.classList.remove('hidden');
      if (typeof liveVideo.play === 'function') liveVideo.play().catch((err) => ignoreExpectedError('battle AR live video autoplay blocked or detached', err));
    }
    hanaBattle3DService.setVideoElement(liveVideo);
    updateVisionHudState();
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
  const currentVideoEl = typeof document !== 'undefined' ? document.getElementById('ar-camera-feed') : video;
  if (currentVideoEl) currentVideoEl.classList.add('hidden');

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
      activateFallbackMode('Microphone analyzer unavailable');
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
    updateVisionHudState();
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
    console.warn('Microphone also unavailable; activating Non-Camera Hero Shield Mode.');
    activateFallbackMode(cameraError?.name || 'Camera & mic unavailable');
  }
}

function handleCadenceUpdate({ isScrubbing, cadenceScore }) {
  if (isBattlePaused || !isBattleRunning || battlePhase !== 'brush') return;
  const combatWeapon = getActiveCombatWeapon();
  const boostedCadence = Math.min(100, Math.round(cadenceScore * (combatWeapon.multiplier || 1.0)));
  isMicActive = typeof brushAudioAnalyzer?.isListening === 'function' ? brushAudioAnalyzer.isListening() : true;
  isMicScrubbing = Boolean(isScrubbing);
  micCadenceScore = isMicScrubbing ? boostedCadence : 0;
  const activeQuad = getDentalQuadrant(secondsRemaining, totalDuration);

  if (isScrubbing) {
    cadenceSamples.push(boostedCadence);
    visionSnapshot = brushVisionTracker.recordAudioSignal(
      { isScrubbing: true, cadenceScore: boostedCadence },
      activeQuad.id,
      Date.now()
    );
    handleScrubHit(activeQuad, 'acoustic', visionSnapshot);

    if (isDeflectFlurryActive && boostedCadence >= 45) {
      triggerDeflectSuccess();
    }
  } else if (!isCameraMotionDetected && (Date.now() - lastPointerScrubAt > 750)) {
    visionSnapshot = brushVisionTracker.tickIdleCheck(Date.now());
    if (!visionSnapshot.isBrushing) {
      setSensorIdleState(activeQuad);
    }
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
    if (typeof hanaBattle3DService?.pauseRenderLoop === 'function') {
      hanaBattle3DService.pauseRenderLoop();
    }
    return;
  }
  if (typeof hanaBattle3DService?.resumeRenderLoop === 'function') {
    hanaBattle3DService.resumeRenderLoop();
  }
  const hiddenSinceMs = wasBattleHiddenAtMs;
  wasBattleHiddenAtMs = 0;
  if (!hiddenSinceMs || !isBattleRunning || isBattlePaused || isConcludingVictory) return;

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
  micCadenceScore = 0;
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
  if (!isBattleRunning || isBattlePaused || battlePhase !== 'brush') return false;
  const text = String(rawText || '').trim();
  if (!text) return false;
  if (isVoiceCommandEchoGated(text)) return false;

  const norm = normalizeSpeechPhrase(text);
  if (!norm) return false;

  if (/\bshield\s+up\b|\bshield\b/.test(norm)) {
    return activateMintyShield('voice');
  }
  if (/\bblast\b|\bminty\s+fresh\s+blast\b|\bfoam\s+blast\b/.test(norm)) {
    return triggerSupernovaBlast('voice');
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

export function activateMintyShield(source = 'button') {
  if (!isBattleRunning || isBattlePaused || battlePhase !== 'brush') return false;
  const currentSt = hanaBattle3DService.mintyShieldState || hanaBattle3DService.mintyShield;
  if (mintyShieldCharge < 40 && !mintyShieldActive && !currentSt?.active) {
    return false;
  }
  const bonusSec = typeof store.getMintyShieldUpgradeBonusSec === 'function'
    ? (store.getMintyShieldUpgradeBonusSec(getActiveHeroId()) || 0)
    : 0;
  mintyShieldDurationSec = 5 + bonusSec;
  mintyShieldRemainingSec = mintyShieldDurationSec;
  mintyShieldActive = true;
  lastShieldScrubRefreshSec = -1;

  if (source !== 'refresh') {
    mintyShieldCharge = 0;
  }

  hanaBattle3DService.setMintyShieldState?.({
    active: true,
    charge: mintyShieldCharge,
    integrity: 3,
    maxIntegrity: 3,
    remainingSec: mintyShieldRemainingSec,
    durationSec: mintyShieldDurationSec,
    attackBoostActive: true
  });

  if (source !== 'refresh') {
    showComicHit(`MINTY SHIELD ACTIVE (${mintyShieldDurationSec}s)! ❄️🛡️`);
  }
  syncCockpitHUD();
  return true;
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
    if (!isBattleRunning || isBattlePaused || !isCameraActive) return;

    const nowMs = Date.now();
    const activeQuad = getDentalQuadrant(secondsRemaining, totalDuration);
    const sensitivity = store.getParentSetting('motionSensitivity');
    const video = typeof document !== 'undefined' ? document.getElementById('ar-camera-feed') : null;

    if (video && video.readyState >= 2 && !video.paused && motionCtx) {
      motionCtx.save();
      motionCtx.translate(64, 0);
      motionCtx.scale(-1, 1);
      motionCtx.drawImage(video, 0, 0, 64, 48);
      motionCtx.restore();

      const currentFrame = motionCtx.getImageData(0, 0, 64, 48);
      const data = currentFrame.data;

      visionSnapshot = brushVisionTracker.processFrame(data, 64, 48, activeQuad.id, sensitivity, nowMs);
      isCameraMotionDetected = visionSnapshot.isBrushing;

      if (visionSnapshot.isBrushing) {
        if (battlePhase === 'brush') {
          if (!isMicScrubbing && visionSnapshot.movementSpeed > 0) {
            const visionCadence = Math.max(40, Math.min(100, Math.round(visionSnapshot.movementSpeed * 0.6 + visionSnapshot.confidence * 0.4)));
            cadenceSamples.push(visionCadence);
          }
          handleScrubHit(activeQuad, 'optical', visionSnapshot);

          if (isDeflectFlurryActive && (visionSnapshot.motionRatio >= 0.14 || visionSnapshot.movementSpeed >= 65)) {
            triggerDeflectSuccess();
          }
        } else {
          setSensorIdleState(activeQuad);
        }
      } else if (!isMicScrubbing && (nowMs - lastPointerScrubAt > 750)) {
        setSensorIdleState(activeQuad);
      } else {
        updateVisionHudState();
      }
    } else {
      visionSnapshot = brushVisionTracker.tickIdleCheck(nowMs);
      isCameraMotionDetected = visionSnapshot.isBrushing;
      if (!visionSnapshot.isBrushing && !isMicScrubbing && (nowMs - lastPointerScrubAt > 750)) {
        setSensorIdleState(activeQuad);
      }
    }
  }, 100);
}

// =========================================================================
// DEFLECT FLURRY & SPOKEN /LEARN MICRO-CHALLENGE
// =========================================================================
function triggerDeflectFlurry() {
  if (isDeflectFlurryActive || !isBattleRunning || isBattlePaused || battlePhase !== 'brush') return;
  isDeflectFlurryActive = true;

  if (!currentSugarHazard) {
    currentSugarHazard = getSugarHazardById(store.drawNextSugarHazardId(getActiveHeroId()));
    hanaBattle3DService.setHazard(currentSugarHazard);
  }

  // One hazard bomb per flurry -- a trailing second bomb 450ms later made
  // every attack a rapid-fire double-hit, which read as overly fast pacing.
  hanaBattle3DService.spawnCaramelBomb(currentSugarHazard);

  const banner = document.getElementById('deflect-flurry-banner');
  if (banner) {
    const emojiEl = document.getElementById('deflect-hazard-emoji');
    const textEl = document.getElementById('deflect-hazard-text');
    if (emojiEl) emojiEl.textContent = currentSugarHazard.emoji;
    if (textEl) textEl.textContent = `${currentSugarHazard.name.toUpperCase()} INCOMING! DEFLECT!`;
  }
  syncPriorityAlertSlot();

  currentRexCoachText = currentSugarHazard.rexWarning || 'Sugar Hazard incoming! Scrub faster to raise your enamel shield!';
  updateRexDialogue();
  voicePrompts.speak(currentRexCoachText, null, null, { instant: true });

  // Query AGY Battle Coach for tactical counter-move
  const colState = store.getState().bossColosseum || {};
  const hpPercent = colState.maxHp > 0 ? (colState.currentHp / colState.maxHp) * 100 : 80;
  const activeQuad = getDentalQuadrant(secondsRemaining, totalDuration);
  const activeBoss = getBattleBoss(selectedBossId);
  getBattleCoachAdvice(selectedBossId, hpPercent, activeQuad.number, micCadenceScore, getActiveCombatWeapon().id, null, activeBoss)
    .then(advice => {
      if (advice?.coach_text && isBattleRunning && !isBattlePaused && isDeflectFlurryActive) {
        currentRexCoachText = advice.coach_text;
        updateRexDialogue();
      }
    })
    .catch((err) => {
      reportError(err, { service: 'BattleView', op: 'getBattleCoachAdvice' });
    });

  if (deflectFlurryTimer) clearTimeout(deflectFlurryTimer);
  deflectFlurryTimer = setTimeout(() => {
    isDeflectFlurryActive = false;
    hideDeflectBanner();
    hanaBattle3DService.setDeflectActive(false);
  }, 2800);
}

function sync3DServiceFromStore(activeQuad = null, extra = {}) {
  const colState = store.getBossColosseumState ? store.getBossColosseumState() : {};
  const quad = activeQuad || getDentalQuadrant(secondsRemaining, totalDuration);
  const minFloor = store.getColosseumPhaseHpFloor
    ? store.getColosseumPhaseHpFloor(colState.maxHp || 100, secondsRemaining, totalDuration)
    : 1;
  hanaBattle3DService.updateState({
    bossHp: colState.currentHp,
    maxHp: colState.maxHp,
    minBossHpFloor: minFloor,
    shieldActive: colState.isShieldActive,
    activeQuadrant: quad.id,
    hasLaser: checkLaserToothbrushEquipped(),
    combatWeapon: getActiveCombatWeapon(),
    quadrantCleanliness: quadrantCleanliness,
    sensorMode,
    isFinale: quad.id === 'q5',
    ...extra
  });
}

function triggerDeflectSuccess() {
  if (!isDeflectFlurryActive) return;
  isDeflectFlurryActive = false;
  if (deflectFlurryTimer) clearTimeout(deflectFlurryTimer);
  hideDeflectBanner();

  hanaBattle3DService.onDeflectRicochet();
  store.triggerColosseumDeflect(true);
  sync3DServiceFromStore(null);

  const hazardName = currentSugarHazard ? currentSugarHazard.shortName.toUpperCase() : 'SUGAR';
  showComicHit(`${hazardName} DEFLECTED! 🛡️✨`);
  if (typeof Sound?.fanfare === 'function') Sound.fanfare();
  currentRexCoachText = "ENAMEL POWER SURGE! You broke the sweet treat barrier!";
  updateRexDialogue();
  voicePrompts.speak(currentRexCoachText, null, null, { instant: true });
  syncCockpitHUD();
}

function hideDeflectBanner() {
  syncPriorityAlertSlot();
}

// =========================================================================
// BATTLE LIFECYCLE CONTROLLERS
// =========================================================================

export function advanceToBrushPhase() {
  if (!isBattleRunning || battlePhase !== 'floss') return;
  battlePhase = 'brush';
  const currentBoss = getBattleBoss(selectedBossId);
  const bossDuration = getBattleDurationSec(currentBoss);
  secondsRemaining = bossDuration;
  totalDuration = bossDuration;

  totalScrubHits = 0;
  currentCombo = 0;
  volleyCount = 0;
  lastCounterAttackAt = 0;
  lastPointerScrubAt = 0;
  isPointerScrubbing = false;
  isFinaleSpeedActive = false;
  lastShieldActiveState = false;
  isDeflectFlurryActive = false;
  if (deflectFlurryTimer) {
    clearTimeout(deflectFlurryTimer);
    deflectFlurryTimer = null;
  }
  cadenceSamples = [];
  lastScrubTimestamp = Date.now();
  lastSpokenQuadId = null;
  quadrantCleanliness = { q1: 0, q2: 0, q3: 0, q4: 0, q5: 0 };
  lastProgressTimestamp = { q1: 0, q2: 0, q3: 0, q4: 0, q5: 0 };
  resetOverhaulCombatState();

  store.initColosseumBattle(selectedBossId, bossDuration, true);

  hanaBattle3DService.resetBattleState?.();
  hanaBattle3DService.setBoss(currentBoss);
  if (!currentSugarHazard) {
    currentSugarHazard = getSugarHazardById(store.drawNextSugarHazardId(getActiveHeroId()));
  }
  hanaBattle3DService.setHazard(currentSugarHazard);
  hanaBattle3DService.setFinaleMode?.(false);
  if (typeof Sound?.speedUpBattleRhythm === 'function') Sound.speedUpBattleRhythm(false);

  const initialQuad = getDentalQuadrant(secondsRemaining, totalDuration);
  sync3DServiceFromStore(initialQuad, {
    cadenceScore: 0,
    combo: 0,
    isScrubbing: false
  });
  currentRexCoachText = initialQuad.coachMessage || 'Get ready! Scrub in gentle circles on your top right teeth!';
  lastSpokenQuadId = initialQuad.id;

  const kidId = getActiveHeroId();
  if (kidId) {
    store.acknowledgeHygieneReminder(kidId, 'floss', { skipNotify: true });
  }

  if (typeof document !== 'undefined') {
    const timerCapsule = document.getElementById('battle-timer-capsule');
    if (timerCapsule) {
      timerCapsule.classList.remove('border-emerald-400', 'shadow-[0_0_20px_rgba(16,185,129,0.55)]');
      timerCapsule.classList.add('border-amber-400', 'shadow-[0_0_20px_rgba(251,191,36,0.55)]');
    }
    const timerIcon = document.getElementById('battle-timer-icon');
    if (timerIcon) {
      timerIcon.classList.remove('text-emerald-400');
      timerIcon.classList.add('text-amber-400');
    }
    const timerDisplay = document.getElementById('battle-timer-display');
    if (timerDisplay) {
      timerDisplay.classList.remove('text-emerald-300', 'drop-shadow-[0_0_12px_rgba(16,185,129,0.9)]');
      timerDisplay.classList.add('text-amber-300', 'drop-shadow-[0_0_12px_rgba(251,191,36,0.9)]');
      const mins = Math.floor(secondsRemaining / 60);
      const secs = secondsRemaining % 60;
      timerDisplay.textContent = `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    }
    const bossHpCard = document.getElementById('battle-boss-hp-card');
    if (bossHpCard) {
      const flossProgress = document.getElementById('floss-progress-bar');
      if (flossProgress) flossProgress.remove();
      const flossHpContent = document.getElementById('floss-hp-content');
      if (flossHpContent) flossHpContent.remove();
      bossHpCard.innerHTML = renderBrushBossHpContentHtml(currentBoss, 100);
    }
    const doneFlossBtn = document.getElementById('battle-done-floss-btn');
    if (doneFlossBtn) doneFlossBtn.remove();
    const flossActiveBanner = document.getElementById('floss-active-banner');
    if (flossActiveBanner) flossActiveBanner.remove();
    const flossContainer = document.getElementById('floss-banner-container');
    if (flossContainer) flossContainer.remove();
    const phaseBannerSlot = document.getElementById('battle-phase-banner-slot');
    if (phaseBannerSlot) {
      phaseBannerSlot.innerHTML = renderActiveZoneBannerHtml(initialQuad, brushStreakCount);
    } else {
      const zoneBanner = document.getElementById('active-zone-banner');
      if (zoneBanner) {
        zoneBanner.classList.remove('hidden');
        zoneBanner.classList.add('flex');
      }
    }
    const zoneArrow = document.getElementById('zone-direction-arrow');
    if (zoneArrow) {
      zoneArrow.classList.remove('hidden');
      zoneArrow.classList.add('flex');
    }
    const supernovaHud = document.getElementById('supernova-hud');
    if (supernovaHud) {
      supernovaHud.classList.remove('hidden');
      supernovaHud.classList.add('flex');
    }
  }

  updateRexDialogue();
  syncCockpitHUD();

  Sound.fanfare();
  voicePrompts.speak("Flossing complete! Now 3, 2, 1, BRUSH!", null, null, { instant: true });
  playIntroCountdown();
}

// Kept synchronous and unchanged in effect on purpose: the regression suite
// (scratch/verify_battle_*.js etc.) calls startBattle() directly and asserts
// on its immediate side effects (intervals registered, isBattleRunning,
// store state) with no fake-timer advance. The PiP-video intro delay is
// layered on top at each production UI call site via scheduleBattleLaunch()
// below, not inside this function, so none of that synchronous contract
// changes.
export function startBattle({ manualMode = false, simulate = false } = {}) {
  if (simulate) manualMode = true;
  isSimulationModeActive = Boolean(simulate);
  if (battleTimer) {
    clearInterval(battleTimer);
    battleTimer = null;
  }
  if (bombTimer) {
    clearInterval(bombTimer);
    bombTimer = null;
  }
  if (motionCheckInterval) {
    clearInterval(motionCheckInterval);
    motionCheckInterval = null;
  }
  if (autoAssistInterval) {
    clearInterval(autoAssistInterval);
    autoAssistInterval = null;
  }
  if (simulationDriverInterval) {
    clearInterval(simulationDriverInterval);
    simulationDriverInterval = null;
  }
  if (introCountdownInterval) {
    clearInterval(introCountdownInterval);
    introCountdownInterval = null;
  }
  if (introCountdownFadeTimeout) {
    clearTimeout(introCountdownFadeTimeout);
    introCountdownFadeTimeout = null;
  }
  if (mouthwashReminderTimeout) {
    clearTimeout(mouthwashReminderTimeout);
    mouthwashReminderTimeout = null;
  }
  isConcludingVictory = false;
  isAwaitingPreflight = false;
  setBattleOptionsOpen(false);
  isFallbackManualOverride = Boolean(manualMode);
  sensorMode = manualMode ? 'fallback' : 'initializing';
  isBattleRunning = true;
  isBattlePaused = false;
  isCompanionSpeakingNow = false;
  lastCompanionSpeechEndMs = 0;
  lastCompanionSpeechText = '';
  battleStreamRecoveryCount = 0;
  battleVoiceQuickRestartCount = 0;
  attachBattleVisibilityListener();
  resetAnnouncerHitCounter();
  updateBattlePreflightOverlay();

  const isExplicit = hasExplicitBossSelection || store.state?.hasExplicitBossSelection || store.state?.selectedBossId === 'sugar_boss';
  if (!isExplicit) {
    if (!sessionRotatedBossId) {
      if (typeof store.drawNextHygieneBossId === 'function') {
        sessionRotatedBossId = store.drawNextHygieneBossId(getActiveHeroId());
      } else {
        const randomIndex = Math.floor(Math.random() * ROTATING_VILLAINS.length);
        sessionRotatedBossId = ROTATING_VILLAINS[randomIndex];
      }
    }
    selectedBossId = sessionRotatedBossId;
    if (store.state) store.state.selectedBossId = selectedBossId;
  } else {
    selectedBossId = store.getSelectedBossId ? store.getSelectedBossId() : (store.state?.selectedBossId || selectedBossId);
  }
  const currentBoss = getBattleBoss(selectedBossId);
  hanaBattle3DService.resetBattleState?.();
  hanaBattle3DService.setBoss(currentBoss);
  syncCockpitHUD();
  
  // Draw this battle's sugar hazard from the kid's weekly rotation (cycles
  // through all 7 before any repeat) instead of a flat random pick.
  currentSugarHazard = getSugarHazardById(store.drawNextSugarHazardId(getActiveHeroId()));
  hanaBattle3DService.setHazard(currentSugarHazard);

  const hero = store.getSelectedHero ? store.getSelectedHero() : store.getState().selectedHero;
  const battleCfg = BATTLE_DIFFICULTY[getDifficultyTier(hero)];
  // The Parent Panel's "Toothbrush AR Battle Duration Slider" is the single
  // source of truth for every kid's timer, so it always wins over a
  // boss-specific default.
  const bossDuration = getBattleDurationSec(currentBoss);
  
  const kidId = hero?.id || (store.getSelectedKidId ? store.getSelectedKidId() : store.getState().selectedKidId);
  const needsFloss = kidId && store.shouldShowHygieneReminder(kidId, 'floss');

  if (needsFloss) {
    battlePhase = 'floss';
    secondsRemaining = 120; // 2-minute preliminary flossing battle
    totalDuration = 120;
  } else {
    battlePhase = 'brush';
    secondsRemaining = bossDuration;
    totalDuration = bossDuration;
  }

  // Must run after totalDuration is finalized above -- it schedules the
  // dodge-warning/mini-challenge timers off the real battle duration.
  resetOverhaulCombatState();

  totalScrubHits = 0;
  currentCombo = 0;
  volleyCount = 0;
  lastCounterAttackAt = 0;
  lastPointerScrubAt = 0;
  isPointerScrubbing = false;
  isFinaleSpeedActive = false;
  lastShieldActiveState = false;
  cadenceSamples = [];
  lastScrubTimestamp = Date.now();
  lastSpokenQuadId = null;

  quadrantCleanliness = { q1: 0, q2: 0, q3: 0, q4: 0, q5: 0 };
  lastProgressTimestamp = { q1: 0, q2: 0, q3: 0, q4: 0, q5: 0 };

  store.initColosseumBattle(selectedBossId, totalDuration, true);
  sync3DServiceFromStore(getDentalQuadrant(secondsRemaining, totalDuration), {
    cadenceScore: 0,
    combo: 0,
    isScrubbing: false
  });
  syncCockpitHUD();
  if (typeof Sound?.speedUpBattleRhythm === 'function') Sound.speedUpBattleRhythm(false);
  hanaBattle3DService.setFinaleMode?.(false);

  if (typeof Sound?.setBattleMusicTrack === 'function') {
    Sound.setBattleMusicTrack(store.getState?.()?.selectedHero?.equippedGear?.music || 'cosmic_pulse');
  }
  battleMediaController.onBattleStart();
  if (isFallbackManualOverride) {
    activateFallbackMode('Hero Shield Mode');
  } else if (sensorPermissionService.isMediaDevicesSupported()) {
    // initSensors() starts voice recognition only after mic/camera sensors
    // are authorized, preventing unprimed SpeechRecognition prompts on denial.
    initSensors();
  } else {
    initSensors();
    initBattleVoiceRecognition();
  }

  if (battlePhase === 'floss') {
    currentRexCoachText = "Time to floss, Little Hero! Clean between those teeth so the sugar villains have nowhere to hide!";
    voicePrompts.speak(currentRexCoachText, null, null, { instant: true });
    updateRexDialogue();
  } else {
    // Trigger quick "3, 2, 1, BRUSH!" visual intro overlay
    playIntroCountdown();
    const initialQuad = getDentalQuadrant(secondsRemaining, totalDuration);
    currentRexCoachText = initialQuad.coachMessage || 'Get ready! Scrub in gentle circles on your top right teeth!';
    lastSpokenQuadId = initialQuad.id;
    updateRexDialogue();
  }

  // Auto-Assist / Sensor Idle-Hold Supervisor (1 Hz)
  // - When camera or mic sensors are active, holds Tooth Defenders idle if motion stops.
  // - When in Non-Camera Fallback Mode, triggers gentle kid-friendly fallback cadence (~2s cooldown).
  if (autoAssistInterval) clearInterval(autoAssistInterval);
  autoAssistInterval = setInterval(() => {
    if (!isBattleRunning || isBattlePaused) return;
    const now = Date.now();
    const activeQuad = getDentalQuadrant(secondsRemaining, totalDuration);

    const micListening = isMicActive || (typeof brushAudioAnalyzer?.isListening === 'function' && brushAudioAnalyzer.isListening());
    if (isCameraActive || micListening) {
      const idleForMs = now - lastScrubTimestamp;
      if (idleForMs > 750 && (now - lastPointerScrubAt > 750)) {
        visionSnapshot = brushVisionTracker.tickIdleCheck(now);
        if (!visionSnapshot.isBrushing) {
          setSensorIdleState(activeQuad);
        }
      }
      return;
    }

    if (sensorMode !== 'fallback') {
      activateFallbackMode('Sensors inactive');
    }

    if (battlePhase !== 'brush') return;

    if (now - lastScrubTimestamp > battleCfg.autoAssistIdleMs) {
      handleScrubHit(activeQuad, 'assist');
    }
  }, 1000);

  // Periodic Caramel Bomb Attack Timer (active during brush phase)
  if (bombTimer) clearInterval(bombTimer);
  bombTimer = setInterval(() => {
    if (isBattleRunning && !isBattlePaused && battlePhase === 'brush' && secondsRemaining > 10) {
      triggerDeflectFlurry();
    }
  }, battleCfg.bombIntervalMs);

  // 1 Hz Countdown Battle Loop
  if (battleTimer) clearInterval(battleTimer);
  battleTimer = setInterval(() => {
    if (isBattlePaused) return;

    if (battlePhase === 'floss') {
      secondsRemaining--;

      const mins = Math.floor(secondsRemaining / 60);
      const secs = secondsRemaining % 60;
      const timeStr = `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
      const timerDisplay = typeof document !== 'undefined' ? document.getElementById('battle-timer-display') : null;
      if (timerDisplay) timerDisplay.textContent = timeStr;

      const flossBar = typeof document !== 'undefined' ? document.getElementById('floss-progress-bar') : null;
      if (flossBar) {
        flossBar.style.width = `${Math.round(((120 - secondsRemaining) / 120) * 100)}%`;
      }

      if (secondsRemaining === 60) {
        currentRexCoachText = "Halfway through flossing! Make sure to get those back molars!";
        voicePrompts.speak(currentRexCoachText, null, null, { instant: true });
        updateRexDialogue();
      }

      if (secondsRemaining <= 0) {
        advanceToBrushPhase();
      }
      return;
    }

    // Phase 2: Toothbrush Countdown Loop
    secondsRemaining--;

    store.updateColosseumTimer(secondsRemaining, totalDuration);
    if (secondsRemaining > 0) maybeSpeakIdleEncouragement();

    // F1. Minty Shield 1Hz Lifecycle & Uptime Tracking
    const liveShield = hanaBattle3DService.mintyShieldState || hanaBattle3DService.mintyShield;
    if (liveShield?.active && (liveShield.integrity ?? 1) > 0) {
      mintyShieldActive = true;
      mintyShieldActiveSeconds++;
      const brushedThisTick = (lastShieldScrubRefreshSec >= secondsRemaining);
      if (brushedThisTick) {
        mintyShieldRemainingSec = mintyShieldDurationSec;
        hanaBattle3DService.setMintyShieldState?.({
          active: true,
          remainingSec: mintyShieldRemainingSec,
          durationSec: mintyShieldDurationSec
        });
      } else {
        mintyShieldRemainingSec = Math.max(0, (liveShield.remainingSec ?? mintyShieldRemainingSec) - 1);
        mintyShieldActive = mintyShieldRemainingSec > 0 && (liveShield.integrity ?? 1) > 0;
        hanaBattle3DService.setMintyShieldState?.({
          active: mintyShieldActive,
          remainingSec: mintyShieldRemainingSec,
          attackBoostActive: mintyShieldActive
        });
      }
    } else {
      if (mintyShieldActive || liveShield?.attackBoostActive) {
        hanaBattle3DService.setMintyShieldState?.({ active: false, attackBoostActive: false });
      }
      mintyShieldActive = false;
      mintyShieldRemainingSec = 0;
    }

    // F4. Tartar Tyrant Armor Shell Hardening & Recharging Lifecycle
    if (selectedBossId === 'tartar_tyrant' || hanaBattle3DService.bossData?.id === 'tartar_tyrant') {
      const shell = hanaBattle3DService.tartarShellState || hanaBattle3DService.tartarShell;
      if (shell && shell.active && !shell.shattered) {
        tartarShellAgeSec++;
        const nextStage = tartarShellAgeSec >= 12 ? 3 : (tartarShellAgeSec >= 5 ? 2 : 1);
        const shouldRecharge = tartarShellAgeSec >= 8;
        if (shouldRecharge) {
          tartarShellEverRecharged = true;
        }
        hanaBattle3DService.setTartarShellState?.({
          active: true,
          hardeningStage: Math.max(shell.hardeningStage || 1, nextStage),
          recharging: Boolean(shell.recharging || shouldRecharge)
        });
      }
    }

    const mins = Math.floor(secondsRemaining / 60);
    const secs = secondsRemaining % 60;
    const timeStr = `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    const timerDisplay = typeof document !== 'undefined' ? document.getElementById('battle-timer-display') : null;
    if (timerDisplay) timerDisplay.textContent = timeStr;

    const colState = store.getBossColosseumState ? store.getBossColosseumState() : {};
    const activeQuad = getDentalQuadrant(secondsRemaining, totalDuration);
    const isHalfwayMark = secondsRemaining > 0 && secondsRemaining === Math.floor(totalDuration / 2);
    const isZoneSwitch = activeQuad.id !== lastSpokenQuadId;
    if (isZoneSwitch) {
      lastPhaseShiftAtMs = Date.now();
    }

    if (secondsRemaining > 0) {
      sync3DServiceFromStore(activeQuad);
    }

    // Announce Sugar Shield activation once per shield phase and combine with zone/halfway cues if same-tick
    const boss = getBattleBoss(selectedBossId);
    const isShieldNewlyActive = Boolean(colState.isShieldActive && !lastShieldActiveState);
    if (isShieldNewlyActive) {
      lastShieldActiveState = true;
      showComicHit('SUGAR SHIELD! SCRUB TO CRACK IT! 🛡️');
    } else if (!colState.isShieldActive && lastShieldActiveState) {
      lastShieldActiveState = false;
    }

    // QuadPacer Zone Transition + Unified 60s Halfway Prompt + Same-Tick Shield Guard (prevents voice self-cancellation)
    if (isZoneSwitch) {
      lastSpokenQuadId = activeQuad.id;
      if (typeof Sound?.zoneChime === 'function') Sound.zoneChime();
      else if (typeof Sound?.picnicChime === 'function') Sound.picnicChime();
      speakHype('zoneSwitch');

      if (typeof document !== 'undefined') {
        const zoneBanner = document.getElementById('active-zone-banner');
        if (zoneBanner) {
          zoneBanner.classList.add('scale-105', 'ring-2', 'ring-cyan-300');
          setTimeout(() => {
            zoneBanner.classList.remove('scale-105', 'ring-2', 'ring-cyan-300');
          }, 600);
        }
      }

      const baseCoach = activeQuad.coachMessage || `Brush your ${activeQuad.name}!`;
      const prefix = isHalfwayMark ? 'Halfway there Little Hero! ' : '';
      const shieldSuffix = isShieldNewlyActive
        ? ` ${boss.name} summoned a sugar shield! Keep scrubbing with power to smash through it!`
        : '';
      currentRexCoachText = `${prefix}${baseCoach}${shieldSuffix}`;
      voicePrompts.speak(currentRexCoachText, null, null, { instant: true });
      updateRexDialogue();
    } else if (isHalfwayMark) {
      const shieldSuffix = isShieldNewlyActive
        ? ` ${boss.name} summoned a sugar shield! Keep scrubbing with power to smash through it!`
        : '';
      currentRexCoachText = `Halfway there Little Hero! Keep up the awesome brushing!${shieldSuffix}`;
      voicePrompts.speak(currentRexCoachText, null, null, { instant: true });
      updateRexDialogue();
    } else if (isShieldNewlyActive) {
      if (typeof voicePrompts?.speakShieldActive === 'function') {
        voicePrompts.speakShieldActive(boss.name);
      }
    }

    // Q5 Final 10s Sparkle Finale (speed up battle rhythm & enable finale sparkle mode)
    if (activeQuad.id === 'q5' && !isFinaleSpeedActive) {
      isFinaleSpeedActive = true;
      if (typeof Sound?.speedUpBattleRhythm === 'function') Sound.speedUpBattleRhythm(true);
      hanaBattle3DService.setFinaleMode?.(true);
      showComicHit('FINAL SPARKLE FINALE! ✨');
    }

    // Auto-trigger Supernova milestone near the finale if kid hasn't tapped it yet
    if (secondsRemaining === 12 && (colState.choreSupernovaCharge || 0) >= 40) {
      triggerSupernovaBlast();
    }

    // Boss Dodge Warning Cue: fires periodically, re-schedules further out
    // each time. Stops rescheduling in the closing seconds so none fires
    // right on top of the victory moment.
    if (secondsRemaining > 0 && secondsRemaining <= nextDodgeWarningSec) {
      triggerBossDodgeWarning();
      nextDodgeWarningSec = secondsRemaining > 20 ? scheduleNextDodgeWarning(secondsRemaining) : -1;
    }

    // Timed Mini-Challenge: starts periodically, re-schedules further out.
    if (!activeMiniChallenge && secondsRemaining > 8 && secondsRemaining <= nextMiniChallengeSec) {
      startMiniChallenge(secondsRemaining);
      nextMiniChallengeSec = secondsRemaining > 24 ? scheduleNextMiniChallenge(secondsRemaining) : -1;
    }
    if (activeMiniChallenge) {
      updateMiniChallengeTick(secondsRemaining);
    }

    syncCockpitHUD();

    if (secondsRemaining <= 0) {
      concludeVictory();
    }
  }, 1000);

  // Simulate Battle driver: beyond the hands-free auto-assist scrubbing
  // above (already active in Hero Shield fallback mode), resolve deflect
  // flurries and pop the Minty Shield on their own so a full battle plays
  // out unattended for a visual preview.
  if (simulationDriverInterval) {
    clearInterval(simulationDriverInterval);
    simulationDriverInterval = null;
  }
  if (isSimulationModeActive) {
    simulationDriverInterval = setInterval(() => {
      if (!isBattleRunning || isBattlePaused) return;
      if (isDeflectFlurryActive) triggerDeflectSuccess();
      if (!mintyShieldActive && mintyShieldCharge >= 40) activateMintyShield();
    }, 350);
  }
}

function playIntroCountdown() {
  if (typeof document === 'undefined') return;
  if (introCountdownInterval) {
    clearInterval(introCountdownInterval);
    introCountdownInterval = null;
  }
  if (introCountdownFadeTimeout) {
    clearTimeout(introCountdownFadeTimeout);
    introCountdownFadeTimeout = null;
  }
  const initialOverlay = document.getElementById('battle-intro-countdown');
  const initialCountText = document.getElementById('intro-countdown-text');
  if (!initialOverlay || !initialCountText) return;

  initialOverlay.classList.remove('hidden', 'opacity-0');
  initialOverlay.classList.add('opacity-100');

  let count = 3;
  initialCountText.textContent = '3';
  if (typeof Sound?.tap === 'function') Sound.tap();

  introCountdownInterval = setInterval(() => {
    const overlay = document.getElementById('battle-intro-countdown');
    const countText = document.getElementById('intro-countdown-text');
    if (!overlay || !countText) {
      if (introCountdownInterval) {
        clearInterval(introCountdownInterval);
        introCountdownInterval = null;
      }
      return;
    }
    count--;
    if (count > 0) {
      overlay.classList.remove('hidden', 'opacity-0');
      overlay.classList.add('opacity-100');
      countText.textContent = String(count);
      if (typeof Sound?.tap === 'function') Sound.tap();
    } else if (count === 0) {
      overlay.classList.remove('hidden', 'opacity-0');
      overlay.classList.add('opacity-100');
      countText.textContent = 'BRUSH! 🪥';
      if (typeof Sound?.fanfare === 'function') Sound.fanfare();
    } else {
      if (introCountdownInterval) {
        clearInterval(introCountdownInterval);
        introCountdownInterval = null;
      }
      overlay.classList.remove('opacity-100');
      overlay.classList.add('opacity-0');
      introCountdownFadeTimeout = setTimeout(() => {
        introCountdownFadeTimeout = null;
        const liveOverlay = document.getElementById('battle-intro-countdown');
        if (liveOverlay) liveOverlay.classList.add('hidden');
      }, 500);
    }
  }, 750);
}

function updateRexDialogue() {
  if (typeof document === 'undefined') return;
  const bubble = document.getElementById('rex-dialogue-bubble');
  if (bubble) bubble.textContent = currentRexCoachText;
}

function triggerSupernovaBlast() {
  if (!isBattleRunning || isBattlePaused || battlePhase !== 'brush') return false;
  const col = store.getBossColosseumState ? store.getBossColosseumState() : {};
  if ((col.choreSupernovaCharge || 0) < 40) return false;
  const res = store.unleashChoreSupernova ? store.unleashChoreSupernova(true) : null;
  if (res?.success) {
    recentFoamBlastAtMs = Date.now();
    const hadSprites = (hanaBattle3DService.sweetToothSprites || []).length;
    if (hadSprites > 0) {
      spritesSpawnedCount = Math.max(spritesSpawnedCount, hadSprites);
      spritesClearedNoDamage = true;
    }
    // F5. Minty Fresh Blast immediately cleanses Sticky Residue on release.
    hanaBattle3DService.setStickyResidueState?.({ active: false, intensity: 0 });
    sync3DServiceFromStore(null);
    if (typeof hanaBattle3DService.triggerMintyFreshBlast === 'function') {
      hanaBattle3DService.triggerMintyFreshBlast();
    } else {
      hanaBattle3DService.triggerSupernova?.();
    }
    if ((Date.now() - lastPhaseShiftAtMs) <= 8000 || col.isShieldActive) {
      victoryBurstOnPhaseShift = true;
      hanaBattle3DService.triggerVictoryBurst?.();
    }
    showComicHit('MINTY FRESH BLAST! 🌟🫧');
    syncCockpitHUD();
    return true;
  }
  return false;
}

// Boss "Dodge" Warning Cue -- purely dramatic flash, zero mechanical penalty.
// Kids just keep brushing through it.
function triggerBossDodgeWarning() {
  if (!isBattleRunning || isBattlePaused || battlePhase !== 'brush') return;
  hanaBattle3DService.triggerDodgeWarning?.();
  if (typeof Sound?.shieldDeflect === 'function') Sound.shieldDeflect();
  showComicHit('WATCH OUT! 😮');
}

function hideMiniChallengeBanner() {
  if (typeof document === 'undefined') return;
  syncPriorityAlertSlot();
}

function showMiniChallengeBanner(challenge, initialSec = 6) {
  if (typeof document === 'undefined') return;
  const label = document.getElementById('mini-challenge-label');
  if (label) label.textContent = challenge.label;
  const countdown = document.getElementById('mini-challenge-countdown');
  if (countdown) countdown.textContent = `${initialSec}s`;
  syncPriorityAlertSlot();
}

// Mini-Challenge: periodic short-burst bonus objective (Habit Coins reward).
// Keep-it-simple: just 2 types, no general mini-challenge framework.
function startMiniChallenge(secRemaining) {
  if (!isBattleRunning || isBattlePaused || battlePhase !== 'brush') return;
  const type = Math.random() < 0.5 ? 'speedBurst' : 'focusStreak';
  const durationSec = 6;
  activeMiniChallenge = type === 'speedBurst'
    ? { type, label: 'BRUSH BURST! ⭐', endSec: secRemaining - durationSec, targetHits: 5, hitCount: 0, failed: false }
    : { type, label: 'KEEP THE STREAK! 🔥', endSec: secRemaining - durationSec, failed: false };
  showMiniChallengeBanner(activeMiniChallenge, durationSec);
  if (typeof Sound?.miniChallengeStart === 'function') Sound.miniChallengeStart();
  else if (typeof Sound?.levelUp === 'function') Sound.levelUp();
  showComicHit(`${activeMiniChallenge.label}`);
  speakHype('miniChallengeStart');
}

function updateMiniChallengeTick(secRemaining) {
  if (!activeMiniChallenge) return;
  const countdown = typeof document !== 'undefined' ? document.getElementById('mini-challenge-countdown') : null;
  const secsLeft = Math.max(0, secRemaining - activeMiniChallenge.endSec);
  if (countdown) countdown.textContent = `${secsLeft}s`;

  if (activeMiniChallenge.failed) {
    resolveMiniChallenge(false);
    return;
  }
  if (secRemaining <= activeMiniChallenge.endSec) {
    const success = activeMiniChallenge.type === 'speedBurst'
      ? (activeMiniChallenge.hitCount || 0) >= activeMiniChallenge.targetHits
      : !activeMiniChallenge.failed;
    resolveMiniChallenge(success);
  }
}

function resolveMiniChallenge(success) {
  activeMiniChallenge = null;
  hideMiniChallengeBanner();
  if (success) {
    store.addCoins?.(10, { skipNotify: true });
    if (typeof document !== 'undefined') {
      const headerCoinsEl = document.getElementById('header-coins');
      if (headerCoinsEl) {
        const hero = store.getState?.()?.selectedHero || store.state?.selectedHero;
        if (hero) {
          headerCoinsEl.textContent = (Number(hero.coins) || 0).toLocaleString();
        }
      }
    }
    showComicHit('MINI-CHALLENGE WIN! +10 COINS 🪙');
    if (typeof Sound?.miniChallengeComplete === 'function') Sound.miniChallengeComplete();
    else if (typeof Sound?.levelUp === 'function') Sound.levelUp();
    speakHype('miniChallengeWin');
  }
}

// Scrub Hit Handler: Updates cleanliness, triggers 3D foam streams, enforces cooldown-gated pacing
function handleScrubHit(activeQuad, source = 'manual', vision = null) {
  if (isBattlePaused || !isBattleRunning || battlePhase !== 'brush') return;

  const now = Date.now();
  totalScrubHits++;
  lastScrubTimestamp = now;
  currentCombo = Math.min(50, currentCombo + 1);

  // Mini-Challenge: a landed hit counts toward an active "speedBurst" goal.
  if (activeMiniChallenge && activeMiniChallenge.type === 'speedBurst' && !activeMiniChallenge.failed) {
    activeMiniChallenge.hitCount = (activeMiniChallenge.hitCount || 0) + 1;
  }

  // Brush Streak Meter: consecutive landed hits (reset on an idle gap in
  // setSensorIdleState) boost the Blast/Shield charge rate the longer it
  // holds, capped at +50% so the streak rewards sustained brushing without
  // trivializing the charge-up pacing.
  brushStreakCount = Math.min(20, brushStreakCount + 1);
  const streakChargeMult = 1 + Math.min(0.5, brushStreakCount * 0.025);
  speakHype('hit');
  if (brushStreakCount > 0 && brushStreakCount % 5 === 0) {
    if (typeof Sound?.streakTick === 'function') Sound.streakTick();
    speakHype('streak');
  }

  // F1. Charge & Refresh Minty Shield via continuous brushing
  // The service state is the source of truth: a caramel bomb can break the
  // shield (integrity 0) between 1 Hz ticks while the module flag is still
  // true, and refreshing then would resurrect it at full integrity. Charge
  // doesn't build while the shield is up (it was drained on activation), and
  // auto-assist hits don't keep it alive -- only real brushing does.
  const currentShieldState = hanaBattle3DService.mintyShieldState || hanaBattle3DService.mintyShield;
  const shieldIsUp = Boolean(currentShieldState?.active && (currentShieldState.integrity ?? 1) > 0);
  if (!shieldIsUp) {
    mintyShieldCharge = Math.min(100, mintyShieldCharge + Math.round((source === 'assist' ? 8 : 15) * streakChargeMult));
  }
  if (shieldIsUp && source !== 'assist') {
    lastShieldScrubRefreshSec = secondsRemaining;
    mintyShieldRemainingSec = mintyShieldDurationSec;
    mintyShieldActive = true;
    hanaBattle3DService.setMintyShieldState?.({
      active: true,
      charge: mintyShieldCharge,
      remainingSec: mintyShieldRemainingSec,
      durationSec: mintyShieldDurationSec,
      attackBoostActive: true
    });
  } else {
    hanaBattle3DService.setMintyShieldState?.({
      charge: mintyShieldCharge
    });
  }

  // F4. Tartar Tyrant Calcified Armor Shell Scrubbing & Shatter
  if (selectedBossId === 'tartar_tyrant' || hanaBattle3DService.bossData?.id === 'tartar_tyrant') {
    const shell = hanaBattle3DService.tartarShellState || hanaBattle3DService.tartarShell;
    if (shell && shell.active && !shell.shattered) {
      const nextIntegrity = Math.max(0, (shell.integrity ?? 100) - (source === 'assist' ? 2 : 9));
      if (nextIntegrity <= 0) {
        const realElapsedMs = Math.max(500, now - (brushPhaseStartTimeMs || now));
        const timerElapsedMs = Math.max(500, ((totalDuration || 120) - secondsRemaining) * 1000);
        const elapsedMs = Math.min(realElapsedMs, timerElapsedMs);
        const bossObj = getBattleBoss('tartar_tyrant');
        const tripleMs = bossObj?.armorShell?.speedScrubThresholds?.tripleMs || 6000;
        const doubleMs = bossObj?.armorShell?.speedScrubThresholds?.doubleMs || 11000;
        speedScrubMs = elapsedMs;
        speedScrubMultiplier = elapsedMs <= tripleMs ? 3 : (elapsedMs <= doubleMs ? 2 : 1);
        shellShatteredBeforeRecharge = !tartarShellEverRecharged && !shell.recharging;
        hanaBattle3DService.setTartarShellState?.({
          active: true,
          integrity: 0,
          shattered: true,
          recharging: false,
          flashTimer: 1.5,
          vulnerable: true
        });
        showComicHit(`TARTAR SHELL SHATTERED! (${speedScrubMultiplier}x SPEED SCRUB!) 💥`);
      } else {
        hanaBattle3DService.setTartarShellState?.({
          active: true,
          integrity: nextIntegrity
        });
      }
    }
  }

  // F5. Cleanse Sticky Residue when rapid scrubbing follows Minty Fresh Blast
  const stickyState = hanaBattle3DService.stickyResidueState || hanaBattle3DService.stickyResidue;
  if (stickyState?.active && recentFoamBlastAtMs > 0 && (now - recentFoamBlastAtMs) <= 10000) {
    hanaBattle3DService.setStickyResidueState?.({ active: false, intensity: 0 });
  }

  const combatWeapon = getActiveCombatWeapon();
  const hasLaser = combatWeapon.hasWeapon;
  const scrubMultiplier = Math.min(1.5, Math.max(1.0, combatWeapon.multiplier || 1.0));

  const hero = store.getState().selectedHero;
  const activePet = store.getActivePet ? store.getActivePet() : null;
  const petId = activePet?.id || hero?.activePetId || 1;
  const petBuffs = store.getActivePetGearBuffs ? store.getActivePetGearBuffs(petId) : { damage_boost: 0, defense_boost: 0 };
  const damageBoost = petBuffs.damage_boost || 0;

  const zoneId = activeQuad.id;
  if (quadrantCleanliness[zoneId] !== undefined) {
    const prevClean = quadrantCleanliness[zoneId];
    const lastT = lastProgressTimestamp[zoneId] || 0;
    const dur = Math.max(30, totalDuration || 120);
    const baseTargetSec = zoneId === 'q5'
      ? Math.max(5, dur * 0.075)
      : dur * 0.25;

    if (source === 'assist') {
      const dtSec = lastT > 0 ? Math.min(1.0, Math.max(0.05, (now - lastT) / 1000)) : 0.8;
      lastProgressTimestamp[zoneId] = now;
      const ratePerSec = 100 / Math.max(20, baseTargetSec * 1.1);
      const inc = ratePerSec * dtSec;
      quadrantCleanliness[zoneId] = Math.min(100, Number((quadrantCleanliness[zoneId] + inc).toFixed(4)));
    } else {
      // Unified elapsed-time accumulator across active inputs (manual, optical, acoustic, voice)
      const dtSec = lastT > 0 ? Math.min(0.35, Math.max(0, (now - lastT) / 1000)) : 0.25;
      lastProgressTimestamp[zoneId] = now;
      if (dtSec > 0) {
        const ratePerSec = 100 / baseTargetSec;
        const inc = ratePerSec * dtSec;
        quadrantCleanliness[zoneId] = Math.min(100, Number((quadrantCleanliness[zoneId] + inc).toFixed(4)));
      }
    }

    // When zone hits 100% clean: trigger 3D candy armor deconstruction!
    if (prevClean < 100 && quadrantCleanliness[zoneId] >= 100) {
      if (typeof Sound?.sparkle === 'function') Sound.sparkle();
      else if (typeof Sound?.fanfare === 'function') Sound.fanfare();
      showComicHit(`${activeQuad.name.toUpperCase()} 100% CLEAN! ✨`);
      hanaBattle3DService.onArmorFracture(zoneId);
    }
  }

  // Fire 3D foam / laser beam in WebGL scene (scaled by vision speed or mic cadence)
  const activeSpeedScore = vision?.movementSpeed || micCadenceScore || 50;
  const intensity = Math.min(1.8, Math.max(0.6, activeSpeedScore / 55));
  hanaBattle3DService.onFoamStream(intensity, hasLaser, Math.min(25, damageBoost));

  // Minty-foam splash impact right on the boss when a brush stroke actually
  // lands, distinct from the continuous stream above -- throttled so rapid
  // scrub ticks still read as one satisfying splash rather than noise.
  if (now - lastFoamSplashImpactAt >= 220) {
    lastFoamSplashImpactAt = now;
    hanaBattle3DService.onFoamSplashImpact?.();
  }

  // Cooldown-gated single-source counter-attack firing & duration-normalized boss damage
  const isOverdrive = activeQuad.id === 'q5' || (vision?.movementSpeed >= 75) || (micCadenceScore >= 75);
  const fireCooldownMs = source === 'assist' ? 2000 : (isOverdrive ? 600 : 750);

  if ((now - lastCounterAttackAt) >= fireCooldownMs) {
    lastCounterAttackAt = now;
    volleyCount++;

    const colState = store.getBossColosseumState ? store.getBossColosseumState() : {};
    const maxHp = colState.maxHp || 100;
    const dur = Math.max(30, totalDuration || 120);
    const rawMult = scrubMultiplier * (1 + (damageBoost / 100));
    const cappedMult = Math.min(1.5, Math.max(1.0, rawMult));
    const shieldSt = hanaBattle3DService.mintyShieldState || hanaBattle3DService.mintyShield;
    const shieldAttackBoost = (shieldSt?.active && (shieldSt.integrity ?? 1) > 0) ? 1.35 : 1.0;
    const activeSprites = (hanaBattle3DService.sweetToothSprites || []).length;
    if (activeSprites > 0) {
      spritesSpawnedCount = Math.max(spritesSpawnedCount, activeSprites);
    }
    const stickyActive = Boolean((hanaBattle3DService.stickyResidueState || hanaBattle3DService.stickyResidue)?.active);
    const stickyPenalty = stickyActive ? 0.65 : 1.0;
    let shotDamage = Number(((maxHp / (dur * 0.95)) * cappedMult * shieldAttackBoost * stickyPenalty).toFixed(2));
    if (activeSprites > 0) {
      shotDamage = 0.25;
    }

    const baseChargeGain = source === 'assist' ? 2 : 5;
    const shotRes = store.fireColosseumBlaster ? store.fireColosseumBlaster(shotDamage, Math.round(baseChargeGain * streakChargeMult), true) : null;
    if (shotRes?.shieldBroken) {
      hanaBattle3DService.onArmorFracture('shield');
      showComicHit('SUGAR SHIELD SHATTERED! 💥');
      if (recentFoamBlastAtMs > 0 && (now - recentFoamBlastAtMs) <= 8000) {
        victoryBurstOnPhaseShift = true;
        hanaBattle3DService.triggerVictoryBurst?.();
      }
    }

    hanaBattle3DService.triggerWarriorCounterAttack(currentCombo, {
      damage: shotDamage,
      allowCaptainBonus: volleyCount % 5 === 0,
      maxProjectiles: 6
    });
  }

  // Sync state with 3D engine (no auto-firing inside updateState)
  const colState = store.getBossColosseumState ? store.getBossColosseumState() : {};
  const minFloor = store.getColosseumPhaseHpFloor
    ? store.getColosseumPhaseHpFloor(colState.maxHp || 100, secondsRemaining, totalDuration)
    : 1;
  hanaBattle3DService.updateState({
    bossHp: colState.currentHp,
    maxHp: colState.maxHp,
    minBossHpFloor: minFloor,
    shieldActive: colState.isShieldActive,
    activeQuadrant: activeQuad.id,
    hasLaser: hasLaser,
    combatWeapon: combatWeapon,
    cadenceScore: activeSpeedScore,
    combo: currentCombo,
    isScrubbing: true,
    quadrantCleanliness: quadrantCleanliness,
    sensorMode,
    movementSpeed: vision?.movementSpeed || activeSpeedScore,
    visionConfidence: vision?.confidence || 0,
    isFinale: activeQuad.id === 'q5'
  });

  if (source === 'manual') {
    const weaponTitle = combatWeapon.weapon?.title || 'Weapon';
    showComicHit(hasLaser ? `${weaponTitle.toUpperCase()} BLAST! ⚡` : 'MINTY BLAST! 🫧');
  }

  syncCockpitHUD();
}

function syncCockpitHUD() {
  if (typeof document === 'undefined') return;
  const colState = store.getBossColosseumState();
  const hpPercent = secondsRemaining <= 0
    ? 0
    : Math.max(1, Math.min(100, Math.round((colState.currentHp / colState.maxHp) * 100)));

  const hpBar = document.getElementById('boss-hp-bar');
  if (hpBar) hpBar.style.width = `${hpPercent}%`;
  const hpPctEl = document.getElementById('boss-hp-percent');
  if (hpPctEl) hpPctEl.textContent = `${hpPercent}%`;

  const activeQuad = getDentalQuadrant(secondsRemaining, totalDuration);

  const zoneStatusText = document.getElementById('current-zone-status-text');
  if (zoneStatusText) {
    zoneStatusText.textContent = `${activeQuad.name}`;
  }
  const zoneBadge = document.getElementById('current-zone-badge');
  if (zoneBadge) {
    zoneBadge.textContent = `${activeQuad.zone}/5`;
  }

  // Brush Streak Meter badge
  const streakBadge = document.getElementById('brush-streak-badge');
  if (streakBadge) {
    streakBadge.textContent = `🔥 x${brushStreakCount}`;
    streakBadge.classList.toggle('hidden', brushStreakCount < 2);
  }

  // Directional zone arrow -- points at and tracks the active brushing zone
  const zoneArrow = document.getElementById('zone-direction-arrow');
  if (zoneArrow && activeQuad.brushPosition) {
    zoneArrow.style.left = `${activeQuad.brushPosition.x}%`;
    zoneArrow.style.top = `${activeQuad.brushPosition.y}%`;
    const arrowGlyph = zoneArrow.querySelector('span');
    if (arrowGlyph) {
      arrowGlyph.style.transform = `rotate(${activeQuad.brushPosition.rotation || 0}deg)`;
    }
  }

  // Zone-accuracy flair: gold glow + confetti while a scrub is actively
  // landing on the current zone; a gentler cyan "keep brushing here" pulse
  // (the banner's existing look) the rest of the time -- never a penalty.
  const zoneBanner = document.getElementById('active-zone-banner');
  if (zoneBanner) {
    const isLandingHits = Boolean(hanaBattle3DService.isScrubbing);
    if (isLandingHits) {
      zoneBanner.classList.remove('border-cyan-400', 'shadow-[0_0_20px_rgba(6,182,212,0.4)]');
      zoneBanner.classList.add('border-amber-300', 'shadow-[0_0_26px_rgba(251,191,36,0.8)]');
      const now = Date.now();
      if (now - lastZoneFlairConfettiAt >= 4000) {
        lastZoneFlairConfettiAt = now;
        safeConfetti({
          particleCount: 18,
          spread: 55,
          startVelocity: 22,
          gravity: 0.9,
          scalar: 0.7,
          ticks: 80,
          origin: { x: 0.5, y: 0.22 },
          colors: ['#fbbf24', '#fde68a', '#34d399', '#ffffff']
        });
      }
    } else {
      zoneBanner.classList.remove('border-amber-300', 'shadow-[0_0_26px_rgba(251,191,36,0.8)]');
      zoneBanner.classList.add('border-cyan-400', 'shadow-[0_0_20px_rgba(6,182,212,0.4)]');
    }
  }

  syncPriorityAlertSlot();

  const novaBar = document.getElementById('supernova-charge-bar');
  const novaCharge = Math.min(100, Math.round(colState.choreSupernovaCharge || 0));
  if (novaBar) novaBar.style.width = `${novaCharge}%`;

  const novaBtn = document.getElementById('supernova-blast-btn');
  if (novaBtn) {
    if (novaCharge >= 40) {
      novaBtn.disabled = false;
      novaBtn.className = 'w-full min-h-[48px] rounded-full px-2 sm:px-3 py-2 border-2 flex flex-col items-center justify-center gap-1 shadow-md transition-all bg-linear-to-r from-amber-400 to-emerald-400 text-slate-950 border-cyan-200 shadow-[0_0_16px_rgba(16,185,129,0.7)] animate-pulse cursor-pointer';
    } else {
      novaBtn.disabled = true;
      novaBtn.className = 'w-full min-h-[48px] rounded-full px-2 sm:px-3 py-2 border-2 flex flex-col items-center justify-center gap-1 shadow-md transition-all bg-slate-900/95 text-cyan-300 border-cyan-400/70 cursor-not-allowed';
    }
  }

  const shieldBar = document.getElementById('minty-shield-charge-bar');
  const shieldBtn = document.getElementById('minty-shield-btn');
  const shieldLabel = document.getElementById('minty-shield-label');
  if (shieldBar || shieldBtn) {
    const st = hanaBattle3DService.mintyShieldState || hanaBattle3DService.mintyShield;
    const isActive = Boolean(mintyShieldActive || (st?.active && (st?.remainingSec ?? 0) > 0 && (st?.integrity ?? 1) > 0));
    const remSec = Math.max(1, Math.ceil(st?.remainingSec || mintyShieldRemainingSec || mintyShieldDurationSec || 5));
    const shieldCharge = Math.min(100, Math.round(mintyShieldCharge));
    if (shieldBar) shieldBar.style.width = `${isActive ? 100 : shieldCharge}%`;
    if (shieldBtn) {
      shieldBtn.dataset.active = isActive ? 'true' : 'false';
      if (isActive) {
        shieldBtn.disabled = false;
        syncLabelInName(shieldBtn, `${remSec}s`, 'Minty Shield active', { labelEl: shieldLabel });
        shieldBtn.className = 'w-full min-h-[48px] rounded-full px-2 sm:px-3 py-2 border-2 flex flex-col items-center justify-center gap-1 shadow-md transition-all bg-linear-to-r from-cyan-300 to-sky-400 text-slate-950 border-white shadow-[0_0_16px_rgba(56,189,248,0.85)] cursor-pointer';
      } else if (shieldCharge >= 40) {
        shieldBtn.disabled = false;
        syncLabelInName(shieldBtn, 'SHIELD', 'Minty Shield', { labelEl: shieldLabel });
        shieldBtn.className = 'w-full min-h-[48px] rounded-full px-2 sm:px-3 py-2 border-2 flex flex-col items-center justify-center gap-1 shadow-md transition-all bg-linear-to-r from-sky-400 to-cyan-400 text-slate-950 border-cyan-200 shadow-lg animate-pulse cursor-pointer';
      } else {
        shieldBtn.disabled = true;
        syncLabelInName(shieldBtn, 'SHIELD', 'Minty Shield', { labelEl: shieldLabel });
        shieldBtn.className = 'w-full min-h-[48px] rounded-full px-2 sm:px-3 py-2 border-2 flex flex-col items-center justify-center gap-1 shadow-md transition-all bg-slate-900/95 text-sky-300 border-sky-400/70 cursor-not-allowed';
      }
    }
  }

  updateVisionHudState();
}

function teardownBattleMediaTimersAndSensors() {
  detachBattleVisibilityListener();
  battleMediaController.teardown();
  if (battleTimer) {
    clearInterval(battleTimer);
    battleTimer = null;
  }
  if (bombTimer) {
    clearInterval(bombTimer);
    bombTimer = null;
  }
  if (motionCheckInterval) {
    clearInterval(motionCheckInterval);
    motionCheckInterval = null;
  }
  if (autoAssistInterval) {
    clearInterval(autoAssistInterval);
    autoAssistInterval = null;
  }
  if (simulationDriverInterval) {
    clearInterval(simulationDriverInterval);
    simulationDriverInterval = null;
  }
  isSimulationModeActive = false;
  if (deflectFlurryTimer) {
    clearTimeout(deflectFlurryTimer);
    deflectFlurryTimer = null;
  }
  if (introCountdownInterval) {
    clearInterval(introCountdownInterval);
    introCountdownInterval = null;
  }
  if (introCountdownFadeTimeout) {
    clearTimeout(introCountdownFadeTimeout);
    introCountdownFadeTimeout = null;
  }
  if (mouthwashReminderTimeout) {
    clearTimeout(mouthwashReminderTimeout);
    mouthwashReminderTimeout = null;
  }

  Sound.stopBattleRhythm();
  if (typeof Sound?.speedUpBattleRhythm === 'function') Sound.speedUpBattleRhythm(false);
  isFinaleSpeedActive = false;
  brushAudioAnalyzer.stopListening();
  stopSensors();
}

function concludeVictory() {
  isConcludingVictory = true;
  try {
    teardownBattleMediaTimersAndSensors();
    secondsRemaining = 0;
    isBattlePaused = true;
    isBattleRunning = false;

    // Trigger 3D Cleanse Victory Transformation Sequence
    hanaBattle3DService.onCleanseVictory();
    safeConfetti({ particleCount: 80, spread: 80, origin: { y: 0.6 } });

    const boss = getBattleBoss(selectedBossId);
    const avgCadence = cadenceSamples.length > 0
      ? Math.round(cadenceSamples.reduce((a, b) => a + b, 0) / cadenceSamples.length)
      : 85;

    voicePrompts.speakBossDefeated(boss.name);

    store.updateColosseumTimer(0, totalDuration);

    const cleanZonesCount = ['q1', 'q2', 'q3', 'q4'].filter(q => (quadrantCleanliness[q] || 0) >= 80).length;
    const shieldUptimePass = mintyShieldActiveSeconds >= Math.max(3, Math.floor((totalDuration || 120) * 0.75));
    const isTartarTyrant = selectedBossId === 'tartar_tyrant' || hanaBattle3DService.bossData?.id === 'tartar_tyrant';
    const shellState = hanaBattle3DService.tartarShellState || hanaBattle3DService.tartarShell;
    const didShatterBeforeRecharge = Boolean(
      shellShatteredBeforeRecharge ||
      (isTartarTyrant && shellState?.shattered)
    );

    // Directly complete the toothbrush battle: records task in pendingApprovals for parent issuance,
    // awards sparks/XP/badges, opens victory modal, and saves state to Cloud Firestore immediately.
    store.completeToothbrushBattle(selectedBossId, totalDuration, avgCadence, {
      spritesSpawned: spritesSpawnedCount,
      spritesClearedNoDamage: Boolean(spritesSpawnedCount > 0 && (spritesClearedNoDamage || (hanaBattle3DService.sweetToothSprites || []).length === 0)),
      shellShatteredBeforeRecharge: didShatterBeforeRecharge,
      speedScrubMs: didShatterBeforeRecharge ? (speedScrubMs || 3500) : speedScrubMs,
      speedScrubMultiplier: didShatterBeforeRecharge ? Math.max(2, speedScrubMultiplier || 2) : (speedScrubMultiplier || 1),
      mintyShieldFullBattleUptime: shieldUptimePass,
      victoryBurstOnPhaseShift: Boolean(victoryBurstOnPhaseShift || hanaBattle3DService.victoryBurstTriggered),
      flawlessZones: cleanZonesCount,
      weeklyChallengeCompleted: true
    });

    // When Mouthwash reminder is active for this kid, Rex reminds them in the victory modal
    const hygieneKid = store.getSelectedHero ? store.getSelectedHero() : store.getState().selectedHero;
    const kidId = hygieneKid?.id || (store.getSelectedKidId ? store.getSelectedKidId() : store.getState().selectedKidId);
    if (kidId && shouldShowMouthwashReminder()) {
      mouthwashReminderTimeout = setTimeout(() => {
        mouthwashReminderTimeout = null;
        voicePrompts.speakMouthwashReminder();
      }, 1200);
    }
  } finally {
    isConcludingVictory = false;
  }
}

// Stops every running timer/timeout, releases the camera+mic, and tears down
// the 3D battle scene. Shared by the explicit Quit button and by the
// automatic in-app-navigation guard below -- neither leaves this module's
// setInterval/rhythm loop orphaned and running behind a different screen.
function stopBattleSensorsAndTimers() {
  cancelBattleIntro();
  teardownBattleMediaTimersAndSensors();
  clearBattleHypeCaption();
  cleanupBattleOptionsListeners();
  cleanupPreflightEscapeListener();
  setBattleOptionsOpen(false);
  isPointerScrubbing = false;
  if (typeof battleCanvasKeydownCleanup === 'function') {
    battleCanvasKeydownCleanup();
    battleCanvasKeydownCleanup = null;
  }
  mintyShieldActive = false;
  mintyShieldRemainingSec = 0;
  hanaBattle3DService.setStickyResidueState?.({ active: false, intensity: 0 });
  hanaBattle3DService.setMintyShieldState?.({ active: false, remainingSec: 0 });
  hanaBattle3DService.destroy();
}

export function quitBattle() {
  const wasMidBattle = isBattleRunning && !isAwaitingPreflight && secondsRemaining > 0;
  preflightCheckToken++;
  isAwaitingPreflight = false;
  isSensorRecoveryOpen = false;
  stopBattleSensorsAndTimers();
  isBattleRunning = false;
  isBattlePaused = false;
  isFallbackManualOverride = false;
  // The synced store-side flag (set by setSelectedBossId whenever a boss is
  // explicitly chosen from the Quest Map or a waypoint) never resets on its
  // own and otherwise permanently overrides the rotating-villain system for
  // every future casual battle launch, on every device, once set even once.
  // When quitting mid-battle, remember an explicit/waypoint boss so the
  // defeat modal's "Battle Again" can relaunch that SAME boss (see
  // defeatRetryBtn) instead of falling into the casual rotation.
  pendingRetryExplicitBossId = (wasMidBattle && (hasExplicitBossSelection || (store.state && store.state.hasExplicitBossSelection)))
    ? selectedBossId
    : null;
  hasExplicitBossSelection = false;
  if (store.state) store.state.hasExplicitBossSelection = false;
  sessionRotatedBossId = null;
  battlePhase = 'brush';
  if (wasMidBattle) {
    // Don't clear activeWaypointChoreKey here -- the kid hasn't actually
    // left the waypoint's battle yet, just hit the defeat modal. Tapping
    // "Try Again" (defeatRetryBtn) re-launches the SAME waypoint battle via
    // startBattle(), which needs this breadcrumb intact or the eventual
    // victory falls back to the wall-clock guess and mislabels it. Only
    // clear it if they actually leave via "Give Up" (defeatReturnBtn).
    // Show a real defeat modal (reward-free -- quitting early stays an
    // incentive to finish, same as before) instead of a toast that
    // immediately dumped the kid back to the dashboard. The modal's own
    // button handles navigation once the kid is ready to leave.
    Sound.hit();
    const currentBoss = getBattleBoss(selectedBossId);
    // Stop the 3D render loop now, same as every other end-of-battle path
    // (victory/retry) already does. Without this the old animation-frame
    // chain keeps ticking behind the modal on a now-detached canvas while
    // the next render creates a fresh one, and the two can overlap for a
    // frame -- producing a stray stale timestamp that makes dt briefly go
    // negative and crashes the shockwave-ring renderer (negative arc radius).
    hanaBattle3DService.destroy();
    store.openColosseumDefeatModal({ bossId: currentBoss.id, bossName: currentBoss.name, bossAvatar: currentBoss.emoji || currentBoss.avatar });
    store.notify();
    return;
  }

  // Not mid-battle, so there's no defeat/retry modal pending -- this is a
  // genuine exit with no chance of a "Try Again" reusing the breadcrumb.
  if (store.state) store.state.activeWaypointChoreKey = null;

  const { targetView } = resolveBattleReturnContext();
  store.navigate(targetView);
}

// Called by main.js the instant the app navigates away from the Battle view
// to somewhere else (bottom nav, quest map, a reward popup, etc.) without the
// player ever tapping Quit. Without this, battleTimer/bombTimer/autoAssistInterval
// and the rhythm music are module-level state with no DOM/view lifecycle tied
// to them, so they kept ticking and playing forever behind whatever screen the
// player navigated to, and the camera/mic stayed open. This performs the same
// stop-everything cleanup as quitBattle() but has no store side effects (no
// reward popup, no navigate -- a navigation is already in flight), so it is
// safe to call synchronously from inside the render/notify cycle.
export function abandonBattleIfRunning() {
  preflightCheckToken++;
  isAwaitingPreflight = false;
  isSensorRecoveryOpen = false;
  sensorErrorState = null;
  stopBattleSensorsAndTimers();
  isBattleRunning = false;
  isBattlePaused = false;
  isConcludingVictory = false;
  isFallbackManualOverride = false;
  hasExplicitBossSelection = false;
  // The synced store-side flag (set by setSelectedBossId whenever a boss is
  // explicitly chosen from the Quest Map or a waypoint) never resets on its
  // own and otherwise permanently overrides the rotating-villain system for
  // every future casual battle launch, on every device, once set even once.
  if (store.state) {
    store.state.hasExplicitBossSelection = false;
    // Same stale-breadcrumb risk as quitBattle() -- clearing it is not a
    // reward/notify/navigate side effect, just resetting transient routing
    // state, so it stays safe to call synchronously from the render cycle.
    store.state.activeWaypointChoreKey = null;
  }
  sessionRotatedBossId = null;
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

function showComicHit(text) {
  const badge = document.getElementById('comic-hit-badge');
  if (!badge) return;

  const innerSpan = badge.querySelector('span');
  if (innerSpan) innerSpan.textContent = text;

  badge.style.opacity = '1';
  badge.style.transform = 'translate(-50%, -50%) scale(1.15) rotate(' + (Math.random() * 8 - 4) + 'deg)';

  setTimeout(() => {
    badge.style.opacity = '0';
    badge.style.transform = 'translate(-50%, -50%) scale(0.8)';
  }, 650);
}

// =========================================================================
// EVENT LISTENERS & ATTACHMENT
// =========================================================================
export function attachBattleListeners() {
  const colState = store.getBossColosseumState ? store.getBossColosseumState() : {};

  // Gate auto-launch behind the shared permission service so first-run users
  // see the Rex readiness overlay with a paused timer and zero automatic
  // getUserMedia/SpeechRecognition prompts, while returning granted users
  // enter immediately with zero extra taps.
  const mountedCanvas = typeof document !== 'undefined' ? document.getElementById('battle-webgl-canvas') : null;
  if (!isBattleRunning && !isConcludingVictory && !colState.isVictoryModalOpen && !colState.isDefeatModalOpen && !colState.hasAwardedVictory) {
    // Set by the Parent Portal's "Simulate Battle" button (Settings tab)
    // right before navigating here -- a plain store flag, not a direct
    // BattleView import, keeps the Parent Portal's module graph light.
    if (store.state && store.state.pendingBattleSimulation) {
      store.state.pendingBattleSimulation = false;
      scheduleBattleLaunch({ manualMode: true, simulate: true });
      if (typeof document !== 'undefined' && document.getElementById('battle-webgl-canvas') !== mountedCanvas) {
        return;
      }
    } else if (!sensorPermissionService.isMediaDevicesSupported()) {
      scheduleBattleLaunch();
      if (typeof document !== 'undefined' && document.getElementById('battle-webgl-canvas') !== mountedCanvas) {
        return;
      }
    } else if (isAwaitingPreflight) {
      updateBattlePreflightOverlay();
    } else {
      checkBattlePreflight(mountedCanvas);
    }
  }

  if (isSensorRecoveryOpen && sensorErrorState && !isAwaitingPreflight) {
    bindSensorRecoveryEvents();
  }

  // Seamlessly reconnect active video stream if view re-rendered (only when camera video tracks are active)
  const video = document.getElementById('ar-camera-feed');
  const hasActiveVideoTracks = Boolean(
    videoStream &&
    videoStream.active &&
    isCameraActive &&
    typeof videoStream.getVideoTracks === 'function' &&
    videoStream.getVideoTracks().length > 0
  );
  if (video && hasActiveVideoTracks) {
    video.srcObject = videoStream;
    if (typeof video.play === 'function') video.play().catch((err) => ignoreExpectedError('battle PiP video autoplay blocked or detached', err));
    hanaBattle3DService.setVideoElement(video);
    const placeholder = document.getElementById('pip-placeholder');
    if (placeholder) placeholder.classList.add('hidden');
    video.classList.remove('hidden');
  }

  syncPriorityAlertSlot();
  syncCanvasHudInset();

  // 1. Contextual Exit Button
  const quitBtn = document.getElementById('battle-quit-btn');
  if (quitBtn) {
    quitBtn.addEventListener('click', quitBattle);
  }

  // 1A. Battle Options Collapsible Drawer (toggle, close, outside tap, Escape)
  cleanupBattleOptionsListeners();
  const optionsToggleBtn = document.getElementById('battle-options-toggle-btn');
  const optionsCloseBtn = document.getElementById('battle-options-close-btn');
  const optionsDrawer = document.getElementById('battle-options-drawer');
  if (optionsToggleBtn) {
    optionsToggleBtn.addEventListener('click', (e) => {
      if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
      if (typeof Sound?.tap === 'function') Sound.tap();
      setBattleOptionsOpen(!isBattleOptionsOpen);
    });
  }
  if (optionsCloseBtn) {
    optionsCloseBtn.addEventListener('click', () => {
      if (typeof Sound?.tap === 'function') Sound.tap();
      setBattleOptionsOpen(false, { restoreFocus: true });
    });
  }
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function' && optionsDrawer) {
    const handleOutsidePointerDown = (e) => {
      if (!isBattleOptionsOpen) return;
      const target = e?.target;
      if (!target) return;
      const insideDrawer = typeof optionsDrawer.contains === 'function' && optionsDrawer.contains(target);
      const insideToggle = optionsToggleBtn && typeof optionsToggleBtn.contains === 'function' && optionsToggleBtn.contains(target);
      if (!insideDrawer && !insideToggle) {
        setBattleOptionsOpen(false);
      }
    };
    const handleDrawerKeydown = (e) => {
      if (e?.key === 'Escape' && isBattleOptionsOpen) {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        setBattleOptionsOpen(false, { restoreFocus: true });
      }
    };
    document.addEventListener('pointerdown', handleOutsidePointerDown);
    document.addEventListener('keydown', handleDrawerKeydown);
    battleOptionsOutsideCleanup = () => document.removeEventListener('pointerdown', handleOutsidePointerDown);
    battleOptionsKeydownCleanup = () => document.removeEventListener('keydown', handleDrawerKeydown);
  }

  // 1B. Battle Song Video PiP Controls (Play/Pause + Independent Mute)
  const pipToggleBtn = document.getElementById('battle-video-pip-toggle');
  if (pipToggleBtn) {
    pipToggleBtn.addEventListener('click', battleMediaController.togglePipPlayback);
  }
  const pipMuteBtn = document.getElementById('battle-video-pip-mute');
  if (pipMuteBtn) {
    pipMuteBtn.addEventListener('click', battleMediaController.togglePipMute);
  }

  // 2. Audio Rhythm / Battle Music Toggle
  const rhythmBtn = document.getElementById('rhythm-toggle-btn');
  if (rhythmBtn) {
    rhythmBtn.addEventListener('click', () => {
      Sound.click();
      battleMediaController.toggleMusic();
    });
  }

  // 3. Camera Flip Button
  const cameraFlipBtn = document.getElementById('camera-flip-btn');
  if (cameraFlipBtn) {
    cameraFlipBtn.addEventListener('click', flipCamera);
  }

  // 4. In-Game 3D Villain Switcher Buttons
  document.querySelectorAll('.villain-switch-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const vId = btn.getAttribute('data-villain-id');
      if (vId && vId !== selectedBossId) {
        hasExplicitBossSelection = true;
        sessionRotatedBossId = vId;
        selectedBossId = vId;
        if (store.state) store.state.selectedBossId = vId;
        Sound.tap();
        const boss = getBattleBoss(vId);
        const currentCol = store.getBossColosseumState ? store.getBossColosseumState() : {};
        currentCol.activeBossId = vId;
        hanaBattle3DService.setBoss({
          ...boss,
          maxHp: currentCol.maxHp || boss.maxHp || 100,
          currentHp: currentCol.currentHp
        }, quadrantCleanliness);
        if (currentSugarHazard) {
          hanaBattle3DService.setHazard(currentSugarHazard);
        }
        syncCockpitHUD();
        document.querySelectorAll('.villain-switch-btn').forEach(b => {
          const isActive = b.getAttribute('data-villain-id') === vId;
          b.classList.toggle('ring-4', isActive);
          b.classList.toggle('ring-amber-400', isActive);
          b.classList.toggle('scale-105', isActive);
          syncToggleButton(b, { pressed: isActive });
        });
        const bossNameEl = document.getElementById('battle-boss-name-hud');
        if (bossNameEl) bossNameEl.textContent = boss.name;
      }
    });
  });

  // 5. Interactive Canvas Tap & Pointer-Drag Scrubbing (Sugar attack deflection & Non-Camera Scrubbing)
  if (typeof battleCanvasKeydownCleanup === 'function') {
    battleCanvasKeydownCleanup();
    battleCanvasKeydownCleanup = null;
  }

  const canvas = document.getElementById('battle-webgl-canvas');

  const performAccessibleDeflectAndSweep = () => {
    if (!isBattleRunning || isBattlePaused || battlePhase !== 'brush') return false;
    const canvasW = hanaBattle3DService.width || canvas?.width || 600;
    const canvasH = hanaBattle3DService.height || canvas?.height || 420;

    // 1. Deflect nearest active sugar attack bomb (if any) or check center
    const activeBombs = Array.isArray(hanaBattle3DService.caramelBombs)
      ? hanaBattle3DService.caramelBombs.filter((b) => b && !b.deflected)
      : [];
    const targetBomb = activeBombs[0] || null;
    const bombX = typeof targetBomb?.x === 'number' ? targetBomb.x : canvasW * 0.5;
    const bombY = typeof targetBomb?.y === 'number' ? targetBomb.y : canvasH * 0.5;

    const deflected = typeof hanaBattle3DService.checkAndDeflectBombAt === 'function'
      ? hanaBattle3DService.checkAndDeflectBombAt(bombX, bombY)
      : false;

    if (deflected) {
      if (typeof Sound?.tap === 'function') Sound.tap();
      if (typeof Sound?.sparkle === 'function') Sound.sparkle();
      showComicHit('DEFLECTED! 🛡️✨');
      if (isDeflectFlurryActive) {
        triggerDeflectSuccess();
      } else {
        currentCombo += 2;
      }
    }

    // 2. Run a circular scrub sweep targeting active Sweet-Tooth sprites (or center)
    if (typeof hanaBattle3DService.registerCircularScrubSweep === 'function') {
      const sprites = Array.isArray(hanaBattle3DService.sweetToothSprites)
        ? hanaBattle3DService.sweetToothSprites
        : [];
      if (sprites.length > 0) {
        spritesSpawnedCount = Math.max(spritesSpawnedCount, sprites.length);
      }
      const targetSprite = sprites[0] || null;
      const sweepX = typeof targetSprite?.x === 'number' ? targetSprite.x : canvasW * 0.5;
      const sweepY = typeof targetSprite?.y === 'number' ? targetSprite.y : canvasH * 0.5;
      const cleared = hanaBattle3DService.registerCircularScrubSweep(sweepX, sweepY, 120);
      if (Array.isArray(cleared) && cleared.length > 0 && (hanaBattle3DService.sweetToothSprites || []).length === 0) {
        spritesClearedNoDamage = true;
      }
    }

    // 3. Register manual scrub progress
    lastPointerScrubAt = Date.now();
    const activeQuad = getDentalQuadrant(secondsRemaining, totalDuration);
    const manualSnap = brushVisionTracker.recordManualInput(activeQuad.id, lastPointerScrubAt);
    handleScrubHit(activeQuad, 'manual', manualSnap);
    return true;
  };

  if (canvas) {
    applyCanvasAccessibility(canvas, {
      label: 'Toothbrush battle arena. Press Space or Enter to deflect falling sugar attacks and sweep Sweet-Tooth sprites.'
    });

    battleCanvasKeydownCleanup = bindCanvasKeydown(
      canvas,
      (e) => {
        if (!isBattleRunning || isBattlePaused || battlePhase !== 'brush') return;
        const key = e.key;
        const code = e.code;
        if (key === ' ' || code === 'Space' || key === 'Enter' || code === 'Enter') {
          if (e.preventDefault) e.preventDefault();
          performAccessibleDeflectAndSweep();
        }
      },
      { target: canvas }
    );

    canvas.addEventListener('pointerdown', (e) => {
      if (isBattleRunning && !isBattlePaused && battlePhase === 'brush') {
        isPointerScrubbing = true;
        pointerDragMoveCount = 0;
        lastPointerScrubAt = Date.now();
        const rect = canvas.getBoundingClientRect();
        const scaleX = canvas.width / (rect.width || 1);
        const scaleY = canvas.height / (rect.height || 1);
        const tapX = e.clientX ? (e.clientX - rect.left) * scaleX : (canvas.width * 0.5);
        const tapY = e.clientY ? (e.clientY - rect.top) * scaleY : (canvas.height * 0.5);

        // Check if user tapped on or near any falling sugar attack with generous 55px hitbox
        const deflected = hanaBattle3DService.checkAndDeflectBombAt ? hanaBattle3DService.checkAndDeflectBombAt(tapX, tapY) : false;
        if (deflected) {
          if (typeof Sound?.tap === 'function') Sound.tap();
          if (typeof Sound?.sparkle === 'function') Sound.sparkle();
          showComicHit('TAPPED & DEFLECTED! 🛡️✨');

          if (isDeflectFlurryActive) {
            triggerDeflectSuccess();
          } else {
            currentCombo += 2;
            const activeQuad = getDentalQuadrant(secondsRemaining, totalDuration);
            const manualSnap = brushVisionTracker.recordManualInput(activeQuad.id, Date.now());
            handleScrubHit(activeQuad, 'manual', manualSnap);
          }
          return;
        }

        const activeQuad = getDentalQuadrant(secondsRemaining, totalDuration);
        const manualSnap = brushVisionTracker.recordManualInput(activeQuad.id, Date.now());
        handleScrubHit(activeQuad, 'manual', manualSnap);
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!isPointerScrubbing || !isBattleRunning || isBattlePaused || battlePhase !== 'brush') return;
      pointerDragMoveCount++;
      if (pointerDragMoveCount >= 2 && typeof hanaBattle3DService.registerCircularScrubSweep === 'function') {
        const rect = canvas.getBoundingClientRect();
        const scaleX = (hanaBattle3DService.width || canvas.width || 600) / (rect.width || 600);
        const scaleY = (hanaBattle3DService.height || canvas.height || 420) / (rect.height || 420);
        const cx = typeof e.clientX === 'number' ? (e.clientX - (rect.left || 0)) * scaleX : 300;
        const cy = typeof e.clientY === 'number' ? (e.clientY - (rect.top || 0)) * scaleY : 260;
        const beforeSprites = (hanaBattle3DService.sweetToothSprites || []).length;
        if (beforeSprites > 0) {
          spritesSpawnedCount = Math.max(spritesSpawnedCount, beforeSprites);
        }
        const cleared = hanaBattle3DService.registerCircularScrubSweep(cx, cy, 85);
        if (Array.isArray(cleared) && cleared.length > 0 && (hanaBattle3DService.sweetToothSprites || []).length === 0) {
          spritesClearedNoDamage = true;
        }
        // F5. Sticky Residue applies on contact with any sprite/trail the
        // circular sweep didn't just clear.
        if (beforeSprites > 0 && typeof hanaBattle3DService.applyStickyResidueContactAt === 'function') {
          const contacted = hanaBattle3DService.applyStickyResidueContactAt(cx, cy);
          if (contacted) {
            spritesClearedNoDamage = false;
          }
        }
      }
      const stickyNow = hanaBattle3DService.stickyResidueState || hanaBattle3DService.stickyResidue;
      const scrubThrottleMs = stickyNow?.active
        ? 65 + Math.round(55 * Math.min(1.5, stickyNow.intensity || 1))
        : 65;
      const now = Date.now();
      if (now - lastPointerScrubAt < scrubThrottleMs) return;
      lastPointerScrubAt = now;
      const activeQuad = getDentalQuadrant(secondsRemaining, totalDuration);
      const manualSnap = brushVisionTracker.recordManualInput(activeQuad.id, now);
      handleScrubHit(activeQuad, 'manual', manualSnap);
    });

    const stopPointerScrub = () => {
      isPointerScrubbing = false;
      pointerDragMoveCount = 0;
    };
    canvas.addEventListener('pointerup', stopPointerScrub);
    canvas.addEventListener('pointercancel', stopPointerScrub);
    canvas.addEventListener('pointerleave', stopPointerScrub);

    const currentBoss = getBattleBoss(selectedBossId);
    const activeCombatWeapon = getActiveCombatWeapon();
    const latestColState = store.getBossColosseumState ? store.getBossColosseumState() : colState;
    hanaBattle3DService.init(canvas, {
      bossData: {
        ...currentBoss,
        maxHp: latestColState.maxHp || currentBoss.maxHp || 100,
        currentHp: latestColState.currentHp !== undefined ? latestColState.currentHp : (currentBoss.maxHp || 100)
      },
      hazard: currentSugarHazard,
      splineUrl: currentBoss.splineUrl || null,
      combatWeapon: activeCombatWeapon,
      hasLaserEquipped: checkLaserToothbrushEquipped(),
      videoElement: document.getElementById('ar-camera-feed'),
      preserveBattleState: Boolean(isBattleRunning || latestColState.isVictoryModalOpen || latestColState.isDefeatModalOpen),
      isVictory: Boolean(latestColState.isVictoryModalOpen || latestColState.hasAwardedVictory),
      quadrantCleanliness: quadrantCleanliness
    });
  }

  // 5b. Vision / Non-Camera Fallback Mode Toggle & Supernova / Fallback Scrub Buttons
  const fallbackToggleBtn = document.getElementById('vision-fallback-toggle-btn');
  if (fallbackToggleBtn) {
    fallbackToggleBtn.addEventListener('click', async () => {
      Sound.tap();
      const wantsEnableCamera = sensorMode !== 'initializing' && (!isCameraActive || isFallbackManualOverride);
      if (wantsEnableCamera) {
        if (sensorErrorState?.kind === 'denied') {
          isSensorRecoveryOpen = true;
          updateSensorRecoveryPanel();
        }
        isFallbackManualOverride = false;
        sensorMode = 'initializing';
        updateVisionHudState();
        await initSensors();
      } else {
        isFallbackManualOverride = true;
        isSensorRecoveryOpen = false;
        stopSensors();
        activateFallbackMode('Hero Shield Mode');
      }
      updateVisionHudState();
    });
  }

  const novaBlastBtn = document.getElementById('supernova-blast-btn');
  if (novaBlastBtn) {
    novaBlastBtn.addEventListener('click', () => {
      triggerSupernovaBlast();
    });
  }

  const mintyShieldBtn = document.getElementById('minty-shield-btn');
  if (mintyShieldBtn) {
    mintyShieldBtn.addEventListener('click', () => {
      activateMintyShield('button');
    });
  }

  const fallbackScrubBtn = document.getElementById('fallback-scrub-btn');
  if (fallbackScrubBtn) {
    fallbackScrubBtn.addEventListener('click', () => {
      if (!isBattleRunning || isBattlePaused || battlePhase !== 'brush') return;
      lastPointerScrubAt = Date.now();
      const activeQuad = getDentalQuadrant(secondsRemaining, totalDuration);
      const manualSnap = brushVisionTracker.recordManualInput(activeQuad.id, lastPointerScrubAt);
      handleScrubHit(activeQuad, 'manual', manualSnap);
    });
  }

  const deflectSweepBtn = document.getElementById('battle-deflect-sweep-btn');
  if (deflectSweepBtn) {
    deflectSweepBtn.addEventListener('click', () => {
      performAccessibleDeflectAndSweep();
    });
  }

  // 6. Floss Phase: Done Flossing Early Advance
  const doneFlossBtn = document.getElementById('battle-done-floss-btn');
  if (doneFlossBtn) {
    doneFlossBtn.addEventListener('click', () => {
      advanceToBrushPhase();
    });
  }

  // 7. Victory & Defeat Modal Actions, Safe Image Fallbacks & Mouthwash Acknowledgment
  const attachAvatarFallbackOnError = (imgId, defaultAvatar) => {
    if (typeof document === 'undefined') return;
    const img = document.getElementById(imgId);
    if (!img) return;
    const handleError = () => {
      img.removeEventListener('error', handleError);
      const parent = img.parentElement;
      if (!parent) return;
      const fallbackSpan = document.createElement('span');
      fallbackSpan.className = 'text-5xl';
      fallbackSpan.textContent = img.dataset?.fallbackAvatar || img.getAttribute('data-fallback-avatar') || defaultAvatar;
      if (typeof parent.replaceChild === 'function') {
        parent.replaceChild(fallbackSpan, img);
      } else {
        parent.textContent = '';
        parent.appendChild(fallbackSpan);
      }
    };
    if (img.complete && img.naturalWidth === 0) {
      handleError();
      return;
    }
    img.addEventListener('error', handleError, { once: true });
  };
  attachAvatarFallbackOnError('victory-cleansed-boss-img', '✨');
  attachAvatarFallbackOnError('defeat-boss-img', '🍬');

  const mouthwashAckBtn = document.getElementById('mouthwash-modal-ack-btn');
  if (mouthwashAckBtn) {
    mouthwashAckBtn.addEventListener('click', () => {
      const hero = store.getSelectedHero ? store.getSelectedHero() : store.getState().selectedHero;
      const kidId = hero?.id || (store.getSelectedKidId ? store.getSelectedKidId() : store.getState().selectedKidId);
      if (mouthwashAckBtn.dataset.acknowledged === 'true') return;
      if (kidId && (!store.hasAcknowledgedHygieneReminderToday || !store.hasAcknowledgedHygieneReminderToday(kidId, 'mouthwash'))) {
        mouthwashAckBtn.dataset.acknowledged = 'true';
        mouthwashAckBtn.disabled = true;
        mouthwashAckBtn.className = 'mt-1 px-4 py-1.5 rounded-xl bg-emerald-600 text-white cursor-default font-headline font-black text-xs transition-all flex items-center gap-1';
        mouthwashAckBtn.innerHTML = `${renderIcon('check_circle', { className: 'text-sm' })} Rinsed ✓`;
        if (typeof Sound?.fanfare === 'function') Sound.fanfare();
        store.acknowledgeHygieneReminder(kidId, 'mouthwash');
      }
    });
  }

  // Victory coin counter: animate +0 -> +coins once per modal opening (guarded
  // by a key so a re-render while the modal stays open doesn't replay it),
  // paired with a second bigger confetti burst for the reward reveal itself.
  const coinCounterEl = document.getElementById('victory-coin-counter');
  if (coinCounterEl) {
    const targetCoins = parseInt(coinCounterEl.dataset.targetCoins, 10) || 0;
    // The modal DOM is rebuilt on every store render, so a guard on the node
    // itself resets each time. Key the one-shot count-up + confetti on the
    // victory reward object instead (one per won battle).
    const rewardKey = colState.victoryReward || null;
    if (rewardKey && animatedVictoryRewardKey === rewardKey) {
      coinCounterEl.textContent = `+${targetCoins}`;
    } else if (coinCounterEl.dataset.animated !== 'true') {
      coinCounterEl.dataset.animated = 'true';
      animatedVictoryRewardKey = rewardKey;
      const durationMs = 900;
      const startedAt = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      const tick = () => {
        const el = document.getElementById('victory-coin-counter');
        if (!el) return;
        const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
        const progress = Math.min(1, elapsed / durationMs);
        const eased = 1 - Math.pow(1 - progress, 3);
        el.textContent = `+${Math.round(targetCoins * eased)}`;
        if (progress < 1) {
          requestAnimationFrame(tick);
        } else {
          el.textContent = `+${targetCoins}`;
        }
      };
      requestAnimationFrame(tick);
      safeConfetti({ particleCount: 60, spread: 70, startVelocity: 38, origin: { y: 0.45 }, colors: ['#fbbf24', '#34d399', '#38bdf8', '#ffffff'] });
      store.celebrate?.('trophy');
      store.notifyParents?.('boss_defeated', {
        kidName: store.getSelectedHero?.()?.name || store.state?.selectedHero?.name || '',
        title: colState.victoryReward?.bossName || ''
      });
    }
  }

  const bindVictoryExitButton = (buttonId, targetView) => {
    const btn = document.getElementById(buttonId);
    if (!btn) return;
    btn.addEventListener('click', () => {
      if (btn.dataset.submitting === 'true') return;
      btn.dataset.submitting = 'true';
      Sound.tap();
      if (mouthwashReminderTimeout) {
        clearTimeout(mouthwashReminderTimeout);
        mouthwashReminderTimeout = null;
      }
      isBattleRunning = false;
      battlePhase = 'brush';
      hasExplicitBossSelection = false;
      if (store.state) store.state.hasExplicitBossSelection = false;
      sessionRotatedBossId = null;
      hanaBattle3DService.destroy();

      // NOTE: completing the battle (coins/XP/sparks auto-awarded, the
      // toothbrush_adventure_battle habit marked done, and the parent-
      // configured points submitted for approval) already happened the
      // instant the timer hit zero, in concludeVictory() -> store.
      // completeToothbrushBattle() (guarded by col.hasAwardedVictory so it
      // can never double-fire). This button only needs to close the modal
      // and navigate -- it used to also re-run all of that reward logic
      // inline, which silently double-credited coins and submitted a second,
      // duplicate pending-approval entry to the Parent Portal every time a
      // kid clicked it.
      store.closeColosseumVictoryModal(true);
      store.navigate(targetView);
    });
  };

  bindVictoryExitButton('colosseum-visit-hq-btn', 'hero_hq');
  bindVictoryExitButton('colosseum-return-bedtime-btn', 'bedtime_story');
  bindVictoryExitButton('colosseum-return-map-btn', 'quest_map');

  registerModalDismissHandler('battle-preflight', () => {
    if (!isAwaitingPreflight) return false;
    const quitBtn = document.getElementById('battle-quit-btn');
    if (quitBtn) {
      quitBtn.click();
      return true;
    }
    isAwaitingPreflight = false;
    updateBattlePreflightOverlay();
    return true;
  });

  registerModalDismissHandler('colosseum-victory', () => {
    const col = store.getBossColosseumState ? store.getBossColosseumState() : null;
    if (!col?.isVictoryModalOpen) return false;
    const visitHqBtn = document.getElementById('colosseum-visit-hq-btn');
    if (visitHqBtn) {
      visitHqBtn.click();
      return true;
    }
    store.closeColosseumVictoryModal(false);
    return true;
  });

  registerModalDismissHandler('colosseum-defeat', () => {
    const col = store.getBossColosseumState ? store.getBossColosseumState() : null;
    if (!col?.isDefeatModalOpen) return false;
    const defeatReturnBtnEl = document.getElementById('colosseum-defeat-return-btn');
    if (defeatReturnBtnEl) {
      defeatReturnBtnEl.click();
      return true;
    }
    store.closeColosseumDefeatModal(false);
    return true;
  });

  const playAgainBtn = document.getElementById('colosseum-play-again-btn');
  if (playAgainBtn) {
    playAgainBtn.addEventListener('click', () => {
      if (playAgainBtn.dataset.submitting === 'true') return;
      playAgainBtn.dataset.submitting = 'true';
      Sound.tap();
      if (mouthwashReminderTimeout) {
        clearTimeout(mouthwashReminderTimeout);
        mouthwashReminderTimeout = null;
      }
      isBattleRunning = false;
      battlePhase = 'brush';
      hanaBattle3DService.destroy();
      const col = store.getBossColosseumState ? store.getBossColosseumState() : null;
      if (col) {
        col.hasAwardedVictory = false;
        col.victoryReward = null;
      }
      // Draw a fresh boss for the replay instead of refighting the one just
      // beaten -- sessionRotatedBossId otherwise stays set from the battle
      // that just ended, so startBattle()'s own "if (!sessionRotatedBossId)"
      // guard would silently reuse it. Leave an explicitly chosen boss
      // (Quest Map / waypoint) alone; only the casual rotation resets.
      // NOTE: this must run BEFORE closing the modal: closing it calls
      // notify(), which re-renders synchronously and lets
      // attachBattleListeners() auto-start the next battle right away.
      if (!hasExplicitBossSelection && !(store.state && store.state.hasExplicitBossSelection)) {
        sessionRotatedBossId = null;
      }
      if (store.state?.rewardModal) {
        store.closeColosseumVictoryModal(true);
        store.closeReward();
      } else {
        store.closeColosseumVictoryModal(false);
      }
      scheduleLaunchAfterModalClose();
    });
  }

  const defeatReturnBtn = document.getElementById('colosseum-defeat-return-btn');
  if (defeatReturnBtn) {
    defeatReturnBtn.addEventListener('click', () => {
      if (defeatReturnBtn.dataset.submitting === 'true') return;
      defeatReturnBtn.dataset.submitting = 'true';
      Sound.tap();
      if (mouthwashReminderTimeout) {
        clearTimeout(mouthwashReminderTimeout);
        mouthwashReminderTimeout = null;
      }
      hanaBattle3DService.destroy();
      // This is the real "give up" decision quitBattle() deferred -- clear
      // the waypoint breadcrumb now that there's no retry coming.
      if (store.state) store.state.activeWaypointChoreKey = null;
      pendingRetryExplicitBossId = null;
      store.closeColosseumDefeatModal(true);
      const { targetView } = resolveBattleReturnContext();
      store.navigate(targetView);
    });
  }

  const defeatRetryBtn = document.getElementById('colosseum-defeat-retry-btn');
  if (defeatRetryBtn) {
    defeatRetryBtn.addEventListener('click', () => {
      if (defeatRetryBtn.dataset.submitting === 'true') return;
      defeatRetryBtn.dataset.submitting = 'true';
      Sound.tap();
      if (mouthwashReminderTimeout) {
        clearTimeout(mouthwashReminderTimeout);
        mouthwashReminderTimeout = null;
      }
      isBattleRunning = false;
      battlePhase = 'brush';
      hanaBattle3DService.destroy();
      const col = store.getBossColosseumState ? store.getBossColosseumState() : null;
      if (col) {
        col.hasAwardedVictory = false;
      }
      // An explicit/waypoint battle retries the SAME boss; a casual battle
      // draws a fresh boss instead of refighting the one that just won.
      // Must run before closing the modal (its notify() auto-starts the
      // battle synchronously).
      if (pendingRetryExplicitBossId) {
        selectedBossId = pendingRetryExplicitBossId;
        hasExplicitBossSelection = true;
        if (store.state) {
          store.state.selectedBossId = pendingRetryExplicitBossId;
          store.state.hasExplicitBossSelection = true;
        }
        pendingRetryExplicitBossId = null;
      } else if (!hasExplicitBossSelection && !(store.state && store.state.hasExplicitBossSelection)) {
        sessionRotatedBossId = null;
      }
      store.closeColosseumDefeatModal(false);
      scheduleLaunchAfterModalClose();
    });
  }

  // 7. Live Rex Battle Voice Commands
  if (typeof window !== 'undefined') {
    if (window._rexBattleFoamHandler) {
      window.removeEventListener('rex-battle-foam', window._rexBattleFoamHandler);
    }
    if (window._rexBattleShieldHandler) {
      window.removeEventListener('rex-battle-shield', window._rexBattleShieldHandler);
    }

    window._rexBattleFoamHandler = () => {
      if (isBattleRunning && !isBattlePaused && battlePhase === 'brush') {
        const activeQuad = getDentalQuadrant(secondsRemaining, totalDuration);
        handleScrubHit(activeQuad, 'voice');
        showComicHit('DINO FOAM CANNON! 🫧🦖');
        if (typeof hanaBattle3DService.triggerLaserBurst === 'function') {
          hanaBattle3DService.triggerLaserBurst();
        }
      }
    };

    window._rexBattleShieldHandler = () => {
      if (isBattleRunning && !isBattlePaused && battlePhase === 'brush') {
        if (mintyShieldCharge >= 40 || mintyShieldActive) {
          activateMintyShield('voice');
        } else if (isDeflectFlurryActive) {
          triggerDeflectSuccess();
        } else {
          showComicHit('HERO BUBBLE SHIELD! 🛡️✨');
          hanaBattle3DService.onDeflectRicochet();
          store.triggerColosseumDeflect(true);
          sync3DServiceFromStore(null);
        }
      }
    };

    window.addEventListener('rex-battle-foam', window._rexBattleFoamHandler);
    window.addEventListener('rex-battle-shield', window._rexBattleShieldHandler);
  }
}

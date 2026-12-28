/**
 * Bedtime AI Storybook Adventure Service
 * Little Hero Adventures - Dynamic Conversational Bedtime Story Engine
 * 
 * Powered by Gemini API (Firebase AI Logic) + Gemini Companion TTS / Web Speech.
 * Enforces strict zero pink/purple Explorer Palette, 4-chapter narrative arc (~4-5 mins),
 * parent prompt customizer, anti-repetition guarantee, and non-blocking bedtime rewards.
 */

import { store, findKidAvatarByUrl } from '../state/store.js';
import { firebaseAI } from './firebaseAILogicService.js';
import { getMemberAuthHeaders } from './memberAuthClient.js';
import { stopCompanionAudio } from './voiceService.js';
import { speakStoryChapter, stopStoryAudio, prepareStoryAudio } from './storyAudioService.js';
import { Sound } from '../audio/sfx.js';
import {
  BEDTIME_MORALS,
  CONSTELLATION_STICKERS,
  getBedtimeRealm,
  generateFallbackSvg
} from '../data/bedtimeUiCatalog.js';
import { resolvePet } from '../state/customPets.js';
import { bedtimeIllustrationService, randomPictureSeed } from './bedtimeIllustrationService.js';
import { sanitizeWish, cleanField } from '../../shared/storyEngine/safety.js';
import {
  petSpeciesFromName,
  buildRequest,
  buildProceduralOptions,
  offlineChapter,
  generateBedtimeChapter
} from '../../shared/storyEngine/engine.js';
import { makeFirebaseGenerate } from './firebaseEngineAdapter.js';
import { memoryForRequest } from '../../shared/storyEngine/memory.js';
import { lookForAvatarId } from '../../shared/storyEngine/avatarLook.js';
import { reportError, ignoreExpectedError } from './telemetryService.js';
import { sheetLook, sheetPromptFields, getCharacterReference, waitForCharacterSheet } from './characterSheetService.js';
import { scenePromptFromPlan } from '../../shared/storyEngine/scenes.js';
import { getServerApiBase, tracedFetch } from './serverApi.js';
import { getDailyStoryHighlights } from './journeyCoordinator.js';
import { domainSyncService } from './domainSyncService.js';
import { resolveHeroPersonalization } from '../../shared/heroPersonalization.js';
import { createAdjustableTimer, resolveTimerDurationMs } from '../utils/adjustableTimer.js';

let proceduralFallbackModule = null;
let proceduralFallbackPromise = null;

/**
 * Lazily loads offline procedural story generators and prose banks on demand so
 * normal online bedtime sessions never download the fallback chunk.
 */
async function loadProceduralFallback() {
  if (proceduralFallbackModule) return proceduralFallbackModule;
  if (!proceduralFallbackPromise) {
    proceduralFallbackPromise = import('../../shared/storyEngine/bedtimeProceduralFallback.js')
      .then((mod) => {
        proceduralFallbackModule = mod;
        return mod;
      })
      .catch((err) => {
        proceduralFallbackPromise = null;
        throw err;
      });
  }
  return proceduralFallbackPromise;
}

/**
 * Synchronous fallback accessor for Node unit tests calling createOfflineAct directly.
 * Dead-code eliminated in Vite browser builds because import.meta.env is statically defined.
 */
function getSyncProceduralFallback() {
  if (proceduralFallbackModule) return proceduralFallbackModule;
  if (typeof import.meta.env !== 'undefined') return null;
  if (!globalThis.process?.versions?.node) return null;
  if (typeof import.meta?.url !== 'string' || !import.meta.url.startsWith('file:')) return null;
  try {
    const modBuiltin = globalThis.process.getBuiltinModule?.('module');
    if (!modBuiltin?.createRequire) return null;
    const req = modBuiltin.createRequire(import.meta.url);
    const loaded = req('../../shared/storyEngine/bedtimeProceduralFallback.js');
    if (loaded) {
      proceduralFallbackModule = loaded;
      return loaded;
    }
  } catch (err) {
    ignoreExpectedError('Node createRequire unavailable for procedural bedtime fallback', err);
  }
  return null;
}

/**
 * Resolves which pet's voice should narrate bedtime stories: a parent-chosen
 * override (store.getBedtimeNarratorPetId(), set from the
 * Parent Portal settings tab) takes precedence over whichever pet the child
 * currently has active, so a parent can pick a calmer/different narrator
 * voice without changing the child's active companion.
 */
export function resolveBedtimeNarratorPetId(fallbackPetId, heroId = null) {
  try {
    const override = store.getBedtimeNarratorPetId
      ? store.getBedtimeNarratorPetId(heroId)
      : store.getBedtimeSanctuaryState?.(heroId)?.bedtimeVoicePetId;
    if (override) return override;
  } catch (err) { ignoreExpectedError('narrator override not set up yet; use the default narrator', err); }
  return fallbackPetId || 'luna';
}

function localDayKey(when = Date.now()) {
  if (typeof store.householdDayKey === 'function') {
    return store.householdDayKey(when);
  }
  if (when === undefined || when === null || when === '') return '';
  const d = when instanceof Date ? when : new Date(when);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA').format(d);
}

function formatExpeditionChipLabel(entry) {
  if (!entry || typeof entry !== 'object') return '';
  const rawPet = String(entry.petName || '').trim();
  const shortPet = rawPet ? rawPet.split(/\s+the\s+/i)[0].trim() : '';
  const biome = String(entry.biomeName || entry.postcard?.title || '').trim();
  if (!biome) return '';
  const suffix = /expedition$/i.test(biome) ? '' : ' Expedition';
  return shortPet ? `${shortPet}'s ${biome}${suffix}` : `${biome}${suffix}`;
}

/**
 * Builds a comprehensive real-time child story context snapshot.
 * Integrates child profile, local-day habits/tasks and pet expeditions completed today,
 * active pet companion from PETS_DATABASE, equipped hero gear, and anti-repetition constraints.
 */
export function buildChildStoryContext(heroId = null, options = {}) {
  const state = store.getState ? store.getState() : (store.state || {});
  const heroes = state.heroes || [];
  const selectedHero = state.selectedHero || heroes[0] || { id: 'hero_1', name: 'Little Hero', level: 1 };
  const effectiveHeroId = heroId || selectedHero.id || 'hero_1';
  const hero = heroes.find(h => h.id === effectiveHeroId) || selectedHero;

  // 1. Child Profile (resolved deterministically via shared personalization resolver)
  const personalization = resolveHeroPersonalization(hero, state.parentSettings);
  const ageTier = personalization.ageBand;
  const level = Number(hero.level) || 1;
  const title = hero.title || (level >= 10 ? 'Grand Master Hero' : level >= 5 ? 'Brave Starlight Guardian' : 'Little Explorer');
  const streak = Number(hero.streak) || 1;

  // 2. Daytime Accomplishments (Today's completed chores, AI Spark Quests, map stops & pet expeditions using household local day)
  const nowVal = options.now ?? Date.now();
  const todayStr = localDayKey(nowVal);
  const todayStatus = typeof store.getTodayTaskStatusSnapshot === 'function'
    ? store.getTodayTaskStatusSnapshot(effectiveHeroId, nowVal)
    : null;
  const validLogsToday = todayStatus
    ? todayStatus.getCompletionsToday()
    : (state.taskCompletionLogs || []).filter(log =>
        (!effectiveHeroId || log.heroId === effectiveHeroId) &&
        localDayKey(log.completedAt || log.timestamp) === todayStr &&
        log.status !== 'rejected'
      );
  const choreLogsToday = validLogsToday.filter(log =>
    log.category !== 'companion_exploration' && !String(log.taskId || '').startsWith('expedition_')
  );
  const journeyHighlights = getDailyStoryHighlights(store, effectiveHeroId, todayStr, todayStatus);
  const logTitles = choreLogsToday.map(l => l.taskTitle || l.taskId).filter(Boolean);
  const taskTitles = Array.from(new Set([
    ...logTitles,
    ...journeyHighlights.aiSparkQuests,
    ...journeyHighlights.learningActivities
  ])).filter(Boolean).slice(0, 4);

  const isTargetActiveHero = !effectiveHeroId || effectiveHeroId === selectedHero?.id;
  const heroExpeditionSource = Array.isArray(hero?.expeditionHistory) && hero.expeditionHistory.length > 0
    ? hero.expeditionHistory
    : (isTargetActiveHero ? (state.expeditionHistory || []) : (hero?.expeditionHistory || []));
  const expeditionsToday = heroExpeditionSource.filter(entry =>
    entry &&
    (!entry.heroId || entry.heroId === effectiveHeroId) &&
    localDayKey(entry.claimedAt || entry.endTime || entry.startTime) === todayStr
  );
  const expeditions = Array.from(new Set(expeditionsToday.map(formatExpeditionChipLabel))).filter(Boolean).slice(0, 4);

  const summaryItems = [...taskTitles, ...expeditions];
  const summarySentence = summaryItems.length > 0 ? summaryItems.join(', ') : '';
  const celebrationHook = summarySentence
    ? `Today in daytime adventures, ${hero.name || 'our little hero'} heroically ${summarySentence}.`
    : '';

  // 3. Active Companion Pet (unified pet catalog: Parent Studio pets + built-in catalog)
  const petId = String(hero.activePetId || '1');
  const petList = typeof store.getAllPets === 'function' ? store.getAllPets() : (state.pets || state.customPets);
  const petData = resolvePet(petList, petId);

  // 4. Equipped Hero Gear & Story Choices
  const resolveHeroWeapon = () => {
    if (hero?.equippedWeapon) {
      const fromCatalog = (state.digitalGear || []).find(g => g.id === hero.equippedWeapon)
        || (state.parentCustomWeapons || []).find(g => g.id === hero.equippedWeapon);
      if (fromCatalog) return fromCatalog;
    }
    if (typeof store.getEquippedHeroWeapon === 'function' && (!hero?.id || hero.id === state.selectedHero?.id)) {
      const active = store.getEquippedHeroWeapon(true);
      if (active) return active;
    }
    return {
      id: hero?.equippedWeapon || 'laser_toothbrush',
      title: 'Laser Toothbrush Saber',
      description: 'A glowing photon saber that brushes away nighttime shadows',
      icon: 'cleaning_services'
    };
  };
  const equippedWeapon = resolveHeroWeapon();

  const realm = getBedtimeRealm(options.realmId || 'space');
  const moral = BEDTIME_MORALS.find(m => m.id === options.moralId) || BEDTIME_MORALS[0];

  // 5. Anti-Repetition Constraints & Seed Rotation
  const bedtimeHistory = Array.isArray(hero.bedtimeHistory) ? hero.bedtimeHistory : [];
  const recentTitles = bedtimeHistory.map(h => h.title).filter(Boolean).slice(0, 25);
  const recentArchetypes = bedtimeHistory.map(h => h.archetypeId).filter(Boolean).slice(0, 25);
  const forbiddenKeywords = ['darkness', 'spooky', 'monster', 'nightmare'];
  const deterministicSeed = Date.now() + Math.floor(Math.random() * 1000);

  return {
    child: {
      heroId: effectiveHeroId,
      name: hero.name || 'Little Hero',
      ageTier,
      readingLevel: personalization.readingLevel,
      interests: personalization.interests,
      focusHabits: personalization.focusHabits,
      level,
      title,
      streak
    },
    daytimeAccomplishments: {
      localDayKey: todayStr,
      taskIds: choreLogsToday.map(l => l.taskId).filter(Boolean),
      taskTitles,
      aiSparkQuests: journeyHighlights.aiSparkQuests,
      completedMapStops: journeyHighlights.completedMapStops,
      expeditions,
      summarySentence,
      celebrationHook
    },
    activePet: {
      id: petData.id,
      key: petData.key,
      name: petData.name,
      shortName: petData.shortName || petData.name,
      title: petData.title || 'Loyal Companion',
      element: petData.element || 'Starlight',
      archetype: petData.archetype || 'dino',
      backstory: petData.backstory || '',
      emoji: petData.emoji || '🦖',
      actionVerb: petData.workoutInstructions || 'trots cheerfully beside you'
    },
    gearAndChoices: {
      equippedWeapon,
      realm: {
        id: realm.id,
        name: realm.name,
        biome: realm.subBiomes[0],
        accentColor: realm.accentColor
      },
      moral: {
        id: moral.id,
        name: moral.name,
        guidance: moral.moralGuidance,
        petAction: moral.petAction,
        slumberResolution: moral.slumberResolution
      },
      magicItem: options.magicItem || 'Starlight Lantern',
      gentleObstacle: options.gentleObstacle || 'Sleepy Bridge Troll',
      parentWish: options.customWish || ''
    },
    antiRepetition: {
      recentTitles,
      recentArchetypes,
      forbiddenKeywords,
      deterministicSeed
    }
  };
}

/**
 * Builds up to 4 selectable Adventure Sparks chips for the Bedtime Sanctuary customizer
 * from the child's local-day chores, pet expeditions, and equipped hero gear.
 */
export function buildTodayAdventureChips(heroId = null, options = {}) {
  const context = buildChildStoryContext(heroId, options);
  const slugify = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 36);
  const chores = (context.daytimeAccomplishments?.taskTitles || []).map(title => ({
    id: `chore:${slugify(title)}`,
    kind: 'chore',
    label: title,
    value: title,
    variant: 'cyan'
  }));
  const expeditions = (context.daytimeAccomplishments?.expeditions || []).map(label => ({
    id: `expedition:${slugify(label)}`,
    kind: 'expedition',
    label,
    value: label,
    variant: 'cyan'
  }));
  const gearTitle = context.gearAndChoices?.equippedWeapon?.title || context.gearAndChoices?.equippedWeapon?.name || '';
  const gearChip = gearTitle
    ? {
        id: `gear:${slugify(context.gearAndChoices?.equippedWeapon?.id || gearTitle)}`,
        kind: 'gear',
        label: gearTitle,
        value: gearTitle,
        variant: 'amber'
      }
    : null;

  const chips = [];
  if (chores[0]) chips.push(chores[0]);
  if (expeditions[0]) chips.push(expeditions[0]);
  if (gearChip) chips.push(gearChip);
  const remaining = [...chores.slice(1), ...expeditions.slice(1)];
  for (const item of remaining) {
    if (chips.length >= 4) break;
    chips.push(item);
  }
  return chips.slice(0, 4);
}

// Attach to store so store.buildChildStoryContext and service buildChildStoryContext share one source
store.buildChildStoryContext = function(heroId = null, options = {}) {
  return buildChildStoryContext(heroId, options);
};

class BedtimeStoryService {
  constructor() {
    this.activeSession = null;
    this._sessionEpoch = 0;
    this.recognition = null;
    this.isListening = false;
    this.isGenerating = false;
    this.autoAdvanceTimer = null;
    this.autoAdvanceSecondsRemaining = 3;
    this.autoAdvanceInterval = null;
    this.speechWatchdogTimer = null;
    this.speechCallbacks = {
      onResult: null,
      onError: null,
      onEnd: null
    };

    this.initSpeechRecognition();
  }

  initSpeechRecognition() {
    if (typeof window === 'undefined') return;
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) return;

    try {
      this.recognition = new SpeechRecognition();
      this.recognition.continuous = false;
      this.recognition.interimResults = false;
      this.recognition.lang = 'en-US';

      this.recognition.onstart = () => {
        this.isListening = true;
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('bedtime-story-listening-change', { detail: { isListening: true } }));
        }
      };

      this.recognition.onresult = (event) => {
        const transcript = event.results[0][0].transcript;
        if (this.speechCallbacks.onResult) {
          this.speechCallbacks.onResult(transcript);
        }
      };

      this.recognition.onerror = (event) => {
        console.warn('Bedtime speech recognition error:', event.error);
        if (this.speechCallbacks.onError) {
          this.speechCallbacks.onError(event.error);
        }
      };

      this.recognition.onend = () => {
        this.isListening = false;
        if (this.speechCallbacks.onEnd) {
          this.speechCallbacks.onEnd();
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('bedtime-story-listening-change', { detail: { isListening: false } }));
        }
      };
    } catch (e) {
      console.warn('Speech recognition not available:', e);
    }
  }

  startListening(onResult, onError, onEnd) {
    this.speechCallbacks = { onResult, onError, onEnd };
    if (!this.recognition) {
      if (onError) onError('Speech recognition not supported in this browser');
      return false;
    }
    try {
      stopCompanionAudio();
      stopStoryAudio();
    stopStoryAudio();
      this.cancelAutoAdvance();
      this.recognition.start();
      return true;
    } catch (e) {
      console.warn('Failed to start speech recognition:', e);
      if (onError) onError(e.message);
      return false;
    }
  }

  stopListening() {
    if (this.recognition && this.isListening) {
      try {
        this.recognition.stop();
      } catch (e) { ignoreExpectedError('speech recognition already stopped', e); }
    }
    this.isListening = false;
  }

  _defaultAutoAdvanceSeconds() {
    return (this.activeSession?.realmId === 'pirate_lagoon' && this.activeSession?.moralId === 'calm_feelings') ? 15 : 3;
  }

  _emitAutoAdvanceState(detail) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bedtime-story-autoadvance-tick', { detail }));
    }
  }

  getAutoAdvanceState() {
    if (this.autoAdvanceTimer) {
      return this.autoAdvanceTimer.getState();
    }
    const timerMode = store.getTimerMode?.() || store.getParentSetting?.('timerMode') || 'standard';
    const baseSec = this._defaultAutoAdvanceSeconds();
    const scaledMs = resolveTimerDurationMs(baseSec * 1000, timerMode);
    return {
      active: false,
      paused: false,
      disabled: scaledMs === null,
      timerMode,
      remainingMs: scaledMs === null ? Infinity : scaledMs,
      remainingSeconds: scaledMs === null ? null : Math.ceil(scaledMs / 1000),
      extensionsUsed: 0,
      maxExtensions: 10,
      canExtend: false,
      warned: false
    };
  }

  pauseAutoAdvance() {
    if (!this.autoAdvanceTimer) return null;
    return this.autoAdvanceTimer.pause();
  }

  resumeAutoAdvance() {
    if (!this.autoAdvanceTimer) return null;
    return this.autoAdvanceTimer.resume();
  }

  togglePauseAutoAdvance() {
    if (!this.autoAdvanceTimer) return null;
    return this.autoAdvanceTimer.togglePause();
  }

  extendAutoAdvance(extraSeconds = 30) {
    if (!this.autoAdvanceTimer) return false;
    return this.autoAdvanceTimer.extend(Math.max(1, Number(extraSeconds) || 30) * 1000);
  }

  cancelAutoAdvance() {
    this.narrationGeneration = (this.narrationGeneration || 0) + 1;
    if (this.speechWatchdogTimer) {
      clearTimeout(this.speechWatchdogTimer);
      this.speechWatchdogTimer = null;
    }
    if (this.sceneSwitchTimer) {
      clearTimeout(this.sceneSwitchTimer);
      this.sceneSwitchTimer = null;
    }
    if (this.autoAdvanceTimer) {
      if (typeof this.autoAdvanceTimer.cancel === 'function') {
        this.autoAdvanceTimer.cancel();
      } else {
        clearTimeout(this.autoAdvanceTimer);
      }
      this.autoAdvanceTimer = null;
    }
    if (this.autoAdvanceInterval) {
      if (typeof this.autoAdvanceInterval.cancel === 'function') {
        this.autoAdvanceInterval.cancel();
      } else {
        clearInterval(this.autoAdvanceInterval);
      }
      this.autoAdvanceInterval = null;
    }
    stopCompanionAudio();
    stopStoryAudio();
    Sound.duckLullaby(false);
    const defaultSec = this._defaultAutoAdvanceSeconds();
    const timerMode = store.getTimerMode?.() || store.getParentSetting?.('timerMode') || 'standard';
    const scaledMs = resolveTimerDurationMs(defaultSec * 1000, timerMode);
    const displaySec = scaledMs === null ? null : Math.ceil(scaledMs / 1000);
    this.autoAdvanceSecondsRemaining = displaySec ?? defaultSec;
    this._emitAutoAdvanceState({
      secondsRemaining: displaySec,
      active: false,
      paused: false,
      disabled: scaledMs === null,
      canExtend: false,
      extensionsUsed: 0,
      event: 'cancel'
    });
  }

  startAutoAdvance(onAdvance, seconds) {
    this.cancelAutoAdvance();
    if (!this.activeSession || this.activeSession.completed) return;

    const currentGeneration = this.narrationGeneration;
    const defaultSec = this._defaultAutoAdvanceSeconds();
    const baseSec = typeof seconds === 'number' && seconds > 0 ? seconds : defaultSec;
    const timerMode = store.getTimerMode?.() || store.getParentSetting?.('timerMode') || 'standard';

    if (timerMode === 'off') {
      this.autoAdvanceSecondsRemaining = null;
      this._emitAutoAdvanceState({
        secondsRemaining: null,
        active: false,
        paused: false,
        disabled: true,
        canExtend: false,
        extensionsUsed: 0,
        event: 'disabled'
      });
      return;
    }

    this.autoAdvanceTimer = createAdjustableTimer({
      durationMs: baseSec * 1000,
      timerMode,
      extendMs: 30000,
      maxExtensions: 10,
      warnAtMs: 20000,
      onTick: (remainingSeconds, timerState) => {
        this.autoAdvanceSecondsRemaining = remainingSeconds;
        this._emitAutoAdvanceState({
          secondsRemaining: remainingSeconds,
          active: timerState.active,
          paused: timerState.paused,
          disabled: false,
          canExtend: timerState.canExtend,
          extensionsUsed: timerState.extensionsUsed,
          event: 'tick'
        });
      },
      onWarn: (remainingSeconds, timerState) => {
        this._emitAutoAdvanceState({
          secondsRemaining: remainingSeconds,
          active: timerState.active,
          paused: timerState.paused,
          disabled: false,
          canExtend: timerState.canExtend,
          extensionsUsed: timerState.extensionsUsed,
          event: 'warn'
        });
      },
      onPause: (timerState) => {
        this._emitAutoAdvanceState({
          secondsRemaining: timerState.remainingSeconds,
          active: timerState.active,
          paused: true,
          disabled: false,
          canExtend: timerState.canExtend,
          extensionsUsed: timerState.extensionsUsed,
          event: 'pause'
        });
      },
      onResume: (timerState) => {
        this._emitAutoAdvanceState({
          secondsRemaining: timerState.remainingSeconds,
          active: timerState.active,
          paused: false,
          disabled: false,
          canExtend: timerState.canExtend,
          extensionsUsed: timerState.extensionsUsed,
          event: 'resume'
        });
      },
      onExtend: (timerState) => {
        this.autoAdvanceSecondsRemaining = timerState.remainingSeconds;
        this._emitAutoAdvanceState({
          secondsRemaining: timerState.remainingSeconds,
          active: timerState.active,
          paused: timerState.paused,
          disabled: false,
          canExtend: timerState.canExtend,
          extensionsUsed: timerState.extensionsUsed,
          event: 'extend'
        });
      },
      onExpire: () => {
        if (currentGeneration !== this.narrationGeneration) return;
        this.cancelAutoAdvance();
        if (typeof onAdvance === 'function') {
          onAdvance();
        }
      }
    });

    const initial = this.autoAdvanceTimer.start();
    this.autoAdvanceInterval = this.autoAdvanceTimer;
    this.autoAdvanceSecondsRemaining = initial.remainingSeconds;
  }

  /**
   * Start a brand new 4-chapter (or 3-chapter) Bedtime Story
   */
  async startStory(realmId, moralId = null, customWish = '', narrationMode = 'rex', options = {}) {
    this.cancelAutoAdvance();
    const hero = store.getState().selectedHero;
    const heroId = options.heroId || hero?.id || 'hero_1';

    // Build comprehensive child context with anti-repetition memory & daytime accomplishments
    // The service builder (not store.buildChildStoryContext) carries the anti-repetition memory.
    const avoidTopics = store.getUnifiedBlockedTopics();
    const typedWish = typeof customWish === 'string' ? customWish.trim() : '';
    customWish = sanitizeWish(customWish, { avoidTopics });
    if (typedWish && !customWish) {
      // The wish was filtered (or is against a topic the parent asked to avoid): tell the parent, never keep the text.
      try { store.logStorySafetyEvent({ kind: 'wish-blocked', reason: 'wish-filtered', heroId }); } catch (err) { reportError(err, { service: 'bedtimeStoryService', op: 'logStorySafetyEvent.wishBlocked' }); }
    }
    const selectedFriends = (Array.isArray(options.selectedFriends) ? options.selectedFriends : [])
      .map((item) => {
        if (typeof item === 'string') {
          const name = cleanField(item, 24, { avoidTopics });
          return name ? { name, role: '', trait: '' } : null;
        }
        if (!item || typeof item !== 'object') return null;
        const name = cleanField(item.name, 24, { avoidTopics });
        if (!name) return null;
        return {
          name,
          role: cleanField(item.role, 24, { avoidTopics }),
          trait: cleanField(item.trait, 24, { avoidTopics })
        };
      })
      .filter(Boolean)
      .filter((item, idx, arr) => arr.findIndex(x => x.name.toLowerCase() === item.name.toLowerCase()) === idx)
      .slice(0, 2);

    const rawSequel = options.sequelContext && typeof options.sequelContext === 'object' ? options.sequelContext : null;
    const cleanSequelTitle = rawSequel ? cleanField(rawSequel.title, 80, { avoidTopics }) : '';
    const sequelContext = cleanSequelTitle
      ? {
          storyId: cleanField(rawSequel.storyId, 60),
          title: cleanSequelTitle,
          realmId: cleanField(rawSequel.realmId, 40),
          realmName: cleanField(rawSequel.realmName, 40, { avoidTopics }),
          summary: cleanField(rawSequel.summary, 200, { avoidTopics })
        }
      : null;

    const context = buildChildStoryContext(heroId, { realmId, moralId, customWish, ...options });

    const realm = getBedtimeRealm(realmId);
    const morals = store.getAvailableBedtimeMorals(heroId);
    const moral = BEDTIME_MORALS.find(m => m.id === moralId) || morals[0] || BEDTIME_MORALS[0];

    // Pick a celestial constellation sticker for this story
    const stickerIdx = Math.floor(Math.random() * CONSTELLATION_STICKERS.length);
    const sticker = CONSTELLATION_STICKERS[stickerIdx] || CONSTELLATION_STICKERS[0];

    const selectedDaytimeContext = Array.isArray(options.selectedChips)
      ? {
          chores: options.selectedChips.filter(c => c && c.kind === 'chore').map(c => c.value || c.label).filter(Boolean),
          expeditions: options.selectedChips.filter(c => c && c.kind === 'expedition').map(c => c.value || c.label).filter(Boolean),
          equippedGear: options.selectedChips.find(c => c && c.kind === 'gear')?.value || options.selectedChips.find(c => c && c.kind === 'gear')?.label || ''
        }
      : {
          chores: context.daytimeAccomplishments?.taskTitles || [],
          expeditions: context.daytimeAccomplishments?.expeditions || [],
          equippedGear: context.gearAndChoices?.equippedWeapon?.title || context.gearAndChoices?.equippedWeapon?.name || ''
        };

    const startEpoch = ++this._sessionEpoch;
    this.activeSession = {
      id: `story_${Date.now()}`,
      heroId: context.child.heroId,
      realmId: realm.id,
      realmName: realm.name,
      realmEmoji: realm.emoji,
      moralId: moral.id,
      moralName: moral.name,
      customWish: customWish || '',
      narrationMode: narrationMode || 'rex',
      constellationStickerId: sticker.id,
      constellationStickerName: sticker.name,
      constellationStickerEmoji: sticker.emoji,
      title: `${context.child.name}'s Adventure in ${realm.name}`,
      heroName: context.child.name || 'Little Hero',
      petId: context.activePet.id || '1',
      petKey: context.activePet.key || 'rex',
      petName: context.activePet.name || 'Rex',
      actNumber: 1, // 1 to 4
      acts: [],
      userChoices: [],
      childContext: context,
      selectedDaytimeContext,
      selectedFriends,
      sequelContext,
      sequelOfStoryId: sequelContext?.storyId || null,
      completed: false,
      createdAt: Date.now()
    };

    const session = this.activeSession;
    store.state.activeBedtimeStory = session;

    // Start background bedtime lullaby softly
    store.toggleBedtimeLullaby(true);

    // Build Chapter 1
    const act1 = await this.generateAct(1, null);
    if (this._sessionEpoch !== startEpoch || !this.activeSession || this.activeSession !== session) {
      return null;
    }
    this.activeSession.acts.push(act1);

    // Auto-save active story to history/bookshelf immediately so no story is ever lost
    try {
      store.saveBedtimeStory(this.activeSession, this.activeSession.heroId);
    } catch (err) { reportError(err, { service: 'bedtimeStoryService', op: 'saveBedtimeStory.start' }); }

    const activeHeroId = store.getState().selectedHero?.id;
    if (activeHeroId && this.activeSession.heroId && this.activeSession.heroId !== activeHeroId) {
      return null;
    }

    // Narrate Chapter 1
    this.narrateAct(act1.text, this.activeSession.petId, 1);

    return act1;
  }

  /**
   * Advance story with the child's choice / speech response
   */
  async advanceStory(childInput = '') {
    this.cancelAutoAdvance();
    if (!this.activeSession) return null;

    if (this.isAdvancing) return null;
    this.isAdvancing = true;

    try {
      const currentActNumber = this.activeSession.actNumber;
      const currentAct = this.activeSession.acts[currentActNumber - 1];
      if (currentAct) {
        currentAct.childChoice = childInput;
      }
      if (childInput) {
        this.activeSession.userChoices.push(childInput);
      }

      // 4 chapters total
      if (currentActNumber >= 4 || this.activeSession.completed) {
        this.activeSession.completed = true;
        try {
          store.completeBedtimeStory(this.activeSession);
        } catch (err) {
          console.warn('Bedtime story completion sync error:', err);
        }
        store.notify();
        return this.activeSession.acts[this.activeSession.acts.length - 1];
      }

      const session = this.activeSession;
      const startEpoch = this._sessionEpoch;
      const nextActNumber = currentActNumber + 1;
      session.actNumber = nextActNumber;

      const nextAct = await this.generateAct(nextActNumber, childInput);
      if (this._sessionEpoch !== startEpoch || !this.activeSession || this.activeSession !== session) {
        return null;
      }
      this.activeSession.acts.push(nextAct);

      // Auto-save updated chapter progress to bookshelf
      try {
        store.saveBedtimeStory(this.activeSession, this.activeSession.heroId);
      } catch (err) { reportError(err, { service: 'bedtimeStoryService', op: 'saveBedtimeStory.chapter' }); }

      if (nextActNumber === 4 || nextAct.isSleepingEnd) {
        this.activeSession.completed = true;
        if (nextAct.archetypeId && !this.activeSession.archetypeId) {
          this.activeSession.archetypeId = nextAct.archetypeId;
        }
        // Complete bedtime story quietly per guidelines (attributes bedtimeHistory & rewards via session.heroId)
        try {
          store.completeBedtimeStory(this.activeSession);
        } catch (err) {
          console.warn('Bedtime story completion sync error:', err);
        }
      }

      const activeHeroId = store.getState().selectedHero?.id;
      if (activeHeroId && this.activeSession.heroId && this.activeSession.heroId !== activeHeroId) {
        return null;
      }

      // Reactive UI refresh so Chapter 2/3/4 renders immediately on screen
      store.notify();

      // Narrate act aloud
      const petId = this.activeSession.petId;
      this.narrateAct(nextAct.text, petId, nextActNumber);

      return nextAct;
    } finally {
      this.isAdvancing = false;
    }
  }

  narrateAct(text, petId, chapterNumber = 1, options = {}) {
    const session = this.activeSession;
    const narratorPetId = resolveBedtimeNarratorPetId(petId, session?.heroId);
    if (session?.narrationMode === 'parent') {
      Sound.duckLullaby(false);
      // In Parent Mode, do NOT auto-advance; let the parent manually turn the page
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('bedtime-story-autoadvance-tick', { detail: { secondsRemaining: 0, active: false } }));
        window.dispatchEvent(new CustomEvent('bedtime-story-speech-finished'));
      }
      return;
    }

    this.narrationGeneration = (this.narrationGeneration || 0) + 1;
    const currentGeneration = this.narrationGeneration;

    if (this.speechWatchdogTimer) {
      clearTimeout(this.speechWatchdogTimer);
      this.speechWatchdogTimer = null;
    }

    // Progressive hushed cadence rates:
    // Ch 1: 0.94 -> Ch 2: 0.88 -> Ch 3: 0.82 -> Ch 4: 0.76 (sleepy whisper)
    const rates = [0.94, 0.88, 0.82, 0.76];
    const rate = options.rate || rates[Math.min(chapterNumber - 1, rates.length - 1)];

    // Duck the lullaby synthesizer volume while speaking
    Sound.duckLullaby(true);

    let hasEnded = false;
    const handleSpeechEnded = () => {
      if (hasEnded) return;
      hasEnded = true;
      if (this.speechWatchdogTimer) {
        clearTimeout(this.speechWatchdogTimer);
        this.speechWatchdogTimer = null;
      }
      Sound.duckLullaby(false);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('bedtime-story-speech-finished'));
      }
      if (currentGeneration !== this.narrationGeneration) return;
      if (!this.activeSession || this.activeSession.completed || this.activeSession.actNumber !== chapterNumber) return;
      this.startAutoAdvance(() => this.advanceStory());
    };

    // Dynamic speech watchdog timeout (~150s for 200 words at normal cadence
    // so narration is never cut off prematurely). The later, more slowly
    // paced chapters (rate < 1) take proportionally longer to actually play
    // back, so scale the budget by the same rate used for playback -- a flat
    // word-count budget would otherwise leave progressively less real-world
    // safety margin for chapters 3 and 4, where the audio is deliberately
    // slowed down the most.
    const wordCount = (text || '').trim().split(/\s+/).length;

    const dynamicWatchdogMs = Math.max(90000, Math.ceil((wordCount * 750) / rate));
    this.speechWatchdogTimer = setTimeout(() => {
      console.warn(`Story speech watchdog (${Math.round(dynamicWatchdogMs / 1000)}s) triggered, advancing auto-advance countdown`);
      handleSpeechEnded();
    }, dynamicWatchdogMs);

    // Swap to the chapter's second illustration about halfway through the narration.
    // The audio is one clip with no progress events, so the midpoint is estimated from
    // word count and pace (~0.42s/word on the narrator) plus a little start-up latency.
    if (this.sceneSwitchTimer) clearTimeout(this.sceneSwitchTimer);
    const halfwayMs = Math.round((wordCount * 420) / rate / 2) + 2500;
    this.sceneSwitchTimer = setTimeout(() => {
      this.sceneSwitchTimer = null;
      if (currentGeneration !== this.narrationGeneration) return;
      const act = this.activeSession?.acts?.[chapterNumber - 1];
      if (!act || this.activeSession.actNumber !== chapterNumber) return;
      act.activeScene = 'scene_b';
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('bedtime-story-scene-switch', {
          detail: { sessionId: this.activeSession?.id, actNumber: chapterNumber, scene: 'scene_b' }
        }));
      }
    }, halfwayMs);

    try {
      // Kokoro (read ahead of time on the Pi) when ready, else Piper or the browser voice.
      speakStoryChapter(text, narratorPetId, handleSpeechEnded, {
        rate,
        pitch: chapterNumber >= 3 ? 0.95 : 1.05,
        voiceStyle: 'bedtime',
        pipelined: true,
        timeoutMs: 45000,
        ...options
      });
    } catch (e) {
      if (this.speechWatchdogTimer) {
        clearTimeout(this.speechWatchdogTimer);
        this.speechWatchdogTimer = null;
      }
      Sound.duckLullaby(false);
      console.warn('Story speech error:', e);
      if (currentGeneration === this.narrationGeneration && this.activeSession && !this.activeSession.completed && this.activeSession.actNumber === chapterNumber) {
        this.startAutoAdvance(() => this.advanceStory());
      }
    }
  }

  /**
   * Generate an Act: server route -> the same story engine in the browser (Firebase AI Logic, or its offline weaver) -> offline act
   */
  async generateAct(actNumber, previousChoice) {
    domainSyncService.ensureDomainAttached('bedtime_stories');
    const session = this.activeSession;
    const realm = getBedtimeRealm(session.realmId);
    const moral = BEDTIME_MORALS.find(m => m.id === session.moralId) || BEDTIME_MORALS[0];
    const heroName = session.heroName;
    const petName = session.petName;
    const customWish = session.customWish || '';

    // Collect past titles and archetypes for strict anti-repetition (scoped to this child)
    const pastStories = store.getBedtimeStoryLibrary(session.heroId) || [];
    const pastTitles = pastStories.map(s => s.title).filter(Boolean).slice(0, 25);
    const recentArchetypes = session.childContext?.antiRepetition?.recentArchetypes || [];

    let generatedAct = null;

    // The kid's story character sheet (drawn once per kid and look) starts now, alongside the text.
    const sheetJob = Promise.resolve()
      .then(() => this.waitForCharacterSheet(this.sheetLookFor(session), 25000))
      .catch((err) => {
        ignoreExpectedError('character sheet unavailable; draw chapter without sheet reference', err);
        return '';
      });

    // 1. Try Server Route /api/gemini/bedtime-story
    try {
      this.isGenerating = true;
      const baseUrl = typeof window !== 'undefined' && window.location?.origin
        ? getServerApiBase()
        : (globalThis.process?.env?.TEST_SERVER_URL || '');

      if (baseUrl !== '' || (typeof window !== 'undefined' && window.location?.origin)) {
        const { headers, householdCode } = await getMemberAuthHeaders(
          { 'Content-Type': 'application/json' },
          { householdCode: store.getState?.()?.household?.syncCode }
        );
        const storyBody = this.buildStoryRequestBody(session, actNumber, previousChoice, { realm, moral, pastTitles, recentArchetypes });
        if (householdCode) storyBody.householdCode = householdCode;
        const res = await tracedFetch(`${baseUrl}/api/gemini/bedtime-story`, {
          method: 'POST',
          headers,
          body: JSON.stringify(storyBody)
        });

        // Hosts without the route answer with an HTML page or an error: only a JSON reply is a story.
        const contentType = res.headers?.get?.('content-type');
        if (res.ok && (!contentType || contentType.includes('json'))) {
          generatedAct = this.actFromEngineResponse(await res.json(), session, actNumber, realm, previousChoice);
        }
      }
    } catch (routeErr) {
      // No server route on this host (or offline): the in-browser engine below takes over.
      ignoreExpectedError('bedtime_story_server_route_fallback', routeErr);
    } finally {
      this.isGenerating = false;
    }

    // 2. Run the shared story engine in the browser (hosts without the server route). Same plan, ledger,
    //    parent controls, pronoun and safety rules as the server; offline weaver when no AI is available.
    if (!generatedAct) {
      try {
        this.isGenerating = true;
        const engineData = await this.runEngineInBrowser(session, actNumber, realm, moral, previousChoice, { pastTitles, recentArchetypes });
        generatedAct = this.actFromEngineResponse(engineData, session, actNumber, realm, previousChoice);
      } catch (engineErr) {
        console.warn('In-browser story engine unavailable, using the offline weaver:', engineErr?.message || engineErr);
      } finally {
        this.isGenerating = false;
      }
    }

    // 3. Last resort if even the engine failed: the offline weaver, with the child's name.
    if (!generatedAct) {
      const fallbackMod = await loadProceduralFallback();
      generatedAct = this.createOfflineAct(actNumber, realm, moral, heroName, petName, customWish, previousChoice, session.childContext?.antiRepetition || {}, fallbackMod);
    }

    // Keep a one-sentence recap per chapter so later chapters (any tier) can continue the story.
    if (generatedAct) {
      if (!Array.isArray(session.chapterSummaries)) session.chapterSummaries = [];
      const recapSource = generatedAct.chapterText || generatedAct.text || '';
      session.chapterSummaries[actNumber - 1] = generatedAct.summary || (recapSource.split(/(?<=[.!])\s+/)[0] || '').slice(0, 220);
    }

    // Hydrate character sheet and dual-scene illustrations asynchronously so text and narration start immediately.
    if (generatedAct) {
      generatedAct.activeScene = 'scene_a';
      if (!generatedAct.svgArt) {
        generatedAct.svgArt = generateFallbackSvg(realm.id, actNumber, previousChoice || '');
      }
      // The Pi starts reading this chapter in the Kokoro voice now, so it is ready when it is read aloud.
      const narratorPetId = resolveBedtimeNarratorPetId(session?.petId);
      prepareStoryAudio(generatedAct.text || generatedAct.chapterText || '', { petId: narratorPetId }).catch((err) => reportError(err, { service: 'bedtimeStoryService', op: 'prepareStoryAudio', severity: 'warning' }));
      this.hydrateChapterVisuals({
        session,
        generatedAct,
        actNumber,
        realm,
        heroName,
        petName,
        sheetJob
      });
    }

    return generatedAct;
  }

  /** Wait for the child's character sheet (overridable for deterministic tests and benchmarks). */
  waitForCharacterSheet(look, timeoutMs = 25000) {
    return waitForCharacterSheet(look, timeoutMs);
  }

  /**
   * Background visual hydration for a single chapter:
   * awaits the character sheet, then generates scene_a and scene_b in parallel using the resolved reference.
   */
  hydrateChapterVisuals({ session, generatedAct, actNumber, realm, heroName, petName, sheetJob }) {
    const sessionId = session?.id;
    const isStillActiveSession = () => Boolean(sessionId && this.activeSession?.id === sessionId);

    const run = async () => {
      try {
        await sheetJob;
      } catch (err) {
        ignoreExpectedError('character sheet unavailable; draw chapter without sheet reference', err);
      }

      if (!isStillActiveSession()) return;

      const baseParams = {
        sessionId,
        chapterIndex: actNumber - 1,
        chapterNumber: actNumber,
        chapterTitle: generatedAct.title,
        chapterText: generatedAct.chapterText || generatedAct.text,
        realmId: realm.id,
        realmName: realm.name,
        heroName,
        petName,
        petArchetype: session?.childContext?.activePet?.archetype || 'dino',
        magicItem: session?.childContext?.gearAndChoices?.magicItem || 'Starlight Lantern'
      };

      const sceneATask = bedtimeIllustrationService.generateChapterIllustration({
        ...baseParams,
        seed: randomPictureSeed(),
        sceneType: 'scene_a',
        ...this.scenePlanArgs(generatedAct, 'scene_a'),
        referenceImageUrls: this.storyReferenceImages(session, actNumber)
      }).then((illA) => {
        if (!isStillActiveSession()) return;
        if (illA && illA.imageUrl) {
          generatedAct.imageUrl = illA.imageUrl;
          if (!generatedAct.activeScene) generatedAct.activeScene = 'scene_a';
          if (session && Array.isArray(session.acts) && session.acts.length > 0) {
            try {
              store.saveBedtimeStory(session, session.heroId);
            } catch (err) {
              reportError(err, { service: 'bedtimeStoryService', op: 'saveBedtimeStory.sceneA', severity: 'warning' });
            }
          }
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('bedtime-story-scene-a-loaded', {
              detail: { sessionId, actNumber, imageUrl: illA.imageUrl }
            }));
          }
        }
      }).catch((err) => reportError(err, { service: 'bedtimeStoryService', op: 'generateChapterIllustration.sceneA', severity: 'warning' }));

      const sceneBTask = bedtimeIllustrationService.generateChapterIllustration({
        ...baseParams,
        seed: randomPictureSeed(),
        sceneType: 'scene_b',
        ...this.scenePlanArgs(generatedAct, 'scene_b'),
        referenceImageUrls: this.storyReferenceImages(session, actNumber)
      }).then((illB) => {
        if (!isStillActiveSession()) return;
        if (illB && illB.imageUrl) {
          generatedAct.imageUrlB = illB.imageUrl;
          if (session && Array.isArray(session.acts) && session.acts.length > 0) {
            try {
              store.saveBedtimeStory(session, session.heroId);
            } catch (err) {
              reportError(err, { service: 'bedtimeStoryService', op: 'saveBedtimeStory.sceneB', severity: 'warning' });
            }
          }
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('bedtime-story-scene-b-loaded', {
              detail: { sessionId, actNumber, imageUrlB: illB.imageUrl }
            }));
          }
        }
      }).catch((err) => reportError(err, { service: 'bedtimeStoryService', op: 'generateChapterIllustration.sceneB', severity: 'warning' }));

      await Promise.all([sceneATask, sceneBTask]);
    };

    return run().catch((err) => reportError(err, { service: 'bedtimeStoryService', op: 'hydrateChapterVisuals', severity: 'warning' }));
  }

  /** The look the kid's character sheet is drawn from: { heroId, heroLook, petId, petSpecies }. */
  sheetLookFor(session) {
    return sheetLook({
      heroId: session?.heroId,
      heroLook: this.getHeroLook(session),
      petId: session?.petId || 'rex',
      petSpecies: petSpeciesFromName(session?.childContext?.activePet?.name || session?.petName)
    });
  }

  /**
   * The references a story picture is drawn with: only the upper body of the kid's character sheet (their hero and pet:
   * faces, hair, colours, outfit, but no full-body front-on stance for the model to copy into every picture).
   * The story's own first picture is NOT sent any more: the picture model copied its scenery into every
   * later picture, which is why chapters kept coming out in the same place.
   */
  storyReferenceImages(session) {
    let sheet;
    try { sheet = session?.heroId ? getCharacterReference(this.sheetLookFor(session)) : ''; } catch { sheet = ''; }
    return [sheet].filter(Boolean);
  }

  /**
   * The request every route sends (the server route and the in-browser engine read the same fields), so
   * all hosts honour the same hero, pet, parent controls, memory and wish rules.
   */
  buildStoryRequestBody(session, actNumber, previousChoice, { realm, moral, pastTitles = [], recentArchetypes = [] } = {}) {
    const heroName = session.heroName;
    const petName = session.petName;
    const petId = session.petId || 'rex';
    const customWish = session.customWish || '';
    const daytimeSelection = session.selectedDaytimeContext;
    const daytimeAccomplishments = Array.isArray(daytimeSelection?.chores)
      ? daytimeSelection.chores
      : (session.childContext?.daytimeAccomplishments?.taskTitles || []);
    const petExpeditions = Array.isArray(daytimeSelection?.expeditions)
      ? daytimeSelection.expeditions
      : (session.childContext?.daytimeAccomplishments?.expeditions || []);
    const equippedGear = daytimeSelection
      ? (daytimeSelection.equippedGear || '')
      : (session.childContext?.gearAndChoices?.equippedWeapon?.title || session.childContext?.gearAndChoices?.equippedWeapon?.name || '');
    const magicItem = session.childContext?.gearAndChoices?.magicItem || '';
    const petBackstory = session.childContext?.activePet?.backstory || '';
    const state = store.getState ? store.getState() : (store.state || {});
    // Only this session's kid: never fall back to whichever kid is selected now,
    // or a sibling's interests would leak into this story.
    const heroRecord = (state.heroes || []).find((h) => h.id === session.heroId)
      || (session.heroId && state.selectedHero?.id === session.heroId ? state.selectedHero : null);
    // No live record for this kid: use the context captured for them at story start.
    const personalization = heroRecord
      ? resolveHeroPersonalization(heroRecord, state.parentSettings)
      : { interests: [], focusHabits: [] };
    const heroInterests = personalization.interests.length
      ? personalization.interests
      : (session.childContext?.child?.interests || []);
    const focusHabits = personalization.focusHabits.length
      ? personalization.focusHabits
      : (session.childContext?.child?.focusHabits || []);
    return {
      heroName,
      heroId: session.heroId,
      petId,
      // Short name ("Rex") reads naturally in prose; the species ("T-Rex") keeps the pet accurate.
      petName: session.childContext?.activePet?.shortName || petName,
      petSpecies: petSpeciesFromName(session.childContext?.activePet?.name || petName),
      petBackstory,
      // How the child's chosen avatar looks (a fixed phrase for built-in avatars, '' for custom ones).
      heroLook: this.getHeroLook(session),
      // Fixed hair and pet colour, the same as on the kid's character sheet.
      ...sheetPromptFields(this.sheetLookFor(session)),
      // Parent controls: reading level, tone, pronouns, topics to avoid, research on/off, own ideas.
      ...store.getStoryRequestFields(session.heroId),
      heroInterests,
      focusHabits,
      realmId: realm.id,
      moralId: moral.id,
      customWish,
      daytimeAccomplishments,
      petExpeditions,
      equippedGear,
      magicItem,
      actNumber,
      previousChoice: previousChoice || '',
      userChoices: session.userChoices || [],
      recentTitles: pastTitles,
      recentArchetypes,
      // Continuity: the server is stateless, so the cast/plot bible and a recap of the
      // earlier chapters travel with every request after the first.
      storyBible: session.storyBible || null,
      previousChapters: (session.chapterSummaries || []).slice(0, actNumber - 1),
      // Only needed when the story is being planned (no plan yet): the plots this child has had
      // (so a new one is different) and friends they have met (optional to bring back).
      ...(session.storyBible ? {} : memoryForRequest(store.getStoryMemory(session.heroId))),
      // Explicit child/parent continuity directives (sanitized again in engine.buildRequest).
      selectedFriends: Array.isArray(session.selectedFriends) ? session.selectedFriends.slice(0, 2) : [],
      sequelContext: session.sequelContext || null
    };
  }

  /** Apply a story-engine chapter response (from the server or the in-browser engine) to the session; returns the act or null. */
  actFromEngineResponse(apiData, session, actNumber, realm, previousChoice) {
    if (!apiData || typeof apiData !== 'object') return null;
    if (apiData.storyBible && typeof apiData.storyBible === 'object') {
      session.storyBible = apiData.storyBible;
    }
    for (const event of Array.isArray(apiData.safetyEvents) ? apiData.safetyEvents : []) {
      try { store.logStorySafetyEvent({ ...event, heroId: session.heroId }); } catch (err) { reportError(err, { service: 'bedtimeStoryService', op: 'logStorySafetyEvent.server' }); }
    }
    const chData = (Array.isArray(apiData.chapters) && apiData.chapters[actNumber - 1]) || apiData;
    if (!chData || !(chData.text || chData.chapterText)) return null;
    const fallbackSvg = generateFallbackSvg(realm.id, actNumber, previousChoice || (chData.choices && chData.choices[0]) || '');
    return {
      actNumber,
      chapterNumber: actNumber,
      chapterIndex: actNumber - 1,
      title: chData.title || `Chapter ${actNumber}: ${realm.name}`,
      text: chData.chapterText || chData.text,
      chapterText: chData.chapterText || chData.text,
      promptQuestion: chData.choices?.[0] ? '' : (actNumber < 4 ? '' : 'Sleep tight, little hero.'),
      prompt: chData.choices?.[0] ? '' : (actNumber < 4 ? '' : 'Sleep tight, little hero.'),
      suggestionChips: Array.isArray(chData.choices) && chData.choices.length > 0
        ? chData.choices.map(c => typeof c === 'string' ? { text: c, icon: 'stars' } : c)
        : (actNumber === 1 ? realm.act1DefaultChips : actNumber === 2 ? realm.act2DefaultChips : realm.act3DefaultChips),
      defaultChips: Array.isArray(chData.choices) && chData.choices.length > 0
        ? chData.choices.map(c => typeof c === 'string' ? { text: c, icon: 'stars' } : c)
        : (actNumber === 1 ? realm.act1DefaultChips : actNumber === 2 ? realm.act2DefaultChips : realm.act3DefaultChips),
      svgArt: fallbackSvg,
      whisperLine: chData.whisperLine || '',
      sleepyCue: chData.sleepyCue || '',
      moralReflection: chData.moralReflection || '',
      choices: Array.isArray(chData.choices) ? chData.choices : [],
      sceneMood: chData.sceneMood || 'tranquil',
      sceneDescriptor: chData.sceneDescriptor,
      isSleepingEnd: actNumber === 4 || chData.isSleepingEnd,
      archetypeId: chData.archetypeId,
      summary: chData.summary || '',
      blocks: Array.isArray(chData.blocks) ? chData.blocks : undefined,
      scenePlan: chData.scenePlan && typeof chData.scenePlan === 'object' ? chData.scenePlan : undefined
    };
  }

  /**
   * Run the shared story engine in the browser: the fallback for hosts with no backend route (GitHub
   * Pages, classic Firebase Hosting). With Firebase AI ready the model writes the story; without it the
   * engine still plans from the child's memory and controls and uses the offline weaver.
   */
  async runEngineInBrowser(session, actNumber, realm, moral, previousChoice, { pastTitles = [], recentArchetypes = [] } = {}) {
    const body = this.buildStoryRequestBody(session, actNumber, previousChoice, { realm, moral, pastTitles, recentArchetypes });
    const request = buildRequest(body, { realm, moral });
    const model = firebaseAI.getStoryModel?.() || null;
    const generate = makeFirebaseGenerate(model);
    const seed = session.childContext?.antiRepetition?.deterministicSeed ?? null;
    const baseSeed = typeof seed === 'number' && !isNaN(seed) ? seed : Date.now();
    const proceduralOpts = buildProceduralOptions(request);
    const { generateProceduralBedtimeStory } = await loadProceduralFallback();
    const out = await generateBedtimeChapter({
      generate,
      request,
      chapterIndex: actNumber - 1,
      bible: session.storyBible || null,
      previousSummaries: (session.chapterSummaries || []).slice(0, actNumber - 1),
      recentTitles: pastTitles,
      recentArchetypes,
      proceduralChapter: (idx, attempt = 0) => generateProceduralBedtimeStory(
        realm.id,
        moral.id,
        request.heroName,
        session.petName,
        request.customWish,
        idx,
        session.userChoices || [],
        baseSeed + attempt * 9973,
        proceduralOpts
      )
    });
    return {
      ...out.chapter,
      storyBible: out.bible,
      generationSource: out.source,
      generationIssues: out.issues,
      ledgerCheck: out.ledgerCheck,
      researchUsed: out.researchUsed,
      safetyEvents: out.safetyEvents
    };
  }

  /** Look phrase for the child's chosen built-in avatar ('' for a custom avatar or none). */
  getHeroLook(session) {
    try {
      const hero = (store.state.heroes || []).find(h => h.id === session?.heroId) || store.state.selectedHero || {};
      const avatar = findKidAvatarByUrl(hero.avatar);
      return avatar ? lookForAvatarId(avatar.id) : '';
    } catch {
      return '';
    }
  }

  /** {prompt, seed} for one scene when the server planned the pictures; {} to use the built-in prompt. */
  scenePlanArgs(act, sceneType) {
    const planned = scenePromptFromPlan(act?.scenePlan, sceneType);
    if (!planned) return {};
    return {
      prompt: planned.detailedPrompt || planned.prompt,
      // The kid's fixed pet colour, so the picture check can tell when the pet came out the wrong colour.
      ...(planned.petSkin ? { petSkin: planned.petSkin, petNoun: planned.petNoun || '' } : {}),
      ...(planned.seed !== undefined ? { seed: planned.seed } : {})
    };
  }

  createOfflineAct(actNumber, realm, moral, heroName, petName, customWish, previousChoice, antiRepetition = {}, fallbackMod = null) {
    const resolvedFallback = fallbackMod || getSyncProceduralFallback();
    if (!resolvedFallback?.generateProceduralBedtimeStory) {
      throw new Error('Procedural bedtime fallback module is not loaded yet.');
    }
    const { generateProceduralBedtimeStory } = resolvedFallback;
    const resolvedMoral = moral || BEDTIME_MORALS.find(m => m.id === 'brave_dark') || BEDTIME_MORALS[0];
    const session = this.activeSession;
    const state = store.getState ? store.getState() : (store.state || {});
    const heroId = session?.heroId || state?.selectedHero?.id || null;
    const body = session
      ? this.buildStoryRequestBody(session, actNumber, previousChoice, { realm, moral: resolvedMoral })
      : (() => {
          const heroRecord = (state.heroes || []).find((h) => h.id === heroId)
            || (heroId && state.selectedHero?.id === heroId ? state.selectedHero : null);
          const personalization = heroRecord ? resolveHeroPersonalization(heroRecord, state.parentSettings) : { interests: [], focusHabits: [] };
          return {
            heroName,
            petName,
            customWish,
            userChoices: [],
            ...(store.getStoryRequestFields ? store.getStoryRequestFields(heroId) : {}),
            heroInterests: personalization.interests,
            focusHabits: personalization.focusHabits
          };
        })();
    const request = buildRequest(body, { realm, moral: resolvedMoral });
    const proceduralOpts = buildProceduralOptions(request);
    const rawSeed = typeof antiRepetition === 'number' ? antiRepetition : (antiRepetition?.deterministicSeed ?? null);
    const baseSeed = typeof rawSeed === 'number' && !isNaN(rawSeed) ? rawSeed : Date.now();
    const procedural = offlineChapter(
      (idx, attempt = 0) => generateProceduralBedtimeStory(
        realm.id,
        resolvedMoral.id,
        request.heroName || heroName,
        petName,
        request.customWish,
        idx,
        session?.userChoices || [],
        baseSeed + attempt * 9973,
        proceduralOpts
      ),
      actNumber - 1,
      request
    );

    const fallbackSvg = generateFallbackSvg(realm.id, actNumber, previousChoice || '');

    return {
      actNumber,
      chapterNumber: actNumber,
      chapterIndex: actNumber - 1,
      title: procedural.title,
      text: procedural.text,
      chapterText: procedural.chapterText || procedural.text,
      promptQuestion: procedural.promptQuestion || procedural.prompt,
      prompt: procedural.prompt,
      suggestionChips: procedural.suggestionChips || procedural.defaultChips || [],
      defaultChips: procedural.defaultChips || [],
      svgArt: fallbackSvg,
      whisperLine: procedural.whisperLine || '',
      sleepyCue: procedural.sleepyCue || '',
      moralReflection: procedural.moralReflection || '',
      choices: procedural.choices || [],
      sceneMood: procedural.sceneMood || 'tranquil',
      sceneDescriptor: procedural.sceneDescriptor,
      isSleepingEnd: actNumber === 4,
      archetypeId: procedural.archetypeId
    };
  }

  /**
   * One-shot 3-chapter bedtime story generation
   */
  async generateBedtimeStory(options = {}) {
    const hero = store.getState().selectedHero;
    const heroId = options.heroId || hero?.id || 'hero_1';
    const avoidTopics = store.getUnifiedBlockedTopics ? store.getUnifiedBlockedTopics() : [];
    options = { ...options, customWish: sanitizeWish(options.customWish, { avoidTopics }) };
    const context = buildChildStoryContext(heroId, options);
    const realm = getBedtimeRealm(options.realmId || 'space');
    const moral = BEDTIME_MORALS.find(m => m.id === options.moralId) || BEDTIME_MORALS[0];

    try {
      const baseUrl = typeof window !== 'undefined' && window.location?.origin ? getServerApiBase() : (globalThis.process?.env?.TEST_SERVER_URL || '');
      if (baseUrl !== '' || (typeof window !== 'undefined' && window.location?.origin)) {
        const { headers, householdCode } = await getMemberAuthHeaders(
          { 'Content-Type': 'application/json' },
          { householdCode: store.getState?.()?.household?.syncCode }
        );
        const res = await tracedFetch(`${baseUrl}/api/gemini/bedtime-story`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            heroName: context.child.name,
            heroId: context.child.heroId,
            petId: context.activePet.id,
            petName: context.activePet.name,
            petBackstory: context.activePet.backstory || '',
            ...(store.getStoryRequestFields ? store.getStoryRequestFields(heroId) : {}),
            realmId: realm.id,
            moralId: moral.id,
            daytimeAccomplishments: context.daytimeAccomplishments?.taskTitles || [],
            petExpeditions: context.daytimeAccomplishments?.expeditions || [],
            equippedGear: context.gearAndChoices?.equippedWeapon?.title || context.gearAndChoices?.equippedWeapon?.name || '',
            magicItem: context.gearAndChoices.magicItem,
            gentleObstacle: context.gearAndChoices.gentleObstacle,
            customWish: options.customWish || '',
            userChoices: options.userChoices || [],
            recentTitles: context.antiRepetition.recentTitles,
            recentArchetypes: context.antiRepetition.recentArchetypes,
            ...(householdCode ? { householdCode } : {})
          })
        });
        if (res.ok) {
          const data = await res.json();
          if (data && Array.isArray(data.chapters)) {
            return data;
          }
        }
      }
    } catch (e) { ignoreExpectedError('story server unavailable; fall back to the next story source', e); }

    const fallbackRequest = buildRequest({
      heroName: context.child.name,
      petName: context.activePet.name,
      customWish: options.customWish || '',
      userChoices: options.userChoices || [],
      ...(store.getStoryRequestFields ? store.getStoryRequestFields(heroId) : {}),
      heroInterests: context.child.interests || [],
      focusHabits: context.child.focusHabits || [],
      selectedFriends: options.selectedFriends || [],
      sequelContext: options.sequelContext || null
    }, { realm, moral });
    const fallbackOpts = buildProceduralOptions(fallbackRequest);
    const rawSeed = context.antiRepetition?.deterministicSeed ?? null;
    const baseSeed = typeof rawSeed === 'number' && !isNaN(rawSeed) ? rawSeed : Date.now();
    const { generateFullBedtimeStory, generateProceduralBedtimeStory } = await loadProceduralFallback();
    const fullStory = generateFullBedtimeStory(
      realm.id,
      moral.id,
      fallbackRequest.heroName,
      context.activePet.name,
      fallbackRequest.customWish,
      fallbackRequest.userChoices,
      baseSeed,
      fallbackOpts
    );
    return {
      ...fullStory,
      chapters: [0, 1, 2, 3].map((i) => offlineChapter(
        (idx, attempt = 0) => (attempt === 0 && fullStory.chapters[idx]
          ? fullStory.chapters[idx]
          : generateProceduralBedtimeStory(
            realm.id,
            moral.id,
            fallbackRequest.heroName,
            context.activePet.name,
            fallbackRequest.customWish,
            idx,
            fallbackRequest.userChoices,
            baseSeed + attempt * 9973,
            fallbackOpts
          )),
        i,
        fallbackRequest
      ))
    };
  }

  getActiveSession() {
    return this.activeSession;
  }

  clearSession() {
    this._sessionEpoch += 1;
    this.cancelAutoAdvance();
    stopCompanionAudio();
    stopStoryAudio();
    Sound.duckLullaby(false);
    this.stopListening();
    this.activeSession = null;
    store.state.activeBedtimeStory = null;
  }
}

export const bedtimeStoryService = new BedtimeStoryService();

if (typeof store.onHeroSwitch === 'function') {
  store.onHeroSwitch(() => {
    bedtimeStoryService.clearSession();
  });
}

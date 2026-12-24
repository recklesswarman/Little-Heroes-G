/**
 * Bedtime AI Storybook Adventure & Sanctuary Hub View
 * Little Hero Adventures - Immersive Night-Mode Storytelling Experience
 * 
 * Strict Explorer Palette: ZERO pink or purple.
 * Only midnight slate, emerald green, starlight cyan, solar orange, and amber gold.
 * Non-blocking habit minting per kid_voice_companion_guidelines.md.
 */

import { store, KID_AVATARS } from '../state/store.js';
import { resolveUnifiedPet } from '../state/petProfileResolver.js';
import { Sound } from '../audio/sfx.js';
import { wrapTappableWords, attachWordHelper } from '../services/wordHelperService.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { getCompanionCopy } from '../utils/userCopy.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { renderToggleButton, renderToggleGroup, renderTabList, renderTabPanel, bindTabList, renderTimingControls, syncTimingControls, announceStatus } from '../utils/ariaControls.js';
import { renderFormField } from '../utils/formFieldHelpers.js';

import { BEDTIME_REALMS, CONSTELLATION_STICKERS, getBedtimeRealm, generateFallbackSvg } from '../data/bedtimeStoryData.js';
import { bedtimeStoryService, resolveBedtimeNarratorPetId, buildTodayAdventureChips } from '../services/bedtimeStoryService.js';
import { domainSyncService } from '../services/domainSyncService.js';
import { bedtimeIllustrationService } from '../services/bedtimeIllustrationService.js';
import { reportError } from '../services/telemetryService.js';
import { noteBedtimeStarted } from '../services/netGuardClient.js';
import { stopCompanionAudio, prefetchCompanionAudio, unlockVoiceAudio } from '../services/voiceService.js';
import { speakStoryChapter, stopStoryAudio, matchSpokenWord } from '../services/storyAudioService.js';
import { checkCharacterSheet, getSheetCheck, sheetRefreshAdvice, dismissSheetAdvice, ensureCharacterSheet } from '../services/characterSheetService.js';
import { heroSheetLook, storyPetName } from '../services/storySheetLook.js';
import { renderIcon, renderIconButton } from '../utils/icon.js';
import { getScrollBehavior } from '../utils/reducedMotion.js';

// The "story look needs a redraw" banner on the hub (its Draw button's state).
const sheetRefresh = { drawing: false, failed: false };

/**
 * Shown before a story when the kid's character sheet failed the picture check (wrong pet colour, painted words, pink or
 * purple): what is off, "Draw it again" and "Not now". Hidden once dismissed; a new sheet brings it back if it fails too.
 */
function renderSheetRefreshBanner(hero) {
  let advice;
  try { advice = sheetRefreshAdvice(heroSheetLook(hero), { petName: storyPetName(hero) }); } catch { advice = null; }
  if (!advice || advice.dismissed) return '';
  const what = advice.reasons.join(', and ');
  const status = sheetRefresh.drawing
    ? 'Drawing a new look… this takes a few seconds.'
    : sheetRefresh.failed
      ? 'The picture maker is busy. Try again in a minute.'
      : `Tonight's pictures use ${escapeHtml(hero.name || 'your hero')}'s story look, and ${escapeHtml(what)}.`;
  return `
      <div class="bg-[#09141e] border-2 border-[#ffb961]/50 rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row items-start sm:items-center gap-3" data-sheet-refresh role="status">
        <div class="text-2xl shrink-0" aria-hidden="true">🖍️</div>
        <p class="text-xs text-slate-200 font-bold flex-1 leading-relaxed" data-sheet-refresh-status>${status}</p>
        <div class="flex gap-2 shrink-0">
          <button type="button" data-sheet-refresh-draw ${sheetRefresh.drawing ? 'disabled' : ''}
            class="px-3.5 py-2 rounded-xl bg-[#ffb961] text-black font-headline font-black text-xs min-h-[44px] active:scale-95 disabled:opacity-60">🔄 Draw it again</button>
          <button type="button" data-sheet-refresh-dismiss ${sheetRefresh.drawing ? 'disabled' : ''}
            class="px-3.5 py-2 rounded-xl bg-[#0f2334] text-slate-300 border border-surface-container-highest font-headline font-black text-xs min-h-[44px] active:scale-95 disabled:opacity-60">Not now</button>
        </div>
      </div>`;
}

const STORY_BLOCK_TYPES = ['paragraph', 'dialogue', 'whisper', 'breathCue'];

/**
 * Renders the engine's structured chapter blocks (paragraphs, dialogue, whisper, breathing cue).
 * Every string is escaped. Older saved stories have no blocks, so they fall back to plain text.
 */
function renderStoryBlocks(act) {
  const blocks = Array.isArray(act?.blocks)
    ? act.blocks.filter(b => b && typeof b.text === 'string' && STORY_BLOCK_TYPES.includes(b.type))
    : [];
  const bodyClass = 'font-body text-sm sm:text-base md:text-lg text-slate-100 leading-relaxed font-semibold';
  if (blocks.length === 0) {
    return `<p class="${bodyClass}">${wrapTappableWords(act?.text || '')}</p>`;
  }
  return blocks.map(b => {
    const text = wrapTappableWords(b.text);
    if (b.type === 'dialogue') return `<p class="${bodyClass} mt-3 pl-3 border-l-2 border-[#00d2d3]/50">${text}</p>`;
    if (b.type === 'whisper') return `<p class="text-sm text-[#ffb961] italic mt-4 text-center">${text}</p>`;
    if (b.type === 'breathCue') return `<p class="text-xs font-bold text-[#00d2d3] mt-4 text-center uppercase tracking-wider">${text}</p>`;
    return `<p class="${bodyClass} mt-3 first:mt-0">${text}</p>`;
  }).join('');
}

let activeViewMode = 'sanctuary'; // 'sanctuary' | 'story' | 'bookshelf'
let isGeneratingScene = false;
let storyError = null;
let sceneBError = null;
let sceneBLoading = false;
let storyRequestGeneration = 0;
let readingSavedStory = null;
let currentSavedActIndex = 0;
let autoAdvanceSeconds = 3;
let autoAdvanceActive = false;
let activeBookshelfFilter = 'all'; // 'all' | 'favorites'
const deselectedAdventureChips = new Set();
// Per-hero continuity selections so siblings never leak friends or sequels into each other.
const selectedReturningFriendsByHero = new Map();
const sequelContinuationByHero = new Map();

function getHeroFriendSelectionSet(heroId) {
  const key = heroId || 'hero_1';
  let set = selectedReturningFriendsByHero.get(key);
  if (!set) {
    set = new Set();
    selectedReturningFriendsByHero.set(key, set);
  }
  return set;
}

function getHeroReturningFriends(heroId) {
  const memory = typeof store.getStoryMemory === 'function' ? store.getStoryMemory(heroId) : null;
  return Array.isArray(memory?.recurringCharacters) ? memory.recurringCharacters : [];
}

function getSelectedReturningFriends(heroId) {
  const available = getHeroReturningFriends(heroId);
  if (!available.length) return [];
  const chosen = getHeroFriendSelectionSet(heroId);
  const picked = [];
  for (const friend of available) {
    const key = String(friend?.name || '').trim().toLowerCase();
    if (!key || !chosen.has(key)) continue;
    picked.push({ name: friend.name, role: friend.role || '', trait: friend.trait || '' });
    if (picked.length >= 2) break;
  }
  return picked;
}

function getActiveSequelForHero(heroId) {
  if (!heroId) return null;
  return sequelContinuationByHero.get(heroId) || null;
}

function extractPriorStoryFriends(story, heroId) {
  const available = getHeroReturningFriends(heroId);
  if (!available.length || !story) return [];
  const availableByKey = new Map(available.map(f => [String(f.name || '').trim().toLowerCase(), f]));
  const candidateNames = [];
  const pushName = (n) => {
    const clean = String(n || '').trim().toLowerCase();
    if (clean && availableByKey.has(clean) && !candidateNames.includes(clean)) {
      candidateNames.push(clean);
    }
  };
  if (Array.isArray(story.storyBible?.characters)) {
    for (const c of story.storyBible.characters) {
      if (c?.role === 'hero' || c?.role === 'companion') continue;
      pushName(c?.name);
    }
  }
  if (Array.isArray(story.selectedFriends)) {
    for (const f of story.selectedFriends) pushName(typeof f === 'string' ? f : f?.name);
  }
  const memory = typeof store.getStoryMemory === 'function' ? store.getStoryMemory(heroId) : null;
  const ledgerEntry = (memory?.ledger || []).find(e => e?.id === story.id);
  if (Array.isArray(ledgerEntry?.characters)) {
    for (const name of ledgerEntry.characters) pushName(name);
  }
  return candidateNames.slice(0, 2);
}

function continueFromSavedStory(story, heroId) {
  if (!story || !heroId) return;
  stopCompanionAudio();
  stopStoryAudio();
  const chapters = savedStoryChapters(story);
  const firstAct = chapters[0] || {};
  const summarySource = String(firstAct.summary || firstAct.text || firstAct.chapterText || '').replace(/\s+/g, ' ').trim();
  const matchedRealm = BEDTIME_REALMS.find(r => r.id === story.realmId);
  const realmId = matchedRealm ? matchedRealm.id : (story.realmId || '');
  const realmName = story.realmName || matchedRealm?.name || '';
  sequelContinuationByHero.set(heroId, {
    storyId: story.id || '',
    title: story.title || 'Previous Story',
    realmId,
    realmName,
    summary: summarySource.slice(0, 180)
  });
  if (matchedRealm) {
    store.updateBedtimeSanctuaryState({ selectedRealmId: matchedRealm.id });
  }
  const priorFriendKeys = extractPriorStoryFriends(story, heroId);
  if (priorFriendKeys.length) {
    selectedReturningFriendsByHero.set(heroId, new Set(priorFriendKeys));
  }
  readingSavedStory = null;
  activeViewMode = 'sanctuary';
  store.notify();
}

function resetBedtimeViewState() {
  storyRequestGeneration++;
  isGeneratingScene = false;
  storyError = null;
  sceneBError = null;
  sceneBLoading = false;
  autoAdvanceActive = false;
  readingSavedStory = null;
}

function exitStoryStage() {
  stopCompanionAudio();
  stopStoryAudio();
  bedtimeStoryService.cancelAutoAdvance();
  resetBedtimeViewState();
}

export function abandonSession() {
  exitStoryStage();
  bedtimeStoryService.stopListening();
}

if (typeof store.onHeroSwitch === 'function') {
  store.onHeroSwitch(() => {
    resetBedtimeViewState();
    activeViewMode = 'sanctuary';
    currentSavedActIndex = 0;
  });
}

function resolveActiveStoryPet(hero = null) {
  const state = typeof store.getState === 'function' ? store.getState() : {};
  const targetHero = hero || state?.selectedHero;
  const petId = String(targetHero?.activePetId || '1');
  const activeFromStore = typeof store.getActivePet === 'function' ? store.getActivePet() : null;
  const fromStatePets = (state?.pets || []).find((p) => String(p.id) === petId);
  if (activeFromStore && String(activeFromStore.id) === petId) {
    return fromStatePets ? { ...activeFromStore, ...fromStatePets } : activeFromStore;
  }
  if (fromStatePets) return fromStatePets;
  return resolveUnifiedPet(petId, state?.customPets) || activeFromStore || null;
}

function renderStoryRecoveryBanner(error, pet = null) {
  if (!error) return '';
  const companion = getCompanionCopy(pet || resolveActiveStoryPet());
  const message = escapeHtml(error.message || `${companion.shortName} paused while painting the next page. Try again or return to Bedtime Stories.`);
  return `
      <section id="story-error-banner" role="alert" class="bg-[#0f2334] rounded-2xl border-2 border-[#ffb961]/50 px-4 py-3.5 sm:px-5 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 shadow-lg animate-fade-in">
        <div class="flex items-center gap-3 min-w-0">
          <div class="w-10 h-10 rounded-xl bg-[#ffb961]/15 border border-[#ffb961]/30 flex items-center justify-center text-[#ffb961] shrink-0" aria-hidden="true">
            ${renderIcon('lightbulb', { className: 'text-xl' })}
          </div>
          <p class="font-body text-xs sm:text-sm text-slate-100 font-semibold leading-relaxed">
            ${message}
          </p>
        </div>
        <div class="flex items-center gap-2.5 shrink-0">
          <button type="button" id="story-error-retry-btn" class="px-4 py-2.5 min-h-[44px] rounded-xl bg-[#ffb961] hover:bg-[#ffc982] text-black font-headline font-black text-xs sm:text-sm active:scale-95 transition-all cursor-pointer">
            Try Again
          </button>
          <button type="button" id="story-error-back-btn" class="px-4 py-2.5 min-h-[44px] rounded-xl bg-[#09141e] hover:bg-[#1a3850] text-slate-100 border border-surface-container-highest font-headline font-black text-xs sm:text-sm active:scale-95 transition-all cursor-pointer">
            Back to Bedtime
          </button>
        </div>
      </section>
  `;
}

function adventureChipStateKey(heroId, chipId) {
  const dayKey = typeof store.householdDayKey === 'function' ? store.householdDayKey() : '';
  return `${heroId || 'hero_1'}:${dayKey}:${chipId}`;
}

function getSelectedAdventureChips(heroId) {
  const chips = buildTodayAdventureChips(heroId);
  return chips.filter(chip => !deselectedAdventureChips.has(adventureChipStateKey(heroId, chip.id)));
}

// Story sessions and saved stories come back from the cloud-synced household
// document, so chapter numbers can arrive as strings or junk. Coerce them to
// finite numbers before they reach text or array indexes.
function safeNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Render a chapter's fallback art without ever injecting the stored svgArt string.
 * A safe image URL (such as a data:image/svg+xml URL) is shown as an image element. Inline SVG
 * markup, which is what the story engine stores, is redrawn here from the trusted local
 * generator for the story's realm and chapter, so the tap-to-chime stars keep working.
 */
function renderSafeSvgFallback(svgArt, altText, placeholderHtml = '', { realmId, chapterNumber } = {}) {
  const safeSvgSrc = safeImageUrl(svgArt);
  if (safeSvgSrc) {
    return `<img src="${escapeHtml(safeSvgSrc)}" alt="${escapeHtml(altText || 'Bedtime Illustration')}" class="w-full h-full object-contain select-none pointer-events-none" />`;
  }
  if (typeof svgArt === 'string' && svgArt.trim()) {
    return generateFallbackSvg(realmId, Math.max(1, Math.floor(safeNumber(chapterNumber, 1))), '');
  }
  return placeholderHtml;
}

/** A saved story's chapter list, or [] when synced data holds something other than an array. */
function savedStoryChapters(story) {
  if (Array.isArray(story?.acts)) return story.acts;
  if (Array.isArray(story?.chapters)) return story.chapters;
  return [];
}

/**
 * Helper to render Kid Hero Avatar with active Pet Companion badge overlay
 * Safely guards against image URL vs emoji strings, preventing raw token spillage
 */
function renderHeroWithPetBadge(hero, pet) {
  const heroAvatar = escapeHtml(safeImageUrl(hero?.avatar, KID_AVATARS[0].url));
  const heroName = escapeHtml(hero?.name || 'Hero');
  
  const petAvatar = pet?.avatar || pet?.image || `assets/pets/${pet?.key || 'rex'}.webp`;
  const rawPetEmoji = pet?.emoji || '🦖';
  const petEmoji = escapeHtml(rawPetEmoji);
  const isPetImg = typeof petAvatar === 'string' && (petAvatar.startsWith('http') || petAvatar.startsWith('data:') || petAvatar.startsWith('assets/') || petAvatar.includes('/'));
  const safePetAvatar = isPetImg ? safeImageUrl(petAvatar) : '';

  return `
    <div class="relative w-14 h-14 sm:w-18 sm:h-18 shrink-0">
      <!-- Kid Hero Avatar -->
      <div class="w-14 h-14 sm:w-18 sm:h-18 rounded-2xl overflow-hidden border-2 border-[#00d2d3] bg-surface-container-lowest shadow-md flex items-center justify-center">
        <img 
          src="${heroAvatar}" 
          alt="${heroName}" 
          class="w-full h-full object-cover select-none pointer-events-none" 
          onerror="this.onerror=null; this.src='${KID_AVATARS[0].url}';"
        />
      </div>
      <!-- Active Pet Companion Badge Overlay -->
      <div class="absolute -bottom-1 -right-1 sm:bottom-0 sm:right-0 w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-[#09141e] border-2 border-[#ffb961] p-0.5 flex items-center justify-center shadow-lg overflow-hidden" title="${escapeHtml(pet?.name || 'Companion')}">
        ${safePetAvatar
          ? `<img src="${escapeHtml(safePetAvatar)}" alt="${escapeHtml(pet?.name || 'Companion')}" data-pet-badge-img="true" data-pet-fallback-emoji="${petEmoji}" class="w-full h-full object-contain select-none pointer-events-none" />`
          : `<span class="text-xs sm:text-sm select-none">${petEmoji}</span>`
        }
      </div>
    </div>
  `;
}

export function renderBedtimeStoryView() {
  const hero = store.getState().selectedHero;
  const pet = resolveActiveStoryPet(hero);
  const companion = getCompanionCopy(pet);
  const library = store.getBedtimeStoryLibrary(hero?.id);
  const rawSession = bedtimeStoryService.getActiveSession();
  const session = rawSession && (!rawSession.heroId || !hero?.id || rawSession.heroId === hero.id) ? rawSession : null;
  const mapState = store.getWorldAdventureMapState();
  const isLullabyOn = Boolean(mapState.bedtimeLullabyActive);
  const sanctuary = store.getBedtimeSanctuaryState();
  const availableMorals = store.getAvailableBedtimeMorals(hero.id);

  return `
    <div class="min-h-screen bg-surface-container-lowest text-slate-100 flex flex-col justify-start selection:bg-[#00d2d3] selection:text-black relative overflow-x-hidden">
      
      <!-- Ambient Night Sky Background with Soft Twinkling Stars -->
      <div class="fixed inset-0 pointer-events-none z-0 overflow-hidden">
        <div class="absolute -top-40 -left-40 w-96 h-96 bg-[#00d2d3]/10 rounded-full blur-3xl"></div>
        <div class="absolute top-1/3 -right-40 w-96 h-96 bg-[#ffb961]/10 rounded-full blur-3xl"></div>
        <div class="absolute -bottom-40 left-1/3 w-96 h-96 bg-primary-container/10 rounded-full blur-3xl"></div>
      </div>

      <!-- TOP NIGHT-MODE HEADER -->
      <header class="relative z-10 bg-[#09141e]/90 backdrop-blur-md border-b-2 border-surface-container-highest px-3 py-2.5 sm:px-6 sm:py-3 flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 sm:gap-3 min-w-0">
          ${renderIconButton({ icon: 'arrow_back', label: 'Back', id: 'bedtime-back-btn', className: 'w-11 h-11 rounded-2xl bg-[#0f2334] hover:bg-[#1a3850] text-slate-300 hover:text-white flex items-center justify-center border border-surface-container-highest active:scale-95 transition-all shrink-0', title: 'Back', iconClass: 'text-lg sm:text-xl' })}
          <div class="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <div class="w-10 h-10 rounded-xl bg-[#00d2d3]/15 border border-[#00d2d3]/30 flex items-center justify-center text-[#00d2d3] shrink-0" aria-hidden="true">
              ${renderIcon('bedtime', { className: 'text-xl', filled: true })}
            </div>
            <div class="min-w-0">
              <h1 class="font-headline font-black text-sm sm:text-base text-white tracking-wide truncate">
                Bedtime Stories
              </h1>
              <p class="text-[11px] font-bold text-slate-300 flex items-center gap-1.5 truncate">
                <span class="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full bg-[#00d2d3] animate-pulse shrink-0"></span>
                <span class="truncate">Companion: ${companion.fullNameHtml}</span>
              </p>
            </div>
          </div>
        </div>

        <div class="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <!-- Bedtime Lullaby Toggle -->
          ${renderToggleButton({
            id: 'toggle-story-lullaby-btn',
            pressed: Boolean(isLullabyOn),
            ariaLabel: isLullabyOn ? 'Lullaby Playing' : 'Play Lullaby',
            className: `px-3.5 sm:px-4 py-2 min-h-[44px] rounded-full border text-xs font-black flex items-center gap-1.5 transition-all active:scale-95 shrink-0 cursor-pointer ${
              isLullabyOn ? 'bg-[#00d2d3]/20 text-[#00d2d3] border-[#00d2d3]/50 animate-pulse' : 'bg-[#0f2334] text-slate-200 border-surface-container-highest hover:bg-[#1a3850]'
            }`,
            content: `
            ${renderIcon('music_note', { className: 'text-base text-[#00d2d3]' })}
            <span class="hidden sm:inline">${isLullabyOn ? 'Lullaby Playing' : 'Play Lullaby'}</span>
          `
          })}
        </div>
      </header>

      <!-- MAIN CONTENT VIEW ROUTING (Optimized for Phones & Tablets: pb-32 to clear fixed bottom navigation) -->
      <section aria-label="Bedtime Stories Content" class="relative z-10 flex-1 max-w-5xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 pb-32 sm:pb-36 flex flex-col justify-start">
        ${activeViewMode !== 'story' ? `
        <div class="flex justify-center mb-5 sm:mb-6">
          ${renderTabList({
            id: 'bedtime-view-tabs',
            ariaLabel: 'Bedtime Stories sections',
            className: 'inline-flex p-1.5 rounded-full bg-[#09141e] border-2 border-surface-container-highest shadow-md gap-1',
            items: [
              {
                id: 'bedtime-tab-routine',
                selected: activeViewMode === 'sanctuary',
                controls: 'bedtime-tabpanel-routine',
                dataAttrs: { 'data-bedtime-tab': 'routine' },
                className: `px-4 sm:px-6 py-2 min-h-[44px] rounded-full font-headline font-black text-xs sm:text-sm transition-all active:scale-95 cursor-pointer flex items-center justify-center ${
                  activeViewMode === 'sanctuary'
                    ? 'bg-[#00d2d3] text-[#050f18] shadow-[0_0_20px_-4px_rgba(0,210,211,0.4)]'
                    : 'text-slate-300 hover:text-white'
                }`,
                content: "Tonight's Routine"
              },
              {
                id: 'bedtime-tab-saved',
                selected: activeViewMode === 'bookshelf',
                controls: 'bedtime-tabpanel-saved',
                dataAttrs: { 'data-bedtime-tab': 'saved' },
                className: `px-4 sm:px-6 py-2 min-h-[44px] rounded-full font-headline font-black text-xs sm:text-sm transition-all active:scale-95 cursor-pointer flex items-center justify-center ${
                  activeViewMode === 'bookshelf'
                    ? 'bg-[#00d2d3] text-[#050f18] shadow-[0_0_20px_-4px_rgba(0,210,211,0.4)]'
                    : 'text-slate-300 hover:text-white'
                }`,
                content: `Saved Stories (${library.length})`
              }
            ]
          })}
        </div>
        ` : ''}
        ${activeViewMode === 'sanctuary' ? renderTabPanel({
          id: 'bedtime-tabpanel-routine',
          labelledBy: 'bedtime-tab-routine',
          content: renderSanctuaryHub(library, sanctuary, hero, pet, availableMorals)
        }) : ''}
        ${activeViewMode === 'story' ? renderStoryStage(session, pet, hero) : ''}
        ${activeViewMode === 'bookshelf' ? renderTabPanel({
          id: 'bedtime-tabpanel-saved',
          labelledBy: 'bedtime-tab-saved',
          content: renderBookshelfLibrary(library)
        }) : ''}
        
        <!-- IN-FLOW GENTLE NIGHT BANNER -->
        <div class="mt-6 mb-2 text-center text-xs text-slate-400 font-bold flex items-center justify-between px-2">
          <span class="flex items-center gap-1.5 text-[11px]">
            <span class="text-[#ffb961]">✨</span>
            <span>Hero Bedtime Routine • Bedtime Stories</span>
          </span>
          <button id="footer-goto-map-btn" class="touch-target-min py-1 text-[#00d2d3] hover:underline flex items-center gap-1 text-[11px] font-black cursor-pointer active:scale-95 transition-all min-h-[44px] px-2">
            <span>World Map</span>
            ${renderIcon('arrow_forward', { className: 'text-sm' })}
          </button>
        </div>
      </section>

    </div>
  `;
}

/**
 * Screen 1: Bedtime Sanctuary Hub Flow & Customizer
 * Chains evening habits: 1. Brush Teeth -> 2. Pajamas & Tidy -> 3. Storybook
 */
function renderSanctuaryHub(library, sanctuary, hero, pet, availableMorals) {
  const today = new Date().toDateString();
  const todaySnapshot = typeof store.getTodayTaskStatusSnapshot === 'function'
    ? store.getTodayTaskStatusSnapshot(hero?.id)
    : null;
  const isPajamasDone = typeof store.isPajamasCompletedToday === 'function'
    ? store.isPajamasCompletedToday(hero?.id, { snapshot: todaySnapshot })
    : sanctuary.pajamasCompletedDate === today;
  const isTeethDone = Boolean(
    hero.dentalHabits?.bedtimeBrushDate === today ||
    store.state.lastBrushedEvening === today ||
    (todaySnapshot
      ? todaySnapshot.getCompletionsToday('bedtime_brush').length > 0
      : store.getTaskCompletionsToday('bedtime_brush', hero.id).length > 0) ||
    hero.taskForest?.some(t => (t.id === 'teeth' || t.id === 'bedtime_brush' || t.id === 'brush_teeth_pm') && t.completed)
  );
  const sleepAliases = typeof store.getTaskAliasGroup === 'function'
    ? store.getTaskAliasGroup('sleep_on_time')
    : ['sleep_on_time', 'night_bedtime', 'wp_bedtime', 'bedtime_story', 'sleep'];
  const isSelectedHero = !hero?.id || hero.id === store.state?.selectedHero?.id;
  const isStoryDone = Boolean(
    (todaySnapshot && typeof todaySnapshot.getCompletionsToday === 'function'
      ? todaySnapshot.getCompletionsToday('bedtime_story').length > 0
      : (typeof store.getTaskCompletionsToday === 'function'
        ? store.getTaskCompletionsToday('bedtime_story', hero?.id).length > 0
        : false)) ||
    hero?.habitIslands?.some(h => sleepAliases.includes(h.id) && h.completed) ||
    (isSelectedHero && store.state?.habitIslands?.some(h => sleepAliases.includes(h.id) && h.completed)) ||
    hero?.taskForest?.some(t => sleepAliases.includes(t.id) && t.completed) ||
    (isSelectedHero && store.state?.taskForest?.some(t => sleepAliases.includes(t.id) && t.completed))
  );
  const narrationMode = sanctuary.narrationMode || 'rex';
  const selectedRealmId = sanctuary.selectedRealmId || 'space';
  const selectedMoralId = sanctuary.selectedMoralId || (availableMorals[0]?.id || 'brave_dark');

  return `
    <div class="flex flex-col gap-6 animate-fade-in text-left">
      
      <!-- HERO WELCOME BANNER (With Kid Avatar + Companion Badge, Never Raw Tokens) -->
      <div class="relative bg-linear-to-r from-[#091e2b] via-[#0f2d40] to-[#091e2b] border-2 border-[#00d2d3]/30 rounded-3xl p-4 sm:p-6 shadow-xl flex items-center gap-4">
        <div class="flex items-start sm:items-center gap-3.5 sm:gap-5 text-left w-full min-w-0">
          ${renderHeroWithPetBadge(hero, pet)}
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-[#00d2d3]/20 text-[#00d2d3] border border-[#00d2d3]/40">
                Evening Wind-Down
              </span>
              <span class="text-[11px] sm:text-xs text-slate-300 font-bold">• 4-5 Min Story</span>
            </div>
            <h2 class="font-headline font-black text-xl sm:text-2xl text-white mt-1 wrap-break-word">
              Good evening, ${escapeHtml(hero.name)}!
            </h2>
            <p class="text-xs sm:text-sm text-slate-300 max-w-xl mt-0.5 leading-relaxed">
              ${escapeHtml(pet.name)} is ready for bed! Complete your evening steps to start tonight's calming story.
            </p>
          </div>
        </div>
      </div>

      ${renderSheetRefreshBanner(hero)}

      <!-- 3-STEP EVENING WIND-DOWN PROGRESSION (Responsive: stacks neatly on phone, 3-cols on tablet) -->
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
        
        <!-- STEP 1: EVENING TOOTHBRUSH (Launches 2-Minute Brushing Routine) -->
        <div class="bg-[#09141e] border-2 ${isTeethDone ? 'border-primary-container/40 bg-[#081c15]' : 'border-[#ffb961]/40 shadow-[0_0_15px_rgba(255,185,97,0.12)]'} rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-3">
          <div class="flex items-start justify-between">
            <div class="w-10 h-10 rounded-xl bg-[#ffb961]/15 flex items-center justify-center text-[#ffb961] shadow-inner border border-[#ffb961]/30">
              ${renderIcon('dentistry', { className: 'text-xl' })}
            </div>
            <span class="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase ${
              isTeethDone ? 'bg-primary-container/20 text-primary-container border border-primary-container/30' : 'bg-[#ffb961]/20 text-[#ffb961] border border-[#ffb961]/30'
            }">
              ${isTeethDone ? 'Completed ✨' : 'Step 1'}
            </span>
          </div>
          <div>
            <h3 class="font-headline font-black text-sm text-white">Evening Toothbrush</h3>
            <p class="text-[11px] text-slate-300 mt-0.5 font-medium">2-Minute Evening Brush</p>
          </div>
          <button id="step-launch-toothbrush-btn" class="w-full py-2.5 sm:py-2 min-h-[44px] rounded-xl ${
            isTeethDone ? 'bg-[#0f2334] text-slate-300 hover:text-white' : 'bg-[#ffb961] hover:bg-[#ffc982] text-black font-black shadow-sm'
          } font-headline text-xs flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer">
            ${renderIcon(isTeethDone ? 'check_circle' : 'auto_awesome', { className: 'text-sm' })}
            <span>${isTeethDone ? 'Brushed Clean ✨' : 'Start 2-Min Brush'}</span>
          </button>
        </div>

        <!-- STEP 2: PAJAMAS & TIDY UP -->
        <div class="bg-[#09141e] border-2 ${isPajamasDone ? 'border-primary-container/40 bg-[#081c15]' : 'border-surface-container-highest'} rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-3">
          <div class="flex items-start justify-between">
            <div class="w-10 h-10 rounded-xl bg-[#0f2334] flex items-center justify-center text-xl">🧸</div>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
              isPajamasDone ? 'bg-primary-container/20 text-primary-container' : 'bg-[#00d2d3]/20 text-[#00d2d3]'
            }">
              ${isPajamasDone ? 'Completed ✨' : 'Step 2'}
            </span>
          </div>
          <div>
            <h3 class="font-headline font-black text-sm text-white">Pajamas & Tidy Up</h3>
            <p class="text-[11px] text-slate-300 mt-0.5">Tuck away toys & put on cozy pajamas</p>
          </div>
          <button id="step-complete-pajamas-btn" class="w-full py-2.5 sm:py-2 min-h-[44px] rounded-xl ${
            isPajamasDone ? 'bg-[#0f2334] text-slate-300' : 'bg-[#00d2d3] text-black font-black'
          } font-headline text-xs flex items-center justify-center gap-1 active:scale-95 transition-all">
            ${renderIcon(isPajamasDone ? 'verified' : 'touch_app', { className: 'text-sm' })}
            <span>${isPajamasDone ? 'Pajamas On (+15 🪙)' : 'Tidy & Put on Pajamas (+15 🪙)'}</span>
          </button>
        </div>

        <!-- STEP 3: TONIGHT'S STORY -->
        <div class="bg-[#09141e] border-2 ${isStoryDone ? 'border-primary-container/40 bg-[#081c15]' : 'border-[#ffb961]/40'} rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-3">
          <div class="flex items-start justify-between">
            <div class="w-10 h-10 rounded-xl bg-[#0f2334] flex items-center justify-center text-xl">📖</div>
            <span class="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase ${
              isStoryDone ? 'bg-primary-container/20 text-primary-container border border-primary-container/30' : 'bg-[#ffb961]/20 text-[#ffb961]'
            }">
              ${isStoryDone ? 'Completed ✨' : 'Step 3'}
            </span>
          </div>
          <div>
            <h3 class="font-headline font-black text-sm text-white">Tonight's Story</h3>
            <p class="text-[11px] text-slate-300 mt-0.5">4-Chapter calming story with ${escapeHtml(pet.name)}</p>
          </div>
          <button id="step-goto-customizer-btn" class="w-full py-2.5 sm:py-2 min-h-[44px] rounded-xl ${
            isStoryDone ? 'bg-[#0f2334] text-slate-300 hover:text-white' : 'bg-[#ffb961] text-black font-black'
          } font-headline text-xs flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer">
            ${isStoryDone ? `${renderIcon('check_circle', { className: 'text-sm' })}<span>Story Read</span>` : '<span>Choose Story Below ⬇️</span>'}
          </button>
        </div>

      </div>

      <!-- PARENT-GUIDED PROMPT CUSTOMIZER SECTION -->
      <div id="storybook-customizer-anchor" class="bg-[#09141e] border-2 border-surface-container-highest rounded-3xl p-4 sm:p-6 flex flex-col gap-5 sm:gap-6">
        
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-surface-container-highest pb-4">
          <div>
            <div class="flex items-center gap-2">
              <span class="text-xl">✨</span>
              <h3 class="font-headline font-black text-base sm:text-lg text-white">
                Tonight's Story Customizer
              </h3>
            </div>
            <p class="text-xs text-slate-300 mt-0.5">
              A cozy 4-chapter story with a fresh adventure each night.
            </p>
          </div>

          <!-- Dual Narration Toggle -->
          ${renderToggleGroup({
            ariaLabel: 'Story narration mode',
            className: 'flex items-center gap-1.5 bg-surface-container-lowest p-1.5 rounded-2xl border border-surface-container-highest self-start sm:self-auto flex-wrap',
            items: [
              {
                id: 'toggle-narration-rex',
                pressed: narrationMode === 'rex',
                className: `px-3 py-1.5 rounded-xl text-xs font-headline font-black flex items-center gap-1.5 transition-all min-h-[36px] ${
                  narrationMode === 'rex' ? 'bg-[#00d2d3] text-black' : 'text-slate-400 hover:text-white'
                }`,
                content: `<span>${getCompanionCopy(pet).emojiHtml}</span><span>${getCompanionCopy(pet).shortNameHtml} Narrates</span>`
              },
              {
                id: 'toggle-narration-parent',
                pressed: narrationMode === 'parent',
                className: `px-3 py-1.5 rounded-xl text-xs font-headline font-black flex items-center gap-1.5 transition-all min-h-[36px] ${
                  narrationMode === 'parent' ? 'bg-[#ffb961] text-black' : 'text-slate-400 hover:text-white'
                }`,
                content: '<span>📖</span><span>Parent Read Aloud</span>'
              }
            ]
          })}
        </div>

        <!-- DISMISSIBLE CONTINUING FROM SEQUEL BANNER -->
        ${(() => {
          const activeSequel = getActiveSequelForHero(hero?.id);
          if (!activeSequel) return '';
          const sequelLabel = activeSequel.realmName
            ? `${activeSequel.title} · ${activeSequel.realmName}`
            : activeSequel.title;
          return `
            <div id="continuation-banner" class="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-[#ffb961]/10 border-2 border-[#ffb961]/60" role="status">
              <div class="flex items-center gap-2.5 min-w-0">
                ${renderIcon('auto_stories', { className: 'text-lg text-[#ffb961] shrink-0' })}
                <p class="text-xs sm:text-sm text-slate-100 font-semibold truncate">
                  Continuing from: <span class="font-headline font-black text-[#ffb961]">${escapeHtml(sequelLabel)}</span>
                </p>
              </div>
              <button id="clear-sequel-banner-btn" type="button" aria-label="Clear continuing story"
                class="px-3.5 py-2 min-h-[44px] rounded-full text-xs font-headline font-black text-[#ffb961] hover:bg-[#ffb961]/20 active:scale-95 transition-all shrink-0 cursor-pointer">
                Clear
              </button>
            </div>
          `;
        })()}

        <!-- 1. REALM SELECTION (4 CANONICAL REALMS - 2x2 on Mobile, 4x1 on Desktop) -->
        <div>
          <label class="block text-xs font-headline font-black uppercase text-slate-300 tracking-wider mb-2.5">
            1. Select Fantasy Realm:
          </label>
          ${renderToggleGroup({
            ariaLabel: 'Fantasy realm',
            className: 'grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3',
            items: BEDTIME_REALMS.map((realm) => {
              const isSelected = realm.id === selectedRealmId;
              return {
                pressed: isSelected,
                dataAttrs: { 'data-select-realm': realm.id },
                className: `group text-left p-3 sm:p-4 rounded-2xl border-2 transition-all cursor-pointer relative overflow-hidden ${
                  isSelected
                    ? 'border-[#00d2d3] bg-[#0c2233] shadow-[0_0_20px_rgba(0,210,211,0.25)]'
                    : 'border-surface-container-highest bg-[#07131d] hover:border-slate-500'
                }`,
                content: `
                  <div class="flex items-center justify-between mb-2">
                    <span class="text-2xl">${realm.emoji}</span>
                    ${renderIcon(isSelected ? 'radio_button_checked' : 'radio_button_unchecked', { className: `text-sm ${isSelected ? 'text-[#00d2d3]' : 'text-muted-accessible'}` })}
                  </div>
                  <h4 class="font-headline font-black text-xs sm:text-sm text-white group-hover:text-[#00d2d3] transition-colors truncate">
                    ${realm.name}
                  </h4>
                  <p class="text-[10px] sm:text-[11px] text-slate-400 mt-0.5 line-clamp-2">
                    ${realm.subtitle}
                  </p>
                `
              };
            })
          })}
        </div>

        <!-- 2. 30-DAY NON-REPEATING MORAL WHEEL -->
        <div>
          <div class="flex items-center justify-between mb-2.5 flex-wrap gap-1">
            <label class="block text-xs font-headline font-black uppercase text-slate-300 tracking-wider">
              2. Today's Bedtime Moral & Growth Lesson:
            </label>
            <span class="text-[10px] sm:text-[11px] font-bold text-primary-container flex items-center gap-1">
              ${renderIcon('lock_clock', { className: 'text-xs' })}
              <span>30-Day Anti-Repetition Active</span>
            </span>
          </div>
          ${renderToggleGroup({
            ariaLabel: "Today's bedtime moral",
            className: 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 sm:gap-2.5',
            items: availableMorals.map((moral) => {
              const isChosen = moral.id === selectedMoralId;
              return {
                pressed: isChosen,
                dataAttrs: { 'data-select-moral': moral.id },
                className: `p-2.5 sm:p-3 rounded-2xl border-2 text-left transition-all cursor-pointer ${
                  isChosen
                    ? 'border-[#ffb961] bg-[#1a2318] shadow-md'
                    : 'border-surface-container-highest bg-[#07131d] hover:border-slate-500'
                }`,
                content: `
                  <div class="flex items-center justify-between mb-1.5">
                    <span class="text-xl">${moral.emoji}</span>
                    ${renderIcon(isChosen ? 'check_circle' : 'circle', { className: `text-xs ${isChosen ? 'text-[#ffb961]' : 'text-muted-accessible'}` })}
                  </div>
                  <h5 class="font-headline font-black text-xs text-white leading-tight truncate">
                    ${moral.name}
                  </h5>
                  <p class="text-[10px] text-slate-400 line-clamp-2 mt-1">
                    ${moral.tagline}
                  </p>
                `
              };
            })
          })}
        </div>

        <!-- 3+. RETURNING FRIENDS, TODAY'S ADVENTURES & CUSTOM BEDTIME WISH -->
        ${(() => {
          let nextStep = 3;
          const returningFriends = getHeroReturningFriends(hero?.id);
          const selectedFriendSet = new Set(getSelectedReturningFriends(hero?.id).map(f => f.name.toLowerCase()));
          const returningFriendsHtml = returningFriends.length ? (() => {
            const stepNum = nextStep++;
            return `
              <section aria-labelledby="returning-friends-heading">
                <div class="flex items-center justify-between mb-2.5 flex-wrap gap-1">
                  <label id="returning-friends-heading" class="block text-xs font-headline font-black uppercase text-slate-300 tracking-wider">
                    ${stepNum}. Returning Friends (Pick up to 2)
                  </label>
                  <span class="text-[10px] sm:text-[11px] font-bold text-slate-400">
                    Remembered from past bedtime stories
                  </span>
                </div>
                <div id="returning-friends-row" class="flex flex-wrap items-center gap-2.5">
                  ${returningFriends.map((friend) => {
                    const key = String(friend.name || '').trim().toLowerCase();
                    const isSelected = selectedFriendSet.has(key);
                    const detail = [friend.role, friend.trait].filter(Boolean).join(' · ');
                    const label = detail ? `${friend.name} (${detail})` : friend.name;
                    const chipClass = isSelected
                      ? 'border-[#00d2d3] bg-[#00d2d3]/15 text-[#ecfeff] shadow-[0_0_12px_rgba(0,210,211,0.18)]'
                      : 'border-slate-700 bg-[#07131d] text-slate-300 hover:border-slate-500 hover:text-white';
                    const badgeClass = isSelected
                      ? 'bg-[#00d2d3]/20 text-[#00d2d3]'
                      : 'bg-slate-800 text-slate-400';
                    return `
                      <button
                        type="button"
                        data-returning-friend="${escapeHtml(friend.name)}"
                        data-selected="${isSelected ? 'true' : 'false'}"
                        aria-pressed="${isSelected ? 'true' : 'false'}"
                        class="flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-full border-2 text-xs font-headline font-bold transition-all cursor-pointer active:scale-95 ${chipClass}"
                      >
                        <span class="w-4 h-4 rounded-full flex items-center justify-center text-[11px] font-black shrink-0 ${badgeClass}" aria-hidden="true">${isSelected ? '✓' : '+'}</span>
                        <span>${escapeHtml(label)}</span>
                      </button>
                    `;
                  }).join('')}
                </div>
              </section>
            `;
          })() : '';

          const adventureChips = buildTodayAdventureChips(hero?.id);
          const adventuresHtml = adventureChips.length ? (() => {
            const stepNum = nextStep++;
            return `
              <section aria-labelledby="todays-adventures-heading">
                <div class="flex items-center justify-between mb-2.5 flex-wrap gap-1">
                  <label id="todays-adventures-heading" class="block text-xs font-headline font-black uppercase text-slate-300 tracking-wider">
                    ${stepNum}. From Today's Adventures (Tap to Include)
                  </label>
                  <span class="text-[10px] sm:text-[11px] font-bold text-slate-400">
                    From today's wins
                  </span>
                </div>
                <div id="todays-adventure-chips" class="flex flex-wrap items-center gap-2.5">
                  ${adventureChips.map((chip) => {
                    const isSelected = !deselectedAdventureChips.has(adventureChipStateKey(hero?.id, chip.id));
                    const isAmber = chip.variant === 'amber';
                    const chipClass = isSelected
                      ? (isAmber
                        ? 'border-[#ffb961] bg-[#ffb961]/12 text-[#fef3c7] shadow-[0_0_12px_rgba(255,185,97,0.16)]'
                        : 'border-[#00d2d3] bg-[#00d2d3]/12 text-[#ecfeff] shadow-[0_0_12px_rgba(0,210,211,0.16)]')
                      : 'border-slate-700 bg-[#07131d] text-slate-400 hover:border-slate-500 hover:text-slate-200';
                    const badgeClass = isSelected
                      ? (isAmber
                        ? 'bg-[#ffb961]/20 text-[#ffb961]'
                        : 'bg-[#00d2d3]/20 text-[#00d2d3]')
                      : 'bg-slate-800 text-slate-400';
                    return `
                      <button
                        type="button"
                        data-adventure-chip="${escapeHtml(chip.id)}"
                        data-chip-kind="${escapeHtml(chip.kind)}"
                        data-selected="${isSelected ? 'true' : 'false'}"
                        aria-pressed="${isSelected ? 'true' : 'false'}"
                        class="flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-full border-2 text-xs font-headline font-bold transition-all cursor-pointer active:scale-95 ${chipClass}"
                      >
                        <span class="w-4 h-4 rounded-full flex items-center justify-center text-[11px] font-black shrink-0 ${badgeClass}" aria-hidden="true">${isSelected ? '✓' : '+'}</span>
                        <span>${escapeHtml(chip.label)}</span>
                      </button>
                    `;
                  }).join('')}
                </div>
              </section>
            `;
          })() : '';

          const wishStepNum = nextStep;
          const wishHtml = renderFormField({
            id: 'custom-bedtime-wish-input',
            label: `${wishStepNum}. Optional Bedtime Wish or Real-Life Detail:`,
            labelClass: 'block text-xs font-headline font-black uppercase text-slate-300 tracking-wider mb-1.5',
            controlHtml: `<div class="relative">
              <input
                id="custom-bedtime-wish-input"
                type="text"
                maxlength="90"
                placeholder="e.g. Mention their cozy blue blanket, a fun trip to the park, or a gentle goodnight..."
                value="${escapeHtml(sanctuary.customBedtimeWish || '')}"
                class="w-full px-4 py-3 min-h-[48px] rounded-2xl bg-surface-container-lowest border-2 border-surface-container-highest text-sm text-white placeholder-muted-accessible focus:border-[#00d2d3] transition-all"
              />
              <span class="absolute right-3.5 top-3.5 text-xs text-muted-accessible">✨</span>
            </div>`
          });

          return `${returningFriendsHtml}${adventuresHtml}${wishHtml}`;
        })()}

        <!-- LAUNCH BUTTON -->
        <button id="start-custom-story-btn" class="w-full py-3.5 sm:py-4 min-h-[52px] rounded-2xl bg-linear-to-r from-[#00d2d3] via-primary-container to-[#ffb961] text-surface-container-lowest font-headline font-black text-sm sm:text-base tracking-wide shadow-[0_6px_0_0_#050f18] active:translate-y-1 active:shadow-none transition-all flex items-center justify-center gap-2 cursor-pointer">
          ${renderIcon('auto_stories', { className: 'text-2xl' })}
          <span>LAUNCH 4-CHAPTER BEDTIME STORY (~4–5 MINS)</span>
        </button>
      </div>

    </div>
  `;
}

function renderStageIllustrationHtml(imageUrl, title) {
  const safeUrl = safeImageUrl(imageUrl, '');
  if (!safeUrl) return '';
  return `
          <!-- 3D Pixar / Claymation AI Illustration with Ken Burns Subtle Motion -->
          <div class="relative w-full h-full min-h-[220px] sm:min-h-[340px] md:min-h-[400px] flex items-center justify-center overflow-hidden rounded-3xl group bg-[#050f18] select-none">
            <img 
              id="active-chapter-illustration-img"
              src="${escapeHtml(safeUrl)}" 
              alt="${escapeHtml(title || 'Bedtime Illustration')}" 
              class="w-full h-full object-cover transition-transform duration-1000 ease-out group-hover:scale-105 pointer-events-none" 
            />
            <div class="absolute inset-0 bg-radial-[circle_at_center,_transparent_50%,_#09141e_100%] opacity-60 pointer-events-none"></div>
            <div class="absolute bottom-2.5 left-2.5 sm:bottom-3 sm:left-3 bg-[#09141e]/85 backdrop-blur-xs px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[9px] sm:text-[10px] font-bold text-[#00d2d3] border border-[#00d2d3]/40 flex items-center gap-1 shadow-md pointer-events-none">
              <span>🎨</span>
              <span>3D Storybook Art</span>
            </div>
          </div>
        `;
}

function renderDualSceneTogglePillHtml(currentAct, safeImageUrlB) {
  return `
          <div id="dual-scene-toggle-pill" class="absolute bottom-2.5 sm:bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-2 bg-[#09141e]/90 backdrop-blur-xs px-2 py-1.5 rounded-2xl border border-surface-container-highest shadow-lg z-10 max-w-[calc(100%-1rem)]">
            <button type="button" id="toggle-scene-a-btn" data-scene="scene_a" class="touch-target-kid relative z-10 px-3 py-1.5 rounded-xl text-[10px] sm:text-xs font-black transition-all inline-flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer ${
              (currentAct?.activeScene !== 'scene_b')
                ? 'bg-[#00d2d3] text-black shadow-sm'
                : 'text-slate-400 hover:text-white'
            }">
              <span>🌄</span>
              <span>Scene 1: Journey</span>
            </button>
            <button type="button" id="toggle-scene-b-btn" data-scene="scene_b" class="touch-target-kid relative z-10 px-3 py-1.5 rounded-xl text-[10px] sm:text-xs font-black transition-all inline-flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer ${
              (currentAct?.activeScene === 'scene_b')
                ? 'bg-[#ffb961] text-black shadow-sm'
                : 'text-slate-400 hover:text-white'
            }">
              <span>✨</span>
              <span>Scene 2: Climax</span>
              ${!safeImageUrlB ? '<span class="text-[9px] opacity-70 animate-pulse">(...)</span>' : ''}
            </button>
          </div>
        `;
}

function updateScenePillStyles(activeScene) {
  const btnA = document.getElementById('toggle-scene-a-btn');
  const btnB = document.getElementById('toggle-scene-b-btn');
  if (activeScene === 'scene_b') {
    btnA?.classList.remove('bg-[#00d2d3]', 'text-black', 'shadow-sm');
    btnA?.classList.add('text-slate-400');
    btnB?.classList.remove('text-slate-400');
    btnB?.classList.add('bg-[#ffb961]', 'text-black', 'shadow-sm');
  } else {
    btnB?.classList.remove('bg-[#ffb961]', 'text-black', 'shadow-sm');
    btnB?.classList.add('text-slate-400');
    btnA?.classList.remove('text-slate-400');
    btnA?.classList.add('bg-[#00d2d3]', 'text-black', 'shadow-sm');
  }
}

const SCENE_B_FALLBACK_MESSAGE = "Scene 2 couldn't load — still showing Scene 1";

function renderSceneBRecoveryBar(error) {
  if (!error) return '';
  const message = escapeHtml(error.message || SCENE_B_FALLBACK_MESSAGE);
  return `
      <div id="scene-b-error-banner" role="status" class="w-full rounded-2xl bg-[#09141e] border border-[#ffb961]/45 px-4 py-3 sm:px-5 flex flex-wrap items-center justify-between gap-3 shadow-md animate-fade-in">
        <div class="flex items-center gap-2.5 min-w-0">
          ${renderIcon('auto_awesome', { className: 'text-lg text-[#ffb961] shrink-0', filled: true })}
          <p class="font-body text-xs sm:text-sm text-slate-100 font-semibold">${message}</p>
        </div>
        <button type="button" id="scene-b-retry-btn" class="px-4 py-2 min-h-[44px] rounded-full bg-[#ffb961] hover:bg-[#ffc982] text-black font-headline font-black text-xs sm:text-sm transition-all active:scale-95 cursor-pointer disabled:opacity-60">
          Try Scene 2 again
        </button>
      </div>
  `;
}

function syncSceneBErrorSlot(session, actNumber) {
  const slot = document.getElementById('story-stage-scene-b-error-slot');
  if (!slot) return;
  const activeError = sceneBError && session && sceneBError.sessionId === session.id && sceneBError.actNumber === actNumber
    ? sceneBError
    : null;
  slot.innerHTML = renderSceneBRecoveryBar(activeError);
  if (activeError) {
    attachSceneBRetryListener();
  }
}

function clearSceneBError(session, actNumber) {
  if (!sceneBError) return;
  if (!session || (sceneBError.sessionId === session.id && sceneBError.actNumber === actNumber)) {
    sceneBError = null;
    syncSceneBErrorSlot(session, actNumber);
  }
}

async function requestSceneB() {
  if (sceneBLoading) return;
  const session = bedtimeStoryService.getActiveSession();
  if (!session || !session.acts) return;
  const currentActNumber = Math.max(1, Math.floor(safeNumber(session.actNumber, 1)));
  const currentAct = session.acts[currentActNumber - 1];
  if (!currentAct) return;

  const safeExistingB = safeImageUrl(currentAct.imageUrlB);
  if (safeExistingB) {
    currentAct.activeScene = 'scene_b';
    clearSceneBError(session, currentActNumber);
    const img = document.getElementById('active-chapter-illustration-img');
    if (img) img.src = safeExistingB;
    updateScenePillStyles('scene_b');
    return;
  }

  sceneBLoading = true;
  const reqGen = storyRequestGeneration;
  const expectedSessionId = session.id;
  const expectedActNumber = currentActNumber;
  const liveBtnB = document.getElementById('toggle-scene-b-btn');
  if (liveBtnB) liveBtnB.classList.add('animate-pulse');
  const retryBtn = document.getElementById('scene-b-retry-btn');
  if (retryBtn) {
    retryBtn.disabled = true;
    retryBtn.textContent = 'Checking Scene 2...';
  }

  let loadedSafeUrl = '';
  try {
    const res = await bedtimeIllustrationService.generateChapterIllustration({
      sessionId: session.id,
      chapterIndex: currentActNumber - 1,
      chapterNumber: currentActNumber,
      chapterTitle: currentAct.title,
      chapterText: currentAct.chapterText || currentAct.text,
      realmId: session.realmId,
      realmName: getBedtimeRealm(session.realmId)?.name || 'Starlight Woods',
      heroName: session.heroName,
      petName: session.petName,
      petArchetype: session?.childContext?.activePet?.archetype || 'dino',
      magicItem: session?.childContext?.gearAndChoices?.magicItem || 'Starlight Lantern',
      sceneType: 'scene_b',
      referenceImageUrls: bedtimeStoryService.storyReferenceImages(session, currentActNumber),
      ...bedtimeStoryService.scenePlanArgs(currentAct, 'scene_b')
    });
    const latestSession = bedtimeStoryService.getActiveSession();
    const isStillCurrent = reqGen === storyRequestGeneration &&
      latestSession?.id === expectedSessionId &&
      Math.max(1, Math.floor(safeNumber(latestSession?.actNumber, 1))) === expectedActNumber;
    if (!isStillCurrent) return;

    const safeUrl = res && res.imageUrl ? safeImageUrl(res.imageUrl, '') : '';
    if (safeUrl) {
      loadedSafeUrl = safeUrl;
      currentAct.imageUrlB = res.imageUrl;
      currentAct.activeScene = 'scene_b';
      clearSceneBError(session, expectedActNumber);
      const currentImg = document.getElementById('active-chapter-illustration-img');
      if (currentImg) {
        currentImg.src = safeUrl;
      }
      updateScenePillStyles('scene_b');
    } else {
      currentAct.activeScene = 'scene_a';
      updateScenePillStyles('scene_a');
      sceneBError = {
        sessionId: expectedSessionId,
        actNumber: expectedActNumber,
        message: SCENE_B_FALLBACK_MESSAGE
      };
      syncSceneBErrorSlot(session, expectedActNumber);
      announceStatus(SCENE_B_FALLBACK_MESSAGE, { politeness: 'polite' });
    }
  } catch (err) {
    console.warn('Scene B on-demand fetch note:', err);
    const latestSession = bedtimeStoryService.getActiveSession();
    const isStillCurrent = reqGen === storyRequestGeneration &&
      latestSession?.id === expectedSessionId &&
      Math.max(1, Math.floor(safeNumber(latestSession?.actNumber, 1))) === expectedActNumber;
    if (isStillCurrent) {
      currentAct.activeScene = 'scene_a';
      updateScenePillStyles('scene_a');
      sceneBError = {
        sessionId: expectedSessionId,
        actNumber: expectedActNumber,
        message: SCENE_B_FALLBACK_MESSAGE
      };
      syncSceneBErrorSlot(session, expectedActNumber);
      announceStatus(SCENE_B_FALLBACK_MESSAGE, { politeness: 'polite' });
    }
  } finally {
    sceneBLoading = false;
    const latestBtnB = document.getElementById('toggle-scene-b-btn');
    if (latestBtnB) {
      latestBtnB.classList.remove('animate-pulse');
      latestBtnB.innerHTML = '<span>✨</span><span>Scene 2: Climax</span>';
    }
    const latestSession = bedtimeStoryService.getActiveSession();
    const isStillCurrent = reqGen === storyRequestGeneration &&
      latestSession?.id === expectedSessionId &&
      Math.max(1, Math.floor(safeNumber(latestSession?.actNumber, 1))) === expectedActNumber;
    if (isStillCurrent) {
      updateScenePillStyles(loadedSafeUrl ? 'scene_b' : (currentAct.activeScene || 'scene_a'));
    }
  }
}

function attachSceneBRetryListener() {
  const retryBtn = document.getElementById('scene-b-retry-btn');
  if (retryBtn && retryBtn.dataset?.sceneRetryBound !== '1') {
    if (retryBtn.dataset) retryBtn.dataset.sceneRetryBound = '1';
    retryBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      Sound.tap();
      await requestSceneB();
    });
  }
}

function attachDualSceneToggleListeners() {
  const btnA = document.getElementById('toggle-scene-a-btn');
  if (btnA && btnA.dataset?.sceneBound !== '1') {
    if (btnA.dataset) btnA.dataset.sceneBound = '1';
    btnA.addEventListener('click', (e) => {
      e.stopPropagation();
      Sound.tap();
      const session = bedtimeStoryService.getActiveSession();
      if (session && session.acts) {
        const currentAct = session.acts[session.actNumber - 1];
        if (currentAct) {
          currentAct.activeScene = 'scene_a';
          const img = document.getElementById('active-chapter-illustration-img');
          if (img && currentAct.imageUrl) {
            img.src = safeImageUrl(currentAct.imageUrl, '');
          }
          updateScenePillStyles('scene_a');
        }
      }
    });
  }

  const btnB = document.getElementById('toggle-scene-b-btn');
  if (btnB && btnB.dataset?.sceneBound !== '1') {
    if (btnB.dataset) btnB.dataset.sceneBound = '1';
    btnB.addEventListener('click', async (e) => {
      e.stopPropagation();
      Sound.tap();
      await requestSceneB();
    });
  }

  attachSceneBRetryListener();
}

function hydrateStageIllustration(currentAct, rawImageUrl) {
  const safeUrl = safeImageUrl(rawImageUrl, '');
  if (!safeUrl) return false;
  const existingImg = document.getElementById('active-chapter-illustration-img');
  if (existingImg) {
    existingImg.src = safeUrl;
  } else {
    const visualSlot = document.getElementById('story-stage-visual-slot');
    if (visualSlot) {
      visualSlot.innerHTML = renderStageIllustrationHtml(safeUrl, currentAct?.title);
    }
  }
  const pillSlot = document.getElementById('story-stage-pill-slot');
  if (pillSlot && !document.getElementById('dual-scene-toggle-pill')) {
    pillSlot.innerHTML = renderDualSceneTogglePillHtml(currentAct, safeImageUrl(currentAct?.imageUrlB));
    attachDualSceneToggleListeners();
  }
  return true;
}

/**
 * Screen 2: 4-Chapter Interactive Storybook Cinema
 */
function renderStoryStage(session, pet, hero) {
  if (session && session.heroId && hero?.id && session.heroId !== hero.id) {
    return '';
  }
  if (!session) {
    if (isGeneratingScene) {
      const petName = getCompanionCopy(pet).fullNameHtml;
      return `
        <div id="story-launch-loading-card" role="status" class="bg-[#09141e] border-2 border-surface-container-highest rounded-3xl p-8 sm:p-12 flex flex-col items-center justify-center text-center gap-4 min-h-[320px] shadow-xl animate-fade-in">
          <div class="w-14 h-14 rounded-full border-4 border-[#00d2d3] border-t-transparent animate-spin" aria-hidden="true"></div>
          <div class="space-y-1.5 max-w-md">
            <h2 class="font-headline font-black text-base sm:text-lg text-white">
              ${petName} is opening tonight’s storybook...
            </h2>
            <p class="text-xs sm:text-sm text-slate-300 font-semibold leading-relaxed">
              Gathering starlight and painting Chapter 1. Take one slow, cozy breath while the page unfolds.
            </p>
          </div>
        </div>
      `;
    }
    if (storyError) {
      return `
        <div class="flex flex-col gap-4 animate-fade-in text-left">
          ${renderStoryRecoveryBanner(storyError)}
        </div>
      `;
    }
    return `
      <div class="bg-[#09141e] border-2 border-surface-container-highest rounded-3xl p-8 text-center flex flex-col items-center gap-3 animate-fade-in">
        ${renderIcon('bedtime', { className: 'text-3xl text-[#00d2d3]' })}
        <p class="font-body text-sm text-slate-200 font-semibold">No bedtime chapter is open right now.</p>
        <button type="button" id="story-error-back-btn" class="px-4 py-2.5 min-h-[44px] rounded-xl bg-[#0f2334] hover:bg-[#1a3850] text-slate-100 border border-surface-container-highest font-headline font-black text-xs sm:text-sm active:scale-95 transition-all cursor-pointer">
          Back to Bedtime
        </button>
      </div>
    `;
  }
  const currentActNumber = Math.max(1, Math.floor(safeNumber(session.actNumber, 1)));
  const currentAct = (session.acts && session.acts[currentActNumber - 1]) || (session.acts && session.acts[0]) || {};
  const totalActs = 4; // Canonical 4-chapter narrative arc
  const isLastAct = currentActNumber >= totalActs || Boolean(session.completed);
  const isParentMode = session.narrationMode === 'parent';
  const showAutoAdvancePill = Boolean(autoAdvanceActive && !isParentMode);
  const sanctuary = store.getBedtimeSanctuaryState();
  const isAutoRead = sanctuary.autoReadMode !== false;
  const autoAdvanceState = bedtimeStoryService.getAutoAdvanceState ? bedtimeStoryService.getAutoAdvanceState() : null;
  const timerMode = store.getTimerMode?.() || store.getParentSetting?.('timerMode') || 'standard';
  const isAutoAdvanceOff = timerMode === 'off' || autoAdvanceState?.disabled;
  const displayAutoAdvanceSec = autoAdvanceState?.active
    ? autoAdvanceState.remainingSeconds
    : autoAdvanceSeconds;
  const isAutoAdvancePaused = Boolean(autoAdvanceState?.paused);
  const safeImageUrlA = safeImageUrl(currentAct.imageUrl);
  const safeImageUrlB = safeImageUrl(currentAct.imageUrlB);
  const activeIllustrationUrl = (currentAct.activeScene === 'scene_b' && safeImageUrlB)
    ? safeImageUrlB
    : (safeImageUrlA || safeImageUrlB);

  return `
    <div class="flex flex-col gap-4 animate-fade-in text-left">
      
      <!-- CHAPTER PROGRESS HEADER (Responsive) -->
      <div class="flex flex-wrap items-center justify-between bg-[#09141e] px-3.5 py-2 sm:px-4 sm:py-2.5 rounded-2xl border border-surface-container-highest gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <span class="text-xl shrink-0">${escapeHtml(session.realmEmoji || '📖')}</span>
          <div class="min-w-0">
            <h3 class="font-headline font-black text-xs text-white truncate">
              ${escapeHtml(session.realmName || '')} • Chapter ${currentActNumber} of ${totalActs}
            </h3>
            <p class="text-[10px] text-slate-400 font-bold truncate">
              Moral: ${escapeHtml(session.moralName || 'Bravery & Sleep')}
            </p>
          </div>
        </div>

        <!-- Progress Dots & Auto-Read / Auto-Advance Badge -->
        <div class="flex flex-wrap items-center gap-2">
          <!-- Hands-Free Auto-Read Mode Toggle Button -->
          ${renderToggleButton({
            id: 'toggle-autoread-btn',
            pressed: isAutoRead,
            title: 'Toggle Hands-Free Auto-Read All 4 Chapters',
            className: `px-2.5 py-1 sm:px-3 sm:py-1.5 min-h-[44px] rounded-xl border text-[10px] sm:text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer ${
              isAutoRead
                ? 'bg-[#00d2d3]/20 text-[#00d2d3] border-[#00d2d3]/60 shadow-[0_0_10px_rgba(0,210,211,0.25)]'
                : 'bg-[#0f2334] text-slate-400 border-surface-container-highest hover:text-white'
            }`,
            content: `
            ${renderIcon('auto_mode', { className: 'text-xs sm:text-sm' })}
            <span class="hidden xs:inline">${isAutoRead ? 'Auto-Read: ON' : 'Auto-Read: OFF'}</span>
            <span class="xs:hidden">${isAutoRead ? 'Auto: ON' : 'Auto: OFF'}</span>
          `
          })}

          <div class="flex items-center gap-1 sm:gap-1.5">
            ${Array.from({ length: totalActs }, (_, i) => i + 1).map(step => `
              <div class="w-2 sm:w-2.5 h-2 sm:h-2.5 rounded-full transition-all ${
                step === currentActNumber
                  ? 'bg-[#00d2d3] scale-125 shadow-[0_0_8px_#00d2d3]'
                  : step < currentActNumber
                    ? 'bg-primary-container'
                    : 'bg-surface-container-highest'
              }"></div>
            `).join('')}
          </div>

          <!-- Sleep Auto-Advance Indicator & Inline Timing Controls -->
          ${!isAutoAdvanceOff ? `
            <div id="autoadvance-pill" style="display: ${showAutoAdvancePill ? 'flex' : 'none'};" class="${showAutoAdvancePill ? 'flex' : 'hidden'} px-2.5 py-1.5 rounded-xl bg-surface-container-lowest border border-surface-container-highest text-[10px] sm:text-xs font-black text-[#ffb961] flex-wrap items-center gap-1.5">
              ${renderIcon('timelapse', { id: 'autoadvance-spin-icon', className: `text-xs ${isAutoAdvancePaused ? '' : 'animate-spin'}` })}
              <span id="autoadvance-text" class="hidden xs:inline">${isAutoAdvancePaused ? `Paused (${displayAutoAdvanceSec}s)` : `Auto-Advance (${displayAutoAdvanceSec}s)`}</span>
              <span id="autoadvance-text-short" class="xs:hidden">${isAutoAdvancePaused ? `Paused ${displayAutoAdvanceSec}s` : `${displayAutoAdvanceSec}s`}</span>
              ${renderTimingControls({
                id: 'bedtime-autoadvance-controls',
                className: 'flex items-center gap-1.5',
                ariaLabel: 'Bedtime story auto-advance timer controls',
                paused: isAutoAdvancePaused,
                pauseId: 'bedtime-autoadvance-pause-btn',
                pauseLabel: 'Pause',
                resumeLabel: 'Resume',
                extendId: 'bedtime-autoadvance-extend-btn',
                extendLabel: '+30s',
                extendDisabled: autoAdvanceState ? !autoAdvanceState.canExtend && autoAdvanceState.active : false,
                statusId: 'bedtime-autoadvance-status',
                pauseClassName: 'min-h-[44px] min-w-[44px] px-2.5 py-1.5 rounded-xl bg-[#0f2334] hover:bg-[#1a3850] text-white border border-tertiary/70 text-[11px] font-headline font-black flex items-center justify-center gap-1 active:scale-95 transition-all focus-visible:ring-2 focus-visible:ring-tertiary cursor-pointer',
                extendClassName: 'min-h-[44px] min-w-[44px] px-2.5 py-1.5 rounded-xl bg-[#0f2334] hover:bg-[#1a3850] text-white border border-tertiary/70 text-[11px] font-headline font-black flex items-center justify-center gap-1 active:scale-95 transition-all disabled:opacity-45 disabled:cursor-not-allowed focus-visible:ring-2 focus-visible:ring-tertiary cursor-pointer',
                iconClassName: 'text-tertiary text-sm shrink-0'
              })}
            </div>
          ` : ''}
        </div>
      </div>

      <!-- Hands-Free Auto-Read Active Banner -->
      ${isAutoRead ? `
        <div class="bg-[#0e2634]/90 border border-[#00d2d3]/40 px-3 py-1.5 rounded-xl flex items-center justify-between text-[11px] font-bold text-[#00d2d3] animate-fade-in">
          <span class="flex items-center gap-1.5">
            ${renderIcon('headphones', { className: 'text-xs' })}
            <span>Hands-Free Auto-Read Mode: Relax and listen as all 4 chapters unfold seamlessly.</span>
          </span>
          <span class="text-[10px] text-[#ffb961] font-mono">Auto-Play</span>
        </div>
      ` : ''}

      <!-- INTERACTIVE AI ILLUSTRATION STAGE -->
      <div id="interactive-illustration-container" class="interactive-card relative bg-surface-container-lowest rounded-3xl sm:rounded-4xl border-3 sm:border-4 border-surface-container-highest shadow-[0_12px_0_0_#030910] min-h-[220px] sm:min-h-[340px] md:min-h-[400px] max-h-[48vh] overflow-hidden flex items-center justify-center transition-all cursor-pointer" title="Tap stars or scenery for gentle lullaby chimes!">
        <button type="button" id="interactive-illustration-trigger" class="stretched-action btn-reset w-0 h-0 shrink-0" aria-label="Tap stars or scenery for gentle lullaby chimes">
          <span class="sr-only">Tap stars or scenery for gentle lullaby chimes</span>
        </button>
        
        <div id="story-stage-visual-slot" class="w-full h-full flex items-center justify-center">
        ${activeIllustrationUrl ? renderStageIllustrationHtml(activeIllustrationUrl, currentAct.title) : `
          <div class="w-full h-full flex items-center justify-center select-none pointer-events-auto">
            ${renderSafeSvgFallback(currentAct.svgArt, currentAct.title || 'Bedtime Illustration', '<div class="text-muted-accessible">Starlight scene loading...</div>', { realmId: session.realmId, chapterNumber: currentActNumber })}
          </div>
        `}
        </div>

        <!-- Dual Scene Toggle: Scene 1 (Journey) vs Scene 2 (Climax) -->
        <div id="story-stage-pill-slot" class="contents">
        ${activeIllustrationUrl ? renderDualSceneTogglePillHtml(currentAct, safeImageUrlB) : ''}
        </div>

        <!-- Tap-To-Chime Hint Overlay -->
        <div class="absolute top-2.5 left-2.5 sm:top-3 sm:left-3 bg-[#09141e]/85 backdrop-blur-xs px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[9px] sm:text-[10px] font-bold text-[#00d2d3] border border-[#00d2d3]/30 pointer-events-none flex items-center gap-1">
          <span>✨</span>
          <span>Tap for chimes!</span>
        </div>

        <!-- Narration Mode Watermark -->
        <div class="absolute top-2.5 right-2.5 sm:top-3 sm:right-3 bg-[#09141e]/85 backdrop-blur-xs px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[9px] sm:text-[10px] font-bold text-[#ffb961] border border-[#ffb961]/30 pointer-events-none flex items-center gap-1">
          <span>${isParentMode ? '📖 Parent Mode' : `${getCompanionCopy(pet).emojiHtml} ${getCompanionCopy(pet).fullNameHtml} Narrating`}</span>
        </div>

        ${isGeneratingScene ? `
          <div class="absolute inset-0 bg-surface-container-lowest/85 backdrop-blur-xs flex flex-col items-center justify-center gap-3 z-20">
            <div class="w-12 h-12 rounded-full border-4 border-[#00d2d3] border-t-transparent animate-spin"></div>
            <p class="font-headline font-black text-sm text-[#00d2d3] animate-pulse">
              ${getCompanionCopy(pet).shortNameHtml} is whispering Chapter ${currentActNumber}...
            </p>
          </div>
        ` : ''}

      </div>

      <div id="story-stage-scene-b-error-slot">
        ${sceneBError && sceneBError.sessionId === session.id && sceneBError.actNumber === currentActNumber ? renderSceneBRecoveryBar(sceneBError) : ''}
      </div>

      ${storyError ? renderStoryRecoveryBanner(storyError, pet) : ''}

      <!-- STORY NARRATIVE & CONTROLS CARD -->
      <div class="bg-[#09141e] border-2 border-surface-container-highest rounded-3xl p-4 sm:p-6 text-left flex flex-col gap-3.5 sm:gap-4">
        
        <div>
          <div class="flex items-center justify-between mb-1.5">
            <span class="text-xs font-black uppercase text-[#00d2d3] tracking-wider">
              ${escapeHtml(currentAct.title || `Chapter ${currentActNumber}`)}
            </span>
            <button id="story-replay-voice-btn" class="text-xs text-slate-400 hover:text-white flex items-center gap-1 min-h-[36px] px-2 py-1 rounded-lg hover:bg-[#0f2334] transition-all cursor-pointer" title="Read Aloud Again">
              ${renderIcon('volume_up', { className: 'text-sm' })}
              <span>Replay Voice</span>
            </button>
          </div>
          
          <div data-story-words>${renderStoryBlocks(currentAct)}</div>
        </div>

        <!-- SLUMBER CONTROLS & MANUAL TURN PAGE -->
        ${!isLastAct ? `
          <div class="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2">
            <div class="flex items-center gap-2 text-xs text-slate-400">
              ${renderIcon('bedtime', { className: 'text-sm text-[#00d2d3] animate-pulse' })}
              <span>Gentle Slumber Pacing • Page advances after chapter narration</span>
            </div>
            
            <!-- Manual Turn Page Button -->
            <button id="story-manual-turn-page-btn" class="w-full sm:w-auto px-6 py-3 min-h-[48px] rounded-xl bg-[#0f2334] hover:bg-[#1a3850] text-[#00d2d3] border border-[#00d2d3]/40 font-headline font-black text-sm flex items-center justify-center gap-2 active:scale-95 transition-all cursor-pointer shadow-md">
              <span>Turn Page ➡️</span>
            </button>
          </div>
        ` : `
          <!-- CHAPTER 4 SLUMBER CONCLUSION & STAMPED STICKER -->
          <div class="bg-linear-to-r from-[#081c15] via-[#0b241c] to-[#0f2334] p-4 sm:p-5 rounded-2xl border-2 border-primary-container/40 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-left">
            <div class="flex items-center gap-3">
              <div class="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-surface-container-lowest border-2 border-[#ffb961] flex items-center justify-center text-2xl sm:text-3xl shadow-[0_0_15px_rgba(255,185,97,0.4)] shrink-0 animate-bounce">
                ${escapeHtml(session.constellationStickerEmoji || '✨')}
              </div>
              <div>
                <span class="text-[10px] font-black uppercase text-primary-container flex items-center gap-1">
                  ${renderIcon('verified', { className: 'text-xs' })}
                  <span>Bedtime Slumber Complete!</span>
                </span>
                <h4 class="font-headline font-black text-xs sm:text-sm text-white">
                  Earned ${escapeHtml(session.constellationStickerName || 'Starlight Star')}! +30 Coins 🪙 +20 XP ⭐
                </h4>
                <p class="text-[10px] sm:text-[11px] text-slate-400 mt-0.5">
                  Ambient lullaby looping... Sweet dreams under the stars.
                </p>
              </div>
            </div>

            <div class="flex items-center gap-2 w-full sm:w-auto">
              <button id="story-save-bookshelf-btn" class="flex-1 sm:flex-none px-4 py-3 min-h-[44px] rounded-xl bg-[#ffb961] text-black font-headline font-black text-xs flex items-center justify-center gap-1.5 active:scale-95 transition-all shadow-md cursor-pointer">
                ${renderIcon('bookmark', { className: 'text-sm' })}
                <span>Save to Bookshelf</span>
              </button>
              <button id="story-finish-return-btn" class="flex-1 sm:flex-none px-4 py-3 min-h-[44px] rounded-xl bg-[#0f2334] hover:bg-[#1a3850] text-slate-200 border border-surface-container-highest font-headline font-black text-xs flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer">
                <span>Close</span>
              </button>
            </div>
          </div>
        `}

      </div>

    </div>
  `;
}

/**
 * Screen 3: Bookshelf Library View & Saved Chapter Reader
 */
function renderBookshelfLibrary(library) {
  if (readingSavedStory) {
    const chapters = savedStoryChapters(readingSavedStory);
    const act = chapters[currentSavedActIndex] || chapters[0] || {};
    const safeSavedActImageUrl = safeImageUrl(act.imageUrl);
    return `
      <div class="flex flex-col gap-5 animate-fade-in text-left">
        <div class="flex items-center justify-between bg-[#09141e] p-3 rounded-2xl border border-surface-container-highest">
          <button id="close-reading-saved-btn" class="touch-target-min py-1 text-xs text-[#00d2d3] font-black flex items-center gap-1">
            ${renderIcon('arrow_back', { className: 'text-sm' })}
            <span>Back to Bookshelf</span>
          </button>
          <span class="font-headline font-black text-xs text-white truncate max-w-xs">
            ${escapeHtml(readingSavedStory.title)} (Ch ${currentSavedActIndex + 1} of ${chapters.length})
          </span>
          <div class="flex items-center gap-1.5">
            <button type="button" id="saved-story-prev-act" aria-label="Previous chapter" class="w-8 h-8 rounded-lg bg-[#0f2334] text-white flex items-center justify-center disabled:opacity-30" ${currentSavedActIndex === 0 ? 'disabled' : ''}>
              ${renderIcon('chevron_left', { className: 'text-base' })}
            </button>
            <button type="button" id="saved-story-next-act" aria-label="Next chapter" class="w-8 h-8 rounded-lg bg-[#0f2334] text-white flex items-center justify-center disabled:opacity-30" ${currentSavedActIndex >= chapters.length - 1 ? 'disabled' : ''}>
              ${renderIcon('chevron_right', { className: 'text-base' })}
            </button>
          </div>
        </div>

        <div class="relative bg-surface-container-lowest rounded-3xl sm:rounded-4xl border-4 border-surface-container-highest shadow-[0_16px_0_0_#030910] min-h-[300px] overflow-hidden flex items-center justify-center">
          ${safeSavedActImageUrl ? `
            <div class="relative w-full h-full min-h-[300px] max-h-[50vh] flex items-center justify-center bg-[#050f18] group">
              <img src="${escapeHtml(safeSavedActImageUrl)}" alt="${escapeHtml(act.title || 'Saved Story Chapter')}" class="w-full h-full object-cover select-none" />
              <div class="absolute inset-0 bg-radial-[circle_at_center,_transparent_50%,_#09141e_100%] opacity-50 pointer-events-none"></div>
              <div class="absolute bottom-3 left-3 bg-[#09141e]/85 backdrop-blur-xs px-2.5 py-1 rounded-full text-[10px] font-bold text-[#00d2d3] border border-[#00d2d3]/40 flex items-center gap-1 shadow-md">
                <span>🎨</span><span>3D Storybook Art</span>
              </div>
            </div>
          ` : renderSafeSvgFallback(act.svgArt, act.title || 'Saved Story Chapter', '<div class="text-muted-accessible">Starlight scene loading...</div>', { realmId: readingSavedStory.realmId, chapterNumber: currentSavedActIndex + 1 })}
        </div>

        <div class="bg-[#09141e] border-2 border-surface-container-highest rounded-3xl p-5 text-left flex flex-col gap-3">
          <div class="flex items-center justify-between">
            <h3 class="font-headline font-black text-base text-white">${escapeHtml(act.title || `Chapter ${currentSavedActIndex + 1}`)}</h3>
            ${renderToggleButton({
              pressed: Boolean(readingSavedStory.isFavorite),
              dataAttrs: { 'data-toggle-fav': readingSavedStory.id },
              ariaLabel: readingSavedStory.isFavorite
                ? `Remove ${readingSavedStory.title || 'story'} from favorites`
                : `Add ${readingSavedStory.title || 'story'} to favorites`,
              className: `text-sm ${readingSavedStory.isFavorite ? 'text-[#ffb961]' : 'text-muted-accessible'}`,
              content: readingSavedStory.isFavorite ? '★ Favorited' : '☆ Favorite'
            })}
          </div>
          <div data-story-words>${renderStoryBlocks(act)}</div>
          ${act.childChoice ? `
            <div class="bg-[#0f2334] px-3 py-1.5 rounded-xl border border-[#00d2d3]/30 text-xs text-[#ffb961] font-bold">
              ★ Hero Choice: "${escapeHtml(act.childChoice)}"
            </div>
          ` : ''}
          <div class="flex flex-wrap items-center gap-2 pt-2">
            <button id="saved-act-read-aloud-btn" type="button" class="px-4 py-2 min-h-[44px] rounded-xl bg-[#00d2d3] text-black font-headline font-black text-xs flex items-center gap-1.5 active:scale-95 cursor-pointer">
              ${renderIcon('volume_up', { className: 'text-sm' })}
              <span>${getCompanionCopy(resolveActiveStoryPet()).shortNameHtml} Read Aloud</span>
            </button>
            <button id="saved-story-continue-btn" type="button" data-continue-saved-story="${escapeHtml(readingSavedStory.id)}"
              aria-label="Continue Story: ${escapeHtml(readingSavedStory.title || 'Saved Story')}"
              class="px-4 py-2 min-h-[44px] rounded-xl bg-[#ffb961] hover:bg-[#ffc982] text-black font-headline font-black text-xs flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer">
              ${renderIcon('auto_stories', { className: 'text-sm' })}
              <span>Continue Story</span>
            </button>
          </div>
        </div>
      </div>
    `;
  }

  const filteredLibrary = activeBookshelfFilter === 'favorites' 
    ? library.filter(s => s.isFavorite) 
    : library;

  return `
    <div class="flex flex-col gap-6 animate-fade-in text-left">
      <div class="flex flex-col gap-3">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 class="font-headline font-black text-xl text-white">Saved Stories Album</h2>
            <p class="text-xs text-slate-400 font-semibold">Replay completed bedtime stories with ${getCompanionCopy(resolveActiveStoryPet()).shortNameHtml} or Parent Read Aloud!</p>
          </div>
          
          <div class="flex flex-wrap items-center gap-2">
            <!-- Filter Tabs -->
            ${renderToggleGroup({
              ariaLabel: 'Filter bedtime bookshelf',
              className: 'bg-[#09141e] p-1 rounded-xl border border-surface-container-highest flex items-center gap-1',
              items: [
                {
                  id: 'filter-bookshelf-all',
                  pressed: activeBookshelfFilter === 'all',
                  className: `px-3 py-1.5 min-h-[44px] rounded-lg text-xs font-bold ${
                    activeBookshelfFilter === 'all' ? 'bg-[#00d2d3] text-black' : 'text-slate-400'
                  }`,
                  content: `All (${library.length})`
                },
                {
                  id: 'filter-bookshelf-favs',
                  pressed: activeBookshelfFilter === 'favorites',
                  className: `px-3 py-1.5 min-h-[44px] rounded-lg text-xs font-bold ${
                    activeBookshelfFilter === 'favorites' ? 'bg-[#ffb961] text-black' : 'text-slate-400'
                  }`,
                  content: 'Favorites ⭐'
                }
              ]
            })}

            <button id="bookshelf-new-adventure-btn" type="button" class="px-3.5 py-2 min-h-[44px] rounded-xl bg-primary-container text-black font-headline font-black text-xs flex items-center gap-1.5 active:scale-95 shadow-sm cursor-pointer">
              ${renderIcon('add', { className: 'text-sm' })}
              <span>New Story</span>
            </button>
          </div>
        </div>

        <!-- Secondary Action: StoryWeaver Picture Books -->
        <div class="bg-[#09141e] border border-surface-container-highest rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div class="min-w-0">
            <p class="font-headline font-black text-xs sm:text-sm text-white">Looking for free illustrated picture books?</p>
            <p class="text-[11px] text-slate-400 font-semibold">Browse the Picture Book Library. Books open on StoryWeaver in a new tab.</p>
          </div>
          <button id="bookshelf-open-picture-books-btn" type="button" class="w-full sm:w-auto px-4 py-2.5 min-h-[44px] rounded-xl bg-[#0f2334] hover:bg-[#1a3850] border border-[#00d2d3]/40 text-[#00d2d3] font-headline font-black text-xs flex items-center justify-center gap-2 active:scale-95 transition-all shrink-0 cursor-pointer">
            ${renderIcon('local_library', { className: 'text-base' })}
            <span>More Picture Books on StoryWeaver</span>
            ${renderIcon('open_in_new', { className: 'text-sm' })}
          </button>
        </div>
      </div>

      ${filteredLibrary.length === 0 ? `
        <div class="bg-[#09141e] rounded-3xl p-10 border-2 border-surface-container-highest text-center flex flex-col items-center gap-3">
          <span class="text-5xl">📚</span>
          <h3 class="font-headline font-black text-lg text-white">No Stories Found</h3>
          <p class="text-xs text-slate-400 max-w-sm">
            ${activeBookshelfFilter === 'favorites' ? 'You have not favorited any bedtime stories yet!' : 'Complete your first bedtime adventure to store your illustrated storybook here!'}
          </p>
          <button id="empty-bookshelf-start-btn" class="mt-2 px-5 py-2.5 rounded-xl bg-[#00d2d3] text-black font-headline font-black text-xs shadow-sm active:scale-95">
            Start a Bedtime Story
          </button>
        </div>
      ` : `
        <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
          ${filteredLibrary.map((story) => {
            const formattedDate = new Date(story.savedAt || story.createdAt || Date.now()).toLocaleDateString();
            const sticker = CONSTELLATION_STICKERS.find(s => s.id === story.constellationStickerId);
            const safeCoverImageUrl = safeImageUrl(story.acts?.[0]?.imageUrl) || safeImageUrl(story.imageUrl);
            const escapedStoryId = escapeHtml(story.id);
            return `
              <div class="bg-[#09141e] rounded-3xl p-4 border-2 border-surface-container-highest shadow-md hover:border-[#00d2d3]/50 transition-all flex flex-col justify-between gap-3 relative">
                <div>
                  ${safeCoverImageUrl ? `
                    <div class="w-full h-32 rounded-2xl overflow-hidden mb-3 border border-surface-container-highest relative bg-[#050f18]">
                      <img src="${escapeHtml(safeCoverImageUrl)}" alt="${escapeHtml(story.title)}" class="w-full h-full object-cover select-none" loading="lazy" />
                      <div class="absolute top-2 right-2 bg-[#09141e]/85 backdrop-blur-xs px-2 py-0.5 rounded-full text-[9px] font-bold text-[#00d2d3] border border-[#00d2d3]/30">
                        🎨 3D Art
                      </div>
                    </div>
                  ` : ''}
                  <div class="flex items-center justify-between text-xs text-slate-400 font-bold mb-2">
                    <span class="flex items-center gap-1">
                      <span>${escapeHtml(story.realmEmoji || '📖')}</span>
                      <span>${escapeHtml(story.realmName || 'Adventure')}</span>
                    </span>
                    ${renderToggleButton({
                      pressed: Boolean(story.isFavorite),
                      dataAttrs: { 'data-toggle-fav': story.id },
                      ariaLabel: story.isFavorite
                        ? `Remove ${story.title || 'story'} from favorites`
                        : `Add ${story.title || 'story'} to favorites`,
                      className: `text-base ${story.isFavorite ? 'text-[#ffb961]' : 'text-muted-accessible hover:text-white'}`,
                      content: `<span aria-hidden="true">${story.isFavorite ? '★' : '☆'}</span>`
                    })}
                  </div>

                  <h3 class="font-headline font-black text-sm text-white leading-tight">
                    ${escapeHtml(story.title)}
                  </h3>

                  <!-- Constellation Badge Ribbon -->
                  ${sticker ? `
                    <div class="mt-2 flex items-center gap-1.5 px-2 py-1 rounded-lg bg-surface-container-lowest border border-[#ffb961]/30 w-fit">
                      <span class="text-sm">${sticker.emoji}</span>
                      <span class="text-[10px] font-bold text-[#ffb961]">${sticker.name}</span>
                    </div>
                  ` : ''}

                  <p class="text-[11px] text-slate-400 mt-2 line-clamp-2">
                    ${escapeHtml(story.acts && story.acts[0] ? story.acts[0].text : 'A magical bedtime adventure')}
                  </p>
                </div>

                <div class="flex items-center justify-between gap-2 pt-2 border-t border-surface-container-highest/60 text-xs text-slate-400 flex-wrap">
                  <span>${formattedDate}</span>
                  <div class="flex items-center gap-1.5">
                    <button type="button" data-continue-saved-story="${escapedStoryId}"
                      aria-label="Continue Story: ${escapeHtml(story.title || 'Saved Story')}"
                      class="px-3 py-2 min-h-[44px] rounded-xl bg-[#ffb961]/15 hover:bg-[#ffb961]/25 border border-[#ffb961]/50 text-[#ffb961] font-headline font-black text-xs flex items-center gap-1 active:scale-95 transition-all cursor-pointer">
                      ${renderIcon('auto_stories', { className: 'text-sm' })}
                      <span>Continue Story</span>
                    </button>
                    <button type="button" data-open-saved-story="${escapedStoryId}" class="px-3.5 py-2 min-h-[44px] rounded-xl bg-[#1b3d58] hover:bg-[#255073] text-[#00d2d3] font-headline font-black text-xs flex items-center gap-1 active:scale-95 transition-all cursor-pointer">
                      ${renderIcon('menu_book', { className: 'text-sm' })}
                      <span>Read</span>
                    </button>
                  </div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `}
    </div>
  `;
}

/**
 * Event Handlers Wiring
 */
export function setupBedtimeStoryListeners() {
  domainSyncService.ensureDomainAttached('bedtime_stories');
  // Opening the Bedtime Sanctuary in the evening starts bedtime on this kid's tablet: the Pi's
  // Pi-hole turns its internet off (the app keeps working) until morning. Once per evening.
  noteBedtimeStarted(store.getState().selectedHero?.id);
  bindSheetRefreshBanner();
  // Safe DOM error fallback for pet companion badge images (uses textContent, never inline onerror)
  document.querySelectorAll('[data-pet-badge-img]').forEach((img) => {
    const handleError = () => {
      img.removeEventListener('error', handleError);
      const parent = img.parentElement;
      if (!parent) return;
      const fallbackSpan = document.createElement('span');
      fallbackSpan.className = 'text-xs sm:text-sm select-none';
      fallbackSpan.textContent = img.dataset?.petFallbackEmoji || img.getAttribute('data-pet-fallback-emoji') || '🦖';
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
  });
  // Tap any word in the story to hear it and see a short meaning.
  attachWordHelper(document.getElementById('main-content') || document.body);
  // Navigation / Back
  document.getElementById('bedtime-back-btn')?.addEventListener('click', () => {
    Sound.bloop();
    exitStoryStage();
    if (activeViewMode === 'story' || activeViewMode === 'bookshelf') {
      activeViewMode = 'sanctuary';
      store.notify();
    } else {
      store.navigate('dashboard');
    }
  });

  // Footer map navigation
  document.getElementById('footer-goto-map-btn')?.addEventListener('click', () => {
    Sound.tap();
    exitStoryStage();
    store.navigate('world_map');
  });

  // Toggle Bedtime Lullaby
  document.getElementById('toggle-story-lullaby-btn')?.addEventListener('click', () => {
    Sound.tap();
    store.toggleBedtimeLullaby();
  });

  // Segmented Two-Tab Bar: Tonight's Routine <-> Saved Stories
  bindTabList('bedtime-view-tabs', {
    onSelect: (tabEl) => {
      const targetTab = tabEl?.getAttribute?.('data-bedtime-tab');
      const targetMode = targetTab === 'saved' ? 'bookshelf' : targetTab === 'routine' ? 'sanctuary' : null;
      if (!targetMode || targetMode === activeViewMode) return;
      Sound.bloop();
      exitStoryStage();
      activeViewMode = targetMode;
      store.notify();
    }
  });

  // Secondary action inside Saved Stories header: open StoryWeaver Picture Book Library
  document.getElementById('bookshelf-open-picture-books-btn')?.addEventListener('click', () => {
    Sound.bloop();
    stopCompanionAudio();
    stopStoryAudio();
    store.navigate('story_library');
  });

  document.getElementById('bookshelf-new-adventure-btn')?.addEventListener('click', () => {
    Sound.bloop();
    activeViewMode = 'sanctuary';
    readingSavedStory = null;
    store.notify();
  });

  document.getElementById('empty-bookshelf-start-btn')?.addEventListener('click', () => {
    Sound.bloop();
    activeViewMode = 'sanctuary';
    store.notify();
  });

  // Routine Step 1: Launch Toothbrush routine (Connected to Quest 7: Sugar Fortress Night Showdown)
  document.getElementById('step-launch-toothbrush-btn')?.addEventListener('click', () => {
    Sound.tap();
    store.state.previousView = 'bedtime_story';
    store.setSelectedBossId('sugar_boss', true);
    store.navigate('ar_battle');
  });

  // Routine Step 2: Complete Pajamas & Tidy Up
  document.getElementById('step-complete-pajamas-btn')?.addEventListener('click', () => {
    Sound.fanfare();
    store.completePajamasTidyStep();
  });

  // Routine Step 3: Scroll down to Tonight's Story Customizer
  document.getElementById('step-goto-customizer-btn')?.addEventListener('click', () => {
    Sound.tap();
    document.getElementById('storybook-customizer-anchor')?.scrollIntoView({ behavior: getScrollBehavior() });
  });

  // Dual-Scene Toggle Buttons (Scene 1: Journey vs Scene 2: Climax)
  attachDualSceneToggleListeners();

  // Kokoro voice: light up each word as it is read (storyAudioService 'bedtime-story-word').
  if (typeof window !== 'undefined' && !window._bedtimeStoryWordListenerAttached) {
    window._bedtimeStoryWordListenerAttached = true;
    let cursor = 0;
    window.addEventListener('bedtime-story-word', (e) => {
      const spans = Array.from(document.querySelectorAll('[data-story-words] .lh-tap-word'));
      spans.forEach((el) => el.classList.remove('lh-reading-now'));
      const { index, word } = e.detail || {};
      if (!word || index < 0) { cursor = 0; return; }
      if (index === 0) cursor = 0;
      const k = matchSpokenWord(spans.map((el) => el.dataset.word), cursor, word);
      if (k < 0) return;
      spans[k].classList.add('lh-reading-now');
      cursor = k + 1;
    });
  }

  if (typeof window !== 'undefined' && !window._bedtimeStorySceneBListenerAttached) {
    window._bedtimeStorySceneBListenerAttached = true;

    window.addEventListener('bedtime-story-scene-a-loaded', (e) => {
      const session = bedtimeStoryService.getActiveSession();
      const detail = e.detail || {};
      if (!session || !session.acts || !session.id || !detail.sessionId || detail.sessionId !== session.id) return;
      const currentAct = session.acts[session.actNumber - 1];
      if (!currentAct || currentAct.chapterNumber !== detail.actNumber) return;
      if (currentAct.activeScene === 'scene_b' && safeImageUrl(currentAct.imageUrlB)) return;
      const safeUrl = safeImageUrl(detail.imageUrl || currentAct.imageUrl, '');
      if (!safeUrl) return;
      hydrateStageIllustration(currentAct, safeUrl);
      updateScenePillStyles(currentAct.activeScene || 'scene_a');
    });

    window.addEventListener('bedtime-story-scene-b-loaded', (e) => {
      const session = bedtimeStoryService.getActiveSession();
      const detail = e.detail || {};
      if (!session || !session.acts || !session.id || !detail.sessionId || detail.sessionId !== session.id) return;
      const currentAct = session.acts[session.actNumber - 1];
      if (currentAct && currentAct.chapterNumber === detail.actNumber) {
        const btnB = document.getElementById('toggle-scene-b-btn');
        if (btnB) {
          btnB.innerHTML = '<span>✨</span><span>Scene 2: Climax</span>';
        }
        if (detail.imageUrlB) {
          clearSceneBError(session, detail.actNumber);
        }
        if (currentAct.activeScene === 'scene_b' && detail.imageUrlB) {
          hydrateStageIllustration(currentAct, detail.imageUrlB);
          updateScenePillStyles('scene_b');
        }
      }
    });

    // Narration reached the middle of the chapter: fade to the second illustration.
    window.addEventListener('bedtime-story-scene-switch', (e) => {
      const session = bedtimeStoryService.getActiveSession();
      const detail = e.detail || {};
      if (!session || !session.acts || !session.id || !detail.sessionId || detail.sessionId !== session.id) return;
      const currentAct = session.acts[session.actNumber - 1];
      const safeUrlB = safeImageUrl(currentAct?.imageUrlB, '');
      if (!currentAct || currentAct.chapterNumber !== detail.actNumber || !safeUrlB) return;
      const img = document.getElementById('active-chapter-illustration-img');
      if (img) {
        img.style.transition = 'opacity 500ms ease';
        img.style.opacity = '0';
        const expectedSessionId = session.id;
        const expectedActNumber = detail.actNumber;
        setTimeout(() => {
          const latestSession = bedtimeStoryService.getActiveSession();
          if (!latestSession || latestSession.id !== expectedSessionId || latestSession.actNumber !== expectedActNumber) return;
          img.src = safeImageUrl(currentAct.imageUrlB, '');
          img.style.opacity = '1';
        }, 450);
      } else {
        hydrateStageIllustration(currentAct, safeUrlB);
      }
      updateScenePillStyles('scene_b');
    });
  }

  // Narration Mode Toggle (Rex vs Parent)
  document.getElementById('toggle-narration-rex')?.addEventListener('click', () => {
    Sound.tap();
    store.updateBedtimeSanctuaryState({ narrationMode: 'rex' });
  });

  document.getElementById('toggle-narration-parent')?.addEventListener('click', () => {
    Sound.tap();
    store.updateBedtimeSanctuaryState({ narrationMode: 'parent' });
  });

  // Select Realm in Customizer
  document.querySelectorAll('[data-select-realm]').forEach(btn => {
    btn.addEventListener('click', () => {
      const realmId = btn.getAttribute('data-select-realm');
      Sound.chirp();
      store.updateBedtimeSanctuaryState({ selectedRealmId: realmId });
    });
  });

  // Select Moral in Customizer
  document.querySelectorAll('[data-select-moral]').forEach(btn => {
    btn.addEventListener('click', () => {
      const moralId = btn.getAttribute('data-select-moral');
      Sound.tap();
      store.updateBedtimeSanctuaryState({ selectedMoralId: moralId });
    });
  });

  // Dismiss active sequel continuation banner
  document.getElementById('clear-sequel-banner-btn')?.addEventListener('click', () => {
    const heroId = store.getState().selectedHero?.id;
    if (heroId) sequelContinuationByHero.delete(heroId);
    Sound.tap();
    store.notify();
  });

  // Toggle Returning Friends chips (max 2 per story)
  document.querySelectorAll('[data-returning-friend]').forEach(btn => {
    btn.addEventListener('click', () => {
      const friendName = btn.getAttribute('data-returning-friend');
      const heroId = store.getState().selectedHero?.id;
      if (!friendName || !heroId) return;
      const key = friendName.trim().toLowerCase();
      const chosen = getHeroFriendSelectionSet(heroId);
      const validKeys = new Set(getHeroReturningFriends(heroId).map(f => String(f.name || '').trim().toLowerCase()));
      for (const existing of [...chosen]) {
        if (!validKeys.has(existing)) chosen.delete(existing);
      }
      if (chosen.has(key)) {
        chosen.delete(key);
      } else {
        if (chosen.size >= 2) return;
        chosen.add(key);
      }
      Sound.tap();
      store.notify();
    });
  });

  // Toggle Today's Adventure Story Chips in Customizer
  document.querySelectorAll('[data-adventure-chip]').forEach(btn => {
    btn.addEventListener('click', () => {
      const chipId = btn.getAttribute('data-adventure-chip');
      if (!chipId) return;
      const heroId = store.getState().selectedHero?.id;
      const key = adventureChipStateKey(heroId, chipId);
      if (deselectedAdventureChips.has(key)) {
        deselectedAdventureChips.delete(key);
      } else {
        deselectedAdventureChips.add(key);
      }
      Sound.tap();
      store.notify();
    });
  });

  // Custom Wish Input Sync
  const wishInput = document.getElementById('custom-bedtime-wish-input');
  if (wishInput) {
    wishInput.addEventListener('input', (e) => {
      store.getBedtimeSanctuaryState().customBedtimeWish = e.target.value;
      store._persistBedtimeSessions?.();
    });
  }

  const launchStory = async ({ realmId, moralId, wish, narrationMode, selectedChips, selectedFriends = [], sequelContext = null }) => {
    const reqGen = ++storyRequestGeneration;
    bedtimeStoryService.clearSession();
    storyError = null;
    sceneBError = null;
    sceneBLoading = false;
    autoAdvanceActive = false;
    activeViewMode = 'story';
    isGeneratingScene = true;
    store.notify();

    try {
      await bedtimeStoryService.startStory(realmId, moralId, wish, narrationMode, {
        selectedChips,
        selectedFriends,
        sequelContext
      });
    } catch (err) {
      console.warn('Bedtime story launch failed:', err);
      if (reqGen === storyRequestGeneration) {
        const companion = getCompanionCopy(resolveActiveStoryPet());
        storyError = {
          action: 'start',
          message: `${companion.shortName} paused while opening tonight’s storybook. Try again or return to Bedtime Stories.`,
          retryArgs: { realmId, moralId, wish, narrationMode, selectedChips, selectedFriends, sequelContext }
        };
      }
    } finally {
      isGeneratingScene = false;
      store.notify();
    }
  };

  const advanceCurrentStory = async () => {
    const reqGen = ++storyRequestGeneration;
    storyError = null;
    sceneBError = null;
    sceneBLoading = false;
    bedtimeStoryService.cancelAutoAdvance();
    autoAdvanceActive = false;
    isGeneratingScene = true;
    store.notify();

    try {
      await bedtimeStoryService.advanceStory();
    } catch (err) {
      console.warn('Bedtime story page turn failed:', err);
      if (reqGen === storyRequestGeneration) {
        const companion = getCompanionCopy(resolveActiveStoryPet());
        storyError = {
          action: 'advance',
          message: `${companion.shortName} paused while painting the next page. Try again or return to Bedtime Stories.`
        };
      }
    } finally {
      isGeneratingScene = false;
      store.notify();
    }
  };

  // Launch Custom Bedtime Story Button
  document.getElementById('start-custom-story-btn')?.addEventListener('click', async () => {
    unlockVoiceAudio();
    Sound.fanfare();
    const sanctuary = store.getBedtimeSanctuaryState();
    const wish = (document.getElementById('custom-bedtime-wish-input')?.value || sanctuary.customBedtimeWish || '').trim();
    sanctuary.customBedtimeWish = wish;
    store._persistBedtimeSessions?.();
    const heroId = store.getState().selectedHero?.id;
    const selectedChips = getSelectedAdventureChips(heroId);
    const selectedFriends = getSelectedReturningFriends(heroId);
    const sequelContext = getActiveSequelForHero(heroId);

    await launchStory({
      realmId: sanctuary.selectedRealmId || 'space',
      moralId: sanctuary.selectedMoralId,
      wish,
      narrationMode: sanctuary.narrationMode,
      selectedChips,
      selectedFriends,
      sequelContext
    });
  });

  // Interactive Illustration Tap -> Chime SFX (via stretched primary-action button)
  const illustrationTrigger = document.getElementById('interactive-illustration-trigger');
  if (illustrationTrigger) {
    illustrationTrigger.addEventListener('click', (e) => {
      const target = e.target;
      const chimeVal = target.getAttribute('data-chime') || target.closest('[data-chime]')?.getAttribute('data-chime');
      const freq = chimeVal ? parseFloat(chimeVal) : null;
      Sound.playBedtimeChime(freq);
      bedtimeStoryService.cancelAutoAdvance();
    });
  }

  // Manual Turn Page Button
  document.getElementById('story-manual-turn-page-btn')?.addEventListener('click', async () => {
    unlockVoiceAudio();
    Sound.whoosh();
    await advanceCurrentStory();
  });

  // Inline Recovery Banner Actions
  document.getElementById('story-error-retry-btn')?.addEventListener('click', async () => {
    unlockVoiceAudio();
    Sound.tap();
    if (storyError?.action === 'start') {
      const sanctuary = store.getBedtimeSanctuaryState();
      const heroId = store.getState().selectedHero?.id;
      const retryArgs = storyError.retryArgs || {
        realmId: sanctuary.selectedRealmId || 'space',
        moralId: sanctuary.selectedMoralId,
        wish: (sanctuary.customBedtimeWish || '').trim(),
        narrationMode: sanctuary.narrationMode,
        selectedChips: getSelectedAdventureChips(heroId)
      };
      await launchStory(retryArgs);
    } else {
      await advanceCurrentStory();
    }
  });

  document.getElementById('story-error-back-btn')?.addEventListener('click', () => {
    Sound.bloop();
    exitStoryStage();
    activeViewMode = 'sanctuary';
    store.notify();
  });

  // Replay Voice Button
  document.getElementById('story-replay-voice-btn')?.addEventListener('click', () => {
    unlockVoiceAudio();
    Sound.bloop();
    bedtimeStoryService.cancelAutoAdvance();
    const session = bedtimeStoryService.getActiveSession();
    if (session && session.acts) {
      const chapterNumber = session.actNumber || 1;
      const currentAct = session.acts[chapterNumber - 1] || session.acts[0];
      const textToRead = currentAct?.text || currentAct?.chapterText || '';
      if (textToRead) {
        const rates = [0.94, 0.88, 0.82, 0.76];
        const rate = rates[Math.min(chapterNumber - 1, rates.length - 1)];
        Sound.duckLullaby(true);
        speakStoryChapter(textToRead, resolveBedtimeNarratorPetId(session.petId, session.heroId), () => {
          Sound.duckLullaby(false);
        }, {
          rate,
          pitch: chapterNumber >= 3 ? 0.95 : 1.05,
          voiceStyle: 'bedtime',
          pipelined: true,
          timeoutMs: 45000
        });
      }
    }
  });

  // Toggle Hands-Free Auto-Read Mode
  document.getElementById('toggle-autoread-btn')?.addEventListener('click', () => {
    Sound.tap();
    const sanctuary = store.getBedtimeSanctuaryState();
    const newAutoRead = sanctuary.autoReadMode === false;
    store.updateBedtimeSanctuaryState({ autoReadMode: newAutoRead });
    store.notify();
  });

  const completeBedtimeStoryRoutine = () => {
    const session = bedtimeStoryService.getActiveSession();
    if (session) {
      try {
        store.completeBedtimeStory(session);
      } catch (err) {
        console.warn('Bedtime story completion sync error:', err);
      }
    }
  };

  // Finish and return
  document.getElementById('story-finish-return-btn')?.addEventListener('click', () => {
    Sound.tap();
    completeBedtimeStoryRoutine();
    exitStoryStage();
    activeViewMode = 'sanctuary';
    store.notify();
  });

  document.getElementById('story-save-bookshelf-btn')?.addEventListener('click', () => {
    Sound.fanfare();
    completeBedtimeStoryRoutine();
    exitStoryStage();
    activeViewMode = 'bookshelf';
    store.notify();
  });

  // Bookshelf Filter Tabs
  document.getElementById('filter-bookshelf-all')?.addEventListener('click', () => {
    Sound.tap();
    activeBookshelfFilter = 'all';
    store.notify();
  });

  document.getElementById('filter-bookshelf-favs')?.addEventListener('click', () => {
    Sound.tap();
    activeBookshelfFilter = 'favorites';
    store.notify();
  });

  // Toggle Favorite
  document.querySelectorAll('[data-toggle-fav]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const storyId = btn.getAttribute('data-toggle-fav');
      Sound.coin();
      store.toggleFavoriteBedtimeStory(storyId);
    });
  });

  // Continue Story from Saved Stories card or saved-story reader
  document.querySelectorAll('[data-continue-saved-story]').forEach(btn => {
    btn.addEventListener('click', () => {
      const storyId = btn.getAttribute('data-continue-saved-story');
      const hero = store.getState().selectedHero;
      const library = store.getBedtimeStoryLibrary(hero?.id);
      const story = library.find(s => s.id === storyId);
      if (story && hero?.id) {
        Sound.bloop();
        continueFromSavedStory(story, hero.id);
      }
    });
  });

  // Open Saved Story for reading
  document.querySelectorAll('[data-open-saved-story]').forEach(btn => {
    btn.addEventListener('click', () => {
      const storyId = btn.getAttribute('data-open-saved-story');
      const hero = store.getState().selectedHero;
      const library = store.getBedtimeStoryLibrary(hero?.id);
      const story = library.find(s => s.id === storyId);
      if (story) {
        Sound.bloop();
        readingSavedStory = story;
        currentSavedActIndex = 0;
        store.notify();
      }
    });
  });

  document.getElementById('close-reading-saved-btn')?.addEventListener('click', () => {
    Sound.bloop();
    stopCompanionAudio();
    stopStoryAudio();
    readingSavedStory = null;
    store.notify();
  });

  document.getElementById('saved-story-prev-act')?.addEventListener('click', () => {
    if (currentSavedActIndex > 0) {
      Sound.tap();
      currentSavedActIndex--;
      store.notify();
    }
  });

  document.getElementById('saved-story-next-act')?.addEventListener('click', () => {
    const chapters = savedStoryChapters(readingSavedStory);
    if (readingSavedStory && currentSavedActIndex < chapters.length - 1) {
      Sound.tap();
      currentSavedActIndex++;
      store.notify();
    }
  });

  document.getElementById('saved-act-read-aloud-btn')?.addEventListener('click', () => {
    unlockVoiceAudio();
    if (readingSavedStory) {
      const chapters = savedStoryChapters(readingSavedStory);
      const act = chapters[currentSavedActIndex];
      const textToRead = act?.text || act?.chapterText || '';
      if (textToRead) {
        Sound.bloop();
        const rates = [0.94, 0.88, 0.82, 0.76];
        const rate = rates[Math.min(currentSavedActIndex, rates.length - 1)];
        Sound.duckLullaby(true);
        speakStoryChapter(textToRead, resolveBedtimeNarratorPetId(readingSavedStory.petId || '1', readingSavedStory.heroId), () => {
          Sound.duckLullaby(false);
        }, {
          rate,
          pitch: currentSavedActIndex >= 2 ? 0.95 : 1.05,
          voiceStyle: 'bedtime',
          pipelined: true,
          timeoutMs: 45000
        });
      }
    }
  });

  // Wire inline Auto-Advance Pause/Resume and +30s Extend controls
  const bedtimePauseBtn = document.getElementById('bedtime-autoadvance-pause-btn');
  if (bedtimePauseBtn) {
    bedtimePauseBtn.addEventListener('click', () => {
      Sound.click();
      bedtimeStoryService.togglePauseAutoAdvance();
    });
  }

  const bedtimeExtendBtn = document.getElementById('bedtime-autoadvance-extend-btn');
  if (bedtimeExtendBtn) {
    bedtimeExtendBtn.addEventListener('click', () => {
      Sound.click();
      bedtimeStoryService.extendAutoAdvance(30);
    });
  }

  // Listen for AutoAdvance tick custom events to update UI
  if (typeof window !== 'undefined' && !window._bedtimeStoryAutoAdvanceListenerAttached) {
    window._bedtimeStoryAutoAdvanceListenerAttached = true;
    window.addEventListener('bedtime-story-autoadvance-tick', (e) => {
      const detail = e?.detail;
      if (!detail) return;
      const session = bedtimeStoryService.getActiveSession();
      const isParentMode = session?.narrationMode === 'parent';
      const nextActive = Boolean(detail.active) && !isParentMode && !detail.disabled;
      autoAdvanceActive = nextActive;
      if (typeof detail.secondsRemaining === 'number' && Number.isFinite(detail.secondsRemaining)) {
        autoAdvanceSeconds = Math.max(0, detail.secondsRemaining);
      }
      const pill = document.getElementById('autoadvance-pill');
      const text = document.getElementById('autoadvance-text');
      const shortText = document.getElementById('autoadvance-text-short');
      const spinIcon = document.getElementById('autoadvance-spin-icon');
      const pauseBtn = document.getElementById('bedtime-autoadvance-pause-btn');
      const extendBtn = document.getElementById('bedtime-autoadvance-extend-btn');
      const statusEl = document.getElementById('bedtime-autoadvance-status');

      if (pill) {
        if (nextActive) {
          pill.classList.remove('hidden');
          pill.classList.add('flex');
          pill.style.display = 'flex';
          const secs = Math.max(0, Number(detail.secondsRemaining ?? autoAdvanceSeconds ?? 0));
          if (text) {
            text.textContent = detail.paused ? `Paused (${secs}s)` : `Auto-Advance (${secs}s)`;
          }
          if (shortText) {
            shortText.textContent = detail.paused ? `Paused ${secs}s` : `${secs}s`;
          }
          if (spinIcon && spinIcon.classList) {
            spinIcon.classList.toggle('animate-spin', !detail.paused);
          }

          let statusMessage = null;
          if (detail.event === 'pause') {
            statusMessage = 'Story auto-advance paused.';
          } else if (detail.event === 'resume') {
            statusMessage = `Story auto-advance resumed. ${secs} seconds remaining.`;
          } else if (detail.event === 'extend') {
            statusMessage = `Added 30 seconds to story auto-advance. ${secs} seconds remaining.`;
          } else if (detail.event === 'warn') {
            statusMessage = `${secs} seconds left before next chapter.`;
          }

          syncTimingControls({
            pauseBtn,
            extendBtn,
            statusEl,
            paused: Boolean(detail.paused),
            canExtend: detail.canExtend !== false,
            statusMessage
          });
          if (statusMessage) {
            announceStatus(statusMessage, { politeness: 'polite' });
          }
        } else {
          pill.classList.remove('flex');
          pill.classList.add('hidden');
          pill.style.display = 'none';
        }
      }
    });
  }

  // Audio Pre-Fetching: Pre-fetch next chapter sentences while reading current
  if (activeViewMode === 'story') {
    const session = bedtimeStoryService.getActiveSession();
    if (session && session.acts && session.acts[session.actNumber]) {
      const nextAct = session.acts[session.actNumber];
      const nextText = nextAct.chapterText || nextAct.text;
      if (nextText) {
        prefetchCompanionAudio(nextText, resolveBedtimeNarratorPetId(session.petId || 'rex', session.heroId), {
          voiceStyle: 'bedtime',
          pipelined: true,
          rate: [0.94, 0.88, 0.82, 0.76][Math.min(session.actNumber, 3)]
        }).catch((err) => {
          reportError(err, { service: 'BedtimeStoryView', op: 'prefetchCompanionAudio' });
        });
      }
    }
  }
}

/** The story-look banner's buttons, and the once-only background check of a sheet saved before checks existed. */
function bindSheetRefreshBanner() {
  const hero = store.getState().selectedHero;
  if (!hero?.id) return;
  const look = heroSheetLook(hero);
  // Looks at an unchecked sheet once (one vision call); shows the banner only if it fails. A sheet that already has a
  // result is skipped here: re-rendering for a saved result would bind this again and loop.
  if (!getSheetCheck(look)) {
    checkCharacterSheet(look).then((check) => {
      if (check && !check.ok && activeViewMode === 'sanctuary' && store.getState().selectedHero?.id === hero.id) store.notify();
    }).catch((err) => {
      reportError(err, { service: 'BedtimeStoryView', op: 'checkCharacterSheet' });
    });
  }

  document.querySelector('[data-sheet-refresh-draw]')?.addEventListener('click', async () => {
    if (sheetRefresh.drawing) return;
    Sound.click();
    sheetRefresh.drawing = true;
    sheetRefresh.failed = false;
    store.notify();
    const image = await ensureCharacterSheet(look, { redraw: true });
    sheetRefresh.drawing = false;
    sheetRefresh.failed = !image;
    if (image) Sound.fanfare();
    store.notify();
  });
  document.querySelector('[data-sheet-refresh-dismiss]')?.addEventListener('click', () => {
    Sound.bloop();
    dismissSheetAdvice(look);
    store.notify();
  });
}

import { store, KID_AVATARS } from '../state/store.js';
import { getCatalog, ensureCatalog } from '../state/storeCatalogs.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { COINS } from '../utils/userCopy.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { speakRex } from '../services/voiceFacade.js';
import { Sound } from '../audio/soundFacade.js';
import { safeConfetti as confetti } from '../utils/safeConfetti.js';
import { getCurrentWeeklyChallenge } from '../data/weeklyChallengesData.js';
import { isChoreForHeroToday, dayKey } from '../../shared/familyInsights.js';
import { resolveEffectiveFocusHabits, matchFocusHabit } from '../../shared/heroPersonalization.js';
import { getTaskAliasGroup } from '../../shared/ledger/ids.js';
import { getLastCalendarPlan } from '../services/familyCalendarService.js';
import { BUNDLED_SCHOOL_CALENDAR } from '../../shared/schoolCalendar.js';
import { renderIcon } from '../utils/icon.js';
import { announceStatus, buildLabelInName } from '../utils/ariaControls.js';
import { renderDockedCompanion } from '../components/liveRexShell.js';
import { getGoldPointsDisplay } from '../components/TopHeader.js';
import { reportError } from '../services/telemetryService.js';

function renderDashboardNextLearningQuest(hero) {
  if (!hero) return '';
  const recData = store.getRecommendedQuestForHero(hero.id);
  const rec = recData?.recommended;
  if (!rec) return '';

  const autoAdaptive = store.isHeroAutoAdaptive(hero.id);
  const domain = rec.domain || 'general';
  const domainLabel = domain === 'math' ? 'MATH TIER' : domain === 'reading' ? 'READING TIER' : 'QUEST TIER';
  const tierLabel = String(rec.effectiveTier || store.getEffectiveDifficulty(hero.id, domain)).toUpperCase();
  const pct = Math.max(0, Math.min(100, Math.round(Number(rec.masteryPercent) || 0)));
  const circumference = 125.66;
  const dashOffset = (circumference * (1 - pct / 100)).toFixed(2);

  return `
    <section data-purpose="dashboard-next-learning-quest" class="w-full rounded-2xl sm:rounded-3xl bg-[#121c2e] border-2 border-emerald-500/45 px-4 py-3.5 sm:px-5 sm:py-4 shadow-[0_0_20px_-6px_rgba(34,197,94,0.22)] flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 min-w-0">
      <div class="flex items-center gap-3.5 min-w-0">
        <div class="w-12 h-12 rounded-2xl bg-cyan-500/15 border border-cyan-400/40 flex items-center justify-center text-cyan-300 shrink-0">
          ${renderIcon(rec.icon || 'school', { className: 'text-2xl' })}
        </div>
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="text-[10px] font-extrabold uppercase tracking-wider text-emerald-400">Next Learning Quest</span>
            <span data-dash-tier-badge class="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/40">
              ${domainLabel}: ${escapeHtml(tierLabel)}
            </span>
            ${rec.isDue ? `<span class="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/40">Due Review</span>` : `<span class="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-400/40">${autoAdaptive ? 'Auto-Adaptive' : 'Manual'}</span>`}
          </div>
          <h3 class="font-headline text-base sm:text-lg font-black text-white leading-tight truncate mt-0.5">${escapeHtml(rec.title)}</h3>
          <p class="text-xs font-bold text-slate-300 truncate">Focus: <span class="text-cyan-300">${escapeHtml(rec.focusLabel)}</span></p>
        </div>
      </div>

      <div class="flex items-center justify-between sm:justify-end gap-3.5 shrink-0">
        <div aria-label="${pct} percent mastery" class="relative w-12 h-12 flex items-center justify-center shrink-0">
          <svg class="w-12 h-12 -rotate-90" viewBox="0 0 48 48">
            <circle cx="24" cy="24" fill="none" r="20" stroke="#1e293b" stroke-width="5"></circle>
            <circle cx="24" cy="24" fill="none" r="20" stroke="#22c55e" stroke-dasharray="${circumference}" stroke-dashoffset="${dashOffset}" stroke-linecap="round" stroke-width="5"></circle>
          </svg>
          <span class="absolute text-[11px] font-extrabold text-emerald-300">${pct}%</span>
        </div>
        <button type="button" id="dash-next-quest-play-btn" data-launch-dashboard-quest="${escapeHtml(rec.gameId)}" class="min-h-[44px] inline-flex items-center justify-center gap-1.5 bg-[#22c55e] hover:bg-[#16a34a] active:scale-95 text-[#052e16] font-headline font-black text-sm px-4 py-2.5 rounded-xl shadow-md shadow-emerald-500/20 transition-all cursor-pointer">
          ${renderIcon('play_circle', { className: 'text-lg', filled: true })}
          <span>Play</span>
        </button>
      </div>
    </section>
  `;
}

// Counts and rewards can arrive from cloud-synced household data, so they are
// coerced to finite numbers before they reach the page (same helper as the Shop
// and Pet Sanctuary views); a non-numeric value shows the fallback instead.
function safeNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

const PREFERRED_STARTER_IDS = ['drink_water', 'clean_toys', 'brush_teeth_am', 'gentle_words', 'toothbrush_adventure_battle'];

function isToothbrushQuestItem(item) {
  return Boolean(item && (item.isAR || item.id?.includes('brush') || item.id === 'toothbrush_adventure_battle'));
}

function renderFocusBadge(matchedFocus, size = 'sm') {
  if (!matchedFocus) return '';
  const sizeClass = size === 'xs' ? 'text-[9px] px-1.5 py-0.5' : 'text-[10px] px-2 py-0.5';
  return `<span data-focus-badge="${escapeHtml(matchedFocus)}" class="inline-flex items-center rounded-full bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 ${sizeClass} font-black uppercase tracking-wide whitespace-nowrap shrink-0">Focus</span>`;
}

function sortQuestsByFocusHabits(items = [], focusHabits = []) {
  if (!Array.isArray(items) || items.length === 0) return [];
  if (!Array.isArray(focusHabits) || focusHabits.length === 0) return [...items];

  return items
    .map((item, originalIndex) => {
      const matched = matchFocusHabit(item, focusHabits, { getTaskAliasGroup });
      const priority = matched ? focusHabits.indexOf(matched) : Number.MAX_SAFE_INTEGER;
      return { item, matched, priority, originalIndex };
    })
    .sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return a.originalIndex - b.originalIndex;
    })
    .map((entry) => entry.item);
}

function selectStarterQuests(habitIslands = [], taskForest = [], focusHabits = []) {
  const picked = [];
  const seen = new Set();
  let hasToothbrush = false;

  const tryAdd = (item, source, matchedFocus = null) => {
    if (!item || !item.id || seen.has(item.id) || picked.length >= 3) return;
    const isToothbrush = isToothbrushQuestItem(item);
    if (isToothbrush && hasToothbrush) return;
    seen.add(item.id);
    if (isToothbrush) hasToothbrush = true;
    const resolvedFocus =
      matchedFocus || matchFocusHabit(item, focusHabits, { getTaskAliasGroup });
    picked.push({ item, source, matchedFocus: resolvedFocus });
  };

  // 1. Promote one matching quest per selected focus habit across both zones
  if (Array.isArray(focusHabits) && focusHabits.length > 0) {
    for (const slug of focusHabits) {
      if (picked.length >= 3) break;
      const foundHabit = habitIslands.find(
        (h) => h && h.id && !seen.has(h.id) && matchFocusHabit(h, [slug], { getTaskAliasGroup }) === slug
      );
      if (foundHabit) {
        tryAdd(foundHabit, 'habit', slug);
        continue;
      }
      const foundTask = taskForest.find(
        (t) => t && t.id && !seen.has(t.id) && matchFocusHabit(t, [slug], { getTaskAliasGroup }) === slug
      );
      if (foundTask) {
        tryAdd(foundTask, 'task', slug);
      }
    }
  }

  // 2. Fill remaining slots with preferred starter IDs, then remaining habits/tasks
  for (const id of PREFERRED_STARTER_IDS) {
    const foundHabit = habitIslands.find((h) => h && h.id === id);
    if (foundHabit) tryAdd(foundHabit, 'habit');
  }
  for (const h of habitIslands) {
    tryAdd(h, 'habit');
  }
  for (const t of taskForest) {
    tryAdd(t, 'task');
  }
  return picked;
}

function renderStarterDashboardView({ hero, starterQuests }) {
  const avatarUrl = safeImageUrl(hero.avatar, KID_AVATARS[0].url);

  return `
    <div class="max-w-5xl mx-auto px-3 sm:px-6 pt-3 sm:pt-6 pb-24 flex flex-col gap-4 sm:gap-6 animate-fade-in w-full max-w-full min-w-0 overflow-x-hidden">
      <!-- COMPACT HERO BANNER & PLAIN-LANGUAGE CURRENCY GUIDE -->
      <section data-purpose="compact-hero-greeting" class="w-full rounded-2xl sm:rounded-3xl bg-surface-container border-2 border-surface-container-highest px-4 py-3 sm:px-6 sm:py-4 flex flex-wrap lg:flex-nowrap items-center justify-between gap-3 sm:gap-4 card-shadow min-w-0">
        <!-- Left: Hero Avatar & Level -->
        <div class="order-1 flex items-center gap-3 shrink-0 min-w-0">
          <button type="button" id="dash-hero-avatar-trigger" class="btn-reset w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-surface-container-high border-2 border-primary overflow-hidden flex items-center justify-center shadow-inner shrink-0 cursor-pointer hover:scale-105 active:scale-95 transition-transform" title="Tap your hero to giggle or do a backflip!" aria-label="${escapeHtml(buildLabelInName(hero.name, 'Tap to giggle or do a backflip'))}">
            <img id="dash-hero-avatar-img" class="w-full h-full object-cover select-none" width="48" height="48" decoding="async" fetchpriority="high" src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(hero.name)}" />
          </button>
          <div class="min-w-0">
            <h1 class="font-headline text-base sm:text-lg font-black text-inverse-surface leading-tight truncate">${escapeHtml(hero.name)}</h1>
            <p class="text-xs font-bold text-on-surface-variant truncate">Level ${safeNumber(hero.level, 1) || 1} • ${escapeHtml(hero.title || 'Brave Adventurer')}</p>
            <!-- Phone-only Gold Points chip: TopHeader hides its Points pill below sm to prevent overflow -->
            <span id="dash-mobile-points" title="Gold Points: Used for Real-Life Rewards (Needs Parent Approval)" class="sm:hidden inline-flex items-center gap-1 mt-1.5 text-[11px] font-bold text-tertiary bg-tertiary/15 border border-tertiary/30 px-2.5 py-0.5 rounded-full whitespace-nowrap">
              ${renderIcon('star', { className: 'text-xs', filled: true })}
              <span>Gold Points: <strong>${escapeHtml(getGoldPointsDisplay(hero))}</strong></span>
            </span>
          </div>
        </div>

        <!-- Right: Docked Companion Cheer Button (zero floating overlap) -->
        <div class="order-2 lg:order-3 flex items-center gap-2 shrink-0">
          ${renderDockedCompanion('dashboard')}
        </div>

        <!-- Center/Inline: Plain-Language Coins & Points Guide -->
        <p class="order-3 lg:order-2 w-full lg:w-auto lg:flex-1 text-xs sm:text-sm text-on-surface-variant text-left lg:text-center font-bold leading-snug">
          Complete a quest to earn <span class="text-secondary font-black">${COINS}</span> for fun gear and <span class="text-tertiary font-black">Points</span> for family rewards
        </p>
      </section>

      <!-- TODAY'S STARTER QUESTS (ABOVE THE FOLD) -->
      <section data-purpose="starter-quests-section" class="flex flex-col gap-3 sm:gap-4 w-full min-w-0">
        <div class="flex items-center justify-between px-1">
          <h2 class="font-headline text-lg sm:text-xl font-black text-inverse-surface tracking-tight">Today's Starter Quests</h2>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-5 w-full min-w-0">
          ${starterQuests
            .map(({ item, source, matchedFocus }) => {
              const isHabit = source === 'habit';
              const isToothbrushQuest = isToothbrushQuestItem(item);
              const isWater = item.id === 'drink_water';

              const iconBoxClass = isToothbrushQuest
                ? 'bg-amber-500/15 border-amber-500/30 text-amber-400'
                : isWater
                ? 'bg-sky-500/15 border-sky-500/30 text-sky-400'
                : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400';

              const escapedItemId = escapeHtml(item.id);
              const cardAttr = isHabit ? `data-habit-card-id="${escapedItemId}"` : `data-task-card-id="${escapedItemId}"`;
              const cardClass = isHabit ? 'habit-card-item' : 'task-card-item';
              const primaryBtnClass = isHabit ? 'habit-card-primary-btn' : 'task-card-primary-btn';
              const displayCoins = safeNumber(item.coins ?? item.tokens) || 15;
              const displayPoints = safeNumber(item.points) || 5;

              const actionBtnHtml = isToothbrushQuest
                ? `<button ${isHabit ? `data-habit-ar-id="${escapedItemId}"` : `data-task-ar-id="${escapedItemId}"`} type="button" class="${isHabit ? 'habit-ar-launch-btn' : 'task-ar-launch-btn'} relative z-10 min-w-[84px] md:w-full min-h-[44px] px-4 py-2 rounded-full btn-accent-action font-headline font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 shrink-0 transition-all active:scale-95 shadow-sm cursor-pointer" title="Launch Toothbrush AR Battle">
                    ${renderIcon('bolt', { className: 'text-base' })}
                    <span>Battle</span>
                  </button>`
                : `<button ${isHabit ? `data-habit-id="${escapedItemId}"` : `data-task-id="${escapedItemId}"`} type="button" aria-label="Complete ${escapeHtml(item.title)}" class="${isHabit ? 'habit-check-btn' : 'task-check-btn'} relative z-10 w-12 h-12 md:w-full min-w-[48px] min-h-[44px] md:px-4 rounded-full bg-primary hover:brightness-110 text-on-primary font-headline font-black text-sm flex items-center justify-center gap-1.5 shrink-0 transition-all active:scale-95 shadow-sm cursor-pointer" title="Complete Quest">
                    ${renderIcon('check', { className: 'text-xl font-black', filled: true })}
                    <span class="hidden md:inline">Complete</span>
                  </button>`;

              return `
                <article ${cardAttr} class="${cardClass} interactive-card rounded-2xl bg-surface-container border-2 border-surface-container-highest hover:border-primary/50 p-3.5 sm:p-5 flex flex-row md:flex-col items-center md:items-stretch justify-between gap-3 md:gap-5 transition-all card-shadow cursor-pointer min-w-0">
                  <div class="flex flex-col gap-2 md:gap-3.5 min-w-0 flex-1">
                    <div class="flex items-center gap-3 min-w-0">
                      <div class="w-11 h-11 sm:w-12 sm:h-12 rounded-xl border ${iconBoxClass} flex items-center justify-center shrink-0">
                        ${renderIcon(item.icon || 'star', { className: 'text-2xl select-none', filled: true })}
                      </div>
                      <h3 class="font-headline text-sm sm:text-base md:text-lg font-black text-inverse-surface leading-snug line-clamp-2 min-w-0">
                        <button type="button" ${cardAttr} data-is-ar="${isToothbrushQuest ? 'true' : 'false'}" data-starter-card="true" aria-label="${isToothbrushQuest ? `Start ${escapeHtml(item.title)} AR Battle` : `Complete ${escapeHtml(item.title)}`}" class="stretched-action btn-reset ${primaryBtnClass} w-full text-left">${escapeHtml(item.title)}</button>
                      </h3>
                    </div>

                    <div class="flex flex-wrap items-center gap-1.5 sm:gap-2">
                      ${renderFocusBadge(matchedFocus)}
                      <span class="px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-secondary text-[11px] sm:text-xs font-black whitespace-nowrap">+${displayCoins} ${COINS}</span>
                      <span class="px-2.5 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/30 text-tertiary text-[11px] sm:text-xs font-black whitespace-nowrap">+${displayPoints} Points</span>
                    </div>
                  </div>

                  <div class="flex items-center shrink-0 md:pt-1">
                    ${actionBtnHtml}
                  </div>
                </article>
              `;
            })
            .join('')}
        </div>
      </section>

      <!-- UNLOCK FOOTER: EXPLORE ALL ACTIVITIES -->
      <div class="flex justify-center pt-1" data-purpose="explore-activities-footer">
        <button id="dash-explore-all-btn" type="button" class="px-6 py-2.5 min-w-[44px] min-h-[44px] rounded-full bg-surface-container border-2 border-surface-container-highest hover:border-primary/50 text-on-surface-variant hover:text-inverse-surface font-headline text-sm font-bold transition-all active:scale-95 cursor-pointer">
          Explore all activities
        </button>
      </div>
    </div>
  `;
}

let dashboardExploreMoreOpen = false;
let dashboardPhasePreview = null;

// requestId ties the state to the request that set it: a reply that arrives after a
// newer request (another hero, or a retry) never overwrites the newer state.
let aiQuestGenState = { status: 'idle', heroId: null, requestId: 0 }; // 'idle' | 'loading' | 'error'
let aiQuestRequestSeq = 0;
const proactiveCheckinCache = new Map(); // heroId -> { status: 'pending' | 'ready' | 'none', result: object | null }

export const AI_QUESTS_ERROR_MESSAGE = "Rex couldn't fetch new quests. Check your connection and try again.";

export function resetDashboardAsyncState() {
  aiQuestGenState = { status: 'idle', heroId: null, requestId: 0 };
  proactiveCheckinCache.clear();
}

/** Current AI Spark Quests request state (for tests and diagnostics). */
export function getAiQuestGenState() {
  return { ...aiQuestGenState };
}

function renderProactiveCheckinContent(cached) {
  if (cached?.status === 'ready' && cached.result?.should_notify && cached.result?.rex_message?.reply) {
    return `
      <div class="min-h-[68px] px-3.5 py-2.5 bg-linear-to-r from-emerald-500/20 via-surface-container-high to-emerald-500/10 border-2 border-emerald-400/50 rounded-2xl flex items-center justify-between gap-3 shadow-md card-shadow">
        <div class="flex items-center gap-3 min-w-0">
          <div class="w-10 h-10 rounded-full bg-emerald-500/15 border border-emerald-400/40 flex items-center justify-center shrink-0 text-xl">
            🦖
          </div>
          <div class="min-w-0">
            <span class="text-[10px] font-black uppercase tracking-wider text-emerald-400 flex items-center gap-1">
              <span>Rex Proactive Check-In</span>
              ${renderIcon('auto_awesome', { className: 'text-[12px]' })}
            </span>
            <p class="text-xs sm:text-sm font-bold text-inverse-surface line-clamp-2 leading-snug mt-0.5">${escapeHtml(cached.result.rex_message.reply)}</p>
          </div>
        </div>
        <button id="rex-proactive-action-btn" type="button" class="px-4 py-2 min-h-[44px] rounded-full bg-primary hover:brightness-110 text-on-primary font-headline font-black text-xs shrink-0 shadow-chunky-sm active:scale-95 cursor-pointer transition-all whitespace-nowrap">
          Let's Go! ✨
        </button>
      </div>
    `;
  }

  const isPending = !cached || cached.status === 'pending';
  return `
    <div class="min-h-[68px] px-3.5 py-2.5 bg-surface-container/40 border border-surface-container-highest/60 rounded-2xl flex items-center justify-between gap-3" data-proactive-placeholder="${isPending ? 'loading' : 'idle'}">
      <div class="flex items-center gap-3 min-w-0">
        <div class="w-10 h-10 rounded-full bg-emerald-500/10 border border-emerald-400/25 flex items-center justify-center shrink-0 text-xl ${isPending ? 'animate-pulse' : ''}">
          🦖
        </div>
        <p class="text-xs font-bold text-on-surface-variant truncate">
          ${isPending ? 'Rex is checking in on your quests...' : 'Rex is cheering you on for today\'s quests!'}
        </p>
      </div>
    </div>
  `;
}

function renderJourneySlotSkeleton({ isEveningOrBedtime = false } = {}) {
  return `
    <section data-purpose="dashboard-journey-skeleton" aria-busy="true" aria-label="Loading Today's Adventure Arc" class="min-h-[388px] sm:min-h-[380px] bg-slate-900/90 border-2 border-emerald-500/25 rounded-3xl p-4 sm:p-5 shadow-xl w-full max-w-full min-w-0 flex flex-col justify-between animate-pulse">
      <div>
        <div class="flex items-start justify-between gap-2">
          <div class="flex flex-col gap-2">
            <div class="h-3 w-36 rounded-full bg-emerald-500/20"></div>
            <div class="h-6 w-52 rounded-lg bg-slate-700/80"></div>
          </div>
          <div class="h-6 w-28 rounded-full bg-slate-800 border border-cyan-400/20"></div>
        </div>
        <div class="mt-4 flex items-center justify-between px-2">
          <div class="flex flex-col items-center gap-1.5">
            <div class="w-10 h-10 rounded-full bg-emerald-500/25"></div>
            <div class="h-2.5 w-10 rounded-full bg-slate-800"></div>
          </div>
          <div class="flex flex-col items-center gap-1.5">
            <div class="w-10 h-10 rounded-full bg-slate-800"></div>
            <div class="h-2.5 w-10 rounded-full bg-slate-800"></div>
          </div>
          <div class="flex flex-col items-center gap-1.5">
            <div class="w-10 h-10 rounded-full bg-slate-800"></div>
            <div class="h-2.5 w-10 rounded-full bg-slate-800"></div>
          </div>
          <div class="flex flex-col items-center gap-1.5">
            <div class="w-10 h-10 rounded-full bg-slate-800"></div>
            <div class="h-2.5 w-10 rounded-full bg-slate-800"></div>
          </div>
        </div>
        <div class="mt-4 bg-slate-950/75 border border-cyan-400/15 rounded-2xl p-3.5 sm:p-4 flex flex-col gap-2">
          <div class="h-2.5 w-24 rounded-full bg-cyan-400/20"></div>
          <div class="h-5 w-44 rounded-lg bg-slate-700/80"></div>
          <div class="h-3.5 w-3/4 rounded-md bg-slate-800"></div>
          <div class="flex items-center gap-2 mt-1">
            <div class="h-5 w-20 rounded-full bg-amber-500/15"></div>
            <div class="h-5 w-24 rounded-full bg-cyan-500/15"></div>
          </div>
        </div>
      </div>
      <div class="mt-3.5 h-12 w-full rounded-2xl bg-emerald-500/25"></div>
    </section>
    ${isEveningOrBedtime ? `
    <div data-purpose="dashboard-evening-banner-skeleton" aria-hidden="true" class="min-h-[160px] sm:min-h-[112px] rounded-2xl p-4 bg-slate-900/85 border-2 border-[#00d2d3]/25 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 animate-pulse">
      <div class="flex items-center gap-3 flex-1 min-w-0">
        <div class="w-12 h-12 rounded-2xl bg-slate-800 border border-[#00d2d3]/25 shrink-0"></div>
        <div class="flex flex-col gap-1.5 flex-1 min-w-0">
          <div class="h-3.5 w-36 rounded-full bg-[#00d2d3]/20"></div>
          <div class="h-4 w-44 rounded-md bg-slate-700/80"></div>
          <div class="h-3 w-60 max-w-full rounded-md bg-slate-800"></div>
        </div>
      </div>
      <div class="w-full sm:w-44 h-11 rounded-xl bg-[#00d2d3]/20 shrink-0"></div>
    </div>
    ` : ''}
  `;
}

function renderNextLearningQuestSkeleton() {
  return `
    <section data-purpose="dashboard-next-quest-skeleton" aria-busy="true" aria-label="Loading Next Learning Quest" class="w-full min-h-[172px] sm:min-h-[96px] rounded-2xl sm:rounded-3xl bg-[#121c2e]/85 border-2 border-emerald-500/25 px-4 py-3.5 sm:px-5 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 min-w-0 animate-pulse">
      <div class="flex items-center gap-3.5 min-w-0 flex-1">
        <div class="w-12 h-12 rounded-2xl bg-cyan-500/15 border border-cyan-400/20 shrink-0"></div>
        <div class="flex flex-col gap-1.5 min-w-0 flex-1">
          <div class="flex items-center gap-1.5">
            <div class="h-3 w-28 rounded-full bg-emerald-500/25"></div>
            <div class="h-4 w-20 rounded-full bg-amber-500/15"></div>
          </div>
          <div class="h-5 w-44 rounded-lg bg-slate-700/80"></div>
          <div class="h-3 w-36 rounded-md bg-slate-800"></div>
        </div>
      </div>
      <div class="flex items-center justify-between sm:justify-end gap-3.5 shrink-0">
        <div class="w-12 h-12 rounded-full bg-slate-800 border-4 border-slate-700/60 shrink-0"></div>
        <div class="h-11 w-24 rounded-xl bg-emerald-500/25 shrink-0"></div>
      </div>
    </section>
  `;
}

function renderBonusStreaksSlotSkeleton() {
  return `
    <div data-purpose="dashboard-bonus-streaks-skeleton" aria-busy="true" aria-label="Loading Brush Streak and Weekly Challenge" class="grid grid-cols-1 md:grid-cols-2 gap-3.5 w-full max-w-full min-w-0 animate-pulse">
      <div class="min-h-[96px] bg-surface-container/75 rounded-2xl p-4 border-2 border-cyan-500/20 flex items-center justify-between gap-3">
        <div class="flex items-center gap-3 min-w-0 flex-1">
          <div class="w-12 h-12 rounded-2xl bg-cyan-950/60 border border-cyan-400/25 shrink-0"></div>
          <div class="flex flex-col gap-1.5 min-w-0 flex-1">
            <div class="h-2.5 w-24 rounded-full bg-cyan-400/20"></div>
            <div class="h-4 w-36 rounded-md bg-slate-700/80"></div>
            <div class="h-3 w-40 rounded-md bg-slate-800"></div>
          </div>
        </div>
        <div class="h-8 w-14 rounded-xl bg-cyan-500/15 shrink-0"></div>
      </div>
      <div class="min-h-[96px] bg-surface-container/75 rounded-2xl p-4 border-2 border-amber-500/20 flex items-center justify-between gap-3">
        <div class="flex items-center gap-3 min-w-0 flex-1">
          <div class="w-12 h-12 rounded-2xl bg-amber-950/60 border border-amber-400/25 shrink-0"></div>
          <div class="flex flex-col gap-1.5 min-w-0 flex-1">
            <div class="h-2.5 w-28 rounded-full bg-amber-400/20"></div>
            <div class="h-4 w-36 rounded-md bg-slate-700/80"></div>
            <div class="h-3 w-40 rounded-md bg-slate-800"></div>
          </div>
        </div>
        <div class="h-8 w-14 rounded-xl bg-amber-500/15 shrink-0"></div>
      </div>
    </div>
  `;
}

function renderAiQuestsSlotSkeleton() {
  return `
    <div data-purpose="dashboard-ai-quests-skeleton" aria-busy="true" aria-label="Loading AI Spark Quests" class="min-h-[220px] flex flex-col gap-3.5 w-full max-w-full min-w-0 animate-pulse">
      <div class="min-h-[76px] rounded-2xl p-4 bg-slate-900/80 border-2 border-cyan-400/20 flex items-center gap-3">
        <div class="w-12 h-12 rounded-2xl bg-slate-800 shrink-0"></div>
        <div class="flex flex-col gap-1.5 flex-1">
          <div class="h-4 w-36 rounded-md bg-slate-700/80"></div>
          <div class="h-3 w-56 rounded-md bg-slate-800"></div>
        </div>
      </div>
      <div class="min-h-[132px] bg-surface-container/60 border-2 border-dashed border-tertiary/20 rounded-3xl p-5 flex flex-col items-center justify-center gap-2.5">
        <div class="w-12 h-12 rounded-2xl bg-tertiary/15"></div>
        <div class="h-4 w-44 rounded-md bg-slate-700/80"></div>
        <div class="h-3 w-64 max-w-full rounded-md bg-slate-800"></div>
      </div>
    </div>
  `;
}

function renderDashboardSlotErrorCard({ buttonId, title, message, retryKey }) {
  return `
    <div role="status" data-purpose="dashboard-slot-error" data-slot-retry-group="${escapeHtml(retryKey)}" class="w-full rounded-2xl bg-surface-container/90 border-2 border-dashed border-amber-500/50 px-4 py-3.5 sm:px-5 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 card-shadow min-w-0">
      <div class="flex items-center gap-3 min-w-0">
        <div class="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/35 text-amber-300 flex items-center justify-center shrink-0">
          ${renderIcon('warning', { className: 'text-xl' })}
        </div>
        <div class="min-w-0">
          <p class="font-headline text-sm font-black text-inverse-surface leading-snug">${escapeHtml(title)}</p>
          <p class="text-xs font-medium text-on-surface-variant leading-snug mt-0.5">${escapeHtml(message)}</p>
        </div>
      </div>
      <button id="${escapeHtml(buttonId)}" type="button" data-dashboard-slot-retry="${escapeHtml(retryKey)}" aria-label="${escapeHtml(buildLabelInName('Try Again', `reload ${title}`))}" class="min-h-[44px] min-w-[44px] px-4 py-2 rounded-xl bg-secondary hover:brightness-110 active:scale-95 text-on-secondary font-headline font-black text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 chunky-btn-sm border border-secondary-container transition-all shrink-0 cursor-pointer whitespace-nowrap">
        ${renderIcon('refresh', { className: 'text-base' })}
        <span>Try Again</span>
      </button>
    </div>
  `;
}

export function renderDashboardView(options = {}) {
  const state = store.getState();
  const hero = state.selectedHero;
  // Calendar "get ready" chores only show for their kids, on their evening, and
  // "school days only" chores rest on no-school days (the Pi's newest school calendar).
  const todayKey = dayKey(Date.now());
  const choreOpts = { hero, schoolCalendar: getLastCalendarPlan()?.schoolCalendar || BUNDLED_SCHOOL_CALENDAR };
  const habitIslands = (state.habitIslands || []).filter((t) => isChoreForHeroToday(t, hero?.id, todayKey, choreOpts));
  const taskForest = (state.taskForest || []).filter((t) => isChoreForHeroToday(t, hero?.id, todayKey, choreOpts));
  const effectiveFocusHabits = resolveEffectiveFocusHabits(hero, state.parentSettings);

  if (typeof store.isOnboardingFirstQuest === 'function' && store.isOnboardingFirstQuest()) {
    const starterQuests = selectStarterQuests(habitIslands, taskForest, effectiveFocusHabits);
    return renderStarterDashboardView({ hero, starterQuests });
  }
  const orderedHabitIslands = sortQuestsByFocusHabits(habitIslands, effectiveFocusHabits);
  const orderedTaskForest = sortQuestsByFocusHabits(taskForest, effectiveFocusHabits);
  const aiQuests = store.getAiQuests(hero?.id);
  const todayStatus = typeof store.getTodayTaskStatusSnapshot === 'function'
    ? store.getTodayTaskStatusSnapshot(hero?.id)
    : null;
  const activePet = store.getActivePet();
  const pendingCount = state.pendingApprovals.filter(r => r.kidId === hero.id).length;
  const isEasyMode = store.isEasyMode();
  const resolveCatalog = typeof options.getCatalog === 'function' ? options.getCatalog : getCatalog;
  const jc = resolveCatalog('journeyCoordinator');
  const hasNextQuestCatalogs = Boolean(resolveCatalog('adaptiveMastery') && resolveCatalog('learningGames'));
  const journey = jc?.getDailyJourneySnapshot
    ? jc.getDailyJourneySnapshot(store, {
        heroId: hero?.id,
        now: options.now,
        phaseOverride: options.phaseOverride ?? dashboardPhasePreview,
        todayStatus
      })
    : null;
  const fallbackHour = (options.now ? new Date(options.now) : new Date()).getHours();
  const isEveningOrBedtime = journey
    ? journey.isEveningOrBedtime
    : (fallbackHour >= 17 || fallbackHour < 5);
  const journeyMarkup = jc
    ? (journey && jc.renderDashboardJourneyMarkup ? jc.renderDashboardJourneyMarkup(journey, hero) : '')
    : renderJourneySlotSkeleton({ isEveningOrBedtime });
  const journeySlotState = !jc ? 'loading' : (journeyMarkup && journeyMarkup.trim() ? 'ready' : 'empty');
  const nextQuestMarkup = hasNextQuestCatalogs
    ? renderDashboardNextLearningQuest(hero)
    : renderNextLearningQuestSkeleton();
  const nextQuestSlotState = !hasNextQuestCatalogs ? 'loading' : (nextQuestMarkup && nextQuestMarkup.trim() ? 'ready' : 'empty');
  const hasOfflineAiQuests = aiQuests.some((q) => q && q.source === 'offline');

  // Gentle Pet Needs Nudge: surfaces only when a need has quietly decayed
  // below a friendly threshold since the pet was last tended -- never
  // blocks anything, just a nudge to go say hello in the Sanctuary.
  const petNeeds = activePet ? store.getPetNeedsWithDecay(activePet.id) : null;
  const NEED_NUDGE_LABELS = { hunger: 'hungry', hygiene: 'a little grubby', joy: 'missing playtime', energy: 'low on energy' };
  const neediestStat = petNeeds
    ? Object.entries(petNeeds).sort((a, b) => a[1] - b[1])[0]
    : null;
  const showPetNeedsNudge = Boolean(neediestStat && neediestStat[1] < 55);
  const dailyBrushStreakCount = hero?.brushStreakData?.count ?? hero?.brushStreak ?? state.brushStreak ?? 0;
  const brushStreakMultiplier = typeof store.getBrushStreakMultiplier === 'function'
    ? store.getBrushStreakMultiplier(hero)
    : 1.0;
  const activeWeeklyChallengeInfo = getCurrentWeeklyChallenge();
  const activeWeeklyChallenge = activeWeeklyChallengeInfo?.challenge;
  const weeklyChallengeState = typeof store.getWeeklyChallengeState === 'function'
    ? store.getWeeklyChallengeState(hero?.id)
    : { progress: 0, target: activeWeeklyChallenge?.targetCount || 3, completed: false };

  const xpCurrent = Number(hero?.xp) || 0;
  const xpNext = Number(hero?.xpNext) || 100;
  const xpPercent = Math.min(100, Math.max(0, (xpCurrent / xpNext) * 100));
  const activeExpeditions = Array.isArray(hero?.activeExpeditions) ? hero.activeExpeditions : (state.activeExpeditions || []);

  // Consolidated contextual alerts (rendered only when at least one alert is active)
  const activeAlerts = [];
  if (hero.isScreenTimePaused) {
    activeAlerts.push(`
      <div class="bg-linear-to-r from-amber-500/20 via-orange-500/15 to-transparent border-2 border-amber-500/50 rounded-2xl px-3.5 py-2.5 flex items-center gap-3 animate-fade-in">
        <div class="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center justify-center text-xl shrink-0">
          🦖🌙
        </div>
        <div class="flex flex-col min-w-0 flex-1">
          <span class="font-headline text-[11px] font-black text-amber-300 uppercase tracking-wide flex items-center gap-1">
            <span>Screen Time Curfew / Lock Active</span>
            ${renderIcon('bedtime', { className: 'text-xs' })}
          </span>
          <p class="text-xs font-bold text-inverse-surface leading-snug line-clamp-2">
            ${escapeHtml(hero.screenTimeLockMessage || 'Rex says: Great job today! Time to play outside or get cozy for bedtime! 🦖🌙')}
          </p>
        </div>
      </div>
    `);
  }
  if (activeExpeditions.length > 0) {
    activeAlerts.push(`
      <div class="bg-linear-to-r from-emerald-950/70 via-surface-container to-teal-950/70 border-2 border-emerald-500/50 rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-3 shadow-sm w-full max-w-full min-w-0">
        <div class="flex items-center gap-2.5 min-w-0 flex-1">
          <span class="text-xl animate-bounce shrink-0">🎒🧭</span>
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="font-headline text-xs font-black text-emerald-300 truncate">Companion Pet Exploring</span>
              <span class="bg-emerald-500/20 text-emerald-300 text-[9px] font-black px-2 py-0.5 rounded-full border border-emerald-500/40 whitespace-nowrap">
                ${activeExpeditions.length} Out
              </span>
            </div>
            <div class="text-[11px] text-on-surface-variant font-bold mt-0.5 truncate">
              ${escapeHtml(activeExpeditions.map(e => `${e.petName} (${e.biomeName})`).join(' • '))}
            </div>
          </div>
        </div>
        <button id="dash-open-expeditions-btn" class="bg-primary text-on-primary font-headline text-xs font-black px-3.5 py-2 min-h-[44px] rounded-xl chunky-btn-sm border-primary-container hover:brightness-110 active:scale-95 flex items-center gap-1 shrink-0">
          ${renderIcon('explore', { className: 'text-sm' })} Camp
        </button>
      </div>
    `);
  }
  if (showPetNeedsNudge) {
    activeAlerts.push(`
      <div class="bg-gradient-to-r from-primary/15 via-emerald-500/10 to-transparent border-2 border-primary/40 rounded-2xl px-3.5 py-2.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 animate-fade-in">
        <div class="flex items-center gap-3 min-w-0 flex-1">
          <div class="w-10 h-10 rounded-xl bg-primary/15 text-primary border border-primary/40 flex items-center justify-center text-xl shrink-0 overflow-hidden shadow-inner p-1">
            ${
              safeImageUrl(activePet?.avatar)
                ? `<img src="${escapeHtml(safeImageUrl(activePet.avatar))}" alt="${escapeHtml(activePet.name || 'Pet')}" data-dash-fallback-next class="w-full h-full object-contain select-none" /><span class="hidden text-xl select-none">${escapeHtml(activePet?.emoji || '🦖')}</span>`
                : `<span class="text-xl select-none">${escapeHtml(activePet?.emoji || '🦖')}</span>`
            }
          </div>
          <div class="flex flex-col min-w-0">
            <span class="font-headline text-[11px] font-black text-primary uppercase tracking-wide">Sanctuary Check-In</span>
            <p class="text-xs font-bold text-inverse-surface leading-snug line-clamp-2">
              ${escapeHtml(activePet?.name || 'Your companion')} is feeling ${NEED_NUDGE_LABELS[neediestStat[0]] || 'a bit low'}! Swing by the Pet Sanctuary to say hello. 🦖
            </p>
          </div>
        </div>
        <button id="dash-pet-needs-nudge-btn" class="w-full sm:w-auto bg-primary text-on-primary font-headline text-xs font-black px-3.5 py-2 min-h-[44px] rounded-xl chunky-btn flex items-center justify-center gap-1.5 hover:brightness-110 active:scale-95 shadow-sm shrink-0">
          ${renderIcon('pets', { className: 'text-base' })} Visit Sanctuary
        </button>
      </div>
    `);
  }
  if (isEasyMode) {
    activeAlerts.push(`
      <div class="bg-linear-to-r from-primary/15 via-secondary/15 to-transparent border-2 border-primary/40 rounded-2xl px-3.5 py-2.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 text-xs animate-fade-in w-full max-w-full min-w-0">
        <div class="flex items-center gap-2.5 min-w-0 flex-1">
          <div class="w-9 h-9 rounded-xl bg-primary text-on-primary flex items-center justify-center text-lg shrink-0 shadow-xs">
            ${renderIcon('volume_up', { filled: true })}
          </div>
          <div class="min-w-0 flex-1">
            <span class="font-headline font-black text-primary flex items-center gap-1 flex-wrap">
              Rex Spoken Voice Guide Active (Age 3-4)
              <span class="bg-primary/20 text-primary text-[8px] font-black uppercase px-2 py-0.5 rounded-full">Easy Mode</span>
            </span>
            <span class="text-[11px] text-on-surface-variant font-bold block leading-snug">Tap any card to hear Rex. Tap the green Done check or Battle to finish!</span>
          </div>
        </div>
        <button id="dash-voice-welcome-btn" class="w-full sm:w-auto bg-linear-to-r from-primary to-emerald-500 text-on-primary font-headline text-xs font-black px-4 py-2 min-h-[44px] rounded-xl chunky-btn flex items-center justify-center gap-1.5 hover:brightness-110 active:scale-95 shadow-sm shrink-0 animate-pulse border-2 border-primary-container" title="Listen to Rex's daily guidance">
          ${renderIcon('record_voice_over', { className: 'text-base animate-bounce' })} Hear Rex!
        </button>
      </div>
    `);
  }

  return `
    <div class="max-w-5xl mx-auto px-3 sm:px-4 pt-3 sm:pt-4 pb-28 flex flex-col gap-4 sm:gap-5 animate-fade-in w-full max-w-full min-w-0 overflow-x-hidden">
      <!-- SLIM HERO & COMPANION SUMMARY STRIP -->
      <section class="bg-surface-container rounded-2xl px-3.5 py-2.5 sm:px-4 sm:py-3 border-2 border-surface-bright card-shadow flex flex-col md:flex-row md:items-center justify-between gap-2.5 sm:gap-3 relative overflow-hidden w-full max-w-full min-w-0">
        <div class="absolute -right-8 -bottom-8 w-36 h-36 rounded-full bg-primary/10 blur-2xl pointer-events-none"></div>

        <!-- Left: Hero Avatar, Name, Streak, Screen Time & Slim XP Bar -->
        <div class="flex items-center gap-3 w-full md:w-auto relative min-w-0 flex-1">
          <button type="button" id="dash-hero-avatar-trigger" class="btn-reset relative shrink-0 w-12 h-12 min-w-[48px] min-h-[48px] cursor-pointer hover:scale-105 active:scale-95 transition-transform animate-idle-bob" title="Tap your hero to giggle or do a backflip!" aria-label="${escapeHtml(buildLabelInName(`LV ${safeNumber(hero.level, 1)}`, `Tap ${hero.name} to giggle or do a backflip`))}">
            <div class="w-full h-full rounded-xl bg-surface-container-high border-2 border-primary overflow-hidden flex items-center justify-center shadow-inner">
              <img id="dash-hero-avatar-img" class="w-full h-full object-cover select-none" width="48" height="48" decoding="async" fetchpriority="high" src="${escapeHtml(safeImageUrl(hero.avatar, KID_AVATARS[0].url))}" alt="${escapeHtml(hero.name)}" />
            </div>
            <div class="absolute -bottom-1 -right-1 bg-secondary text-on-secondary font-headline text-[9px] font-black px-1.5 py-0.2 rounded-md shadow-sm leading-tight">
              LV ${safeNumber(hero.level, 1)}
            </div>
          </button>

          <div class="flex flex-col min-w-0 flex-1 gap-1">
            <div class="flex items-center flex-wrap gap-1.5 sm:gap-2">
              <h1 class="font-headline text-base sm:text-lg font-black text-inverse-surface truncate" title="${escapeHtml(hero.title || '')}">${escapeHtml(hero.name)}</h1>
              <span class="text-[11px] bg-secondary-container/40 text-secondary font-black px-2 py-0.5 rounded-full border border-secondary-container flex items-center gap-1 whitespace-nowrap">
                <span>🔥 ${safeNumber(hero.streak)} Day Streak</span>
                ${store.getPetStreakShield().isActive ? '<span class="text-[9px] badge-opaque-primary px-1.5 py-0.5 rounded-full font-black" title="Pet Streak Shield Active! Joyful companions protect your streak">🛡️ Shield</span>' : ''}
              </span>
              <span class="flex items-center gap-1 text-[11px] font-bold ${hero.isScreenTimePaused ? 'text-amber-300 bg-amber-500/20 border-amber-500/40' : 'text-sky-300 bg-sky-500/15 border-sky-500/30'} px-2 py-0.5 rounded-full border whitespace-nowrap">
                ${renderIcon(hero.isScreenTimePaused ? 'pause_circle' : 'schedule', { className: 'text-xs' })}
                <span>Screen Time: <strong>${safeNumber(hero.screenTimeMinutes)}m</strong></span>
                ${hero.isScreenTimePaused ? '<span class="text-[9px] bg-amber-400 text-slate-900 uppercase px-1 rounded font-black">Locked</span>' : ''}
              </span>
              <!-- Phone-only Gold Points chip: the header hides its Points pill below sm to fit -->
              <span id="dash-mobile-points" title="Gold Points: Used for Real-Life Rewards (Needs Parent Approval)" class="sm:hidden flex items-center gap-1 text-[11px] font-bold text-tertiary bg-tertiary/15 border border-tertiary/30 px-2 py-0.5 rounded-full whitespace-nowrap">
                ${renderIcon('star', { className: 'text-xs', filled: true })}
                <span>Gold Points: <strong>${escapeHtml(getGoldPointsDisplay(hero))}</strong></span>
              </span>
              ${pendingCount > 0 ? `<span class="text-tertiary text-[10px] font-black bg-tertiary/15 px-2 py-0.5 rounded-full border border-tertiary/30 whitespace-nowrap">⭐ ${pendingCount} Pending</span>` : ''}
            </div>

            <!-- Slim Hero XP Progress Bar -->
            <div class="flex items-center gap-2">
              <div class="w-32 sm:w-44 bg-surface-container-lowest h-2 rounded-full overflow-hidden border border-surface-container-highest relative shadow-inner shrink-0">
                <div class="bg-linear-to-r from-primary to-primary-container h-full rounded-full transition-all duration-500" style="width: ${xpPercent}%;"></div>
              </div>
              <span class="text-[10px] text-on-surface-variant font-bold whitespace-nowrap">${xpCurrent} / ${xpNext} XP to Level ${(safeNumber(hero.level, 1) || 1) + 1}</span>
            </div>
          </div>
        </div>

        <!-- Right: Compact Companion Shortcut to Sanctuary -->
        ${
          hero.hasChosenStarterPet && hero.unlockedPetIds && hero.unlockedPetIds.length > 0
            ? `
        <div class="w-full md:w-auto bg-surface-container-high px-2.5 py-1.5 rounded-xl border border-secondary-container/40 flex items-center justify-between md:justify-start gap-2.5 shrink-0">
          <div class="flex items-center gap-2 min-w-0">
            <button type="button" class="btn-reset relative shrink-0 w-11 h-11 min-w-[44px] min-h-[44px] cursor-pointer active:scale-95 transition-transform animate-idle-bob" id="dash-active-pet-trigger" title="Tap your pet to giggle or do a backflip!" aria-label="${escapeHtml(buildLabelInName(`Lv${safeNumber(store.getPetLevel(activePet.id), 1)}`, `Tap ${activePet.name} to giggle or do a backflip`))}">
              <div class="w-full h-full rounded-xl bg-surface-container overflow-hidden border-2 border-secondary flex items-center justify-center">
                <img id="dash-active-pet-img" class="w-full h-full object-contain p-0.5 select-none" width="44" height="44" decoding="async" fetchpriority="high" src="${escapeHtml(safeImageUrl(activePet.avatar))}" alt="${escapeHtml(activePet.name)}" />
              </div>
              <div class="absolute -top-1 -right-1 bg-primary text-on-primary text-[8px] font-black px-1 rounded leading-tight shadow-xs">Lv${safeNumber(store.getPetLevel(activePet.id), 1)}</div>
            </button>
            <div class="flex flex-col min-w-0 leading-tight">
              <span class="font-headline text-xs font-black text-secondary flex items-center gap-1 truncate">
                ${escapeHtml(activePet.name)}
                ${renderIcon('verified', { className: 'text-xs text-primary' })}
              </span>
              <span class="text-[10px] text-on-surface-variant font-bold truncate">${escapeHtml(activePet.title)}</span>
            </div>
          </div>

          <button id="dash-to-pen-btn" class="bg-primary text-on-primary font-headline text-xs font-black px-3.5 py-2 min-h-[44px] rounded-xl chunky-btn-sm border-primary-container hover:brightness-110 active:scale-95 shrink-0">
            Sanctuary
          </button>
        </div>
        `
            : `
        <div class="w-full md:w-auto bg-surface-container-high px-2.5 py-1.5 rounded-xl border border-secondary-container/40 flex items-center justify-between md:justify-start gap-2.5 shrink-0">
          <div class="flex items-center gap-2 min-w-0">
            <button type="button" class="btn-reset w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-secondary-container/20 border-2 border-secondary flex items-center justify-center shrink-0 animate-pulse cursor-pointer active:scale-95 transition-transform" id="dash-active-pet-trigger" aria-label="Visit Pet Sanctuary to meet companions">
              ${renderIcon('pets', { className: 'text-secondary text-2xl', filled: true })}
            </button>
            <div class="flex flex-col min-w-0 leading-tight">
              <span class="font-headline text-xs font-black text-secondary flex items-center gap-1">
                Pet Sanctuary
                <span class="bg-primary/20 text-primary text-[8px] font-black uppercase px-1.5 py-0.2 rounded-full border border-primary/40">New!</span>
              </span>
              <span class="text-[10px] text-on-surface-variant font-bold truncate">Meet your companions</span>
            </div>
          </div>

          <button id="dash-to-pen-btn" class="bg-linear-to-r from-primary to-secondary text-on-primary font-headline text-xs font-black px-3.5 py-2 min-h-[44px] rounded-xl chunky-btn-sm border-primary-container hover:brightness-110 active:scale-95 flex items-center gap-1 shrink-0">
            ${renderIcon('pets', { className: 'text-sm' })} Sanctuary
          </button>
        </div>
        `
        }
      </section>

      <!-- CONSOLIDATED CONTEXTUAL ALERT SLOT (only renders when an alert is active) -->
      ${activeAlerts.length > 0 ? `
      <section id="dashboard-alerts-slot" class="flex flex-col gap-2.5 w-full max-w-full min-w-0" aria-label="Active Notices">
        ${activeAlerts.join('')}
      </section>
      ` : ''}

      <!-- Rex AGY Proactive Check-In Nudge Container (fixed-height reserved slot to prevent layout shift) -->
      <div id="rex-proactive-container" class="min-h-[68px] w-full">${renderProactiveCheckinContent(proactiveCheckinCache.get(hero?.id || 'default'))}</div>

      <!-- TODAY'S ADVENTURE ARC, AI SPARK SPOTLIGHT & EVENING SANCTUARY (lazy-hydrated via journeyCoordinator) -->
      <div id="dash-journey-slot" data-slot-state="${journeySlotState}" class="flex flex-col gap-4 w-full max-w-full min-w-0">${journeyMarkup}</div>

      <!-- COMPACT NEXT LEARNING QUEST CARD (powered by adaptive mastery engine) -->
      <div id="dashboard-next-quest-slot" data-slot-state="${nextQuestSlotState}" class="w-full">${nextQuestMarkup}</div>

      <!-- ZONE 1: Habit Islands (Preset Positive Behaviors) -->
      <section class="flex flex-col gap-3.5">
        <div class="flex justify-between items-center px-1">
          <div class="flex items-center gap-2.5">
            <span class="text-2xl leading-none flex items-center justify-center select-none drop-shadow-xs" role="img" aria-label="Habit Islands">🏝️</span>
            <h2 class="font-headline text-xl font-black text-inverse-surface">Habit Islands</h2>
          </div>
          <span class="text-xs font-bold text-on-surface-variant">Daily Positive Habits</span>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5 w-full min-w-0">
          ${orderedHabitIslands
            .map((h) => {
              const matchedFocus = matchFocusHabit(h, effectiveFocusHabits, { getTaskAliasGroup });
              const pendingApproval = todayStatus && typeof todayStatus.getPendingApproval === 'function'
                ? todayStatus.getPendingApproval(h.id)
                : (typeof store.getPendingTaskApproval === 'function' ? store.getPendingTaskApproval(h.id, hero.id) : null);
              const isPending = Boolean(pendingApproval) || (todayStatus ? todayStatus.isPending(h.id) : store.isTaskPendingApproval(h.id, hero.id));
              const hasPendingPhoto = Boolean(pendingApproval && (pendingApproval.hasPhotoProof || pendingApproval.photoUrl));
              const completionsToday = todayStatus ? todayStatus.getCompletionsToday(h.id) : store.getTaskCompletionsToday(h.id, hero.id);
              const completedTodayCount = completionsToday.length;
              const isNeedsRedo = todayStatus ? todayStatus.isNeedsRedo(h.id) : (store.isTaskNeedsRedo ? store.isTaskNeedsRedo(h.id, hero.id) : false);

              let btnClass = 'tactile-check-ready';
              let statusBadge = '';
              let btnTitle = 'Complete Habit';
              let pendingBadgeHtml = '';

              if (isPending) {
                btnClass = 'tactile-check-pending animate-pulse';
                btnTitle = 'Waiting for Parent Approval';
                pendingBadgeHtml = `<span class="absolute -top-1.5 -right-1.5 bg-amber-400 text-slate-900 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-black shadow-sm border border-amber-200" title="Pending Parent Approval">⏳</span>`;
                statusBadge = `
                  <span class="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1 shadow-xs whitespace-nowrap">
                    ${renderIcon('hourglass_empty', { className: 'text-[11px] animate-spin' })} Pending Parent ⭐
                  </span>
                `;
              } else if (isNeedsRedo) {
                btnClass = 'tactile-check-ready animate-pulse border-amber-400 bg-amber-500/30';
                btnTitle = 'Needs Redo: Tap to retry today!';
                pendingBadgeHtml = `<span class="absolute -top-1.5 -right-1.5 bg-amber-500 text-slate-900 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-black shadow-sm border border-amber-200" title="Needs Redo">🔄</span>`;
                statusBadge = `
                  <span class="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1 shadow-xs whitespace-nowrap">
                    ${renderIcon('restart_alt', { className: 'text-[11px]' })} Needs Redo: Try again!
                  </span>
                `;
              } else if (completedTodayCount > 0) {
                btnClass = 'tactile-check-ready';
                btnTitle = `Completed ${completedTodayCount}x today • Tap to complete again`;
                pendingBadgeHtml = `<span class="absolute -top-1.5 -right-1.5 bg-primary text-slate-900 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-black shadow-sm border border-emerald-200" title="Completed Today">⭐</span>`;
                statusBadge = `
                  <span class="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-primary/20 text-primary border border-primary/40 flex items-center gap-1 shadow-xs whitespace-nowrap">
                    ${renderIcon('verified', { className: 'text-[11px]' })} Done ${completedTodayCount}x today ⭐
                  </span>
                `;
              }

              const isToothbrushHabit = h.isAR || h.id?.includes('brush') || h.id === 'toothbrush_adventure_battle';

              const escapedHabitId = escapeHtml(h.id);
              return `
              <div data-habit-card-id="${escapedHabitId}" class="habit-card-item interactive-card tactile-card bg-surface-container rounded-3xl p-3.5 sm:p-4 flex items-center justify-between gap-2.5 sm:gap-3.5 border-2 ${
                isPending
                  ? 'border-amber-500/50 bg-surface-container'
                  : isNeedsRedo
                  ? 'border-amber-400/80 bg-amber-500/5'
                  : completedTodayCount > 0
                  ? 'border-primary/40 bg-surface-container'
                  : 'border-surface-container-highest bg-surface-container'
              } w-full max-w-full min-w-0 transition-all cursor-pointer">
                <div class="flex items-center gap-2.5 sm:gap-3 flex-1 min-w-0">
                  <!-- Dedicated Material Symbol Container with Speaker Badge -->
                  <div class="relative shrink-0">
                    <div class="flex items-center justify-center w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-slate-800 text-amber-400 border border-slate-700/50 shadow-inner">
                      ${renderIcon(h.icon || 'star', { className: 'text-2xl select-none', filled: true })}
                    </div>
                    <span class="quest-speaker-badge absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-emerald-500 border-2 border-surface-container flex items-center justify-center text-[#062419] shadow-xs overflow-hidden" aria-hidden="true" title="Tap card to hear Rex">
                      ${renderIcon('volume_up', { className: 'font-black leading-none select-none', style: 'font-size: 12px; line-height: 1;', filled: true })}
                    </span>
                  </div>
                  <div class="flex flex-col min-w-0 flex-1">
                    <div class="flex items-center gap-2 min-w-0">
                      <h3 class="font-headline text-sm sm:text-base font-bold text-inverse-surface leading-snug truncate min-w-0">
                        <button type="button" data-habit-card-id="${escapedHabitId}" data-is-ar="${isToothbrushHabit ? 'true' : 'false'}" aria-label="${escapeHtml(h.title)}, hear Rex explain" title="Tap card to hear Rex" class="stretched-action btn-reset habit-card-primary-btn w-full truncate text-left">${escapeHtml(h.title)}</button>
                      </h3>
                      ${renderFocusBadge(matchedFocus)}
                      <span class="quest-speaking-pill hidden items-center gap-1 bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 text-[10px] font-black px-2 py-0.5 rounded-full shrink-0 whitespace-nowrap" aria-hidden="true">
                        <span aria-hidden="true" class="flex items-end gap-0.5 h-2.5">
                          <span class="w-0.5 h-1.5 bg-emerald-400 rounded-full animate-pulse"></span>
                          <span class="w-0.5 h-2.5 bg-emerald-400 rounded-full animate-pulse"></span>
                          <span class="w-0.5 h-1 bg-emerald-400 rounded-full animate-pulse"></span>
                        </span>
                        <span>Rex is speaking...</span>
                      </span>
                    </div>
                    <p class="text-xs text-on-surface-variant line-clamp-1 mt-0.5">${escapeHtml(h.desc)}</p>
                    ${isNeedsRedo ? `
                      <p class="text-[11px] text-amber-300 font-bold mt-1 flex items-center gap-1">
                        ${renderIcon('restart_alt', { className: 'text-xs' })} Rex says: Let's do a quick redo and earn those rewards!
                      </p>
                    ` : ''}
                    
                    <div class="flex items-center flex-wrap gap-1.5 sm:gap-2 text-[11px] sm:text-xs font-black mt-1">
                      <span class="text-secondary flex items-center gap-0.5 whitespace-nowrap">
                        ${renderIcon('monetization_on', { className: 'text-sm' })} +${safeNumber(h.coins ?? h.tokens ?? 10, 10)} ${COINS}
                      </span>
                      <span class="text-tertiary flex items-center gap-0.5 whitespace-nowrap">
                        ${renderIcon('star', { className: 'text-sm' })} +${safeNumber(h.points)} Points
                      </span>
                      <button type="button" data-habit-proof-id="${escapedHabitId}"${isPending ? ' disabled aria-disabled="true"' : ''} aria-label="${escapeHtml(buildLabelInName(isPending ? (hasPendingPhoto ? 'Photo Sent' : 'Pending Review') : 'Photo +5', isPending ? (hasPendingPhoto ? `Photo proof sent for ${h.title}` : `${h.title} is pending parent review`) : `Add photo proof for ${h.title}`))}" class="habit-proof-btn relative z-10 inline-flex items-center gap-1 ${isPending ? (hasPendingPhoto ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300 cursor-default opacity-90' : 'bg-surface-container-high border-slate-600/60 text-on-surface-variant cursor-default opacity-80') : 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/40 active:scale-95'} border font-headline text-[10px] sm:text-xs font-bold px-3 py-1.5 rounded-xl min-w-[44px] min-h-[44px] shadow-xs transition-all shrink-0" title="${isPending ? (hasPendingPhoto ? 'Photo proof sent — waiting for parent review' : 'Waiting for parent review') : 'Snap photo proof for +5 bonus coins!'}">
                        ${isPending ? (hasPendingPhoto ? `${renderIcon('photo_camera', { className: 'text-sm' })}${renderIcon('check_circle', { className: 'text-xs -ml-0.5', filled: true })}` : renderIcon('schedule', { className: 'text-sm' })) : renderIcon('photo_camera', { className: 'text-sm' })}
                        <span>${isPending ? (hasPendingPhoto ? 'Photo Sent' : 'Pending Review') : 'Photo +5'}</span>
                      </button>
                      ${statusBadge}
                    </div>
                  </div>
                </div>

                ${
                  isToothbrushHabit
                    ? `
                  <div class="flex items-center justify-center shrink-0 pl-2.5 sm:pl-3 border-l border-slate-700/70">
                    <button type="button" data-habit-ar-id="${escapedHabitId}" aria-label="${escapeHtml(buildLabelInName(isPending ? 'Pending' : 'Battle', isPending ? `${h.title} submitted, pending parent approval` : `Start ${h.title} AR Battle`))}" class="habit-ar-launch-btn relative z-10 ${isPending ? 'bg-amber-400 border-amber-700 text-slate-950' : 'bg-error-container border-red-950 text-on-error-container'} font-headline text-xs font-black min-w-[56px] min-h-[56px] px-4 py-2.5 rounded-2xl chunky-btn shadow-chunky-sm flex items-center justify-center gap-1.5 hover:brightness-110 active:scale-95 shrink-0" title="${isPending ? 'Toothbrush Battle Submitted (Pending Parent)' : 'Launch Toothbrush AR Battle'}">
                      ${renderIcon(isPending ? 'hourglass_top' : 'play_arrow', { className: 'text-base' })}
                      <span>${isPending ? 'Pending' : 'Battle'}</span>
                    </button>
                  </div>
                `
                    : `
                  <div class="flex items-center justify-center shrink-0 pl-2.5 sm:pl-3 border-l border-slate-700/70">
                    <button type="button" data-habit-id="${escapedHabitId}" aria-label="${escapeHtml(buildLabelInName(isPending ? 'Pending' : 'Done', isPending ? `Waiting for parent approval on ${h.title}` : `Mark ${h.title} as Done`))}" class="habit-check-btn tactile-check-btn ${btnClass} rounded-2xl w-14 h-14 min-w-[56px] min-h-[56px] sm:w-16 sm:h-16 sm:min-w-xl sm:min-h-xl flex flex-col items-center justify-center gap-0.5 shrink-0 active:scale-95 shadow-chunky-sm relative z-10" title="${btnTitle}">
                      ${renderIcon(isPending ? 'hourglass_top' : 'check', { className: `text-xl sm:text-2xl font-black leading-none ${isPending ? 'text-slate-950' : 'text-white'}`, filled: true })}
                      <span class="font-headline font-black uppercase leading-none ${isPending ? 'text-[8px] sm:text-[9px] tracking-tight text-slate-950' : 'text-[9px] sm:text-[10px] tracking-wider text-white'}">${isPending ? 'Pending' : 'Done'}</span>
                      ${pendingBadgeHtml}
                    </button>
                  </div>
                `
                }
              </div>
            `;
            })
            .join('')}
        </div>
      </section>

      <!-- ZONE 2: Task Forest (Daily Chores & Routines) -->
      <section class="flex flex-col gap-3.5 w-full max-w-full min-w-0">
        <div class="flex justify-between items-center px-1">
          <div class="flex items-center gap-2">
            ${renderIcon('forest', { className: 'text-primary text-2xl', filled: true })}
            <h2 class="font-headline text-xl font-black text-inverse-surface">Task Forest</h2>
          </div>
          <span class="text-xs font-bold text-primary">Scheduled Chores & Routines</span>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5 w-full min-w-0">
          ${orderedTaskForest
            .map((t) => {
              const matchedFocus = matchFocusHabit(t, effectiveFocusHabits, { getTaskAliasGroup });
              const pendingApproval = todayStatus && typeof todayStatus.getPendingApproval === 'function'
                ? todayStatus.getPendingApproval(t.id)
                : (typeof store.getPendingTaskApproval === 'function' ? store.getPendingTaskApproval(t.id, hero.id) : null);
              const isPending = Boolean(pendingApproval) || (todayStatus ? todayStatus.isPending(t.id) : store.isTaskPendingApproval(t.id, hero.id));
              const hasPendingPhoto = Boolean(pendingApproval && (pendingApproval.hasPhotoProof || pendingApproval.photoUrl));
              const completionsToday = todayStatus ? todayStatus.getCompletionsToday(t.id) : store.getTaskCompletionsToday(t.id, hero.id);
              const completedTodayCount = completionsToday.length;
              const isNeedsRedo = todayStatus ? todayStatus.isNeedsRedo(t.id) : (store.isTaskNeedsRedo ? store.isTaskNeedsRedo(t.id, hero.id) : false);

              let btnClass = 'tactile-check-ready';
              let statusBadge = '';
              let btnTitle = 'Complete Chore';
              let pendingBadgeHtml = '';

              if (isPending) {
                btnClass = 'tactile-check-pending animate-pulse';
                btnTitle = 'Waiting for Parent Approval';
                pendingBadgeHtml = `<span class="absolute -top-1.5 -right-1.5 bg-amber-400 text-slate-900 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-black shadow-sm border border-amber-200" title="Pending Parent Approval">⏳</span>`;
                statusBadge = `
                  <span class="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1 shadow-xs whitespace-nowrap">
                    ${renderIcon('hourglass_empty', { className: 'text-[11px] animate-spin' })} Pending Parent ⭐
                  </span>
                `;
              } else if (isNeedsRedo) {
                btnClass = 'tactile-check-ready animate-pulse border-amber-400 bg-amber-500/30';
                btnTitle = 'Needs Redo: Tap to retry today!';
                pendingBadgeHtml = `<span class="absolute -top-1.5 -right-1.5 bg-amber-500 text-slate-900 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-black shadow-sm border border-amber-200" title="Needs Redo">🔄</span>`;
                statusBadge = `
                  <span class="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1 shadow-xs whitespace-nowrap">
                    ${renderIcon('restart_alt', { className: 'text-[11px]' })} Needs Redo: Try again!
                  </span>
                `;
              } else if (completedTodayCount > 0) {
                btnClass = 'tactile-check-ready';
                btnTitle = `Completed ${completedTodayCount}x today • Tap to complete again`;
                pendingBadgeHtml = `<span class="absolute -top-1.5 -right-1.5 bg-primary text-slate-900 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-black shadow-sm border border-emerald-200" title="Completed Today">⭐</span>`;
                statusBadge = `
                  <span class="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-primary/20 text-primary border border-primary/40 flex items-center gap-1 shadow-xs whitespace-nowrap">
                    ${renderIcon('verified', { className: 'text-[11px]' })} Done ${completedTodayCount}x today ⭐
                  </span>
                `;
              }

              const escapedTaskId = escapeHtml(t.id);
              return `
              <div data-task-card-id="${escapedTaskId}" class="task-card-item interactive-card tactile-card bg-surface-container rounded-3xl p-3.5 sm:p-4 flex items-center justify-between gap-2.5 sm:gap-3.5 border-2 ${
                isPending
                  ? 'border-amber-500/50 bg-surface-container'
                  : isNeedsRedo
                  ? 'border-amber-400/80 bg-amber-500/5'
                  : completedTodayCount > 0 && !t.isAR
                  ? 'border-primary/40 bg-surface-container'
                  : 'border-surface-container-highest bg-surface-container'
              } w-full max-w-full min-w-0 transition-all cursor-pointer">
                <div class="flex items-center gap-2.5 sm:gap-3 flex-1 min-w-0">
                  <!-- Dedicated Material Symbol Container with Speaker Badge -->
                  <div class="relative shrink-0">
                    <div class="flex items-center justify-center w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-slate-800 text-emerald-400 border border-slate-700/50 shadow-inner">
                      ${renderIcon(t.icon || 'star', { className: 'text-2xl select-none', filled: true })}
                    </div>
                    <span class="quest-speaker-badge absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-emerald-500 border-2 border-surface-container flex items-center justify-center text-[#062419] shadow-xs overflow-hidden" aria-hidden="true" title="Tap card to hear Rex">
                      ${renderIcon('volume_up', { className: 'font-black leading-none select-none', style: 'font-size: 12px; line-height: 1;', filled: true })}
                    </span>
                  </div>
                  <div class="flex flex-col min-w-0 flex-1">
                    <div class="flex items-center gap-1.5 flex-wrap">
                      <span class="text-[9px] font-black uppercase text-secondary bg-surface-container-high px-2 py-0.5 rounded-md">${escapeHtml(t.timeWindow)}</span>
                      ${t.isAR ? `<span class="text-[9px] font-black uppercase text-error bg-error/15 px-2 py-0.5 rounded-md">AR Mode</span>` : ''}
                      ${renderFocusBadge(matchedFocus, 'xs')}
                    </div>
                    <div class="flex items-center gap-2 min-w-0 mt-0.5">
                      <h3 class="font-headline text-sm sm:text-base font-bold text-inverse-surface leading-snug truncate min-w-0">
                        <button type="button" data-task-card-id="${escapedTaskId}" data-is-ar="${t.isAR ? 'true' : 'false'}" aria-label="${escapeHtml(t.title)}, hear Rex explain" title="Tap card to hear Rex" class="stretched-action btn-reset task-card-primary-btn w-full truncate text-left">${escapeHtml(t.title)}</button>
                      </h3>
                      <span class="quest-speaking-pill hidden items-center gap-1 bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 text-[10px] font-black px-2 py-0.5 rounded-full shrink-0 whitespace-nowrap" aria-hidden="true">
                        <span aria-hidden="true" class="flex items-end gap-0.5 h-2.5">
                          <span class="w-0.5 h-1.5 bg-emerald-400 rounded-full animate-pulse"></span>
                          <span class="w-0.5 h-2.5 bg-emerald-400 rounded-full animate-pulse"></span>
                          <span class="w-0.5 h-1 bg-emerald-400 rounded-full animate-pulse"></span>
                        </span>
                        <span>Rex is speaking...</span>
                      </span>
                    </div>
                    ${isNeedsRedo ? `
                      <p class="text-[11px] text-amber-300 font-bold mt-1 flex items-center gap-1">
                        ${renderIcon('restart_alt', { className: 'text-xs' })} Rex says: Let's do a quick redo and earn those rewards!
                      </p>
                    ` : ''}
                    
                    <div class="flex items-center flex-wrap gap-1.5 sm:gap-2 text-[11px] sm:text-xs font-black mt-1">
                      <span class="text-secondary flex items-center gap-0.5 whitespace-nowrap">
                        ${renderIcon('monetization_on', { className: 'text-sm' })} +${safeNumber(t.coins)} ${COINS}
                      </span>
                      <span class="text-tertiary flex items-center gap-0.5 whitespace-nowrap">
                        ${renderIcon('star', { className: 'text-sm' })} +${safeNumber(t.points)} Points
                      </span>
                      ${!t.isAR ? `
                        <button type="button" data-task-proof-id="${escapedTaskId}"${isPending ? ' disabled aria-disabled="true"' : ''} aria-label="${escapeHtml(buildLabelInName(isPending ? (hasPendingPhoto ? 'Photo Sent' : 'Pending Review') : 'Photo +5', isPending ? (hasPendingPhoto ? `Photo proof sent for ${t.title}` : `${t.title} is pending parent review`) : `Add photo proof for ${t.title}`))}" class="task-proof-btn relative z-10 inline-flex items-center gap-1 ${isPending ? (hasPendingPhoto ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300 cursor-default opacity-90' : 'bg-surface-container-high border-slate-600/60 text-on-surface-variant cursor-default opacity-80') : 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/40 active:scale-95'} border font-headline text-[10px] sm:text-xs font-bold px-3 py-1.5 rounded-xl min-w-[44px] min-h-[44px] shadow-xs transition-all shrink-0" title="${isPending ? (hasPendingPhoto ? 'Photo proof sent — waiting for parent review' : 'Waiting for parent review') : 'Snap photo proof for +5 bonus coins!'}">
                          ${isPending ? (hasPendingPhoto ? `${renderIcon('photo_camera', { className: 'text-sm' })}${renderIcon('check_circle', { className: 'text-xs -ml-0.5', filled: true })}` : renderIcon('schedule', { className: 'text-sm' })) : renderIcon('photo_camera', { className: 'text-sm' })}
                          <span>${isPending ? (hasPendingPhoto ? 'Photo Sent' : 'Pending Review') : 'Photo +5'}</span>
                        </button>
                      ` : ''}
                      ${statusBadge}
                    </div>
                  </div>
                </div>

                ${
                  t.isAR
                    ? `
                  <div class="flex items-center justify-center shrink-0 pl-2.5 sm:pl-3 border-l border-slate-700/70">
                    <button type="button" data-task-ar-id="${escapedTaskId}" aria-label="${escapeHtml(buildLabelInName(isPending ? 'Pending' : 'Battle', isPending ? `${t.title} submitted, pending parent approval` : `Start ${t.title} AR Battle`))}" class="task-ar-launch-btn relative z-10 ${isPending ? 'bg-amber-400 border-amber-700 text-slate-950' : 'bg-error-container border-red-950 text-on-error-container'} font-headline text-xs font-black min-w-[56px] min-h-[56px] px-4 py-2.5 rounded-2xl chunky-btn shadow-chunky-sm flex items-center justify-center gap-1.5 hover:brightness-110 active:scale-95 shrink-0" title="${isPending ? 'Toothbrush Battle Submitted (Pending Parent)' : 'Launch Toothbrush AR Battle'}">
                      ${renderIcon(isPending ? 'hourglass_top' : 'play_arrow', { className: 'text-base' })}
                      <span>${isPending ? 'Pending' : 'Battle'}</span>
                    </button>
                  </div>
                `
                    : `
                  <div class="flex items-center justify-center shrink-0 pl-2.5 sm:pl-3 border-l border-slate-700/70">
                    <button type="button" data-task-id="${escapedTaskId}" aria-label="${escapeHtml(buildLabelInName(isPending ? 'Pending' : 'Done', isPending ? `Waiting for parent approval on ${t.title}` : `Mark ${t.title} as Done`))}" class="task-check-btn tactile-check-btn ${btnClass} rounded-2xl w-14 h-14 min-w-[56px] min-h-[56px] sm:w-16 sm:h-16 sm:min-w-xl sm:min-h-xl flex flex-col items-center justify-center gap-0.5 shrink-0 active:scale-95 shadow-chunky-sm relative z-10" title="${btnTitle}">
                      ${renderIcon(isPending ? 'hourglass_top' : 'check', { className: `text-xl sm:text-2xl font-black leading-none ${isPending ? 'text-slate-950' : 'text-white'}`, filled: true })}
                      <span class="font-headline font-black uppercase leading-none ${isPending ? 'text-[8px] sm:text-[9px] tracking-tight text-slate-950' : 'text-[9px] sm:text-[10px] tracking-wider text-white'}">${isPending ? 'Pending' : 'Done'}</span>
                      ${pendingBadgeHtml}
                    </button>
                  </div>
                `
                }
              </div>
            `;
            })
            .join('')}
        </div>
      </section>
 
      <!-- BONUS ACTIVITIES (Collapsible Explore More: Streaks, Challenges, Learning Labs & Quests) -->
      <section class="flex flex-col gap-3.5 pt-2 border-t border-surface-container-highest/60 w-full max-w-full min-w-0" aria-label="Bonus Activities" data-purpose="explore-more-section">
        <div class="flex justify-between items-center px-1">
          <div class="flex items-center gap-2">
            <span class="text-xl leading-none select-none" aria-hidden="true">✨</span>
            <h2 class="font-headline text-xl font-black text-inverse-surface">Bonus Activities</h2>
          </div>
          <span class="text-xs font-bold text-on-surface-variant">Streaks, Challenges &amp; Learning Labs</span>
        </div>

        <button id="dash-explore-more-toggle" type="button" aria-expanded="${dashboardExploreMoreOpen ? 'true' : 'false'}" aria-controls="dash-explore-more-panel" class="w-full min-h-[48px] bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 rounded-2xl px-4 py-3 flex items-center justify-between gap-2 transition-colors cursor-pointer">
          <span class="font-headline text-xs sm:text-sm font-bold text-slate-200 tracking-tight text-left">
            Explore More · Brush Streak, Labs &amp; AI Spark Quests
          </span>
          ${renderIcon('chevron_right', { id: 'dash-explore-more-chevron', className: `text-slate-400 text-lg transition-transform ${dashboardExploreMoreOpen ? 'rotate-90' : ''}` })}
        </button>

        <div id="dash-explore-more-panel" class="${dashboardExploreMoreOpen ? 'flex' : 'hidden'} flex-col gap-4">
        <!-- Daily Brush Streak & Rotating Weekly Challenge (lazy-hydrated via journeyCoordinator) -->
        ${(() => {
          const bonusStreaksMarkup = jc
            ? (jc.renderDashboardBonusStreaksHtml
                ? jc.renderDashboardBonusStreaksHtml({ dailyBrushStreakCount, brushStreakMultiplier, activeWeeklyChallengeInfo, activeWeeklyChallenge, weeklyChallengeState })
                : '')
            : renderBonusStreaksSlotSkeleton();
          const bonusStreaksSlotState = !jc ? 'loading' : (bonusStreaksMarkup && bonusStreaksMarkup.trim() ? 'ready' : 'empty');
          return `<div id="dash-bonus-streaks-slot" data-slot-state="${bonusStreaksSlotState}" class="w-full max-w-full min-w-0">${bonusStreaksMarkup}</div>`;
        })()}

        <!-- Learning Labs: Letter Sounds & Math Lab -->
        <div class="grid grid-cols-1 ${isEasyMode || Number(hero.age) <= 5 ? 'md:grid-cols-2' : ''} gap-3.5 w-full max-w-full min-w-0">
          ${isEasyMode || Number(hero.age) <= 5 ? `
          <!-- Letter Sounds (Pre-K phonics pack - Explorer Palette) -->
          <button id="dashboard-goto-letters-btn" class="w-full min-h-[64px] rounded-2xl p-4 flex items-center gap-3 bg-linear-to-r from-slate-900 to-cyan-950/90 border-2 border-cyan-400/55 text-left active:scale-[0.99] transition-transform card-shadow cursor-pointer">
            <span class="kid-read w-12 h-12 rounded-2xl bg-cyan-400 text-slate-950 flex items-center justify-center text-2xl font-black shrink-0">Aa</span>
            <span class="flex-1 min-w-0">
              <span class="block font-headline text-sm font-black text-white">Letter Sounds with Rex</span>
              <span class="block text-[11px] text-slate-300">Tap a letter to hear its sound, then take Rex's quiz!</span>
            </span>
            <span class="text-2xl shrink-0" aria-hidden="true">🔤</span>
          </button>` : ''}

          <!-- Math Lab (free PhET number games, Number Dash) -->
          <button id="dashboard-goto-math-lab-btn" class="w-full min-h-[64px] rounded-2xl p-4 flex items-center gap-3 bg-linear-to-r from-[#0b2a24] to-[#0f2d40] border-2 border-[#34d399]/60 text-left active:scale-[0.99] transition-transform card-shadow cursor-pointer">
            <span class="w-12 h-12 rounded-2xl bg-[#34d399] text-slate-950 flex items-center justify-center text-2xl font-black shrink-0">🧪</span>
            <span class="flex-1 min-w-0">
              <span class="block font-headline text-sm font-black text-white">Math Lab</span>
              <span class="block text-[11px] text-slate-300">Play with ten frames and numbers, then race in Number Dash!</span>
            </span>
            <span class="text-2xl shrink-0" aria-hidden="true">🔢</span>
          </button>
        </div>

        <!-- ZONE 3: Bedtime Sanctuary (daytime) & AI Spark Quests (lazy-hydrated via journeyCoordinator) -->
        ${(() => {
          const aiStatus = aiQuestGenState.heroId === (hero?.id || 'hero_1') ? aiQuestGenState.status : 'idle';
          const recoveryBannerHtml = aiStatus === 'error' ? `
          <div id="dash-ai-quests-error-banner" class="bg-surface-container/90 border-2 border-dashed border-amber-500/60 rounded-3xl px-5 py-7 flex flex-col items-center text-center shadow-lg gap-1 w-full max-w-full min-w-0">
            <div class="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-400/35 flex items-center justify-center text-3xl mb-2">🦕</div>
            <h4 class="font-headline text-base font-extrabold text-inverse-surface tracking-tight">Rex couldn't fetch new quests</h4>
            <p class="text-xs text-on-surface-variant font-medium mt-1 mb-4 max-w-xs">Check your connection and try again.</p>
            <button id="dash-retry-ai-quests-btn" type="button" class="w-full max-w-[220px] min-h-[44px] bg-secondary hover:brightness-110 active:scale-[0.98] text-on-secondary font-headline font-extrabold text-sm py-3 px-6 rounded-2xl chunky-btn border-secondary-container transition-all shadow-md">Try Again</button>
          </div>` : '';
          const aiQuestsMarkup = jc
            ? (jc.renderDashboardAiSparkQuestsSection
                ? jc.renderDashboardAiSparkQuestsSection({ store, hero, aiQuests, aiStatus, hasOfflineAiQuests, isEveningOrBedtime, recoveryBannerHtml, todayStatus })
                : recoveryBannerHtml)
            : renderAiQuestsSlotSkeleton();
          const aiQuestsSlotState = !jc ? 'loading' : (aiQuestsMarkup && aiQuestsMarkup.trim() ? 'ready' : 'empty');
          return `<div id="dash-ai-quests-slot" data-slot-state="${aiQuestsSlotState}" class="flex flex-col gap-4 w-full max-w-full min-w-0">${aiQuestsMarkup}</div>`;
        })()}

        <!-- MINI ADVENTURE MAP QUICK LAUNCHER -->
        <div class="bg-linear-to-r from-surface-container to-surface-container-high rounded-3xl p-4 sm:p-5 border-2 border-secondary-container flex flex-col sm:flex-row items-center justify-between gap-4 card-shadow w-full max-w-full min-w-0">
          <div class="flex items-center gap-3.5 sm:gap-4 w-full sm:w-auto min-w-0 flex-1">
            <div class="w-14 h-14 rounded-2xl bg-secondary text-on-secondary flex items-center justify-center text-3xl shadow-md shrink-0">
              ${renderIcon('map')}
            </div>
            <div class="min-w-0 flex-1">
              <span class="text-[10px] font-black uppercase text-secondary tracking-wider">Educational Quests</span>
              <h3 class="font-headline text-base font-bold text-inverse-surface truncate">Adventure Learning Map</h3>
              <p class="text-xs text-on-surface-variant line-clamp-1">Phonics, counting, colors & geometry quests for bonus coins!</p>
            </div>
          </div>
          <button id="dash-to-adventures-btn" class="w-full sm:w-auto bg-secondary text-on-secondary font-headline text-xs sm:text-sm font-black px-5 py-3 min-h-[48px] rounded-xl chunky-btn border-secondary-container shadow-chunky-sm hover:brightness-110 active:scale-95 shrink-0">
            Open Map
          </button>
        </div>
        </div>
      </section>

    </div>
  `;
}

let lastSpokenHeroId = null;
let activeSpeakingCard = null;
// AI Spark Quest ids whose Done tap is still waiting on verification.
const aiQuestCompletionsInFlight = new Set();
let activeSpeakingTimer = null;
let activeSpeakingMinEnd = 0;

function clearSpeakingCardHighlight() {
  if (activeSpeakingTimer) {
    clearTimeout(activeSpeakingTimer);
    activeSpeakingTimer = null;
  }
  if (activeSpeakingCard) {
    activeSpeakingCard.classList.remove('quest-card-speaking');
    activeSpeakingCard.removeAttribute('data-speaking');
    activeSpeakingCard = null;
  }
  activeSpeakingMinEnd = 0;
}

function highlightSpeakingCard(card) {
  clearSpeakingCardHighlight();
  if (!card) return () => {};
  activeSpeakingCard = card;
  card.classList.add('quest-card-speaking');
  card.setAttribute('data-speaking', 'true');
  activeSpeakingMinEnd = Date.now() + 2200;

  const safetyTimer = setTimeout(() => {
    if (activeSpeakingCard === card) {
      clearSpeakingCardHighlight();
    }
  }, 4500);
  if (typeof safetyTimer?.unref === 'function') safetyTimer.unref();
  activeSpeakingTimer = safetyTimer;

  return () => {
    if (activeSpeakingCard !== card) return;
    const remaining = activeSpeakingMinEnd - Date.now();
    if (remaining <= 0) {
      clearSpeakingCardHighlight();
    } else {
      if (activeSpeakingTimer) clearTimeout(activeSpeakingTimer);
      const settleTimer = setTimeout(() => {
        if (activeSpeakingCard === card) {
          clearSpeakingCardHighlight();
        }
      }, remaining);
      if (typeof settleTimer?.unref === 'function') settleTimer.unref();
      activeSpeakingTimer = settleTimer;
    }
  };
}

function triggerQuestVoice(title = '', id = '', desc = '', onEnded = null) {
  const currentHeroId = store.getState().selectedHero?.id;
  if (id && store.isTaskPendingApproval(id, currentHeroId)) {
    speakRex("This quest is waiting for Parent to verify and approve your Gold Points in the Parent Portal!", onEnded);
    return;
  }

  const isEasy = store.isEasyMode();
  const t = (title + ' ' + id).toLowerCase();

  if (t.includes('brush') || t.includes('teeth') || t.includes('dentist')) {
    speakRex(isEasy
      ? "Time to brush our teeth and defeat the sugar villains! Scrub circles all over your teeth!"
      : "Time to brush our teeth and defeat the sugar villains!", onEnded);
  } else if (t.includes('feed') || t.includes('snack') || t.includes('fruit') || t.includes('pet')) {
    speakRex(isEasy
      ? "Yummy snack time! Let's feed our pet companion delicious healthy food!"
      : "Yummy snack time! Let's feed our pet companion!", onEnded);
  } else if (t.includes('toy') || t.includes('clean') || t.includes('tidy') || t.includes('bed')) {
    speakRex(isEasy
      ? "Toy cleanup time! Let's put our toys away together with super hero tidy power!"
      : "Toy cleanup time! Super hero tidy power!", onEnded);
  } else if (t.includes('water') || t.includes('drink')) {
    speakRex("Gulp gulp! Super hero hydration power!", onEnded);
  } else if (t.includes('hand') || t.includes('soap') || t.includes('wash')) {
    speakRex("Scrub scrub suds! Clean hands make us strong and healthy!", onEnded);
  } else if (t.includes('kind') || t.includes('share') || t.includes('hug')) {
    speakRex("Super hero kindness makes the whole world brighter!", onEnded);
  } else {
    speakRex(isEasy && desc
      ? `Quest time: ${title}! ${desc}. You can do it!`
      : `Awesome! Let's do this quest: ${title}!`, onEnded);
  }
}

// Launches the Toothbrush AR Battle cockpit (handles Phase 1 Floss Battle if active, then Phase 2 Toothbrush Battle)
function launchToothbrushBattle() {
  Sound.click();
  store.navigate('ar_battle');
}

export function buildProactiveCheckinPayload(state = store.getState(), now = new Date()) {
  const heroObj = state?.selectedHero || {};
  const todayStr = now.toDateString();
  const lastBrushedEvening = heroObj.lastBrushedEvening !== undefined ? heroObj.lastBrushedEvening : state?.lastBrushedEvening;
  const lastBrushedMorning = heroObj.lastBrushedMorning !== undefined ? heroObj.lastBrushedMorning : state?.lastBrushedMorning;
  const waypoints = store.getDynamicWaypoints?.(heroObj) || [];
  const todayStatus = typeof store.getTodayTaskStatusSnapshot === 'function'
    ? store.getTodayTaskStatusSnapshot(heroObj.id, now)
    : null;
  const completedQuestsCount = waypoints.filter(
    (wp) => (todayStatus
      ? todayStatus.getCompletionsToday(wp.choreId || wp.choreKey)
      : (store.getTaskCompletionsToday?.(wp.choreId || wp.choreKey, heroObj.id) || [])
    ).length > 0
  ).length;
  return {
    triggerType: 'bedtime_checkin',
    heroName: heroObj.name || 'Little Hero',
    streak: heroObj.streak || 1,
    brushedEveningToday: lastBrushedEvening === todayStr,
    brushedMorningToday: lastBrushedMorning === todayStr,
    completedQuestsCount
  };
}

/**
 * Asks Rex for AI Spark Quests for the selected hero. Only the newest request may
 * change the button/banner state, the error is announced once through the shared
 * announcer (the banner itself is not a live region), and a hero who is no longer
 * selected is not spoken to.
 */
export async function requestAiSparkQuests({ loadService = () => import('../services/cloudFunctionsService.js') } = {}) {
  const hero = store.getState().selectedHero;
  const heroKey = hero?.id || 'hero_1';
  if (aiQuestGenState.status === 'loading' && aiQuestGenState.heroId === heroKey) return;

  Sound.sparkle();

  const requestId = ++aiQuestRequestSeq;
  aiQuestGenState = { status: 'loading', heroId: heroKey, requestId };
  store.notify();

  // Build repaired hero-filtered payload with real age, pet archetype, focus areas, learning gaps, and time phase
  const jcMod = await ensureCatalog('journeyCoordinator');
  const isLatest = () => aiQuestGenState.requestId === requestId;
  const stillSelected = () => (store.getState().selectedHero?.id || 'hero_1') === heroKey;
  if (!jcMod || typeof jcMod.buildAiMicroQuestPayload !== 'function') {
    console.warn('Failed to load journeyCoordinator for AI quests.');
    if (!isLatest()) return;
    aiQuestGenState = { status: 'error', heroId: heroKey, requestId };
    store.notify();
    if (stillSelected()) announceStatus(AI_QUESTS_ERROR_MESSAGE, { politeness: 'assertive' });
    return;
  }
  const payload = jcMod.buildAiMicroQuestPayload(store, {
    heroId: hero?.id,
    phaseOverride: dashboardPhasePreview
  });
  let quests = null;
  let source = 'cloud';
  try {
    const { cloudFunctionsService } = await loadService();
    const res = await cloudFunctionsService.generateDailyMicroQuests(payload);
    if (Array.isArray(res?.quests) && res.quests.length > 0) {
      source = res.source || 'cloud';
      quests = res.quests.map((q) => ({ ...q, source: q.source || source }));
    }
  } catch (err) {
    console.warn('Failed to generate AI quests:', err);
  }

  // The quests belong to the hero they were asked for, even if another hero is shown now.
  if (quests) store.setAiQuests(quests, hero?.id);
  if (!isLatest()) return;

  aiQuestGenState = { status: quests ? 'idle' : 'error', heroId: heroKey, requestId };
  if (!quests) {
    store.notify();
    if (stillSelected()) announceStatus(AI_QUESTS_ERROR_MESSAGE, { politeness: 'assertive' });
    return;
  }
  if (!stillSelected()) {
    store.notify();
    return;
  }
  try {
    Sound.fanfare();
    speakRex(
      source === 'offline'
        ? `*Happy giggle!* I crafted ${quests.length} local spark quests for you, ${payload.heroName}!`
        : `*Happy giggle!* Hooray! I created ${quests.length} new spark quests for you, ${payload.heroName}!`
    );
  } catch (err) {
    console.warn('AI quest celebration failed:', err);
  }
}

export function hasEquippedPetGear(state, hero) {
  if (!hero) return false;
  const petId = String(hero.activePetId || '1');
  const activeEntry = state?.equippedPetGearMap?.[petId] || hero.equippedPetGearMap?.[petId];
  if (activeEntry && typeof activeEntry === 'object' && Object.values(activeEntry).some(Boolean)) {
    return true;
  }
  if (hero.equippedPetGearMap && typeof hero.equippedPetGearMap === 'object') {
    return Object.values(hero.equippedPetGearMap).some(
      (entry) => entry && typeof entry === 'object' && Object.values(entry).some(Boolean)
    );
  }
  return false;
}

export function attachDashboardListeners(options = {}) {
  clearSpeakingCardHighlight();
  const resolveCatalog = typeof options.getCatalog === 'function' ? options.getCatalog : getCatalog;
  const loadCatalog = typeof options.ensureCatalog === 'function' ? options.ensureCatalog : ensureCatalog;
  const dashState = store.getState();
  const isEasy = store.isEasyMode();
  const currentHeroId = dashState.selectedHero?.id;
  const expectedHeroId = currentHeroId;

  const isActiveDashboardHero = () => {
    const latestState = store.getState();
    if (latestState.activeView !== 'dashboard') return false;
    const activeHero = latestState.selectedHero;
    if (!activeHero) return false;
    if (expectedHeroId && activeHero.id !== expectedHeroId) return false;
    return true;
  };

  // Load petGearStudio on demand after auth settles when the active hero has equipped pet gear
  // so chore completion multipliers in getActivePetGearBuffs() stay accurate without delaying cold start.
  if (dashState.isAuthReady && hasEquippedPetGear(dashState, dashState.selectedHero)) {
    ensureCatalog('petGearStudio').catch((err) => {
      reportError(err, { service: 'DashboardView', op: 'ensurePetGearStudioCatalog' });
    });
  }

  if (isEasy && lastSpokenHeroId !== currentHeroId) {
    lastSpokenHeroId = currentHeroId;
    setTimeout(() => {
      speakRex("Hi Little Hero! Let's do our quests today! Tap any card to hear me explain it, and tap the green Done check when you finish!");
    }, 450);
  }

  const voiceWelcomeBtn = document.getElementById('dash-voice-welcome-btn');
  if (voiceWelcomeBtn) {
    voiceWelcomeBtn.addEventListener('click', () => {
      Sound.chirp();
      speakRex("Hi Little Hero! I am Rex the Dino! Tap any quest card to hear me guide you, then tap the green Done check or Battle to finish!");
    });
  }

  const exploreAllBtn = document.getElementById('dash-explore-all-btn');
  if (exploreAllBtn) {
    exploreAllBtn.addEventListener('click', () => {
      Sound.whoosh();
      store.completeOnboarding();
    });
  }

  // Bind Explore More toggle immediately so children can expand Bonus Activities even
  // before journeyCoordinator finishes loading (or if it fails and shows inline retry cards).
  const exploreMoreToggle = document.getElementById('dash-explore-more-toggle');
  if (exploreMoreToggle && exploreMoreToggle.dataset?.bound !== '1') {
    if (exploreMoreToggle.dataset) exploreMoreToggle.dataset.bound = '1';
    exploreMoreToggle.addEventListener('click', () => {
      Sound.tap();
      dashboardExploreMoreOpen = !dashboardExploreMoreOpen;
      const panel = document.getElementById('dash-explore-more-panel');
      const chevron = document.getElementById('dash-explore-more-chevron');
      exploreMoreToggle.setAttribute('aria-expanded', dashboardExploreMoreOpen ? 'true' : 'false');
      if (panel) {
        panel.classList.toggle('hidden', !dashboardExploreMoreOpen);
        panel.classList.toggle('flex', dashboardExploreMoreOpen);
      }
      if (chevron) {
        chevron.classList.toggle('rotate-90', dashboardExploreMoreOpen);
      }
    });
  }

  // ── Daily Journey Coordinator (lazy-hydrate Adventure Arc & AI Quests in-place without shell re-render) ─
  const aiQuestListenerDeps = {
    store,
    Sound,
    speakRex,
    requestAiSparkQuests,
    loadCloudFunctionsService: () => import('../services/cloudFunctionsService.js'),
    aiQuestCompletionsInFlight,
    clearSpeakingCardHighlight,
    highlightSpeakingCard,
    triggerQuestVoice
  };

  const journeySlotConfigs = [
    {
      id: 'dash-journey-slot',
      buttonId: 'dash-retry-journey-slot-btn',
      title: "Today's Adventure Arc didn't load",
      message: 'Tap Try Again to reload your daily adventure path.',
      renderSkeleton: () => {
        const hour = new Date().getHours();
        return renderJourneySlotSkeleton({ isEveningOrBedtime: hour >= 17 || hour < 5 });
      }
    },
    {
      id: 'dash-bonus-streaks-slot',
      buttonId: 'dash-retry-bonus-streaks-slot-btn',
      title: "Brush Streak & Weekly Challenge didn't load",
      message: 'Tap Try Again to reload your streaks and weekly challenge.',
      renderSkeleton: renderBonusStreaksSlotSkeleton
    },
    {
      id: 'dash-ai-quests-slot',
      buttonId: 'dash-retry-ai-quests-slot-btn',
      title: "AI Spark Quests didn't load",
      message: 'Tap Try Again to reload your spark quests.',
      renderSkeleton: renderAiQuestsSlotSkeleton
    }
  ];

  let journeyHydrationInFlight = false;
  const showJourneySlotsError = (err = null) => {
    if (!isActiveDashboardHero()) return;
    console.warn('Dashboard journeyCoordinator failed to load:', err?.message || err || 'catalog returned null');
    if (err) {
      reportError(err, { service: 'dashboard', op: 'hydrateJourneyCoordinator' });
    }
    let updatedAny = false;
    for (const cfg of journeySlotConfigs) {
      const slot = document.getElementById(cfg.id);
      if (!slot) continue;
      const state = slot.getAttribute('data-slot-state');
      if (state === 'loading' || state === 'error') {
        slot.innerHTML = renderDashboardSlotErrorCard({
          buttonId: cfg.buttonId,
          title: cfg.title,
          message: cfg.message,
          retryKey: 'journeyCoordinator'
        });
        slot.setAttribute('data-slot-state', 'error');
        updatedAny = true;
        const retryBtn = document.getElementById(cfg.buttonId);
        if (retryBtn && retryBtn.dataset?.bound !== '1') {
          if (retryBtn.dataset) retryBtn.dataset.bound = '1';
          retryBtn.addEventListener('click', () => {
            Sound.click();
            hydrateJourneySlots({ isRetry: true });
          });
        }
      }
    }
    if (updatedAny) {
      announceStatus("Some dashboard adventure sections couldn't load. Tap Try Again to retry.", { politeness: 'polite' });
    }
  };

  const hydrateJourneySlots = ({ isRetry = false } = {}) => {
    if (journeyHydrationInFlight) return;
    if (!isActiveDashboardHero()) return;
    const pendingSlots = journeySlotConfigs.filter((cfg) => {
      const slot = document.getElementById(cfg.id);
      if (!slot) return false;
      const state = slot.getAttribute('data-slot-state');
      return state === 'loading' || state === 'error';
    });
    if (pendingSlots.length === 0) return;

    if (isRetry) {
      for (const cfg of pendingSlots) {
        const slot = document.getElementById(cfg.id);
        if (!slot) continue;
        slot.innerHTML = cfg.renderSkeleton();
        slot.setAttribute('data-slot-state', 'loading');
      }
    }

    journeyHydrationInFlight = true;
    Promise.resolve()
      .then(() => loadCatalog('journeyCoordinator'))
      .then((mod) => {
        journeyHydrationInFlight = false;
        if (!isActiveDashboardHero()) return;
        if (!mod || typeof mod.hydrateDashboardJourneySlots !== 'function') {
          showJourneySlotsError(null);
          return;
        }
        mod.hydrateDashboardJourneySlots({
          ...aiQuestListenerDeps,
          expectedHeroId,
          dashboardPhasePreview,
          aiQuestGenState,
          launchToothbrushBattle,
          onTogglePhasePreview: (p) => {
            dashboardPhasePreview = dashboardPhasePreview === p ? null : p;
          },
          onToggleExploreMore: () => {
            dashboardExploreMoreOpen = !dashboardExploreMoreOpen;
            return dashboardExploreMoreOpen;
          }
        });
      })
      .catch((err) => {
        journeyHydrationInFlight = false;
        showJourneySlotsError(err);
      });
  };

  const hasPendingJourneySlot = journeySlotConfigs.some((cfg) => {
    const state = document.getElementById(cfg.id)?.getAttribute('data-slot-state');
    return state === 'loading' || state === 'error';
  });
  if (!resolveCatalog('journeyCoordinator') || hasPendingJourneySlot) {
    hydrateJourneySlots();
  }

  // ── Compact Next Learning Quest Card (lazy-hydrate catalogs on first load if needed) ─
  const bindDashboardNextQuestBtn = () => {
    const playBtn = document.getElementById('dash-next-quest-play-btn');
    if (!playBtn || playBtn.dataset.bound === '1') return;
    playBtn.dataset.bound = '1';
    playBtn.addEventListener('click', () => {
      const gameId = playBtn.getAttribute('data-launch-dashboard-quest');
      Sound.click();
      if (gameId) {
        store.navigate('world_map', { gameId });
      } else {
        store.navigate('world_map');
      }
    });
  };
  bindDashboardNextQuestBtn();

  let nextQuestHydrationInFlight = false;
  const showNextQuestSlotError = (err = null) => {
    if (!isActiveDashboardHero()) return;
    console.warn('Dashboard Next Learning Quest catalogs failed to load:', err?.message || err || 'catalog returned null');
    if (err) {
      reportError(err, { service: 'DashboardView', op: 'loadNextLearningQuest' });
    }
    const slot = document.getElementById('dashboard-next-quest-slot');
    if (!slot) return;
    const state = slot.getAttribute('data-slot-state');
    if (state !== 'loading' && state !== 'error') return;
    slot.innerHTML = renderDashboardSlotErrorCard({
      buttonId: 'dash-retry-next-quest-slot-btn',
      title: "Next Learning Quest didn't load",
      message: 'Tap Try Again to reload your recommended quest.',
      retryKey: 'nextLearningQuest'
    });
    slot.setAttribute('data-slot-state', 'error');
    const retryBtn = document.getElementById('dash-retry-next-quest-slot-btn');
    if (retryBtn && retryBtn.dataset?.bound !== '1') {
      if (retryBtn.dataset) retryBtn.dataset.bound = '1';
      retryBtn.addEventListener('click', () => {
        Sound.click();
        hydrateNextQuestSlot({ isRetry: true });
      });
    }
    announceStatus("Next Learning Quest couldn't load. Tap Try Again to retry.", { politeness: 'polite' });
  };

  const hydrateNextQuestSlot = ({ isRetry = false } = {}) => {
    if (nextQuestHydrationInFlight) return;
    if (!isActiveDashboardHero()) return;
    const slot = document.getElementById('dashboard-next-quest-slot');
    if (!slot) return;
    const state = slot.getAttribute('data-slot-state');
    if (state !== 'loading' && state !== 'error') return;

    if (isRetry) {
      slot.innerHTML = renderNextLearningQuestSkeleton();
      slot.setAttribute('data-slot-state', 'loading');
    }

    nextQuestHydrationInFlight = true;
    Promise.all([
      Promise.resolve().then(() => loadCatalog('adaptiveMastery')),
      Promise.resolve().then(() => loadCatalog('learningGames'))
    ])
      .then(([adaptiveMod, gamesMod]) => {
        nextQuestHydrationInFlight = false;
        if (!isActiveDashboardHero()) return;
        if (!adaptiveMod || !gamesMod) {
          showNextQuestSlotError(null);
          return;
        }
        const activeHero = store.getState().selectedHero;
        const currentSlot = document.getElementById('dashboard-next-quest-slot');
        if (!currentSlot) return;
        const questHtml = renderDashboardNextLearningQuest(activeHero);
        currentSlot.innerHTML = questHtml;
        if (questHtml && questHtml.trim()) {
          currentSlot.setAttribute('data-slot-state', 'ready');
          bindDashboardNextQuestBtn();
        } else {
          currentSlot.setAttribute('data-slot-state', 'empty');
        }
      })
      .catch((err) => {
        nextQuestHydrationInFlight = false;
        showNextQuestSlotError(err);
      });
  };

  const nextQuestSlot = document.getElementById('dashboard-next-quest-slot');
  const nextQuestState = nextQuestSlot?.getAttribute('data-slot-state');
  if (nextQuestSlot && (nextQuestState === 'loading' || nextQuestState === 'error')) {
    hydrateNextQuestSlot();
  }

  // ── Proactive AGY Companion Check-In Nudge (session-cached per hero, deferred) ─
  const isFirstQuest = typeof store.isOnboardingFirstQuest === 'function' ? store.isOnboardingFirstQuest() : false;
  if (!isFirstQuest) {
    const heroObj = store.getState().selectedHero || {};
    const proactiveHeroKey = heroObj.id || 'default';
    const bindProactiveAction = (proactiveResult) => {
      document.getElementById('rex-proactive-action-btn')?.addEventListener('click', () => {
        Sound.click();
        const action = proactiveResult?.rex_message?.suggested_action;
        if (action === 'launch:battle') {
          launchToothbrushBattle();
        } else if (action === 'navigate:quest_map') {
          store.navigate('quest_map');
        } else if (action === 'navigate:hero_hq') {
          store.navigate('hero_hq');
        } else {
          store.navigate('bedtime_sanctuary');
        }
      });
    };

    const cachedProactive = proactiveCheckinCache.get(proactiveHeroKey);
    if (cachedProactive) {
      if (cachedProactive.status === 'ready' && cachedProactive.result) {
        bindProactiveAction(cachedProactive.result);
      }
    } else {
      proactiveCheckinCache.set(proactiveHeroKey, { status: 'pending', result: null });
      Promise.all([
        import('../services/heroAgentService.js'),
        ensureCatalog('dynamicWaypoints')
      ])
        .then(([{ checkProactiveTriggerAGY }]) => checkProactiveTriggerAGY(buildProactiveCheckinPayload(store.getState())))
        .then((proactiveResult) => {
          const hasNotify = Boolean(proactiveResult?.should_notify && proactiveResult.rex_message?.reply);
          const nextEntry = hasNotify
            ? { status: 'ready', result: proactiveResult }
            : { status: 'none', result: null };
          proactiveCheckinCache.set(proactiveHeroKey, nextEntry);
          const activeHeroKey = store.getState().selectedHero?.id || 'default';
          if (activeHeroKey !== proactiveHeroKey) return;
          const container = document.getElementById('rex-proactive-container');
          if (container) {
            container.innerHTML = renderProactiveCheckinContent(nextEntry);
            if (hasNotify) bindProactiveAction(proactiveResult);
          }
        })
        .catch((err) => {
          console.warn('Rex proactive check-in failed:', err?.message || err);
          const nextEntry = { status: 'none', result: null };
          proactiveCheckinCache.set(proactiveHeroKey, nextEntry);
          const activeHeroKey = store.getState().selectedHero?.id || 'default';
          if (activeHeroKey !== proactiveHeroKey) return;
          const container = document.getElementById('rex-proactive-container');
          if (container) {
            container.innerHTML = renderProactiveCheckinContent(nextEntry);
          }
        });
    }
  }

  // Adventure Arc Phase Stepper, Primary CTA & Explore More Toggle (delegated to lazy journeyCoordinator)
  resolveCatalog('journeyCoordinator')?.attachDashboardJourneyListeners?.({
    store,
    Sound,
    speakRex,
    launchToothbrushBattle,
    onTogglePhasePreview: (clickedPhase) => {
      dashboardPhasePreview = dashboardPhasePreview === clickedPhase ? null : clickedPhase;
    },
    onToggleExploreMore: () => {
      dashboardExploreMoreOpen = !dashboardExploreMoreOpen;
      return dashboardExploreMoreOpen;
    }
  });

  document.getElementById('dashboard-goto-letters-btn')?.addEventListener('click', () => {
    Sound.bloop();
    store.navigate('letters');
  });

  document.getElementById('dashboard-goto-math-lab-btn')?.addEventListener('click', () => {
    Sound.bloop();
    store.navigate('math_lab');
  });

  const gotoBedtimeBtn = document.getElementById('dashboard-goto-bedtime-btn');
  if (gotoBedtimeBtn && gotoBedtimeBtn.dataset?.bound !== '1') {
    if (gotoBedtimeBtn.dataset) gotoBedtimeBtn.dataset.bound = '1';
    gotoBedtimeBtn.addEventListener('click', () => {
      Sound.bloop();
      store.navigate('bedtime_sanctuary');
    });
  }

  document.getElementById('dash-open-expeditions-btn')?.addEventListener('click', () => {
    Sound.tap();
    store.navigate('pet_sanctuary');
  });

  document.querySelectorAll('.habit-check-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      // The Done button only completes: guidance is on the card itself, and the
      // reward that follows has its own Rex line, so speaking here would be cut off.
      clearSpeakingCardHighlight();
      store.toggleHabitIsland(btn.getAttribute('data-habit-id'));
    });
  });

  document.querySelectorAll('.habit-card-primary-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const habitId = btn.getAttribute('data-habit-card-id');
      const habit = (store.getState().habitIslands || []).find((h) => h.id === habitId);
      const escapedId = habitId ? (typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(habitId) : habitId.replace(/["\\]/g, '\\$&')) : '';
      const card = btn.closest?.('.habit-card-item') || (escapedId ? document.querySelector(`.habit-card-item[data-habit-card-id="${escapedId}"]`) : null);
      const onSpeechEnd = highlightSpeakingCard(card);
      triggerQuestVoice(habit?.title || '', habitId || '', habit?.desc || habit?.subtitle || '', onSpeechEnd);
      if (btn.getAttribute('data-starter-card') === 'true') {
        if (btn.getAttribute('data-is-ar') === 'true') {
          launchToothbrushBattle();
        } else if (habitId) {
          store.toggleHabitIsland(habitId);
        }
      }
    });
  });

  document.querySelectorAll('.habit-ar-launch-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      launchToothbrushBattle();
    });
  });

  document.querySelectorAll('.task-check-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      clearSpeakingCardHighlight();
      store.toggleTaskForest(btn.getAttribute('data-task-id'));
    });
  });

  document.querySelectorAll('.task-card-primary-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const taskId = btn.getAttribute('data-task-card-id');
      const task = (store.getState().taskForest || []).find((t) => t.id === taskId);
      const escapedId = taskId ? (typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(taskId) : taskId.replace(/["\\]/g, '\\$&')) : '';
      const card = btn.closest?.('.task-card-item') || (escapedId ? document.querySelector(`.task-card-item[data-task-card-id="${escapedId}"]`) : null);
      const onSpeechEnd = highlightSpeakingCard(card);
      triggerQuestVoice(task?.title || '', taskId || '', task?.desc || task?.subtitle || '', onSpeechEnd);
      if (btn.getAttribute('data-starter-card') === 'true') {
        if (btn.getAttribute('data-is-ar') === 'true') {
          launchToothbrushBattle();
        } else if (taskId) {
          store.toggleTaskForest(taskId);
        }
      }
    });
  });

  document.querySelectorAll('.task-ar-launch-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      launchToothbrushBattle();
    });
  });

  // Image fallbacks are bound here instead of inline onerror attributes: the
  // hero avatar falls back once to the bundled default avatar URL (never read
  // from a DOM attribute), and pet images fall back to the emoji span that
  // follows them.
  const defaultHeroAvatar = safeImageUrl(KID_AVATARS[0]?.url);
  document.querySelectorAll('#dash-hero-avatar-img').forEach((img) => {
    const onError = () => {
      img.removeEventListener('error', onError);
      if (defaultHeroAvatar && img.getAttribute('src') !== defaultHeroAvatar) {
        img.setAttribute('src', defaultHeroAvatar);
      }
    };
    img.addEventListener('error', onError);
  });
  document.querySelectorAll('img[data-dash-fallback-next]').forEach((img) => {
    const onError = () => {
      img.removeEventListener('error', onError);
      img.style.display = 'none';
      if (img.nextElementSibling) img.nextElementSibling.style.display = 'block';
    };
    img.addEventListener('error', onError);
  });

  // Hero Character Tap Reaction (Backflip or Giggle)
  const heroAvatarTrigger = document.getElementById('dash-hero-avatar-trigger');
  const heroImg = document.getElementById('dash-hero-avatar-img');
  if (heroAvatarTrigger && heroImg) {
    heroAvatarTrigger.addEventListener('click', () => {
      const isFlip = Math.random() > 0.5;
      heroImg.classList.remove('animate-backflip', 'animate-giggle');
      void heroImg.offsetWidth;
      heroImg.classList.add(isFlip ? 'animate-backflip' : 'animate-giggle');

      Sound.boing();
      if (isFlip) {
        speakRex("Woohoo! Backflip power! Ready for adventure!");
      } else {
        speakRex("Hehehe! That tickles! Let's go Little Hero!");
      }

      confetti({
        particleCount: 20,
        spread: 45,
        origin: { y: 0.3 }
      });
    });
  }

  // Active Pet Character Tap Reaction (Backflip or Giggle) or Sanctuary Navigation
  const activePetTrigger = document.getElementById('dash-active-pet-trigger');
  const activePetImg = document.getElementById('dash-active-pet-img');
  if (activePetTrigger) {
    activePetTrigger.addEventListener('click', () => {
      if (activePetImg) {
        const isFlip = Math.random() > 0.5;
        activePetImg.classList.remove('animate-backflip', 'animate-giggle');
        void activePetImg.offsetWidth;
        activePetImg.classList.add(isFlip ? 'animate-backflip' : 'animate-giggle');

        Sound.chirp();
        Sound.boing();

        if (isFlip) {
          speakRex("Woohoo! Look at that companion backflip! So talented!");
        } else {
          speakRex("Hehehe! That tickles! Your companion is so happy!");
        }

        confetti({
          particleCount: 25,
          spread: 60,
          origin: { y: 0.35 },
          colors: ['#ffb961', '#54e98a', '#ff7675']
        });
      } else {
        store.navigate('pet_sanctuary');
      }
    });
  }

  const toPenBtn = document.getElementById('dash-to-pen-btn');
  if (toPenBtn) {
    toPenBtn.addEventListener('click', () => store.navigate('pet_sanctuary'));
  }

  const petNeedsNudgeBtn = document.getElementById('dash-pet-needs-nudge-btn');
  if (petNeedsNudgeBtn) {
    petNeedsNudgeBtn.addEventListener('click', () => {
      Sound.tap();
      store.navigate('pet_sanctuary');
    });
  }

  const toAdvBtn = document.getElementById('dash-to-adventures-btn');
  if (toAdvBtn) {
    toAdvBtn.addEventListener('click', () => store.navigate('quest_map'));
  }

  // AI Spark Quests Generation, Completion & Voice Listeners (delegated to lazy journeyCoordinator)
  resolveCatalog('journeyCoordinator')?.attachDashboardAiQuestListeners?.(aiQuestListenerDeps);

  // Chore Photo Proof Modal Triggers (routed through shared modalRegistry event bridge)
  const openChorePhotoProof = (item) => {
    const bridge = { item, handled: false };
    window.dispatchEvent(new CustomEvent('open-chore-photo-proof', { detail: bridge }));
    if (!bridge.handled) {
      // Fallback for isolated view unit tests where main.js has not mounted initLazyModalEventBridges().
      import('../components/ChorePhotoProofModal.js')
        .then((m) => m.chorePhotoProofModal.open(item))
        .catch((err) => console.warn('Failed to load ChorePhotoProofModal:', err));
    }
  };

  document.querySelectorAll('.task-proof-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') return;
      const taskId = btn.getAttribute('data-task-proof-id');
      const heroId = store.getSelectedHero?.()?.id || store.getState().selectedHero?.id;
      if (taskId && store.isTaskPendingApproval?.(taskId, heroId)) return;
      const task = store.getState().taskForest.find((t) => t.id === taskId);
      if (task) {
        Sound.click();
        openChorePhotoProof(task);
      }
    });
  });

  document.querySelectorAll('.habit-proof-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') return;
      const habitId = btn.getAttribute('data-habit-proof-id');
      const heroId = store.getSelectedHero?.()?.id || store.getState().selectedHero?.id;
      if (habitId && store.isTaskPendingApproval?.(habitId, heroId)) return;
      const habit = store.getState().habitIslands.find((h) => h.id === habitId);
      if (habit) {
        Sound.click();
        openChorePhotoProof(habit);
      }
    });
  });
}

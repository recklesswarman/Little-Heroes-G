import { store, KID_AVATARS } from '../state/store.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { getTaskVisualSvg } from '../utils/taskVisuals.js';
import { speakRex } from '../services/voiceService.js';
import { Sound } from '../audio/sfx.js';
import confetti from 'canvas-confetti';
import { cloudFunctionsService } from '../services/cloudFunctionsService.js';
import { chorePhotoProofModal } from '../components/ChorePhotoProofModal.js';
import { checkProactiveTriggerAGY } from '../services/heroAgentService.js';
import { PATH_OF_VALOR_WAYPOINTS } from '../data/worldMapData.js';
import { getCurrentWeeklyChallenge } from '../data/hygieneBossesData.js';
import { isChoreForHeroToday, dayKey } from '../../shared/familyInsights.js';
import { getLastCalendarPlan } from '../services/familyCalendarService.js';
import { BUNDLED_SCHOOL_CALENDAR } from '../../shared/schoolCalendar.js';
import { getDailyJourneySnapshot, buildAiMicroQuestPayload } from '../services/journeyCoordinator.js';
import * as LiveRexWidget from '../components/LiveRexWidget.js';

const PREFERRED_STARTER_IDS = ['drink_water', 'gentle_words', 'toothbrush_adventure_battle'];

function selectStarterQuests(habitIslands = [], taskForest = []) {
  const picked = [];
  const seen = new Set();

  const tryAdd = (item, source) => {
    if (!item || !item.id || seen.has(item.id) || picked.length >= 3) return;
    seen.add(item.id);
    picked.push({ item, source });
  };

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
          <div id="dash-hero-avatar-trigger" class="w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-surface-container-high border-2 border-primary overflow-hidden flex items-center justify-center shadow-inner shrink-0 cursor-pointer hover:scale-105 active:scale-95 transition-transform" title="Tap your hero to giggle or do a backflip!">
            <img id="dash-hero-avatar-img" class="w-full h-full object-cover select-none" src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(hero.name)}" onerror="this.onerror=null; this.src='${KID_AVATARS[0].url}';" />
          </div>
          <div class="min-w-0">
            <h1 class="font-headline text-base sm:text-lg font-black text-inverse-surface leading-tight truncate">${escapeHtml(hero.name)}</h1>
            <p class="text-xs font-bold text-on-surface-variant truncate">Level ${hero.level || 1} • ${escapeHtml(hero.title || 'Brave Adventurer')}</p>
          </div>
        </div>

        <!-- Right: Docked Companion Cheer Button (zero floating overlap) -->
        <div class="order-2 lg:order-3 flex items-center gap-2 shrink-0">
          ${typeof LiveRexWidget.renderLiveRexWidget === 'function' ? LiveRexWidget.renderLiveRexWidget({ docked: true }) : ''}
        </div>

        <!-- Center/Inline: Plain-Language Tokens & Points Guide -->
        <p class="order-3 lg:order-2 w-full lg:w-auto lg:flex-1 text-xs sm:text-sm text-on-surface-variant text-left lg:text-center font-bold leading-snug">
          Complete a quest to earn <span class="text-secondary font-black">Tokens</span> for fun gear and <span class="text-tertiary font-black">Points</span> for family rewards
        </p>
      </section>

      <!-- TODAY'S STARTER QUESTS (ABOVE THE FOLD) -->
      <section data-purpose="starter-quests-section" class="flex flex-col gap-3 sm:gap-4 w-full min-w-0">
        <div class="flex items-center justify-between px-1">
          <h2 class="font-headline text-lg sm:text-xl font-black text-inverse-surface tracking-tight">Today's Starter Quests</h2>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-5 w-full min-w-0">
          ${starterQuests
            .map(({ item, source }) => {
              const isHabit = source === 'habit';
              const isToothbrushQuest = Boolean(item.isAR || item.id?.includes('brush') || item.id === 'toothbrush_adventure_battle');
              const isWater = item.id === 'drink_water';

              const iconBoxClass = isToothbrushQuest
                ? 'bg-rose-500/15 border-rose-500/30 text-rose-400'
                : isWater
                ? 'bg-sky-500/15 border-sky-500/30 text-sky-400'
                : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400';

              const cardAttr = isHabit ? `data-habit-card-id="${item.id}"` : `data-task-card-id="${item.id}"`;
              const cardClass = isHabit ? 'habit-card-item' : 'task-card-item';

              const actionBtnHtml = isToothbrushQuest
                ? `<button ${isHabit ? `data-habit-ar-id="${item.id}"` : `data-task-ar-id="${item.id}"`} type="button" class="${isHabit ? 'habit-ar-launch-btn' : 'task-ar-launch-btn'} min-w-[84px] md:w-full min-h-[44px] px-4 py-2 rounded-full bg-rose-500 hover:bg-rose-400 text-white font-headline font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 shrink-0 transition-all active:scale-95 shadow-sm cursor-pointer" title="Launch Toothbrush AR Battle">
                    <span class="material-symbols-outlined text-base">bolt</span>
                    <span>Battle</span>
                  </button>`
                : `<button ${isHabit ? `data-habit-id="${item.id}"` : `data-task-id="${item.id}"`} type="button" aria-label="Complete ${escapeHtml(item.title)}" class="${isHabit ? 'habit-check-btn' : 'task-check-btn'} w-12 h-12 md:w-full min-w-[48px] min-h-[44px] md:px-4 rounded-full bg-primary hover:brightness-110 text-on-primary font-headline font-black text-sm flex items-center justify-center gap-1.5 shrink-0 transition-all active:scale-95 shadow-sm cursor-pointer" title="Complete Quest">
                    <span class="material-symbols-outlined text-xl font-black" style="font-variation-settings: 'FILL' 1;">check</span>
                    <span class="hidden md:inline">Complete</span>
                  </button>`;

              return `
                <article ${cardAttr} class="${cardClass} rounded-2xl bg-surface-container border-2 border-surface-container-highest hover:border-primary/50 p-3.5 sm:p-5 flex flex-row md:flex-col items-center md:items-stretch justify-between gap-3 md:gap-5 transition-all card-shadow cursor-pointer min-w-0">
                  <div class="flex flex-col gap-2 md:gap-3.5 min-w-0 flex-1">
                    <div class="flex items-center gap-3 min-w-0">
                      <div class="w-11 h-11 sm:w-12 sm:h-12 rounded-xl border ${iconBoxClass} flex items-center justify-center shrink-0">
                        <span class="material-symbols-outlined text-2xl select-none" style="font-variation-settings: 'FILL' 1;">${item.icon || 'star'}</span>
                      </div>
                      <h3 class="font-headline text-sm sm:text-base md:text-lg font-black text-inverse-surface leading-snug line-clamp-2">${escapeHtml(item.title)}</h3>
                    </div>

                    <div class="flex flex-wrap items-center gap-1.5 sm:gap-2">
                      <span class="px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-secondary text-[11px] sm:text-xs font-black whitespace-nowrap">+${item.coins || 15} Tokens</span>
                      <span class="px-2.5 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/30 text-tertiary text-[11px] sm:text-xs font-black whitespace-nowrap">+${item.points || 5} Points</span>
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

export function renderDashboardView(options = {}) {
  const state = store.getState();
  const hero = state.selectedHero;
  // Calendar "get ready" chores only show for their kids, on their evening, and
  // "school days only" chores rest on no-school days (the Pi's newest school calendar).
  const todayKey = dayKey(Date.now());
  const choreOpts = { hero, schoolCalendar: getLastCalendarPlan()?.schoolCalendar || BUNDLED_SCHOOL_CALENDAR };
  const habitIslands = (state.habitIslands || []).filter((t) => isChoreForHeroToday(t, hero?.id, todayKey, choreOpts));
  const taskForest = (state.taskForest || []).filter((t) => isChoreForHeroToday(t, hero?.id, todayKey, choreOpts));

  if (typeof store.isOnboardingFirstQuest === 'function' && store.isOnboardingFirstQuest()) {
    const starterQuests = selectStarterQuests(habitIslands, taskForest);
    return renderStarterDashboardView({ hero, starterQuests });
  }
  const aiQuests = store.getAiQuests(hero?.id);
  const activePet = store.getActivePet();
  const pendingCount = state.pendingApprovals.filter(r => r.kidId === hero.id).length;
  const isEasyMode = store.isEasyMode();
  const journey = getDailyJourneySnapshot(store, {
    heroId: hero?.id,
    now: options.now,
    phaseOverride: options.phaseOverride ?? dashboardPhasePreview
  });
  const activePhase = journey.activePhase;
  const nextAdventure = journey.nextAdventure;
  const highlightedAiQuest = journey.highlightedAiQuest;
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

  return `
    <div class="max-w-4xl mx-auto px-3 sm:px-4 pt-3 sm:pt-4 pb-28 flex flex-col gap-5 sm:gap-6 animate-fade-in w-full max-w-full min-w-0 overflow-x-hidden">
      
      <!-- HERO STATUS BANNER & PET COMPANION WIDGET -->
      <section class="bg-surface-container rounded-3xl p-4 sm:p-5 border-2 border-surface-bright card-shadow flex flex-col md:flex-row items-center justify-between gap-4 sm:gap-5 relative overflow-hidden w-full max-w-full min-w-0">
        <div class="absolute -right-8 -bottom-8 w-44 h-44 rounded-full bg-primary/10 blur-2xl pointer-events-none"></div>

        <!-- Left: Kid Profile Info -->
        <div class="flex items-center gap-3.5 sm:gap-4 w-full md:w-auto relative min-w-0">
          <!-- Playful Fluttering Butterfly -->
          <div class="absolute -top-3 -left-2 text-base animate-butterfly pointer-events-none select-none drop-shadow-sm z-20" title="Fluttering Butterfly">🦋</div>

          <button type="button" id="dash-hero-avatar-trigger" class="btn-reset w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-surface-container-high border-4 border-primary overflow-hidden flex items-center justify-center shadow-inner shrink-0 relative cursor-pointer hover:scale-105 active:scale-95 transition-transform animate-idle-bob" title="Tap your hero to giggle or do a backflip!" aria-label="Tap ${escapeHtml(hero.name)} to giggle or do a backflip">
            <img id="dash-hero-avatar-img" class="w-full h-full object-cover select-none" src="${escapeHtml(safeImageUrl(hero.avatar))}" alt="${escapeHtml(hero.name)}" />
            <div class="absolute -bottom-1 -right-1 bg-secondary text-on-secondary font-headline text-[10px] font-black px-1.5 py-0.2 rounded-md shadow-sm">
              LV ${hero.level}
            </div>
          </button>

          <div class="flex flex-col min-w-0 flex-1">
            <div class="flex items-center flex-wrap gap-2">
              <h1 class="font-headline text-2xl sm:text-3xl font-black text-inverse-surface truncate">${escapeHtml(hero.name)}</h1>
              <span class="text-xs bg-secondary-container/40 text-secondary font-black px-2.5 py-0.5 rounded-full border border-secondary-container flex items-center gap-1 whitespace-nowrap">
                <span>🔥 ${hero.streak} Day Streak</span>
                ${store.getPetStreakShield().isActive ? '<span class="text-[9px] badge-opaque-primary px-1.5 py-0.5 rounded-full font-black" title="Pet Streak Shield Active! Joyful companions protect your streak">🛡️ Shield</span>' : ''}
              </span>
            </div>
            <span class="text-xs font-bold text-on-surface-variant truncate">${escapeHtml(hero.title)}</span>

            <!-- Hero XP Progress Bar -->
            <div class="w-full max-w-[200px] sm:max-w-[224px] bg-surface-container-lowest h-3 rounded-full overflow-hidden border border-surface-container-highest mt-2 relative shadow-inner">
              <div class="bg-linear-to-r from-primary to-primary-container h-full rounded-full transition-all duration-500" style="width: ${(hero.xp / hero.xpNext) * 100}%;"></div>
            </div>
            <span class="text-[9px] text-on-surface-variant font-black mt-0.5">${hero.xp} / ${hero.xpNext} XP to Level ${hero.level + 1}</span>
          </div>
        </div>

        <!-- Right: Active Companion Pet Quick Vitals / Adopt Prompt -->
        ${
          hero.hasChosenStarterPet && hero.unlockedPetIds && hero.unlockedPetIds.length > 0
            ? `
        <div class="w-full md:w-auto bg-surface-container-high p-3 sm:p-3.5 rounded-2xl border-2 border-secondary-container/40 flex items-center justify-between md:justify-start gap-3 sm:gap-4 shrink-0">
          <button type="button" class="btn-reset w-14 h-14 rounded-2xl bg-surface-container overflow-hidden border-2 border-secondary flex items-center justify-center shrink-0 relative cursor-pointer active:scale-95 transition-transform animate-idle-bob" id="dash-active-pet-trigger" title="Tap your pet to giggle or do a backflip!" aria-label="Tap ${escapeHtml(activePet.name)} to giggle or do a backflip">
            <img id="dash-active-pet-img" class="w-full h-full object-contain p-1 select-none" src="${escapeHtml(activePet.avatar)}" alt="${escapeHtml(activePet.name)}" />
            <div class="absolute -top-1 -right-1 bg-primary text-on-primary text-[8px] font-black px-1 rounded">Lv${store.getPetLevel(activePet.id)}</div>
          </button>

          <div class="flex flex-col min-w-0">
            <span class="font-headline text-xs font-black text-secondary flex items-center gap-1 truncate">
              ${escapeHtml(activePet.name)}
              <span class="material-symbols-outlined text-xs text-primary">verified</span>
            </span>
            <span class="text-[10px] text-on-surface-variant font-bold truncate">${escapeHtml(activePet.title)}</span>

            <div class="flex items-center gap-2 mt-1">
              <div class="flex items-center gap-0.5 text-[10px] font-bold text-on-surface-variant" title="Hunger">
                <span class="material-symbols-outlined text-xs text-tertiary">restaurant</span> ${activePet.hunger}%
              </div>
              <div class="flex items-center gap-0.5 text-[10px] font-bold text-on-surface-variant" title="Hygiene">
                <span class="material-symbols-outlined text-xs text-primary">soap</span> ${activePet.hygiene}%
              </div>
              <div class="flex items-center gap-0.5 text-[10px] font-bold text-on-surface-variant" title="Joy">
                <span class="material-symbols-outlined text-xs text-secondary">favorite</span> ${activePet.joy}%
              </div>
            </div>
          </div>

          <button id="dash-to-pen-btn" class="bg-primary text-on-primary font-headline text-xs font-black px-3.5 py-2.5 min-h-[44px] rounded-xl chunky-btn-sm border-primary-container ml-auto hover:brightness-110 active:scale-95 shrink-0">
            Sanctuary
          </button>
        </div>
        `
            : `
        <div class="w-full md:w-auto bg-surface-container-high p-3 sm:p-3.5 rounded-2xl border-2 border-secondary-container/40 flex items-center justify-between md:justify-start gap-3 sm:gap-4 shrink-0">
          <button type="button" class="btn-reset w-14 h-14 rounded-2xl bg-secondary-container/20 border-2 border-secondary flex items-center justify-center shrink-0 text-2xl animate-pulse cursor-pointer active:scale-95 transition-transform" id="dash-active-pet-trigger" aria-label="Visit Pet Sanctuary to meet companions">
            <span class="material-symbols-outlined text-secondary text-3xl" style="font-variation-settings: 'FILL' 1;">pets</span>
          </button>

          <div class="flex flex-col min-w-0">
            <span class="font-headline text-xs font-black text-secondary flex items-center gap-1">
              Pet Sanctuary
              <span class="bg-primary/20 text-primary text-[8px] font-black uppercase px-1.5 py-0.5 rounded-full border border-primary/40">New!</span>
            </span>
            <span class="text-[10px] text-on-surface-variant font-bold">Visit Sanctuary to meet companions</span>
          </div>

          <button id="dash-to-pen-btn" class="bg-linear-to-r from-primary to-secondary text-on-primary font-headline text-xs font-black px-4 py-2.5 min-h-[44px] rounded-xl chunky-btn-sm border-primary-container ml-auto hover:brightness-110 active:scale-95 flex items-center gap-1 shrink-0">
            <span class="material-symbols-outlined text-base">pets</span> Sanctuary
          </button>
        </div>
        `
        }
      </section>

      <!-- Active Expeditions Mini-Tracker -->
      ${state.activeExpeditions && state.activeExpeditions.length > 0 ? `
        <div class="bg-linear-to-r from-emerald-950/70 via-surface-container to-teal-950/70 border-2 border-emerald-500/50 rounded-2xl p-3 flex items-center justify-between gap-3 shadow-md w-full max-w-full min-w-0">
          <div class="flex items-center gap-2.5 min-w-0 flex-1">
            <span class="text-2xl animate-bounce shrink-0">🎒🧭</span>
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="font-headline text-xs font-black text-emerald-300 truncate">Companion Pet Exploring</span>
                <span class="bg-emerald-500/20 text-emerald-300 text-[9px] font-black px-2 py-0.5 rounded-full border border-emerald-500/40 whitespace-nowrap">
                  ${state.activeExpeditions.length} Out
                </span>
              </div>
              <div class="text-[11px] text-on-surface-variant font-bold mt-0.5 truncate">
                ${state.activeExpeditions.map(e => `${e.petName} (${e.biomeName})`).join(' • ')}
              </div>
            </div>
          </div>
          <button id="dash-open-expeditions-btn" class="bg-primary text-on-primary font-headline text-xs font-black px-3.5 py-2.5 min-h-[44px] rounded-xl chunky-btn-sm border-primary-container hover:brightness-110 active:scale-95 flex items-center gap-1 shrink-0">
            <span class="material-symbols-outlined text-sm">explore</span> Camp
          </button>
        </div>
      ` : ''}

      <!-- TODAY'S ADVENTURE ARC (Guided Daily Journey Coordinator) -->
      <section id="dash-adventure-arc-card" data-purpose="today-adventure-arc" data-time-phase="${escapeHtml(activePhase.id)}" class="bg-slate-900 border-2 border-emerald-500/35 rounded-3xl p-4 sm:p-5 shadow-xl w-full max-w-full min-w-0">
        <!-- Kicker & Title -->
        <div class="flex items-start justify-between gap-2">
          <div>
            <p class="text-[11px] font-headline font-black uppercase tracking-wider text-emerald-400">
              ${escapeHtml(activePhase.label.toUpperCase())} · STEP ${activePhase.stepDisplay} OF ${activePhase.totalSteps}
            </p>
            <h2 class="font-headline text-xl sm:text-2xl font-black text-white tracking-tight mt-0.5">
              Today's Adventure Arc
            </h2>
          </div>
          <span class="bg-slate-950/80 border border-cyan-400/35 text-cyan-300 font-headline text-[10px] font-black px-2.5 py-1 rounded-full whitespace-nowrap">
            ${journey.completedStopsCount} / ${journey.totalStopsCount} Map Stops
          </span>
        </div>

        <!-- Four-Stop Horizontal Progress Stepper -->
        <div class="mt-4 relative flex items-center justify-between px-1" data-purpose="adventure-stepper" role="tablist" aria-label="Daily adventure phases">
          <div class="absolute left-7 right-7 top-5 h-0.5 bg-slate-800 pointer-events-none"></div>
          ${journey.phases.map((phase) => {
            const isPhaseActive = phase.isActive;
            const isPhaseDone = phase.isCompleted && !isPhaseActive;
            const circleClass = isPhaseActive
              ? 'bg-emerald-400 text-slate-950 ring-2 ring-emerald-400/40 shadow-[0_0_16px_rgba(52,211,153,0.3)]'
              : isPhaseDone
              ? 'bg-emerald-500/20 border border-emerald-400/60 text-emerald-300'
              : 'bg-slate-800 border border-slate-700 text-slate-400';
            const labelClass = isPhaseActive
              ? 'text-emerald-300 font-black'
              : isPhaseDone
              ? 'text-emerald-400/90 font-bold'
              : 'text-slate-400 font-semibold';
            return `
              <button type="button" data-phase-step="${phase.id}" role="tab" aria-selected="${isPhaseActive ? 'true' : 'false'}" class="dash-phase-step-btn relative z-10 flex flex-col items-center justify-center gap-1 min-w-[56px] min-h-[48px] px-1 rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 cursor-pointer transition-transform active:scale-95">
                <span class="w-10 h-10 rounded-full flex items-center justify-center ${circleClass}">
                  <span class="material-symbols-outlined text-lg" style="font-variation-settings: 'FILL' ${isPhaseActive || isPhaseDone ? 1 : 0};">${isPhaseDone ? 'check' : phase.icon}</span>
                </span>
                <span class="text-[11px] leading-tight ${labelClass}">${escapeHtml(phase.shortLabel)}</span>
              </button>
            `;
          }).join('')}
        </div>

        <!-- Focused Next Adventure Highlight Box -->
        <div class="mt-4 bg-slate-950/85 border border-cyan-400/30 rounded-2xl p-3.5 sm:p-4" data-purpose="next-adventure-box">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[10px] font-headline font-black uppercase tracking-wider text-cyan-300">Next Adventure</span>
            <span class="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" aria-hidden="true"></span>
          </div>
          <h3 class="font-headline text-base sm:text-lg font-black text-white mt-1">
            ${escapeHtml(nextAdventure.title)}
          </h3>
          <p class="text-xs sm:text-sm text-slate-300 leading-relaxed mt-0.5">
            ${escapeHtml(nextAdventure.description)}
          </p>
          <div class="flex flex-wrap items-center gap-2 mt-2.5">
            <span class="inline-flex items-center gap-1 bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[11px] font-black px-2.5 py-0.5 rounded-full">
              +${nextAdventure.rewardCoins} Tokens
            </span>
            ${nextAdventure.mapStopDelta > 0 ? `
              <span class="inline-flex items-center gap-1 bg-cyan-500/15 border border-cyan-400/40 text-cyan-300 text-[11px] font-black px-2.5 py-0.5 rounded-full">
                +${nextAdventure.mapStopDelta} Map Stop
              </span>
            ` : ''}
          </div>
        </div>

        <!-- Single Primary Action CTA Button (44px+ touch target) -->
        <button id="dash-adventure-arc-cta-btn" type="button" data-arc-action-type="${escapeHtml(nextAdventure.actionType)}" data-arc-action-target="${escapeHtml(nextAdventure.actionTarget)}" class="mt-3.5 w-full min-h-[48px] bg-emerald-400 hover:bg-emerald-300 active:scale-[0.99] text-slate-950 font-headline font-black text-sm sm:text-base py-3.5 px-4 rounded-2xl shadow-[0_0_16px_rgba(52,211,153,0.28)] transition-all flex items-center justify-center gap-2 cursor-pointer">
          <span>${escapeHtml(nextAdventure.ctaLabel)}</span>
          <span class="material-symbols-outlined text-lg">arrow_forward</span>
        </button>
      </section>

      <!-- Highlighted AI Spark Quest Spotlight Card -->
      ${highlightedAiQuest ? `
        <section data-purpose="ai-spark-quest-spotlight" class="bg-slate-900 border-2 border-amber-500/55 rounded-2xl p-3.5 sm:p-4 shadow-[0_0_14px_rgba(245,158,11,0.14)] flex items-center justify-between gap-3 w-full max-w-full min-w-0">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2 flex-wrap">
              <p class="text-[10px] font-headline font-black uppercase tracking-wider text-amber-400">
                ✨ AI Spark Quest for ${escapeHtml(hero.name)}
              </p>
              ${highlightedAiQuest.source === 'offline' ? `
                <span class="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/40 text-cyan-300">
                  Local Mode
                </span>
              ` : ''}
            </div>
            <h3 class="font-headline text-sm sm:text-base font-black text-white mt-0.5 truncate">
              ${escapeHtml(highlightedAiQuest.title)}
            </h3>
            <p class="text-xs text-slate-300 mt-0.5 leading-snug line-clamp-2">
              ${escapeHtml(highlightedAiQuest.description || '')}
            </p>
            <span class="inline-block mt-1.5 text-[11px] font-black text-amber-300">
              +${highlightedAiQuest.coinReward || 25} Tokens
            </span>
          </div>
          <button type="button" data-ai-quest-id="${escapeHtml(highlightedAiQuest.id)}" aria-label="Complete ${escapeHtml(highlightedAiQuest.title)}" class="ai-quest-check-btn shrink-0 w-12 h-12 min-w-[44px] min-h-[44px] rounded-xl bg-emerald-400 hover:bg-emerald-300 active:scale-95 text-slate-950 flex items-center justify-center transition-all shadow-[0_0_14px_rgba(52,211,153,0.25)] cursor-pointer">
            <span class="material-symbols-outlined text-2xl font-black">check</span>
          </button>
        </section>
      ` : ''}

      <!-- Time-Gated Evening Wind-Down Sanctuary Banner (surfaces automatically in evening & bedtime phases) -->
      ${journey.isEveningOrBedtime ? `
      <div id="dashboard-evening-sanctuary-banner" class="bg-linear-to-r from-[#091e2b] via-[#0f2d40] to-[#091e2b] border-2 border-[#00d2d3]/50 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 animate-fade-in card-shadow">
        <div class="flex items-center gap-3">
          <div class="w-12 h-12 rounded-2xl bg-surface-container-lowest text-[#00d2d3] border-2 border-[#00d2d3] flex items-center justify-center text-2xl shrink-0 shadow-inner">
            🌙
          </div>
          <div>
            <div class="flex items-center gap-2">
              <span class="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-[#00d2d3]/20 text-[#00d2d3] border border-[#00d2d3]/40">
                Evening Wind-Down
              </span>
              <span class="text-xs text-amber-300 font-bold">✨ Bedtime Sanctuary</span>
            </div>
            <h3 class="font-headline text-sm font-black text-white mt-0.5">
              Ready for bedtime, ${escapeHtml(hero.name)}?
            </h3>
            <p class="text-[11px] text-slate-300">
              Brush teeth, put on cozy pajamas, and embark on tonight's 4-chapter AI storybook!
            </p>
          </div>
        </div>

        <button id="dashboard-goto-bedtime-btn" class="w-full sm:w-auto px-4 py-2.5 min-w-[44px] min-h-[44px] rounded-xl bg-linear-to-r from-[#00d2d3] to-primary-container text-surface-container-lowest font-headline font-black text-xs flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition-all shrink-0 cursor-pointer">
          <span class="material-symbols-outlined text-sm">auto_stories</span>
          <span>Open Bedtime Sanctuary 🌙</span>
        </button>
      </div>
      ` : ''}

      <!-- COLLAPSIBLE EXPLORE MORE SECTION (Hero HQ, Brush Streak, Labs & Manual Bedtime Access) -->
      <section class="w-full max-w-full min-w-0" data-purpose="explore-more-section">
        <button id="dash-explore-more-toggle" type="button" aria-expanded="${dashboardExploreMoreOpen ? 'true' : 'false'}" aria-controls="dash-explore-more-panel" class="w-full min-h-[48px] bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 rounded-2xl px-4 py-3 flex items-center justify-between gap-2 transition-colors cursor-pointer">
          <span class="font-headline text-xs sm:text-sm font-bold text-slate-200 tracking-tight text-left">
            Explore More · Hero HQ, Brush Streak &amp; Labs
          </span>
          <span id="dash-explore-more-chevron" class="material-symbols-outlined text-slate-400 text-lg transition-transform ${dashboardExploreMoreOpen ? 'rotate-90' : ''}">chevron_right</span>
        </button>

        <div id="dash-explore-more-panel" class="${dashboardExploreMoreOpen ? 'flex' : 'hidden'} flex-col gap-3.5 mt-3">
          <!-- HERO HQ & SUPERHERO HIDEOUT STUDIO QUICK LAUNCH CARD -->
          <div class="bg-linear-to-r from-emerald-950/80 via-slate-900/90 to-cyan-950/80 rounded-3xl p-4 sm:p-5 border-2 border-emerald-400/40 shadow-xl flex flex-col sm:flex-row items-center justify-between gap-4 relative overflow-hidden group w-full max-w-full min-w-0">
            <div class="absolute -right-10 -bottom-10 w-48 h-48 rounded-full bg-emerald-500/10 blur-3xl pointer-events-none"></div>
            <div class="flex items-center gap-3.5 sm:gap-4 w-full sm:w-auto z-10 min-w-0 flex-1">
              <div class="w-14 h-14 sm:w-18 sm:h-18 rounded-2xl bg-surface-container border-2 border-emerald-400 flex items-center justify-center shrink-0 text-3xl sm:text-4xl shadow-[0_0_20px_rgba(16,185,129,0.3)] group-hover:scale-105 transition-transform">
                🏠✨
              </div>
              <div class="flex flex-col min-w-0 flex-1">
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="text-[10px] font-black uppercase tracking-wider text-emerald-400 font-headline bg-emerald-950/70 px-2 py-0.5 rounded-full border border-emerald-500/30">
                    Secret Hideout Studio
                  </span>
                  <span class="text-[10px] bg-amber-400/20 text-amber-300 font-black px-2 py-0.5 rounded-full border border-amber-400/30">
                    ${state.heroHQ?.isNightMode ? '🌙 Starlight Night' : '☀️ Daytime Glow'}
                  </span>
                </div>
                <h2 class="font-headline text-base sm:text-lg md:text-xl font-black text-white mt-0.5 truncate">
                  Hero HQ Playroom
                </h2>
                <p class="text-xs text-slate-300 font-medium line-clamp-1">
                  Decorate your bedroom, showcase trophies &amp; chill with companion pets!
                </p>
              </div>
            </div>

            <button id="dash-to-hero-hq-btn" class="w-full sm:w-auto bg-linear-to-r from-primary to-emerald-500 hover:from-primary/90 hover:to-emerald-400 text-on-primary font-headline text-xs sm:text-sm font-black px-5 py-3 min-h-[48px] rounded-2xl shadow-lg border-2 border-emerald-300 flex items-center justify-center gap-2 chunky-btn shrink-0 z-10 active:scale-95">
              <span class="material-symbols-outlined text-base sm:text-lg">cottage</span> Enter Hero HQ
            </button>
          </div>

          <!-- DAILY BRUSH STREAK & ROTATING WEEKLY CHALLENGE BANNER -->
          <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5 w-full max-w-full min-w-0">
            <!-- Daily Brush Streak Card -->
            <div class="bg-surface-container rounded-2xl p-4 border-2 border-cyan-500/40 card-shadow flex items-center justify-between gap-3">
              <div class="flex items-center gap-3 min-w-0">
                <div class="w-12 h-12 rounded-2xl bg-cyan-950/80 border-2 border-cyan-400 flex items-center justify-center text-2xl shrink-0">
                  🪥🔥
                </div>
                <div class="flex flex-col min-w-0">
                  <span class="text-[10px] font-black uppercase tracking-wider text-cyan-300 font-headline">
                    Daily Brush Streak
                  </span>
                  <span class="font-headline text-base sm:text-lg font-black text-inverse-surface truncate">
                    ${dailyBrushStreakCount} Day Brush Streak
                  </span>
                  <span class="text-[11px] font-bold text-emerald-400">
                    ${brushStreakMultiplier.toFixed(2).replace(/0$/, '')}x Bonus Multiplier Active (+${Math.round((brushStreakMultiplier - 1) * 100)}%)
                  </span>
                </div>
              </div>
              <span class="bg-cyan-500/20 text-cyan-300 border border-cyan-400/50 font-headline text-xs font-black px-3 py-1.5 rounded-xl shrink-0">
                ${dailyBrushStreakCount} 🔥
              </span>
            </div>

            <!-- Rotating Weekly Challenge Card -->
            <div class="bg-surface-container rounded-2xl p-4 border-2 border-amber-500/40 card-shadow flex items-center justify-between gap-3">
              <div class="flex items-center gap-3 min-w-0">
                <div class="w-12 h-12 rounded-2xl bg-amber-950/80 border-2 border-amber-400 flex items-center justify-center text-2xl shrink-0">
                  🏆⚡
                </div>
                <div class="flex flex-col min-w-0">
                  <span class="text-[10px] font-black uppercase tracking-wider text-amber-300 font-headline">
                    Weekly Challenge • ${escapeHtml(activeWeeklyChallengeInfo?.weekKey || '')}
                  </span>
                  <span class="font-headline text-sm sm:text-base font-black text-inverse-surface truncate">
                    ${escapeHtml(activeWeeklyChallenge?.title || 'Minty Shield Defender')}
                  </span>
                  <span class="text-[11px] text-on-surface-variant font-medium line-clamp-1">
                    ${escapeHtml(activeWeeklyChallenge?.description || 'Complete toothbrush boss battles this week!')}
                  </span>
                </div>
              </div>
              <div class="flex flex-col items-end shrink-0">
                <span class="bg-amber-500/20 text-amber-300 border border-amber-400/50 font-headline text-xs font-black px-3 py-1 rounded-xl">
                  ${weeklyChallengeState.progress} / ${weeklyChallengeState.target}
                </span>
                <span class="text-[9px] font-black text-emerald-400 mt-1">
                  ${weeklyChallengeState.completed ? 'Completed ✓' : `+${activeWeeklyChallenge?.rewardCoins || 75} 🪙`}
                </span>
              </div>
            </div>
          </div>

          ${isEasyMode || Number(hero.age) <= 5 ? `
          <!-- Letter Sounds (Pre-K phonics pack - Explorer Palette) -->
          <button id="dashboard-goto-letters-btn" class="w-full min-h-[56px] rounded-2xl p-4 flex items-center gap-3 bg-linear-to-r from-slate-900 to-cyan-950/90 border-2 border-cyan-400/55 text-left active:scale-[0.99] transition-transform card-shadow cursor-pointer">
            <span class="kid-read w-12 h-12 rounded-2xl bg-cyan-400 text-slate-950 flex items-center justify-center text-2xl font-black shrink-0">Aa</span>
            <span class="flex-1">
              <span class="block font-headline text-sm font-black text-white">Letter Sounds with Rex</span>
              <span class="block text-[11px] text-slate-300">Tap a letter to hear its sound, then take Rex's quiz!</span>
            </span>
            <span class="text-2xl" aria-hidden="true">🔤</span>
          </button>` : ''}

          <!-- Math Lab (free PhET number games, Number Dash) -->
          <button id="dashboard-goto-math-lab-btn" class="w-full min-h-[56px] rounded-2xl p-4 flex items-center gap-3 bg-linear-to-r from-[#0b2a24] to-[#0f2d40] border-2 border-[#34d399]/60 text-left active:scale-[0.99] transition-transform card-shadow cursor-pointer">
            <span class="w-12 h-12 rounded-2xl bg-[#34d399] text-slate-950 flex items-center justify-center text-2xl font-black shrink-0">🧪</span>
            <span class="flex-1">
              <span class="block font-headline text-sm font-black text-white">Math Lab</span>
              <span class="block text-[11px] text-slate-300">Play with ten frames and numbers, then race in Number Dash!</span>
            </span>
            <span class="text-2xl" aria-hidden="true">🔢</span>
          </button>

          ${!journey.isEveningOrBedtime ? `
          <!-- Manual Bedtime Sanctuary Access inside Explore More during daytime -->
          <button id="dashboard-goto-bedtime-btn" class="w-full min-h-[56px] rounded-2xl p-4 flex items-center gap-3 bg-linear-to-r from-[#091e2b] to-[#0f2d40] border-2 border-[#00d2d3]/45 text-left active:scale-[0.99] transition-transform card-shadow cursor-pointer">
            <span class="w-12 h-12 rounded-2xl bg-slate-950 text-[#00d2d3] border-2 border-[#00d2d3] flex items-center justify-center text-2xl shrink-0">🌙</span>
            <span class="flex-1">
              <span class="block font-headline text-sm font-black text-white">Bedtime Sanctuary</span>
              <span class="block text-[11px] text-slate-300">Open tonight's 4-chapter AI storybook anytime</span>
            </span>
            <span class="material-symbols-outlined text-cyan-300">auto_stories</span>
          </button>` : ''}

          <!-- Screen Time Bank & Currency Status Bar -->
          <div class="bg-surface-container/70 border-2 ${hero.isScreenTimePaused ? 'border-amber-500/50 bg-amber-500/10' : 'border-surface-container-highest'} px-4 py-3 rounded-2xl flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 text-xs font-bold card-shadow">
            <div class="flex items-center gap-3 flex-wrap">
              <span class="text-secondary flex items-center gap-1">
                <span class="material-symbols-outlined text-sm">monetization_on</span>
                Tokens: <strong>${hero.coins || 0} 🪙</strong>
              </span>
              <span class="text-tertiary flex items-center gap-1">
                <span class="material-symbols-outlined text-sm">star</span>
                Points: <strong>${hero.points || 0} ⭐</strong>
              </span>
              <span class="flex items-center gap-1.5 ${hero.isScreenTimePaused ? 'text-amber-300 bg-amber-500/20 border-amber-500/40' : 'text-sky-300 bg-sky-500/15 border-sky-500/30'} px-3 py-1 rounded-xl border">
                <span class="material-symbols-outlined text-sm">${hero.isScreenTimePaused ? 'pause_circle' : 'schedule'}</span>
                Screen Time: <strong>${hero.screenTimeMinutes || 0}m</strong>
                ${hero.isScreenTimePaused ? '<span class="text-[9px] bg-amber-400 text-slate-900 uppercase px-1.5 py-0.2 rounded font-black">Locked</span>' : ''}
              </span>
            </div>
            <div class="flex items-center gap-2">
              ${pendingCount > 0 ? `<span class="text-tertiary text-[11px] font-black bg-tertiary/15 px-2.5 py-1 rounded-full border border-tertiary/30">⭐ ${pendingCount} Point Request(s) Pending</span>` : ''}
            </div>
          </div>
        </div>
      </section>

      <!-- Toddler Easy Mode (Age 3-4) Rex Voice Guide Banner -->
      ${
        isEasyMode
          ? `
      <div class="bg-linear-to-r from-primary/15 via-secondary/15 to-transparent border-2 border-primary/40 rounded-2xl p-3 sm:p-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs animate-fade-in card-shadow w-full max-w-full min-w-0">
        <div class="flex items-center gap-2.5 min-w-0 flex-1">
          <div class="w-9 h-9 rounded-xl bg-primary text-on-primary flex items-center justify-center text-lg shrink-0 shadow-xs">
            <span class="material-symbols-outlined" style="font-variation-settings: 'FILL' 1;">volume_up</span>
          </div>
          <div class="min-w-0 flex-1">
            <span class="font-headline font-black text-primary flex items-center gap-1 flex-wrap">
              Rex Spoken Voice Guide Active (Age 3-4)
              <span class="bg-primary/20 text-primary text-[8px] font-black uppercase px-2 py-0.5 rounded-full">Easy Mode</span>
            </span>
            <span class="text-[11px] text-on-surface-variant font-bold block truncate">Tap any quest card to hear Rex explain and guide you through it!</span>
          </div>
        </div>
        <button id="dash-voice-welcome-btn" class="w-full sm:w-auto bg-linear-to-r from-primary to-emerald-500 text-on-primary font-headline text-xs font-black px-4 py-2.5 min-h-[44px] rounded-xl chunky-btn flex items-center justify-center gap-1.5 hover:brightness-110 active:scale-95 shadow-md shrink-0 animate-pulse border-2 border-primary-container" title="Listen to Rex's daily guidance">
          <span class="material-symbols-outlined text-base animate-bounce">record_voice_over</span> Hear Rex!
        </button>
      </div>
      `
          : ''
      }

      <!-- Rex AGY Proactive Check-In Nudge Container -->
      <div id="rex-proactive-container" class="hidden"></div>

      <!-- Gentle Pet Needs Nudge (Sanctuary) -->
      ${
        showPetNeedsNudge
          ? `
      <div class="bg-gradient-to-r from-primary/15 via-emerald-500/10 to-transparent border-2 border-primary/40 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 animate-fade-in card-shadow">
        <div class="flex items-center gap-3.5">
          <div class="w-12 h-12 rounded-2xl bg-primary/15 text-primary border border-primary/40 flex items-center justify-center text-2xl flex-shrink-0 overflow-hidden shadow-inner p-1">
            ${
              activePet?.avatar
                ? `<img src="${escapeHtml(activePet.avatar)}" alt="${escapeHtml(activePet.name || 'Pet')}" class="w-full h-full object-contain select-none" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='block';" /><span class="hidden text-2xl select-none">${escapeHtml(activePet?.emoji || '🦖')}</span>`
                : `<span class="text-2xl select-none">${escapeHtml(activePet?.emoji || '🦖')}</span>`
            }
          </div>
          <div class="flex flex-col">
            <span class="font-headline text-xs font-black text-primary uppercase tracking-wide">Sanctuary Check-In</span>
            <p class="text-xs sm:text-sm font-bold text-inverse-surface mt-0.5 leading-snug">
              ${escapeHtml(activePet?.name || 'Your companion')} is feeling ${NEED_NUDGE_LABELS[neediestStat[0]] || 'a bit low'}! Swing by the Pet Sanctuary to say hello. 🦖
            </p>
          </div>
        </div>
        <button id="dash-pet-needs-nudge-btn" class="w-full sm:w-auto bg-primary text-on-primary font-headline text-xs font-black px-4 py-2.5 min-h-[44px] rounded-xl chunky-btn flex items-center justify-center gap-1.5 hover:brightness-110 active:scale-95 shadow-md flex-shrink-0">
          <span class="material-symbols-outlined text-base">pets</span> Visit Sanctuary
        </button>
      </div>
      `
          : ''
      }

      <!-- Gentle Screen Time Pause / Bedtime Lockout Notice (Rex Toddler-Friendly) -->
      ${
        hero.isScreenTimePaused
          ? `
      <div class="bg-linear-to-r from-amber-500/20 via-orange-500/15 to-transparent border-2 border-amber-500/50 rounded-2xl p-4 flex items-center gap-3.5 animate-fade-in card-shadow">
        <div class="w-12 h-12 rounded-2xl bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center justify-center text-2xl shrink-0">
          🦖🌙
        </div>
        <div class="flex flex-col">
          <span class="font-headline text-xs font-black text-amber-300 uppercase tracking-wide flex items-center gap-1">
            <span>Screen Time Curfew / Lock Active</span>
            <span class="material-symbols-outlined text-xs">bedtime</span>
          </span>
          <p class="text-xs sm:text-sm font-bold text-inverse-surface mt-0.5 leading-snug">
            ${hero.screenTimeLockMessage || 'Rex says: Great job today! Time to play outside or get cozy for bedtime! 🦖🌙'}
          </p>
        </div>
      </div>
      `
          : ''
      }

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
          ${habitIslands
            .map((h) => {
              const isPending = store.isTaskPendingApproval(h.id, hero.id);
              const completionsToday = store.getTaskCompletionsToday(h.id, hero.id);
              const completedTodayCount = completionsToday.length;
              const isNeedsRedo = store.isTaskNeedsRedo ? store.isTaskNeedsRedo(h.id, hero.id) : false;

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
                    <span class="material-symbols-outlined text-[11px] animate-spin">hourglass_empty</span> Pending Parent ⭐
                  </span>
                `;
              } else if (isNeedsRedo) {
                btnClass = 'tactile-check-ready animate-pulse border-amber-400 bg-amber-500/30';
                btnTitle = 'Needs Redo: Tap to retry today!';
                pendingBadgeHtml = `<span class="absolute -top-1.5 -right-1.5 bg-amber-500 text-slate-900 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-black shadow-sm border border-amber-200" title="Needs Redo">🔄</span>`;
                statusBadge = `
                  <span class="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1 shadow-xs whitespace-nowrap">
                    <span class="material-symbols-outlined text-[11px]">restart_alt</span> Needs Redo: Try again!
                  </span>
                `;
              } else if (completedTodayCount > 0) {
                btnClass = 'tactile-check-ready';
                btnTitle = `Completed ${completedTodayCount}x today • Tap to complete again`;
                pendingBadgeHtml = `<span class="absolute -top-1.5 -right-1.5 bg-primary text-slate-900 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-black shadow-sm border border-emerald-200" title="Completed Today">⭐</span>`;
                statusBadge = `
                  <span class="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-primary/20 text-primary border border-primary/40 flex items-center gap-1 shadow-xs whitespace-nowrap">
                    <span class="material-symbols-outlined text-[11px]">verified</span> Done ${completedTodayCount}x today ⭐
                  </span>
                `;
              }

              const isToothbrushHabit = h.isAR || h.id?.includes('brush') || h.id === 'toothbrush_adventure_battle';

              return `
              <div data-habit-card-id="${h.id}" class="habit-card-item interactive-card tactile-card bg-surface-container rounded-3xl p-3.5 sm:p-4 flex items-center justify-between gap-2.5 sm:gap-3.5 border-2 ${
                isPending
                  ? 'border-amber-500/50 bg-surface-container'
                  : isNeedsRedo
                  ? 'border-amber-400/80 bg-amber-500/5'
                  : completedTodayCount > 0
                  ? 'border-primary/40 bg-surface-container'
                  : 'border-surface-container-highest bg-surface-container'
              } w-full max-w-full min-w-0 transition-all cursor-pointer">
                <div class="flex items-center gap-2.5 sm:gap-3 flex-1 min-w-0">
                  <!-- Dedicated Material Symbol Container -->
                  <div class="flex items-center justify-center w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-slate-800 text-amber-400 border border-slate-700/50 shadow-inner shrink-0">
                    <span class="material-symbols-outlined text-2xl select-none" style="font-variation-settings: 'FILL' 1;">
                      ${h.icon || 'star'}
                    </span>
                  </div>
                  <div class="flex flex-col min-w-0 flex-1">
                    <h3 class="font-headline text-sm sm:text-base font-bold text-inverse-surface leading-snug truncate">
                      <button type="button" data-habit-card-id="${h.id}" data-is-ar="${isToothbrushHabit ? 'true' : 'false'}" class="stretched-action btn-reset habit-card-primary-btn w-full truncate text-left">${escapeHtml(h.title)}</button>
                    </h3>
                    <p class="text-xs text-on-surface-variant line-clamp-1 mt-0.5">${escapeHtml(h.desc)}</p>
                    ${isNeedsRedo ? `
                      <p class="text-[11px] text-amber-300 font-bold mt-1 flex items-center gap-1">
                        <span class="material-symbols-outlined text-xs">restart_alt</span> Rex says: Let's do a quick redo and earn those rewards!
                      </p>
                    ` : ''}
                    
                    <div class="flex items-center flex-wrap gap-1.5 sm:gap-2 text-[11px] sm:text-xs font-black mt-1">
                      <span class="text-secondary flex items-center gap-0.5 whitespace-nowrap">
                        <span class="material-symbols-outlined text-sm">monetization_on</span> +${h.coins} Tokens
                      </span>
                      <span class="text-tertiary flex items-center gap-0.5 whitespace-nowrap">
                        <span class="material-symbols-outlined text-sm">star</span> +${h.points} Points
                      </span>
                      <button type="button" data-habit-proof-id="${h.id}" class="habit-proof-btn relative z-10 inline-flex items-center gap-1 ${isPending ? 'bg-amber-500/25 border-amber-500/50 text-amber-300' : 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/40'} border font-headline text-[10px] sm:text-xs font-bold px-3 py-1.5 rounded-xl min-w-[44px] min-h-[44px] active:scale-95 shadow-xs transition-all shrink-0" title="Snap photo proof for +5 bonus tokens!">
                        <span class="material-symbols-outlined text-sm">photo_camera</span>
                        <span>${isPending ? 'Photo Added 📸' : 'Photo +5🪙'}</span>
                      </button>
                      ${statusBadge}
                    </div>
                  </div>
                </div>

                ${
                  isToothbrushHabit
                    ? `
                  <div class="flex items-center justify-center shrink-0">
                    <button type="button" data-habit-ar-id="${h.id}" class="habit-ar-launch-btn relative z-10 ${isPending ? 'bg-amber-400 border-amber-700 text-slate-950' : 'bg-error-container border-red-950 text-on-error-container'} font-headline text-xs font-black min-h-[56px] px-4 py-2.5 rounded-2xl chunky-btn shadow-chunky-sm flex items-center gap-1.5 hover:brightness-110 active:scale-95 shrink-0" title="${isPending ? 'Toothbrush Battle Submitted (Pending Parent)' : 'Launch Toothbrush AR Battle'}">
                      <span class="material-symbols-outlined text-base">${isPending ? 'hourglass_top' : 'play_arrow'}</span> ${isPending ? 'Pending' : 'Battle'}
                    </button>
                  </div>
                `
                    : `
                  <div class="flex items-center justify-center shrink-0">
                    <button type="button" data-habit-id="${h.id}" class="habit-check-btn tactile-check-btn ${btnClass} rounded-2xl w-14 h-14 min-w-[56px] min-h-[56px] sm:w-16 sm:h-16 sm:min-w-xl sm:min-h-xl flex items-center justify-center shrink-0 active:scale-95 shadow-chunky-sm relative z-10" title="${btnTitle}" aria-label="${btnTitle}: ${escapeHtml(h.title)}">
                      <span class="material-symbols-outlined text-2xl sm:text-3xl font-black text-white" style="font-variation-settings: 'FILL' 1;">
                        check
                      </span>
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
            <span class="material-symbols-outlined text-primary text-2xl" style="font-variation-settings: 'FILL' 1;">forest</span>
            <h2 class="font-headline text-xl font-black text-inverse-surface">Task Forest</h2>
          </div>
          <span class="text-xs font-bold text-primary">Scheduled Chores & Routines</span>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5 w-full min-w-0">
          ${taskForest
            .map((t) => {
              const isPending = store.isTaskPendingApproval(t.id, hero.id);
              const completionsToday = store.getTaskCompletionsToday(t.id, hero.id);
              const completedTodayCount = completionsToday.length;
              const isNeedsRedo = store.isTaskNeedsRedo ? store.isTaskNeedsRedo(t.id, hero.id) : false;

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
                    <span class="material-symbols-outlined text-[11px] animate-spin">hourglass_empty</span> Pending Parent ⭐
                  </span>
                `;
              } else if (isNeedsRedo) {
                btnClass = 'tactile-check-ready animate-pulse border-amber-400 bg-amber-500/30';
                btnTitle = 'Needs Redo: Tap to retry today!';
                pendingBadgeHtml = `<span class="absolute -top-1.5 -right-1.5 bg-amber-500 text-slate-900 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-black shadow-sm border border-amber-200" title="Needs Redo">🔄</span>`;
                statusBadge = `
                  <span class="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1 shadow-xs whitespace-nowrap">
                    <span class="material-symbols-outlined text-[11px]">restart_alt</span> Needs Redo: Try again!
                  </span>
                `;
              } else if (completedTodayCount > 0) {
                btnClass = 'tactile-check-ready';
                btnTitle = `Completed ${completedTodayCount}x today • Tap to complete again`;
                pendingBadgeHtml = `<span class="absolute -top-1.5 -right-1.5 bg-primary text-slate-900 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-black shadow-sm border border-emerald-200" title="Completed Today">⭐</span>`;
                statusBadge = `
                  <span class="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-primary/20 text-primary border border-primary/40 flex items-center gap-1 shadow-xs whitespace-nowrap">
                    <span class="material-symbols-outlined text-[11px]">verified</span> Done ${completedTodayCount}x today ⭐
                  </span>
                `;
              }

              return `
              <div data-task-card-id="${t.id}" class="task-card-item interactive-card tactile-card bg-surface-container rounded-3xl p-3.5 sm:p-4 flex items-center justify-between gap-2.5 sm:gap-3.5 border-2 ${
                isPending
                  ? 'border-amber-500/50 bg-surface-container'
                  : isNeedsRedo
                  ? 'border-amber-400/80 bg-amber-500/5'
                  : completedTodayCount > 0 && !t.isAR
                  ? 'border-primary/40 bg-surface-container'
                  : 'border-surface-container-highest bg-surface-container'
              } w-full max-w-full min-w-0 transition-all cursor-pointer">
                <div class="flex items-center gap-2.5 sm:gap-3 flex-1 min-w-0">
                  <!-- Dedicated Material Symbol Container -->
                  <div class="flex items-center justify-center w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-slate-800 text-emerald-400 border border-slate-700/50 shadow-inner shrink-0">
                    <span class="material-symbols-outlined text-2xl select-none" style="font-variation-settings: 'FILL' 1;">
                      ${t.icon || 'star'}
                    </span>
                  </div>
                  <div class="flex flex-col min-w-0 flex-1">
                    <div class="flex items-center gap-1.5 flex-wrap">
                      <span class="text-[9px] font-black uppercase text-secondary bg-surface-container-high px-2 py-0.5 rounded-md">${t.timeWindow}</span>
                      ${t.isAR ? `<span class="text-[9px] font-black uppercase text-error bg-error/15 px-2 py-0.5 rounded-md">AR Mode</span>` : ''}
                    </div>
                    <h3 class="font-headline text-sm sm:text-base font-bold text-inverse-surface leading-snug truncate mt-0.5">
                      <button type="button" data-task-card-id="${t.id}" data-is-ar="${t.isAR ? 'true' : 'false'}" class="stretched-action btn-reset task-card-primary-btn w-full truncate text-left">${escapeHtml(t.title)}</button>
                    </h3>
                    ${isNeedsRedo ? `
                      <p class="text-[11px] text-amber-300 font-bold mt-1 flex items-center gap-1">
                        <span class="material-symbols-outlined text-xs">restart_alt</span> Rex says: Let's do a quick redo and earn those rewards!
                      </p>
                    ` : ''}
                    
                    <div class="flex items-center flex-wrap gap-1.5 sm:gap-2 text-[11px] sm:text-xs font-black mt-1">
                      <span class="text-secondary flex items-center gap-0.5 whitespace-nowrap">
                        <span class="material-symbols-outlined text-sm">monetization_on</span> +${t.coins} Tokens
                      </span>
                      <span class="text-tertiary flex items-center gap-0.5 whitespace-nowrap">
                        <span class="material-symbols-outlined text-sm">star</span> +${t.points} Points
                      </span>
                      ${!t.isAR ? `
                        <button type="button" data-task-proof-id="${t.id}" class="task-proof-btn relative z-10 inline-flex items-center gap-1 ${isPending ? 'bg-amber-500/25 border-amber-500/50 text-amber-300' : 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/40'} border font-headline text-[10px] sm:text-xs font-bold px-3 py-1.5 rounded-xl min-w-[44px] min-h-[44px] active:scale-95 shadow-xs transition-all shrink-0" title="Snap photo proof for +5 bonus tokens!">
                          <span class="material-symbols-outlined text-sm">photo_camera</span>
                          <span>${isPending ? 'Photo Added 📸' : 'Photo +5🪙'}</span>
                        </button>
                      ` : ''}
                      ${statusBadge}
                    </div>
                  </div>
                </div>

                ${
                  t.isAR
                    ? `
                  <div class="flex items-center justify-center shrink-0">
                    <button type="button" data-task-ar-id="${t.id}" class="task-ar-launch-btn relative z-10 ${isPending ? 'bg-amber-400 border-amber-700 text-slate-950' : 'bg-error-container border-red-950 text-on-error-container'} font-headline text-xs font-black min-h-[56px] px-4 py-2.5 rounded-2xl chunky-btn shadow-chunky-sm flex items-center gap-1.5 hover:brightness-110 active:scale-95 shrink-0" title="${isPending ? 'Toothbrush Battle Submitted (Pending Parent)' : 'Launch Toothbrush AR Battle'}">
                      <span class="material-symbols-outlined text-base">${isPending ? 'hourglass_top' : 'play_arrow'}</span> ${isPending ? 'Pending' : 'Battle'}
                    </button>
                  </div>
                `
                    : `
                  <div class="flex items-center justify-center shrink-0">
                    <button type="button" data-task-id="${t.id}" class="task-check-btn tactile-check-btn ${btnClass} rounded-2xl w-14 h-14 min-w-[56px] min-h-[56px] sm:w-16 sm:h-16 sm:min-w-xl sm:min-h-xl flex items-center justify-center shrink-0 active:scale-95 shadow-chunky-sm relative z-10" title="${btnTitle}" aria-label="${btnTitle}: ${escapeHtml(t.title)}">
                      <span class="material-symbols-outlined text-2xl sm:text-3xl font-black text-white" style="font-variation-settings: 'FILL' 1;">
                        check
                      </span>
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
 
      <!-- ZONE 3: AI Spark Quests (Rex's Quest Ideas) -->
      <section class="flex flex-col gap-3.5 w-full max-w-full min-w-0">
        <div class="flex flex-wrap justify-between items-center gap-2 px-1">
          <div class="flex items-center flex-wrap gap-2 min-w-0">
            <span class="material-symbols-outlined text-tertiary text-2xl shrink-0" style="font-variation-settings: 'FILL' 1;">auto_awesome</span>
            <h2 class="font-headline text-xl font-black text-inverse-surface">AI Spark Quests</h2>
            <span class="${hasOfflineAiQuests ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/40' : 'bg-tertiary/20 text-tertiary border-tertiary/40'} text-[9px] font-black uppercase px-2 py-0.5 rounded-full border whitespace-nowrap">${hasOfflineAiQuests ? 'Local Mode' : "Rex's Quest Ideas"}</span>
          </div>
          <button id="dash-generate-ai-quests-btn" class="bg-linear-to-r from-tertiary to-amber-500 text-slate-900 font-headline text-xs font-black px-3.5 py-2 min-w-[44px] min-h-[44px] rounded-xl chunky-btn-sm border border-tertiary shadow-xs hover:brightness-110 active:scale-95 flex items-center gap-1.5 transition-transform shrink-0 max-w-full" title="Get fun daily quest ideas from Rex tailored to your hero">
            <span id="ai-quest-btn-icon" class="material-symbols-outlined text-sm">auto_awesome</span>
            <span id="ai-quest-btn-text">Generate Quests</span>
          </button>
        </div>

        ${aiQuests.length === 0 ? `
          <div class="bg-surface-container/60 border-2 border-dashed border-tertiary/30 rounded-3xl p-5 text-center flex flex-col items-center gap-2.5 w-full max-w-full min-w-0">
            <div class="w-12 h-12 rounded-2xl bg-tertiary/20 text-tertiary flex items-center justify-center text-2xl">
              <span class="material-symbols-outlined text-2xl" style="font-variation-settings: 'FILL' 1;">psychology</span>
            </div>
            <h4 class="font-headline text-sm font-black text-inverse-surface">No Spark Quests Generated Yet</h4>
            <p class="text-xs text-on-surface-variant max-w-md">Tap "Generate Quests" above for Rex's Quest Ideas tailored to your hero's age and daily habits!</p>
          </div>
        ` : `
          <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5 w-full min-w-0">
            ${aiQuests.map((q) => {
              const isPending = store.isTaskPendingApproval(q.id, hero.id);
              const completionsToday = store.getTaskCompletionsToday(q.id, hero.id);
              const isCompleted = q.completed || completionsToday.length > 0;

              let btnClass = 'tactile-check-ready';
              let statusBadge = '';
              let btnTitle = 'Complete AI Quest';
              let pendingBadgeHtml = '';

              if (isPending) {
                btnClass = 'tactile-check-pending animate-pulse';
                btnTitle = 'Waiting for Parent Approval';
                pendingBadgeHtml = `<span class="absolute -top-1.5 -right-1.5 bg-amber-400 text-slate-900 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-black shadow-sm border border-amber-200" title="Pending Parent Approval">⏳</span>`;
                statusBadge = `
                  <span class="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1 shadow-xs whitespace-nowrap">
                    <span class="material-symbols-outlined text-[11px] animate-spin">hourglass_empty</span> Pending Parent ⭐
                  </span>
                `;
              } else if (isCompleted) {
                btnClass = 'tactile-check-ready';
                btnTitle = 'Completed today • Tap to log again';
                pendingBadgeHtml = `<span class="absolute -top-1.5 -right-1.5 bg-primary text-slate-900 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-black shadow-sm border border-emerald-200" title="Completed Today">⭐</span>`;
                statusBadge = `
                  <span class="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-primary/20 text-primary border border-primary/40 flex items-center gap-1 shadow-xs whitespace-nowrap">
                    <span class="material-symbols-outlined text-[11px]">verified</span> Verified ⭐
                  </span>
                `;
              }

              return `
                <div data-ai-quest-card-id="${q.id}" class="ai-quest-card-item interactive-card tactile-card bg-surface-container rounded-3xl p-3.5 sm:p-4 flex items-center justify-between gap-2.5 sm:gap-3.5 border-2 ${
                  isPending
                    ? 'border-amber-500/50 bg-surface-container'
                    : isCompleted
                    ? 'border-primary/40 bg-surface-container'
                    : 'border-tertiary/40 bg-surface-container'
                } w-full max-w-full min-w-0 transition-all cursor-pointer">
                  <div class="flex items-center gap-2.5 sm:gap-3 flex-1 min-w-0">
                    <div class="flex items-center justify-center w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-slate-800 text-tertiary border border-slate-700/50 shadow-inner shrink-0">
                      <span class="material-symbols-outlined text-2xl select-none" style="font-variation-settings: 'FILL' 1;">
                        ${q.icon || 'auto_awesome'}
                      </span>
                    </div>
                    <div class="flex flex-col min-w-0 flex-1">
                      <div class="flex items-center gap-1.5 flex-wrap">
                        <span class="text-[9px] font-black uppercase text-tertiary bg-tertiary/10 px-2 py-0.5 rounded-md border border-tertiary/20">${escapeHtml(q.timeWindow || 'Daily')}</span>
                        ${q.source === 'offline' ? `<span class="text-[9px] font-black uppercase text-cyan-300 bg-cyan-500/15 px-2 py-0.5 rounded-md border border-cyan-400/35">Local Mode</span>` : ''}
                        <span class="text-[9px] font-bold text-on-surface-variant italic truncate max-w-[140px]">${escapeHtml(q.petCheer || "Let's do it!")}</span>
                      </div>
                      <h3 class="font-headline text-sm sm:text-base font-bold text-inverse-surface leading-snug truncate mt-0.5">
                        <button type="button" data-ai-quest-card-id="${q.id}" class="stretched-action btn-reset ai-quest-card-primary-btn w-full truncate text-left">${escapeHtml(q.title)}</button>
                      </h3>
                      <p class="text-xs text-on-surface-variant line-clamp-1 mt-0.5">${escapeHtml(q.description)}</p>
                      
                      <div class="flex items-center flex-wrap gap-1.5 sm:gap-2 text-[11px] sm:text-xs font-black mt-1">
                        <span class="text-secondary flex items-center gap-0.5 whitespace-nowrap">
                          <span class="material-symbols-outlined text-sm">monetization_on</span> +${q.coinReward || 25} Tokens
                        </span>
                        <span class="text-tertiary flex items-center gap-0.5 whitespace-nowrap">
                          <span class="material-symbols-outlined text-sm">star</span> +${q.pointReward || 10} Points
                        </span>
                        ${statusBadge}
                      </div>
                    </div>
                  </div>

                  <div class="flex items-center justify-center shrink-0">
                    <button type="button" data-ai-quest-id="${q.id}" class="ai-quest-check-btn tactile-check-btn ${btnClass} rounded-2xl w-14 h-14 min-w-[56px] min-h-[56px] sm:w-16 sm:h-16 sm:min-w-xl sm:min-h-xl flex items-center justify-center shrink-0 active:scale-95 shadow-chunky-sm relative z-10" title="${btnTitle}" aria-label="${btnTitle}: ${escapeHtml(q.title)}">
                      <span class="material-symbols-outlined text-2xl sm:text-3xl font-black text-white" style="font-variation-settings: 'FILL' 1;">
                        check
                      </span>
                      ${pendingBadgeHtml}
                    </button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        `}
      </section>

      <!-- MINI ADVENTURE MAP QUICK LAUNCHER -->
      <section class="bg-linear-to-r from-surface-container to-surface-container-high rounded-3xl p-4 sm:p-5 border-2 border-secondary-container flex flex-col sm:flex-row items-center justify-between gap-4 card-shadow w-full max-w-full min-w-0">
        <div class="flex items-center gap-3.5 sm:gap-4 w-full sm:w-auto min-w-0 flex-1">
          <div class="w-14 h-14 rounded-2xl bg-secondary text-on-secondary flex items-center justify-center text-3xl shadow-md shrink-0">
            <span class="material-symbols-outlined">map</span>
          </div>
          <div class="min-w-0 flex-1">
            <span class="text-[10px] font-black uppercase text-secondary tracking-wider">Educational Quests</span>
            <h3 class="font-headline text-base font-bold text-inverse-surface truncate">Adventure Learning Map</h3>
            <p class="text-xs text-on-surface-variant line-clamp-1">Phonics, counting, colors & geometry quests for bonus tokens!</p>
          </div>
        </div>
        <button id="dash-to-adventures-btn" class="w-full sm:w-auto bg-secondary text-on-secondary font-headline text-xs sm:text-sm font-black px-5 py-3 min-h-[48px] rounded-xl chunky-btn border-secondary-container shadow-chunky-sm hover:brightness-110 active:scale-95 shrink-0">
          Open Map
        </button>
      </section>

    </div>
  `;
}

let lastSpokenHeroId = null;

function triggerQuestVoice(title = '', id = '', desc = '') {
  const currentHeroId = store.getState().selectedHero?.id;
  if (id && store.isTaskPendingApproval(id, currentHeroId)) {
    speakRex("This quest is waiting for Parent to verify and approve your Gold Points in the Parent Portal!");
    return;
  }

  const isEasy = store.isEasyMode();
  const t = (title + ' ' + id).toLowerCase();

  if (t.includes('brush') || t.includes('teeth') || t.includes('dentist')) {
    speakRex(isEasy
      ? "Time to brush our teeth and defeat the sugar villains! Scrub circles all over your teeth!"
      : "Time to brush our teeth and defeat the sugar villains!");
  } else if (t.includes('feed') || t.includes('snack') || t.includes('fruit') || t.includes('pet')) {
    speakRex(isEasy
      ? "Yummy snack time! Let's feed our pet companion delicious healthy food!"
      : "Yummy snack time! Let's feed our pet companion!");
  } else if (t.includes('toy') || t.includes('clean') || t.includes('tidy') || t.includes('bed')) {
    speakRex(isEasy
      ? "Toy cleanup time! Let's put our toys away together with super hero tidy power!"
      : "Toy cleanup time! Super hero tidy power!");
  } else if (t.includes('water') || t.includes('drink')) {
    speakRex("Gulp gulp! Super hero hydration power!");
  } else if (t.includes('hand') || t.includes('soap') || t.includes('wash')) {
    speakRex("Scrub scrub suds! Clean hands make us strong and healthy!");
  } else if (t.includes('kind') || t.includes('share') || t.includes('hug')) {
    speakRex("Super hero kindness makes the whole world brighter!");
  } else {
    speakRex(isEasy && desc
      ? `Quest time: ${title}! ${desc}. You can do it!`
      : `Awesome! Let's do this quest: ${title}!`);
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
  const waypoints = store.getDynamicWaypoints?.(heroObj) || PATH_OF_VALOR_WAYPOINTS;
  const completedQuestsCount = waypoints.filter(
    (wp) => (store.getTaskCompletionsToday?.(wp.choreId || wp.choreKey, heroObj.id) || []).length > 0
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

export function attachDashboardListeners() {
  const isEasy = store.isEasyMode();
  const currentHeroId = store.getState().selectedHero?.id;

  if (isEasy && lastSpokenHeroId !== currentHeroId) {
    lastSpokenHeroId = currentHeroId;
    setTimeout(() => {
      speakRex("Hi Little Hero! Let's do our quests today! Tap any chore to hear what to do!");
    }, 450);
  }

  const voiceWelcomeBtn = document.getElementById('dash-voice-welcome-btn');
  if (voiceWelcomeBtn) {
    voiceWelcomeBtn.addEventListener('click', () => {
      Sound.chirp();
      speakRex("Hi Little Hero! I am Rex the Dino! Tap any quest card to hear how to earn tokens and level up!");
    });
  }

  const exploreAllBtn = document.getElementById('dash-explore-all-btn');
  if (exploreAllBtn) {
    exploreAllBtn.addEventListener('click', () => {
      Sound.whoosh();
      store.completeOnboarding();
    });
  }

  // ── Proactive AGY Companion Check-In Nudge ────────────────────────────────
  const isFirstQuest = typeof store.isOnboardingFirstQuest === 'function' ? store.isOnboardingFirstQuest() : false;
  if (!isFirstQuest) checkProactiveTriggerAGY(buildProactiveCheckinPayload(store.getState())).then((proactiveResult) => {
    if (proactiveResult?.should_notify && proactiveResult.rex_message?.reply) {
      const container = document.getElementById('rex-proactive-container');
      if (container) {
        container.innerHTML = `
          <div class="p-3.5 bg-linear-to-r from-emerald-500/20 via-surface-container-high to-amber-500/20 border-2 border-emerald-400/50 rounded-2xl flex items-center justify-between gap-3 shadow-md animate-fade-in card-shadow mb-4">
            <div class="flex items-center gap-3 min-w-0">
              <span class="text-3xl shrink-0 animate-bounce">🦖</span>
              <div class="min-w-0">
                <span class="text-[10px] font-black uppercase tracking-wider text-emerald-400 flex items-center gap-1">
                  <span>Rex Proactive Check-In</span>
                  <span class="material-symbols-outlined text-[12px]">sparkles</span>
                </span>
                <p class="text-xs sm:text-sm font-bold text-inverse-surface truncate mt-0.5">${escapeHtml(proactiveResult.rex_message.reply)}</p>
              </div>
            </div>
            <button id="rex-proactive-action-btn" class="px-4 py-2 min-w-[44px] min-h-[44px] rounded-xl bg-linear-to-r from-emerald-500 to-[#00d2d3] text-slate-950 font-headline font-black text-xs shrink-0 shadow-chunky-sm active:scale-95 cursor-pointer hover:brightness-110 transition-all">
              Let's Go! ✨
            </button>
          </div>
        `;
        container.classList.remove('hidden');
        document.getElementById('rex-proactive-action-btn')?.addEventListener('click', () => {
          Sound.click();
          const action = proactiveResult.rex_message.suggested_action;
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
      }
    }
  }).catch(() => {});

  // Adventure Arc Phase Stepper & Primary CTA
  document.querySelectorAll('.dash-phase-step-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const clickedPhase = btn.getAttribute('data-phase-step');
      Sound.tap();
      dashboardPhasePreview = dashboardPhasePreview === clickedPhase ? null : clickedPhase;
      store.notify();
    });
  });

  const arcCtaBtn = document.getElementById('dash-adventure-arc-cta-btn');
  if (arcCtaBtn) {
    arcCtaBtn.addEventListener('click', () => {
      const actionType = arcCtaBtn.getAttribute('data-arc-action-type');
      const actionTarget = arcCtaBtn.getAttribute('data-arc-action-target');
      Sound.click();
      if (actionType === 'navigate' && actionTarget) {
        if (actionTarget === 'ar_battle') {
          launchToothbrushBattle();
        } else {
          store.navigate(actionTarget);
        }
      } else if (actionType === 'complete_waypoint' && actionTarget) {
        const res = store.completeWaypointChore(actionTarget);
        if (res?.success) {
          Sound.fanfare();
          speakRex(`Awesome job finishing ${res.waypoint?.title || 'your adventure stop'}!`);
        } else {
          store.navigate('world_map');
        }
      } else if (actionType === 'complete_ai_quest' && actionTarget) {
        store.completeAiQuest(actionTarget);
        speakRex('Hooray! Spark quest complete!');
      } else {
        store.navigate('world_map');
      }
    });
  }

  // Collapsible Explore More Toggle
  const exploreMoreToggle = document.getElementById('dash-explore-more-toggle');
  if (exploreMoreToggle) {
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

  document.getElementById('dashboard-goto-letters-btn')?.addEventListener('click', () => {
    Sound.bloop();
    store.navigate('letters');
  });

  document.getElementById('dashboard-goto-math-lab-btn')?.addEventListener('click', () => {
    Sound.bloop();
    store.navigate('math_lab');
  });

  document.getElementById('dashboard-goto-bedtime-btn')?.addEventListener('click', () => {
    Sound.bloop();
    store.navigate('bedtime_sanctuary');
  });

  document.querySelectorAll('.habit-check-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const habitId = btn.getAttribute('data-habit-id');
      const habit = (store.getState().habitIslands || []).find((h) => h.id === habitId);
      triggerQuestVoice(habit?.title || '', habitId || '', habit?.desc || '');
      store.toggleHabitIsland(habitId);
    });
  });

  document.querySelectorAll('.habit-card-primary-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const habitId = btn.getAttribute('data-habit-card-id');
      const habit = (store.getState().habitIslands || []).find((h) => h.id === habitId);
      triggerQuestVoice(habit?.title || '', habitId || '', habit?.desc || '');
      const isAR =
        btn.getAttribute('data-is-ar') === 'true' ||
        Boolean(habit?.isAR || habit?.id?.includes('brush') || habit?.id === 'toothbrush_adventure_battle');
      if (isAR) {
        launchToothbrushBattle();
      } else if (habitId) {
        store.toggleHabitIsland(habitId);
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
      const taskId = btn.getAttribute('data-task-id');
      const task = (store.getState().taskForest || []).find((t) => t.id === taskId);
      triggerQuestVoice(task?.title || '', taskId || '', task?.desc || '');
      store.toggleTaskForest(taskId);
    });
  });

  document.querySelectorAll('.task-card-primary-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const taskId = btn.getAttribute('data-task-card-id');
      const task = (store.getState().taskForest || []).find((t) => t.id === taskId);
      triggerQuestVoice(task?.title || '', taskId || '', task?.desc || '');
      const isAR = btn.getAttribute('data-is-ar') === 'true' || Boolean(task?.isAR);
      if (isAR) {
        launchToothbrushBattle();
      } else if (taskId) {
        store.toggleTaskForest(taskId);
      }
    });
  });

  document.querySelectorAll('.task-ar-launch-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      launchToothbrushBattle();
    });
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

  const toHeroHQBtn = document.getElementById('dash-to-hero-hq-btn');
  if (toHeroHQBtn) {
    toHeroHQBtn.addEventListener('click', () => {
      Sound.whoosh();
      store.navigate('hero_hq');
    });
  }

  // AI Spark Quests Generation Listener
  const generateQuestsBtn = document.getElementById('dash-generate-ai-quests-btn');
  if (generateQuestsBtn) {
    generateQuestsBtn.addEventListener('click', async () => {
      Sound.sparkle();
      const hero = store.getState().selectedHero;
      const activePet = store.getActivePet();
      const isEasy = store.isEasyMode();

      const btnIcon = document.getElementById('ai-quest-btn-icon');
      const btnText = document.getElementById('ai-quest-btn-text');
      if (btnIcon) btnIcon.classList.add('animate-spin');
      if (btnText) btnText.textContent = 'Sparking...';
      generateQuestsBtn.disabled = true;

      // Build repaired hero-filtered payload with real age, pet archetype, focus areas, learning gaps, and time phase
      const payload = buildAiMicroQuestPayload(store, {
        heroId: hero?.id,
        phaseOverride: dashboardPhasePreview
      });

      try {
        const res = await cloudFunctionsService.generateDailyMicroQuests(payload);

        if (res?.quests && res.quests.length > 0) {
          const source = res.source || 'cloud';
          const taggedQuests = res.quests.map((q) => ({ ...q, source: q.source || source }));
          store.setAiQuests(taggedQuests, hero?.id);
          Sound.fanfare();
          speakRex(
            source === 'offline'
              ? `*Happy giggle!* I crafted ${taggedQuests.length} local spark quests for you, ${payload.heroName}!`
              : `*Happy giggle!* Hooray! I created ${taggedQuests.length} new spark quests for you, ${payload.heroName}!`
          );
        }
      } catch (err) {
        console.warn("Failed to generate AI quests:", err);
      } finally {
        if (btnIcon) btnIcon.classList.remove('animate-spin');
        if (btnText) btnText.textContent = 'Generate Quests';
        generateQuestsBtn.disabled = false;
      }
    });
  }

  // AI Spark Quest Completion Listener
  document.querySelectorAll('.ai-quest-check-btn').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const questId = btn.getAttribute('data-ai-quest-id');
      const quest = (store.getAiQuests() || []).find((q) => q.id === questId);
      if (!quest) return;

      const hero = store.getState().selectedHero;
      Sound.click();

      // Submit to Gemini subagent verification pipeline
      try {
        const result = await cloudFunctionsService.verifyChoreSubmission({
          heroId: hero?.id,
          taskId: quest.id,
          taskTitle: quest.title,
          evidenceText: `Completed AI Spark Quest: ${quest.description}`,
          petId: store.getActivePet()?.id || 'rex'
        });
        store.completeAiQuest(questId, result);
        speakRex(result.feedbackForKid || quest.petCheer || "Super job on your spark quest!");
      } catch (subagentErr) {
        console.warn("Subagent verification fallback:", subagentErr);
        store.completeAiQuest(questId);
        speakRex(quest.petCheer || "Awesome work completing your spark quest!");
      }
    });
  });

  // AI Spark Quest Card Voice Guidance on Click
  document.querySelectorAll('.ai-quest-card-primary-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const questId = btn.getAttribute('data-ai-quest-card-id');
      const quest = (store.getAiQuests() || []).find((q) => q.id === questId);
      if (quest) {
        triggerQuestVoice(quest.title, quest.id, quest.description);
      }
    });
  });

  // Chore Photo Proof Modal Triggers
  document.querySelectorAll('.task-proof-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const taskId = btn.getAttribute('data-task-proof-id');
      const task = store.getState().taskForest.find((t) => t.id === taskId);
      if (task) {
        Sound.click();
        chorePhotoProofModal.open(task);
      }
    });
  });

  document.querySelectorAll('.habit-proof-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const habitId = btn.getAttribute('data-habit-proof-id');
      const habit = store.getState().habitIslands.find((h) => h.id === habitId);
      if (habit) {
        Sound.click();
        chorePhotoProofModal.open(habit);
      }
    });
  });
}

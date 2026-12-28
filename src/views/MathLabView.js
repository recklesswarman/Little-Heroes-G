// Math Lab: free PhET math sims (shared/phetSims.js) to play with numbers hands-on, next to Rex's
// Number Dash quiz. On the Pi the sims open from its own copies (/phet/, works offline); other
// devices open them from phet.colorado.edu.
import { store } from '../state/store.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { getCompanionCopy } from '../utils/userCopy.js';
import { renderCompanionBadgeHtml } from '../components/companionDisplay.js';
import { Sound } from '../audio/sfx.js';
import { serverApiUrl, getServerApiBase, tracedFetch } from '../services/serverApi.js';
import { ignoreExpectedError } from '../services/telemetryService.js';
import { PHET_SIMS, PHET_CREDIT, phetSimUrl } from '../../shared/phetSims.js';
import { MATH_QUICK_CHECKS } from '../data/mathQuickChecks.js';
import { MATH_SIM_STANDARDS, rankMathSims, createEmptyHeroProgress, getSkillRecord, normalizeTier } from '../services/adaptiveMasteryEngine.js';
import {
  filterSafeChallenges,
  personalizeChallenge,
  resolveOfflinePersonalization,
  resolveOfflinePersonalizationFromStore,
  scoreInterestAffinity
} from '../services/offlinePersonalization.js';

export const MATH_LAB_LOAD_TIMEOUT_MS = 10000;

const lab = {
  open: '',
  localIds: [],
  checked: false,
  loadState: 'idle', // 'idle' | 'loading' | 'loaded' | 'error'
  heroId: null,
  retryToken: 0,
  loadTimer: null,
  checkIndex: 0,
  checkSimId: '',
  checkMissedCount: 0,
  checkStatus: 'idle', // 'idle' | 'wrong' | 'correct'
  checkFeedback: '',
  // The question being answered. Each answer changes mastery, which re-ranks the pool.
  checkPinned: null // { simId, prompt }
};

function clearLoadTimer() {
  if (lab.loadTimer) {
    clearTimeout(lab.loadTimer);
    lab.loadTimer = null;
  }
}

function currentCheckPrompt(simId) {
  return lab.checkPinned?.simId === simId ? lab.checkPinned.prompt : getActiveMathCheckPrompt(simId);
}

function resetQuickCheck() {
  lab.checkPinned = null;
  lab.checkSimId = '';
  lab.checkMissedCount = 0;
  lab.checkStatus = 'idle';
  lab.checkFeedback = '';
}

export function abandonSession() {
  clearLoadTimer();
  lab.open = '';
  lab.loadState = 'idle';
  lab.heroId = null;
  lab.checkIndex = 0;
  resetQuickCheck();
}

export function resetSession() {
  abandonSession();
}

function isBrowserOfflineForSim(simId) {
  if (lab.localIds.includes(simId)) return false;
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function startSimLoad(simId, heroId) {
  clearLoadTimer();
  lab.open = simId;
  lab.heroId = heroId || null;
  lab.retryToken += 1;
  lab.loadState = isBrowserOfflineForSim(simId) ? 'error' : 'loading';
  lab.checkIndex = 0;
  resetQuickCheck();
}

export function getActiveMathCheckPrompt(simId, options = {}) {
  const simPools = MATH_QUICK_CHECKS[simId] || MATH_QUICK_CHECKS['number-play'];
  const allowedStandards = MATH_SIM_STANDARDS[simId] || ['K.CC.B.5'];
  const stateHero = store.getState?.()?.selectedHero || {};
  const hero = options.hero || stateHero;
  const heroId = hero?.id || null;

  const personalization = options.hero
    ? resolveOfflinePersonalization({
      hero,
      parentSettings: options.parentSettings || store.getState?.()?.parentSettings || null,
      activePet: options.activePet ?? store.getActivePet?.() ?? null,
      avoidTopics: options.avoidTopics !== undefined ? options.avoidTopics : (store.getUnifiedBlockedTopics?.() || [])
    })
    : resolveOfflinePersonalizationFromStore(store, heroId);

  const explicitTier = normalizeTier(options.difficulty);
  const effectiveTier = explicitTier
    || (heroId && typeof store.getEffectiveDifficulty === 'function' && !options.hero
      ? normalizeTier(store.getEffectiveDifficulty(heroId, 'math'))
      : null)
    || normalizeTier(personalization.gameDifficulty)
    || 'medium';

  const progress = options.progress
    || (heroId && typeof store.getHeroGameProgress === 'function'
      ? store.getHeroGameProgress(heroId)
      : createEmptyHeroProgress());

  const interests = options.interests !== undefined ? options.interests : personalization.interests;
  const avoidTopics = options.avoidTopics !== undefined ? options.avoidTopics : personalization.avoidTopics;
  const activePet = options.activePet !== undefined ? options.activePet : personalization.activePet;
  const now = Number(options.now) || Date.now();
  const checkIndex = Number.isInteger(options.checkIndex) && options.checkIndex >= 0
    ? options.checkIndex
    : lab.checkIndex;

  const rawPool = simPools[effectiveTier] || simPools.medium || simPools.easy || [];
  const safePool = filterSafeChallenges(rawPool, avoidTopics, {
    domain: 'math',
    tier: effectiveTier,
    standards: allowedStandards
  });

  const ranked = safePool
    .map((item, idx) => {
      const std = allowedStandards.includes(item.standard) ? item.standard : allowedStandards[0];
      const rec = getSkillRecord(progress, std);
      const isDue = (rec.nr > 0 && rec.nr <= now) || (rec.a > 0 && rec.m < 65);
      // Priority bucket: 0 = due/struggling, 1 = unattempted (incl. passive exposure), 2 = practicing, 3 = mastered
      let bucket = 1;
      if (isDue) bucket = 0;
      else if (rec.a > 0 && rec.m >= 80) bucket = 3;
      else if (rec.a > 0) bucket = 2;
      const effectiveMastery = rec.a > 0 ? rec.m : 0;
      const interestScore = scoreInterestAffinity(item, interests);
      return { item, idx, std, bucket, effectiveMastery, interestScore };
    })
    .sort((a, b) => {
      if (a.bucket !== b.bucket) return a.bucket - b.bucket;
      if (a.effectiveMastery !== b.effectiveMastery) return a.effectiveMastery - b.effectiveMastery;
      if (a.interestScore !== b.interestScore) return b.interestScore - a.interestScore;
      return a.idx - b.idx;
    });

  const chosen = ranked[checkIndex % ranked.length] || ranked[0];
  const personalized = personalizeChallenge(chosen.item, activePet);
  return {
    ...personalized,
    tier: effectiveTier,
    standard: chosen.std
  };
}

if (typeof store.onHeroSwitch === 'function') {
  store.onHeroSwitch(() => {
    resetSession('hero_switch');
  });
}

async function checkLocalSims() {
  if (lab.checked) return;
  lab.checked = true;
  try {
    const res = await tracedFetch(serverApiUrl('/api/phet/sims'), { signal: AbortSignal.timeout(4000) });
    const type = res.headers?.get?.('content-type') || '';
    if (!res.ok || !type.includes('json')) return;
    const data = await res.json();
    lab.localIds = Array.isArray(data?.local) ? data.local.filter((id) => PHET_SIMS.some((s) => s.id === id)) : [];
    if (lab.localIds.length) store.notify();
  } catch (err) {
    ignoreExpectedError('local Pi PhET sim list unavailable; falling back to remote PhET URLs', err);
  }
}

/**
 * Ranks PhET simulations by lowest or due standard mastery when Auto-Adaptive is enabled,
 * falling back to static grade ordering when Auto-Adaptive is off.
 */
export function orderedSims(hero, options = {}) {
  const hasId = Boolean(hero && hero.id);
  const autoAdaptive = options.autoAdaptive !== undefined
    ? Boolean(options.autoAdaptive)
    : (hasId ? store.isHeroAutoAdaptive(hero.id) : true);
  const fallbackDifficulty = hero?.gameDifficulty === 'easy' ? 'easy' : (hero?.gameDifficulty || 'medium');
  const effectiveDifficulty = options.effectiveDifficulty
    || (hasId ? store.getEffectiveDifficulty(hero.id, 'math') : fallbackDifficulty);
  const progress = options.progress
    || (hasId ? store.getHeroGameProgress(hero.id) : createEmptyHeroProgress());
  return rankMathSims(PHET_SIMS, progress, effectiveDifficulty, {
    autoAdaptive,
    now: options.now
  });
}

export function renderMathLabView() {
  const hero = store.getState().selectedHero || {};
  const activeHeroId = hero?.id || null;
  if (lab.heroId && activeHeroId && lab.heroId !== activeHeroId) {
    abandonSession();
  }
  const autoAdaptive = store.isHeroAutoAdaptive(hero?.id);
  const sim = PHET_SIMS.find((s) => s.id === lab.open);
  const url = sim ? phetSimUrl(sim.id, { localIds: lab.localIds, base: getServerApiBase() }) : '';
  const sims = orderedSims(hero);
  const pinnedCheckSim = lab.checkSimId ? PHET_SIMS.find((s) => s.id === lab.checkSimId) : null;
  const checkSim = sim || pinnedCheckSim || sims[0] || PHET_SIMS[0];
  const checkPrompt = currentCheckPrompt(checkSim.id);
  const heroName = hero?.name || 'Hero';
  const activePet = store.getActivePet?.() || null;
  const companion = getCompanionCopy(activePet);
  const loadState = sim ? (lab.loadState === 'idle' ? 'loading' : lab.loadState) : 'idle';
  const backTarget = store.getSubViewReturnTarget('math_lab');
  return `
    <div class="p-4 sm:p-6 flex flex-col gap-4 max-w-[1240px] mx-auto w-full" data-math-lab>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-wrap items-center gap-3">
          <button type="button" id="math-lab-back-btn" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#16202e] hover:bg-[#1c283a] border border-slate-700/80 text-white font-semibold text-xs sm:text-sm min-h-[44px] active:scale-95 transition-colors cursor-pointer shrink-0">${sim ? '← All games' : `<span aria-hidden="true" class="text-[#34d399] font-black">←</span> <span>${escapeHtml(backTarget.label)}</span>`}</button>
          <div class="flex items-center gap-3 min-w-0">
            <span aria-hidden="true" class="text-2xl sm:text-3xl shrink-0">🧪</span>
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <h1 class="font-headline text-2xl sm:text-3xl font-black text-white tracking-tight">Math Lab</h1>
              </div>
              <p class="text-xs sm:text-sm font-bold text-slate-300">Play with numbers, then race in ${companion.possessiveHtml} Number Dash!</p>
            </div>
          </div>
        </div>
        <div class="inline-flex items-center gap-2 bg-[#16202e] border border-slate-700/80 rounded-full px-3.5 py-2 text-xs font-semibold text-slate-200 shrink-0" data-math-lab-hero-pill>
          <span aria-hidden="true" class="w-2.5 h-2.5 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.7)]"></span>
          <span>Playing as ${escapeHtml(heroName)}</span>
        </div>
      </div>
      ${sim ? `
      <section class="relative rounded-2xl sm:rounded-3xl overflow-hidden border-2 border-[#34d399] bg-[#0b1f3a] shadow-2xl flex items-center justify-center" style="height:min(75vh,720px);min-height:420px" data-math-lab-stage data-load-state="${loadState}">
        ${loadState === 'error' ? `
        <div class="w-full max-w-lg mx-4 bg-[#0f294a]/95 border border-[#00d2ff]/30 rounded-3xl p-8 md:p-10 flex flex-col items-center text-center shadow-xl" role="alert" aria-live="polite" data-math-lab-error>
          <div class="w-20 h-20 rounded-2xl bg-[#34d399]/15 border border-[#34d399]/40 flex items-center justify-center mb-6 overflow-hidden" data-math-lab-companion-badge>
            ${renderCompanionBadgeHtml(activePet, { imgClassName: 'w-14 h-14 rounded-xl object-cover', emojiClassName: 'text-4xl leading-none' })}
          </div>
          <h2 class="font-headline text-2xl md:text-3xl font-extrabold text-white tracking-tight mb-3">${escapeHtml(sim.title)} couldn't load</h2>
          <p class="text-sm md:text-base text-slate-300 max-w-md mb-8 leading-relaxed">Check the internet connection or jump into an offline math race.</p>
          <div class="flex flex-col sm:flex-row items-center justify-center gap-4 w-full">
            <button type="button" id="math-lab-retry-btn" data-math-lab-retry class="w-full sm:w-auto px-7 py-3.5 rounded-full bg-[#34d399] hover:bg-[#6ee7b7] text-slate-950 font-bold text-sm min-h-[44px] transition-colors shadow-lg shadow-[#34d399]/20 active:scale-95 cursor-pointer">Try again</button>
            <button type="button" id="math-lab-dash-btn" data-math-lab-dash class="w-full sm:w-auto px-7 py-3.5 rounded-full bg-transparent hover:bg-[#00d2ff]/10 border-2 border-[#00d2ff] text-[#38bdf8] font-bold text-sm min-h-[44px] transition-colors active:scale-95 cursor-pointer">Race in Number Dash</button>
          </div>
        </div>` : `
        <iframe src="${escapeHtml(url)}" title="${escapeHtml(sim.title)}" class="w-full h-full transition-opacity duration-200 ${loadState === 'loaded' ? 'opacity-100' : 'opacity-0'}" allow="fullscreen" referrerpolicy="no-referrer" data-math-lab-frame data-retry-token="${lab.retryToken}"></iframe>
        ${loadState === 'loading' ? `
        <div class="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center bg-[#0b1f3a]" role="status" aria-live="polite" aria-busy="true" data-math-lab-loading>
          <div class="w-16 h-16 rounded-2xl bg-[#34d399]/15 border border-[#34d399]/40 flex items-center justify-center animate-bounce overflow-hidden" data-math-lab-companion-badge>
            ${renderCompanionBadgeHtml(activePet, { imgClassName: 'w-12 h-12 rounded-xl object-cover', emojiClassName: 'text-3xl leading-none' })}
          </div>
          <p class="font-headline text-lg font-extrabold text-white">Opening ${escapeHtml(sim.title)}…</p>
          <p class="text-xs font-semibold text-slate-300">Getting the number lab ready for ${escapeHtml(heroName)}.</p>
          <div class="w-36 h-1.5 rounded-full bg-slate-800 overflow-hidden">
            <div class="h-full w-full bg-linear-to-r from-[#00d2ff] to-[#34d399] animate-pulse"></div>
          </div>
        </div>` : ''}`}
      </section>` : `
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        ${sims.map((s) => `
        <button type="button" data-math-lab-sim="${s.id}" ${s._recommended ? 'data-math-lab-recommended="true"' : ''} class="rounded-3xl p-4 bg-[#0f2334] border-2 ${s._recommended ? 'border-[#34d399] shadow-[0_0_20px_-6px_rgba(52,211,153,0.45)]' : 'border-[#34d399]/40'} text-left flex items-center gap-3 min-h-[84px] active:scale-[0.98] transition-transform cursor-pointer">
          <span class="text-4xl" aria-hidden="true">${s.emoji}</span>
          <span class="flex-1 min-w-0">
            <span class="flex flex-wrap items-center gap-2">
              <span class="kid-read font-headline text-lg font-black text-white">${escapeHtml(s.title)}</span>
              ${s._recommended && autoAdaptive ? `<span class="text-[10px] font-black uppercase text-[#052e16] bg-[#34d399] px-2 py-0.5 rounded-full">Recommended</span>` : ''}
              ${s._isDue && autoAdaptive ? `<span class="text-[10px] font-black uppercase text-amber-300 bg-amber-500/15 border border-amber-400/40 px-2 py-0.5 rounded-full">Practice Again</span>` : ''}
            </span>
            <span class="block text-xs font-bold text-slate-300 mt-0.5">${escapeHtml(s.blurb)}</span>
            ${s._focusDescription && s._focusDescription !== s.blurb ? `<span class="block text-[10px] font-bold text-cyan-300 mt-1">${escapeHtml(s._focusDescription)}</span>` : ''}
          </span>
          <span class="text-[10px] font-black text-[#34d399] bg-[#34d399]/15 px-2 py-0.5 rounded-full shrink-0">${escapeHtml(s.grade)}</span>
        </button>`).join('')}
      </div>
      <button type="button" id="math-lab-dash-btn" data-math-lab-dash class="self-start px-4 py-3 rounded-2xl bg-[#34d399] text-slate-950 font-black text-sm min-h-[48px] active:scale-95 cursor-pointer">⚡ Race in Number Dash</button>`}
      <section data-math-lab-check data-check-sim="${escapeHtml(checkSim.id)}" class="rounded-2xl sm:rounded-3xl bg-[#0f2334] border-2 border-cyan-400/50 p-4 flex flex-col gap-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-xs font-black uppercase tracking-wider text-cyan-300">Quick Mastery Check</span>
            <span class="text-[10px] font-black px-2 py-0.5 rounded-full bg-slate-800 text-emerald-300 border border-emerald-500/30">${escapeHtml(checkSim.title)}</span>
          </div>
          ${lab.checkStatus === 'correct' ? `<button type="button" data-math-check-next class="min-h-[44px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-headline font-black text-xs active:scale-95 cursor-pointer">Next Check →</button>` : ''}
        </div>
        <p class="kid-read text-sm sm:text-base font-extrabold text-white">${escapeHtml(checkPrompt.question)}</p>
        <div class="flex flex-wrap gap-2">
          ${checkPrompt.options.map((opt, idx) => `
          <button type="button" data-math-check-option="${idx}" data-check-sim="${escapeHtml(checkSim.id)}" ${lab.checkStatus === 'correct' ? 'disabled' : ''} class="min-h-[44px] px-4 py-2 rounded-xl border-2 font-headline font-black text-sm active:scale-95 transition-transform cursor-pointer ${lab.checkStatus === 'correct' && idx === checkPrompt.answer ? 'bg-emerald-500 text-slate-950 border-emerald-300' : 'bg-[#162b3f] hover:bg-[#1d3750] text-white border-cyan-400/50'}">${escapeHtml(opt)}</button>`).join('')}
        </div>
        ${lab.checkFeedback ? `<p data-math-check-feedback role="status" aria-live="polite" class="text-xs font-bold ${lab.checkStatus === 'correct' ? 'text-emerald-300' : 'text-amber-300'}">${escapeHtml(lab.checkFeedback)}</p>` : ''}
      </section>
      <p class="text-[10px] font-bold text-slate-400">Games: ${escapeHtml(PHET_CREDIT)}.${lab.localIds.length ? ' Playing from the family computer.' : ''}</p>
    </div>`;
}

export function attachMathLabListeners() {
  checkLocalSims();
  const hero = store.getState().selectedHero || {};

  document.getElementById('math-lab-back-btn')?.addEventListener('click', () => {
    Sound.click();
    if (lab.open) {
      abandonSession();
      store.notify();
    } else {
      store.returnFromSubView('math_lab');
    }
  });

  document.querySelectorAll('[data-math-lab-sim]').forEach((btn) => btn.addEventListener('click', () => {
    Sound.bloop();
    const simId = btn.getAttribute('data-math-lab-sim');
    startSimLoad(simId, hero?.id || null);
    store.recordPracticeExposure({
      skillKeys: MATH_SIM_STANDARDS[simId] || ['K.CC.B.5'],
      kind: 'math_sim',
      itemId: simId
    });
    store.notify();
  }));

  document.getElementById('math-lab-retry-btn')?.addEventListener('click', () => {
    if (!lab.open) return;
    Sound.click();
    startSimLoad(lab.open, hero?.id || null);
    store.notify();
  });

  document.getElementById('math-lab-dash-btn')?.addEventListener('click', () => {
    Sound.bloop();
    abandonSession();
    store.navigate('world_map', { gameId: 'rex_number_dash' });
  });

  document.querySelectorAll('[data-math-check-option]').forEach((btn) => btn.addEventListener('click', () => {
    if (lab.checkStatus === 'correct') return;
    const checkSection = document.querySelector('[data-math-lab-check]');
    const simId = btn.getAttribute('data-check-sim') || checkSection?.getAttribute('data-check-sim') || lab.open || 'number-play';
    lab.checkSimId = simId;
    const prompt = currentCheckPrompt(simId);
    lab.checkPinned = { simId, prompt };
    const chosenIdx = Number(btn.getAttribute('data-math-check-option'));
    if (chosenIdx === prompt.answer) {
      const firstTryCorrect = lab.checkMissedCount === 0;
      store.recordSkillAttempt({
        skillKey: prompt.standard,
        firstTryCorrect,
        missedCount: lab.checkMissedCount,
        heroId: hero?.id || null
      });
      lab.checkStatus = 'correct';
      lab.checkFeedback = firstTryCorrect
        ? 'Awesome job! You nailed it on the first try!'
        : 'You got it! Great persistence!';
      Sound.coin?.();
    } else {
      lab.checkMissedCount += 1;
      store.recordSkillAttempt({
        skillKey: prompt.standard,
        firstTryCorrect: false,
        missedCount: 1,
        heroId: hero?.id || null
      });
      lab.checkStatus = 'wrong';
      lab.checkFeedback = prompt.hint;
      Sound.chirp?.();
    }
    store.notify();
  }));

  document.querySelector('[data-math-check-next]')?.addEventListener('click', () => {
    Sound.click?.();
    lab.checkIndex += 1;
    resetQuickCheck();
    store.notify();
  });

  if (lab.open && lab.loadState === 'loading') {
    const frame = document.querySelector('[data-math-lab-frame]');
    const currentSimId = lab.open;
    const currentToken = lab.retryToken;
    const isCurrentLoad = () => lab.open === currentSimId && lab.retryToken === currentToken && lab.loadState === 'loading';

    clearLoadTimer();
    lab.loadTimer = setTimeout(() => {
      lab.loadTimer = null;
      if (!isCurrentLoad()) return;
      lab.loadState = 'error';
      store.notify();
    }, MATH_LAB_LOAD_TIMEOUT_MS);

    if (frame) {
      frame.addEventListener('load', () => {
        if (!isCurrentLoad()) return;
        clearLoadTimer();
        lab.loadState = 'loaded';
        frame.classList?.remove?.('opacity-0');
        frame.classList?.add?.('opacity-100');
        const loadingEl = document.querySelector('[data-math-lab-loading]');
        if (loadingEl && typeof loadingEl.remove === 'function') {
          loadingEl.remove();
        }
        const stageEl = document.querySelector('[data-math-lab-stage]');
        if (stageEl && typeof stageEl.setAttribute === 'function') {
          stageEl.setAttribute('data-load-state', 'loaded');
        }
      });
      frame.addEventListener('error', () => {
        if (!isCurrentLoad()) return;
        clearLoadTimer();
        lab.loadState = 'error';
        store.notify();
      });
    }
  }
}

// Math Lab: free PhET math sims (shared/phetSims.js) to play with numbers hands-on, next to Rex's
// Number Dash quiz. On the Pi the sims open from its own copies (/phet/, works offline); other
// devices open them from phet.colorado.edu.
import { store } from '../state/store.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { Sound } from '../audio/sfx.js';
import { serverApiUrl, getServerApiBase } from '../services/serverApi.js';
import { ignoreExpectedError } from '../services/telemetryService.js';
import { PHET_SIMS, PHET_CREDIT, phetSimUrl } from '../../shared/phetSims.js';
import { MATH_SIM_STANDARDS, rankMathSims, createEmptyHeroProgress } from '../services/adaptiveMasteryEngine.js';

const lab = { open: '', localIds: [], checked: false };

if (typeof store.onHeroSwitch === 'function') {
  store.onHeroSwitch(() => {
    lab.open = '';
  });
}

async function checkLocalSims() {
  if (lab.checked) return;
  lab.checked = true;
  try {
    const res = await fetch(serverApiUrl('/api/phet/sims'), { signal: AbortSignal.timeout(4000) });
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
  const autoAdaptive = store.isHeroAutoAdaptive(hero?.id);
  const mathTier = store.getEffectiveDifficulty(hero?.id, 'math');
  const sim = PHET_SIMS.find((s) => s.id === lab.open);
  const url = sim ? phetSimUrl(sim.id, { localIds: lab.localIds, base: getServerApiBase() }) : '';
  const sims = orderedSims(hero);
  return `
    <div class="p-4 sm:p-6 flex flex-col gap-4" data-math-lab>
      <div class="flex items-center justify-between gap-3">
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <h1 class="font-headline text-2xl sm:text-3xl font-black text-white">🧪 Math Lab</h1>
            <span data-math-lab-tier class="text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border bg-amber-500/15 text-amber-300 border-amber-400/40">
              MATH TIER: ${escapeHtml(mathTier.toUpperCase())}
            </span>
          </div>
          <p class="text-sm font-bold text-slate-300">Play with numbers, then race in Rex's Number Dash!</p>
        </div>
        <button type="button" id="math-lab-back-btn" class="px-4 py-2 rounded-2xl bg-surface-container text-on-surface-variant font-black text-xs min-h-[44px] active:scale-95">${sim ? '← All games' : '← Home'}</button>
      </div>
      ${sim ? `
      <div class="rounded-3xl overflow-hidden border-3 border-[#34d399]/60 bg-black" style="height:min(75vh,720px)">
        <iframe src="${escapeHtml(url)}" title="${escapeHtml(sim.title)}" class="w-full h-full" allow="fullscreen" referrerpolicy="no-referrer" data-math-lab-frame></iframe>
      </div>` : `
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        ${sims.map((s) => `
        <button type="button" data-math-lab-sim="${s.id}" ${s._recommended ? 'data-math-lab-recommended="true"' : ''} class="rounded-3xl p-4 bg-[#0f2334] border-2 ${s._recommended ? 'border-[#34d399] shadow-[0_0_20px_-6px_rgba(52,211,153,0.45)]' : 'border-[#34d399]/40'} text-left flex items-center gap-3 min-h-[84px] active:scale-[0.98] transition-transform cursor-pointer">
          <span class="text-4xl" aria-hidden="true">${s.emoji}</span>
          <span class="flex-1 min-w-0">
            <span class="flex flex-wrap items-center gap-2">
              <span class="kid-read font-headline text-lg font-black text-white">${escapeHtml(s.title)}</span>
              ${s._recommended && autoAdaptive ? `<span class="text-[10px] font-black uppercase text-[#052e16] bg-[#34d399] px-2 py-0.5 rounded-full">Recommended</span>` : ''}
              ${s._isDue && autoAdaptive ? `<span class="text-[10px] font-black uppercase text-amber-300 bg-amber-500/15 border border-amber-400/40 px-2 py-0.5 rounded-full">Due Review</span>` : ''}
            </span>
            <span class="block text-xs font-bold text-slate-300 mt-0.5">${escapeHtml(s.blurb)}</span>
            ${s._focusStandard ? `<span class="block text-[10px] font-bold text-cyan-300 mt-1">Focus: ${escapeHtml(s._focusStandard)}</span>` : ''}
          </span>
          <span class="text-[10px] font-black text-[#34d399] bg-[#34d399]/15 px-2 py-0.5 rounded-full shrink-0">${escapeHtml(s.grade)}</span>
        </button>`).join('')}
      </div>
      <button type="button" id="math-lab-dash-btn" class="self-start px-4 py-3 rounded-2xl bg-[#34d399] text-slate-950 font-black text-sm min-h-[48px] active:scale-95">⚡ Race in Number Dash</button>`}
      <p class="text-[10px] font-bold text-slate-400">Games: ${escapeHtml(PHET_CREDIT)}.${lab.localIds.length ? ' Playing from the family computer.' : ''}</p>
    </div>`;
}

export function attachMathLabListeners() {
  checkLocalSims();
  document.getElementById('math-lab-back-btn')?.addEventListener('click', () => {
    Sound.click();
    if (lab.open) {
      lab.open = '';
      store.notify();
    } else {
      store.navigate('dashboard');
    }
  });
  document.querySelectorAll('[data-math-lab-sim]').forEach((btn) => btn.addEventListener('click', () => {
    Sound.bloop();
    const simId = btn.getAttribute('data-math-lab-sim');
    lab.open = simId;
    store.recordPracticeExposure({
      skillKeys: MATH_SIM_STANDARDS[simId] || ['K.CC.B.5'],
      kind: 'math_sim',
      itemId: simId
    });
    store.notify();
  }));
  document.getElementById('math-lab-dash-btn')?.addEventListener('click', () => {
    Sound.bloop();
    store.navigate('world_map', { gameId: 'rex_number_dash' });
  });
}

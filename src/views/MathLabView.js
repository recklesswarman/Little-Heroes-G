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
import { MATH_SIM_STANDARDS, rankMathSims, createEmptyHeroProgress, getSkillRecord, normalizeTier } from '../services/adaptiveMasteryEngine.js';
import {
  filterSafeChallenges,
  personalizeChallenge,
  resolveOfflinePersonalization,
  resolveOfflinePersonalizationFromStore,
  scoreInterestAffinity
} from '../services/offlinePersonalization.js';

export const MATH_LAB_LOAD_TIMEOUT_MS = 10000;

export const MATH_QUICK_CHECKS = Object.freeze({
  'number-play': Object.freeze({
    easy: Object.freeze([
      {
        standard: 'K.CC.B.5',
        question: 'Count the blocks with {{companion}}: 🟦 🟦 🟦 🟦. How many blocks?',
        options: ['3', '4', '5'],
        answer: 1,
        hint: 'Touch each block as you count with {{companion}}: 1, 2, 3, 4!'
      },
      {
        standard: 'K.CC.B.5',
        question: 'Count the cosmic stars: ⭐ ⭐ ⭐ ⭐ ⭐. How many stars?',
        options: ['4', '5', '6'],
        answer: 1,
        hint: 'Point to each star from left to right: 1, 2, 3, 4, 5!'
      },
      {
        standard: 'K.CC.A.3',
        question: 'Which number comes right after 4?',
        options: ['3', '5', '6'],
        answer: 1,
        hint: 'Count up from 1: 1, 2, 3, 4, 5!'
      },
      {
        standard: 'K.CC.B.5',
        question: 'A friendly dinosaur found 2 shiny pebbles and 1 more pebble. How many pebbles?',
        options: ['2', '3', '4'],
        answer: 1,
        hint: 'Count them together: 1, 2, 3 pebbles!'
      }
    ]),
    medium: Object.freeze([
      {
        standard: 'K.CC.B.5',
        question: 'Count the stars with {{companion}}: ⭐⭐⭐⭐⭐⭐⭐. How many stars?',
        options: ['6', '7', '8'],
        answer: 1,
        hint: 'Touch and count each star from left to right: 1, 2, 3, 4, 5, 6, 7!'
      },
      {
        standard: 'K.CC.A.3',
        question: 'Which number comes right after 14?',
        options: ['13', '15', '16'],
        answer: 1,
        hint: 'Count up from 12: 12, 13, 14, 15!'
      },
      {
        standard: 'K.CC.B.5',
        question: '{{companion}} stacked 10 blocks and added 2 more. How many blocks now?',
        options: ['11', '12', '13'],
        answer: 1,
        hint: 'Start at 10 and count 2 more: 11, 12!'
      },
      {
        standard: 'K.CC.A.3',
        question: 'A dragon guarded 11 gems and found 1 more. How many gems?',
        options: ['10', '12', '13'],
        answer: 1,
        hint: 'One more than 11 is 12!'
      }
    ]),
    hard: Object.freeze([
      {
        standard: 'K.CC.B.5',
        question: '{{companion}} lined up 2 rows of 9 blocks. How many blocks in all?',
        options: ['16', '18', '20'],
        answer: 1,
        hint: 'Doubles: 9 + 9 = 18 blocks!'
      },
      {
        standard: 'K.CC.A.3',
        question: 'A rocket mission counts 18 stars and spots 2 more. What is the total?',
        options: ['19', '20', '21'],
        answer: 1,
        hint: 'Start at 18 and count up 2: 19, 20!'
      },
      {
        standard: 'K.CC.A.3',
        question: 'Which numeral matches "nineteen"?',
        options: ['91', '19', '18'],
        answer: 1,
        hint: 'Nineteen is 1 ten and 9 ones: 19!'
      },
      {
        standard: 'K.CC.B.5',
        question: 'A dinosaur footprint trail has 15 prints, then 4 more appear. How many prints?',
        options: ['18', '19', '20'],
        answer: 1,
        hint: 'Add 15 + 4 = 19!'
      }
    ])
  }),
  'make-a-ten': Object.freeze({
    easy: Object.freeze([
      {
        standard: 'K.OA.A.4',
        question: 'Help {{companion}} make 10! 8 + ? = 10.',
        options: ['1', '2', '3'],
        answer: 1,
        hint: 'Start at 8 and count up to 10: 9, 10 — that is 2 more!'
      },
      {
        standard: 'K.OA.A.5',
        question: 'What is 2 + 2?',
        options: ['3', '4', '5'],
        answer: 1,
        hint: 'Hold up 2 fingers and add 2 more!'
      },
      {
        standard: 'K.OA.A.4',
        question: 'A rocket has 9 stars and needs 10 to launch. How many more stars?',
        options: ['2', '1', '3'],
        answer: 1,
        hint: '9 + 1 = 10!'
      },
      {
        standard: 'K.OA.A.5',
        question: '2 puppies play and 1 more joins. How many puppies now?',
        options: ['2', '3', '4'],
        answer: 1,
        hint: '2 + 1 = 3!'
      }
    ]),
    medium: Object.freeze([
      {
        standard: 'K.OA.A.4',
        question: '6 + ? = 10. Help {{companion}} find the number that makes 10!',
        options: ['3', '4', '5'],
        answer: 1,
        hint: 'Start at 6 and count up to 10: 7, 8, 9, 10 — that is 4 more!'
      },
      {
        standard: 'K.OA.A.5',
        question: 'What is 3 + 2?',
        options: ['4', '5', '6'],
        answer: 1,
        hint: 'Hold up 3 fingers and add 2 more!'
      },
      {
        standard: 'K.OA.A.4',
        question: '7 moon rocks plus how many more make 10?',
        options: ['2', '3', '4'],
        answer: 1,
        hint: 'Count up from 7 to 10: 8, 9, 10 — 3 more!'
      },
      {
        standard: 'K.OA.A.5',
        question: 'A friendly dragon has 4 coins and finds 1 more. How many coins?',
        options: ['4', '5', '6'],
        answer: 1,
        hint: '4 + 1 = 5!'
      }
    ]),
    hard: Object.freeze([
      {
        standard: 'K.OA.A.4',
        question: '{{companion}} has 3 counters. How many more make a full 10-frame?',
        options: ['6', '7', '8'],
        answer: 1,
        hint: '3 + 7 = 10!'
      },
      {
        standard: 'K.OA.A.5',
        question: 'Quick mental math! What is 10 - 4?',
        options: ['5', '6', '7'],
        answer: 1,
        hint: 'Think make-a-ten: 4 + 6 = 10, so 10 - 4 = 6!'
      },
      {
        standard: 'K.OA.A.4',
        question: 'A space station has 4 solar panels and needs 10 total. How many more?',
        options: ['5', '6', '7'],
        answer: 1,
        hint: '4 + 6 = 10!'
      },
      {
        standard: 'K.OA.A.5',
        question: 'What is 9 - 5?',
        options: ['3', '4', '5'],
        answer: 1,
        hint: '5 + 4 = 9, so 9 - 5 = 4!'
      }
    ])
  }),
  'number-compare': Object.freeze({
    easy: Object.freeze([
      {
        standard: 'K.CC.C.6',
        question: 'Compare 🟦🟦🟦🟦 and 🟦🟦 with {{companion}}. Which group has more?',
        options: ['4 blocks', '2 blocks', 'Equal'],
        answer: 0,
        hint: '4 is bigger than 2, so 4 blocks has more!'
      },
      {
        standard: 'K.CC.C.7',
        question: 'Which number is bigger: 5 or 2?',
        options: ['2', '5', 'Same'],
        answer: 1,
        hint: '5 comes after 2 when you count!'
      },
      {
        standard: 'K.CC.C.6',
        question: 'Compare 🚀🚀🚀 and 🚀. Which group has MORE rockets?',
        options: ['3 rockets', '1 rocket', 'Equal'],
        answer: 0,
        hint: '3 rockets is more than 1 rocket!'
      },
      {
        standard: 'K.CC.C.6',
        question: 'Compare 🐸🐸🐸 and 🐸🐸. Which group has more frogs?',
        options: ['3 frogs', '2 frogs', 'Equal'],
        answer: 0,
        hint: '3 is one more than 2!'
      }
    ]),
    medium: Object.freeze([
      {
        standard: 'K.CC.C.6',
        question: 'Compare 🍎🍎🍎🍎🍎 and 🍎🍎🍎 with {{companion}}. Which group has more?',
        options: ['5 apples', '3 apples', 'Equal'],
        answer: 0,
        hint: '5 is bigger than 3, so 5 apples has more!'
      },
      {
        standard: 'K.CC.C.7',
        question: 'Which number is greater: 9 or 6?',
        options: ['6', '9', 'Same'],
        answer: 1,
        hint: '9 comes after 6 when you count!'
      },
      {
        standard: 'K.CC.C.7',
        question: 'One planet has 8 moons and another has 5 moons. Which number is greater?',
        options: ['5', '8', 'Same'],
        answer: 1,
        hint: '8 is greater than 5!'
      },
      {
        standard: 'K.CC.C.6',
        question: 'Compare 4 bugs and 7 bugs. Which group has FEWER?',
        options: ['4 bugs', '7 bugs', 'Equal'],
        answer: 0,
        hint: 'Fewer means less: 4 is less than 7!'
      }
    ]),
    hard: Object.freeze([
      {
        standard: 'K.CC.C.7',
        question: '{{companion}} compares 48 and 84. Which number is greater?',
        options: ['48', '84', 'Equal'],
        answer: 1,
        hint: 'Compare the tens place first: 8 tens is greater than 4 tens!'
      },
      {
        standard: 'K.CC.C.6',
        question: 'Which sum is greater: 7 + 5 or 6 + 4?',
        options: ['7 + 5', '6 + 4', 'Equal'],
        answer: 0,
        hint: '7 + 5 = 12 and 6 + 4 = 10, so 7 + 5 is greater!'
      },
      {
        standard: 'K.CC.C.7',
        question: 'Rocket A flew 63 miles and Rocket B flew 36 miles. Which flew farther?',
        options: ['Rocket A (63)', 'Rocket B (36)', 'Same distance'],
        answer: 0,
        hint: '63 has 6 tens while 36 has 3 tens!'
      },
      {
        standard: 'K.CC.C.7',
        question: 'Which number is smaller: 72 or 27?',
        options: ['72', '27', 'Equal'],
        answer: 1,
        hint: '2 tens (27) is smaller than 7 tens (72)!'
      }
    ])
  }),
  'fractions-intro': Object.freeze({
    easy: Object.freeze([
      {
        standard: '2.OA.C.4',
        question: '{{companion}} cut a sandwich into 2 equal halves. How many equal parts?',
        options: ['1', '2', '4'],
        answer: 1,
        hint: 'Two halves make 2 equal parts!'
      },
      {
        standard: '2.NBT.A.1',
        question: 'How many tens are in the number 20?',
        options: ['1', '2', '20'],
        answer: 1,
        hint: 'Count by tens: 10, 20 — that is 2 tens!'
      },
      {
        standard: '2.OA.C.4',
        question: 'A star tray has 2 rows of 2 stars. How many stars in all?',
        options: ['3', '4', '5'],
        answer: 1,
        hint: 'Add both rows: 2 + 2 = 4 stars!'
      }
    ]),
    medium: Object.freeze([
      {
        standard: '2.OA.C.4',
        question: '{{companion}} has a tray with 2 rows of 3 equal slices. How many slices in total?',
        options: ['5', '6', '8'],
        answer: 1,
        hint: 'Add 3 + 3 to count both rows!'
      },
      {
        standard: '2.NBT.A.1',
        question: 'In the number 240, how many hundreds are there?',
        options: ['2', '4', '0'],
        answer: 0,
        hint: 'Look at the first digit on the left — the hundreds place!'
      },
      {
        standard: '2.OA.C.4',
        question: 'A space grid has 3 rows of 2 planets. How many planets altogether?',
        options: ['5', '6', '8'],
        answer: 1,
        hint: 'Add 2 + 2 + 2 = 6 planets!'
      },
      {
        standard: '2.OA.C.4',
        question: 'A dragon cave has 2 rows of 4 gems. How many gems total?',
        options: ['6', '8', '10'],
        answer: 1,
        hint: 'Add 4 + 4 = 8 gems!'
      }
    ]),
    hard: Object.freeze([
      {
        standard: '2.OA.C.4',
        question: '{{companion}} arranged 4 rows of 5 blocks. How many blocks in the array?',
        options: ['15', '20', '25'],
        answer: 1,
        hint: 'Skip-count by 5s four times: 5, 10, 15, 20!'
      },
      {
        standard: '2.NBT.A.1',
        question: 'In the number 583, what value does the 8 represent?',
        options: ['8 ones', '8 tens (80)', '8 hundreds (800)'],
        answer: 1,
        hint: 'Hundreds | Tens | Ones — the 8 is in the tens place!'
      },
      {
        standard: '2.OA.C.4',
        question: 'A galaxy map has 3 rows of 5 stars. How many stars are on the map?',
        options: ['12', '15', '18'],
        answer: 1,
        hint: 'Add 5 + 5 + 5 = 15 stars!'
      },
      {
        standard: '2.NBT.A.1',
        question: 'How many hundreds are in 400?',
        options: ['4', '40', '400'],
        answer: 0,
        hint: 'Four bundles of 100 make 400!'
      }
    ])
  })
});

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

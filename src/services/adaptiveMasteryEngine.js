/**
 * adaptiveMasteryEngine.js
 * Pure client-side, 100% offline per-child adaptive mastery engine and
 * spaced-repetition router for Little Hero Adventures.
 *
 * Persists compact per-child skill & game records inside state.gameProgress[heroId]
 * so household Firestore documents stay well under the 1 MB limit.
 */

import {
  STANDARD_DESCRIPTIONS,
  getStandardsForGame
} from '../data/gradeLevelSkillsData.js';

const DAY_MS = 86_400_000;
const REVIEW_INTERVALS_DAYS = [1, 2, 4, 7, 14, 30];
const TIER_ORDER = ['easy', 'medium', 'hard'];

export const MATH_SIM_STANDARDS = Object.freeze({
  'number-play': ['K.CC.B.5', 'K.CC.A.3'],
  'make-a-ten': ['K.OA.A.4', 'K.OA.A.5'],
  'number-compare': ['K.CC.C.6', 'K.CC.C.7'],
  'fractions-intro': ['2.OA.C.4', '2.NBT.A.1']
});

export const LETTER_SOUNDS_STANDARDS = Object.freeze(['RF.K.1.d', 'RF.K.3.a']);

export function createEmptyHeroProgress() {
  return {
    autoAdaptive: true,
    skills: {},
    games: {},
    labs: {
      mathSims: {},
      letters: {}
    }
  };
}

export function normalizeHeroProgress(raw) {
  const base = createEmptyHeroProgress();
  if (!raw || typeof raw !== 'object') return base;
  return {
    autoAdaptive: raw.autoAdaptive === undefined ? true : Boolean(raw.autoAdaptive),
    skills: raw.skills && typeof raw.skills === 'object' ? { ...raw.skills } : {},
    games: raw.games && typeof raw.games === 'object' ? { ...raw.games } : {},
    labs: {
      mathSims: raw.labs?.mathSims && typeof raw.labs.mathSims === 'object' ? { ...raw.labs.mathSims } : {},
      letters: raw.labs?.letters && typeof raw.labs.letters === 'object' ? { ...raw.labs.letters } : {}
    }
  };
}

export function getSkillKey(game, challenge) {
  if (challenge && typeof challenge.standard === 'string' && challenge.standard.trim()) {
    return challenge.standard.trim();
  }
  const gid = typeof game === 'string' ? game : (game?.id || 'general');
  return `realm:${gid}`;
}

export function getStandardsForRealm(game, difficulty = 'medium') {
  if (!game) return [];
  const diff = TIER_ORDER.includes(difficulty) ? difficulty : 'medium';
  const stds = getStandardsForGame(game, diff);
  if (stds.length > 0) return stds;
  // Also check across all tiers in case a grade-aligned game has standards in other tiers
  if (game.gradeAligned && game.challengesByDifficulty) {
    const all = new Set();
    for (const tier of TIER_ORDER) {
      for (const s of getStandardsForGame(game, tier)) all.add(s);
    }
    if (all.size > 0) return [...all];
  }
  return [`realm:${game.id}`];
}

export function getSkillRecord(profile, skillKey) {
  const rec = profile?.skills?.[skillKey];
  if (!rec || typeof rec !== 'object') {
    return { m: 0, a: 0, c: 0, ms: 0, s: 0, iv: 1, nr: 0, lp: 0 };
  }
  return {
    m: Math.max(0, Math.min(100, Math.round(Number(rec.m) || 0))),
    a: Math.max(0, Math.trunc(Number(rec.a) || 0)),
    c: Math.max(0, Math.trunc(Number(rec.c) || 0)),
    ms: Math.max(0, Math.trunc(Number(rec.ms) || 0)),
    s: Math.max(0, Math.trunc(Number(rec.s) || 0)),
    iv: Math.max(0.25, Number(rec.iv) || 1),
    nr: Math.max(0, Math.trunc(Number(rec.nr) || 0)),
    lp: Math.max(0, Math.trunc(Number(rec.lp) || 0))
  };
}

/**
 * Records a quiz or read-along attempt against a skill key and updates
 * mastery (0-100) and spaced-repetition nextReviewAt timestamp.
 */
export function recordSkillAttempt(profile, { skillKey, firstTryCorrect, missedCount = 0, now = Date.now() }) {
  const p = normalizeHeroProgress(profile);
  if (!skillKey) return p;

  const prev = getSkillRecord(p, skillKey);
  const ts = Math.trunc(Number(now) || Date.now());
  const next = { ...prev, a: prev.a + 1, lp: ts };

  if (firstTryCorrect) {
    next.c = prev.c + 1;
    next.s = prev.s + 1;
    const gain = prev.a === 0 ? 75 : Math.max(8, Math.round((100 - prev.m) * 0.38));
    next.m = Math.min(100, prev.a === 0 ? gain : prev.m + gain);
    const ladderIdx = Math.min(REVIEW_INTERVALS_DAYS.length - 1, Math.max(0, next.s - 1));
    next.iv = REVIEW_INTERVALS_DAYS[ladderIdx];
    next.nr = ts + Math.round(next.iv * DAY_MS);
  } else {
    const misses = Math.max(1, Math.trunc(Number(missedCount) || 1));
    next.ms = prev.ms + misses;
    next.s = 0;
    next.m = prev.a === 0 ? 25 : Math.max(5, Math.round(prev.m * 0.72));
    next.iv = 0.25; // 6 hours: due for review soon
    next.nr = ts + Math.round(next.iv * DAY_MS);
  }

  p.skills[skillKey] = next;
  return p;
}

/**
 * Records hands-on practice exposure from MathLabView or LetterSoundsView.
 * Gently builds familiarity up to a 65% practice cap without replacing quiz mastery.
 */
export function recordPracticeExposure(profile, { skillKeys = [], kind = 'lab', itemId = '', now = Date.now() }) {
  const p = normalizeHeroProgress(profile);
  const ts = Math.trunc(Number(now) || Date.now());

  if (kind === 'math_sim' && itemId) {
    const prevSim = p.labs.mathSims[itemId] || { count: 0, lp: 0 };
    p.labs.mathSims[itemId] = { count: (prevSim.count || 0) + 1, lp: ts };
  } else if (kind === 'letter' && itemId) {
    const letterKey = String(itemId).toUpperCase().slice(0, 2);
    p.labs.letters[letterKey] = (Number(p.labs.letters[letterKey]) || 0) + 1;
  }

  const keys = Array.isArray(skillKeys) ? skillKeys.filter(Boolean) : [];
  for (const key of keys) {
    const prev = getSkillRecord(p, key);
    const practiceCap = 65;
    const bump = kind === 'math_sim' ? 6 : 3;
    const nextM = prev.m < practiceCap ? Math.min(practiceCap, prev.m + bump) : prev.m;
    p.skills[key] = {
      ...prev,
      m: nextM,
      lp: ts,
      nr: prev.nr || (ts + DAY_MS)
    };
  }

  return p;
}

/**
 * Updates per-child game star badge and score record inside profile.games[gameId].
 */
export function recordGameCompletion(profile, { gameId, score = 3, maxScore = 3, now = Date.now() }) {
  const p = normalizeHeroProgress(profile);
  if (!gameId) return p;

  const safeMax = Math.max(1, Math.trunc(Number(maxScore) || 1));
  const safeScore = Math.max(0, Math.min(safeMax, Math.trunc(Number(score) || 0)));
  const ratio = safeScore / safeMax;
  let starsEarned = 1;
  if (ratio >= 0.9) starsEarned = 3;
  else if (ratio >= 0.6) starsEarned = 2;

  const prev = p.games[gameId] || { stars: 0, completedCount: 0, highScore: 0 };
  p.games[gameId] = {
    stars: Math.max(prev.stars || 0, starsEarned),
    completedCount: (prev.completedCount || 0) + 1,
    highScore: Math.max(prev.highScore || 0, safeScore),
    lastScore: safeScore,
    lastMaxScore: safeMax,
    lastPlayed: new Date(Number(now) || Date.now()).toISOString()
  };
  return p;
}

function shuffleCopy(list, rng = Math.random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function getTierChallenges(game, tier) {
  const key = TIER_ORDER.includes(tier) ? tier : 'medium';
  return game?.challengesByDifficulty?.[key] || game?.challenges || [];
}

/**
 * Adaptive challenge selector: replaces uniform shuffling by weighting
 * struggling standards, spaced-repetition due items, unseen skills, and
 * ~20% mastered review items. Never mutates source challenge arrays.
 */
export function selectAdaptiveChallenges(game, baseDifficulty = 'medium', profile = null, options = {}) {
  const diffKey = TIER_ORDER.includes(baseDifficulty) ? baseDifficulty : 'medium';
  const now = Number(options.now) || Date.now();
  const rng = typeof options.rng === 'function' ? options.rng : Math.random;
  const rawPool = getTierChallenges(game, diffKey);
  if (!rawPool.length) return [];

  const targetCount = Math.min(rawPool.length, Math.max(1, Number(options.count) || rawPool.length));
  const p = normalizeHeroProgress(profile);

  const struggling = [];
  const due = [];
  const unseen = [];
  const practicing = [];
  const mastered = [];

  rawPool.forEach((item, idx) => {
    const skillKey = getSkillKey(game, item);
    const rec = getSkillRecord(p, skillKey);
    const tagged = { ...item, _tier: diffKey, _skillKey: skillKey, _sourceIdx: idx };

    if (rec.a === 0) {
      unseen.push(tagged);
    } else if (rec.m < 65 || (rec.ms > 0 && rec.s === 0)) {
      struggling.push({ item: tagged, score: rec.m });
    } else if (rec.nr > 0 && rec.nr <= now) {
      due.push({ item: tagged, overdue: now - rec.nr });
    } else if (rec.m >= 80) {
      mastered.push(tagged);
    } else {
      practicing.push({ item: tagged, score: rec.m });
    }
  });

  // Sort struggling by lowest mastery first, due by most overdue first
  struggling.sort((a, b) => a.score - b.score);
  due.sort((a, b) => b.overdue - a.overdue);
  practicing.sort((a, b) => a.score - b.score);

  const orderedStruggling = struggling.map((x) => x.item);
  const orderedDue = due.map((x) => x.item);
  const orderedUnseen = shuffleCopy(unseen, rng);
  const orderedPracticing = practicing.map((x) => x.item);
  const orderedMastered = shuffleCopy(mastered, rng);

  // Reserve ~20% of slots for mastered review items when mastered items exist
  const masteredQuota = orderedMastered.length > 0
    ? Math.min(orderedMastered.length, Math.max(1, Math.round(targetCount * 0.2)))
    : 0;
  const focusQuota = targetCount - masteredQuota;

  const focusCandidates = [
    ...orderedStruggling,
    ...orderedDue,
    ...orderedUnseen,
    ...orderedPracticing
  ];

  const selected = [];
  const usedIdx = new Set();

  const pushUnique = (item) => {
    if (!item || usedIdx.has(item._sourceIdx)) return false;
    usedIdx.add(item._sourceIdx);
    selected.push(item);
    return true;
  };

  for (const item of focusCandidates) {
    if (selected.length >= focusQuota) break;
    pushUnique(item);
  }

  for (const item of orderedMastered) {
    if (selected.length >= targetCount) break;
    pushUnique(item);
  }

  // Backfill if masteredQuota exceeded available mastered or focusCandidates was short
  for (const item of [...focusCandidates, ...orderedMastered]) {
    if (selected.length >= targetCount) break;
    pushUnique(item);
  }

  return selected;
}

export function getNextTierUp(tier) {
  const idx = TIER_ORDER.indexOf(tier);
  return idx >= 0 && idx < TIER_ORDER.length - 1 ? TIER_ORDER[idx + 1] : null;
}

export function getNextTierDown(tier) {
  const idx = TIER_ORDER.indexOf(tier);
  return idx > 0 ? TIER_ORDER[idx - 1] : null;
}

/**
 * Stateful in-session adaptive router:
 * - Promotes a stretch item from the next tier up after 3 consecutive first-try correct answers.
 * - Steps down after 2 misses on the same standard.
 * - Re-queues missed items once before session completion.
 * - Reveals challenge.hint inline on wrong answers.
 */
export function createAdaptiveSession(game, baseDifficulty = 'medium', profile = null, options = {}) {
  const diffKey = TIER_ORDER.includes(baseDifficulty) ? baseDifficulty : 'medium';
  const p = normalizeHeroProgress(profile);
  const autoAdaptive = options.autoAdaptive !== undefined ? Boolean(options.autoAdaptive) : p.autoAdaptive;
  const rng = typeof options.rng === 'function' ? options.rng : Math.random;

  const initialQueue = selectAdaptiveChallenges(game, diffKey, p, {
    now: options.now,
    count: options.count,
    rng
  });

  const usedStretchQuestions = new Set();
  const usedSupportQuestions = new Set();
  const requeuedOnce = new Set();
  const missesBySkill = {};

  const session = {
    gameId: game?.id || 'unknown',
    baseDifficulty: diffKey,
    currentTier: diffKey,
    autoAdaptive,
    queue: initialQueue,
    index: 0,
    streak: 0,
    firstTryCorrectCount: 0,
    totalUniqueQuestions: initialQueue.length,
    missedCurrent: false,
    activeHint: null,
    tierShift: null, // 'up' | 'down' | null
    tierShiftMessage: '',
    missesBySkill,

    getCurrentChallenge() {
      return this.queue[this.index] || this.queue[0] || null;
    },

    getProgress() {
      return {
        current: Math.min(this.index + 1, this.queue.length),
        total: this.queue.length,
        firstTryCorrect: this.firstTryCorrectCount,
        totalUnique: this.totalUniqueQuestions
      };
    },

    recordWrongAnswer() {
      const ch = this.getCurrentChallenge();
      if (!ch) return { hint: '', steppedDown: false, requeued: false, skillKey: '' };

      const skillKey = ch._skillKey || getSkillKey(game, ch);
      const wasFirstMissOnItem = !this.missedCurrent;
      this.missedCurrent = true;
      this.streak = 0;
      this.activeHint = ch.hint || 'Take a deep breath, look closely, and try again!';
      this.missesBySkill[skillKey] = (this.missesBySkill[skillKey] || 0) + 1;

      let requeued = false;
      const itemKey = `${ch._tier || diffKey}:${ch.question || ch.sentence || this.index}`;
      if (wasFirstMissOnItem && !requeuedOnce.has(itemKey)) {
        requeuedOnce.add(itemKey);
        const clone = { ...ch, _isReview: true };
        // Insert near the end (at least 2 steps later if possible)
        const insertAt = Math.min(this.queue.length, this.index + 3);
        this.queue.splice(insertAt, 0, clone);
        requeued = true;
      }

      let steppedDown = false;
      if (this.autoAdaptive && this.missesBySkill[skillKey] >= 2) {
        const lowerTier = getNextTierDown(this.currentTier);
        if (lowerTier) {
          const lowerPool = getTierChallenges(game, lowerTier);
          const candidate = lowerPool.find((c) => !usedSupportQuestions.has(c.question || c.sentence));
          if (candidate && this.index + 1 < this.queue.length) {
            usedSupportQuestions.add(candidate.question || candidate.sentence);
            this.currentTier = lowerTier;
            this.tierShift = 'down';
            this.tierShiftMessage = 'Warm-up boost activated to build confidence!';
            this.queue[this.index + 1] = {
              ...candidate,
              _tier: lowerTier,
              _skillKey: getSkillKey(game, candidate),
              _isSupport: true
            };
            steppedDown = true;
          }
        }
      }

      return {
        hint: this.activeHint,
        steppedDown,
        requeued,
        skillKey,
        firstMissOnItem: wasFirstMissOnItem
      };
    },

    recordCorrectAnswer() {
      const ch = this.getCurrentChallenge();
      if (!ch) return { firstTry: false, promoted: false, done: true, skillKey: '' };

      const skillKey = ch._skillKey || getSkillKey(game, ch);
      const firstTry = !this.missedCurrent;
      const isReview = Boolean(ch._isReview);

      if (firstTry && !isReview) {
        this.firstTryCorrectCount += 1;
      }

      let promoted = false;
      if (firstTry) {
        this.streak += 1;
        if (this.autoAdaptive && this.streak >= 3) {
          const upperTier = getNextTierUp(this.currentTier);
          if (upperTier) {
            const upperPool = getTierChallenges(game, upperTier);
            const candidate = upperPool.find((c) => !usedStretchQuestions.has(c.question || c.sentence));
            if (candidate && this.index + 1 < this.queue.length) {
              usedStretchQuestions.add(candidate.question || candidate.sentence);
              this.currentTier = upperTier;
              this.tierShift = 'up';
              this.tierShiftMessage = '3 in a row! Stretch challenge unlocked!';
              this.streak = 0;
              this.queue[this.index + 1] = {
                ...candidate,
                _tier: upperTier,
                _skillKey: getSkillKey(game, candidate),
                _isStretch: true
              };
              promoted = true;
            }
          }
        }
      } else {
        this.streak = 0;
      }

      this.activeHint = null;
      this.missedCurrent = false;

      const hasMore = this.index + 1 < this.queue.length;
      if (hasMore) {
        this.index += 1;
      }

      return {
        firstTry,
        isReview,
        promoted,
        done: !hasMore,
        skillKey,
        score: this.firstTryCorrectCount,
        maxScore: this.totalUniqueQuestions
      };
    }
  };

  return session;
}

/**
 * Computes mastery percentage, stars, due status, and focus skill for a single game realm.
 */
export function getRealmMasterySummary(game, difficulty = 'medium', profile = null, legacyMasteryMap = {}, options = {}) {
  const now = Number(options.now) || Date.now();
  const p = normalizeHeroProgress(profile);
  const diffKey = TIER_ORDER.includes(difficulty) ? difficulty : 'medium';
  const skillKeys = getStandardsForRealm(game, diffKey);

  let totalMastery = 0;
  let dueCount = 0;
  let practicedCount = 0;
  let focusKey = skillKeys[0] || `realm:${game.id}`;
  let lowestMastery = Infinity;

  for (const key of skillKeys) {
    const rec = getSkillRecord(p, key);
    totalMastery += rec.m;
    if (rec.a > 0 || rec.lp > 0) practicedCount += 1;
    const isSkillDue = (rec.nr > 0 && rec.nr <= now) || (rec.a > 0 && rec.m < 65);
    if (isSkillDue) dueCount += 1;
    // Prefer due or lowest-mastery skill as the focus skill
    const effectiveScore = rec.m - (isSkillDue ? 25 : 0);
    if (effectiveScore < lowestMastery) {
      lowestMastery = effectiveScore;
      focusKey = key;
    }
  }

  const masteryPercent = skillKeys.length > 0 ? Math.round(totalMastery / skillKeys.length) : 0;

  // Per-hero stars with backwards-compatible legacy fallback
  let stars = 0;
  if (p.games[game.id]) {
    stars = Math.min(3, Math.max(0, Math.trunc(Number(p.games[game.id].stars) || 0)));
  } else if (!options.anyHeroHasGame && legacyMasteryMap?.[game.id]) {
    stars = Math.min(3, Math.max(0, Math.trunc(Number(legacyMasteryMap[game.id].stars) || 0)));
  }

  const isDue = dueCount > 0;
  const focusDescription = STANDARD_DESCRIPTIONS[focusKey] || game.desc || game.subject;
  const focusLabel = STANDARD_DESCRIPTIONS[focusKey]
    ? `${focusDescription} (${focusKey})`
    : focusDescription;

  // Lower priorityScore = higher urgency to practice next
  // Due realms come first, then low-mastery practiced realms, then unstarted realms, then mastered realms
  let priorityScore = masteryPercent;
  if (isDue) priorityScore -= 40;
  else if (practicedCount === 0) priorityScore += 5;

  return {
    gameId: game.id,
    title: game.title,
    realm: game.realm || game.title,
    subject: game.subject,
    icon: game.icon || 'school',
    gradeAligned: Boolean(game.gradeAligned),
    masteryPercent,
    stars,
    isDue,
    practicedCount,
    focusStandard: STANDARD_DESCRIPTIONS[focusKey] ? focusKey : null,
    focusDescription,
    focusLabel,
    priorityScore
  };
}

/**
 * Returns realms sorted by growth priority (due & lowest mastery first) and picks the #1 Recommended Next Quest.
 */
export function getRecommendedNextQuest(games = [], difficulty = 'medium', profile = null, legacyMasteryMap = {}, options = {}) {
  const uniqueGames = games.filter((g) => g && g.id !== 'counting_castle' && g.id !== 'shape_shifter');
  const summaries = uniqueGames.map((g) =>
    getRealmMasterySummary(g, difficulty, profile, legacyMasteryMap, options)
  );

  summaries.sort((a, b) => {
    if (a.isDue !== b.isDue) return a.isDue ? -1 : 1;
    if (a.priorityScore !== b.priorityScore) return a.priorityScore - b.priorityScore;
    if (a.gradeAligned !== b.gradeAligned) return a.gradeAligned ? -1 : 1;
    return a.title.localeCompare(b.title);
  });

  return {
    recommended: summaries[0] || null,
    realms: summaries
  };
}

/**
 * Returns mastery breakdown for all 35 Common Core standards in STANDARD_DESCRIPTIONS,
 * grouped into Reading Foundations and Math & Operations for ParentPortalView.
 */
export function getAllStandardsMastery(profile = null, options = {}) {
  const now = Number(options.now) || Date.now();
  const p = normalizeHeroProgress(profile);
  const reading = [];
  const math = [];

  for (const [code, description] of Object.entries(STANDARD_DESCRIPTIONS)) {
    const rec = getSkillRecord(p, code);
    const isDue = (rec.nr > 0 && rec.nr <= now) || (rec.a > 0 && rec.m < 65);
    let status = 'not_started';
    if (rec.a > 0 || rec.m > 0) {
      if (rec.m >= 80) status = 'mastered';
      else if (rec.m >= 60) status = 'practicing';
      else status = 'needs_practice';
    }
    const entry = {
      code,
      description,
      mastery: rec.m,
      attempts: rec.a,
      firstTryCorrect: rec.c,
      misses: rec.ms,
      isDue,
      status,
      grade: code.includes('.K.') || code.startsWith('K.') ? 'K'
        : code.includes('.1.') || code.startsWith('1.') ? '1'
        : '2'
    };
    if (code.startsWith('RF.')) {
      reading.push(entry);
    } else {
      math.push(entry);
    }
  }

  return {
    reading,
    math,
    totalCount: reading.length + math.length,
    masteredCount: [...reading, ...math].filter((s) => s.status === 'mastered').length,
    dueCount: [...reading, ...math].filter((s) => s.isDue).length
  };
}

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
import {
  filterSafeChallenges,
  formatCompanionText,
  gameSafetyText,
  personalizeChallenge,
  scoreInterestAffinity
} from './offlinePersonalization.js';

const DAY_MS = 86_400_000;
const REVIEW_INTERVALS_DAYS = [1, 2, 4, 7, 14, 30];
const TIER_ORDER = ['easy', 'medium', 'hard'];
export const ADAPTIVE_DOMAINS = Object.freeze(['math', 'reading', 'general']);
export const PRACTICE_FAMILIARITY_FLOOR = 20;

export function normalizeTier(tier) {
  return TIER_ORDER.includes(tier) ? tier : null;
}

export function normalizeDomain(domain) {
  return ADAPTIVE_DOMAINS.includes(domain) ? domain : 'general';
}

export function getDomainForGame(game) {
  if (!game) return 'general';
  if (typeof game === 'string') {
    if (ADAPTIVE_DOMAINS.includes(game)) return game;
    if (/math|number|count|shape|fraction/i.test(game)) return 'math';
    if (/read|phonics|word|letter|story/i.test(game)) return 'reading';
    return 'general';
  }
  const combined = `${game.id || ''} ${game.subject || ''}`;
  if (/math|number|geometry|shape|counting/i.test(combined)) return 'math';
  if (/read|phonics|sight|word|letter/i.test(combined)) return 'reading';
  return 'general';
}

export const MATH_SIM_STANDARDS = Object.freeze({
  'number-play': ['K.CC.B.5', 'K.CC.A.3'],
  'make-a-ten': ['K.OA.A.4', 'K.OA.A.5'],
  'number-compare': ['K.CC.C.6', 'K.CC.C.7'],
  'fractions-intro': ['2.OA.C.4', '2.NBT.A.1']
});

export const LETTER_SOUNDS_STANDARDS = Object.freeze(['RF.K.1.d', 'RF.K.3.a']);

function normalizeTimestamp(val) {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

export function createEmptyHeroProgress() {
  return {
    autoAdaptive: true,
    autoAdaptiveUpdatedAt: 0,
    tiers: {
      math: null,
      reading: null,
      general: null
    },
    tierStamps: {
      math: 0,
      reading: 0,
      general: 0
    },
    tiersResetAt: 0,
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
  const rawTiers = raw.tiers && typeof raw.tiers === 'object' ? raw.tiers : {};
  const rawTierStamps = raw.tierStamps && typeof raw.tierStamps === 'object' ? raw.tierStamps : {};
  return {
    autoAdaptive: raw.autoAdaptive === undefined ? true : Boolean(raw.autoAdaptive),
    autoAdaptiveUpdatedAt: normalizeTimestamp(raw.autoAdaptiveUpdatedAt),
    tiers: {
      math: normalizeTier(rawTiers.math),
      reading: normalizeTier(rawTiers.reading),
      general: normalizeTier(rawTiers.general)
    },
    tierStamps: {
      math: normalizeTimestamp(rawTierStamps.math),
      reading: normalizeTimestamp(rawTierStamps.reading),
      general: normalizeTimestamp(rawTierStamps.general)
    },
    tiersResetAt: normalizeTimestamp(raw.tiersResetAt),
    skills: raw.skills && typeof raw.skills === 'object' ? { ...raw.skills } : {},
    games: raw.games && typeof raw.games === 'object' ? { ...raw.games } : {},
    labs: {
      mathSims: raw.labs?.mathSims && typeof raw.labs.mathSims === 'object' ? { ...raw.labs.mathSims } : {},
      letters: raw.labs?.letters && typeof raw.labs.letters === 'object' ? { ...raw.labs.letters } : {}
    }
  };
}

export function recordDomainTier(profile, domain, tier, now = Date.now()) {
  const p = normalizeHeroProgress(profile);
  const validTier = normalizeTier(tier);
  if (!validTier) return p;
  const domainKey = normalizeDomain(domain);
  const ts = normalizeTimestamp(now) || Date.now();
  p.tiers[domainKey] = validTier;
  p.tierStamps[domainKey] = ts;
  return p;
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
 * Logs lab interaction counts under profile.labs without inflating skill mastery
 * past the 20% familiarity floor; mastery gains above 20% come from verified quiz attempts.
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
    const bump = kind === 'math_sim' ? 6 : 3;
    const nextM = prev.m < PRACTICE_FAMILIARITY_FLOOR
      ? Math.min(PRACTICE_FAMILIARITY_FLOOR, prev.m + bump)
      : prev.m;
    p.skills[key] = {
      ...prev,
      m: nextM,
      lp: ts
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
  const interests = Array.isArray(options.interests) ? options.interests : [];
  const avoidTopics = Array.isArray(options.avoidTopics) ? options.avoidTopics : [];
  const activePet = options.activePet || null;
  const rawPool = getTierChallenges(game, diffKey);
  if (!rawPool.length) return [];

  const personalizedPool = rawPool.map((item) => personalizeChallenge(item, activePet));
  const safePool = filterSafeChallenges(personalizedPool, avoidTopics, {
    domain: getDomainForGame(game),
    mode: game?.mode || '',
    tier: diffKey,
    standards: getStandardsForRealm(game, diffKey)
  }).map((item) => personalizeChallenge(item, activePet));

  const targetCount = Math.min(safePool.length, Math.max(1, Number(options.count) || safePool.length));
  const p = normalizeHeroProgress(profile);

  const struggling = [];
  const due = [];
  const unseen = [];
  const practicing = [];
  const mastered = [];

  safePool.forEach((item, idx) => {
    const skillKey = getSkillKey(game, item);
    const rec = getSkillRecord(p, skillKey);
    const interestScore = scoreInterestAffinity(item, interests);
    const tagged = {
      ...item,
      _tier: diffKey,
      _skillKey: skillKey,
      _sourceIdx: idx,
      _interestScore: interestScore
    };

    if (rec.a === 0) {
      unseen.push(tagged);
    } else if (rec.m < 65 || (rec.ms > 0 && rec.s === 0)) {
      struggling.push({ item: tagged, score: rec.m, interestScore });
    } else if (rec.nr > 0 && rec.nr <= now) {
      due.push({ item: tagged, overdue: now - rec.nr, interestScore });
    } else if (rec.m >= 80) {
      mastered.push(tagged);
    } else {
      practicing.push({ item: tagged, score: rec.m, interestScore });
    }
  });

  // Sort struggling by lowest mastery first, due by most overdue first;
  // break ties non-destructively toward interest-matching challenges.
  struggling.sort((a, b) => (a.score - b.score) || (b.interestScore - a.interestScore));
  due.sort((a, b) => (b.overdue - a.overdue) || (b.interestScore - a.interestScore));
  practicing.sort((a, b) => (a.score - b.score) || (b.interestScore - a.interestScore));

  const orderedStruggling = struggling.map((x) => x.item);
  const orderedDue = due.map((x) => x.item);
  const orderedUnseen = shuffleCopy(unseen, rng).sort((a, b) => (b._interestScore || 0) - (a._interestScore || 0));
  const orderedPracticing = practicing.map((x) => x.item);
  const orderedMastered = shuffleCopy(mastered, rng).sort((a, b) => (b._interestScore || 0) - (a._interestScore || 0));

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
  const interests = Array.isArray(options.interests) ? options.interests : [];
  const avoidTopics = Array.isArray(options.avoidTopics) ? options.avoidTopics : [];
  const activePet = options.activePet || null;

  const initialQueue = selectAdaptiveChallenges(game, diffKey, p, {
    now: options.now,
    count: options.count,
    rng,
    interests,
    avoidTopics,
    activePet
  });

  const pickSafeTierCandidate = (tier, usedSet) => {
    const personalizedTier = getTierChallenges(game, tier).map((c) => personalizeChallenge(c, activePet));
    const safePool = filterSafeChallenges(personalizedTier, avoidTopics, {
      domain: getDomainForGame(game),
      mode: game?.mode || '',
      tier,
      standards: getStandardsForRealm(game, tier)
    }).map((c) => personalizeChallenge(c, activePet));
    const unused = safePool.filter((c) => !usedSet.has(c.question || c.sentence));
    if (!unused.length) return null;
    if (interests.length > 0) {
      unused.sort((a, b) => scoreInterestAffinity(b, interests) - scoreInterestAffinity(a, interests));
    }
    const candidate = unused[0];
    usedSet.add(candidate.question || candidate.sentence);
    return candidate;
  };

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
          this.currentTier = lowerTier;
          this.tierShift = 'down';
          this.tierShiftMessage = 'Warm-up boost activated to build confidence!';
          steppedDown = true;
          const candidate = pickSafeTierCandidate(lowerTier, usedSupportQuestions);
          if (candidate && this.index + 1 < this.queue.length) {
            this.queue[this.index + 1] = {
              ...candidate,
              _tier: lowerTier,
              _skillKey: getSkillKey(game, candidate),
              _isSupport: true
            };
          }
        }
      }

      return {
        hint: this.activeHint,
        steppedDown,
        requeued,
        skillKey,
        firstMissOnItem: wasFirstMissOnItem,
        currentTier: this.currentTier
      };
    },

    recordCorrectAnswer() {
      const ch = this.getCurrentChallenge();
      if (!ch) return { firstTry: false, promoted: false, done: true, skillKey: '', currentTier: this.currentTier };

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
            this.currentTier = upperTier;
            this.tierShift = 'up';
            this.tierShiftMessage = '3 in a row! Stretch challenge unlocked!';
            this.streak = 0;
            promoted = true;
            const candidate = pickSafeTierCandidate(upperTier, usedStretchQuestions);
            if (candidate && this.index + 1 < this.queue.length) {
              this.queue[this.index + 1] = {
                ...candidate,
                _tier: upperTier,
                _skillKey: getSkillKey(game, candidate),
                _isStretch: true
              };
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
        maxScore: this.totalUniqueQuestions,
        currentTier: this.currentTier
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
  const formattedTitle = formatCompanionText(game.title, options.activePet || null);
  const formattedDesc = formatCompanionText(game.desc || '', options.activePet || null);
  const focusDescription = STANDARD_DESCRIPTIONS[focusKey] || formattedDesc || game.subject;
  const kidFocusLabel = focusDescription;
  const focusLabel = STANDARD_DESCRIPTIONS[focusKey]
    ? `${focusDescription} (${focusKey})`
    : focusDescription;

  // Lower priorityScore = higher urgency to practice next
  // Due realms come first, then low-mastery practiced realms, then unstarted realms, then mastered realms
  let priorityScore = masteryPercent;
  if (isDue) priorityScore -= 40;
  else if (practicedCount === 0) priorityScore += 5;

  const domain = getDomainForGame(game);
  const interests = Array.isArray(options.interests) ? options.interests : [];
  const avoidTopics = Array.isArray(options.avoidTopics) ? options.avoidTopics : [];
  let interestScore = 0;
  if (interests.length > 0) {
    const safeSample = filterSafeChallenges(getTierChallenges(game, diffKey), avoidTopics, {
      domain,
      mode: game?.mode || '',
      tier: diffKey,
      standards: skillKeys
    });
    const realmText = gameSafetyText({ ...game, title: formattedTitle, desc: formattedDesc }, safeSample);
    interestScore = scoreInterestAffinity(realmText, interests);
  }

  return {
    gameId: game.id,
    title: formattedTitle,
    realm: game.realm || formattedTitle,
    subject: game.subject,
    domain,
    effectiveTier: diffKey,
    icon: game.icon || 'school',
    gradeAligned: Boolean(game.gradeAligned),
    masteryPercent,
    stars,
    isDue,
    practicedCount,
    focusStandard: STANDARD_DESCRIPTIONS[focusKey] ? focusKey : null,
    focusDescription,
    kidFocusLabel,
    focusLabel,
    priorityScore,
    interestScore
  };
}

/**
 * Returns realms sorted by growth priority (due & lowest mastery first) and picks the #1 Recommended Next Quest.
 */
export function getRecommendedNextQuest(games = [], difficulty = 'medium', profile = null, legacyMasteryMap = {}, options = {}) {
  const uniqueGames = games.filter((g) => g && g.id !== 'counting_castle' && g.id !== 'shape_shifter');
  const resolveDiff = typeof options.resolveDifficulty === 'function' ? options.resolveDifficulty : null;
  const summaries = uniqueGames.map((g) =>
    getRealmMasterySummary(g, resolveDiff ? resolveDiff(g) : difficulty, profile, legacyMasteryMap, options)
  );

  summaries.sort((a, b) => {
    if (a.isDue !== b.isDue) return a.isDue ? -1 : 1;
    if (a.priorityScore !== b.priorityScore) return a.priorityScore - b.priorityScore;
    if ((a.interestScore || 0) !== (b.interestScore || 0)) return (b.interestScore || 0) - (a.interestScore || 0);
    if (a.gradeAligned !== b.gradeAligned) return a.gradeAligned ? -1 : 1;
    return a.title.localeCompare(b.title);
  });

  return {
    recommended: summaries[0] || null,
    realms: summaries
  };
}

/**
 * Ranks PhET Math Lab simulations by due status and lowest mapped Common Core mastery.
 * Falls back to static grade-fit ordering when autoAdaptive is false.
 */
export function rankMathSims(sims = [], profile = null, effectiveDifficulty = 'medium', options = {}) {
  const list = Array.isArray(sims) ? sims : [];
  const diffKey = TIER_ORDER.includes(effectiveDifficulty) ? effectiveDifficulty : 'medium';
  const p = normalizeHeroProgress(profile);
  const autoAdaptive = options.autoAdaptive !== undefined ? Boolean(options.autoAdaptive) : p.autoAdaptive;
  const now = Number(options.now) || Date.now();

  const gradeRank = (sim) => {
    const g = String(sim?.grade || '');
    if (diffKey === 'easy') return g.startsWith('K') ? 0 : 1;
    if (diffKey === 'hard') return g.includes('2') || g.includes('3') ? 0 : 1;
    return g.startsWith('K') ? 0 : 1;
  };

  if (!autoAdaptive) {
    const ordered = diffKey === 'easy'
      ? [...list].sort((a, b) => Number(String(b.grade || '').startsWith('K')) - Number(String(a.grade || '').startsWith('K')))
      : [...list];
    return ordered.map((sim) => {
      const stds = MATH_SIM_STANDARDS[sim.id] || [];
      const focusStandard = stds[0] || null;
      return {
        ...sim,
        _standards: stds,
        _focusStandard: focusStandard,
        _focusDescription: (focusStandard && STANDARD_DESCRIPTIONS[focusStandard]) || sim.blurb || '',
        _isDue: false,
        _lowestMastery: 0,
        _recommended: false
      };
    });
  }

  const scored = list.map((sim, idx) => {
    const stds = MATH_SIM_STANDARDS[sim.id] || [];
    let isDue = false;
    let lowestMastery = Infinity;
    let totalMastery = 0;
    let focusStandard = stds[0] || null;
    let bestEffective = Infinity;

    for (const code of stds) {
      const rec = getSkillRecord(p, code);
      const due = (rec.nr > 0 && rec.nr <= now) || (rec.a > 0 && rec.m < 65);
      if (due) isDue = true;
      if (rec.m < lowestMastery) lowestMastery = rec.m;
      totalMastery += rec.m;
      const eff = rec.m - (due ? 25 : 0);
      if (eff < bestEffective) {
        bestEffective = eff;
        focusStandard = code;
      }
    }

    if (!Number.isFinite(lowestMastery)) lowestMastery = 0;
    const avgMastery = stds.length ? totalMastery / stds.length : 0;

    return {
      sim,
      idx,
      stds,
      focusStandard,
      isDue,
      lowestMastery,
      avgMastery,
      gradeFit: gradeRank(sim)
    };
  });

  scored.sort((a, b) => {
    if (a.isDue !== b.isDue) return a.isDue ? -1 : 1;
    if (a.lowestMastery !== b.lowestMastery) return a.lowestMastery - b.lowestMastery;
    if (a.avgMastery !== b.avgMastery) return a.avgMastery - b.avgMastery;
    if (a.gradeFit !== b.gradeFit) return a.gradeFit - b.gradeFit;
    return a.idx - b.idx;
  });

  return scored.map((entry, rankIdx) => ({
    ...entry.sim,
    _standards: entry.stds,
    _focusStandard: entry.focusStandard,
    _focusDescription: (entry.focusStandard && STANDARD_DESCRIPTIONS[entry.focusStandard]) || entry.sim.blurb || '',
    _isDue: entry.isDue,
    _lowestMastery: entry.lowestMastery,
    _recommended: rankIdx === 0
  }));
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

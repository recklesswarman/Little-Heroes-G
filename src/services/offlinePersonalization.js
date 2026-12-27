/**
 * Shared offline personalization and safety helper for learning games and Math Lab.
 * Pure ESM, 100% offline (zero network calls, zero DOM dependency).
 *
 * Unifies:
 *  - Hero personalization via shared/heroPersonalization.js (resolveHeroPersonalization)
 *  - Parent blocked topics via shared/storyweaver/safety.js & shared/storyEngine/safety.js (matchesAvoidTopic)
 *  - Active companion formatting via src/utils/userCopy.js (getCompanionCopy)
 *  - Non-destructive interest affinity scoring and safe neutral fallbacks
 */

import { resolveHeroPersonalization, sanitizeInterests } from '../../shared/heroPersonalization.js';
import { matchesAvoidTopic } from '../../shared/storyEngine/safety.js';
import { normalizeBlockedBookTopics } from '../../shared/storyweaver/safety.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { getCompanionCopy } from '../utils/userCopy.js';

export const INTEREST_SYNONYMS = Object.freeze({
  dinosaur: ['dinosaur', 'dino', 'dinos', 't-rex', 'fossil'],
  dinosaurs: ['dinosaur', 'dino', 'dinos', 't-rex', 'fossil'],
  dragon: ['dragon', 'dragons', 'flame', 'castle', 'knight'],
  dragons: ['dragon', 'dragons', 'flame', 'castle', 'knight'],
  space: ['space', 'star', 'stars', 'planet', 'planets', 'moon', 'rocket', 'rockets', 'astronaut', 'cosmic', 'galaxy', 'comet', 'orbit', 'solar'],
  ocean: ['ocean', 'sea', 'fish', 'whale', 'dolphin', 'water', 'stream', 'pond', 'shell', 'shells'],
  trains: ['train', 'trains', 'rail', 'track', 'tracks', 'engine'],
  train: ['train', 'trains', 'rail', 'track', 'tracks', 'engine'],
  robots: ['robot', 'robots', 'machine', 'invent', 'gear'],
  robot: ['robot', 'robots', 'machine', 'invent', 'gear'],
  animals: ['animal', 'animals', 'bird', 'birds', 'dog', 'puppy', 'cat', 'kitty', 'butterfly', 'lion', 'tiger', 'elephant', 'bear', 'frog', 'duck', 'turtle', 'pig', 'cow', 'rabbit', 'owl', 'dolphin'],
  soccer: ['soccer', 'football', 'ball', 'goal'],
  art: ['art', 'paint', 'draw', 'color', 'colour', 'rainbow'],
  nature: ['nature', 'tree', 'trees', 'plant', 'plants', 'flower', 'flowers', 'garden', 'forest', 'rain', 'weather', 'sun', 'leaf'],
  music: ['music', 'sing', 'song', 'dance', 'clap', 'rhythm'],
  superheroes: ['hero', 'heroes', 'brave', 'power', 'quest', 'shield'],
  superhero: ['hero', 'heroes', 'brave', 'power', 'quest', 'shield'],
  building: ['block', 'blocks', 'tower', 'shape', 'shapes', 'cube', 'square', 'triangle', 'bridge']
});

const BROAD_BLOCKED_TOPIC_EXPANSIONS = Object.freeze({
  dinosaur: ['dinosaur', 'dinosaurs', 'dino', 'dinos', 't-rex', '🦖', '🦕'],
  dinosaurs: ['dinosaur', 'dinosaurs', 'dino', 'dinos', 't-rex', '🦖', '🦕'],
  dino: ['dinosaur', 'dinosaurs', 'dino', 'dinos', 't-rex', '🦖', '🦕'],
  dragon: ['dragon', 'dragons', '🐉'],
  dragons: ['dragon', 'dragons', '🐉'],
  bug: ['bug', 'bugs', 'ladybug', 'bee', 'bees', 'caterpillar', 'butterfly', 'spider', 'insect', '🐞', '🐝', '🐛', '🦋'],
  bugs: ['bug', 'bugs', 'ladybug', 'bee', 'bees', 'caterpillar', 'butterfly', 'spider', 'insect', '🐞', '🐝', '🐛', '🦋'],
  animal: [
    'animal', 'animals', 'duck', 'kitty', 'cat', 'frog', 'cow', 'puppy', 'dog', 'pig', 'piggy',
    'fish', 'bird', 'birds', 'turtle', 'elephant', 'lion', 'octopus', 'bear', 'snake', 'dolphin',
    'lizard', 'rabbit', 'eagle', 'owl', 'bat', 'bats', 'chameleon', 'chick', 'chicks', 'penguin',
    'bee', 'bees', 'bug', 'bugs', 'ladybug', 'caterpillar', 'butterfly', 'dino', 'dinosaur', 'dragon',
    '🦆', '🐱', '🐸', '🐮', '🐶', '🐷', '🐟', '🐦', '🐢', '🐘', '🦁', '🐻', '🐍', '🐬', '🦎', '🐰', '🦅', '🐧', '🐝', '🐞', '🐛', '🦋', '🦖', '🦕', '🐉'
  ],
  animals: [
    'animal', 'animals', 'duck', 'kitty', 'cat', 'frog', 'cow', 'puppy', 'dog', 'pig', 'piggy',
    'fish', 'bird', 'birds', 'turtle', 'elephant', 'lion', 'octopus', 'bear', 'snake', 'dolphin',
    'lizard', 'rabbit', 'eagle', 'owl', 'bat', 'bats', 'chameleon', 'chick', 'chicks', 'penguin',
    'bee', 'bees', 'bug', 'bugs', 'ladybug', 'caterpillar', 'butterfly', 'dino', 'dinosaur', 'dragon',
    '🦆', '🐱', '🐸', '🐮', '🐶', '🐷', '🐟', '🐦', '🐢', '🐘', '🦁', '🐻', '🐍', '🐬', '🦎', '🐰', '🦅', '🐧', '🐝', '🐞', '🐛', '🦋', '🦖', '🦕', '🐉'
  ]
});

const COMPANION_TOKEN_RE = /\{\{(companionFull|companionPossessive|companionEmoji|companion)\}\}/g;

function normalizeCompanionCopy(activePetOrCopy) {
  if (
    activePetOrCopy &&
    typeof activePetOrCopy === 'object' &&
    typeof activePetOrCopy.shortName === 'string' &&
    typeof activePetOrCopy.possessive === 'string' &&
    typeof activePetOrCopy.shortNameHtml === 'string' &&
    typeof activePetOrCopy.possessiveHtml === 'string'
  ) {
    return activePetOrCopy;
  }
  return getCompanionCopy(activePetOrCopy || null);
}

/**
 * Replaces companion tokens in a plain-text string (for TTS, prompts, hints, titles).
 * Tokens: {{companion}}, {{companionFull}}, {{companionPossessive}}, {{companionEmoji}}.
 */
export function formatCompanionText(text, activePetOrCopy = null) {
  if (typeof text !== 'string' || !text.includes('{{')) return text;
  const copy = normalizeCompanionCopy(activePetOrCopy);
  return text.replace(COMPANION_TOKEN_RE, (_match, token) => {
    if (token === 'companionFull') return copy.fullName;
    if (token === 'companionPossessive') return copy.possessive;
    if (token === 'companionEmoji') return copy.emoji;
    return copy.shortName;
  });
}

/**
 * Safely formats companion tokens for HTML template interpolation.
 * Static text segments are HTML-escaped, and tokens are replaced with *Html variants
 * (so "Rex's" stays readable while custom pet names like "<script>" are escaped).
 */
export function formatCompanionHtml(text, activePetOrCopy = null) {
  if (typeof text !== 'string') return '';
  if (!text.includes('{{')) return escapeHtml(text);
  const copy = normalizeCompanionCopy(activePetOrCopy);
  let out = '';
  let lastIdx = 0;
  COMPANION_TOKEN_RE.lastIndex = 0;
  let match;
  while ((match = COMPANION_TOKEN_RE.exec(text)) !== null) {
    if (match.index > lastIdx) {
      out += escapeHtml(text.slice(lastIdx, match.index));
    }
    const token = match[1];
    if (token === 'companionFull') out += copy.fullNameHtml;
    else if (token === 'companionPossessive') out += copy.possessiveHtml;
    else if (token === 'companionEmoji') out += copy.emojiHtml;
    else out += copy.shortNameHtml;
    lastIdx = match.index + match[0].length;
  }
  if (lastIdx < text.length) {
    out += escapeHtml(text.slice(lastIdx));
  }
  return out;
}

/**
 * Returns a new shallow-cloned challenge object with all companion tokens resolved.
 * Never mutates the source challenge or its options array.
 */
export function personalizeChallenge(challenge, activePetOrCopy = null) {
  if (!challenge || typeof challenge !== 'object') return challenge;
  const copy = normalizeCompanionCopy(activePetOrCopy);
  const cloned = { ...challenge };
  if (typeof cloned.question === 'string') {
    cloned.question = formatCompanionText(cloned.question, copy);
  }
  if (typeof cloned.hint === 'string') {
    cloned.hint = formatCompanionText(cloned.hint, copy);
  }
  if (typeof cloned.sentence === 'string') {
    cloned.sentence = formatCompanionText(cloned.sentence, copy);
  }
  if (Array.isArray(cloned.options)) {
    cloned.options = cloned.options.map((opt) =>
      typeof opt === 'string' ? formatCompanionText(opt, copy) : opt
    );
  }
  return cloned;
}

/**
 * Returns a new shallow-cloned game metadata object with title and desc tokens resolved.
 */
export function personalizeGameMeta(game, activePetOrCopy = null) {
  if (!game || typeof game !== 'object') return game;
  const copy = normalizeCompanionCopy(activePetOrCopy);
  return {
    ...game,
    title: typeof game.title === 'string' ? formatCompanionText(game.title, copy) : game.title,
    desc: typeof game.desc === 'string' ? formatCompanionText(game.desc, copy) : game.desc
  };
}

/**
 * Expands parent blocked topics with singular stems and broad category terms
 * (e.g. "dragons" -> "dragon", "dinosaurs" -> "dinosaur"/"dino", "animals" -> common animals)
 * so matchesAvoidTopic reliably excludes matching prompts offline.
 */
export function expandBlockedTopics(rawAvoidTopics = []) {
  const normalized = normalizeBlockedBookTopics(rawAvoidTopics);
  if (normalized.length === 0) return [];
  const expanded = new Set();
  for (const topic of normalized) {
    expanded.add(topic);
    if (topic.length > 3 && topic.endsWith('es')) {
      expanded.add(topic.slice(0, -2));
    }
    if (topic.length > 3 && topic.endsWith('s')) {
      expanded.add(topic.slice(0, -1));
    }
    const extra = BROAD_BLOCKED_TOPIC_EXPANSIONS[topic];
    if (extra) {
      for (const kw of extra) expanded.add(kw);
    }
  }
  return [...expanded];
}

/**
 * Builds searchable safety text for a single learning challenge or math quick check.
 */
export function challengeSafetyText(challenge) {
  if (typeof challenge === 'string') return challenge;
  if (!challenge || typeof challenge !== 'object') return '';
  const parts = [];
  if (typeof challenge.question === 'string') parts.push(challenge.question);
  if (typeof challenge.sentence === 'string') parts.push(challenge.sentence);
  if (typeof challenge.hint === 'string') parts.push(challenge.hint);
  if (Array.isArray(challenge.options)) {
    for (const opt of challenge.options) {
      if (typeof opt === 'string') parts.push(opt);
    }
  }
  if (Array.isArray(challenge.topics)) {
    for (const t of challenge.topics) {
      if (typeof t === 'string') parts.push(t);
    }
  }
  return parts.join(' ');
}

/**
 * Builds searchable text for a game realm (metadata + optional sample of safe challenges).
 */
export function gameSafetyText(game, sampleChallenges = []) {
  if (!game || typeof game !== 'object') return '';
  const parts = [
    game.title || '',
    game.realm || '',
    game.subject || '',
    game.desc || ''
  ];
  if (Array.isArray(sampleChallenges)) {
    for (const ch of sampleChallenges) {
      parts.push(challengeSafetyText(ch));
    }
  }
  return parts.join(' ');
}

/**
 * Checks whether a challenge is safe against parent avoidTopics using matchesAvoidTopic.
 */
export function isChallengeSafe(challenge, avoidTopics = []) {
  const expanded = expandBlockedTopics(avoidTopics);
  if (expanded.length === 0) return true;
  const text = challengeSafetyText(challenge);
  if (!text) return true;
  return !matchesAvoidTopic(text, expanded);
}

/**
 * Guaranteed-safe neutral fallback challenges per domain/mode/tier so strict
 * parent avoidTopics lists never leave a quiz or quick check empty.
 */
const NEUTRAL_QUIZ_FALLBACKS = Object.freeze({
  math: Object.freeze({
    easy: [
      { standard: 'K.CC.B.5', question: 'Count the blocks: 1, 2, 3. How many blocks?', options: ['2', '3', '4'], answer: 1, hint: 'Count slowly: 1, 2, 3!' },
      { standard: 'K.CC.A.3', question: 'Which number comes right after 4?', options: ['3', '5', '6'], answer: 1, hint: 'Count up: 1, 2, 3, 4, 5!' },
      { standard: 'K.OA.A.4', question: '5 + ? = 10. Which number makes 10?', options: ['4', '5', '6'], answer: 1, hint: '5 and 5 make 10!' }
    ],
    medium: [
      { standard: 'K.OA.A.4', question: '7 + ? = 10. Which number makes 10?', options: ['2', '3', '4'], answer: 1, hint: 'Count up from 7 to 10: 8, 9, 10 — that is 3!' },
      { standard: 'K.OA.A.5', question: 'What is 4 + 3?', options: ['6', '7', '8'], answer: 1, hint: 'Start at 4 and count up 3 more!' },
      { standard: 'K.CC.C.7', question: 'Which number is greater: 8 or 5?', options: ['5', '8', 'Same'], answer: 1, hint: '8 comes after 5 when you count!' }
    ],
    hard: [
      { standard: '2.OA.B.2', question: 'What is 9 + 6?', options: ['14', '15', '16'], answer: 1, hint: 'Make a ten: 9 + 1 = 10, then 5 more is 15!' },
      { standard: '2.NBT.A.1', question: 'In the number 340, how many hundreds are there?', options: ['4', '3', '0'], answer: 1, hint: 'Look at the first digit on the left — the hundreds place!' },
      { standard: '2.OA.C.4', question: '2 rows of 4 blocks make how many blocks?', options: ['6', '8', '10'], answer: 1, hint: 'Add 4 + 4 = 8!' }
    ]
  }),
  reading: Object.freeze({
    easy: [
      { standard: 'RF.K.1.d', question: "Which one is the letter 'A'?", options: ['B', 'A', 'C'], answer: 1, hint: 'A is the very first letter of the alphabet!' },
      { standard: 'RF.K.2.a', question: 'Which word rhymes with HAT?', options: ['Mat', 'Cup', 'Box'], answer: 0, hint: 'Hat and mat both end in -at!' },
      { standard: 'RF.K.3.c', question: "Find the word 'the'.", options: ['to', 'the', 'we'], answer: 1, hint: 'T-H-E spells the!' }
    ],
    medium: [
      { standard: 'RF.K.2.d', question: 'What is the FIRST sound in "MAT"?', options: ["'m' sound", "'a' sound", "'t' sound"], answer: 0, hint: 'M-m-mat starts with M!' },
      { standard: 'RF.K.3.b', question: 'Which word has the LONG a sound?', options: ['Cap', 'Cake', 'Map'], answer: 1, hint: 'Silent e makes the a say its name in cake!' },
      { standard: 'RF.K.2.a', question: 'Which word rhymes with TOP?', options: ['Mop', 'Cup', 'Hat'], answer: 0, hint: 'Top and mop both end in -op!' }
    ],
    hard: [
      { standard: 'RF.2.3.a', question: 'Which word has a LONG i sound?', options: ['Bit', 'Bite', 'Sit'], answer: 1, hint: 'Silent e makes the i say its name in bite!' },
      { standard: 'RF.2.3.d', question: 'What is the base word in "REPLAY"?', options: ['Re', 'Play', 'Lay'], answer: 1, hint: 'Remove the prefix re- to find the base word!' },
      { standard: 'RF.2.3.b', question: "Which word uses 'ee' to say long e?", options: ['Red', 'Seed', 'Bed'], answer: 1, hint: 'Double e says "eee" in seed!' }
    ]
  }),
  general: Object.freeze({
    easy: [
      { question: 'Which shape is round with no corners?', options: ['Circle', 'Square', 'Triangle'], answer: 0, hint: 'A circle goes smoothly all the way around!' },
      { question: 'What is a kind thing to say when someone helps you?', options: ["'Thank you!'", 'Say nothing', 'Walk away'], answer: 0, hint: 'Saying thank you shows kindness!' },
      { question: 'What number comes after 2?', options: ['3', '1', '5'], answer: 0, hint: 'Count up: 1, 2, 3!' }
    ],
    medium: [
      { question: 'How many sides does a square have?', options: ['4 Sides', '3 Sides', '5 Sides'], answer: 0, hint: 'A square has 4 equal straight sides!' },
      { question: 'What is 5 + 4?', options: ['9', '8', '10'], answer: 0, hint: 'Start at 5 and count up 4 more!' },
      { question: 'What helps you calm down when you have big feelings?', options: ['Take 3 slow breaths', 'Shout loudly', 'Throw something'], answer: 0, hint: 'Slow, steady breaths help your body relax!' }
    ],
    hard: [
      { question: 'How many sides does a pentagon have?', options: ['5 Sides', '6 Sides', '8 Sides'], answer: 0, hint: 'Penta- means five!' },
      { question: 'What is 12 + 8?', options: ['20', '18', '22'], answer: 0, hint: '2 + 8 makes 10, plus 10 more is 20!' },
      { question: 'What is a growth mindset?', options: ['Believing you can improve with practice', 'Giving up right away', 'Never making mistakes'], answer: 0, hint: 'Practice helps our brains grow stronger!' }
    ]
  })
});

const NEUTRAL_READ_ALONG_FALLBACKS = Object.freeze({
  easy: [
    { standard: 'RF.K.4', sentence: 'We go up.', question: 'Read this sentence out loud to {{companion}}!', options: [], answer: -1, hint: 'Point to each word and say it. Tap a word to hear {{companion}} say it!' },
    { standard: 'RF.K.4', sentence: 'I am big.', question: 'Read this sentence out loud to {{companion}}!', options: [], answer: -1, hint: 'Point to each word and say it. Tap a word to hear {{companion}} say it!' },
    { standard: 'RF.K.4', sentence: 'We like to play.', question: 'Read this sentence out loud to {{companion}}!', options: [], answer: -1, hint: 'Point to each word and say it. Tap a word to hear {{companion}} say it!' }
  ],
  medium: [
    { standard: 'RF.K.4', sentence: 'We can go to the park.', question: 'Read this sentence out loud to {{companion}}!', options: [], answer: -1, hint: 'Sound out the tricky words. Tap any word to hear it.' },
    { standard: 'RF.K.4', sentence: 'Can you help me find it?', question: 'Read this sentence out loud to {{companion}}!', options: [], answer: -1, hint: 'Sound out the tricky words. Tap any word to hear it.' },
    { standard: 'RF.K.4', sentence: 'He has a new blue hat.', question: 'Read this sentence out loud to {{companion}}!', options: [], answer: -1, hint: 'Sound out the tricky words. Tap any word to hear it.' }
  ],
  hard: [
    { standard: 'RF.2.4.b', sentence: 'Please keep your voice quiet in the library.', question: 'Read this sentence out loud to {{companion}}!', options: [], answer: -1, hint: 'Read it smoothly, like you are telling a story. Tap a word if you get stuck.' },
    { standard: 'RF.2.4.b', sentence: 'We can learn so much from reading books.', question: 'Read this sentence out loud to {{companion}}!', options: [], answer: -1, hint: 'Read it smoothly, like you are telling a story. Tap a word if you get stuck.' }
  ]
});

export function getNeutralFallbackChallenges({ domain = 'general', mode = '', tier = 'medium', standards = null } = {}) {
  const safeTier = ['easy', 'medium', 'hard'].includes(tier) ? tier : 'medium';
  let base;
  if (mode === 'read-along') {
    base = NEUTRAL_READ_ALONG_FALLBACKS[safeTier] || NEUTRAL_READ_ALONG_FALLBACKS.medium;
  } else {
    const domainPool = NEUTRAL_QUIZ_FALLBACKS[domain] || NEUTRAL_QUIZ_FALLBACKS.general;
    base = domainPool[safeTier] || domainPool.medium;
  }
  const preferredStd = Array.isArray(standards) && standards.length > 0 ? standards[0] : null;
  return base.map((item) => ({
    ...item,
    options: Array.isArray(item.options) ? [...item.options] : [],
    ...(preferredStd && item.standard && !standards.includes(item.standard) ? { standard: preferredStd } : {})
  }));
}

/**
 * Filters candidate challenges against parent avoidTopics.
 * Never mutates input arrays. If all candidates are filtered out, returns safe neutral
 * fallback challenges (also filtered against avoidTopics, with an ultimate neutral guarantee).
 */
export function filterSafeChallenges(challenges = [], avoidTopics = [], fallbackOptions = {}) {
  const list = Array.isArray(challenges) ? challenges : [];
  const expanded = expandBlockedTopics(avoidTopics);
  if (expanded.length === 0) return [...list];

  const safe = list.filter((item) => !matchesAvoidTopic(challengeSafetyText(item), expanded));
  if (safe.length > 0) return safe;

  const fallbackPool = Array.isArray(fallbackOptions.fallbackPool) && fallbackOptions.fallbackPool.length > 0
    ? fallbackOptions.fallbackPool
    : getNeutralFallbackChallenges(fallbackOptions);
  const safeFallback = fallbackPool.filter((item) => !matchesAvoidTopic(challengeSafetyText(item), expanded));
  if (safeFallback.length > 0) return safeFallback;

  // Ultimate guarantee: never return an empty challenge set
  return getNeutralFallbackChallenges({
    domain: 'math',
    mode: fallbackOptions.mode, // a read-along session must still get sentences, not math choices
    tier: fallbackOptions.tier || 'medium',
    standards: fallbackOptions.standards
  });
}

function matchesInterestKeyword(haystack, keyword) {
  if (!keyword || keyword.length < 2) return false;
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(haystack);
}

/**
 * Computes a non-negative interest affinity score for a text string, challenge, or game.
 * Used strictly as a non-destructive tie-breaker so mastery urgency is never overridden.
 */
export function scoreInterestAffinity(textOrItem, rawInterests = []) {
  const interests = sanitizeInterests(rawInterests);
  if (interests.length === 0) return 0;
  const haystack = (typeof textOrItem === 'string'
    ? textOrItem
    : challengeSafetyText(textOrItem)
  ).toLowerCase();
  if (!haystack.trim()) return 0;

  let score = 0;
  for (const raw of interests) {
    const term = raw.toLowerCase();
    const stem = term.length > 3 && term.endsWith('s') ? term.slice(0, -1) : term;
    const keywords = INTEREST_SYNONYMS[term] || INTEREST_SYNONYMS[stem] || [term, stem];
    if (keywords.some((kw) => matchesInterestKeyword(haystack, kw))) {
      score += 1;
    }
  }
  return score;
}

/**
 * Resolves unified offline personalization inputs for any learning game or Math Lab session.
 */
export function resolveOfflinePersonalization({
  hero = null,
  parentSettings = null,
  activePet = null,
  avoidTopics = null,
  store = null
} = {}) {
  const resolvedParentSettings = parentSettings || store?.getState?.()?.parentSettings || null;
  const base = resolveHeroPersonalization(hero, resolvedParentSettings);

  const rawBlocked = avoidTopics !== null && avoidTopics !== undefined
    ? avoidTopics
    : (typeof store?.getUnifiedBlockedTopics === 'function' ? store.getUnifiedBlockedTopics() : []);
  const normalizedBlocked = normalizeBlockedBookTopics(rawBlocked);

  const resolvedPet = activePet || (typeof store?.getActivePet === 'function' ? store.getActivePet() : null);
  const companion = getCompanionCopy(resolvedPet);

  return {
    ...base,
    avoidTopics: normalizedBlocked,
    activePet: resolvedPet,
    companion
  };
}

/**
 * Convenience helper to resolve offline personalization directly from store for a heroId.
 */
export function resolveOfflinePersonalizationFromStore(store, heroId = null) {
  const state = store?.getState?.() || {};
  const hid = heroId || state.selectedHero?.id || state.heroes?.[0]?.id || null;
  const hero = (state.selectedHero?.id === hid ? state.selectedHero : null)
    || (state.heroes || []).find((h) => h && h.id === hid)
    || state.selectedHero
    || {};

  let activePet = null;
  if (!hid || hid === state.selectedHero?.id) {
    activePet = typeof store?.getActivePet === 'function' ? store.getActivePet() : null;
  } else if (hero?.activePetId && typeof store?.getPetById === 'function') {
    activePet = store.getPetById(hero.activePetId);
  }
  if (!activePet && typeof store?.getActivePet === 'function') {
    activePet = store.getActivePet();
  }

  return resolveOfflinePersonalization({
    hero,
    parentSettings: state.parentSettings || null,
    activePet,
    store
  });
}

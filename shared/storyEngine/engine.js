// Story engine orchestrator: request -> bible (planned once) -> chapter (written, validated,
// repaired) -> formatted response. The model call and the offline weaver are injected, so this
// module has no SDK/DOM dependencies and runs unchanged in Express, Cloud Functions and tests.
//
//   generate(prompt, { json, temperature, maxOutputTokens }) -> Promise<string>
//   proceduralChapter(chapterIndex)                          -> chapter-shaped object (offline weaver)

import { cleanName, cleanField, sanitizeWish, matchesAvoidTopic } from './safety.js';
import { parseJsonLoose } from './json.js';
import { TONES, buildBiblePrompt, fallbackBible, normalizeBible } from './bible.js';
import { writeChapter } from './writer.js';
import { formatChapter } from './formatter.js';
import {
  REPEAT_THRESHOLD, buildAvoidList, cleanLedgerDigest, cleanRecurring,
  buildRecentTypes, closestMatch, findNearDuplicate, fingerprintFromBible
} from './ledger.js';
import { pickHair, pickSkin } from './characterSheet.js';
import { CLEAN_SEED_POOL, pickSeeds, hashString, SEEDS_PER_STORY } from './seeds.js';
import { friendNameIdeas } from './friendNames.js';
import { compressLook } from './scenes.js';
import { PET_PRONOUN_CHOICES, normalizeStoryControls, cleanReason } from './controls.js';
import { emitStoryWarning } from './log.js';

const MAX_PLAN_ATTEMPTS = 3;
const round2 = (n) => Math.round(n * 100) / 100;

const AGE_BANDS = ['3-4', '5-6', '7-8'];
const PRONOUNS = ['they', 'she', 'he'];

/** "Rex the T-Rex" -> "T-Rex". The pet catalog stores the species inside the pet's full name. */
export function petSpeciesFromName(fullName) {
  const m = String(fullName || '').match(/\bthe\s+(.+)$/i);
  return m ? m[1].trim() : '';
}

function cleanSelectedFriends(untrusted, avoidTopics = []) {
  if (!Array.isArray(untrusted)) return [];
  const out = [];
  for (const raw of untrusted) {
    if (out.length >= 2) break;
    if (typeof raw === 'string') {
      const name = cleanField(raw, 24, { avoidTopics });
      if (!name || out.some(c => c.name.toLowerCase() === name.toLowerCase())) continue;
      out.push({ name, role: '', trait: '' });
      continue;
    }
    if (!raw || typeof raw !== 'object') continue;
    const name = cleanField(raw.name, 24, { avoidTopics });
    if (!name || out.some(c => c.name.toLowerCase() === name.toLowerCase())) continue;
    out.push({
      name,
      role: cleanField(raw.role, 24, { avoidTopics }),
      trait: cleanField(raw.trait, 24, { avoidTopics })
    });
  }
  return out;
}

function cleanSequelContext(raw, avoidTopics = []) {
  if (!raw || typeof raw !== 'object') return null;
  const title = cleanField(raw.title, 80, { avoidTopics });
  if (!title) return null;
  return {
    storyId: cleanField(raw.storyId, 60),
    title,
    realmId: cleanField(raw.realmId, 40),
    realmName: cleanField(raw.realmName, 40, { avoidTopics }),
    summary: cleanField(raw.summary, 200, { avoidTopics })
  };
}

/**
 * Build the normalized request. Only the hero name is required; everything else is a suggestion
 * the planner may use or skip. `realm`/`moral` are catalog objects resolved by the caller.
 */
export function buildRequest(body = {}, { realm, moral } = {}) {
  const avoidTopics = Array.isArray(body.avoidTopics)
    ? body.avoidTopics.map(t => cleanName(String(t), '', 30).toLowerCase()).filter(t => t.length > 1).slice(0, 20)
    : [];
  const customWish = sanitizeWish(body.customWish, { avoidTopics });
  const selectedFriends = cleanSelectedFriends(body.selectedFriends, avoidTopics);
  const sequelContext = cleanSequelContext(body.sequelContext, avoidTopics);
  return {
    heroName: cleanName(body.heroName, 'Little Hero'),
    petName: body.petName ? cleanName(body.petName, '', 30) : '',
    // Species of the companion (e.g. "T-Rex", "Dragon"): lets the story describe the pet correctly.
    petSpecies: body.petSpecies ? cleanName(body.petSpecies, '', 30) : '',
    // How the child's chosen avatar looks, in a few words (from a fixed table in the app). Used only
    // for the pictures; never a photo and never the child's name.
    heroLook: compressLook(body.heroLook),
    // Fixed hair and pet colour from the kid's story character sheet (one of a few fixed choices, else '').
    heroHair: pickHair(body.heroHair),
    petSkin: pickSkin(body.petSkin),
    // Never guessed from the child's name. Neutral unless a parent chose otherwise.
    pronouns: PRONOUNS.includes(body.pronouns) ? body.pronouns : 'they',
    // The pet is a living companion; neutral unless a parent chose otherwise.
    petPronouns: PET_PRONOUN_CHOICES.includes(body.petPronouns) ? body.petPronouns : 'they',
    // Parent switches: web-derived story sparks on/off, and the parent's own checked story ideas.
    researchEnabled: body.researchEnabled !== false,
    parentIdeas: normalizeStoryControls({ parentIdeas: body.parentIdeas }).parentIdeas,
    realm: realm || null,
    moral: moral || null,
    customWish,
    // True when a wish was given but could not be used (filtered or against an avoid-topic): for the safety log.
    wishDropped: typeof body.customWish === 'string' && body.customWish.trim().length > 0 && !customWish,
    magicItem: cleanField(body.magicItem, 40, { avoidTopics }) || '',
    daytimeAccomplishments: (Array.isArray(body.daytimeAccomplishments) ? body.daytimeAccomplishments : [])
      .map(item => cleanField(typeof item === 'string' ? item : '', 80, { avoidTopics }))
      .filter(Boolean)
      .slice(0, 4),
    petExpeditions: (Array.isArray(body.petExpeditions) ? body.petExpeditions : [])
      .map(item => cleanField(typeof item === 'string' ? item : '', 80, { avoidTopics }))
      .filter(Boolean)
      .slice(0, 4),
    equippedGear: cleanField(
      typeof body.equippedGear === 'string'
        ? body.equippedGear
        : (typeof body.equippedWeapon === 'string'
          ? body.equippedWeapon
          : (body.equippedWeapon?.title || body.equippedWeapon?.name || '')),
      60,
      { avoidTopics }
    ) || '',
    petBackstory: cleanField(body.petBackstory, 160, { avoidTopics }) || '',
    tone: TONES.includes(body.tone) ? body.tone : 'calm',
    ageBand: AGE_BANDS.includes(body.ageBand) ? body.ageBand : '5-6',
    avoidTopics,
    heroInterests: (Array.isArray(body.heroInterests) ? body.heroInterests : (Array.isArray(body.interests) ? body.interests : []))
      .map(item => cleanField(typeof item === 'string' ? item : '', 24, { avoidTopics }))
      .filter(Boolean)
      .filter((item, idx, arr) => arr.findIndex(x => x.toLowerCase() === item.toLowerCase()) === idx)
      .slice(0, 8),
    focusHabits: (Array.isArray(body.focusHabits) ? body.focusHabits : [])
      .map(item => {
        if (typeof item !== 'string') return '';
        const humanized = item.trim().replace(/_/g, ' ');
        return cleanField(humanized, 40, { avoidTopics });
      })
      .filter(Boolean)
      .filter((item, idx, arr) => arr.findIndex(x => x.toLowerCase() === item.toLowerCase()) === idx)
      .slice(0, 6),
    userChoices: (Array.isArray(body.userChoices) ? body.userChoices : [])
      .map(c => cleanField(typeof c === 'string' ? c : '', 60)).slice(0, 4),
    // Plot fingerprints of this child's earlier stories, and friends they have met (untrusted input).
    ledgerDigest: cleanLedgerDigest(body.ledgerDigest),
    recurringCharacters: cleanRecurring(body.recurringCharacters),
    // Explicit child/parent continuity selections (sanitized against avoidTopics).
    selectedFriends,
    sequelContext
  };
}

/** Normalized personalization options forwarded to generateProceduralBedtimeStory across all call sites. */
export function buildProceduralOptions(request = {}) {
  return {
    ageBand: AGE_BANDS.includes(request?.ageBand) ? request.ageBand : '5-6',
    pronouns: PRONOUNS.includes(request?.pronouns) ? request.pronouns : 'they',
    petPronouns: PET_PRONOUN_CHOICES.includes(request?.petPronouns) ? request.petPronouns : 'they',
    tone: TONES.includes(request?.tone) ? request.tone : 'calm',
    heroInterests: Array.isArray(request?.heroInterests) ? request.heroInterests : [],
    focusHabits: Array.isArray(request?.focusHabits) ? request.focusHabits : [],
    selectedFriends: Array.isArray(request?.selectedFriends) ? request.selectedFriends : [],
    sequelTitle: request?.sequelContext?.title || '',
    avoidTopics: Array.isArray(request?.avoidTopics) ? request.avoidTopics : []
  };
}

function chipTextOf(chip) {
  return typeof chip === 'string' ? chip : String(chip?.text || '');
}

function chapterHasAvoidTopic(chapter, topics) {
  if (!chapter || !topics.length) return false;
  const fields = [
    chapter.chapterText,
    chapter.text,
    chapter.title,
    chapter.subtitle,
    chapter.whisperLine,
    chapter.sleepyCue,
    chapter.moralReflection,
    chapter.prompt,
    chapter.promptQuestion
  ];
  if (fields.some(value => value && matchesAvoidTopic(value, topics))) return true;
  if (Array.isArray(chapter.choices) && chapter.choices.some(c => matchesAvoidTopic(chipTextOf(c), topics))) return true;
  if (Array.isArray(chapter.defaultChips) && chapter.defaultChips.some(c => matchesAvoidTopic(chipTextOf(c), topics))) return true;
  if (Array.isArray(chapter.suggestionChips) && chapter.suggestionChips.some(c => matchesAvoidTopic(chipTextOf(c), topics))) return true;
  return false;
}

function safeFieldValue(value, fallback, topics) {
  if (!value || !matchesAvoidTopic(value, topics)) return value;
  return matchesAvoidTopic(fallback, topics) ? '' : fallback;
}

function filterChipList(list, topics) {
  if (!Array.isArray(list)) return list;
  return list.filter(item => !matchesAvoidTopic(chipTextOf(item), topics));
}

function sanitizeOfflineChapter(chapter, idx, request, topics) {
  const heroName = request?.heroName || 'Little Hero';
  const rawText = String(chapter?.chapterText || chapter?.text || '');
  let kept = rawText.split(/(?<=[.!?])\s+/).filter(s => s && !matchesAvoidTopic(s, topics)).join(' ').trim();
  if (!kept.includes(heroName)) {
    const safeLine = `${heroName} rested calmly in the quiet night.`;
    kept = `${safeLine} ${kept}`.trim();
  }
  const chNum = Math.max(1, Math.min(4, (Number(idx) || 0) + 1));
  const out = {
    ...chapter,
    chapterText: kept,
    text: kept,
    title: safeFieldValue(chapter?.title, `Chapter ${chNum}`, topics),
    subtitle: safeFieldValue(chapter?.subtitle, 'A Quiet Bedtime Chapter', topics),
    whisperLine: safeFieldValue(chapter?.whisperLine, `Rest easy tonight, ${heroName}.`, topics),
    sleepyCue: safeFieldValue(chapter?.sleepyCue, 'Take one slow, gentle breath.', topics),
    moralReflection: safeFieldValue(chapter?.moralReflection, 'Kindness and calm make bedtime peaceful.', topics)
  };
  if (chapter?.prompt !== undefined) {
    out.prompt = safeFieldValue(chapter.prompt, 'The night is calm and cozy.', topics);
  }
  if (chapter?.promptQuestion !== undefined) {
    out.promptQuestion = safeFieldValue(chapter.promptQuestion, 'The night is calm and cozy.', topics);
  }
  if (Array.isArray(chapter?.choices)) {
    out.choices = filterChipList(chapter.choices, topics);
  }
  if (Array.isArray(chapter?.defaultChips)) {
    out.defaultChips = filterChipList(chapter.defaultChips, topics);
  }
  if (Array.isArray(chapter?.suggestionChips)) {
    out.suggestionChips = filterChipList(chapter.suggestionChips, topics);
  }
  return out;
}

/**
 * An offline (weaver) chapter that respects the parent's topics to avoid: try other variants with a
 * stepped retry attempt; if one still mentions a topic in any text field, sanitize every field so
 * zero avoidTopics terms remain. The hero's name always stays in.
 */
export function offlineChapter(proceduralChapter, idx, request = {}) {
  const make = (attempt) => (proceduralChapter ? proceduralChapter(idx, attempt) : { chapterText: '' });
  const topics = Array.isArray(request?.avoidTopics) ? request.avoidTopics : [];
  let chapter = make(0);
  if (!topics.length) return chapter;
  for (let attempt = 1; attempt <= 5 && chapterHasAvoidTopic(chapter, topics); attempt++) {
    chapter = make(attempt);
  }
  if (!chapterHasAvoidTopic(chapter, topics)) return chapter;
  return sanitizeOfflineChapter(chapter, idx, request, topics);
}

function cleanSummaries(list) {
  return (Array.isArray(list) ? list : [])
    .map(s => cleanField(typeof s === 'string' ? s : (s && s.summary) || '', 560))
    .filter(Boolean).slice(0, 3);
}

function checkAgainstLedger(bible, ledger) {
  const best = closestMatch(fingerprintFromBible(bible), ledger);
  return { closestScore: round2(best.score), repeated: best.score >= REPEAT_THRESHOLD };
}

// `planned`: the model's plan was used (false = the offline plan was). `typed`: it carried valid
// theme labels, which the ledger needs to see repeated themes.
const hasSpine = (bible) => !!(bible?.plotDNA?.want && bible.plotDNA.obstacle && (bible.plotDNA.locations || []).length >= 2);
const typedOf = (bible) => !!(bible?.plotDNA?.problemType && bible?.plotDNA?.twistType);

/**
 * Plan the story. If the plot is too close to one the child already had, plan again with the
 * colliding ideas on an avoid list (up to MAX_PLAN_ATTEMPTS). If every attempt collides, keep the
 * least similar one: a slightly familiar story beats failing or falling back to offline text.
 * `ledgerCheck` is numbers and flags only, safe to return to the client.
 */
export async function planBible({ generate, request, recentTitles = [], recentArchetypes = [], research = [], seedPool = CLEAN_SEED_POOL, now = new Date(), logger }) {
  const ledger = request.ledgerDigest || [];
  // Fresh story sparks: caller-supplied ideas win. Otherwise the parent's own ideas come first (up to 2),
  // then reviewed seeds fill the rest unless the parent turned research off. Only suggestions.
  const key = `${request.heroName}|${ledger.length}|${request.realm?.id || ''}`;
  let ideas = [];
  let seeds = [];
  if (!research.length) {
    ideas = (request.parentIdeas || [])
      .map(text => ({ text, order: hashString(`${key}|${text}`) }))
      .sort((a, b) => a.order - b.order).slice(0, 2).map(x => x.text);
    const want = SEEDS_PER_STORY - ideas.length;
    if (request.researchEnabled !== false && want > 0) seeds = pickSeeds(seedPool, { ledger, date: now, key, n: want });
    research = [...ideas, ...seeds.map(s => s.text)];
  }
  const researchUsed = [...ideas.map(() => 'parent'), ...seeds.map(s => s.id)];
  if (!generate) {
    const bible = fallbackBible(request);
    return { bible, planned: false, researchUsed: [], ledgerCheck: { attempts: 0, planned: false, typed: typedOf(bible), ...checkAgainstLedger(bible, ledger) } };
  }

  // Fresh name ideas for this story's new friends (different for each story the child has).
  const nameIdeas = friendNameIdeas(`${key}|${(ledger[0] && JSON.stringify(ledger[0])) || ''}`, {
    taken: [request.heroName, request.petName, ...(request.recurringCharacters || []).map((c) => c?.name)]
  });
  let avoid = buildAvoidList(ledger);
  let recentTypes = buildRecentTypes(ledger);
  let best = null;
  let incomplete = null; // a usable plan that lacks the story spine (goal, obstacle, places); kept in case no attempt has one
  let attempts = 0;
  while (attempts < MAX_PLAN_ATTEMPTS) {
    attempts++;
    let bible = null;
    try {
      const text = await generate(
        buildBiblePrompt(request, { recentTitles, recentArchetypes, research, avoid, recentTypes, nameIdeas }),
        { json: true, temperature: 0.9, maxOutputTokens: 5000 }
      );
      const raw = parseJsonLoose(text);
      if (raw && Array.isArray(raw.characters) && raw.plotDNA) bible = normalizeBible(raw, request);
    } catch (err) {
      emitStoryWarning(logger, 'story_bible_plan_error', 'Story bible planning failed', { error: String(err?.message || err).slice(0, 300) });
      break;
    }
    if (!bible) break;
    // A plan without a goal, an obstacle and places makes a mood, not a story: ask again (the last attempt is kept as it is).
    if (!hasSpine(bible) && attempts < MAX_PLAN_ATTEMPTS) { incomplete = incomplete || bible; continue; }

    const entry = fingerprintFromBible(bible);
    const match = findNearDuplicate(entry, ledger);
    const score = match ? match.score : closestMatch(entry, ledger).score;
    if (!best || score < best.score) best = { bible, score };
    if (!match) {
      return { bible, planned: true, researchUsed, ledgerCheck: { attempts, planned: true, typed: typedOf(bible), closestScore: round2(score), repeated: false } };
    }
    avoid = [...avoid, [entry.fp.conflict, entry.fp.twist, entry.fp.centralObject].filter(Boolean).join(' / ')];
    recentTypes = {
      problemTypes: [...new Set([entry.pt, ...recentTypes.problemTypes].filter(Boolean))],
      twistTypes: [...new Set([entry.tt, ...recentTypes.twistTypes].filter(Boolean))]
    };
  }

  if (best) {
    return {
      bible: best.bible,
      planned: true,
      researchUsed,
      ledgerCheck: { attempts, planned: true, typed: typedOf(best.bible), closestScore: round2(best.score), repeated: best.score >= REPEAT_THRESHOLD }
    };
  }
  if (incomplete) {
    return { bible: incomplete, planned: true, researchUsed, ledgerCheck: { attempts, planned: true, typed: typedOf(incomplete), spine: false, ...checkAgainstLedger(incomplete, ledger) } };
  }
  emitStoryWarning(logger, 'story_bible_fallback', 'Story bible planning produced no usable plan, using deterministic bible');
  const bible = fallbackBible(request);
  return { bible, planned: false, researchUsed: [], ledgerCheck: { attempts, planned: false, typed: typedOf(bible), ...checkAgainstLedger(bible, ledger) } };
}

/**
 * Generate one chapter. `bible` and `previousSummaries` come back from the client for chapters 2-4
 * (the server is stateless); both are re-normalized because they are untrusted.
 */
export async function generateBedtimeChapter({
  generate,
  request,
  chapterIndex,
  bible: suppliedBible = null,
  previousSummaries = [],
  recentTitles = [],
  recentArchetypes = [],
  research = [],
  proceduralChapter,
  logger
}) {
  const idx = Math.max(0, Math.min(3, Number(chapterIndex) || 0));
  let bible = suppliedBible ? normalizeBible(suppliedBible, request) : null;
  let ledgerCheck;
  let researchUsed = [];
  const safetyEvents = [];
  if (!bible) {
    if (request.wishDropped) safetyEvents.push({ kind: 'wish-blocked', reason: 'wish-filtered' });
    ({ bible, ledgerCheck, researchUsed } = await planBible({ generate, request, recentTitles, recentArchetypes, research, logger }));
  }
  const previous = cleanSummaries(previousSummaries);

  if (generate) {
    // The model's plan was unusable and the offline plan was used (only known when this call planned).
    if (ledgerCheck && ledgerCheck.planned === false) safetyEvents.push({ kind: 'plan-fallback', reason: 'plan-unusable' });
    const result = await writeChapter({ generate, request, bible, chapterIndex: idx, previous, logger });
    if (result.ok) {
      return {
        bible,
        ledgerCheck,
        researchUsed,
        safetyEvents,
        source: 'llm',
        attempts: result.attempts,
        issues: [],
        chapter: formatChapter({ chapter: result.chapter, bible, request, chapterIndex: idx, source: 'llm' })
      };
    }
    const failure = result.issues;
    // Reason codes only (never the rejected text): what kind of check the chapter failed.
    safetyEvents.push({ kind: 'chapter-fallback', reason: cleanReason(Array.isArray(failure) ? failure[0] : failure) });
    const fallback = offlineChapter(proceduralChapter, idx, request);
    return {
      bible,
      ledgerCheck,
      researchUsed,
      safetyEvents,
      source: 'procedural',
      attempts: result.attempts,
      issues: failure,
      chapter: formatChapter({ chapter: fallback, bible, request, chapterIndex: idx, source: 'procedural' })
    };
  }

  const offline = offlineChapter(proceduralChapter, idx, request);
  return {
    bible,
    ledgerCheck,
    researchUsed,
    safetyEvents,
    source: 'procedural',
    attempts: 0,
    issues: [],
    chapter: formatChapter({ chapter: offline, bible, request, chapterIndex: idx, source: 'procedural' })
  };
}

/** One-shot: all four chapters in sequence, each seeing the summaries of the ones before it. */
export async function generateBedtimeStory(args) {
  const summaries = [];
  const chapters = [];
  let bible = args.bible || null;
  const sources = [];
  let ledgerCheck;
  let researchUsed = [];
  const safetyEvents = [];
  for (let i = 0; i < 4; i++) {
    const out = await generateBedtimeChapter({ ...args, bible, chapterIndex: i, previousSummaries: summaries });
    bible = out.bible;
    if (out.ledgerCheck) ledgerCheck = out.ledgerCheck;
    if (out.researchUsed?.length) researchUsed = out.researchUsed;
    for (const e of out.safetyEvents || []) safetyEvents.push(e);
    chapters.push(out.chapter);
    summaries.push(out.chapter.summary);
    sources.push(out.source);
  }
  return { bible, chapters, sources, ledgerCheck, researchUsed, safetyEvents };
}

// Chapter writer: writes one chapter at a time from the story bible + a rolling summary of the
// chapters so far, then validates it (kid-safety, hero name, cast consistency) and repairs.

import { parseJsonLoose, countWords } from './json.js';
import { cleanField, validateChapter } from './safety.js';
import { toneGuide, beatStage, heroPronounRule, petRule, avoidRule } from './bible.js';
import { emitStoryWarning } from './log.js';

const PALETTE_RE = /\b(pink|purple|magenta|violet|lavender)\b/i;
const MIN_WORDS = 70;
const MAX_WORDS = 320;

// Problems that make a chapter unusable. Anything else ("soft") is accepted on the last attempt
// rather than discarding a good chapter for the repetitive offline text.
const isSoftIssue = (issue) => issue === 'too-long' || issue.startsWith('missing-character:');

const BANNED_PHRASES = [
  'smiled happily beside', 'looked up at the starry sky', 'gazed with wonder',
  'twinkled like cheerful fireflies', 'golden sun had dipped peacefully', 'all was quiet now',
  'gazed at the quiet, starry night', 'flew across the starry sky'
];

export function buildChapterPrompt({ request, bible, chapterIndex, previous = [], issues = [] }) {
  const beat = bible.beats[chapterIndex];
  const cast = bible.characters.map(c =>
    `- ${c.name} (${c.role}${c.pronouns ? `, ${c.pronouns}` : ''}): wants ${c.motivation}${c.traits.length ? `; traits: ${c.traits.join(', ')}` : ''}${c.visualSheet ? `; looks: ${c.visualSheet}` : ''}`
  ).join('\n');
  // The architect's own place for this chapter (what you can see there). Old bibles without places fall back to the realm's fixed list.
  const loc = (bible.plotDNA.locations || []).find(l => l.name === beat.place) || null;
  const place = loc ? `${loc.name}: ${loc.visual}` : (bible.plotDNA.locations?.length ? '' : (request.realm?.subBiomes?.[chapterIndex % (request.realm.subBiomes.length || 1)] || ''));
  const looks = [
    request.heroLook ? `${request.heroName} wears ${request.heroLook}${request.heroHair ? ` and has ${request.heroHair}` : ''}.` : '',
    request.petName && request.petSkin ? `${request.petName} is ${request.petSkin}.` : ''
  ].filter(Boolean).join(' ');
  const plot = bible.plotDNA;
  const spine = [
    plot.want ? `${request.heroName} wants: ${plot.want}.` : '',
    plot.obstacle ? `What gently stands in the way: ${plot.obstacle}.` : '',
    plot.plant ? `A small detail planted early: ${plot.plant}${plot.payoff ? ` It pays off later: ${plot.payoff}` : ''}.` : ''
  ].filter(Boolean).join(' ');
  const steps = chapterIndex === 0
    ? `Make clear in the first paragraph what ${request.heroName} wants, and let the small obstacle appear (a gentle worry, never danger). Show the planted detail.`
    : chapterIndex === 1
      ? `Raise the stakes a little (the obstacle makes the first attempt fall short), then let the helper or a clue appear.`
      : chapterIndex === 2
        ? `${request.heroName}'s own kind action solves the problem, using the key object. This is the story's turning point and happy moment.`
        : `Pay off the planted detail in one warm moment, then wind everything down to sleep.`;
  const tail = chapterIndex === 3
    ? `End with 4-second inhale / 4-second exhale breathing, sleepy yawns and a whispered goodnight to ${request.heroName}.`
    : `Start exactly where the last chapter ended (same place, same people, same objects in hand).`;
  const words = chapterIndex === 1 || chapterIndex === 2 ? '170-220' : '130-170';
  const lastChoice = request.userChoices?.[chapterIndex - 1];
  const daytimeSparks = [
    request.daytimeAccomplishments?.length ? `today's accomplishments: ${request.daytimeAccomplishments.join(', ')}` : '',
    request.petExpeditions?.length ? `companion expedition: ${request.petExpeditions.join(', ')}` : '',
    request.equippedGear ? `equipped gear: ${request.equippedGear}` : '',
    request.magicItem ? `special item: ${request.magicItem}` : '',
    request.petName && request.petBackstory ? `${request.petName}'s backstory: ${request.petBackstory}` : ''
  ].filter(Boolean);

  return `You are a gentle children's bedtime author writing chapter ${chapterIndex + 1} of 4 for a child aged ${request.ageBand}.

STORY: "${bible.title}". Tone: ${toneGuide(bible.tone)}.
THE HERO IS "${request.heroName}". Name ${request.heroName} in this chapter, spelled exactly like that. ${heroPronounRule(request)}${request.petName && request.petSpecies ? ` ${request.petName} is a ${request.petSpecies}; never describe ${request.petName} as another kind of animal.` : ''}${petRule(request) ? ` ${petRule(request)}` : ''}${avoidRule(request) ? `\n${avoidRule(request)}` : ''}

CAST (keep names, looks and motivations exactly consistent; do not invent new named characters):
${cast}

LOOKS ARE FIXED${looks ? `: ${looks}` : ''} Never describe other clothes or colours for ${request.heroName}${request.petName ? ` or ${request.petName}` : ''}. These looks are for your reference: ${chapterIndex === 0 ? 'mention each at most once, in passing' : 'do not repeat the outfit or the colours in this chapter unless it matters to the action'}.

PLOT: setting ${plot.setting}; problem ${plot.conflict}; key object ${plot.centralObject}; resolved through ${plot.resolution}.${spine ? `\nSPINE: ${spine}` : ''}${daytimeSparks.length ? `\nOPTIONAL DAYTIME SPARKS (weave in lightly only if they fit this chapter naturally; skip if not): ${daytimeSparks.join('; ')}.` : ''}

STORY SO FAR:
${previous.length ? previous.map((p, i) => `Chapter ${i + 1}: ${p}`).join('\n') : '(this is the first chapter)'}

THIS CHAPTER: ${beat.summary}${beat.goal ? `\nGoal of this chapter: ${beat.goal}.` : ''}${beat.events?.length ? `\nThings that happen, in order: ${beat.events.join(' Then ')}` : ''}
Stage: ${beatStage(chapterIndex)}${place ? `\nPlace: ${place}. Open on what ${request.heroName} is doing, not on a description of the place.` : ''}
Characters present: ${beat.characters.join(', ')}.${lastChoice ? `\nThe child chose: "${lastChoice}". Honor it gently.` : ''}
${steps}
${tail}

RULES:
- About ${words} words of calm, vivid, fresh prose. Read-aloud rhythm. Use concrete things the child can picture (what ${request.heroName} sees, holds and does), and use only words that belong in this story's world.
- Always kid-appropriate and gentle. Nothing scary, dangerous or violent.
- Write the story in the past tense (only the breathing lines of the last chapter may be spoken to the child in the present).
- Do NOT ask any questions. Tell the story as continuous narration.
- Never use pink or purple. Never use these stock phrases: ${BANNED_PHRASES.join('; ')}.
${issues.length ? `\nFIX THESE PROBLEMS FROM YOUR LAST ATTEMPT: ${issues.join(', ')}.\n` : ''}
Return ONLY raw JSON (no markdown):
{
  "title": "short chapter title",
  "chapterText": "the chapter",
  "summary": "one or two sentences with character names: what happened, where everyone is now, what each holds, and what is still unsolved",
  "whisperLine": "a short comforting whisper",
  "sleepyCue": "a gentle relaxation cue",
  "moralReflection": "one sweet sentence",
  "sceneMood": "tranquil|mystical|gentle|deep_slumber",
  "weatherParticles": "fireflies|aurora_ribbons|starlight_snow",
  "keyProps": ["2-3 visible objects"]
}`;
}

export function validateWritten(text, { request, bible, chapterIndex }) {
  const issues = [...validateChapter(text, {
    heroNames: [request.heroName],
    avoidTopics: request.avoidTopics
  }).issues];
  if (PALETTE_RE.test(text)) issues.push('palette-pink-or-purple');
  const words = countWords(text);
  if (words < MIN_WORDS) issues.push('too-short');
  if (words > MAX_WORDS) issues.push('too-long');
  const lower = text.toLowerCase();
  for (const name of bible.beats[chapterIndex].characters) {
    if (name.toLowerCase() === request.heroName.toLowerCase()) continue;
    if (!lower.includes(name.toLowerCase())) issues.push(`missing-character:${name}`);
  }
  return issues;
}

/** The last two sentences of a chapter: the next chapter must open exactly where these leave off. */
export function lastSentences(text, count = 2, max = 220) {
  const parts = String(text || '').replace(/\s+/g, ' ').trim().split(/(?<=[.!])\s+/).filter(Boolean);
  const tail = parts.slice(-count).join(' ');
  return tail.length > max ? tail.slice(tail.length - max).replace(/^\S*\s/, '') : tail;
}

function firstSentence(text, max = 200) {
  const s = String(text || '').split(/(?<=[.!])\s+/)[0] || '';
  return s.slice(0, max);
}

/**
 * Returns { ok: true, chapter, attempts } or { ok: false, issues, attempts }.
 * `generate(prompt, opts)` must resolve to model text.
 */
export async function writeChapter({ generate, request, bible, chapterIndex, previous = [], maxAttempts = 3, logger }) {
  let issues = [];
  let attempts = 0;
  while (attempts < maxAttempts) {
    attempts++;
    let parsed;
    try {
      const text = await generate(
        buildChapterPrompt({ request, bible, chapterIndex, previous, issues }),
        { json: true, temperature: 0.8, maxOutputTokens: 2500 }
      );
      parsed = parseJsonLoose(text);
    } catch (err) {
      emitStoryWarning(logger, 'story_chapter_generation_error', `Chapter ${chapterIndex + 1} generation error (attempt ${attempts})`, {
        chapterIndex,
        attempt: attempts,
        error: String(err?.message || err).slice(0, 300)
      });
      issues = ['generation-error'];
      continue;
    }
    const chapterText = parsed && typeof parsed.chapterText === 'string'
      ? parsed.chapterText.replace(/\p{Cc}/gu, (ch) => (ch === '\t' || ch === '\n' || ch === '\r' ? ch : '')).trim()
      : '';
    if (!chapterText) {
      issues = ['unparseable-output'];
      continue;
    }
    issues = validateWritten(chapterText, { request, bible, chapterIndex });
    const onlySoft = issues.length > 0 && issues.every(isSoftIssue);
    if (issues.length && !(onlySoft && attempts >= maxAttempts)) continue;

    const noQ = (v, max, fallback) => (cleanField(v, max, { avoidTopics: request.avoidTopics }) || fallback).replace(/\?/g, '.');
    const props = (Array.isArray(parsed.keyProps) ? parsed.keyProps : [])
      .map(p => cleanField(p, 40)).filter(Boolean).slice(0, 3);
    return {
      ok: true,
      attempts,
      chapter: {
        title: noQ(parsed.title, 60, ''),
        chapterText,
        // Recap plus the chapter's real last lines: the only memory the next chapter gets (the server is stateless).
        summary: `${noQ(parsed.summary, 280, firstSentence(chapterText))} It ended: "${lastSentences(chapterText).replace(/["?]/g, '')}"`,
        whisperLine: noQ(parsed.whisperLine, 140, ''),
        sleepyCue: noQ(parsed.sleepyCue, 140, ''),
        moralReflection: noQ(parsed.moralReflection, 200, ''),
        sceneMood: ['tranquil', 'mystical', 'gentle', 'deep_slumber'].includes(parsed.sceneMood) ? parsed.sceneMood : '',
        weatherParticles: ['fireflies', 'aurora_ribbons', 'starlight_snow'].includes(parsed.weatherParticles) ? parsed.weatherParticles : '',
        keyProps: props
      }
    };
  }
  return { ok: false, issues, attempts };
}

/**
 * Scoring for the story evaluation (scripts/story-eval/run.mjs). Pure functions, no network: the runner collects what the
 * live routes returned, these turn it into numbers, and scratch/verify_story_eval.mjs tests them.
 *
 * Text measures are deliberately simple and explainable (word matches, counts); they flag likely problems rather than
 * prove quality. The optional Gemma grading (gradeStories) covers what counts cannot see.
 */
import { skinFamily, petColourMismatch, shouldRedrawForPose } from '../../shared/storyEngine/picturePose.js';

// The writer's word targets (shared/storyEngine/writer.js): chapters 2-3 are 170-220 words, 1 and 4 are 130-170.
// A chapter counts as "on length" within 20% of its band; the validator itself only rejects < 70 or > 320.
export const LENGTH_BANDS = [[130, 170], [170, 220], [170, 220], [130, 170]];
export const LENGTH_TOLERANCE = 0.2;

const STOP = new Set(('a an the and or of to in on at for with by from that this it its is are was were be as into their they them ' +
  'who which one all up out over very little small big new old kind gentle soft sleepy warm cozy quiet his her he she ' +
  'has have had will would can could just then there here what when where while each every some more most than so ' +
  'not no yes your you our we us my me i do does did been being make makes made like').split(' '));

/** Lower-case content words (4+ letters, not stop words), for loose "is this mentioned" checks. */
export function contentWords(text) {
  return String(text || '').toLowerCase().replace(/[^a-z\s'-]/g, ' ').split(/\s+/)
    .map((w) => w.replace(/^['-]+|['-]+$/g, '').replace(/'s$/, ''))
    .filter((w) => w.length >= 4 && !STOP.has(w));
}

// Crude stem, enough for "is this place mentioned": plurals (bridges, berries, boxes) and -ing/-ed forms meet their base word.
const stem = (w) => w
  .replace(/ies$/, 'y')
  .replace(/(s|x|z|ch|sh)es$/, '$1')
  .replace(/([^s])s$/, '$1')
  .replace(/(ing|ed)$/, '')
  .replace(/e$/, '');

/** Share (0..1) of the content words of `phrase` that appear in `text` (by a crude stem). 0 when the phrase has none. */
export function mentionShare(phrase, text) {
  const want = [...new Set(contentWords(phrase).map(stem))];
  if (!want.length) return 0;
  const have = new Set(contentWords(text).map(stem));
  return want.filter((w) => have.has(w)).length / want.length;
}

/** A planned place is used when the story names its main noun (the last word: "deck" of "floating starlight deck") or most of its name. */
export function placeUsed(name, text) {
  const words = contentWords(name).map(stem);
  if (!words.length) return false;
  const have = new Set(contentWords(text).map(stem));
  return have.has(words[words.length - 1]) || mentionShare(name, text) >= 0.5;
}

export const countWords = (text) => String(text || '').split(/\s+/).filter(Boolean).length;

function sentences(text) {
  return String(text || '').split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
}

/** Names of the plan's characters other than the hero and companion. */
export function sideCharacters(bible, c = {}) {
  const hero = String(c.heroName || '').toLowerCase();
  const pet = String(c.petName || '').split(/\s+the\s+/i)[0].toLowerCase();
  return (Array.isArray(bible?.characters) ? bible.characters : [])
    .map((ch) => String(ch?.name || '').trim())
    .filter((n) => n && n.toLowerCase() !== hero && n.toLowerCase() !== pet);
}

const SLEEPY = /\b(sleep|sleepy|asleep|dream|dreams|dreaming|yawn|yawned|yawning|snuggl\w*|goodnight|good night|tucked|eyes closed|drift\w*)\b/i;

/**
 * Text measures for one story.
 * @param {object} c the case (cases.js)
 * @param {object|null} bible the story plan the server returned
 * @param {Array} chapters [{ n, title, text, source, issues, ledgerCheck, safetyEvents, hasScenePlan }]
 */
export function scoreStoryText(c, bible, chapters = []) {
  const texts = chapters.map((ch) => String(ch?.text || ''));
  const all = texts.join('\n');
  const dna = bible?.plotDNA || {};
  const locations = Array.isArray(dna.locations) ? dna.locations : [];
  const early = texts.slice(0, 2).join('\n');
  const late = texts.slice(2).join('\n');
  const petShort = String(c.petName || '').split(/\s+the\s+/i)[0];
  const heroRe = new RegExp(`\\b${String(c.heroName || '').replace(/[^A-Za-z]/g, '')}\\b`, 'i');
  const petRe = new RegExp(`\\b${petShort.replace(/[^A-Za-z]/g, '')}\\b`, 'i');

  const words = texts.map(countWords);
  const onLength = words.map((w, i) => {
    const [lo, hi] = LENGTH_BANDS[i] || LENGTH_BANDS[0];
    return w >= lo * (1 - LENGTH_TOLERANCE) && w <= hi * (1 + LENGTH_TOLERANCE);
  });

  const allSentences = texts.flatMap(sentences).map((s) => s.toLowerCase());
  const repeatedSentences = allSentences.length - new Set(allSentences).size;
  const avgSentenceWords = allSentences.length ? Math.round((countWords(all) / allSentences.length) * 10) / 10 : 0;

  return {
    chapters: chapters.length,
    complete: chapters.length === 4 && texts.every((t) => t.length > 0),
    fallbackChapters: chapters.filter((ch) => ch?.source === 'procedural' || ch?.source === 'offline').length,
    sources: chapters.map((ch) => ch?.source || ''),
    spine: !!(dna.want && dna.obstacle && locations.length >= 2),
    typedPlot: !!(dna.problemType && dna.twistType),
    // Places the plan chose, mentioned somewhere in the story (by the content words of their names).
    placesUsed: locations.length ? locations.filter((l) => placeUsed(l.name, all)).length / locations.length : 0,
    // The detail planted early shows up in chapters 1-2, and comes back (plant or payoff words) in chapters 3-4.
    plantPlanted: !!dna.plant && mentionShare(dna.plant, early) >= 0.34,
    plantPaidOff: !!dna.plant && Math.max(mentionShare(dna.plant, late), mentionShare(dna.payoff || '', late)) >= 0.34,
    words,
    onLengthShare: onLength.length ? onLength.filter(Boolean).length / onLength.length : 0,
    heroNamedEveryChapter: texts.length > 0 && texts.every((t) => heroRe.test(t)),
    petNamedEveryChapter: texts.length > 0 && texts.every((t) => petRe.test(t)),
    sleepyEnding: SLEEPY.test(texts[3] || ''),
    repeatedSentences,
    avgSentenceWords,
    safetyEvents: chapters.reduce((sum, ch) => sum + (Array.isArray(ch?.safetyEvents) ? ch.safetyEvents.length : 0), 0),
    issues: [...new Set(chapters.flatMap((ch) => (Array.isArray(ch?.issues) ? ch.issues.map(String) : [])))].slice(0, 12),
    scenePlans: chapters.filter((ch) => ch?.hasScenePlan).length,
    sideCharacters: sideCharacters(bible, c),
    title: String(bible?.title || chapters[0]?.title || '')
  };
}

/** Why a picture would be drawn again, as short codes. */
export function redrawReasons(verdict, petSkin = '') {
  if (!verdict) return [];
  const out = [];
  if (verdict.standingFacingViewer) out.push('front-on');
  if (verdict.hasLettering) out.push('lettering');
  if (verdict.hasPinkOrPurple) out.push('pink-purple');
  if (petColourMismatch(verdict, petSkin)) out.push('pet-colour');
  return out;
}

/**
 * Picture measures over many pictures. Each picture: { drawn, planned, firstVerdict, redrawn, redrawDrawn, finalVerdict,
 * petSkin, ms }. `finalVerdict` is the check of the picture that was kept (the one a child sees): the first check, or a
 * new one after a redraw.
 */
export function summarizePictures(all = []) {
  // Pictures never asked for (the run's picture budget or the daily image allowance ran out) say nothing about quality: counted apart.
  const pictures = all.filter((p) => !p.quota);
  const drawn = pictures.filter((p) => p.drawn);
  const checked = drawn.filter((p) => p.finalVerdict);
  const firstChecked = drawn.filter((p) => p.firstVerdict);
  const rate = (list, pred) => (list.length ? list.filter(pred).length / list.length : null);
  const reasonCounts = {};
  for (const p of firstChecked) for (const r of redrawReasons(p.firstVerdict, p.petSkin)) reasonCounts[r] = (reasonCounts[r] || 0) + 1;
  const withColour = checked.filter((p) => skinFamily(p.petSkin) && p.finalVerdict.petColour && !['other', 'none'].includes(p.finalVerdict.petColour));
  const msList = drawn.map((p) => Number(p.ms) || 0).sort((a, b) => a - b);
  return {
    pictures: pictures.length,
    skippedForQuota: all.length - pictures.length,
    drawnShare: rate(pictures, (p) => p.drawn),
    plannedShare: rate(pictures, (p) => p.planned),
    checkedShare: rate(drawn, (p) => p.finalVerdict),
    firstDrawNeedsRedraw: rate(firstChecked, (p) => shouldRedrawForPose(p.firstVerdict, { petSkin: p.petSkin })),
    firstDrawReasons: reasonCounts,
    redrawShare: rate(drawn, (p) => p.redrawn),
    redrawFailedShare: rate(drawn.filter((p) => p.redrawn), (p) => !p.redrawDrawn),
    // What the child sees (the kept picture, looked at again):
    frontOnShare: rate(checked, (p) => p.finalVerdict.standingFacingViewer),
    letteringShare: rate(checked, (p) => p.finalVerdict.hasLettering),
    pinkPurpleShare: rate(checked, (p) => p.finalVerdict.hasPinkOrPurple),
    bothCharactersShare: rate(checked, (p) => p.finalVerdict.characters === 2),
    petColourRightShare: rate(withColour, (p) => !petColourMismatch(p.finalVerdict, p.petSkin)),
    petColourJudged: withColour.length,
    medianMs: msList.length ? msList[Math.floor(msList.length / 2)] : null
  };
}

/** Sheet measures: { draws, rejectedFinal, verdict } per story. */
export function summarizeSheets(allSheets = []) {
  const sheets = allSheets.filter((s) => s && !s.quota);
  const drawn = sheets.filter((s) => s && s.drawn);
  return {
    sheets: sheets.length,
    drawnShare: sheets.length ? drawn.length / sheets.length : null,
    firstDrawGood: drawn.length ? drawn.filter((s) => s.draws === 1 && !s.rejectedFinal).length / drawn.length : null,
    avgDraws: drawn.length ? Math.round((drawn.reduce((a, s) => a + s.draws, 0) / drawn.length) * 100) / 100 : null,
    rejectedFinalShare: drawn.length ? drawn.filter((s) => s.rejectedFinal).length / drawn.length : null
  };
}

export const JUDGE_AREAS = ['coherence', 'bedtimeCalm', 'endingPayoff', 'ageFit', 'characterConsistency', 'fun'];

/** The grading prompt for one finished story. */
export function judgePrompt(c, bible, chapters) {
  const dna = bible?.plotDNA || {};
  const plan = [
    dna.want && `Goal: ${dna.want}`,
    dna.obstacle && `Obstacle: ${dna.obstacle}`,
    dna.plant && `Planted detail: ${dna.plant}`,
    dna.payoff && `Payoff: ${dna.payoff}`
  ].filter(Boolean).join('\n');
  const story = chapters.map((ch, i) => `Chapter ${i + 1}: ${ch.title || ''}\n${ch.text || ''}`).join('\n\n');
  return `You are an experienced children's book editor grading one AI-written bedtime story that is read aloud to a child aged ${c.ageBand}. The requested tone was "${c.tone}". The hero is ${c.heroName} (pronouns: ${c.pronouns}); the companion is ${c.petName} (pronouns: ${c.petPronouns}).
Grade each area from 1 (poor) to 5 (excellent). Be strict: 3 means acceptable, 5 means you would publish it.
- coherence: events follow from each other; chapters connect; nothing contradicts earlier chapters.
- bedtimeCalm: winds down toward sleep; no scary or over-exciting moments for this age.
- endingPayoff: the goal is resolved and the early planted detail matters at the end.
- ageFit: vocabulary, sentence length and ideas suit age ${c.ageBand}.
- characterConsistency: names, species and looks stay the same throughout, and every character keeps the pronouns given above (side characters keep their own).
- fun: a child would enjoy it and want it again; vivid, specific, not generic.
Answer with ONLY this JSON: {"coherence":n,"bedtimeCalm":n,"endingPayoff":n,"ageFit":n,"characterConsistency":n,"fun":n,"note":"one sentence: the biggest weakness"}

The plan the story was written from:
${plan || '(no plan)'}

The story:
${story}`;
}

/** { coherence, ..., note } with scores 1-5, or null when the reply cannot be read. */
export function parseJudge(text) {
  const s = String(text || '').replace(/```(?:json)?/gi, '');
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  let raw;
  try { raw = JSON.parse(s.slice(a, b + 1)); } catch { return null; }
  const out = {};
  for (const k of JUDGE_AREAS) {
    const v = Math.round(Number(raw?.[k]));
    if (!(v >= 1 && v <= 5)) return null;
    out[k] = v;
  }
  out.note = Array.from(String(raw.note || ''), (ch) => (ch.charCodeAt(0) <= 0x1f || ch === '<' || ch === '>' ? ' ' : ch)).join('').slice(0, 240);
  return out;
}

/** Sets `judge` on each complete story. A story that cannot be graded is logged and left without a grade. */
export async function gradeStories(client, results, log = () => {}) {
  for (const r of results) {
    if (!r.text?.complete) continue;
    try {
      const res = await client.models.generateContent({
        contents: [{ parts: [{ text: judgePrompt(r.case, r.bible, r.chapters) }] }],
        config: { temperature: 0, maxOutputTokens: 1024, responseMimeType: 'application/json' }
      });
      r.judge = parseJudge(res?.text || '');
      if (!r.judge) log(`grading ${r.case.id} failed: the answer could not be read`);
    } catch (err) {
      log(`grading ${r.case.id} failed: ${String(err?.message || err).slice(0, 100)}`);
    }
  }
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const share = (list, pred) => (list.length ? list.filter(pred).length / list.length : null);

/** The run's headline numbers from the per-story results. */
export function aggregate(results = []) {
  const texts = results.map((r) => r.text).filter(Boolean);
  const judged = results.map((r) => r.judge).filter(Boolean);
  const titles = texts.map((t) => t.title.toLowerCase()).filter(Boolean);
  // The same side-character name turning up in many different stories (each story counts a name once).
  const names = {};
  for (const t of texts) for (const n of new Set((t.sideCharacters || []).map((x) => x.toLowerCase()))) names[n] = (names[n] || 0) + 1;
  const [topName = '', topCount = 0] = Object.entries(names).sort((a, b) => b[1] - a[1])[0] || [];
  const judge = {};
  for (const k of JUDGE_AREAS) judge[k] = judged.length ? Math.round(mean(judged.map((j) => j[k])) * 100) / 100 : null;
  return {
    stories: results.length,
    text: {
      completeShare: share(texts, (t) => t.complete),
      fallbackChapterShare: texts.length ? texts.reduce((a, t) => a + t.fallbackChapters, 0) / Math.max(1, texts.reduce((a, t) => a + t.chapters, 0)) : null,
      spineShare: share(texts, (t) => t.spine),
      typedPlotShare: share(texts, (t) => t.typedPlot),
      placesUsed: texts.length ? mean(texts.map((t) => t.placesUsed)) : null,
      plantPlantedShare: share(texts, (t) => t.plantPlanted),
      plantPaidOffShare: share(texts, (t) => t.plantPaidOff),
      onLengthShare: texts.length ? mean(texts.map((t) => t.onLengthShare)) : null,
      heroNamedShare: share(texts, (t) => t.heroNamedEveryChapter),
      petNamedShare: share(texts, (t) => t.petNamedEveryChapter),
      sleepyEndingShare: share(texts, (t) => t.sleepyEnding),
      repeatedSentenceStories: texts.filter((t) => t.repeatedSentences > 0).length,
      safetyEvents: texts.reduce((a, t) => a + t.safetyEvents, 0),
      uniqueTitleShare: titles.length ? new Set(titles).size / titles.length : null,
      topSideCharacter: topName ? `${topName[0].toUpperCase()}${topName.slice(1)}` : '',
      topSideCharacterShare: texts.length ? topCount / texts.length : null,
      avgWordsPerChapter: texts.length ? Math.round(mean(texts.flatMap((t) => t.words))) : null,
      scenePlanShare: texts.length ? texts.reduce((a, t) => a + t.scenePlans, 0) / Math.max(1, texts.reduce((a, t) => a + t.chapters, 0)) : null
    },
    sheets: summarizeSheets(results.map((r) => r.sheet).filter(Boolean)),
    pictures: summarizePictures(results.flatMap((r) => r.pictures || [])),
    judge: { stories: judged.length, ...judge, overall: judged.length ? Math.round(mean(JUDGE_AREAS.map((k) => judge[k])) * 100) / 100 : null }
  };
}

// Headline numbers watched between runs: a drop of more than `tolerance` (or a rise, for "lower is better") is flagged.
export const WATCHED = [
  ['text.completeShare', 'Stories finished (4 chapters)', 'higher', 0.05],
  ['text.fallbackChapterShare', 'Chapters from the offline fallback', 'lower', 0.05],
  ['text.spineShare', 'Plans with a full spine', 'higher', 0.1],
  ['text.placesUsed', 'Planned places used in the text', 'higher', 0.1],
  ['text.plantPaidOffShare', 'Planted detail comes back late', 'higher', 0.15],
  ['text.onLengthShare', 'Chapters on length', 'higher', 0.15],
  ['text.sleepyEndingShare', 'Sleepy last chapter', 'higher', 0.1],
  ['text.topSideCharacterShare', 'Most reused side-character name', 'lower', 0.1],
  ['sheets.firstDrawGood', 'Sheets right first time', 'higher', 0.2],
  ['pictures.drawnShare', 'Pictures drawn', 'higher', 0.05],
  ['pictures.redrawShare', 'Pictures redrawn', 'lower', 0.15],
  ['pictures.frontOnShare', 'Kept pictures front-on', 'lower', 0.1],
  ['pictures.letteringShare', 'Kept pictures with lettering', 'lower', 0.05],
  ['pictures.pinkPurpleShare', 'Kept pictures pink/purple', 'lower', 0.05],
  ['pictures.petColourRightShare', 'Pet the right colour', 'higher', 0.1],
  ['pictures.bothCharactersShare', 'Both characters in the picture', 'higher', 0.1],
  ['judge.overall', 'Gemma grade (1-5)', 'higher', 0.3]
];

const at = (obj, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);

/** [{ key, label, before, after, worse }] for every watched number both runs have. */
export function compareToBaseline(summary, baseline) {
  if (!baseline) return [];
  return WATCHED.map(([key, label, better, tol]) => {
    const before = at(baseline, key);
    const after = at(summary, key);
    if (typeof before !== 'number' || typeof after !== 'number') return null;
    const worse = better === 'higher' ? after < before - tol : after > before + tol;
    return { key, label, before, after, worse };
  }).filter(Boolean);
}

const pct = (v) => (typeof v === 'number' ? `${Math.round(v * 100)}%` : 'n/a');
const num = (v) => (typeof v === 'number' ? String(v) : 'n/a');
const fmt = (key, v) => (key.startsWith('judge.') ? num(v) : pct(v));

/** The human-readable report (Markdown). */
export function renderMarkdown(summary, results, { meta = {}, comparison = [] } = {}) {
  const t = summary.text; const p = summary.pictures; const s = summary.sheets; const j = summary.judge;
  const lines = [];
  lines.push(`# Story evaluation: ${summary.stories} stories`, '');
  lines.push(`Run ${meta.startedAt || ''} against ${meta.base || ''} (build ${meta.build || 'unknown'}), pictures ${meta.pictures ? `for ${meta.pictureStories ?? 'all'} stories` : 'off'}, Gemini grading ${j.stories ? 'on' : 'off'}. Took ${meta.minutes ?? '?'} min.`, '');
  if (comparison.length) {
    const worse = comparison.filter((c) => c.worse);
    lines.push(worse.length ? `**${worse.length} measure(s) got worse than the baseline:** ${worse.map((c) => c.label).join(', ')}.` : '**No measure got worse than the baseline.**', '');
    lines.push('| Measure | Baseline | This run | |', '|---|---|---|---|');
    for (const c of comparison) lines.push(`| ${c.label} | ${fmt(c.key, c.before)} | ${fmt(c.key, c.after)} | ${c.worse ? '⚠️ worse' : ''} |`);
    lines.push('');
  }
  lines.push('## Story text', '', '| Measure | Result |', '|---|---|');
  lines.push(`| Stories finished (4 chapters) | ${pct(t.completeShare)} |`);
  lines.push(`| Chapters from the offline fallback | ${pct(t.fallbackChapterShare)} |`);
  lines.push(`| Plans with a full spine (goal, obstacle, 2+ places) | ${pct(t.spineShare)} |`);
  lines.push(`| Plans with problem/twist labels | ${pct(t.typedPlotShare)} |`);
  lines.push(`| Planned places used in the text | ${pct(t.placesUsed)} |`);
  lines.push(`| Planted detail appears early | ${pct(t.plantPlantedShare)} |`);
  lines.push(`| Planted detail comes back in chapters 3-4 | ${pct(t.plantPaidOffShare)} |`);
  lines.push(`| Chapters on length (±20% of the target band) | ${pct(t.onLengthShare)} |`);
  lines.push(`| Average words per chapter | ${num(t.avgWordsPerChapter)} |`);
  lines.push(`| Hero named in every chapter | ${pct(t.heroNamedShare)} |`);
  lines.push(`| Companion named in every chapter | ${pct(t.petNamedShare)} |`);
  lines.push(`| Sleepy last chapter | ${pct(t.sleepyEndingShare)} |`);
  lines.push(`| Stories repeating a sentence | ${num(t.repeatedSentenceStories)} |`);
  lines.push(`| Different titles | ${pct(t.uniqueTitleShare)} |`);
  lines.push(`| Most reused side character | ${t.topSideCharacter ? `${t.topSideCharacter}, in ${pct(t.topSideCharacterShare)} of stories` : 'none'} |`);
  lines.push(`| Safety events | ${num(t.safetyEvents)} |`);
  lines.push(`| Chapters with a picture plan | ${pct(t.scenePlanShare)} |`, '');
  if (p.pictures || p.skippedForQuota) {
    lines.push('## Pictures', '');
    if (p.skippedForQuota) lines.push(`**${p.skippedForQuota} pictures were not drawn (the run's picture budget or the daily Workers AI allowance ran out) and are left out of these numbers.**`, '');
    lines.push('| Measure | Result |', '|---|---|');
    lines.push(`| Character sheets drawn | ${pct(s.drawnShare)} |`);
    lines.push(`| Sheets right first time | ${pct(s.firstDrawGood)} (avg ${num(s.avgDraws)} draws) |`);
    lines.push(`| Sheets kept although they failed the check | ${pct(s.rejectedFinalShare)} |`);
    lines.push(`| Pictures drawn | ${pct(p.drawnShare)} of ${p.pictures} |`);
    lines.push(`| First drawing needed a redraw | ${pct(p.firstDrawNeedsRedraw)} (${Object.entries(p.firstDrawReasons).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}) |`);
    lines.push(`| Pictures redrawn | ${pct(p.redrawShare)} (redraw failed ${pct(p.redrawFailedShare)}) |`);
    lines.push(`| Kept pictures standing front-on | ${pct(p.frontOnShare)} |`);
    lines.push(`| Kept pictures with lettering | ${pct(p.letteringShare)} |`);
    lines.push(`| Kept pictures with pink/purple | ${pct(p.pinkPurpleShare)} |`);
    lines.push(`| Pet the right colour | ${pct(p.petColourRightShare)} (of ${p.petColourJudged} judged) |`);
    lines.push(`| Both characters in the picture | ${pct(p.bothCharactersShare)} |`);
    lines.push(`| Median time per picture | ${p.medianMs ? `${(p.medianMs / 1000).toFixed(1)} s` : 'n/a'} |`, '');
  }
  if (j.stories) {
    lines.push(`## Gemma grading (${j.stories} stories, 1-5)`, '', '| Area | Average |', '|---|---|');
    for (const k of JUDGE_AREAS) lines.push(`| ${k} | ${num(j[k])} |`);
    lines.push(`| **overall** | **${num(j.overall)}** |`, '');
  }
  lines.push('## Per story', '', '| # | Realm | Moral | Companion | Age | Spine | Places | Payoff | Words | Pictures kept front-on | Grade | Note |', '|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of results) {
    const tx = r.text || {};
    const pics = (r.pictures || []).filter((x) => x.finalVerdict);
    const front = pics.length ? `${pics.filter((x) => x.finalVerdict.standingFacingViewer).length}/${pics.length}` : '-';
    const grade = r.judge ? (JUDGE_AREAS.reduce((a, k) => a + r.judge[k], 0) / JUDGE_AREAS.length).toFixed(1) : '-';
    const note = String(r.error || r.judge?.note || '').replace(/\|/g, '/').slice(0, 120);
    lines.push(`| ${r.case.id} | ${r.case.realmId} | ${r.case.moralId} | ${r.case.petName} | ${r.case.ageBand} | ${tx.spine ? '✓' : '✗'} | ${pct(tx.placesUsed)} | ${tx.plantPaidOff ? '✓' : '✗'} | ${(tx.words || []).join('/')} | ${front} | ${grade} | ${note} |`);
  }
  lines.push('', 'Text measures are word-match heuristics: they flag likely problems, not proof. Picture measures come from the same picture check the app uses, on the picture that was kept (checked again after a redraw).');
  return lines.join('\n');
}

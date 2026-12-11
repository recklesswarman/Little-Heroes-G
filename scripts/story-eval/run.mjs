#!/usr/bin/env node
/**
 * Story evaluation: writes the 24 fixed stories of cases.js against the LIVE app, the way a kid's device does, and scores
 * them (score.js). For each story:
 *   1. the kid's character sheet is drawn on the image Worker and checked (up to 3 draws, like ensureCharacterSheet);
 *   2. the four chapters come from the app's own story route, each carrying the plan and recaps of the chapters before;
 *   3. each chapter's two pictures are drawn from the planned scenes with the sheet as reference, checked, and drawn once
 *      more when the check says so (like bedtimeIllustrationService.generateChapterIllustration);
 *   4. optionally, Gemini grades the finished story (GEMINI_API_KEY).
 *
 * Writes report.json, report.md and a picture gallery (index.html + pictures/) to --out.
 *
 *   node scripts/story-eval/run.mjs [--stories 24] [--picture-stories 3] [--max-pictures 35] [--no-pictures]
 *        [--concurrency 2] [--out story-eval-out]
 *        [--base https://...hosted.app] [--worker https://...workers.dev] [--baseline docs/story-eval/baseline-summary.json]
 *   node scripts/story-eval/run.mjs --rescore story-eval-out/report.json [--out dir] [--baseline ...]
 *        (scores saved results again, e.g. after a scoring change; nothing is fetched)
 *
 * Picture budget: Workers AI's free plan allows 10,000 neurons a day (about 100 story pictures), shared with the family's
 * own story nights. So by default only a fixed set of 6 stories (cases.js) gets pictures (about 55 with redraws), and no run asks
 * for more than --max-pictures (35) pictures; a run also stops drawing as soon as the Worker says the allowance is used up.
 *
 * Rate limits it stays under (per IP): story route 20/min, picture check 90/min, image Worker 30/min.
 * Uses Playwright's Chromium for HTTP (it honours HTTPS_PROXY) and for shrinking/cropping pictures with the same canvas
 * steps as the app.
 */
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { evalCases, pictureCases } from './cases.js';
import { scoreStoryText, aggregate, judgePrompt, parseJudge, compareToBaseline, renderMarkdown } from './score.js';
import {
  characterSheetSignature, characterSheetPrompt, characterSheetShortPrompt, characterSheetSeed, heroHairFor, petSkinFor
} from '../../shared/storyEngine/characterSheet.js';
import { parsePoseVerdict, sheetRejected, shouldRedrawForPose, redrawLine } from '../../shared/storyEngine/picturePose.js';
import { scenePromptFromPlan, buildDetailedPrompt, extractSceneMoment } from '../../shared/storyEngine/scenes.js';
import { lookForAvatarId, DEFAULT_HERO_LOOK_DETAILED } from '../../shared/storyEngine/avatarLook.js';
import { petSpeciesFromName } from '../../shared/storyEngine/engine.js';
import { DEFAULT_STORY_MODEL } from '../../shared/storyEngine/gemini.js';

// The same values as the app (src/services/bedtimeIllustrationService.js, characterSheetService.js); verify_story_eval.mjs
// checks they still match.
export const APP = {
  IMAGE_MODEL: '@cf/black-forest-labs/flux-1-schnell',
  PICTURE_NEGATIVE: 'pink, purple, magenta, violet, neon pink, scary, dark, deformed, blurry',
  SHEET_NEGATIVE: 'pink, purple, magenta, scary, dark, deformed, blurry, text, letters, extra limbs',
  REFERENCE_MAX_SIDE: 480,
  JPEG_QUALITY: 0.82,
  SHEET_CROP_FRACTION: 0.72,
  MAX_SHEET_DRAWS: 3,
  POSE_REDRAW_BUDGET_MS: 20000
};
const retrySeed = (seed) => ((Number(seed) || 1) + 7919) % 2147483646 || 1;

const DEFAULT_BASE = 'https://littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app';
const DEFAULT_WORKER = 'https://little-heroes-free-image-api.recklesswarman.workers.dev';

function parseArgs(argv) {
  const a = { stories: 24, pictures: true, pictureStories: 3, maxPictures: 35, concurrency: 2, out: 'story-eval-out', base: DEFAULT_BASE, worker: DEFAULT_WORKER, baseline: '', judge: true, rescore: '' };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = () => argv[++i];
    if (k === '--stories') a.stories = Number(v());
    else if (k === '--no-pictures') a.pictures = false;
    else if (k === '--picture-stories') a.pictureStories = Math.max(0, Math.min(24, Math.floor(Number(v()) || 0)));
    else if (k === '--max-pictures') a.maxPictures = Math.max(0, Math.floor(Number(v()) || 0));
    else if (k === '--no-judge') a.judge = false;
    else if (k === '--concurrency') a.concurrency = Math.max(1, Math.min(3, Number(v()) || 2));
    else if (k === '--out') a.out = v();
    else if (k === '--base') a.base = v().replace(/\/+$/, '');
    else if (k === '--worker') a.worker = v().replace(/\/+$/, '');
    else if (k === '--baseline') a.baseline = v();
    else if (k === '--rescore') a.rescore = v();
  }
  return a;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...m) => console.log(new Date().toISOString().slice(11, 19), ...m);

/** A small spacer so the image Worker (30/min per IP) is never hit faster than one picture every 2.2 s. */
function makeLimiter(minGapMs) {
  let next = 0;
  return async () => {
    const now = Date.now();
    const wait = Math.max(0, next - now);
    next = Math.max(now, next) + minGapMs;
    if (wait) await sleep(wait);
  };
}

function writeReport(args, results, meta) {
  const summary = aggregate(results);
  const baseline = args.baseline && existsSync(args.baseline) ? JSON.parse(readFileSync(args.baseline, 'utf8')) : null;
  const comparison = compareToBaseline(summary, baseline);
  mkdirSync(args.out, { recursive: true });
  writeFileSync(join(args.out, 'summary.json'), JSON.stringify(summary, null, 1));
  writeFileSync(join(args.out, 'report.json'), JSON.stringify({ meta, summary, comparison, results }, null, 1));
  writeFileSync(join(args.out, 'report.md'), renderMarkdown(summary, results, { meta, comparison }));
  writeFileSync(join(args.out, 'index.html'), gallery(results, meta));
  if (comparison.some((x) => x.worse)) process.exitCode = 2;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.rescore) {
    const saved = JSON.parse(readFileSync(args.rescore, 'utf8'));
    const results = saved.results.map((r) => ({ ...r, text: scoreStoryText(r.case, r.bible || null, r.chapters || []) }));
    writeReport(args, results, saved.meta);
    log(`Scored ${results.length} saved stories again: ${join(args.out, 'report.md')}`);
    return;
  }
  const started = Date.now();
  mkdirSync(join(args.out, 'pictures'), { recursive: true });
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const browser = await chromium.launch(proxy ? { proxy: { server: proxy } } : {});
  const ctx = await browser.newContext({ ignoreHTTPSErrors: !!proxy, extraHTTPHeaders: { Origin: args.base } });
  const page = await ctx.newPage();
  const http = ctx.request;
  const imageSlot = makeLimiter(2200);

  // ---- helpers that talk to the live app ----
  async function postJson(url, body, timeout) {
    for (let tryNo = 0; tryNo < 3; tryNo++) {
      try {
        const res = await http.post(url, { data: body, timeout, headers: { 'Content-Type': 'application/json' } });
        if (res.status() === 429) { await sleep(20000); continue; }
        const type = res.headers()['content-type'] || '';
        const json = type.includes('json') ? await res.json().catch(() => null) : null;
        if (!res.ok()) return { status: res.status(), json: null, errorJson: json };
        return { status: res.status(), json };
      } catch (err) {
        if (tryNo === 2) return { status: 0, json: null, error: String(err?.message || err).slice(0, 120) };
        await sleep(3000);
      }
    }
    return { status: 429, json: null };
  }

  // Workers AI's free plan has a daily allowance (10,000 neurons, about 100 pictures). Once the Worker says it is used up
  // (error 4006), no more pictures are asked for: every further one would fail, and the family's own pictures share it.
  let quotaUsedUp = false;
  let imagesAsked = 0;
  async function drawImage(body, timeout) {
    if (quotaUsedUp) return { uri: '', ms: 0, quota: true };
    // The run's own budget, so a run never takes the family's whole daily allowance.
    if (imagesAsked >= args.maxPictures) {
      if (imagesAsked === args.maxPictures) log(`Picture budget of ${args.maxPictures} reached; no more pictures this run.`);
      imagesAsked++;
      return { uri: '', ms: 0, quota: true, budget: true };
    }
    imagesAsked++;
    await imageSlot();
    const t0 = Date.now();
    const r = await postJson(`${args.worker}/`, { ...body, model: APP.IMAGE_MODEL, format: 'base64' }, timeout);
    if (/\b4006\b|daily free allocation/i.test(String(r.errorJson?.details || r.errorJson?.error || ''))) {
      if (!quotaUsedUp) log('Image Worker: the daily Workers AI allowance is used up; no more pictures this run.');
      quotaUsedUp = true;
      return { uri: '', ms: Date.now() - t0, quota: true };
    }
    return { uri: r.json?.dataUri || r.json?.imageUrl || '', ms: Date.now() - t0 };
  }

  // Same canvas steps as prepareReferenceImage / cropReferenceImage in the app.
  async function canvasJpeg(url, cropFraction = 1) {
    if (!/^data:image\/(jpeg|png|webp);base64,/i.test(url || '')) return '';
    return page.evaluate(async ({ url, max, q, f }) => {
      const img = new Image();
      await new Promise((ok, bad) => { img.onload = ok; img.onerror = bad; img.src = url; }).catch(() => null);
      if (!img.naturalWidth) return '';
      const sw = img.naturalWidth; const sh = Math.max(1, Math.round(img.naturalHeight * f));
      const scale = Math.min(1, max / Math.max(sw, sh));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(sw * scale)); c.height = Math.max(1, Math.round(sh * scale));
      c.getContext('2d').drawImage(img, 0, 0, sw, sh, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', q);
    }, { url, max: APP.REFERENCE_MAX_SIDE, q: APP.JPEG_QUALITY, f: cropFraction });
  }

  async function check(uri) {
    const small = (await canvasJpeg(uri)) || uri;
    const r = await postJson(`${args.base}/api/gemini/picture-check`, { image: small }, 20000);
    return parsePoseVerdict(JSON.stringify(r.json?.verdict ?? null));
  }

  const savePicture = async (name, uri) => {
    const small = await canvasJpeg(uri);
    if (!small) return '';
    writeFileSync(join(args.out, 'pictures', name), Buffer.from(small.split(',')[1], 'base64'));
    return `pictures/${name}`;
  };

  // ---- one story ----
  async function runStory(c, withPictures) {
    const look = { heroId: c.heroId, heroLook: c.avatarId ? lookForAvatarId(c.avatarId) : '', petId: c.petId, petSpecies: petSpeciesFromName(c.petName) };
    const petSkin = petSkinFor(c.heroId, c.petId, look.petSpecies);
    const result = { case: c, look: { ...look, heroHair: heroHairFor(c.heroId), petSkin }, chapters: [], pictures: [], sheet: null };

    // 1. Character sheet (in parallel with chapter 1, like the app).
    const sheetJob = withPictures ? (async () => {
      const sig = characterSheetSignature(look);
      let kept = null;
      let draws = 0;
      for (let attempt = 0; attempt < APP.MAX_SHEET_DRAWS; attempt++) {
        const { uri } = await drawImage({
          prompt: characterSheetPrompt(look), shortPrompt: characterSheetShortPrompt(look),
          seed: characterSheetSeed(sig, attempt), negative_prompt: APP.SHEET_NEGATIVE
        }, 40000);
        const small = uri ? await canvasJpeg(uri) : '';
        if (!small) { if (quotaUsedUp && !kept) return { drawn: false, draws, reference: '', quota: true }; break; }
        draws++;
        const verdict = await check(small);
        if (!kept) kept = { small, verdict };
        if (!sheetRejected(verdict, { petSkin })) { kept = { small, verdict }; break; }
      }
      if (!kept) return { drawn: false, draws, reference: '' };
      const reference = (await canvasJpeg(kept.small, APP.SHEET_CROP_FRACTION)) || kept.small;
      const file = await savePicture(`${c.id}_sheet.jpg`, kept.small);
      return { drawn: true, draws, verdict: kept.verdict, rejectedFinal: sheetRejected(kept.verdict, { petSkin }), reference, file };
    })() : Promise.resolve(null);

    // 2. The four chapters.
    let bible = null;
    const summaries = [];
    const userChoices = [];
    let previousChoice = '';
    const pictureJobs = [];
    for (let n = 1; n <= 4; n++) {
      const body = {
        heroName: c.heroName, heroId: c.heroId, petId: c.petId,
        petName: c.petName.split(/\s+the\s+/i)[0], petSpecies: look.petSpecies, heroLook: look.heroLook,
        heroHair: heroHairFor(c.heroId), petSkin,
        ageBand: c.ageBand, tone: c.tone, pronouns: c.pronouns, petPronouns: c.petPronouns,
        avoidTopics: [], researchEnabled: c.researchEnabled, parentIdeas: [],
        realmId: c.realmId, moralId: c.moralId, customWish: '', actNumber: n,
        previousChoice, userChoices: [...userChoices], recentTitles: [], recentArchetypes: [],
        storyBible: bible, previousChapters: summaries.slice(0, n - 1),
        ...(bible ? {} : { ledgerDigest: [], recurringFriends: [] })
      };
      const t0 = Date.now();
      const r = await postJson(`${args.base}/api/gemini/bedtime-story`, body, 120000);
      const j = r.json;
      const ch = j && (Array.isArray(j.chapters) ? j.chapters[n - 1] : j);
      const text = ch?.chapterText || ch?.text || '';
      if (!text) { result.error = `chapter ${n}: no text (HTTP ${r.status}${r.error ? `, ${r.error}` : ''})`; break; }
      if (j.storyBible && typeof j.storyBible === 'object') bible = j.storyBible;
      summaries[n - 1] = ch.summary || (text.split(/(?<=[.!])\s+/)[0] || '').slice(0, 220);
      const choices = Array.isArray(ch.choices) ? ch.choices.map((x) => (typeof x === 'string' ? x : x?.text || '')).filter(Boolean) : [];
      previousChoice = choices[0] || '';
      if (previousChoice) userChoices.push(previousChoice);
      const chapter = {
        n, title: ch.title || '', text, source: j.generationSource || '', issues: j.generationIssues || [],
        choices, ledgerCheck: j.ledgerCheck || null, safetyEvents: j.safetyEvents || [], hasScenePlan: !!scenePromptFromPlan(ch.scenePlan, 'scene_a'),
        ms: Date.now() - t0
      };
      result.chapters.push(chapter);
      log(`${c.id} chapter ${n}: ${chapter.source || '?'} ${text.split(/\s+/).length} words`);

      // 3. Both pictures of the chapter start as soon as its text exists.
      if (withPictures) {
        for (const scene of ['scene_a', 'scene_b']) {
          pictureJobs.push((async () => {
            const sheet = await sheetJob;
            const planned = scenePromptFromPlan(ch.scenePlan, scene);
            const prompt = planned ? (planned.detailedPrompt || planned.prompt) : buildDetailedPrompt({
              moment: extractSceneMoment(text, scene) || 'the hero and the companion set out together on a cozy evening journey',
              heroDesc: `a cheerful toddler with a big happy smile, ${DEFAULT_HERO_LOOK_DETAILED}`,
              petDesc: `a cute baby ${look.petSpecies.toLowerCase() || 'dino'}`,
              setting: 'a magical bedtime realm', centralObject: 'a softly glowing Starlight Lantern',
              chapterIndex: n - 1, sceneType: scene, realmId: c.realmId
            });
            const shortPrompt = planned ? planned.prompt : prompt.slice(0, 300);
            const pSkin = planned?.petSkin || '';
            const seed = planned?.seed ?? ((Math.floor(Math.random() * 2147483646)) + 1);
            const referenceImages = sheet?.reference ? [sheet.reference] : undefined;
            const pic = { chapter: n, scene, planned: !!planned, petSkin: pSkin || petSkin, drawn: false, redrawn: false, redrawDrawn: false };
            const first = await drawImage({ prompt, shortPrompt, seed, negative_prompt: APP.PICTURE_NEGATIVE, referenceImages }, referenceImages ? 35000 : 22000);
            pic.ms = first.ms;
            if (first.quota) { pic.quota = true; return pic; }
            if (!first.uri) return pic;
            pic.drawn = true;
            let kept = first.uri;
            pic.firstVerdict = await check(first.uri);
            pic.finalVerdict = pic.firstVerdict;
            if (shouldRedrawForPose(pic.firstVerdict, { petSkin: pSkin }) && first.ms < APP.POSE_REDRAW_BUDGET_MS) {
              pic.redrawn = true;
              const second = await drawImage({
                prompt: `${redrawLine(pic.firstVerdict, { petSkin: pSkin, petNoun: planned?.petNoun || '' })} ${prompt}`,
                shortPrompt, seed: retrySeed(seed), negative_prompt: APP.PICTURE_NEGATIVE, referenceImages
              }, referenceImages ? 35000 : 22000);
              if (second.uri) {
                pic.redrawDrawn = true;
                kept = second.uri;
                pic.finalVerdict = await check(second.uri);
              }
            }
            pic.file = await savePicture(`${c.id}_ch${n}${scene === 'scene_a' ? 'a' : 'b'}.jpg`, kept);
            return pic;
          })());
        }
      }
    }
    result.sheet = await sheetJob;
    if (result.sheet) delete result.sheet.reference;
    result.pictures = await Promise.all(pictureJobs);
    result.bible = bible;
    result.text = scoreStoryText(c, bible, result.chapters);
    return result;
  }

  // ---- run all stories, a few at a time ----
  const cases = evalCases(args.stories);
  // Pictures for a fixed set of the run's stories (cases.js PICTURE_STORY_IDS), the same ones every run.
  const pictureIds = new Set(args.pictures ? pictureCases(cases, args.pictureStories).map((x) => x.id) : []);
  const build = await (async () => {
    try { const r = await http.get(`${args.base}/`, { timeout: 20000 }); return ((await r.text()).match(/APP_BUILD_VERSION\s*=\s*'([^']+)'/) || [])[1] || ''; } catch { return ''; }
  })();
  log(`Evaluating ${cases.length} stories against ${args.base} (build ${build || 'unknown'}), pictures for ${pictureIds.size} of them (at most ${args.maxPictures})`);
  const results = new Array(cases.length);
  let nextIndex = 0;
  await Promise.all(Array.from({ length: args.concurrency }, async () => {
    while (nextIndex < cases.length) {
      const i = nextIndex++;
      try { results[i] = await runStory(cases[i], pictureIds.has(cases[i].id)); } catch (err) { results[i] = { case: cases[i], error: String(err?.message || err).slice(0, 200), chapters: [], pictures: [] }; }
      if (!results[i].text) results[i].text = scoreStoryText(cases[i], results[i].bible || null, results[i].chapters || []);
      log(`${cases[i].id} done${results[i].error ? ` (${results[i].error})` : ''}`);
    }
  }));
  await browser.close();

  // ---- 4. Gemini grading ----
  const key = process.env.GEMINI_API_KEY || '';
  if (args.judge && key) {
    const { GoogleGenAI } = await import('@google/genai');
    const ai = new GoogleGenAI({ apiKey: key });
    const model = process.env.GEMINI_JUDGE_MODEL || process.env.GEMINI_STORY_MODEL || DEFAULT_STORY_MODEL;
    for (const r of results) {
      if (!r.text?.complete) continue;
      try {
        const res = await ai.models.generateContent({
          model, contents: [{ parts: [{ text: judgePrompt(r.case, r.bible, r.chapters) }] }],
          config: { temperature: 0, maxOutputTokens: 1024, responseMimeType: 'application/json', thinkingConfig: { thinkingBudget: 0 } }
        });
        r.judge = parseJudge(res?.text || '');
      } catch (err) {
        log(`grading ${r.case.id} failed: ${String(err?.message || err).slice(0, 100)}`);
      }
    }
  } else if (args.judge) {
    log('No GEMINI_API_KEY: Gemini grading skipped.');
  }

  // ---- report ----
  const meta = { startedAt: new Date(started).toISOString(), base: args.base, build, pictures: pictureIds.size > 0, pictureStories: pictureIds.size, maxPictures: args.maxPictures, quotaUsedUp, minutes: Math.round((Date.now() - started) / 60000) };
  writeReport(args, results, meta);
  log(`Done in ${meta.minutes} min. Report: ${join(args.out, 'report.md')}`);
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

/** A plain page with each story's sheet, pictures (with what the check found) and text. */
function gallery(results, meta) {
  const tag = (v) => (v ? [v.standingFacingViewer && 'front-on', v.hasLettering && 'lettering', v.hasPinkOrPurple && 'pink/purple', v.petColour && `pet ${v.petColour}`, `${v.characters ?? '?'} chars`].filter(Boolean).join(', ') : 'not checked');
  const body = results.map((r) => `
<section><h2>${esc(r.case.id)}: ${esc(r.text?.title)}</h2>
<p>${esc(`${r.case.heroName} (${r.case.avatarId || 'custom avatar'}, ${r.case.pronouns}) with ${r.case.petName} (${r.look?.petSkin || ''}), ${r.case.realmId}, ${r.case.moralId}, age ${r.case.ageBand}, ${r.case.tone}`)}${r.error ? ` <b>${esc(r.error)}</b>` : ''}</p>
<div class="row">${r.sheet?.file ? `<figure><img src="${esc(r.sheet.file)}"><figcaption>sheet, ${r.sheet.draws} draw(s): ${esc(tag(r.sheet.verdict))}</figcaption></figure>` : ''}
${(r.pictures || []).filter((p) => p.file).map((p) => `<figure><img src="${esc(p.file)}"><figcaption>ch${p.chapter} ${p.scene === 'scene_a' ? 'A' : 'B'}${p.redrawn ? ' (redrawn)' : ''}: ${esc(tag(p.finalVerdict))}</figcaption></figure>`).join('')}</div>
${(r.chapters || []).map((ch) => `<details><summary>Chapter ${ch.n}: ${esc(ch.title)} (${esc(ch.source)})</summary><p>${esc(ch.text)}</p></details>`).join('')}
${r.judge ? `<p>Grade: ${esc(JSON.stringify(r.judge))}</p>` : ''}
</section>`).join('\n');
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Story evaluation</title>
<style>body{font:15px/1.5 system-ui,sans-serif;margin:16px;background:#0b1622;color:#e8eef3}h2{font-size:18px;margin-top:32px}.row{display:flex;flex-wrap:wrap;gap:8px}figure{margin:0;width:180px}img{width:180px;border-radius:8px}figcaption{font-size:12px;color:#9fb3c4}details{margin:4px 0}p{max-width:820px}</style>
<h1>Story evaluation</h1><p>${esc(`${meta.startedAt} · ${meta.base} · build ${meta.build || 'unknown'}`)}</p>${body}`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => { console.error(err); process.exit(1); });
}

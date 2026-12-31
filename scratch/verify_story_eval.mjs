// Story evaluation (scripts/story-eval): the fixed 24-story grid, the scoring, and that the runner still copies the
// app's picture settings. No network: run.mjs itself talks to the live app and is started by hand (story-eval.yml).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { evalCases, evenSpread, pictureCases, REALMS, MORALS, PETS, AVATARS, STORY_COUNT } from '../scripts/story-eval/cases.js';
import {
  scoreStoryText, summarizePictures, summarizeSheets, parseJudge, judgePrompt, gradeStories, aggregate, compareToBaseline, renderMarkdown,
  placeUsed, mentionShare, redrawReasons, JUDGE_AREAS
} from '../scripts/story-eval/score.js';
import { createGemmaClient } from '../shared/ai/gemma.js';
import { petSkinFor } from '../shared/storyEngine/characterSheet.js';
import { skinFamily } from '../shared/storyEngine/picturePose.js';
import { AVATAR_LOOKS } from '../shared/storyEngine/avatarLook.js';
import { BEDTIME_REALMS, EXTENDED_BEDTIME_REALMS, BEDTIME_MORALS } from '../src/data/bedtimeStoryData.js';
import { PETS_DATABASE } from '../src/data/petsData.js';

let failures = 0;
let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); } catch (err) { failures++; console.error(`  ❌ ${name}\n     ${err.stack || err.message}`); }
}

await test('the grid: 24 fixed stories covering every realm, avatar, age band and tone, and all four pet colours', () => {
  const cases = evalCases();
  assert.equal(cases.length, STORY_COUNT);
  assert.deepEqual(evalCases(), cases, 'the same every run');
  assert.equal(new Set(cases.map((c) => c.id)).size, 24);
  assert.equal(new Set(cases.map((c) => c.heroId)).size, 24);
  for (const r of REALMS) assert.ok(cases.some((c) => c.realmId === r), r);
  for (const a of AVATARS) assert.ok(cases.some((c) => c.avatarId === a), a || 'custom');
  for (const k of ['ageBand', 'tone', 'pronouns']) assert.ok(new Set(cases.map((c) => c[k])).size >= 3, k);
  assert.ok(new Set(cases.map((c) => c.moralId)).size >= 10, 'morals');
  assert.ok(new Set(cases.map((c) => c.petId)).size >= 8, 'companions');
  const families = new Set(cases.map((c) => skinFamily(petSkinFor(c.heroId, c.petId))));
  assert.deepEqual([...families].sort(), ['green', 'orange', 'teal', 'yellow']);
  const pictureSet = pictureCases(cases, 6);
  assert.equal(pictureSet.length, 6);
  assert.deepEqual([...new Set(pictureSet.map((x) => skinFamily(petSkinFor(x.heroId, x.petId))))].sort(), ['green', 'orange', 'teal', 'yellow'], 'the 6 picture stories cover every pet colour');
  assert.equal(new Set(pictureSet.map((x) => x.realmId)).size, 6);
  assert.ok(pictureSet.some((x) => x.petName.includes('Unicorn')) && pictureSet.some((x) => !x.avatarId), 'the unicorn and the custom avatar');
  assert.equal(new Set(pictureSet.map((x) => x.ageBand)).size, 3);
  assert.deepEqual(pictureCases(evalCases(6), 6).length, 6, 'a short run still gets its pictures');
  const small = pictureCases(cases, 3);
  assert.deepEqual(small.map((x) => x.id), ['story_06', 'story_08', 'story_17'], 'the default 3: the pets whose colour slips most');
  assert.ok(small[0].petName.includes('Unicorn') && /Raptor/.test(small[1].petName) && /Bear/.test(small[2].petName), small.map((x) => x.petName).join());
  assert.equal(pictureCases(cases, 8).length, 8);
  assert.deepEqual(pictureCases(cases, 0), []);
  assert.deepEqual(evenSpread(cases, 0), []);
  assert.equal(evenSpread(cases, 99).length, 24);
  const short = evalCases(6);
  assert.equal(short.length, 6);
  assert.ok(new Set(short.map((c) => c.realmId)).size >= 5, 'a short run is spread over the grid');
});

await test('every realm, moral, companion and avatar in the grid exists in the app', () => {
  const realms = new Set([...BEDTIME_REALMS, ...EXTENDED_BEDTIME_REALMS].map((r) => r.id));
  for (const r of REALMS) assert.ok(realms.has(r), r);
  const morals = new Set(BEDTIME_MORALS.map((m) => m.id));
  for (const m of MORALS) assert.ok(morals.has(m), m);
  for (const p of PETS) assert.equal(PETS_DATABASE.find((x) => String(x.id) === p.id)?.name, p.name, p.id);
  for (const a of AVATARS.filter(Boolean)) assert.ok(AVATAR_LOOKS[a], a);
});

await test('the runner copies the app picture settings (keep in step with the app)', () => {
  const run = readFileSync('scripts/story-eval/run.mjs', 'utf8');
  const ill = readFileSync('src/services/bedtimeIllustrationService.js', 'utf8');
  const sheet = readFileSync('src/services/characterSheetService.js', 'utf8');
  const val = (src, re) => (src.match(re) || [])[1];
  assert.equal(val(run, /IMAGE_MODEL: '([^']+)'/), val(ill, /IMAGE_MODEL = '([^']+)'/));
  assert.equal(val(run, /PICTURE_NEGATIVE: '([^']+)'/), val(ill, /negative_prompt = "([^"]+)"/));
  assert.equal(val(run, /SHEET_NEGATIVE: '([^']+)'/), val(sheet, /negative_prompt: '([^']+)'/));
  assert.equal(val(run, /REFERENCE_MAX_SIDE: (\d+)/), val(ill, /REFERENCE_MAX_SIDE = (\d+)/));
  assert.equal(val(run, /SHEET_CROP_FRACTION: ([\d.]+)/), val(ill, /SHEET_CROP_FRACTION = ([\d.]+)/));
  assert.equal(val(run, /MAX_SHEET_DRAWS: (\d+)/), val(sheet, /MAX_SHEET_DRAWS = (\d+)/));
  assert.equal(val(run, /POSE_REDRAW_BUDGET_MS: (\d+)/), val(ill, /POSE_REDRAW_BUDGET_MS = (\d+)/));
  assert.ok(ill.includes("toDataURL('image/jpeg', 0.82)") && run.includes('JPEG_QUALITY: 0.82'));
  assert.ok(ill.includes('((Number(seed) || 1) + 7919) % 2147483646 || 1') && run.includes('((Number(seed) || 1) + 7919) % 2147483646 || 1'), 'redraw seed');
});

const c = { id: 'story_x', heroName: 'Milo', petName: 'Rex the T-Rex', pronouns: 'she', petPronouns: 'they', ageBand: '5-6', tone: 'calm' };
const bible = {
  title: 'The Quiet Lantern',
  plotDNA: {
    want: 'turn off the lantern', obstacle: 'the switch is too high',
    plant: 'a smooth prism crystal in her pouch', payoff: 'the crystal scatters moonlight',
    problemType: 'too-bright-or-loud', twistType: 'helper-was-the-solution',
    locations: [{ name: 'floating starlight deck', visual: 'x' }, { name: 'quiet observatory bridge', visual: 'y' }, { name: 'velvet moon garden', visual: 'z' }]
  }
};
const words = (n, extra = '') => `${extra} ${'and so the night went on softly. '.repeat(Math.ceil(n / 7))}`.split(/\s+/).filter(Boolean).slice(0, n).join(' ');
const chapters = [
  { n: 1, title: 'One', text: `Milo found a prism crystal in her pouch. Rex hummed on the deck. ${words(130)}`, source: 'llm', hasScenePlan: true },
  { n: 2, title: 'Two', text: `Milo and Rex crossed the observatory bridge. ${words(180)}`, source: 'llm', hasScenePlan: true },
  { n: 3, title: 'Three', text: `Milo held the crystal up and Rex smiled. ${words(180)}`, source: 'llm' },
  { n: 4, title: 'Four', text: `The crystal scattered moonlight. Milo and Rex yawned and fell asleep. ${words(140)}`, source: 'procedural' }
];

await test('text measures: spine, places, planted detail, length, names, side characters, sleepy ending, fallbacks', () => {
  const t = scoreStoryText(c, bible, chapters);
  assert.equal(t.complete, true);
  assert.equal(t.spine, true);
  assert.equal(t.typedPlot, true);
  assert.equal(t.fallbackChapters, 1);
  assert.equal(Math.round(t.placesUsed * 3), 2, 'deck and bridge, not the garden');
  assert.equal(t.plantPlanted, true);
  assert.equal(t.plantPaidOff, true);
  assert.equal(t.heroNamedEveryChapter, true);
  assert.equal(t.petNamedEveryChapter, true);
  assert.equal(t.sleepyEnding, true);
  assert.equal(t.scenePlans, 2);
  assert.ok(t.onLengthShare === 1, `lengths ${t.words}`);
  assert.ok(t.repeatedSentences > 0, 'the filler repeats');
  const cast = { ...bible, characters: [{ name: 'Milo' }, { name: 'Rex' }, { name: 'Barnaby' }] };
  const side = scoreStoryText(c, cast, chapters);
  assert.deepEqual(side.sideCharacters, ['Barnaby']);
  const empty = scoreStoryText(c, null, []);
  assert.equal(empty.complete, false);
  assert.equal(empty.spine, false);
});

await test('place and mention matching', () => {
  assert.equal(placeUsed('floating starlight deck', 'They rested on the deck.'), true);
  assert.equal(placeUsed('quiet observatory bridge', 'They crossed the bridges.'), true);
  assert.equal(placeUsed('velvet moon garden', 'The moon was bright.'), false);
  assert.equal(mentionShare('', 'anything'), 0);
});

const v = (o = {}) => ({ characters: 2, standingFacingViewer: false, hasLettering: false, hasPinkOrPurple: false, petColour: 'yellow', ...o });
await test('picture and sheet measures', () => {
  const skin = 'sunny golden yellow';
  const pics = [
    { drawn: true, planned: true, petSkin: skin, firstVerdict: v(), finalVerdict: v(), ms: 5000 },
    { drawn: true, planned: true, petSkin: skin, firstVerdict: v({ standingFacingViewer: true }), redrawn: true, redrawDrawn: true, finalVerdict: v(), ms: 7000 },
    { drawn: true, planned: false, petSkin: skin, firstVerdict: v({ petColour: 'green' }), redrawn: true, redrawDrawn: true, finalVerdict: v({ petColour: 'green', characters: 1 }), ms: 9000 },
    { drawn: false, planned: true, petSkin: skin }
  ];
  const s = summarizePictures(pics);
  assert.equal(s.pictures, 4);
  assert.equal(s.drawnShare, 0.75);
  assert.equal(s.redrawShare, 2 / 3);
  assert.equal(s.firstDrawNeedsRedraw, 2 / 3);
  assert.deepEqual(s.firstDrawReasons, { 'front-on': 1, 'pet-colour': 1 });
  assert.equal(s.frontOnShare, 0);
  assert.equal(s.petColourRightShare, 2 / 3);
  assert.equal(s.bothCharactersShare, 2 / 3);
  assert.equal(s.medianMs, 7000);
  assert.deepEqual(redrawReasons(v({ hasLettering: true, hasPinkOrPurple: true }), skin), ['lettering', 'pink-purple']);
  const sh = summarizeSheets([{ drawn: true, draws: 1, rejectedFinal: false }, { drawn: true, draws: 3, rejectedFinal: true }, { drawn: false, draws: 0 }]);
  assert.equal(sh.firstDrawGood, 0.5);
  assert.equal(sh.avgDraws, 2);
  assert.equal(sh.rejectedFinalShare, 0.5);
});

await test('grading: the prompt carries the story and plan; only a full, in-range answer counts', () => {
  const prompt = judgePrompt(c, bible, chapters);
  assert.ok(prompt.includes('age 5-6') || prompt.includes('aged 5-6'));
  assert.ok(prompt.includes('Planted detail: a smooth prism crystal') && prompt.includes('Chapter 4: Four'));
  const ok = parseJudge('```json\n{"coherence":4,"bedtimeCalm":5,"endingPayoff":3,"ageFit":4,"characterConsistency":5,"fun":3,"note":"<b>flat</b> middle"}\n```');
  assert.deepEqual(Object.keys(ok), [...JUDGE_AREAS, 'note']);
  assert.ok(!ok.note.includes('<'));
  assert.equal(parseJudge('{"coherence":6,"bedtimeCalm":5,"endingPayoff":3,"ageFit":4,"characterConsistency":5,"fun":3}'), null);
  assert.equal(parseJudge('{"coherence":4}'), null);
  assert.equal(parseJudge('no json'), null);
});

await test('the run summary, the baseline comparison and the report', () => {
  const results = [
    { case: { ...c, realmId: 'space', moralId: 'brave_dark' }, text: scoreStoryText(c, bible, chapters), sheet: { drawn: true, draws: 1, rejectedFinal: false }, pictures: [{ drawn: true, planned: true, petSkin: 'sunny golden yellow', firstVerdict: v(), finalVerdict: v(), ms: 4000 }], judge: { coherence: 4, bedtimeCalm: 4, endingPayoff: 4, ageFit: 4, characterConsistency: 4, fun: 4, note: '' } },
    { case: { ...c, id: 'story_y', realmId: 'space', moralId: 'brave_dark' }, error: 'chapter 2: no text (HTTP 500)', text: scoreStoryText(c, null, []), pictures: [] }
  ];
  const sum = aggregate(results);
  assert.equal(sum.stories, 2);
  const reuse = aggregate([1, 2, 3, 4].map((i) => ({ case: c, text: { ...scoreStoryText(c, bible, chapters), sideCharacters: i < 4 ? ['Barnaby', 'Pip'] : ['Glim'] } })));
  assert.equal(reuse.text.topSideCharacter, 'Barnaby');
  assert.equal(reuse.text.topSideCharacterShare, 0.75);
  assert.equal(sum.text.completeShare, 0.5);
  assert.equal(sum.judge.overall, 4);
  const worse = compareToBaseline(sum, { text: { completeShare: 1 }, pictures: { frontOnShare: 0 } });
  assert.deepEqual(worse.map((w) => [w.key, w.worse]), [['text.completeShare', true], ['pictures.frontOnShare', false]]);
  assert.deepEqual(compareToBaseline(sum, null), []);
  const md = renderMarkdown(sum, results, { meta: { base: 'https://x', build: 'v1', pictures: true }, comparison: worse });
  for (const h of ['# Story evaluation: 2 stories', '## Story text', '## Pictures', '## Gemma grading', '## Per story', 'got worse than the baseline']) assert.ok(md.includes(h), h);
  assert.ok(md.includes('chapter 2: no text'), 'errors are shown');
});

await test('grading runs on Gemma: complete stories only, and a bad or refused answer leaves no grade', async () => {
  const good = JSON.stringify({ coherence: 4, bedtimeCalm: 5, endingPayoff: 3, ageFit: 4, characterConsistency: 5, fun: 4, note: 'ok' });
  const answers = [good, 'not json', null];
  const sent = [];
  const client = createGemmaClient({ env: { TEXT_API_SECRET: 'test-only' }, fetchImpl: async (url, init) => {
    sent.push({ url, body: JSON.parse(init.body) });
    const content = answers.shift();
    return content === null ? { ok: false, status: 429 } : { ok: true, json: async () => ({ result: { choices: [{ message: { content } }] } }) };
  } });
  const story = (complete) => ({ case: evalCases()[0], bible: null, chapters: [{ title: 'One', text: 'A quiet night.' }], text: { complete } });
  const results = [story(true), story(false), story(true), story(true)];
  const logged = [];
  await gradeStories(client, results, (m) => logged.push(m));
  assert.equal(sent.length, 3);
  assert.ok(sent[0].url.endsWith('/text') && sent[0].body.response_format.type === 'json_object');
  assert.equal(results[0].judge.bedtimeCalm, 5);
  assert.ok(!results[1].judge && !results[2].judge && !results[3].judge);
  assert.equal(logged.length, 2);
});

await test('the workflow is started by hand only and the key reaches only the evaluation step', async () => {
  const wf = readFileSync('.github/workflows/story-eval.yml', 'utf8');
  assert.ok(/^on:\n  workflow_dispatch:/m.test(wf), 'workflow_dispatch only');
  assert.ok(!/schedule:|pull_request:|push:/.test(wf));
  assert.equal((wf.match(/secrets\.TEXT_API_SECRET/g) || []).length, 1);
  assert.ok(!/\$\{\{ inputs\.[a-z]+ \}\}"?\s*\\?$/m.test(wf.split('run: |')[1] || ''), 'inputs reach the shell through env, not inline');
  assert.ok(wf.includes('docs/story-eval/baseline-summary.json'));
  assert.ok(/picture_stories:[\s\S]*?default: '3'/.test(wf) && wf.includes('--max-pictures 35'), 'pictures for 3 stories, at most 35, by default: about half the daily allowance');
  const run = readFileSync('scripts/story-eval/run.mjs', 'utf8');
  assert.ok(run.includes('pictureStories: 3, maxPictures: 35'), 'the same defaults locally');
  assert.ok(run.includes('daily free allocation') && run.includes('if (quotaUsedUp) return'), 'stops drawing once the daily allowance is used up');
  const listRun = spawnSync(process.execPath, ['scratch/run_all_tests.js', '--list'], { encoding: 'utf8' });
  assert.equal(listRun.status, 0, `run_all_tests.js --list failed: ${listRun.stderr}`);
  const listed = (listRun.stdout || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  assert.ok(listed.includes('scratch/verify_story_eval.mjs'), 'run_all_tests.js --list must discover scratch/verify_story_eval.mjs');
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failures} FAILED`);
process.exit(failures ? 1 : 0);

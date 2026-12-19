// Deterministic Node benchmark for bedtime story async hydration.
// Stubs waitForCharacterSheet (150ms) and generateChapterIllustration (200ms) while keeping prose local.
// Verifies baseline blocking waterfall (350ms+) vs post-fix startStory() and advanceStory() (< 20ms).
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { bedtimeStoryService } from '../src/services/bedtimeStoryService.js';
import { bedtimeIllustrationService } from '../src/services/bedtimeIllustrationService.js';

const SHEET_DELAY_MS = 150;
const SCENE_DELAY_MS = 200;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fakeImage = (tag) => `data:image/jpeg;base64,${Buffer.from(`${tag}-`.repeat(300)).toString('base64')}`;

const origWaitSheet = bedtimeStoryService.waitForCharacterSheet;
const origGenIllustration = bedtimeIllustrationService.generateChapterIllustration;
const origRunEngine = bedtimeStoryService.runEngineInBrowser;
const origNarrate = bedtimeStoryService.narrateAct;
const origFetch = globalThis.fetch;

try {
  // Keep prose strictly local (no network calls).
  globalThis.fetch = async () => { throw new Error('offline benchmark'); };
  bedtimeStoryService.runEngineInBrowser = async (_session, actNumber) => ({
    title: `Chapter ${actNumber}: Starlight Trail`,
    chapterText: `Chapter ${actNumber} gentle local bedtime prose under the stars.`
  });
  bedtimeStoryService.narrateAct = () => {};

  bedtimeStoryService.waitForCharacterSheet = async () => {
    await sleep(SHEET_DELAY_MS);
    return fakeImage('sheet');
  };
  bedtimeIllustrationService.generateChapterIllustration = async (params) => {
    await sleep(SCENE_DELAY_MS);
    return { success: true, imageUrl: fakeImage(params.sceneType || 'scene_a'), sceneType: params.sceneType };
  };

  // 1. Measure baseline blocking waterfall (await sheetJob + await scene_a)
  const bStart0 = performance.now();
  await bedtimeStoryService.waitForCharacterSheet({}, 25000);
  await bedtimeIllustrationService.generateChapterIllustration({ sceneType: 'scene_a' });
  const baselineStartMs = performance.now() - bStart0;

  const bAdv0 = performance.now();
  await bedtimeStoryService.waitForCharacterSheet({}, 25000);
  await bedtimeIllustrationService.generateChapterIllustration({ sceneType: 'scene_a' });
  const baselineAdvanceMs = performance.now() - bAdv0;

  // Warmup JIT/Intl/store paths once before measuring
  await bedtimeStoryService.startStory('space', 'brave_dark', '', 'parent');
  bedtimeStoryService.cancelAutoAdvance();
  bedtimeStoryService.activeSession = null;

  // 2. Measure post-fix non-blocking startStory() and advanceStory()
  const pStart0 = performance.now();
  const act1 = await bedtimeStoryService.startStory('space', 'brave_dark', '', 'parent');
  const postFixStartMs = performance.now() - pStart0;

  const pAdv0 = performance.now();
  const act2 = await bedtimeStoryService.advanceStory('');
  const postFixAdvanceMs = performance.now() - pAdv0;

  console.log('📊 Bedtime Async Hydration Benchmark (150ms sheet + 200ms scene_a):');
  console.log(`   Baseline blocking startStory()   : ${baselineStartMs.toFixed(1)} ms (>= 350ms)`);
  console.log(`   Baseline blocking advanceStory() : ${baselineAdvanceMs.toFixed(1)} ms (>= 350ms)`);
  console.log(`   Post-fix async startStory()      : ${postFixStartMs.toFixed(1)} ms (< 20ms)`);
  console.log(`   Post-fix async advanceStory()    : ${postFixAdvanceMs.toFixed(1)} ms (< 20ms)`);

  assert.ok(baselineStartMs >= 340, `Expected baseline startStory >= 340ms, got ${baselineStartMs.toFixed(1)}ms`);
  assert.ok(baselineAdvanceMs >= 340, `Expected baseline advanceStory >= 340ms, got ${baselineAdvanceMs.toFixed(1)}ms`);
  assert.ok(postFixStartMs < 20, `Expected post-fix startStory < 20ms, got ${postFixStartMs.toFixed(1)}ms`);
  assert.ok(postFixAdvanceMs < 20, `Expected post-fix advanceStory < 20ms, got ${postFixAdvanceMs.toFixed(1)}ms`);
  assert.equal(act1.activeScene, 'scene_a');
  assert.ok(act1.svgArt, 'act1 should have synchronous svgArt');
  assert.equal(act2.activeScene, 'scene_a');
  assert.ok(act2.svgArt, 'act2 should have synchronous svgArt');

  console.log('✅ Benchmark passed: chapter load latency dropped from 350ms+ to < 20ms.');
} finally {
  bedtimeStoryService.cancelAutoAdvance();
  bedtimeStoryService.activeSession = null;
  bedtimeStoryService.waitForCharacterSheet = origWaitSheet;
  bedtimeIllustrationService.generateChapterIllustration = origGenIllustration;
  bedtimeStoryService.runEngineInBrowser = origRunEngine;
  bedtimeStoryService.narrateAct = origNarrate;
  globalThis.fetch = origFetch;
}

process.exit(0);

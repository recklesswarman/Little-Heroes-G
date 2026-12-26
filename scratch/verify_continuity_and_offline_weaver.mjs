import './setup_mock_env.js';
import assert from 'node:assert/strict';
import {
  buildRequest,
  buildProceduralOptions,
  offlineChapter,
  generateBedtimeChapter
} from '../shared/storyEngine/engine.js';
import { buildBiblePrompt, fallbackBible } from '../shared/storyEngine/bible.js';
import {
  BEDTIME_MORALS,
  getBedtimeRealm,
  generateProceduralBedtimeStory
} from '../shared/storyEngine/bedtimeCatalog.js';
import {
  offlineBedtimeResponse,
  createBedtimeStoryHandler
} from '../shared/storyEngine/httpHandlers.js';
import { commitStory, emptyStoryMemory } from '../shared/storyEngine/memory.js';

const { store } = await import('../src/state/store.js');
const { bedtimeStoryService } = await import('../src/services/bedtimeStoryService.js');
const { renderBedtimeStoryView, setupBedtimeStoryListeners } = await import('../src/views/BedtimeStoryView.js');
const { renderStoryControlsTab, bindStoryControlsTab } = await import('../src/views/StoryControlsPanel.js');

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ok - ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL - ${name}: ${err?.stack?.split('\n').slice(0, 4).join(' | ') || err}`);
  }
}

const realm = getBedtimeRealm('starlight_cove');
const moral = BEDTIME_MORALS.find((m) => m.id === 'kindness_sharing') || BEDTIME_MORALS[0];

const wordCount = (text) => String(text || '').trim().split(/\s+/).filter(Boolean).length;

const mkHero = (id, name, extra = {}) => ({
  id,
  name,
  role: 'Adventurer',
  avatar: '',
  level: 1,
  points: 0,
  coins: 0,
  tokens: 0,
  xp: 0,
  activePetId: '1',
  unlockedPetIds: ['1'],
  hasChosenStarterPet: true,
  ...extra
});

const mkStoryBible = (title, friendName, role = 'owl', trait = 'gentle') => ({
  title,
  archetypeId: `bible:${title.toLowerCase().replace(/\s+/g, '_')}`,
  characters: [
    { name: 'Hero', role: 'hero' },
    { name: 'Rex', role: 'companion' },
    { name: friendName, role, traits: [trait] }
  ],
  plotDNA: {
    setting: 'Starlight Cove',
    conflict: 'dim lantern',
    helper: friendName,
    twist: 'song wakes light',
    resolution: 'kindness',
    centralObject: 'starlight compass',
    arc: 'calm',
    problemType: 'lost-thing',
    twistType: 'swap-roles'
  }
});

function setupTwoSiblings() {
  const heroA = mkHero('hero_a', 'Maya', {
    readingLevel: 'pre_reader',
    interests: ['dinosaurs'],
    storyProfile: { ageBand: '3-4', tone: 'cozy', pronouns: 'she', petPronouns: 'he' }
  });
  const heroB = mkHero('hero_b', 'Leo', {
    readingLevel: 'independent',
    interests: ['rockets'],
    storyProfile: { ageBand: '7-8', tone: 'adventurous', pronouns: 'he', petPronouns: 'it' }
  });
  heroA.storyMemory = commitStory(
    commitStory(
      commitStory(emptyStoryMemory(), {
        id: 'story_maya_1',
        title: 'Maya and the Starlight Compass',
        realmId: 'starlight_cove',
        moralId: 'kindness_sharing',
        petName: 'Rex the T-Rex',
        storyBible: mkStoryBible('Maya and the Starlight Compass', 'Barnaby', 'owl', 'gentle')
      }, { now: 100 }),
      {
        id: 'story_maya_2',
        title: 'Maya and the Lantern Path',
        realmId: 'whispering_woods',
        moralId: 'brave_dark',
        petName: 'Rex the T-Rex',
        storyBible: mkStoryBible('Maya and the Lantern Path', 'Pip', 'firefly', 'curious')
      },
      { now: 200 }
    ),
    {
      id: 'story_maya_3',
      title: 'Maya and the Quiet Tide',
      realmId: 'starlight_cove',
      moralId: 'gentle_patience',
      petName: 'Rex the T-Rex',
      storyBible: mkStoryBible('Maya and the Quiet Tide', 'Milo', 'turtle', 'calm')
    },
    { now: 300 }
  );
  heroB.storyMemory = commitStory(emptyStoryMemory(), {
    id: 'story_leo_1',
    title: 'Leo and the Moon Rocket',
    realmId: 'space',
    moralId: 'brave_dark',
    petName: 'Rex the T-Rex',
    storyBible: mkStoryBible('Leo and the Moon Rocket', 'Nova', 'fox', 'bright')
  }, { now: 400 });

  store.state.heroes = [heroA, heroB];
  store.state.selectedHero = heroA;
  store.state.selectedKidId = 'hero_a';
  store.state.parentSettings = {
    ...store.state.parentSettings,
    storyControls: { avoidTopics: ['spiders'], researchEnabled: true, parentIdeas: [] },
    blockedTopics: ['spiders']
  };
  store.state.bedtimeStoryLibrary = [
    {
      id: 'story_maya_1',
      heroId: 'hero_a',
      title: 'Maya and the Starlight Compass',
      realmId: 'starlight_cove',
      realmName: 'Starlight Cove',
      realmEmoji: '🐚',
      moralId: 'kindness_sharing',
      isFavorite: true,
      savedAt: Date.now() - 86400000,
      storyBible: mkStoryBible('Maya and the Starlight Compass', 'Barnaby', 'owl', 'gentle'),
      acts: [{ title: 'Chapter 1', text: 'Maya and Barnaby found a glowing compass by the shore.' }]
    },
    {
      id: 'story_leo_1',
      heroId: 'hero_b',
      title: 'Leo and the Moon Rocket',
      realmId: 'space',
      realmName: 'Cosmic Starlight Space',
      realmEmoji: '🌌',
      moralId: 'brave_dark',
      isFavorite: false,
      savedAt: Date.now() - 43200000,
      storyBible: mkStoryBible('Leo and the Moon Rocket', 'Nova', 'fox', 'bright'),
      acts: [{ title: 'Chapter 1', text: 'Leo and Nova waved at the sleeping moon.' }]
    }
  ];
}

console.log('continuity pickers & reading-level offline story weaver');

await check('offlineChapter steps attempt counter on retries and filters avoidTopics across every text field', () => {
  const attemptsSeen = [];
  const req = buildRequest({ heroName: 'Maya', avoidTopics: ['spiders'] }, { realm, moral });
  const ch = offlineChapter((idx, attempt) => {
    attemptsSeen.push(attempt);
    return {
      title: 'Chapter 1: Spiders in the Attic',
      subtitle: 'Watching spiders weave',
      chapterText: 'Maya saw spiders on the wall. Maya smiled at the warm moon.',
      text: 'Maya saw spiders on the wall. Maya smiled at the warm moon.',
      whisperLine: 'No spiders will bother you, Maya.',
      sleepyCue: 'Forget about spiders and breathe.',
      moralReflection: 'Even tiny spiders rest.',
      choices: ['Chase spiders away', 'Follow the lantern glow'],
      defaultChips: [{ text: 'Look at spiders' }, { text: 'Listen to waves' }],
      suggestionChips: [{ text: 'Spiders dance' }, { text: 'Count stars' }]
    };
  }, 0, req);

  assert.deepStrictEqual(attemptsSeen, [0, 1, 2, 3, 4, 5], 'retries must step attempt 0..5');
  const allText = JSON.stringify({
    title: ch.title,
    subtitle: ch.subtitle,
    chapterText: ch.chapterText,
    text: ch.text,
    whisperLine: ch.whisperLine,
    sleepyCue: ch.sleepyCue,
    moralReflection: ch.moralReflection,
    choices: ch.choices,
    defaultChips: ch.defaultChips,
    suggestionChips: ch.suggestionChips
  }).toLowerCase();
  assert.ok(!allText.includes('spider'), `avoidTopic leaked into offline chapter: ${allText}`);
  assert.ok(ch.chapterText.includes('Maya'), 'hero name is preserved');
  assert.deepStrictEqual(ch.choices, ['Follow the lantern glow']);
  assert.deepStrictEqual(ch.defaultChips.map(c => c.text), ['Listen to waves']);
  assert.deepStrictEqual(ch.suggestionChips.map(c => c.text), ['Count stars']);
});

await check('generateProceduralBedtimeStory adapts word counts, vocabulary, pronouns, interests, friends, and sequel across 3-4, 5-6, 7-8', () => {
  const baseArgs = ['starlight_cove', 'kindness_sharing', 'Maya', 'Rex', '', 0, [], 4242];
  const ch34 = generateProceduralBedtimeStory(...baseArgs, {
    ageBand: '3-4',
    pronouns: 'she',
    petPronouns: 'he',
    tone: 'cozy',
    heroInterests: ['dinosaurs'],
    selectedFriends: [{ name: 'Barnaby', role: 'owl', trait: 'gentle' }],
    sequelTitle: 'Maya and the Starlight Compass'
  });
  const ch56 = generateProceduralBedtimeStory(...baseArgs, {
    ageBand: '5-6',
    pronouns: 'he',
    petPronouns: 'it',
    tone: 'silly',
    heroInterests: ['rockets']
  });
  const ch78 = generateProceduralBedtimeStory(...baseArgs, {
    ageBand: '7-8',
    pronouns: 'they',
    petPronouns: 'she',
    tone: 'adventurous',
    heroInterests: ['astronomy']
  });

  const wc34 = wordCount(ch34.chapterText);
  const wc56 = wordCount(ch56.chapterText);
  const wc78 = wordCount(ch78.chapterText);
  assert.ok(wc34 < wc56 && wc56 < wc78, `expected 3-4 (${wc34}) < 5-6 (${wc56}) < 7-8 (${wc78})`);
  assert.ok(/\bshe\b/i.test(ch34.chapterText) && /\bher\b/i.test(ch34.chapterText), '3-4 uses she/her hero pronouns');
  assert.ok(/\bhis\b/i.test(ch34.chapterText), '3-4 uses he/his pet pronouns');
  assert.ok(ch34.chapterText.includes('dinosaurs'), 'includes hero interest');
  assert.ok(ch34.chapterText.includes('Barnaby'), 'includes selected returning friend');
  assert.ok(ch34.chapterText.includes('Maya and the Starlight Compass'), 'includes sequel title in ch1');
  assert.ok(!/rhythmic hum|profound sense|bioluminescent/i.test(ch34.chapterText), '3-4 avoids dense vocabulary');

  assert.ok(/\bhe\b/i.test(ch56.chapterText) && /\bhis\b/i.test(ch56.chapterText), '5-6 uses he/his hero pronouns');
  assert.ok(/\bits\b/i.test(ch56.chapterText), '5-6 uses it/its pet pronouns');
  assert.ok(/\bthey\b/i.test(ch78.chapterText) && /\bher\b/i.test(ch78.chapterText), '7-8 uses they hero and she/her pet pronouns');
});

await check('buildRequest and buildBiblePrompt sanitize and emit explicit continuation directives', () => {
  const req = buildRequest({
    heroName: 'Maya',
    petName: 'Rex',
    avoidTopics: ['spiders'],
    selectedFriends: [
      { name: 'Barnaby', role: 'owl', trait: 'gentle' },
      { name: 'Spiders McGee', role: 'bug', trait: 'sneaky' },
      { name: 'Pip', role: 'firefly', trait: 'curious' },
      { name: 'Milo', role: 'turtle', trait: 'calm' }
    ],
    sequelContext: {
      storyId: 'story_maya_1',
      title: 'Maya and the Starlight Compass',
      realmId: 'starlight_cove',
      realmName: 'Starlight Cove',
      summary: 'Maya and Barnaby lit the harbor beacon.'
    }
  }, { realm, moral });

  assert.deepStrictEqual(req.selectedFriends.map(f => f.name), ['Barnaby', 'Pip'], 'drops avoided friend and caps at 2');
  assert.strictEqual(req.sequelContext.title, 'Maya and the Starlight Compass');

  const prompt = buildBiblePrompt(req);
  assert.ok(prompt.includes('CONTINUATION (REQUIRED):'), 'prompt emits explicit continuation block');
  assert.ok(prompt.includes('Barnaby') && prompt.includes('Pip'), 'prompt includes both selected friends');
  assert.ok(prompt.includes('Maya and the Starlight Compass'), 'prompt includes sequel title');

  const fb = fallbackBible(req, { seed: 101 });
  assert.ok(fb.characters.some(c => c.name === 'Barnaby'), 'fallbackBible includes selected friends');

  const blockedSequelReq = buildRequest({
    heroName: 'Maya',
    avoidTopics: ['spiders'],
    sequelContext: { title: 'Maya and the Spiders' }
  }, { realm, moral });
  assert.strictEqual(blockedSequelReq.sequelContext, null, 'sequel matching avoidTopics is dropped');
});

await check('httpHandlers offlineBedtimeResponse, last-resort fallback, and createBedtimeStoryHandler personalize and filter avoidTopics', async () => {
  const body = {
    heroName: 'Maya',
    petName: 'Rex',
    realmId: 'starlight_cove',
    moralId: 'kindness_sharing',
    ageBand: '3-4',
    pronouns: 'she',
    petPronouns: 'he',
    heroInterests: ['dinosaurs'],
    avoidTopics: ['starlight', 'spiders'],
    selectedFriends: [{ name: 'Barnaby', role: 'owl', trait: 'gentle' }],
    sequelContext: { title: 'Maya and the Lantern Boat' },
    actNumber: 1
  };

  const offlineRes = await offlineBedtimeResponse(body);
  assert.ok(!JSON.stringify({
    title: offlineRes.title,
    subtitle: offlineRes.subtitle,
    text: offlineRes.chapterText,
    whisperLine: offlineRes.whisperLine,
    sleepyCue: offlineRes.sleepyCue,
    moralReflection: offlineRes.moralReflection,
    choices: offlineRes.choices
  }).toLowerCase().includes('starlight'), 'offlineBedtimeResponse strips avoidTopics from all text fields');
  assert.ok(offlineRes.chapterText.includes('Barnaby'), 'offlineBedtimeResponse includes selected friend');

  // Force last-resort catch path in offlineBedtimeResponse
  const lastResort = await offlineBedtimeResponse(body, {
    generateChapter: async () => { throw new Error('simulated failure'); }
  });
  assert.ok(Array.isArray(lastResort.chapters) && lastResort.chapters.length === 4);
  for (const ch of lastResort.chapters) {
    assert.ok(!JSON.stringify({
      title: ch.title,
      subtitle: ch.subtitle,
      text: ch.chapterText,
      whisperLine: ch.whisperLine,
      sleepyCue: ch.sleepyCue,
      moralReflection: ch.moralReflection,
      choices: ch.choices
    }).toLowerCase().includes('starlight'), 'last-resort fallback filters avoidTopics on every chapter');
  }
  assert.ok(!lastResort.title.toLowerCase().includes('starlight'), 'last-resort fallback filters top-level title');

  // createBedtimeStoryHandler without AI client (procedural fallback)
  let jsonPayload = null;
  const handler = createBedtimeStoryHandler({ getClient: async () => null });
  await handler(
    { body, headers: {}, ip: '127.0.0.1' },
    { status: () => ({ json: (p) => { jsonPayload = p; } }), json: (p) => { jsonPayload = p; } }
  );
  assert.ok(jsonPayload && jsonPayload.generationSource === 'procedural');
  assert.ok(jsonPayload.chapterText.includes('Barnaby'), 'createBedtimeStoryHandler passes selectedFriends');
  assert.ok(/\bshe\b/i.test(jsonPayload.chapterText), 'createBedtimeStoryHandler honors hero pronouns');
});

await check('bedtimeStoryService buildStoryRequestBody, runEngineInBrowser, and createOfflineAct honor personalization & avoidTopics', async () => {
  setupTwoSiblings();
  bedtimeStoryService.activeSession = {
    id: 'sess_1',
    heroId: 'hero_a',
    heroName: 'Maya',
    petId: '1',
    petName: 'Rex the T-Rex',
    realmId: 'starlight_cove',
    moralId: 'kindness_sharing',
    customWish: '',
    userChoices: [],
    selectedFriends: [{ name: 'Barnaby', role: 'owl', trait: 'gentle' }],
    sequelContext: { storyId: 'story_maya_1', title: 'Maya and the Starlight Compass', realmId: 'starlight_cove', realmName: 'Starlight Cove', summary: '' },
    childContext: {
      child: { interests: ['dinosaurs'], focusHabits: ['brushing_teeth'] },
      activePet: { shortName: 'Rex', name: 'Rex the T-Rex' },
      antiRepetition: { deterministicSeed: 777 }
    }
  };

  const reqBody = bedtimeStoryService.buildStoryRequestBody(bedtimeStoryService.activeSession, 1, '', { realm, moral });
  assert.deepStrictEqual(reqBody.selectedFriends.map(f => f.name), ['Barnaby']);
  assert.strictEqual(reqBody.sequelContext.title, 'Maya and the Starlight Compass');

  // Add 'starlight' as an avoided topic to verify createOfflineAct filters every field
  store.state.parentSettings.storyControls.avoidTopics = ['spiders', 'starlight'];
  store.state.parentSettings.blockedTopics = ['spiders', 'starlight'];
  const offlineAct = bedtimeStoryService.createOfflineAct(1, realm, moral, 'Maya', 'Rex', '', '', { deterministicSeed: 777 });
  assert.ok(/\bshe\b/i.test(offlineAct.chapterText), 'createOfflineAct honors she pronouns');
  assert.ok(offlineAct.chapterText.includes('Barnaby'), 'createOfflineAct includes selectedFriends');
  assert.ok(!JSON.stringify({
    title: offlineAct.title,
    text: offlineAct.chapterText,
    whisperLine: offlineAct.whisperLine,
    sleepyCue: offlineAct.sleepyCue,
    moralReflection: offlineAct.moralReflection,
    choices: offlineAct.choices
  }).toLowerCase().includes('starlight'), 'createOfflineAct filters avoidTopics across all fields');

  // runEngineInBrowser
  const engineOut = await bedtimeStoryService.runEngineInBrowser(bedtimeStoryService.activeSession, 1, realm, moral, '');
  assert.ok(/\bshe\b/i.test(engineOut.chapterText), 'runEngineInBrowser honors she pronouns');
  assert.ok(!engineOut.chapterText.toLowerCase().includes('starlight'), 'runEngineInBrowser filters avoidTopics');
  bedtimeStoryService.clearSession();
});

await check('BedtimeStoryView Returning Friends picker, Continue Story flow, and sibling isolation work cleanly', () => {
  setupTwoSiblings();
  store.state.activeView = 'bedtime_story';

  // Render Tonight's Routine for Maya: should show Returning Friends (Barnaby, Pip, Milo)
  let html = renderBedtimeStoryView();
  assert.ok(html.includes('Returning Friends (Pick up to 2)'), 'renders Returning Friends heading');
  assert.ok(html.includes('Barnaby') && html.includes('Pip') && html.includes('Milo'), 'shows Maya recurring friends');
  assert.ok(!html.includes('Nova'), 'does not leak Leo friend into Maya view');
  assert.ok(!/sanctuary/i.test(html), 'maintains no-Sanctuary copy hygiene');

  // Toggle 3 friends: cap must stay at 2
  document.body.setMockHtml(html);
  setupBedtimeStoryListeners();
  document.querySelector('[data-returning-friend="Barnaby"]').click();
  document.querySelector('[data-returning-friend="Pip"]').click();
  document.querySelector('[data-returning-friend="Milo"]').click();

  html = renderBedtimeStoryView();
  assert.ok(html.includes('data-returning-friend="Barnaby" data-selected="true" aria-pressed="true"') || html.includes('data-returning-friend="Barnaby"\n                        data-selected="true"\n                        aria-pressed="true"'), 'Barnaby selected');
  const pressedMatches = html.match(/data-returning-friend="[^"]+"[\s\S]*?aria-pressed="true"/g) || [];
  assert.strictEqual(pressedMatches.length, 2, 'caps selected returning friends at 2');

  // Switch to Saved Stories tab and click Continue Story on Maya's story
  document.body.setMockHtml(html);
  setupBedtimeStoryListeners();
  document.getElementById('bedtime-tab-saved').click();
  const savedHtml = renderBedtimeStoryView();
  assert.ok(savedHtml.includes('data-continue-saved-story="story_maya_1"'), 'Saved Stories card renders Continue Story button');

  document.body.setMockHtml(savedHtml);
  setupBedtimeStoryListeners();
  document.querySelector('[data-continue-saved-story="story_maya_1"]').click();

  const continuedHtml = renderBedtimeStoryView();
  assert.ok(continuedHtml.includes('id="continuation-banner"'), 'Continuing from banner appears in Tonight\'s Routine');
  assert.ok(continuedHtml.includes('Maya and the Starlight Compass'), 'banner shows prior story title');

  // Switch to sibling Leo: Maya's banner and friends must NOT appear
  store.switchHero('hero_b');
  const leoHtml = renderBedtimeStoryView();
  assert.ok(!leoHtml.includes('id="continuation-banner"'), 'Maya sequel banner does not leak to Leo');
  assert.ok(leoHtml.includes('Nova') && !leoHtml.includes('Barnaby'), 'Leo only sees his own remembered friends');

  // Switch back to Maya and dismiss banner
  store.switchHero('hero_a');
  const backHtml = renderBedtimeStoryView();
  document.body.setMockHtml(backHtml);
  setupBedtimeStoryListeners();
  document.getElementById('clear-sequel-banner-btn').click();
  const dismissedHtml = renderBedtimeStoryView();
  assert.ok(!dismissedHtml.includes('id="continuation-banner"'), 'Clear button dismisses continuation banner');
});

await check('StoryControlsPanel renders remembered friends and removes/clears per-child storyMemory with persistence', () => {
  setupTwoSiblings();
  const html = renderStoryControlsTab();
  assert.ok(html.includes('Remembered story friends'), 'renders remembered story friends section');
  assert.ok(html.includes('data-story-remove-friend="Barnaby"'), 'renders remove button for Barnaby');
  assert.ok(html.includes('data-story-clear-memory="hero_a"'), 'renders Clear story memory button for Maya');

  document.body.setMockHtml(html);
  bindStoryControlsTab(document);
  const removeBarnabyBtn = document.querySelector('[data-story-remove-friend="Barnaby"]');
  removeBarnabyBtn.click();
  assert.strictEqual(removeBarnabyBtn.dataset.confirmArmed, '1', 'first tap arms remove friend button');
  assert.ok(store.getStoryMemory('hero_a').recurringCharacters.some(c => c.name === 'Barnaby'), 'Barnaby still present after first tap');
  removeBarnabyBtn.click();
  assert.ok(!store.getStoryMemory('hero_a').recurringCharacters.some(c => c.name === 'Barnaby'), 'Barnaby removed from Maya memory on second tap');
  assert.ok(store.getStoryMemory('hero_b').recurringCharacters.some(c => c.name === 'Nova'), 'Leo memory untouched');

  // Clear Maya's full story memory
  document.body.setMockHtml(renderStoryControlsTab());
  bindStoryControlsTab(document);
  const clearMemoryBtn = document.querySelector('[data-story-clear-memory="hero_a"]');
  clearMemoryBtn.click();
  assert.strictEqual(clearMemoryBtn.dataset.confirmArmed, '1', 'first tap arms Clear story memory button');
  assert.ok(store.getStoryMemory('hero_a').ledger.length > 0, 'Maya memory still intact after first tap');
  clearMemoryBtn.click();
  const { clearedAt, ...remaining } = store.getStoryMemory('hero_a');
  assert.deepStrictEqual(remaining, { ledger: [], recurringCharacters: [] }, 'Maya memory cleared');
  assert.ok(clearedAt > 0, 'the clear is remembered so an older cloud copy cannot restore it');
  assert.strictEqual(store.getStoryMemory('hero_b').recurringCharacters.length, 1, 'Leo memory still intact');
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
process.exit(0);

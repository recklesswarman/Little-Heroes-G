// Spelling Words on the website: the kids' page, the parent's tab, what is saved and what a round pays.
// The games' rules have a test of their own (verify_spelling_games.mjs). Made-up lists only.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { changeSpelling } from '../shared/spelling.js';
import { store } from '../src/state/store.js';
import { registerLedgerServices } from '../src/services/ledgerFacade.js';
import { walletService, _injectSnapshotForTest } from '../src/services/walletService.js';
import { kidSpelling, payRound, saveAnswer, saveSpelling, saveTest } from '../src/spelling/spellingService.js';
import { renderSpellingWordsView } from '../src/views/SpellingWordsView.js';
import { renderSpellingWordsTab, resetSpellingPanel } from '../src/views/SpellingWordsPanel.js';
import { renderWorldAdventureMapView, update as updateMap } from '../src/views/WorldAdventureMapView.js';
import { getDefaultReturnView, resolveRouteFromLocation } from '../src/routing/routeManifest.js';

let passed = 0;
async function check(name, fn) {
  await fn();
  passed += 1;
  console.log(`  ✅ ${name}`);
}

const calls = [];
let answer = async () => ({});
const kids = {};
const show = () => _injectSnapshotForTest({ heroes: Object.values(kids).map((kid) => structuredClone(kid)) });
const ledgerClient = {
  run: async (action, args, options) => {
    calls.push({ action, args, options });
    return answer(action, args);
  },
  updateHeroProfileFields: async (_code, heroId, fields) => {
    calls.push({ action: 'fields', heroId, fields });
  }
};
registerLedgerServices({ walletService, ledgerClient }, store);
walletService.setLedgerMode('authoritative');

const kidId = 'hero_juniper';
store.state.heroes = [{ id: kidId, name: 'Juniper', coins: 0 }, { id: 'hero_otis', name: 'Otis', coins: 0 }];
store.state.selectedHero = store.state.heroes[0];

let ids = 0;
const at = { nowMs: Date.now(), newId: () => `id${++ids}` };
const change = (args) => {
  kids[kidId].spelling = changeSpelling(kids[kidId], args, at);
  show();
};

await check('the page has a route of its own and goes back to the map', () => {
  assert.equal(getDefaultReturnView('spelling_words'), 'world_map');
  assert.equal(resolveRouteFromLocation('/spelling', ''), 'spelling_words');
});

await check('no card on the map and a friendly page before the profile is here', () => {
  assert.equal(kidSpelling(kidId), null);
  assert.ok(!renderWorldAdventureMapView().includes('spelling-words-card'));
  assert.match(renderSpellingWordsView(), /No words for this week yet/);
});

await check('the map draws the card when the words arrive later, and only then', () => {
  let drawn = 0;
  const draw = () => updateMap(store.state, new Set(['wallet']), null, { setMainContent: () => { drawn += 1; } });
  draw();
  assert.equal(drawn, 0);
  kids[kidId] = { id: kidId, name: 'Juniper' };
  kids.hero_otis = { id: 'hero_otis', name: 'Otis' };
  change({ op: 'addWords', words: [{ text: 'friend' }, { text: 'their', hint: 'Their dog is brown.' }, { text: "don't" }] });
  draw();
  draw();
  assert.equal(drawn, 1);
  assert.match(renderWorldAdventureMapView(), /You know 0 of 3 words from school/);
});

await check('the kid sees the words and the games that are on', () => {
  const html = renderSpellingWordsView();
  for (const text of ['friend', 'their', 'Hi, Juniper!', 'You know 0 of 3']) assert.ok(html.includes(text), text);
  for (const game of ['hear', 'mix', 'cover', 'test']) assert.ok(html.includes(`data-spelling-game="${game}"`), game);
  assert.ok(!html.includes('data-spelling-game="missing"'), 'no wrong answers without the list of real words');
  assert.equal(kidSpelling(kidId).settings.games.pick, false, 'wrong spellings are off until a parent wants them');
  assert.ok(!html.includes('Their dog is brown'), 'a hint is only read out');
  change({ op: 'settings', settings: { games: { mix: false } } });
  assert.ok(!renderSpellingWordsView().includes('data-spelling-game="mix"'));
});

await check('switched off by the parents: no card and no games', () => {
  change({ op: 'settings', settings: { on: false } });
  assert.ok(!renderWorldAdventureMapView().includes('spelling-words-card'));
  assert.ok(!renderSpellingWordsView().includes('data-spelling-game'));
  change({ op: 'settings', settings: { on: true } });
});

await check('a result is saved under the word, a test with what the kid wrote', () => {
  const [friend, their] = kidSpelling(kidId).week.words;
  calls.length = 0;
  saveAnswer(kidId, friend.id, true);
  assert.deepEqual(Object.keys(calls[0].fields), [`spellingKnown.${friend.id}`]);
  saveTest(kidId, 'week', 'test1', [{ word: friend, wrote: 'Friend' }, { word: their, wrote: 'thier' }]);
  const { fields } = calls[1];
  assert.deepEqual(fields['spellingTests.test1'].answers.map(({ wrote }) => wrote), ['Friend', 'thier']);
  assert.equal(fields[`spellingKnown.${friend.id}`].c, 1);
  assert.equal(fields[`spellingKnown.${their.id}`].c, 0);
});

await check('a round pays as the other learning games, once for each round', async () => {
  calls.length = 0;
  assert.deepEqual(await payRound(kidId, 'hear', 'round1'), { coins: 25, xp: 20 });
  await payRound(kidId, 'hear', 'round1');
  assert.equal(calls[0].action, 'recordActivity');
  assert.deepEqual(calls[0].args, { heroId: kidId, activityType: 'world_map', activityId: 'world_quiz_spelling_hear', cycleId: 'round1', requestedTokens: 25, requestedXp: 20 });
  assert.equal(calls[0].options.idemId, calls[1].options.idemId);
  answer = async () => { throw new Error('Daily cap reached for world_map'); };
  assert.deepEqual(await payRound(kidId, 'hear', 'round2'), { coins: 0, xp: 0 });
  answer = async () => { throw new Error('offline'); };
  await assert.rejects(payRound(kidId, 'hear', 'round3'), /offline/);
  answer = async () => ({});
});

await check("a parent's change goes to the ledger and never waits in a queue", async () => {
  calls.length = 0;
  await saveSpelling('addWords', { heroIds: [kidId], words: [{ text: 'garden' }] });
  assert.deepEqual(calls[0].args, { op: 'addWords', heroIds: [kidId], words: [{ text: 'garden' }] });
  assert.equal(calls[0].options.queueOnNetworkError, false);
});

await check("the parent's tab shows each kid's words, and only text", () => {
  kids[kidId].name = 'Juniper';
  kids[kidId].spellingTests = { t1: { at: Date.now(), weekId: 'w', answers: [{ id: 'x', text: 'friend', wrote: '<img src=x>' }] } };
  show();
  resetSpellingPanel();
  const html = renderSpellingWordsTab();
  assert.match(html, /id="spelling-words-tab"/);
  for (const text of ['Juniper', 'Otis', 'friend', 'their', 'Add words', 'New week', '0 of 1 right']) assert.ok(html.includes(text), text);
  assert.ok(!html.includes('<img src=x>'));
});

await check('the reminder for new words is on from the start and is one switch in the settings', () => {
  assert.equal(kidSpelling(kidId).settings.newWordsReminder, true);
  change({ op: 'settings', settings: { newWordsReminder: false } });
  assert.equal(kidSpelling(kidId).settings.newWordsReminder, false);
  const panel = fs.readFileSync(new URL('../src/views/SpellingWordsPanel.js', import.meta.url), 'utf8');
  assert.ok(panel.includes('data-spelling-switch="newWordsReminder"'));
});

console.log(`\nSpelling Words on the website: ${passed} checks passed.`);
process.exit(0);

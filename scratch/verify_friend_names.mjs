// Side-character names: the 24-story evaluation found "Barnaby" as the side character in a third of the stories. The
// planner now gets fresh name ideas per story, and a new character is never given an app companion's name (renamed
// everywhere in the plan if the model does it anyway).
import assert from 'node:assert/strict';
import { FRIEND_NAME_POOL, RESERVED_FRIEND_NAMES, friendNameIdeas, reservedFriendNames } from '../shared/storyEngine/friendNames.js';
import { normalizeBible, buildBiblePrompt } from '../shared/storyEngine/bible.js';
import { planBible } from '../shared/storyEngine/engine.js';
import { PETS_DATABASE } from '../src/data/petsData.js';

let failures = 0;
let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); } catch (err) { failures++; console.error(`  ❌ ${name}\n     ${err.stack || err.message}`); }
}

const shortName = (p) => p.shortName || String(p.name).split(/\s+the\s+/i)[0];

await test('reserved names are exactly the app companions; the name pool uses none of them', () => {
  assert.deepEqual([...RESERVED_FRIEND_NAMES].sort(), PETS_DATABASE.map(shortName).sort());
  const reserved = new Set(RESERVED_FRIEND_NAMES.map((n) => n.toLowerCase()));
  assert.ok(FRIEND_NAME_POOL.every((n) => !reserved.has(n.toLowerCase())));
  assert.equal(new Set(FRIEND_NAME_POOL).size, FRIEND_NAME_POOL.length);
  assert.ok(FRIEND_NAME_POOL.length >= 40);
});

await test('name ideas: stable for a story, different between stories, never a taken name', () => {
  const a = friendNameIdeas('Milo|3|space');
  assert.equal(a.length, 4);
  assert.deepEqual(friendNameIdeas('Milo|3|space'), a);
  const many = new Set(Array.from({ length: 12 }, (_, i) => friendNameIdeas(`Milo|${i}|space`).join()));
  assert.ok(many.size >= 10, 'each story asks with different ideas');
  const taken = friendNameIdeas('k', { n: 60, taken: ['Moss', 'wren'] });
  assert.ok(!taken.includes('Moss') && !taken.includes('Wren'));
});

const req = { heroName: 'Nia', petName: 'Ollie', pronouns: 'she', petPronouns: 'she', ageBand: '5-6', tone: 'calm' };

await test('the planner prompt offers the ideas and forbids companion names, except the child\'s own pet and returning friends', () => {
  const prompt = buildBiblePrompt(req, { nameIdeas: ['Moss', 'Wren'] });
  const line = prompt.match(/NAMES:.*/)[0];
  assert.ok(line.includes('such as Moss, Wren'));
  assert.ok(line.includes('Barnaby') && line.includes('Rex'));
  assert.ok(!/\bOllie\b/.test(line), "the child's own pet keeps its name");
  assert.ok(!reservedFriendNames({ ...req, recurringCharacters: [{ name: 'Barnaby' }] }).includes('Barnaby'), 'a returning friend keeps theirs');
  assert.ok(!buildBiblePrompt(req).match(/NAMES:.*/)[0].includes('such as'), 'no ideas, no list');
});

await test('a plan that still uses a companion name for a new character is renamed everywhere, and stays renamed', () => {
  const raw = {
    title: 'The Sleepy Gargoyle',
    characters: [{ name: 'Nia' }, { name: 'Ollie' }, { name: 'Barnaby', role: 'friend', motivation: 'Barnaby wants to sleep.', pronouns: 'he' }],
    plotDNA: { conflict: "Barnaby's wings are too sleepy to lift the lantern", locations: [] },
    beats: [{ summary: 'Nia meets Barnaby on the stairs.', characters: ['Nia', 'Barnaby'] }]
  };
  const b = normalizeBible(raw, req);
  const friend = b.characters.find((c) => c.role === 'friend');
  assert.notEqual(friend.name, 'Barnaby');
  assert.ok(FRIEND_NAME_POOL.includes(friend.name));
  assert.equal(friend.pronouns, 'he', 'only the name changes');
  assert.ok(!JSON.stringify(b).includes('Barnaby'), 'no trace of the old name');
  assert.ok(b.plotDNA.conflict.startsWith(`${friend.name}'s wings`));
  assert.deepEqual(b.beats[0].characters, ['Nia', friend.name]);
  assert.deepEqual(normalizeBible(b, req), b, 'the plan comes back unchanged with the next chapter');
  assert.ok(b.characters.some((c) => c.name === 'Ollie'), "the child's own pet is never renamed");
  const kept = normalizeBible(raw, { ...req, recurringCharacters: [{ name: 'Barnaby' }] });
  assert.ok(kept.characters.some((c) => c.name === 'Barnaby'), 'a returning friend is never renamed');
});

await test('planBible sends the name ideas to the model', async () => {
  let prompt = '';
  const generate = async (p) => { prompt = p; return '{}'; };
  await planBible({ generate, request: { ...req, realm: { id: 'space', name: 'Space' }, ledgerDigest: [] } });
  assert.match(prompt, /NAMES: give every new friend a fresh, easy-to-say name such as \w+, \w+, \w+, \w+ \(or another uncommon name\)/);
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failures} FAILED`);
process.exit(failures ? 1 : 0);

// A parent's blocked topic: whole words, any letter case, simple singular and plural, on the web rules and their copies.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { matchesAvoidTopic } from '../shared/storyEngine/safety.js';
import { matchesFallbackAvoidTopic } from '../shared/fallbackMicroQuests.js';
import { matchesAvoidTopic as ledger } from '../functions-ledger/src/webRules/safety.js';

const stops = [
  ['spiders', 'A spider sat down.'], ['spider', 'Two SPIDERS!'], ['Spider', "the spider's web"], ['box', 'three boxes'],
  ['boxes', 'a box'], ['puppy', 'happy puppies'], ['puppies', 'one puppy'], ['movie', 'two movies'], ['movies', 'a movie'],
  ['hero', 'the heroes'], ['horses', 'a horse'], ['haunted house', 'the haunted houses'],
  ['fight', 'they were fighting'], ['fight', 'a fighter'], ['kill', 'killing'], ['kill', 'a killer'], ['kill', 'killed'], ['ghost', 'a ghostly light'],
  ['spider', 'Spiderman'], ['spiders', 'a spiderweb'], ['die', 'the flower died'], ['ghosts', 'ghostly'], ['haunted house', 'a haunted-house'], ['ant', 'ants.']
];
const passes = [
  ['ants', 'put on your pants'], ['ant', 'an elephant'], ['war', 'a warm coat'], ['ant', 'an elephant'], ['cat', 'a catalogue'], ['pig', 'pigment'], ['car', 'she cares'], ['bees', 'to be kind'],
  ['toes', 'go to bed'], ['gas', 'a gate'], ['glass', 'the glas'], ['haunted house', 'a house'], ['a', 'a dog'], ['', 'anything']
];
for (const match of [matchesAvoidTopic, matchesFallbackAvoidTopic, ledger]) {
  for (const [topic, text] of stops) assert.equal(match(text, [topic]), true, `${topic} should stop: ${text}`);
  for (const [topic, text] of passes) assert.equal(match(text, [topic]), false, `${topic} should not stop: ${text}`);
}
// The Rex service's word list is a copy of the web's.
const source = fs.readFileSync(new URL('../shared/storyEngine/safety.js', import.meta.url), 'utf8');
const list = source.slice(source.indexOf('const BLOCKED_TERMS = ['), source.indexOf('];', source.indexOf('const BLOCKED_TERMS')));
assert.deepEqual(
  JSON.parse(fs.readFileSync(new URL('../little-heroes-agy-service/data/blocked_words.json', import.meta.url), 'utf8')),
  [...list.matchAll(/'([^']+)'/g)].map((m) => m[1])
);
console.log('blocked topic forms: ok');

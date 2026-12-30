// KIDS_TEXT_AI=gemma on the Express server: Rex, word meanings and the fridge fact go to Gemma, never to Google,
// and a day's texts used up gives a kind line. No network.
import assert from 'node:assert/strict';
import { createRexAgentHandler } from '../server/rexAgentService.js';
import { geminiMeaning } from '../server/dictionaryService.js';
import { ensureKidsAiClient, hasKidsAi } from '../server/kidsAi.js';
import { createGemmaClient } from '../shared/ai/gemma.js';

const env = { KIDS_TEXT_AI: 'gemma', TEXT_API_SECRET: 'made-up', GEMINI_API_KEY: 'made-up-google' };
assert.equal(hasKidsAi(env), true);
assert.equal(hasKidsAi({ ...env, TEXT_API_SECRET: '' }), false, 'a Google key does not stand in');
assert.equal(await ensureKidsAiClient(null, { ...env, TEXT_API_SECRET: '' }), null);
assert.equal(await geminiMeaning('volcano', { env: { ...env, TEXT_API_SECRET: '' }, getClient: async () => assert.fail('no model to ask') }), '');

const sent = [];
let status = 200;
const fetchImpl = async (url, init) => {
  sent.push(JSON.parse(init.body));
  return { ok: status === 200, status, json: async () => ({ result: { choices: [{ message: { content: 'Roar, hello friend!' } }] } }) };
};
const handler = createRexAgentHandler({ env, getClient: async () => createGemmaClient({ env, fetchImpl }), verifyMember: async () => ({ ok: true, uid: 'u1' }) });
const ask = async () => {
  const res = { code: 200, status(code) { this.code = code; return this; }, json(b) { this.body = b; return this; } };
  await handler({ headers: {}, body: { message: 'Hi', childName: 'Milo' } }, res);
  return res;
};
assert.equal((await ask()).body.reply, 'Roar, hello friend!');
assert.match(sent[0].messages[0].content, /call the tool first.*You are Rex, a friendly little dinosaur/s);
for (status of [429, 503]) {
  const res = await ask();
  assert.equal(res.code, 200, String(status));
  assert.equal(res.body.source, 'rex-resting');
  assert.match(res.body.reply, /Milo/);
}

// The chat shape that /api/gemini/chat uses.
status = 200;
const chat = createGemmaClient({ env, fetchImpl }).chats.create({ config: { systemInstruction: 'Be kind.' }, history: [{ role: 'model', parts: [{ text: 'Hello' }] }] });
assert.equal((await chat.sendMessage({ message: 'Tell a joke' })).text, 'Roar, hello friend!');
assert.deepEqual(sent.at(-1).messages.map((m) => m.role), ['system', 'assistant', 'user']);
console.log('kids text on Gemma: ok');

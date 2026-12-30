// The studio's words route (POST /api/studio/words) and the Gemma adapter behind it. No network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createStudioWordsHandler } from '../server/studioService.js';
import { createGemmaClient, toMessages } from '../shared/ai/gemma.js';

const sent = [];
let reply;
const says = (content, status = 200) => () => ({ ok: status < 300, status, headers: { get: () => null }, json: async () => ({ result: { choices: [{ message: { content } }] } }) });
const env = { ALLOW_UNAUTHENTICATED_LOCAL_IMAGE_PROXY: '1', TEXT_API_SECRET: 'made-up', CLOUDFLARE_IMAGE_API_URL: 'https://worker.example/' };
const deps = {
  env,
  logger: { info() {}, warn() {}, error() {}, log() {} },
  fetchImpl: async (url, init) => { sent.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) }); return reply(); }
};
let caller = 1;
async function ask(body, handler = createStudioWordsHandler(deps)) {
  const res = { code: 200, setHeader() {}, status(code) { this.code = code; return this; }, json(b) { this.body = b; return this; } };
  await handler({ socket: { remoteAddress: `10.1.0.${caller++}` }, headers: {}, body }, res);
  return res;
}

reply = says('```json\n{"names":["Frost Sword","Frost Sword","Ice Blade","see http://bad.example"],"story":"It sparkles like snow.","voice":"Brr, what a cool sword!"}\n```');
const sword = await ask({ kind: 'weapon', idea: 'a sword made of ice', avoidTopics: ['spider'] });
assert.deepEqual(sword.body, { success: true, names: ['Frost Sword', 'Ice Blade'], story: 'It sparkles like snow.', voice: 'Brr, what a cool sword!' });
assert.equal(sent[0].url, 'https://worker.example/text');
assert.equal(sent[0].headers.Authorization, 'Bearer made-up');
assert.match(sent[0].body.messages[0].content, /Rex is a friendly little dinosaur.*never mention: spider/);
assert.match(sent[0].body.messages[1].content, /a sword stays a sword/);
assert.deepEqual(sent[0].body.response_format, { type: 'json_object' });

// Words that aren't fit for a child are left out; with no name left, the app keeps its own.
reply = says('{"names":["Spider Sock"],"story":"A spider.","voice":"Hi"}');
assert.deepEqual((await ask({ kind: 'villain', idea: 'a grumpy sock', avoidTopics: ['spider'] })).body, { success: false, reason: 'failed' });
assert.match(sent[1].body.messages[0].content, /the villain says/);
reply = says('not json');
assert.equal((await ask({ kind: 'badge', idea: 'brave teeth' })).body.reason, 'failed');

// The day's texts used up, text switched off, out of reach: a reason, and no other model.
for (const [status, reason] of [[429, 'limit'], [503, 'offline'], [502, 'failed']]) {
  reply = says('', status);
  const res = await ask({ kind: 'badge', idea: 'brave teeth' });
  assert.equal(res.body.reason, reason, String(status));
}
reply = () => { throw new Error('no network'); };
assert.equal((await ask({ kind: 'badge', idea: 'brave teeth' })).body.reason, 'offline');
const calls = sent.length;
assert.equal((await ask({ kind: 'badge', idea: 'brave teeth' }, createStudioWordsHandler({ ...deps, env: { ...env, TEXT_API_SECRET: '' } }))).body.reason, 'offline');
assert.equal((await ask({ kind: 'badge', idea: 'a gun that kills' })).body.reason, 'words');
assert.equal(sent.length, calls);

// The adapter: tools, their answers and pictures in the chat form, and Gemini's shape back.
const messages = toMessages([
  { role: 'user', parts: [{ text: 'Done!' }, { inlineData: { mimeType: 'image/png', data: 'QUJD' } }] },
  { role: 'model', parts: [{ functionCall: { name: 'finish', args: { id: 1 } } }] },
  { role: 'user', parts: [{ functionResponse: { name: 'finish', response: { ok: true } } }] }
], { systemInstruction: 'Be kind.' });
assert.equal(messages[0].content, 'Be kind.');
assert.equal(messages[1].content[1].image_url.url, 'data:image/png;base64,QUJD');
assert.equal(messages[2].tool_calls[0].id, messages[3].tool_call_id);
reply = () => ({ ok: true, status: 200, json: async () => ({ result: { choices: [{ message: { tool_calls: [{ id: 'a', function: { name: 'finish', arguments: '{"id":1}' } }] } }] } }) });
const client = createGemmaClient({ env, fetchImpl: deps.fetchImpl });
const turn = await client.models.generateContent({ contents: 'Done!', config: { tools: [{ functionDeclarations: [{ name: 'finish', parameters: { type: 'OBJECT', properties: { id: { type: 'NUMBER' } } } }] }] } });
assert.deepEqual(turn.functionCalls, [{ id: 'a', name: 'finish', args: { id: 1 } }]);
assert.equal(sent.at(-1).body.tools[0].function.parameters.properties.id.type, 'number');
assert.equal(createGemmaClient({ env: {} }), null);

assert.ok(fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8').includes("app.post('/api/studio/words', requireImageAuth,"));
console.log('studio words and Gemma adapter: ok');

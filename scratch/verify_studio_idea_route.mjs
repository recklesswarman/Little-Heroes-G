// POST /api/studio/idea: only a signed-in family member, a bounded prompt and picture, answered by Gemma.
import assert from 'node:assert/strict';
import { createStudioIdeaHandler } from '../server/studioService.js';

const sent = [];
const env = { ALLOW_UNAUTHENTICATED_LOCAL_IMAGE_PROXY: '1', TEXT_API_SECRET: 'made-up', CLOUDFLARE_IMAGE_API_URL: 'https://worker.example/' };
const handler = createStudioIdeaHandler({
  env,
  logger: { info() {}, warn() {}, error() {}, log() {} },
  fetchImpl: async (url, init) => {
    sent.push({ url: String(url), body: JSON.parse(init.body) });
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ result: { choices: [{ message: { content: '{"name":"Comet Cape"}' } }] } }) };
  }
});
let caller = 1;
async function ask(body) {
  const res = { code: 200, setHeader() {}, status(code) { this.code = code; return this; }, json(b) { this.body = b; return this; } };
  await handler({ socket: { remoteAddress: `10.2.0.${caller++}` }, headers: {}, body }, res);
  return res;
}

const cape = await ask({ prompt: 'A cape, as JSON', picture: 'data:image/jpeg;base64,AAAA' });
assert.deepEqual(cape.body, { success: true, text: '{"name":"Comet Cape"}' });
assert.equal(sent[0].url, 'https://worker.example/text');
assert.deepEqual(sent[0].body.messages[1].content.map((part) => part.type), ['text', 'image_url']);

for (const bad of [{}, { prompt: 'x'.repeat(8001) }, { prompt: 'ok', picture: 'https://example.com/a.jpg' }]) {
  assert.equal((await ask(bad)).code, 400);
}
assert.equal(sent.length, 1, 'a refused request reaches no model');

console.log('✅ studio idea route checks passed');

// The reward studio's drawing route: a child's drawing goes to klein 4B alone with the server's own prompt, and nothing else leaves. No network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createStudioDrawingHandler, STUDIO_KINDS, STUDIO_MODEL } from '../server/studioService.js';

const sent = [];
const logged = [];
let reply;
const note = (...said) => logged.push(JSON.stringify(said));
const answered = (json, status = 200) => ({ ok: status < 300, status, headers: { get: () => 'application/json' }, json: async () => json });
const handler = createStudioDrawingHandler({
  env: { ALLOW_UNAUTHENTICATED_LOCAL_IMAGE_PROXY: '1', CLOUDFLARE_IMAGE_API_URL: 'https://worker.example/' },
  logger: { info: note, warn: note, error: note, log: note },
  fetchImpl: async (url, init) => {
    sent.push(JSON.parse(init.body));
    return reply();
  }
});
let caller = 1;
async function ask(body, ip = `10.1.0.${caller++}`) {
  const res = { code: 200, setHeader() {}, status(code) { this.code = code; return this; }, json(b) { this.body = b; return this; } };
  await handler({ socket: { remoteAddress: ip }, headers: {}, body }, res);
  return res;
}
const drawing = 'data:image/jpeg;base64,RFJBV0lORw==';
const made = { dataUri: 'data:image/webp;base64,QUJDRA==', model: STUDIO_MODEL, cutout: true };

reply = () => answered(made);
const buddy = await ask({ kind: 'pet_toy', idea: 'a stripy buddy', drawing, prompt: 'something else', seed: 5 });
assert.deepEqual(buddy.body, { success: true, imageUrl: made.dataUri, seed: 5 });
assert.deepEqual([sent[0].mode, sent[0].model, sent[0].cutout, sent[0].seed, sent[0].referenceImages], ['item', STUDIO_MODEL, true, 5, [drawing]]);
assert.match(sent[0].prompt, /child's drawing: a stripy buddy\..*toy object: keep its outline/);
assert.doesNotMatch(sent[0].prompt, /something else/);
// Klein reads at most 2000 characters.
for (const kind of STUDIO_KINDS) {
  await ask({ kind, drawing });
  assert.doesNotMatch(sent.at(-1).prompt, /undefined/, kind);
  await ask({ kind, idea: 'x'.repeat(300), drawing });
  assert.ok(sent.at(-1).prompt.length <= 2000, kind);
}

const before = sent.length;
for (const [body, reason] of [
  [{ kind: 'poem', drawing }, 'request'], [{ kind: 'snack' }, 'request'], [{ kind: 'snack', drawing: 'https://example.org/a.png' }, 'request'],
  [{ kind: 'snack', drawing: 'data:image/svg+xml;base64,QUJD' }, 'request'], [{ kind: 'snack', drawing: `data:image/jpeg;base64,${'A'.repeat(546001)}` }, 'request'],
  [{ kind: 'snack', idea: 'a gun', drawing }, 'words'], [{ kind: 'snack', idea: 'a spider', avoidTopics: ['spider'], drawing }, 'words']
]) {
  const res = await ask(body);
  assert.deepEqual([res.code, res.body.reason], [400, reason]);
}
assert.equal(sent.length, before);

for (const [make, code, reason] of [
  [() => answered({}, 429), 429, 'limit'], [() => { throw new Error('no network'); }, 503, 'offline'],
  [() => answered({ ...made, cutout: false }), 502, 'failed']
]) {
  reply = make;
  const res = await ask({ kind: 'snack', drawing });
  assert.deepEqual([res.code, res.body], [code, { success: false, reason }]);
}
assert.equal((await ask({ kind: 'snack', drawing }, '203.0.113.5')).code, 401);
assert.ok(!logged.some((line) => line.includes('RFJBV0lORw')), 'the drawing is never logged');
assert.ok(fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8').includes("app.post('/api/studio/drawing', requireImageAuth,"));

console.log('✅ PASS: the reward studio drawing route sends the drawing to klein 4B only, and never logs it');

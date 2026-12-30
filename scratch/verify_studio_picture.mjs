// The reward studio's picture route: prompts built on the server, klein 4B only, no stand-in picture, kid-safe words, and the same sign-in and rate limit as the picture route. No network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createStudioPictureHandler, STUDIO_KINDS, STUDIO_MODEL } from '../server/studioService.js';

const sent = [];
let reply;
const answered = (json, status = 200) => ({ ok: status < 300, status, headers: { get: () => 'application/json' }, json: async () => json });
const deps = {
  env: { ALLOW_UNAUTHENTICATED_LOCAL_IMAGE_PROXY: '1', CLOUDFLARE_IMAGE_API_URL: 'https://worker.example/' },
  logger: { info() {}, warn() {}, error() {}, log() {} },
  fetchImpl: async (url, init) => {
    sent.push({ url: String(url), origin: init.headers.Origin || init.headers.get?.('Origin'), body: JSON.parse(init.body) });
    return reply();
  }
};
const picture = createStudioPictureHandler(deps);

let caller = 1;
async function ask(handler, body, { ip = `10.0.0.${caller++}`, headers = {} } = {}) {
  const res = { code: 200, setHeader() {}, status(code) { this.code = code; return this; }, json(b) { this.body = b; return this; } };
  await handler({ socket: { remoteAddress: ip }, headers, body }, res);
  return res;
}
const drawn = { dataUri: 'data:image/webp;base64,QUJDRA==', model: STUDIO_MODEL, cutout: true };

// The prompt is the server's own, and only klein 4B draws.
reply = () => answered(drawn);
const hat = await ask(picture, { kind: 'pet_gear', idea: 'a yellow sun hat', prompt: 'something else', model: 'other', seed: 7 });
assert.deepEqual(hat.body, { success: true, imageUrl: drawn.dataUri, seed: 7 });
assert.equal(sent[0].url, 'https://worker.example/');
assert.equal(sent[0].origin, 'https://little-heroes-quest-8842.web.app');
assert.equal(sent[0].body.model, STUDIO_MODEL);
assert.equal(sent[0].body.fallback, false);
assert.equal(sent[0].body.cutout, true);
assert.match(sent[0].body.prompt, /^Soft 3D vinyl toy object.*a yellow sun hat: a yellow sun hat Only this one object/);
assert.doesNotMatch(sent[0].body.prompt, /something else/);
await ask(picture, { kind: 'badge', idea: 'brave teeth', name: 'Brave Badge' });
assert.match(sent[1].body.prompt, /Brave Badge: brave teeth Made as one chunky round pin badge/);

// A villain's later looks are drawn from the first one.
const reference = 'data:image/png;base64,QUJDRA==';
await ask(picture, { kind: 'villain', idea: 'a grumpy sock' });
assert.match(sent[2].body.prompt, /toy figure.*A funny character: a grumpy sock\./);
await ask(picture, { kind: 'villain', idea: 'a grumpy sock', look: 3, reference, seed: 9 });
assert.deepEqual([sent[3].body.mode, sent[3].body.referenceImages, sent[3].body.seed, 'fallback' in sent[3].body], ['item', [reference], 9, false]);
assert.match(sent[3].body.prompt, /exact same character as in image 0, a grumpy sock.*dizzy/);

// Bad requests and words that are not for kids never reach the Worker.
const before = sent.length;
for (const [body, reason] of [
  [{ kind: 'poem', idea: 'x' }, 'request'], [{ kind: 'badge', idea: ' ' }, 'request'], [{ kind: 'badge', idea: 'x'.repeat(301) }, 'request'],
  [{ kind: 'villain', idea: 'a sock', look: 5 }, 'request'], [{ kind: 'villain', idea: 'a sock', look: 2 }, 'request'],
  [{ kind: 'villain', idea: 'a sock', look: 2, reference: 'https://example.org/a.png' }, 'request'],
  [{ kind: 'badge', idea: 'a gun' }, 'words'], [{ kind: 'badge', idea: 'a cup', name: 'Stupid Cup' }, 'words'],
  [{ kind: 'badge', idea: 'a spider', avoidTopics: ['spider'] }, 'words']
]) {
  const res = await ask(picture, body);
  assert.deepEqual([res.code, res.body.reason], [400, reason], JSON.stringify(body).slice(0, 80));
}
assert.equal(sent.length, before);

// No stand-in picture: the app is told why.
for (const [make, code, reason] of [
  [() => answered({}, 429), 429, 'limit'],
  [() => answered({}, 502), 502, 'failed'],
  [() => { throw new Error('no network'); }, 503, 'offline'],
  [() => answered({ ...drawn, model: '@cf/black-forest-labs/flux-1-schnell' }), 502, 'failed'],
  [() => answered({ ...drawn, cutout: false }), 502, 'failed']
]) {
  reply = make;
  const res = await ask(picture, { kind: 'snack', idea: 'a crunchy apple' });
  assert.deepEqual([res.code, res.body], [code, { success: false, reason }]);
}

// Signed-out callers are refused, and one caller can't go on past the picture route's limit.
assert.equal((await ask(picture, { kind: 'badge', idea: 'star' }, { ip: '203.0.113.5' })).code, 401);
reply = () => answered(drawn);
let last;
for (let i = 0; i < 31; i += 1) last = await ask(picture, { kind: 'badge', idea: 'star' }, { ip: '10.9.9.9' });
assert.deepEqual([last.code, last.body.reason], [429, 'limit']);

const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
assert.ok(server.includes("app.post('/api/studio/picture', requireImageAuth,"));
assert.equal(STUDIO_KINDS.length, 9);

console.log('✅ PASS: the reward studio picture route builds its own prompt, uses klein 4B only and checks the words');

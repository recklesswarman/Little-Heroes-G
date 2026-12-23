// The Cloudflare image Worker and the server's illustration route, with no network.
// Active fallback chain: FLUX.1 schnell, then FLUX.2 klein 4B and 9B; Phoenix is opt-in only.
import assert from 'node:assert';
import worker, { buildModelOrder, buildModelInput, resultToBytes } from '../cloudflare-worker/worker.js';

let failed = 0;
async function check(desc, fn) {
  try { await fn(); console.log(`  ok - ${desc}`); }
  catch (e) { failed++; console.error(`  FAIL - ${desc}: ${e.message}`); }
}
console.log('image worker');

const FLUX = '@cf/black-forest-labs/flux-1-schnell';
const KLEIN = '@cf/black-forest-labs/flux-2-klein-4b';
const KLEIN_9B = '@cf/black-forest-labs/flux-2-klein-9b';
const PHOENIX = '@cf/leonardo/phoenix-1.0';
const ORIGIN = 'https://little-heroes-quest-8842.web.app';
const jpeg = () => { const b = new Uint8Array(4000); b[0] = 0xff; b[1] = 0xd8; return b; };
const b64 = (bytes) => Buffer.from(bytes).toString('base64');

function call(env, body, { origin = ORIGIN, method = 'POST' } = {}) {
  return worker.fetch(new Request('https://w.example/', {
    method, headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) },
    body: method === 'POST' ? JSON.stringify(body) : undefined
  }), env);
}
/** A fake Workers AI binding: `models` maps model id -> function(input) returning a result or throwing. */
function fakeAI(models, log = []) {
  return { run: async (model, input) => { log.push({ model, input }); const fn = models[model]; if (!fn) throw new Error(`5028: ${model} was deprecated on 2026-11-20`); return fn(input); } };
}

await check('the chain is FLUX, then klein 4B and 9B; Phoenix is opt-in only', () => {
  assert.deepStrictEqual(buildModelOrder(FLUX), [FLUX, KLEIN, KLEIN_9B]);
  assert.deepStrictEqual(buildModelOrder(KLEIN), [KLEIN, FLUX, KLEIN_9B]);
  const p = buildModelOrder(PHOENIX);
  assert.strictEqual(p[0], PHOENIX, 'Phoenix only when asked for');
  assert.ok(!buildModelOrder(FLUX).includes(PHOENIX), 'Phoenix is never a fallback (it costs far more of the allowance)');
});
await check('FLUX gets the long prompt and steps only; klein gets multipart with no reference picture', async () => {
  const args = { prompt: 'LONG '.repeat(600), seed: 9, negative_prompt: 'bad' };
  const f = await buildModelInput(FLUX, args);
  assert.deepStrictEqual(Object.keys(f).sort(), ['prompt', 'steps']);
  assert.ok(f.prompt.length <= 2000 && f.steps >= 1 && f.steps <= 8);
  for (const model of [KLEIN, KLEIN_9B]) {
    const k = await buildModelInput(model, args);
    assert.ok(k.multipart && /multipart\/form-data/.test(k.multipart.contentType));
    const text = await new Response(k.multipart.body).text();
    assert.ok(text.includes('name="prompt"') && text.includes('name="seed"') && !text.includes('input_image_0'));
    assert.ok(!text.includes('Keep the exact same hero'), 'the prompt is used as is, not the reference wording');
  }
});
await check('model output is read both ways: FLUX JSON with base64, and a binary stream', async () => {
  const bytes = jpeg();
  assert.strictEqual((await resultToBytes({ image: b64(bytes) })).byteLength, 4000);
  assert.strictEqual((await resultToBytes(new Response(bytes).body)).byteLength, 4000);
});
await check('a working first model: a JSON data URI that names the model, no fallback noted', async () => {
  const log = [];
  const res = await call({ AI: fakeAI({ [FLUX]: () => ({ image: b64(jpeg()) }) }, log) }, { prompt: 'a long detailed prompt', model: FLUX, format: 'base64' });
  const body = await res.json();
  assert.strictEqual(res.status, 200);
  assert.ok(body.dataUri.startsWith('data:image/jpeg;base64,'));
  assert.strictEqual(body.model, FLUX);
  assert.strictEqual(body.fallbackFrom, undefined);
  assert.strictEqual(log.length, 1);
});
await check('unsupported model IDs return 400 without calling AI, and extra JSON keys from older clients are ignored', async () => {
  const log = [];
  const badRes = await call({ AI: fakeAI({ [FLUX]: () => ({ image: b64(jpeg()) }) }, log) }, { prompt: 'p', model: '@cf/blackforestlabs/flux-1-schnell', format: 'base64' });
  assert.strictEqual(badRes.status, 400);
  assert.strictEqual(log.length, 0);
  const okRes = await call({ AI: fakeAI({ [FLUX]: () => ({ image: b64(jpeg()) }) }, log) }, { prompt: 'p', extraLegacyField: 'ignored', model: FLUX, format: 'base64' });
  const body = await okRes.json();
  assert.strictEqual(okRes.status, 200);
  assert.strictEqual(body.model, FLUX);
  assert.deepStrictEqual(log.map(l => l.model), [FLUX]);
});
await check('FLUX failing falls back to klein 4B, and the response says what happened', async () => {
  const log = [];
  const res = await call({ AI: fakeAI({ [KLEIN]: () => new Response(jpeg()).body }, log) }, { prompt: 'p', model: FLUX, format: 'base64' });
  const body = await res.json();
  assert.strictEqual(res.status, 200);
  assert.strictEqual(body.model, KLEIN);
  assert.strictEqual(body.fallbackFrom[0].model, FLUX);
  assert.deepStrictEqual(log.map(l => l.model), [FLUX, KLEIN]);
});
await check('every model failing returns 502 and lists what EACH model said (not only the last fallback)', async () => {
  const res = await call({ AI: fakeAI({}) }, { prompt: 'p', model: FLUX, format: 'base64' });
  const body = await res.json();
  assert.strictEqual(res.status, 502);
  assert.strictEqual(body.attempts.length, 3);
  assert.strictEqual(body.attempts[0].model, FLUX);
  for (const a of body.attempts) assert.ok(body.details.includes(a.model), `details mention ${a.model}`);
});
await check('a model that returns almost nothing counts as a failure and the next model is tried', async () => {
  const res = await call({ AI: fakeAI({ [FLUX]: () => ({ image: b64(new Uint8Array(10)) }), [KLEIN]: () => new Response(jpeg()).body }) }, { prompt: 'p', model: FLUX, format: 'base64' });
  const body = await res.json();
  assert.strictEqual(body.model, KLEIN);
});
await check('raw image format returns bytes with the real type and the model in a header', async () => {
  const res = await call({ AI: fakeAI({ [FLUX]: () => ({ image: b64(jpeg()) }) }) }, { prompt: 'p', model: FLUX, format: 'image' });
  assert.strictEqual(res.headers.get('Content-Type'), 'image/jpeg');
  assert.strictEqual(res.headers.get('X-Image-Model'), FLUX);
  assert.strictEqual((await res.arrayBuffer()).byteLength, 4000);
});
await check('access rules are unchanged: only allowed origins, valid prompt and model, rate limit', async () => {
  const ai = { AI: fakeAI({ [FLUX]: () => ({ image: b64(jpeg()) }) }) };
  assert.strictEqual((await call(ai, { prompt: 'p', model: FLUX }, { origin: 'https://evil.example' })).status, 403);
  assert.strictEqual((await call(ai, { prompt: 'p', model: FLUX }, { origin: null })).status, 403);
  assert.strictEqual((await call(ai, { model: FLUX })).status, 400);
  assert.strictEqual((await call(ai, { prompt: 'x'.repeat(4001), model: FLUX })).status, 400);
  assert.strictEqual((await call(ai, { prompt: 'p', model: '@cf/some/other-model' })).status, 400);
  assert.strictEqual((await call({ ...ai, RATE_LIMITER: { limit: async () => ({ success: false }) } }, { prompt: 'p', model: FLUX })).status, 429);
  assert.strictEqual((await call({}, { prompt: 'p', model: FLUX })).status, 500);
  const health = await call(ai, null, { method: 'GET' });
  assert.deepStrictEqual((await health.json()).models[0], FLUX);
});
await check('the server route: the two scenes of a chapter are separate pictures (the cache key includes the scene)', async () => {
  const { handleStoryIllustrationRequest } = await import('../server/imageGenService.js');
  const realFetch = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return { ok: true, headers: { get: () => 'application/json' }, json: async () => ({ dataUri: `data:image/jpeg;base64,${b64(jpeg())}` }) }; };
  const run = async (extra) => { let out; await handleStoryIllustrationRequest({ imageAuth: { uid: 'verify-image-worker-user' }, body: { sessionId: 's1', chapterIndex: 0, chapterText: 'The child and the dino walked along the glowing hill. They found a lantern under the silver bridge.', realmName: 'Starlight Woods', heroName: 'Ada', petName: 'Rex', format: 'base64', ...extra } }, { json: (o) => { out = o; return o; }, status: () => ({ json: (o) => { out = o; } }) }); return out; };
  try {
    const a = await run({ sceneType: 'scene_a' });
    const b = await run({ sceneType: 'scene_b' });
    const a2 = await run({ sceneType: 'scene_a' });
    assert.ok(a.success && b.success);
    assert.strictEqual(a.cached, undefined, 'first request is generated');
    assert.strictEqual(b.cached, undefined, 'scene B is NOT served scene A\'s cached picture');
    assert.strictEqual(a2.cached, true, 'asking for scene A again is cached');
    assert.strictEqual(sent.length, 2);
    assert.notStrictEqual(sent[0].prompt, sent[1].prompt, 'different prompts for the two scenes');
    assert.strictEqual(sent[0].model, FLUX);
    assert.ok(sent[0].prompt.split(/\s+/).length >= 110, 'the built-in prompt is detailed');
    assert.deepStrictEqual(Object.keys(sent[0]).sort(), ['format', 'model', 'negative_prompt', 'prompt', 'seed']);
    assert.ok(!/\b(pink|purple)\b/i.test(sent[0].prompt), 'no colour is named to be avoided');
  } finally { globalThis.fetch = realFetch; }
});

await check('FLUX base64 passthrough does not call btoa and passes at most 4 chars to atob', async () => {
  const bytes = jpeg();
  const payload = b64(bytes);
  const realAtob = globalThis.atob;
  const realBtoa = globalThis.btoa;
  const atobLens = [];
  let btoaCalls = 0;
  globalThis.atob = (str) => { atobLens.push(String(str).length); return realAtob(str); };
  globalThis.btoa = (str) => { btoaCalls++; return realBtoa(str); };
  try {
    const res = await call({ AI: fakeAI({ [FLUX]: () => ({ image: payload }) }) }, { prompt: 'starry sky', model: FLUX, format: 'base64', cutout: false });
    const body = await res.json();
    assert.strictEqual(res.status, 200);
    assert.strictEqual(body.mimeType, 'image/jpeg');
    assert.strictEqual(body.dataUri, `data:image/jpeg;base64,${payload}`);
    assert.strictEqual(btoaCalls, 0, 'btoa must not be called on FLUX base64 passthrough');
    assert.ok(atobLens.length >= 1, 'atob should sniff the header');
    assert.ok(atobLens.every((len) => len <= 4), `atob received more than 4 characters: ${atobLens.join(', ')}`);
  } finally {
    globalThis.atob = realAtob;
    globalThis.btoa = realBtoa;
  }
});
await check('FLUX base64 passthrough preserves dataUri, mimeType, and logged bytes for PNG, JPEG, WebP, and whitespace-padded strings', async () => {
  const makePayload = (h0, h1, size) => { const b = new Uint8Array(size); b[0] = h0; b[1] = h1; return b; };
  const cases = [
    { name: 'png', bytes: makePayload(0x89, 0x50, 4000), mime: 'image/png', format: 'base64' },
    { name: 'jpeg', bytes: makePayload(0xff, 0xd8, 4001), mime: 'image/jpeg', format: 'json' },
    { name: 'webp', bytes: makePayload(0x52, 0x49, 4002), mime: 'image/webp', format: 'base64' },
    { name: 'fallback-jpeg', bytes: makePayload(0x00, 0x01, 4000), mime: 'image/jpeg', format: 'json' },
  ];
  for (const tc of cases) {
    const encoded = b64(tc.bytes);
    const padded = tc.name === 'png' ? `  \n${encoded}\n  ` : encoded;
    const logs = [];
    const origLog = console.log;
    console.log = (line) => { logs.push(line); };
    let res;
    try {
      res = await call({ AI: fakeAI({ [FLUX]: () => ({ image: padded }) }) }, { prompt: tc.name, model: FLUX, format: tc.format, cutout: false });
    } finally {
      console.log = origLog;
    }
    const body = await res.json();
    assert.strictEqual(res.status, 200, tc.name);
    assert.strictEqual(body.mimeType, tc.mime, `${tc.name} mimeType`);
    assert.strictEqual(body.dataUri, `data:${tc.mime};base64,${encoded}`, `${tc.name} dataUri`);
    const genLog = logs.map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((e) => e && e.event === 'image_generated');
    assert.ok(genLog, `${tc.name} emitted image_generated log`);
    assert.strictEqual(genLog.bytes, tc.bytes.byteLength, `${tc.name} logged decoded byteLength`);
  }
});
await check('FLUX base64 payload under 1,000 decoded bytes falls back to the next model in MODEL_CHAIN', async () => {
  const small999 = new Uint8Array(999);
  small999[0] = 0xff; small999[1] = 0xd8;
  const exact1000 = new Uint8Array(1000);
  exact1000[0] = 0x89; exact1000[1] = 0x50;
  const log = [];
  const resFallback = await call({ AI: fakeAI({ [FLUX]: () => ({ image: b64(small999) }), [KLEIN]: () => ({ image: b64(exact1000) }) }, log) }, { prompt: 'p', model: FLUX, format: 'base64' });
  const bodyFallback = await resFallback.json();
  assert.strictEqual(resFallback.status, 200);
  assert.strictEqual(bodyFallback.model, KLEIN);
  assert.strictEqual(bodyFallback.mimeType, 'image/png');
  assert.strictEqual(bodyFallback.fallbackFrom[0].model, FLUX);
  assert.ok(bodyFallback.fallbackFrom[0].error.includes('999 bytes'));
  assert.deepStrictEqual(log.map(l => l.model), [FLUX, KLEIN]);
});
await check('edit and reference-image FLUX base64 responses pass through without calling btoa', async () => {
  const imgBytes = jpeg();
  const imgB64 = b64(imgBytes);
  const inputUri = `data:image/jpeg;base64,${imgB64}`;
  const realBtoa = globalThis.btoa;
  let btoaCalls = 0;
  globalThis.btoa = (str) => { btoaCalls++; return realBtoa(str); };
  try {
    const editRes = await call({ AI: fakeAI({ [KLEIN]: () => ({ image: imgB64 }) }) }, { prompt: 'add a hat', mode: 'edit', image: inputUri, format: 'base64', cutout: false });
    const editBody = await editRes.json();
    assert.strictEqual(editRes.status, 200);
    assert.strictEqual(editBody.edited, true);
    assert.strictEqual(editBody.dataUri, inputUri);
    const refRes = await call({ AI: fakeAI({ [KLEIN]: () => ({ image: imgB64 }) }) }, { prompt: 'same hero in forest', referenceImages: [inputUri], format: 'base64', cutout: false });
    const refBody = await refRes.json();
    assert.strictEqual(refRes.status, 200);
    assert.strictEqual(refBody.usedReferences, 1);
    assert.strictEqual(refBody.dataUri, inputUri);
    assert.strictEqual(btoaCalls, 0, 'btoa must not be called for edit or reference passthrough');
  } finally {
    globalThis.btoa = realBtoa;
  }
});

if (failed) { console.error(`${failed} check(s) failed`); process.exit(1); }
console.log('all passed');
process.exit(0);

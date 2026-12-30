// The Worker's text route (POST /text): secret, request checks and the daily neuron stop. Workers AI is faked.
import assert from 'node:assert';
import worker, { DailyImageCounter } from '../cloudflare-worker/worker.js';

let failed = 0;
async function check(desc, fn) {
  try { await fn(); console.log(`  ok - ${desc}`); }
  catch (e) { failed++; console.error(`  FAIL - ${desc}: ${e.message}`); }
}
console.log('worker text route');

const SECRET = 'made-up-test-secret';
function makeEnv({ usage = { neurons: 50 }, fail = false, ...over } = {}) {
  const store = new Map();
  const counter = new DailyImageCounter({ storage: { get: async (k) => store.get(k), put: async (k, v) => { store.set(k, v); } } }, {});
  const runs = [];
  const env = {
    TEXT_API_SECRET: SECRET,
    AI: { run: async (model, input) => { runs.push({ model, input }); if (fail) throw new Error('boom'); return { choices: [{ message: { content: 'Hi' } }], usage }; } },
    DAILY_IMAGE_COUNTER: { idFromName: (name) => name, get: () => ({ fetch: (url, init) => counter.fetch(new Request(url, init)) }) },
    ...over
  };
  return { env, runs, spent: () => [...store].find(([k]) => k.startsWith('neurons:'))?.[1] ?? 0 };
}
const hello = { messages: [{ role: 'user', content: 'Hello' }] };
const call = (env, body = hello, secret = SECRET, headers = {}) => worker.fetch(new Request('https://w.example/text', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(secret ? { Authorization: `Bearer ${secret}` } : {}), ...headers },
  body: JSON.stringify(body)
}), env);

await check('off without the secret, and closed to a wrong or missing one, whatever the Origin says', async () => {
  const off = makeEnv({ TEXT_API_SECRET: '' });
  assert.strictEqual((await call(off.env)).status, 503);
  const { env, runs } = makeEnv();
  const origin = { Origin: 'https://little-heroes-quest-8842.web.app' };
  assert.strictEqual((await call(env, hello, null, origin)).status, 401);
  const wrong = await call(env, hello, `${SECRET}x`, origin);
  assert.strictEqual(wrong.status, 401);
  assert.strictEqual(wrong.headers.get('Access-Control-Allow-Origin'), null);
  assert.strictEqual(runs.length + off.runs.length, 0);
});

await check('runs Gemma with thinking off and a capped answer, and counts what Cloudflare says it cost', async () => {
  const { env, runs, spent } = makeEnv();
  const res = await call(env, { ...hello, max_completion_tokens: 999999, response_format: { type: 'json_object' } });
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await res.json()).result.choices[0].message.content, 'Hi');
  assert.strictEqual(runs[0].model, '@cf/google/gemma-4-26b-a4b-it');
  assert.strictEqual(runs[0].input.max_completion_tokens, 5000);
  assert.deepStrictEqual(runs[0].input.chat_template_kwargs, { enable_thinking: false });
  assert.deepStrictEqual(runs[0].input.response_format, { type: 'json_object' });
  assert.strictEqual(spent(), 50);
});

await check('pictures only as base64, and junk is refused before the model', async () => {
  const { env, runs } = makeEnv();
  const picture = (url) => ({ messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url } }] }] });
  assert.strictEqual((await call(env, picture('https://example.com/a.png'))).status, 400);
  assert.strictEqual((await call(env, { messages: [] })).status, 400);
  assert.strictEqual((await call(env, { messages: [{ role: 'boss', content: 'x' }] })).status, 400);
  assert.strictEqual(runs.length, 0);
  assert.strictEqual((await call(env, picture('data:image/png;base64,AAAA'))).status, 200);
});

await check('the daily stop: nothing runs without room, and a failed try stays booked', async () => {
  const full = makeEnv({ DAILY_TEXT_NEURONS: '57', usage: { neurons: 55 } });
  const short = { ...hello, max_completion_tokens: 100 };
  assert.strictEqual((await call(full.env, short)).status, 200);
  const res = await call(full.env, short);
  assert.strictEqual(res.status, 429);
  assert.ok(Number(res.headers.get('Retry-After')) > 0);
  assert.strictEqual(full.runs.length, 1);
  const broken = makeEnv({ fail: true });
  assert.strictEqual((await call(broken.env, short)).status, 502);
  assert.ok(broken.spent() > 0);
  const uncounted = makeEnv({ DAILY_IMAGE_COUNTER: undefined });
  assert.strictEqual((await call(uncounted.env)).status, 503);
  assert.strictEqual(uncounted.runs.length, 0);
});

await check('without usage.neurons the tokens are counted', async () => {
  const { env, spent } = makeEnv({ usage: { prompt_tokens: 1000, completion_tokens: 1000 } });
  await call(env);
  assert.ok(Math.abs(spent() - 36.364) < 0.001, String(spent()));
});

process.exit(failed ? 1 : 0);

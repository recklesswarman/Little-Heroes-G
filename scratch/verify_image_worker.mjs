// The Cloudflare image Worker and the server's illustration route, with no network.
// Active fallback chain: FLUX.1 schnell, then FLUX.2 klein 4B and 9B; Phoenix is opt-in only.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import worker, {
  buildModelOrder,
  buildModelInput,
  resultToBytes,
  DailyImageCounter,
  recordDailyImageUsage,
  markDailyQuotaAlertDelivered,
  dispatchWorkerQuotaAlert
} from '../cloudflare-worker/worker.js';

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
await check('asking for klein 4B by name draws with klein 4B first', async () => {
  const log = [];
  const res = await call({ AI: fakeAI({ [KLEIN]: () => new Response(jpeg()).body, [FLUX]: () => ({ image: b64(jpeg()) }) }, log) }, { prompt: 'p', model: KLEIN, format: 'base64' });
  assert.strictEqual(res.status, 200);
  const body = await res.json();
  assert.strictEqual(body.model, KLEIN);
  assert.deepStrictEqual(log.map(l => l.model), [KLEIN]);
});

await check('klein 4B failing with references goes to FLUX next, not klein again', async () => {
  const log = [];
  const res = await call({ AI: fakeAI({ [FLUX]: () => ({ image: b64(jpeg()) }) }, log) }, { prompt: 'p', model: KLEIN, referenceImages: [`data:image/jpeg;base64,${b64(jpeg())}`], format: 'base64' });
  assert.strictEqual(res.status, 200);
  const body = await res.json();
  assert.strictEqual(body.model, FLUX);
  assert.deepStrictEqual(log.map(l => l.model), [KLEIN, FLUX]);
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

function captureWarns(fn) {
  const warns = [];
  const origWarn = console.warn;
  console.warn = (...args) => warns.push(args.join(' '));
  return Promise.resolve()
    .then(fn)
    .then((res) => {
      console.warn = origWarn;
      const parsed = warns.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      return { res, warns, parsed };
    }, (err) => {
      console.warn = origWarn;
      throw err;
    });
}

await check('quota alert failures log structured warnings with trace fields on HTTP 401/403/500, network errors, and missing NTFY_URL without leaking secrets', async () => {
  const traceFields = {
    requestId: 'req-alert-trace-1',
    traceId: '0123456789abcdef0123456789abcdef',
    spanId: '0123456789abcdef'
  };
  const usage = { count: 70, limit: 100, warningThreshold: 70, alertThreshold: 70, shouldAlert: true, date: '2026-12-22' };
  const secretAlertToken = 'super-secret-alert-api-token-98765';
  const secretNtfyToken = 'super-secret-ntfy-ops-token-54321';

  for (const status of [401, 403, 500]) {
    const { res, warns, parsed } = await captureWarns(() => dispatchWorkerQuotaAlert(
      {
        ALERT_API_URL: 'https://app.example.com/api/notify',
        ALERT_API_TOKEN: secretAlertToken,
        NTFY_URL: 'https://ntfy.example.ts.net',
        NTFY_OPS_TOPIC: 'worker-ops',
        NTFY_OPS_TOKEN: secretNtfyToken
      },
      usage,
      {
        traceFields,
        fetchImpl: async () => ({ ok: false, status })
      }
    ));
    assert.strictEqual(res, false, `expected false when both targets return ${status}`);
    const alertLogs = parsed.filter((e) => e.event === 'quota_alert_failed');
    assert.strictEqual(alertLogs.length, 2, `expected 2 failure logs (alert_api + ntfy) for HTTP ${status}`);
    for (const entry of alertLogs) {
      assert.strictEqual(entry.severity, 'WARNING');
      assert.strictEqual(entry.requestId, traceFields.requestId);
      assert.strictEqual(entry.traceId, traceFields.traceId);
      assert.strictEqual(entry.spanId, traceFields.spanId);
      assert.strictEqual(entry.status, status);
      assert.strictEqual(entry.thresholdPct, 70);
      assert.strictEqual(entry.utcDate, '2026-12-22');
    }
    const raw = warns.join('\n');
    assert.ok(!raw.includes(secretAlertToken), 'ALERT_API_TOKEN must never be logged');
    assert.ok(!raw.includes(secretNtfyToken), 'NTFY_OPS_TOKEN must never be logged');
  }

  // ALERT_API_URL network throw still falls through to direct NTFY_URL and logs alert_api failure
  const calledUrls = [];
  const { res: fallbackOk, parsed: fallbackParsed } = await captureWarns(() => dispatchWorkerQuotaAlert(
    {
      ALERT_API_URL: 'https://app.example.com/api/notify',
      ALERT_API_TOKEN: secretAlertToken,
      NTFY_URL: 'https://ntfy.example.ts.net',
      NTFY_OPS_TOPIC: 'worker-ops'
    },
    usage,
    {
      traceFields,
      fetchImpl: async (url) => {
        calledUrls.push(url);
        if (new URL(url).pathname === '/api/notify') throw new Error('ECONNRESET');
        return { ok: true, status: 200 };
      }
    }
  ));
  assert.strictEqual(fallbackOk, true, 'network error on ALERT_API_URL must fall through to direct NTFY_URL');
  assert.strictEqual(calledUrls.length, 2);
  const apiErrLog = fallbackParsed.find((e) => e.event === 'quota_alert_failed' && e.target === 'alert_api');
  assert.ok(apiErrLog, 'expected quota_alert_failed log for ALERT_API_URL network error');
  assert.strictEqual(apiErrLog.requestId, traceFields.requestId);
  assert.strictEqual(apiErrLog.traceId, traceFields.traceId);
  assert.strictEqual(apiErrLog.spanId, traceFields.spanId);
  assert.strictEqual(apiErrLog.status, null);
  assert.strictEqual(apiErrLog.thresholdPct, 70);
  assert.strictEqual(apiErrLog.utcDate, '2026-12-22');

  // Missing NTFY_URL logs structured warning with trace fields
  const { res: missingRes, parsed: missingParsed } = await captureWarns(() => dispatchWorkerQuotaAlert(
    {},
    usage,
    { traceFields, fetchImpl: async () => ({ ok: true, status: 200 }) }
  ));
  assert.strictEqual(missingRes, false);
  const missingLog = missingParsed.find((e) => e.event === 'quota_alert_failed');
  assert.ok(missingLog, 'expected quota_alert_failed log when NTFY_URL is missing');
  assert.strictEqual(missingLog.requestId, traceFields.requestId);
  assert.strictEqual(missingLog.traceId, traceFields.traceId);
  assert.strictEqual(missingLog.spanId, traceFields.spanId);
  assert.strictEqual(missingLog.status, null);
  assert.strictEqual(missingLog.thresholdPct, 70);
  assert.strictEqual(missingLog.utcDate, '2026-12-22');
});

await check('failed quota alerts retry after cooldown in both Durable Object and KV stores, then suppress after confirmed delivery', async () => {
  const baseNow = Date.UTC(2026, 11, 22, 12, 0, 0);
  const COOLDOWN = 15 * 60 * 1000;

  const makeDoEnv = () => {
    const store = new Map();
    const doInstance = new DailyImageCounter({
      storage: {
        get: async (k) => store.get(k),
        put: async (k, v) => { store.set(k, v); }
      }
    }, {});
    store.set('count:2026-12-22', 69);
    return {
      store,
      env: {
        DAILY_IMAGE_LIMIT: '100',
        DAILY_IMAGE_COUNTER: {
          idFromName: (name) => name,
          get: () => ({ fetch: (url, init) => doInstance.fetch(new Request(url, init)) })
        }
      }
    };
  };

  const makeKvEnv = () => {
    const store = new Map();
    store.set('daily-images:2026-12-22', '69');
    return {
      store,
      env: {
        DAILY_IMAGE_LIMIT: '100',
        DAILY_IMAGE_COUNTER: {
          get: async (k) => store.get(k) ?? null,
          put: async (k, v) => { store.set(k, v); }
        }
      }
    };
  };

  for (const [label, factory] of [['Durable Object', makeDoEnv], ['KV fallback', makeKvEnv]]) {
    const { store, env } = factory();

    // 70/100: exact crossing -> warningThreshold=70, alertThreshold=70, shouldAlert=true
    const u70 = await recordDailyImageUsage(env, { now: baseNow });
    assert.strictEqual(u70.count, 70, `${label}: count 70`);
    assert.strictEqual(u70.warningThreshold, 70, `${label}: exact crossing warns 70`);
    assert.strictEqual(u70.alertThreshold, 70, `${label}: alertThreshold 70`);
    assert.strictEqual(u70.shouldAlert, true, `${label}: shouldAlert true at 70`);

    // Delivery fails -> markDailyQuotaAlertDelivered is NOT called.
    // 71/100 within cooldown -> suppressed to prevent burst spam
    const u71 = await recordDailyImageUsage(env, { now: baseNow + 60_000 });
    assert.strictEqual(u71.warningThreshold, null, `${label}: no duplicate warning log at 71`);
    assert.strictEqual(u71.shouldAlert, false, `${label}: cooldown suppresses concurrent retry`);

    // 72/100 after cooldown -> retries 70% alert even though warningThreshold is null
    const u72 = await recordDailyImageUsage(env, { now: baseNow + COOLDOWN + 1000 });
    assert.strictEqual(u72.warningThreshold, null, `${label}: warningThreshold stays null past crossing`);
    assert.strictEqual(u72.alertThreshold, 70, `${label}: retries 70% threshold`);
    assert.strictEqual(u72.shouldAlert, true, `${label}: shouldAlert true on retry`);

    // Delivery succeeds -> markDailyQuotaAlertDelivered persists confirmed delivery
    const marked = await markDailyQuotaAlertDelivered(env, u72, { now: baseNow + COOLDOWN + 2000 });
    assert.strictEqual(marked, true, `${label}: markDailyQuotaAlertDelivered returns true`);

    // 73/100 after another cooldown -> suppressed because 70% was confirmed delivered
    const u73 = await recordDailyImageUsage(env, { now: baseNow + 2 * COOLDOWN + 5000 });
    assert.strictEqual(u73.shouldAlert, false, `${label}: suppressed after confirmed 70% delivery`);
    assert.strictEqual(u73.alertThreshold, null, `${label}: alertThreshold null once alerted`);

    // Jump to 89 -> 90/100 still triggers 90% alert
    if (label === 'Durable Object') store.set('count:2026-12-22', 89);
    else store.set('daily-images:2026-12-22', '89');
    const u90 = await recordDailyImageUsage(env, { now: baseNow + 2 * COOLDOWN + 6000 });
    assert.strictEqual(u90.warningThreshold, 90, `${label}: crosses 90%`);
    assert.strictEqual(u90.alertThreshold, 90, `${label}: alertThreshold 90`);
    assert.strictEqual(u90.shouldAlert, true, `${label}: shouldAlert true at 90%`);
  }
});

await check('the firm daily cap: each try is booked before it runs, big models cost more, and nothing runs without room', async () => {
  const makeEnv = (cap, models, log) => {
    const store = new Map();
    const counter = new DailyImageCounter({ storage: { get: async (k) => store.get(k), put: async (k, v) => { store.set(k, v); } } }, {});
    return {
      AI: fakeAI(models, log),
      DAILY_SPEND_CAP: String(cap),
      DAILY_IMAGE_COUNTER: { idFromName: (name) => name, get: () => ({ fetch: (url, init) => counter.fetch(new Request(url, init)) }) }
    };
  };
  const draws = () => ({ image: b64(jpeg()) });
  const log = [];
  const env = makeEnv(2, { [FLUX]: draws, [PHOENIX]: draws }, log);
  assert.strictEqual((await call(env, { prompt: 'p', model: FLUX })).status, 200);
  const big = await call(env, { prompt: 'p', model: PHOENIX });
  assert.strictEqual(big.status, 429, 'one unit left is not enough for Phoenix');
  assert.ok(Number(big.headers.get('Retry-After')) > 0);
  assert.strictEqual((await call(env, { prompt: 'p', model: FLUX })).status, 200);
  assert.strictEqual((await call(env, { prompt: 'p', model: FLUX })).status, 429);
  assert.strictEqual((await call(env, { mode: 'edit', prompt: 'p', image: `data:image/jpeg;base64,${b64(jpeg())}` })).status, 429, 'edits too');
  assert.strictEqual(log.length, 2, 'no model runs once the cap is reached, and no other model steps in');

  const failing = [];
  assert.strictEqual((await call(makeEnv(1, {}, failing), { prompt: 'p', model: FLUX })).status, 429, 'a failed try counts');
  assert.strictEqual(failing.length, 1);

  const never = [];
  const broken = { AI: fakeAI({ [FLUX]: draws }, never), DAILY_IMAGE_COUNTER: { idFromName: (n) => n, get: () => ({ fetch: async () => { throw new Error('down'); } }) } };
  assert.strictEqual((await call(broken, { prompt: 'p', model: FLUX })).status, 429, 'no counter, no picture');
  assert.strictEqual(never.length, 0);
});

await check('worker.fetch propagates trace fields to quota_alert_failed and marks alerted only after successful delivery', async () => {
  const store = new Map();
  const today = new Date().toISOString().slice(0, 10);
  store.set(`count:${today}`, 69);
  const doInstance = new DailyImageCounter({
    storage: {
      get: async (k) => store.get(k),
      put: async (k, v) => { store.set(k, v); }
    }
  }, {});
  const env = {
    AI: fakeAI({ [FLUX]: () => ({ image: b64(jpeg()) }) }),
    DAILY_IMAGE_LIMIT: '100',
    DAILY_IMAGE_COUNTER: {
      idFromName: (name) => name,
      get: () => ({ fetch: (url, init) => doInstance.fetch(new Request(url, init)) })
    },
    ALERT_API_URL: 'https://app.example.com/api/notify',
    ALERT_API_TOKEN: 'ops-token-0123456789abcdef'
  };

  const traceId = 'fedcba9876543210fedcba9876543210';
  const spanId = 'fedcba9876543210';
  const traceparent = `00-${traceId}-${spanId}-01`;
  const realFetch = globalThis.fetch;
  let shouldSucceed = false;
  globalThis.fetch = async () => (shouldSucceed ? { ok: true, status: 200 } : { ok: false, status: 403 });

  try {
    const bgTasks = [];
    const ctx = { waitUntil: (p) => bgTasks.push(p) };
    const req1 = new Request('https://w.example/generate?syncQuota=1', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: ORIGIN,
        traceparent,
        'X-Request-Id': 'req-e2e-fail-1'
      },
      body: JSON.stringify({ prompt: 'a friendly dinosaur', model: FLUX, format: 'base64' })
    });
    const { parsed: warns1 } = await captureWarns(async () => {
      const res1 = await worker.fetch(req1, env, ctx);
      assert.strictEqual(res1.status, 200);
      await Promise.all(bgTasks);
    });
    const failLog = warns1.find((e) => e.event === 'quota_alert_failed' && e.target === 'alert_api');
    assert.ok(failLog, 'expected quota_alert_failed log from worker.fetch');
    assert.strictEqual(failLog.requestId, 'req-e2e-fail-1');
    assert.strictEqual(failLog.traceId, traceId);
    assert.strictEqual(failLog.spanId, spanId);
    assert.strictEqual(failLog.status, 403);
    assert.strictEqual(store.get(`alerted:${today}:70`), undefined, 'failed alert must not be marked alerted');

    // Expire cooldown and succeed on next request
    store.set(`alert:${today}:70`, Date.now() - 20 * 60 * 1000);
    shouldSucceed = true;
    const bgTasks2 = [];
    const ctx2 = { waitUntil: (p) => bgTasks2.push(p) };
    const req2 = new Request('https://w.example/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: ORIGIN,
        traceparent,
        'X-Request-Id': 'req-e2e-ok-2'
      },
      body: JSON.stringify({ prompt: 'a friendly dinosaur', model: FLUX, format: 'base64' })
    });
    const res2 = await worker.fetch(req2, env, ctx2);
    assert.strictEqual(res2.status, 200);
    await Promise.all(bgTasks2);
    assert.ok(Number(store.get(`alerted:${today}:70`)) > 0, 'successful retry must persist alerted marker');
  } finally {
    globalThis.fetch = realFetch;
  }
});

await check('apphosting.yaml documents the NTFY_OPS_INGEST_TOKEN RUNTIME secret binding', () => {
  // Commented or active: App Hosting fails the whole rollout if the bound secret does not exist yet,
  // so the owner uncomments it after `firebase apphosting:secrets:set NTFY_OPS_INGEST_TOKEN`.
  const content = fs.readFileSync(path.resolve(process.cwd(), 'apphosting.yaml'), 'utf8');
  assert.match(
    content,
    /-\s*variable:\s*NTFY_OPS_INGEST_TOKEN\s*\n[\s#]*secret:\s*NTFY_OPS_INGEST_TOKEN\s*\n[\s#]*availability:\s*\n[\s#]*-\s*RUNTIME\b/
  );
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

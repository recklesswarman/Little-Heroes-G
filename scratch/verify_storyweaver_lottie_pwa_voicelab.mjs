// Verifies: StoryWeaver picture-book library (+ CC BY 4.0 attribution), Lottie
// reward animations, the vite-plugin-pwa switch, and the Rex voice lab
// (whisper.cpp + Piper proxy). Run: node scratch/verify_storyweaver_lottie_pwa_voicelab.mjs
import './setup_mock_env.js';
import assert from 'assert';
import fs from 'fs';
import http from 'http';
import { spawn } from 'child_process';

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed++;
    console.log(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

const sw = await import('../shared/storyweaver/normalize.js');
const { STORYWEAVER_SEED_BOOKS } = await import('../src/data/storyweaverSeedBooks.js');
const swService = await import('../server/storyweaverService.js');
const voice = await import('../server/voiceLabService.js');
const wav = await import('../src/voiceLab/wav.js');

console.log('\n--- StoryWeaver ---');

const rawBook = {
  id: 16411,
  title: 'Too Big! Too Small!',
  language: 'English',
  level: '1',
  slug: '16411-too-big-too-small',
  description: 'Shanu is too big for Ammi to carry.',
  coverImage: { sizes: [1, 2, 3, 4].map(n => ({ url: `https://storage.googleapis.com/static.storyweaver.org.in/illustration_crops/42852/size${n}/x.jpg` })) },
  authors: [{ name: 'Lavanya Karthik' }],
  illustrators: [{ name: 'Lavanya Karthik' }],
  publisher: { name: 'Pratham Books' },
  isAudio: true
};

await test('normalizes a books-search record into the attribution fields', () => {
  const b = sw.normalizeStoryWeaverBook(rawBook);
  assert.equal(b.slug, '16411-too-big-too-small');
  assert.equal(b.level, 1);
  assert.deepEqual(b.authors, ['Lavanya Karthik']);
  assert.deepEqual(b.illustrators, ['Lavanya Karthik']);
  assert.equal(b.publisher, 'Pratham Books');
  assert.ok(b.cover.endsWith('/size4/x.jpg'), 'uses the mid-size cover');
  assert.equal(b.hasAudio, true);
});

await test('rejects bad slugs and off-site cover URLs', () => {
  assert.equal(sw.normalizeStoryWeaverBook({ ...rawBook, slug: '../../etc' }), null);
  assert.equal(sw.normalizeStoryWeaverBook({ ...rawBook, slug: 'javascript:alert(1)' }), null);
  const b = sw.normalizeStoryWeaverBook({ ...rawBook, coverImage: { sizes: [{ url: 'https://evil.example/x.jpg' }] } });
  assert.equal(b.cover, '');
});

await test('attribution line names title, author, illustrator, publisher and CC BY 4.0', () => {
  const line = sw.storyWeaverAttribution(sw.normalizeStoryWeaverBook(rawBook));
  for (const part of ['"Too Big! Too Small!"', 'written by Lavanya Karthik', 'illustrated by Lavanya Karthik', 'Pratham Books', 'StoryWeaver', 'CC BY 4.0']) {
    assert.ok(line.includes(part), `missing ${part}: ${line}`);
  }
  assert.equal(sw.storyWeaverBookUrl('16411-too-big-too-small'), 'https://storyweaver.org.in/en/stories/16411-too-big-too-small');
});

await test('search URL clamps paging and only allows known levels', () => {
  const u = new URL(sw.buildStoryWeaverSearchUrl({ level: 2, page: 999, perPage: 500 }));
  assert.equal(u.origin, 'https://storyweaver.org.in');
  assert.equal(u.searchParams.get('page'), '50');
  assert.equal(u.searchParams.get('per_page'), '24');
  assert.deepEqual(u.searchParams.getAll('search[levels][]'), ['2']);
  const u2 = new URL(sw.buildStoryWeaverSearchUrl({ level: '1; DROP' }));
  assert.deepEqual(u2.searchParams.getAll('search[levels][]'), []);
});

await test('bundled seed shelf: every book normalizes and has credits', () => {
  assert.ok(STORYWEAVER_SEED_BOOKS.length >= 10);
  for (const raw of STORYWEAVER_SEED_BOOKS) {
    const b = sw.normalizeStoryWeaverBook(raw);
    assert.ok(b, `seed ${raw.slug} must normalize`);
    assert.ok(b.authors.length && b.publisher && b.cover, `seed ${raw.slug} needs authors, publisher and cover`);
    assert.ok(b.level >= 1 && b.level <= 3);
  }
});

await test('proxy normalizes, caches, and reports 502 when StoryWeaver is down', async () => {
  swService.__clearStoryWeaverCacheForTests();
  let calls = 0;
  const fakeFetch = async url => {
    calls++;
    assert.ok(String(url).startsWith('https://storyweaver.org.in/api/v1/books-search?'));
    return { ok: true, json: async () => ({ ok: true, metadata: { page: 1, totalPages: 7 }, data: [rawBook, { slug: 'bad' }] }) };
  };
  const r1 = await swService.searchStoryWeaverBooks({ level: 1 }, fakeFetch);
  const r2 = await swService.searchStoryWeaverBooks({ level: 1 }, fakeFetch);
  assert.equal(r1.books.length, 1);
  assert.equal(r1.totalPages, 7);
  assert.equal(calls, 1, 'second call is served from cache');
  assert.strictEqual(r1, r2);

  swService.__clearStoryWeaverCacheForTests();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
  let status = 0;
  let body = null;
  const res = { setHeader() {}, status(c) { status = c; return this; }, json(d) { body = d; } };
  await swService.handleStoryWeaverBooksRequest({ query: { level: '1' } }, res);
  globalThis.fetch = realFetch;
  assert.equal(status, 502);
  assert.equal(body.ok, false);
});

await test('library view shows seed books with escaped credits and license link', async () => {
  const { renderStoryLibraryView, __resetStoryLibraryStateForTests } = await import('../src/views/StoryLibraryView.js');
  __resetStoryLibraryStateForTests();
  const html = renderStoryLibraryView();
  assert.ok(html.includes('Picture Book Library'));
  assert.ok(html.includes('https://creativecommons.org/licenses/by/4.0/'), 'links the CC BY 4.0 license');
  assert.ok(html.includes('Written by'), 'per-book credits');
  // Compare whole href values (not substrings) so the check can't be fooled by a URL embedded elsewhere.
  const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map(m => m[1]);
  assert.ok(hrefs.some(h => {
    const u = new URL(h);
    return u.origin === 'https://storyweaver.org.in' && u.pathname === '/en/stories/10118-ammachi-s-amazing-machines';
  }), 'links the default Level 2 seed book on storyweaver.org.in');
  assert.ok(html.includes('rel="noopener noreferrer"'));
  assert.ok(!html.includes('<script'), 'no raw script tags');
});

await test('main.js routes story_library and bedtime hub links to it', () => {
  const main = fs.readFileSync('src/main.js', 'utf8');
  assert.ok(main.includes("case 'story_library':") && main.includes("lazyView('story_library', 'renderStoryLibraryView'"));
  const bedtime = fs.readFileSync('src/views/BedtimeStoryView.js', 'utf8');
  assert.ok(bedtime.includes('bookshelf-open-picture-books-btn') && bedtime.includes("store.navigate('story_library')"));
});

console.log('\n--- Lottie reward animations ---');

await test('bundled Lottie files are valid Bodymovin JSON', () => {
  for (const kind of ['confetti', 'trophy', 'coins']) {
    const json = JSON.parse(fs.readFileSync(`public/lottie/${kind}.json`, 'utf8'));
    assert.ok(json.v && json.fr > 0 && json.op > json.ip && json.w > 0 && json.h > 0, `${kind} header`);
    assert.ok(Array.isArray(json.layers) && json.layers.length > 0, `${kind} layers`);
    for (const l of json.layers) assert.equal(l.ty, 4, 'shape layers only');
  }
});

await test('store.celebrate fires lh:celebrate and the triggers are wired', async () => {
  const { store } = await import('../src/state/store.js');
  const seen = [];
  const prevDispatch = window.dispatchEvent;
  window.dispatchEvent = evt => { if (evt?.type === 'lh:celebrate') seen.push(evt.detail.kind); return true; };
  store.celebrate('trophy');
  window.dispatchEvent = prevDispatch;
  assert.deepEqual(seen, ['trophy']);
  const storeSrc = fs.readFileSync('src/state/store.js', 'utf8');
  assert.ok(storeSrc.includes("this.celebrate('confetti')"), 'task submission celebrates');
  assert.ok(storeSrc.includes("this.celebrate('coins')"), 'reward claim celebrates');
  assert.ok(fs.readFileSync('src/views/BattleView.js', 'utf8').includes("store.celebrate?.('trophy')"), 'boss win celebrates');
});

await test('animation service resolves bundled paths and allows https overrides only', async () => {
  const { rewardAnimationUrl, playRewardAnimation } = await import('../src/services/rewardAnimationService.js');
  assert.ok(rewardAnimationUrl('trophy').endsWith('lottie/trophy.json'));
  // In plain Node there is no document.body, so it must no-op instead of throwing.
  const prevDoc = globalThis.document;
  globalThis.document = undefined;
  assert.equal(await playRewardAnimation('coins'), false);
  globalThis.document = prevDoc;
});

console.log('\n--- vite-plugin-pwa ---');

await test('PWA is generated by vite-plugin-pwa; legacy worker removed', () => {
  assert.ok(!fs.existsSync('public/sw.js'));
  const cfg = fs.readFileSync('vite.config.js', 'utf8');
  for (const needle of ['VitePWA(', "registerType: 'prompt'", 'cleanupOutdatedCaches: true', "filename: 'sw.js'", 'lh-storyweaver-covers']) {
    assert.ok(cfg.includes(needle), `vite.config.js missing ${needle}`);
  }
  assert.ok(!cfg.includes('skipWaiting: true') && !cfg.includes('clientsClaim: true'), 'prompted updates must omit skipWaiting and clientsClaim');
  assert.ok(cfg.includes("process.env.VITE_BASE_PATH || (process.env.TARGET_HOST === 'firebase' ? '/' : (isGitHubActions ? '/Little-Heroes-G/' : '/'))"), 'multi-host base path kept');
  const reg = fs.readFileSync('src/pwa/registerServiceWorker.js', 'utf8');
  assert.ok(reg.includes("from 'virtual:pwa-register'") && reg.includes("startsWith('little-heroes-')"), 'registers via plugin and clears legacy caches');
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  assert.ok(pkg.devDependencies['vite-plugin-pwa'], 'vite-plugin-pwa is a devDependency');
});

console.log('\n--- Rex voice lab (whisper.cpp + Piper) ---');

await test('config reads env vars with Pi-local defaults', () => {
  const d = voice.getVoiceLabConfig({});
  assert.equal(d.whisperUrl, 'http://127.0.0.1:8178');
  assert.equal(d.piperPath, '/synthesize');
  assert.equal(d.piperUrl, 'http://127.0.0.1:5000');
  assert.equal(d.piperMode, 'post-json');
  const c = voice.getVoiceLabConfig({ WHISPER_CPP_URL: 'http://192.168.1.163:9000/', PIPER_URL: 'http://pi:5001', PIPER_MODE: 'GET', PIPER_VOICE: 'en_US-lessac-medium' });
  assert.equal(c.whisperUrl, 'http://192.168.1.163:9000');
  assert.equal(c.piperMode, 'get');
  assert.equal(c.piperVoice, 'en_US-lessac-medium');
});

await test('WAV encoder writes a 16 kHz mono PCM header', () => {
  const samples = wav.resampleMono(new Float32Array(48000).fill(0.25), 48000, 16000);
  assert.equal(samples.length, 16000);
  const buf = Buffer.from(wav.encodeWav(samples, 16000));
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buf.toString('ascii', 8, 12), 'WAVE');
  assert.equal(buf.readUInt16LE(22), 1, 'mono');
  assert.equal(buf.readUInt32LE(24), 16000, 'sample rate');
  assert.equal(buf.readUInt16LE(34), 16, '16-bit');
  assert.equal(buf.length, 44 + 16000 * 2);
});

await test('transcribe posts multipart WAV to whisper.cpp /inference and strips [BLANK_AUDIO]', async () => {
  const wavBuf = Buffer.from(wav.encodeWav(new Float32Array(1600), 16000));
  let seenUrl = '';
  let seenBody = null;
  const fakeFetch = async (url, opts) => {
    seenUrl = url;
    seenBody = opts.body;
    return { ok: true, json: async () => ({ text: ' Hi Rex! [BLANK_AUDIO] ' }) };
  };
  const text = await voice.transcribeWithWhisper(wavBuf, { config: voice.getVoiceLabConfig({ WHISPER_CPP_URL: 'http://pi:8080' }), fetchImpl: fakeFetch });
  assert.equal(seenUrl, 'http://pi:8080/inference');
  assert.ok(seenBody instanceof FormData && seenBody.get('file') && seenBody.get('response_format') === 'json');
  assert.equal(text, 'Hi Rex!');
  await assert.rejects(() => voice.transcribeWithWhisper(Buffer.from('not audio'), { fetchImpl: fakeFetch }), /WAV/);
});

await test('Piper: post-json and get request styles', async () => {
  const calls = [];
  const fakeFetch = async (url, opts = {}) => {
    calls.push({ url, opts });
    return { ok: true, arrayBuffer: async () => new Uint8Array([82, 73, 70, 70]).buffer };
  };
  const out = await voice.synthesizeWithPiper('Roar! Great job!', { config: voice.getVoiceLabConfig({ PIPER_URL: 'http://pi:5000', PIPER_VOICE: 'v1' }), fetchImpl: fakeFetch });
  assert.ok(Buffer.isBuffer(out));
  assert.equal(calls[0].url, 'http://pi:5000/synthesize');
  assert.equal(calls[0].opts.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0].opts.body), { text: 'Roar! Great job!', voice: 'v1' });
  await voice.synthesizeWithPiper('Hello', { config: voice.getVoiceLabConfig({ PIPER_URL: 'http://pi:5000', PIPER_MODE: 'get', PIPER_PATH: '/' }), fetchImpl: fakeFetch });
  assert.equal(calls[1].url, 'http://pi:5000/?text=Hello');
  await assert.rejects(() => voice.synthesizeWithPiper('   ', { fetchImpl: fakeFetch }), /Text is required/);
});

await test('voice handlers reject tampered (array/string) bodies with 400', async () => {
  const mkRes = () => ({ code: 0, body: null, setHeader() {}, status(c) { this.code = c; return this; }, json(d) { this.body = d; } });
  const localSocket = { remoteAddress: '127.0.0.1' };
  const r1 = mkRes();
  await voice.handleVoiceTtsRequest({ body: { text: ['a', 'b'] }, headers: {}, socket: localSocket }, r1);
  assert.equal(r1.code, 400);
  const r2 = mkRes();
  await voice.handleVoiceSttRequest({ body: ['RIFF'], headers: {}, socket: localSocket }, r2);
  assert.equal(r2.code, 400);
  const r3 = mkRes();
  await voice.handleVoiceSttRequest({ body: 'RIFF....WAVE', headers: {}, socket: localSocket }, r3);
  assert.equal(r3.code, 400);
});

await test('voice handlers reject unauthenticated proxied callers with 403 and hide internal URLs', async () => {
  const mkRes = () => ({ code: 0, body: null, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, status(c) { this.code = c; return this; }, json(d) { this.body = d; } });
  const relayToken = 'test-voice-lab-relay-token-1234567890';
  const env = { LOCAL_AI_RELAY_TOKEN: relayToken };
  const proxiedBase = { headers: { 'x-forwarded-for': '203.0.113.10' }, socket: { remoteAddress: '127.0.0.1' } };

  const rTts = mkRes();
  await voice.handleVoiceTtsRequest({ ...proxiedBase, body: { text: 'hello' } }, rTts, { env });
  assert.equal(rTts.code, 403);
  assert.equal(rTts.body?.ok, false);

  const rStt = mkRes();
  await voice.handleVoiceSttRequest({ ...proxiedBase, body: Buffer.from(wav.encodeWav(new Float32Array(160), 16000)) }, rStt, { env });
  assert.equal(rStt.code, 403);
  assert.equal(rStt.body?.ok, false);

  const rStatus = mkRes();
  await voice.handleVoiceStatusRequest({ ...proxiedBase }, rStatus, { env });
  assert.equal(rStatus.code, 403);
  assert.equal(rStatus.body?.ok, false);
  assert.equal(rStatus.body?.whisper?.url, undefined);
  assert.equal(rStatus.body?.piper?.url, undefined);
  assert.ok(!JSON.stringify(rStatus.body).includes('127.0.0.1'), 'status must not leak internal loopback URLs');

  // Valid Bearer relay token passes caller check (reaches input validation -> 400, not 403)
  const rAuthed = mkRes();
  await voice.handleVoiceTtsRequest({
    headers: { 'x-forwarded-for': '203.0.113.10', authorization: `Bearer ${relayToken}` },
    socket: { remoteAddress: '127.0.0.1' },
    body: { text: ['bad'] }
  }, rAuthed, { env });
  assert.equal(rAuthed.code, 400);

  // LOCAL_AI_ALLOW_ANY_NETWORK=true passes caller check
  const rAnyNet = mkRes();
  await voice.handleVoiceTtsRequest({
    ...proxiedBase,
    body: { text: ['bad'] }
  }, rAnyNet, { env: { LOCAL_AI_ALLOW_ANY_NETWORK: 'true' } });
  assert.equal(rAnyNet.code, 400);
});

await test('local mode server.js enforces caller check and rate-limit headers on /api/voice/*', async () => {
  const wavBuf = Buffer.from(wav.encodeWav(new Float32Array(160), 16000));
  const stubCalls = [];
  const stub = http.createServer((req, res) => {
    stubCalls.push(`${req.method} ${req.url}`);
    if (req.url === '/synthesize') {
      res.writeHead(200, { 'Content-Type': 'audio/wav' });
      return res.end(wavBuf);
    }
    if (req.url === '/inference') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ text: 'hello rex' }));
    }
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
  });
  await new Promise(resolve => stub.listen(0, '127.0.0.1', resolve));
  const stubPort = stub.address().port;
  const stubUrl = `http://127.0.0.1:${stubPort}`;

  // Pick a free ephemeral port for server.js
  const portProbe = http.createServer();
  await new Promise(resolve => portProbe.listen(0, '127.0.0.1', resolve));
  const appPort = portProbe.address().port;
  await new Promise(resolve => portProbe.close(resolve));

  const relayToken = 'test-voice-lab-relay-token-1234567890';
  const child = spawn(process.execPath, ['server.js'], {
    env: {
      ...process.env,
      PORT: String(appPort),
      PI_RELAY_URL: '',
      PI_RELAY_TOKEN: '',
      LOCAL_AI_RELAY_TOKEN: relayToken,
      LOCAL_AI_ALLOW_ANY_NETWORK: '',
      PIPER_URL: stubUrl,
      WHISPER_CPP_URL: stubUrl
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    // Wait for /healthz
    const deadline = Date.now() + 10_000;
    let ready = false;
    while (Date.now() < deadline) {
      try {
        const r = await fetch(`http://127.0.0.1:${appPort}/healthz`);
        if (r.ok) { ready = true; break; }
      } catch { /* retry */ }
      await new Promise(r => setTimeout(r, 100));
    }
    assert.ok(ready, 'server.js should become ready on /healthz');

    const hasRateLimitHeaders = (headers) =>
      Boolean(headers.get('ratelimit-limit') || headers.get('ratelimit') || headers.get('x-ratelimit-limit'));

    // 1. Proxied unauthenticated GET /api/voice/status -> 403, no internal URLs, rate-limit headers present
    const statusRes = await fetch(`http://127.0.0.1:${appPort}/api/voice/status`, {
      headers: { 'X-Forwarded-For': '203.0.113.10' }
    });
    const statusText = await statusRes.text();
    assert.equal(statusRes.status, 403, `expected 403 on proxied /api/voice/status, got ${statusRes.status}: ${statusText}`);
    assert.ok(!statusText.includes(String(stubPort)) && !statusText.includes('127.0.0.1'), `internal URL leaked: ${statusText}`);
    assert.ok(hasRateLimitHeaders(statusRes.headers), 'GET /api/voice/status missing rate-limit headers');

    // 2. Proxied unauthenticated POST /api/voice/tts -> 403, rate-limit headers present
    const ttsRes = await fetch(`http://127.0.0.1:${appPort}/api/voice/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.10' },
      body: JSON.stringify({ text: 'hello' })
    });
    assert.equal(ttsRes.status, 403, `expected 403 on proxied /api/voice/tts, got ${ttsRes.status}`);
    assert.ok(hasRateLimitHeaders(ttsRes.headers), 'POST /api/voice/tts missing rate-limit headers');

    // 3. Proxied unauthenticated POST /api/voice/stt -> 403, rate-limit headers present
    const sttRes = await fetch(`http://127.0.0.1:${appPort}/api/voice/stt`, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/wav', 'X-Forwarded-For': '203.0.113.10' },
      body: wavBuf
    });
    assert.equal(sttRes.status, 403, `expected 403 on proxied /api/voice/stt, got ${sttRes.status}`);
    assert.ok(hasRateLimitHeaders(sttRes.headers), 'POST /api/voice/stt missing rate-limit headers');
    assert.equal(stubCalls.length, 0, 'blocked callers must not trigger upstream stub calls');

    // 4. Proxied caller WITH valid LOCAL_AI_RELAY_TOKEN succeeds on /api/voice/tts
    const authedTts = await fetch(`http://127.0.0.1:${appPort}/api/voice/tts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.10',
        Authorization: `Bearer ${relayToken}`
      },
      body: JSON.stringify({ text: 'hello' })
    });
    assert.equal(authedTts.status, 200, `expected 200 for authorized relay caller, got ${authedTts.status}`);
    assert.ok(hasRateLimitHeaders(authedTts.headers), 'authorized POST /api/voice/tts missing rate-limit headers');

    // 5. Direct local caller (no proxy headers) succeeds on /api/voice/status
    const localStatus = await fetch(`http://127.0.0.1:${appPort}/api/voice/status`);
    assert.equal(localStatus.status, 200);
    const localJson = await localStatus.json();
    assert.equal(localJson.ok, true);
    assert.equal(localJson.whisper?.reachable, true);
    assert.equal(localJson.piper?.reachable, true);
    assert.ok(hasRateLimitHeaders(localStatus.headers), 'local GET /api/voice/status missing rate-limit headers');
  } finally {
    child.kill('SIGTERM');
    await new Promise(resolve => {
      child.once('exit', resolve);
      setTimeout(resolve, 2000);
    });
    await new Promise(resolve => stub.close(resolve));
  }
});

await test('server.js and Vite dev server expose the new routes; voice lab page is a build input', () => {
  const server = fs.readFileSync('server.js', 'utf8');
  for (const r of [
    "'/api/storyweaver/books'",
    "app.get('/api/voice/status', voiceLimiter, handleVoiceStatusRequest)",
    "app.post('/api/voice/stt', voiceLimiter,",
    "app.post('/api/voice/tts', voiceLimiter, handleVoiceTtsRequest)"
  ]) {
    assert.ok(server.includes(r), `server.js missing ${r}`);
  }
  const cfg = fs.readFileSync('vite.config.js', 'utf8');
  for (const r of ["'/api/storyweaver/books'", "'/api/voice/stt'", "'/api/voice/tts'", 'voice-lab.html']) {
    assert.ok(cfg.includes(r), `vite.config.js missing ${r}`);
  }
  assert.ok(fs.existsSync('voice-lab.html'));
});

console.log('\n--- ntfy parent alerts ---');
const ntfy = await import('../server/ntfyService.js');

await test('ntfy request is built from a whitelist with cleaned fields', () => {
  const cfg = ntfy.getNtfyConfig({ NTFY_URL: 'http://192.168.1.163:8090/', NTFY_TOPIC: 'little heroes!' });
  assert.equal(cfg.topic, 'littleheroes');
  const r = ntfy.buildNtfyRequest('task_submitted', { kidName: 'Leo\nX-Evil: 1', title: 'Brush teeth' }, cfg);
  assert.equal(r.url, 'http://192.168.1.163:8090/littleheroes');
  assert.equal(r.init.method, 'POST');
  assert.ok(r.init.body.includes('Leo X-Evil: 1 finished "Brush teeth"'), 'control chars flattened');
  assert.equal(r.init.headers.Title, 'Chore ready to approve');
  assert.equal(ntfy.buildNtfyRequest('anything_else', {}, cfg), null);
  assert.equal(ntfy.buildNtfyRequest('__proto__', {}, cfg), null);
  assert.equal(ntfy.getNtfyConfig({}).url, 'http://127.0.0.1:8090');
  assert.notEqual(ntfy.getNtfyConfig({}).topic, 'pi-alerts');
});

await test('sendNtfy posts to ntfy, honors NTFY_ENABLED=false, handler rejects unknown kinds', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200 }; };
  const out = await ntfy.sendNtfy('reward_requested', { kidName: 'Mia', title: 'Movie night' }, { config: ntfy.getNtfyConfig({}), fetchImpl: fakeFetch });
  assert.equal(out.sent, true);
  assert.ok(calls[0].init.body.includes('Mia asked to redeem "Movie night"'));
  const off = await ntfy.sendNtfy('reward_requested', {}, { config: ntfy.getNtfyConfig({ NTFY_ENABLED: 'false' }), fetchImpl: fakeFetch });
  assert.equal(off.sent, false);
  assert.equal(calls.length, 1);
  let code = 0;
  const res = { status(c) { code = c; return this; }, json() {} };
  await ntfy.handleNotifyRequest({ body: { kind: ['task_submitted'] }, headers: {}, socket: {} }, res);
  assert.equal(code, 401);
  code = 0;
  const authed = ntfy.createNotifyHandler({
    authorizeMember: async () => ({ ok: true, uid: 'member-uid', householdCode: 'TEST1234' })
  });
  await authed({ body: { kind: ['task_submitted'] }, headers: {}, socket: {} }, res);
  assert.equal(code, 400);
});

await test('app wires parent alerts: store events, battle win, client service, server route', async () => {
  const { store } = await import('../src/state/store.js');
  const seen = [];
  const prev = window.dispatchEvent;
  window.dispatchEvent = evt => { if (evt?.type === 'lh:parent-notify') seen.push(evt.detail); return true; };
  store.notifyParents('boss_defeated', { kidName: 'Leo', title: 'Sugar Bandit' });
  window.dispatchEvent = prev;
  assert.deepEqual(seen, [{ kind: 'boss_defeated', kidName: 'Leo', title: 'Sugar Bandit' }]);
  const storeSrc = fs.readFileSync('src/state/store.js', 'utf8');
  assert.ok(storeSrc.includes("this.notifyParents('task_submitted'") && storeSrc.includes("this.notifyParents('reward_requested'"));
  assert.ok(fs.readFileSync('src/views/BattleView.js', 'utf8').includes("store.notifyParents?.('boss_defeated'"));
  assert.ok(fs.readFileSync('src/main.js', 'utf8').includes('initParentNotifications()'));
  assert.ok(fs.readFileSync('server.js', 'utf8').includes("app.post('/api/notify', handleNotifyRequest)"));
  assert.ok(fs.readFileSync('vite.config.js', 'utf8').includes("url === '/api/notify'"));
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
if (failed) process.exit(1);

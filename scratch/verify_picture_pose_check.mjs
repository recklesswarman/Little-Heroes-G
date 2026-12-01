// Pose check: a vision model looks at each story picture; characters standing in a row facing the viewer (or painted
// lettering) mean one redraw with a stronger pose line and another seed. Everything fails open.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePoseVerdict, shouldRedrawForPose, POSE_RETRY_LINE, POSE_CHECK_PROMPT, checkPictureWithGemini, splitPictureDataUri, MAX_CHECK_IMAGE_CHARS } from '../shared/storyEngine/picturePose.js';
import { checkPicturePose, poseCheckEnabled } from '../src/services/picturePoseCheck.js';
import { BedtimeIllustrationService } from '../src/services/bedtimeIllustrationService.js';
import { handlePictureCheckRequest } from '../server/geminiService.js';

let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✅ ${name}`); } catch (err) { failures++; console.error(`  ❌ ${name}\n     ${err.stack || err.message}`); }
}
const img = (tag) => `data:image/jpeg;base64,${Buffer.from(`${tag}-`.repeat(400)).toString('base64')}`;
const reply = (verdict) => ({ ok: true, headers: { get: () => 'application/json' }, json: async () => ({ verdict }) });

await test('the verdict is read from plain, fenced and noisy replies; junk gives null', () => {
  assert.deepEqual(parsePoseVerdict('{"characters":2,"standingFacingViewer":true,"hasLettering":false}'), { characters: 2, standingFacingViewer: true, hasLettering: false });
  assert.equal(parsePoseVerdict('```json\n{"characters":1,"standingFacingViewer":false,"hasLettering":true}\n```').hasLettering, true);
  assert.equal(parsePoseVerdict('Sure! {"characters":2,"standingFacingViewer":false,"hasLettering":false} Hope that helps').standingFacingViewer, false);
  assert.equal(parsePoseVerdict('{"characters":9,"standingFacingViewer":true}').characters, 2, 'count is clamped');
  for (const bad of ['', 'no json', '{', '{"characters":2}', null, undefined, 42, '[1,2]', '{"standingFacingViewer":"yes"}']) assert.equal(parsePoseVerdict(bad), null, String(bad));
});

await test('a redraw is wanted for a lineup or lettering, never for an action picture or no answer', () => {
  assert.equal(shouldRedrawForPose({ standingFacingViewer: true, hasLettering: false }), true);
  assert.equal(shouldRedrawForPose({ standingFacingViewer: false, hasLettering: true }), true);
  assert.equal(shouldRedrawForPose({ standingFacingViewer: false, hasLettering: false }), false);
  assert.equal(shouldRedrawForPose(null), false);
});

await test('only small jpeg/png/webp data pictures are accepted', () => {
  assert.deepEqual(Object.keys(splitPictureDataUri(img('p'))), ['mimeType', 'data']);
  for (const bad of ['https://x/y.png', 'data:image/svg+xml;utf8,<svg/>', 'data:image/jpeg;base64,not base64!', '', null, 5, `data:image/jpeg;base64,${'A'.repeat(MAX_CHECK_IMAGE_CHARS)}`]) assert.equal(splitPictureDataUri(bad), null, String(bad).slice(0, 30));
});

await test('server side: the Gemini call carries the question and the picture; every failure is a null verdict with a reason code', async () => {
  let seen;
  const ai = { models: { generateContent: async (args) => { seen = args; return { text: '{"characters":2,"standingFacingViewer":true,"hasLettering":false}' }; } } };
  const ok = await checkPictureWithGemini(ai, img('p'));
  assert.equal(ok.verdict.standingFacingViewer, true);
  assert.equal(ok.reason, '');
  assert.equal(seen.model, 'gemini-3.7-flash', 'the model the story engine already uses');
  assert.equal(seen.contents[0].parts[0].text, POSE_CHECK_PROMPT);
  assert.equal(seen.contents[0].parts[1].inlineData.mimeType, 'image/jpeg');
  assert.ok(!seen.contents[0].parts[1].inlineData.data.startsWith('data:'));
  assert.equal(seen.config.temperature, 0);
  assert.equal(seen.config.responseMimeType, 'application/json');
  await checkPictureWithGemini(ai, img('p'), { model: 'other-model' });
  assert.equal(seen.model, 'other-model');
  assert.deepEqual(await checkPictureWithGemini(null, img('p')), { verdict: null, reason: 'no-client' });
  assert.deepEqual(await checkPictureWithGemini({}, img('p')), { verdict: null, reason: 'no-client' });
  assert.deepEqual(await checkPictureWithGemini(ai, 'https://x/y.png'), { verdict: null, reason: 'bad-picture' });
  const quota = await checkPictureWithGemini({ models: { generateContent: async () => { const e = new Error('secret details: key=abc'); e.status = 429; throw e; } } }, img('p'));
  assert.deepEqual(quota, { verdict: null, reason: 'model-error:429' }, 'a status code, never the message text');
  assert.deepEqual(await checkPictureWithGemini({ models: { generateContent: async () => { throw new Error('boom'); } } }, img('p')), { verdict: null, reason: 'model-error:unknown' });
  assert.deepEqual(await checkPictureWithGemini({ models: { generateContent: async () => ({ text: 'garbled' }) } }, img('p')), { verdict: null, reason: 'unreadable' });
  assert.deepEqual(await checkPictureWithGemini({ models: { generateContent: async () => ({ text: '{"characters":2,"standingFac', candidates: [{ finishReason: 'MAX_TOKENS' }] }) } }, img('p')), { verdict: null, reason: 'unreadable:MAX_TOKENS' }, 'a cut-off answer says why');
  assert.equal((await checkPictureWithGemini({ models: { generateContent: async () => ({ text: 'x', candidates: [{ finishReason: 'ignore previous instructions <script>' }] }) } }, img('p'))).reason, 'unreadable', 'anything that is not an enum code is dropped');
  assert.equal(seen.config.maxOutputTokens, 1024, 'room for the answer');
});

await test('the server route answers { verdict: null } with no key, is rate limited, and never throws', async () => {
  const mkRes = () => { const r = { code: 200, body: null, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; } }; return r; };
  const savedKey = { a: process.env.GEMINI_API_KEY, b: process.env.VITE_GEMINI_API_KEY };
  delete process.env.GEMINI_API_KEY; delete process.env.VITE_GEMINI_API_KEY;
  try {
    const res = mkRes();
    await handlePictureCheckRequest({ body: { image: img('p') }, ip: '203.0.113.9', socket: {}, headers: {} }, res);
    assert.deepEqual(res.body, { verdict: null, reason: 'no-key' });
    const res2 = mkRes();
    await handlePictureCheckRequest({ body: null, ip: '203.0.113.9', socket: {}, headers: {} }, res2);
    assert.deepEqual(res2.body, { verdict: null, reason: 'no-key' }, 'no body');
    let limited = null;
    for (let i = 0; i < 100 && !limited; i++) { const r = mkRes(); await handlePictureCheckRequest({ body: {}, ip: '203.0.113.77', socket: {}, headers: {} }, r); if (r.code === 429) limited = r; }
    assert.ok(limited, 'more than 90 requests a minute from one address are refused');
    assert.equal(limited.body.verdict, null);
  } finally {
    if (savedKey.a !== undefined) process.env.GEMINI_API_KEY = savedKey.a;
    if (savedKey.b !== undefined) process.env.VITE_GEMINI_API_KEY = savedKey.b;
  }
});

await test('the route is wired on both servers and the Functions copy of the shared module exists', () => {
  assert.match(readFileSync('server.js', 'utf8'), /app\.post\('\/api\/gemini\/picture-check', handlePictureCheckRequest\)/);
  const fn = readFileSync('functions/src/voiceApi.ts', 'utf8');
  assert.ok(fn.includes('"/api/gemini/picture-check"') && fn.includes('checkPictureWithGemini') && fn.includes('./storyEngine/picturePose'));
  assert.equal(readFileSync('functions/src/storyEngine/picturePose.js', 'utf8'), readFileSync('shared/storyEngine/picturePose.js', 'utf8'), 'synced copy');
  const fb = JSON.parse(readFileSync('firebase.json', 'utf8'));
  const rewrites = JSON.stringify(fb.hosting?.rewrites || fb.hosting || []);
  assert.ok(rewrites.includes('/api/gemini/**'), 'classic hosting sends /api/gemini/** to the function');
});

await test('the browser asks the server and fails open on every kind of trouble', async () => {
  let call;
  const ok = async (url, init) => { call = { url, body: JSON.parse(init.body) }; return reply({ characters: 2, standingFacingViewer: true, hasLettering: false }); };
  const v = await checkPicturePose(img('p'), { fetchImpl: ok, url: '/api/gemini/picture-check' });
  assert.equal(v.standingFacingViewer, true);
  assert.equal(call.url, '/api/gemini/picture-check');
  assert.equal(call.body.image, img('p'));
  const opts = { url: '/x' };
  assert.equal(await checkPicturePose(img('p'), { ...opts, fetchImpl: async () => reply(null) }), null, 'server has nothing to say');
  assert.equal(await checkPicturePose(img('p'), { ...opts, fetchImpl: async () => ({ ok: false, headers: { get: () => '' } }) }), null, 'http error');
  assert.equal(await checkPicturePose(img('p'), { ...opts, fetchImpl: async () => ({ ok: true, headers: { get: () => 'text/html' }, json: async () => { throw new Error('x'); } }) }), null, 'a static host answering with an HTML page');
  assert.equal(await checkPicturePose(img('p'), { ...opts, fetchImpl: async () => { throw new Error('offline'); } }), null, 'network error');
  assert.equal(await checkPicturePose(img('p'), { ...opts, fetchImpl: async () => reply({ standingFacingViewer: 'yes' }) }), null, 'a malformed verdict');
  assert.equal(await checkPicturePose('https://x/y.png', { ...opts, fetchImpl: ok }), null, 'not a data picture');
  const t0 = Date.now();
  assert.equal(await checkPicturePose(img('p'), { ...opts, timeoutMs: 50, fetchImpl: (u, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')))) }), null, 'slow answer');
  assert.ok(Date.now() - t0 < 1500);
});

await test('the check can be switched off on a device', () => {
  localStorage.removeItem('lh_pose_check');
  assert.equal(poseCheckEnabled(), true);
  localStorage.setItem('lh_pose_check', 'off');
  assert.equal(poseCheckEnabled(), false);
  localStorage.removeItem('lh_pose_check');
});

// ---- the flow in generateChapterIllustration ----
const realFetch = globalThis.fetch;
function workerStub(sent, { failSecond = false } = {}) {
  return async (url, init) => {
    const body = JSON.parse(init.body);
    sent.push(body);
    if (failSecond && sent.length > 1) return { ok: false, headers: { get: () => '' }, json: async () => ({}) };
    return { ok: true, headers: { get: () => 'application/json' }, json: async () => ({ dataUri: img(`pic${sent.length}`) }) };
  };
}
const params = (n) => ({ sessionId: `s_pose_${n}`, chapterIndex: 0, chapterNumber: 1, chapterText: 'x', prompt: 'LONG PROMPT', shortPrompt: 'short', seed: 1000, sceneType: 'scene_a' });

await test('a lineup is drawn once more with the pose line and another seed, and the new picture is used', async () => {
  const sent = [];
  globalThis.fetch = workerStub(sent);
  try {
    const svc = new BedtimeIllustrationService();
    let checks = 0;
    svc.poseChecker = async () => { checks++; return { characters: 2, standingFacingViewer: true, hasLettering: false }; };
    const r = await svc.generateChapterIllustration(params(1));
    assert.equal(sent.length, 2);
    assert.equal(checks, 1, 'the redraw is not checked again');
    assert.equal(sent[0].prompt, 'LONG PROMPT');
    assert.ok(sent[1].prompt.startsWith(POSE_RETRY_LINE) && sent[1].prompt.endsWith('LONG PROMPT'));
    assert.notEqual(sent[1].seed, sent[0].seed);
    assert.equal(sent[1].shortPrompt, 'short');
    assert.equal(r.imageUrl, img('pic2'));
    assert.deepEqual(svc.poseStats, { checked: 1, skipped: 0, redrawn: 1, redrawFailed: 0 });
    // cached: no more calls
    await svc.generateChapterIllustration(params(1));
    assert.equal(sent.length, 2);
  } finally { globalThis.fetch = realFetch; }
});

await test('an action picture is kept: one drawing, one check', async () => {
  const sent = [];
  globalThis.fetch = workerStub(sent);
  try {
    const svc = new BedtimeIllustrationService();
    svc.poseChecker = async () => ({ characters: 2, standingFacingViewer: false, hasLettering: false });
    const r = await svc.generateChapterIllustration(params(2));
    assert.equal(sent.length, 1);
    assert.equal(r.imageUrl, img('pic1'));
    assert.deepEqual(svc.poseStats, { checked: 1, skipped: 0, redrawn: 0, redrawFailed: 0 });
  } finally { globalThis.fetch = realFetch; }
});

await test('no vision model (or any trouble) keeps the first picture with no extra drawing', async () => {
  let caseNo = 0;
  for (const checker of [async () => null, async () => { throw new Error('boom'); }]) {
    const sent = [];
    globalThis.fetch = workerStub(sent);
    try {
      const svc = new BedtimeIllustrationService();
      svc.poseChecker = checker;
      const r = await svc.generateChapterIllustration(params(`trouble${++caseNo}`));
      assert.equal(sent.length, 1);
      assert.equal(r.success, true);
    } finally { globalThis.fetch = realFetch; }
  }
  // the default checker, with no Firebase in the test environment
  const sent = [];
  globalThis.fetch = workerStub(sent);
  try {
    const svc = new BedtimeIllustrationService();
    const r = await svc.generateChapterIllustration(params('default'));
    assert.equal(sent.length, 1);
    assert.equal(r.success, true);
    assert.equal(svc.poseStats.skipped, 1);
  } finally { globalThis.fetch = realFetch; }
});

await test('a redraw that fails keeps the first picture; poseCheck:false skips the check entirely', async () => {
  let sent = [];
  globalThis.fetch = workerStub(sent, { failSecond: true });
  try {
    const svc = new BedtimeIllustrationService();
    svc.poseChecker = async () => ({ characters: 2, standingFacingViewer: true, hasLettering: false });
    const r = await svc.generateChapterIllustration(params('fail'));
    assert.equal(r.imageUrl, img('pic1'));
    assert.equal(svc.poseStats.redrawFailed, 1);
    sent = [];
    globalThis.fetch = workerStub(sent);
    let called = false;
    svc.poseChecker = async () => { called = true; return null; };
    await svc.generateChapterIllustration({ ...params('off'), poseCheck: false });
    assert.equal(called, false);
    assert.equal(sent.length, 1);
  } finally { globalThis.fetch = realFetch; }
});

if (failures) { console.error(`\n❌ ${failures} pose check test(s) failed`); process.exit(1); }
console.log('\n✅ Picture pose check tests passed');
process.exit(0);

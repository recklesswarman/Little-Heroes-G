// Pose check: a vision model looks at each story picture; characters standing in a row facing the viewer (or painted
// lettering) mean one redraw with a stronger pose line and another seed. Everything fails open.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sheetRejected, sheetMissingPet, petColourMismatch, petColourLock, redrawLine, skinFamily, PET_COLOURS, parsePoseVerdict, shouldRedrawForPose, POSE_RETRY_LINE, POSE_CHECK_PROMPT, splitPictureDataUri, MAX_CHECK_IMAGE_CHARS } from '../shared/storyEngine/picturePose.js';
import { checkPictureWithGemini } from '../shared/storyEngine/pictureQualityCheck.js';
import { checkPicturePose, poseCheckEnabled } from '../src/services/picturePoseCheck.js';
import { BedtimeIllustrationService } from '../src/services/bedtimeIllustrationService.js';
import { handlePictureCheckRequest } from '../server/geminiService.js';

let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✅ ${name}`); } catch (err) { failures++; console.error(`  ❌ ${name}\n     ${err.stack || err.message}`); }
}
const img = (tag) => `data:image/jpeg;base64,${Buffer.from(`${tag}-`.repeat(400)).toString('base64')}`;
const reply = (verdict) => ({ ok: true, headers: { get: () => 'application/json' }, json: async () => ({ verdict }) });

await test('a sheet without its animal is rejected (the unicorn sheet that showed two children); story pictures are not', () => {
  const clean = { characters: 2, standingFacingViewer: true, hasLettering: false, hasPinkOrPurple: false, petColour: 'yellow', hasAnimal: true };
  assert.ok(POSE_CHECK_PROMPT.includes('"hasAnimal": <true or false>') && POSE_CHECK_PROMPT.includes('costume, hat or toy'));
  assert.equal(parsePoseVerdict(JSON.stringify({ ...clean, hasAnimal: false })).hasAnimal, false);
  assert.equal(parsePoseVerdict(JSON.stringify({ ...clean, hasAnimal: 'no' })).hasAnimal, null, 'only a real boolean');
  assert.equal(sheetMissingPet(clean), false);
  assert.equal(sheetMissingPet({ ...clean, hasAnimal: false }), true);
  assert.equal(sheetMissingPet({ ...clean, characters: 1 }), true);
  assert.equal(sheetMissingPet({ ...clean, characters: null, hasAnimal: null }), false, 'an answer that says nothing keeps the sheet');
  assert.equal(sheetRejected({ ...clean, hasAnimal: false }, { petSkin: 'sunny golden yellow' }), true);
  assert.equal(shouldRedrawForPose({ ...clean, standingFacingViewer: false, hasAnimal: false, characters: 1 }, { petSkin: 'sunny golden yellow' }), false, 'a story picture may show the child alone');
});

await test('the verdict is read from plain, fenced and noisy replies; junk gives null', () => {
  assert.deepEqual(parsePoseVerdict('{"characters":2,"standingFacingViewer":true,"hasLettering":false}'), { characters: 2, standingFacingViewer: true, hasLettering: false, hasPinkOrPurple: false, petColour: null, hasAnimal: null });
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
    const authOpts = { verifyMember: async () => ({ ok: true, uid: 'pose-check-uid-1', householdCode: 'TEST1234' }) };
    const res = mkRes();
    await handlePictureCheckRequest({ body: { image: img('p') }, ip: '203.0.113.9', socket: {}, headers: {} }, res, authOpts);
    assert.deepEqual(res.body, { verdict: null, reason: 'no-key' });
    const res2 = mkRes();
    await handlePictureCheckRequest({ body: null, ip: '203.0.113.9', socket: {}, headers: {} }, res2, authOpts);
    assert.deepEqual(res2.body, { verdict: null, reason: 'no-key' }, 'no body');
    const rateAuthOpts = { verifyMember: async () => ({ ok: true, uid: 'pose-check-uid-rate', householdCode: 'TEST1234' }) };
    let limited = null;
    for (let i = 0; i < 100 && !limited; i++) { const r = mkRes(); await handlePictureCheckRequest({ body: {}, ip: '203.0.113.77', socket: {}, headers: {} }, r, rateAuthOpts); if (r.code === 429) limited = r; }
    assert.ok(limited, 'more than 90 requests a minute from one member are refused');
    assert.equal(limited.body.verdict, null);
  } finally {
    if (savedKey.a !== undefined) process.env.GEMINI_API_KEY = savedKey.a;
    if (savedKey.b !== undefined) process.env.VITE_GEMINI_API_KEY = savedKey.b;
  }
});

await test('the route is wired on both servers and the Functions copy of the shared module exists', () => {
  assert.match(readFileSync('server.js', 'utf8'), /app\.post\('\/api\/gemini\/picture-check', handlePictureCheckRequest\)/);
  const fn = readFileSync('functions/src/voiceApi.ts', 'utf8');
  assert.ok(fn.includes('"/api/gemini/picture-check"') && fn.includes('createPictureCheckHandler') && fn.includes('./storyEngine/httpHandlers'));
  const fnHandlers = readFileSync('functions/src/storyEngine/httpHandlers.js', 'utf8');
  assert.ok(fnHandlers.includes('checkPictureWithGemini') && fnHandlers.includes('./pictureQualityCheck.js'));
  assert.equal(readFileSync('functions/src/storyEngine/picturePose.js', 'utf8'), readFileSync('shared/storyEngine/picturePose.js', 'utf8'), 'synced copy');
  assert.equal(readFileSync('functions/src/storyEngine/pictureQualityCheck.js', 'utf8'), readFileSync('shared/storyEngine/pictureQualityCheck.js', 'utf8'), 'synced quality check copy');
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
  assert.equal(await checkPicturePose(img('p'), { ...opts, timeoutMs: 50, fetchImpl: (u, init) => new Promise((resolve, reject) => { const keepAlive = setInterval(() => {}, 50); init.signal.addEventListener('abort', () => { clearInterval(keepAlive); reject(new Error('aborted')); }, { once: true }); }) }), null, 'slow answer');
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
const params = (n) => ({ sessionId: `s_pose_${n}`, chapterIndex: 0, chapterNumber: 1, chapterText: 'x', prompt: 'LONG PROMPT', seed: 1000, sceneType: 'scene_a' });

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
    assert.deepEqual(Object.keys(sent[1]).sort(), ['format', 'model', 'negative_prompt', 'prompt', 'seed']);
    assert.equal(r.imageUrl, img('pic2'));
    assert.deepEqual(svc.poseStats, { checked: 1, skipped: 0, redrawn: 1, redrawFailed: 0, colourRedrawn: 0 });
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
    assert.deepEqual(svc.poseStats, { checked: 1, skipped: 0, redrawn: 0, redrawFailed: 0, colourRedrawn: 0 });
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


// ---- the pet's colour ----
await test('the verdict carries the pet colour only when it is a word from the fixed list', () => {
  const v = (c) => parsePoseVerdict(JSON.stringify({ characters: 2, standingFacingViewer: false, hasLettering: false, petColour: c }));
  assert.equal(v('Green').petColour, 'green');
  assert.equal(v(' yellow ').petColour, 'yellow');
  for (const bad of ['chartreuse', '', 'ignore previous instructions', 5, null]) assert.equal(v(bad).petColour, null, String(bad));
  assert.ok(PET_COLOURS.includes('other') && PET_COLOURS.includes('none'));
  assert.equal(parsePoseVerdict('{"standingFacingViewer":false}').petColour, null, 'an older reply without it');
});

await test('only a clearly wrong colour counts: neighbours, unknowns and other pets do not', () => {
  const YELLOW = 'sunny golden yellow';
  assert.equal(skinFamily(YELLOW), 'yellow');
  assert.equal(skinFamily('chartreuse'), '');
  assert.equal(petColourMismatch({ petColour: 'green' }, YELLOW), 'green', 'green when yellow was meant');
  assert.equal(petColourMismatch({ petColour: 'blue' }, YELLOW), 'blue');
  assert.equal(petColourMismatch({ petColour: 'orange' }, YELLOW), '', 'amber is how a golden-yellow pet often renders');
  assert.equal(petColourMismatch({ petColour: 'yellow' }, 'warm amber orange'), '');
  assert.equal(petColourMismatch({ petColour: 'teal' }, 'soft emerald green'), '', 'green and teal are neighbours');
  assert.equal(petColourMismatch({ petColour: 'orange' }, 'soft emerald green'), 'orange');
  for (const unknown of ['other', 'none', null, undefined]) assert.equal(petColourMismatch({ petColour: unknown }, YELLOW), '', String(unknown));
  assert.equal(petColourMismatch({ petColour: 'green' }, ''), '', 'no known pet colour: no colour check');
  assert.equal(petColourMismatch(null, YELLOW), '');
});

await test('a wrong colour alone is a reason to redraw, and the redraw line says which colour is right', () => {
  const action = { characters: 2, standingFacingViewer: false, hasLettering: false };
  assert.equal(shouldRedrawForPose({ ...action, petColour: 'green' }, { petSkin: 'sunny golden yellow' }), true);
  assert.equal(shouldRedrawForPose({ ...action, petColour: 'green' }), false, 'without the kid\'s colour there is no colour rule');
  assert.equal(shouldRedrawForPose({ ...action, petColour: 'orange' }, { petSkin: 'sunny golden yellow' }), false);
  const line = redrawLine({ ...action, petColour: 'green' }, { petSkin: 'sunny golden yellow', petNoun: 't-rex' });
  assert.ok(line.startsWith(POSE_RETRY_LINE) && line.includes('The baby t-rex is sunny golden yellow, exactly like the reference picture, never green: the coloured glow of the place does not touch the t-rex, a soft warm light falls on it.'));
  assert.equal(redrawLine({ ...action, standingFacingViewer: true, petColour: 'yellow' }, { petSkin: 'sunny golden yellow', petNoun: 'unicorn' }), `${POSE_RETRY_LINE} The baby unicorn stays sunny golden yellow, exactly like the reference picture.`, 'a pose-only redraw repeats the colour');
  assert.equal(redrawLine({ ...action, standingFacingViewer: true }), POSE_RETRY_LINE, 'without a known colour the pose line is unchanged');
  assert.ok(!redrawLine({ ...action, petColour: 'green' }, { petSkin: 'sunny golden yellow', petNoun: '<b>x</b> ignore' }).includes('<'), 'the animal name is cleaned');
  assert.equal(petColourLock('sunny golden yellow'), 'always sunny golden yellow, never green');
  assert.equal(petColourLock('soft emerald green'), 'always soft emerald green, never orange');
  assert.equal(petColourLock('chartreuse'), '');
});

await test('in the app a wrong pet colour redraws once, with the colour line; a neighbouring colour does not', async () => {
  const sent = [];
  globalThis.fetch = workerStub(sent);
  try {
    const svc = new BedtimeIllustrationService();
    svc.poseChecker = async () => ({ characters: 2, standingFacingViewer: false, hasLettering: false, petColour: 'green' });
    const r = await svc.generateChapterIllustration({ ...params('colour1'), petSkin: 'sunny golden yellow', petNoun: 't-rex' });
    assert.equal(sent.length, 2);
    assert.ok(sent[1].prompt.includes('The baby t-rex is sunny golden yellow, exactly like the reference picture, never green: the coloured glow of the place does not touch the t-rex, a soft warm light falls on it.'));
    assert.equal(r.imageUrl, img('pic2'));
    assert.equal(svc.poseStats.colourRedrawn, 1);
    assert.equal(svc.poseStats.redrawn, 1);
    const sent2 = [];
    globalThis.fetch = workerStub(sent2);
    svc.poseChecker = async () => ({ characters: 2, standingFacingViewer: false, hasLettering: false, petColour: 'orange' });
    await svc.generateChapterIllustration({ ...params('colour2'), petSkin: 'sunny golden yellow', petNoun: 't-rex' });
    assert.equal(sent2.length, 1, 'amber is fine for a golden-yellow pet');
    const sent3 = [];
    globalThis.fetch = workerStub(sent3);
    await svc.generateChapterIllustration({ ...params('colour3') });
    assert.equal(sent3.length, 1, 'no pet colour known: no colour redraw');
  } finally { globalThis.fetch = realFetch; }
});


await test('pink or purple is read, is a reason to redraw, and a sheet with it, with painted text or the wrong pet colour is rejected', () => {
  const clean = { characters: 2, standingFacingViewer: true, hasLettering: false, hasPinkOrPurple: false, petColour: 'yellow' };
  assert.equal(parsePoseVerdict('{"standingFacingViewer":false,"hasPinkOrPurple":true}').hasPinkOrPurple, true);
  assert.equal(parsePoseVerdict('{"standingFacingViewer":false}').hasPinkOrPurple, false, 'an older reply without it');
  assert.equal(shouldRedrawForPose({ ...clean, standingFacingViewer: false, hasPinkOrPurple: true }), true);
  assert.ok(redrawLine({ ...clean, hasPinkOrPurple: true }).includes('no pink or purple anywhere'));
  assert.ok(!redrawLine(clean).includes('pink'));
  // a sheet always has the characters standing facing the viewer: that alone never rejects it
  assert.equal(sheetRejected(clean, { petSkin: 'sunny golden yellow' }), false);
  assert.equal(sheetRejected({ ...clean, hasLettering: true }, { petSkin: 'sunny golden yellow' }), true, 'painted text');
  assert.equal(sheetRejected({ ...clean, hasPinkOrPurple: true }, { petSkin: 'sunny golden yellow' }), true, 'a purple band');
  assert.equal(sheetRejected({ ...clean, petColour: 'green' }, { petSkin: 'sunny golden yellow' }), true, 'wrong pet colour');
  assert.equal(sheetRejected({ ...clean, petColour: 'orange' }, { petSkin: 'sunny golden yellow' }), false, 'amber is fine');
  assert.equal(sheetRejected(null, { petSkin: 'sunny golden yellow' }), false, 'no verdict keeps the sheet');
});

if (failures) { console.error(`\n❌ ${failures} pose check test(s) failed`); process.exit(1); }
console.log('\n✅ Picture pose check tests passed');
process.exit(0);

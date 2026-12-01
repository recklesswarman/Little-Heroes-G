// Pose check: a vision model looks at each story picture; characters standing in a row facing the viewer (or painted
// lettering) mean one redraw with a stronger pose line and another seed. Everything fails open.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { parsePoseVerdict, shouldRedrawForPose, checkPicturePose, poseCheckEnabled, POSE_RETRY_LINE, POSE_CHECK_PROMPT } from '../src/services/picturePoseCheck.js';
import { BedtimeIllustrationService } from '../src/services/bedtimeIllustrationService.js';

let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✅ ${name}`); } catch (err) { failures++; console.error(`  ❌ ${name}\n     ${err.stack || err.message}`); }
}
const img = (tag) => `data:image/jpeg;base64,${Buffer.from(`${tag}-`.repeat(400)).toString('base64')}`;
const model = (reply) => ({ generateContent: async () => ({ response: { text: () => reply } }) });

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

await test('checkPicturePose sends the picture and the question, and fails open on every kind of trouble', async () => {
  let seen;
  const spy = { generateContent: async (parts) => { seen = parts; return { response: { text: () => '{"characters":2,"standingFacingViewer":true,"hasLettering":false}' } }; } };
  const v = await checkPicturePose(img('p'), { model: spy });
  assert.equal(v.standingFacingViewer, true);
  assert.equal(seen[0].text, POSE_CHECK_PROMPT);
  assert.equal(seen[1].inlineData.mimeType, 'image/jpeg');
  assert.ok(seen[1].inlineData.data.length > 100 && !seen[1].inlineData.data.startsWith('data:'));
  assert.equal(await checkPicturePose(img('p'), {}), null, 'no model');
  assert.equal(await checkPicturePose('https://x/y.png', { model: spy }), null, 'not a data picture');
  assert.equal(await checkPicturePose('data:image/svg+xml;utf8,<svg/>', { model: spy }), null, 'svg placeholder');
  assert.equal(await checkPicturePose(img('p'), { model: { generateContent: async () => { throw new Error('quota'); } } }), null, 'error');
  assert.equal(await checkPicturePose(img('p'), { model: model('garbled') }), null, 'unreadable');
  const t0 = Date.now();
  assert.equal(await checkPicturePose(img('p'), { model: { generateContent: () => new Promise(() => {}) }, timeoutMs: 50 }), null, 'slow answer');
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

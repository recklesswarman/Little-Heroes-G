// Batch prewarm must not delay a waiting single request (bedtime chapter), must not grow the Pi
// queue without limit, and the relay must report an older Pi without /batch as 404.
import assert from 'node:assert/strict';
import {
  createStoryAudioService,
  STORY_AUDIO_BATCH_MAX_ITEM_CHARS,
  STORY_AUDIO_BATCH_MAX_ITEMS,
  STORY_AUDIO_BATCH_MAX_QUEUED,
  validateStoryAudioBatchPayload
} from '../server/storyAudioService.js';
import { createPiRelayHandlers } from '../server/piRelayService.js';

const quiet = { info() {}, warn() {}, error() {} };
const fsImpl = { access: async () => { throw new Error('missing'); } };
const service = createStoryAudioService({
  env: { KOKORO_URL: 'http://kokoro.test', STORY_AUDIO_DIR: 'unused' },
  fetchImpl: () => new Promise(() => {}), // the first render never finishes
  logger: quiet,
  fsImpl
});
const lines = (prefix) => Array.from({ length: 40 }, (_, i) => `${prefix} line ${i}`);

for (const prefix of ['a', 'b', 'c', 'd']) {
  const out = await service.requestBatch(lines(prefix), 'am_adam');
  assert.equal(out.status, 'rendering');
  assert.equal(out.items.length, 40);
}
assert.ok(service._queue.length <= STORY_AUDIO_BATCH_MAX_QUEUED, `queue is bounded (${service._queue.length})`);
console.log('PASS batch queue is bounded');

await service.request('Once upon a time.');
assert.equal(service._queue[0].text, 'Once upon a time.');
console.log('PASS a single request goes ahead of batch clips');

let relayFetchCalls = 0;
const handlers = createPiRelayHandlers({
  env: { PI_RELAY_URL: 'https://pi.test', PI_RELAY_TOKEN: 'x'.repeat(32) },
  logger: quiet,
  fetchImpl: async () => {
    relayFetchCalls += 1;
    return new Response('<!doctype html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
  }
});
const makeRes = () => ({
  statusCode: 200,
  setHeader() {},
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; }
});
const res = makeRes();
await handlers.handleStoryAudioBatch({ body: { texts: ['Pow!'] } }, res);
assert.equal(res.statusCode, 404);
console.log('PASS an older Pi without /batch answers 404 so the client falls back');

const invalidBatchCases = [
  { name: 'missing body', body: undefined, status: 400, error: 'texts array is required' },
  { name: 'null body', body: null, status: 400, error: 'texts array is required' },
  { name: 'empty array', body: { texts: [] }, status: 400, error: 'texts array is required' },
  {
    name: 'oversized batch',
    body: { texts: Array.from({ length: STORY_AUDIO_BATCH_MAX_ITEMS + 1 }, (_, i) => `Line ${i}`) },
    status: 413,
    error: `Batch exceeds maximum of ${STORY_AUDIO_BATCH_MAX_ITEMS} items`
  },
  { name: 'non-string item', body: { texts: ['Pow!', 123] }, status: 400, error: 'Each text must be a string' },
  {
    name: 'oversized item',
    body: { texts: ['x'.repeat(STORY_AUDIO_BATCH_MAX_ITEM_CHARS + 1)] },
    status: 413,
    error: `Each batch item must be ${STORY_AUDIO_BATCH_MAX_ITEM_CHARS} characters or fewer`
  },
  { name: 'control-character-only text', body: { texts: ['\u0007'] }, status: 400, error: 'Each text must be non-empty' },
  { name: 'invalid voice', body: { texts: ['Pow!'], voice: '../bad' }, status: 400, error: 'Invalid voice' }
];
const fetchCallsBeforeValidation = relayFetchCalls;
for (const tc of invalidBatchCases) {
  const direct = validateStoryAudioBatchPayload(tc.body);
  assert.deepEqual(direct, { ok: false, status: tc.status, body: { status: 'bad', error: tc.error } }, `direct: ${tc.name}`);

  const localRes = makeRes();
  await service.handleBatchRequest({ socket: { remoteAddress: '127.0.0.1' }, headers: {}, body: tc.body }, localRes);
  assert.equal(localRes.statusCode, tc.status, `local status: ${tc.name}`);
  assert.deepEqual(localRes.body, direct.body, `local body: ${tc.name}`);

  const relayRes = makeRes();
  await handlers.handleStoryAudioBatch({ body: tc.body }, relayRes);
  assert.equal(relayRes.statusCode, tc.status, `relay status: ${tc.name}`);
  assert.deepEqual(relayRes.body, direct.body, `relay body: ${tc.name}`);
}
assert.equal(relayFetchCalls, fetchCallsBeforeValidation, 'invalid batch payloads never reach relay fetch or consume slots');
assert.deepEqual(validateStoryAudioBatchPayload({ texts: ['Pow!'], voice: '' }), { ok: true, texts: ['Pow!'], voice: undefined });
assert.deepEqual(validateStoryAudioBatchPayload({ texts: ['Pow!'], voice: 'am_adam' }), { ok: true, texts: ['Pow!'], voice: 'am_adam' });
console.log('PASS local and relay batch endpoints share identical payload validation');
process.exit(0);

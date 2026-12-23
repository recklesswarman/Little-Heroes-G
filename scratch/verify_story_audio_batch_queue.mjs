// Batch prewarm must not delay a waiting single request (bedtime chapter), must not grow the Pi
// queue without limit, and the relay must report an older Pi without /batch as 404.
import assert from 'node:assert/strict';
import { createStoryAudioService, STORY_AUDIO_BATCH_MAX_QUEUED } from '../server/storyAudioService.js';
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

const handlers = createPiRelayHandlers({
  env: { PI_RELAY_URL: 'https://pi.test', PI_RELAY_TOKEN: 'x'.repeat(32) },
  logger: quiet,
  fetchImpl: async () => new Response('<!doctype html>', { status: 200, headers: { 'Content-Type': 'text/html' } })
});
const res = {
  statusCode: 200,
  setHeader() {},
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; }
};
await handlers.handleStoryAudioBatch({ body: { texts: ['Pow!'] } }, res);
assert.equal(res.statusCode, 404);
console.log('PASS an older Pi without /batch answers 404 so the client falls back');
process.exit(0);

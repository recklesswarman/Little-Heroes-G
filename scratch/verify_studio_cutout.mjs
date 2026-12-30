// Things made in the Parent Studio stand on other pictures, so the server asks the Worker to cut them out.
import assert from 'node:assert/strict';
import { createStoryIllustrationHandler, clearImageGenCache } from '../server/imageGenService.js';

const sent = [];
const handler = createStoryIllustrationHandler({
  env: { ALLOW_UNAUTHENTICATED_LOCAL_IMAGE_PROXY: '1', CLOUDFLARE_IMAGE_API_URL: 'https://worker.example' },
  logger: { info() {}, warn() {}, error() {} },
  fetchImpl: async (_url, init) => {
    const body = JSON.parse(init.body);
    sent.push(body);
    const type = body.cutout ? 'webp' : 'jpeg';
    return {
      ok: true,
      status: 200,
      headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
      json: async () => ({ dataUri: `data:image/${type};base64,QUJDRA==` })
    };
  }
});

async function ask(extra) {
  const res = { code: 200, setHeader() {}, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  await handler({
    socket: { remoteAddress: '127.0.0.1' },
    headers: {},
    body: { sessionId: 'studio-1', prompt: 'Single furniture prop', seed: 7, ...extra }
  }, res);
  assert.equal(res.code, 200);
  return res.body;
}

clearImageGenCache();
assert.match((await ask({})).imageUrl, /^data:image\/jpeg/);
assert.equal('cutout' in sent[0], false, 'story pictures keep their background');

const cut = await ask({ cutout: true });
assert.match(cut.imageUrl, /^data:image\/webp/, 'the cached picture with a background is not used');
assert.equal(sent[1].cutout, true);

await ask({ cutout: 'yes' });
assert.equal(sent.length, 2, 'only true asks for it, anything else is the picture from the cache');

console.log('✅ PASS: studio things are cut out of their background, story pictures are not');

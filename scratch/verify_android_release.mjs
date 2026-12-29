/** The Android app's private download: who gets it, what is sent, and what the page does with it. */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { createAndroidReleaseHandlers } from '../server/androidRelease.js';
import { ANDROID_RELEASE_FOLDER, readNews, readRelease } from '../shared/androidRelease.js';
import { fetchAndroidApp, findAndroidApp, renderAndroidAppCard, resetAndroidAppCard } from '../src/views/AndroidAppCard.js';

const NOW = 1_800_000_000_000;
const apk = randomBytes(300_000);
const good = {
  file: 'little-heroes-7.apk', versionCode: 7, versionName: '0.1.0', sizeBytes: apk.length,
  sha256: createHash('sha256').update(apk).digest('hex'), builtAt: '2027-01-02T03:04:05Z', commit: 'not for the page'
};

let files = {};
let reads = [];
const bucket = {
  file(name) {
    const missing = Object.assign(new Error('No such object'), { code: 404 });
    return {
      async download() {
        reads.push(name);
        if (!(name in files)) throw missing;
        return [Buffer.from(files[name])];
      },
      createReadStream() {
        reads.push(name);
        if (!(name in files)) return new Readable({ read() { this.destroy(missing); } });
        const bytes = files[name];
        let at = 0;
        return new Readable({
          read() {
            this.push(at < bytes.length ? bytes.subarray(at, at += 50_000) : null);
          }
        });
      }
    };
  }
};
const put = (latest, bytes = apk) => {
  files = { [`${ANDROID_RELEASE_FOLDER}/latest.json`]: typeof latest === 'string' ? latest : JSON.stringify(latest) };
  if (bytes) files[`${ANDROID_RELEASE_FOLDER}/little-heroes-7.apk`] = bytes;
};

// households/{code}, its members and its parent_sessions, as checkHouseholdMemberAccess reads them.
const docs = {
  'households/FAM1': { name: 'Test family' },
  'households/FAM1/members/parent': { role: 'parent' },
  'households/FAM1/members/kid': { role: 'member' },
  'households/FAM1/members/late': { role: 'parent' },
  'households/FAM1/parent_sessions/parent': { expiresAt: NOW + 60_000 },
  'households/FAM1/parent_sessions/late': { expiresAt: NOW - 1 }
};
const docAt = (path) => ({
  path,
  collection: (name) => ({ doc: (id) => docAt(`${path}/${name}/${id}`) }),
  get: async () => ({ exists: path in docs, data: () => docs[path], get: (key) => docs[path]?.[key] })
});
const db = {
  collection: (name) => ({ doc: (id) => docAt(`${name}/${id}`) }),
  getAll: async (...refs) => Promise.all(refs.filter((ref) => typeof ref.get === 'function').map((ref) => ref.get()))
};

const serve = async (over = {}) => {
  const handlers = createAndroidReleaseHandlers({
    env: {}, now: () => NOW, getBucketImpl: async () => bucket, getAdminDbImpl: async () => db,
    verifyIdTokenImpl: async (token) => {
      if (!token.startsWith('token-')) throw new Error('bad token');
      return { uid: token.slice(6) };
    },
    ...over
  });
  const app = express();
  const limiter = rateLimit({ windowMs: 60_000, limit: 200, standardHeaders: true, legacyHeaders: false });
  app.post('/api/android/release', limiter, handlers.handleInfo);
  app.post('/api/android/release/file', limiter, handlers.handleFile);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const as = (uid, code = 'FAM1') => ({
    fetchImpl: (url, init) => fetch(base + new URL(url, base).pathname, init),
    authImpl: uid ? { currentUser: { getIdToken: async () => `token-${uid}` } } : { currentUser: null },
    state: { household: { syncCode: code } }
  });
  const post = (path, headers = {}) => fetch(base + path, { method: 'POST', headers });
  return { as, post, close: () => server.close() };
};
const parentHeaders = { Authorization: 'Bearer token-parent', 'X-Household-Code': 'FAM1' };
const failsWith = (promise, words) => assert.rejects(promise, (err) => words.test(err.message));

const site = await serve();
try {
  // --- Only a parent whose PIN is unlocked ---
  put(good);
  for (const path of ['/api/android/release', '/api/android/release/file']) {
    for (const [who, headers, code] of [
      ['nobody', {}, 401],
      ['a made-up sign-in', { ...parentHeaders, Authorization: 'Bearer nonsense' }, 401],
      ['a stranger', { ...parentHeaders, Authorization: 'Bearer token-stranger' }, 403],
      ['a kid', { ...parentHeaders, Authorization: 'Bearer token-kid' }, 403],
      ['a parent who has locked again', { ...parentHeaders, Authorization: 'Bearer token-late' }, 403],
      ['a parent in another family', { ...parentHeaders, 'X-Household-Code': 'FAM2' }, 403]
    ]) {
      reads = [];
      const res = await site.post(path, headers);
      assert.equal(res.status, code, `${who} at ${path}`);
      assert.deepEqual(reads, [], `nothing is read for ${who}`);
    }
  }

  // --- What the page gets ---
  const release = await findAndroidApp(site.as('parent'));
  assert.deepEqual(release, {
    versionCode: 7, versionName: '0.1.0', sizeBytes: apk.length, sha256: good.sha256, builtAt: good.builtAt
  }, 'no file name or commit');
  const steps = [];
  const file = await fetchAndroidApp(release, { ...site.as('parent'), onProgress: (percent) => steps.push(percent) });
  assert.ok(Buffer.from(await file.arrayBuffer()).equals(apk));
  assert.equal(file.type, 'application/vnd.android.package-archive');
  assert.ok(steps.length > 0 && steps.every((each, i) => each >= (steps[i - 1] ?? 0) && each < 100));
  const raw = await site.post('/api/android/release/file', parentHeaders);
  assert.equal(raw.headers.get('content-length'), null, 'sent in chunks');
  assert.match(raw.headers.get('cache-control'), /no-store/);
  await raw.arrayBuffer();

  await failsWith(findAndroidApp(site.as('kid')), /PIN/);

  // --- A kid's tablet after a parent entered the PIN there: verifyParentPin opens a session for that member ---
  docs['households/FAM1/parent_sessions/kid'] = { expiresAt: NOW + 60_000 };
  assert.equal((await findAndroidApp(site.as('kid'))).versionCode, 7);
  assert.equal((await site.post('/api/android/release/file', { ...parentHeaders, Authorization: 'Bearer token-kid' })).status, 200);
  delete docs['households/FAM1/parent_sessions/kid'];

  // --- "What's new" is there when the build has it, and is kept short ---
  put({ ...good, whatsNew: ['  Widgets for\nyou ', '', 7, 'x'.repeat(121), 'Spelling Words'] });
  const told = await (await site.post('/api/android/release', parentHeaders)).json();
  assert.deepEqual(told.release.whatsNew, ['Widgets for you', 'Spelling Words']);
  put({ ...good, whatsNew: 'not a list' });
  assert.equal('whatsNew' in (await (await site.post('/api/android/release', parentHeaders)).json()).release, false);
  assert.equal(readNews(Array(9).fill('One')).length, 6);
  await failsWith(findAndroidApp(site.as(null)), /PIN/);

  // --- A damaged, missing, empty or odd build is never offered as a good one ---
  put(good, Buffer.concat([apk.subarray(0, -1), Buffer.from([apk.at(-1) ^ 1])]));
  await failsWith(fetchAndroidApp(release, site.as('parent')), /damaged/);
  put(good, apk.subarray(0, 100_000));
  await failsWith(fetchAndroidApp(release, site.as('parent')), /damaged/);
  for (const bytes of [null, Buffer.alloc(0)]) {
    put(good, bytes);
    assert.equal((await site.post('/api/android/release/file', parentHeaders)).status, 503);
  }
  files = {};
  assert.equal(await findAndroidApp(site.as('parent')), null, 'no build yet');
  for (const bad of ['{', { ...good, file: '../households/FAM1/photo.jpg' }, { ...good, versionCode: 8 }, { ...good, sha256: 'x' }]) {
    put(bad);
    assert.equal((await site.post('/api/android/release', parentHeaders)).status, 503);
  }
  assert.equal(readRelease(null), null);
} finally {
  site.close();
}

// --- A server without Google's credentials ---
put(good);
const home = await serve({ getBucketImpl: async () => null });
await failsWith(findAndroidApp(home.as('parent')), /home device/);
home.close();
const server = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
for (const path of ['release', 'release/file']) {
  assert.ok(server.includes(`app.post('/api/android/${path}', androidReleaseLimiter, `), `${path} is limited`);
}

// --- What the release workflow uploads is what the page can offer ---
const work = mkdtempSync(path.join(tmpdir(), 'android-release-'));
try {
  const prepare = (outputFile, to, whatsNew = '') => {
    writeFileSync(path.join(work, 'output-metadata.json'), JSON.stringify({ elements: [{ versionCode: 57, versionName: '0.1.0', outputFile }] }));
    writeFileSync(path.join(work, outputFile), apk);
    execFileSync(process.execPath, ['scripts/android/prepare-release.mjs', work, path.join(work, to)], { stdio: 'pipe', env: { ...process.env, WHATS_NEW: whatsNew } });
    return path.join(work, to);
  };
  const out = prepare('app-release.apk', 'out');
  assert.deepEqual(readdirSync(out).sort(), ['latest.json', 'little-heroes-57.apk']);
  const latest = readRelease(JSON.parse(readFileSync(path.join(out, 'latest.json'), 'utf8')));
  assert.equal(latest.sha256, good.sha256);
  assert.equal(latest.versionCode, 57);
  assert.equal('whatsNew' in latest, false, 'left out when nothing was written');
  const news = prepare('app-release.apk', 'news', 'Widgets for you and the kids | "$(id)" stays text |');
  assert.deepEqual(readRelease(JSON.parse(readFileSync(path.join(news, 'latest.json'), 'utf8'))).whatsNew, ['Widgets for you and the kids', '"$(id)" stays text']);
  assert.throws(() => prepare('app-release.apk', 'long', 'x'.repeat(121)), /Too much/);
  assert.throws(() => prepare('app-release-unsigned.apk', 'unsigned'), /not a signed build/);
} finally {
  rmSync(work, { recursive: true, force: true });
}
const workflow = readFileSync(new URL('../.github/workflows/android-release.yml', import.meta.url), 'utf8');
assert.ok(workflow.includes(`gs://little-heroes-quest-8842.firebasestorage.app/${ANDROID_RELEASE_FOLDER}\n`), 'the workflow fills the folder that the server reads');
assert.match(workflow, /WHATS_NEW: \$\{\{ inputs\.whats_new \}\}/, 'the text reaches the script as a value, not as part of a command');
assert.ok(!/upload-artifact|gh release/.test(workflow), 'a build is never public');

// --- The card, and the private folder ---
resetAndroidAppCard();
const card = renderAndroidAppCard();
assert.match(card, /Little Heroes for Android/);
assert.doesNotMatch(card, /android-app-download-btn/, 'no button before there is something to download');
const rules = readFileSync(new URL('../storage.rules', import.meta.url), 'utf8');
assert.ok(!rules.includes(ANDROID_RELEASE_FOLDER), 'no rule opens the folder');
assert.match(rules, /match \/\{allPaths=\*\*\} \{\s*allow read, write: if false;/, 'everything without a rule stays closed');
console.log('✅ Android app download verified');

/** What the servers say about the Android app: its links and its passkeys. And what its Remote Config switches start with. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { buildAssetLinks } from '../server/androidApp.js';
import { ANDROID_CERT_SHA256, ANDROID_PACKAGE } from '../shared/ledger/androidApp.js';

const gradle = readFileSync(new URL('../android/app/build.gradle.kts', import.meta.url), 'utf8');
assert.equal(ANDROID_PACKAGE, gradle.match(/applicationId = "([^"]+)"/)[1], 'same app ID as the Android build');

const template = JSON.parse(readFileSync(new URL('../remote_config.json', import.meta.url), 'utf8'));
const inApp = readFileSync(new URL('../android/core/data/src/main/res/xml/remote_config_defaults.xml', import.meta.url), 'utf8');
assert.deepEqual(
  Object.fromEntries(Object.entries(template.parameters).map(([key, parameter]) => [key, parameter.defaultValue.value])),
  Object.fromEntries([...inApp.matchAll(/<key>(.*?)<\/key>\s*<value>(.*?)<\/value>/g)].map(([, key, value]) => [key, value])),
  'the app starts with the same values as the template'
);
const oldest = Number(template.parameters.min_android_version_code.defaultValue.value);
assert.ok(oldest <= Number(gradle.match(/versionCode = (\d+)/)[1]), 'the current build must be allowed');
for (const fingerprint of ANDROID_CERT_SHA256) {
  assert.match(fingerprint, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/, 'fingerprints are written as keytool prints them');
}

const [statement] = buildAssetLinks(['AA:BB']);
assert.deepEqual(statement.target, {
  namespace: 'android_app', package_name: 'com.littleheroes.app', sha256_cert_fingerprints: ['AA:BB']
});
assert.ok(statement.relation.includes('delegate_permission/common.get_login_creds'), 'passkeys need this one');
assert.deepEqual(buildAssetLinks([]), [], 'no key, no app');

// The real server must answer with JSON, not with the web page it sends for unknown addresses.
const port = await new Promise((resolve) => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port: free } = probe.address();
    probe.close(() => resolve(free));
  });
});
const child = spawn(process.execPath, ['server.js'], {
  cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: String(port) }, stdio: 'ignore'
});
try {
  const get = async (path) => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await fetch(`http://127.0.0.1:${port}${path}`);
      } catch (err) {
        if (attempt >= 100) throw err;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
  };
  const links = await get('/.well-known/assetlinks.json');
  assert.equal(links.status, 200);
  assert.match(links.headers.get('content-type'), /^application\/json/);
  assert.deepEqual(await links.json(), buildAssetLinks());
} finally {
  child.kill('SIGKILL');
}
console.log('✅ Android app endpoints verified');

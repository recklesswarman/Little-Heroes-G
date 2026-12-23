// Unit tests for Vite's telemetryBeaconBasePlugin HTML transform and index.html
// pre-hydration beacon URL resolution for both static and same-origin builds.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import {
  normalizeServerApiBase,
  transformTelemetryBeaconHtml,
  telemetryBeaconBasePlugin
} from '../vite.config.js';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

console.log('🧪 Static Beacon Base HTML Transform & Pre-Hydration URL Suite');

await test('normalizeServerApiBase validates https://, trims trailing slashes, and rejects unsafe values', () => {
  assert.equal(normalizeServerApiBase('https://example.hosted.app'), 'https://example.hosted.app');
  assert.equal(normalizeServerApiBase('  https://example.hosted.app///  '), 'https://example.hosted.app');
  assert.equal(normalizeServerApiBase('HTTPS://Example.Hosted.App/'), 'HTTPS://Example.Hosted.App');
  assert.equal(normalizeServerApiBase(''), '');
  assert.equal(normalizeServerApiBase(undefined), '');
  assert.equal(normalizeServerApiBase('http://insecure.example.com'), '');
  assert.equal(normalizeServerApiBase('javascript:alert(1)'), '');
  assert.equal(normalizeServerApiBase("https://example.hosted.app';alert(1)//"), '');
  assert.equal(normalizeServerApiBase('https://example.hosted.app" onclick="x'), '');
});

await test('transformTelemetryBeaconHtml rewrites index.html to absolute URLs for static builds and keeps relative paths for same-origin builds', () => {
  const rawHtml = fs.readFileSync(path.resolve('index.html'), 'utf8');

  const staticHtml = transformTelemetryBeaconHtml(rawHtml, 'https://example.hosted.app/');
  assert.ok(staticHtml.includes("'https://example.hosted.app/api/telemetry/errors'"), 'static build must emit absolute error beacon URL');
  assert.ok(staticHtml.includes("'https://example.hosted.app/api/telemetry/rum'"), 'static build must emit absolute RUM beacon URL');
  assert.ok(!staticHtml.includes('/*__LH_SERVER_API_BASE__*/'), 'marker comment must be replaced');

  const sameOriginHtml = transformTelemetryBeaconHtml(rawHtml, '');
  assert.ok(sameOriginHtml.includes("const url = '/api/telemetry/errors';"), 'same-origin build must keep relative error beacon URL');
  assert.ok(sameOriginHtml.includes("var url = '/api/telemetry/rum';"), 'same-origin build must keep relative RUM beacon URL');
  assert.ok(!sameOriginHtml.includes('/*__LH_SERVER_API_BASE__*/'), 'marker comment must be replaced for same-origin builds');
});

await test('telemetryBeaconBasePlugin executes transformed index.html boot error and boot_stall beacons with text/plain and credentials omit', () => {
  const rawHtml = fs.readFileSync(path.resolve('index.html'), 'utf8');
  const plugin = telemetryBeaconBasePlugin('https://example.hosted.app/');
  const transformed = plugin.transformIndexHtml(rawHtml);

  // 1. Execute boot error inline script
  const openTag = '<script>';
  const s1 = transformed.indexOf(openTag);
  const e1 = transformed.indexOf('</script>', s1 + openTag.length);
  const errorFetches = [];
  const errorListeners = {};
  const appEl = {
    innerHTML: '<div><p>Loading your hero headquarters...</p></div>',
    firstElementChild: { appendChild() {} }
  };
  const errSandbox = {
    console: { warn() {}, error() {}, log() {} },
    Blob: class MockBlob { constructor(parts, opts) { this.text = parts.join(''); this.type = opts?.type; } },
    URL, Date, Number, String, Boolean, JSON,
    navigator: {},
    fetch(url, opts) { errorFetches.push({ url, opts }); return Promise.resolve({ ok: true }); },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    localStorage: { getItem: () => null, setItem() {} },
    document: { getElementById: (id) => (id === 'app' ? appEl : null), createElement: () => ({ id: '', style: { cssText: '' }, innerHTML: '' }) },
    setTimeout() { return 1; },
    window: { location: { href: 'https://recklesswarman.github.io/Little-Heroes-G/', pathname: '/Little-Heroes-G/shop', replace() {} }, addEventListener(t, fn) { errorListeners[t] = fn; } }
  };
  vm.runInNewContext(transformed.slice(s1 + openTag.length, e1), errSandbox);
  errorListeners.error({ type: 'error', error: new TypeError('boot crash'), message: 'boot crash' });

  assert.equal(errorFetches.length, 1);
  assert.equal(errorFetches[0].url, 'https://example.hosted.app/api/telemetry/errors');
  assert.equal(errorFetches[0].opts.headers['Content-Type'], 'text/plain');
  assert.equal(errorFetches[0].opts.credentials, 'omit');

  // 2. Execute boot_stall watchdog inline script
  const marker = '<script id="lh-rum-watchdog">';
  const s2 = transformed.indexOf(marker);
  const e2 = transformed.indexOf('</script>', s2 + marker.length);
  const rumFetches = [];
  const timers = [];
  const rumSandbox = {
    Date, Math, String, JSON,
    Blob: class MockBlob { constructor(parts, opts) { this.text = parts.join(''); this.type = opts?.type; } },
    navigator: { onLine: true },
    fetch(url, opts) { rumFetches.push({ url, opts }); return Promise.resolve({ ok: true }); },
    performance: { mark() {} },
    document: { getElementById: (id) => (id === 'app' ? appEl : null), createElement: () => ({ id: '', style: { cssText: '' }, innerHTML: '' }) },
    setTimeout(fn, ms) { timers.push({ fn, ms }); return 1; },
    window: { __LITTLE_HEROES_VERSION__: 'v1.0.0-static', __lhAppMounted: false, location: { pathname: '/Little-Heroes-G/' } }
  };
  vm.runInNewContext(transformed.slice(s2 + marker.length, e2), rumSandbox);
  timers[0].fn();

  assert.equal(rumFetches.length, 1);
  assert.equal(rumFetches[0].url, 'https://example.hosted.app/api/telemetry/rum');
  assert.equal(rumFetches[0].opts.headers['Content-Type'], 'text/plain');
  assert.equal(rumFetches[0].opts.credentials, 'omit');
});

if (failures) {
  console.error(`\n❌ ${failures} static beacon base check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All static beacon base HTML transform checks passed');

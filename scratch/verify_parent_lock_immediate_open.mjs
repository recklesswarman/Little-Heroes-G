// Verification: ParentLockModal opens immediately with inline loading, cancels stale requests on close,
// falls back to Enter Parent PIN with status note on cloud errors, TopHeader #header-lock-btn guards
// double-taps with busy feedback, and ParentLockModal/SettingsTabPanel use plain copy and current paths.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { store } from '../src/state/store.js';
import { walletService } from '../src/services/walletService.js';
import { ledgerClient } from '../src/services/ledgerClient.js';
import { renderParentLockModal, initParentLockModal, closeParentModal } from '../src/components/ParentLockModal.js';
import { renderTopHeader, attachTopHeaderListeners } from '../src/components/TopHeader.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (err) {
    failed++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

console.log('\n🔒 Verifying Parent Lock Immediate Open, Inline Loading & Plain Copy');

const listeners = new Map();
globalThis.window.addEventListener = (type, fn) => {
  if (!listeners.has(type)) listeners.set(type, []);
  listeners.get(type).push(fn);
};
globalThis.window.dispatchEvent = (ev) => {
  const fns = listeners.get(ev?.type) || [];
  for (const fn of fns) fn(ev);
  return true;
};

initParentLockModal();

await test('mounts immediately with inline skeleton loader and reserved height before cloud checks resolve', async () => {
  walletService.setLedgerMode('authoritative');
  store.state.parentSettings.biometricsEnabled = true;
  store.state.parentSettings.pinConfigured = true;
  globalThis.window.isSecureContext = true;
  globalThis.window.location = { protocol: 'https:', hostname: 'littleheroes.app', origin: 'https://littleheroes.app' };
  globalThis.window.PublicKeyCredential = {
    isUserVerifyingPlatformAuthenticatorAvailable: async () => true
  };

  let resolvePinStatus;
  let resolvePasskeys;
  ledgerClient.setCallableForTest((payload) => {
    if (payload.action === 'getParentPinStatus') {
      return new Promise((r) => { resolvePinStatus = r; });
    }
    if (payload.action === 'listPasskeys') {
      return new Promise((r) => { resolvePasskeys = r; });
    }
    return Promise.resolve({});
  });

  // Dispatch synchronously and inspect immediately BEFORE cloud promises settle.
  globalThis.window.dispatchEvent(new CustomEvent('open-parent-modal'));
  const loadingHtml = renderParentLockModal();
  assert.ok(loadingHtml.includes('id="parent-modal-backdrop"'), 'modal must mount immediately on first frame');
  assert.ok(loadingHtml.includes('id="parent-lock-loading-state"'), 'inline loading state must render while checking');
  assert.ok(loadingHtml.includes('aria-live="polite"'), 'inline loading state must include aria-live="polite"');
  assert.ok(loadingHtml.includes('aria-busy="true"'), 'inline loading state must include aria-busy="true"');
  assert.ok(loadingHtml.includes('min-h-[268px]'), 'modal body must reserve consistent vertical height');
  assert.ok(loadingHtml.includes('Checking Fingerprint availability on this device'), 'inline status pill should explain checking state');
  assert.ok(!loadingHtml.includes('id="parent-pin-input"'), 'PIN input should wait until status check finishes');

  await new Promise((r) => setTimeout(r, 5));
  resolvePinStatus?.({ pinConfigured: true });
  resolvePasskeys?.({ passkeys: [] });
  await new Promise((r) => setTimeout(r, 20));

  const readyHtml = renderParentLockModal();
  assert.ok(!readyHtml.includes('id="parent-lock-loading-state"'), 'loading state should disappear once settled');
  assert.ok(readyHtml.includes('id="parent-pin-input"'), 'Enter Parent PIN should render after checks settle');
  assert.ok(readyHtml.includes('Safety &amp; Screen Time -&gt; Security &amp; Access'), 'updated navigation path should be shown');
  closeParentModal();
});

await test('closing the modal during loading prevents stale cloud responses from reopening it', async () => {
  walletService.setLedgerMode('authoritative');
  store.state.parentSettings.biometricsEnabled = false;
  store.state.parentSettings.pinConfigured = true;

  let resolvePinStatus;
  ledgerClient.setCallableForTest((payload) => {
    if (payload.action === 'getParentPinStatus') {
      return new Promise((r) => { resolvePinStatus = r; });
    }
    return Promise.resolve({});
  });

  globalThis.window.dispatchEvent(new CustomEvent('open-parent-modal'));
  assert.ok(renderParentLockModal().includes('id="parent-lock-loading-state"'), 'modal should be open in loading state');

  closeParentModal();
  assert.equal(renderParentLockModal(), '', 'modal must be closed immediately after closeParentModal');

  resolvePinStatus({ pinConfigured: true });
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(renderParentLockModal(), '', 'stale cloud response must not reopen closed modal');
});

await test('cloud status check failure falls back to Enter Parent PIN with a concise status note', async () => {
  walletService.setLedgerMode('authoritative');
  store.state.parentSettings.biometricsEnabled = false;
  store.state.parentSettings.pinConfigured = true;

  ledgerClient.setCallableForTest(async (payload) => {
    if (payload.action === 'getParentPinStatus') {
      throw new Error('network unavailable');
    }
    return {};
  });

  globalThis.window.dispatchEvent(new CustomEvent('open-parent-modal'));
  await new Promise((r) => setTimeout(r, 20));

  const html = renderParentLockModal();
  assert.ok(html.includes('Enter Parent PIN'), 'should fall back to Enter Parent PIN');
  assert.ok(html.includes('id="parent-pin-input"'), 'PIN input should be rendered');
  assert.ok(html.includes('id="parent-lock-status-fallback-note"'), 'fallback status note should be rendered');
  assert.ok(html.includes('role="status"'), 'fallback status note should use role="status"');
  closeParentModal();
});

await test('TopHeader #header-lock-btn applies brief busy feedback and ignores stacked double-taps', async () => {
  let openDispatches = 0;
  const origDispatch = globalThis.window.dispatchEvent;
  globalThis.window.dispatchEvent = (ev) => {
    if (ev?.type === 'open-parent-modal') openDispatches++;
    return true;
  };

  let clickHandler = null;
  const attrs = new Map();
  const classes = new Set();
  const fakeLockBtn = {
    disabled: false,
    addEventListener: (ev, fn) => { if (ev === 'click') clickHandler = fn; },
    setAttribute: (k, v) => attrs.set(k, v),
    removeAttribute: (k) => attrs.delete(k),
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x))
    }
  };

  const origGetById = document.getElementById;
  document.getElementById = (id) => (id === 'header-lock-btn' ? fakeLockBtn : null);
  try {
    attachTopHeaderListeners();
    assert.equal(typeof clickHandler, 'function', '#header-lock-btn click handler must attach');

    // Double-tap immediately
    clickHandler();
    clickHandler();

    assert.equal(openDispatches, 1, 'stacked double-tap must only dispatch open-parent-modal once');
    assert.equal(fakeLockBtn.disabled, true, '#header-lock-btn must be disabled while opening');
    assert.equal(attrs.get('aria-busy'), 'true', '#header-lock-btn must set aria-busy="true" while opening');

    const busyHeaderHtml = renderTopHeader();
    assert.ok(busyHeaderHtml.includes('id="header-lock-btn"') && busyHeaderHtml.includes('aria-busy="true"'), 'rendered TopHeader reflects busy state');

    // Wait for debounce timer to clear
    await new Promise((r) => setTimeout(r, 380));
    assert.equal(fakeLockBtn.disabled, false, '#header-lock-btn should re-enable after brief debounce');
    assert.equal(attrs.has('aria-busy'), false, '#header-lock-btn should clear aria-busy after brief debounce');
  } finally {
    document.getElementById = origGetById;
    globalThis.window.dispatchEvent = origDispatch;
  }
});

await test('ParentLockModal.js and SettingsTabPanel.js contain zero removed tab paths or protocol jargon', () => {
  const lockSrc = fs.readFileSync(path.join(repoRoot, 'src/components/ParentLockModal.js'), 'utf8');
  for (const forbidden of ['Parent Portal Settings', 'Controls & AI', 'Safety & Sliders', 'WebAuthn', 'HTTPS']) {
    assert.ok(!lockSrc.includes(forbidden), `ParentLockModal.js must not mention "${forbidden}"`);
  }
  assert.ok(lockSrc.includes('Safety &amp; Screen Time -&gt; Security &amp; Access'), 'ParentLockModal.js must point to Safety & Screen Time -> Security & Access');

  const settingsSrc = fs.readFileSync(path.join(repoRoot, 'src/views/SettingsTabPanel.js'), 'utf8');
  for (const forbidden of ['Cloud ledger mode', 'Legacy mode', 'HTTPS required', 'Plain HTTP device detected']) {
    assert.ok(!settingsSrc.includes(forbidden), `SettingsTabPanel.js must not display "${forbidden}"`);
  }
});

ledgerClient.setCallableForTest(null);
walletService.setLedgerMode('legacy');

console.log(`\nRESULTS: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);

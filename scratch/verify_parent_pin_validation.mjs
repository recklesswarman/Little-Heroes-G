// Regression test: Parent PIN validation, lock modal pinLockEnabled enforcement, recovery copy, and 2-gate copy.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { makeFS, makeDevice, makeRunner } from './parent_panel_device_harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..').replace(/\\/g, '/');

const { check, expect, finish } = makeRunner('🔢 --- Verifying Parent PIN validation --- 🔢');
const D = makeDevice(makeFS(1), { sync: false });
const store = D.store;

await check('rejects empty, short, long and non-digit PINs without changing the saved PIN', async () => {
  store.setParentPin('7391');
  for (const bad of ['', '   ', '123', '12a4', '123456789', '12 34', null, undefined]) {
    const r = await store.setParentPin(bad);
    expect(r.success === false && /4 to 8 digits/.test(r.error), `"${bad}" was accepted: ${JSON.stringify(r)}`);
    expect(store.getState().parentSettings.pin === '7391', `"${bad}" changed the PIN to ${store.getState().parentSettings.pin}`);
  }
});

await check('the shared rule refuses one digit repeated and digits in a row', async () => {
  const { parentPinProblem } = await import('../shared/ledger/parentPin.js');
  for (const easy of ['0000', '99999999', '1234', '2345', '8765', '87654321']) {
    expect(/Too easy to guess/.test(parentPinProblem(easy)), `"${easy}" was accepted`);
  }
  for (const bad of ['', '123', '12a4', '123456789']) expect(/4 to 8 digits/.test(parentPinProblem(bad)), `"${bad}" was accepted`);
  for (const good of ['1357', '1233', '7898', '90210', '12345679']) expect(parentPinProblem(good) === '', `"${good}" was refused`);
  const portal = fs.readFileSync(new URL('../src/views/ParentPortalView.js', import.meta.url), 'utf8');
  expect(/parentPinProblem\(val\)/.test(portal), 'the Parent Portal PIN form should use the shared rule');
});

await check('accepts 4 to 8 digits and trims spaces', async () => {
  for (const good of ['1357', '1233', '90210', '12345679']) {
    const r = await store.setParentPin(good);
    expect(r.success && store.getState().parentSettings.pin === good, `${good} -> ${JSON.stringify(r)}`);
  }
  const r = await store.setParentPin(' 4821 ');
  expect(r.success && store.getState().parentSettings.pin === '4821', `trim -> ${store.getState().parentSettings.pin}`);
  expect(store.getState().parentSettings.pinLockEnabled === true, 'saving a PIN should turn the PIN lock on');
});

await check('verifyParentPin matches only the saved PIN', async () => {
  expect(store.verifyParentPin('4821') && store.verifyParentPin(' 4821 '), 'saved PIN not accepted');
  expect(!store.verifyParentPin('1234') && !store.verifyParentPin(''), 'wrong PIN accepted');
});

await check('saving a PIN stamps it for sync', async () => {
  expect(Number(store.getState().parentSettings.fieldStamps?.pin) > 0, 'pin has no change stamp');
});

await check('pinConfigured defaults to false and turns true when setParentPin succeeds', async () => {
  const fresh = makeDevice(makeFS(1), { sync: false });
  expect(fresh.store.getState().parentSettings.pinConfigured === false, 'fresh household should start with pinConfigured=false');
  const bad = await fresh.store.setParentPin('12');
  expect(bad.success === false && fresh.store.getState().parentSettings.pinConfigured === false, 'failed setParentPin must not mark pinConfigured=true');
  const ok = await fresh.store.setParentPin('4821');
  expect(ok.success && fresh.store.getState().parentSettings.pinConfigured === true, 'successful setParentPin should set pinConfigured=true');
});

await check('lock screen only discloses default PIN 1234 in first-time setup mode and removes circular settings tip', async () => {
  const src = fs.readFileSync(new URL('../src/components/ParentLockModal.js', import.meta.url), 'utf8');
  expect(/isFirstTimePinSetup/.test(src), 'ParentLockModal.js should gate first-time setup via isFirstTimePinSetup');
  expect(/Use default PIN 1234 for now/.test(src), 'ParentLockModal.js should offer default PIN 1234 option during first-time setup');
  expect(/verifyParentPin\(/.test(src), 'ParentLockModal.js should check the PIN with store.verifyParentPin');
  expect(!/customized inside the Parent Portal settings/i.test(src), 'ParentLockModal.js still contains the circular Parent Portal settings tip');
});

await check('ParentPortalView omits outdated 3-gates copy and includes plain HTTP PIN fallback note', async () => {
  // The Safety & Sliders tab markup lives in SettingsTabPanel.js.
  const portalSrc = ['../src/views/ParentPortalView.js', '../src/views/SettingsTabPanel.js']
    .map((f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n');
  expect(!/3 security gates/i.test(portalSrc), 'ParentPortalView.js still references 3 security gates');
  expect(/The PIN always unlocks the Parent Panel/i.test(portalSrc), 'ParentPortalView.js should describe the always-on PIN and optional Fingerprint gate');
  expect(/pin-http-fallback-note/.test(portalSrc), 'ParentPortalView.js should render an inline plain HTTP PIN fallback note');
});

// Build an isolated bundle of ParentLockModal.js with stubbed browser/network deps to test actual rendering & event behavior.
const modalTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'parent-lock-modal-'));
const modalStubs = {
  'store.js': `export const store = globalThis.__MOCK_STORE__;`,
  'sfx.js': `export const Sound = new Proxy({}, { get: () => () => {} });`,
  'passkeyClient.js': `export const isPlatformPasskeyAvailable = async () => Boolean(globalThis.__PASSKEY_AVAILABLE__); export const authenticateWithPasskey = async () => ({ unlocked: false }); export const getCurrentRpId = () => 'localhost'; export const listPasskeys = async () => (globalThis.__PASSKEY_AVAILABLE__ ? [{ id: 'cred-1', label: 'Device', rpId: 'localhost' }] : []); export const fetchPasskeys = async () => (globalThis.__PASSKEY_AVAILABLE__ ? { passkeys: [{ id: 'cred-1', label: 'Device', rpId: 'localhost' }], householdPasskeyCount: 1 } : { passkeys: [], householdPasskeyCount: 0 });`,
  'ledgerClient.js': `export const ledgerClient = { getActiveHouseholdCode: () => String(globalThis.__HOUSEHOLD_CODE__ || ''), run: async (action, args, opts) => (typeof globalThis.__LEDGER_RUN__ === 'function' ? globalThis.__LEDGER_RUN__(action, args, opts) : { unlocked: false }) };`,
  'walletService.js': `export const isLegacyLedger = () => Boolean(globalThis.__LEGACY_LEDGER__);`,
  'voiceService.js': `export const speakRex = (msg) => { if (Array.isArray(globalThis.__SPOKEN__)) globalThis.__SPOKEN__.push(msg); };`,
  'entry.js': `export * from '${ROOT}/src/components/ParentLockModal.js';`
};
for (const [f, c] of Object.entries(modalStubs)) fs.writeFileSync(path.join(modalTmp, f), c);
const modalStubMap = [
  [/state\/store\.js$/, 'store.js'],
  [/audio\/sfx\.js$/, 'sfx.js'],
  [/services\/passkeyClient\.js$/, 'passkeyClient.js'],
  [/services\/ledgerClient\.js$/, 'ledgerClient.js'],
  [/services\/walletService\.js$/, 'walletService.js'],
  [/services\/voiceService\.js$/, 'voiceService.js']
];
await esbuild.build({
  entryPoints: [path.join(modalTmp, 'entry.js')],
  bundle: true,
  format: 'iife',
  globalName: 'LockModal',
  platform: 'browser',
  logLevel: 'error',
  outfile: path.join(modalTmp, 'modal.js'),
  plugins: [{
    name: 'modal-stubs',
    setup(b) {
      b.onResolve({ filter: /.*/ }, (a) => {
        for (const [re, f] of modalStubMap) if (re.test(a.path)) return { path: path.join(modalTmp, f) };
        return null;
      });
    }
  }]
});
const modalBundle = fs.readFileSync(path.join(modalTmp, 'modal.js'), 'utf8');

function createModalHarness({
  parentSettings = {},
  passkeyAvailable = false,
  legacyLedger = !passkeyAvailable,
  householdCode = '',
  ledgerRun = null,
  savedPin = '4821'
} = {}) {
  const listeners = new Map();
  const elements = new Map();
  const spoken = [];
  let unlocked = false;
  let unlockedExpiresAtMs = null;
  const mockStore = {
    state: {
      activeView: 'dashboard',
      household: householdCode ? { syncCode: householdCode } : {},
      parentSettings: { ...parentSettings }
    },
    getState() { return this.state; },
    isParentUnlocked: () => unlocked,
    verifyParentPin: (p) => String(p).trim() === savedPin,
    updateParentSettings(patch) {
      this.state.parentSettings = { ...this.state.parentSettings, ...patch };
    },
    unlockParentSession(expiresAtMs = null) {
      unlocked = true;
      unlockedExpiresAtMs = expiresAtMs;
    },
    saveState: () => {},
    notify: () => {}
  };
  const ctx = {
    console,
    Promise,
    setTimeout,
    clearTimeout,
    __MOCK_STORE__: mockStore,
    __PASSKEY_AVAILABLE__: passkeyAvailable,
    __LEGACY_LEDGER__: legacyLedger,
    __HOUSEHOLD_CODE__: householdCode,
    __LEDGER_RUN__: ledgerRun,
    __SPOKEN__: spoken,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    async dispatchEvent(type) {
      for (const fn of listeners.get(type) || []) await fn();
    },
    document: {
      getElementById: (id) => elements.get(id) || null,
      querySelectorAll: (sel) => elements.get(sel) || []
    }
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(modalBundle, ctx);
  ctx.LockModal.initParentLockModal();
  return {
    mod: ctx.LockModal,
    ctx,
    mockStore,
    elements,
    spoken,
    getUnlocked: () => ({ unlocked, expiresAtMs: unlockedExpiresAtMs })
  };
}

await check('ParentLockModal hides PIN tab and panel when pinLockEnabled is false and passkey is available', async () => {
  const { mod, ctx } = createModalHarness({
    parentSettings: { biometricsEnabled: true, pinLockEnabled: false },
    passkeyAvailable: true
  });
  await ctx.dispatchEvent('open-parent-modal');
  const html = mod.renderParentLockModal();
  expect(/Active Verification:\s*Fingerprint/i.test(html), 'expected single Fingerprint verification banner');
  expect(!/id="parent-pin-input"/.test(html), 'PIN input should not render when pinLockEnabled is false and passkey is available');
  expect(!/data-auth-tab="pin"/.test(html), 'PIN tab should not render when pinLockEnabled is false and passkey is available');
  expect(!/parent-pin-fallback-notice/.test(html), 'fallback notice should not render when Fingerprint is available');
});

await check('ParentLockModal enables safe PIN fallback with notice when pinLockEnabled is false and passkeys are unavailable', async () => {
  const { mod, ctx } = createModalHarness({
    parentSettings: { biometricsEnabled: true, pinLockEnabled: false },
    passkeyAvailable: false
  });
  await ctx.dispatchEvent('open-parent-modal');
  const html = mod.renderParentLockModal();
  expect(/Active Verification:\s*PIN/i.test(html), 'expected single PIN verification banner in fallback mode');
  expect(/id="parent-pin-fallback-notice"/.test(html), 'expected PIN fallback notice banner');
  expect(/Fingerprint is unavailable on this device\. PIN fallback is active\./.test(html), 'expected clear PIN fallback notice copy');
  expect(/id="parent-pin-input"/.test(html), 'PIN input must render in fallback mode to prevent lockout');
  expect(/id="parent-pin-recovery-help"/.test(html), 'expected persistent recovery help box');
  expect(/Use Fingerprint on a linked parent device or open Security &amp; Access from another signed-in device/i.test(html), 'expected plain-language Forgot PIN recovery guidance');
});

await check('ParentLockModal shows Forgot PIN Fingerprint button when both gates are enabled', async () => {
  const { mod, ctx, elements } = createModalHarness({
    parentSettings: { biometricsEnabled: true, pinLockEnabled: true },
    passkeyAvailable: true
  });
  await ctx.dispatchEvent('open-parent-modal');

  // Simulate clicking the PIN tab button
  let pinTabClick = null;
  elements.set('.parent-auth-tab-btn', [{
    getAttribute: (k) => (k === 'data-auth-tab' ? 'pin' : null),
    addEventListener: (ev, fn) => { if (ev === 'click') pinTabClick = fn; }
  }]);
  mod.attachParentLockListeners();
  expect(typeof pinTabClick === 'function', 'PIN tab click handler should attach');
  pinTabClick();

  const html = mod.renderParentLockModal();
  expect(/id="parent-pin-forgot-fingerprint-btn"/.test(html), 'expected Forgot PIN Fingerprint button');
  expect(/Forgot PIN\? Unlock with Fingerprint/.test(html), 'expected Forgot PIN button label');
});

await check('ParentLockModal keeps recovery guidance visible beneath wrong-PIN error message', async () => {
  const { mod, ctx, elements } = createModalHarness({
    parentSettings: { biometricsEnabled: false, pinLockEnabled: true },
    passkeyAvailable: false,
    savedPin: '4821'
  });
  await ctx.dispatchEvent('open-parent-modal');

  let submitClick = null;
  elements.set('parent-pin-input', { value: '9999', addEventListener: () => {} });
  elements.set('parent-pin-submit', { addEventListener: (ev, fn) => { if (ev === 'click') submitClick = fn; } });
  mod.attachParentLockListeners();
  await submitClick();

  const html = mod.renderParentLockModal();
  expect(/id="parent-pin-error-msg"/.test(html) && /Incorrect PIN/.test(html), 'expected incorrect PIN error message');
  expect(/id="parent-pin-recovery-help"/.test(html), 'recovery help box must remain visible after incorrect PIN');
  expect(!/parent-pin-fallback-notice/.test(html), 'fallback notice should not appear when biometrics is intentionally disabled');
});

await check('Authoritative household with no passkeys and server pinConfigured=false opens Parent Portal Setup directly and unlocks on save', async () => {
  const calls = [];
  const { mod, ctx, mockStore, elements, spoken, getUnlocked } = createModalHarness({
    parentSettings: { biometricsEnabled: false, pinLockEnabled: true, pinConfigured: false },
    passkeyAvailable: false,
    legacyLedger: false,
    householdCode: 'HERO-NEW12345',
    ledgerRun: async (action, args, opts) => {
      calls.push({ action, args, opts });
      if (action === 'getParentPinStatus') return { pinConfigured: false };
      if (action === 'setParentPin') return { updated: true };
      if (action === 'verifyParentPin') return { unlocked: true, expiresAtMs: 1900000000000 };
      return {};
    }
  });
  await ctx.dispatchEvent('open-parent-modal');

  expect(calls.length === 1 && calls[0].action === 'getParentPinStatus', `expected only getParentPinStatus on open, got ${JSON.stringify(calls)}`);
  expect(calls[0].opts?.silent === true && calls[0].opts?.queueOnNetworkError === false, 'status check should be silent and non-queued');
  expect(!calls.some((c) => c.action === 'verifyParentPin'), 'must not call verifyParentPin on first-time open');

  const html = mod.renderParentLockModal();
  expect(/Parent Portal Setup/.test(html), 'expected Parent Portal Setup header');
  expect(/First-Time Setup: Create Parent PIN/i.test(html), 'expected first-time setup pill');
  expect(/Create a Parent PIN/.test(html), 'expected Create a Parent PIN heading');
  expect(/id="parent-pin-setup-input"/.test(html) && /id="parent-pin-confirm-input"/.test(html), 'expected New PIN and Confirm PIN inputs');
  expect(/Save PIN & Unlock/.test(html), 'expected Save PIN & Unlock button');
  expect(!/parent-pin-use-default-btn/.test(html) && !/1234/.test(html), 'must not disclose default PIN 1234 in authoritative first-time setup');
  expect(!/parent-pin-recovery-help/.test(html), 'must not render Forgot PIN recovery box during setup');
  expect(spoken.length === 1 && /setup|create a parent pin/i.test(spoken[0]), `expected setup voice copy, got ${JSON.stringify(spoken)}`);

  // Submit matching 4-8 digit PIN and confirm it saves via setParentPin, marks pinConfigured=true, and unlocks.
  let setupSubmit = null;
  elements.set('parent-pin-setup-input', { value: '5921', addEventListener: () => {} });
  elements.set('parent-pin-confirm-input', { value: '5921', addEventListener: () => {} });
  elements.set('parent-pin-setup-submit', { addEventListener: (ev, fn) => { if (ev === 'click') setupSubmit = fn; } });
  mod.attachParentLockListeners();
  expect(typeof setupSubmit === 'function', 'setup submit handler should attach');
  const typed = [elements.get('parent-pin-setup-input'), elements.get('parent-pin-confirm-input')];
  typed.forEach((input) => { input.value = '1111'; });
  await setupSubmit();
  expect(!calls.some((c) => c.action === 'setParentPin'), 'an easy PIN must not be sent');
  expect(/Too easy to guess/.test(mod.renderParentLockModal()), 'expected the easy PIN message');
  typed.forEach((input) => { input.value = '5921'; });
  await setupSubmit();

  expect(calls.some((c) => c.action === 'setParentPin' && c.args?.newPin === '5921'), 'expected setParentPin call with newPin');
  expect(mockStore.getState().parentSettings.pinConfigured === true, 'expected local parentSettings.pinConfigured to sync to true');
  expect(getUnlocked().unlocked === true && getUnlocked().expiresAtMs === 1900000000000, 'expected Parent Portal to unlock after saving PIN');
});

await check('Authoritative household with server pinConfigured=true syncs local flag and shows Enter Parent PIN', async () => {
  const calls = [];
  const { mod, ctx, mockStore, spoken } = createModalHarness({
    parentSettings: { biometricsEnabled: false, pinLockEnabled: true, pinConfigured: false },
    passkeyAvailable: false,
    legacyLedger: false,
    householdCode: 'HERO-LINKED01',
    ledgerRun: async (action) => {
      calls.push(action);
      if (action === 'getParentPinStatus') return { pinConfigured: true };
      return {};
    }
  });
  await ctx.dispatchEvent('open-parent-modal');

  expect(calls.length === 1 && calls[0] === 'getParentPinStatus', `expected getParentPinStatus call, got ${JSON.stringify(calls)}`);
  expect(mockStore.getState().parentSettings.pinConfigured === true, 'expected local pinConfigured to sync to true from server');

  const html = mod.renderParentLockModal();
  expect(/Enter Parent PIN/.test(html) && /id="parent-pin-input"/.test(html), 'expected Enter Parent PIN form');
  expect(!/id="parent-pin-setup-input"/.test(html), 'must not show setup form when server already has a PIN');
  expect(spoken.length === 1 && /enter the parent pin/i.test(spoken[0]), `expected Enter-PIN voice copy, got ${JSON.stringify(spoken)}`);
});

await check('Authoritative household falls back to Enter Parent PIN on status network error and preserves isPinNotConfiguredError backup', async () => {
  const { mod, ctx, elements } = createModalHarness({
    parentSettings: { biometricsEnabled: false, pinLockEnabled: true, pinConfigured: false },
    passkeyAvailable: false,
    legacyLedger: false,
    householdCode: 'HERO-OFFLINE1',
    ledgerRun: async (action) => {
      if (action === 'getParentPinStatus') {
        const err = new Error('unavailable');
        err.code = 'unavailable';
        throw err;
      }
      if (action === 'verifyParentPin') {
        const err = new Error('Parent PIN is not configured');
        err.code = 'functions/failed-precondition';
        throw err;
      }
      return {};
    }
  });
  await ctx.dispatchEvent('open-parent-modal');

  const initialHtml = mod.renderParentLockModal();
  expect(/Enter Parent PIN/.test(initialHtml) && /id="parent-pin-input"/.test(initialHtml), 'expected safe Enter Parent PIN fallback on network error');

  let submitClick = null;
  elements.set('parent-pin-input', { value: '1234', addEventListener: () => {} });
  elements.set('parent-pin-submit', { addEventListener: (ev, fn) => { if (ev === 'click') submitClick = fn; } });
  mod.attachParentLockListeners();
  await submitClick();

  const fallbackHtml = mod.renderParentLockModal();
  expect(/Create a Parent PIN/.test(fallbackHtml) && /id="parent-pin-setup-input"/.test(fallbackHtml), 'expected isPinNotConfiguredError backup to switch to PIN setup');
});

fs.rmSync(modalTmp, { recursive: true, force: true });

finish('parent PIN');

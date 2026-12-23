/**
 * scratch/verify_passkey_lifecycle.mjs
 *
 * Verifies authoritative household bootstrap and full passkey lifecycle:
 *  1. parentSettings.biometricsEnabled defaults to false
 *  2. store.initNewHousehold invokes server createHousehold when online -> authoritative mode,
 *     and falls back to legacy mode when offline / Functions unreachable
 *  3. passkeyClient passes silent: true on all calls so ledgerClient.onRunError is never triggered
 *  4. ParentLockModal gates Fingerprint tab on authoritative mode, biometricsEnabled,
 *     platform WebAuthn support, and >=1 enrolled passkey for current rpId
 *  5. ParentPortalView renders accurate enrollment status, legacy/HTTP disabled notices,
 *     enrolled passkeys list with Remove buttons, and PIN-only fallback on last removal
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';

const { store } = await import('../src/state/store.js');
const { walletService } = await import('../src/services/walletService.js');
const { ledgerClient } = await import('../src/services/ledgerClient.js');
const {
  listPasskeys,
  registerPasskey,
  authenticateWithPasskey,
  removePasskey
} = await import('../src/services/passkeyClient.js');
const {
  initParentLockModal,
  renderParentLockModal,
  closeParentModal
} = await import('../src/components/ParentLockModal.js');
const {
  renderParentPortalView,
  setActiveAdminTab,
  setEnrolledPasskeysForTest
} = await import('../src/views/ParentPortalView.js');

console.log('🔐 Verifying authoritative household bootstrap & passkey lifecycle...');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  ✅ ${name}`);
}

// 1. Default biometricsEnabled is false
await test('parentSettings.biometricsEnabled defaults to false', async () => {
  assert.equal(store.getState().parentSettings.biometricsEnabled, false);
});

// 2. initNewHousehold online -> calls createHousehold and enters authoritative mode
await test('initNewHousehold calls createHousehold when online and sets authoritative mode', async () => {
  const calls = [];
  walletService.setLedgerMode('legacy');
  ledgerClient.setCallableForTest(async (payload) => {
    calls.push(payload);
    if (payload.action === 'createHousehold') {
      return { created: true, code: payload.code };
    }
    return {};
  });

  const res = await store.initNewHousehold({
    familyName: 'Test Hero Family',
    childName: 'Nova',
    parentUser: { uid: 'google_parent_uid', email: 'parent@example.com', displayName: 'Parent', isAnonymous: false }
  });

  assert.equal(res.success, true);
  assert.equal(res.ledgerMode, 'authoritative');
  assert.equal(walletService.isLegacyLedger(), false);
  assert.equal(walletService.getLedgerMode(), 'authoritative');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].action, 'createHousehold');
  assert.equal(calls[0].code, res.syncCode);
  assert.equal(calls[0].args.name, 'Test Hero Family');
  assert.equal(calls[0].args.firstHero.name, 'Nova');
  assert.equal(store.getState().parentSettings.biometricsEnabled, false);
});

// 2b. A guest / anonymous sign-in keeps the old legacy bootstrap: in a ledger household only a
// real parent account can ever be made a parent, so an anonymous creator would lock parents out.
await test('initNewHousehold stays legacy (no createHousehold call) without a real parent account', async () => {
  for (const parentUser of [undefined, { uid: 'anon_uid', isAnonymous: true }]) {
    const calls = [];
    walletService.setLedgerMode('legacy');
    store.state.household = { ...(store.state.household || {}), parentUser: undefined };
    ledgerClient.setCallableForTest(async (payload) => {
      calls.push(payload);
      return { created: true, code: payload.code };
    });
    const res = await store.initNewHousehold({ familyName: 'Guest Family', childName: 'Kit', parentUser });
    assert.equal(res.success, true);
    assert.equal(res.ledgerMode, 'legacy');
    assert.equal(calls.filter((c) => c.action === 'createHousehold').length, 0, 'no ledger household for an anonymous creator');
    assert.match(res.syncCode, /^HERO-[A-Z0-9]{8}$/i, 'full-strength household code');
  }
});

// 3. initNewHousehold offline / unreachable -> falls back to legacy mode without blocking
await test('initNewHousehold falls back to legacy mode when server is unreachable', async () => {
  ledgerClient.setCallableForTest(async () => {
    const err = new Error('Firebase Functions unavailable');
    err.code = 'unavailable';
    throw err;
  });

  const res = await store.initNewHousehold({
    familyName: 'Offline Family',
    childName: 'Rex',
    parentUser: { uid: 'google_parent_uid', email: 'parent@example.com', isAnonymous: false }
  });

  assert.equal(res.success, true);
  assert.equal(res.ledgerMode, 'legacy');
  assert.equal(walletService.isLegacyLedger(), true);
});

// 4. passkeyClient uses silent: true so failures never trigger ledgerClient.onRunError
await test('passkeyClient failures are silent and never fire ledgerClient.onRunError', async () => {
  // Count only passkey actions: an unrelated background ledger call from an earlier step (it fails
  // fast against the unreachable local emulator under Node) must not be blamed on passkeys.
  const PASSKEY_ACTIONS = new Set(['listPasskeys', 'passkeyRegisterBegin', 'passkeyRegisterFinish', 'passkeyAuthBegin', 'passkeyAuthFinish', 'removePasskey']);
  let runErrorCount = 0;
  const otherRunErrors = [];
  ledgerClient.onRunError(({ action }) => {
    if (PASSKEY_ACTIONS.has(action)) runErrorCount += 1;
    else otherRunErrors.push(action);
  });
  ledgerClient.setCallableForTest(async () => {
    const err = new Error('No passkeys registered for this address');
    err.code = 'failed-precondition';
    throw err;
  });

  // Provide secure context + PublicKeyCredential so client reaches ledgerClient.run
  globalThis.window.isSecureContext = true;
  globalThis.window.location = { protocol: 'https:', hostname: 'littleheroes.app', origin: 'https://littleheroes.app' };
  globalThis.window.PublicKeyCredential = {
    isUserVerifyingPlatformAuthenticatorAvailable: async () => true
  };
  globalThis.navigator.credentials = {
    get: async () => null,
    create: async () => null
  };

  await assert.rejects(() => listPasskeys({ rpId: 'littleheroes.app', code: 'HERO-1111' }));
  await assert.rejects(() => registerPasskey('My Phone', { code: 'HERO-1111' }));
  await assert.rejects(() => authenticateWithPasskey({ code: 'HERO-1111' }));
  await assert.rejects(() => removePasskey('cred_1', { code: 'HERO-1111' }));

  assert.equal(runErrorCount, 0, 'onRunError must not be called for silent passkey errors');
  if (otherRunErrors.length) console.log(`  (ignored unrelated ledger run errors: ${otherRunErrors.join(', ')})`);
  ledgerClient.onRunError(null);
});

// 5. ParentLockModal gating
// setup_mock_env.js stubs window.addEventListener/dispatchEvent as no-ops; wire real ones for this test.
const _evMap = new Map();
globalThis.window.addEventListener = (type, fn) => {
  if (!_evMap.has(type)) _evMap.set(type, []);
  _evMap.get(type).push(fn);
};
globalThis.window.dispatchEvent = (ev) => {
  const fns = _evMap.get(ev.type) || [];
  for (const fn of fns) fn(ev);
  return true;
};

initParentLockModal();

async function openLockModal() {
  globalThis.window.dispatchEvent(new Event('open-parent-modal'));
  await new Promise((r) => setTimeout(r, 25));
  return renderParentLockModal();
}

await test('ParentLockModal defaults to PIN tab in authoritative mode with 0 enrolled passkeys', async () => {
  walletService.setLedgerMode('authoritative');
  store.state.parentSettings.biometricsEnabled = true;
  globalThis.window.isSecureContext = true;
  globalThis.window.location = { protocol: 'https:', hostname: 'littleheroes.app', origin: 'https://littleheroes.app' };
  globalThis.window.PublicKeyCredential = {
    isUserVerifyingPlatformAuthenticatorAvailable: async () => true
  };
  ledgerClient.setCallableForTest(async (payload) => {
    if (payload.action === 'listPasskeys') return { passkeys: [] };
    return {};
  });

  const html = await openLockModal();
  assert.ok(html.includes('Enter Parent PIN'), 'PIN tab should be active');
  assert.ok(!html.includes('data-auth-tab="fingerprint"'), 'Fingerprint tab must be hidden when 0 passkeys exist');
  closeParentModal();
});

await test('ParentLockModal hides Fingerprint tab in legacy mode even when biometricsEnabled is true', async () => {
  walletService.setLedgerMode('legacy');
  store.state.parentSettings.biometricsEnabled = true;
  store.state.parentSettings.pinConfigured = true;
  let listCalled = false;
  ledgerClient.setCallableForTest(async (payload) => {
    if (payload.action === 'listPasskeys') {
      listCalled = true;
      return { passkeys: [{ id: 'c1', label: 'Phone', rpId: 'littleheroes.app', createdAt: '2026-12-10T00:00:00Z' }] };
    }
    return {};
  });

  const html = await openLockModal();
  assert.equal(listCalled, false, 'listPasskeys should not be called in legacy mode');
  assert.ok(html.includes('Enter Parent PIN'), 'PIN tab should be active in legacy mode');
  assert.ok(!html.includes('data-auth-tab="fingerprint"'), 'Fingerprint tab must be hidden in legacy mode');
  closeParentModal();
});

await test('ParentLockModal shows and selects Fingerprint tab when authoritative + enabled + enrolled passkey exists for rpId', async () => {
  walletService.setLedgerMode('authoritative');
  store.state.parentSettings.biometricsEnabled = true;
  globalThis.window.isSecureContext = true;
  globalThis.window.location = { protocol: 'https:', hostname: 'littleheroes.app', origin: 'https://littleheroes.app' };
  globalThis.window.PublicKeyCredential = {
    isUserVerifyingPlatformAuthenticatorAvailable: async () => true
  };
  ledgerClient.setCallableForTest(async (payload) => {
    if (payload.action === 'listPasskeys') {
      assert.equal(payload.args.rpId, 'littleheroes.app');
      return {
        passkeys: [
          { id: 'c1', label: "Mom's MacBook Pro", rpId: 'littleheroes.app', createdAt: '2026-12-10T10:00:00Z' }
        ]
      };
    }
    return {};
  });

  const html = await openLockModal();
  assert.ok(html.includes('data-auth-tab="fingerprint"'), 'Fingerprint tab should be visible');
  assert.ok(html.includes('Scan Fingerprint / Face ID'), 'Fingerprint tab should be active by default');
  closeParentModal();
});

await test("ParentLockModal offers Fingerprint when another parent's passkey exists for the site (owner-only list)", async () => {
  walletService.setLedgerMode('authoritative');
  store.state.parentSettings.biometricsEnabled = true;
  ledgerClient.setCallableForTest(async (payload) => {
    if (payload.action === 'listPasskeys') return { passkeys: [], householdPasskeyCount: 1 };
    return {};
  });
  const html = await openLockModal();
  assert.ok(html.includes('data-auth-tab="fingerprint"'), 'Fingerprint tab should be visible');
  closeParentModal();
});

// 6. ParentPortalView security card rendering
await test('ParentPortalView renders PIN only + Not set up when 0 passkeys enrolled in authoritative mode', async () => {
  walletService.setLedgerMode('authoritative');
  store.state.parentSettings.biometricsEnabled = false;
  store.isParentSessionUnlocked = true;
  setActiveAdminTab('settings');
  setEnrolledPasskeysForTest([], store.getState().household.syncCode);

  const html = renderParentPortalView();
  assert.ok(html.includes('PIN only'), 'Status badge should show PIN only');
  assert.ok(html.includes('Not set up'), 'Card badge should show Not set up');
  assert.ok(html.includes('Set up fingerprint on this device'), 'Setup button should be present');
  assert.ok(!html.includes('id="test-biometric-btn" disabled'), 'Setup button should be enabled in authoritative HTTPS mode');
});

await test('ParentPortalView renders active count and enrolled passkeys list with Remove buttons', async () => {
  walletService.setLedgerMode('authoritative');
  store.state.parentSettings.biometricsEnabled = true;
  setActiveAdminTab('settings');
  setEnrolledPasskeysForTest([
    { id: 'cred_mac', label: "Mom's MacBook Pro", rpId: 'littleheroes.app', createdAt: '2026-12-10T12:00:00Z' },
    { id: 'cred_iphone', label: "Dad's iPhone 15", rpId: 'littleheroes.app', createdAt: '2026-12-10T14:00:00Z' }
  ], store.getState().household.syncCode);

  const html = renderParentPortalView();
  assert.ok(html.includes('PIN + Fingerprint (2 devices)'), 'Status badge should show 2 devices');
  assert.ok(html.includes('Enrolled Passkeys'), 'Enrolled Passkeys heading should render');
  assert.ok(html.includes('Mom&#39;s MacBook Pro') || html.includes("Mom's MacBook Pro"), 'First passkey label should render');
  assert.ok(html.includes('data-passkey-id="cred_mac"'), 'Remove button for cred_mac should render');
  assert.ok(html.includes('data-passkey-id="cred_iphone"'), 'Remove button for cred_iphone should render');
});

await test('ParentPortalView disables passkey setup with sync-account notice in local-only mode', async () => {
  walletService.setLedgerMode('legacy');
  setActiveAdminTab('settings');
  setEnrolledPasskeysForTest([], null);

  const html = renderParentPortalView();
  assert.ok(html.includes('PIN only'), 'Legacy mode should show PIN only');
  assert.ok(html.includes('Sync your family account to enable fingerprint unlock'), 'Local-only mode should explain synced family account requirement in plain language');
  assert.ok(html.includes('id="test-biometric-btn" disabled'), 'Setup button must be disabled in legacy mode');
});

await test('ParentPortalView disables passkey setup on non-secure connection', async () => {
  walletService.setLedgerMode('authoritative');
  globalThis.window.isSecureContext = false;
  globalThis.window.location = { protocol: 'http:', hostname: '192.168.1.50', origin: 'http://192.168.1.50:3000' };
  setActiveAdminTab('settings');

  const html = renderParentPortalView();
  assert.ok(html.includes('PIN only'), 'Non-secure connection should show PIN only');
  assert.ok(html.includes('Secure link required'), 'Non-secure connection should show plain-language secure link badge');
  assert.ok(html.includes('id="test-biometric-btn" disabled'), 'Setup button must be disabled on non-secure connection');
});

// Cleanup
ledgerClient.setCallableForTest(null);
walletService.setLedgerMode('legacy');
setEnrolledPasskeysForTest([], null);

console.log(`🎉 All ${passed} passkey lifecycle checks passed!`);
process.exit(0);

import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { store } from '../src/state/store.js';
import { walletService } from '../src/services/walletService.js';
import { ledgerClient } from '../src/services/ledgerClient.js';
import { firestoreSync } from '../src/services/firestoreSyncService.js';
import {
  renderParentPortalView,
  attachParentPortalListeners,
  setActiveAdminTab,
  focusHouseholdDevicesHub
} from '../src/views/ParentPortalView.js';
import { PARENT_INVITES_ENABLED } from '../src/config/parentInvites.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

console.log('🧪 Consolidated Household & Devices Hub Verification');

const appRoot = document.body;

function seedParentState() {
  store.unlockParentSession();
  const st = store.getState();
  st.household = {
    ...(st.household || {}),
    name: 'The Rivera Family',
    syncCode: 'HERO-4821',
    lastSync: 'Synced just now',
    parentUser: {
      uid: 'uid_parent_mac',
      email: 'mom@example.com',
      displayName: 'Mom',
      isAnonymous: false
    },
    parents: [
      { uid: 'uid_parent_mac', email: 'mom@example.com', displayName: 'Mom', role: 'owner', status: 'active' }
    ]
  };
  st.devices = {
    dev_parent_mac: {
      deviceId: 'dev_parent_mac',
      name: "Mom's MacBook",
      icon: 'laptop_mac',
      lastSeen: new Date().toISOString(),
      revoked: false
    },
    dev_leo_ipad: {
      deviceId: 'dev_leo_ipad',
      name: "Leo's iPad",
      icon: 'tablet_mac',
      lastSeen: new Date(Date.now() - 12 * 60 * 1000).toISOString(),
      revoked: false
    },
    dev_old_revoked: {
      deviceId: 'dev_old_revoked',
      name: 'Old Revoked Phone',
      icon: 'smartphone',
      lastSeen: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      revoked: true
    }
  };
  firestoreSync.deviceId = 'dev_parent_mac';
  walletService._injectSnapshotForTest({
    members: [
      {
        uid: 'uid_parent_mac',
        deviceId: 'dev_parent_mac',
        deviceLabel: 'MacBook Browser',
        role: 'parent',
        lastSeenAt: new Date().toISOString()
      },
      {
        uid: 'uid_leo_ipad',
        deviceId: 'dev_leo_ipad',
        deviceLabel: 'iPad Safari',
        role: 'device',
        lastSeenAt: new Date(Date.now() - 12 * 60 * 1000).toISOString()
      }
    ]
  });
}

await test('Expanded Household & Devices renders unified sync bar, 15m invite panel, household switch, and server-backed device roster', () => {
  seedParentState();
  focusHouseholdDevicesHub();
  const html = renderParentPortalView();

  assert.ok(html.includes('id="admin-household-devices-hub"'), 'hub container rendered');
  assert.ok(html.includes('id="admin-household-sync-code"'), 'sync code rendered');
  assert.ok(html.includes('HERO-4821'), 'sync code value rendered');
  assert.ok(html.includes('id="admin-sync-health-badge"'), 'sync health badge rendered');
  assert.ok(html.includes('id="admin-sync-now-btn"'), 'Sync Now button rendered');
  assert.ok(html.includes('id="admin-copy-sync-code-btn"'), 'Copy Code button rendered');
  assert.ok(html.includes('id="admin-household-switch-toggle"'), 'Switch or Create Household toggle rendered');
  assert.ok(html.includes('id="admin-join-household-btn"'), 'Join Another Household button rendered');
  assert.ok(html.includes('id="admin-create-household-btn"'), 'Create New Household button rendered');
  assert.ok(html.includes('id="admin-signout-household-btn"'), 'Sign Out / Switch Family button rendered');
  for (const id of ['admin-pair-device-panel', 'admin-generate-invite-btn', 'admin-revoke-invites-btn']) {
    assert.equal(html.includes(`id="${id}"`), PARENT_INVITES_ENABLED, `${id} renders only when parent invites are on`);
  }

  // Server-backed roster enriched with friendly names from state.devices, excluding revoked client-only entries
  assert.ok(html.includes('Mom&#39;s MacBook'), 'This Device friendly name enriched from state.devices');
  assert.ok(html.includes('Leo&#39;s iPad'), 'Remote device friendly name enriched from state.devices');
  assert.ok(!html.includes('Old Revoked Phone'), 'Revoked client-only state.devices entry must not render as active');
  assert.ok(html.includes('Connected Household Devices (2)'), 'Roster count matches server members');
  assert.ok(html.includes('signout-this-device-btn'), 'This Device renders Log Out This Device button');
  assert.ok(html.includes('revoke-ledger-member-btn'), 'Remote device renders server-backed Revoke button');
  assert.ok(!html.includes('revoke-device-btn'), 'Legacy client revoke-device-btn must not render');
});

if (PARENT_INVITES_ENABLED) await test('Inline 15m invite generator calls createInviteToken and displays code and expiry', async () => {
  seedParentState();
  focusHouseholdDevicesHub();
  appRoot.innerHTML = renderParentPortalView();
  attachParentPortalListeners();

  const origCreate = ledgerClient.createInviteToken;
  let calledCode = null;
  ledgerClient.createInviteToken = async (code) => {
    calledCode = code;
    return {
      inviteToken: 'INV-8K4M9P',
      expiresAtMs: Date.now() + 15 * 60 * 1000
    };
  };

  try {
    const genBtn = document.getElementById('admin-generate-invite-btn');
    assert.ok(genBtn, 'Generate Invite button exists');
    genBtn.click();
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(calledCode, 'HERO-4821', 'createInviteToken called with household syncCode');
    const updatedHtml = renderParentPortalView();
    assert.ok(updatedHtml.includes('INV-8K4M9P'), 'Generated invite code shown inline');
    assert.ok(updatedHtml.includes('id="admin-copy-invite-btn"'), 'Copy Code button shown for invite');
    assert.ok(updatedHtml.includes('id="admin-invite-expiry-text"'), 'Expiration time shown inline');
  } finally {
    ledgerClient.createInviteToken = origCreate;
  }
});

await test('Remote device revocation requires two taps, calls ledgerClient.run revokeDevice, and removes device immediately without calling store.revokeDevice', async () => {
  seedParentState();
  focusHouseholdDevicesHub();
  appRoot.innerHTML = renderParentPortalView();
  attachParentPortalListeners();

  const origRun = ledgerClient.run;
  const origStoreRevoke = store.revokeDevice;
  const calls = [];
  let storeRevokeCalls = 0;

  ledgerClient.run = async (action, args, opts) => {
    calls.push({ action, args, opts });
    return { revoked: true };
  };
  store.revokeDevice = async () => {
    storeRevokeCalls += 1;
    return { success: true };
  };

  try {
    const revokeBtn = document.querySelector('.revoke-ledger-member-btn');
    assert.ok(revokeBtn, 'Remote device Revoke button rendered');

    // First tap arms confirmation
    revokeBtn.click();
    assert.equal(calls.length, 0, 'First tap must arm confirmation without calling ledgerClient.run');

    // Second tap confirms
    revokeBtn.click();
    await new Promise((r) => setTimeout(r, 15));

    assert.equal(calls.length, 1, 'Second tap calls ledgerClient.run once');
    assert.equal(calls[0].action, 'revokeDevice');
    assert.deepEqual(calls[0].args, { targetUid: 'uid_leo_ipad', deviceId: 'dev_leo_ipad' });
    assert.equal(calls[0].opts?.queueOnNetworkError, false);
    assert.equal(storeRevokeCalls, 0, 'Must never call client store.revokeDevice for remote revocation');

    // Device disappears immediately from roster and is marked revoked locally
    assert.equal(walletService.getMembers().some((m) => m.uid === 'uid_leo_ipad'), false, 'Revoked member removed immediately');
    assert.equal(store.getState().devices.dev_leo_ipad.revoked, true, 'Local device metadata marked revoked');
    const afterHtml = renderParentPortalView();
    assert.ok(!afterHtml.includes('Leo&#39;s iPad'), 'Revoked remote device no longer shown in active roster');
  } finally {
    ledgerClient.run = origRun;
    store.revokeDevice = origStoreRevoke;
  }
});

await test('Offline remote device revocation fails clearly with inline alert and does not remove device', async () => {
  seedParentState();
  focusHouseholdDevicesHub();
  appRoot.innerHTML = renderParentPortalView();
  attachParentPortalListeners();

  const origRun = ledgerClient.run;
  const origOnLine = navigator.onLine;
  let runCalls = 0;
  ledgerClient.run = async () => {
    runCalls += 1;
    return { revoked: true };
  };
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });

  try {
    const revokeBtn = document.querySelector('.revoke-ledger-member-btn');
    revokeBtn.click();
    revokeBtn.click();
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(runCalls, 0, 'Offline revocation must not enqueue or call server');
    assert.equal(walletService.getMembers().some((m) => m.uid === 'uid_leo_ipad'), true, 'Device stays in roster when offline revoke fails');
    const errEl = document.querySelector('[data-revoke-error-for="uid_leo_ipad"]');
    assert.ok(errEl, 'Inline error alert exists');
    assert.ok(errEl.textContent.toLowerCase().includes('offline'), 'Inline alert explains offline requirement');
  } finally {
    ledgerClient.run = origRun;
    Object.defineProperty(navigator, 'onLine', { value: origOnLine, configurable: true });
  }
});

await test('Self-device Log Out routes through store.signOutHousehold() with two-tap confirmation', async () => {
  seedParentState();
  focusHouseholdDevicesHub();
  appRoot.innerHTML = renderParentPortalView();
  attachParentPortalListeners();

  const origSignOut = store.signOutHousehold;
  let signOutCalls = 0;
  store.signOutHousehold = async () => {
    signOutCalls += 1;
  };

  try {
    const selfBtn = document.querySelector('.signout-this-device-btn');
    assert.ok(selfBtn, 'Log Out This Device button exists');
    selfBtn.click();
    assert.equal(signOutCalls, 0, 'First tap arms confirmation');
    selfBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(signOutCalls, 1, 'Second tap invokes store.signOutHousehold()');
  } finally {
    store.signOutHousehold = origSignOut;
  }
});

await test('Security & Access shows compact device summary without duplicate list and routes Manage Household Devices to expanded hub', () => {
  seedParentState();
  setActiveAdminTab('security');
  const secHtml = renderParentPortalView();

  assert.ok(!secHtml.includes('Joined Household Devices'), 'Duplicate Joined Household Devices list removed from Security & Access');
  assert.ok(!secHtml.includes('revoke-ledger-member-btn'), 'Duplicate Revoke buttons removed from Security & Access');
  assert.ok(secHtml.includes('id="security-household-devices-summary"'), 'Compact summary card rendered');
  assert.ok(secHtml.includes('2 active devices connected to this household'), 'Active device count shown');
  assert.ok(secHtml.includes('id="security-manage-devices-btn"'), 'Manage Household Devices button rendered');

  appRoot.innerHTML = secHtml;
  attachParentPortalListeners();
  const manageBtn = document.getElementById('security-manage-devices-btn');
  manageBtn.click();

  const kidsHtml = renderParentPortalView();
  assert.ok(kidsHtml.includes('id="admin-household-devices-panel"'), 'Clicking Manage Household Devices opens expanded Household & Devices hub');
});

await test('firestoreSyncService.js no longer performs client updateDoc writes to revokedDeviceIds', () => {
  const syncSrc = fs.readFileSync(path.resolve('src/services/firestoreSyncService.js'), 'utf8');
  const revokeSectionStart = syncSrc.indexOf('async revokeDevice(');
  const revokeSectionEnd = syncSrc.indexOf('isPresenceFresh(', revokeSectionStart);
  const revokeSection = syncSrc.slice(revokeSectionStart, revokeSectionEnd);
  assert.ok(!revokeSection.includes('updateDoc('), 'firestoreSyncService.revokeDevice must not call updateDoc');
});

if (failed > 0) {
  console.error(`\n❌ ${failed} check(s) failed (${passed} passed)`);
  process.exit(1);
}
console.log(`\n✅ All ${passed} Household & Devices hub checks passed`);
process.exit(0);

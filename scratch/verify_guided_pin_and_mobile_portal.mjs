// Regression test: Guided first-time PIN setup, Parents gear header button,
// grouped mobile Parent Portal navigation, Quick Family Setup, and Kids tab layout.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { renderTopHeader } from '../src/components/TopHeader.js';
import { renderParentLockModal, initParentLockModal } from '../src/components/ParentLockModal.js';
import { renderParentPortalView, setActiveAdminTab } from '../src/views/ParentPortalView.js';

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.message}`);
    failed++;
  }
}

console.log('🛡️ --- Verifying Guided PIN Setup & Mobile Portal Navigation --- 🛡️');

await check('TopHeader #header-lock-btn is an icon-only gear named "Parents" with a >=44px target', () => {
  const html = renderTopHeader();
  const idx = html.indexOf('id="header-lock-btn"');
  assert.ok(idx > 0, '#header-lock-btn should be rendered');
  const snippet = html.slice(idx, html.indexOf('</button>', idx));
  assert.ok(/>\s*settings\s*</.test(snippet), 'settings (gear) icon should be rendered');
  assert.ok(snippet.includes('aria-label="Parents"'), 'gear button should be named "Parents" for screen readers');
  assert.ok(snippet.includes('min-w-[44px]') && snippet.includes('min-h-[44px]'), '#header-lock-btn should enforce a >=44x44px target');
});

await check('ParentLockModal shows first-time PIN setup with 1234 disclosure when pinConfigured is false, and hides 1234 once configured', async () => {
  const listeners = new Map();
  const prevAdd = window.addEventListener;
  const prevDispatch = window.dispatchEvent;
  window.addEventListener = (type, fn) => {
    if (!listeners.has(type)) listeners.set(type, []);
    listeners.get(type).push(fn);
  };
  window.dispatchEvent = (evt) => {
    for (const fn of (listeners.get(evt?.type) || [])) fn(evt);
    return true;
  };
  try {
    initParentLockModal();
    store.updateParentSettings({ pin: '1234', pinConfigured: false, pinLockEnabled: true });

    window.dispatchEvent(new CustomEvent('open-parent-modal'));
    await new Promise((r) => setTimeout(r, 20));
    const setupHtml = renderParentLockModal();
    assert.ok(setupHtml.includes('id="parent-pin-setup-input"'), 'first-time setup should render new PIN input');
    assert.ok(setupHtml.includes('id="parent-pin-confirm-input"'), 'first-time setup should render confirm PIN input');
    assert.ok(setupHtml.includes('Use default PIN 1234 for now'), 'first-time setup should explicitly disclose default PIN 1234');

    const res = await store.setParentPin('5921');
    assert.equal(res.success, true, 'setParentPin should succeed');
    assert.equal(store.getState().parentSettings.pinConfigured, true, 'pinConfigured should be true after setParentPin');

    const returningHtml = renderParentLockModal();
    assert.ok(returningHtml.includes('id="parent-pin-input"'), 'configured household should render standard PIN input');
    assert.ok(!returningHtml.includes('1234'), 'configured household lock modal must not mention 1234');
    window.dispatchEvent(new CustomEvent('close-parent-lock'));
  } finally {
    window.addEventListener = prevAdd;
    window.dispatchEvent = prevDispatch;
  }
});

await check('ParentPortalView renders 5 top-level domains, compact currency info toggle, and Quick Family Setup', () => {
  store.state.pendingApprovals = [];
  store.updateParentSettings({ pinConfigured: false });
  setActiveAdminTab('approvals');
  const html = renderParentPortalView();

  assert.ok(html.includes('id="inbox-currency-info-toggle"'), 'compact currency info toggle should be rendered');
  assert.ok(html.includes('aria-expanded="false"'), 'currency info panel should start collapsed');
  for (const label of ['Inbox', 'Family & Habits', 'Rewards & Shop', 'Safety & Screen Time', 'Insights']) {
    assert.ok(html.includes(label), `domain "${label}" should be rendered`);
  }
  assert.ok(html.includes('id="quick-family-setup-card"'), 'Quick Family Setup card should show when inbox is empty and setup is incomplete');
  assert.ok(html.includes('id="quick-setup-pin-btn"'), 'Set Parent PIN button should be rendered');
  assert.ok(html.includes('id="quick-setup-add-kid-btn"'), 'Add New Kid button should be rendered');
  assert.ok(html.includes('id="quick-setup-routines-btn"'), 'Review Routines button should be rendered');
});

await check('All 12 existing Parent Portal tab IDs remain functional via setActiveAdminTab', () => {
  const allTabs = [
    'approvals', 'screentime', 'reports', 'kids', 'tasks', 'rewards',
    'pricing', 'studio', 'analytics', 'story', 'meals', 'rex', 'security'
  ];
  for (const tab of allTabs) {
    setActiveAdminTab(tab);
    const html = renderParentPortalView();
    assert.ok(html.includes(`id="admin-tabpanel-${tab}"`), `tab "${tab}" should render its tabpanel`);
  }
  setActiveAdminTab('settings');
  assert.ok(renderParentPortalView().includes('id="admin-tabpanel-security"'), 'legacy "settings" alias should route to security tabpanel');
});

await check('Kids tab puts Children & Adventurer Profiles and Add New Kid above collapsed Household & Devices accordion', () => {
  setActiveAdminTab('kids');
  const html = renderParentPortalView();
  const rosterIdx = html.indexOf('Children & Adventurer Profiles');
  const addKidIdx = html.indexOf('id="admin-open-add-kid-btn"');
  const accordionIdx = html.indexOf('id="admin-household-devices-toggle"');
  assert.ok(rosterIdx > 0 && addKidIdx > 0 && accordionIdx > 0, 'roster, Add New Kid button, and Household & Devices toggle should exist');
  assert.ok(rosterIdx < accordionIdx, 'Children & Adventurer Profiles should appear above Household & Devices');
  assert.ok(addKidIdx < accordionIdx, '#admin-open-add-kid-btn should appear above Household & Devices');
  assert.ok(!html.includes('id="admin-create-household-btn"'), 'Household Management card should be collapsed inside Household & Devices by default');
});

setActiveAdminTab('approvals');
await check('Ledger mode: an existing household with no local PIN flag still gets the Enter-PIN form (no lockout)', async () => {
  const { setLedgerMode } = await import('../src/services/walletService.js');
  const portal = await import('../src/views/ParentPortalView.js');
  void portal;
  const listeners = new Map();
  const prevAdd = window.addEventListener;
  const prevDispatch = window.dispatchEvent;
  window.addEventListener = (type, fn) => { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); };
  window.dispatchEvent = (evt) => { for (const fn of (listeners.get(evt?.type) || [])) fn(evt); return true; };
  try {
    setLedgerMode('authoritative');
    initParentLockModal();
    // Upgraded ledger device: the PIN is never stored locally, so the migration saw no PIN.
    store.updateParentSettings({ pin: '', pinConfigured: false, pinLockEnabled: true });
    window.dispatchEvent(new CustomEvent('open-parent-modal'));
    await new Promise((r) => setTimeout(r, 20));
    const html = renderParentLockModal();
    assert.ok(!html.includes('id="parent-pin-setup-input"'), 'ledger mode must not force first-time setup from a local flag');
    assert.ok(html.includes('id="parent-pin-input"'), 'ledger mode shows the normal Enter-PIN input');
  } finally {
    setLedgerMode('legacy');
    window.addEventListener = prevAdd;
    window.dispatchEvent = prevDispatch;
  }
});

console.log('\n=============================================');
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================');
process.exit(failed > 0 ? 1 : 0);

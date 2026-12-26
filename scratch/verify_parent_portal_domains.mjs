// Verifies the 5-domain Parent Portal reorganization, consolidated controls,
// unified household blocked topics, and lazy-loaded standalone 3D Studio.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { store } from '../src/state/store.js';
import { renderParentPortalView, setActiveAdminTab } from '../src/views/ParentPortalView.js';
import { renderParentTopHeader } from '../src/components/TopHeader.js';
import { renderStoryControlsTab } from '../src/views/StoryControlsPanel.js';
import { LAZY_VIEW_KEYS, loadView } from '../src/views/viewRegistry.js';

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    failed++;
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
  }
}

console.log('🏛️ --- Verifying 5-Domain Parent Portal & Extracted 3D Studio --- 🏛️');

await test('renders exactly 5 domain tabs in #admin-tab-bar without horizontal scrolling', () => {
  setActiveAdminTab('approvals');
  const html = renderParentPortalView();
  const navStart = html.indexOf('id="admin-tab-bar"');
  const navEnd = html.indexOf('</nav>', navStart);
  assert.ok(navStart > 0 && navEnd > navStart, '#admin-tab-bar nav exists');
  const navHtml = html.slice(navStart, navEnd);
  const buttons = navHtml.match(/data-admin-domain="[^"]+"/g) || [];
  assert.equal(buttons.length, 5, `expected 5 domain tabs, got ${buttons.length}`);
  assert.ok(navHtml.includes('lg:grid-cols-5'), '5-column desktop grid fits on one row');
  assert.ok(!navHtml.includes('overflow-x-auto'), 'no horizontal scroll container on #admin-tab-bar');
  for (const label of ['Inbox', 'Family & Habits', 'Rewards & Shop', 'Safety & Screen Time', 'Insights']) {
    assert.ok(navHtml.includes(label), `contains domain label: ${label}`);
  }
  assert.ok(!html.includes('id="admin-app-device-btn"'), 'standalone App & Device row removed above #admin-tab-bar');
  assert.ok(!html.includes('id="admin-open-studio-header-btn"'), 'duplicate in-page Open 3D Studio button removed');
  assert.ok(!html.includes('id="admin-lock-exit-btn"'), 'duplicate in-page Lock & Exit button removed');
  store.state.activeView = 'parent_portal';
  const parentHeaderHtml = renderParentTopHeader();
  assert.ok(parentHeaderHtml.includes('id="parent-mode-studio-btn"'), 'Parent Mode top bar has 3D Studio switcher button');
});

await test('currency policy explainer is Inbox-only and hidden in all other domains', () => {
  setActiveAdminTab('approvals');
  const inboxHtml = renderParentPortalView();
  assert.ok(inboxHtml.includes('id="inbox-currency-info-toggle"'), 'Inbox shows compact How Tokens & Points work toggle');
  assert.ok(!inboxHtml.includes('Verified Currency &amp; Parent Approval System'), 'Currency policy starts collapsed');

  for (const tab of ['kids', 'tasks', 'meals', 'rewards', 'pricing', 'screentime', 'rex', 'story', 'security', 'analytics', 'standards', 'ledger', 'reports']) {
    setActiveAdminTab(tab);
    const html = renderParentPortalView();
    assert.ok(!html.includes('inbox-currency-info-toggle'), `${tab} hides currency policy toggle`);
    assert.ok(!html.includes('Verified Currency &amp; Parent Approval System'), `${tab} hides currency policy panel`);
  }
});

await test('only one Clear Pending button exists in the entire portal (Security & Access troubleshooting disclosure)', () => {
  const portalSrc = fs.readFileSync('src/views/ParentPortalView.js', 'utf8');
  assert.ok(!portalSrc.includes('admin-clear-all-pending-btn'), 'toolbar Clear Pending button removed');
  assert.ok(!portalSrc.includes('admin-clear-all-pending-empty-btn'), 'empty-state Clear Pending button removed');

  setActiveAdminTab('approvals');
  const inboxHtml = renderParentPortalView();
  assert.ok(!inboxHtml.includes('Clear All Pending'), 'Inbox has no Clear Pending buttons');

  setActiveAdminTab('security');
  const securityHtml = renderParentPortalView();
  const matches = securityHtml.match(/id="admin-settings-clear-pending-btn"/g) || [];
  assert.equal(matches.length, 1, 'exactly one Clear Pending recovery button in Security & Access troubleshooting disclosure');
  assert.ok(securityHtml.includes('id="troubleshooting-app-info-section"'), 'collapsed Troubleshooting & App Info disclosure exists in Security & Access');
  assert.ok(!securityHtml.includes('id="developer-preview-section"'), 'Developer Preview is hidden in non-dev builds');
});

await test('The household bedtime and Rex Bedtime Hour are co-located in one Bedtime Schedule card', () => {
  setActiveAdminTab('screentime');
  const html = renderParentPortalView();
  const cardStart = html.indexOf('id="bedtime-schedule-card"');
  assert.ok(cardStart > 0, 'Bedtime Schedule card exists in Safety & Screen Time');
  const cardSlice = html.slice(cardStart, cardStart + 5000);
  assert.ok(cardSlice.includes('id="household-bedtime-start"') && cardSlice.includes('id="household-bedtime-end"'), 'start and end inside Bedtime Schedule card');
  assert.ok(cardSlice.includes('id="household-bedtime-off"'), 'No bedtime checkbox inside Bedtime Schedule card');
  assert.ok(cardSlice.includes('data-companion-bedtime="20"'), 'Rex Bedtime Hour buttons inside Bedtime Schedule card');
});

await test('Rewards & Shop splits into Real-Life Rewards and Digital Shop & Themes sub-tabs with auto-save', () => {
  setActiveAdminTab('rewards');
  const rewardsHtml = renderParentPortalView();
  assert.ok(rewardsHtml.includes('id="admin-subtab-bar"'), 'rewards renders sub-tab bar');
  assert.ok(
    rewardsHtml.includes('data-admin-subtab="rewards"') && rewardsHtml.includes('data-admin-subtab="pricing"'),
    'rewards sub-tab bar includes Real-Life Rewards and Digital Shop & Themes'
  );
  assert.ok(rewardsHtml.includes('id="new-reward-title"'), 'rewards renders Real-Life Rewards editor');
  assert.ok(rewardsHtml.includes('id="rewards-studio-launch-card"'), 'rewards renders 3D Studio launch card');
  assert.ok(rewardsHtml.includes('id="admin-open-studio-card-btn"'), 'rewards renders Open 3D Studio CTA');
  assert.ok(!rewardsHtml.includes('id="admin-save-pricing-btn"'), 'bulk Save All Pricing button is removed');
  assert.ok(!rewardsHtml.includes('id="admin-digital-shop-section"'), 'rewards sub-tab does not stack Digital Shop & Themes');

  setActiveAdminTab('pricing');
  const pricingHtml = renderParentPortalView();
  assert.ok(pricingHtml.includes('id="admin-subtab-bar"'), 'pricing renders sub-tab bar');
  assert.ok(pricingHtml.includes('id="admin-digital-shop-section"'), 'pricing renders Digital Shop & Themes panel');
  assert.ok(pricingHtml.includes('id="pricing-catalog-search"'), 'pricing renders catalog search input');
  assert.ok(pricingHtml.includes('id="pricing-category-filters"'), 'pricing renders category filter pills');
  assert.ok(!pricingHtml.includes('id="new-reward-title"'), 'pricing sub-tab does not stack Real-Life Rewards form');
  assert.ok(!pricingHtml.includes('id="admin-save-pricing-btn"'), 'pricing sub-tab does not render bulk Save All Pricing button');
});

await test('unified blocked topics appear only in Story Controls while Rex Companion links to Story Controls', () => {
  store.setUnifiedBlockedTopics([]);
  assert.deepEqual(store.getStoryControls().avoidTopics, []);
  assert.deepEqual(store.getCompanionRules().restrictedTopics, []);

  store.addBlockedTopic('Spooky Clowns');
  assert.deepEqual(store.getStoryControls().avoidTopics, ['spooky clowns']);
  assert.deepEqual(store.getCompanionRules().restrictedTopics, ['spooky clowns']);

  setActiveAdminTab('rex');
  const rexHtml = renderParentPortalView();
  assert.ok(!rexHtml.includes('id="blocked-topics-chips"'), 'Rex Companion does not duplicate blocked topics editor');
  assert.ok(!rexHtml.includes('id="admin-restricted-topics-input"'), 'Rex Companion does not render duplicate blocked topics input');
  assert.ok(rexHtml.includes('id="rex-open-story-controls-btn"'), 'Rex Companion links directly to Story Controls');
  assert.ok(!rexHtml.includes('id="settings-section-tabs"'), 'No third-level settings-section-tabs bar');

  const storyHtml = renderStoryControlsTab();
  assert.ok(storyHtml.includes('id="story-avoid-chips"') && storyHtml.includes('spooky clowns'), 'Story Controls renders the single unified blocked topic chip');

  store.removeBlockedTopic('spooky clowns');
  assert.deepEqual(store.getStoryControls().avoidTopics, []);
  assert.deepEqual(store.getCompanionRules().restrictedTopics, []);
});

await test('ParentStudioView is lazily registered, PIN-guarded, and not statically imported by ParentPortalView', async () => {
  const portalSrc = fs.readFileSync('src/views/ParentPortalView.js', 'utf8');
  assert.ok(!/^import [^;]*ParentStudioView/m.test(portalSrc), 'ParentPortalView.js must not statically import ParentStudioView.js');
  assert.ok(LAZY_VIEW_KEYS.includes('parent_studio'), 'parent_studio registered in viewRegistry');

  const lockSrc = fs.readFileSync('src/components/ParentLockModal.js', 'utf8');
  assert.ok(lockSrc.includes("'parent_studio'"), 'ParentLockModal guards parent_studio');

  const mainSrc = fs.readFileSync('src/main.js', 'utf8');
  assert.ok(mainSrc.includes("case 'parent_studio':"), 'main.js routes parent_studio');

  store.isParentSessionUnlocked = false;
  store.state.activeView = 'dashboard';
  store.navigate('parent_studio');
  assert.equal(store.getState().activeView, 'dashboard', 'locked parent_studio navigation stays blocked');

  const studioMod = await loadView('parent_studio');
  const studioHtml = studioMod.renderParentStudioView();
  assert.ok(!studioHtml.includes('id="studio-back-to-portal-btn"'), 'duplicate in-page Back to Parent Portal button removed');
  assert.ok(!studioHtml.includes('id="studio-lock-exit-btn"'), 'duplicate in-page studio Lock & Exit button removed');
  store.state.activeView = 'parent_studio';
  const studioHeaderHtml = renderParentTopHeader();
  assert.ok(studioHeaderHtml.includes('id="parent-mode-portal-btn"'), 'Parent Mode top bar renders Parent Portal switcher button');
  assert.ok(studioHeaderHtml.includes('Parent Portal'), 'Parent Portal label visible in top bar');
});

await test('inline sub-navigation pills render inside multi-panel domains', () => {
  setActiveAdminTab('kids');
  const familyHtml = renderParentPortalView();
  assert.ok(familyHtml.includes('id="admin-subtab-bar"'), 'Family & Habits shows inline sub-navigation');
  assert.ok(familyHtml.includes('data-admin-subtab="tasks"') && familyHtml.includes('data-admin-subtab="meals"'));

  setActiveAdminTab('screentime');
  const safetyHtml = renderParentPortalView();
  assert.ok(safetyHtml.includes('id="admin-subtab-bar"'), 'Safety & Screen Time shows inline sub-navigation');
  assert.ok(
    safetyHtml.includes('data-admin-subtab="screentime"')
      && safetyHtml.includes('data-admin-subtab="rex"')
      && safetyHtml.includes('data-admin-subtab="story"')
      && safetyHtml.includes('data-admin-subtab="security"'),
    'Safety & Screen Time shows all 4 sibling sub-tabs'
  );
  assert.ok(!safetyHtml.includes('id="settings-section-tabs"'), 'No third-level settings-section-tabs bar');

  setActiveAdminTab('analytics');
  const insightsHtml = renderParentPortalView();
  assert.ok(insightsHtml.includes('id="admin-subtab-bar"'), 'Insights shows inline sub-navigation');
  assert.ok(
    insightsHtml.includes('data-admin-subtab="analytics"')
      && insightsHtml.includes('data-admin-subtab="standards"')
      && insightsHtml.includes('data-admin-subtab="ledger"')
      && insightsHtml.includes('data-admin-subtab="reports"'),
    'Insights shows all 4 focused sub-tabs'
  );

  setActiveAdminTab('approvals');
  const inboxHtml = renderParentPortalView();
  assert.ok(!inboxHtml.includes('id="admin-subtab-bar"'), 'Inbox does not show redundant sub-navigation');
});

setActiveAdminTab('approvals');
console.log(`\nTEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
process.exit(failed ? 1 : 0);

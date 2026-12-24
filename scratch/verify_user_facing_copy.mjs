/**
 * Unit and rendering tests for src/utils/userFacingCopy.js and Parent Portal
 * plain-language copy / collapsible Support details disclosures.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import './setup_mock_env.js';

import {
  SYNC_STATUS_COPY,
  INVITE_COPY,
  VOICE_COPY,
  WEEKLY_REPORT_COPY,
  MEAL_PLANNER_COPY,
  HOME_HUB_DEFAULT_ERROR,
  formatSavedLabel,
  formatSyncHealthBadge,
  formatHomeHubError,
  formatWeeklyReportError,
  formatDeviceReference,
  formatDeviceSummary,
  renderSupportDetailsDisclosure
} from '../src/utils/userFacingCopy.js';
import { renderAsyncErrorBanner } from '../src/utils/parentPortalAsyncHelpers.js';
import { renderWeeklyReportCard } from '../src/views/WeeklyReportCard.js';
import { renderTabletInternetCard, _resetTabletInternetCard } from '../src/views/TabletInternetCard.js';
import { renderMealPlannerTab } from '../src/views/MealPlannerPanel.js';
import { store } from '../src/state/store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

let failures = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

/**
 * Removes <details>...</details> bodies (leaving only <summary> labels) so tests
 * can assert that the collapsed default view contains zero jargon or raw IDs.
 */
function stripCollapsedDetailsContent(html) {
  return String(html || '').replace(/<details\b[^>]*>([\s\S]*?)<\/details>/gi, (_full, inner) => {
    const summaryMatch = /<summary\b[^>]*>[\s\S]*?<\/summary>/i.exec(inner);
    return summaryMatch ? summaryMatch[0] : '';
  });
}

console.log('\n🧪 User Facing Copy & Support Details Disclosure Tests');

test('formatSavedLabel returns plain family copy without quota or raw error codes', () => {
  assert.equal(formatSavedLabel(null), SYNC_STATUS_COPY.SAVED);
  assert.equal(formatSavedLabel({ mode: 'local' }), 'Saved');
  assert.equal(formatSavedLabel({ mode: 'ok' }), 'Saved');

  const paused = formatSavedLabel({ mode: 'paused', lastErrorCode: 'resource-exhausted' });
  assert.equal(paused, SYNC_STATUS_COPY.SAVED_LOCAL_PAUSED);
  assert.doesNotMatch(paused, /quota|resource-exhausted/i);

  const errored = formatSavedLabel({ mode: 'error', lastErrorCode: 'permission-denied', error: 'ERR_500' });
  assert.equal(errored, SYNC_STATUS_COPY.SAVED_LOCAL_ERROR);
  assert.doesNotMatch(errored, /permission-denied|ERR_500/i);
});

test('formatSyncHealthBadge separates plain badge copy from diagnostic code', () => {
  assert.equal(formatSyncHealthBadge({ mode: 'local' }), null);

  const ok = formatSyncHealthBadge({ mode: 'ok' }, 'Synced 2m ago');
  assert.deepEqual(ok, { tone: 'ok', label: 'Synced 2m ago', diagnostic: '' });

  const okFallback = formatSyncHealthBadge({ mode: 'ok' }, '');
  assert.deepEqual(okFallback, { tone: 'ok', label: 'Synced just now', diagnostic: '' });

  const paused = formatSyncHealthBadge({ mode: 'paused', lastErrorCode: 'resource-exhausted' });
  assert.equal(paused.tone, 'paused');
  assert.equal(paused.label, 'Saved on this device');
  assert.equal(paused.diagnostic, 'resource-exhausted');
  assert.doesNotMatch(paused.label, /quota/i);

  const err = formatSyncHealthBadge({ mode: 'error', lastErrorCode: 'unavailable', retrying: false });
  assert.equal(err.tone, 'error');
  assert.equal(err.label, 'Sync needs attention');
  assert.equal(err.diagnostic, 'unavailable');
  assert.doesNotMatch(err.label, /unavailable/i);

  const retrying = formatSyncHealthBadge({ mode: 'error', error: 'network-timeout', retrying: true });
  assert.equal(retrying.label, 'Sync needs attention (retrying)');
  assert.equal(retrying.diagnostic, 'network-timeout');
});

test('formatHomeHubError and formatWeeklyReportError return calm recovery copy with escaped supportDetails', () => {
  const fromError = formatHomeHubError(new Error('ECONNREFUSED 192.168.1.50:3000'));
  assert.equal(fromError.message, HOME_HUB_DEFAULT_ERROR);
  assert.equal(fromError.supportDetails, 'ECONNREFUSED 192.168.1.50:3000');
  assert.doesNotMatch(fromError.message, /ECONNREFUSED|\bPi\b|ntfy/i);

  const fromEmpty = formatHomeHubError('');
  assert.equal(fromEmpty.message, HOME_HUB_DEFAULT_ERROR);
  assert.equal(fromEmpty.supportDetails, '');

  const weekly = formatWeeklyReportError('502 Bad Gateway from ntfy');
  assert.equal(weekly.message, WEEKLY_REPORT_COPY.SEND_ERROR);
  assert.equal(weekly.supportDetails, '502 Bad Gateway from ntfy');
  assert.doesNotMatch(weekly.message, /\bPi\b|ntfy|502/i);
});

test('formatDeviceReference and formatDeviceSummary normalize device metadata cleanly', () => {
  assert.equal(formatDeviceReference('  dev_abc123  '), 'dev_abc123');
  assert.equal(formatDeviceReference(null), '');
  assert.equal(formatDeviceSummary({ name: 'Living Room Tablet', role: 'device', lastActive: 'Just now' }), 'Living Room Tablet (device) · Just now');
  assert.equal(formatDeviceSummary({}), 'Family Device');
});

test('copy registries use unified Invite Code, Offline Voices, phone notifications, and Advanced setup language', () => {
  assert.equal(INVITE_COPY.COPY_CODE_LABEL, 'Copy Code');
  assert.equal(INVITE_COPY.INVITE_CODE_COPIED, 'Invite code copied');
  assert.doesNotMatch(JSON.stringify(INVITE_COPY), /token/i);

  assert.equal(VOICE_COPY.DOWNLOAD_OFFLINE_VOICES, 'Download Offline Voices');
  assert.doesNotMatch(JSON.stringify(VOICE_COPY), /static mirror|app server|pre-cache/i);

  assert.match(WEEKLY_REPORT_COPY.SCHEDULE_DESC, /phone notifications/i);
  assert.match(WEEKLY_REPORT_COPY.FRIDGE_DESC, /home hub/i);
  assert.doesNotMatch(JSON.stringify(WEEKLY_REPORT_COPY), /\bPi\b|ntfy/i);

  assert.equal(MEAL_PLANNER_COPY.ADVANCED_SETUP_SUMMARY, 'Advanced setup');
  assert.doesNotMatch(JSON.stringify(MEAL_PLANNER_COPY), /Meal Planner API|meal sync token|environment example file/i);
});

test('renderSupportDetailsDisclosure starts closed, enforces >=44px summary target, and escapes HTML', () => {
  assert.equal(renderSupportDetailsDisclosure({ details: '', items: [] }), '');

  const html = renderSupportDetailsDisclosure({
    id: 'test-support',
    details: '<script>alert("xss")</script>',
    items: [{ label: 'Tablet <b>1</b>', value: 'uid_"123"&456' }]
  });
  assert.ok(html.includes('<details id="test-support"'), 'must use native <details> element');
  assert.ok(!/<details[^>]*\bopen\b/i.test(html), 'Support details disclosure must start closed');
  assert.ok(html.includes('min-h-[44px]'), 'summary trigger must keep >= 44px touch target');
  assert.ok(html.includes('Support details'));
  assert.ok(!html.includes('<script>'), 'must escape script tags in details');
  assert.ok(html.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'));
  assert.ok(html.includes('Tablet &lt;b&gt;1&lt;/b&gt;'));
  assert.ok(html.includes('uid_&quot;123&quot;&amp;456'));
});

test('renderAsyncErrorBanner renders collapsed Support details when supportDetails is provided', () => {
  const html = renderAsyncErrorBanner({
    id: 'hub-err',
    title: 'Family Internet Filter unavailable',
    message: HOME_HUB_DEFAULT_ERROR,
    supportDetails: 'home-hub-timeout <504>',
    retryButtonId: 'hub-retry'
  });
  assert.ok(html.includes(HOME_HUB_DEFAULT_ERROR));
  assert.ok(html.includes('Support details'));
  assert.ok(html.includes('home-hub-timeout &lt;504&gt;'));
  assert.ok(!/<details[^>]*\bopen\b/i.test(html), 'error banner disclosure must start closed');
  const collapsed = stripCollapsedDetailsContent(html);
  assert.ok(!collapsed.includes('home-hub-timeout'), 'diagnostic detail must stay hidden when collapsed');
});

test('ParentPortalView and ParentStudioView both import formatSavedLabel with no duplicated sync-copy logic', () => {
  const portalSrc = fs.readFileSync(path.join(repoRoot, 'src/views/ParentPortalView.js'), 'utf8');
  const studioSrc = fs.readFileSync(path.join(repoRoot, 'src/views/ParentStudioView.js'), 'utf8');
  assert.match(portalSrc, /import\s*\{[\s\S]*formatSavedLabel[\s\S]*\}\s*from\s*['"]\.\.\/utils\/userFacingCopy\.js['"]/);
  assert.match(studioSrc, /import\s*\{[\s\S]*formatSavedLabel[\s\S]*\}\s*from\s*['"]\.\.\/utils\/userFacingCopy\.js['"]/);
  assert.doesNotMatch(portalSrc, /Cloud sync is paused \(quota\)|Sync paused: quota/i);
  assert.doesNotMatch(studioSrc, /Cloud sync is paused \(quota\)/i);
});

test('WeeklyReportCard, TabletInternetCard, and MealPlannerPanel default views contain zero banned jargon', () => {
  store.state.heroes = [{ id: 'h1', name: 'Leo', habits: [], history: {} }];
  const weeklyHtml = renderWeeklyReportCard();
  assert.doesNotMatch(weeklyHtml, /\bPi\b|ntfy/i);
  assert.match(weeklyHtml, /phone notifications/i);
  assert.match(weeklyHtml, /home hub/i);

  _resetTabletInternetCard({ configured: false, error: 'ERR_HOME_HUB_503' });
  const tabletHtml = renderTabletInternetCard();
  const tabletCollapsed = stripCollapsedDetailsContent(tabletHtml);
  assert.match(tabletCollapsed, /Could not reach your home hub/i);
  assert.doesNotMatch(tabletCollapsed, /ERR_HOME_HUB_503|\bPi\b/i);
  assert.ok(tabletHtml.includes('ERR_HOME_HUB_503'), 'expanded Support details reveals diagnostic code');
  _resetTabletInternetCard(null);

  const mealHtml = renderMealPlannerTab();
  assert.match(mealHtml, /Advanced setup/);
  assert.doesNotMatch(mealHtml, /Meal Planner API|meal sync token|environment example file/i);
});

if (failures > 0) {
  console.error(`\n❌ ${failures} userFacingCopy test(s) failed.`);
  process.exit(1);
}
console.log('\n✅ All userFacingCopy tests passed!');
process.exit(0);

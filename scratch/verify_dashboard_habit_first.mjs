import './setup_mock_env.js';
import fs from 'node:fs';
import { store } from '../src/state/store.js';
import { renderDashboardView, attachDashboardListeners } from '../src/views/DashboardView.js';
import { renderTopHeader } from '../src/components/TopHeader.js';

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) {
    console.log(`  ✅ PASS: ${msg}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${msg}`);
    failed++;
  }
}

console.log('\n🧪 Running Habit-First Dashboard & TopHeader Regression Tests...');

// Reset hero to a clean default state with no active alerts and unlocked full dashboard
if (typeof store.completeOnboarding === 'function') {
  store.completeOnboarding();
}
const hero = store.state.selectedHero;
hero.isScreenTimePaused = false;
hero.screenTimeMinutes = 45;
hero.age = 5;
hero.streak = 3;
hero.xp = 20;
hero.xpNext = 100;
store.state.activeExpeditions = [];
const activePet = store.getActivePet();
if (activePet && store.state.petSanctuary?.petNeedsMap) {
  store.state.petSanctuary.petNeedsMap[activePet.id] = { hunger: 95, hygiene: 95, joy: 95, energy: 95 };
  store.touchPetNeeds?.(store.state.petSanctuary, activePet.id);
}
const origIsEasyMode = store.isEasyMode;
store.isEasyMode = () => false;

console.log('\n--- 1. Segmented quest tabs render directly after slim hero strip and above compact streak strip ---');
const dashHtml = renderDashboardView();
const heroStripIdx = dashHtml.indexOf('dash-hero-avatar-trigger');
const tabsIdx = dashHtml.indexOf('id="dashboard-quest-tabs"');
const habitsPanelIdx = dashHtml.indexOf('id="dash-quest-panel-habits"');
const choresPanelIdx = dashHtml.indexOf('id="dash-quest-panel-chores"');
const sparkPanelIdx = dashHtml.indexOf('id="dash-quest-panel-spark"');
const streakBarIdx = dashHtml.indexOf('data-purpose="streak-summary-bar"');
const brushIdx = dashHtml.indexOf('Daily Brush Streak', streakBarIdx);
const weeklyIdx = dashHtml.indexOf('Weekly Challenge', streakBarIdx);

assert(heroStripIdx !== -1 && tabsIdx > heroStripIdx, 'Segmented quest switcher renders directly after slim hero strip');
assert(habitsPanelIdx > tabsIdx && choresPanelIdx > habitsPanelIdx && sparkPanelIdx > choresPanelIdx, 'Habits, Chores, and Spark panels render below the segmented switcher');
assert(streakBarIdx > sparkPanelIdx, 'Compact streak summary strip renders below the quest panels');
assert(brushIdx > streakBarIdx && weeklyIdx > streakBarIdx, 'Daily Brush Streak & Weekly Challenge appear in the compact secondary strip');

console.log('\n--- 2. Duplicates and raw currency bar are removed from DashboardView ---');
assert(!dashHtml.includes('Hero HQ Playroom'), 'Duplicate Hero HQ Playroom card is removed');
assert(!dashHtml.includes('dash-to-hero-hq-btn'), 'Duplicate #dash-to-hero-hq-btn is removed');
assert(!dashHtml.includes('dash-to-pen-btn'), 'Duplicate Sanctuary shortcut #dash-to-pen-btn is removed');
assert(!dashHtml.includes('dashboard-next-learning-quest'), 'Duplicate Next Learning Quest card is removed');
assert(!dashHtml.includes('dashboard-goto-letters-btn'), 'Duplicate Letter Sounds button is removed');
assert(!dashHtml.includes('dashboard-goto-math-lab-btn'), 'Duplicate Math Lab button is removed');
assert(!dashHtml.includes('dash-to-adventures-btn'), 'Duplicate Mini Adventure Map button is removed');
assert(!dashHtml.includes('dashboard-evening-sanctuary-banner'), 'Duplicate Evening Wind-Down banner is removed');
assert(!dashHtml.includes('dashboard-goto-bedtime-btn'), 'Duplicate #dashboard-goto-bedtime-btn is removed');
assert(!dashHtml.includes('Tokens: <strong>'), 'Raw currency bar Tokens readout is removed');
assert(!/(?<!Gold )Points: <strong>/.test(dashHtml), 'Raw currency bar Points readout is removed');
assert(dashHtml.includes('Screen Time: <strong>45m</strong>'), 'Screen Time balance remains visible in compact hero strip');

const dashSource = fs.readFileSync(new URL('../src/views/DashboardView.js', import.meta.url), 'utf8');
assert(!dashSource.includes('hero.coins'), 'DashboardView.js does not read raw hero.coins');
assert(!dashSource.includes('hero.points'), 'DashboardView.js does not read raw hero.points');

console.log('\n--- 3. Conditional alert slot renders only when an alert is active ---');
assert(!dashHtml.includes('id="dashboard-alerts-slot"'), 'Alert slot is omitted when no alerts are active');

hero.isScreenTimePaused = true;
hero.screenTimeLockMessage = 'Curfew active';
const pausedHtml = renderDashboardView();
assert(pausedHtml.includes('id="dashboard-alerts-slot"'), 'Alert slot renders when Screen Time curfew is active');
assert(pausedHtml.indexOf('id="dashboard-alerts-slot"') > pausedHtml.indexOf('dash-hero-avatar-trigger'), 'Alert slot renders below hero strip');
assert(pausedHtml.indexOf('id="dashboard-alerts-slot"') < pausedHtml.indexOf('id="dashboard-quest-tabs"'), 'Alert slot renders above segmented quest tabs');
assert(pausedHtml.includes('Locked'), 'Screen Time pill shows Locked badge when paused');
hero.isScreenTimePaused = false;

store.isEasyMode = () => true;
const easyHtml = renderDashboardView();
assert(easyHtml.includes('id="dashboard-alerts-slot"') && easyHtml.includes('dash-voice-welcome-btn'), 'Easy Mode voice guide renders inside consolidated alert slot');
store.isEasyMode = origIsEasyMode;

console.log('\n--- 4. TopHeader keeps Hero HQ visible on mobile viewports ---');
const headerHtml = renderTopHeader();
const hqBtnMatch = headerHtml.match(/<button id="header-hero-hq-btn"[^>]*>/);
assert(Boolean(hqBtnMatch), 'TopHeader renders #header-hero-hq-btn');
assert(hqBtnMatch && !hqBtnMatch[0].includes('hidden '), 'TopHeader #header-hero-hq-btn is visible on mobile (no hidden class)');
assert(hqBtnMatch && hqBtnMatch[0].includes('min-w-[44px]') && hqBtnMatch[0].includes('min-h-[44px]'), 'TopHeader #header-hero-hq-btn meets 44x44px touch target');
// With Hero HQ now shown on phones, the header (overflow-hidden) must still fit: the profile button
// may shrink and the hero name truncates instead of pushing the Parents gear off-screen.
const profileBtnTag = (headerHtml.match(/<button id="header-profile-btn"[^>]*>/) || [''])[0];
assert(!/\bshrink-0\b/.test(profileBtnTag) && profileBtnTag.includes('min-w-[46px]'), 'Profile button can shrink (no shrink-0) but never below its 44px+ avatar target (min-w-[46px])');
const leftGroupTag = headerHtml.slice(headerHtml.lastIndexOf('<div', headerHtml.indexOf('id="header-profile-btn"')), headerHtml.indexOf('id="header-profile-btn"'));
assert(/min-w-0/.test(leftGroupTag) && !/\bshrink-0\b/.test(leftGroupTag), 'Header left group can shrink (min-w-0, no shrink-0)');
const heroNameTag = (headerHtml.match(/<span id="header-hero-name"[^>]*>/) || [''])[0];
assert(/\btruncate\b/.test(heroNameTag) && /max-w-\[72px\]/.test(heroNameTag) && /sm:max-w-\[110px\]/.test(heroNameTag) && /md:max-w-\[160px\]/.test(heroNameTag), 'Hero name truncates with an ellipsis and has a max width per breakpoint');
assert(/class="hidden min-\[375px\]:flex flex-col text-left/.test(headerHtml), 'Hero name shows from 375px up (hidden only on the narrowest phones)');

console.log('\n--- 4b. Parents button is an icon-only gear ---');
const lockStart = headerHtml.indexOf('<button id="header-lock-btn"');
const lockHtml = lockStart === -1 ? '' : headerHtml.slice(lockStart, headerHtml.indexOf('</button>', lockStart));
const lockTag = (lockHtml.match(/^<button[^>]*>/) || [''])[0];
assert(lockStart !== -1, 'Header keeps #header-lock-btn');
assert(lockTag.includes('aria-label="Parents"') && lockTag.includes('title="Parents"'), 'Gear button has aria-label="Parents" and title="Parents"');
assert(/>\s*settings\s*</.test(lockHtml) && !lockHtml.includes('shield_person'), 'Gear button shows the settings icon');
const lockInner = lockHtml.slice(lockTag.length).trim();
assert(/^<span class="material-symbols-outlined[^>]*>[^<]*<\/span>$/.test(lockInner), 'Gear button has no visible text label');
assert(lockTag.includes('min-w-[44px]') && lockTag.includes('min-h-[44px]'), 'Gear button keeps a 44x44px tap target');
const headerCss = fs.readFileSync(new URL('../src/styles/index.css', import.meta.url), 'utf8');
assert(/\bchunky-btn-sm\b/.test(lockTag) && /\.chunky-btn-sm:focus-visible\s*\{[^}]*outline:/.test(headerCss), 'Gear button gets the shared visible focus-visible outline (.chunky-btn-sm)');
assert(headerHtml.includes('class="app-top-header ') && /\.app-top-header \.material-symbols-outlined\s*\{[^}]*display:\s*revert-layer/.test(headerCss), 'Header-scoped CSS lets `hidden sm:inline-block` hide header icons on phones');

console.log('\n--- 5. Gold Points stay visible on phones (header pill is hidden below sm) ---');
hero.points = 4321;
const phoneDashHtml = renderDashboardView();
const phoneHeaderHtml = renderTopHeader();
const chipMatch = phoneDashHtml.match(/<span id="dash-mobile-points"[^>]*class="([^"]*)"[^>]*>[\s\S]*?<strong>([^<]*)<\/strong>/);
const headerPointsMatch = phoneHeaderHtml.match(/<span id="header-points"[^>]*>([^<]*)<\/span>/);
const headerPointsPill = phoneHeaderHtml.slice(phoneHeaderHtml.lastIndexOf('<div', phoneHeaderHtml.indexOf('id="header-points"')), phoneHeaderHtml.indexOf('id="header-points"'));
assert(/class="hidden sm:flex/.test(headerPointsPill), 'Header Points pill is still hidden below sm (so the dashboard chip is needed on phones)');
assert(Boolean(chipMatch), 'Dashboard renders a #dash-mobile-points Gold Points chip in the hero strip');
assert(chipMatch && /(^|\s)sm:hidden(\s|$)/.test(chipMatch[1]), 'Gold Points chip is hidden at sm and up (no duplicate on desktop)');
assert(chipMatch && headerPointsMatch && chipMatch[2] === headerPointsMatch[1], 'Gold Points chip shows the same wallet-backed balance as the header Points pill');
assert(phoneDashHtml.indexOf('id="dash-mobile-points"') !== -1 && phoneDashHtml.indexOf('id="dash-mobile-points"') < phoneDashHtml.indexOf('id="dashboard-quest-tabs"'), 'Gold Points chip renders above segmented quest tabs');

// Verify attachDashboardListeners runs cleanly without errors
document.body.setMockHtml(dashHtml);
attachDashboardListeners();
assert(true, 'attachDashboardListeners() executes cleanly on reordered dashboard');

console.log(`\n=============================================`);
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================\n`);
process.exit(failed > 0 ? 1 : 0);

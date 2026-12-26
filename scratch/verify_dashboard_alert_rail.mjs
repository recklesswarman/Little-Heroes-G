import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import {
  renderDashboardView,
  attachDashboardListeners,
  resetDashboardAsyncState,
  isEligibleForProactiveCheckin
} from '../src/views/DashboardView.js';
import { canRunProactiveCheckin } from '../src/services/proactiveCheckinService.js';

let passed = 0;
let failed = 0;

async function runCheck(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err?.stack || err}`);
    failed++;
  }
}

console.log('\n🧪 Verifying Priority-Capped Single-Slot Dashboard Alert Rail...\n');

// Helper: deterministic 08:30 local date so morning_streak trigger is active
function installMorningDate() {
  const RealDate = globalThis.Date;
  const fixedMs = new RealDate(2026, 3, 15, 8, 30, 0).getTime();
  class MockDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(fixedMs);
      else super(...args);
    }
    static now() {
      return fixedMs;
    }
  }
  globalThis.Date = MockDate;
  return () => {
    globalThis.Date = RealDate;
  };
}

function resetHeroFixtures(heroOverrides = {}) {
  if (typeof store.completeOnboarding === 'function') {
    store.completeOnboarding();
  }
  const hero = {
    id: 'hero_alert_1',
    name: 'Leo',
    age: 4,
    level: 4,
    xp: 65,
    xpNext: 100,
    streak: 5,
    screenTimeMinutes: 45,
    isScreenTimePaused: false,
    screenTimeLockMessage: '',
    gameDifficulty: 'easy',
    activePetId: '1',
    activeExpeditions: [],
    ...heroOverrides
  };
  const sibling = {
    id: 'hero_alert_2',
    name: 'Mia',
    age: 6,
    level: 5,
    xp: 30,
    xpNext: 100,
    streak: 2,
    screenTimeMinutes: 30,
    isScreenTimePaused: false,
    gameDifficulty: 'medium',
    activePetId: '1',
    activeExpeditions: []
  };
  store.state.heroes = [hero, sibling];
  store.state.selectedHero = hero;
  store.state.activeExpeditions = [];
  store.state.household = { id: 'hh_alert_test', syncCode: 'ALERT99', onboardingStage: 'completed' };
  store.state.parentSettings = { ...(store.state.parentSettings || {}), companionEnabled: true };

  const activePet = store.getActivePet();
  if (activePet && store.state.petSanctuary?.petNeedsMap) {
    store.state.petSanctuary.petNeedsMap[activePet.id] = { hunger: 95, hygiene: 95, joy: 95, energy: 95 };
    store.touchPetNeeds?.(store.state.petSanctuary, activePet.id);
  }
  return { hero, sibling, activePet };
}

function mountDashboard() {
  const html = renderDashboardView();
  document.body.setMockHtml(html);
  attachDashboardListeners();
  return html;
}

function setPetNeedsLow(activePet) {
  if (activePet && store.state.petSanctuary?.petNeedsMap) {
    store.state.petSanctuary.petNeedsMap[activePet.id] = { hunger: 30, hygiene: 90, joy: 90, energy: 90 };
    store.touchPetNeeds?.(store.state.petSanctuary, activePet.id);
  }
}

await runCheck('1. Easy Mode puts Hear companion button in hero strip and omits alert slot when zero notices are active', () => {
  resetDashboardAsyncState();
  resetHeroFixtures({ gameDifficulty: 'easy', age: 4 });
  const origEasy = store.isEasyMode;
  store.isEasyMode = () => true;
  try {
    const html = renderDashboardView();
    const heroCardStart = html.indexOf('data-purpose="hero-profile-card"');
    const heroCardEnd = html.indexOf('</section>', heroCardStart);
    const voiceBtnIdx = html.indexOf('id="dash-voice-welcome-btn"');
    assert.ok(heroCardStart !== -1 && voiceBtnIdx > heroCardStart && voiceBtnIdx < heroCardEnd, 'Hear button renders inside hero summary card');
    assert.ok(!html.includes('id="dashboard-alerts-slot"'), '#dashboard-alerts-slot is completely omitted when zero notices are active');
    assert.ok(!html.includes('Spoken Voice Guide Active'), 'Legacy Easy Mode voice banner copy is removed');
    const btnMatch = html.match(/<button id="dash-voice-welcome-btn"[^>]*>/);
    assert.ok(btnMatch && btnMatch[0].includes('min-h-[44px]') && btnMatch[0].includes('min-w-[44px]'), 'Hero strip voice button meets 44px touch target');
  } finally {
    store.isEasyMode = origEasy;
  }
});

await runCheck('2. Curfew suppresses isEligibleForProactiveCheckin, omits dismiss button, and hides #rex-proactive-container', () => {
  resetDashboardAsyncState();
  const restoreDate = installMorningDate();
  const origLocation = window.location;
  try {
    window.location = { ...origLocation, hostname: '127.0.0.1', port: '8000' };
    const { hero, activePet } = resetHeroFixtures({
      isScreenTimePaused: true,
      screenTimeLockMessage: 'Bedtime curfew active!',
      activeExpeditions: [{ petName: 'Rex', biomeName: 'Crystal Cave' }]
    });
    setPetNeedsLow(activePet);

    assert.equal(isEligibleForProactiveCheckin(store.getState()), false, 'isEligibleForProactiveCheckin returns false during curfew');
    assert.equal(canRunProactiveCheckin(store.getState(), { win: window }), false, 'canRunProactiveCheckin returns false during curfew');

    const html = renderDashboardView();
    assert.ok(html.includes('id="dashboard-alerts-slot"'), 'Alert slot renders during curfew');
    assert.ok(html.includes('id="rex-proactive-container" class="hidden"'), '#rex-proactive-container does not appear during curfew');

    const slotStart = html.indexOf('id="dashboard-alerts-slot"');
    const queueStart = html.indexOf('id="dashboard-alerts-queue"');
    const primarySlice = html.slice(slotStart, queueStart);
    assert.ok(primarySlice.includes('data-notice-key="curfew"'), 'Curfew is rendered in the primary slot (priority 1)');
    assert.ok(!primarySlice.includes('data-dismiss-notice="curfew"'), 'Curfew notice has no dismiss button');
    assert.ok(html.includes('id="dashboard-alerts-more-btn"'), '+N more pill renders for queued expedition and pet_needs notices');
    assert.ok(html.includes('+2 more'), 'Pill shows +2 more when curfew + expedition + pet_needs are active');

    // Verify curfew alone has no pill and stays visible
    hero.activeExpeditions = [];
    for (const sanctuary of [hero.petSanctuary, store.state.petSanctuary]) {
      if (sanctuary?.petNeedsMap) {
        sanctuary.petNeedsMap[activePet.id] = { hunger: 95, hygiene: 95, joy: 95, energy: 95 };
        store.touchPetNeeds?.(sanctuary, activePet.id);
      }
    }
    const curfewOnlyHtml = renderDashboardView();
    assert.ok(curfewOnlyHtml.includes('data-notice-key="curfew"'), 'Curfew renders as sole notice');
    assert.ok(!curfewOnlyHtml.includes('id="dashboard-alerts-more-btn"'), 'No +N more pill when only 1 notice is active');
  } finally {
    window.location = origLocation;
    restoreDate();
  }
});

await runCheck('3. Priority order, single-slot cap, +N more aria-expanded toggle, and session dismissal promotion', async () => {
  resetDashboardAsyncState();
  const restoreDate = installMorningDate();
  const origLocation = window.location;
  const origFetch = globalThis.fetch;
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const origRic = window.requestIdleCallback;
  const origCancelRic = window.cancelIdleCallback;

  const timers = new Map();
  let nextTimerId = 1;
  let idleFn = null;

  try {
    window.location = { ...origLocation, hostname: '127.0.0.1', port: '8000' };
    globalThis.setTimeout = (fn, delay) => {
      const id = nextTimerId++;
      timers.set(id, { fn, delay });
      return id;
    };
    globalThis.clearTimeout = (id) => timers.delete(id);
    window.requestIdleCallback = (fn) => {
      idleFn = fn;
      return 1;
    };
    window.cancelIdleCallback = () => {
      idleFn = null;
    };
    globalThis.fetch = async (url) => {
      if (String(url).includes('/api/rex/proactive')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            should_notify: true,
            rex_message: {
              reply: 'Ready for a morning adventure, Leo!',
              suggested_action: 'navigate:quest_map'
            }
          })
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };

    const { activePet } = resetHeroFixtures({
      isScreenTimePaused: false,
      activeExpeditions: [{ petName: 'Rex', biomeName: 'Crystal Cave' }]
    });
    setPetNeedsLow(activePet);

    // Mount with 2 active notices (expedition + pet_needs)
    mountDashboard();
    let moreBtn = document.getElementById('dashboard-alerts-more-btn');
    let queueEl = document.getElementById('dashboard-alerts-queue');
    assert.ok(moreBtn, '+N more toggle pill renders');
    assert.equal(moreBtn.getAttribute('aria-expanded'), 'false', 'Initially collapsed');
    assert.ok(queueEl.classList.contains('hidden'), 'Queued notices start hidden');
    assert.ok(moreBtn.getAttribute('aria-label').includes('+1 more'), 'Initially shows +1 more');

    // Trigger deferred async proactive check-in (priority 4)
    const entry4s = [...timers.entries()].find(([, t]) => t.delay === 4000);
    assert.ok(entry4s, 'Proactive check-in 4s timer scheduled');
    entry4s[1].fn();
    assert.ok(typeof idleFn === 'function', 'Idle callback scheduled');
    idleFn();
    await new Promise((resolve) => origSetTimeout(resolve, 60));

    // After async hydration: primary is STILL expedition (no jump!), pill updated to +2 more
    const slotEl = document.getElementById('dashboard-alerts-slot');
    assert.ok(slotEl, '#dashboard-alerts-slot stays mounted');
    const slotHtmlAfterAsync = slotEl.innerHTML;
    const queueIdx = slotHtmlAfterAsync.indexOf('id="dashboard-alerts-queue"');
    assert.ok(slotHtmlAfterAsync.slice(0, queueIdx).includes('data-notice-key="expedition"'), 'Expedition remains in primary slot after async check-in arrives');
    assert.ok(!slotHtmlAfterAsync.includes('Proactive Check-In'), 'Technical phrase "Proactive Check-In" is removed');
    assert.ok(slotHtmlAfterAsync.includes('Message from '), 'Kid-friendly "Message from <companion>" heading renders');

    moreBtn = document.getElementById('dashboard-alerts-more-btn');
    queueEl = document.getElementById('dashboard-alerts-queue');
    assert.ok(moreBtn.getAttribute('aria-label').includes('+2 more'), 'Async check-in updates pill count from +1 more to +2 more');
    assert.equal(moreBtn.getAttribute('aria-expanded'), 'false', 'Remains collapsed on async check-in arrival');
    assert.ok(queueEl.classList.contains('hidden'), 'Queue remains hidden on async check-in arrival');

    // Click +2 more to expand
    moreBtn.click();
    moreBtn = document.getElementById('dashboard-alerts-more-btn');
    queueEl = document.getElementById('dashboard-alerts-queue');
    assert.equal(moreBtn.getAttribute('aria-expanded'), 'true', 'Clicking +N more sets aria-expanded="true"');
    assert.ok(!queueEl.classList.contains('hidden'), 'Queued notices become visible when expanded');
    assert.ok(moreBtn.getAttribute('aria-label').includes('Show less'), 'Expanded toggle shows "Show less"');

    // Verify priority order inside expanded slot: expedition -> pet_needs -> proactive
    const expIdx = slotEl.innerHTML.indexOf('data-notice-key="expedition"');
    const needsIdx = slotEl.innerHTML.indexOf('data-notice-key="pet_needs"');
    const proIdx = slotEl.innerHTML.indexOf('id="rex-proactive-container"');
    assert.ok(expIdx !== -1 && needsIdx > expIdx && proIdx > needsIdx, 'Notices render in strict priority order: expedition -> pet_needs -> proactive');

    // Click Show less to collapse
    moreBtn.click();
    moreBtn = document.getElementById('dashboard-alerts-more-btn');
    queueEl = document.getElementById('dashboard-alerts-queue');
    assert.equal(moreBtn.getAttribute('aria-expanded'), 'false', 'Clicking Show less collapses queue');
    assert.ok(queueEl.classList.contains('hidden'), 'Queue hidden again after collapse');

    // Dismiss primary notice (expedition) -> pet_needs promoted to primary, pill updates to +1 more
    const dismissExpBtn = document.querySelector('[data-dismiss-notice="expedition"]');
    assert.ok(dismissExpBtn, 'Expedition dismiss button exists');
    assert.ok(dismissExpBtn.className.includes('min-w-[44px]') && dismissExpBtn.className.includes('min-h-[44px]'), 'Dismiss button meets 44px touch target');
    dismissExpBtn.click();

    const afterDismiss1Html = document.getElementById('dashboard-alerts-slot').innerHTML;
    assert.ok(!afterDismiss1Html.includes('data-notice-key="expedition"'), 'Dismissed expedition notice is removed');
    const q1Idx = afterDismiss1Html.indexOf('id="dashboard-alerts-queue"');
    assert.ok(afterDismiss1Html.slice(0, q1Idx).includes('data-notice-key="pet_needs"'), 'Sanctuary Check-In promoted to primary slot');
    assert.ok(document.getElementById('dashboard-alerts-more-btn').getAttribute('aria-label').includes('+1 more'), 'Pill updates to +1 more');

    // Dismiss pet_needs -> proactive promoted to primary, no +N more pill
    document.querySelector('[data-dismiss-notice="pet_needs"]').click();
    const afterDismiss2Html = document.getElementById('dashboard-alerts-slot').innerHTML;
    assert.ok(!afterDismiss2Html.includes('data-notice-key="pet_needs"'), 'Dismissed pet_needs notice is removed');
    assert.ok(afterDismiss2Html.includes('id="rex-proactive-container"'), 'Companion check-in promoted to primary slot');
    assert.equal(document.getElementById('dashboard-alerts-more-btn'), null, 'No +N more pill when only 1 notice remains');

    // Dismiss proactive -> #dashboard-alerts-slot is completely removed
    const dismissProBtn = document.querySelectorAll('[data-dismiss-notice]').find((el) =>
      String(el.getAttribute('data-dismiss-notice') || '').startsWith('proactive:')
    );
    assert.ok(dismissProBtn, 'Proactive check-in has a working dismiss button');
    dismissProBtn.click();
    assert.equal(document.getElementById('dashboard-alerts-slot'), null, '#dashboard-alerts-slot is omitted when 0 notices remain');

    // Re-rendering in the same session keeps dismissed notices hidden
    const reRenderedHtml = renderDashboardView();
    assert.ok(!reRenderedHtml.includes('id="dashboard-alerts-slot"'), 'Dismissed notices stay suppressed across re-renders in the same session');

    // Switching hero resets dismissal state
    store.switchHero('hero_alert_2');
    store.switchHero('hero_alert_1');
    const afterSwitchHtml = renderDashboardView();
    assert.ok(afterSwitchHtml.includes('data-notice-key="expedition"'), 'Switching heroes resets session dismissal state');

    // Dismiss again, then verify resetDashboardAsyncState clears it
    mountDashboard();
    document.querySelector('[data-dismiss-notice="expedition"]').click();
    assert.ok(!renderDashboardView().includes('data-notice-key="expedition"'), 'Notice dismissed again');
    resetDashboardAsyncState();
    assert.ok(renderDashboardView().includes('data-notice-key="expedition"'), 'resetDashboardAsyncState clears session dismissal state');
  } finally {
    resetDashboardAsyncState();
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
    window.requestIdleCallback = origRic;
    window.cancelIdleCallback = origCancelRic;
    globalThis.fetch = origFetch;
    window.location = origLocation;
    restoreDate();
  }
});

console.log(`\n=============================================`);
console.log(`DASHBOARD ALERT RAIL: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================\n`);
process.exit(failed > 0 ? 1 : 0);

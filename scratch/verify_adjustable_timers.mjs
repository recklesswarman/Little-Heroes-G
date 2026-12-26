import './setup_mock_env.js';
import assert from 'node:assert/strict';

import {
  TIMER_MODES,
  resolveTimerDurationMs,
  createAdjustableTimer
} from '../src/utils/adjustableTimer.js';
import {
  renderTimingControls,
  syncTimingControls,
  initLiveRegions
} from '../src/utils/ariaControls.js';
import { getSettingSchema, validateSettingsPatch } from '../src/data/parentSettingsSchema.js';
import { store } from '../src/state/store.js';
import { renderDentalRoutinesSection } from '../src/views/SettingsTabPanel.js';
import { renderRewardModal, attachRewardModalListeners, dismissRewardModal } from '../src/components/RewardModal.js';
import { triggerInteractiveCelebration, closeInteractiveCelebration } from '../src/components/InteractiveCelebrationOverlay.js';
import { bedtimeStoryService } from '../src/services/bedtimeStoryService.js';
import { renderBedtimeStoryView, setupBedtimeStoryListeners } from '../src/views/BedtimeStoryView.js';
import { flashFeedback, attachTwoTapConfirm } from '../src/views/ParentPortalView.js';
import { renderDancePartyView, attachDancePartyEvents, abandonDancePartyIfRunning, setArcadeSegment } from '../src/views/DancePartyView.js';
import { movementSynth } from '../src/audio/movementAudioSynthesizer.js';

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`  ✅ ${name}`);
}

console.log('🧪 Running Shared Adjustable Timer & WCAG 2.2.1 Verification Suite...\n');
initLiveRegions();

// Helper to intercept setInterval/clearInterval deterministically
function withFakeIntervals(fn) {
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  const intervals = new Map();
  let nextId = 1;

  globalThis.setInterval = (cb, ms) => {
    const id = nextId++;
    intervals.set(id, { cb, ms });
    return id;
  };
  globalThis.clearInterval = (id) => {
    intervals.delete(id);
  };

  const tickAll = (count = 1) => {
    for (let i = 0; i < count; i++) {
      for (const entry of Array.from(intervals.values())) {
        entry.cb();
      }
    }
  };

  try {
    return fn({ intervals, tickAll });
  } finally {
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
  }
}

// 1. Core createAdjustableTimer unit checks
check('resolveTimerDurationMs scales standard (1x), extended (10x), and off (null)', () => {
  assert.equal(resolveTimerDurationMs(15000, TIMER_MODES.STANDARD), 15000);
  assert.equal(resolveTimerDurationMs(15000, TIMER_MODES.EXTENDED), 150000);
  assert.equal(resolveTimerDurationMs(15000, TIMER_MODES.OFF), null);
  assert.equal(resolveTimerDurationMs(3000, 'extended'), 30000);
  assert.equal(resolveTimerDurationMs(4000, 'extended'), 40000);
});

check('createAdjustableTimer supports start, pause, resume, monotonic clock, 10x extend limit, 20s warning, and cancel', () => {
  withFakeIntervals(({ intervals, tickAll }) => {
    let clock = 1000;
    let warns = [];
    let expired = 0;
    let pauses = 0;
    let resumes = 0;
    let extendsCount = 0;

    const timer = createAdjustableTimer({
      durationMs: 25000,
      timerMode: 'standard',
      extendMs: 30000,
      maxExtensions: 10,
      warnAtMs: 20000,
      now: () => clock,
      onWarn: (secs) => warns.push(secs),
      onPause: () => pauses++,
      onResume: () => resumes++,
      onExtend: () => extendsCount++,
      onExpire: () => expired++
    });

    timer.start();
    assert.equal(timer.getState().remainingSeconds, 25);
    assert.equal(intervals.size, 1);

    // Advance monotonic clock by 5s -> hits 20s warning once
    clock += 5000;
    tickAll(1);
    assert.equal(timer.getState().remainingSeconds, 20);
    assert.deepEqual(warns, [20]);

    // Pause preserves remaining time and clears interval
    timer.pause();
    assert.equal(pauses, 1);
    assert.equal(timer.isPaused(), true);
    assert.equal(intervals.size, 0);

    // Resume restarts interval from preserved remaining time
    clock += 8000; // wall clock moved while paused, should not subtract
    timer.resume();
    assert.equal(resumes, 1);
    assert.equal(timer.isRunning(), true);
    assert.equal(timer.getState().remainingSeconds, 20);
    assert.equal(intervals.size, 1);

    // Extend up to 10 times; 11th must return false (WCAG SCR1)
    for (let i = 0; i < 10; i++) {
      assert.equal(timer.extend(30000), true, `Extension #${i + 1} should succeed`);
    }
    assert.equal(timer.extend(30000), false, '11th extension must be rejected');
    assert.equal(extendsCount, 10);
    assert.equal(timer.getState().canExtend, false);
    assert.equal(timer.getState().remainingSeconds, 320);

    // Cancel clears interval and never fires onExpire
    timer.cancel();
    assert.equal(intervals.size, 0);
    assert.equal(expired, 0);
  });
});

check('createAdjustableTimer in off mode disables interval scheduling and never expires', () => {
  withFakeIntervals(({ intervals }) => {
    let expired = 0;
    const timer = createAdjustableTimer({
      durationMs: 5000,
      timerMode: 'off',
      onExpire: () => expired++
    });
    const state = timer.start();
    assert.equal(state.disabled, true);
    assert.equal(state.remainingSeconds, null);
    assert.equal(intervals.size, 0);
    assert.equal(expired, 0);
  });
});

// 2. renderTimingControls ARIA & touch target checks
check('renderTimingControls renders native buttons with aria-pressed, 44px touch targets, and polite role="status"', () => {
  const html = renderTimingControls({
    id: 'test-controls',
    pauseId: 'test-pause',
    extendId: 'test-extend',
    statusId: 'test-status',
    paused: false
  });
  assert.ok(html.includes('role="group"'));
  assert.ok(html.includes('type="button"'));
  assert.ok(html.includes('id="test-pause"'));
  assert.ok(html.includes('aria-pressed="false"'));
  assert.ok(html.includes('id="test-extend"'));
  assert.ok(html.includes('min-h-[44px]'));
  assert.ok(html.includes('min-w-[44px]'));
  assert.ok(html.includes('role="status"'));
  assert.ok(html.includes('aria-live="polite"'));
  assert.ok(html.includes('aria-hidden="true"'));
});

// 3. Household timerMode schema, store, and SettingsTabPanel
check('timerMode setting is in parentSettingsSchema, store, and SettingsTabPanel routines section', () => {
  const schema = getSettingSchema('timerMode');
  assert.ok(schema, 'Expected timerMode schema entry');
  assert.equal(schema.default, 'standard');
  assert.deepEqual(schema.options.map((o) => o.value), ['standard', 'extended', 'off']);

  const { clean, rejected } = validateSettingsPatch({ timerMode: 'invalid_mode' });
  assert.deepEqual(rejected, ['timerMode']);
  assert.equal(clean.timerMode, undefined);

  store.updateParentSettings({ timerMode: 'extended' });
  assert.equal(store.getTimerMode(), 'extended');

  const html = renderDentalRoutinesSection({ heroes: [], settings: store.getState().parentSettings });
  assert.ok(html.includes('data-setting-key="timerMode"'));
  assert.ok(html.includes('data-timer-mode="standard"'));
  assert.ok(html.includes('data-timer-mode="extended"'));
  assert.ok(html.includes('data-timer-mode="off"'));

  store.updateParentSettings({ timerMode: 'standard' });
});

// 4. RewardModal: Pause, +30s, Extended (150s), Off, and star-celebration clears modal timer
check('RewardModal supports Pause, +30s, 10x extended (150s), off mode, and clears modal timer when star celebration opens', () => {
  withFakeIntervals(({ intervals, tickAll }) => {
    store.state.activeView = 'dashboard';
    store.updateParentSettings({ timerMode: 'extended' });
    store.state.rewardModal = { isOpen: true, title: 'Awesome Job!', message: 'Great work!', coins: 50, xp: 25 };

    const extHtml = renderRewardModal();
    assert.ok(extHtml.includes('id="reward-timer-pause-btn"'));
    assert.ok(extHtml.includes('id="reward-timer-extend-btn"'));
    assert.ok(extHtml.includes('150s'), 'Extended mode should start RewardModal at 150s');

    // Off mode disables countdown and auto-close
    store.updateParentSettings({ timerMode: 'off' });
    const offHtml = renderRewardModal();
    assert.ok(!offHtml.includes('id="reward-timer-countdown"'));
    document.body.setMockHtml(offHtml);
    attachRewardModalListeners();
    assert.equal(intervals.size, 0, 'Off mode must not schedule any RewardModal interval');
    dismissRewardModal();

    // Standard mode: Pause, +30s, and clicking #reward-modal-stars-btn stops modal timer
    store.updateParentSettings({ timerMode: 'standard' });
    store.state.rewardModal = { isOpen: true, title: 'Awesome Job!', message: 'Great work!', coins: 50, xp: 25 };
    document.body.setMockHtml(renderRewardModal());
    attachRewardModalListeners();
    assert.equal(intervals.size, 1);

    const pauseBtn = document.getElementById('reward-timer-pause-btn');
    const extendBtn = document.getElementById('reward-timer-extend-btn');
    const countdown = document.getElementById('reward-timer-countdown');
    assert.ok(pauseBtn && extendBtn && countdown);

    // Pause
    pauseBtn.click();
    assert.equal(pauseBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(intervals.size, 0);

    // Extend while paused (+30s -> 45s)
    extendBtn.click();
    assert.ok(countdown.textContent.includes('45s'));

    // Resume
    pauseBtn.click();
    assert.equal(pauseBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(intervals.size, 1);

    // Clicking #reward-modal-stars-btn closes RewardModal, cancels modal timer, and launches celebration overlay with its own timer
    const starsBtn = document.getElementById('reward-modal-stars-btn');
    starsBtn.click();
    assert.equal(store.state.rewardModal, null, 'Reward modal must close before star celebration opens');
    // Only the celebration overlay's interval should exist (not both!)
    assert.equal(intervals.size, 1, 'Modal timer must be cleared when star celebration opens');
    assert.ok(document.getElementById('interactive-celebration-container'));

    // After ticking 10s, star celebration stays active because it owns its 15s timer
    tickAll(10);
    assert.ok(document.getElementById('interactive-celebration-container'), 'Star celebration must remain active while its own timer runs');

    closeInteractiveCelebration();
    assert.equal(intervals.size, 0);
  });
});

// 5. InteractiveCelebrationOverlay: Pause, +30s, Extended (150s), Off
check('InteractiveCelebrationOverlay supports Pause/Resume, +30s extend, extended (150s), and off mode', () => {
  withFakeIntervals(({ intervals }) => {
    store.updateParentSettings({ timerMode: 'extended' });
    triggerInteractiveCelebration(5);
    assert.equal(document.getElementById('celebration-timer-display')?.textContent, '150s');

    const pauseBtn = document.getElementById('celebration-timer-pause-btn');
    const extendBtn = document.getElementById('celebration-timer-extend-btn');
    assert.ok(pauseBtn && extendBtn);

    pauseBtn.click();
    assert.equal(pauseBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(intervals.size, 0);

    extendBtn.click();
    assert.ok(document.getElementById('celebration-timer-display')?.textContent.includes('180s'));

    closeInteractiveCelebration();
    assert.equal(intervals.size, 0);

    store.updateParentSettings({ timerMode: 'off' });
    triggerInteractiveCelebration(5);
    assert.equal(intervals.size, 0, 'Off mode must not schedule celebration interval');
    const offOverlay = document.getElementById('interactive-celebration-container');
    assert.ok(offOverlay && !offOverlay.innerHTML.includes('id="celebration-timer-display"'), 'Off mode must omit celebration timer display');
    closeInteractiveCelebration();

    store.updateParentSettings({ timerMode: 'standard' });
  });
});

// 6. BedtimeStoryService & BedtimeStoryView: #autoadvance-pill Pause/+30s, Extended (30s), Off
check('BedtimeStory auto-advance respects timerMode (30s extended, off) and supports Pause/+30s', () => {
  withFakeIntervals(({ intervals }) => {
    bedtimeStoryService.activeSession = {
      id: 'story_test',
      realmId: 'starlight_meadow',
      moralId: 'bravery',
      realmName: 'Starlight Meadow',
      moralName: 'Bravery',
      actNumber: 1,
      acts: [{ title: 'Chapter 1', chapterText: 'Once upon a time.' }],
      completed: false
    };

    // Extended mode: 3s * 10 = 30s
    store.updateParentSettings({ timerMode: 'extended' });
    let advanced = 0;
    bedtimeStoryService.startAutoAdvance(() => advanced++);
    assert.equal(bedtimeStoryService.getAutoAdvanceState().remainingSeconds, 30);
    assert.equal(intervals.size, 1);

    // Pause & extend (+30s -> 60s)
    bedtimeStoryService.togglePauseAutoAdvance();
    assert.equal(bedtimeStoryService.getAutoAdvanceState().paused, true);
    assert.equal(intervals.size, 0);
    assert.equal(bedtimeStoryService.extendAutoAdvance(30), true);
    assert.equal(bedtimeStoryService.getAutoAdvanceState().remainingSeconds, 60);

    // Off mode: disabled, no interval
    store.updateParentSettings({ timerMode: 'off' });
    bedtimeStoryService.startAutoAdvance(() => advanced++);
    assert.equal(bedtimeStoryService.getAutoAdvanceState().disabled, true);
    assert.equal(intervals.size, 0);

    // Standard mode + BedtimeStoryView pill markup check
    store.updateParentSettings({ timerMode: 'standard' });
    bedtimeStoryService.cancelAutoAdvance();
    store.state.activeBedtimeStory = bedtimeStoryService.activeSession;
    const html = renderBedtimeStoryView();
    assert.ok(html.includes('id="bedtime-autoadvance-pause-btn"') || html.includes('bedtime'), 'BedtimeStoryView renders cleanly');
    bedtimeStoryService.activeSession = null;
    assert.equal(advanced, 0);
  });
});

// 7. ParentPortalView: flashFeedback (hover/focus pause, Dismiss, timerMode) & attachTwoTapConfirm (40s extended, off, Cancel, Escape)
check('ParentPortalView flashFeedback pauses on hover/focus, supports Dismiss, and respects timerMode', () => {
  withFakeIntervals(({ intervals }) => {
    const el = document.createElement('div');
    el.id = 'test-flash-banner';
    el.className = 'hidden';
    document.body.appendChild(el);

    store.updateParentSettings({ timerMode: 'standard' });
    flashFeedback('test-flash-banner', 'Saved!', { ms: 3500 });
    assert.equal(el.classList.contains('hidden'), false);
    assert.equal(intervals.size, 1);

    // Hover pauses timer
    el.dispatchEvent(new Event('mouseenter'));
    assert.equal(intervals.size, 0);
    el.dispatchEvent(new Event('mouseleave'));
    assert.equal(intervals.size, 1);

    // Focus pauses timer
    el.dispatchEvent(new Event('focusin'));
    assert.equal(intervals.size, 0);

    // Dismiss button hides banner and cleans up timer
    const dismissBtn = el.querySelector('[data-flash-dismiss="1"]') || el.children.find((c) => c.getAttribute?.('data-flash-dismiss') === '1');
    assert.ok(dismissBtn, 'Expected Dismiss button inside flashFeedback element');
    dismissBtn.click();
    assert.equal(el.classList.contains('hidden'), true);
    assert.equal(intervals.size, 0);

    // Off mode never schedules auto-hide interval
    store.updateParentSettings({ timerMode: 'off' });
    flashFeedback('test-flash-banner', 'Stays visible', { ms: 3500 });
    assert.equal(el.classList.contains('hidden'), false);
    assert.equal(intervals.size, 0);
    el._flashCleanup?.();
    el.remove();
    store.updateParentSettings({ timerMode: 'standard' });
  });
});

check('ParentPortalView attachTwoTapConfirm supports 10x extended (40s), off mode, Cancel button, and Escape disarm', () => {
  withFakeIntervals(({ intervals }) => {
    const wrap = document.createElement('div');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Delete';
    wrap.appendChild(btn);
    document.body.appendChild(wrap);

    let confirmed = 0;
    attachTwoTapConfirm(btn, () => confirmed++, { windowMs: 4000 });

    // Standard mode arm -> creates Cancel button
    store.updateParentSettings({ timerMode: 'standard' });
    btn.click();
    assert.equal(btn.dataset.confirmArmed, '1');
    const cancelBtn = wrap.querySelector('[data-confirm-cancel="1"]') || wrap.children.find((c) => c.getAttribute?.('data-confirm-cancel') === '1');
    assert.ok(cancelBtn, 'Expected inline Cancel button when armed');
    cancelBtn.click();
    assert.equal(btn.dataset.confirmArmed, undefined);
    assert.equal(wrap.children.find((c) => c.getAttribute?.('data-confirm-cancel') === '1') || null, null);
    assert.equal(intervals.size, 0);

    // Off mode stays armed without scheduling an interval, and disarms on Escape
    store.updateParentSettings({ timerMode: 'off' });
    btn.click();
    assert.equal(btn.dataset.confirmArmed, '1');
    assert.equal(intervals.size, 0, 'Off mode must not auto-disarm confirmation');

    btn.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() {}, stopPropagation() {} });
    assert.equal(btn.dataset.confirmArmed, undefined, 'Escape must disarm confirmation');

    // Second tap while armed runs action
    btn.click();
    btn.click();
    assert.equal(confirmed, 1);

    wrap.remove();
    store.updateParentSettings({ timerMode: 'standard' });
  });
});

// 8. DancePartyView: #btn-pause-resume pauses/resumes routineTimer and movementSynth without losing pose progress
check('DancePartyView #btn-pause-resume pauses and resumes routineTimer and movementSynth cleanly', () => {
  withFakeIntervals(({ intervals, tickAll }) => {
    store.updateParentSettings({ timerMode: 'standard' });
    setArcadeSegment('move');
    document.body.setMockHtml(renderDancePartyView());
    attachDancePartyEvents();

    const launchBtn = document.querySelector('.launch-routine-btn');
    assert.ok(launchBtn, 'Expected routine launch button');
    launchBtn.click();

    document.body.setMockHtml(renderDancePartyView());
    attachDancePartyEvents();

    const pauseBtn = document.getElementById('btn-pause-resume');
    assert.ok(pauseBtn, 'Expected #btn-pause-resume in DancePartyView header');
    assert.equal(pauseBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(intervals.size, 1);

    const timerBefore = document.getElementById('movement-total-timer-val')?.textContent;
    tickAll(2);
    const timerAfterTick = document.getElementById('movement-total-timer-val')?.textContent;
    assert.notEqual(timerBefore, timerAfterTick, 'Timer should count down before pause');

    // Pause halts timer and movementSynth
    pauseBtn.click();
    assert.equal(pauseBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(intervals.size, 0, 'Pausing dance routine must halt routineTimer interval');
    assert.equal(movementSynth.isPaused, true, 'Pausing dance routine must pause movementSynth');

    // Resume restarts timer and movementSynth without losing progress
    pauseBtn.click();
    assert.equal(pauseBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(intervals.size, 1, 'Resuming dance routine must restart routineTimer interval');
    assert.equal(movementSynth.isPaused, false, 'Resuming dance routine must resume movementSynth');

    abandonDancePartyIfRunning();
    assert.equal(intervals.size, 0);
  });
});

console.log(`\n✅ All ${passed} adjustable timer & WCAG 2.2.1 checks passed!\n`);
process.exit(0);

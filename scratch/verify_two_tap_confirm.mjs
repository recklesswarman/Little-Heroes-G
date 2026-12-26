import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import './setup_mock_env.js';
import { store } from '../src/state/store.js';
import { attachTwoTapConfirm, ARMED_DELETE_PILL_CLASS } from '../src/utils/twoTapConfirm.js';
import { attachTwoTapConfirm as reExportedAttachTwoTapConfirm, attachParentPortalListeners } from '../src/views/ParentPortalView.js';
import { bindStoryControlsTab } from '../src/views/StoryControlsPanel.js';
import { attachHouseholdLinkModalListeners } from '../src/components/HouseholdLinkModal.js';
import { ledgerClient } from '../src/services/ledgerClient.js';
import { buildLabelInName } from '../src/utils/ariaControls.js';
import { initLiveRegions, LIVE_REGION_POLITE_ID } from '../src/utils/liveAnnouncer.js';
import { renderIcon } from '../src/utils/icon.js';

let passed = 0;
function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    console.error(`FAIL: ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

function withFakeTimers(fn) {
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  const realRaf = globalThis.requestAnimationFrame;
  const realCancelRaf = globalThis.cancelAnimationFrame;

  const intervals = new Map();
  let nextIntervalId = 1;
  const rafQueue = new Map();
  let nextRafId = 1;

  globalThis.setInterval = (cb, ms) => {
    const id = nextIntervalId++;
    intervals.set(id, { cb, ms });
    return id;
  };
  globalThis.clearInterval = (id) => {
    intervals.delete(id);
  };
  globalThis.requestAnimationFrame = (cb) => {
    const id = nextRafId++;
    rafQueue.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    rafQueue.delete(id);
  };

  const tickAll = (count = 1) => {
    for (let i = 0; i < count; i += 1) {
      for (const entry of [...intervals.values()]) {
        entry.cb();
      }
    }
  };
  const flushRaf = () => {
    const entries = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, cb] of entries) {
      cb();
    }
  };

  try {
    return fn({ intervals, tickAll, flushRaf });
  } finally {
    globalThis.setInterval = realSetInterval;
    globalThis.clearInterval = realClearInterval;
    globalThis.requestAnimationFrame = realRaf;
    globalThis.cancelAnimationFrame = realCancelRaf;
  }
}

function createFocusableButton({ text = '', ariaLabel = null, title = null, innerHTML = null, hasSpanLabel = false } = {}) {
  const wrap = document.createElement('div');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.isConnected = true;

  const attrSet = new Set();
  const origSetAttr = btn.setAttribute.bind(btn);
  const origGetAttr = btn.getAttribute.bind(btn);
  const origRemoveAttr = btn.removeAttribute.bind(btn);
  btn.setAttribute = (k, v) => {
    attrSet.add(k);
    origSetAttr(k, v);
  };
  btn.removeAttribute = (k) => {
    attrSet.delete(k);
    origRemoveAttr(k);
  };
  btn.hasAttribute = (k) => attrSet.has(k);
  btn.getAttribute = (k) => (attrSet.has(k) ? origGetAttr(k) : null);

  let labelSpan = null;
  if (hasSpanLabel) {
    labelSpan = document.createElement('span');
    labelSpan.textContent = text;
    btn.appendChild(labelSpan);
    btn.querySelector = (sel) => (sel === 'span:not(.material-symbols-outlined)' ? labelSpan : null);
  } else {
    btn.querySelector = () => null;
    if (innerHTML !== null) {
      btn.innerHTML = innerHTML;
    } else {
      btn.textContent = text;
    }
  }

  if (ariaLabel !== null) btn.setAttribute('aria-label', ariaLabel);
  if (title !== null) btn.setAttribute('title', title);

  let focusCalls = 0;
  btn.focus = () => {
    focusCalls += 1;
    document.activeElement = btn;
  };
  btn.getFocusCalls = () => focusCalls;

  wrap.appendChild(btn);
  document.body.appendChild(wrap);
  return { wrap, btn, labelSpan };
}

function findCancelBtn(wrap) {
  return wrap.children.find((c) => c.getAttribute?.('data-confirm-cancel') === '1') || null;
}

// Initialize live regions once for announcements
initLiveRegions();

check('ParentPortalView re-exports the shared attachTwoTapConfirm utility', () => {
  assert.equal(reExportedAttachTwoTapConfirm, attachTwoTapConfirm);
});

check('.remove-parent-btn arms with aria-label starting with Confirm + parent name and restores on disarm', () => {
  withFakeTimers(({ tickAll }) => {
    store.updateParentSettings({ timerMode: 'standard' });
    const { wrap, btn } = createFocusableButton({
      ariaLabel: "Remove Alex's access",
      title: 'Remove parent administrator access',
      innerHTML: renderIcon('delete', { className: 'text-base' })
    });

    let ran = 0;
    attachTwoTapConfirm(btn, () => { ran += 1; }, {
      windowMs: 4000,
      armedHtml: `${renderIcon('check', { className: 'text-sm text-error' })}<span class="text-xs font-black text-error ml-1">Confirm</span>`,
      armedTitle: 'Tap again to remove parent',
      armedAriaLabel: buildLabelInName('Confirm', btn.getAttribute('aria-label')),
      armedClass: 'bg-error/20 border border-error/60 text-error px-2.5'
    });

    btn.click();
    assert.equal(ran, 0);
    assert.equal(btn.dataset.confirmArmed, '1');
    const armedLabel = btn.getAttribute('aria-label');
    assert.ok(armedLabel.startsWith('Confirm'), `Expected armed aria-label to start with "Confirm", got "${armedLabel}"`);
    assert.ok(armedLabel.includes("Remove Alex's access"), `Expected armed aria-label to include parent context, got "${armedLabel}"`);

    // Expire timer -> restores original aria-label
    tickAll(4);
    assert.equal(btn.dataset.confirmArmed, undefined);
    assert.equal(btn.getAttribute('aria-label'), "Remove Alex's access");
    assert.equal(btn.getAttribute('title'), 'Remove parent administrator access');

    // Also test implicit extraction when armedAriaLabel is omitted
    const { wrap: wrap2, btn: btn2 } = createFocusableButton({
      ariaLabel: "Remove Jordan's access",
      innerHTML: renderIcon('delete', { className: 'text-base' })
    });
    attachTwoTapConfirm(btn2, () => {}, {
      windowMs: 4000,
      armedHtml: `${renderIcon('check', { className: 'text-sm text-error' })}<span class="text-xs font-black text-error ml-1">Confirm</span>`,
      armedTitle: 'Tap again to remove parent'
    });
    btn2.click();
    assert.equal(btn2.getAttribute('aria-label'), "Confirm, Remove Jordan's access");
    tickAll(4);
    assert.equal(btn2.getAttribute('aria-label'), "Remove Jordan's access");

    wrap.remove();
    wrap2.remove();
  });
});

check('.parent-delete-phrase-btn updates aria-label when armed (explicit and fallback) and restores on disarm', () => {
  withFakeTimers(({ tickAll }) => {
    store.updateParentSettings({ timerMode: 'standard' });
    const originalLabel = 'Delete phrase: Great job brushing!';
    const { wrap, btn } = createFocusableButton({
      ariaLabel: originalLabel,
      title: 'Delete Phrase',
      innerHTML: renderIcon('delete', { className: 'text-sm' })
    });

    attachTwoTapConfirm(btn, () => {}, {
      windowMs: 4000,
      armedHtml: renderIcon('check', { className: 'text-sm text-red-400' }),
      armedTitle: 'Tap again to delete',
      armedAriaLabel: buildLabelInName('Confirm', btn.getAttribute('aria-label'))
    });

    btn.click();
    assert.equal(btn.getAttribute('aria-label'), `Confirm, ${originalLabel}`);
    assert.equal(btn.getAttribute('title'), 'Tap again to delete');

    const cancelBtn = findCancelBtn(wrap);
    assert.ok(cancelBtn, 'Expected inline Cancel button');
    cancelBtn.click();
    assert.equal(btn.getAttribute('aria-label'), originalLabel);
    assert.equal(btn.getAttribute('title'), 'Delete Phrase');

    // Fallback when armedAriaLabel is omitted on icon-only button
    const { wrap: wrap2, btn: btn2 } = createFocusableButton({
      ariaLabel: originalLabel,
      title: 'Delete Phrase',
      innerHTML: renderIcon('delete', { className: 'text-sm' })
    });
    attachTwoTapConfirm(btn2, () => {}, {
      windowMs: 4000,
      armedHtml: renderIcon('check', { className: 'text-sm text-red-400' }),
      armedTitle: 'Tap again to delete'
    });
    btn2.click();
    assert.equal(btn2.getAttribute('aria-label'), `Tap again to delete, ${originalLabel}`);
    tickAll(4);
    assert.equal(btn2.getAttribute('aria-label'), originalLabel);

    wrap.remove();
    wrap2.remove();
  });
});

check('All six text-label call site patterns keep visible text and aria-label synchronized and restore cleanly', () => {
  withFakeTimers(({ tickAll }) => {
    store.updateParentSettings({ timerMode: 'standard' });
    const sites = [
      { original: 'Revoke', armedLabel: 'Tap again', hasSpanLabel: true },
      { original: 'Reset Defaults', armedLabel: 'Tap again to reset', hasSpanLabel: true },
      { original: 'Clear All Pending Approvals', armedLabel: 'Tap again to confirm', hasSpanLabel: true },
      { original: 'Sign Out', armedLabel: 'Tap again to confirm', hasSpanLabel: true },
      { original: 'Log Out', armedLabel: 'Tap again to confirm', hasSpanLabel: true },
      { original: 'Remove', armedLabel: 'Tap again to remove', hasSpanLabel: true }
    ];

    for (const site of sites) {
      const { wrap, btn, labelSpan } = createFocusableButton({
        text: site.original,
        hasSpanLabel: site.hasSpanLabel
      });

      attachTwoTapConfirm(btn, () => {}, { windowMs: 4000, armedLabel: site.armedLabel });

      assert.equal(btn.hasAttribute('aria-label'), false, `${site.original} starts without aria-label`);
      btn.click();
      assert.equal(labelSpan.textContent, site.armedLabel, `${site.original} updates visible span text`);
      const armedAria = btn.getAttribute('aria-label');
      assert.ok(
        armedAria && armedAria.startsWith(site.armedLabel),
        `Expected armed aria-label for "${site.original}" to start with "${site.armedLabel}", got "${armedAria}"`
      );

      tickAll(4);
      assert.equal(labelSpan.textContent, site.original, `${site.original} restores original span text`);
      assert.equal(btn.hasAttribute('aria-label'), false, `${site.original} removes aria-label when originally absent`);
      assert.equal(btn.getAttribute('aria-label'), null);
      wrap.remove();
    }
  });
});

check('Timer expiration with focus on Cancel returns focus to trigger button and announces politely', () => {
  withFakeTimers(({ tickAll, flushRaf }) => {
    store.updateParentSettings({ timerMode: 'standard' });
    const { wrap, btn } = createFocusableButton({
      text: 'Sign Out',
      hasSpanLabel: true
    });

    attachTwoTapConfirm(btn, () => {}, { windowMs: 4000 });
    btn.click();
    flushRaf();

    const cancelBtn = findCancelBtn(wrap);
    assert.ok(cancelBtn, 'Expected inline Cancel button');
    document.activeElement = cancelBtn;

    tickAll(4);
    flushRaf();

    assert.equal(btn.dataset.confirmArmed, undefined);
    assert.equal(findCancelBtn(wrap), null, 'Cancel button removed on expiration');
    assert.equal(btn.getFocusCalls(), 1, 'Focus must return to trigger button when Cancel held focus');
    assert.equal(document.activeElement, btn);

    const politeRegion = document.getElementById(LIVE_REGION_POLITE_ID);
    assert.ok(politeRegion, 'Expected #lh-live-region-polite live region');
    assert.equal(politeRegion.getAttribute('role'), 'status');
    assert.equal(politeRegion.textContent, 'Confirmation timed out. Action canceled.');

    // Also test focus inside a child element of Cancel
    btn.click();
    flushRaf();
    const cancelBtn2 = findCancelBtn(wrap);
    const innerSpan = document.createElement('span');
    cancelBtn2.contains = (node) => node === innerSpan;
    document.activeElement = innerSpan;

    tickAll(4);
    flushRaf();
    assert.equal(btn.getFocusCalls(), 2, 'Focus must return to trigger button when child inside Cancel held focus');

    wrap.remove();
  });
});

check('Timer expiration with focus elsewhere does not steal focus and still announces politely', () => {
  withFakeTimers(({ tickAll, flushRaf }) => {
    store.updateParentSettings({ timerMode: 'standard' });
    const { wrap, btn } = createFocusableButton({ text: 'Revoke', hasSpanLabel: true });
    const otherControl = document.createElement('button');
    document.body.appendChild(otherControl);

    attachTwoTapConfirm(btn, () => {}, { windowMs: 4000 });
    btn.click();
    flushRaf();

    document.activeElement = otherControl;
    tickAll(4);
    flushRaf();

    assert.equal(btn.dataset.confirmArmed, undefined);
    assert.equal(btn.getFocusCalls(), 0, 'Must not steal focus from unrelated control');
    assert.equal(document.activeElement, otherControl);

    const politeRegion = document.getElementById(LIVE_REGION_POLITE_ID);
    assert.equal(politeRegion.textContent, 'Confirmation timed out. Action canceled.');

    wrap.remove();
    otherControl.remove();
  });
});

check('Explicit Cancel click and Escape key return focus to trigger button and announce cancellation', () => {
  withFakeTimers(({ flushRaf }) => {
    store.updateParentSettings({ timerMode: 'standard' });
    const { wrap, btn } = createFocusableButton({
      ariaLabel: 'Delete phrase: Way to go!',
      innerHTML: renderIcon('delete')
    });

    attachTwoTapConfirm(btn, () => {}, {
      windowMs: 4000,
      armedHtml: renderIcon('check'),
      armedTitle: 'Tap again to delete'
    });

    // Cancel click
    btn.click();
    flushRaf();
    const cancelBtn = findCancelBtn(wrap);
    document.activeElement = cancelBtn;
    cancelBtn.click();
    flushRaf();

    assert.equal(btn.getFocusCalls(), 1);
    assert.equal(document.activeElement, btn);
    assert.equal(btn.getAttribute('aria-label'), 'Delete phrase: Way to go!');
    assert.equal(document.getElementById(LIVE_REGION_POLITE_ID).textContent, 'Confirmation canceled.');

    // Escape key
    btn.click();
    flushRaf();
    document.activeElement = document.body;
    btn.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() {}, stopPropagation() {} });
    flushRaf();

    assert.equal(btn.getFocusCalls(), 2);
    assert.equal(document.activeElement, btn);
    assert.equal(btn.getAttribute('aria-label'), 'Delete phrase: Way to go!');
    assert.equal(document.getElementById(LIVE_REGION_POLITE_ID).textContent, 'Confirmation canceled.');

    wrap.remove();
  });
});

check('Disconnected trigger button on expiration skips focus and stale announcements', () => {
  withFakeTimers(({ intervals, tickAll, flushRaf }) => {
    store.updateParentSettings({ timerMode: 'standard' });
    const { wrap, btn } = createFocusableButton({ text: 'Remove', hasSpanLabel: true });

    attachTwoTapConfirm(btn, () => {}, { windowMs: 4000 });
    btn.click();
    flushRaf();

    const politeRegion = document.getElementById(LIVE_REGION_POLITE_ID);
    politeRegion.textContent = 'Previous status';

    const cancelBtn = findCancelBtn(wrap);
    document.activeElement = cancelBtn;

    // Simulate parent re-render removing btn from the DOM before timeout
    btn.isConnected = false;

    tickAll(4);
    flushRaf();

    assert.equal(intervals.size, 0, 'Timer must be canceled cleanly');
    assert.equal(btn.getFocusCalls(), 0, 'Must not focus a disconnected button');
    assert.equal(politeRegion.textContent, 'Previous status', 'Must not emit stale timeout announcement for removed button');

    wrap.remove();
  });
});

check('Household timerMode (extended 10x and off) preserves createAdjustableTimer behavior', () => {
  withFakeTimers(({ intervals, tickAll }) => {
    const { wrap, btn } = createFocusableButton({ text: 'Reset Defaults', hasSpanLabel: true });
    attachTwoTapConfirm(btn, () => {}, { windowMs: 4000 });

    // Extended mode: 4s * 10 = 40s
    store.updateParentSettings({ timerMode: 'extended' });
    btn.click();
    assert.equal(btn.dataset.confirmArmed, '1');
    tickAll(4);
    assert.equal(btn.dataset.confirmArmed, '1', 'Extended mode must stay armed at 4s');
    tickAll(36);
    assert.equal(btn.dataset.confirmArmed, undefined, 'Extended mode must disarm at 40s');

    // Off mode: never schedules auto-expiration
    store.updateParentSettings({ timerMode: 'off' });
    btn.click();
    assert.equal(btn.dataset.confirmArmed, '1');
    assert.equal(intervals.size, 0, 'Off mode must not schedule expiration interval');
    findCancelBtn(wrap).click();
    assert.equal(btn.dataset.confirmArmed, undefined);

    store.updateParentSettings({ timerMode: 'standard' });
    wrap.remove();
  });
});

check('extractVisibleTextFromHtml decodes HTML entities in a single pass without double-unescaping', () => {
  withFakeTimers(({ tickAll }) => {
    store.updateParentSettings({ timerMode: 'standard' });
    const { wrap, btn } = createFocusableButton({
      ariaLabel: 'Delete item',
      innerHTML: renderIcon('delete', { className: 'text-sm' })
    });

    attachTwoTapConfirm(btn, () => {}, {
      windowMs: 4000,
      armedHtml: `${renderIcon('check', { className: 'text-sm' })}<span>Confirm &amp;lt;item&amp;gt; &amp; &quot;save&quot; &#39;now&#39;</span>`
    });

    btn.click();
    assert.equal(
      btn.getAttribute('aria-label'),
      'Confirm &lt;item&gt; & "save" \'now\', Delete item',
      'Must decode basic entities in a single pass so &amp;lt; becomes &lt; instead of <'
    );

    tickAll(4);
    assert.equal(btn.getAttribute('aria-label'), 'Delete item');
    wrap.remove();
  });
});

// ---------------------------------------------------------------------------
// Regression checks for the six standardized irreversible parent controls
// ---------------------------------------------------------------------------

check('StoryControlsPanel: data-story-clear-memory requires two taps, supports Cancel/Escape/timerMode, and calls clearStoryMemory on 2nd tap', () => {
  withFakeTimers(({ tickAll, flushRaf }) => {
    store.updateParentSettings({ timerMode: 'standard' });
    const wrap = document.createElement('div');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.isConnected = true;
    btn.setAttribute('data-story-clear-memory', 'hero_1');
    btn.setAttribute('aria-label', 'Clear story memory for Maya');
    btn.textContent = 'Clear story memory';
    btn.querySelector = () => null;
    wrap.appendChild(btn);
    document.body.appendChild(wrap);

    const origClear = store.clearStoryMemory;
    const origNotify = store.notify;
    const calls = [];
    store.clearStoryMemory = (heroId) => { calls.push(heroId); };
    store.notify = () => {};
    try {
      const mockRoot = {
        querySelector: () => null,
        querySelectorAll: (sel) => (sel === '[data-story-clear-memory]' ? [btn] : [])
      };
      bindStoryControlsTab(mockRoot);

      // 1st tap arms without mutating store
      btn.click();
      flushRaf();
      assert.equal(calls.length, 0, 'First tap must not clear story memory');
      assert.equal(btn.dataset.confirmArmed, '1');
      assert.equal(btn.textContent, 'Confirm clear memory');
      assert.ok(btn.getAttribute('aria-label').startsWith('Confirm clear memory'), 'Armed aria-label must match Label in Name');
      const cancelBtn = findCancelBtn(wrap);
      assert.ok(cancelBtn, 'Inline Cancel button must be mounted');

      // Cancel disarms and restores
      cancelBtn.click();
      assert.equal(btn.dataset.confirmArmed, undefined);
      assert.equal(btn.textContent, 'Clear story memory');
      assert.equal(btn.getAttribute('aria-label'), 'Clear story memory for Maya');

      // Re-arm and confirm on 2nd tap
      btn.click();
      assert.equal(calls.length, 0);
      btn.click();
      assert.deepEqual(calls, ['hero_1'], 'Second tap must call store.clearStoryMemory');

      // Timer expiration disarms cleanly
      btn.click();
      assert.equal(btn.dataset.confirmArmed, '1');
      tickAll(4);
      assert.equal(btn.dataset.confirmArmed, undefined);
    } finally {
      store.clearStoryMemory = origClear;
      store.notify = origNotify;
      wrap.remove();
    }
  });
});

check('StoryControlsPanel: #story-log-clear requires two taps, mounts Cancel, and calls clearStorySafetyLog on 2nd tap', () => {
  withFakeTimers(({ tickAll }) => {
    store.updateParentSettings({ timerMode: 'standard' });
    const wrap = document.createElement('div');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'story-log-clear';
    btn.isConnected = true;
    btn.textContent = 'Clear log';
    btn.querySelector = () => null;
    wrap.appendChild(btn);
    document.body.appendChild(wrap);

    const origClearLog = store.clearStorySafetyLog;
    const origNotify = store.notify;
    let calls = 0;
    store.clearStorySafetyLog = () => { calls += 1; };
    store.notify = () => {};
    try {
      const mockRoot = {
        querySelector: (sel) => (sel === '#story-log-clear' ? btn : null),
        querySelectorAll: () => []
      };
      bindStoryControlsTab(mockRoot);

      btn.click();
      assert.equal(calls, 0, 'First tap must not clear safety log');
      assert.equal(btn.dataset.confirmArmed, '1');
      assert.equal(btn.textContent, 'Confirm clear log');
      assert.ok(findCancelBtn(wrap), 'Inline Cancel button must be mounted');

      // Escape disarms
      btn.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() {}, stopPropagation() {} });
      assert.equal(btn.dataset.confirmArmed, undefined);
      assert.equal(btn.textContent, 'Clear log');

      // Two taps execute
      btn.click();
      btn.click();
      assert.equal(calls, 1, 'Second tap must call store.clearStorySafetyLog');
      tickAll(4);
    } finally {
      store.clearStorySafetyLog = origClearLog;
      store.notify = origNotify;
      wrap.remove();
    }
  });
});

check('StoryControlsPanel: data-story-remove-friend expands with ARMED_DELETE_PILL_CLASS, preserves friend name context, and calls removeRecurringCharacter on 2nd tap', () => {
  withFakeTimers(({ tickAll }) => {
    store.updateParentSettings({ timerMode: 'standard' });
    const wrap = document.createElement('span');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.isConnected = true;
    btn.setAttribute('data-story-remove-friend', 'Pip the Fox');
    btn.setAttribute('data-story-friend-hero', 'hero_1');
    btn.setAttribute('aria-label', 'Remove remembered friend Pip the Fox for Maya');
    btn.innerHTML = renderIcon('close', { className: 'text-base' });
    btn.querySelector = () => null;
    wrap.appendChild(btn);
    document.body.appendChild(wrap);

    const origRemove = store.removeRecurringCharacter;
    const origNotify = store.notify;
    const calls = [];
    store.removeRecurringCharacter = (heroId, name) => { calls.push([heroId, name]); };
    store.notify = () => {};
    try {
      const mockRoot = {
        querySelector: () => null,
        querySelectorAll: (sel) => (sel === '[data-story-remove-friend]' ? [btn] : [])
      };
      bindStoryControlsTab(mockRoot);

      btn.click();
      assert.equal(calls.length, 0, 'First tap must not remove friend');
      assert.equal(btn.dataset.confirmArmed, '1');
      assert.ok(btn.innerHTML.includes('Confirm remove'), 'Armed pill should show Confirm remove');
      for (const cls of ARMED_DELETE_PILL_CLASS.split(/\s+/).filter(Boolean)) {
        assert.ok(btn.classList.contains(cls), `Armed friend remove button must include class "${cls}"`);
      }
      const armedAria = btn.getAttribute('aria-label');
      assert.ok(armedAria.startsWith('Confirm remove'), `Armed aria-label must start with visible text, got "${armedAria}"`);
      assert.ok(armedAria.includes('Pip the Fox'), `Armed aria-label must retain friend name, got "${armedAria}"`);
      const cancelBtn = findCancelBtn(wrap);
      assert.ok(cancelBtn, 'Inline Cancel button must be mounted');

      cancelBtn.click();
      assert.equal(btn.getAttribute('aria-label'), 'Remove remembered friend Pip the Fox for Maya');

      btn.click();
      btn.click();
      assert.deepEqual(calls, [['hero_1', 'Pip the Fox']], 'Second tap must call store.removeRecurringCharacter');
      tickAll(4);
    } finally {
      store.removeRecurringCharacter = origRemove;
      store.notify = origNotify;
      wrap.remove();
    }
  });
});

check('ParentPortalView: .admin-reject-btn requires two taps with clawback impact copy and calls rejectParentRequest on 2nd tap', () => {
  withFakeTimers(({ tickAll }) => {
    store.updateParentSettings({ timerMode: 'standard' });
    const wrap = document.createElement('div');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'admin-reject-btn';
    btn.isConnected = true;
    btn.setAttribute('data-reject-id', 'req_42');
    btn.textContent = '✕ Reject (0 Points)';
    btn.querySelector = () => null;
    wrap.appendChild(btn);
    document.body.appendChild(wrap);

    const origReject = store.rejectParentRequest;
    const origQsa = document.querySelectorAll.bind(document);
    const origGetById = document.getElementById.bind(document);
    const calls = [];
    store.rejectParentRequest = (id) => { calls.push(id); };
    document.querySelectorAll = (sel) => (sel === '.admin-reject-btn' ? [btn] : []);
    document.getElementById = () => null;
    try {
      attachParentPortalListeners();

      btn.click();
      assert.equal(calls.length, 0, 'First tap must not reject request or claw back rewards');
      assert.equal(btn.dataset.confirmArmed, '1');
      assert.equal(btn.textContent, 'Confirm reject & claw back');
      assert.ok(btn.getAttribute('aria-label').startsWith('Confirm reject & claw back'));
      assert.ok(findCancelBtn(wrap), 'Inline Cancel button must be mounted');

      findCancelBtn(wrap).click();
      assert.equal(btn.dataset.confirmArmed, undefined);
      assert.equal(btn.textContent, '✕ Reject (0 Points)');

      btn.click();
      btn.click();
      assert.deepEqual(calls, ['req_42'], 'Second tap must call store.rejectParentRequest');
      tickAll(4);
    } finally {
      store.rejectParentRequest = origReject;
      document.querySelectorAll = origQsa;
      document.getElementById = origGetById;
      wrap.remove();
    }
  });
});

check('HouseholdLinkModal: #household-revoke-invites-btn requires two taps and calls ledgerClient.revokeInviteTokens on 2nd tap', () => {
  withFakeTimers(({ tickAll }) => {
    store.updateParentSettings({ timerMode: 'standard' });
    const prevCode = store.state.household.syncCode;
    store.state.household.syncCode = 'TEST-CODE-99';

    const wrap = document.createElement('div');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'household-revoke-invites-btn';
    btn.isConnected = true;
    btn.textContent = 'Revoke';
    btn.querySelector = () => null;
    wrap.appendChild(btn);
    document.body.appendChild(wrap);

    const origRevoke = ledgerClient.revokeInviteTokens;
    const origNotify = store.notify;
    const origGetById = document.getElementById.bind(document);
    const calls = [];
    ledgerClient.revokeInviteTokens = async (code) => { calls.push(code); };
    store.notify = () => {};
    document.getElementById = (id) => (id === 'household-revoke-invites-btn' ? btn : origGetById(id));
    try {
      attachHouseholdLinkModalListeners();

      btn.click();
      assert.equal(calls.length, 0, 'First tap must not call revokeInviteTokens');
      assert.equal(btn.dataset.confirmArmed, '1');
      assert.equal(btn.textContent, 'Confirm revoke all invites');
      assert.ok(findCancelBtn(wrap), 'Inline Cancel button must be mounted');

      findCancelBtn(wrap).click();
      assert.equal(btn.dataset.confirmArmed, undefined);
      assert.equal(btn.textContent, 'Revoke');

      btn.click();
      btn.click();
      assert.deepEqual(calls, ['TEST-CODE-99'], 'Second tap must call ledgerClient.revokeInviteTokens');
      tickAll(4);
    } finally {
      store.state.household.syncCode = prevCode;
      ledgerClient.revokeInviteTokens = origRevoke;
      store.notify = origNotify;
      document.getElementById = origGetById;
      wrap.remove();
    }
  });
});

check('ParentPortalView: .remove-passkey-btn requires two taps, mounts Cancel, and honors Cancel/Escape before calling removePasskey', () => {
  withFakeTimers(({ tickAll }) => {
    store.updateParentSettings({ timerMode: 'extended' });
    const wrap = document.createElement('div');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'remove-passkey-btn';
    btn.isConnected = true;
    btn.setAttribute('data-passkey-id', 'pk_abc');
    btn.setAttribute('aria-label', 'Remove passkey MacBook Pro');
    btn.textContent = 'Remove';
    btn.querySelector = () => null;
    wrap.appendChild(btn);
    document.body.appendChild(wrap);

    const origQsa = document.querySelectorAll.bind(document);
    const origGetById = document.getElementById.bind(document);
    document.querySelectorAll = (sel) => (sel === '.remove-passkey-btn' ? [btn] : []);
    document.getElementById = () => null;
    try {
      attachParentPortalListeners();

      btn.click();
      assert.equal(btn.dataset.confirmArmed, '1');
      assert.equal(btn.disabled, false, 'First tap must not disable or invoke passkey removal');
      assert.equal(btn.textContent, 'Confirm remove passkey');
      const armedAria = btn.getAttribute('aria-label');
      assert.ok(armedAria.startsWith('Confirm remove passkey'), `Armed aria-label must start with visible text, got "${armedAria}"`);
      assert.ok(armedAria.includes('MacBook Pro'), `Armed aria-label must keep device context, got "${armedAria}"`);
      assert.ok(findCancelBtn(wrap), 'Inline Cancel button must be mounted');

      // Extended timerMode (40s) stays armed at 4s
      tickAll(4);
      assert.equal(btn.dataset.confirmArmed, '1', 'Extended timerMode must stay armed past 4s');

      // Cancel restores original state
      findCancelBtn(wrap).click();
      assert.equal(btn.dataset.confirmArmed, undefined);
      assert.equal(btn.textContent, 'Remove');
      assert.equal(btn.getAttribute('aria-label'), 'Remove passkey MacBook Pro');
    } finally {
      store.updateParentSettings({ timerMode: 'standard' });
      document.querySelectorAll = origQsa;
      document.getElementById = origGetById;
      wrap.remove();
    }
  });
});

check('Static regression guard: all six irreversible parent controls stay wired through attachTwoTapConfirm', () => {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const storySrc = fs.readFileSync(path.join(rootDir, 'src/views/StoryControlsPanel.js'), 'utf8');
  const portalSrc = fs.readFileSync(path.join(rootDir, 'src/views/ParentPortalView.js'), 'utf8');
  const modalSrc = fs.readFileSync(path.join(rootDir, 'src/components/HouseholdLinkModal.js'), 'utf8');

  const expectations = [
    {
      name: 'StoryControlsPanel [data-story-remove-friend]',
      src: storySrc,
      pattern: /querySelectorAll\('\[data-story-remove-friend\]'\)\.forEach\(\(btn\)\s*=>\s*\{[\s\S]{0,250}attachTwoTapConfirm\(btn,/
    },
    {
      name: 'StoryControlsPanel [data-story-clear-memory]',
      src: storySrc,
      pattern: /querySelectorAll\('\[data-story-clear-memory\]'\)\.forEach\(\(btn\)\s*=>\s*\{[\s\S]{0,200}attachTwoTapConfirm\(btn,/
    },
    {
      name: 'StoryControlsPanel #story-log-clear',
      src: storySrc,
      pattern: /q\('#story-log-clear'\);[\s\S]{0,80}attachTwoTapConfirm\(/
    },
    {
      name: 'ParentPortalView .admin-reject-btn',
      src: portalSrc,
      pattern: /querySelectorAll\('\.admin-reject-btn'\)\.forEach\(\(btn\)\s*=>\s*\{[\s\S]{0,120}attachTwoTapConfirm\(btn,/
    },
    {
      name: 'ParentPortalView .remove-passkey-btn',
      src: portalSrc,
      pattern: /querySelectorAll\('\.remove-passkey-btn'\)\.forEach\(\(btn\)\s*=>\s*\{\s*attachTwoTapConfirm\(btn,/
    },
    {
      name: 'HouseholdLinkModal #household-revoke-invites-btn',
      src: modalSrc,
      pattern: /getElementById\('household-revoke-invites-btn'\);[\s\S]{0,80}attachTwoTapConfirm\(revokeInvitesBtn,/
    }
  ];

  for (const exp of expectations) {
    assert.match(exp.src, exp.pattern, `${exp.name} must be wired through attachTwoTapConfirm`);
  }
});

if (process.exitCode && process.exitCode !== 0) {
  process.exit(process.exitCode);
}
console.log(`\nALL ${passed} CHECKS PASSED: verify_two_tap_confirm.mjs`);
process.exit(0);

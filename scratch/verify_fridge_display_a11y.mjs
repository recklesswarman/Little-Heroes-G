// Fridge Display accessibility verification (WCAG 2.2 SC 1.3.1, 2.4.3, 2.4.6, 4.1.3):
// chore status text, h1->h2 heading outline, unique read-aloud labels outside headings,
// role="alert" on meals.schoolError, polite toggle announcements, and focus restoration
// across renderCurrentBody() DOM updates.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import {
  renderFridgeBody,
  renderFridgeDisplayView,
  renderSpaceCard,
  renderHistoryCard,
  renderMeals,
  attachFridgeDisplayListeners,
  stopFridgeDisplay,
  resetFridgeDisplayState,
  setCalendarView,
  setMealView
} from '../src/views/FridgeDisplayView.js';
import { buildStableSelector } from '../src/utils/modalDialogA11y.js';
import { initLiveRegions } from '../src/utils/ariaControls.js';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

const SAMPLE_SNAPSHOT = {
  today: '2026-11-23',
  bedtimeHour: 20,
  heroes: [
    {
      id: 'hero-1',
      name: 'Nova',
      avatar: '',
      streak: 4,
      points: 40,
      coins: 90,
      done: 1,
      waiting: 1,
      total: 3,
      chores: [
        { title: 'Make Your Hero Bed', status: 'done' },
        { title: 'Brush Teeth', status: 'waiting_for_parent' },
        { title: 'Pack Library Book', status: 'to_do', fromCalendar: true }
      ]
    }
  ],
  events: [
    { day: '2026-11-24', title: 'Library Day', emoji: '📚', time: '8:30 AM', who: 'Nova' }
  ],
  calendarConfigured: true,
  month: {
    month: '2026-11',
    start: '2026-11-01',
    end: '2026-12-13',
    events: [{ day: '2026-11-24', title: 'Library Day', emoji: '📚', time: '8:30 AM' }]
  },
  meals: {
    schoolError: 'School menu is temporarily offline.',
    days: [
      {
        date: '2026-11-23',
        meals: {
          lunch: {
            family: [],
            school: { main: [{ emoji: '🍕', name: 'Cheese Pizza' }], extras: [] }
          }
        }
      }
    ]
  },
  weather: {
    current: { temp: 48 },
    days: [
      {
        date: '2026-11-23',
        emoji: '⛅',
        label: 'Partly cloudy',
        high: 54,
        low: 38,
        rainChance: 10,
        wear: [{ emoji: '🧥', text: 'Wear a jacket' }]
      }
    ]
  },
  extras: {
    space: {
      title: 'Saturn Rings',
      image: 'https://apod.nasa.gov/apod/image/2611/saturn.jpg',
      fact: 'Saturn has icy rings.',
      credit: 'NASA'
    },
    history: {
      text: 'On this day in 1969, astronauts visited the Moon!',
      source: 'Wikipedia'
    },
    sun: {
      sunset: new Date(2026, 10, 23, 16, 15).toISOString()
    }
  },
  challenge: {
    title: 'Cinnamon Week',
    description: 'Beat 3 bosses together.'
  },
  familyDone: 1,
  familyTotal: 3
};

function extractHeadingLevels(html) {
  return [...html.matchAll(/<h([1-6])\b/gi)].map((m) => Number(m[1]));
}

console.log('🧪 Fridge Display Accessibility Verification\n');

await test('chore list items expose sr-only status labels while keeping emojis aria-hidden', () => {
  const html = renderFridgeBody(SAMPLE_SNAPSHOT, { now: new Date(2026, 10, 23, 12, 0) });

  assert.match(
    html,
    /data-status="done"[\s\S]*?<span[^>]*aria-hidden="true"[^>]*>✅<\/span>\s*<span class="sr-only">Done:\s*<\/span>/,
    'done chore must expose sr-only "Done" status'
  );
  assert.match(
    html,
    /data-status="waiting_for_parent"[\s\S]*?<span[^>]*aria-hidden="true"[^>]*>⏳<\/span>\s*<span class="sr-only">Waiting for parent:\s*<\/span>/,
    'waiting_for_parent chore must expose sr-only "Waiting for parent" status'
  );
  assert.match(
    html,
    /data-status="to_do"[\s\S]*?<span[^>]*aria-hidden="true"[^>]*>⬜<\/span>\s*<span class="sr-only">To do:\s*<\/span>/,
    'to_do chore must expose sr-only "To do" status'
  );
});

await test('all Fridge Display states follow a valid h1 -> h2 heading outline with no skipped levels', () => {
  const states = [
    ['day', renderFridgeBody(SAMPLE_SNAPSHOT, { now: new Date(2026, 10, 23, 12, 0) })],
    ['evening', renderFridgeBody(SAMPLE_SNAPSHOT, { now: new Date(2026, 10, 23, 17, 30) })],
    ['night', renderFridgeBody(SAMPLE_SNAPSHOT, { now: new Date(2026, 10, 23, 21, 0) })],
    ['loading', renderFridgeBody(null, { status: 'loading' })],
    ['error', renderFridgeBody(null, { status: 'error' })],
    ['unconfigured', renderFridgeBody(null, { status: 'unconfigured' })]
  ];

  for (const [name, html] of states) {
    const levels = extractHeadingLevels(html);
    assert.equal(levels[0], 1, `${name}: first heading must be h1, got ${JSON.stringify(levels)}`);
    assert.equal(levels.filter((l) => l === 1).length, 1, `${name}: expected exactly one h1`);
    assert.ok(
      levels.every((l) => l === 1 || l === 2),
      `${name}: expected only h1 and h2 headings, got ${JSON.stringify(levels)}`
    );
  }

  const dayHtml = states[0][1];
  assert.match(dayHtml, /<h2[^>]*>Family chores today<\/h2>/, 'Family chores summary title must be an <h2>');
  assert.match(dayHtml, /<h2[^>]*>📅 Family calendar<\/h2>/);
  assert.match(dayHtml, /<h2[^>]*>🍎 School meals<\/h2>/);
  assert.match(dayHtml, /<h2[^>]*>What to wear today<\/h2>/);
  assert.match(dayHtml, /<h2[^>]*>🛡️ Cinnamon Week<\/h2>/);
  assert.match(states[2][1], /<h2[^>]*>What to wear/, 'Night mode weather card must use <h2>');
});

await test('read-aloud buttons sit outside h2 headings with distinct labels, hidden speaker emoji, and stable data attributes', () => {
  const spaceHtml = renderSpaceCard(SAMPLE_SNAPSHOT);
  const historyHtml = renderHistoryCard(SAMPLE_SNAPSHOT);
  const errorHtml = renderFridgeBody(null, { status: 'error' });

  assert.ok(!/<h[1-6][^>]*>[\s\S]*?<button\b[\s\S]*?<\/h[1-6]>/i.test(spaceHtml), 'space read-aloud button must not be nested inside a heading');
  assert.ok(!/<h[1-6][^>]*>[\s\S]*?<button\b[\s\S]*?<\/h[1-6]>/i.test(historyHtml), 'history read-aloud button must not be nested inside a heading');

  assert.match(
    spaceHtml,
    /<button[^>]*data-fridge-say="space"[^>]*aria-label="Rex, read space picture of the day"[^>]*><span aria-hidden="true">🔊<\/span><\/button>/
  );
  assert.match(
    historyHtml,
    /<button[^>]*data-fridge-say="history"[^>]*aria-label="Rex, read on this day"[^>]*><span aria-hidden="true">🔊<\/span><\/button>/
  );
  assert.match(errorHtml, /<button[^>]*data-fridge-retry="1"/);

  // Verify buildStableSelector produces unique selectors for each interactive button
  const makeAttrEl = (tag, attrs) => ({
    nodeType: 1,
    tagName: tag.toUpperCase(),
    id: '',
    attributes: Object.entries(attrs).map(([name, value]) => ({ name, value })),
    getAttribute: (k) => (k in attrs ? attrs[k] : null)
  });

  const spaceSel = buildStableSelector(makeAttrEl('button', { 'data-fridge-say': 'space' }));
  const historySel = buildStableSelector(makeAttrEl('button', { 'data-fridge-say': 'history' }));
  const retrySel = buildStableSelector(makeAttrEl('button', { 'data-fridge-retry': '1' }));
  assert.equal(spaceSel, 'button[data-fridge-say="space"]');
  assert.equal(historySel, 'button[data-fridge-say="history"]');
  assert.equal(retrySel, 'button[data-fridge-retry="1"]');
  assert.notEqual(spaceSel, historySel);
});

await test('meals.schoolError renders with role="alert"', () => {
  const html = renderMeals(SAMPLE_SNAPSHOT, 'today');
  assert.match(
    html,
    /<p\b[^>]*role="alert"[^>]*>School menu is temporarily offline\.<\/p>/,
    'meals.schoolError paragraph must have role="alert"'
  );
});

await test('renderCurrentBody preserves focus, skips unchanged HTML writes, falls back to main, and announces view toggles', async () => {
  // Deterministic RAF queue for announceStatus()
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;
  const origFetch = globalThis.fetch;
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  const origGetElementById = document.getElementById;
  const RealDate = globalThis.Date;
  let fakeNow = new RealDate(2026, 10, 23, 12, 0, 0).getTime();
  class MockDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(fakeNow);
      else super(...args);
    }
    static now() {
      return fakeNow;
    }
  }
  globalThis.Date = MockDate;

  let rafQueue = [];
  let nextRafId = 1;
  globalThis.requestAnimationFrame = (cb) => {
    const id = nextRafId++;
    rafQueue.push({ id, cb });
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    rafQueue = rafQueue.filter((item) => item.id !== id);
  };
  const flushRaf = () => {
    for (const item of rafQueue.splice(0, rafQueue.length)) item.cb(16);
  };

  const intervals = [];
  globalThis.setInterval = (cb, ms) => {
    const id = intervals.length + 1;
    intervals.push({ id, cb, ms });
    return id;
  };
  globalThis.clearInterval = () => {};

  let snapshotToServe = SAMPLE_SNAPSHOT;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/api/fridge/snapshot')) {
      return { ok: true, status: 200, json: async () => snapshotToServe };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  try {
    resetFridgeDisplayState();
    setCalendarView('week');
    setMealView('today');
    const { polite } = initLiveRegions();
    polite.textContent = '';

    // Build a lightweight realistic root + body DOM that supports attributes,
    // contains(), tag+attr querySelector(), and tracks innerHTML writes and focus calls.
    let innerHtmlWrites = 0;
    const focusLog = [];
    let renderedButtons = [];

    function parseButtons(html, parent) {
      const list = [];
      for (const m of html.matchAll(/<button\b([^>]*)>/gi)) {
        const attrStr = m[1];
        const attrs = {};
        for (const am of attrStr.matchAll(/([a-zA-Z0-9-_:]+)="([^"]*)"/g)) {
          attrs[am[1]] = am[2];
        }
        const dataset = {};
        for (const [k, v] of Object.entries(attrs)) {
          if (k.startsWith('data-')) {
            const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
            dataset[camel] = v;
          }
        }
        const btn = {
          nodeType: 1,
          tagName: 'BUTTON',
          id: attrs.id || '',
          parentElement: parent,
          dataset,
          attributes: Object.entries(attrs).map(([name, value]) => ({ name, value })),
          getAttribute: (k) => (k in attrs ? attrs[k] : null),
          closest(sel) {
            if (sel === '[data-fridge-cal-view]' && 'data-fridge-cal-view' in attrs) return btn;
            if (sel === '[data-fridge-meal-view]' && 'data-fridge-meal-view' in attrs) return btn;
            if (sel === '[data-fridge-say]' && 'data-fridge-say' in attrs) return btn;
            if (sel === '[data-fridge-retry]' && 'data-fridge-retry' in attrs) return btn;
            return null;
          },
          focus(opts) {
            document.activeElement = btn;
            focusLog.push({ target: buildStableSelector(btn), opts });
          }
        };
        list.push(btn);
      }
      return list;
    }

    let bodyHtml = '';
    const bodyEl = {
      nodeType: 1,
      tagName: 'MAIN',
      id: 'main-content',
      parentElement: null,
      get innerHTML() {
        return bodyHtml;
      },
      set innerHTML(val) {
        innerHtmlWrites++;
        bodyHtml = String(val);
        renderedButtons = parseButtons(bodyHtml, bodyEl);
      },
      contains(node) {
        if (!node) return false;
        if (node === bodyEl) return true;
        return renderedButtons.includes(node);
      },
      querySelector(sel) {
        const m = sel.match(/^button\[([a-z0-9-]+)="([^"]+)"\]$/i);
        if (m) {
          return renderedButtons.find((b) => b.getAttribute(m[1]) === m[2]) || null;
        }
        return null;
      },
      focus(opts) {
        document.activeElement = bodyEl;
        focusLog.push({ target: '#main-content', opts });
      }
    };

    const listeners = {};
    const rootEl = {
      id: 'fridge-display-root',
      dataset: {},
      addEventListener(type, fn) {
        if (!listeners[type]) listeners[type] = [];
        listeners[type].push(fn);
      },
      querySelector(sel) {
        if (sel === '[data-fridge-body]') return bodyEl;
        return null;
      },
      querySelectorAll() {
        return [];
      }
    };

    document.getElementById = (id) => (id === 'fridge-display-root' ? rootEl : origGetElementById.call(document, id));

    // Initial mount + initial async paint
    attachFridgeDisplayListeners();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(innerHtmlWrites >= 1, 'initial paint should render body');
    const writesAfterInitial = innerHtmlWrites;

    // 1. Trigger 60s refresh with identical snapshot -> must skip innerHTML write!
    const refreshInterval = intervals.find((i) => i.ms === 60 * 1000);
    assert.ok(refreshInterval, 'expected 60s refresh timer');
    refreshInterval.cb();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(innerHtmlWrites, writesAfterInitial, 'unchanged snapshot must not overwrite body.innerHTML');

    // 2. Focus Month button and click it -> focus restored with preventScroll: true + polite announcement
    const monthBtn = bodyEl.querySelector('button[data-fridge-cal-view="month"]');
    assert.ok(monthBtn, 'expected Month toggle button');
    document.activeElement = monthBtn;
    focusLog.length = 0;
    polite.textContent = '';

    for (const fn of listeners.click || []) {
      fn({ target: monthBtn });
    }
    flushRaf();
    assert.equal(polite.textContent, 'Family calendar showing month view');
    assert.equal(focusLog.length, 1);
    assert.equal(focusLog[0].target, 'button[data-fridge-cal-view="month"]');
    assert.deepEqual(focusLog[0].opts, { preventScroll: true });
    assert.notEqual(document.activeElement, monthBtn, 'focus should move to the newly rendered Month button');
    assert.equal(buildStableSelector(document.activeElement), 'button[data-fridge-cal-view="month"]');

    // 3. Focus Week meal button and click it -> focus restored + polite announcement
    const mealWeekBtn = bodyEl.querySelector('button[data-fridge-meal-view="week"]');
    assert.ok(mealWeekBtn, 'expected Meals Week toggle button');
    document.activeElement = mealWeekBtn;
    focusLog.length = 0;
    polite.textContent = '';

    for (const fn of listeners.click || []) {
      fn({ target: mealWeekBtn });
    }
    flushRaf();
    assert.equal(polite.textContent, 'School meals showing week view');
    assert.equal(focusLog.length, 1);
    assert.equal(focusLog[0].target, 'button[data-fridge-meal-view="week"]');
    assert.deepEqual(focusLog[0].opts, { preventScroll: true });

    // 4. Focus a control that disappears on next refresh (e.g., space card removed) -> falls back to #main-content
    const spaceBtn = bodyEl.querySelector('button[data-fridge-say="space"]');
    assert.ok(spaceBtn, 'expected space read-aloud button');
    document.activeElement = spaceBtn;
    focusLog.length = 0;
    snapshotToServe = { ...SAMPLE_SNAPSHOT, extras: { ...SAMPLE_SNAPSHOT.extras, space: null } };
    refreshInterval.cb();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(focusLog.length, 1);
    assert.equal(focusLog[0].target, '#main-content', 'when focused control disappears, focus must fall back to <main data-fridge-body>');
    assert.deepEqual(focusLog[0].opts, { preventScroll: true });
    assert.equal(document.activeElement, bodyEl);
  } finally {
    stopFridgeDisplay();
    resetFridgeDisplayState();
    setCalendarView('week');
    setMealView('today');
    document.getElementById = origGetElementById;
    document.activeElement = null;
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
    globalThis.fetch = origFetch;
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
    globalThis.Date = RealDate;
  }
});

// Sanity check full standalone shell markup still includes data-fridge-body on <main tabindex="-1">
await test('renderFridgeDisplayView renders <main id="main-content" tabindex="-1" data-fridge-body>', () => {
  const html = renderFridgeDisplayView();
  assert.match(html, /<main\b[^>]*id="main-content"[^>]*tabindex="-1"[^>]*data-fridge-body/i);
});

if (failures) {
  console.error(`\n❌ ${failures} Fridge Display accessibility check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All Fridge Display accessibility checks passed');
process.exit(0);

import './setup_mock_env.js';
import { store } from '../src/state/store.js';
import {
  renderBattleView,
  attachBattleListeners,
  startBattle,
  advanceToBrushPhase,
  abandonBattleIfRunning
} from '../src/views/BattleView.js';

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

function makeMockEl(id, extra = {}) {
  const classes = new Set(extra.classes || []);
  const listeners = new Map();
  let removed = false;
  const el = {
    id,
    textContent: extra.textContent ?? '',
    style: { ...(extra.style || {}) },
    dataset: { ...(extra.dataset || {}) },
    disabled: false,
    classList: {
      add(...cls) { cls.forEach(c => classes.add(c)); },
      remove(...cls) { cls.forEach(c => classes.delete(c)); },
      toggle(c, force) {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (force) classes.add(c);
        else classes.delete(c);
      },
      contains(c) { return classes.has(c); }
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners.has(type)) return;
      listeners.set(type, listeners.get(type).filter(f => f !== fn));
    },
    click() {
      (listeners.get('click') || []).forEach(fn => fn({ target: el, preventDefault() {} }));
    },
    querySelector(sel) {
      if (sel === 'span' && extra.innerSpan) return extra.innerSpan;
      return null;
    },
    remove() {
      removed = true;
      if (extra.onRemove) extra.onRemove();
    },
    get isRemoved() { return removed; }
  };
  return el;
}

// =========================================================================
// 1. store.addCoins and store.acknowledgeHygieneReminder skipNotify support
// =========================================================================
console.log('\n--- 1. store.addCoins & acknowledgeHygieneReminder skipNotify ---');
{
  const hero = store.getState().selectedHero;
  const startCoins = Number(hero.coins) || 0;
  let notifyCount = 0;
  const unsub = store.subscribe(() => { notifyCount++; });

  store.addCoins(10, { skipNotify: true });
  assert((Number(hero.coins) || 0) === startCoins + 10, 'addCoins(10, { skipNotify: true }) increments hero coins');
  assert(notifyCount === 0, 'addCoins(10, { skipNotify: true }) does not notify subscribers');

  store.acknowledgeHygieneReminder(hero.id, 'floss', { skipNotify: true });
  assert(store.hasAcknowledgedHygieneReminderToday(hero.id, 'floss'), 'acknowledgeHygieneReminder(..., { skipNotify: true }) marks floss acknowledged');
  assert(notifyCount === 0, 'acknowledgeHygieneReminder(..., { skipNotify: true }) does not notify subscribers');

  store.addCoins(5);
  assert(notifyCount === 1, 'addCoins(5) without skipNotify still notifies subscribers');

  unsub();
}

// =========================================================================
// 2. BattleView HTML: Rex coach strip & Explorer-palette mini-challenge banner
// =========================================================================
console.log('\n--- 2. BattleView HTML: #rex-dialogue-bubble & #mini-challenge-banner ---');
{
  const html = renderBattleView();
  const topHudIdx = html.indexOf('id="battle-top-hud"');
  const zoneBannerIdx = html.indexOf('id="active-zone-banner"');
  const rexStripIdx = html.indexOf('id="rex-coach-strip"');
  const rexBubbleIdx = html.indexOf('id="rex-dialogue-bubble"');
  const prioritySlotIdx = html.indexOf('id="battle-priority-alert-slot"');

  assert(topHudIdx !== -1 && zoneBannerIdx > topHudIdx, '#active-zone-banner is inside #battle-top-hud');
  assert(rexStripIdx > zoneBannerIdx && rexBubbleIdx > rexStripIdx && rexBubbleIdx < prioritySlotIdx,
    '#rex-dialogue-bubble renders inside #battle-top-hud directly beneath #active-zone-banner');
  assert(html.includes('id="rex-dialogue-bubble" aria-live="polite"'),
    '#rex-dialogue-bubble includes aria-live="polite"');

  const miniBannerStart = html.indexOf('id="mini-challenge-banner"');
  const miniBannerEnd = html.indexOf('<!-- Priority 4:', miniBannerStart);
  const miniBannerHtml = html.slice(miniBannerStart, miniBannerEnd);
  assert(miniBannerHtml.includes('from-amber-400') && miniBannerHtml.includes('to-cyan-400'),
    '#mini-challenge-banner uses Explorer-palette Solar Amber and Aero Cyan gradient');
  assert(!/(fuchsia|violet|purple|pink)/i.test(miniBannerHtml),
    '#mini-challenge-banner contains no pink or purple classes');
  assert(miniBannerHtml.includes('>6s<'), '#mini-challenge-banner initializes countdown text to 6s');
}

// =========================================================================
// 3. Mini-challenge countdown (6s -> 0s) and win without store.notify()
// =========================================================================
console.log('\n--- 3. Mini-challenge 6s->0s countdown & win without store.notify() ---');
{
  const domMap = new Map();
  const comicSpan = makeMockEl('comic-hit-span');
  const addEl = (id, extra) => {
    const el = makeMockEl(id, { ...extra, onRemove: () => domMap.delete(id) });
    domMap.set(id, el);
    return el;
  };
  const headerCoins = addEl('header-coins', { textContent: String(store.getState().selectedHero.coins) });
  const miniBanner = addEl('mini-challenge-banner', { classes: ['hidden', 'opacity-0', 'scale-90'] });
  const miniLabel = addEl('mini-challenge-label');
  const miniCountdown = addEl('mini-challenge-countdown', { textContent: '6s' });
  const comicBadge = addEl('comic-hit-badge', { innerSpan: comicSpan, style: { opacity: '0' } });
  const rexBubble = addEl('rex-dialogue-bubble');
  const introOverlay = addEl('battle-intro-countdown', { classes: ['hidden', 'opacity-0'] });
  const introText = addEl('intro-countdown-text', { textContent: '3' });

  const origGetById = global.document.getElementById;
  global.document.getElementById = (id) => domMap.get(id) || null;

  // Force focusStreak (Math.random() >= 0.5) so it succeeds automatically without needing hits
  const origRandom = Math.random;
  Math.random = () => 0.75;

  const intervals = [];
  const timeouts = [];
  const realSetInterval = global.setInterval;
  const realClearInterval = global.clearInterval;
  const realSetTimeout = global.setTimeout;
  const realClearTimeout = global.clearTimeout;

  let nextId = 1;
  global.setInterval = (fn, delay) => {
    const entry = { id: nextId++, fn, delay, cleared: false };
    intervals.push(entry);
    return entry.id;
  };
  global.clearInterval = (id) => {
    const found = intervals.find(e => e.id === id);
    if (found) found.cleared = true;
  };
  global.setTimeout = (fn, delay) => {
    const entry = { id: nextId++, fn, delay, cleared: false };
    timeouts.push(entry);
    return entry.id;
  };
  global.clearTimeout = (id) => {
    const found = timeouts.find(e => e.id === id);
    if (found) found.cleared = true;
  };

  let notifyCount = 0;
  const unsub = store.subscribe(() => { notifyCount++; });

  const hero = store.getState().selectedHero;
  const coinsBefore = Number(hero.coins) || 0;
  store.updateParentSettings({ toothbrushBattleDurationSec: 120 });
  store.initColosseumBattle('sugar_bandit', 120, true);
  notifyCount = 0;

  startBattle({ manualMode: true });
  assert(rexBubble.textContent.length > 0, 'startBattle updates #rex-dialogue-bubble with coaching text');

  // Verify initial intro countdown ticks cleanly (3 -> 2 -> 1 -> BRUSH!)
  const introInterval = intervals.find(e => e.delay === 750 && !e.cleared);
  assert(Boolean(introInterval), 'playIntroCountdown registered 750ms interval');
  assert(introText.textContent === '3' && !introOverlay.classList.contains('hidden'), 'Intro countdown shows 3');
  introInterval.fn();
  assert(introText.textContent === '2', 'Intro countdown shows 2');
  introInterval.fn();
  assert(introText.textContent === '1', 'Intro countdown shows 1');
  introInterval.fn();
  assert(introText.textContent.startsWith('BRUSH!'), 'Intro countdown shows BRUSH!');
  introInterval.fn();
  assert(introInterval.cleared, 'Intro countdown clears its interval after BRUSH!');

  // Drive the 1Hz battle countdown until a mini-challenge starts and finishes
  const oneSecIntervals = intervals.filter(e => e.delay === 1000 && !e.cleared);
  const battleTick = oneSecIntervals[oneSecIntervals.length - 1];
  assert(Boolean(battleTick), 'Captured 1Hz battle countdown interval');

  const seenCountdowns = [];
  let sawWin = false;
  let winBadgeTimeout = null;
  for (let i = 0; i < 60 && !sawWin; i++) {
    const col = store.getBossColosseumState();
    if (col) col.isShieldActive = false;
    battleTick.fn();
    if (!miniBanner.classList.contains('hidden')) {
      seenCountdowns.push(miniCountdown.textContent);
    } else if (seenCountdowns.length > 0 && comicSpan.textContent.includes('MINI-CHALLENGE WIN!')) {
      seenCountdowns.push(miniCountdown.textContent);
      sawWin = true;
      winBadgeTimeout = timeouts.findLast(t => t.delay === 650 && !t.cleared);
    }
  }

  assert(seenCountdowns.join(',') === '6s,5s,4s,3s,2s,1s,0s',
    `Mini-challenge countdown ticked 6s..0s in descending order (got: ${seenCountdowns.join(',')})`);
  assert(sawWin, 'Mini-challenge resolved with MINI-CHALLENGE WIN! +10 COINS banner');
  assert((Number(hero.coins) || 0) === coinsBefore + 10, 'Hero coins incremented by +10 in store');
  assert(headerCoins.textContent === (coinsBefore + 10).toLocaleString(), '#header-coins DOM patched directly to new balance');
  assert(notifyCount === 0, 'Winning mini-challenge triggered 0 store.notify() rebuilds');
  assert(comicBadge.style.opacity === '1' && Boolean(winBadgeTimeout), '#comic-hit-badge stays visible for 650ms duration');
  assert(miniBanner.classList.contains('hidden'), '#mini-challenge-banner hides cleanly on resolution');

  // Cleanup
  abandonBattleIfRunning();
  unsub();
  Math.random = origRandom;
  global.setInterval = realSetInterval;
  global.clearInterval = realClearInterval;
  global.setTimeout = realSetTimeout;
  global.clearTimeout = realClearTimeout;
  global.document.getElementById = origGetById;
}

// =========================================================================
// 4. Floss-to-brush transition (advanceToBrushPhase) switches HUD in place
// =========================================================================
console.log('\n--- 4. advanceToBrushPhase switches HUD in place without store.notify() ---');
{
  const domMap = new Map();
  const addEl = (id, extra) => {
    const el = makeMockEl(id, { ...extra, onRemove: () => domMap.delete(id) });
    domMap.set(id, el);
    return el;
  };
  const timerCapsule = addEl('battle-timer-capsule', { classes: ['border-emerald-400'] });
  const timerDisplay = addEl('battle-timer-display', { classes: ['text-emerald-300'], textContent: '02:00' });
  const bossHpCard = addEl('battle-boss-hp-card');
  const flossHp = addEl('floss-hp-content', { classes: ['flex'] });
  const phaseBannerSlot = addEl('battle-phase-banner-slot');
  const flossBanner = addEl('floss-banner-container', { classes: ['flex'] });
  const doneFlossBtn = addEl('battle-done-floss-btn');
  const zoneArrow = addEl('zone-direction-arrow', { classes: ['hidden'] });
  const supernovaHud = addEl('supernova-hud', { classes: ['hidden'] });
  const rexBubble = addEl('rex-dialogue-bubble');
  const introOverlay = addEl('battle-intro-countdown', { classes: ['hidden', 'opacity-0'] });
  const introText = addEl('intro-countdown-text', { textContent: '3' });

  const origGetById = global.document.getElementById;
  global.document.getElementById = (id) => domMap.get(id) || null;

  const intervals = [];
  const realSetInterval = global.setInterval;
  const realClearInterval = global.clearInterval;
  let nextId = 100;
  global.setInterval = (fn, delay) => {
    const entry = { id: nextId++, fn, delay, cleared: false };
    intervals.push(entry);
    return entry.id;
  };
  global.clearInterval = (id) => {
    const found = intervals.find(e => e.id === id);
    if (found) found.cleared = true;
  };

  const hero = store.getState().selectedHero;
  store.state.activeView = 'bedtime_story';
  store.setHygieneReminder(hero.id, 'floss', true);
  store.state.parentSettings.arBattleDuration = 60;

  let notifyCount = 0;
  const unsub = store.subscribe(() => { notifyCount++; });

  startBattle({ manualMode: true });
  notifyCount = 0;

  advanceToBrushPhase();
  assert(notifyCount === 0, 'advanceToBrushPhase does not trigger store.notify()');
  assert(flossBanner.isRemoved && doneFlossBtn.isRemoved, 'Floss banner and Done Flossing button removed in place');
  assert(phaseBannerSlot.innerHTML.includes('id="active-zone-banner"'), '#active-zone-banner rendered in place inside #battle-phase-banner-slot');
  assert(flossHp.isRemoved && bossHpCard.innerHTML.includes('id="boss-hp-bar"'), 'Boss HP card switched from floss to brush #boss-hp-bar in place');
  assert(!zoneArrow.classList.contains('hidden') && !supernovaHud.classList.contains('hidden'), 'Directional arrow and action dock shown in place');
  assert(timerCapsule.classList.contains('border-amber-400') && timerDisplay.textContent === '01:00', 'Timer capsule switched to brush duration & amber styling');
  assert(rexBubble.textContent.length > 0, '#rex-dialogue-bubble updated on brush phase start');

  const introInterval = intervals.findLast(e => e.delay === 750 && !e.cleared);
  assert(Boolean(introInterval) && introText.textContent === '3' && !introOverlay.classList.contains('hidden'),
    'Floss-to-brush intro countdown starts at 3');
  introInterval.fn();
  assert(introText.textContent === '2', 'Floss-to-brush intro countdown ticks to 2');
  introInterval.fn();
  assert(introText.textContent === '1', 'Floss-to-brush intro countdown ticks to 1');
  introInterval.fn();
  assert(introText.textContent.startsWith('BRUSH!'), 'Floss-to-brush intro countdown ticks to BRUSH!');

  abandonBattleIfRunning();
  unsub();
  global.setInterval = realSetInterval;
  global.clearInterval = realClearInterval;
  global.document.getElementById = origGetById;
}

// =========================================================================
// 5. Play Again & Defeat Retry defer launch past rAF modal dismissal
// =========================================================================
console.log('\n--- 5. Play Again & Defeat Retry survive deferred rAF DOM rebuild ---');
{
  let domMap = new Map();
  let mountGeneration = 0;
  function remountBattleDom() {
    mountGeneration++;
    domMap = new Map();
    const add = (id, extra) => {
      const el = makeMockEl(id, extra);
      domMap.set(id, el);
      return el;
    };
    add('battle-webgl-canvas');
    add('battle-intro-countdown', { classes: ['hidden', 'opacity-0'] });
    add('intro-countdown-text', { textContent: '3' });
    add('rex-dialogue-bubble');
    add('colosseum-play-again-btn');
    add('colosseum-defeat-retry-btn');
  }

  const origGetById = global.document.getElementById;
  global.document.getElementById = (id) => domMap.get(id) || null;

  const rafQueue = [];
  const origRaf = global.requestAnimationFrame;
  global.requestAnimationFrame = (cb) => {
    rafQueue.push(cb);
    return rafQueue.length;
  };
  const flushRaf = () => {
    const batch = rafQueue.splice(0, rafQueue.length);
    batch.forEach(cb => cb());
  };

  const intervals = [];
  const realSetInterval = global.setInterval;
  const realClearInterval = global.clearInterval;
  let nextId = 200;
  global.setInterval = (fn, delay) => {
    const entry = { id: nextId++, fn, delay, cleared: false };
    intervals.push(entry);
    return entry.id;
  };
  global.clearInterval = (id) => {
    const found = intervals.find(e => e.id === id);
    if (found) found.cleared = true;
  };

  // Simulate main.js deferred rAF renderApp() on store.notify()
  let renderScheduled = false;
  const unsub = store.subscribe(() => {
    if (renderScheduled) return;
    renderScheduled = true;
    requestAnimationFrame(() => {
      renderScheduled = false;
      remountBattleDom();
    });
  });

  // Test A: #colosseum-play-again-btn
  store.state.activeView = 'battle';
  const col = store.getBossColosseumState();
  col.isVictoryModalOpen = true;
  col.victoryReward = {
    bossId: col.activeBossId || 'sugar_bandit',
    bossName: 'The Sugar Bandit',
    cleansedTitle: 'Minty Bandit',
    trophyId: 'trophy_sugar_bandit',
    coins: 10,
    xp: 20,
    sparks: 10
  };
  store.notify();
  flushRaf();
  remountBattleDom();
  attachBattleListeners();

  const genBeforePlayAgain = mountGeneration;
  domMap.get('colosseum-play-again-btn').click();
  flushRaf();

  assert(mountGeneration > genBeforePlayAgain, 'Play Again flushed modal dismissal DOM rebuild before launch');
  const liveOverlayA = domMap.get('battle-intro-countdown');
  const liveTextA = domMap.get('intro-countdown-text');
  const introA = intervals.findLast(e => e.delay === 750 && !e.cleared);
  assert(Boolean(introA) && !liveOverlayA.classList.contains('hidden') && liveTextA.textContent === '3',
    'Play Again shows 3 on freshly mounted #battle-intro-countdown');
  introA.fn();
  assert(liveTextA.textContent === '2', 'Play Again ticks to 2 on live node');
  introA.fn();
  assert(liveTextA.textContent === '1', 'Play Again ticks to 1 on live node');
  introA.fn();
  assert(liveTextA.textContent.startsWith('BRUSH!'), 'Play Again ticks to BRUSH! on live node');

  abandonBattleIfRunning();

  // Test B: #colosseum-defeat-retry-btn
  store.openColosseumDefeatModal({ bossId: 'sugar_bandit' });
  flushRaf();
  remountBattleDom();
  attachBattleListeners();

  const genBeforeRetry = mountGeneration;
  domMap.get('colosseum-defeat-retry-btn').click();
  flushRaf();

  assert(mountGeneration > genBeforeRetry, 'Defeat Retry flushed modal dismissal DOM rebuild before launch');
  const liveOverlayB = domMap.get('battle-intro-countdown');
  const liveTextB = domMap.get('intro-countdown-text');
  const introB = intervals.findLast(e => e.delay === 750 && !e.cleared);
  assert(Boolean(introB) && !liveOverlayB.classList.contains('hidden') && liveTextB.textContent === '3',
    'Defeat Retry shows 3 on freshly mounted #battle-intro-countdown');
  introB.fn();
  assert(liveTextB.textContent === '2', 'Defeat Retry ticks to 2 on live node');
  introB.fn();
  assert(liveTextB.textContent === '1', 'Defeat Retry ticks to 1 on live node');
  introB.fn();
  assert(liveTextB.textContent.startsWith('BRUSH!'), 'Defeat Retry ticks to BRUSH! on live node');

  abandonBattleIfRunning();
  unsub();
  global.requestAnimationFrame = origRaf;
  global.setInterval = realSetInterval;
  global.clearInterval = realClearInterval;
  global.document.getElementById = origGetById;
}

console.log('\n=============================================');
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================');
process.exit(failed > 0 ? 1 : 0);

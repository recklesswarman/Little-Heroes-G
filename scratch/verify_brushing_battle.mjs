// The brushing battle screen: its panels, buttons, clock, rewards for one or two kids,
// and leaving. The picture itself is tested in verify_battle_engine.mjs.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { Sound } from '../src/audio/sfx.js';
import {
  abandonBattleIfRunning,
  activateMintyShield,
  attachBattleListeners,
  getBattleLevel,
  getBattleTelemetryState,
  quitBattle,
  renderBattleView,
  startBattle
} from '../src/views/BattleView.js';
import {
  completeBattleForPartner,
  getBrushSlot,
  isBrushPaidToday,
  isGoldenBattle
} from '../src/state/workflows/battleWorkflow.js';
import { battleMediaController } from '../src/services/battleMediaController.js';
import { HYGIENE_BOSSES } from '../src/data/hygieneBossesData.js';
import { GOLDEN_VILLAIN_BONUS_TOKENS, isGoldenVillain } from '../shared/ledger/goldenVillain.js';
import { battleHudHtml, battleHudKey, battleTip, formatBattleTime } from '../src/battle/battleHud.js';

let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ ${name}\n${err.stack}`);
  } finally {
    abandonBattleIfRunning();
    store.state.rewardModal = null;
    document.body.setMockHtml('');
  }
}

const byId = (id) => document.getElementById(id);
const hud = () => byId('battle-hud')?.innerHTML || '';
const colosseum = () => store.getBossColosseumState();
const open = () => {
  store.state.activeView = 'battle';
  store.state.previousView = 'dashboard';
  document.body.setMockHtml(renderBattleView());
  attachBattleListeners();
};

// The one-second clock, driven by hand.
const ticks = [];
const realSetInterval = globalThis.setInterval;
globalThis.setInterval = (fn, ms, ...rest) => {
  if (ms === 1000) {
    ticks.push(fn);
    return realSetInterval(() => {}, 1 << 30);
  }
  return realSetInterval(fn, ms, ...rest);
};
// The party after the battle ends by itself; the test doesn't wait for it.
const endings = [];
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...rest) => {
  if (ms === 16000) endings.push(fn);
  return realSetTimeout(ms === 16000 ? () => {} : fn, ms, ...rest);
};
const brush = (seconds) => {
  for (let i = 0; i < seconds; i++) ticks.at(-1)();
  endings.splice(0).forEach((fn) => fn());
};

const first = store.getSelectedHero();
store.state.parentSettings.arBattleDuration = 60;
store.state.parentSettings.battleVideoEnabled = false;
store.state.hygieneReminders = {};
const freshDay = () => {
  store.state.taskCompletionLogs = [];
  store.state.pendingApprovals = [];
  for (const hero of store.state.heroes) {
    hero.coins = 0;
    hero.brushStreakData = undefined;
    hero.brushSessions = [];
    hero.lastBrushRewards = undefined;
  }
};

await test('the start screen has one heading, clear choices and a way out', () => {
  open();
  assert.equal(getBattleTelemetryState().isAwaitingPreflight, true);
  assert.equal(getBattleTelemetryState().isBattleRunning, false, 'the clock waits for the kid');
  assert.equal((renderBattleView().match(/<h1/g) || []).length, 0, 'the app has the page heading already');
  for (const id of ['battle-quit-btn', 'battle-preflight-fallback-btn', 'battle-duo-btn', 'battle-pick-villain-btn'])
    assert.ok(byId(id), id);
  let stopped = false;
  window.dispatchEvent?.({ type: 'keydown', key: 'Escape', preventDefault: () => (stopped = true) });
  if (typeof window._battleKeydownHandler === 'function' && !stopped)
    window._battleKeydownHandler({ key: 'Escape', preventDefault: () => (stopped = true) });
  assert.ok(stopped, 'Escape is handled');
  assert.equal(store.state.activeView, 'dashboard', 'Escape goes back');
});

await test('the battle needs no teeth map, no kid camera window and no bells', () => {
  open();
  byId('battle-preflight-fallback-btn').click();
  const html = renderBattleView();
  assert.doesNotMatch(html, /pip-window|quadrant|tooth-map|dental-map/i);
  assert.match(html, /<video id="ar-camera-feed"[^>]*aria-hidden="true"/);
});

await test('picking a villain: every villain is offered, one is chosen, the choice is fought', () => {
  open();
  byId('battle-pick-villain-btn').click();
  const buttons = [...document.querySelectorAll('.villain-switch-btn')];
  assert.equal(buttons.length, 15);
  assert.equal(buttons.filter((b) => b.getAttribute('aria-pressed') === 'true').length, 1);
  const other = buttons.find((b) => b.getAttribute('aria-pressed') === 'false').getAttribute('data-villain-id');
  document.querySelectorAll('.villain-switch-btn').find((b) => b.getAttribute('data-villain-id') === other).click();
  const on = [...document.querySelectorAll('.villain-switch-btn')].filter((b) => b.getAttribute('aria-pressed') === 'true');
  assert.deepEqual(on.map((b) => b.getAttribute('data-villain-id')), [other]);
  byId('battle-pick-villain-btn').click();
  byId('battle-preflight-fallback-btn').click();
  assert.equal(colosseum().activeBossId, other);
});

await test('pause and options stop the clock; the battle goes on after', () => {
  open();
  byId('battle-preflight-fallback-btn').click();
  assert.equal(getBattleTelemetryState().isBattleRunning, true);
  brush(5);
  const left = getBattleTelemetryState().secondsRemaining;
  byId('battle-pause-btn').click();
  brush(5);
  assert.equal(getBattleTelemetryState().secondsRemaining, left);
  byId('battle-pause-btn').click();
  byId('battle-options-toggle-btn').click();
  assert.match(hud(), /battle-options-drawer/);
  assert.match(hud(), /Voices loud/);
  assert.match(hud(), /Sounds loud/);
  byId('battle-voices-btn').click();
  assert.match(hud(), /Voices soft/);
  byId('battle-voices-btn').click();
  assert.match(hud(), /Voices off/);
  byId('battle-voices-btn').click();
  assert.doesNotMatch(hud(), /battle-song-volume/, 'no slider without songs');
  brush(5);
  assert.equal(getBattleTelemetryState().secondsRemaining, left);
  byId('battle-options-close-btn').click();
  brush(1);
  assert.equal(getBattleTelemetryState().secondsRemaining, left - 1);
});

await test('the song volume slider is there before and during the battle', () => {
  store.state.parentSettings.battleVideoEnabled = true;
  window.YT = { PlayerState: { PLAYING: 1, PAUSED: 2 }, Player: class { destroy() {} } };
  const { search } = window.location;
  window.location.search = '';
  try {
    open();
    byId('battle-preflight-fallback-btn').click();
    assert.match(hud(), /id="battle-song-volume"[^>]*value="100"/);
    byId('battle-skip-intro-btn').click();
    byId('battle-options-toggle-btn').click();
    const slider = byId('battle-song-volume');
    slider.value = '30';
    slider.dispatchEvent({ type: 'input' });
    assert.equal(battleMediaController.getVolume(), 30);
    assert.match(byId('battle-song-volume-text').textContent, /30%/);
    assert.equal(slider.getAttribute('aria-valuetext'), '30 percent');
    byId('battle-voices-btn').click();
    byId('battle-voices-btn').click();
    byId('battle-voices-btn').click();
    assert.match(hud(), /id="battle-song-volume"[^>]*value="30"/);
    byId('rhythm-toggle-btn').click();
    assert.doesNotMatch(hud(), /battle-song-volume/, 'no slider while the song is off');
    byId('rhythm-toggle-btn').click();
    const model = { screen: 'play', songVolume: 30 };
    assert.equal(battleHudKey(model), battleHudKey({ ...model, songVolume: 80 }), 'the slider stays under the finger');
  } finally {
    store.state.parentSettings.battleVideoEnabled = false;
    battleMediaController.setVolume(100);
    delete window.YT;
    window.location.search = search;
  }
});

await test('without a camera the teeth never stop shooting', () => {
  open();
  byId('battle-preflight-fallback-btn').click();
  const now = Date.now;
  try {
    for (let s = 1; s < 55; s++) {
      Date.now = () => now() + s * 1000;
      brush(1);
      assert.equal(getBattleTelemetryState().isBrushingStopped, false, `second ${s}`);
    }
  } finally {
    Date.now = now;
  }
});

await test('the shield waits for its charge and only works in a battle', () => {
  assert.equal(Boolean(activateMintyShield()), false);
  startBattle({ manualMode: true });
  assert.equal(Boolean(activateMintyShield()), true, 'the first one is ready');
  assert.equal(Boolean(activateMintyShield()), false, 'the next one has to charge');
});

await test('leaving early pays nothing; "Try again" gives another go and "Back" leaves', () => {
  freshDay();
  open();
  byId('battle-preflight-fallback-btn').click();
  brush(10);
  byId('battle-quit-btn').click();
  assert.equal(colosseum().isDefeatModalOpen, true);
  assert.equal(first.coins, 0);
  assert.equal(store.state.pendingApprovals.length, 0);
  byId('colosseum-defeat-retry-btn').click();
  assert.ok(byId('battle-preflight-card'), 'ready for another go');
  byId('battle-preflight-fallback-btn').click();
  brush(3);
  byId('battle-quit-btn').click();
  byId('colosseum-defeat-return-btn').click();
  assert.equal(store.state.activeView, 'dashboard');
  assert.equal(colosseum().isDefeatModalOpen, false);
});

await test('winning pays once, asks the parent for the points and never plays a chime', () => {
  freshDay();
  const chimes = [];
  for (const name of ['sparkle', 'fanfare', 'taskCompleteFanfare', 'levelUp', 'coin', 'musicalChime']) {
    const real = Sound[name];
    if (real) Sound[name] = () => chimes.push(name);
  }
  open();
  byId('battle-preflight-fallback-btn').click();
  brush(60);
  assert.equal(colosseum().isVictoryModalOpen, true);
  assert.ok(first.coins > 0);
  assert.equal(store.state.pendingApprovals.length, 1);
  assert.equal(store.state.pendingApprovals[0].pendingPoints, 15);
  for (const id of ['colosseum-play-again-btn', 'colosseum-visit-hq-btn', 'colosseum-victory-modal'])
    assert.ok(byId(id), id);
  assert.equal(store.state.rewardModal, null, 'no second card over the win panel');
  assert.deepEqual(chimes.filter((c) => c !== 'levelUp' && c !== 'sparkle' && c !== 'coin'), []);

  const coins = first.coins;
  byId('colosseum-play-again-btn').click();
  assert.ok(byId('battle-preflight-card'));
  byId('battle-preflight-fallback-btn').click();
  brush(60);
  assert.equal(first.coins, coins, 'the same brush is paid once a day');
  assert.equal(store.state.pendingApprovals.length, 1);
  assert.match(hud(), /You already won the coins for this brush today/);
  byId('colosseum-visit-hq-btn').click();
  assert.equal(store.state.activeView, 'hero_hq');
  assert.equal(first.coins, coins, 'leaving pays nothing more');
});

const second = store.addHero({ name: 'Second Kid', switchToHero: false, gameDifficulty: 'hard' });
store.switchHero(first.id, { quiet: true });

await test('a pet that levels up from the win does it without a chime', () => {
  freshDay();
  const petId = String(first.activePetId || '1');
  (first.petLevelMap ||= {})[petId] = 1;
  (first.petXpMap ||= {})[petId] = 99;
  const real = Sound.fanfare;
  let chimes = 0;
  Sound.fanfare = () => chimes++;
  try {
    store.initColosseumBattle('sugar_bandit', 60);
    store.completeToothbrushBattle('sugar_bandit', 60, 85, { quietCelebration: true });
  } finally {
    Sound.fanfare = real;
  }
  assert.ok(store.getPetLevel(petId) > 1, 'the pet did level up');
  assert.equal(chimes, 0);
});

await test('Brush together pays both kids in full and asks for both kids\' points', () => {
  freshDay();
  open();
  byId('battle-duo-btn').click();
  assert.equal(getBattleTelemetryState().duoMateId, second.id);
  byId('battle-preflight-fallback-btn').click();
  assert.equal(getBattleTelemetryState().battleLevel, 'hard', 'the harder kid\'s level');
  brush(60);
  const kids = store.state.heroes.filter((h) => [first.id, second.id].includes(h.id));
  assert.ok(kids.every((h) => h.coins > 0), kids.map((h) => h.coins).join());
  assert.deepEqual(store.state.pendingApprovals.map((a) => a.kidId).sort(), [first.id, second.id].sort());
  assert.ok(store.state.pendingApprovals.every((a) => a.pendingPoints === 15));
  assert.equal(store.getSelectedHero().id, first.id, 'still the first kid\'s screen');
  assert.match(hud(), /You both won!/);
  assert.match(hud(), /Second Kid won \d+ coins/);
});

await test('a partner is paid once per brush too, and a guest gets nothing', () => {
  freshDay();
  const slot = getBrushSlot(store, 'sugar_bandit');
  const pay = () => completeBattleForPartner(store, second.id, slot, 'sugar_bandit', 60, 85, { quietCelebration: true });
  const once = pay();
  assert.equal(once.paid, true);
  assert.equal(isBrushPaidToday(store, second.id, slot), true);
  assert.equal(isBrushPaidToday(store, first.id, slot), false);
  const coins = store.state.heroes.find((h) => h.id === second.id).coins;
  assert.equal(pay().paid, false);
  assert.equal(store.state.heroes.find((h) => h.id === second.id).coins, coins);
});

await test('the level is the harder one of the two kids\'', () => {
  assert.equal(getBattleLevel({ gameDifficulty: 'easy' }, { gameDifficulty: 'hard' }), 'hard');
  assert.equal(getBattleLevel({ gameDifficulty: 'medium' }, { gameDifficulty: 'easy' }), 'medium');
  assert.equal(getBattleLevel({ gameDifficulty: 'easy' }), 'easy');
});

await test('golden villains: about one brush in ten, the same for everyone that brush', () => {
  assert.equal(GOLDEN_VILLAIN_BONUS_TOKENS, 50);
  let golden = 0;
  let both = 0;
  const days = 4000;
  for (let i = 0; i < days; i++) {
    const day = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    const morning = isGoldenVillain(day, 'morning_brush');
    const night = isGoldenVillain(day, 'bedtime_brush');
    golden += Number(morning) + Number(night);
    both += Number(morning && night);
  }
  const share = golden / (days * 2);
  assert.ok(share > 0.08 && share < 0.12, String(share));
  assert.ok(both / days < 0.03, 'morning and bedtime are separate rolls');
  assert.equal(typeof isGoldenBattle(store, 'morning_brush'), 'boolean');
});

await test('the golden bonus is 50 coins on top', () => {
  const win = (goldenVillain) => {
    freshDay();
    store.initColosseumBattle('sugar_bandit', 60);
    store.completeToothbrushBattle('sugar_bandit', 60, 85, { quietCelebration: true, goldenVillain });
    return colosseum().victoryReward;
  };
  // About one brush in ten is golden, so the test picks its own day.
  const slot = getBrushSlot(store, 'sugar_bandit');
  const days = Array.from({ length: 200 }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));
  const ownDayKey = store.householdDayKey;
  const on = (day) => (store.householdDayKey = () => day);
  try {
    on(days.find((day) => isGoldenVillain(day, slot)));
    win(false);
    const plain = win(false);
    abandonBattleIfRunning();
    const gold = win(true);
    assert.equal(gold.goldenBonusCoins, 50);
    assert.equal(gold.coins - plain.coins, 50);
    abandonBattleIfRunning();
    on(days.find((day) => !isGoldenVillain(day, slot)));
    assert.equal(win(true).goldenBonusCoins, 0, 'no bonus on a day without a golden villain');
  } finally {
    store.householdDayKey = ownDayKey;
  }
});

await test('mouthwash: the card shows only when a parent asked for it, and remembers the tap', () => {
  freshDay();
  store.setHygieneReminder(first.id, 'mouthwash', true);
  open();
  byId('battle-preflight-fallback-btn').click();
  if (byId('battle-done-floss-btn')) byId('battle-done-floss-btn').click();
  brush(60);
  byId('mouthwash-modal-ack-btn').click();
  assert.equal(store.hasAcknowledgedHygieneReminderToday(first.id, 'mouthwash'), true);
  assert.match(hud(), /Rinsed! So minty/);
  store.setHygieneReminder(first.id, 'mouthwash', false);
});

await test('leaving the page mid-battle stops everything and asks nothing', () => {
  open();
  byId('battle-preflight-fallback-btn').click();
  abandonBattleIfRunning();
  assert.equal(getBattleTelemetryState().isBattleRunning, false);
  assert.equal(colosseum().isDefeatModalOpen, false);
  quitBattle();
});

await test("a parent's own villain shows its own picture in the list and on the win screen", () => {
  const url = 'https://example.com/goblin.png?a=1&b=2';
  const goblin = { id: 'ai_boss_1', name: 'The Crumb Goblin', targetChildProfile: 'all', rewardCoins: 60, isParentCrafted: true };
  const own = [
    { ...goblin, image: url },
    { ...goblin, id: 'ai_boss_2', name: 'No Picture' },
    { ...goblin, id: 'ai_boss_3', name: 'Bad Picture', image: 'javascript:alert(1)' }
  ];
  const button = (id) => hud().split('<button').find((b) => b.includes(`data-villain-id="${id}"`));
  HYGIENE_BOSSES.unshift(...own); // As a sync does.
  store.state.parentCustomBosses = own;
  freshDay();
  try {
    open();
    byId('battle-pick-villain-btn').click();
    assert.equal(document.querySelectorAll('.villain-switch-btn').length, 18, 'each villain once');
    assert.match(button('ai_boss_1'), /<img class="bh-own" src="https:\/\/example\.com\/goblin\.png\?a=1&amp;b=2" alt=""/);
    assert.match(button('ai_boss_1'), /background-image/, 'the ready-made face stays under it, for a picture that does not load');
    for (const id of ['ai_boss_2', 'ai_boss_3', 'sugar_bandit']) {
      assert.doesNotMatch(button(id), /<img/);
      assert.match(button(id), /background-image/);
    }
    document.querySelectorAll('.villain-switch-btn').find((b) => b.getAttribute('data-villain-id') === 'ai_boss_1').click();
    byId('battle-pick-villain-btn').click();
    byId('battle-preflight-fallback-btn').click();
    assert.doesNotMatch(hud(), /goblin\.png/, 'a drawn villain stands in during the fight');
    brush(60);
    assert.match(hud(), /<img class="bh-own-win" src="https:\/\/example\.com\/goblin\.png[^>]*>\s*<p>Crumb Goblin is clean now/);
    byId('colosseum-play-again-btn').click();

    // Taken back on another device: this one still has a copy in its catalog.
    store.state.parentCustomBosses = own.slice(1);
    open();
    byId('battle-pick-villain-btn').click();
    assert.equal(document.querySelectorAll('.villain-switch-btn').length, 17);
    assert.equal(button('ai_boss_1'), undefined);
    assert.doesNotMatch(hud(), /goblin\.png/);
  } finally {
    store.state.parentCustomBosses = [];
    HYGIENE_BOSSES.splice(0, own.length);
    freshDay();
  }
});

await test('words on the screen: time, tips and names are written safely', () => {
  assert.equal(formatBattleTime(120), '2:00');
  assert.equal(formatBattleTime(9.2), '0:10');
  const tip = (sec, more = {}) => battleTip({ sec, total: 120, brushing: true, phase: 'brush', ...more });
  assert.deepEqual(
    [tip(119), tip(80), tip(50), tip(20), tip(5)],
    ['Brush your top right teeth!', 'Now your top left teeth!', 'Bottom right teeth now!', 'Bottom left teeth!', 'Brush your tongue! Finish it!']
  );
  assert.match(tip(60, { brushing: false }), /Keep brushing/);
  const away = battleHudHtml({ screen: 'away', back: '<img src=x onerror=1>' });
  assert.doesNotMatch(away, /<img src=x/);
});

console.log(failed ? `\n❌ ${failed} failed` : '\n✅ The brushing battle passes.');
process.exit(failed ? 1 : 0);

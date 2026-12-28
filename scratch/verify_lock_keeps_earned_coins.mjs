/**
 * When bedtime or the screen-minute limit stops a game partway, the kid keeps the coins earned so far:
 * once, inside the 50 game coins a day, and without changing what a finished round pays.
 */
import assert from 'node:assert/strict';
import './setup_mock_env.js';
import { store } from '../src/state/store.js';
import { ArcadeModal, ARCADE_MODAL_STATES } from '../src/arcade/ArcadeModal.js';
import { walletService } from '../src/services/walletService.js';
import { renderDancePartyView, attachDancePartyEvents } from '../src/views/DancePartyView.js';

walletService.setLedgerMode('legacy'); // the coins show up on the kid at once
const timers = new Map();
const realSetInterval = globalThis.setInterval;
globalThis.setInterval = (fn, ms) => {
  if (ms === 30000 || ms === ArcadeModal.SCREEN_TIME_TICK_MS) {
    timers.set(ms, fn);
    return { unref() {} };
  }
  const timer = realSetInterval(fn, ms);
  timer.unref?.();
  return timer;
};

let locked = false;
store.isScreenTimeLocked = () => locked;
store.consumeScreenTime = () => ({ locked, reason: locked ? 'daily_cap' : null });

function newKid(earnedToday = 0) {
  const kid = {
    id: 'kid_lock', name: 'Juniper', avatar: '', coins: 0, xp: 0, level: 1, activePetId: '1', unlockedPetIds: ['1'], gameDifficulty: 'medium',
    arcadeHighScores: {}, arcadeSessionHistory: [], arcadeCoinsEarnedToday: earnedToday, arcadeCoinsLastDate: store.householdDayKey(),
    petXpMap: { 1: 0 }, petLevelMap: { 1: 1 }
  };
  store.state.heroes = [kid];
  store.state.selectedHero = kid;
  store.state.gameProgress = {};
  locked = false;
  return kid;
}

// Big games
function bigRound(score) {
  const modal = new ArcadeModal('starlight_runner', { difficulty: 'medium' });
  modal.modalEl = document.createElement('div');
  modal.setModalState(ARCADE_MODAL_STATES.READY);
  modal.currentScore = score;
  modal.gameInstance = { pause() {}, destroy() {}, start() {} };
  let lockScreen = null;
  const show = modal.renderCurfewLockModal.bind(modal);
  modal.renderCurfewLockModal = () => {
    show();
    lockScreen = modal.modalEl.innerHTML;
  };
  modal.startScreenTimeTracking();
  return { modal, minute: () => timers.get(ArcadeModal.SCREEN_TIME_TICK_MS)(), lockScreen: () => lockScreen };
}

let kid = newKid();
let round = bigRound(260);
round.minute();
assert.equal(round.lockScreen(), null, 'an open game goes on');
locked = true;
round.minute();
assert.equal(kid.coins, 10, 'the same as leaving with 260 points: 5 and 260 / 50');
assert.match(round.lockScreen(), /You keep the 10 coins from this round!/);
assert.deepEqual(kid.arcadeHighScores.starlight_runner, [260]);
round.minute();
round.modal.handleGameOver(260, {});
assert.equal(kid.coins, 10, 'it pays once');
console.log('✅ a big game pays what is earned so far, once');

kid = newKid();
round = bigRound(0);
locked = true;
round.minute();
assert.equal(kid.coins, 0, 'nothing earned yet, nothing paid');
assert.doesNotMatch(round.lockScreen(), /You keep/);

kid = newKid(47);
round = bigRound(260);
locked = true;
round.minute();
assert.equal(kid.coins, 3, 'only what is left of the 50 a day');
assert.match(round.lockScreen(), /You keep the 3 coins/);
console.log('✅ the day limit holds, and no points pay nothing');

kid = newKid();
round = bigRound(500);
locked = true;
round.modal.handleGameOver(500, { won: true });
assert.equal(kid.coins, 15, 'a round that ends just after the lock pays in full');
round.modal.restartRound();
assert.match(round.lockScreen(), /Screen Time Lock Active/, 'but there is no new round');
assert.equal(store.recordArcadeResult('starlight_runner', 500, { roundId: 'new' }).locked, true);
assert.equal(kid.coins, 15);
console.log('✅ no new round starts behind the lock');

kid = newKid();
const before = store.getEffectiveDifficulty(kid.id, 'general');
for (const id of ['a', 'b', 'c']) {
  store.recordArcadeResult('maze_explorer', 20, { difficulty: before, roundId: id, startedBeforeLock: true, stoppedByLock: true });
}
assert.equal(store.getEffectiveDifficulty(kid.id, 'general'), before, 'rounds that a lock cut short never make the games easier');
console.log('✅ a cut round says nothing about the level');

// Quick games: press the buttons of the page.
const buttons = new Map();
const realGet = document.getElementById.bind(document);
document.getElementById = (id) => {
  if (!/^(launch|start)-.*-btn$/.test(id)) return realGet(id);
  if (!buttons.has(id)) buttons.set(id, { addEventListener(type, fn) { this[type] = fn; } });
  return buttons.get(id);
};
let choices = [];
const realAll = document.querySelectorAll.bind(document);
document.querySelectorAll = (selector) => {
  const attribute = { '.color-dash-choice-btn': 'color-dash-hex', '.treat-bubble-btn': 'bubble-idx' }[selector];
  return attribute ? choices.filter((choice) => choice.attribute === attribute) : realAll(selector);
};
const page = () => {
  const html = renderDancePartyView();
  choices = [...html.matchAll(/data-(color-dash-hex|bubble-idx)="([^"]+)"/g)].map(([, attribute, value]) => ({
    attribute, value, getAttribute: () => value, addEventListener(type, fn) { this[type] = fn; }
  }));
  attachDancePartyEvents();
  return html;
};
const keptShown = [];
ArcadeModal.prototype.renderCurfewLockModal = function () { keptShown.push(this.keptCoins); };
const lockNow = async () => {
  locked = true;
  const check = timers.get(30000);
  check();
  await new Promise((resolve) => setTimeout(resolve, 20));
  check(); // a late second check pays nothing
};
const press = (id) => {
  page();
  buttons.get(id).click();
};

kid = newKid();
press('launch-treat-catch-btn');
for (let i = 0; i < 4; i++) {
  page();
  choices[0].click();
}
await lockNow();
assert.equal(kid.coins, 20, 'four bubbles of 10 points, at half a coin each');
assert.equal(keptShown[0], 20, 'the lock screen says so');
locked = false;
press('launch-color-dash-btn');
await lockNow();
assert.equal(kid.coins, 20, 'the old round is not paid again');

kid = newKid();
press('launch-color-dash-btn');
press('start-color-dash-btn');
for (let i = 0; i < 2; i++) {
  const [, wanted] = page().match(/id="color-dash-target-label"[^>]*color: ([^;]+);/);
  choices.find((choice) => choice.value === wanted).click();
}
await lockNow();
assert.equal(kid.coins, 10, 'two colors at 5 coins, without the 15 for finishing');

kid = newKid();
press('launch-memory-match-btn');
await lockNow();
assert.equal(kid.coins, 0, 'a game that pays only for a win has earned nothing yet');
console.log('✅ quick games keep the coins they counted');
process.exit(0);

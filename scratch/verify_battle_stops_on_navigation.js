import './setup_mock_env.js';
import { renderBattleView, startBattle, abandonBattleIfRunning, attachBattleListeners } from '../src/views/BattleView.js';
import { store } from '../src/state/store.js';
import { Sound } from '../src/audio/sfx.js';

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { console.log(`  ✅ PASS: ${msg}`); passed++; }
  else { console.error(`  ❌ FAIL: ${msg}`); failed++; }
}

// Track every setInterval this module creates so we can prove they're all
// cleared -- this is exactly the leak a player hits by navigating away from
// the Battle view mid-fight without tapping Quit: battleTimer/bombTimer/
// autoAssistInterval and the rhythm music are module-level state with no
// view lifecycle, so nothing stopped them.
const activeIntervals = new Set();
const realSetInterval = global.setInterval;
const realClearInterval = global.clearInterval;
global.setInterval = (...args) => {
  const id = realSetInterval(...args);
  activeIntervals.add(id);
  return id;
};
global.clearInterval = (id) => {
  activeIntervals.delete(id);
  return realClearInterval(id);
};

store.initColosseumBattle('sugar_bandit', 120);
startBattle();

assert(activeIntervals.size >= 3, `startBattle() created running intervals (battleTimer/bombTimer/autoAssistInterval) - got ${activeIntervals.size}`);

// Simulate what used to happen: the player taps the bottom nav / a quest map
// tile / anything other than the Quit button, navigating away while the
// battle is still running.
abandonBattleIfRunning();

assert(activeIntervals.size === 0, `abandonBattleIfRunning() cleared every running interval - got ${activeIntervals.size} still active`);

// Calling it again (e.g. the player bounces through two other screens) must
// be a safe no-op, not throw or double-clear.
let threw = false;
try { abandonBattleIfRunning(); } catch (e) { threw = true; }
assert(!threw, 'abandonBattleIfRunning() is idempotent when called again with no battle running');

// Re-entering the Battle view afterwards must start a *fresh* battle rather
// than sitting dead with no ticking timer -- but the rotating YouTube PiP
// song plays first, so the real timers only appear once that intro delay
// elapses (scheduleBattleLaunch() in BattleView.js), not synchronously.
// setup_mock_env.js defaults ?battleVideoDelay=0 so every OTHER scripted
// click in this suite stays synchronous; force a real delay back on just
// for this one assertion.
activeIntervals.clear();
const realLocationSearch = window.location.search;
window.location.search = '?battleVideoDelay=15';
window.location.href = 'http://localhost/?battleVideoDelay=15';
const pendingIntroTimeouts = [];
const realSetTimeoutForIntro = global.setTimeout;
global.setTimeout = (fn, delay) => {
  pendingIntroTimeouts.push({ fn, delay });
  return realSetTimeoutForIntro(() => {}, 1 << 30);
};
attachBattleListeners();
global.setTimeout = realSetTimeoutForIntro;
window.location.search = realLocationSearch;
window.location.href = 'http://localhost/?battleVideoDelay=0';

assert(activeIntervals.size === 0, 'Re-entering the Battle view does not auto-start battle timers before the PiP video intro delay elapses');
const introTimeout = pendingIntroTimeouts.find(t => t.delay >= 1000);
assert(Boolean(introTimeout), 'Re-entering the Battle view scheduled the PiP video intro delay before auto-starting the battle');
introTimeout.fn();
assert(activeIntervals.size >= 3, `Re-entering the Battle view after an abandoned fight auto-starts a new battle once the intro delay elapses - got ${activeIntervals.size} intervals`);

abandonBattleIfRunning();

// --- Parent video settings, PiP controls & audio coordination ---
const rhythmCalls = [];
const realStartRhythm = Sound.startBattleRhythm;
const realStopRhythm = Sound.stopBattleRhythm;
Sound.startBattleRhythm = (...args) => { rhythmCalls.push('start'); return realStartRhythm.apply(Sound, args); };
Sound.stopBattleRhythm = (...args) => { rhythmCalls.push('stop'); return realStopRhythm.apply(Sound, args); };

// 1. Disabled PiP launches immediately with no #battle-video-pip-root and starts rhythm audio.
activeIntervals.clear();
rhythmCalls.length = 0;
store.updateParentSettings({ battleVideoEnabled: false, battleVideoIntroDelaySec: 15 });
window.location.search = '';
window.location.href = 'http://localhost/';
attachBattleListeners();
assert(activeIntervals.size >= 3, 'When battleVideoEnabled is false, battle launches immediately without intro delay');
assert(!document.getElementById('battle-video-pip-root'), 'When battleVideoEnabled is false, #battle-video-pip-root is not mounted');
assert(rhythmCalls.includes('start'), 'When battleVideoEnabled is false, Sound.startBattleRhythm() runs');
abandonBattleIfRunning();

// 2. Custom battleVideoIntroDelaySec (5s) schedules a 5000ms intro timeout when no URL override is set.
activeIntervals.clear();
rhythmCalls.length = 0;
store.updateParentSettings({ battleVideoEnabled: true, battleVideoIntroDelaySec: 5 });
window.location.search = '';
window.location.href = 'http://localhost/';
const customDelayTimeouts = [];
const realSetTimeoutCustom = global.setTimeout;
global.setTimeout = (fn, delay) => {
  customDelayTimeouts.push({ fn, delay });
  return realSetTimeoutCustom(() => {}, 1 << 30);
};
attachBattleListeners();
global.setTimeout = realSetTimeoutCustom;
const customIntro = customDelayTimeouts.find(t => t.delay === 5000);
assert(Boolean(customIntro), 'Custom battleVideoIntroDelaySec=5 schedules a 5000ms intro timeout');
assert(activeIntervals.size === 0, 'Battle does not start before custom 5s intro delay elapses');

// 3. Tapping #battle-video-skip-btn starts battle immediately and hides the skip button.
const skipBtn = document.getElementById('battle-video-skip-btn');
assert(Boolean(skipBtn) && !skipBtn.className.includes('hidden'), '#battle-video-skip-btn is rendered and visible while battleIntroPending is true');
rhythmCalls.length = 0;
skipBtn.click();
assert(activeIntervals.size >= 3, 'Clicking #battle-video-skip-btn starts the battle immediately');
assert(skipBtn.className.includes('hidden'), '#battle-video-skip-btn hides once the battle starts');
assert(rhythmCalls.includes('start'), 'Stand-in rhythm starts immediately with the battle until YouTube reports PLAYING');

// 4. Tapping #battle-video-mute-btn before YT.Player is ready persists mute into playerVars & onReady and keeps rhythm playing.
const muteBtn = document.getElementById('battle-video-mute-btn');
assert(Boolean(muteBtn), '#battle-video-mute-btn is rendered inside the PiP control strip');
rhythmCalls.length = 0;
muteBtn.click();
assert(rhythmCalls.includes('start'), 'Muting YouTube PiP starts Sound.startBattleRhythm() during an active battle');

let lastPlayerOpts = null;
const playerCalls = [];
window.YT = {
  PlayerState: { PLAYING: 1, PAUSED: 2, ENDED: 0 },
  Player: class MockYTPlayer {
    constructor(elId, opts) {
      lastPlayerOpts = opts;
      this.elId = elId;
      this.opts = opts;
      this.state = 1;
      this.mute = () => playerCalls.push('mute');
      this.unMute = () => playerCalls.push('unMute');
      this.pauseVideo = () => { playerCalls.push('pauseVideo'); this.state = 2; opts?.events?.onStateChange?.({ data: 2 }); };
      this.playVideo = () => { playerCalls.push('playVideo'); this.state = 1; opts?.events?.onStateChange?.({ data: 1 }); };
      this.stopVideo = () => { this.state = 0; };
      this.destroy = () => playerCalls.push('destroy');
      this.setVolume = () => {};
      this.getPlayerState = () => this.state;
      if (opts?.events?.onReady) opts.events.onReady({ target: this });
    }
  }
};
if (typeof window.onYouTubeIframeAPIReady === 'function') {
  window.onYouTubeIframeAPIReady();
}
assert(lastPlayerOpts?.playerVars?.mute === 1, 'Pre-ready mute click is persisted into YT.Player playerVars.mute=1');
assert(playerCalls.includes('mute'), 'Pre-ready mute click is applied via player.mute() in onReady');

// 5. Unmuting YouTube PiP while PLAYING silences rhythm; clicking #rhythm-toggle-btn pauses YouTube and silences music.
rhythmCalls.length = 0;
playerCalls.length = 0;
muteBtn.click();
assert(playerCalls.includes('unMute'), 'Clicking #battle-video-mute-btn again calls battleVideoPlayer.unMute()');
assert(rhythmCalls.includes('stop') && !rhythmCalls.includes('start'), 'Unmuting playing YouTube PiP calls Sound.stopBattleRhythm()');

// Render battle view DOM so #rhythm-toggle-btn exists and attach its listener.
const appRoot = document.getElementById('app') || document.body;
appRoot.innerHTML = renderBattleView();
attachBattleListeners();
const rhythmBtn = document.getElementById('rhythm-toggle-btn');
rhythmCalls.length = 0;
playerCalls.length = 0;
rhythmBtn.click();
assert(playerCalls.includes('pauseVideo'), 'Clicking #rhythm-toggle-btn while YouTube is playing pauses YouTube');
assert(rhythmCalls.includes('stop'), 'Clicking #rhythm-toggle-btn stops Sound.stopBattleRhythm()');

// Resume music via #rhythm-toggle-btn, then fail all 4 video IDs -- PiP should hide and rhythm should resume.
rhythmBtn.click();
rhythmCalls.length = 0;
for (let i = 0; i < 4; i++) {
  if (lastPlayerOpts?.events?.onError) lastPlayerOpts.events.onError();
}
assert(!document.getElementById('battle-video-pip-root'), 'When all 4 YouTube video IDs fail, #battle-video-pip-root is removed');
assert(rhythmCalls.includes('start'), 'When all 4 YouTube video IDs fail during an active battle, Sound.startBattleRhythm() resumes');

// Cleanup globals & settings
delete window.YT;
Sound.startBattleRhythm = realStartRhythm;
Sound.stopBattleRhythm = realStopRhythm;
store.updateParentSettings({ battleVideoEnabled: true, battleVideoIntroDelaySec: 0 });
window.location.search = realLocationSearch;
window.location.href = 'http://localhost/?battleVideoDelay=0';

abandonBattleIfRunning();
global.setInterval = realSetInterval;
global.clearInterval = realClearInterval;

console.log('\n=============================================');
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================');
process.exit(failed > 0 ? 1 : 0);

import './setup_mock_env.js';
import assert from 'node:assert/strict';

// Enable real event dispatching on mock window so battle-hype-start/end work under Node
const windowListeners = new Map();
window.addEventListener = (type, fn) => {
  if (!windowListeners.has(type)) windowListeners.set(type, new Set());
  windowListeners.get(type).add(fn);
};
window.removeEventListener = (type, fn) => {
  windowListeners.get(type)?.delete(fn);
};
window.dispatchEvent = (evt) => {
  const fns = windowListeners.get(evt?.type);
  if (fns) {
    for (const fn of fns) fn(evt);
  }
  return true;
};

// Track appended scripts in document.head so we can trigger script.onerror
const appendedHeadScripts = [];
if (!document.head) {
  document.head = {
    appendChild(el) {
      appendedHeadScripts.push(el);
      if (el.id) {
        const prevGetById = document.getElementById;
        // setup_mock_env registers elements created via createElement when id is set on append
      }
      return el;
    }
  };
} else {
  const origAppend = document.head.appendChild.bind(document.head);
  document.head.appendChild = (el) => {
    appendedHeadScripts.push(el);
    return origAppend(el);
  };
}

const { Sound } = await import('../src/audio/sfx.js');
const {
  battleMediaController,
  BATTLE_VIDEO_IDS,
  BATTLE_VIDEO_DUCK_VOLUME,
  BATTLE_VIDEO_NORMAL_VOLUME,
  YOUTUBE_API_LOAD_TIMEOUT_MS
} = await import('../src/services/battleMediaController.js');
const {
  renderBattleView,
  attachBattleListeners,
  abandonBattleIfRunning,
  getBattleTelemetryState
} = await import('../src/views/BattleView.js');
const { store } = await import('../src/state/store.js');
const { voicePrompts } = await import('../src/utils/voicePrompts.js');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
    failed++;
  }
}

// Instrument Sound.startBattleRhythm and Sound.stopBattleRhythm
let rhythmStarts = 0;
let rhythmStops = 0;
let lastRhythmAction = null;
const origStartRhythm = Sound.startBattleRhythm.bind(Sound);
const origStopRhythm = Sound.stopBattleRhythm.bind(Sound);
// startBattleRhythm() calls stopBattleRhythm() itself to restart cleanly; that
// internal call isn't a separate stop, so it isn't counted.
let insideStart = false;
Sound.startBattleRhythm = (...args) => {
  rhythmStarts++;
  insideStart = true;
  try {
    return origStartRhythm(...args);
  } finally {
    insideStart = false;
    lastRhythmAction = 'start';
  }
};
Sound.stopBattleRhythm = (...args) => {
  if (!insideStart) {
    rhythmStops++;
    lastRhythmAction = 'stop';
  }
  return origStopRhythm(...args);
};

function resetSpies() {
  rhythmStarts = 0;
  rhythmStops = 0;
  lastRhythmAction = null;
  appendedHeadScripts.length = 0;
  delete window.YT;
  delete window.onYouTubeIframeAPIReady;
  const existingScript = document.getElementById('youtube-iframe-api-script');
  existingScript?.remove?.();
  battleMediaController._resetForTest();
}

console.log('🧪 Running Battle Media Controller verification...\n');

// 1. Explicit ?battleVideoDelay=0 override still starts immediately, even
// though the default (both DEFAULT_BATTLE_VIDEO_INTRO_DELAY_SEC and the
// battleVideoIntroDelaySec parent setting) is now 15s -- the song plays
// first, then the battle starts, per Dj's "15s song intro" requirement.
test('Opening battle with explicit ?battleVideoDelay=0 starts immediately', () => {
  resetSpies();
  const prevSearch = window.location.search;
  const prevHref = window.location.href;
  window.location.search = '?battleVideoDelay=0';
  window.location.href = 'http://localhost/boost?battleVideoDelay=0';

  store.initColosseumBattle('sugar_bandit', 120);
  document.body.setMockHtml(renderBattleView());
  attachBattleListeners();

  const telemetry = getBattleTelemetryState();
  assert.equal(telemetry.isBattleRunning, true, 'Battle starts immediately with no query param');
  assert.ok(document.getElementById('battle-video-pip-root'), 'PiP root is mounted on document.body');

  abandonBattleIfRunning();
  window.location.search = prevSearch;
  window.location.href = prevHref;
});

// 2. PiP styling: z-30, w-28 h-20 on mobile, 44x44px HUD toggle controls with Explorer palette
test('PiP root uses z-30, w-28 h-20 and HUD toggle button meets 44x44px Explorer palette', () => {
  resetSpies();
  battleMediaController.mountPip();
  const root = document.getElementById('battle-video-pip-root');
  assert.ok(root, '#battle-video-pip-root exists');
  assert.ok(root.className.includes('z-30'), 'PiP root uses z-30 (below z-40 modals)');
  assert.ok(!root.className.includes('z-45'), 'PiP root does not use z-45');
  assert.ok(root.className.includes('w-28') && root.className.includes('h-20'), 'PiP root is enlarged to w-28 h-20 on mobile');
  assert.ok(!root.innerHTML.includes('pink') && !root.innerHTML.includes('purple'), 'PiP root uses no pink or purple');
  const battleHtml = renderBattleView();
  const pipControlsMatch = battleHtml.match(/id="battle-video-pip-controls"[\s\S]*?<\/div>/);
  assert.ok(pipControlsMatch, '#battle-video-pip-controls rendered in BattleView HUD');
  assert.ok(pipControlsMatch[0].includes('min-w-[44px]') && pipControlsMatch[0].includes('min-h-[44px]'), 'PiP controls meet 44x44px touch target');
  assert.ok(pipControlsMatch[0].includes('bg-slate-900') && pipControlsMatch[0].includes('border-cyan-400'), 'PiP controls use Explorer palette (dark slate, cyan border)');
  assert.ok(!pipControlsMatch[0].includes('pink') && !pipControlsMatch[0].includes('purple'), 'PiP controls use no pink or purple');
  battleMediaController.teardown();
});

// 3. YouTube API script.onerror removes PiP and falls back to procedural rhythm
test('YouTube API script.onerror removes PiP, invokes fallback callback, and starts procedural rhythm when music enabled', () => {
  resetSpies();
  let fallbackCalled = false;
  battleMediaController.mountPip({ onFallback: () => { fallbackCalled = true; } });
  battleMediaController.onBattleStart();

  assert.equal(rhythmStarts, 1, 'Stand-in rhythm starts with the battle while the PiP loads (no silent start)');
  assert.equal(lastRhythmAction, 'start');
  const script = appendedHeadScripts.find(s => s.id === 'youtube-iframe-api-script');
  assert.ok(script && typeof script.onerror === 'function', 'YouTube API script attaches onerror handler');

  script.onerror(new Error('Network blocked'));

  assert.equal(fallbackCalled, true, 'onFallback callback invoked on script.onerror');
  assert.equal(battleMediaController.isPipMounted(), false, 'PiP marked unmounted after error');
  assert.equal(document.getElementById('battle-video-pip-root'), null, '#battle-video-pip-root removed from DOM');
  assert.equal(lastRhythmAction, 'start', 'Procedural rhythm keeps playing after the fallback when music is enabled');

  battleMediaController.teardown();
});

// 4. YouTube API 4-second load timeout removes PiP and falls back to procedural rhythm
test('YouTube API 4-second timeout removes PiP and falls back to procedural rhythm', () => {
  resetSpies();
  const scheduled = [];
  const origSetTimeout = global.setTimeout;
  global.setTimeout = (fn, ms) => {
    scheduled.push({ fn, ms });
    return origSetTimeout(() => {}, 1 << 30);
  };

  let fallbackCalled = false;
  battleMediaController.mountPip({ onFallback: () => { fallbackCalled = true; } });
  battleMediaController.onBattleStart();
  global.setTimeout = origSetTimeout;

  const ytTimeout = scheduled.find(t => t.ms === YOUTUBE_API_LOAD_TIMEOUT_MS);
  assert.ok(ytTimeout, `Scheduled ${YOUTUBE_API_LOAD_TIMEOUT_MS}ms YouTube API load timeout`);
  assert.equal(YOUTUBE_API_LOAD_TIMEOUT_MS, 4000, 'Timeout is 4000ms');

  ytTimeout.fn();

  assert.equal(fallbackCalled, true, 'onFallback invoked on 4s timeout');
  assert.equal(document.getElementById('battle-video-pip-root'), null, '#battle-video-pip-root removed on timeout');
  assert.equal(lastRhythmAction, 'start', 'Procedural rhythm keeps playing after the timeout fallback');

  battleMediaController.teardown();
});

// 5. Exhausting every BATTLE_VIDEO_IDS entry removes PiP and falls back to procedural rhythm
test('Exhausting every BATTLE_VIDEO_IDS entry destroys PiP and falls back to procedural rhythm', () => {
  resetSpies();
  const createdPlayers = [];
  window.YT = {
    PlayerState: { PLAYING: 1, PAUSED: 2, ENDED: 0 },
    Player: class FakePlayer {
      constructor(_elId, cfg) {
        this.cfg = cfg;
        this.destroyed = false;
        createdPlayers.push(this);
      }
      destroy() { this.destroyed = true; }
      stopVideo() {}
    }
  };

  let fallbackCalled = false;
  battleMediaController.mountPip({ onFallback: () => { fallbackCalled = true; } });
  battleMediaController.onBattleStart();

  assert.equal(createdPlayers.length, 1, 'First video player created');
  // Fail every video ID one by one
  for (let i = 0; i < BATTLE_VIDEO_IDS.length; i++) {
    createdPlayers[createdPlayers.length - 1].cfg.events.onError({ data: 150 });
  }

  assert.equal(createdPlayers.length, BATTLE_VIDEO_IDS.length, `Tried all ${BATTLE_VIDEO_IDS.length} video IDs`);
  assert.equal(fallbackCalled, true, 'Fallback invoked after exhausting all IDs');
  assert.equal(document.getElementById('battle-video-pip-root'), null, '#battle-video-pip-root removed after exhausting all IDs');
  assert.equal(lastRhythmAction, 'start', 'Procedural rhythm plays after exhausting all video IDs');

  battleMediaController.teardown();
});

// 6. Audio arbitration: YT PLAYING stops rhythm, pausing PiP keeps music quiet, #rhythm-toggle-btn toggles active source
test('Audio arbitration prevents overlap, keeps music quiet on PiP pause, and coordinates #rhythm-toggle-btn', () => {
  resetSpies();
  let lastPlayer = null;
  let playCalls = 0;
  let pauseCalls = 0;
  let volumeHistory = [];

  window.YT = {
    PlayerState: { PLAYING: 1, PAUSED: 2, ENDED: 0 },
    Player: class FakePlayer {
      constructor(_elId, cfg) {
        this.cfg = cfg;
        this.state = 0;
        lastPlayer = this;
      }
      getPlayerState() { return this.state; }
      playVideo() { playCalls++; this.state = 1; this.cfg.events.onStateChange({ data: 1 }); }
      pauseVideo() { pauseCalls++; this.state = 2; this.cfg.events.onStateChange({ data: 2 }); }
      setVolume(v) { volumeHistory.push(v); }
      stopVideo() { this.state = 0; }
      destroy() {}
    }
  };

  // Mount PiP and start battle
  battleMediaController.mountPip();
  battleMediaController.onBattleStart();
  assert.ok(lastPlayer, 'YT.Player created');
  assert.equal(rhythmStarts, 1, 'Stand-in rhythm plays until the PiP song actually starts');

  // Simulate YT enters PLAYING
  lastPlayer.state = 1;
  lastPlayer.cfg.events.onStateChange({ data: 1 });
  assert.equal(battleMediaController.isPipPlaying(), true, 'PiP marked playing');
  assert.equal(lastRhythmAction, 'stop', 'Sound.stopBattleRhythm called when YT enters PLAYING (no overlap)');
  assert.equal(rhythmStarts, 1, 'Procedural rhythm not restarted while the song plays');

  // Hype voice volume ducking preserved in battleMediaController
  window.dispatchEvent(new CustomEvent('battle-hype-start'));
  window.dispatchEvent(new CustomEvent('battle-hype-end'));
  assert.deepEqual(volumeHistory, [BATTLE_VIDEO_DUCK_VOLUME, BATTLE_VIDEO_NORMAL_VOLUME], 'battle-hype-start/end ducks and restores volume');

  // User pauses PiP via togglePipPlayback -> music stays quiet (no procedural rhythm!)
  battleMediaController.togglePipPlayback();
  assert.equal(pauseCalls, 1, 'PiP pauseVideo called');
  assert.equal(battleMediaController.isPipPlaying(), false, 'PiP marked not playing');
  assert.equal(battleMediaController.isMusicEnabled(), false, 'Music marked disabled when user pauses PiP');
  assert.equal(rhythmStarts, 1, 'Pausing PiP does NOT start procedural rhythm');

  // Tapping #rhythm-toggle-btn resumes YouTube PiP (does NOT start procedural rhythm)
  battleMediaController.toggleMusic();
  assert.equal(playCalls, 1, 'toggleMusic resumes mounted YouTube PiP');
  assert.equal(battleMediaController.isMusicEnabled(), true, 'Music re-enabled');
  assert.equal(rhythmStarts, 1, 'Resuming mounted PiP does NOT start procedural rhythm');

  // Tapping #rhythm-toggle-btn again pauses YouTube PiP
  battleMediaController.toggleMusic();
  assert.equal(pauseCalls, 2, 'toggleMusic pauses mounted YouTube PiP');
  assert.equal(battleMediaController.isMusicEnabled(), false, 'Music disabled');
  assert.equal(rhythmStarts, 1, 'Still zero procedural rhythm overlap');

  // After teardown (no PiP mounted), toggleMusic controls procedural rhythm
  battleMediaController.teardown();
  battleMediaController.toggleMusic();
  assert.equal(battleMediaController.isMusicEnabled(), true, 'Music re-enabled without PiP');
  assert.equal(rhythmStarts, 2, 'toggleMusic starts procedural rhythm when PiP is not mounted');
});


// 6b. Autoplay blocked: the song never starts, the rhythm keeps playing, and a tap on the PiP plays it inside the gesture
test('Autoplay-blocked PiP keeps the stand-in rhythm until the kid taps play, then hands over without overlap', () => {
  resetSpies();
  let player = null;
  window.YT = {
    PlayerState: { PLAYING: 1, PAUSED: 2, ENDED: 0 },
    Player: class FakePlayer {
      constructor(_elId, cfg) { this.cfg = cfg; this.state = -1; player = this; }
      getPlayerState() { return this.state; }
      playVideo() { this.state = 1; this.cfg.events.onStateChange({ data: 1 }); }
      pauseVideo() { this.state = 2; this.cfg.events.onStateChange({ data: 2 }); }
      stopVideo() {}
      destroy() {}
    }
  };
  battleMediaController.mountPip();
  battleMediaController.onBattleStart();
  assert.equal(lastRhythmAction, 'start', 'rhythm plays while autoplay is blocked');
  assert.equal(battleMediaController.isPipPlaying(), false);
  battleMediaController.togglePipPlayback();
  assert.equal(battleMediaController.isPipPlaying(), true, 'tap starts the song');
  assert.equal(lastRhythmAction, 'stop', 'rhythm stops when the song starts');
  // Song ends before the battle does: the beat carries on.
  player.state = 0;
  player.cfg.events.onStateChange({ data: 0 });
  assert.equal(lastRhythmAction, 'start', 'rhythm resumes after the song ends');
  battleMediaController.teardown();
  assert.equal(lastRhythmAction, 'stop', 'teardown stops the rhythm');
});

// 6c. Offline: no PiP, no YouTube script, straight to the rhythm
test('Offline launch skips the YouTube PiP entirely and plays the built-in rhythm', () => {
  resetSpies();
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { ...(globalThis.navigator || {}), onLine: false }, configurable: true, writable: true });
  try {
    let fallbackCalled = false;
    battleMediaController.mountPip({ onFallback: () => { fallbackCalled = true; } });
    battleMediaController.onBattleStart();
    assert.equal(fallbackCalled, true, 'fallback callback runs so a delayed launch starts at once');
    assert.equal(document.getElementById('battle-video-pip-root'), null, 'no PiP root offline');
    assert.equal(appendedHeadScripts.length, 0, 'no YouTube script requested offline');
    assert.equal(lastRhythmAction, 'start', 'rhythm plays offline');
  } finally {
    if (desc) Object.defineProperty(globalThis, 'navigator', desc); else delete globalThis.navigator;
    battleMediaController.teardown();
  }
});

// 6d. Repeated launches while the API never loads don't stack callback wrappers
test('Repeated launches do not chain stale onYouTubeIframeAPIReady wrappers', () => {
  resetSpies();
  let foreignCalls = 0;
  window.onYouTubeIframeAPIReady = () => { foreignCalls++; };
  for (let i = 0; i < 3; i++) {
    battleMediaController.mountPip();
    battleMediaController.teardown();
  }
  battleMediaController.mountPip();
  window.onYouTubeIframeAPIReady();
  assert.equal(foreignCalls, 1, 'a foreign ready callback still runs exactly once');
  battleMediaController.teardown();
});

// 7. Victory teardown removes PiP before voicePrompts.speakBossDefeated() runs
test('concludeVictory tears down #battle-video-pip-root before voicePrompts.speakBossDefeated() runs', () => {
  resetSpies();
  const prevSearch = window.location.search;
  window.location.search = '?battleVideoDelay=0'; // start the battle timer immediately for this test
  store.initColosseumBattle('sugar_bandit', 1);
  document.body.setMockHtml(renderBattleView());

  // Override setInterval so we can tick the battle timer directly to victory
  const intervals = [];
  const origSetInterval = global.setInterval;
  global.setInterval = (fn, ms) => {
    const id = origSetInterval(() => {}, 1 << 30);
    intervals.push({ id, fn, ms });
    return id;
  };

  let pipPresentDuringVictorySpeech = null;
  const origSpeakDefeated = voicePrompts.speakBossDefeated;
  voicePrompts.speakBossDefeated = (...args) => {
    pipPresentDuringVictorySpeech = Boolean(document.getElementById('battle-video-pip-root'));
    return origSpeakDefeated?.apply?.(voicePrompts, args);
  };

  attachBattleListeners();
  assert.ok(document.getElementById('battle-video-pip-root'), 'PiP mounted during battle');

  // Find the 1s battleTimer interval and tick until victory concludes
  const oneSecIntervals = intervals.filter(i => i.ms === 1000);
  for (let tick = 0; tick < 130 && pipPresentDuringVictorySpeech === null; tick++) {
    for (const iv of oneSecIntervals) iv.fn();
  }

  global.setInterval = origSetInterval;
  voicePrompts.speakBossDefeated = origSpeakDefeated;
  window.location.search = prevSearch;

  assert.equal(pipPresentDuringVictorySpeech, false, 'PiP was torn down BEFORE voicePrompts.speakBossDefeated() ran');
  assert.equal(document.getElementById('battle-video-pip-root'), null, 'No floating PiP remains on victory modal');

  abandonBattleIfRunning();
});

// Restore Sound spies
Sound.startBattleRhythm = origStartRhythm;
Sound.stopBattleRhythm = origStopRhythm;

console.log('\n=============================================');
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================');
process.exit(failed > 0 ? 1 : 0);

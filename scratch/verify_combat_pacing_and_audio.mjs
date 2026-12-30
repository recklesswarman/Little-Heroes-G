import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Install a real EventTarget dispatcher on window before importing sfx/voiceService
// so companion-speech-start / companion-speech-end listeners fire genuinely.
{
  const listeners = new Map();
  globalThis.window.addEventListener = (type, fn) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
  };
  globalThis.window.removeEventListener = (type, fn) => {
    listeners.get(type)?.delete(fn);
  };
  globalThis.window.dispatchEvent = (evt) => {
    const type = evt?.type;
    if (!type || !listeners.has(type)) return true;
    for (const fn of [...listeners.get(type)]) {
      fn(evt);
    }
    return true;
  };
}

const { store } = await import('../src/state/store.js');
const { Sound } = await import('../src/audio/sfx.js');
const { voicePrompts } = await import('../src/utils/voicePrompts.js');
const { speakCompanion } = await import('../src/services/voiceService.js');

let passed = 0;
let failed = 0;

function check(cond, msg) {
  if (cond) {
    console.log(`  ✅ PASS: ${msg}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${msg}`);
    failed++;
  }
}

console.log('\n🧪 Running battle sound mix checks...\n');

// =========================================================================
// 3. R3 AUDIO BUS HIERARCHY, COMPRESSOR, LOWERED GAINS, DEBOUNCE & DUCKING
// =========================================================================
console.log('\n--- 3. Testing R3 Audio Normalization, Compressor, Debounce & Voice Ducking ---');
{
  const mix = Sound.getAudioMixConfig();
  check(mix.buses.master === 0.85, `Master bus target is 0.85 (got ${mix.buses.master})`);
  check(mix.buses.bgm === 0.35 && mix.buses.bgmDucked === 0.10, 'BGM bus target 0.35 and ducks to 0.10');
  check(mix.buses.battleSfx === 0.55 && mix.buses.battleSfxDucked === 0.25, 'Battle SFX bus target 0.55 and ducks to 0.25');
  check(mix.buses.voice === 0.95, 'Voice bus target is 0.95 (highest priority)');
  check(mix.compressor.threshold === -12 && mix.compressor.ratio === 10, 'Master DynamicsCompressorNode configured (-12 dB, ratio 10)');
  check(mix.battleSfxGains.laser <= 0.08, `laser gain lowered to <= 0.08 (got ${mix.battleSfxGains.laser})`);
  check(mix.battleSfxGains.hit <= 0.14, `hit gain lowered to <= 0.14 (got ${mix.battleSfxGains.hit})`);
  check(mix.battleSfxGains.shieldShatter <= 0.07, `shieldShatter gain lowered to <= 0.07 (got ${mix.battleSfxGains.shieldShatter})`);
  check(mix.rhythmGains.kick <= 0.18 && mix.rhythmGains.bass <= 0.09, 'Battle rhythm gains lowered (kick <= 0.18, bass <= 0.09)');
  check(mix.debouncesMs.laser >= 100 && mix.debouncesMs.hit >= 100, 'Rapid battle SFX debounces >= 100ms');

  // Install Spy Web Audio Context to verify real node wiring & ducking
  const created = { contexts: [], gains: [], compressors: [], filters: [], oscillators: [], bufferSources: [] };
  function makeParam(initial = 1) {
    return {
      value: initial,
      history: [],
      setValueAtTime(v, t) { this.value = v; this.history.push({ op: 'set', v, t }); },
      linearRampToValueAtTime(v, t) { this.value = v; this.history.push({ op: 'linear', v, t }); },
      exponentialRampToValueAtTime(v, t) { this.value = v; this.history.push({ op: 'exp', v, t }); },
      cancelScheduledValues() {}
    };
  }
  class SpyAudioContext {
    constructor(opts = {}) {
      this.currentTime = 1.0;
      this.sampleRate = opts.sampleRate || 44100;
      this.state = 'running';
      this.destination = { id: 'ctx.destination' };
      created.contexts.push(this);
    }
    resume() { return Promise.resolve(); }
    createBuffer(channels, length, sampleRate) {
      return { numberOfChannels: channels, length, sampleRate, copyToChannel() {} };
    }
    createBufferSource() {
      const node = {
        type: 'AudioBufferSourceNode',
        buffer: null,
        playbackRate: makeParam(1),
        detune: makeParam(0),
        connectedTo: [],
        connect(dest) { this.connectedTo.push(dest); return dest; },
        start() {},
        stop() {},
        disconnect() {}
      };
      created.bufferSources.push(node);
      return node;
    }
    createGain() {
      const node = {
        type: 'GainNode',
        gain: makeParam(1),
        connectedTo: [],
        connect(dest) { this.connectedTo.push(dest); return dest; }
      };
      created.gains.push(node);
      return node;
    }
    createDynamicsCompressor() {
      const node = {
        type: 'DynamicsCompressorNode',
        threshold: makeParam(-24),
        knee: makeParam(30),
        ratio: makeParam(12),
        attack: makeParam(0.003),
        release: makeParam(0.25),
        connectedTo: [],
        connect(dest) { this.connectedTo.push(dest); return dest; }
      };
      created.compressors.push(node);
      return node;
    }
    createBiquadFilter() {
      const node = {
        type: 'lowpass',
        frequency: makeParam(1000),
        Q: makeParam(1),
        connectedTo: [],
        connect(dest) { this.connectedTo.push(dest); return dest; }
      };
      created.filters.push(node);
      return node;
    }
    createOscillator() {
      const node = {
        type: 'sine',
        frequency: makeParam(440),
        connectedTo: [],
        connect(dest) { this.connectedTo.push(dest); return dest; },
        start() {},
        stop() {}
      };
      created.oscillators.push(node);
      return node;
    }
  }

  window.AudioContext = SpyAudioContext;
  Sound.setMute(false);

  // Wait past the 120ms laser debounce from earlier battle simulation pointerdown
  await new Promise(r => setTimeout(r, 150));

  // Trigger laser twice in < 5ms — debounce must allow only 1 oscillator!
  Sound.laser();
  const oscAfterFirst = created.oscillators.length;
  Sound.laser();
  const oscAfterSecond = created.oscillators.length;
  check(oscAfterFirst === 1 && oscAfterSecond === 1, 'Sound.laser() 120ms debounce blocks rapid duplicate trigger');
  check(created.compressors.length === 1, 'Master DynamicsCompressorNode created and wired in AudioContext');
  check(created.filters.some(f => f.type === 'lowpass'), 'Sound.laser() routes through lowpass filter to soften sawtooth');

  // Verify live bus values and speech ducking
  const liveMixBefore = Sound.getAudioMixConfig();
  check(liveMixBefore.liveBusValues?.hasCompressor === true, 'Live AudioContext confirms masterCompressor active');
  check(Math.abs(liveMixBefore.liveBusValues?.bgm - 0.35) < 0.001, 'Live bgmGain starts at 0.35');
  check(Math.abs(liveMixBefore.liveBusValues?.battleSfx - 0.55) < 0.001, 'Live battleSfxGain starts at 0.55');

  Sound.setBattleSpeechDucking(true);
  const liveDucked = Sound.getAudioMixConfig();
  check(liveDucked.isSpeechDucked === true, 'Speech ducking active');
  check(Math.abs(liveDucked.liveBusValues?.bgm - 0.10) < 0.001, 'bgmGain smoothly ducked to 0.10 during speech');
  check(Math.abs(liveDucked.liveBusValues?.battleSfx - 0.25) < 0.001, 'battleSfxGain smoothly ducked to 0.25 during speech');

  Sound.setBattleSpeechDucking(false);
  const liveRestored = Sound.getAudioMixConfig();
  check(Math.abs(liveRestored.liveBusValues?.bgm - 0.35) < 0.001, 'bgmGain restores to 0.35 after speech ends');
  check(Math.abs(liveRestored.liveBusValues?.battleSfx - 0.55) < 0.001, 'battleSfxGain restores to 0.55 after speech ends');

  // 3B. Regression: Dual-AudioContext protection & shared Sound.getAudioContext() via voiceService PCM TTS
  const contextsBeforeVoice = created.contexts.length;
  const foreignCtx = new SpyAudioContext({ sampleRate: 24000 });
  Sound.getVoiceGainNode(foreignCtx);
  window.dispatchEvent(new CustomEvent('companion-speech-start'));
  const duckedAfterForeign = Sound.getAudioMixConfig();
  check(
    Math.abs(duckedAfterForeign.liveBusValues?.bgm - 0.10) < 0.001 &&
    Math.abs(duckedAfterForeign.liveBusValues?.battleSfx - 0.25) < 0.001,
    'Foreign AudioContext passed to getVoiceGainNode() never clobbers primary speech ducking buses'
  );
  window.dispatchEvent(new CustomEvent('companion-speech-end'));

  // Test voiceService speakCompanion reuses Sound.getAudioContext() without creating a second AudioContext
  const countBeforeVoice = created.contexts.length;
  store.state.parentSettings.voicePromptsEnabled = true;
  await new Promise((resolve) => {
    speakCompanion('Scrub time', 1, () => resolve());
    setTimeout(resolve, 30);
  });
  check(
    created.contexts.length === countBeforeVoice,
    `voiceService speakCompanion shares Sound.getAudioContext() without creating a second AudioContext (${countBeforeVoice} -> ${created.contexts.length})`
  );

  // 3C. Regression: Sound.speedUpBattleRhythm(true) uses 211ms (142 BPM) and preserves speech ducking
  const rhythmDelays = [];
  const origSetIntAudio = global.setInterval;
  const origClrIntAudio = global.clearInterval;
  global.setInterval = (fn, delay) => {
    rhythmDelays.push(delay);
    return origSetIntAudio(() => {}, 1 << 30);
  };
  global.clearInterval = (id) => origClrIntAudio(id);
  try {
    Sound.startBattleRhythm();
    window.dispatchEvent(new CustomEvent('companion-speech-start'));
    Sound.speedUpBattleRhythm(true);
    const mixDuringFastSpeech = Sound.getAudioMixConfig();
    check(rhythmDelays.includes(254) && rhythmDelays.includes(211), `Sound.speedUpBattleRhythm(true) accelerates interval from 254ms (118 BPM) to 211ms (142 BPM) (delays=${JSON.stringify(rhythmDelays)})`);
    check(
      mixDuringFastSpeech.isSpeechDucked === true &&
      Math.abs(mixDuringFastSpeech.liveBusValues?.bgm - 0.10) < 0.001,
      'Sound.speedUpBattleRhythm(true) preserves active speech ducking'
    );
    window.dispatchEvent(new CustomEvent('companion-speech-end'));
    Sound.stopBattleRhythm();
  } finally {
    global.setInterval = origSetIntAudio;
    global.clearInterval = origClrIntAudio;
  }

  // 3D. Regression: Debounce >= 100ms on bossLunge, bossSplat, shieldDeflect
  for (const [fnName, label] of [['bossLunge', '120ms'], ['bossSplat', '100ms'], ['shieldDeflect', '100ms']]) {
    const before = created.oscillators.length;
    for (let k = 0; k < 8; k++) Sound[fnName]();
    const delta = created.oscillators.length - before;
    check(delta === 1, `Sound.${fnName}() ${label} debounce limits 8 rapid calls to 1 oscillator (got ${delta})`);
  }

  // 3E. Regression: Sound.levelUp() and Sound.pop() route through uiSfxGain -> masterCompressor (0 ctx.destination bypasses)
  const mainCtx = Sound.getAudioContext();
  const gainsBeforeUi = created.gains.length;
  Sound.pop();
  Sound.levelUp();
  const newUiGains = created.gains.slice(gainsBeforeUi);
  const directDestBypass = newUiGains.filter(g => g.connectedTo.includes(mainCtx.destination));
  check(newUiGains.length >= 8 && directDestBypass.length === 0, `Sound.pop() and Sound.levelUp() route through uiSfxGain -> masterCompressor with 0 direct ctx.destination bypasses (bypasses=${directDestBypass.length})`);

  // 3F. Regression: Sound.toggleMute() zeros masterGain immediately and restores 0.85 on unmute
  const mutedState = Sound.toggleMute();
  const mixMuted = Sound.getAudioMixConfig();
  check(mutedState === true && mixMuted.liveBusValues?.master === 0, `Sound.toggleMute() zeros masterGain (master=${mixMuted.liveBusValues?.master})`);
  const unmutedState = Sound.toggleMute();
  const mixUnmuted = Sound.getAudioMixConfig();
  check(unmutedState === false && Math.abs(mixUnmuted.liveBusValues?.master - 0.85) < 0.001, `Sound.toggleMute() restores masterGain to 0.85 (master=${mixUnmuted.liveBusValues?.master})`);
}

console.log(`\n=============================================`);
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================\n`);
process.exit(failed > 0 ? 1 : 0);

import './setup_mock_env.js';
import { sensorPermissionService } from '../src/services/sensorPermissionService.js';
import { recordAndTranscribe, resetLocalAiStatusCache } from '../src/services/localVoiceService.js';
import { listenWithBrowserSpeech } from '../src/services/readAlongService.js';
import {
  renderReadAlongPanel,
  attachReadAlongPanel,
  stopReadAlong
} from '../src/views/readAlongPanel.js';
import {
  renderParentPortalView,
  attachParentPortalListeners,
  setActiveAdminTab
} from '../src/views/ParentPortalView.js';
import { brushAudioAnalyzer } from '../src/audio/brushAudioAnalyzer.js';
import { store } from '../src/state/store.js';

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

function setMediaDevices(md) {
  if (!globalThis.navigator) globalThis.navigator = {};
  globalThis.navigator.mediaDevices = md;
}

function setPermissions(perms) {
  if (!globalThis.navigator) globalThis.navigator = {};
  globalThis.navigator.permissions = perms;
}

function makeAudioStream() {
  const aTrack = { stop: () => { aTrack.readyState = 'ended'; }, readyState: 'live', kind: 'audio' };
  return {
    active: true,
    getTracks: () => [aTrack],
    getAudioTracks: () => [aTrack],
    getVideoTracks: () => []
  };
}

const origMediaDevices = globalThis.navigator?.mediaDevices;
const origPermissions = globalThis.navigator?.permissions;
const origSpeechRec = globalThis.window?.SpeechRecognition;
const origWebkitSpeechRec = globalThis.window?.webkitSpeechRecognition;
const origMediaRecorder = globalThis.MediaRecorder;
const origFetch = globalThis.fetch;

console.log('\n🧪 Running Microphone Helper & Inline Permission Primers Suite...\n');

try {
  // =========================================================================
  // 1. sensorPermissionService.requestMicrophone
  // =========================================================================
  console.log('--- 1. Testing sensorPermissionService.requestMicrophone ---');
  {
    sensorPermissionService.resetCache();
    setMediaDevices(undefined);
    setPermissions(undefined);

    const unsupported = await sensorPermissionService.requestMicrophone();
    check(
      unsupported.stream === null &&
      unsupported.classification?.kind === 'unsupported' &&
      sensorPermissionService.getCachedState('microphone') === 'unsupported',
      'requestMicrophone returns unsupported classification when mediaDevices is absent'
    );

    sensorPermissionService.resetCache();
    setMediaDevices({
      getUserMedia: async () => makeAudioStream()
    });
    const granted = await sensorPermissionService.requestMicrophone({ audio: true }, 'Microphone');
    check(
      Boolean(granted.stream) &&
      granted.error === null &&
      granted.classification === null &&
      sensorPermissionService.getCachedState('microphone') === 'granted',
      'requestMicrophone records granted state and returns stream on success'
    );

    sensorPermissionService.resetCache();
    setMediaDevices({
      getUserMedia: async () => {
        const err = new Error('Permission denied');
        err.name = 'NotAllowedError';
        throw err;
      }
    });
    const denied = await sensorPermissionService.requestMicrophone({ audio: true }, 'Microphone');
    check(
      denied.stream === null &&
      denied.classification?.kind === 'denied' &&
      denied.classification.steps.length === 2 &&
      denied.classification.steps[0].includes('microphone') &&
      sensorPermissionService.getCachedState('microphone') === 'denied',
      'requestMicrophone classifies NotAllowedError as denied, provides unlock steps, and records denial'
    );

    sensorPermissionService.resetCache();
    setMediaDevices({
      getUserMedia: async () => {
        const err = new Error('Device not found');
        err.name = 'NotFoundError';
        throw err;
      }
    });
    const notFound = await sensorPermissionService.requestMicrophone({ audio: true }, 'Microphone');
    check(
      notFound.stream === null && notFound.classification?.kind === 'not_found',
      'requestMicrophone classifies NotFoundError as not_found'
    );

    sensorPermissionService.resetCache();
    setMediaDevices({
      getUserMedia: async () => {
        const err = new Error('Busy');
        err.name = 'NotReadableError';
        throw err;
      }
    });
    const busy = await sensorPermissionService.requestMicrophone({ audio: true }, 'Microphone');
    check(
      busy.stream === null && busy.classification?.kind === 'busy',
      'requestMicrophone classifies NotReadableError as busy'
    );

    const copyText = [unsupported, denied, notFound, busy]
      .map((r) => `${r.classification?.title} ${r.classification?.message} ${(r.classification?.steps || []).join(' ')}`)
      .join(' ');
    check(
      !copyText.includes('NotAllowedError') &&
      !copyText.includes('NotFoundError') &&
      !copyText.includes('NotReadableError') &&
      !copyText.includes('service-not-allowed'),
      'requestMicrophone copy never exposes raw DOMException names'
    );
  }

  // =========================================================================
  // 2. localVoiceService.recordAndTranscribe structured permission failures
  // =========================================================================
  console.log('\n--- 2. Testing localVoiceService.recordAndTranscribe structured denials ---');
  {
    sensorPermissionService.resetCache();
    globalThis.MediaRecorder = class MockMediaRecorder {
      static isTypeSupported() { return true; }
      start() {}
      stop() {}
    };
    setMediaDevices({
      getUserMedia: async () => {
        const err = new Error('User denied');
        err.name = 'NotAllowedError';
        throw err;
      }
    });

    const deniedRec = recordAndTranscribe({ maxMs: 1000, fast: true });
    const deniedOutcome = await deniedRec.result;
    check(
      deniedOutcome !== null &&
      typeof deniedOutcome === 'object' &&
      deniedOutcome.classification?.kind === 'denied' &&
      sensorPermissionService.getCachedState('microphone') === 'denied',
      'recordAndTranscribe exposes structured denied classification instead of null on NotAllowedError'
    );

    sensorPermissionService.resetCache();
    globalThis.MediaRecorder = undefined;
    const noRecorder = recordAndTranscribe({ maxMs: 1000, fast: true });
    const noRecorderOutcome = await noRecorder.result;
    check(
      noRecorderOutcome !== null &&
      typeof noRecorderOutcome === 'object' &&
      noRecorderOutcome.classification?.kind === 'unsupported',
      'recordAndTranscribe exposes structured unsupported classification when MediaRecorder is absent'
    );
    globalThis.MediaRecorder = origMediaRecorder;
  }

  // =========================================================================
  // 3. readAlongService.listenWithBrowserSpeech structured error metadata
  // =========================================================================
  console.log('\n--- 3. Testing readAlongService.listenWithBrowserSpeech error classification ---');
  {
    for (const [errCode, expectedKind, expectedState] of [
      ['not-allowed', 'denied', 'denied'],
      ['service-not-allowed', 'denied', 'denied'],
      ['audio-capture', 'not_found', 'prompt']
    ]) {
      sensorPermissionService.resetCache();
      setMediaDevices({ getUserMedia: async () => makeAudioStream() });
      globalThis.window.SpeechRecognition = class MockErrorSpeechRec {
        start() {
          queueMicrotask(() => {
            this.onerror?.({ error: errCode });
            this.onend?.();
          });
        }
        stop() {}
      };
      const handle = listenWithBrowserSpeech({ maxMs: 1000 });
      const out = await handle.result;
      check(
        out !== null &&
        typeof out === 'object' &&
        out.classification?.kind === expectedKind &&
        sensorPermissionService.getCachedState('microphone') === expectedState,
        `listenWithBrowserSpeech classifies "${errCode}" as ${expectedKind} (cached state=${expectedState})`
      );
    }

    // no-speech continues to resolve to ''
    sensorPermissionService.resetCache();
    globalThis.window.SpeechRecognition = class MockNoSpeechRec {
      start() {
        queueMicrotask(() => {
          this.onerror?.({ error: 'no-speech' });
          this.onend?.();
        });
      }
      stop() {}
    };
    const silentOut = await listenWithBrowserSpeech({ maxMs: 1000 }).result;
    check(silentOut === '', 'listenWithBrowserSpeech still resolves "" on no-speech');
  }

  // =========================================================================
  // 4. readAlongPanel.js: Primer, Denial without fallback prompt, Tap Mode, Granted 1-tap
  // =========================================================================
  console.log('\n--- 4. Testing readAlongPanel inline primer, denial recovery, and granted bypass ---');
  {
    sensorPermissionService.resetCache();
    resetLocalAiStatusCache();

    let gumCalls = 0;
    let speechStarts = 0;

    // Mock Pi STT available so local capture runs first
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ tts: false, stt: true })
    });
    globalThis.MediaRecorder = class MockMediaRecorder {
      static isTypeSupported() { return true; }
      start() {}
      stop() {}
    };
    setPermissions({ query: async () => ({ state: 'prompt' }) });
    setMediaDevices({
      getUserMedia: async () => {
        gumCalls++;
        const err = new Error('Denied');
        err.name = 'NotAllowedError';
        throw err;
      }
    });
    globalThis.window.SpeechRecognition = class MockSpeechRec {
      start() {
        speechStarts++;
        queueMicrotask(() => {
          this.onresult?.({ results: [[{ transcript: 'The green dino jumps high' }]] });
          this.onend?.();
        });
      }
      stop() {}
    };

    const challenge = { sentence: 'The green dino jumps high!' };
    document.body.setMockHtml(renderReadAlongPanel(challenge, 'easy'));
    attachReadAlongPanel({ challenge, difficulty: 'easy' });
    await new Promise((r) => setTimeout(r, 20));

    // Tap Read it! when state is prompt -> inline primer appears with ZERO browser prompts
    document.getElementById('ra-record').click();
    await new Promise((r) => setTimeout(r, 20));

    const primerSlotHtml = document.getElementById('ra-permission-slot')?.innerHTML || '';
    check(
      gumCalls === 0 && speechStarts === 0,
      `Tapping Read it! in prompt state triggers zero browser mic prompts (gum=${gumCalls}, speech=${speechStarts})`
    );
    check(
      primerSlotHtml.includes('Let Rex Hear You Read!') &&
      primerSlotHtml.includes('Allow Microphone') &&
      primerSlotHtml.includes('Tap words instead') &&
      !document.getElementById('ra-permission-slot').classList.contains('hidden'),
      'Read-Along renders inline PermissionPrimerCard with Allow Microphone and Tap words instead'
    );

    // Click Allow Microphone -> local Pi STT capture gets NotAllowedError
    // Must show recovery card with unlock steps and MUST NOT fall back to SpeechRecognition
    document.getElementById('ra-permission-allow-btn').click();
    await new Promise((r) => setTimeout(r, 30));

    const deniedSlotHtml = document.getElementById('ra-permission-slot')?.innerHTML || '';
    check(gumCalls === 1, `Allow Microphone calls getUserMedia once (got ${gumCalls})`);
    check(speechStarts === 0, `Local mic denial does NOT fall back to unprimed SpeechRecognition (got ${speechStarts})`);
    check(
      deniedSlotHtml.includes('Microphone Access Is Blocked') &&
      deniedSlotHtml.includes('browser bar') &&
      deniedSlotHtml.includes('Try Again') &&
      deniedSlotHtml.includes('Tap words instead') &&
      !deniedSlotHtml.includes('NotAllowedError') &&
      !deniedSlotHtml.includes('ears are resting'),
      'Denied state displays classified unlock steps, Try Again, and Tap words instead without misleading copy'
    );

    // Click Tap words instead -> enters tap mode cleanly
    document.getElementById('ra-permission-tap-btn').click();
    await new Promise((r) => setTimeout(r, 15));
    check(
      document.getElementById('ra-permission-slot').classList.contains('hidden') &&
      document.getElementById('ra-record-label').textContent === 'Start over' &&
      document.getElementById('ra-status').textContent.includes('Tap each word'),
      'Tap words instead hides permission card and enters tap mode cleanly'
    );
    stopReadAlong();

    // Returning family with granted state bypasses primer and starts listening in 1 tap
    sensorPermissionService.resetCache();
    resetLocalAiStatusCache();
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ tts: false, stt: false })
    });
    setPermissions({ query: async () => ({ state: 'granted' }) });
    speechStarts = 0;

    document.body.setMockHtml(renderReadAlongPanel(challenge, 'easy'));
    attachReadAlongPanel({ challenge, difficulty: 'easy' });
    await new Promise((r) => setTimeout(r, 20));

    document.getElementById('ra-record').click();
    await new Promise((r) => setTimeout(r, 30));
    check(
      speechStarts === 1 &&
      document.getElementById('ra-permission-slot').classList.contains('hidden'),
      'Returning granted family bypasses Read-Along primer card and starts listening in one tap'
    );
    stopReadAlong();
  }

  // =========================================================================
  // 5. ParentPortalView.js: Studio compact primer, rec.onerror recovery, Type idea instead, Granted bypass
  // =========================================================================
  console.log('\n--- 5. Testing ParentPortalView studio voice primer, error recovery, and granted bypass ---');
  {
    sensorPermissionService.resetCache();
    let studioSpeechStarts = 0;
    let shouldDenyStudioSpeech = true;

    setMediaDevices({ getUserMedia: async () => makeAudioStream() });
    setPermissions({ query: async () => ({ state: 'prompt' }) });
    globalThis.window.SpeechRecognition = class MockStudioSpeechRec {
      start() {
        studioSpeechStarts++;
        queueMicrotask(() => {
          if (shouldDenyStudioSpeech) {
            this.onerror?.({ error: 'not-allowed' });
            this.onend?.();
          } else {
            this.onstart?.();
            this.onresult?.({ results: [[{ transcript: 'Laser Dino Jetpacks' }]] });
            this.onend?.();
          }
        });
      }
      stop() {}
    };

    const rerenderStudio = () => {
      setActiveAdminTab('studio');
      document.body.setMockHtml(renderParentPortalView());
      attachParentPortalListeners();
    };
    const origNotify = store.notify.bind(store);
    store.notify = () => {
      origNotify();
      rerenderStudio();
    };

    rerenderStudio();
    const micBtn = document.getElementById('studio-voice-mic-btn');
    check(Boolean(micBtn), 'Parent Portal Studio renders #studio-voice-mic-btn');

    // Click Voice when prompt -> compact primer renders, zero SpeechRecognition.start() calls
    micBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    const primerCard = document.getElementById('studio-voice-permission-card');
    check(
      studioSpeechStarts === 0 && Boolean(primerCard),
      `Clicking studio Voice in prompt state shows compact primer with zero SpeechRecognition starts (got ${studioSpeechStarts})`
    );
    const primerHtml = document.body.innerHTML || '';
    check(
      primerHtml.includes('Allow Microphone') && primerHtml.includes('Type idea instead'),
      'Studio primer card renders Allow Microphone and Type idea instead actions'
    );

    // Click Allow Microphone -> SpeechRecognition fires not-allowed -> compact recovery card renders
    document.getElementById('studio-voice-allow-btn').click();
    await new Promise((r) => setTimeout(r, 30));
    const recoveryCard = document.getElementById('studio-voice-permission-card');
    const recoveryHtml = document.body.innerHTML || '';
    check(
      studioSpeechStarts === 1 &&
      Boolean(recoveryCard) &&
      recoveryHtml.includes('Microphone Access Is Blocked') &&
      recoveryHtml.includes('browser bar') &&
      recoveryHtml.includes('Try Again') &&
      recoveryHtml.includes('Type idea instead') &&
      !recoveryHtml.includes('not-allowed') &&
      !recoveryHtml.includes('NotAllowedError'),
      'Studio rec.onerror denial renders compact recovery card with unlock steps, Try Again, and Type idea instead'
    );

    // Click Type idea instead -> closes card and focuses #studio-ai-prompt
    let promptFocused = false;
    const origGetById = document.getElementById.bind(document);
    document.getElementById = (id) => {
      const el = origGetById(id);
      if (id === 'studio-ai-prompt' && el) {
        el.focus = () => { promptFocused = true; };
      }
      return el;
    };
    document.getElementById('studio-voice-type-btn').click();
    await new Promise((r) => setTimeout(r, 15));
    document.getElementById = origGetById;
    check(
      !document.getElementById('studio-voice-permission-card') && promptFocused,
      'Type idea instead closes studio permission card and focuses #studio-ai-prompt'
    );

    // Returning granted user bypasses primer and starts dictation immediately
    sensorPermissionService.resetCache();
    setPermissions({ query: async () => ({ state: 'granted' }) });
    shouldDenyStudioSpeech = false;
    studioSpeechStarts = 0;
    rerenderStudio();
    document.getElementById('studio-voice-mic-btn').click();
    await new Promise((r) => setTimeout(r, 30));
    check(
      studioSpeechStarts === 1 && !document.getElementById('studio-voice-permission-card'),
      'Returning granted parent bypasses studio primer and starts dictation in one tap'
    );

    store.notify = origNotify;
  }

  // =========================================================================
  // 6. brushAudioAnalyzer fallback routes through requestMicrophone
  // =========================================================================
  console.log('\n--- 6. Testing brushAudioAnalyzer fallback updates shared microphone state ---');
  {
    sensorPermissionService.resetCache();
    setMediaDevices({
      getUserMedia: async () => {
        const err = new Error('Denied');
        err.name = 'NotAllowedError';
        throw err;
      }
    });
    const ok = await brushAudioAnalyzer.startListening(() => {}, null);
    check(
      ok === false && sensorPermissionService.getCachedState('microphone') === 'denied',
      'brushAudioAnalyzer fallback records denied state via sensorPermissionService.requestMicrophone'
    );

    sensorPermissionService.resetCache();
    const origAudioCtx = globalThis.window.AudioContext;
    globalThis.window.AudioContext = undefined;
    setMediaDevices({
      getUserMedia: async () => makeAudioStream()
    });
    await brushAudioAnalyzer.startListening(() => {}, null);
    check(
      sensorPermissionService.getCachedState('microphone') === 'granted',
      'brushAudioAnalyzer fallback records granted state via sensorPermissionService.requestMicrophone'
    );
    brushAudioAnalyzer.stopListening();
    globalThis.window.AudioContext = origAudioCtx;
  }
} finally {
  setMediaDevices(origMediaDevices);
  setPermissions(origPermissions);
  if (globalThis.window) {
    globalThis.window.SpeechRecognition = origSpeechRec;
    globalThis.window.webkitSpeechRecognition = origWebkitSpeechRec;
  }
  globalThis.MediaRecorder = origMediaRecorder;
  globalThis.fetch = origFetch;
  sensorPermissionService.resetCache();
}

console.log(`\n🏁 Microphone Permission Primers Suite: ${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);

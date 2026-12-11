import './setup_mock_env.js';
import {
  sensorPermissionService,
  classifySensorError,
  getBrowserUnlockSteps
} from '../src/services/sensorPermissionService.js';
import { renderPermissionPrimerCard } from '../src/components/PermissionPrimerCard.js';
import {
  renderBattleView,
  attachBattleListeners,
  quitBattle,
  abandonBattleIfRunning,
  getBattleTelemetryState
} from '../src/views/BattleView.js';
import { chorePhotoProofModal } from '../src/components/ChorePhotoProofModal.js';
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

const origMediaDevices = globalThis.navigator?.mediaDevices;
const origPermissions = globalThis.navigator?.permissions;
const origSpeechRec = globalThis.window?.SpeechRecognition;
const origWebkitSpeechRec = globalThis.window?.webkitSpeechRecognition;

function setMediaDevices(md) {
  if (!globalThis.navigator) globalThis.navigator = {};
  globalThis.navigator.mediaDevices = md;
}

function setPermissions(perms) {
  if (!globalThis.navigator) globalThis.navigator = {};
  globalThis.navigator.permissions = perms;
}

function makeMockStream({ video = true, audio = false } = {}) {
  const vTrack = { stop: () => { vTrack.readyState = 'ended'; }, readyState: 'live', kind: 'video' };
  const aTrack = { stop: () => { aTrack.readyState = 'ended'; }, readyState: 'live', kind: 'audio' };
  const tracks = [];
  if (video) tracks.push(vTrack);
  if (audio) tracks.push(aTrack);
  return {
    active: true,
    getTracks: () => tracks,
    getVideoTracks: () => (video ? [vTrack] : []),
    getAudioTracks: () => (audio ? [aTrack] : [])
  };
}

console.log('\n🧪 Running Shared Sensor Permission Service & Pre-Flight Primers Suite...\n');

try {
  // =========================================================================
  // 1. sensorPermissionService: queryPermission & safe fallback + error classification
  // =========================================================================
  console.log('--- 1. Testing sensorPermissionService querying and error classification ---');
  {
    sensorPermissionService.resetCache();

    // Unsupported when mediaDevices absent
    setMediaDevices(undefined);
    setPermissions(undefined);
    check((await sensorPermissionService.queryPermission('camera')) === 'unsupported', 'Missing mediaDevices reports unsupported');

    // Safe fallback when navigator.permissions is omitted (e.g. Safari)
    setMediaDevices({ getUserMedia: async () => makeMockStream() });
    setPermissions(undefined);
    sensorPermissionService.resetCache();
    check((await sensorPermissionService.queryPermission('camera')) === 'prompt', 'Missing navigator.permissions safely falls back to prompt on first run');

    // Recording grant allows returning Safari users to skip primer
    sensorPermissionService.recordGrant('camera');
    check((await sensorPermissionService.queryPermission('camera')) === 'granted', 'Cached grant reports granted when navigator.permissions is omitted');

    // Live navigator.permissions.query takes precedence over stale cache
    setPermissions({
      query: async ({ name }) => ({ state: name === 'camera' ? 'denied' : 'prompt' })
    });
    const perms = await sensorPermissionService.queryPermissions();
    check(perms.camera === 'denied' && perms.microphone === 'prompt', 'navigator.permissions.query returns live camera=denied and microphone=prompt');

    // Throwing navigator.permissions.query (Firefox/Safari descriptor rejection) falls back safely
    sensorPermissionService.resetCache();
    setPermissions({
      query: async () => { throw new TypeError('Unsupported permission descriptor'); }
    });
    check((await sensorPermissionService.queryPermission('camera')) === 'prompt', 'Throwing permissions.query safely falls back to prompt');

    // Error classification for getUserMedia & SpeechRecognition
    const deniedErr = classifySensorError({ name: 'NotAllowedError', message: 'Permission denied' }, 'Camera');
    const speechDenied = classifySensorError('not-allowed', 'Microphone');
    const notFoundErr = classifySensorError({ name: 'NotFoundError' }, 'Camera');
    const busyErr = classifySensorError({ name: 'NotReadableError' }, 'Camera');
    const unsupportedErr = classifySensorError({ name: 'Unsupported' }, 'Camera');

    check(deniedErr.kind === 'denied' && deniedErr.steps.length === 2, 'NotAllowedError classifies as denied with 2-step unlock guidance');
    check(speechDenied.kind === 'denied', 'SpeechRecognition "not-allowed" classifies as denied');
    check(notFoundErr.kind === 'not_found', 'NotFoundError classifies as not_found');
    check(busyErr.kind === 'busy', 'NotReadableError classifies as busy');
    check(unsupportedErr.kind === 'unsupported' && unsupportedErr.canRetry === false, 'Unsupported classifies as unsupported with canRetry=false');

    // Guardrail: No raw DOMException error names leak into copy
    const allCopy = [deniedErr, speechDenied, notFoundErr, busyErr, unsupportedErr]
      .map((c) => `${c.title} ${c.message} ${(c.steps || []).join(' ')}`)
      .join(' ');
    check(
      !/NotAllowedError|NotFoundError|NotReadableError|PermissionDeniedError|OverconstrainedError/.test(allCopy),
      'Permission copy is kid-friendly and free of raw error names'
    );

    const steps = getBrowserUnlockSteps('Camera');
    check(steps.length === 2 && steps[0].includes('browser bar') && steps[1].includes('Allow'), 'getBrowserUnlockSteps returns concise 2-step unlock copy');

    const cardHtml = renderPermissionPrimerCard({
      mode: 'denied',
      title: deniedErr.title,
      steps: deniedErr.steps,
      primaryAction: { id: 'p-btn', label: 'Browse Photos', icon: 'photo_library' },
      secondaryAction: { id: 's-btn', label: 'Try Camera Again', icon: 'refresh' }
    });
    check(
      cardHtml.includes('Camera Access Is Blocked') && cardHtml.includes('Browse Photos') && cardHtml.includes('Try Camera Again'),
      'PermissionPrimerCard renders heading, steps, primary CTA, and secondary CTA'
    );
  }

  // =========================================================================
  // 2. Toothbrush Battle: Fresh-browser primer, paused timer, zero prompts, clean exit
  // =========================================================================
  console.log('\n--- 2. Testing Toothbrush Battle Fresh-Browser Pre-Flight & Clean Exit ---');
  {
    sensorPermissionService.resetCache();
    let gumCalls = 0;
    let speechStartCalls = 0;

    setPermissions({ query: async () => ({ state: 'prompt' }) });
    setMediaDevices({
      getUserMedia: async () => {
        gumCalls++;
        return makeMockStream({ video: true, audio: true });
      }
    });
    globalThis.window.SpeechRecognition = class MockSpeechRec {
      start() { speechStartCalls++; }
      stop() {}
      abort() {}
    };

    store.state.activeView = 'battle';
    store.state.previousView = 'dashboard';
    store.state.hygieneReminders = {};
    store.state.parentSettings.arBattleDuration = 120;
    store.initColosseumBattle('sugar_bandit', 120);

    document.body.setMockHtml(renderBattleView());
    attachBattleListeners();
    await new Promise((r) => setTimeout(r, 25));

    const telem = getBattleTelemetryState();
    const overlay = document.getElementById('battle-preflight-overlay');
    const enableBtn = document.getElementById('battle-preflight-enable-btn');
    const fallbackBtn = document.getElementById('battle-preflight-fallback-btn');

    check(telem.isAwaitingPreflight === true && telem.isBattleRunning === false, 'Fresh browser pauses timer and waits in pre-flight readiness');
    check(gumCalls === 0 && speechStartCalls === 0, 'Zero automatic getUserMedia or SpeechRecognition calls fire on mount');
    check(overlay && !overlay.classList.contains('hidden') && Boolean(enableBtn) && Boolean(fallbackBtn), 'Rex readiness overlay renders Turn On Magic Mirror and Play Hero Shield Mode CTAs');

    // Exiting from readiness overlay returns cleanly without renderDefeatModal
    document.getElementById('battle-quit-btn').click();
    await new Promise((r) => setTimeout(r, 15));
    check(store.getBossColosseumState().isDefeatModalOpen === false, 'Exiting from readiness overlay does NOT open renderDefeatModal');
    check(store.getState().activeView === 'dashboard', 'Exiting from readiness overlay returns directly to previous view');
    abandonBattleIfRunning();
  }

  // =========================================================================
  // 3. Toothbrush Battle: Denying camera triggers 1 prompt, stops retries, skips voice rec
  // =========================================================================
  console.log('\n--- 3. Testing Toothbrush Battle Camera Denial (1 prompt, 0 retries, 0 voice rec) ---');
  {
    sensorPermissionService.resetCache();
    let gumCalls = 0;
    let speechStartCalls = 0;

    setPermissions({ query: async () => ({ state: 'prompt' }) });
    setMediaDevices({
      getUserMedia: async () => {
        gumCalls++;
        const e = new Error('Permission denied');
        e.name = 'NotAllowedError';
        throw e;
      }
    });
    globalThis.window.SpeechRecognition = class MockSpeechRec {
      start() { speechStartCalls++; }
      stop() {}
      abort() {}
    };

    store.state.activeView = 'battle';
    store.state.previousView = 'quest_map';
    store.initColosseumBattle('sugar_bandit', 120);
    document.body.setMockHtml(renderBattleView());
    attachBattleListeners();
    await new Promise((r) => setTimeout(r, 25));

    // User clicks "Turn On Magic Mirror" -> browser denies
    const enableBtn = document.getElementById('battle-preflight-enable-btn');
    enableBtn.click();
    await new Promise((r) => setTimeout(r, 25));

    const overlayHtml = document.getElementById('battle-preflight-card-slot')?.innerHTML || '';
    check(gumCalls === 1, `Denying camera triggers exactly 1 getUserMedia prompt with zero retries (got ${gumCalls})`);
    check(speechStartCalls === 0, `Denying camera skips SpeechRecognition completely (got ${speechStartCalls})`);
    check(
      overlayHtml.includes('Camera Access Is Blocked') &&
      overlayHtml.includes('browser bar') &&
      overlayHtml.includes('Play Hero Shield Mode'),
      'Denied state displays browser unlock instructions alongside Hero Shield Mode CTA'
    );
    check(!overlayHtml.includes('NotAllowedError'), 'Denied state never displays raw NotAllowedError string');

    // Clicking Play Hero Shield Mode starts battle cleanly without retrying getUserMedia or SpeechRecognition
    const fallbackBtn = document.getElementById('battle-preflight-fallback-btn');
    fallbackBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    const afterManual = getBattleTelemetryState();
    check(afterManual.isBattleRunning === true && afterManual.sensorMode === 'fallback', 'Play Hero Shield Mode starts battle in fallback mode');
    check(gumCalls === 1 && speechStartCalls === 0, 'Hero Shield Mode triggers zero additional getUserMedia or SpeechRecognition calls');
    abandonBattleIfRunning();
  }

  // =========================================================================
  // 4. Toothbrush Battle: Returning family with granted permissions skips primer
  // =========================================================================
  console.log('\n--- 4. Testing Toothbrush Battle Returning Granted User (Zero Extra Taps) ---');
  {
    sensorPermissionService.resetCache();
    let gumCalls = 0;
    setPermissions({ query: async () => ({ state: 'granted' }) });
    setMediaDevices({
      getUserMedia: async () => {
        gumCalls++;
        return makeMockStream({ video: true, audio: false });
      }
    });

    store.state.activeView = 'battle';
    store.initColosseumBattle('sugar_bandit', 120);
    document.body.setMockHtml(renderBattleView());
    attachBattleListeners();
    await new Promise((r) => setTimeout(r, 25));

    const telem = getBattleTelemetryState();
    const overlay = document.getElementById('battle-preflight-overlay');
    check(telem.isAwaitingPreflight === false && telem.isBattleRunning === true, 'Granted user skips pre-flight primer and starts battle automatically');
    check(telem.isCameraActive === true && gumCalls === 1, 'Granted user starts live camera feed directly');
    check(overlay && overlay.classList.contains('hidden'), 'Pre-flight overlay stays hidden for granted user');
    abandonBattleIfRunning();
  }

  // =========================================================================
  // 5. Chore Photo Proof: Primer, Denial Recovery, capturePhoto Guard, Granted Fast-Path
  // =========================================================================
  console.log('\n--- 5. Testing ChorePhotoProofModal Primer, Denial, capturePhoto Guard & Granted Fast-Path ---');
  {
    const sampleTask = { id: 'make_bed', title: 'Make Your Hero Bed' };

    // 5A. Fresh browser (prompt): zero automatic getUserMedia, primer visible, snap hidden/disabled
    sensorPermissionService.resetCache();
    let gumCalls = 0;
    setPermissions({ query: async () => ({ state: 'prompt' }) });
    setMediaDevices({
      getUserMedia: async () => {
        gumCalls++;
        const e = new Error('Permission denied');
        e.name = 'NotAllowedError';
        throw e;
      }
    });

    chorePhotoProofModal.open(sampleTask);
    await new Promise((r) => setTimeout(r, 25));

    const snapBtnPrompt = document.getElementById('chore-snap-btn');
    const submitBtnPrompt = document.getElementById('chore-submit-proof-btn');
    const enableCamBtn = document.getElementById('chore-enable-camera-btn');
    check(gumCalls === 0, 'ChorePhotoProofModal open() fires zero automatic getUserMedia calls when state is prompt');
    check(Boolean(enableCamBtn), 'ChorePhotoProofModal renders inline primer with Turn On Camera CTA');
    check(snapBtnPrompt && snapBtnPrompt.classList.contains('hidden') && snapBtnPrompt.disabled === true, '#chore-snap-btn is hidden and disabled during primer');
    check(submitBtnPrompt && submitBtnPrompt.disabled === true, '#chore-submit-proof-btn is disabled during primer');

    // 5B. Clicking Turn On Camera -> denied: hides & disables #chore-snap-btn, shows Browse Photos + recovery steps
    enableCamBtn.click();
    await new Promise((r) => setTimeout(r, 25));

    const panelHtml = document.getElementById('chore-file-fallback-prompt')?.innerHTML || '';
    const snapBtnDenied = document.getElementById('chore-snap-btn');
    const submitBtnDenied = document.getElementById('chore-submit-proof-btn');
    check(gumCalls === 1, `Clicking Turn On Camera invokes getUserMedia once (got ${gumCalls})`);
    check(snapBtnDenied && snapBtnDenied.classList.contains('hidden') && snapBtnDenied.disabled === true, 'Camera denial hides and disables #chore-snap-btn');
    check(submitBtnDenied && submitBtnDenied.disabled === true && submitBtnDenied.classList.contains('pointer-events-none'), 'Camera denial keeps #chore-submit-proof-btn disabled');
    check(
      panelHtml.includes('Camera Access Is Blocked') &&
      panelHtml.includes('Browse Photos') &&
      panelHtml.includes('Try Camera Again') &&
      panelHtml.includes('browser bar'),
      'Camera denial displays Browse Photos, Try Camera Again, and 2-step browser unlock instructions'
    );
    check(!panelHtml.includes('NotAllowedError'), 'ChorePhotoProofModal denial copy never exposes raw NotAllowedError');

    // 5C. Calling capturePhoto() without an active video stream exits early, never creates blank JPEG or enables submit
    const captureResult = chorePhotoProofModal.capturePhoto();
    check(captureResult === false, 'capturePhoto() returns false without an active video stream');
    check(chorePhotoProofModal.photoDataUrl === null, 'capturePhoto() never creates a blank 640x480 JPEG');
    check(submitBtnDenied.disabled === true && submitBtnDenied.classList.contains('pointer-events-none'), 'capturePhoto() without stream never enables #chore-submit-proof-btn');
    chorePhotoProofModal.close();

    // 5D. Opening ChorePhotoProofModal when already denied skips prompt and shows recovery card directly
    gumCalls = 0;
    setPermissions({ query: async () => ({ state: 'denied' }) });
    chorePhotoProofModal.open(sampleTask);
    await new Promise((r) => setTimeout(r, 25));
    check(gumCalls === 0, 'Opening ChorePhotoProofModal when already denied fires zero getUserMedia calls');
    const deniedDirectHtml = document.getElementById('chore-file-fallback-prompt')?.innerHTML || '';
    check(deniedDirectHtml.includes('Camera Access Is Blocked') && deniedDirectHtml.includes('Browse Photos'), 'Opening when already denied renders blocked recovery card immediately');
    chorePhotoProofModal.close();

    // 5E. Returning family with granted camera permission skips primer and starts camera directly
    sensorPermissionService.resetCache();
    gumCalls = 0;
    setPermissions({ query: async () => ({ state: 'granted' }) });
    setMediaDevices({
      getUserMedia: async () => {
        gumCalls++;
        return makeMockStream({ video: true, audio: false });
      }
    });

    chorePhotoProofModal.open(sampleTask);
    await new Promise((r) => setTimeout(r, 25));
    const snapBtnGranted = document.getElementById('chore-snap-btn');
    const streamContainer = document.getElementById('chore-stream-container');
    check(gumCalls === 1 && chorePhotoProofModal.hasActiveStream === true, 'Granted user skips primer and starts live camera feed directly');
    check(snapBtnGranted && !snapBtnGranted.classList.contains('hidden') && snapBtnGranted.disabled === false, '#chore-snap-btn is visible and enabled when live stream is active');
    check(streamContainer && !streamContainer.classList.contains('hidden'), '#chore-stream-container is visible for granted user');
    chorePhotoProofModal.close();
  }

  // =========================================================================
  // 6. A microphone-only denial must not mark the camera blocked; a second
  //    startCamera() that resolves late must not leave the first camera on.
  // =========================================================================
  console.log('\n--- 6. Testing combined camera+mic denial classification and stale streams ---');
  {
    sensorPermissionService.resetCache();
    let gumCalls = 0;
    setPermissions({ query: async ({ name }) => ({ state: name === 'camera' ? 'granted' : 'denied' }) });
    setMediaDevices({
      getUserMedia: async () => {
        gumCalls++;
        const e = new Error('Permission denied');
        e.name = 'NotAllowedError';
        throw e;
      }
    });
    await sensorPermissionService.requestCamera({ video: true, audio: true }, 'Camera');
    check(gumCalls === 1, 'Combined denial classification adds no extra getUserMedia prompt');
    check(sensorPermissionService.getCachedState('camera') === 'granted', 'Mic-only denial leaves the camera usable');
    check(sensorPermissionService.getCachedState('microphone') === 'denied', 'Mic-only denial records the microphone as denied');

    sensorPermissionService.resetCache();
    setPermissions(undefined);
    await sensorPermissionService.requestCamera({ video: true, audio: true }, 'Camera');
    check(sensorPermissionService.getCachedState('camera') === 'denied' && sensorPermissionService.getCachedState('microphone') === 'denied', 'Without the Permissions API a combined denial still blocks both');

    sensorPermissionService.resetCache();
    setPermissions({ query: async () => ({ state: 'granted' }) });
    const streams = [];
    setMediaDevices({
      getUserMedia: async () => {
        const st = makeMockStream({ video: true, audio: false });
        streams.push(st);
        await new Promise((r) => setTimeout(r, 5));
        return st;
      }
    });
    chorePhotoProofModal.open({ id: 'make_bed', title: 'Make Your Hero Bed' });
    await new Promise((r) => setTimeout(r, 0));
    const second = chorePhotoProofModal.startCamera();
    await second;
    await new Promise((r) => setTimeout(r, 25));
    const live = streams.filter((st) => st.getTracks().some((t) => t.readyState === 'live'));
    check(streams.length >= 2 && live.length === 1, `Overlapping startCamera() calls leave exactly one live camera stream (got ${live.length} of ${streams.length})`);
    chorePhotoProofModal.close();
  }
} finally {
  abandonBattleIfRunning();
  chorePhotoProofModal.close();
  sensorPermissionService.resetCache();
  setMediaDevices(origMediaDevices);
  setPermissions(origPermissions);
  if (globalThis.window) {
    globalThis.window.SpeechRecognition = origSpeechRec;
    globalThis.window.webkitSpeechRecognition = origWebkitSpeechRec;
  }
}

console.log('\n=============================================');
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================\n');
process.exit(failed > 0 ? 1 : 0);

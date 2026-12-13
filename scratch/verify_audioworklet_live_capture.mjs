import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  FRAME_SIZE,
  TARGET_SAMPLE_RATE,
  PROCESSOR_NAME,
  computeRms,
  downsampleBuffer,
  floatTo16BitPCM,
  LiveCaptureProcessor
} from '../src/audio/liveCaptureProcessor.js';
import { geminiLiveService } from '../src/services/geminiLiveService.js';

const ROOT = process.cwd();

console.log('🎙️ --- Running AudioWorklet Live Capture DSP & Pipeline Test Suite --- 🎙️\n');

// -----------------------------------------------------------------------------
// Reference DSP helpers matching the previous main-thread implementation
// -----------------------------------------------------------------------------
function refRms(samples) {
  let sumSquares = 0;
  for (let i = 0; i < samples.length; i++) {
    sumSquares += samples[i] * samples[i];
  }
  return Math.sqrt(sumSquares / samples.length);
}

function refDownsampleBuffer(buffer, inputSampleRate, outputSampleRate = 16000) {
  if (inputSampleRate === outputSampleRate) return buffer;
  const sampleRateRatio = inputSampleRate / outputSampleRate;
  const newLength = Math.round(buffer.length / sampleRateRatio);
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * sampleRateRatio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
      accum += buffer[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

function refFloatTo16BitPCM(float32Array) {
  const buffer = new ArrayBuffer(float32Array.length * 2);
  const view = new DataView(buffer);
  let offset = 0;
  for (let i = 0; i < float32Array.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, float32Array[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buffer;
}

// -----------------------------------------------------------------------------
// TEST 1: Static guardrails — zero ScriptProcessor references & zero worklet imports
// -----------------------------------------------------------------------------
console.log('▶️ Test 1: Verifying static guardrails across src/');

function walkJsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkJsFiles(full));
    else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) out.push(full);
  }
  return out;
}

for (const file of walkJsFiles(path.join(ROOT, 'src'))) {
  const src = fs.readFileSync(file, 'utf8');
  assert.ok(!src.includes('createScriptProcessor'), `${file} must not reference createScriptProcessor`);
  assert.ok(!src.includes('scriptProcessor'), `${file} must not reference scriptProcessor`);
}

const workletSrc = fs.readFileSync(path.join(ROOT, 'src/audio/liveCaptureProcessor.js'), 'utf8');
assert.ok(
  !/^\s*import\s+/m.test(workletSrc),
  'src/audio/liveCaptureProcessor.js must have zero external imports'
);

const serviceSrc = fs.readFileSync(path.join(ROOT, 'src/services/geminiLiveService.js'), 'utf8');
assert.ok(
  serviceSrc.includes("new URL('../audio/liveCaptureProcessor.js', import.meta.url)"),
  'geminiLiveService.js must resolve worklet URL via new URL(..., import.meta.url)'
);
assert.ok(
  !serviceSrc.includes('?worker') && !serviceSrc.includes('?url'),
  'geminiLiveService.js must not use Vite-only query suffixes at module top level'
);

console.log('  ✅ PASS: Static guardrails verified.\n');

// -----------------------------------------------------------------------------
// TEST 2: Off-thread DSP equivalence (RMS, 16kHz downsampling, little-endian Int16 PCM)
// -----------------------------------------------------------------------------
console.log('▶️ Test 2: Verifying DSP equivalence for 48 kHz, 44.1 kHz, and 16 kHz');

assert.equal(FRAME_SIZE, 4096);
assert.equal(TARGET_SAMPLE_RATE, 16000);
assert.equal(PROCESSOR_NAME, 'live-capture-processor');

const testFrame = new Float32Array(FRAME_SIZE);
for (let i = 0; i < FRAME_SIZE; i++) {
  // Mix sine wave with occasional out-of-range peaks to verify clamping
  const base = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.6;
  testFrame[i] = i === 10 ? 1.5 : i === 20 ? -1.5 : base;
}

assert.equal(computeRms(testFrame), refRms(testFrame), 'RMS must match reference exactly');
assert.equal(computeRms(new Float32Array(0)), 0, 'Empty buffer RMS is 0');

for (const inputRate of [48000, 44100, 16000]) {
  const actualDown = downsampleBuffer(testFrame, inputRate, 16000);
  const expectedDown = refDownsampleBuffer(testFrame, inputRate, 16000);
  assert.equal(actualDown.length, expectedDown.length, `Downsampled length mismatch at ${inputRate} Hz`);
  for (let i = 0; i < actualDown.length; i++) {
    assert.equal(actualDown[i], expectedDown[i], `Sample ${i} mismatch at ${inputRate} Hz`);
  }

  const actualPcm = new Uint8Array(floatTo16BitPCM(actualDown));
  const expectedPcm = new Uint8Array(refFloatTo16BitPCM(expectedDown));
  assert.deepEqual(actualPcm, expectedPcm, `Int16 PCM bytes mismatch at ${inputRate} Hz`);
}

console.log('  ✅ PASS: DSP math matches previous implementation bit-for-bit.\n');

// -----------------------------------------------------------------------------
// TEST 3: LiveCaptureProcessor 128-sample render quantum framing & zero-copy transfer
// -----------------------------------------------------------------------------
console.log('▶️ Test 3: Verifying LiveCaptureProcessor 4096-sample framing and transferable postMessage');

const prevSampleRate = globalThis.sampleRate;
try {
  globalThis.sampleRate = 48000;
  const processor = new LiveCaptureProcessor();
  const posted = [];
  processor.port = {
    postMessage(msg, transfer) {
      posted.push({ msg, transfer });
    }
  };

  // Empty inputs should be ignored safely and keep processor alive
  assert.equal(processor.process([]), true);
  assert.equal(processor.process([[]]), true);
  assert.equal(posted.length, 0);

  // Feed 31 quanta of 128 samples (3968 samples) -> no frame emitted yet
  for (let q = 0; q < 31; q++) {
    const quantum = testFrame.subarray(q * 128, (q + 1) * 128);
    assert.equal(processor.process([[quantum]]), true);
  }
  assert.equal(posted.length, 0, 'Should not emit before 4096 samples are accumulated');

  // 32nd quantum completes the 4096-sample frame
  assert.equal(processor.process([[testFrame.subarray(31 * 128, 32 * 128)]]), true);
  assert.equal(posted.length, 1, 'Should emit exactly one frame after 32 quanta');

  const { msg, transfer } = posted[0];
  assert.equal(msg.rms, refRms(testFrame), 'Emitted RMS matches full 4096-sample frame');
  assert.ok(msg.pcm16Buffer instanceof ArrayBuffer, 'Emitted pcm16Buffer is an ArrayBuffer');
  assert.equal(msg.pcm16Buffer.byteLength, Math.round(4096 / 3) * 2, '48kHz -> 16kHz frame is 1365 samples * 2 bytes');
  assert.ok(Array.isArray(transfer) && transfer.length === 1 && transfer[0] === msg.pcm16Buffer, 'pcm16Buffer must be transferred zero-copy');

  const expectedBytes = new Uint8Array(refFloatTo16BitPCM(refDownsampleBuffer(testFrame, 48000, 16000)));
  assert.deepEqual(new Uint8Array(msg.pcm16Buffer), expectedBytes, 'Transferred PCM bytes match reference');
} finally {
  if (prevSampleRate === undefined) delete globalThis.sampleRate;
  else globalThis.sampleRate = prevSampleRate;
}

console.log('  ✅ PASS: LiveCaptureProcessor framing and zero-copy transfer verified.\n');

// -----------------------------------------------------------------------------
// TEST 4: GeminiLiveService startMicrophone(), port.onmessage gating, & stopMicrophone() cleanup
// -----------------------------------------------------------------------------
console.log('▶️ Test 4: Verifying GeminiLiveService AudioWorklet wiring, VAD/walkie gating, and cleanup');

const connections = [];
let addedModuleUrl = null;
let portClosed = false;
let contextClosed = false;
let trackStopped = false;
const disconnectedNodes = [];

class MockAudioNode {
  constructor(name) {
    this.name = name;
  }
  connect(target) {
    connections.push([this.name, target?.name || 'destination']);
    return target;
  }
  disconnect() {
    disconnectedNodes.push(this.name);
  }
}

class MockAudioWorkletNode extends MockAudioNode {
  constructor(ctx, processorName) {
    super(`worklet:${processorName}`);
    this.ctx = ctx;
    this.processorName = processorName;
    this.port = {
      onmessage: null,
      close() {
        portClosed = true;
      }
    };
  }
}

class MockAudioContext {
  constructor() {
    this.sampleRate = 48000;
    this.state = 'running';
    this.destination = { name: 'destination' };
    this.audioWorklet = {
      async addModule(url) {
        addedModuleUrl = url;
      }
    };
  }
  createMediaStreamSource() {
    return new MockAudioNode('mediaStreamSource');
  }
  createGain() {
    const node = new MockAudioNode('silentGain');
    node.gain = { value: 1 };
    return node;
  }
  close() {
    this.state = 'closed';
    contextClosed = true;
    return Promise.resolve();
  }
}

const origAudioContext = globalThis.window.AudioContext;
const origAudioWorkletNode = globalThis.window.AudioWorkletNode;
const origWebSocket = globalThis.WebSocket;
const origBtoa = globalThis.window.btoa;
const origMediaDevices = globalThis.navigator?.mediaDevices;

try {
  globalThis.window.AudioContext = MockAudioContext;
  globalThis.window.AudioWorkletNode = MockAudioWorkletNode;
  globalThis.window.btoa = (bin) => Buffer.from(bin, 'binary').toString('base64');
  globalThis.WebSocket = { OPEN: 1 };
  if (!globalThis.navigator) globalThis.navigator = {};
  Object.defineProperty(globalThis.navigator, 'mediaDevices', {
    configurable: true,
    value: {
      async getUserMedia() {
        return {
          getTracks() {
            return [{ stop() { trackStopped = true; } }];
          }
        };
      }
    }
  });

  const sentPayloads = [];
  const volumeEvents = [];
  const statusEvents = [];
  geminiLiveService.ws = {
    readyState: 1,
    send(payload) { sentPayloads.push(JSON.parse(payload)); },
    close() {}
  };
  geminiLiveService.isConnected = true;
  geminiLiveService.isSpeaking = false;
  geminiLiveService.voiceMode = 'free';
  geminiLiveService.walkieState = 'idle';
  geminiLiveService.onVolumeCallback = (vol, kind) => volumeEvents.push({ vol, kind });
  geminiLiveService.onStatusCallback = (status, msg) => statusEvents.push({ status, msg });

  await geminiLiveService.startMicrophone();

  assert.ok(addedModuleUrl && addedModuleUrl.endsWith('/src/audio/liveCaptureProcessor.js'), `Expected worklet URL, got ${addedModuleUrl}`);
  assert.equal(geminiLiveService.silentGainNode.gain.value, 0, 'Silent gain node must have gain = 0');
  assert.deepEqual(
    connections,
    [
      ['mediaStreamSource', 'worklet:live-capture-processor'],
      ['worklet:live-capture-processor', 'silentGain'],
      ['silentGain', 'destination']
    ],
    'Audio graph must connect source -> worklet -> silentGain -> destination'
  );

  const samplePcm = floatTo16BitPCM(new Float32Array([0.25, -0.25, 0.5, -0.5]));
  const deliverFrame = (rms) => {
    geminiLiveService.audioWorkletNode.port.onmessage({
      data: { rms, pcm16Buffer: samplePcm.slice(0) }
    });
  };

  // Free mode: speech frame sends audio & fires volume callback
  deliverFrame(0.12);
  assert.equal(volumeEvents.length, 1);
  assert.equal(volumeEvents[0].kind, 'input');
  assert.equal(sentPayloads.length, 1);
  assert.ok(typeof sentPayloads[0].audio === 'string' && sentPayloads[0].audio.length > 0);
  assert.equal(geminiLiveService.speechDetectedInTurn, true);

  // 1800ms silence triggers 'thinking' status
  geminiLiveService.lastSpeechTime = Date.now() - 2000;
  deliverFrame(0.001);
  assert.equal(geminiLiveService.speechDetectedInTurn, false);
  assert.ok(statusEvents.some((e) => e.status === 'thinking'), '1800ms silence must trigger thinking status');
  assert.equal(sentPayloads.length, 2);

  // Tap-to-Interrupt safeguard: isSpeaking blocks WebSocket sends but keeps volume callback
  geminiLiveService.isSpeaking = true;
  deliverFrame(0.2);
  assert.equal(volumeEvents.length, 3);
  assert.equal(sentPayloads.length, 2, 'Must not stream mic audio while Rex is speaking');
  geminiLiveService.isSpeaking = false;

  // Walkie-Talkie gating: idle blocks streaming, recording allows streaming
  geminiLiveService.voiceMode = 'walkie';
  geminiLiveService.walkieState = 'idle';
  deliverFrame(0.2);
  assert.equal(sentPayloads.length, 2, 'Walkie idle must not stream audio');
  geminiLiveService.walkieState = 'recording';
  deliverFrame(0.2);
  assert.equal(sentPayloads.length, 3, 'Walkie recording must stream audio');

  // Cleanup via disconnect() -> stopMicrophone()
  const workletPortRef = geminiLiveService.audioWorkletNode.port;
  geminiLiveService.disconnect();

  assert.equal(workletPortRef.onmessage, null, 'port.onmessage must be cleared');
  assert.equal(portClosed, true, 'worklet port must be closed');
  assert.equal(trackStopped, true, 'media tracks must be stopped');
  assert.equal(contextClosed, true, 'audioInputContext must be closed');
  assert.deepEqual(
    disconnectedNodes.sort(),
    ['mediaStreamSource', 'silentGain', 'worklet:live-capture-processor'],
    'All three capture audio nodes must be disconnected'
  );
  assert.equal(geminiLiveService.audioWorkletNode, null);
  assert.equal(geminiLiveService.mediaStreamSource, null);
  assert.equal(geminiLiveService.silentGainNode, null);
  assert.equal(geminiLiveService.mediaStream, null);
  assert.equal(geminiLiveService.audioInputContext, null);
  assert.equal(geminiLiveService.isListening, false);
} finally {
  globalThis.window.AudioContext = origAudioContext;
  globalThis.window.AudioWorkletNode = origAudioWorkletNode;
  globalThis.WebSocket = origWebSocket;
  globalThis.window.btoa = origBtoa;
  if (origMediaDevices !== undefined) {
    Object.defineProperty(globalThis.navigator, 'mediaDevices', {
      configurable: true,
      value: origMediaDevices
    });
  }
  geminiLiveService.onVolumeCallback = null;
  geminiLiveService.onStatusCallback = null;
  geminiLiveService.voiceMode = 'free';
  geminiLiveService.walkieState = 'idle';
}

console.log('  ✅ PASS: AudioWorklet wiring, VAD/walkie gating, and full teardown verified.\n');
console.log('🎉 ALL AUDIOWORKLET LIVE CAPTURE TESTS PASSED!');
process.exit(0);

// Self-contained AudioWorkletProcessor for off-thread live voice capture DSP.
// Zero external imports so Vite emits this file as a standalone hashed asset
// via `new URL('../audio/liveCaptureProcessor.js', import.meta.url)`.

export const FRAME_SIZE = 4096;
export const TARGET_SAMPLE_RATE = 16000;
export const PROCESSOR_NAME = 'live-capture-processor';

export function computeRms(samples) {
  if (!samples || samples.length === 0) return 0;
  let sumSquares = 0;
  for (let i = 0; i < samples.length; i++) {
    sumSquares += samples[i] * samples[i];
  }
  return Math.sqrt(sumSquares / samples.length);
}

// Linear box-averaging downsampler from input hardware rate to 16 kHz.
export function downsampleBuffer(buffer, inputSampleRate, outputSampleRate = TARGET_SAMPLE_RATE) {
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

// Convert Float32 samples [-1, 1] into a little-endian 16-bit PCM ArrayBuffer.
export function floatTo16BitPCM(float32Array) {
  const buffer = new ArrayBuffer(float32Array.length * 2);
  const view = new DataView(buffer);
  let offset = 0;
  for (let i = 0; i < float32Array.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, float32Array[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buffer;
}

const BaseAudioWorkletProcessor =
  typeof AudioWorkletProcessor === 'function' ? AudioWorkletProcessor : class {};

export class LiveCaptureProcessor extends BaseAudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = new Float32Array(FRAME_SIZE);
    this._offset = 0;
  }

  _flushFrame() {
    const rms = computeRms(this._buffer);
    const inputRate =
      typeof sampleRate === 'number' && sampleRate > 0 ? sampleRate : TARGET_SAMPLE_RATE;
    const downsampled = downsampleBuffer(this._buffer, inputRate, TARGET_SAMPLE_RATE);
    const pcm16Buffer = floatTo16BitPCM(downsampled);
    this.port.postMessage({ rms, pcm16Buffer }, [pcm16Buffer]);
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const channelData = input[0];
    if (!channelData || channelData.length === 0) return true;

    let readOffset = 0;
    while (readOffset < channelData.length) {
      const remaining = FRAME_SIZE - this._offset;
      const toCopy = Math.min(remaining, channelData.length - readOffset);
      this._buffer.set(channelData.subarray(readOffset, readOffset + toCopy), this._offset);
      this._offset += toCopy;
      readOffset += toCopy;

      if (this._offset >= FRAME_SIZE) {
        this._flushFrame();
        this._offset = 0;
      }
    }

    return true;
  }
}

if (typeof registerProcessor === 'function') {
  registerProcessor(PROCESSOR_NAME, LiveCaptureProcessor);
}

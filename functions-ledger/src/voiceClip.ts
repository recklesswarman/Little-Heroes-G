// A recording of up to 30 seconds, as AAC in ADTS frames (Android's MediaRecorder writes these).
import { Timestamp } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { MAX_VOICE_BYTES, MAX_VOICE_SECONDS } from "./core/messages.js";

const SAMPLE_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
const SAMPLES_PER_FRAME = 1024;
/** The recorder stops itself at 30 seconds, and can write a few frames more. */
const SLACK_SECONDS = 1;

export interface Voice {
  audio: Buffer;
  /** Whole seconds, at least 1. */
  seconds: number;
}

/** How long it plays, from its frames. Null when it isn't AAC from the first byte to the last. */
export function aacSeconds(audio: Buffer): number | null {
  let at = 0;
  let seconds = 0;
  while (at < audio.length) {
    if (audio.length - at < 7 || audio[at] !== 0xff || (audio[at + 1] & 0xf6) !== 0xf0) return null;
    const rate = SAMPLE_RATES[(audio[at + 2] >> 2) & 0x0f];
    const length = ((audio[at + 3] & 0x03) << 11) | (audio[at + 4] << 3) | (audio[at + 5] >> 5);
    if (!rate || length < 7 || at + length > audio.length) return null;
    seconds += (SAMPLES_PER_FRAME * ((audio[at + 6] & 0x03) + 1)) / rate;
    at += length;
  }
  return seconds;
}

/** The recording in a request, or null when there is none. The limits hold whatever the app says. */
export function readVoice(raw: unknown): Voice | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string" || raw.length === 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) {
    throw new HttpsError("invalid-argument", "audio must be a recording in base64");
  }
  if (raw.length > Math.ceil(MAX_VOICE_BYTES / 3) * 4) {
    throw new HttpsError("invalid-argument", "The recording is too large");
  }
  const audio = Buffer.from(raw, "base64");
  const seconds = aacSeconds(audio);
  if (seconds === null) throw new HttpsError("invalid-argument", "audio must be AAC");
  if (seconds > MAX_VOICE_SECONDS + SLACK_SECONDS) {
    throw new HttpsError("invalid-argument", `A voice message can be ${MAX_VOICE_SECONDS} seconds long`);
  }
  return { audio, seconds: Math.min(MAX_VOICE_SECONDS, Math.max(1, Math.round(seconds))) };
}

/** The document that holds it. [heroIds] are the kids it is to or from: nobody but them and the parents may hear it. */
export function voiceClip(voice: Voice, heroIds: string[], expireAt: Timestamp): Record<string, unknown> {
  // Deleted by the Firestore TTL policy on voice_clips.expireAt, at the same time as its message.
  return { audio: voice.audio, seconds: voice.seconds, heroIds, expireAt };
}

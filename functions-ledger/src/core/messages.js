/** Messages from a parent to a kid, and the emoji a kid can answer with. */

export const MAX_MESSAGE_LENGTH = 200;
export const MESSAGE_KEEP_DAYS = 30;

export const MESSAGE_REPLIES = Object.freeze({
  heart: "❤️",
  thumbs_up: "👍",
  smile: "😊",
  laugh: "😂",
  party: "🎉",
  hug: "🤗"
});

/** A voice message, from a parent or a kid. */
export const MAX_VOICE_SECONDS = 30;
/** Room for 30 seconds of AAC at 32 kbit/s, which is about 125 KB. */
export const MAX_VOICE_BYTES = 180_000;
/** Voice messages and voice answers one kid can send in a day (the owner's decision). */
export const MAX_KID_VOICE_A_DAY = 20;
/** The text of a message that was only spoken, for app versions and pages that can't play it. */
export const VOICE_MESSAGE_TEXT = "Voice message";
/** The answer on a parent's message that a kid answered out loud. The recording is its own message. */
export const VOICE_REPLY = "voice";

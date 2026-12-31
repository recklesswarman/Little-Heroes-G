/** Made-up AAC in ADTS frames, as Android's recorder writes it: 16 kHz, one channel, silence. */
export function makeAac(seconds, { frameBytes = 180 } = {}) {
  const frames = Math.round((seconds * 16000) / 1024);
  const frame = Buffer.alloc(frameBytes);
  frame.set([0xff, 0xf1, (1 << 6) | (8 << 2), (1 << 6) | (frameBytes >> 11), (frameBytes >> 3) & 0xff, ((frameBytes & 7) << 5) | 0x1f, 0xfc]);
  return Buffer.concat(Array.from({ length: frames }, () => frame));
}

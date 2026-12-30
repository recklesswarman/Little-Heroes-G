/**
 * Golden villains: about one brush in ten, the villain in the toothbrush battle is
 * golden and pays bonus coins. The roll depends only on the household's day and on
 * which brush it is (morning or bedtime), so the app can show it before the battle,
 * brothers and sisters get the same chance, and the server can check it.
 */

export const GOLDEN_VILLAIN_BONUS_TOKENS = 50;
const ONE_IN = 10;

/**
 * @param {string} day household day, "YYYY-MM-DD"
 * @param {string} brushSlot "morning_brush" or "bedtime_brush"
 */
export function isGoldenVillain(day, brushSlot) {
  // FNV-1a with a final mix, because the inputs differ by only a character or two.
  let hash = 0x811c9dc5;
  for (const ch of `golden:${day}:${brushSlot}`) {
    hash = Math.imul(hash ^ ch.charCodeAt(0), 0x01000193);
  }
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d);
  hash = Math.imul(hash ^ (hash >>> 12), 0x297a2d39);
  return ((hash ^ (hash >>> 15)) >>> 0) % ONE_IN === 0;
}

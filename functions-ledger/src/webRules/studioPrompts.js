/**
 * The picture prompts of the reward studio (docs/sketches/ai-studio/HANDOFF.md, section 5.2). The website's server uses them
 * for what a parent makes, and functions-ledger for the weekly new shop items (scripts/sync-ledger-core.mjs copies them).
 */
export const STUDIO_MODEL = '@cf/black-forest-labs/flux-2-klein-4b';

// The prompts that made the shop's pictures.
const style = (subject) => `Soft 3D vinyl toy ${subject}, smooth matte plastic, rounded chunky shapes, rich clean colors, soft even studio light from the upper left, slight three-quarter view, whole ${subject} visible and centered with a wide margin, plain light gray background, no pedestal, no text, no letters, no people. `;
const KIND_LINES = {
  badge: ' Made as one chunky round pin badge with a raised rim, front view, on a dark face.',
  trophy: ' One trophy standing on its base.',
  sticker: ' Made as one thick puffy sticker with a wide dark blue rim all around it, front view.',
  loot: ' One small treasure to collect.'
};
const TAIL = ' Only this one object, no character, no extra objects, nobody wears or holds it. No pink, no purple. Chunky toy proportions, soft matte plastic, gentle shadows.';
const LOOKS = {
  2: 'it looks worried and annoyed, mouth a little open, one eyebrow raised, and a few patches of white toothpaste foam sit on its head and one shoulder.',
  3: 'it looks dizzy and tired, eyes half closed, tongue out, thick white toothpaste foam with bubbles covers the top of its head and both shoulders.',
  4: 'now it is friendly and good, and freshly washed. Its own colors stay exactly as they are: it is not repainted, faded or turned brown. Big friendly smile with white teeth, round happy eyes with black pupils, relaxed eyebrows, no drips, no foam, and it holds a teal toothbrush.'
};

/** The picture prompt. A villain has four looks; looks 2 to 4 are drawn from look 1. */
export function buildStudioPrompt({ kind, idea, name = '', look = 1 }) {
  if (kind !== 'villain') return `${style('object')}${name || idea}: ${idea}${KIND_LINES[kind] || ''}${TAIL}`;
  if (look === 1) return `${style('figure')}A funny character: ${idea}. Cheeky mischievous grin, thick angry eyebrows, yellow eyes. Friendly enough for a five year old.`;
  return `${style('figure')}Draw the exact same character as in image 0, ${idea}: same body, exactly the same colors, same size, same pose and same camera angle. Change only this: ${LOOKS[look]}`;
}

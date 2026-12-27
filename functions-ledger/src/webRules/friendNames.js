// Names for the new friends a story invents. Left to itself the planner reaches for the same few names: the 24-story
// evaluation (scripts/story-eval) found "Barnaby" as the side character in a third of all stories. Each plan now gets
// a few fresh name ideas (different from story to story), and the app's companion names are never used for a new
// character, so a story friend is not mistaken for a pet the child can own. Pure, no imports.

// Short, easy to read aloud, gentle, and not any of the app's companions (src/data/petsData.js).
export const FRIEND_NAME_POOL = [
  'Juniper', 'Moss', 'Tilly', 'Bodhi', 'Wren', 'Otis', 'Hazel', 'Arlo', 'Poppy', 'Quill', 'Mabel', 'Fennel',
  'Rosco', 'Nell', 'Tamsin', 'Ziggy', 'Clover', 'Basil', 'Marlo', 'Saffi', 'Tobin', 'Willa', 'Hugo', 'Bea',
  'Rumi', 'Cosette', 'Alder', 'Pemberly', 'Dot', 'Figaro', 'Lark', 'Noodle', 'Orla', 'Percy', 'Rue', 'Sprig',
  'Thimble', 'Umi', 'Vesper', 'Wally', 'Yara', 'Zuzu', 'Biscuit', 'Cobble', 'Dandy', 'Ember', 'Fable', 'Gus',
  'Huckle', 'Inky', 'Jasper', 'Kip', 'Lumen', 'Mott', 'Nutmeg', 'Oswin', 'Pebble', 'Quincy', 'Ravi', 'Sol'
];

// The app's companions (short names, src/data/petsData.js): never a new character's name. Barnaby, the overused one, is
// a companion too (Barnaby the Bear), as is Dippy, the next most reused.
export const RESERVED_FRIEND_NAMES = [
  'Rex', 'Raptor', 'Stego', 'Pterry', 'Chomper', 'Brachio', 'Dippy', 'Spino', 'Sparky', 'Aero', 'Blaze', 'Hydra',
  'Luna', 'Kira', 'Boulder', 'Cosmo', 'Leo', 'Stripe', 'Fang', 'Scout', 'Gnasher', 'Shadow', 'Barnaby', 'Ollie'
];

function hash(str) {
  let h = 2166136261;
  for (const ch of String(str)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/**
 * `n` name ideas for this story's new friends, chosen by `key` (so the same story asks with the same ideas, and the next
 * story, with a longer ledger, gets different ones). Names already in use (`taken`: the hero, the pet, returning friends)
 * are left out.
 */
export function friendNameIdeas(key, { n = 4, taken = [] } = {}) {
  const skip = new Set(taken.map((t) => String(t || '').trim().toLowerCase()).filter(Boolean));
  return FRIEND_NAME_POOL
    .filter((name) => !skip.has(name.toLowerCase()))
    .map((name) => ({ name, order: hash(`${key}|${name}`) }))
    .sort((a, b) => a.order - b.order)
    .slice(0, Math.max(0, n))
    .map((x) => x.name);
}

/** The reserved names that may not name a new character in this story (the child's own pet and hero keep theirs). */
export function reservedFriendNames(request = {}) {
  const own = new Set([request.heroName, request.petName].map((t) => String(t || '').trim().toLowerCase()).filter(Boolean));
  const returning = new Set((request.recurringCharacters || []).map((c) => String(c?.name || '').trim().toLowerCase()));
  return RESERVED_FRIEND_NAMES.filter((name) => !own.has(name.toLowerCase()) && !returning.has(name.toLowerCase()));
}

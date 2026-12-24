// Lightweight built-in companion greeting table for lazy-loaded modals.
// Kept free of LLM system prompts and server metadata so frontend modals
// never pull shared/petPersonas.js into client bundles.
// Verified in parity with shared/petPersonas.js by scratch/verify_pet_personas_and_chat_adapter.mjs.

/** @type {Readonly<Record<string, string>>} */
export const BUILT_IN_PET_GREETINGS = Object.freeze({
  "1": "ROAR! I'm Rex! Ready for super hero adventures, Little Hero?",
  "2": "Zzzzzip! I'm Raptor! Ready to sprint like lightning, Little Hero?",
  "3": "Thud, thud, stomp! I'm Stego! Let's shake the ground with our mighty steps!",
  "4": "Whoosh! Spread your wings wide! I'm Pterry, ready for takeoff!",
  "5": "Hop, hop, groove! I'm Chomper! Let's dance to the beat!",
  "6": "Hello up there, Little Hero! I'm Brachio! Let's stretch all the way to the stars!",
  "7": "Steady like a river bridge! I'm Dippy! Let's practice our superhero balance!",
  "8": "Ahhh, splash! I'm Spino! Let's cool down our superhero muscles!",
  "9": "Sparkle puff! I'm Sparky the Dragon! Ready to make those teeth gleam like dragon crystals?",
  "10": "Wings high! I'm Aero the Griffin! Let's soar through reading and homework together!",
  "11": "Warm stardust flutter! I'm Blaze the Phoenix! Ready for a cozy, peaceful evening?",
  "12": "Splish splash! I'm Hydra the Sea Serpent! Ready to power up with cool fresh water?",
  "13": "Aurora shimmer! I'm Luna the Unicorn! What colorful creation shall we imagine today?",
  "14": "Light hoof tap! I'm Kira the Kirin! Let's bring sparkling harmony to your room!",
  "15": "Rock-solid rumble! I'm Boulder! Ready to fuel up with crunchy healthy food?",
  "16": "Beep boop! Systems glowing! I'm Cosmo! Ready to power up our brains with a fun quest?",
  "17": "Proud roar! I'm Leo the Lion! Great heroes shine brightest when we work as a team!",
  "18": "Scrub-a-dub splash! I'm Stripe the Tiger! Ready to blast away germs with soapy bubbles?",
  "19": "Awooo! I'm Fang the Wolf! Let's keep our hero smiles gleaming under the moon!",
  "20": "Sky swoop! I'm Scout the Eagle! I spotted a super reading adventure ahead!",
  "21": "Gentle ocean glide! I'm Gnasher the Shark! Let's take a slow deep breath together.",
  "22": "Silent ninja step! I'm Shadow the Panther! Ready for a stealth room-cleanup mission?",
  "23": "Big warm bear hug! I'm Barnaby the Bear! Let's conquer the day together!",
  "24": "Happy river splash! I'm Ollie the Otter! Ready to build and craft something awesome?"
});

/** @type {Readonly<Record<string, string>>} */
export const PET_KEY_TO_ID = Object.freeze({
  rex: "1",
  raptor: "2",
  stego: "3",
  pterry: "4",
  chomper: "5",
  brachio: "6",
  dippy: "7",
  spino: "8",
  sparky: "9",
  aero: "10",
  blaze: "11",
  hydra: "12",
  luna: "13",
  kira: "14",
  boulder: "15",
  cosmo: "16",
  leo: "17",
  stripe: "18",
  fang: "19",
  scout: "20",
  gnasher: "21",
  "shadow-sm": "22",
  shadow: "22",
  barnaby: "23",
  ollie: "24"
});

const AQUA_GREETING = "Splash splash! I'm Aqua! Let's make a tidal wave of super hero fun!";

/** @type {Readonly<Record<string, string>>} */
export const LEGACY_PET_GREETINGS = Object.freeze({
  aqua: AQUA_GREETING,
  aqua_drake: AQUA_GREETING,
  bella: "Hop hop hooray! I'm Bella! What fun adventure are we doing today?",
  pip: "Chirp chirp! Sparkle power! I'm Pip! Let's ignite our imagination!"
});

/**
 * Resolves the canonical greeting string for a built-in pet ID ('1'-'24'),
 * short key (e.g. 'barnaby', 'shadow-sm', 'shadow'), or legacy alias
 * ('aqua', 'aqua_drake', 'bella', 'pip'). Returns null if unrecognized.
 * @param {unknown} petId
 * @returns {string | null}
 */
export function resolveBuiltInPetGreeting(petId) {
  let raw = "";
  if (typeof petId === "number" && Number.isFinite(petId)) {
    raw = String(Math.trunc(petId));
  } else if (typeof petId === "string") {
    raw = petId.trim().toLowerCase();
  }
  if (!raw) return null;

  if (Object.prototype.hasOwnProperty.call(BUILT_IN_PET_GREETINGS, raw)) {
    return BUILT_IN_PET_GREETINGS[raw];
  }
  if (Object.prototype.hasOwnProperty.call(PET_KEY_TO_ID, raw)) {
    return BUILT_IN_PET_GREETINGS[PET_KEY_TO_ID[raw]];
  }
  if (Object.prototype.hasOwnProperty.call(LEGACY_PET_GREETINGS, raw)) {
    return LEGACY_PET_GREETINGS[raw];
  }
  return null;
}

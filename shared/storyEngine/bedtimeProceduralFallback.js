/**
 * Offline Procedural Bedtime Story Fallback Generator & Prose Banks
 * Little Hero Adventures - Bedtime Storybook Engine
 *
 * Dynamically imported by the browser only on offline/server-unavailable fallback paths.
 */
import { BEDTIME_MORALS, getBedtimeRealm } from './bedtimeRealms.js';

/**
 * 12+ Combinatorial Plot Archetypes Matrix
 */
export const PLOT_ARCHETYPES = [
  {
    id: 'lost_baby_constellation',
    name: 'The Lost Baby Constellation',
    summary: 'Guiding a lost baby celestial creature home to its family nest',
    mood: 'mystical',
    act2Discovery: 'a tiny glowing baby creature nestled in a cradle of sleeping stardust, looking just a little bit nervous in the big, quiet night',
    act3Challenge: 'The little one was worried about finding the right way home through the dark.',
    act3Resolution: 'holding hands, lighting the starlight beacon, and showing gentle bravery together',
    keyProp: 'Luminous Constellation Map'
  },
  {
    id: 'bridge_of_whispers',
    name: 'The Bridge of Whispers',
    summary: 'Helping a sleepy guardian repair or cross a mystical bridge',
    mood: 'tranquil',
    act2Discovery: 'a tired stone guardian sitting beside a bridge whose glowing stepping stones were dim and resting',
    act3Challenge: 'The bridge stones needed gentle cooperation and patience to light up again.',
    act3Resolution: 'taking turns stepping gently and sharing encouraging smiles until every stone glowed amber',
    keyProp: 'Bridge of Whispering Stones'
  },
  {
    id: 'magic_lantern_glow',
    name: 'The Slumber Beacon Lantern',
    summary: 'Lighting bedtime beacons along a dim twilight path',
    mood: 'gentle',
    act2Discovery: 'an ancient brass lantern hung from a bough, waiting for a warm hero spark to light the way',
    act3Challenge: 'The twilight path was shadowy and needed courage to step forward.',
    act3Resolution: 'breathing in calmness and lighting the lantern together, showing that dark shadows are soft and safe',
    keyProp: 'Starlight Slumber Lantern'
  },
  {
    id: 'singing_crystal_pond',
    name: 'The Singing Mirror Tidepool',
    summary: 'Restoring harmonic calm to a shimmering water tidepool',
    mood: 'tranquil',
    act2Discovery: 'a crystal tidepool reflecting the evening stars, humming a slightly hurried ripple melody',
    act3Challenge: 'The water ripples needed calm breathing to settle into a glassy bedtime mirror.',
    act3Resolution: 'taking three slow, deep ocean breaths, watching the waves melt into peaceful stillness',
    keyProp: 'Singing Mirror Tidepool'
  },
  {
    id: 'cloud_sheep_blanket',
    name: 'The Cloud Sheep Quilt',
    summary: 'Untangling a floating cloud sheep to share a bedtime quilt',
    mood: 'gentle',
    act2Discovery: 'a fluffy cloud sheep tangled softly in gentle moonbeams, needing a helping paw to get cozy',
    act3Challenge: 'The golden yarn was in gentle knots that required patience and teamwork.',
    act3Resolution: 'patiently working together to smooth the fleece into a giant warm bedtime blanket for all',
    keyProp: 'Velvet Cloud Quilt'
  },
  {
    id: 'yawning_ancient_tree',
    name: 'The Great Hollow Cedar',
    summary: 'Tucking woodland and star friends into a great hollow tree',
    mood: 'deep_slumber',
    act2Discovery: 'a massive ancient cedar whose hollow trunk was glowing with soft moss and tiny yawn bubbles',
    act3Challenge: 'Every friend needed their own tidy resting cubby before the realm could sleep.',
    act3Resolution: 'tidying toys and bedding neatly into each nook, giving every friend sweet dreams',
    keyProp: 'Ancient Hollow Cedar'
  },
  {
    id: 'tidepool_night_chimes',
    name: 'The Shoreline Conch Chimes',
    summary: 'Placing gentle musical conch shells along the shoreline',
    mood: 'tranquil',
    act2Discovery: 'three spiral conch shells scattered along the powdery sand, waiting to play their evening song',
    act3Challenge: 'The shells needed to be arranged in careful, listening harmony.',
    act3Resolution: 'using quiet listening ears to arrange the shells until a soothing lullaby chord washed across the sand',
    keyProp: 'Singing Conch Shells'
  },
  {
    id: 'glowing_stardust_trail',
    name: 'The Firefly Stardust Trail',
    summary: 'Following firefly trails to a secret cozy resting glade',
    mood: 'mystical',
    act2Discovery: 'a playful cluster of bioluminescent fireflies dancing in a slow, winding spiral',
    act3Challenge: 'The path twisted into unfamiliar territory, calling for a brave exploratory spirit.',
    act3Resolution: 'taking brave little steps hand in hand, discovering that new adventures lead to cozy sanctuaries',
    keyProp: 'Twinkling Firefly Trail'
  },
  {
    id: 'floating_island_hammock',
    name: 'The Velvet Island Hammock',
    summary: 'Weaving a suspended velvet hammock between gentle boughs',
    mood: 'gentle',
    act2Discovery: 'a pair of flowering night boughs framing the calmest view of the starry horizon',
    act3Challenge: 'The hammock needed strong knot-tying and sharing of warm blankets.',
    act3Resolution: 'sharing the softest blankets and testing the swing together with cheerful giggles',
    keyProp: 'Woven Starlight Hammock'
  },
  {
    id: 'moonstone_lullaby',
    name: 'The Harmonic Moonstone',
    summary: 'Chanting the evening lullaby with the realm guardian',
    mood: 'tranquil',
    act2Discovery: 'a smooth pearlescent moonstone resting on a velvet moss pedestal under the stars',
    act3Challenge: 'The stone glows only when friends speak kind truths and open their hearts.',
    act3Resolution: 'sharing gratitude for today\'s small moments, watching the stone blossom into radiant amber warmth',
    keyProp: 'Harmonic Moonstone'
  },
  {
    id: 'kind_dragon_hearth',
    name: 'The Gentle Dragon Hearth',
    summary: 'Warming chamomile tea for a gentle dragon with bedtime hiccups',
    mood: 'gentle',
    act2Discovery: 'a friendly miniature dragon curled beside a stone fireplace, with tiny puffing hiccups',
    act3Challenge: 'The hiccups were making the dragon feel silly and frustrated.',
    act3Resolution: 'taking deep dragon breaths together and sharing a warm cup of herbal water until the hiccups floated away',
    keyProp: 'Hearthstone Fireplace'
  },
  {
    id: 'peaceful_slumber_bell',
    name: 'The Silver Slumber Bell',
    summary: 'Ringing the soft silver bell that lulls the entire realm to sleep',
    mood: 'deep_slumber',
    act2Discovery: 'a delicate silver chime bell suspended from an arch of sleeping vines',
    act3Challenge: 'The bell needed a calm, steady hand so its chime would whisper instead of clatter.',
    act3Resolution: 'gently nudging the clapper with steady patience, sending a wave of drowsy peace across the realm',
    keyProp: 'Silver Slumber Bell'
  }
];

/**
 * Anti-Repetition Banned Phrases Registry
 * Little Hero Adventures - Bedtime Storybook Engine
 */
export const BANNED_BEDTIME_STOCK_PHRASES = [
  'smiled happily beside',
  'looked up at the starry sky',
  'gazed with wonder',
  'twinkled like cheerful fireflies',
  'golden sun had dipped peacefully',
  'all was quiet now',
  'gazed at the quiet, starry night',
  'flew across the starry sky'
];

/**
 * Dynamic Combinatorial Sentence Banks
 * 5+ opening structures per chapter (6 defined per chapter)
 */
export const BEDTIME_OPENING_BANKS = [
  // Chapter 1 Openings (Departure & Gentle Curiosity, subBiome 0) - 6 variants
  [
    (hName, pName, subBiome) => `Deep dusk settled softly over the horizon as velvet midnight slate embraced the outer boundaries of ${subBiome}.`,
    (hName, pName, subBiome) => `With quiet footsteps on the cool evening path, ${hName} ventured toward the peaceful threshold of ${subBiome}.`,
    (hName, pName, subBiome) => `A soothing twilight hush drifted across ${subBiome}, carrying the faint, sweet scent of sleepy night-blossoms.`,
    (hName, pName, subBiome) => `The evening breeze whispered a tranquil welcome as ${hName} arrived at the quiet entryway to ${subBiome}.`,
    (hName, pName, subBiome) => `Lantern light shimmered with a comforting amber glow around ${hName} at the beginning of the journey into ${subBiome}.`,
    (hName, pName, subBiome) => `The vast twilight sky glowed in calm electric cyan and deep indigo as ${hName} paused to take in the quiet beauty of ${subBiome}.`
  ],
  // Chapter 2 Openings (Whimsical Encounter & Gentle Mystery, subBiome 1) - 6 variants
  [
    (hName, pName, subBiome) => `Moving deeper into ${subBiome}, the winding pathway glowed with faint ribbons of bioluminescent emerald and starlight cyan.`,
    (hName, pName, subBiome) => `Walking forward with soft curiosity, footsteps padded gently across the mossy floor of ${subBiome}.`,
    (hName, pName, subBiome) => `Beneath the tranquil starlit boughs of ${subBiome}, a delicate nighttime mystery unfolded before ${hName}.`,
    (hName, pName, subBiome) => `A tiny, musical chime drifted through the peaceful air of ${subBiome}, catching ${hName}'s attention.`,
    (hName, pName, subBiome) => `Soft twilight shadows danced gently across the glistening terrain of ${subBiome} around a curious nook.`,
    (hName, pName, subBiome) => `High overhead, tranquil constellations traced slow, dreamy circles as ${hName} navigated the quiet trails of ${subBiome}.`
  ],
  // Chapter 3 Openings (Calming Cooperative Resolution, subBiome 2) - 6 variants
  [
    (hName, pName, subBiome) => `In the quiet heart of ${subBiome}, a tender bedtime moment called for gentle understanding and cooperation.`,
    (hName, pName, subBiome) => `Facing the gentle nighttime hurdle with quiet focus, ${hName} knelt down beside the sleepy friend in ${subBiome}.`,
    (hName, pName, subBiome) => `The soft glow of evening illuminated ${subBiome} as ${hName} listened closely to the quiet sounds of the glade.`,
    (hName, pName, subBiome) => `With reassuring gentleness, calm footsteps moved along the tranquil clearing of ${subBiome}.`,
    (hName, pName, subBiome) => `A peaceful hush settled over ${subBiome} as the gentle challenge of the evening presented itself.`,
    (hName, pName, subBiome) => `Looking into the tired eyes of the woodland traveler in ${subBiome}, ${hName} felt a wave of comforting empathy.`
  ],
  // Chapter 4 Openings (Curling up in Cozy Starlight Nest, subBiome 3) - 6 variants
  [
    (hName, pName, subBiome) => `Guided by the softest glow of twilight, ${hName} reached the secluded sanctuary of ${subBiome}.`,
    (hName, pName, subBiome) => `In the quietest hollow of ${subBiome}, a plush nest of woven moss and velvet cloud blankets welcomed the weary adventurer.`,
    (hName, pName, subBiome) => `A blanket of deep tranquility draped across ${subBiome}, where every leaf and stardust crystal rested in total peace.`,
    (hName, pName, subBiome) => `The night had softened into perfect stillness as ${hName} settled into the slumber sanctuary in ${subBiome}.`,
    (hName, pName, subBiome) => `With heavy limbs and happy hearts, ${hName} stepped into the comforting warmth of ${subBiome}.`,
    (hName, pName, subBiome) => `The tranquil melody of nocturnal chimes echoed through ${subBiome}, signaling that the grand adventure had reached its bedtime home.`
  ]
];

/**
 * Dynamic Soothing Whisper Lines Banks
 * 12+ soothing whisper lines per chapter
 */
export const BEDTIME_WHISPER_BANKS = [
  // Chapter 1 Whispers (12 lines)
  [
    (hName) => `The evening sky is calm and restful, ${hName}. Soften your shoulders and welcome the peaceful dusk.`,
    (hName) => `Breathe in the cool evening stillness, ${hName}. Tonight is full of gentle rest.`,
    (hName) => `Every little hero rests their weary feet when the evening stars begin to glow, ${hName}.`,
    (hName) => `Feel the quiet blanket of night settling around your room, cozy and snug, ${hName}.`,
    (hName) => `Your hero heart worked hard today, ${hName}; now let the twilight cradle your thoughts.`,
    (hName) => `A soft breath in, a gentle sigh out; peace is here to keep you safe, ${hName}.`,
    (hName) => `The path ahead is tranquil and kind, lighted by warm memories of your day, ${hName}.`,
    (hName) => `Let go of all the busy daytime running, ${hName}; night is your personal peaceful haven.`,
    (hName) => `Listen to the quiet rhythm of the world settling down to rest, ${hName}.`,
    () => `You are cherished and protected, little champion. Dusk brings sweet slumber near.`,
    (hName) => `The soft evening wind whispers that it is safe to close your eyes whenever you wish, ${hName}.`,
    () => `Rest easy, brave explorer; tonight's gentle journey is made of quiet starlight and comfort.`
  ],
  // Chapter 2 Whispers (12 lines)
  [
    (hName) => `You are completely safe with loyal friends nearby, ${hName}. The night is soft and kind.`,
    (hName) => `Every curious mystery in the quiet dark is just a friendly bedtime surprise, ${hName}.`,
    (hName) => `Let your eyelids grow heavy as you follow the gentle glowing path, ${hName}.`,
    (hName) => `Small creatures are finding their cozy nests, just like you are finding yours, ${hName}.`,
    (hName) => `The night holds only kindness and wonder for brave, sleepy heroes like you, ${hName}.`,
    (hName) => `Feel the quiet calm in the air, wrapping around you like a velvet quilt, ${hName}.`,
    (hName) => `Soft footsteps, gentle thoughts, and peaceful breathing guide our way tonight, ${hName}.`,
    (hName) => `When we walk together with patience, every shadow turns into a warm friend, ${hName}.`,
    (hName) => `Notice how still the night has become, humming a sweet and quiet lullaby, ${hName}.`,
    (hName) => `Rest your brave mind, ${hName}; every bedtime mystery resolves into peaceful slumber.`,
    (hName) => `Kindness shines brighter than any lantern in the tranquil night, ${hName}.`,
    (hName) => `A peaceful world rests all around you, watching over your cozy bedtime journey, ${hName}.`
  ],
  // Chapter 3 Whispers (12 lines)
  [
    (hName) => `Kindness and gentle patience always light the quiet way home, ${hName}.`,
    (hName) => `Feel your muscles soften and melt, letting go of every little worry, ${hName}.`,
    (hName) => `When we help someone else rest easy, our own hearts grow warm and peaceful, ${hName}.`,
    (hName) => `Take a long, slow breath out, ${hName}; the challenge is softly resolved, and all is well.`,
    (hName) => `A gentle heart is the greatest superpower in the whole universe, ${hName}.`,
    (hName) => `Everything is solved with quiet teamwork; now sweet slumber can arrive, ${hName}.`,
    (hName) => `Let the warm glow of kindness wrap around your shoulders like a soft blanket, ${hName}.`,
    (hName) => `Breathe in peace, breathe out calm; you have done something truly wonderful tonight, ${hName}.`,
    (hName) => `Sweet dreams belong to those who share their warmth with the world, ${hName}.`,
    (hName) => `The gentle night shines with proud affection for the kindness you showed today, ${hName}.`,
    (hName) => `Quiet confidence fills your chest as night tucks every friend into bed, ${hName}.`,
    (hName) => `Rest peacefully knowing that patience and goodness made someone safe tonight, ${hName}.`
  ],
  // Chapter 4 Whispers (12 lines)
  [
    (hName) => `Close your tired eyes, brave hero. Sleep is here, warm, safe, and sweet. Goodnight, ${hName}.`,
    (hName) => `Inhale peaceful dreams for four slow counts, exhale all thoughts for four slow counts, ${hName}.`,
    (hName) => `Your bed is soft, your room is safe, and tomorrow awaits with joyful adventures, ${hName}.`,
    (hName) => `Let your breathing become as slow and rhythmic as gentle ocean waves, ${hName}.`,
    (hName) => `Snuggle deep under your blankets, little champion; you have earned this sweet rest, ${hName}.`,
    (hName) => `The stars keep a quiet vigil over your sleeping room until the morning arrives, ${hName}.`,
    (hName) => `Feel the heavy, warm comfort spreading from your toes all the way to your forehead, ${hName}.`,
    (hName) => `Rest your brave head on the pillow, ${hName}; your loyal pet is purring softly at your side.`,
    (hName) => `All quests are done, all toys are sleeping, and the night belongs to your sweet dreams, ${hName}.`,
    (hName) => `Drift away on gentle starlight clouds into the softest, happiest slumber, ${hName}.`,
    (hName) => `Whisper goodnight to the adventure, and hello to the most peaceful dreams, ${hName}.`,
    (hName) => `Sleep tight, sweet hero. You are loved, you are safe, and all is wonderfully well, ${hName}.`
  ]
];

/**
 * Procedural Combinatorial Bedtime Story Generator (~180-220 words per chapter)
 * Combinatorial Dynamic Story Weaver with 12+ distinct archetypes per realm.
 * Output rich structured sceneDescriptor payloads and strictly zero pink/purple palette.
 */
// Short "wise companion" lines for the offline weaver. Each chapter picks one by seed so
// offline stories no longer repeat the same sentence every night.
const WEAVER_COMFORT_LINES = [
  'Every brave explorer knows that true comfort begins with a calm mind, tidy preparations, and a peaceful heart.',
  'The best adventures start when we pack a little kindness and leave all our worries at the door.',
  'A steady breath and a gentle heart are the only gear a night traveler really needs.',
  'When the day grows quiet, even the smallest steps feel like the start of something wonderful.',
  'Slow footsteps and soft thoughts make the friendliest path through the evening.',
  'Tonight there is nothing to hurry for, only wonders to notice along the way.'
];
const WEAVER_SAFE_LINES = [
  'You are completely safe here, because true friends always watch over each other in the quiet dark.',
  'No one walks alone tonight, because good friends keep each other company until morning.',
  'There is room beside us for everyone, and the night is kinder when it is shared.',
  'Take your time, little one, because friends are patient and the stars are in no rush.',
  'You are in good company now, and good company makes even the dark feel like a blanket.',
  'Everything is calm here, and calm feels even bigger when friends are near.'
];
const WEAVER_PRAISE_LINES = [
  'You were magnificent today, brave hero; you helped others, showed courage, and brought warmth wherever you walked.',
  'What a day you had, kind hero; every helping hand and gentle word made the world a little brighter.',
  'You carried kindness all day long, and tonight it can rest with you.',
  'Well done, brave heart; you tried your best, and your best was full of care.',
  'You made good choices today, and the whole night is proud of you.',
  'Thank you for being gentle and brave, because that is the kind of hero everyone sleeps better beside.'
];
const pickWeaverLine = (bank, seed, offset) => bank[Math.abs((seed | 0) + offset * 7) % bank.length];

const WEAVER_SIMPLE_COMFORT_LINES = [
  'We are ready for a soft, calm night.',
  'Kind hearts make bedtime cozy.',
  'Slow steps keep the night peaceful.',
  'We can take our time under the stars.'
];
const WEAVER_SIMPLE_SAFE_LINES = [
  'You are safe with us tonight.',
  'Friends stay close in the quiet dark.',
  'We will help you feel warm and calm.',
  'Everything is soft and friendly here.'
];
const WEAVER_SIMPLE_PRAISE_LINES = [
  'You did a great job today, little hero.',
  'You were kind and brave all day long.',
  'Thank you for having such a gentle heart.',
  'Now it is time for warm, happy dreams.'
];

function resolveWeaverAgeBand(options = {}) {
  const rawBand = typeof options?.ageBand === 'string' ? options.ageBand.trim() : '';
  if (rawBand === '3-4' || rawBand === '5-6' || rawBand === '7-8') return rawBand;
  const rawReading = typeof options?.readingLevel === 'string' ? options.readingLevel.trim().toLowerCase() : '';
  if (rawReading === 'pre_reader') return '3-4';
  if (rawReading === 'early') return '5-6';
  if (rawReading === 'independent') return '7-8';
  // Default to the full ~180-220 word prose for backward compatibility with callers that omit ageBand/readingLevel.
  return '7-8';
}

function pronounForms(raw, allowIt = false) {
  const p = typeof raw === 'string' ? raw.trim().toLowerCase() : 'they';
  if (p === 'she') return { subj: 'she', Subj: 'She', obj: 'her', poss: 'her', Poss: 'Her', was: 'was', feels: 'feels', smiles: 'smiles', nods: 'nods', steps: 'steps', climbs: 'climbs', curls: 'curls', rests: 'rests', has: 'has' };
  if (p === 'he') return { subj: 'he', Subj: 'He', obj: 'him', poss: 'his', Poss: 'His', was: 'was', feels: 'feels', smiles: 'smiles', nods: 'nods', steps: 'steps', climbs: 'climbs', curls: 'curls', rests: 'rests', has: 'has' };
  if (allowIt && p === 'it') return { subj: 'it', Subj: 'It', obj: 'it', poss: 'its', Poss: 'Its', was: 'was', feels: 'feels', smiles: 'smiles', nods: 'nods', steps: 'steps', climbs: 'climbs', curls: 'curls', rests: 'rests', has: 'has' };
  return { subj: 'they', Subj: 'They', obj: 'them', poss: 'their', Poss: 'Their', was: 'were', feels: 'feel', smiles: 'smile', nods: 'nod', steps: 'step', climbs: 'climb', curls: 'curl', rests: 'rest', has: 'have' };
}

function matchesAnyAvoid(text, avoidTopics) {
  if (!text || !Array.isArray(avoidTopics) || !avoidTopics.length) return false;
  const lower = String(text).toLowerCase();
  return avoidTopics.some((t) => {
    const clean = String(t || '').trim().toLowerCase();
    return clean.length > 1 && lower.includes(clean);
  });
}

function normalizeWeaverFriends(list, avoidTopics = []) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    if (out.length >= 2) break;
    const rawName = typeof item === 'string' ? item : item?.name;
    const name = String(rawName || '').replace(/\s+/g, ' ').trim().slice(0, 24);
    if (!name || matchesAnyAvoid(name, avoidTopics)) continue;
    if (out.some((f) => f.name.toLowerCase() === name.toLowerCase())) continue;
    const role = typeof item === 'object' ? String(item?.role || '').replace(/\s+/g, ' ').trim().slice(0, 24) : '';
    const trait = typeof item === 'object' ? String(item?.trait || '').replace(/\s+/g, ' ').trim().slice(0, 24) : '';
    out.push({
      name,
      role: matchesAnyAvoid(role, avoidTopics) ? '' : role,
      trait: matchesAnyAvoid(trait, avoidTopics) ? '' : trait
    });
  }
  return out;
}

function formatFriendNames(friends) {
  if (!friends.length) return '';
  if (friends.length === 1) return friends[0].name;
  return `${friends[0].name} and ${friends[1].name}`;
}

function toneAdjective(tone, ageBand) {
  if (tone === 'silly') return ageBand === '3-4' ? 'giggly' : 'gently playful';
  if (tone === 'cozy') return ageBand === '3-4' ? 'snug' : 'warm and cozy';
  if (tone === 'adventurous') return ageBand === '3-4' ? 'curious' : 'wondrous';
  return ageBand === '3-4' ? 'soft' : 'calm and peaceful';
}


export function generateProceduralBedtimeStory(
  realmId = 'space',
  moralId = 'brave_dark',
  heroName = 'Little Hero',
  activePetName = 'Rex',
  customWish = '',
  chapterIndex = 0,
  userChoices = [],
  seed = null,
  options = {}
) {
  const opts = options && typeof options === 'object' ? options : {};
  const realm = getBedtimeRealm(realmId);
  const moral = BEDTIME_MORALS.find(m => m.id === moralId) || BEDTIME_MORALS[0];
  const hName = heroName || 'Little Hero';
  const pName = activePetName || 'Rex';
  const safeChoices = Array.isArray(userChoices) ? userChoices : [];
  const choiceText = (safeChoices[chapterIndex - 1] || '').trim();

  const ageBand = resolveWeaverAgeBand(opts);
  const heroP = pronounForms(opts.pronouns, false);
  const petP = pronounForms(opts.petPronouns, true);
  const tone = typeof opts.tone === 'string' ? opts.tone.trim().toLowerCase() : 'calm';
  const toneWord = toneAdjective(tone, ageBand);
  const avoidTopics = Array.isArray(opts.avoidTopics) ? opts.avoidTopics : [];

  const safeInterests = (Array.isArray(opts.heroInterests) ? opts.heroInterests : [])
    .map((item) => String(item || '').replace(/\s+/g, ' ').trim().slice(0, 24))
    .filter((item) => item && !matchesAnyAvoid(item, avoidTopics));
  const topInterest = safeInterests[0] || '';

  const safeHabits = (Array.isArray(opts.focusHabits) ? opts.focusHabits : [])
    .map((item) => String(item || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40))
    .filter((item) => item && !matchesAnyAvoid(item, avoidTopics));
  const topHabit = safeHabits[0] || '';

  const selectedFriends = normalizeWeaverFriends(opts.selectedFriends, avoidTopics);
  const friendNames = formatFriendNames(selectedFriends);
  const rawSequelTitle = typeof opts.sequelTitle === 'string' ? opts.sequelTitle.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  const sequelTitle = rawSequelTitle && !matchesAnyAvoid(rawSequelTitle, avoidTopics) ? rawSequelTitle : '';

  // High-entropy rotation incorporating seed entropy and child/realm inputs
  const nameHash = String(hName + pName + realm.id + moral.id).split('').reduce((acc, c) => acc + c.charCodeAt(0), 0);
  const entropy = (typeof seed === 'number' && !isNaN(seed))
    ? seed
    : (Date.now() + Math.floor(Math.random() * 2147483647));
  const combinedSeed = Math.abs((entropy ^ (nameHash * 31) ^ (Number(chapterIndex || 0) * 1009)) | 0);

  const archetypeIdx = (combinedSeed + Number(chapterIndex || 0)) % PLOT_ARCHETYPES.length;
  const archetype = PLOT_ARCHETYPES[archetypeIdx] || PLOT_ARCHETYPES[0];

  const chIdx = Math.max(0, Math.min(3, Number(chapterIndex || 0)));
  const subBiome = realm.subBiomes[chIdx % realm.subBiomes.length];
  const choiceProp = choiceText ? choiceText.replace(/[^\w\s]/gi, '').trim() : archetype.keyProp;

  // Select dynamic opening and whisper line from combinatorial banks
  const openingFn = BEDTIME_OPENING_BANKS[chIdx][combinedSeed % BEDTIME_OPENING_BANKS[chIdx].length];
  const openingSentence = openingFn(hName, pName, subBiome);

  const whisperFn = BEDTIME_WHISPER_BANKS[chIdx][combinedSeed % BEDTIME_WHISPER_BANKS[chIdx].length];
  const whisperLine = ageBand === '3-4'
    ? (chIdx === 3 ? `Goodnight, ${hName}. Sleep tight and have sweet dreams.` : `You are safe and cozy tonight, ${hName}.`)
    : whisperFn(hName);

  // Scene descriptor weather particles mapping based on realm
  let weatherParticles = 'fireflies';
  if (realm.id === 'space') weatherParticles = 'starlight_snow';
  else if (realm.id === 'starlight_cove' || realm.id === 'coral_sanctuary' || realm.id === 'pirate_lagoon') weatherParticles = 'gentle_bubbles';
  else if (realm.id === 'whispering_woods' || realm.id === 'dino_jungle') weatherParticles = 'bioluminescent_spores';
  else if (realm.id === 'cloud_kingdom' || realm.id === 'enchanted_castle') weatherParticles = 'aurora_ribbons';

  const explorerPalette = {
    ambient: '#09141e',
    directional: realm.accentColor || '#00d2d3',
    accent: '#ffb961'
  };

  if (chIdx === 0) {
    let text;
    if (ageBand === '3-4') {
      const sequelLine = sequelTitle ? `${hName} smiled and thought about "${sequelTitle}." ` : '';
      const friendLine = friendNames ? `${friendNames} waved hello and walked beside ${heroP.obj}. ` : '';
      const interestLine = topInterest ? `${heroP.Subj} carried a little ${topInterest} charm in ${heroP.poss} pocket. ` : '';
      const wishLine = customWish
        ? `${hName} remembered a warm bedtime wish: "${customWish}." `
        : (topHabit ? `${hName} did a great job with ${topHabit} today. ` : `${hName} had a happy, kind day. `);
      text = `Night came softly to ${realm.name}. ${hName} walked down the quiet path under the stars. ${sequelLine}${friendLine}A faithful companion gave ${petP.poss} tail a happy wag and stayed close. ${interestLine}${heroP.Subj} packed ${choiceProp} and warm socks in ${heroP.poss} bag. "${pickWeaverLine(WEAVER_SIMPLE_COMFORT_LINES, combinedSeed, 0)}" ${wishLine}The air felt ${toneWord} on ${heroP.poss} cheeks. Step by slow step, ${hName} walked into the gentle night.`;
    } else if (ageBand === '5-6') {
      const sequelLine = sequelTitle ? `Still smiling from "${sequelTitle}," ${hName} felt ready for a new gentle tale. ` : '';
      const friendLine = friendNames ? `Returning ${selectedFriends.length === 1 ? 'friend' : 'friends'} ${friendNames} joined ${heroP.obj} along the glowing trail. ` : '';
      const interestLine = topInterest ? `${heroP.Subj} tucked a tiny ${topInterest} keepsake beside ${choiceProp}. ` : '';
      const wishLine = customWish
        ? `Tonight felt extra warm because of a special bedtime wish: "${customWish}." `
        : (topHabit ? `${hName} felt proud of practicing ${topHabit} today. ` : `${hName} smiled about all the kind moments from today. `);
      text = `Twilight settled gently over ${subBiome} in ${realm.name}. ${hName} set out on a ${toneWord} bedtime walk. ${sequelLine}${friendLine}${heroP.Subj} packed ${choiceProp} and warm socks neatly inside ${heroP.poss} bag. ${interestLine}A faithful companion straightened ${petP.poss} cozy collar and nudged ${heroP.obj} with a happy murmur: "${pickWeaverLine(WEAVER_COMFORT_LINES, combinedSeed, 0)}" ${wishLine}The cool evening breeze brushed across ${heroP.poss} cheeks, carrying away the busy energy of the day. With relaxed shoulders and a calm heart, ${hName} stepped forward into the quiet night.`;
    } else {
      const sequelLine = sequelTitle ? `Fresh from the memories of "${sequelTitle}," ${hName} wondered what gentle surprise tonight would bring. ` : '';
      const friendLine = friendNames ? `Familiar ${selectedFriends.length === 1 ? 'friend' : 'friends'} ${friendNames} met ${heroP.obj} by the lantern post, eager to share the walk. ` : '';
      const interestLine = topInterest ? `${heroP.Subj} even brought along a favorite ${topInterest} sketchbook tucked beside ${choiceProp}. ` : '';
      const wishSentence = customWish
        ? `Tonight was extra comforting because ${hName}'s family had shared a tender bedtime wish: "${customWish}". `
        : (topHabit
          ? `${hName} paused to feel proud of today's steady effort with ${topHabit} and every kind word shared along the way. `
          : `${hName} paused to reflect on today's heroic moments, from brushing teeth thoroughly to speaking kindly to family and friends. `);
      text = `${openingSentence} ${sequelLine}${heroP.Poss} ${toneWord} bedtime journey was just unfolding, guided by the soft, rhythmic hum of evening crickets and gentle night breezes. ${friendLine}Together, ${heroP.subj} made sure ${heroP.poss} bedtime satchel was packed with care, placing ${choiceProp} securely alongside warm woolly socks and ${heroP.poss} favorite explorer journal. ${interestLine}A faithful companion adjusted ${petP.poss} soft explorer collar with quiet satisfaction, giving a cheerful tail swish to signal that everything was in its proper place, nudging the satchel closed with a reassuring murmur: "${pickWeaverLine(WEAVER_COMFORT_LINES, combinedSeed, 0)}" ${wishSentence}The cool evening air brushed gently against ${heroP.poss} cheeks, carrying away the busy energy of the afternoon. Each slow, relaxed step along the emerald-bordered trail felt lighter than the last, as the world prepared for peaceful slumber. With ${heroP.poss} shoulders loosening and mind settling into quiet comfort, ${heroP.subj} walked forward into the embrace of the tranquil twilight.`;
    }

    const sceneDescriptor = {
      environmentBiome: subBiome,
      timeOfNight: 'twilight_arrival',
      weatherParticles,
      cameraWork: 'orbit_pan',
      heroAction: 'walking_with_lantern',
      petAction: 'trotting_beside',
      keyProps: ['Starlight Lantern', subBiome, 'Glowing Explorer Path'],
      lightingPalette: explorerPalette
    };

    return {
      chapterIndex: 0,
      chapterNumber: 1,
      title: ageBand === '3-4' ? 'Chapter 1: A Quiet Walk' : 'Chapter 1: The Evening Departure',
      subtitle: `${realm.name} - Under the Twilight Sky`,
      text,
      chapterText: text,
      whisperLine,
      sleepyCue: ageBand === '3-4' ? 'Take one slow, cozy breath.' : 'Take one slow, deep breath as the evening stars begin to glow.',
      moralReflection: 'Every great journey begins with a brave little first step into the quiet evening.',
      choices: realm.act1DefaultChips.map(c => c.text),
      sceneMood: 'tranquil',
      sceneDescriptor,
      prompt: 'The evening trail is quiet and welcoming.',
      promptQuestion: 'The evening trail is quiet and welcoming.',
      defaultChips: realm.act1DefaultChips,
      suggestionChips: realm.act1DefaultChips,
      isSleepingEnd: false,
      archetypeId: archetype.id
    };
  }

  if (chIdx === 1) {
    let text;
    if (ageBand === '3-4') {
      const friendLine = friendNames ? `${friendNames} peeked softly beside ${hName}. ` : '';
      const interestLine = topInterest ? `${hName} shared a happy ${topInterest} smile. ` : '';
      text = `Soft leaves rustled in ${realm.name}. ${hName} looked into a cozy nook. There sat ${archetype.act2Discovery}, blinking sleepy eyes. ${friendLine}${hName} stepped up slowly and held out ${choiceProp}. ${heroP.Subj} made a warm golden light. A quiet voice offered a gentle word: "${pickWeaverLine(WEAVER_SIMPLE_SAFE_LINES, combinedSeed, 1)}" ${interestLine}The little friend snuggled close and felt safe and warm.`;
    } else if (ageBand === '5-6') {
      const friendLine = friendNames ? `${friendNames} leaned in quietly to help ${hName}. ` : '';
      const interestLine = topInterest ? `Thinking of ${heroP.poss} love for ${topInterest}, ${heroP.subj} stayed curious and calm. ` : '';
      text = `A gentle hush wrapped around ${subBiome} as tiny dewdrops sparkled on the sleepy leaves. ${hName} followed a soft rustling sound toward a cozy nook. Resting there was ${archetype.act2Discovery}, blinking drowsy eyes in the quiet evening. ${friendLine}${hName} stepped forward with slow care, holding up ${choiceProp} to share a warm amber glow. ${interestLine}A quiet voice offered a calm whisper: "${pickWeaverLine(WEAVER_SAFE_LINES, combinedSeed, 1)}" The little friend snuggled closer, warmed by such kind care.`;
    } else {
      const friendLine = friendNames ? `${friendNames} stood calmly beside ${heroP.obj}, watching with bright, encouraging eyes. ` : '';
      const interestLine = topInterest ? `Drawing on ${heroP.poss} favorite ${topInterest} curiosity, ${heroP.subj} noticed every gentle detail. ` : '';
      text = `${openingSentence} The soothing atmosphere surrounded the glade with a blanket of quiet, as dew drops sparkled peacefully along the sleepy fern leaves. Soft rustling guided the way forward toward a sheltered alcove. There, resting quietly under a canopy of velvety night leaves, was ${archetype.act2Discovery}. The little friend blinked drowsy eyes, shivering just a tiny bit in the stillness of the unfamiliar evening. ${friendLine}${hName} stepped forward with slow, gentle care, holding up ${choiceProp} to cast a warm, comforting amber glow across the moss. ${interestLine}Offering gentle, warm reassurance that washed away every trace of nervousness, a quiet voice whispered: "${pickWeaverLine(WEAVER_SAFE_LINES, combinedSeed, 1)}" The sweet creature snuggled closer against the moss, feeling the reassuring presence of kindness and warmth. A profound sense of peaceful friendship filled the glade as ${heroP.subj} prepared to solve the evening's gentle puzzle together.`;
    }

    const sceneDescriptor = {
      environmentBiome: subBiome,
      timeOfNight: 'starlit_journey',
      weatherParticles: 'aurora_ribbons',
      cameraWork: 'follow_walk',
      heroAction: 'discovering_landmark',
      petAction: 'sniffing_clue',
      keyProps: [choiceProp, archetype.keyProp, 'Shimmering Moon-Flowers'],
      lightingPalette: explorerPalette
    };

    return {
      chapterIndex: 1,
      chapterNumber: 2,
      title: ageBand === '3-4' ? 'Chapter 2: A New Friend' : 'Chapter 2: The Curious Discovery',
      subtitle: 'Helpful Senses & Quiet Wonders',
      text,
      chapterText: text,
      whisperLine,
      sleepyCue: ageBand === '3-4' ? 'Listen to the soft, quiet night.' : 'Notice how soft the night sounds are, like a whispered lullaby.',
      moralReflection: 'Noticing when someone needs a friend is a true superhero superpower.',
      choices: realm.act2DefaultChips.map(c => c.text),
      sceneMood: 'mystical',
      sceneDescriptor,
      prompt: 'A gentle bedtime mystery unfolds peacefully.',
      promptQuestion: 'A gentle bedtime mystery unfolds peacefully.',
      defaultChips: realm.act2DefaultChips,
      suggestionChips: realm.act2DefaultChips,
      isSleepingEnd: false,
      archetypeId: archetype.id
    };
  }

  if (chIdx === 2) {
    let text;
    if (ageBand === '3-4') {
      const friendLine = friendNames ? `${friendNames} helped too, with gentle hands. ` : '';
      text = `${hName} wanted to help the sleepy friend. ${archetype.act3Challenge} ${heroP.Subj} took a slow breath and smiled. ${friendLine}With calm care, ${heroP.subj} helped through ${archetype.act3Resolution}. The little friend let out a big, cozy sigh and tucked into a warm blanket. Warm amber light filled the glade. ${hName} felt calm and proud of ${heroP.poss} kind heart.`;
    } else if (ageBand === '5-6') {
      const friendLine = friendNames ? `${friendNames} pitched in right beside ${heroP.obj} with patient care. ` : '';
      text = `In the quiet heart of ${subBiome}, ${hName} saw that the little friend needed help with ${moral.name.toLowerCase()}. ${archetype.act3Challenge} ${heroP.Subj} remembered a kind truth: "${moral.tagline}." ${heroP.Subj} ${heroP.nods} with a calm smile. ${friendLine}Working gently with patient care, ${heroP.subj} helped through ${archetype.act3Resolution}. The little friend let out a happy sigh and snuggled into a soft blanket. A warm amber glow filled the clearing as ${hName} felt ${heroP.poss} shoulders relax.`;
    } else {
      const friendLine = friendNames ? `${friendNames} joined right in alongside ${heroP.obj}, making the teamwork feel effortless and warm. ` : '';
      text = `${openingSentence} In this tranquil setting, it became clear that ${heroP.poss} new little friend was facing a bedtime hurdle: ${moral.tagline.toLowerCase()}. ${archetype.act3Challenge} A gentle thought came to mind: "Remember, brave explorer, ${moral.moralGuidance.toLowerCase()}" ${hName} nodded with a peaceful smile, practicing ${moral.name.toLowerCase()} with heartfelt care. ${friendLine}Working together with quiet patience, ${hName} demonstrated true heroic character through ${archetype.act3Resolution}. A gentle action of warmth and care showed how simple and wonderfully rewarding it feels to do the right thing. The little friend let out a long, contented sigh of pure relief, nuzzling deep into the soft, warm blanket. A gentle amber glow illuminated the entire clearing, dissolving every worry into nighttime stillness. ${hName} felt every muscle soften, knowing kindness had made the world a safer, cozier place tonight. With peaceful harmony restored, the journey turned toward sweet slumber.`;
    }

    const sceneDescriptor = {
      environmentBiome: subBiome,
      timeOfNight: 'starlit_journey',
      weatherParticles: 'fireflies',
      cameraWork: 'follow_walk',
      heroAction: 'helping_obstacle',
      petAction: 'glowing_magic',
      keyProps: [archetype.keyProp, 'Amber Glow Beacon', 'Slumber Flowers'],
      lightingPalette: explorerPalette
    };

    return {
      chapterIndex: 2,
      chapterNumber: 3,
      title: ageBand === '3-4' ? 'Chapter 3: Kind Helpers' : 'Chapter 3: The Lesson of the Stars',
      subtitle: moral.name,
      text,
      chapterText: text,
      whisperLine,
      sleepyCue: ageBand === '3-4' ? 'Blow out one soft breath like a gentle breeze.' : 'Breathe out slowly, blowing away all the day\'s busy thoughts like dandelion seeds.',
      moralReflection: moral.slumberResolution,
      choices: realm.act3DefaultChips.map(c => c.text),
      sceneMood: 'gentle',
      sceneDescriptor,
      prompt: 'Kindness and cooperation bring peaceful harmony.',
      promptQuestion: 'Kindness and cooperation bring peaceful harmony.',
      defaultChips: realm.act3DefaultChips,
      suggestionChips: realm.act3DefaultChips,
      isSleepingEnd: false,
      archetypeId: archetype.id
    };
  }

  // Chapter 4: Curling Up in Cozy Starlight Nest, Drifting off to Sleep
  let text;
  if (ageBand === '3-4') {
    const friendLine = friendNames ? `${friendNames} whispered goodnight from a cozy nest nearby. ` : '';
    text = `Now it was time to sleep in ${realm.name}. ${friendLine}${hName} climbed into ${heroP.poss} soft, warm bed. ${heroP.Poss} toes felt cozy and heavy. A faithful companion curled up beside ${heroP.obj} and rested ${petP.poss} sleepy head, letting out a big, slow yawn. ${hName} yawned too and snuggled into ${heroP.poss} pillow. "${pickWeaverLine(WEAVER_SIMPLE_PRAISE_LINES, combinedSeed, 2)}" Breathe in softly. Breathe out slowly. Goodnight, ${hName}. Sweet dreams.`;
  } else if (ageBand === '5-6') {
    const friendLine = friendNames ? `${friendNames} waved a sleepy goodnight before tucking in nearby. ` : '';
    text = `The softest starlight glowed over ${subBiome} as bedtime arrived. ${friendLine}${hName} climbed into ${heroP.poss} cozy bed, feeling warm and sleepy from ${heroP.poss} toes up to ${heroP.poss} eyes. A faithful companion curled into a snug circle beside ${heroP.obj}, resting ${petP.poss} chin on ${petP.poss} paws and letting out a big, cozy yawn. ${hName} yawned right back and sank deeper into ${heroP.poss} soft pillow. A gentle voice whispered: "${pickWeaverLine(WEAVER_PRAISE_LINES, combinedSeed, 2)}" Breathe in slowly for four calm counts, and breathe out softly for four calm counts. Close your eyes, ${hName}, and drift into sweet, peaceful dreams.`;
  } else {
    const friendLine = friendNames ? `${friendNames} shared one last warm wave before settling into cozy starlight hammocks nearby. ` : '';
    text = `${openingSentence} The little forest creature was already nestled in its hammock, breathing peacefully with soft, rhythmic murmurs of deep content. ${friendLine}${hName} climbed into ${heroP.poss} cozy bed, feeling a wonderful, heavy warmth spreading from ${heroP.poss} toes all the way up to ${heroP.poss} eyelids. A faithful companion curled into a soft, fluffy circle at ${hName}'s side, resting ${petP.poss} sleepy chin on ${petP.poss} paws and letting out an enormous, cozy yawn. That gentle yawn was so wonderfully contagious that ${hName} let out a slow, cozy yawn too, sinking deeper into ${heroP.poss} soft pillows. A warm whisper echoed into the calm twilight: "${pickWeaverLine(WEAVER_PRAISE_LINES, combinedSeed, 2)}" Now breathe in the cool stillness for four slow, peaceful counts... hold the quiet comfort... and breathe out softly for four relaxing counts. The sky dimmed to midnight slate as glowing aurora ribbons faded into a gentle, sleepy lullaby. Close your eyes, brave champion, and drift into sweet dreams where starlight watches over you until the sun returns.`;
  }

  const sceneDescriptor = {
    environmentBiome: subBiome,
    timeOfNight: 'deep_slumber_sanctuary',
    weatherParticles: 'starlight_snow',
    cameraWork: 'crane_descend_nest',
    heroAction: 'curled_asleep',
    petAction: 'sleeping_curled',
    keyProps: ['Cozy Slumber Nest', 'Velvet Blankets', 'Bedtime Lantern'],
    lightingPalette: explorerPalette
  };

  return {
    chapterIndex: 3,
    chapterNumber: 4,
    title: ageBand === '3-4' ? 'Chapter 4: Time for Sleep' : 'Chapter 4: The Slumber Sanctuary',
    subtitle: 'Cozy Dreams & Goodnight',
    text,
    chapterText: text,
    whisperLine,
    sleepyCue: ageBand === '3-4' ? 'Breathe in softly... breathe out slowly...' : 'Inhale peace for 4 seconds... exhale dreams for 4 seconds...',
    moralReflection: moral.slumberResolution,
    choices: [],
    sceneMood: 'deep_slumber',
    sceneDescriptor,
    prompt: 'Sleep tight, brave hero. Sweet dreams.',
    promptQuestion: 'Sleep tight, brave hero. Sweet dreams.',
    defaultChips: [],
    suggestionChips: [],
    isSleepingEnd: true,
    archetypeId: archetype.id
  };
}

let storyIdSequence = 0;

function generateUniqueStoryId() {
  storyIdSequence += 1;
  if (globalThis.crypto?.getRandomValues) {
    const bytes = new Uint32Array(2);
    globalThis.crypto.getRandomValues(bytes);
    const suffix = bytes[0].toString(16).padStart(8, '0') + bytes[1].toString(16).padStart(8, '0');
    return `story_${Date.now()}_${storyIdSequence}_${suffix}`;
  }
  return `story_${Date.now()}_${storyIdSequence}`;
}

/**
 * Generate a complete 4-Chapter Bedtime Story Payload
 * Conforms to PROJECT.md § Interface Contracts.
 */
export function generateFullBedtimeStory(
  realmId = 'space',
  moralId = 'brave_dark',
  heroName = 'Little Hero',
  activePetName = 'Rex',
  customWish = '',
  userChoices = [],
  seed = null,
  options = {}
) {
  const realm = getBedtimeRealm(realmId);
  const moral = BEDTIME_MORALS.find(m => m.id === moralId) || BEDTIME_MORALS[0];
  const hName = heroName || 'Little Hero';
  const pName = activePetName || 'Rex';

  const baseEntropy = (typeof seed === 'number' && !isNaN(seed))
    ? seed
    : (Date.now() + Math.floor(Math.random() * 2147483647));

  const ch1 = generateProceduralBedtimeStory(realm.id, moral.id, hName, pName, customWish, 0, userChoices, baseEntropy, options);
  const ch2 = generateProceduralBedtimeStory(realm.id, moral.id, hName, pName, customWish, 1, userChoices, baseEntropy, options);
  const ch3 = generateProceduralBedtimeStory(realm.id, moral.id, hName, pName, customWish, 2, userChoices, baseEntropy, options);
  const ch4 = generateProceduralBedtimeStory(realm.id, moral.id, hName, pName, customWish, 3, userChoices, baseEntropy, options);

  const nameHash = String(hName + pName + realm.id + moral.id).split('').reduce((acc, c) => acc + c.charCodeAt(0), 0);
  const combinedSeed = Math.abs((baseEntropy ^ (nameHash * 31)) | 0);
  const archetype = PLOT_ARCHETYPES[combinedSeed % PLOT_ARCHETYPES.length];

  return {
    success: true,
    storyId: generateUniqueStoryId(),
    title: `${hName} and ${pName}'s ${realm.name} Journey`,
    theme: moral.id,
    realm: realm.id,
    realmId: realm.id,
    realmName: realm.name,
    moralId: moral.id,
    heroName: hName,
    petName: pName,
    seed: baseEntropy,
    archetypeId: archetype.id,
    chapters: [ch1, ch2, ch3, ch4]
  };
}


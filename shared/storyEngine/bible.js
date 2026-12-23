// Story Bible: the fixed cast, motivations and plot skeleton shared by every chapter of one story.
// The bible is planned once (chapter 1), returned to the client, and sent back with each later
// chapter request, so the server stays stateless. Anything arriving from a client or an LLM is
// re-normalized here -- never trusted.

import { cleanField, matchesAvoidTopic } from './safety.js';
import { slug } from './json.js';
import { pickUnusedCombo, PROBLEM_TYPES, TWIST_TYPES, cleanProblemType, cleanTwistType } from './ledger.js';
import { reservedFriendNames, friendNameIdeas } from './friendNames.js';

export const TONES = ['calm', 'cozy', 'silly', 'adventurous'];

const TONE_GUIDE = {
  calm: 'very calm, slow and soothing, with soft sensory detail',
  cozy: 'warm, snuggly and reassuring, full of comforting small details',
  silly: 'gently playful and giggly with harmless silliness, but always winding down toward sleep',
  adventurous: 'a gentle quest with wonder and mild excitement, never frightening, easing toward sleep'
};

export function toneGuide(tone) {
  return TONE_GUIDE[tone] || TONE_GUIDE.calm;
}

const CHARACTER_PRONOUNS = ['they', 'she', 'he', 'it'];

/**
 * The companion pet is a real, living creature (never a toy), and, like the hero, is not given
 * a gender from its name. Returns '' when the story has no pet.
 */
export function petRule(request) {
  if (!request.petName) return '';
  const kind = request.petSpecies ? ` ${request.petSpecies}` : ' creature';
  const living = `${request.petName} is a real, living${kind} who walks and talks beside the child, never a toy, plush, puppet, figurine or miniature.`;
  if (request.petPronouns === 'she') return `${living} Refer to ${request.petName} by name or with she/her.`;
  if (request.petPronouns === 'he') return `${living} Refer to ${request.petName} by name or with he/him.`;
  return `${living} Refer to ${request.petName} by name, "they" or "it"; never he/she/his/her.`;
}
/** Parent's topics to avoid, stated to the model (they are also enforced after writing). */
export function avoidRule(request) {
  const topics = Array.isArray(request.avoidTopics) ? request.avoidTopics.filter(Boolean).slice(0, 20) : [];
  return topics.length ? `The parent asked that these never appear in the story, not even in passing: ${topics.join(', ')}.` : '';
}
export function heroPronounRule(request) {
  const name = request.heroName;
  if (request.pronouns === 'she') return `Refer to ${name} with she/her.`;
  if (request.pronouns === 'he') return `Refer to ${name} with he/him.`;
  return `Do not guess ${name}'s gender from the name. Refer to ${name} by name, with they/them, or as "the little hero". Never use he/she/his/her for ${name}.`;
}

const BEAT_STAGES = [
  'Gentle departure and curiosity: the hero sets out and something intriguing appears.',
  'A whimsical encounter: the hero meets a friend or a gentle puzzle.',
  'A calm, cooperative resolution: kindness and teamwork solve it.',
  'Cozy slumber: everything settles, breathing slows, goodnight.'
];

export function beatStage(index) {
  return BEAT_STAGES[Math.max(0, Math.min(3, index))];
}

function field(value, max, fallback = '') {
  return cleanField(value, max) || fallback;
}

/**
 * A plan sentence kept whole: safety checks run on the full text (cleanField), then it is cut at a
 * word end (or a clause end) instead of mid-word, so the writer never sees "...tired because the
 * leader has been glowing bright at".
 */
export function sentenceField(value, max, fallback = '') {
  const full = cleanField(value, 600);
  if (!full) return fallback;
  if (full.length <= max) return full.replace(/[\s,;:]+$/, '');
  const cut = full.slice(0, max + 1);
  const clause = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '), cut.lastIndexOf(', '));
  const end = clause > max * 0.6 ? clause : cut.lastIndexOf(' ');
  return (end > 20 ? cut.slice(0, end) : full.slice(0, max)).replace(/[\s,;:.-]+$/, '').replace(/\b(a|an|the|of|and|to|with|in|on|at|for|because|that)$/i, '').trim() || fallback;
}

function cleanTraits(traits) {
  if (!Array.isArray(traits)) return [];
  return traits.map(t => field(t, 24)).filter(Boolean).slice(0, 4);
}

/**
 * Coerce untrusted bible-shaped input into a safe, complete bible.
 * The hero is always characters[0] with the exact requested name.
 */
/**
 * A new character the planner gave a reserved name (an app companion, or an overused name such as "Barnaby") gets a fresh
 * one everywhere in the plan, so the chapters, written from the plan, use it too. Deterministic: the same plan always gets
 * the same names, and a renamed plan passes through unchanged when the client sends it back.
 */
function renameReservedFriends(src, request) {
  const chars = Array.isArray(src.characters) ? src.characters : [];
  const explicitlyChosen = new Set(
    (Array.isArray(request?.selectedFriends) ? request.selectedFriends : [])
      .map((f) => String(typeof f === 'string' ? f : f?.name || '').trim().toLowerCase())
      .filter(Boolean)
  );
  const reserved = new Set(
    reservedFriendNames(request)
      .map((n) => n.toLowerCase())
      .filter((n) => !explicitlyChosen.has(n))
  );
  const used = chars.map((c) => String(c?.name || '').trim()).filter(Boolean);
  const renames = [];
  for (const c of chars) {
    const name = String(c?.name || '').trim();
    if (!name || !reserved.has(name.toLowerCase())) continue;
    const fresh = friendNameIdeas(`${name}|${src.title || ''}`, { n: 1, taken: [...used, request.heroName, request.petName, ...renames.map((r) => r[1])] })[0];
    if (fresh) renames.push([name, fresh]);
  }
  if (!renames.length) return src;
  let text = JSON.stringify(src);
  for (const [from, to] of renames) text = text.replace(new RegExp(`\\b${from.replace(/[^A-Za-z]/g, '')}\\b`, 'g'), to);
  try { return JSON.parse(text); } catch { return src; }
}

export function normalizeBible(raw, request) {
  const src = renameReservedFriends(raw && typeof raw === 'object' ? raw : {}, request);
  const heroName = request.heroName;
  const srcChars = Array.isArray(src.characters) ? src.characters : [];

  const heroSrc = srcChars.find(c => c && String(c.name || '').trim().toLowerCase() === heroName.toLowerCase())
    || srcChars.find(c => c && c.role === 'hero') || {};

  const characters = [{
    id: 'hero',
    name: heroName,
    role: 'hero',
    pronouns: request.pronouns || 'they',
    motivation: field(heroSrc.motivation, 100, `${heroName} wants to help a new friend and then settle down for a peaceful sleep.`),
    traits: cleanTraits(heroSrc.traits),
    visualSheet: field(heroSrc.visualSheet, 160)
  }];

  const seen = new Set([heroName.toLowerCase()]);
  for (const c of srcChars) {
    if (characters.length >= 5) break;
    if (!c || typeof c !== 'object') continue;
    const name = field(c.name, 30);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const isPet = !!request.petName && name.toLowerCase() === request.petName.toLowerCase();
    characters.push({
      id: slug(name) || `char-${characters.length}`,
      name,
      role: isPet ? 'companion' : field(c.role, 30, 'friend'),
      // The pet's gender is never guessed from its name; other invented characters keep their own.
      pronouns: isPet ? (CHARACTER_PRONOUNS.includes(request.petPronouns) ? request.petPronouns : 'they') : (CHARACTER_PRONOUNS.includes(c.pronouns) ? c.pronouns : 'they'),
      motivation: field(c.motivation, 100, `${name} wants everyone to feel safe and sleepy.`),
      traits: cleanTraits(c.traits),
      visualSheet: field(c.visualSheet, 160)
    });
  }

  const dna = src.plotDNA && typeof src.plotDNA === 'object' ? src.plotDNA : {};
  const locations = (Array.isArray(dna.locations) ? dna.locations : []).slice(0, 3).map(l => {
    const o = l && typeof l === 'object' ? l : {};
    return { name: sentenceField(o.name, 50), visual: sentenceField(o.visual, 180) };
  }).filter(l => l.name && l.visual);
  const plotDNA = {
    setting: sentenceField(dna.setting, 140, request.realm?.name || 'a quiet moonlit place'),
    conflict: sentenceField(dna.conflict, 200, 'a small gentle puzzle'),
    helper: sentenceField(dna.helper, 120, 'a kind new friend'),
    twist: sentenceField(dna.twist, 200, 'a surprising kindness'),
    resolution: sentenceField(dna.resolution, 200, 'teamwork and patience'),
    centralObject: sentenceField(dna.centralObject, 100, 'a glowing lantern'),
    arc: sentenceField(dna.arc, 160, 'from curiosity to cozy sleep'),
    // The spine: something the hero wants, what gently stands in the way, a detail planted early that pays off later.
    want: sentenceField(dna.want, 160),
    obstacle: sentenceField(dna.obstacle, 160),
    plant: sentenceField(dna.plant, 160),
    payoff: sentenceField(dna.payoff, 160),
    // 2-3 places chosen for THIS plot (what you can see there); the realm only supplies the look.
    locations,
    // Labels from fixed lists only; anything else (including hostile text) becomes empty.
    problemType: cleanProblemType(dna.problemType),
    twistType: cleanTwistType(dna.twistType)
  };

  const srcBeats = Array.isArray(src.beats) ? src.beats : [];
  const knownNames = new Set(characters.map(c => c.name.toLowerCase()));
  const placeNames = new Map(locations.map(l => [l.name.toLowerCase(), l.name]));
  const beats = [0, 1, 2, 3].map(i => {
    const b = srcBeats[i] && typeof srcBeats[i] === 'object' ? srcBeats[i] : {};
    const names = (Array.isArray(b.characters) ? b.characters : [])
      .map(n => field(n, 30)).filter(n => n && knownNames.has(n.toLowerCase()));
    if (!names.some(n => n.toLowerCase() === heroName.toLowerCase())) names.unshift(heroName);
    const events = (Array.isArray(b.events) ? b.events : []).map(e => sentenceField(e, 140)).filter(Boolean).slice(0, 3);
    const scenes = (Array.isArray(b.scenes) ? b.scenes : []).slice(0, 2).map(sc => {
      const o = sc && typeof sc === 'object' ? sc : {};
      return {
        moment: sentenceField(o.moment, 200),
        props: (Array.isArray(o.props) ? o.props : []).map(p => sentenceField(p, 40)).filter(Boolean).slice(0, 3)
      };
    });
    return {
      summary: sentenceField(b.summary, 200, beatStage(i)),
      characters: names.slice(0, 4),
      goal: sentenceField(b.goal, 140),
      events,
      place: placeNames.get(String(b.place || '').trim().toLowerCase()) || '',
      scenes: scenes.length === 2 && scenes.every(sc => sc.moment) ? scenes : []
    };
  });

  const tone = TONES.includes(src.tone) ? src.tone : (TONES.includes(request.tone) ? request.tone : 'calm');

  return {
    title: field(src.title, 60, `${heroName}'s Sleepy Adventure`),
    tone,
    characters,
    plotDNA,
    beats,
    archetypeId: `bible:${slug(plotDNA.conflict, 18)}-${slug(plotDNA.twist, 18)}`
  };
}

function titleCase(text) {
  return String(text || '').replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

const RANDOM_SEED_RANGE = 1_000_000_000;
const RANDOM_SEED_LIMIT = Math.floor(0x1_0000_0000 / RANDOM_SEED_RANGE) * RANDOM_SEED_RANGE;

function randomSeed() {
  const values = new Uint32Array(1);
  let value;
  do {
    globalThis.crypto.getRandomValues(values);
    value = values[0];
  } while (value >= RANDOM_SEED_LIMIT);
  return value % RANDOM_SEED_RANGE;
}

/**
 * Deterministic bible used when the planner LLM is unavailable or produces junk. The plot is the
 * combination from the offline banks that is least like the child's recent stories (request.ledgerDigest).
 */
export function fallbackBible(request, { seed = randomSeed() } = {}) {
  const combo = pickUnusedCombo(request.ledgerDigest || [], seed, request.realm?.name);
  const object = combo.centralObject.replace(/^(a|an|the)\s+/i, '');
  const selectedFriendChars = (Array.isArray(request.selectedFriends) ? request.selectedFriends : [])
    .filter(f => f?.name && f.name.toLowerCase() !== String(request.heroName || '').toLowerCase() && f.name.toLowerCase() !== String(request.petName || '').toLowerCase())
    .slice(0, 2)
    .map(f => ({
      name: f.name,
      role: f.role || 'friend',
      pronouns: 'they',
      motivation: `${f.name} is glad to join ${request.heroName} on tonight's gentle adventure.`,
      traits: f.trait ? [f.trait] : ['kind'],
      visualSheet: ''
    }));
  const raw = {
    title: `${request.heroName} and the ${titleCase(object)}`,
    tone: request.tone,
    characters: [
      ...(request.petName ? [{
        name: request.petName,
        role: 'companion',
        pronouns: request.petPronouns || 'they',
        motivation: `${request.petName} wants to keep ${request.heroName} company all the way to sleep.`,
        traits: ['loyal', 'gentle'],
        visualSheet: request.petSpecies ? `a friendly ${request.petSpecies}` : ''
      }] : []),
      ...selectedFriendChars
    ],
    plotDNA: {
      ...combo,
      setting: request.realm?.name || combo.setting,
      resolution: request.moral?.name ? `${request.moral.name} and teamwork` : combo.resolution
    }
  };
  return normalizeBible(raw, request);
}

export function buildBiblePrompt(request, { recentTitles = [], recentArchetypes = [], research = [], avoid = [], recentTypes = {}, nameIdeas = [] } = {}) {
  const suggestions = [];
  if (request.petName) suggestions.push(`Companion pet: ${request.petName}${request.petSpecies ? `, a ${request.petSpecies}. Always describe ${request.petName} as a ${request.petSpecies}, never as a different kind of animal` : ''}`);
  if (request.petName && request.petBackstory) suggestions.push(`Companion backstory: ${request.petBackstory}`);
  if (request.realm) suggestions.push(`Setting idea: ${request.realm.name} (${request.realm.subtitle || ''})`);
  if (request.moral) suggestions.push(`Gentle lesson idea: ${request.moral.name} - ${request.moral.moralGuidance || ''}`);
  if (request.customWish) suggestions.push(`Parent's wish: ${request.customWish}`);
  const avoidList = Array.isArray(request.avoidTopics) ? request.avoidTopics : [];
  const rawInterests = Array.isArray(request.heroInterests) ? request.heroInterests : (Array.isArray(request.interests) ? request.interests : []);
  const safeInterests = rawInterests
    .map(i => cleanField(typeof i === 'string' ? i : '', 24, { avoidTopics: avoidList }))
    .filter(i => i && !matchesAvoidTopic(i, avoidList))
    .slice(0, 8);
  if (safeInterests.length) suggestions.push(`Hero's favorite interests (optional story spark): ${safeInterests.join(', ')}`);
  const safeFocusHabits = (Array.isArray(request.focusHabits) ? request.focusHabits : [])
    .map(h => cleanField(typeof h === 'string' ? h.replace(/_/g, ' ') : '', 40, { avoidTopics: avoidList }))
    .filter(h => h && !matchesAvoidTopic(h, avoidList))
    .slice(0, 6);
  if (safeFocusHabits.length) suggestions.push(`Hero's focus habits (optional gentle nod): ${safeFocusHabits.join(', ')}`);
  if (request.daytimeAccomplishments?.length) suggestions.push(`Today's daytime accomplishments (optional gentle nod): ${request.daytimeAccomplishments.join(', ')}`);
  if (request.petExpeditions?.length) suggestions.push(`Today's companion expeditions (optional gentle nod): ${request.petExpeditions.join(', ')}`);
  if (request.equippedGear) suggestions.push(`Hero's equipped gear (optional fun prop): ${request.equippedGear}`);
  if (request.magicItem) suggestions.push(`Special item: ${request.magicItem}`);

  const safeSelectedFriends = (Array.isArray(request.selectedFriends) ? request.selectedFriends : [])
    .map(f => ({
      name: cleanField(typeof f === 'string' ? f : f?.name, 24, { avoidTopics: avoidList }),
      role: cleanField(typeof f === 'object' ? f?.role : '', 24, { avoidTopics: avoidList }),
      trait: cleanField(typeof f === 'object' ? f?.trait : '', 24, { avoidTopics: avoidList })
    }))
    .filter(f => f.name && !matchesAvoidTopic(f.name, avoidList))
    .slice(0, 2);
  const selectedFriendKeys = new Set(safeSelectedFriends.map(f => f.name.toLowerCase()));

  const safeSequelTitle = cleanField(request.sequelContext?.title, 80, { avoidTopics: avoidList });
  const safeSequelRealm = cleanField(request.sequelContext?.realmName, 40, { avoidTopics: avoidList });
  const safeSequelSummary = cleanField(request.sequelContext?.summary, 200, { avoidTopics: avoidList });

  const continuationLines = [];
  if (safeSelectedFriends.length) {
    const friendsList = safeSelectedFriends
      .map(f => `${f.name}${f.role || f.trait ? ` (${[f.role, f.trait].filter(Boolean).join(', ')})` : ''}`)
      .join(' and ');
    continuationLines.push(`Include these returning friends in the cast ("characters") and give them an active, kind role in tonight's story: ${friendsList}.`);
  }
  if (safeSequelTitle) {
    continuationLines.push(`This story is a sequel continuing after "${safeSequelTitle}"${safeSequelRealm ? ` in ${safeSequelRealm}` : ''}.${safeSequelSummary ? ` Prior story recap: ${safeSequelSummary}.` : ''} Briefly acknowledge the earlier adventure in chapter 1, then invent a brand-new gentle quest and plot.`);
  }

  const optionalRecurring = (Array.isArray(request.recurringCharacters) ? request.recurringCharacters : [])
    .filter(c => c?.name && !selectedFriendKeys.has(c.name.toLowerCase()));
  if (optionalRecurring.length) {
    const friends = optionalRecurring.map(c => `${c.name}${c.role ? ` (${c.role})` : ''}`).join(', ');
    suggestions.push(`Returning friends the child already knows: ${friends}. You may bring one back or invent new friends`);
  }
  for (const r of research.slice(0, 3)) suggestions.push(`Fresh spark (an abstract idea to adapt in your own way, not a plot to copy): ${r}`);

  return `You are planning a calming 4-chapter bedtime story for a child aged ${request.ageBand}. Plan only; do not write the story.

REQUIRED: The child's name is "${request.heroName}". ${request.heroName} is the main character of the story. Spell the name exactly like that. ${heroPronounRule(request)}${continuationLines.length ? `\n\nCONTINUATION (REQUIRED): ${continuationLines.join(' ')}` : ''}

SUGGESTIONS (optional context). Weave in whichever fit the plot naturally; adapt or skip any that do not fit:
${suggestions.map(s => `- ${s}`).join('\n') || '- (none)'}${petRule(request) ? `\n\nIf ${request.petName} appears: ${petRule(request)}` : ''}

TONE: ${toneGuide(request.tone)}.

FRESHNESS: Invent an original plot. Do not reuse any of these recent titles: ${JSON.stringify(recentTitles.slice(0, 15))}. Do not reuse these plot types: ${JSON.stringify(recentArchetypes.slice(0, 10))}.${avoid.length ? `
ALREADY USED FOR THIS CHILD. Do not reuse any of these problems, twists or objects; invent something clearly different:
${avoid.map(a => `- ${a}`).join('\n')}` : ''}${recentTypes.problemTypes?.length || recentTypes.twistTypes?.length ? `
RECENT THEMES FOR THIS CHILD (choose a different problemType and a different twistType): problem types ${JSON.stringify(recentTypes.problemTypes || [])}; twist types ${JSON.stringify(recentTypes.twistTypes || [])}.` : ''}
THEME LABELS: label the story with exactly one problemType from ${JSON.stringify(PROBLEM_TYPES)} and exactly one twistType from ${JSON.stringify(TWIST_TYPES)}. Use the values exactly as written.

STORY SPINE (what makes it a story, not a mood): ${request.heroName} WANTS something concrete and visible (an object to return, a friend to reach, a light to relight). Something gentle STANDS IN THE WAY (a small worry such as a dim light, a lost thing, a shy friend; never danger, never frightening). A small detail is PLANTED in chapter 1 and PAYS OFF in chapter 3 or 4. ${request.heroName}'s own kind action solves it. Each chapter's events cause the next chapter's; say where everyone is at the end of each chapter. Chapter 4 pays off the plant and then winds down to sleep.
NAMES: give every new friend a fresh, easy-to-say name${nameIdeas.length ? ` such as ${nameIdeas.join(', ')} (or another uncommon name)` : ''}. Never name a new character ${reservedFriendNames(request).join(', ')}.
PLACES: choose 2-3 places that fit THIS plot, each described by what you can SEE there in plain words (no made-up proper names such as "Ring of Sleeping Comets"; write "a huge glowing ring of tiny sleeping comets"). Stay inside the world of the setting idea: use only things that belong in it. Chapters may share a place.
PICTURES: for each chapter write two scenes to draw: the visible action (who does what, where) and 1-3 props.

RULES: Always kid-appropriate and gentle: no danger, no scary beings, no violence. Never use pink or purple.${avoidRule(request) ? ` ${avoidRule(request)}` : ''} Give every recurring character a fixed name, a clear kind motivation, and a short fixed visual description. Write every plan field as one complete sentence or phrase, never trailing off.${request.heroLook ? ` ${request.heroName}'s outfit is fixed: ${request.heroLook}; do not invent a different outfit for ${request.heroName}.` : ''}${request.petName && request.petSkin ? ` ${request.petName}'s colour is fixed: ${request.petSkin}.` : ''}

Return ONLY raw JSON (no markdown):
{
  "title": "max 5 words",
  "tone": "calm|cozy|silly|adventurous",
  "characters": [
    { "name": "${request.heroName}", "role": "hero", "pronouns": "${request.pronouns}", "motivation": "...", "traits": ["..."], "visualSheet": "fixed look in 6-10 words: colors, clothes, shape (no pink or purple)" },
    { "name": "friend name", "role": "friend|companion|helper", "pronouns": "they|she|he|it", "motivation": "...", "traits": ["..."], "visualSheet": "6-10 words: colors and shape (no pink or purple)" }
  ],
  "plotDNA": {
    "setting": "...", "conflict": "...", "helper": "...", "twist": "...", "resolution": "...", "centralObject": "...", "arc": "...",
    "want": "what the hero wants, concrete and visible", "obstacle": "what gently stands in the way",
    "plant": "a small detail shown in chapter 1", "payoff": "how that detail pays off in chapter 3 or 4",
    "locations": [ { "name": "short plain name", "visual": "what you can see there, in plain words" } ],
    "problemType": "one value from the list", "twistType": "one value from the list"
  },
  "beats": [
    { "summary": "chapter 1: what happens and where everyone ends up", "goal": "what the hero tries in this chapter", "place": "a location name from above", "events": ["2-3 concrete events"], "characters": ["names present"],
      "scenes": [ { "moment": "visible action to draw", "props": ["..."] }, { "moment": "another visible action", "props": ["..."] } ] },
    { "summary": "chapter 2 ... (caused by chapter 1)", "goal": "...", "place": "...", "events": ["..."], "characters": ["..."], "scenes": [ { "moment": "...", "props": ["..."] }, { "moment": "...", "props": ["..."] } ] },
    { "summary": "chapter 3 ... the hero's kind action solves it", "goal": "...", "place": "...", "events": ["..."], "characters": ["..."], "scenes": [ { "moment": "...", "props": ["..."] }, { "moment": "...", "props": ["..."] } ] },
    { "summary": "chapter 4 ... pays off the plant, then cozy slumber", "goal": "...", "place": "...", "events": ["..."], "characters": ["..."], "scenes": [ { "moment": "...", "props": ["..."] }, { "moment": "...", "props": ["..."] } ] }
  ]
}`;
}

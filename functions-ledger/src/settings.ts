import { Firestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { AuthContext, householdRef, requireMember, requireParentSession } from "./auth";
import { MAX_BATTLE_VIDEOS, resolveBattleVideos } from "./webRules/battleVideos.js";
import {
  MAX_HERO_FOCUS_HABITS,
  MAX_HERO_INTERESTS,
  READING_LEVELS,
  readingLevelToAgeBand,
  readingLevelToBookLevel,
  resolveEffectiveFocusHabits,
  sanitizeFocusHabits,
  sanitizeInterests
} from "./webRules/heroPersonalization.js";
import { KID_AVATARS } from "./webRules/kidAvatars.js";
import { DEFAULT_COMPANION_PHRASES } from "./webRules/companionPhrasesData.js";
import { getSettingSchema, isValidSettingValue } from "./webRules/parentSettingsSchema.js";
import {
  AGE_BANDS,
  AVOID_MAX,
  IDEAS_MAX,
  PET_PRONOUN_CHOICES,
  PRONOUN_CHOICES,
  SAFETY_KINDS,
  appendSafetyEvent,
  checkParentIdea,
  cleanReason,
  cleanTopic,
  normalizeSafetyLog,
  normalizeStoryControls,
  normalizeStoryProfile
} from "./webRules/controls.js";
import { TONES } from "./webRules/bible.js";
import { clearedStoryMemory, removeFriend } from "./webRules/memory.js";

type Fields = Record<string, unknown>;

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_OPS = 30;
const MAX_INTRO_SECONDS = 30;
const MAX_SAFETY_EVENTS = 10;
const DAY_MS = 86_400_000;

/** How Rex behaves, by the website's own list of settings and what each may be. */
const REX_SETTINGS = ["companionEnabled", "rexVoice", "bedtimeHour", "tone", "maxDailyTurns", "focusAreas"];
/** The ones Rex's chat checks for each kid (`rexRule` on the website). */
const REX_CHAT_RULES = REX_SETTINGS.filter((key) => getSettingSchema(key)?.rexRule);

/** The website's MAX_COMPANION_PHRASES and MAX_COMPANION_PHRASE_LENGTH (src/state/store.js). */
const MAX_PHRASES = 100;
const MAX_PHRASE_LENGTH = 220;
const PHRASE_KINDS = ["encouragement", "playful", "hygiene", "habits", "kindness", "calm", "curiosity", "custom"];

/** The reading level, story age and book level that go with each learning level (store._applyHeroTierUpdate). */
const TIERS = [
  { gameDifficulty: "easy", readingLevel: "pre_reader", ageBand: "3-4", bookLevel: 1 },
  { gameDifficulty: "medium", readingLevel: "early", ageBand: "5-6", bookLevel: 2 },
  { gameDifficulty: "hard", readingLevel: "independent", ageBand: "7-8", bookLevel: 3 }
];

const invalid = (message: string) => new HttpsError("invalid-argument", message);
const isMap = (value: unknown): value is Fields => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const mapOf = (value: unknown): Fields => (isMap(value) ? value : {});
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function requireOnly(value: unknown, allowed: string[], label: string): Fields {
  if (!isMap(value)) throw invalid(`${label} must be an object`);
  const unknown = Object.keys(value).find((key) => !allowed.includes(key));
  if (unknown !== undefined) throw invalid(`Unknown ${label} field: ${unknown.slice(0, 40)}`);
  return value;
}

function requireId(raw: unknown, label: string): string {
  if (typeof raw !== "string" || !ID_PATTERN.test(raw)) {
    throw invalid(`${label} must be 1 to 64 letters, digits, - or _`);
  }
  return raw;
}

/** The website keeps the newest change to a field, so a change made here must be newer than any before it. */
export function nextStamp(nowMs: number, ...earlier: unknown[]): number {
  return Math.max(nowMs, ...earlier.map((stamp) => (Number(stamp) || 0) + 1));
}

/** The brushing battle's length and camera, and how long messages wait, with the website's values. */
const CHOICES: Record<string, readonly (string | number)[]> = {
  arBattleDuration: [60, 120, 180],
  motionSensitivity: ["low", "medium", "high"],
  timerMode: ["standard", "extended", "off"]
};
const REMINDERS = ["floss", "mouthwash"];
/** A day as the website writes it, "Mon Dec 28 2026", from the parent's own calendar. */
const WEB_DAY = /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{2} \d{4}$/;

function checkPatch(raw: unknown): Fields {
  const patch = requireOnly(
    raw ?? {}, ["storyControls", "battleVideoEnabled", "battleSmallSongVideo", "battleVideoIntroDelaySec", ...Object.keys(CHOICES), ...REX_SETTINGS], "patch"
  );
  for (const [key, allowed] of Object.entries(CHOICES)) {
    if (key in patch && !allowed.includes(patch[key] as never)) throw invalid(`${key} must be one of ${allowed.join(", ")}`);
  }
  if ("storyControls" in patch) {
    const controls = requireOnly(patch.storyControls, ["researchEnabled"], "storyControls");
    if (typeof controls.researchEnabled !== "boolean") throw invalid("researchEnabled must be true or false");
  }
  if ("battleVideoEnabled" in patch && typeof patch.battleVideoEnabled !== "boolean") {
    throw invalid("battleVideoEnabled must be true or false");
  }
  if ("battleSmallSongVideo" in patch && typeof patch.battleSmallSongVideo !== "boolean") {
    throw invalid("battleSmallSongVideo must be true or false");
  }
  if ("battleVideoIntroDelaySec" in patch) {
    const seconds = patch.battleVideoIntroDelaySec;
    if (!Number.isInteger(seconds) || (seconds as number) < 0 || (seconds as number) > MAX_INTRO_SECONDS) {
      throw invalid(`battleVideoIntroDelaySec must be a whole number from 0 to ${MAX_INTRO_SECONDS}`);
    }
  }
  for (const key of REX_SETTINGS) {
    if (key in patch && !isValidSettingValue(getSettingSchema(key), patch[key])) throw invalid(`${key} can't be that`);
  }
  return patch;
}

/** What Rex says when a kid taps him. Like on the website, the list is never empty and new phrases come first. */
function editPhrases(saved: unknown, op: unknown, raw: unknown): Fields[] {
  const phrases = listOf(saved).filter(isMap);
  const list: Fields[] = phrases.length > 0 ? phrases : DEFAULT_COMPANION_PHRASES.map((phrase) => ({ ...phrase }));
  if (op === "reset") return DEFAULT_COMPANION_PHRASES.map((phrase) => ({ ...phrase }));

  const value = requireOnly(raw, ["id", "text", "category"], "phrase");
  const id = requireId(value.id, "phrase id");
  const old = list.find((phrase) => phrase.id === id);
  if (op === "remove") {
    if (old && list.length === 1) throw new HttpsError("failed-precondition", "Rex needs at least one phrase");
    return list.filter((phrase) => phrase !== old);
  }
  if (op !== "add" && op !== "change") throw invalid("op must be add, change, remove or reset");
  const text = typeof value.text === "string" ? value.text.replace(/\s+/g, " ").trim() : "";
  if (!text || text.length > MAX_PHRASE_LENGTH) throw invalid(`A phrase needs 1 to ${MAX_PHRASE_LENGTH} letters`);
  if (!PHRASE_KINDS.includes(value.category as string)) throw invalid(`category must be one of: ${PHRASE_KINDS.join(", ")}`);
  const phrase = { id, category: value.category, text };
  if (old) return list.map((each) => (each === old ? { ...old, ...phrase } : each));
  if (op === "change") throw new HttpsError("not-found", "No such phrase");
  if (list.length >= MAX_PHRASES) throw new HttpsError("failed-precondition", `The phrase list is full (${MAX_PHRASES})`);
  return [phrase, ...list];
}

/** Adds or removes one entry. Adding one that is there, or removing one that isn't, changes nothing. */
function editList<T>(list: T[], op: unknown, entry: T, keyOf: (item: T) => string, max: number, label: string): T[] {
  const has = list.some((item) => keyOf(item) === keyOf(entry));
  if (op === "remove") return has ? list.filter((item) => keyOf(item) !== keyOf(entry)) : list;
  if (op !== "add") throw invalid("op must be add or remove");
  if (has) return list;
  if (list.length >= max) throw new HttpsError("failed-precondition", `${label} is full (${max})`);
  return [...list, entry];
}

const same = (text: string) => text;

/** The household's settings after the changes, as only the keys that a change touched. */
function changeSettings(saved: Fields, patch: Fields, ops: unknown[], heroIds: Set<string>, nowMs: number): Fields {
  const changed: Fields = {};
  const current = (key: string) => (key in changed ? changed[key] : saved[key]);
  const controls = () => normalizeStoryControls(current("storyControls"));

  for (const key of Object.keys(CHOICES)) {
    if (key in patch) changed[key] = patch[key];
  }
  if ("battleVideoEnabled" in patch) changed.battleVideoEnabled = patch.battleVideoEnabled;
  if ("battleSmallSongVideo" in patch) changed.battleSmallSongVideo = patch.battleSmallSongVideo;
  if ("battleVideoIntroDelaySec" in patch) changed.battleVideoIntroDelaySec = patch.battleVideoIntroDelaySec;
  for (const key of REX_SETTINGS) {
    if (key in patch) changed[key] = Array.isArray(patch[key]) ? [...new Set(patch[key])] : patch[key];
  }
  if ("storyControls" in patch) {
    changed.storyControls = { ...controls(), researchEnabled: mapOf(patch.storyControls).researchEnabled };
  }

  for (const raw of ops) {
    const op = requireOnly(raw, ["list", "op", "value", "map", "heroId", "petId", "type", "date"], "ops");
    if (op.list === "blockedTopics") {
      const topic = cleanTopic(op.value);
      if (!topic) throw invalid("A topic needs at least 2 letters or digits");
      // Older data blocked topics for Rex and for stories apart. The website shows both as one list.
      const both = [...controls().avoidTopics, ...listOf(current("restrictedTopics")).map(cleanTopic)];
      const topics = editList([...new Set(both.filter(Boolean))], op.op, topic, same, AVOID_MAX, "The topic list");
      changed.storyControls = { ...controls(), avoidTopics: topics };
      changed.restrictedTopics = topics;
    } else if (op.list === "parentIdeas") {
      const idea = checkParentIdea(op.value);
      // An idea saved before the word list grew can still be taken off.
      if (!idea.ok && op.op !== "remove") throw invalid(idea.reason);
      changed.storyControls = {
        ...controls(),
        parentIdeas: editList(controls().parentIdeas, op.op, idea.text, same, IDEAS_MAX, "The idea list")
      };
    } else if (op.list === "battleVideos") {
      const [song] = resolveBattleVideos([op.value]);
      if (!song) throw invalid("A song needs a YouTube video id");
      changed.battleVideos = editList(
        resolveBattleVideos(current("battleVideos")), op.op, song, (video) => video.id, MAX_BATTLE_VIDEOS, "The song list"
      );
    } else if (op.list === "companionPhrases") {
      changed.companionPhrases = editPhrases(current("companionPhrases"), op.op, op.value);
    } else if (op.map === "bedtimeNarratorPetIdByHero") {
      const heroId = requireId(op.heroId, "heroId");
      if (!heroIds.has(heroId)) throw new HttpsError("not-found", "No such kid");
      changed.bedtimeNarratorPetIdByHero = {
        ...mapOf(current("bedtimeNarratorPetIdByHero")),
        [heroId]: op.petId === null ? null : requireId(op.petId, "petId")
      };
    } else if (op.map === "hygieneReminderDates") {
      const heroId = requireId(op.heroId, "heroId");
      if (!heroIds.has(heroId)) throw new HttpsError("not-found", "No such kid");
      if (!REMINDERS.includes(op.type as string)) throw invalid(`type must be ${REMINDERS.join(" or ")}`);
      if (op.date !== null && !(typeof op.date === "string" && WEB_DAY.test(op.date))) throw invalid("date must be a day or null");
      const all = mapOf(current("hygieneReminderDates"));
      changed.hygieneReminderDates = { ...all, [heroId]: { ...mapOf(all[heroId]), [op.type as string]: op.date } };
    } else if (op.op === "clearStorySafetyLog") {
      changed.storySafetyLog = [];
      changed.storySafetyLogClearedAt = nextStamp(nowMs, saved.storySafetyLogClearedAt);
    } else {
      throw invalid("Unknown change");
    }
  }
  return changed;
}

/**
 * Changes household settings a parent has on their phone, by the website's own rules. A list
 * changes one entry at a time, so two parents' phones can't undo each other's change.
 */
export async function handleSaveParentSettings(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number
): Promise<Record<string, unknown>> {
  await requireParentSession(db, code, auth, nowMs);
  const patch = checkPatch(args.patch);
  const ops = args.ops ?? [];
  if (!Array.isArray(ops) || ops.length > MAX_OPS) throw invalid(`ops must be a list of at most ${MAX_OPS}`);
  if (ops.length === 0 && Object.keys(patch).length === 0) throw invalid("Nothing to change");

  const hRef = householdRef(db, code);
  return db.runTransaction(async (tx) => {
    const household = await tx.get(hRef);
    if (!household.exists) throw new HttpsError("not-found", "Household not found");
    const kids = (await tx.get(hRef.collection("heroes").select("focusHabits"))).docs;
    const heroIds = kids.map((kid) => kid.id);
    const saved = mapOf(household.get("parentSettings"));
    const changed = changeSettings(saved, patch, ops, new Set(heroIds), nowMs);

    const stamps = mapOf(saved.fieldStamps);
    // The website joins two devices' safety logs instead of stamping them.
    const fieldStamps = Object.fromEntries(Object.keys(changed)
      .filter((key) => key !== "storySafetyLog")
      .map((key) => [key, nextStamp(nowMs, stamps[key])]));
    tx.set(hRef, { parentSettings: { ...changed, fieldStamps } }, { merge: true });
    // Rex's chat reads its rules from here.
    const rules = Object.fromEntries(["restrictedTopics", ...REX_CHAT_RULES].filter((key) => key in changed).map((key) => [key, changed[key]]));
    if (Object.keys(rules).length > 0) {
      for (const kid of kids) {
        // A kid's own habits go before the family's.
        const own = rules.focusAreas ? { focusAreas: resolveEffectiveFocusHabits(kid.data(), changed) } : {};
        tx.set(db.collection("heroes").doc(kid.id).collection("settings").doc("aiCompanion"), { ...rules, ...own }, { merge: true });
      }
    }
    return { saved: true, settings: changed };
  });
}

function checkStoryProfile(raw: unknown): Fields {
  const choices: Record<string, string[]> = {
    ageBand: AGE_BANDS, tone: [...TONES], pronouns: PRONOUN_CHOICES, petPronouns: PET_PRONOUN_CHOICES
  };
  const profile = requireOnly(raw, Object.keys(choices), "storyProfile");
  for (const [key, value] of Object.entries(profile)) {
    if (!choices[key].includes(value as string)) throw invalid(`${key} must be one of: ${choices[key].join(", ")}`);
  }
  if (Object.keys(profile).length === 0) throw invalid("storyProfile has nothing to change");
  return profile;
}

/** Changes one kid's learning level, story choices or story memory, as the website does. */
export async function handleSaveKidLearning(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number
): Promise<Record<string, unknown>> {
  await requireParentSession(db, code, auth, nowMs);
  const heroId = requireId(args.heroId, "heroId");
  const level = args.gameDifficulty === undefined ? null : TIERS.find((tier) => tier.gameDifficulty === args.gameDifficulty);
  if (level === undefined) throw invalid("gameDifficulty must be easy, medium or hard");
  const profileChange = args.storyProfile === undefined ? null : checkStoryProfile(args.storyProfile);
  const memoryChange = args.storyMemory === undefined
    ? null
    : requireOnly(args.storyMemory, ["removeFriendId", "clear"], "storyMemory");
  const friend = memoryChange?.removeFriendId;
  if (memoryChange && memoryChange.clear !== true && !(typeof friend === "string" && friend.trim())) {
    throw invalid("storyMemory needs removeFriendId, or clear: true");
  }
  const { autoAdaptive, resetAdaptive } = args;
  if (autoAdaptive !== undefined && typeof autoAdaptive !== "boolean") throw invalid("autoAdaptive must be true or false");
  if (resetAdaptive !== undefined && resetAdaptive !== true) throw invalid("resetAdaptive must be true");
  if (!level && !profileChange && !memoryChange && autoAdaptive === undefined && !resetAdaptive) {
    throw invalid("Nothing to change");
  }

  const hRef = householdRef(db, code);
  const heroRef = hRef.collection("heroes").doc(heroId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(heroRef);
    if (!snap.exists) throw new HttpsError("not-found", "No such kid");
    const hero = snap.data() || {};
    const changed: Fields = {};
    const stamped: string[] = [];
    // Read before any write: the adaptive switch must be newer than the change it replaces.
    const progress = autoAdaptive === undefined && !resetAdaptive
      ? {}
      : mapOf(mapOf((await tx.get(hRef)).data()?.gameProgress)[heroId]);

    if (profileChange) {
      changed.storyProfile = normalizeStoryProfile({ ...normalizeStoryProfile(hero.storyProfile), ...profileChange });
    }
    // Picking a story age sets reading and books and leaves the game level; picking a level sets them all,
    // but not a story age that a parent picked.
    const reading = TIERS.find((tier) => tier.ageBand === profileChange?.ageBand) ?? level;
    if (profileChange?.ageBand) {
      changed.storyAgeBandOverride = true;
      stamped.push("storyAgeBand", "storyAgeBandOverride");
    } else if (level && hero.storyAgeBandOverride !== true) {
      changed.storyProfile = {
        ...normalizeStoryProfile(changed.storyProfile ?? hero.storyProfile),
        ageBand: level.ageBand
      };
      stamped.push("storyAgeBand");
    }
    if (level) {
      changed.gameDifficulty = level.gameDifficulty;
      stamped.push("gameDifficulty");
    }
    if (reading) {
      changed.readingLevel = reading.readingLevel;
      stamped.push("readingLevel");
      if (isMap(hero.pictureBookLibrary)) {
        changed["pictureBookLibrary.preferredLevel"] = String(reading.bookLevel);
        changed["pictureBookLibrary.readAlongOnly"] = reading.bookLevel === 1;
      }
    }
    if (memoryChange) {
      changed.storyMemory = memoryChange.clear === true
        ? clearedStoryMemory({ now: nowMs })
        : removeFriend(hero.storyMemory, friend as string, { now: nowMs });
    }

    const stamps = mapOf(hero.profileFieldStamps);
    const olderStamps = mapOf(hero.fieldStamps);
    for (const field of stamped) {
      changed[`profileFieldStamps.${field}`] = nextStamp(nowMs, stamps[field], olderStamps[field]);
    }
    if (Object.keys(changed).length > 0) tx.update(heroRef, changed);
    const reset = Boolean(level || resetAdaptive);
    const adaptive: Fields = {};
    if (reset) {
      // Forget the levels the games worked out by themselves, so the parent's choice counts now.
      Object.assign(adaptive, {
        tiers: { math: null, reading: null, general: null },
        tierStamps: { math: 0, reading: 0, general: 0 },
        tiersResetAt: nextStamp(nowMs, progress.tiersResetAt)
      });
    } else if (reading) {
      Object.assign(adaptive, { tiers: { reading: null }, tierStamps: { reading: nowMs } });
    }
    if (autoAdaptive !== undefined) {
      Object.assign(adaptive, { autoAdaptive, autoAdaptiveUpdatedAt: nextStamp(nowMs, progress.autoAdaptiveUpdatedAt) });
    }
    if (Object.keys(adaptive).length > 0) tx.set(hRef, { gameProgress: { [heroId]: adaptive } }, { merge: true });
    return { saved: true, heroId };
  });
}

const PROFILE_FIELDS = ["name", "role", "avatar", "interests", "focusHabits", "readingLevel"];
const MAX_PROFILE_TEXT = 60;
const MAX_PHOTO_BYTES = 100_000;
const JPEG_PREFIX = "data:image/jpeg;base64,";

function cleanProfileText(value: unknown, label: string): string {
  const text = typeof value === "string" ? Array.from(value, (ch) => (ch < " " || ch === "\u007f" ? " " : ch)).join("").trim() : "";
  if (!text || text.length > MAX_PROFILE_TEXT) throw invalid(`${label} must be 1 to ${MAX_PROFILE_TEXT} characters`);
  return text;
}

/** A picture the app offers, or a small JPEG photo. Nothing else, so no profile can point a phone elsewhere. */
function checkAvatar(value: unknown): string {
  if (typeof value === "string") {
    if (KID_AVATARS.some((a) => a.url === value || (a.legacyUrls as string[] | undefined)?.includes(value))) return value;
    const data = value.startsWith(JPEG_PREFIX) ? value.slice(JPEG_PREFIX.length) : "";
    if (data && data.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(data) && data.length <= (MAX_PHOTO_BYTES / 3 + 1) * 4) {
      const bytes = Buffer.from(data, "base64");
      if (bytes.length <= MAX_PHOTO_BYTES && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return value;
    }
  }
  throw invalid("avatar must be one of the app's pictures or a JPEG photo up to 100 kB");
}

function checkList(value: unknown, max: number, clean: (list: unknown[]) => string[], label: string): string[] {
  if (!Array.isArray(value) || value.length > max) throw invalid(`${label} must be a list of up to ${max}`);
  return clean(value);
}

/** Changes what a kid is called, looks like and likes. */
export async function handleSaveKidProfile(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number
): Promise<Record<string, unknown>> {
  await requireParentSession(db, code, auth, nowMs);
  const heroId = requireId(args.heroId, "heroId");
  const given = (key: string) => args[key] !== undefined;
  if (!PROFILE_FIELDS.some(given)) throw invalid("Nothing to change");

  const change: Fields = {};
  if (given("name")) change.name = cleanProfileText(args.name, "name");
  if (given("role")) change.role = cleanProfileText(args.role, "role");
  if (given("avatar")) change.avatar = checkAvatar(args.avatar);
  if (given("interests")) change.interests = checkList(args.interests, MAX_HERO_INTERESTS, sanitizeInterests, "interests");
  if (given("focusHabits")) {
    change.focusHabits = checkList(args.focusHabits, MAX_HERO_FOCUS_HABITS, sanitizeFocusHabits, "focusHabits");
  }
  const reading = args.readingLevel;
  if (reading !== undefined && !(typeof reading === "string" && READING_LEVELS.includes(reading))) {
    throw invalid(`readingLevel must be one of ${READING_LEVELS.join(", ")}`);
  }

  const hRef = householdRef(db, code);
  const heroRef = hRef.collection("heroes").doc(heroId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(heroRef);
    if (!snap.exists) throw new HttpsError("not-found", "No such kid");
    const hero = snap.data() || {};
    const changed: Fields = { ...change };
    const stamped = ["interests", "focusHabits"].filter((field) => field in change);

    const readingChanged = typeof reading === "string" && reading !== hero.readingLevel;
    if (readingChanged) {
      // The reading level alone: the game level stays. Story age follows unless a parent picked one.
      changed.readingLevel = reading;
      stamped.push("readingLevel");
      if (hero.storyAgeBandOverride !== true) {
        changed.storyProfile = {
          ...normalizeStoryProfile(hero.storyProfile),
          ageBand: readingLevelToAgeBand(reading)
        };
        stamped.push("storyAgeBand");
      }
      if (isMap(hero.pictureBookLibrary)) {
        const bookLevel = readingLevelToBookLevel(reading);
        changed["pictureBookLibrary.preferredLevel"] = String(bookLevel);
        changed["pictureBookLibrary.readAlongOnly"] = bookLevel === 1;
      }
    }

    const stamps = mapOf(hero.profileFieldStamps);
    const olderStamps = mapOf(hero.fieldStamps);
    for (const field of stamped) {
      changed[`profileFieldStamps.${field}`] = nextStamp(nowMs, stamps[field], olderStamps[field]);
    }
    if (Object.keys(changed).length > 0) tx.update(heroRef, changed);
    if (readingChanged) {
      tx.set(hRef, { gameProgress: { [heroId]: { tiers: { reading: null }, tierStamps: { reading: nowMs } } } }, { merge: true });
    }
    return { saved: true, heroId };
  });
}

/**
 * Tells the parent what the story filters stopped. Any device of the household may add to the log,
 * which is on the parent's side, but only a parent can read or clear it with these actions.
 */
export async function handleLogStorySafety(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number
): Promise<Record<string, unknown>> {
  await requireMember(db, code, auth);
  const heroId = requireId(args.heroId, "heroId");
  if (!Array.isArray(args.events) || args.events.length === 0 || args.events.length > MAX_SAFETY_EVENTS) {
    throw invalid(`events must be a list of 1 to ${MAX_SAFETY_EVENTS}`);
  }
  const events = args.events.map((raw) => {
    const event = requireOnly(raw, ["kind", "reason"], "event");
    if (!SAFETY_KINDS.includes(event.kind as string)) throw invalid(`kind must be one of ${SAFETY_KINDS.join(", ")}`);
    return { kind: event.kind as string, heroId, reason: cleanReason(event.reason) };
  });

  const hRef = householdRef(db, code);
  return db.runTransaction(async (tx) => {
    const [household, hero] = await Promise.all([tx.get(hRef), tx.get(hRef.collection("heroes").doc(heroId))]);
    if (!household.exists || !hero.exists) throw new HttpsError("not-found", "No such kid");
    let log = normalizeSafetyLog(mapOf(household.get("parentSettings")).storySafetyLog);
    for (const event of events) {
      // The same books are filtered again each time a kid opens the library: once a day is enough.
      const isOld = event.kind === "library-book-filtered" && log.some((seen) => (
        seen?.kind === event.kind && seen.heroId === heroId && seen.reason === event.reason && nowMs - seen.t < DAY_MS
      ));
      if (!isOld) log = appendSafetyEvent(log, event, { now: nowMs });
    }
    tx.set(hRef, { parentSettings: { storySafetyLog: log } }, { merge: true });
    return { logged: true };
  });
}

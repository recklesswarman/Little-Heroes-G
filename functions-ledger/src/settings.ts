import { Firestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { AuthContext, householdRef, requireMember, requireParentSession } from "./auth";
import { MAX_BATTLE_VIDEOS, resolveBattleVideos } from "./webRules/battleVideos.js";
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
function nextStamp(nowMs: number, ...earlier: unknown[]): number {
  return Math.max(nowMs, ...earlier.map((stamp) => (Number(stamp) || 0) + 1));
}

function checkPatch(raw: unknown): Fields {
  const patch = requireOnly(raw ?? {}, ["storyControls", "battleVideoEnabled", "battleVideoIntroDelaySec"], "patch");
  if ("storyControls" in patch) {
    const controls = requireOnly(patch.storyControls, ["researchEnabled"], "storyControls");
    if (typeof controls.researchEnabled !== "boolean") throw invalid("researchEnabled must be true or false");
  }
  if ("battleVideoEnabled" in patch && typeof patch.battleVideoEnabled !== "boolean") {
    throw invalid("battleVideoEnabled must be true or false");
  }
  if ("battleVideoIntroDelaySec" in patch) {
    const seconds = patch.battleVideoIntroDelaySec;
    if (!Number.isInteger(seconds) || (seconds as number) < 0 || (seconds as number) > MAX_INTRO_SECONDS) {
      throw invalid(`battleVideoIntroDelaySec must be a whole number from 0 to ${MAX_INTRO_SECONDS}`);
    }
  }
  return patch;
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

  if ("battleVideoEnabled" in patch) changed.battleVideoEnabled = patch.battleVideoEnabled;
  if ("battleVideoIntroDelaySec" in patch) changed.battleVideoIntroDelaySec = patch.battleVideoIntroDelaySec;
  if ("storyControls" in patch) {
    changed.storyControls = { ...controls(), researchEnabled: mapOf(patch.storyControls).researchEnabled };
  }

  for (const raw of ops) {
    const op = requireOnly(raw, ["list", "op", "value", "map", "heroId", "petId"], "ops");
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
    } else if (op.map === "bedtimeNarratorPetIdByHero") {
      const heroId = requireId(op.heroId, "heroId");
      if (!heroIds.has(heroId)) throw new HttpsError("not-found", "No such kid");
      changed.bedtimeNarratorPetIdByHero = {
        ...mapOf(current("bedtimeNarratorPetIdByHero")),
        [heroId]: op.petId === null ? null : requireId(op.petId, "petId")
      };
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
    const heroIds = (await tx.get(hRef.collection("heroes").select())).docs.map((kid) => kid.id);
    const saved = mapOf(household.get("parentSettings"));
    const changed = changeSettings(saved, patch, ops, new Set(heroIds), nowMs);

    const stamps = mapOf(saved.fieldStamps);
    // The website joins two devices' safety logs instead of stamping them.
    const fieldStamps = Object.fromEntries(Object.keys(changed)
      .filter((key) => key !== "storySafetyLog")
      .map((key) => [key, nextStamp(nowMs, stamps[key])]));
    tx.set(hRef, { parentSettings: { ...changed, fieldStamps } }, { merge: true });
    if (changed.restrictedTopics) {
      // Rex reads the blocked topics from here.
      for (const heroId of heroIds) {
        tx.set(
          db.collection("heroes").doc(heroId).collection("settings").doc("aiCompanion"),
          { restrictedTopics: changed.restrictedTopics },
          { merge: true }
        );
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
  if (!level && !profileChange && !memoryChange) throw invalid("Nothing to change");

  const hRef = householdRef(db, code);
  const heroRef = hRef.collection("heroes").doc(heroId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(heroRef);
    if (!snap.exists) throw new HttpsError("not-found", "No such kid");
    const hero = snap.data() || {};
    const changed: Fields = {};
    const stamped: string[] = [];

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
    tx.update(heroRef, changed);
    if (reading) {
      // Forget the levels the games worked out by themselves, so the parent's choice counts now.
      tx.set(hRef, {
        gameProgress: {
          [heroId]: level
            ? {
              tiers: { math: null, reading: null, general: null },
              tierStamps: { math: 0, reading: 0, general: 0 },
              tiersResetAt: nowMs
            }
            : { tiers: { reading: null }, tierStamps: { reading: nowMs } }
        }
      }, { merge: true });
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

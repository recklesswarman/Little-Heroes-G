// New shop items every week (#1037). On Saturday evening the parent is asked for a theme, on Sunday evening the server makes
// one item for each part of the shop, and the parent approves or denies each. The plan is on the issue.
//
// - Settings and what is waiting: households/{code}/ledger_config/weekly_items. The family's devices read it, a kid's too, so
//   it has only times and numbers: no theme, name or picture.
// - A series: households/{code}/series_drafts/{week}, and its pictures in Storage under series_drafts/{code}/{week}/. The
//   rules close both to every app. A parent gets them from here, with an open parent session.
// - What was made and denied before: households/{code}/series_drafts/_before.
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { FieldValue, Firestore, Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { AuthContext, householdRef, requireParentSession } from "./auth";
import { catalogDocId } from "./core/ids.js";
import { errorSummary, logLedgerError, logLedgerInfo, logLedgerWarn, runLedgerScheduledWithTrace } from "./logging";
import { DEFAULT_TIME_ZONE, queueAlert } from "./push";
import { cleanTopics, guardCompanionReply } from "./webRules/companionGuard.js";
import { PARTS, SNACK_BITES, bonusOf, isPart, pick, savedItem, shapeOf, soldAs, wordsFor, type NewItem, type Part } from "./weeklyParts";
import { drawPicture, gemma, readJson, type Draw, type Gemma } from "./weeklyPicture";

type Fields = Record<string, unknown>;
type HouseholdRef = FirebaseFirestore.DocumentReference;

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const DAY_MINUTES = 24 * 60;
/** Each item's pictures, bad ones too, so a week never costs more than the owner approved. */
export const MAX_DRAWINGS = 3;
/** "Make again" for one item. */
export const MAX_REMAKES = 3;
/** The picture service fails in the same way when it is down and when it refuses one idea. This many items in a row: it is down. */
const OFFLINE_IN_A_ROW = 3;
/** A new drawing isn't started after this, so the run ends before its time is up. */
const RUN_MS = 420_000;
const LEASE_MS = 10 * MINUTE_MS;
const THEME_MAX = 40;
const NAME_MAX = 40;
const DESC_MAX = 160;
const IDEA_MAX = 200;
const PRICE_MAX = 9_999;
const REMEMBERED = 400;
/** Firestore takes 1 MiB for one document. The family's own one needs room for everything else. */
const HOUSEHOLD_MAX = 850_000;
const HOUSEHOLDS_AT_ONCE = 3;

const invalid = (message: string) => new HttpsError("invalid-argument", message);
const mapOf = (value: unknown): Fields => (value && typeof value === "object" && !Array.isArray(value) ? value as Fields : {});
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

// --- Settings ---

/** A time in the week on the family's clock. Sunday is day 0. */
export interface WeekTime { day: number; minute: number }
export interface Settings { on: boolean; askAt: WeekTime; makeAt: WeekTime; parts: Part[]; maxPrice: number; onSince: number }

const FIRST_SETTINGS: Settings = {
  on: false, askAt: { day: 6, minute: 21 * 60 + 30 }, makeAt: { day: 0, minute: 21 * 60 + 30 }, parts: [...PARTS], maxPrice: 300, onSince: 0
};

const configRef = (hRef: HouseholdRef) => hRef.collection("ledger_config").doc("weekly_items");
const seriesRef = (hRef: HouseholdRef, week: string) => hRef.collection("series_drafts").doc(week);
const beforeRef = (hRef: HouseholdRef) => hRef.collection("series_drafts").doc("_before");

const isTime = (value: unknown): value is WeekTime => {
  const { day, minute } = mapOf(value);
  return Number.isInteger(day) && Number(day) >= 0 && Number(day) <= 6 &&
    Number.isInteger(minute) && Number(minute) >= 0 && Number(minute) < DAY_MINUTES && Number(minute) % 30 === 0;
};

export function readSettings(saved: Fields | undefined): Settings {
  const given = saved ?? {};
  return {
    on: given.weeklyItemsOn === true,
    askAt: isTime(given.askAt) ? given.askAt : FIRST_SETTINGS.askAt,
    makeAt: isTime(given.makeAt) ? given.makeAt : FIRST_SETTINGS.makeAt,
    parts: Array.isArray(given.parts) ? PARTS.filter((part) => (given.parts as unknown[]).includes(part)) : [...PARTS],
    maxPrice: Number(given.maxPrice) || FIRST_SETTINGS.maxPrice,
    onSince: Number(given.onSince) || 0
  };
}

/** From asking to making. */
const gapMs = ({ askAt, makeAt }: Pick<Settings, "askAt" | "makeAt">): number => {
  const minutes = (makeAt.day - askAt.day) * DAY_MINUTES + makeAt.minute - askAt.minute;
  return (minutes > 0 ? minutes : minutes + 7 * DAY_MINUTES) * MINUTE_MS;
};

export async function handleSaveWeeklyItems(db: Firestore, code: string, auth: AuthContext, args: Fields, nowMs: number): Promise<Fields> {
  await requireParentSession(db, code, auth, nowMs);
  const allowed = ["on", "askAt", "makeAt", "parts", "maxPrice", "deviceId"];
  const unknown = Object.keys(args).find((key) => !allowed.includes(key));
  if (unknown !== undefined) throw invalid(`Unknown field: ${unknown.slice(0, 40)}`);
  if (args.on !== undefined && typeof args.on !== "boolean") throw invalid("on must be true or false");
  for (const key of ["askAt", "makeAt"]) if (args[key] !== undefined && !isTime(args[key])) throw invalid(`${key} must be a day and a half hour`);
  if (args.parts !== undefined && !(Array.isArray(args.parts) && args.parts.length > 0 && args.parts.every(isPart))) throw invalid("parts must name parts of the shop");
  if (args.maxPrice !== undefined && !(Number.isInteger(args.maxPrice) && Number(args.maxPrice) >= 25 && Number(args.maxPrice) <= 1000)) {
    throw invalid("maxPrice must be 25 to 1000");
  }
  const ref = configRef(householdRef(db, code));
  return db.runTransaction(async (tx) => {
    const saved = (await tx.get(ref)).data();
    const before = readSettings(saved);
    const next: Settings = {
      ...before,
      ...(args.askAt ? { askAt: args.askAt as WeekTime } : {}),
      ...(args.makeAt ? { makeAt: args.makeAt as WeekTime } : {}),
      ...(args.parts ? { parts: PARTS.filter((part) => (args.parts as unknown[]).includes(part)) } : {}),
      ...(args.maxPrice ? { maxPrice: Number(args.maxPrice) } : {}),
      ...(typeof args.on === "boolean" ? { on: args.on } : {})
    };
    // Time to answer, and time for what has to be tried again before the next week begins.
    if (gapMs(next) < 60 * MINUTE_MS || gapMs(next) > 4 * DAY_MS) throw invalid("Make the items 1 hour to 4 days after asking");
    if (next.on && !before.on) next.onSince = nowMs;
    const { on, ...rest } = next;
    tx.set(ref, { ...rest, weeklyItemsOn: on }, { merge: true });
    return { saved: true };
  });
}

// --- The week, on the family's clock ---

/** The family's clock as if it were UTC, so days and hours can be counted without a time zone. */
function wallClock(timeZone: unknown, ms: number): number {
  const read = (zone: string) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit"
    }).formatToParts(new Date(ms));
    const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
    return Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"));
  };
  try {
    return read(String(timeZone || DEFAULT_TIME_ZONE));
  } catch {
    // A saved time zone that doesn't exist, as in quietUntilMs.
    return read(DEFAULT_TIME_ZONE);
  }
}

export interface Week { id: string; phase: "ask" | "make" | "over"; isNewEnough: boolean }

/**
 * The week that began when the parent was last asked. Its items are made from the set time until the end of the next day
 * ("until Monday night"). A family that turned this on after the asking still gets the question if there is time left.
 */
export function weekAt(settings: Settings, timeZone: unknown, nowMs: number): Week {
  const now = wallClock(timeZone, nowMs);
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  let asked = today + ((settings.askAt.day - new Date(today).getUTCDay() - 7) % 7) * DAY_MS + settings.askAt.minute * MINUTE_MS;
  if (asked > now) asked -= 7 * DAY_MS;
  const make = asked + gapMs(settings);
  const end = Math.floor(make / DAY_MS) * DAY_MS + 2 * DAY_MS;
  return {
    id: new Date(asked).toISOString().slice(0, 10),
    phase: now < make ? "ask" : now < end ? "make" : "over",
    isNewEnough: now < make || wallClock(timeZone, settings.onSince) <= asked
  };
}

// --- Words ---

const tidy = (value: unknown): string => (typeof value === "string" ? value.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim() : "");

/** Tidied words that a kid may read, or "" when they are not. */
function fit(value: unknown, avoidTopics: string[], max: number): string {
  const checked = guardCompanionReply(tidy(value), { avoidTopics, allowShort: true, maxLength: Infinity });
  return checked.ok && checked.text.length <= max ? checked.text : "";
}

/** As topicsIn in HouseholdStudio.kt: the story topics and the ones for Rex. */
const topicsOf = (household: Fields | undefined): string[] => {
  const settings = mapOf(household?.parentSettings);
  return cleanTopics(listOf(mapOf(settings.storyControls).avoidTopics), listOf(settings.restrictedTopics));
};

const SEASONS = ["winter", "winter", "spring", "spring", "spring", "summer", "summer", "summer", "autumn", "autumn", "autumn", "winter"];
/** When Gemma has no theme. */
const SEASON_THEMES: Record<string, string[]> = {
  winter: ["Snow day", "Penguin party", "Cozy cabin", "Northern lights", "Ice castle"],
  spring: ["Garden", "Rainy puddles", "Baby animals", "Butterflies", "Kites"],
  summer: ["Under the sea", "Beach day", "Camping", "Space", "Tropical island"],
  autumn: ["Forest friends", "Harvest farm", "Falling leaves", "Hedgehogs", "Pirates"]
};

async function findTheme(week: string, topics: string[], used: string[], ai: Gemma): Promise<string> {
  const month = Number(week.slice(5, 7)) - 1;
  const season = SEASONS[month];
  const isUsed = (theme: string) => used.slice(-20).some((old) => old.toLowerCase() === theme.toLowerCase());
  const monthName = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(new Date(`${week}T00:00:00Z`));
  try {
    const answer = await ai.models.generateContent({
      contents: `It is ${monthName}, in ${season}. Give one theme for this week's new toys in a children's game.` +
        (used.length ? ` Not one of these: ${used.slice(-20).join(", ")}.` : ""),
      config: {
        systemInstruction: "You choose themes for a gentle game for children of 4 to 8. Happy, simple, nothing scary, no brands or characters from films or books, " +
          "no religion. Answer only with JSON: {\"theme\":\"one to three words\"}." + avoiding(topics),
        responseMimeType: "application/json", maxOutputTokens: 60, temperature: 1
      }
    });
    const theme = fit(readJson(answer.text)?.theme, topics, THEME_MAX);
    if (theme && !isUsed(theme)) return theme;
  } catch (err) {
    logLedgerWarn("weekly_items_theme", "Gemma gave no theme, so one from the list is used", { error: errorSummary(err) });
  }
  const list = SEASON_THEMES[season].filter((theme) => fit(theme, topics, THEME_MAX));
  const free = list.filter((theme) => !isUsed(theme));
  const from = free.length ? free : list.length ? list : ["Rainbow colors"];
  return from[pick(week, from.length)];
}

const avoiding = (topics: string[]) => topics.length ? ` The parent asked that you never mention: ${topics.join(", ")}.` : "";

interface Idea { name: string; idea: string; desc: string }

/** Names and ideas for the parts, from Gemma. A part whose words aren't fit for a kid, or not new, is left out. */
async function findIdeas(theme: string, parts: { part: Part; form: string | null }[], topics: string[], taken: string[], ai: Gemma): Promise<Partial<Record<Part, Idea>>> {
  const answer = await ai.models.generateContent({
    contents: `The theme is: ${theme}.\nInvent one new item for each of these:\n${parts.map(({ part, form }) => `- ${part}: ${wordsFor(part, form)}`).join("\n")}` +
      (taken.length ? `\nDon't use these names or ideas again: ${taken.slice(-80).join(", ")}.` : ""),
    config: {
      systemInstruction: "You invent items for the shop of a gentle game for children of 4 to 8. Every item clearly fits the theme. Use simple, happy words and nothing scary. " +
        "No real weapons, no brands, no people, no characters from films or books, no pink and no purple. " +
        "Answer only with JSON: {\"items\":{\"<key>\":{\"name\":\"2 or 3 words\",\"look\":\"what the one object looks like, its shape and colors, in one sentence\"," +
        "\"story\":\"one short happy sentence for the child\"}}}, with exactly the keys you were given." + avoiding(topics),
      responseMimeType: "application/json", maxOutputTokens: 1600, temperature: 0.9
    }
  });
  const items = mapOf(readJson(answer.text)?.items);
  const names = new Set(taken.map((name) => name.toLowerCase()));
  const found: Partial<Record<Part, Idea>> = {};
  for (const { part } of parts) {
    const said = mapOf(items[part]);
    const [name, idea, desc] = [fit(said.name, topics, NAME_MAX), fit(said.look, topics, IDEA_MAX), fit(said.story, topics, DESC_MAX)];
    if (!name || !idea || !desc || names.has(name.toLowerCase())) continue;
    names.add(name.toLowerCase());
    found[part] = { name, idea, desc };
  }
  return found;
}

// --- Pictures in Storage ---

export interface Files {
  save(path: string, bytes: Buffer): Promise<void>;
  read(path: string): Promise<Buffer>;
  /** Copies it to where the family can read it, and gives the address of the copy. */
  publish(from: string, to: string, token: string): Promise<string>;
  remove(path: string): Promise<void>;
}

const BUCKET = "little-heroes-quest-8842.firebasestorage.app";

const storage: Files = {
  async save(path, bytes) {
    await (await bucket()).file(path).save(bytes, { resumable: false, contentType: "image/webp", metadata: { cacheControl: "private, no-store" } });
  },
  async read(path) {
    return (await (await bucket()).file(path).download())[0];
  },
  async publish(from, to, token) {
    const files = await bucket();
    const [bytes] = await files.file(from).download();
    await files.file(to).save(bytes, {
      resumable: false, contentType: "image/webp",
      metadata: { cacheControl: "private, max-age=31536000", metadata: { kind: "studio-prop", firebaseStorageDownloadTokens: token } }
    });
    return `https://firebasestorage.googleapis.com/v0/b/${files.name}/o/${encodeURIComponent(to)}?alt=media&token=${token}`;
  },
  async remove(path) {
    await (await bucket()).file(path).delete({ ignoreNotFound: true });
  }
};

async function bucket() {
  // Only loaded here, so that the ledger's other calls start as fast as before.
  const { getStorage } = await import("firebase-admin/storage");
  return getStorage().bucket(BUCKET);
}

const draftPath = (code: string, week: string, part: Part, version: string) => `series_drafts/${code}/${week}/${part}-${version}.webp`;

// --- A series ---

/**
 * `new`: not made yet. `waiting`: the parent can see it. `left_out`: it couldn't be made.
 * `file` is the picture's path in Storage, and `token` goes into the address of the approved copy.
 */
interface Item extends NewItem {
  status: "new" | "waiting" | "approved" | "denied" | "left_out";
  idea: string;
  drawings: number;
  remakes: number;
  seed: number;
  file?: string;
  token?: string;
}
type Items = Partial<Record<Part, Item>>;
interface Series {
  week: string;
  theme: string | null;
  /** The parent let the server choose, or didn't answer. */
  isSurprise: boolean;
  items: Items;
  /** The parts it is made for, once it is being made. */
  wanted: Part[];
  isOver: boolean;
  announced: boolean;
  leaseUntil?: number;
  leaseId?: string;
}

const itemId = (week: string, part: Part) => `weekly_${week.replace(/-/g, "")}_${part}`;
const itemsOf = (series: Series): Item[] => PARTS.flatMap((part) => series.items[part] ?? []);

/** How many of the wanted items aren't there yet, and how many never will be. */
function missing(series: Series): { trying: number; leftOut: number } {
  const open = series.wanted.filter((part) => !series.items[part] || series.items[part]?.status === "new").length;
  const leftOut = itemsOf(series).filter((item) => item.status === "left_out").length;
  return series.isOver ? { trying: 0, leftOut: leftOut + open } : { trying: open, leftOut };
}

/** What the family's devices may know about a series: numbers only. Null once there is nothing left to do. */
export function glance(series: Series): Fields | null {
  const items = itemsOf(series);
  const waiting = items.filter((item) => item.status === "waiting").length;
  if (series.isOver && waiting === 0) return null;
  return {
    stage: series.announced ? "ready" : series.wanted.length > 0 ? "making" : series.theme || series.isSurprise ? "set" : "ask",
    waiting, ...missing(series)
  };
}

function writeGlance(tx: Transaction, hRef: HouseholdRef, series: Series) {
  tx.set(configRef(hRef), { weeks: { [series.week]: glance(series) ?? FieldValue.delete() } }, { merge: true });
}

const daysBetween = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY_MS;

/** Begins the week when it is time, once. Tells whether its items are to be made now. */
async function openWeek(db: Firestore, hRef: HouseholdRef, nowMs: number): Promise<{ week: string; make: boolean } | null> {
  return db.runTransaction(async (tx) => {
    const [config, household] = await tx.getAll(configRef(hRef), hRef.collection("ledger_config").doc("household"));
    const settings = readSettings(config.data());
    if (!settings.on) return null;
    const now = weekAt(settings, household.data()?.timeZone, nowMs);
    // A series runs to its end also when the parent moves the asking to another day in the middle of it.
    const last = config.data()?.lastWeek as string | undefined;
    const isSame = last !== undefined && last !== now.id && daysBetween(last, now.id) < 5;
    const week = isSame ? last : now.id;
    const ref = seriesRef(hRef, week);
    const series = (await tx.get(ref)).data() as Series | undefined;
    if (!series) {
      if (isSame || now.phase === "over" || !now.isNewEnough) return null;
      const fresh: Series = { week, theme: null, isSurprise: false, items: {}, wanted: [], isOver: false, announced: false };
      tx.create(ref, fresh);
      tx.set(configRef(hRef), { lastWeek: week }, { merge: true });
      writeGlance(tx, hRef, fresh);
      if (now.phase === "ask") queueAlert(tx, hRef, { to: "parent", heroId: null, kind: "weekly_theme", text: "", refId: week }, nowMs);
      return { week, make: now.phase === "make" };
    }
    if (series.isOver) return null;
    if (now.phase === "over" && !isSame) {
      const over: Series = { ...series, isOver: true };
      tx.set(ref, over);
      writeGlance(tx, hRef, over);
      return null;
    }
    return { week, make: now.phase === "make" };
  });
}

export interface Tools { draw: Draw; ai: () => Gemma | null; files: Files; now: () => number }
export const liveTools: Tools = { draw: drawPicture, ai: gemma, files: storage, now: Date.now };

/** Changes a series in a transaction, together with what the family's devices see of it. */
async function changeSeries<T>(db: Firestore, hRef: HouseholdRef, week: string, change: (series: Series, tx: Transaction) => T | Promise<T>): Promise<T> {
  return db.runTransaction(async (tx) => {
    const ref = seriesRef(hRef, week);
    const series = (await tx.get(ref)).data() as Series | undefined;
    if (!series) throw new HttpsError("not-found", "These items are no longer there");
    const result = await change(series, tx);
    tx.set(ref, series);
    writeGlance(tx, hRef, series);
    return result;
  });
}

/** Makes what is missing in a series. Every item is saved as soon as it is ready, so a run that stops loses nothing. */
async function makeSeries(db: Firestore, code: string, week: string, tools: Tools): Promise<void> {
  const hRef = householdRef(db, code);
  const start = tools.now();
  const leaseId = randomUUID();
  const mine = await changeSeries(db, hRef, week, (series) => {
    if (series.isOver || (series.leaseUntil ?? 0) > start) return false;
    Object.assign(series, { leaseUntil: start + LEASE_MS, leaseId });
    return true;
  });
  if (!mine) return;
  try {
    const ai = tools.ai();
    if (!ai) {
      logLedgerWarn("weekly_items_no_text", "TEXT_API_SECRET is not set, so no weekly items can be made", { householdCode: code });
      return;
    }
    const [household, config, before] = await db.getAll(hRef, configRef(hRef), beforeRef(hRef));
    const topics = topicsOf(household.data());
    const settings = readSettings(config.data());
    let series = (await seriesRef(hRef, week).get()).data() as Series;

    if (!series.theme) {
      const theme = await findTheme(week, topics, listOf(before.data()?.themes) as string[], ai);
      await changeSeries(db, hRef, week, (now) => {
        if (!now.theme) Object.assign(now, { theme, isSurprise: true });
      });
    }
    series = (await seriesRef(hRef, week).get()).data() as Series;
    const theme = String(series.theme);

    const wanted = series.wanted.length > 0 ? series.wanted : settings.parts;
    if (series.wanted.length === 0) await changeSeries(db, hRef, week, (now) => void (now.wanted = wanted));
    const unplanned = wanted.filter((part) => !series.items[part]);
    if (unplanned.length > 0) {
      const shapes = unplanned.map((part) => ({ part, ...shapeOf(part, `${code}/${week}`, settings.maxPrice) }));
      const taken = [...new Set([...listOf(before.data()?.names), ...itemsOf(series).map((item) => item.name)])] as string[];
      const ideas = await findIdeas(theme, shapes, topics, taken, ai);
      await changeSeries(db, hRef, week, (now) => {
        for (const shape of shapes) {
          const idea = ideas[shape.part];
          if (idea && !now.items[shape.part]) {
            now.items[shape.part] = { ...shape, ...idea, status: "new", drawings: 0, remakes: 0, seed: randomInt(1, 2_147_483_000) };
          }
        }
      });
      series = (await seriesRef(hRef, week).get()).data() as Series;
    }

    let stopped = false;
    let offline = 0;
    for (const part of PARTS) {
      while (!stopped && series.items[part]?.status === "new" && tools.now() - start < RUN_MS) {
        const item = series.items[part];
        const drawn = await tools.draw(item, item.seed + item.drawings, ai);
        const file = "picture" in drawn ? draftPath(code, week, part, randomBytes(4).toString("hex")) : undefined;
        if ("picture" in drawn && file) await tools.files.save(file, drawn.picture);
        series = await changeSeries(db, hRef, week, (now) => {
          const saved = now.items[part];
          if (saved?.status !== "new") return now;
          if ("picture" in drawn) Object.assign(saved, { status: "waiting", file, token: randomUUID(), drawings: saved.drawings + 1 });
          else if (drawn.problem === "bad" || drawn.problem === "unchecked") {
            saved.drawings += 1;
            if (saved.drawings >= MAX_DRAWINGS) saved.status = "left_out";
          }
          return now;
        });
        const problem = "problem" in drawn ? drawn.problem : null;
        offline = problem === "offline" ? offline + 1 : 0;
        stopped = problem === "limit" || problem === "unchecked" || offline >= OFFLINE_IN_A_ROW;
        // The next run tries this item again.
        if (problem === "offline") break;
      }
    }
    await announce(db, hRef, week, before.data(), tools.now());
    logLedgerInfo("weekly_items_made", "Weekly shop items were made", {
      householdCode: code, ready: itemsOf(series).filter((item) => item.status === "waiting").length, ...missing(series)
    });
  } finally {
    await changeSeries(db, hRef, week, (series) => {
      if (series.leaseId === leaseId) series.leaseUntil = 0;
    });
  }
}

/** Tells the parent once, as soon as there is something to see, and remembers the names and the theme. */
async function announce(db: Firestore, hRef: HouseholdRef, week: string, before: Fields | undefined, nowMs: number): Promise<void> {
  await changeSeries(db, hRef, week, (series, tx) => {
    if (series.announced || !itemsOf(series).some((item) => item.status === "waiting")) return;
    series.announced = true;
    queueAlert(tx, hRef, { to: "parent", heroId: null, kind: "weekly_items", text: "", refId: week }, nowMs);
    const keep = (old: unknown, more: string[]) => [...new Set([...listOf(old) as string[], ...more])].slice(-REMEMBERED);
    // Denied or not, no name comes twice.
    tx.set(beforeRef(hRef), { themes: keep(before?.themes, [String(series.theme)]), names: keep(before?.names, itemsOf(series).map((item) => item.name)) });
  });
}

/** One run for every family that turned this on. Returns how many series were worked on. */
export async function runWeeklyItems(db: Firestore, tools: Tools = liveTools): Promise<number> {
  const families = await db.collectionGroup("ledger_config").where("weeklyItemsOn", "==", true).select().get();
  const waiting = families.docs.filter((doc) => doc.id === "weekly_items" && doc.ref.parent.parent?.parent.id === "households").map((doc) => doc.ref.parent.parent!.id);
  let worked = 0;
  await Promise.all(Array.from({ length: Math.min(HOUSEHOLDS_AT_ONCE, waiting.length) }, async () => {
    for (let code = waiting.pop(); code; code = waiting.pop()) {
      try {
        const week = await openWeek(db, householdRef(db, code), tools.now());
        if (!week?.make) continue;
        await makeSeries(db, code, week.week, tools);
        worked += 1;
      } catch (err) {
        // One household's trouble must not hold up the others. The next run goes on where this one stopped.
        logLedgerError("weekly_items_error", "Making the weekly shop items failed", { householdCode: code, error: errorSummary(err) });
      }
    }
  }));
  return worked;
}

// --- What the parent does ---

const WEEK = /^\d{4}-\d{2}-\d{2}$/;

function requireWeek(args: Fields): string {
  if (typeof args.week !== "string" || !WEEK.test(args.week)) throw invalid("week must be a date");
  return args.week;
}

function requirePart(value: unknown): Part {
  if (!isPart(value)) throw invalid("part must name a part of the shop");
  return value;
}

/** The parent's theme, or "Surprise me" when there is none. Until the items are being made it can be changed. */
export async function handleSetWeeklyTheme(db: Firestore, code: string, auth: AuthContext, args: Fields, nowMs: number): Promise<Fields> {
  await requireParentSession(db, code, auth, nowMs);
  const week = requireWeek(args);
  const hRef = householdRef(db, code);
  const isSurprise = args.surprise === true;
  const theme = isSurprise ? null : fit(args.theme, topicsOf((await hRef.get()).data()), THEME_MAX);
  if (theme === "") throw invalid("Please pick another theme");
  await changeSeries(db, hRef, week, (series) => {
    if (series.isOver || series.wanted.length > 0 || (series.leaseUntil ?? 0) > nowMs) throw new HttpsError("failed-precondition", "The items are already being made");
    Object.assign(series, { theme, isSurprise });
  });
  return { saved: true, theme };
}

const shown = (week: string, item: Item) => ({
  part: item.part, status: item.status, name: item.name, desc: item.desc, price: item.price, form: item.form,
  bonus: bonusOf(item.part, item, itemId(week, item.part)), remakesLeft: MAX_REMAKES - item.remakes
});

/** A series with its pictures, for a parent. */
export async function handleGetWeeklySeries(db: Firestore, code: string, auth: AuthContext, args: Fields, nowMs: number, files: Files = storage): Promise<Fields> {
  await requireParentSession(db, code, auth, nowMs);
  const week = requireWeek(args);
  const series = (await seriesRef(householdRef(db, code), week).get()).data() as Series | undefined;
  if (!series) throw new HttpsError("not-found", "These items are no longer there");
  const items = itemsOf(series);
  return {
    week, theme: series.theme, isSurprise: series.isSurprise, isOver: series.isOver, ...missing(series),
    items: await Promise.all(items.filter((item) => ["waiting", "approved", "denied"].includes(item.status)).map(async (item) => ({
      ...shown(week, item),
      picture: item.status === "waiting" && item.file ? `data:image/webp;base64,${(await files.read(item.file)).toString("base64")}` : null
    })))
  };
}

/** The parent's own name, story or price for an item that waits. */
export async function handleChangeWeeklyItem(db: Firestore, code: string, auth: AuthContext, args: Fields, nowMs: number): Promise<Fields> {
  await requireParentSession(db, code, auth, nowMs);
  const week = requireWeek(args);
  const part = requirePart(args.part);
  const hRef = householdRef(db, code);
  const topics = topicsOf((await hRef.get()).data());
  const change: Partial<Item> = {};
  if (args.name !== undefined) change.name = fit(args.name, topics, NAME_MAX);
  if (args.desc !== undefined) change.desc = fit(args.desc, topics, DESC_MAX);
  if (change.name === "" || change.desc === "") throw invalid("Please pick other words");
  if (args.price !== undefined) {
    if (!Number.isInteger(args.price) || Number(args.price) < 1 || Number(args.price) > PRICE_MAX) throw invalid(`price must be 1 to ${PRICE_MAX}`);
    change.price = Number(args.price);
  }
  return changeSeries(db, hRef, week, (series) => {
    const item = series.items[part];
    if (item?.status !== "waiting") throw new HttpsError("failed-precondition", "This item was already answered");
    return { item: shown(week, Object.assign(item, change)) };
  });
}

/** Puts an approved item in the shop, or turns it down for good. A second tap changes nothing. */
async function answerOne(db: Firestore, code: string, week: string, part: Part, approve: boolean, nowMs: number, files: Files): Promise<Item["status"]> {
  const hRef = householdRef(db, code);
  const before = ((await seriesRef(hRef, week).get()).data() as Series | undefined)?.items[part];
  if (!before) throw new HttpsError("not-found", "This item is no longer there");
  if (before.status !== "waiting" || !before.file || !before.token) return before.status;
  const id = itemId(week, part);
  // Before the shop knows it, so an item never shows without its picture. The same address on every try.
  const image = approve ? await files.publish(before.file, `households/${code}/studio/${id}.webp`, before.token) : "";
  const status = await changeSeries(db, hRef, week, async (series, tx) => {
    const item = series.items[part];
    if (item?.status !== "waiting") return item?.status ?? "denied";
    if (item.file !== before.file) throw new HttpsError("aborted", "The picture was just changed. Please look at it again.");
    if (!approve) {
      item.status = "denied";
      return item.status;
    }
    const kind = soldAs(part);
    const docId = catalogDocId(kind, id);
    const catalog = hRef.collection("catalog").doc(docId);
    const [household, entry] = await tx.getAll(hRef, catalog);
    const saved = savedItem(id, item, image, new Date(nowMs).toISOString());
    const list = part === "furniture" ? mapOf(household.data()?.stateSnapshot).parentCustomFurniture : household.data()?.digitalGear;
    if (Buffer.byteLength(JSON.stringify(household.data() ?? {})) > HOUSEHOLD_MAX) {
      throw new HttpsError("failed-precondition", "The shop is full. Take some older things out of it first.");
    }
    const next = [saved, ...listOf(list).filter((other) => mapOf(other).id !== id)];
    tx.update(hRef, part === "furniture" ? { "stateSnapshot.parentCustomFurniture": next } : { digitalGear: next });
    if (!entry.exists) {
      tx.create(catalog, {
        itemId: id, kind, title: item.name, costCoins: item.price, costSparks: 0, costPoints: 0, heroIds: [], active: true,
        ...(part === "snack" ? { servingsPerPurchase: SNACK_BITES } : {}), source: "weekly_items", updatedAt: new Date(nowMs).toISOString()
      });
      queueAlert(tx, hRef, { to: "kid", heroId: null, kind: "shop", text: item.name, refId: docId }, nowMs);
    }
    item.status = "approved";
    return item.status;
  });
  try {
    await files.remove(before.file);
  } catch (err) {
    // The answer counts. Nobody can read the picture that stays behind.
    logLedgerWarn("weekly_items_leftover", "A draft picture could not be deleted", { householdCode: code, error: errorSummary(err) });
  }
  return status;
}

export async function handleAnswerWeeklyItems(db: Firestore, code: string, auth: AuthContext, args: Fields, nowMs: number, files: Files = storage): Promise<Fields> {
  await requireParentSession(db, code, auth, nowMs);
  const week = requireWeek(args);
  if (typeof args.approve !== "boolean") throw invalid("approve must be true or false");
  if (!Array.isArray(args.parts) || args.parts.length === 0) throw invalid("parts must name parts of the shop");
  const parts = [...new Set(args.parts.map(requirePart))];
  const answers: Fields = {};
  // One after another: each writes to the family's one document.
  for (const part of parts) answers[part] = await answerOne(db, code, week, part, args.approve, nowMs, files);
  return { answers };
}

/** A new picture of the same item. The old one stays until the new one is good. */
export async function handleRemakeWeeklyItem(db: Firestore, code: string, auth: AuthContext, args: Fields, tools: Tools = liveTools): Promise<Fields> {
  const nowMs = tools.now();
  await requireParentSession(db, code, auth, nowMs);
  const week = requireWeek(args);
  const part = requirePart(args.part);
  const hRef = householdRef(db, code);
  const ai = tools.ai();
  if (!ai) throw new HttpsError("failed-precondition", "Pictures can't be made right now");
  // Counted before it is drawn, so two taps at once can't go past the limit.
  const item = await changeSeries(db, hRef, week, (series) => {
    const found = series.items[part];
    if (found?.status !== "waiting") throw new HttpsError("failed-precondition", "This item was already answered");
    if (found.remakes >= MAX_REMAKES) throw new HttpsError("failed-precondition", "This item was made again often enough");
    found.remakes += 1;
    return { ...found };
  });
  const drawn = await tools.draw(item, randomInt(1, 2_147_483_000), ai);
  if ("problem" in drawn) {
    if (drawn.problem === "offline") {
      // Nothing was drawn, so it doesn't count.
      await changeSeries(db, hRef, week, (series) => {
        const found = series.items[part];
        if (found) found.remakes = Math.max(0, found.remakes - 1);
      });
      throw new HttpsError("unavailable", "Pictures can't be made right now");
    }
    if (drawn.problem === "limit") throw new HttpsError("failed-precondition", "No more pictures today");
    throw new HttpsError("failed-precondition", "The new picture didn't work out. The old one is still there.");
  }
  const file = draftPath(code, week, part, randomBytes(4).toString("hex"));
  await tools.files.save(file, drawn.picture);
  const now = await changeSeries(db, hRef, week, (series) => {
    const found = series.items[part];
    if (found?.status !== "waiting") throw new HttpsError("failed-precondition", "This item was already answered");
    return Object.assign(found, { file, token: randomUUID() });
  });
  if (item.file) await tools.files.remove(item.file);
  return { item: { ...shown(week, now), picture: `data:image/webp;base64,${drawn.picture.toString("base64")}` } };
}

/** For the functions that draw. The secret is Gemma's, the same one the other functions use (functions/src/kidsAi.ts). */
export const DRAWING = { region: "us-central1", minInstances: 0, memory: "512MiB" as const, secrets: ["TEXT_API_SECRET"] };

export function createWeeklyItemsJob(getDb: () => Firestore) {
  return onSchedule(
    { ...DRAWING, schedule: "0,30 * * * *", maxInstances: 1, timeoutSeconds: 540, retryCount: 0 },
    async () => {
      await runLedgerScheduledWithTrace("ledgerWeeklyItems", () => runWeeklyItems(getDb()), {
        errorEvent: "weekly_items_error",
        errorMessage: "Weekly shop items failed",
        summarize: () => null
      });
    }
  );
}

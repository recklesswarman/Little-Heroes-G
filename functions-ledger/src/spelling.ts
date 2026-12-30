import { randomBytes } from "node:crypto";
import { FieldPath, FieldValue, Firestore } from "firebase-admin/firestore";
import { HttpsError, type FunctionsErrorCode } from "firebase-functions/v2/https";
import { AuthContext, householdRef, requireParentSession } from "./auth";
import { SpellingError, changeSpelling, copySpelling, staleSpellingResults } from "./webRules/spelling.js";

type Fields = Record<string, unknown>;

const HERO_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_KIDS = 20;
/** What each change may say, besides `op` and the kid. */
const CHANGES: Record<string, string[]> = {
  addWords: ["words"],
  changeWord: ["weekId", "wordId", "text", "hint"],
  removeWord: ["weekId", "wordId"],
  startNewWeek: ["weekId", "keepTricky"],
  restoreWeek: ["weekId"],
  deleteWeek: ["weekId"],
  copyTo: ["toHeroId", "replace"],
  settings: ["settings"]
};

const invalid = (message: string) => new HttpsError("invalid-argument", message);

function heroIdsOf(args: Fields): string[] {
  const raw = args.heroIds === undefined ? [args.heroId] : args.heroIds;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_KIDS) throw invalid("heroId is missing");
  if (!raw.every((id): id is string => typeof id === "string" && HERO_ID.test(id))) throw invalid("heroId isn't valid");
  return [...new Set(raw)];
}

/**
 * Changes a kid's spelling words or their settings, one change at a time: { heroId, op, ... }.
 * `changeWord` and `removeWord` are about this week, or about a past one with its `weekId`.
 * `addWords` takes `heroIds` for several kids, and then all of them get the words or none does.
 * The rules, and what each change needs, are the website's own (shared/spelling.js).
 */
export async function handleSaveSpelling(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Fields,
  nowMs: number
): Promise<Fields> {
  await requireParentSession(db, code, auth, nowMs);
  const op = Object.keys(CHANGES).find((name) => name === args.op);
  if (!op) throw invalid(`op must be one of: ${Object.keys(CHANGES).join(", ")}`);
  // The app and the website say with every call which device it comes from.
  const allowed = ["op", "deviceId", op === "addWords" ? "heroIds" : "heroId", "heroId", ...CHANGES[op]];
  const unknown = Object.keys(args).find((key) => !allowed.includes(key));
  if (unknown !== undefined) throw invalid(`Unknown field: ${unknown.slice(0, 40)}`);
  const heroIds = heroIdsOf(args);
  const [toHeroId] = op === "copyTo" ? heroIdsOf({ heroId: args.toHeroId }) : [null];
  if (toHeroId === heroIds[0]) throw invalid("Pick another kid to copy to");

  const heroes = householdRef(db, code).collection("heroes");
  return db.runTransaction(async (tx) => {
    const kids = await tx.getAll(...[...heroIds, ...(toHeroId ? [toHeroId] : [])].map((id) => heroes.doc(id)));
    if (kids.some((kid) => !kid.exists)) throw new HttpsError("not-found", "No such kid");
    const at = { nowMs, newId: () => `w${randomBytes(8).toString("hex")}` };
    const changing = toHeroId ? kids.slice(1) : kids;
    const saved: Fields = {};
    for (const kid of changing) {
      const profile = kid.data() ?? {};
      let spelling;
      try {
        spelling = toHeroId
          ? copySpelling(kids[0].data(), profile, { ...at, replace: args.replace === true })
          : changeSpelling(profile, args, at);
      } catch (err) {
        if (err instanceof SpellingError) throw new HttpsError(err.code as FunctionsErrorCode, err.message, { heroId: kid.id });
        throw err;
      }
      const stale = staleSpellingResults(profile, spelling);
      const removals = [
        ...stale.known.map((id: string) => new FieldPath("spellingKnown", id)),
        ...stale.tests.map((id: string) => new FieldPath("spellingTests", id))
      ].flatMap((path) => [path, FieldValue.delete()]);
      tx.update(kid.ref, "spelling", spelling, ...removals);
      saved[kid.id] = spelling;
    }
    return { saved: true, spelling: saved };
  });
}

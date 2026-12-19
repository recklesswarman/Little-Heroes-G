import { HttpsError } from "firebase-functions/v2/https";

const HOUSEHOLD_CODE_RE = /^[A-Za-z0-9_-]{4,32}$/;
const HERO_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const DEFAULT_HERO_SENTINEL = "Little Hero";

export function normalizeHouseholdCode(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new HttpsError("invalid-argument", "Invalid householdCode.");
  }
  const code = raw.trim().toUpperCase();
  if (!HOUSEHOLD_CODE_RE.test(code)) {
    throw new HttpsError("invalid-argument", "Invalid householdCode.");
  }
  return code;
}

export function validateHeroId(
  raw: unknown,
  options: { allowDefaultSentinel?: boolean } = {}
): string {
  if (typeof raw !== "string") {
    throw new HttpsError("invalid-argument", "Invalid heroId.");
  }
  const heroId = raw.trim();
  if (options.allowDefaultSentinel && heroId === DEFAULT_HERO_SENTINEL) {
    return heroId;
  }
  if (!HERO_ID_RE.test(heroId)) {
    throw new HttpsError("invalid-argument", "Invalid heroId.");
  }
  return heroId;
}

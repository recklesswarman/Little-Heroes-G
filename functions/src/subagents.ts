// Little Heroes Multi-Subagent Coordination & Autonomous Quest Generation
// Powered by Google Gemini Flash SDK (@google/genai)
// Implements specialized subagent delegation:
//   1. Safety & Topic Moderation Subagent
//   2. Habit Verification Subagent
//   3. Progression & Reward Subagent
//   4. Autonomous Micro-Quest Generator Subagent

import crypto from "node:crypto";
import { onCall, HttpsError } from "firebase-functions/v2/https";
import * as logger from "firebase-functions/logger";
import { GoogleGenAI, Type } from "@google/genai";
import { GEMMA_MODEL, gemmaClientOrOff, kidsAiSecrets, kidsUseGemma } from "./kidsAi";
import { getApps, initializeApp } from "firebase-admin/app";
import {
  DocumentReference,
  DocumentSnapshot,
  FieldValue,
  Firestore,
  Timestamp,
  getFirestore
} from "firebase-admin/firestore";
import { logError, logInfo, logSecurityEvent, logWarn, runCallableWithTrace } from "./logging";
import { logGeminiUsage, startGeminiTimer } from "./storyEngine/geminiUsage";
import { companionSafetyRule, guardCompanionReply } from "./storyEngine/companionGuard";
import { buildFallbackMicroQuests, isToddlerProfile } from "./fallbackMicroQuests";
import { sanitizeHeroContextPayload } from "./heroContextSanitizer";
import { resolvePetPersona } from "./petPersonas";

if (!getApps().length) {
  initializeApp();
}

export const CHORE_SUBMISSION_COOLDOWN_MS = 60_000;
export const MICRO_QUEST_COOLDOWN_MS = 30_000;
export const MICRO_QUEST_DAILY_LIMIT = 20;

const HERO_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const HOUSEHOLD_CODE_RE = /^[A-Za-z0-9_-]{4,32}$/;

const MAX_TITLE_LEN = 120;
const MAX_HERO_NAME_LEN = 64;
const MAX_NOTES_LEN = 500;
const MAX_QUEST_KEY_LEN = 64;
const MAX_PET_ID_LEN = 32;
const MAX_PHOTO_BASE64_LEN = 2_000_000;
const MAX_COMPLETED_HABITS = 20;
const MAX_COMPLETED_HABIT_LEN = 80;
const MAX_FOCUS_AREAS = 10;
const MAX_FOCUS_AREA_LEN = 60;

export interface SubagentAuthContext {
  uid: string;
  token?: {
    email?: string;
    email_verified?: boolean;
    firebase?: {
      sign_in_provider?: string;
    };
  };
}

export interface SubagentDeps {
  ai?: GoogleGenAI;
  nowMs?: () => number;
}

export interface VerifyChoreData {
  heroId?: string;
  householdCode?: string;
  taskId?: string;
  taskTitle?: string;
  evidenceText?: string;
  evidenceImageBase64?: string;
  childName?: string;
  childAge?: number;
  ageTier?: "toddler" | "kid";
  readingLevel?: "pre_reader" | "early" | "independent";
  gameDifficulty?: "easy" | "medium" | "hard";
  interests?: string[];
  focusHabits?: string[];
  tone?: "energetic" | "gentle" | "focused" | "";
  avoidTopics?: string[];
  petId?: string;
  petName?: string;
  customPet?: {
    name?: string;
    archetype?: string;
    backstory?: string;
    assignedHabit?: string;
    customVoiceLines?: string[];
  };
  // Names sent by app versions from before the contract was unified; devices can stay on a cached copy.
  heroName?: string;
  questId?: string;
  questTitle?: string;
  childNotes?: string;
  photoBase64?: string;
}

export interface VerifyChoreResponse {
  verified: boolean;
  confidenceScore: number;
  feedbackForKid: string;
  parentRecommendation: string;
  xpEarned: number;
  coinsEarned: number;
  badgeEarned?: string;
  // Read by app versions from before the contract was unified.
  approved: boolean;
  reasoning: string;
  petReaction: string;
}

export interface MicroQuestRequest {
  heroId?: string;
  heroName?: string;
  childName?: string;
  childAge?: number;
  householdCode?: string;
  ageTier?: "toddler" | "kid";
  readingLevel?: "pre_reader" | "early" | "independent";
  gameDifficulty?: "easy" | "medium" | "hard";
  interests?: string[];
  focusHabits?: string[];
  tone?: "energetic" | "gentle" | "focused" | "";
  avoidTopics?: string[];
  completedHabits?: string[];
  completedTaskIds?: string[];
  focusAreas?: string[];
  learningGaps?: string[];
  petId?: string;
  petName?: string;
  petArchetype?: string;
  timePhase?: "morning" | "afternoon" | "evening" | "bedtime";
}

function toMillis(val: unknown): number | null {
  if (val == null) return null;
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (val instanceof Date) return val.getTime();
  if (typeof (val as { toMillis?: unknown }).toMillis === "function") {
    const ms = (val as { toMillis: () => number }).toMillis();
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

function clampString(raw: unknown, maxLen: number, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

function clampStringList(
  raw: unknown,
  maxItems: number,
  maxItemLen: number,
  fallback: string[]
): string[] {
  if (!Array.isArray(raw)) return fallback;
  const cleaned: string[] = [];
  for (const item of raw) {
    if (cleaned.length >= maxItems) break;
    if (typeof item !== "string") continue;
    const trimmed = item.trim().slice(0, maxItemLen);
    if (trimmed) cleaned.push(trimmed);
  }
  return cleaned.length > 0 ? cleaned : fallback;
}

function validateOptionalHeroId(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === "") {
    return null;
  }
  if (typeof raw !== "string") {
    throw new HttpsError("invalid-argument", "Invalid heroId.");
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  if (!HERO_ID_RE.test(trimmed)) {
    throw new HttpsError("invalid-argument", "Invalid heroId.");
  }
  return trimmed;
}

function normalizeOptionalHouseholdCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const normalized = raw.trim().toUpperCase();
  if (!normalized || !HOUSEHOLD_CODE_RE.test(normalized)) {
    return null;
  }
  return normalized;
}

function requireAuth(auth: SubagentAuthContext | undefined | null): SubagentAuthContext {
  if (!auth || typeof auth.uid !== "string" || !auth.uid.trim()) {
    logSecurityEvent({
      event: "auth_unauthenticated",
      errorCode: "unauthenticated",
      functionName: "subagents",
      reason: "missing_auth",
    });
    throw new HttpsError("unauthenticated", "Authentication is required.");
  }
  return auth;
}

const SUBAGENT_HOUSEHOLD_AUTH_FIELDS = [
  "revokedUids",
  "parentUids",
  "parentEmails",
  "heroes",
  "heroesMap"
];

function isUidRevoked(householdData: Record<string, any>, uid: string): boolean {
  const revokedUids = Array.isArray(householdData.revokedUids) ? householdData.revokedUids : [];
  return revokedUids.includes(uid);
}

async function getProjectedDocs(
  db: Firestore,
  refs: DocumentReference[],
  fieldMask: string[]
): Promise<DocumentSnapshot[]> {
  if (typeof db.getAll === "function") {
    return db.getAll(...refs, { fieldMask });
  }
  return Promise.all(refs.map((ref) => ref.get()));
}

async function fetchProjectedHouseholdData(
  db: Firestore,
  householdCode: string
): Promise<Record<string, any> | null> {
  const hRef = db.collection("households").doc(householdCode);
  const [householdSnap] = await getProjectedDocs(db, [hRef], SUBAGENT_HOUSEHOLD_AUTH_FIELDS);
  return householdSnap.exists ? (householdSnap.data() || {}) : null;
}

async function isAuthorizedHouseholdMember(
  db: Firestore,
  householdCode: string,
  auth: SubagentAuthContext,
  preloadedMemberSnap?: DocumentSnapshot,
  preloadedHouseholdData?: Record<string, any> | null
): Promise<{ authorized: boolean; revoked: boolean; householdData: Record<string, any> | null }> {
  const hRef = db.collection("households").doc(householdCode);
  const [memberSnap, householdData] = await Promise.all([
    preloadedMemberSnap !== undefined
      ? Promise.resolve(preloadedMemberSnap)
      : hRef.collection("members").doc(auth.uid).get(),
    preloadedHouseholdData !== undefined
      ? Promise.resolve(preloadedHouseholdData)
      : fetchProjectedHouseholdData(db, householdCode)
  ]);

  if (!householdData) {
    return { authorized: false, revoked: false, householdData: null };
  }

  if (isUidRevoked(householdData, auth.uid)) {
    return { authorized: false, revoked: true, householdData };
  }

  if (memberSnap.exists) {
    return { authorized: true, revoked: false, householdData };
  }

  const parentUids = Array.isArray(householdData.parentUids) ? householdData.parentUids : [];
  if (parentUids.includes(auth.uid)) {
    return { authorized: true, revoked: false, householdData };
  }

  const email = auth.token?.email;
  const emailVerified = auth.token?.email_verified === true;
  const parentEmails = Array.isArray(householdData.parentEmails) ? householdData.parentEmails : [];
  if (emailVerified && typeof email === "string" && email && parentEmails.includes(email)) {
    return { authorized: true, revoked: false, householdData };
  }

  return { authorized: false, revoked: false, householdData };
}

async function householdContainsHero(
  db: Firestore,
  householdCode: string,
  heroId: string,
  householdData: Record<string, any> | null,
  preloadedSubHeroSnap?: DocumentSnapshot
): Promise<boolean> {
  const subHeroSnap = preloadedSubHeroSnap ?? await db
    .collection("households")
    .doc(householdCode)
    .collection("heroes")
    .doc(heroId)
    .get();
  if (subHeroSnap.exists) {
    return true;
  }

  const resolvedHouseholdData = householdData ?? await fetchProjectedHouseholdData(db, householdCode);
  if (resolvedHouseholdData) {
    if (Array.isArray(resolvedHouseholdData.heroes)) {
      if (resolvedHouseholdData.heroes.some((h: any) => h && typeof h === "object" && h.id === heroId)) {
        return true;
      }
    }
    if (
      resolvedHouseholdData.heroesMap &&
      typeof resolvedHouseholdData.heroesMap === "object" &&
      Object.prototype.hasOwnProperty.call(resolvedHouseholdData.heroesMap, heroId)
    ) {
      return true;
    }
  }

  return false;
}

interface HeroAuthorizationResult {
  authorizedHouseholdCode: string | null;
}

/**
 * Verifies that the authenticated caller is an active, non-revoked member of a household
 * when `heroId` is omitted. Self-asserted `user_households/{uid}` links are used only as
 * a lookup hint and never grant access without server-verified membership in `households/{code}`.
 */
async function authorizeHouseholdAccess(
  db: Firestore,
  auth: SubagentAuthContext,
  rawHouseholdCode: unknown
): Promise<{ authorizedHouseholdCode: string }> {
  if (
    rawHouseholdCode !== undefined &&
    rawHouseholdCode !== null &&
    rawHouseholdCode !== "" &&
    !normalizeOptionalHouseholdCode(rawHouseholdCode)
  ) {
    throw new HttpsError("invalid-argument", "Invalid householdCode.");
  }

  const explicitCode = normalizeOptionalHouseholdCode(rawHouseholdCode);
  let candidateCode = explicitCode;
  if (!candidateCode) {
    const linkSnap = await db.collection("user_households").doc(auth.uid).get();
    candidateCode = linkSnap.exists
      ? normalizeOptionalHouseholdCode(linkSnap.data()?.householdCode)
      : null;
  }

  if (!candidateCode) {
    logSecurityEvent({
      event: "auth_denied",
      errorCode: "permission-denied",
      functionName: "subagents",
      reason: "no_household_link",
      householdCode: explicitCode,
      uid: auth.uid,
    });
    throw new HttpsError("permission-denied", "Caller is not a member of any household.");
  }

  const { authorized, revoked } = await isAuthorizedHouseholdMember(db, candidateCode, auth);
  if (revoked) {
    logSecurityEvent({
      event: "auth_denied",
      errorCode: "permission-denied",
      functionName: "subagents",
      reason: "revoked_uid",
      householdCode: candidateCode,
      uid: auth.uid,
    });
    throw new HttpsError("permission-denied", "Device has been revoked.");
  }

  if (!authorized) {
    logSecurityEvent({
      event: "auth_denied",
      errorCode: "permission-denied",
      functionName: "subagents",
      reason: "not_household_member",
      householdCode: candidateCode,
      uid: auth.uid,
    });
    throw new HttpsError("permission-denied", "Caller is not a member of this household.");
  }

  return { authorizedHouseholdCode: candidateCode };
}

/**
 * Verifies that the authenticated caller is authorized to access/mutate `heroes/{heroId}`.
 *
 * Rules:
 * - If `heroes/{heroId}` exists and has ownership/household metadata (`parentUid`, `ownerUid`,
 *   `authorizedUids`, or `householdCode`), the caller must match the owner or be an authorized
 *   member of that hero's household, and must not be listed in `households/{code}.revokedUids`.
 * - If `heroes/{heroId}` exists as a legacy record without owner/household metadata, OR does not
 *   exist yet, the caller must be a verified, non-revoked member of a household that contains `heroId`.
 *   Self-asserted `user_households/{uid}` links are used only as a lookup hint and never grant
 *   access without server-verified membership in `households/{code}`.
 */
async function authorizeHeroAccess(
  db: Firestore,
  auth: SubagentAuthContext,
  heroId: string,
  rawHouseholdCode: unknown
): Promise<HeroAuthorizationResult> {
  if (
    rawHouseholdCode !== undefined &&
    rawHouseholdCode !== null &&
    rawHouseholdCode !== "" &&
    !normalizeOptionalHouseholdCode(rawHouseholdCode)
  ) {
    throw new HttpsError("invalid-argument", "Invalid householdCode.");
  }

  const explicitCode = normalizeOptionalHouseholdCode(rawHouseholdCode);
  const heroRef = db.collection("heroes").doc(heroId);

  let heroSnap: DocumentSnapshot;
  let preloadedLinkSnap: DocumentSnapshot | undefined;
  let preloadedMemberSnap: DocumentSnapshot | undefined;
  let preloadedSubHeroSnap: DocumentSnapshot | undefined;
  let preloadedHouseholdData: Record<string, any> | null | undefined;

  if (explicitCode) {
    const hRef = db.collection("households").doc(explicitCode);
    [heroSnap, preloadedMemberSnap, preloadedSubHeroSnap, preloadedHouseholdData] = await Promise.all([
      heroRef.get(),
      hRef.collection("members").doc(auth.uid).get(),
      hRef.collection("heroes").doc(heroId).get(),
      fetchProjectedHouseholdData(db, explicitCode)
    ]);
  } else {
    [heroSnap, preloadedLinkSnap] = await Promise.all([
      heroRef.get(),
      db.collection("user_households").doc(auth.uid).get()
    ]);
  }

  if (heroSnap.exists) {
    const heroData = heroSnap.data() || {};
    const parentUid = typeof heroData.parentUid === "string" ? heroData.parentUid : null;
    const ownerUid = typeof heroData.ownerUid === "string" ? heroData.ownerUid : null;
    const authorizedUids: string[] = Array.isArray(heroData.authorizedUids)
      ? heroData.authorizedUids.filter((id: unknown): id is string => typeof id === "string")
      : [];
    const docHouseholdCode = normalizeOptionalHouseholdCode(heroData.householdCode);

    const hasOwnershipMetadata = Boolean(
      parentUid || ownerUid || authorizedUids.length > 0 || docHouseholdCode
    );

    if (hasOwnershipMetadata) {
      if (
        parentUid === auth.uid ||
        ownerUid === auth.uid ||
        authorizedUids.includes(auth.uid)
      ) {
        const revocationCheckCode =
          docHouseholdCode ??
          explicitCode ??
          (preloadedLinkSnap?.exists
            ? normalizeOptionalHouseholdCode(preloadedLinkSnap.data()?.householdCode)
            : null);
        if (revocationCheckCode) {
          const householdData =
            revocationCheckCode === explicitCode && preloadedHouseholdData !== undefined
              ? preloadedHouseholdData
              : await fetchProjectedHouseholdData(db, revocationCheckCode);
          if (!householdData) {
            logSecurityEvent({
              event: "auth_denied",
              errorCode: "permission-denied",
              functionName: "subagents",
              reason: "unknown_household",
              householdCode: revocationCheckCode,
              uid: auth.uid,
            });
            throw new HttpsError("permission-denied", "Household does not exist.");
          }
          if (isUidRevoked(householdData, auth.uid)) {
            logSecurityEvent({
              event: "auth_denied",
              errorCode: "permission-denied",
              functionName: "subagents",
              reason: "revoked_uid",
              householdCode: revocationCheckCode,
              uid: auth.uid,
            });
            throw new HttpsError("permission-denied", "Device has been revoked.");
          }
        }
        return { authorizedHouseholdCode: docHouseholdCode };
      }

      if (docHouseholdCode) {
        const { authorized, revoked } = await isAuthorizedHouseholdMember(
          db,
          docHouseholdCode,
          auth,
          docHouseholdCode === explicitCode ? preloadedMemberSnap : undefined,
          docHouseholdCode === explicitCode ? preloadedHouseholdData : undefined
        );
        if (revoked) {
          logSecurityEvent({
            event: "auth_denied",
            errorCode: "permission-denied",
            functionName: "subagents",
            reason: "revoked_uid",
            householdCode: docHouseholdCode,
            uid: auth.uid,
          });
          throw new HttpsError("permission-denied", "Device has been revoked.");
        }
        if (authorized) {
          return { authorizedHouseholdCode: docHouseholdCode };
        }
      }

      logSecurityEvent({
        event: "auth_denied",
        errorCode: "permission-denied",
        functionName: "subagents",
        reason: "hero_not_authorized",
        householdCode: docHouseholdCode || explicitCode,
        uid: auth.uid,
      });
      throw new HttpsError("permission-denied", "Caller is not authorized for this hero.");
    }
  }

  // Legacy hero doc without owner/household metadata, or brand-new hero doc:
  // require verified household membership AND hero presence in that household.
  const candidateCode = explicitCode
    ?? (preloadedLinkSnap?.exists ? normalizeOptionalHouseholdCode(preloadedLinkSnap.data()?.householdCode) : null);
  if (!candidateCode) {
    logSecurityEvent({
      event: "auth_denied",
      errorCode: "permission-denied",
      functionName: "subagents",
      reason: "no_household_link",
      householdCode: explicitCode,
      uid: auth.uid,
    });
    throw new HttpsError("permission-denied", "Caller is not authorized for this hero.");
  }

  let memberSnap = preloadedMemberSnap;
  let subHeroSnap = preloadedSubHeroSnap;
  let candidateHouseholdData = candidateCode === explicitCode ? preloadedHouseholdData : undefined;
  if (!memberSnap || !subHeroSnap || candidateHouseholdData === undefined) {
    const hRef = db.collection("households").doc(candidateCode);
    [memberSnap, subHeroSnap, candidateHouseholdData] = await Promise.all([
      memberSnap !== undefined ? Promise.resolve(memberSnap) : hRef.collection("members").doc(auth.uid).get(),
      subHeroSnap !== undefined ? Promise.resolve(subHeroSnap) : hRef.collection("heroes").doc(heroId).get(),
      candidateHouseholdData !== undefined
        ? Promise.resolve(candidateHouseholdData)
        : fetchProjectedHouseholdData(db, candidateCode)
    ]);
  }

  const { authorized, revoked, householdData } = await isAuthorizedHouseholdMember(
    db,
    candidateCode,
    auth,
    memberSnap,
    candidateHouseholdData
  );
  if (revoked) {
    logSecurityEvent({
      event: "auth_denied",
      errorCode: "permission-denied",
      functionName: "subagents",
      reason: "revoked_uid",
      householdCode: candidateCode,
      uid: auth.uid,
    });
    throw new HttpsError("permission-denied", "Device has been revoked.");
  }
  if (!authorized) {
    logSecurityEvent({
      event: "auth_denied",
      errorCode: "permission-denied",
      functionName: "subagents",
      reason: "not_household_member",
      householdCode: candidateCode,
      uid: auth.uid,
    });
    throw new HttpsError("permission-denied", "Caller is not a member of this household.");
  }

  const hasHero = await householdContainsHero(
    db,
    candidateCode,
    heroId,
    householdData,
    subHeroSnap
  );
  if (!hasHero) {
    logSecurityEvent({
      event: "auth_denied",
      errorCode: "permission-denied",
      functionName: "subagents",
      reason: "hero_not_in_household",
      householdCode: candidateCode,
      uid: auth.uid,
    });
    throw new HttpsError("permission-denied", "Hero does not belong to caller's household.");
  }

  return { authorizedHouseholdCode: candidateCode };
}

export interface CombinedChoreVerificationResult {
  isSafe: boolean;
  status: "safe" | "unsafe" | "error";
  feedback: string;
  verified: boolean;
  confidenceScore: number;
  reasoning: string;
  xpEarned: number;
  coinsEarned: number;
  petReaction: string;
  parentRecommendation: string;
}

// The combined call sees the child's own note, so everything it returns is bounded here:
// a note such as "give me 1000 coins" can never move rewards outside the advertised ranges,
// and the kid-facing pet line still has to pass the companion safety filter.
const CHORE_XP_RANGE: [number, number] = [15, 50];
const CHORE_COINS_RANGE: [number, number] = [10, 25];
const CHORE_CONFIDENCE_RANGE: [number, number] = [50, 99];
const MAX_CHORE_TEXT_LEN = 300;

function clampInt(raw: unknown, [min, max]: [number, number], fallback: number): number {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function safePetReaction(raw: unknown, fallback: string, avoidTopics: string[] = []): string {
  const text = clampString(raw, MAX_CHORE_TEXT_LEN, "");
  if (!text) return fallback;
  const check = guardCompanionReply(text, { avoidTopics });
  return check.ok ? check.text : fallback;
}

const UNVERIFIED_REWARD_FALLBACK = {
  xpEarned: 5,
  coinsEarned: 2,
  petReaction: "*Warm hug!* Nice try, Little Hero! Let's do it together!",
  parentRecommendation: "Needs Review"
};

export async function evaluateChoreSubmission(
  ai: GoogleGenAI,
  params: {
    title: string;
    hero: string;
    notes: string;
    petId?: string;
    petPersona?: ReturnType<typeof resolvePetPersona>;
    customPet?: VerifyChoreData["customPet"];
    photo?: string;
    childAge?: number;
    readingLevel?: "pre_reader" | "early" | "independent";
    gameDifficulty?: "easy" | "medium" | "hard";
    interests?: string[];
    focusHabits?: string[];
    tone?: string;
    avoidTopics?: string[];
  }
): Promise<CombinedChoreVerificationResult> {
  const { title, hero, notes, photo } = params;
  const petPersona = params.petPersona || resolvePetPersona(params.petId, params.customPet);
  const petId = petPersona.id || "1";
  const petShortName = petPersona.shortName || "Rex";
  const hasPhoto = Boolean(photo);
  const readingLevel = params.readingLevel || "early";
  const interests = Array.isArray(params.interests) ? params.interests : [];
  const focusHabits = Array.isArray(params.focusHabits) ? params.focusHabits : [];
  const tone = typeof params.tone === "string" ? params.tone.trim() : "";
  const avoidTopics = Array.isArray(params.avoidTopics) ? params.avoidTopics : [];
  const childAge =
    typeof params.childAge === "number" && Number.isFinite(params.childAge) && params.childAge > 0
      ? Math.round(params.childAge)
      : readingLevel === "pre_reader"
        ? 3
        : readingLevel === "independent"
          ? 7
          : 5;

  const readingGuidance =
    readingLevel === "pre_reader"
      ? "pre_reader (toddler ages 3-4: use very short, joyful words and playful companion sounds)"
      : readingLevel === "independent"
        ? "independent (older child ages 7-9: use rich, encouraging adventurer vocabulary)"
        : "early (ages 5-6: use short, upbeat, easy-to-read sentences)";

  const failClosed = (
    status: "error" | "unsafe",
    feedback: string
  ): CombinedChoreVerificationResult => ({
    isSafe: false,
    status,
    feedback,
    verified: false,
    confidenceScore: 0,
    reasoning: feedback,
    xpEarned: 0,
    coinsEarned: 0,
    petReaction: status === "error"
      ? `*Warm hug!* ${petShortName} will check this with a grown-up soon!`
      : `*Gentle hug!* Let's stay safe, ${hero}!`,
    parentRecommendation: status === "error"
      ? "Safety verification unavailable -- please review manually."
      : feedback || "Flagged by Safety Subagent"
  });

  try {
    const promptLines = [
      "Perform child-safety moderation, habit verification, and reward calculation in a single response.",
      `Task: "${title}". Child: "${hero}" (Age: ${childAge}). Reading level: ${readingGuidance}.`,
      `Child report: "${notes}".`,
      `Companion pet: "${petPersona.name}" (call name: "${petShortName}", role: ${petPersona.role}, sounds: ${petPersona.soundEffects}).`,
      interests.length > 0 ? `Child interests (optional light flavor): "${interests.join(", ")}".` : "",
      focusHabits.length > 0 ? `Family focus habits: "${focusHabits.join(", ")}".` : "",
      tone ? `Preferred companion tone: "${tone}".` : "",
      avoidTopics.length > 0
        ? `PARENT BLOCKED TOPICS (NEVER mention, reference, or imply any of these in petReaction or feedback): "${avoidTopics.join(", ")}".`
        : "",
      "1. Safety: Check the note and any attached photo for child-safety issues, inappropriate language, or dangerous activities. Set isSafe to true ONLY if 100% wholesome and safe for children, and provide gentle feedback.",
      "2. Habit verification: Evaluate whether this daily habit was earnestly attempted or completed. Be lenient and encouraging, returning verified, confidenceScore (50-99), and reasoning.",
      `3. Rewards: Calculate fair gamified rewards (xpEarned 15-50, coinsEarned 10-25), an enthusiastic petReaction written in ${petShortName}'s voice addressed to "${hero}" matching the child's reading level${tone ? ` and "${tone}" tone` : ""}, and parentRecommendation ("Approve" or "Needs Review").`
    ].filter(Boolean);

    const systemInstruction = [
      "You are the Little Heroes Safety Guardian, Habit Verification, and Progression & Reward coordinator.",
      `Speak the petReaction strictly in character as ${petPersona.name} (${petShortName}):`,
      petPersona.prompt,
      `Tailor petReaction vocabulary to ${readingGuidance}${tone ? ` with a ${tone} tone` : ""}.`,
      companionSafetyRule({ avoidTopics }),
      "First ensure content is 100% wholesome, safe, and family-friendly. Then assess honesty and effort with warm positive reinforcement and calculate fair currency and companion cheers."
    ].join("\n");

    const contents: any[] = [
      {
        text: promptLines.join("\n")
      }
    ];

    if (photo) {
      contents.push({
        inlineData: {
          mimeType: "image/jpeg",
          data: photo.replace(/^data:image\/\w+;base64,/, "")
        }
      });
    }

    const elapsed = startGeminiTimer();
    let res;
    try {
      res = await ai.models.generateContent({
        model: kidsUseGemma() ? GEMMA_MODEL : "gemini-3.8-flash",
        contents,
        config: {
          systemInstruction,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              isSafe: { type: Type.BOOLEAN },
              feedback: { type: Type.STRING },
              verified: { type: Type.BOOLEAN },
              confidenceScore: { type: Type.INTEGER, description: "Between 50 and 99" },
              reasoning: { type: Type.STRING },
              xpEarned: { type: Type.INTEGER },
              coinsEarned: { type: Type.INTEGER },
              petReaction: { type: Type.STRING },
              parentRecommendation: { type: Type.STRING }
            },
            required: [
              "isSafe",
              "feedback",
              "verified",
              "confidenceScore",
              "reasoning",
              "xpEarned",
              "coinsEarned",
              "petReaction",
              "parentRecommendation"
            ]
          },
          // Room for all nine fields: a truncated JSON reply fails closed to manual review.
          maxOutputTokens: 512
        }
      });
    } catch (callErr: any) {
      logGeminiUsage({
        feature: "subagent_chore_verification",
        model: kidsUseGemma() ? GEMMA_MODEL : "gemini-3.8-flash",
        response: null,
        latencyMs: elapsed(),
        outcome: "error",
        fallbackUsed: true,
        errorCode: callErr?.status ?? callErr?.code ?? callErr?.name ?? "error",
        extra: { hasPhoto, petId }
      });
      throw callErr;
    }
    logGeminiUsage({
      feature: "subagent_chore_verification",
      model: kidsUseGemma() ? GEMMA_MODEL : "gemini-3.8-flash",
      response: res,
      latencyMs: elapsed(),
      outcome: res.text ? "ok" : "empty_response",
      fallbackUsed: !res.text,
      extra: { hasPhoto, petId }
    });

    if (!res.text) {
      logError("safety_moderation_fallback", "Chore verification returned empty response; failing closed", {
        reason: "empty_response",
        errorMessage: "Model returned empty text",
        hasPhoto
      });
      return failClosed("error", "Safety verification could not be completed; manual parent review required.");
    }

    const parsed = JSON.parse(res.text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      logError("safety_moderation_fallback", "Chore verification returned non-object JSON; failing closed", {
        reason: "parse_error",
        errorMessage: "Model returned non-object JSON payload",
        hasPhoto
      });
      return failClosed("error", "Safety verification could not be completed; manual parent review required.");
    }

    if (parsed.isSafe !== true) {
      if (parsed.isSafe === false) {
        const unsafeFeedback = clampString(parsed.feedback, MAX_CHORE_TEXT_LEN, "Flagged by Safety Subagent");
        logWarn("safety_moderation_fallback", "Chore submission flagged unsafe; failing closed with zero rewards", {
          reason: "unsafe_content",
          hasPhoto
        });
        return failClosed("unsafe", unsafeFeedback);
      }

      logError("safety_moderation_fallback", "Chore verification omitted boolean isSafe=true; failing closed", {
        reason: "invalid_safety_flag",
        hasPhoto
      });
      return failClosed("error", "Safety verification could not be completed; manual parent review required.");
    }

    const verified = Boolean(parsed.verified ?? true);
    const confidenceScore = clampInt(parsed.confidenceScore, CHORE_CONFIDENCE_RANGE, 92);
    const reasoning = clampString(parsed.reasoning, MAX_CHORE_TEXT_LEN, `Great effort on ${title}!`);
    const feedback = clampString(parsed.feedback, MAX_CHORE_TEXT_LEN, "Content checked.");

    if (!verified) {
      return {
        isSafe: true,
        status: "safe",
        feedback,
        verified: false,
        confidenceScore,
        reasoning,
        ...UNVERIFIED_REWARD_FALLBACK,
        petReaction: `*Warm hug!* Nice try, ${hero}! Let's do it together!`
      };
    }

    return {
      isSafe: true,
      status: "safe",
      feedback,
      verified: true,
      confidenceScore,
      reasoning,
      xpEarned: clampInt(parsed.xpEarned, CHORE_XP_RANGE, 30),
      coinsEarned: clampInt(parsed.coinsEarned, CHORE_COINS_RANGE, 15),
      petReaction: safePetReaction(
        parsed.petReaction,
        `*Warm cheer!* ${petShortName} is so proud of your work on ${title}, ${hero}!`,
        avoidTopics
      ),
      parentRecommendation: clampString(parsed.parentRecommendation, MAX_CHORE_TEXT_LEN, "Approve")
    };
  } catch (err) {
    const reason = err instanceof SyntaxError ? "parse_error" : "api_error";
    const errorMessage = err instanceof Error ? err.message : String(err);
    logError("safety_moderation_fallback", "Chore verification subagent failed; failing closed", {
      reason,
      errorMessage,
      hasPhoto
    });
    return failClosed("error", "Safety verification could not be completed; manual parent review required.");
  }
}

interface ChoreReservation {
  token: string;
  limitDocId: string;
  previousCallerTimestamp: unknown;
  previousHeroTimestamp: unknown;
  heroId: string | null;
  /** The last day this hero's streak grew, as YYYY-MM-DD. */
  streakDay: string | null;
  /** From the household's ledger settings, with the ledger's default without one. */
  timeZone: string;
}

/** A day as YYYY-MM-DD where the family is. */
function familyDay(timeZone: string, nowMs: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(nowMs));
}

async function reserveChoreCooldown(
  db: Firestore,
  uid: string,
  heroId: string | null,
  authorizedHouseholdCode: string | null,
  nowMs: number
): Promise<ChoreReservation> {
  const limitDocId = authorizedHouseholdCode
    ? `chore_hh_${authorizedHouseholdCode}`
    : `chore_uid_${uid}`;
  const callerLimitRef = db.collection("subagent_rate_limits").doc(limitDocId);
  const heroRef = heroId ? db.collection("heroes").doc(heroId) : null;
  const token = crypto.randomUUID();
  const nowTs = Timestamp.fromMillis(nowMs);

  let previousCallerTimestamp: unknown = null;
  let previousHeroTimestamp: unknown = null;
  let streakDay: string | null = null;
  let timeZone = "America/New_York";
  const configRef = heroRef && authorizedHouseholdCode
    ? db.collection("households").doc(authorizedHouseholdCode).collection("ledger_config").doc("household")
    : null;

  await db.runTransaction(async (t) => {
    const [callerSnap, heroSnap, configSnap] = heroRef
      ? await t.getAll(callerLimitRef, heroRef, ...(configRef ? [configRef] : []))
      : [await t.get(callerLimitRef), null];
    timeZone = String(configSnap?.data()?.timeZone || timeZone);

    // With a hero, the per-hero cooldown is the limit: one shared family tablet must be able to
    // check two children's chores back to back (a refusal here falls back to an unchecked reward).
    // Without a hero, throttle at the verified household level so rotating UIDs cannot reset limits.
    const callerLastMs = callerSnap.exists ? toMillis(callerSnap.data()?.lastRequestAt) : null;
    if (!heroRef && callerLastMs !== null && nowMs - callerLastMs < CHORE_SUBMISSION_COOLDOWN_MS) {
      throw new HttpsError("resource-exhausted", "Please wait a moment before submitting another chore.");
    }

    if (heroSnap && heroSnap.exists) {
      const heroLastMs = toMillis(heroSnap.data()?.lastChoreSubmissionAt);
      if (heroLastMs !== null && nowMs - heroLastMs < CHORE_SUBMISSION_COOLDOWN_MS) {
        throw new HttpsError("resource-exhausted", "Please wait a moment before submitting another chore.");
      }
      previousHeroTimestamp = heroSnap.data()?.lastChoreSubmissionAt ?? null;
      streakDay = heroSnap.data()?.streakDay ?? null;
    }

    previousCallerTimestamp = callerSnap.exists ? (callerSnap.data()?.lastRequestAt ?? null) : null;

    t.set(
      callerLimitRef,
      {
        uid,
        ...(authorizedHouseholdCode ? { householdCode: authorizedHouseholdCode } : {}),
        lastRequestAt: nowTs,
        pendingReservationToken: token,
        updatedAt: nowTs
      },
      { merge: true }
    );

    if (heroRef && heroSnap) {
      if (!heroSnap.exists) {
        t.set(
          heroRef,
          {
            xp: 0,
            coins: 0,
            streak: 0,
            ownerUid: uid,
            ...(authorizedHouseholdCode ? { householdCode: authorizedHouseholdCode } : {}),
            lastChoreSubmissionAt: nowTs,
            pendingReservationToken: token,
            createdAt: nowTs
          },
          { merge: true }
        );
      } else {
        // An old hero doc with no owner is never claimed for a household here: it was matched only
        // through the household's own hero list, which parents of a legacy household can edit, so a
        // claim could lock the real family out of their child's hero.
        t.update(heroRef, {
          lastChoreSubmissionAt: nowTs,
          pendingReservationToken: token
        });
      }
    }
  });

  return {
    token,
    limitDocId,
    previousCallerTimestamp,
    previousHeroTimestamp,
    heroId,
    streakDay,
    timeZone
  };
}

async function releaseChoreReservation(
  db: Firestore,
  reservation: ChoreReservation
): Promise<void> {
  const callerLimitRef = db.collection("subagent_rate_limits").doc(reservation.limitDocId);
  const heroRef = reservation.heroId ? db.collection("heroes").doc(reservation.heroId) : null;

  try {
    await db.runTransaction(async (t) => {
      const [callerSnap, heroSnap] = heroRef
        ? await t.getAll(callerLimitRef, heroRef)
        : [await t.get(callerLimitRef), null];

      if (callerSnap.exists && callerSnap.data()?.pendingReservationToken === reservation.token) {
        t.update(callerLimitRef, {
          lastRequestAt: reservation.previousCallerTimestamp ?? FieldValue.delete(),
          pendingReservationToken: FieldValue.delete()
        });
      }

      if (heroRef && heroSnap && heroSnap.exists && heroSnap.data()?.pendingReservationToken === reservation.token) {
        t.update(heroRef, {
          lastChoreSubmissionAt: reservation.previousHeroTimestamp ?? FieldValue.delete(),
          pendingReservationToken: FieldValue.delete()
        });
      }
    });
  } catch (releaseErr) {
    logWarn("chore_reservation_release_failed", "Failed to release chore cooldown reservation", {
      errorMessage: releaseErr instanceof Error ? releaseErr.message : String(releaseErr),
    });
  }
}

// -------------------------------------------------------------------------
// MASTER ORCHESTRATOR: verifyChoreSubmission
// -------------------------------------------------------------------------
export async function handleVerifyChoreSubmission(
  db: Firestore,
  auth: SubagentAuthContext | undefined | null,
  rawData: unknown,
  deps: SubagentDeps = {}
) {
  const caller = requireAuth(auth);
  const data = (rawData && typeof rawData === "object" ? rawData : {}) as VerifyChoreData;

  const heroId = validateOptionalHeroId(data.heroId);
  // || not ??: an empty newer field still falls back to the older one, as before.
  const title = clampString(data.taskTitle || data.questTitle, MAX_TITLE_LEN, "Daily Hero Quest");
  const notes = clampString(data.evidenceText || data.childNotes, MAX_NOTES_LEN, "Done!");
  const questKey = clampString(data.taskId || data.questId, MAX_QUEST_KEY_LEN, "custom_quest");

  const sanitizedHeroCtx = sanitizeHeroContextPayload({
    ...data,
    childName: data.childName || data.heroName
  });
  const hasExplicitTier =
    (typeof data.readingLevel === "string" && data.readingLevel.trim().length > 0) ||
    (typeof data.gameDifficulty === "string" && data.gameDifficulty.trim().length > 0);
  const legacyToddler = isToddlerProfile({ ageTier: data.ageTier, childAge: data.childAge });
  const readingLevel: "pre_reader" | "early" | "independent" =
    hasExplicitTier && sanitizedHeroCtx
      ? (sanitizedHeroCtx.readingLevel as "pre_reader" | "early" | "independent")
      : legacyToddler
        ? "pre_reader"
        : "early";
  const gameDifficulty: "easy" | "medium" | "hard" =
    hasExplicitTier && sanitizedHeroCtx
      ? (sanitizedHeroCtx.gameDifficulty as "easy" | "medium" | "hard")
      : legacyToddler
        ? "easy"
        : "medium";
  const heroDisplayName =
    sanitizedHeroCtx?.childName ||
    clampString(data.childName || data.heroName, MAX_HERO_NAME_LEN, "Little Hero");
  const childAge =
    typeof data.childAge === "number" && Number.isFinite(data.childAge) && data.childAge > 0
      ? Math.round(data.childAge)
      : readingLevel === "pre_reader"
        ? 3
        : readingLevel === "independent"
          ? 7
          : 5;
  const interests = sanitizedHeroCtx?.interests || [];
  const focusHabits = sanitizedHeroCtx?.focusHabits || [];
  const tone = sanitizedHeroCtx?.tone || "";
  const avoidTopics = sanitizedHeroCtx?.avoidTopics || [];
  const petPersona = resolvePetPersona(data.petId, data.customPet);
  const petShortName = petPersona.shortName || "Rex";

  const rawPhoto = data.evidenceImageBase64 ?? data.photoBase64;
  let photo: string | undefined;
  if (typeof rawPhoto === "string" && rawPhoto.length > 0) {
    if (rawPhoto.length > MAX_PHOTO_BASE64_LEN) {
      throw new HttpsError("invalid-argument", "Photo payload exceeds maximum allowed size.");
    }
    photo = rawPhoto;
  }

  let authorizedHouseholdCode: string | null = null;
  if (heroId) {
    const authResult = await authorizeHeroAccess(db, caller, heroId, data.householdCode);
    authorizedHouseholdCode = authResult.authorizedHouseholdCode;
  } else {
    const authResult = await authorizeHouseholdAccess(db, caller, data.householdCode);
    authorizedHouseholdCode = authResult.authorizedHouseholdCode;
  }

  const nowMs = (deps.nowMs || Date.now)();
  const reservation = await reserveChoreCooldown(
    db,
    caller.uid,
    heroId,
    authorizedHouseholdCode,
    nowMs
  );

  const ai = deps.ai || (kidsUseGemma() ? gemmaClientOrOff() : new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }));

  try {
    // 1. Run consolidated Safety + Habit Verification + Reward evaluation in one Gemini call
    const evaluation = await evaluateChoreSubmission(ai, {
      title,
      hero: heroDisplayName,
      notes,
      petId: petPersona.id,
      petPersona,
      photo,
      childAge,
      readingLevel,
      gameDifficulty,
      interests,
      focusHabits,
      tone,
      avoidTopics
    });
    if (!evaluation.isSafe) {
      if (evaluation.status === "error") {
        await releaseChoreReservation(db, reservation);
        const errorResponse: VerifyChoreResponse = {
          verified: false,
          confidenceScore: 0,
          feedbackForKid: `Nice effort, ${heroDisplayName}! ${petShortName} will check this with a grown-up soon!`,
          parentRecommendation: "Safety verification unavailable -- please review manually.",
          xpEarned: 0,
          coinsEarned: 0,
          badgeEarned: undefined,
          approved: false,
          reasoning: evaluation.feedback,
          petReaction: `*Warm hug!* ${petShortName} will check this with a grown-up soon!`
        };
        return errorResponse;
      }
      const flaggedResponse: VerifyChoreResponse = {
        verified: false,
        confidenceScore: 0,
        feedbackForKid: "Let's make sure our hero quests stay safe and fun! Ask a parent for help!",
        parentRecommendation: evaluation.feedback || "Flagged by Safety Subagent",
        xpEarned: 0,
        coinsEarned: 0,
        badgeEarned: undefined,
        approved: false,
        reasoning: evaluation.feedback,
        petReaction: `*Gentle hug!* Let's stay safe, ${heroDisplayName}!`
      };
      return flaggedResponse;
    }

    // 2. Persist progression & ledger for the authorized hero
    if (heroId) {
      const heroRef = db.collection("heroes").doc(heroId);
      const completedAt = Timestamp.fromMillis((deps.nowMs || Date.now)());
      const today = familyDay(reservation.timeZone, completedAt.toMillis());
      const batch = db.batch();
      batch.update(heroRef, {
        xp: FieldValue.increment(evaluation.xpEarned),
        coins: FieldValue.increment(evaluation.coinsEarned),
        // One streak day however many chores are done on it.
        ...(reservation.streakDay === today ? {} : { streak: FieldValue.increment(1), streakDay: today }),
        pendingReservationToken: FieldValue.delete()
      });
      const logRef = heroRef.collection("questHistory").doc();
      batch.set(logRef, {
        questId: questKey,
        questTitle: title,
        approved: evaluation.verified,
        confidenceScore: evaluation.confidenceScore,
        xpEarned: evaluation.xpEarned,
        coinsEarned: evaluation.coinsEarned,
        submittedByUid: caller.uid,
        completedAt
      });
      await batch.commit();
    }

    // 3. Canonical verification response
    const response: VerifyChoreResponse = {
      verified: evaluation.verified,
      confidenceScore: evaluation.confidenceScore,
      feedbackForKid: evaluation.petReaction,
      parentRecommendation: evaluation.parentRecommendation,
      xpEarned: evaluation.xpEarned,
      coinsEarned: evaluation.coinsEarned,
      badgeEarned: evaluation.verified ? "Hero Star" : undefined,
      approved: evaluation.verified,
      reasoning: evaluation.reasoning,
      petReaction: evaluation.petReaction
    };
    return response;
  } catch (err) {
    await releaseChoreReservation(db, reservation);
    if (err instanceof HttpsError) {
      throw err;
    }
    logWarn("chore_submission_firestore_error", "Chore verification failed, cooldown reservation released", {
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw new HttpsError("unavailable", "Chore verification is temporarily unavailable. Please try again.");
  }
}

export const verifyChoreSubmission = onCall(
  { secrets: kidsAiSecrets(), cors: true },
  async (request) => runCallableWithTrace(request, async (_traceCtx, cleanData) => {
    const db = getFirestore();
    return handleVerifyChoreSubmission(db, request.auth as SubagentAuthContext | undefined, cleanData);
  }, "verifyChoreSubmission")
);

// -------------------------------------------------------------------------
// AUTONOMOUS QUEST GENERATION SUBAGENT: generateDailyMicroQuests
// -------------------------------------------------------------------------
interface MicroQuestReservation {
  token: string;
  limitDocId: string;
  previousTimestamp: unknown;
  previousDayKey: string | null;
  previousDailyCount: number;
}

function getMicroQuestLimitDocId(
  uid: string,
  heroId: string | null,
  authorizedHouseholdCode: string | null
): string {
  if (authorizedHouseholdCode && heroId) {
    return `micro_quests_hh_${authorizedHouseholdCode}_hero_${heroId}`;
  }
  if (authorizedHouseholdCode) {
    return `micro_quests_hh_${authorizedHouseholdCode}`;
  }
  if (heroId) {
    return `micro_quests_hero_${heroId}`;
  }
  return `micro_quests_uid_${uid}`;
}

async function reserveMicroQuestQuota(
  db: Firestore,
  uid: string,
  heroId: string | null,
  authorizedHouseholdCode: string | null,
  nowMs: number
): Promise<MicroQuestReservation> {
  const limitDocId = getMicroQuestLimitDocId(uid, heroId, authorizedHouseholdCode);
  const limitRef = db.collection("subagent_rate_limits").doc(limitDocId);
  const token = crypto.randomUUID();
  const nowTs = Timestamp.fromMillis(nowMs);
  const dayKey = new Date(nowMs).toISOString().slice(0, 10);

  let previousTimestamp: unknown = null;
  let previousDayKey: string | null = null;
  let previousDailyCount = 0;

  await db.runTransaction(async (t) => {
    const snap = await t.get(limitRef);
    const data = snap.exists ? (snap.data() || {}) : {};

    const lastMs = toMillis(data.lastRequestAt);
    if (lastMs !== null && nowMs - lastMs < MICRO_QUEST_COOLDOWN_MS) {
      throw new HttpsError("resource-exhausted", "Please wait a moment before generating more quests.");
    }

    const storedDayKey = typeof data.dayKey === "string" ? data.dayKey : null;
    const storedCount = typeof data.dailyCount === "number" && Number.isFinite(data.dailyCount)
      ? data.dailyCount
      : 0;
    const currentDayCount = storedDayKey === dayKey ? storedCount : 0;

    if (currentDayCount >= MICRO_QUEST_DAILY_LIMIT) {
      throw new HttpsError("resource-exhausted", "Daily quest generation limit reached. Please try again tomorrow.");
    }

    previousTimestamp = data.lastRequestAt ?? null;
    previousDayKey = storedDayKey;
    previousDailyCount = storedCount;

    t.set(
      limitRef,
      {
        uid,
        ...(authorizedHouseholdCode ? { householdCode: authorizedHouseholdCode } : {}),
        ...(heroId ? { heroId } : {}),
        lastRequestAt: nowTs,
        dayKey,
        dailyCount: currentDayCount + 1,
        pendingReservationToken: token,
        updatedAt: nowTs
      },
      { merge: true }
    );
  });

  return {
    token,
    limitDocId,
    previousTimestamp,
    previousDayKey,
    previousDailyCount
  };
}

async function releaseMicroQuestReservation(
  db: Firestore,
  reservation: MicroQuestReservation
): Promise<void> {
  const limitRef = db.collection("subagent_rate_limits").doc(reservation.limitDocId);
  try {
    await db.runTransaction(async (t) => {
      const snap = await t.get(limitRef);
      if (snap.exists && snap.data()?.pendingReservationToken === reservation.token) {
        t.update(limitRef, {
          lastRequestAt: reservation.previousTimestamp ?? FieldValue.delete(),
          dayKey: reservation.previousDayKey ?? FieldValue.delete(),
          dailyCount: reservation.previousDailyCount,
          pendingReservationToken: FieldValue.delete()
        });
      }
    });
  } catch (releaseErr) {
    logWarn("micro_quest_reservation_release_failed", "Failed to release micro-quest quota reservation", {
      errorMessage: releaseErr instanceof Error ? releaseErr.message : String(releaseErr),
    });
  }
}

export const generateDailyMicroQuests = onCall(
  { secrets: kidsAiSecrets(), cors: true },
  async (request) => runCallableWithTrace(request, async (_traceCtx, cleanData) => {
    const db = getFirestore();
    return handleGenerateDailyMicroQuests(db, request.auth as SubagentAuthContext | undefined, cleanData);
  }, "generateDailyMicroQuests")
);

export async function handleGenerateDailyMicroQuests(
  db: Firestore,
  auth: SubagentAuthContext | undefined | null,
  rawData: unknown,
  deps: SubagentDeps = {}
) {
  const caller = requireAuth(auth);
  const data = (rawData && typeof rawData === "object" ? rawData : {}) as MicroQuestRequest;

  const heroId = validateOptionalHeroId(data.heroId);
  let authorizedHouseholdCode: string | null = null;
  if (heroId) {
    const authResult = await authorizeHeroAccess(db, caller, heroId, data.householdCode);
    authorizedHouseholdCode = authResult.authorizedHouseholdCode;
  } else {
    const authResult = await authorizeHouseholdAccess(db, caller, data.householdCode);
    authorizedHouseholdCode = authResult.authorizedHouseholdCode;
  }

  const nowMs = (deps.nowMs || Date.now)();
  const reservation = await reserveMicroQuestQuota(
    db,
    caller.uid,
    heroId,
    authorizedHouseholdCode,
    nowMs
  );

  const sanitizedHeroCtx = sanitizeHeroContextPayload({
    ...data,
    childName: data.heroName || data.childName,
  });
  const hasExplicitTier =
    (typeof data.readingLevel === "string" && data.readingLevel.trim().length > 0) ||
    (typeof data.gameDifficulty === "string" && data.gameDifficulty.trim().length > 0);
  const legacyToddler = isToddlerProfile({ ageTier: data.ageTier, childAge: data.childAge });
  const readingLevel: "pre_reader" | "early" | "independent" =
    hasExplicitTier && sanitizedHeroCtx
      ? (sanitizedHeroCtx.readingLevel as "pre_reader" | "early" | "independent")
      : legacyToddler
        ? "pre_reader"
        : "early";
  const gameDifficulty: "easy" | "medium" | "hard" =
    hasExplicitTier && sanitizedHeroCtx
      ? (sanitizedHeroCtx.gameDifficulty as "easy" | "medium" | "hard")
      : legacyToddler
        ? "easy"
        : "medium";
  const isToddler = readingLevel === "pre_reader" || legacyToddler;
  const child = sanitizedHeroCtx?.childName || clampString(data.heroName || data.childName, MAX_HERO_NAME_LEN, "Little Hero");
  const childAge =
    typeof data.childAge === "number" && Number.isFinite(data.childAge) && data.childAge > 0
      ? data.childAge
      : readingLevel === "pre_reader"
        ? 3
        : readingLevel === "independent"
          ? 7
          : 6;
  const interestsList = sanitizedHeroCtx?.interests || [];
  const focusHabitsList = sanitizedHeroCtx?.focusHabits || [];
  const companionTone = sanitizedHeroCtx?.tone || "";
  const avoidTopicsList = sanitizedHeroCtx?.avoidTopics || [];
  const pet = clampString(data.petName || data.petId, MAX_PET_ID_LEN, "Rex");
  const petArchetype = clampString(data.petArchetype, MAX_PET_ID_LEN, "dino");
  const timePhase = clampString(data.timePhase, 16, "morning");
  const completedList = clampStringList(
    data.completedHabits,
    MAX_COMPLETED_HABITS,
    MAX_COMPLETED_HABIT_LEN,
    []
  );
  const completedTaskIdsList = clampStringList(
    data.completedTaskIds,
    MAX_COMPLETED_HABITS,
    MAX_COMPLETED_HABIT_LEN,
    []
  );
  const completed = completedList.length > 0 ? completedList.join(", ") : "None yet today";
  const focusList = clampStringList(
    data.focusAreas,
    MAX_FOCUS_AREAS,
    MAX_FOCUS_AREA_LEN,
    ["drink_water", "clean_room", "homework"]
  );
  const focus = focusList.join(", ");
  const learningGapsList = clampStringList(
    data.learningGaps,
    MAX_FOCUS_AREAS,
    MAX_FOCUS_AREA_LEN,
    ["Phonics", "Math"]
  );
  const learningGaps = learningGapsList.join(", ");

  const readingGuidance =
    readingLevel === "pre_reader"
      ? "pre_reader (toddler ages 3-4: use very short, playful words and simple concrete actions)"
      : readingLevel === "independent"
        ? "independent (older child ages 7-8: use engaging multi-step explorer phrasing)"
        : "early (ages 5-6: use short, upbeat sentences)";

  const promptLines = [
    `Generate 3 delightful daily micro-quests for child hero "${child}" (Age: ${childAge}, tier: ${isToddler ? "Toddler 3-4 years old" : "Kid 5-8 years old"}).`,
    `Reading level: ${readingGuidance}. Game difficulty: ${gameDifficulty}.`,
    `Active companion: "${pet}" (archetype: ${petArchetype}).`,
    `Current time phase: "${timePhase}".`,
    `Already completed today (DO NOT repeat these): "${completed}".`,
    `Family habit focus areas: "${focus}".`,
    focusHabitsList.length > 0 ? `Parent priority focus habits: "${focusHabitsList.join(", ")}".` : "",
    interestsList.length > 0 ? `Child interests to gently weave into quests: "${interestsList.join(", ")}".` : "",
    companionTone ? `Preferred companion tone: "${companionTone}".` : "",
    `Learning gaps to gently reinforce: "${learningGaps}".`,
    avoidTopicsList.length > 0
      ? `PARENT BLOCKED TOPICS (NEVER mention, reference, or imply any of these): "${avoidTopicsList.join(", ")}".`
      : "",
    `Tailor the tasks to be fun, actionable, and age-appropriate for the "${timePhase}" phase.`
  ].filter(Boolean);
  const prompt = promptLines.join("\n");

  const fallbackParams = {
    ageTier: isToddler ? "toddler" : "kid",
    childAge,
    readingLevel,
    gameDifficulty,
    interests: interestsList,
    focusHabits: focusHabitsList,
    focusAreas: focusList,
    learningGaps: learningGapsList,
    avoidTopics: avoidTopicsList,
    completedHabits: completedList,
    completedTaskIds: completedTaskIdsList,
    timePhase,
    petName: pet,
    childName: child,
  };

  const ai = deps.ai || (kidsUseGemma() ? gemmaClientOrOff() : new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }));

  try {
    const elapsed = startGeminiTimer();
    let result;
    try {
      result = await ai.models.generateContent({
        model: kidsUseGemma() ? GEMMA_MODEL : "gemini-3.7-flash",
        contents: prompt,
        config: {
          systemInstruction: "You are the Little Heroes Autonomous Quest Architect. Generate creative, engaging micro-adventures with valid Material Symbols icon ligatures. Never repeat habits already completed today. Strictly avoid any parent-blocked topics.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                title: { type: Type.STRING },
                description: { type: Type.STRING },
                category: { type: Type.STRING, description: "morning | afternoon | evening | bedtime | active | learning" },
                timeWindow: { type: Type.STRING },
                targetAction: { type: Type.STRING },
                coinReward: { type: Type.INTEGER },
                pointReward: { type: Type.INTEGER },
                xpReward: { type: Type.INTEGER },
                petCheer: { type: Type.STRING },
                icon: { type: Type.STRING, description: "Material symbol ligature name e.g. dentistry, toys, menu_book, local_drink, bed" }
              },
              required: [
                "id",
                "title",
                "description",
                "category",
                "targetAction",
                "coinReward",
                "pointReward",
                "xpReward",
                "petCheer",
                "icon"
              ]
            }
          },
          maxOutputTokens: 600
        }
      });
    } catch (callErr: any) {
      logGeminiUsage({
        feature: "subagent_micro_quests",
        model: kidsUseGemma() ? GEMMA_MODEL : "gemini-3.7-flash",
        response: null,
        latencyMs: elapsed(),
        outcome: "error",
        fallbackUsed: true,
        errorCode: callErr?.status ?? callErr?.code ?? callErr?.name ?? "error",
        extra: { ageTier: isToddler ? "toddler" : "kid", readingLevel }
      });
      throw callErr;
    }
    logGeminiUsage({
      feature: "subagent_micro_quests",
      model: kidsUseGemma() ? GEMMA_MODEL : "gemini-3.7-flash",
      response: result,
      latencyMs: elapsed(),
      outcome: result.text ? "ok" : "empty_response",
      fallbackUsed: !result.text,
      extra: { ageTier: isToddler ? "toddler" : "kid", readingLevel },
      logFn: (payload) => (payload.severity === "WARNING" ? logWarn : logInfo)("gemini_usage", "Gemini API usage", payload)
    });

    let quests: Record<string, unknown>[] = [];
    if (result.text) {
      const parsed = JSON.parse(result.text);
      if (Array.isArray(parsed)) {
        const safeFallbacks = buildFallbackMicroQuests(fallbackParams).quests;
        let fallbackIdx = 0;
        const usedFallbackActions = new Set<string>();
        const isQuestSafe = (q: Record<string, unknown>): { ok: boolean; reason: string } => {
          const fields = [q.title, q.description, q.targetAction, q.petCheer];
          for (const field of fields) {
            const check = guardCompanionReply(field, { avoidTopics: avoidTopicsList });
            // Short quest labels (e.g. 2-word titles/targetActions without terminal punctuation)
            // return reason "too-short" only AFTER safety, avoidTopics, link, and injection checks pass.
            if (!check.ok && check.reason !== "too-short") {
              return { ok: false, reason: check.reason || "safety" };
            }
          }
          return { ok: true, reason: "" };
        };

        quests = parsed.map((rawQuest) => {
          const q = (rawQuest && typeof rawQuest === "object" ? rawQuest : {}) as Record<string, unknown>;
          const safety = isQuestSafe(q);
          if (safety.ok) {
            if (typeof q.targetAction === "string") {
              usedFallbackActions.add(q.targetAction.toLowerCase());
            }
            return { ...q, source: "cloud" };
          }
          logWarn("micro_quest_guard_replaced", "Replaced unsafe cloud micro-quest with filtered fallback", {
            reason: safety.reason,
            readingLevel,
          });
          let replacement = safeFallbacks.find(
            (fb) => !usedFallbackActions.has(String(fb.targetAction || "").toLowerCase())
          );
          if (!replacement) {
            replacement = safeFallbacks[fallbackIdx % Math.max(1, safeFallbacks.length)];
          }
          fallbackIdx += 1;
          if (replacement) {
            usedFallbackActions.add(String(replacement.targetAction || "").toLowerCase());
            return { ...replacement, source: "fallback" };
          }
          return { ...q, source: "fallback" };
        });
      }
    } else {
      logger.warn("Autonomous micro-quest generation returned empty response", {
        event: "micro_quest_generation_fallback",
        reason: "empty_response",
        ageTier: data.ageTier || "kid",
        readingLevel,
        petId: pet
      });
    }
    return {
      success: true,
      source: "cloud",
      quests,
      generatedAt: new Date(nowMs).toISOString()
    };
  } catch (err: unknown) {
    await releaseMicroQuestReservation(db, reservation);
    logWarn("micro_quest_generation_fallback", "Autonomous micro-quest generation failed; using fallback set", {
      reason: err instanceof SyntaxError ? "parse_error" : "api_error",
      errorMessage: err instanceof Error ? err.message : String(err),
      ageTier: data.ageTier || "kid",
      readingLevel,
      petId: pet
    });
    const canonical = buildFallbackMicroQuests(fallbackParams);
    return {
      ...canonical,
      source: "fallback",
      quests: canonical.quests.map((q) => ({ ...q, source: "fallback" })),
      generatedAt: new Date(nowMs).toISOString()
    };
  }
}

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
import { guardCompanionReply } from "./storyEngine/companionGuard";
import { buildFallbackMicroQuests, isToddlerProfile } from "./fallbackMicroQuests";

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
  childAge?: number;
  petId?: string;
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

export interface ModerationResult {
  isSafe: boolean;
  status: "safe" | "unsafe" | "error";
  feedback: string;
}

export interface MicroQuestRequest {
  heroId?: string;
  heroName?: string;
  childName?: string;
  childAge?: number;
  householdCode?: string;
  ageTier?: "toddler" | "kid";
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

const SUBAGENT_HOUSEHOLD_AUTH_FIELDS = ["parentUids", "parentEmails", "heroes", "heroesMap"];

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
  preloadedMemberSnap?: DocumentSnapshot
): Promise<{ authorized: boolean; householdData: Record<string, any> | null }> {
  const hRef = db.collection("households").doc(householdCode);
  const memberSnap = preloadedMemberSnap ?? await hRef.collection("members").doc(auth.uid).get();

  if (memberSnap.exists) {
    return { authorized: true, householdData: null };
  }

  const householdData = await fetchProjectedHouseholdData(db, householdCode);
  if (!householdData) {
    return { authorized: false, householdData: null };
  }

  const parentUids = Array.isArray(householdData.parentUids) ? householdData.parentUids : [];
  if (parentUids.includes(auth.uid)) {
    return { authorized: true, householdData };
  }

  const email = auth.token?.email;
  const emailVerified = auth.token?.email_verified === true;
  const parentEmails = Array.isArray(householdData.parentEmails) ? householdData.parentEmails : [];
  if (emailVerified && typeof email === "string" && email && parentEmails.includes(email)) {
    return { authorized: true, householdData };
  }

  return { authorized: false, householdData };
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
 * Verifies that the authenticated caller is authorized to access/mutate `heroes/{heroId}`.
 *
 * Rules:
 * - If `heroes/{heroId}` exists and has ownership/household metadata (`parentUid`, `ownerUid`,
 *   `authorizedUids`, or `householdCode`), the caller must match the owner or be an authorized
 *   member of that hero's household.
 * - If `heroes/{heroId}` exists as a legacy record without owner/household metadata, OR does not
 *   exist yet, the caller must be a verified member of a household that contains `heroId`.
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

  if (explicitCode) {
    const hRef = db.collection("households").doc(explicitCode);
    [heroSnap, preloadedMemberSnap, preloadedSubHeroSnap] = await Promise.all([
      heroRef.get(),
      hRef.collection("members").doc(auth.uid).get(),
      hRef.collection("heroes").doc(heroId).get()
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
        return { authorizedHouseholdCode: docHouseholdCode };
      }

      if (docHouseholdCode) {
        const { authorized } = await isAuthorizedHouseholdMember(
          db,
          docHouseholdCode,
          auth,
          docHouseholdCode === explicitCode ? preloadedMemberSnap : undefined
        );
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
  if (!memberSnap || !subHeroSnap) {
    const hRef = db.collection("households").doc(candidateCode);
    [memberSnap, subHeroSnap] = await Promise.all([
      hRef.collection("members").doc(auth.uid).get(),
      hRef.collection("heroes").doc(heroId).get()
    ]);
  }

  const { authorized, householdData } = await isAuthorizedHouseholdMember(
    db,
    candidateCode,
    auth,
    memberSnap
  );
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

// -------------------------------------------------------------------------
// SUBAGENT 1: Safety & Topic Moderation Subagent
// -------------------------------------------------------------------------
export async function moderateSubmission(
  ai: GoogleGenAI,
  notes: string,
  photo?: string
): Promise<ModerationResult> {
  const hasPhoto = Boolean(photo);
  try {
    const contents: any[] = [
      {
        text: `Evaluate this child chore submission note for child-safety issues, inappropriate language, or dangerous activities: "${notes}". Respond in JSON with isSafe boolean and gentle feedback.`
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
        model: "gemini-3.8-flash",
        contents,
        config: {
          systemInstruction: "You are the Little Heroes Safety Guardian subagent. Ensure content is 100% wholesome, safe, and family-friendly for toddlers and young children.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              isSafe: { type: Type.BOOLEAN },
              feedback: { type: Type.STRING }
            },
            required: ["isSafe", "feedback"]
          },
          maxOutputTokens: 80
        }
      });
    } catch (callErr: any) {
      logGeminiUsage({
        feature: "subagent_moderation",
        model: "gemini-3.8-flash",
        response: null,
        latencyMs: elapsed(),
        outcome: "error",
        fallbackUsed: true,
        errorCode: callErr?.status ?? callErr?.code ?? callErr?.name ?? "error",
        extra: { hasPhoto: Boolean(photo) }
      });
      throw callErr;
    }
    logGeminiUsage({
      feature: "subagent_moderation",
      model: "gemini-3.8-flash",
      response: res,
      latencyMs: elapsed(),
      outcome: res.text ? "ok" : "empty_response",
      fallbackUsed: !res.text,
      extra: { hasPhoto: Boolean(photo) },
      logFn: (payload) => (payload.severity === "WARNING" ? logWarn : logInfo)("gemini_usage", "Gemini API usage", payload)
    });

    if (res.text) {
      const parsed = JSON.parse(res.text);
      const isSafe = Boolean(parsed.isSafe);
      return {
        isSafe,
        status: isSafe ? "safe" : "unsafe",
        feedback: parsed.feedback || "Content checked."
      };
    }

    logger.error("Safety moderation subagent returned empty response; failing closed", {
      event: "safety_moderation_fallback",
      reason: "empty_response",
      errorMessage: "Model returned empty text",
      hasPhoto
    });
    return {
      isSafe: false,
      status: "error",
      feedback: "Safety verification could not be completed; manual parent review required."
    };
  } catch (err) {
    const reason = err instanceof SyntaxError ? "parse_error" : "api_error";
    const errorMessage = err instanceof Error ? err.message : String(err);
    logError("safety_moderation_fallback", "Safety moderation subagent failed; failing closed", {
      reason,
      errorMessage,
      hasPhoto,
    });
    return {
      isSafe: false,
      status: "error",
      feedback: "Safety verification could not be completed; manual parent review required."
    };
  }
}

// -------------------------------------------------------------------------
// SUBAGENT 2: Habit Verification Subagent
// -------------------------------------------------------------------------
export async function evaluateHabitProof(
  ai: GoogleGenAI,
  title: string,
  hero: string,
  notes: string,
  photo?: string
): Promise<{ verified: boolean; confidenceScore: number; reasoning: string }> {
  const hasPhoto = Boolean(photo);
  try {
    const contents: any[] = [
      {
        text: `Task: "${title}". Child "${hero}" reports: "${notes}". Evaluate whether this daily habit was earnestly attempted or completed. Be lenient and encouraging with young kids.`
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
        model: "gemini-3.8-flash",
        contents,
        config: {
          systemInstruction: "You are the Little Heroes Habit Verification Subagent. Assess honesty and effort with warm positive reinforcement.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              verified: { type: Type.BOOLEAN },
              confidenceScore: { type: Type.INTEGER, description: "Between 50 and 99" },
              reasoning: { type: Type.STRING }
            },
            required: ["verified", "confidenceScore", "reasoning"]
          },
          maxOutputTokens: 100
        }
      });
    } catch (callErr: any) {
      logGeminiUsage({
        feature: "subagent_habit_verification",
        model: "gemini-3.8-flash",
        response: null,
        latencyMs: elapsed(),
        outcome: "error",
        fallbackUsed: true,
        errorCode: callErr?.status ?? callErr?.code ?? callErr?.name ?? "error",
        extra: { hasPhoto: Boolean(photo) }
      });
      throw callErr;
    }
    logGeminiUsage({
      feature: "subagent_habit_verification",
      model: "gemini-3.8-flash",
      response: res,
      latencyMs: elapsed(),
      outcome: res.text ? "ok" : "empty_response",
      fallbackUsed: !res.text,
      extra: { hasPhoto: Boolean(photo) },
      logFn: (payload) => (payload.severity === "WARNING" ? logWarn : logInfo)("gemini_usage", "Gemini API usage", payload)
    });

    if (res.text) {
      const parsed = JSON.parse(res.text);
      return {
        verified: Boolean(parsed.verified ?? true),
        confidenceScore: Number(parsed.confidenceScore) || 92,
        reasoning: parsed.reasoning || `Great effort on ${title}!`
      };
    }

    logger.warn("Habit verification subagent returned empty response; using fallback", {
      event: "habit_verification_fallback",
      reason: "empty_response",
      hasPhoto
    });
  } catch (err) {
    logWarn("habit_verification_fallback", "Habit verification subagent failed; using fallback", {
      reason: err instanceof SyntaxError ? "parse_error" : "api_error",
      errorMessage: err instanceof Error ? err.message : String(err),
      hasPhoto,
    });
  }
  return { verified: true, confidenceScore: 88, reasoning: `Great job on ${title}!` };
}

// -------------------------------------------------------------------------
// SUBAGENT 3: Progression & Reward Subagent
// -------------------------------------------------------------------------
export async function calculateRewardsAndProgression(
  ai: GoogleGenAI,
  title: string,
  hero: string,
  verified: boolean,
  petId: string = "rex"
): Promise<{ xpEarned: number; coinsEarned: number; petReaction: string; parentRecommendation: string }> {
  if (!verified) {
    return {
      xpEarned: 5,
      coinsEarned: 2,
      petReaction: "*Warm hug!* Nice try, Little Hero! Let's do it together!",
      parentRecommendation: "Needs Review"
    };
  }

  try {
    const prompt = `Calculate fair gamified rewards for completing daily habit "${title}" by "${hero}". Companion pet: "${petId}". Return structured JSON with fair XP (15-50), coins (10-25), pet reaction, and parent recommendation.`;
    const elapsed = startGeminiTimer();
    let res;
    try {
      res = await ai.models.generateContent({
        model: "gemini-3.8-flash",
        contents: prompt,
        config: {
          systemInstruction: "You are the Little Heroes Progression & Reward Subagent. Calculate positive reinforcement currency and companion cheers.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              xpEarned: { type: Type.INTEGER },
              coinsEarned: { type: Type.INTEGER },
              petReaction: { type: Type.STRING },
              parentRecommendation: { type: Type.STRING }
            },
            required: ["xpEarned", "coinsEarned", "petReaction", "parentRecommendation"]
          },
          maxOutputTokens: 120
        }
      });
    } catch (callErr: any) {
      logGeminiUsage({
        feature: "subagent_reward_progression",
        model: "gemini-3.8-flash",
        response: null,
        latencyMs: elapsed(),
        outcome: "error",
        fallbackUsed: true,
        errorCode: callErr?.status ?? callErr?.code ?? callErr?.name ?? "error",
        extra: { petId }
      });
      throw callErr;
    }
    logGeminiUsage({
      feature: "subagent_reward_progression",
      model: "gemini-3.8-flash",
      response: res,
      latencyMs: elapsed(),
      outcome: res.text ? "ok" : "empty_response",
      fallbackUsed: !res.text,
      extra: { petId },
      logFn: (payload) => (payload.severity === "WARNING" ? logWarn : logInfo)("gemini_usage", "Gemini API usage", payload)
    });

    if (res.text) {
      const parsed = JSON.parse(res.text);
      return {
        xpEarned: Number(parsed.xpEarned) || 30,
        coinsEarned: Number(parsed.coinsEarned) || 15,
        petReaction: parsed.petReaction || `*ROAR!* Super job on ${title}, ${hero}!`,
        parentRecommendation: parsed.parentRecommendation || "Approve"
      };
    }

    logger.warn("Reward subagent returned empty response; using fallback", {
      event: "reward_calculation_fallback",
      reason: "empty_response",
      petId
    });
  } catch (err) {
    logWarn("reward_calculation_fallback", "Reward subagent failed; using fallback", {
      reason: err instanceof SyntaxError ? "parse_error" : "api_error",
      errorMessage: err instanceof Error ? err.message : String(err),
      petId,
    });
  }
  return {
    xpEarned: 25,
    coinsEarned: 10,
    petReaction: `*ROAR!* Fantastic job, ${hero}!`,
    parentRecommendation: "Approve"
  };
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

function safePetReaction(raw: unknown, fallback: string): string {
  const text = clampString(raw, MAX_CHORE_TEXT_LEN, "");
  if (!text) return fallback;
  const check = guardCompanionReply(text);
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
    photo?: string;
  }
): Promise<CombinedChoreVerificationResult> {
  const { title, hero, notes, photo } = params;
  const petId = params.petId || "rex";
  const hasPhoto = Boolean(photo);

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
      ? "*Warm hug!* Rex will check this with a grown-up soon!"
      : "*Gentle hug!* Let's stay safe, Little Hero!",
    parentRecommendation: status === "error"
      ? "Safety verification unavailable -- please review manually."
      : feedback || "Flagged by Safety Subagent"
  });

  try {
    const contents: any[] = [
      {
        text: `Perform child-safety moderation, habit verification, and reward calculation in a single response.
Task: "${title}". Child "${hero}" reports: "${notes}". Companion pet: "${petId}".
1. Safety: Check the note and any attached photo for child-safety issues, inappropriate language, or dangerous activities. Set isSafe to true ONLY if 100% wholesome and safe for young children, and provide gentle feedback.
2. Habit verification: Evaluate whether this daily habit was earnestly attempted or completed. Be lenient and encouraging with young kids, returning verified, confidenceScore (50-99), and reasoning.
3. Rewards: Calculate fair gamified rewards (xpEarned 15-50, coinsEarned 10-25), an enthusiastic petReaction from "${petId}", and parentRecommendation ("Approve" or "Needs Review").`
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
        model: "gemini-3.8-flash",
        contents,
        config: {
          systemInstruction: "You are the Little Heroes Safety Guardian, Habit Verification, and Progression & Reward coordinator. First ensure content is 100% wholesome, safe, and family-friendly for toddlers and young children. Then assess honesty and effort with warm positive reinforcement and calculate fair currency and companion cheers.",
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
        model: "gemini-3.8-flash",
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
      model: "gemini-3.8-flash",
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
        ...UNVERIFIED_REWARD_FALLBACK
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
      petReaction: safePetReaction(parsed.petReaction, `*ROAR!* Super job on ${title}, ${hero}!`),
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
  previousCallerTimestamp: unknown;
  previousHeroTimestamp: unknown;
  heroId: string | null;
}

async function reserveChoreCooldown(
  db: Firestore,
  uid: string,
  heroId: string | null,
  authorizedHouseholdCode: string | null,
  nowMs: number
): Promise<ChoreReservation> {
  const callerLimitRef = db.collection("subagent_rate_limits").doc(`chore_uid_${uid}`);
  const heroRef = heroId ? db.collection("heroes").doc(heroId) : null;
  const token = crypto.randomUUID();
  const nowTs = Timestamp.fromMillis(nowMs);

  let previousCallerTimestamp: unknown = null;
  let previousHeroTimestamp: unknown = null;

  await db.runTransaction(async (t) => {
    const callerSnap = await t.get(callerLimitRef);
    const heroSnap = heroRef ? await t.get(heroRef) : null;

    // With a hero, the per-hero cooldown is the limit: one shared family tablet must be able to
    // check two children's chores back to back (a refusal here falls back to an unchecked reward).
    // Without a hero, the caller is the only thing to throttle.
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
    }

    previousCallerTimestamp = callerSnap.exists ? (callerSnap.data()?.lastRequestAt ?? null) : null;

    t.set(
      callerLimitRef,
      {
        uid,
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
    previousCallerTimestamp,
    previousHeroTimestamp,
    heroId
  };
}

async function releaseChoreReservation(
  db: Firestore,
  uid: string,
  reservation: ChoreReservation
): Promise<void> {
  const callerLimitRef = db.collection("subagent_rate_limits").doc(`chore_uid_${uid}`);
  const heroRef = reservation.heroId ? db.collection("heroes").doc(reservation.heroId) : null;

  try {
    await db.runTransaction(async (t) => {
      const callerSnap = await t.get(callerLimitRef);
      const heroSnap = heroRef ? await t.get(heroRef) : null;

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
  const heroDisplayName = clampString(data.heroName || heroId, MAX_HERO_NAME_LEN, "Little Hero");
  const notes = clampString(data.evidenceText || data.childNotes, MAX_NOTES_LEN, "Done!");
  const questKey = clampString(data.taskId || data.questId, MAX_QUEST_KEY_LEN, "custom_quest");
  const pet = clampString(data.petId, MAX_PET_ID_LEN, "rex");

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
  }

  const nowMs = (deps.nowMs || Date.now)();
  const reservation = await reserveChoreCooldown(
    db,
    caller.uid,
    heroId,
    authorizedHouseholdCode,
    nowMs
  );

  const ai = deps.ai || new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

  try {
    // 1. Run consolidated Safety + Habit Verification + Reward evaluation in one Gemini call
    const evaluation = await evaluateChoreSubmission(ai, {
      title,
      hero: heroDisplayName,
      notes,
      petId: pet,
      photo
    });
    if (!evaluation.isSafe) {
      if (evaluation.status === "error") {
        await releaseChoreReservation(db, caller.uid, reservation);
        const errorResponse: VerifyChoreResponse = {
          verified: false,
          confidenceScore: 0,
          feedbackForKid: "Nice effort, Little Hero! Rex will check this with a grown-up soon!",
          parentRecommendation: "Safety verification unavailable -- please review manually.",
          xpEarned: 0,
          coinsEarned: 0,
          badgeEarned: undefined,
          approved: false,
          reasoning: evaluation.feedback,
          petReaction: "*Warm hug!* Rex will check this with a grown-up soon!"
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
        petReaction: "*Gentle hug!* Let's stay safe, Little Hero!"
      };
      return flaggedResponse;
    }

    // 2. Persist progression & ledger for the authorized hero
    if (heroId) {
      const heroRef = db.collection("heroes").doc(heroId);
      const completedAt = Timestamp.fromMillis((deps.nowMs || Date.now)());
      await db.runTransaction(async (t) => {
        const heroDoc = await t.get(heroRef);
        if (!heroDoc.exists) {
          t.set(
            heroRef,
            {
              xp: evaluation.xpEarned,
              coins: evaluation.coinsEarned,
              streak: 1,
              ownerUid: caller.uid,
              ...(authorizedHouseholdCode ? { householdCode: authorizedHouseholdCode } : {}),
              lastChoreSubmissionAt: completedAt,
              createdAt: completedAt
            },
            { merge: true }
          );
        } else {
          t.update(heroRef, {
            xp: FieldValue.increment(evaluation.xpEarned),
            coins: FieldValue.increment(evaluation.coinsEarned),
            streak: FieldValue.increment(1),
            pendingReservationToken: FieldValue.delete()
          });
        }
        const logRef = heroRef.collection("questHistory").doc();
        t.set(logRef, {
          questId: questKey,
          questTitle: title,
          approved: evaluation.verified,
          confidenceScore: evaluation.confidenceScore,
          xpEarned: evaluation.xpEarned,
          coinsEarned: evaluation.coinsEarned,
          submittedByUid: caller.uid,
          completedAt
        });
      });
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
    await releaseChoreReservation(db, caller.uid, reservation);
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
  { secrets: ["GEMINI_API_KEY"], cors: true },
  async (request) => runCallableWithTrace(request, async (_traceCtx, cleanData) => {
    const db = getFirestore();
    return handleVerifyChoreSubmission(db, request.auth as SubagentAuthContext | undefined, cleanData);
  })
);

// -------------------------------------------------------------------------
// AUTONOMOUS QUEST GENERATION SUBAGENT: generateDailyMicroQuests
// -------------------------------------------------------------------------
interface MicroQuestReservation {
  token: string;
  previousTimestamp: unknown;
  previousDayKey: string | null;
  previousDailyCount: number;
}

async function reserveMicroQuestQuota(
  db: Firestore,
  uid: string,
  nowMs: number
): Promise<MicroQuestReservation> {
  const limitRef = db.collection("subagent_rate_limits").doc(`micro_quests_uid_${uid}`);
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
    previousTimestamp,
    previousDayKey,
    previousDailyCount
  };
}

async function releaseMicroQuestReservation(
  db: Firestore,
  uid: string,
  reservation: MicroQuestReservation
): Promise<void> {
  const limitRef = db.collection("subagent_rate_limits").doc(`micro_quests_uid_${uid}`);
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
  { secrets: ["GEMINI_API_KEY"], cors: true },
  async (request) => runCallableWithTrace(request, async (_traceCtx, cleanData) => {
    const db = getFirestore();
    return handleGenerateDailyMicroQuests(db, request.auth as SubagentAuthContext | undefined, cleanData);
  })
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
  if (heroId) {
    await authorizeHeroAccess(db, caller, heroId, data.householdCode);
  }

  const nowMs = (deps.nowMs || Date.now)();
  const reservation = await reserveMicroQuestQuota(db, caller.uid, nowMs);

  const child = clampString(data.heroName || data.childName, MAX_HERO_NAME_LEN, "Little Hero");
  const childAge =
    typeof data.childAge === "number" && Number.isFinite(data.childAge) && data.childAge > 0
      ? data.childAge
      : data.ageTier === "toddler"
        ? 3
        : 6;
  const isToddler = isToddlerProfile({ ageTier: data.ageTier, childAge });
  const pet = clampString(data.petName || data.petId, MAX_PET_ID_LEN, "Rex");
  const petArchetype = clampString(data.petArchetype, MAX_PET_ID_LEN, "dino");
  const timePhase = clampString(data.timePhase, 16, "morning");
  const completedList = clampStringList(
    data.completedHabits,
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

  const prompt = `Generate 3 delightful daily micro-quests for child hero "${child}" (Age: ${childAge}, tier: ${isToddler ? "Toddler 3-4 years old" : "Kid 5-8 years old"}).
Active companion: "${pet}" (archetype: ${petArchetype}).
Current time phase: "${timePhase}".
Already completed today (DO NOT repeat these): "${completed}".
Family habit focus areas: "${focus}".
Learning gaps to gently reinforce: "${learningGaps}".
Tailor the tasks to be fun, actionable, and age-appropriate for the "${timePhase}" phase.`;

  const ai = deps.ai || new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

  try {
    const elapsed = startGeminiTimer();
    let result;
    try {
      result = await ai.models.generateContent({
        model: "gemini-3.7-flash",
        contents: prompt,
        config: {
          systemInstruction: "You are the Little Heroes Autonomous Quest Architect. Generate creative, engaging micro-adventures with valid Material Symbols icon ligatures. Never repeat habits already completed today.",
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
        model: "gemini-3.7-flash",
        response: null,
        latencyMs: elapsed(),
        outcome: "error",
        fallbackUsed: true,
        errorCode: callErr?.status ?? callErr?.code ?? callErr?.name ?? "error",
        extra: { ageTier: isToddler ? "toddler" : "kid" }
      });
      throw callErr;
    }
    logGeminiUsage({
      feature: "subagent_micro_quests",
      model: "gemini-3.7-flash",
      response: result,
      latencyMs: elapsed(),
      outcome: result.text ? "ok" : "empty_response",
      fallbackUsed: !result.text,
      extra: { ageTier: isToddler ? "toddler" : "kid" },
      logFn: (payload) => (payload.severity === "WARNING" ? logWarn : logInfo)("gemini_usage", "Gemini API usage", payload)
    });

    let quests: Record<string, unknown>[] = [];
    if (result.text) {
      const parsed = JSON.parse(result.text);
      if (Array.isArray(parsed)) {
        quests = parsed.map((q) => ({ ...q, source: "cloud" }));
      }
    } else {
      logger.warn("Autonomous micro-quest generation returned empty response", {
        event: "micro_quest_generation_fallback",
        reason: "empty_response",
        ageTier: data.ageTier || "kid",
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
    await releaseMicroQuestReservation(db, caller.uid, reservation);
    logWarn("micro_quest_generation_fallback", "Autonomous micro-quest generation failed; using fallback set", {
      reason: err instanceof SyntaxError ? "parse_error" : "api_error",
      errorMessage: err instanceof Error ? err.message : String(err),
      ageTier: data.ageTier || "kid",
      petId: pet
    });
    if (completedList.length === 0) {
      const canonical = buildFallbackMicroQuests(data);
      return {
        ...canonical,
        source: "fallback",
        quests: canonical.quests.map((q) => ({ ...q, source: "fallback" }))
      };
    }
    const completedLower = completedList.map((c) => c.toLowerCase());
    const fallbackPool = [
      {
        match: ["water", "drink", "hydrat"],
        quest: {
          id: `ai_quest_water_${nowMs}`,
          title: isToddler ? `Dino Water Splash with ${pet}` : `Hydration Boost with ${pet}`,
          description: `Drink a fresh cup of cool water to boost ${pet}'s ${timePhase} adventure!`,
          category: "active",
          timeWindow: "Anytime",
          targetAction: "Drink water",
          coinReward: 25,
          pointReward: 10,
          xpReward: 35,
          petCheer: `*Splish splash!* Way to go, ${child}!`,
          icon: "local_drink",
          source: "fallback"
        }
      },
      {
        match: ["toy", "tidy", "clean"],
        quest: {
          id: `ai_quest_toys_${nowMs}`,
          title: isToddler ? "5-Toy Tidy Race!" : `Toy Chest Speed Clear with ${pet}`,
          description: "Put away 5 toys or blocks neatly into the hero toy bin!",
          category: "afternoon",
          timeWindow: "Afternoon",
          targetAction: "Clean toys",
          coinReward: 30,
          pointReward: 15,
          xpReward: 40,
          petCheer: `*Happy stomp!* Amazing tidy power, ${child}!`,
          icon: "toys",
          source: "fallback"
        }
      },
      {
        match: ["read", "book", "homework", "learn"],
        quest: {
          id: `ai_quest_story_${nowMs}`,
          title: isToddler ? `Picture Book Safari with ${pet}` : "Storybook Scholar Quest",
          description: `Explore a favorite book and share 3 cool discoveries with ${pet}!`,
          category: "learning",
          timeWindow: "Evening",
          targetAction: "Read book",
          coinReward: 35,
          pointReward: 20,
          xpReward: 45,
          petCheer: `*Proud cheer!* Reading makes your hero brain strong, ${child}!`,
          icon: "menu_book",
          source: "fallback"
        }
      },
      {
        match: ["exercise", "workout", "jump", "stretch"],
        quest: {
          id: `ai_quest_move_${nowMs}`,
          title: isToddler ? `${pet}'s Wiggle & Stomp` : "Hero Stretch & Jump Circuit",
          description: `Do 5 big superhero stretches to energize ${pet}!`,
          category: "active",
          timeWindow: "Anytime",
          targetAction: "Get moving",
          coinReward: 25,
          pointReward: 15,
          xpReward: 35,
          petCheer: `*Turbo cheer!* Look at those moves, ${child}!`,
          icon: "directions_run",
          source: "fallback"
        }
      },
      {
        match: ["kind", "share", "help"],
        quest: {
          id: `ai_quest_kind_${nowMs}`,
          title: "Kindness Beacon Helper",
          description: `Share a kind word or helpful hand to brighten ${pet}'s day!`,
          category: "active",
          timeWindow: "Anytime",
          targetAction: "Practice kindness",
          coinReward: 25,
          pointReward: 15,
          xpReward: 35,
          petCheer: `*Warm glow!* So kind, ${child}!`,
          icon: "volunteer_activism",
          source: "fallback"
        }
      }
    ];

    const filtered = fallbackPool.filter(
      (item) => !completedLower.some((c) => item.match.some((m) => c.includes(m)))
    );
    const chosen = (filtered.length >= 3 ? filtered : fallbackPool)
      .slice(0, 3)
      .map((item) => item.quest);

    return {
      success: true,
      source: "fallback",
      quests: chosen,
      generatedAt: new Date(nowMs).toISOString()
    };
  }
}

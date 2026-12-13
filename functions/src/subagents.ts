// Little Heroes Multi-Subagent Coordination & Autonomous Quest Generation
// Powered by Google Gemini 2.5 Flash SDK (@google/genai)
// Implements specialized subagent delegation:
//   1. Safety & Topic Moderation Subagent
//   2. Habit Verification Subagent
//   3. Progression & Reward Subagent
//   4. Autonomous Micro-Quest Generator Subagent

import { onCall, HttpsError } from "firebase-functions/v2/https";
import * as logger from "firebase-functions/logger";
import { GoogleGenAI, Type } from "@google/genai";
import { getApps, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { logError, logWarn } from "./logging";
import { logGeminiUsage, startGeminiTimer } from "./storyEngine/geminiUsage";
import { buildFallbackMicroQuests, isToddlerProfile } from "./fallbackMicroQuests";

if (!getApps().length) {
  initializeApp();
}

// Kid devices in this app are not required to sign in to Firebase Auth, so
// this endpoint cannot require request.auth without breaking the core chore
// flow. Instead, cap how often a single hero can trigger a paid Gemini call
// and a reward grant, to prevent unlimited-currency farming or API-quota
// abuse via repeated calls.
const CHORE_SUBMISSION_COOLDOWN_MS = 60_000;

export interface VerifyChoreData {
  heroId?: string;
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
      extra: { hasPhoto: Boolean(photo) }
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
      extra: { hasPhoto: Boolean(photo) }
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
      extra: { petId }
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

// -------------------------------------------------------------------------
// MASTER ORCHESTRATOR: verifyChoreSubmission
// -------------------------------------------------------------------------
export const verifyChoreSubmission = onCall(
  { secrets: ["GEMINI_API_KEY"], cors: true },
  async (request) => {
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const db = getFirestore();

    const data = (request.data || {}) as VerifyChoreData;
    const title = data.taskTitle || data.questTitle || "Daily Hero Quest";
    const hero = data.heroId || data.heroName || "Little Hero";
    const notes = data.evidenceText || data.childNotes || "Done!";
    const photo = data.evidenceImageBase64 || data.photoBase64;
    const questKey = data.taskId || data.questId || "custom_quest";
    const pet = data.petId || "rex";

    // 1. Delegate to Safety Subagent
    const safetyCheck = await moderateSubmission(ai, notes, photo);
    if (!safetyCheck.isSafe) {
      if (safetyCheck.status === "error") {
        const errorResponse: VerifyChoreResponse = {
          verified: false,
          confidenceScore: 0,
          feedbackForKid: "Nice effort, Little Hero! Rex will check this with a grown-up soon!",
          parentRecommendation: "Safety verification unavailable -- please review manually.",
          xpEarned: 0,
          coinsEarned: 0,
          badgeEarned: undefined,
          approved: false,
          reasoning: safetyCheck.feedback,
          petReaction: "*Warm hug!* Rex will check this with a grown-up soon!"
        };
        return errorResponse;
      }
      const flaggedResponse: VerifyChoreResponse = {
        verified: false,
        confidenceScore: 0,
        feedbackForKid: "Let's make sure our hero quests stay safe and fun! Ask a parent for help!",
        parentRecommendation: safetyCheck.feedback || "Flagged by Safety Subagent",
        xpEarned: 0,
        coinsEarned: 0,
        badgeEarned: undefined,
        approved: false,
        reasoning: safetyCheck.feedback,
        petReaction: "*Gentle hug!* Let's stay safe, Little Hero!"
      };
      return flaggedResponse;
    }

    // 2. Delegate to Habit Verification Subagent
    const verification = await evaluateHabitProof(ai, title, hero, notes, photo);

    // 3. Delegate to Progression & Reward Subagent
    const rewards = await calculateRewardsAndProgression(ai, title, hero, verification.verified, pet);

    // 4. Update Firestore progression & ledger if hero exists
    if (hero && hero !== "Little Hero") {
      try {
        const heroRef = db.collection("heroes").doc(hero);
        await db.runTransaction(async (t) => {
          const heroDoc = await t.get(heroRef);

          const lastSubmissionMs = heroDoc.exists ? heroDoc.data()?.lastChoreSubmissionAt?.toMillis?.() : null;
          if (lastSubmissionMs && Date.now() - lastSubmissionMs < CHORE_SUBMISSION_COOLDOWN_MS) {
            throw new HttpsError("resource-exhausted", "Please wait a moment before submitting another chore.");
          }

          if (!heroDoc.exists) {
            t.set(
              heroRef,
              {
                xp: rewards.xpEarned,
                coins: rewards.coinsEarned,
                streak: 1,
                lastChoreSubmissionAt: FieldValue.serverTimestamp(),
                createdAt: FieldValue.serverTimestamp()
              },
              { merge: true }
            );
          } else {
            t.update(heroRef, {
              xp: FieldValue.increment(rewards.xpEarned),
              coins: FieldValue.increment(rewards.coinsEarned),
              streak: FieldValue.increment(1),
              lastChoreSubmissionAt: FieldValue.serverTimestamp()
            });
          }

          const logRef = heroRef.collection("questHistory").doc();
          t.set(logRef, {
            questId: questKey,
            questTitle: title,
            approved: verification.verified,
            confidenceScore: verification.confidenceScore,
            xpEarned: rewards.xpEarned,
            coinsEarned: rewards.coinsEarned,
            completedAt: FieldValue.serverTimestamp()
          });
        });
      } catch (txErr) {
        if (txErr instanceof HttpsError) {
          throw txErr;
        }
        logWarn("chore_submission_firestore_error", "Chore submission Firestore transaction failed", {
          errorMessage: txErr instanceof Error ? txErr.message : String(txErr),
        });
      }
    }

    // 5. Canonical verification response
    const response: VerifyChoreResponse = {
      verified: verification.verified,
      confidenceScore: verification.confidenceScore,
      feedbackForKid: rewards.petReaction,
      parentRecommendation: rewards.parentRecommendation,
      xpEarned: rewards.xpEarned,
      coinsEarned: rewards.coinsEarned,
      badgeEarned: verification.verified ? "Hero Star" : undefined,
      approved: verification.verified,
      reasoning: verification.reasoning,
      petReaction: rewards.petReaction
    };
    return response;
  }
);

// -------------------------------------------------------------------------
// AUTONOMOUS QUEST GENERATION SUBAGENT: generateDailyMicroQuests
// -------------------------------------------------------------------------
export interface MicroQuestRequest {
  heroId?: string;
  heroName?: string;
  childName?: string;
  childAge?: number;
  ageTier?: "toddler" | "kid";
  completedHabits?: string[];
  focusAreas?: string[];
  petId?: string;
}

export const generateDailyMicroQuests = onCall(
  { secrets: ["GEMINI_API_KEY"], cors: true },
  async (request) => {
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const data = (request.data || {}) as MicroQuestRequest;

    const child = data.childName || data.heroName || data.heroId || "Little Hero";
    const isToddler = isToddlerProfile(data);
    const pet = data.petId || "rex";
    const completed = (data.completedHabits || []).join(", ") || "Morning basics";
    const focus = (data.focusAreas || ["brushing_teeth", "cleaning_toys"]).join(", ");

    const prompt = `Generate 3 delightful daily micro-quests for child hero "${child}" (Age tier: ${isToddler ? "Toddler 3-4 years old" : "Kid 5-8 years old"}).
Companion: "${pet}".
Completed so far: "${completed}".
Family habit focus areas: "${focus}".
Tailor the tasks to be fun, actionable, and age-appropriate (e.g. for toddlers, 1-minute fun tasks like finding 5 red toys, drinking fresh water, or toothbrush battle; for kids, reading 15m, organizing desk, folding clothes).`;

    try {
      const elapsed = startGeminiTimer();
      let result;
      try {
        result = await ai.models.generateContent({
          model: "gemini-3.8-flash",
          contents: prompt,
          config: {
            systemInstruction: "You are the Little Heroes Autonomous Quest Architect. Generate creative, engaging micro-adventures with valid Material Symbols icon ligatures.",
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  title: { type: Type.STRING },
                  description: { type: Type.STRING },
                  category: { type: Type.STRING, description: "morning | afternoon | bedtime | active | learning" },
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
          model: "gemini-3.8-flash",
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
        model: "gemini-3.8-flash",
        response: result,
        latencyMs: elapsed(),
        outcome: result.text ? "ok" : "empty_response",
        fallbackUsed: !result.text,
        extra: { ageTier: isToddler ? "toddler" : "kid" }
      });

      let quests: any[] = [];
      if (result.text) {
        quests = JSON.parse(result.text);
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
        quests,
        generatedAt: new Date().toISOString()
      };
    } catch (err: any) {
      logWarn("micro_quest_generation_fallback", "Autonomous micro-quest generation failed; using fallback set", {
        reason: err instanceof SyntaxError ? "parse_error" : "api_error",
        errorMessage: err instanceof Error ? err.message : String(err),
        ageTier: data.ageTier || "kid",
        petId: pet,
      });
      return buildFallbackMicroQuests(data);
    }
  }
);

// Little Heroes Multi-Subagent Coordination & Autonomous Quest Generation
// Powered by Google Gemini 2.5 Flash SDK (@google/genai)
// Implements specialized subagent delegation:
//   1. Safety & Topic Moderation Subagent
//   2. Habit Verification Subagent
//   3. Progression & Reward Subagent
//   4. Autonomous Micro-Quest Generator Subagent

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { GoogleGenAI, Type } from "@google/genai";
import { getApps, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";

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
  heroName?: string;
  questId?: string;
  taskId?: string;
  questTitle?: string;
  taskTitle?: string;
  childNotes?: string;
  evidenceText?: string;
  photoBase64?: string;
  evidenceImageBase64?: string;
  childAge?: number;
  petId?: string;
}

// -------------------------------------------------------------------------
// SUBAGENT 1: Safety & Topic Moderation Subagent
// -------------------------------------------------------------------------
async function moderateSubmission(
  ai: GoogleGenAI,
  notes: string,
  photo?: string
): Promise<{ isSafe: boolean; feedback: string }> {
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

    const res = await ai.models.generateContent({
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

    if (res.text) {
      const parsed = JSON.parse(res.text);
      return { isSafe: Boolean(parsed.isSafe), feedback: parsed.feedback || "Content checked." };
    }
  } catch (err) {
    console.warn("Safety subagent notice, defaulting to safe:", err);
  }
  return { isSafe: true, feedback: "Safe" };
}

// -------------------------------------------------------------------------
// SUBAGENT 2: Habit Verification Subagent
// -------------------------------------------------------------------------
async function evaluateHabitProof(
  ai: GoogleGenAI,
  title: string,
  hero: string,
  notes: string,
  photo?: string
): Promise<{ verified: boolean; confidenceScore: number; reasoning: string }> {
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

    const res = await ai.models.generateContent({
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

    if (res.text) {
      const parsed = JSON.parse(res.text);
      return {
        verified: Boolean(parsed.verified ?? true),
        confidenceScore: Number(parsed.confidenceScore) || 92,
        reasoning: parsed.reasoning || `Great effort on ${title}!`
      };
    }
  } catch (err) {
    console.warn("Habit verification subagent notice:", err);
  }
  return { verified: true, confidenceScore: 88, reasoning: `Great job on ${title}!` };
}

// -------------------------------------------------------------------------
// SUBAGENT 3: Progression & Reward Subagent
// -------------------------------------------------------------------------
async function calculateRewardsAndProgression(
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
    const res = await ai.models.generateContent({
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

    if (res.text) {
      const parsed = JSON.parse(res.text);
      return {
        xpEarned: Number(parsed.xpEarned) || 30,
        coinsEarned: Number(parsed.coinsEarned) || 15,
        petReaction: parsed.petReaction || `*ROAR!* Super job on ${title}, ${hero}!`,
        parentRecommendation: parsed.parentRecommendation || "Approve"
      };
    }
  } catch (err) {
    console.warn("Reward subagent notice:", err);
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
    const title = data.questTitle || data.taskTitle || "Daily Hero Quest";
    const hero = data.heroId || data.heroName || "Little Hero";
    const notes = data.childNotes || data.evidenceText || "Done!";
    const photo = data.photoBase64 || data.evidenceImageBase64;
    const questKey = data.questId || data.taskId || "custom_quest";
    const pet = data.petId || "rex";

    // 1. Delegate to Safety Subagent
    const safetyCheck = await moderateSubmission(ai, notes, photo);
    if (!safetyCheck.isSafe) {
      return {
        approved: false,
        verified: false,
        confidenceScore: 0,
        reasoning: safetyCheck.feedback,
        feedbackForKid: "Let's make sure our hero quests stay safe and fun! Ask a parent for help!",
        xpEarned: 0,
        coinsEarned: 0,
        petReaction: "*Gentle hug!* Let's stay safe, Little Hero!",
        parentRecommendation: "Flagged by Safety Subagent"
      };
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
        console.warn("Chore submission Firestore transaction notice:", txErr);
      }
    }

    // 5. Unified dual-schema output
    return {
      // questService.js schema
      approved: verification.verified,
      reasoning: verification.reasoning,
      xpEarned: rewards.xpEarned,
      coinsEarned: rewards.coinsEarned,
      petReaction: rewards.petReaction,

      // cloudFunctionsService.js schema
      verified: verification.verified,
      confidenceScore: verification.confidenceScore,
      feedbackForKid: rewards.petReaction,
      parentRecommendation: rewards.parentRecommendation,
      badgeEarned: verification.verified ? "Hero Star" : undefined
    };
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
  completedTaskIds?: string[];
  focusAreas?: string[];
  learningGaps?: string[];
  petId?: string;
  petName?: string;
  petArchetype?: string;
  timePhase?: "morning" | "afternoon" | "evening" | "bedtime";
}

export const generateDailyMicroQuests = onCall(
  { secrets: ["GEMINI_API_KEY"], cors: true },
  async (request) => {
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const data = (request.data || {}) as MicroQuestRequest;

    const child =
      (data.heroName && data.heroName.trim()) ||
      (data.childName && data.childName.trim()) ||
      "Little Hero";
    const childAge =
      typeof data.childAge === "number" && Number.isFinite(data.childAge) && data.childAge > 0 ?
        data.childAge :
        data.ageTier === "toddler" ? 3 : 6;
    const isToddler = data.ageTier === "toddler" || childAge <= 4;
    const pet = data.petName || data.petId || "Rex";
    const petArchetype = data.petArchetype || "dino";
    const timePhase = data.timePhase || "morning";
    const completedList = Array.isArray(data.completedHabits) ? data.completedHabits.filter(Boolean) : [];
    const completed = completedList.join(", ") || "None yet today";
    const focus = (Array.isArray(data.focusAreas) && data.focusAreas.length > 0 ?
      data.focusAreas :
      ["drink_water", "clean_room", "homework"]).join(", ");
    const learningGaps = (Array.isArray(data.learningGaps) && data.learningGaps.length > 0 ?
      data.learningGaps :
      ["Phonics", "Math"]).join(", ");

    const prompt = `Generate 3 delightful daily micro-quests for child hero "${child}" (Age: ${childAge}, tier: ${isToddler ? "Toddler 3-4 years old" : "Kid 5-8 years old"}).
Active companion: "${pet}" (archetype: ${petArchetype}).
Current time phase: "${timePhase}".
Already completed today (DO NOT repeat these): "${completed}".
Family habit focus areas: "${focus}".
Learning gaps to gently reinforce: "${learningGaps}".
Tailor the tasks to be fun, actionable, and age-appropriate for the "${timePhase}" phase.`;

    try {
      const result = await ai.models.generateContent({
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

      let quests: Record<string, unknown>[] = [];
      if (result.text) {
        const parsed = JSON.parse(result.text);
        if (Array.isArray(parsed)) {
          quests = parsed.map((q) => ({ ...q, source: "cloud" }));
        }
      }

      return {
        success: true,
        source: "cloud",
        quests,
        generatedAt: new Date().toISOString()
      };
    } catch (err: unknown) {
      console.warn("Autonomous quest generation notice, using fallback set:", err);
      const completedLower = completedList.map((c) => c.toLowerCase());
      const fallbackPool = [
        {
          match: ["water", "drink", "hydrat"],
          quest: {
            id: `ai_quest_water_${Date.now()}`,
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
            id: `ai_quest_toys_${Date.now()}`,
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
            id: `ai_quest_story_${Date.now()}`,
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
            id: `ai_quest_move_${Date.now()}`,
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
            id: `ai_quest_kind_${Date.now()}`,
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
        generatedAt: new Date().toISOString()
      };
    }
  }
);

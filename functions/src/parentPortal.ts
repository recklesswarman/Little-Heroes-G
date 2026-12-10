// Parent Portal Insights & Controls Cloud Function powered by Google Gemini SDK (@google/genai)

import { onCall, HttpsError } from "firebase-functions/v2/https";
import * as logger from "firebase-functions/logger";
import { GoogleGenAI, Type } from "@google/genai";
import { getApps, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";

if (!getApps().length) {
  initializeApp();
}

export interface ParentSettings {
  companionEnabled: boolean;
  maxDailyTurns: number;
  bedtimeHour: number; // e.g. 20 for 8 PM
  restrictedTopics: string[];
  focusAreas: string[]; // e.g. ["homework", "cleaning"]
  tone: "gentle" | "energetic" | "focused";
}

export const updateCompanionSettings = onCall({ cors: true }, async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Only parents can update settings.");
  }

  const { heroId, settings } = (request.data || {}) as { heroId: string; settings: Partial<ParentSettings> };
  if (!heroId) {
    throw new HttpsError("invalid-argument", "Missing heroId.");
  }

  const db = getFirestore();
  // Verify caller has parental permission over this hero doc
  const heroRef = db.collection("heroes").doc(heroId);
  const heroSnap = await heroRef.get();

  if (!heroSnap.exists) {
    await heroRef.set({ parentUid: request.auth.uid, createdAt: FieldValue.serverTimestamp() }, { merge: true });
  } else if (heroSnap.data()?.parentUid && heroSnap.data()?.parentUid !== request.auth.uid) {
    throw new HttpsError("permission-denied", "Unauthorized parent account.");
  } else if (!heroSnap.data()?.parentUid) {
    await heroRef.set({ parentUid: request.auth.uid }, { merge: true });
  }

  await heroRef.collection("settings").doc("aiCompanion").set(settings, { merge: true });
  return { status: "success", updated: settings };
});

export interface ParentInsightsRequest {
  householdName?: string;
  heroes?: Array<{
    name: string;
    level: number;
    points: number;
    coins: number;
    streak: number;
    difficulty?: string;
  }>;
  completedHabitsCount?: number;
  pendingApprovalsCount?: number;
}

export const getParentInsights = onCall({ secrets: ["GEMINI_API_KEY"], cors: true }, async (request) => {
  // Every app device signs in (anonymously at least) before calling, so an unsigned caller is
  // not the app: refuse it instead of spending the family's Gemini key. The app falls back to
  // its local report when this call fails.
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Sign in to get parent insights.");
  }
  const raw = (request.data || {}) as ParentInsightsRequest;
  const data: ParentInsightsRequest = {
    ...raw,
    householdName: typeof raw.householdName === "string" ? raw.householdName.slice(0, 100) : undefined,
    heroes: Array.isArray(raw.heroes)
      ? raw.heroes.slice(0, 10).map((h) => ({ ...h, name: String(h?.name ?? "").slice(0, 40) }))
      : undefined,
  };

  const apiKey = process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY;
  const ai = new GoogleGenAI({ apiKey: apiKey || undefined });

  const household = data.householdName || "The Hero Family";
  const heroesSummary = data.heroes
    ? data.heroes.map((h) => `${h.name} (Level ${h.level}, ${h.points} ⭐ Points, ${h.coins} 🪙 Tokens, ${h.streak}-day streak)`).join("; ")
    : "Active heroes in household";

  const prompt = `You are an expert pediatric psychologist and positive reinforcement parenting advisor in Little Hero Adventures.
Analyze the following household progress:
Household: "${household}"
Children Overview: ${heroesSummary}
Total Completed Habits: ${data.completedHabitsCount ?? 5}
Pending Approvals: ${data.pendingApprovalsCount ?? 0}

Generate a concise, uplifting Parent Insight report in valid JSON:
{
  "executiveSummary": "Brief overview of family momentum",
  "praiseHighlights": ["Highlight 1", "Highlight 2"],
  "parentTips": ["Tip 1", "Tip 2"],
  "recommendedReward": "Suggested bonding activity or real-life reward"
}`;

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3.8-flash",
      contents: prompt,
      config: {
        systemInstruction: "You are an expert pediatric psychologist and positive parenting guide. Provide encouraging, constructive, actionable family habit insights in strict structured JSON.",
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            executiveSummary: {
              type: Type.STRING,
              description: "Brief overview of family momentum and positive reinforcement"
            },
            praiseHighlights: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: "Specific milestones or earnest efforts to praise the children for"
            },
            habitFocusAreas: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: "Gentle suggestions for habits or routines to focus on next"
            },
            parentTips: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: "Actionable positive parenting tips tailored to the family"
            },
            recommendedReward: {
              type: Type.STRING,
              description: "Real-world non-screen bonding activity or family reward"
            }
          },
          required: [
            "executiveSummary",
            "praiseHighlights",
            "habitFocusAreas",
            "parentTips",
            "recommendedReward"
          ]
        },
        maxOutputTokens: 500
      }
    });

    let insights: any = null;
    let degraded = false;
    try {
      insights = JSON.parse(response.text || "{}");
    } catch (parseErr) {
      degraded = true;
      logger.warn("Parent insights JSON parse failed; using static fallback", {
        event: "parent_insights_parse_fallback",
        reason: "parse_error",
        errorMessage: parseErr instanceof Error ? parseErr.message : String(parseErr),
        responseLength: typeof response.text === "string" ? response.text.length : 0
      });
      insights = {
        executiveSummary: "Your little heroes are building strong daily habits and demonstrating great consistency!",
        praiseHighlights: ["Consistent daily routine completion", "Great enthusiasm for learning quests"],
        habitFocusAreas: ["Gentle bedtime wind-down", "Staying hydrated throughout active play"],
        parentTips: ["Praise effort rather than perfection", "Celebrate small milestones together"],
        recommendedReward: "Family movie night or special park outing"
      };
    }

    return {
      household,
      insights,
      ...(degraded ? { degraded: true } : {}),
      generatedAt: new Date().toISOString()
    };
  } catch (error: any) {
    logger.error("Error in getParentInsights", {
      event: "parent_insights_error",
      errorMessage: error instanceof Error ? error.message : String(error)
    });
    throw new HttpsError("internal", error.message || "Failed to generate parent insights.");
  }
});

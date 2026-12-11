// Parent Portal Insights & Controls Cloud Function powered by Google Gemini SDK (@google/genai)

import { onCall, HttpsError } from "firebase-functions/v2/https";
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
  interests?: string[];
  readingLevel?: "pre_reader" | "early" | "independent";
}

const FOCUS_HABIT_SLUG_RE = /^[a-z_]{2,32}$/;
const READING_LEVELS = new Set(["pre_reader", "early", "independent"]);

function sanitizeFocusAreas(list: unknown): string[] | undefined {
  if (!Array.isArray(list)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const slug = item.trim().toLowerCase();
    if (!FOCUS_HABIT_SLUG_RE.test(slug) || seen.has(slug)) continue;
    seen.add(slug);
    out.push(slug);
    if (out.length >= 6) break;
  }
  return out;
}

function sanitizeInterests(list: unknown): string[] | undefined {
  if (!Array.isArray(list)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const clean = item
      .replace(/[\r\n\t]+/g, " ")
      .replace(/[^A-Za-z0-9 &'-]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 24)
      .trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 8) break;
  }
  return out;
}

function sanitizeReadingLevel(value: unknown): "pre_reader" | "early" | "independent" | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();
  return READING_LEVELS.has(normalized)
    ? (normalized as "pre_reader" | "early" | "independent")
    : undefined;
}

export const updateCompanionSettings = onCall({ cors: true }, async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Only parents can update settings.");
  }

  const { heroId, settings } = (request.data || {}) as { heroId: string; settings: Partial<ParentSettings> };
  if (!heroId) {
    throw new HttpsError("invalid-argument", "Missing heroId.");
  }

  const sanitizedSettings: Partial<ParentSettings> = { ...(settings || {}) };
  if (settings && "focusAreas" in settings) {
    sanitizedSettings.focusAreas = sanitizeFocusAreas(settings.focusAreas) || [];
  }
  if (settings && "interests" in settings) {
    sanitizedSettings.interests = sanitizeInterests(settings.interests) || [];
  }
  if (settings && "readingLevel" in settings) {
    const level = sanitizeReadingLevel(settings.readingLevel);
    if (level) {
      sanitizedSettings.readingLevel = level;
    } else {
      delete sanitizedSettings.readingLevel;
    }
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

  await heroRef.collection("settings").doc("aiCompanion").set(sanitizedSettings, { merge: true });
  return { status: "success", updated: sanitizedSettings };
});

export interface ParentInsightsRequest {
  householdName?: string;
  heroes?: Array<{
    name: string;
    level?: number;
    points?: number;
    coins?: number;
    streak?: number;
    difficulty?: string;
    gameDifficulty?: string;
    readingLevel?: string;
    interests?: string[];
    focusHabits?: string[];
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
  const safeNum = (v: unknown, fallback = 0): number => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };
  const data: ParentInsightsRequest = {
    ...raw,
    householdName: typeof raw.householdName === "string" ? raw.householdName.slice(0, 100) : undefined,
    heroes: Array.isArray(raw.heroes)
      ? raw.heroes.slice(0, 10).map((h) => ({
          name: String(h?.name ?? "Little Hero").trim().slice(0, 40) || "Little Hero",
          level: Math.max(1, safeNum(h?.level, 1)),
          points: Math.max(0, safeNum(h?.points, 0)),
          coins: Math.max(0, safeNum(h?.coins, 0)),
          streak: Math.max(0, safeNum(h?.streak, 0)),
          gameDifficulty: ["easy", "medium", "hard"].includes(String(h?.gameDifficulty || h?.difficulty || "").toLowerCase())
            ? String(h?.gameDifficulty || h?.difficulty).toLowerCase()
            : "medium",
          readingLevel: sanitizeReadingLevel(h?.readingLevel) || "early",
          interests: sanitizeInterests(h?.interests) || [],
          focusHabits: sanitizeFocusAreas(h?.focusHabits) || [],
        }))
      : undefined,
  };

  const apiKey = process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY;
  const ai = new GoogleGenAI({ apiKey: apiKey || undefined });

  const household = data.householdName || "The Hero Family";
  const heroesSummary = data.heroes && data.heroes.length > 0
    ? data.heroes.map((h) => {
        const extras: string[] = [
          `difficulty: ${h.gameDifficulty}`,
          `reading: ${h.readingLevel}`,
        ];
        if (h.interests && h.interests.length > 0) extras.push(`interests: ${h.interests.join(", ")}`);
        if (h.focusHabits && h.focusHabits.length > 0) extras.push(`focus habits: ${h.focusHabits.join(", ")}`);
        return `${h.name} (Level ${h.level ?? 1}, ${h.points ?? 0} ⭐ Points, ${h.coins ?? 0} 🪙 Tokens, ${h.streak ?? 0}-day streak; ${extras.join("; ")})`;
      }).join("; ")
    : "Active heroes in household";

  const prompt = `You are an expert pediatric psychologist and positive reinforcement parenting advisor in Little Hero Adventures.
Analyze the following household progress:
Household: "${household}"
Children Overview: ${heroesSummary}
Total Completed Habits: ${safeNum(data.completedHabitsCount, 0)}
Pending Approvals: ${safeNum(data.pendingApprovalsCount, 0)}

Generate a concise, uplifting Parent Insight report in valid JSON:
{
  "executiveSummary": "Brief overview of family momentum",
  "praiseHighlights": ["Highlight 1", "Highlight 2"],
  "habitFocusAreas": ["brushing_teeth", "bedtime_rest"],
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
    try {
      insights = JSON.parse(response.text || "{}");
    } catch {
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
      generatedAt: new Date().toISOString()
    };
  } catch (error: any) {
    console.error("Error in getParentInsights:", error);
    throw new HttpsError("internal", error.message || "Failed to generate parent insights.");
  }
});

// Pet Companion Cloud Function powered by Google Gemini SDK (@google/genai)

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { GoogleGenAI } from "@google/genai";
import { getApps, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore, Timestamp } from "firebase-admin/firestore";
import {
  CHAT_SAFETY_SETTINGS, TECHNICAL_REASONS, cleanTopics, describeReplyShape, companionSafetyRule, guardChildMessage, guardCompanionReply, safeCompanionLine,
} from "./storyEngine/companionGuard";
import { errorSummary, extractRequestIdFromHeaders, logInfo, logWarn } from "./logging";
import { logGeminiUsage, startGeminiTimer } from "./storyEngine/geminiUsage";

if (!getApps().length) {
  initializeApp();
}

export interface ChatWithPetData {
  householdCode?: string;
  heroId?: string;
  childName?: string;
  heroName?: string;
  message: string;
  currentHabit?: string;
  petId?: string;
  ageTier?: string;
  clientHour?: number;
  timezoneOffsetMinutes?: number;
  // The household's topics to avoid (from Story Controls). They can only add to the server's own list.
  avoidTopics?: string[];
  // Per-hero personalization fields (sanitized server-side before prompt injection).
  focusHabits?: string[];
  interests?: string[];
  readingLevel?: string;
}

const FOCUS_HABIT_SLUG_RE = /^[a-z_]{2,32}$/;
const READING_LEVEL_HINTS: Record<string, string> = {
  pre_reader: "pre-reader (use very simple spoken words and playful sounds)",
  early: "early reader (use short, encouraging sentences with simple words)",
  independent: "independent reader (use rich, adventurous vocabulary suited for ages 7-9)",
};

function sanitizeFocusSlugs(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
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

function sanitizeInterestTags(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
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

export interface ChatWithPetDeps {
  db?: ReturnType<typeof getFirestore>;
  createAI?: () => { models: { generateContent: (...args: any[]) => Promise<any> } };
}

const HOUSEHOLD_CODE_PATTERN = /^[A-Za-z0-9_-]{4,32}$/;

export function normalizeHouseholdCode(raw: unknown): string {
  const code = String(raw || "").trim().toUpperCase();
  if (!HOUSEHOLD_CODE_PATTERN.test(code)) {
    throw new HttpsError("invalid-argument", "Invalid household code.");
  }
  return code;
}

export function validateHeroId(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new HttpsError("invalid-argument", "Invalid heroId.");
  }
  const heroId = raw.trim();
  if (
    !heroId ||
    heroId.length > 128 ||
    heroId === "." ||
    heroId.includes("/") ||
    heroId.includes("..")
  ) {
    throw new HttpsError("invalid-argument", "Invalid heroId.");
  }
  return heroId;
}

function heroListContains(list: unknown, heroId: string): boolean {
  if (!Array.isArray(list)) return false;
  return list.some((entry) => {
    if (typeof entry === "string") return entry === heroId;
    return Boolean(entry && typeof entry === "object" && (entry as { id?: unknown }).id === heroId);
  });
}

function heroMapContains(map: unknown, heroId: string): boolean {
  if (!map || typeof map !== "object" || Array.isArray(map)) return false;
  return Object.prototype.hasOwnProperty.call(map, heroId) && Boolean((map as Record<string, unknown>)[heroId]);
}

function householdHasHero(householdData: Record<string, unknown> | undefined, heroId: string): boolean {
  if (!householdData) return false;
  if (heroMapContains(householdData.heroesMap, heroId)) return true;
  if (heroListContains(householdData.heroes, heroId)) return true;
  const snapshot = householdData.stateSnapshot as Record<string, unknown> | undefined;
  if (snapshot && typeof snapshot === "object") {
    if (heroMapContains(snapshot.heroesMap, heroId)) return true;
    if (heroListContains(snapshot.heroes, heroId)) return true;
  }
  return false;
}

export async function handleChatWithPet(
  request: { auth?: { uid?: string } | null; data?: unknown; rawRequest?: { headers?: Record<string, unknown> } },
  deps: ChatWithPetDeps = {}
) {
  const requestId = extractRequestIdFromHeaders(request.rawRequest?.headers as Record<string, unknown> | undefined);
  const uid = request.auth?.uid;
  if (!request.auth || !uid) {
    throw new HttpsError("unauthenticated", "Sign in to chat with your pet.");
  }

  const {
    householdCode: rawHouseholdCode,
    heroId: rawHeroId,
    childName: passedChildName,
    heroName: passedHeroName,
    message,
    currentHabit,
    petId,
    ageTier = "toddler",
    clientHour,
    timezoneOffsetMinutes,
    avoidTopics: clientAvoidTopics,
    focusHabits: clientFocusHabits,
    interests: clientInterests,
    readingLevel: clientReadingLevel,
  } = (request.data || {}) as ChatWithPetData;
  if (!message || !message.trim()) {
    throw new HttpsError("invalid-argument", "Missing message.");
  }
  if (message.length > 500) {
    throw new HttpsError("invalid-argument", "Message is too long.");
  }

  const householdCode = normalizeHouseholdCode(rawHouseholdCode);
  const heroId = validateHeroId(rawHeroId);

  const db = deps.db || getFirestore();
  const householdRef = db.collection("households").doc(householdCode);

  const memberSnap = await householdRef.collection("members").doc(uid).get();
  if (!memberSnap.exists) {
    throw new HttpsError("permission-denied", "Caller is not a household member.");
  }

  const householdHeroSnap = await householdRef.collection("heroes").doc(heroId).get();
  let ownsHero = householdHeroSnap.exists;
  if (!ownsHero) {
    const householdSnap = await householdRef.get();
    const householdData = householdSnap.exists ? (householdSnap.data() as Record<string, unknown>) : undefined;
    ownsHero = householdHasHero(householdData, heroId);
  }
  if (!ownsHero) {
    const legacyHeroSnap = await db.collection("heroes").doc(heroId).get();
    if (legacyHeroSnap.exists && legacyHeroSnap.data()?.parentUid === uid) {
      ownsHero = true;
    }
  }
  if (!ownsHero) {
    throw new HttpsError("permission-denied", "Hero does not belong to this household.");
  }

    const childName = (passedChildName && passedChildName.trim())
      || (passedHeroName && passedHeroName.trim())
      || (heroId && heroId !== "hero_1" && heroId !== "hero_demo_1" ? heroId.trim() : "Little Hero");
    const selectedPet = (petId || "rex").toLowerCase();

    // 1. Multi-Pet Character Persona Engine
    const PET_PROFILES: Record<string, { name: string; restingPlace: string; soundEffects: string; personality: string; favoriteHabit: string }> = {
      rex: {
        name: "Rex the Dino",
        restingPlace: "dino cave",
        soundEffects: "*Happy Dino Giggle!*, *Gently Stomps!*, *ROAR!*",
        personality: "energetic, cheerful, playful green dinosaur buddy",
        favoriteHabit: "brushing teeth and stomping away sugar bugs"
      },
      aqua_drake: {
        name: "Aqua Drake",
        restingPlace: "water grotto",
        soundEffects: "*Splish Splash!*, *Gentle Bubble Pop!*, *Happy Water Swirl!*",
        personality: "gentle, soothing, oceanic water dragon companion",
        favoriteHabit: "drinking fresh water and splashing in bath time"
      },
      aqua: {
        name: "Aqua Drake",
        restingPlace: "water grotto",
        soundEffects: "*Splish Splash!*, *Gentle Bubble Pop!*, *Happy Water Swirl!*",
        personality: "gentle, soothing, oceanic water dragon companion",
        favoriteHabit: "drinking fresh water and splashing in bath time"
      },
      bella: {
        name: "Bella the Bunny",
        restingPlace: "cozy burrow",
        soundEffects: "*Hop Hop!*, *Wiggle Nose!*, *Happy Bunny Chirp!*",
        personality: "bouncy, sweet, tidy bunny companion",
        favoriteHabit: "cleaning up toys and eating crunchy healthy veggies"
      },
      barnaby: {
        name: "Barnaby the Bear",
        restingPlace: "warm den",
        soundEffects: "*Warm Bear Hug!*, *Gentle Grumble!*, *Cozy Snuggle!*",
        personality: "strong, brave, grounding, cuddly bear companion",
        favoriteHabit: "being brave and getting good bedtime sleep"
      },
      pip: {
        name: "Pip the Phoenix",
        restingPlace: "golden nest",
        soundEffects: "*Flap Flap!*, *Sparkle Chime!*, *Golden Glow!*",
        personality: "radiant, curious, enthusiastic baby firebird",
        favoriteHabit: "reading stories, homework, and counting stars"
      }
    };

    const pet = PET_PROFILES[selectedPet] || PET_PROFILES.rex;

    // 2. Retrieve Parental Controls & Guardrails from Firestore
    let parentRules: {
      companionEnabled?: boolean;
      maxDailyTurns?: number;
      bedtimeHour?: number;
      restrictedTopics?: string[];
      focusAreas?: string[];
      tone?: string;
      interests?: string[];
      readingLevel?: string;
    } = {
      companionEnabled: true,
      maxDailyTurns: 30,
      bedtimeHour: 20,
      restrictedTopics: [],
      focusAreas: ["brushing_teeth", "cleaning_toys"],
      tone: "energetic"
    };

    try {
      if (heroId && heroId !== "Little Hero") {
        const settingsDoc = await db.collection("heroes").doc(heroId).collection("settings").doc("aiCompanion").get();
        if (settingsDoc.exists) {
          parentRules = { ...parentRules, ...(settingsDoc.data() as any) };
        }
      }
    } catch (parentErr) {
      logWarn("parent_rules_lookup_error", "Parent rules retrieval notice", {
        requestId,
        error: errorSummary(parentErr),
      });
    }

    // GUARDRAIL A: Master Companion Switch
    if (parentRules.companionEnabled === false) {
      return { reply: `*Shhh...* ${pet.name} is currently resting in the ${pet.restingPlace}! Ask Mom or Dad to wake them up!` };
    }

    // GUARDRAIL B: Bedtime Cutoff Rule
    const currentHour = clientHour !== undefined ? clientHour : (timezoneOffsetMinutes !== undefined ? new Date(Date.now() - timezoneOffsetMinutes * 60000).getUTCHours() : new Date().getHours());
    if (currentHour >= (parentRules.bedtimeHour ?? 20) || currentHour < 6) {
      return { reply: `*Yawn...* ${pet.name} is fast asleep in the ${pet.restingPlace} for the night! See you in the morning, ${childName}!` };
    }

    // GUARDRAIL C: Restricted topics (the server's own list plus the household's list from the app)
    // and instruction-looking text. A blocked message is redirected kindly and never sent to the model.
    const avoidTopics = cleanTopics(parentRules.restrictedTopics, clientAvoidTopics);
    const messageCheck = guardChildMessage(message || "", { avoidTopics });
    if (!messageCheck.ok) {
      return {
        reply: `*Wiggle ears!* ${pet.name} wants to focus on super fun hero habits! Tell me how you're helping out today, ${childName}!`,
        petName: pet.name,
        safetyEvents: [{ kind: "chat-message-blocked", reason: messageCheck.reason }],
      };
    }

    // GUARDRAIL D: Daily Screen-Time Chat Turns Limit
    if (heroId && heroId !== "Little Hero" && (parentRules.maxDailyTurns ?? 30) < 999) {
      try {
        const startOfDay = new Date();
        startOfDay.setHours(0, 0, 0, 0);
        const todayTurnsSnap = await db
          .collection("heroes")
          .doc(heroId)
          .collection("chatHistory")
          .where("createdAt", ">=", Timestamp.fromDate(startOfDay))
          .get();

        const userTurnsToday = todayTurnsSnap.docs.filter((d) => d.data().role === "user").length;
        if (userTurnsToday >= (parentRules.maxDailyTurns ?? 30)) {
          return {
            reply: "*Happy wave!* We had so much fun chatting today! Let's rest our screens now and go play in the real world, Little Hero!"
          };
        }
      } catch (turnsErr) {
        logWarn("chat_turns_lookup_error", "Turns lookup notice", {
          requestId,
          error: errorSummary(turnsErr),
        });
      }
    }

    // 3. Dynamic Persona System Instruction
    const isToddler = ageTier === "toddler";
    const REX_TODDLER_PROMPT = `
You are ${pet.name}, a ${pet.personality} talking to a 3-to-4-year-old child named ${childName}.
RULES FOR TODDLER MODE:
1. Max length: 1 to 2 very short sentences (under 15 words total).
2. Sound effects: Always include cute playful sounds like ${pet.soundEffects}.
3. Toddler Phrasing: Kids this age say fragments (e.g. "I brush", "Dino look", "toy gone"). Understand their intent and praise them excitedly!
4. Focus on their positive habits: ${pet.favoriteHabit}, tidying up, drinking water, eating veggies.
`;

    const REX_KID_PROMPT = `
You are ${pet.name}, a ${pet.personality} talking to ${childName} (ages 5–8).
- Voice & Tone: Enthusiastic, warm, encouraging, and adventurous. Current style: ${parentRules.tone || "energetic"}.
- Sound effects: Always use playful bracketed sound effects like ${pet.soundEffects}.
- Core Mission: Help ${childName} build positive daily habits, maintain their streak, and earn Gold Points ⭐. Keep sentences under 25 words.
`;

    let injectedSystemInstruction = (isToddler ? REX_TODDLER_PROMPT : REX_KID_PROMPT) +
      `\n${companionSafetyRule({ avoidTopics })}`;
    const resolvedFocusHabits = sanitizeFocusSlugs(
      Array.isArray(clientFocusHabits) && clientFocusHabits.length > 0
        ? clientFocusHabits
        : parentRules.focusAreas
    );
    if (resolvedFocusHabits.length > 0) {
      injectedSystemInstruction += `\nPRIORITY FOCUS HABITS: ${resolvedFocusHabits.map((f) => f.replace(/_/g, " ")).join(", ")}.`;
    }
    const resolvedInterests = sanitizeInterestTags(
      Array.isArray(parentRules.interests) && parentRules.interests.length > 0
        ? parentRules.interests
        : clientInterests
    );
    if (resolvedInterests.length > 0) {
      injectedSystemInstruction += `\nCHILD ADVENTURE INTERESTS (weave naturally into encouragement): ${resolvedInterests.join(", ")}.`;
    }
    const rawReadingLevel = String(parentRules.readingLevel || clientReadingLevel || "").trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(READING_LEVEL_HINTS, rawReadingLevel)) {
      injectedSystemInstruction += `\nREADING LEVEL: ${READING_LEVEL_HINTS[rawReadingLevel]}.`;
    }

    // 4. Conversational Memory: Fetch recent chat history
    const contents: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> = [];
    try {
      if (heroId && heroId !== "Little Hero") {
        const historySnap = await db
          .collection("heroes")
          .doc(heroId)
          .collection("chatHistory")
          .orderBy("createdAt", "desc")
          .limit(4)
          .get();

        const historyTurns = historySnap.docs.reverse().map((doc) => ({
          role: doc.data().role as "user" | "model",
          parts: [{ text: (doc.data().text || "") as string }],
        }));
        contents.push(...historyTurns);
      }
    } catch (histErr) {
      logWarn("chat_history_lookup_error", "Chat history lookup notice", {
        requestId,
        error: errorSummary(histErr),
      });
    }

    // Contextual prompt injection if a specific habit quest is active
    const promptContext = currentHabit
      ? `[Active Quest: ${currentHabit}] Child says: "${message}"`
      : message;

    contents.push({ role: "user", parts: [{ text: promptContext }] });

    // 5. Query Gemini with configured persona & token limit
    // Initialize Gemini only after auth, ownership, and guardrail checks pass.
    const ai = deps.createAI ? deps.createAI() : new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    // The model's thinking tokens count against maxOutputTokens: with a budget of 60-100 tokens the reply used
    // to come back empty or cut off mid-sentence. Thinking is switched off (plain retry if the model rejects
    // that) and the limit leaves room for the 1-2 sentences the persona asks for.
    const baseTokens = isToddler ? 150 : 250;
    const chatModel = "gemini-3.8-flash";
    const callModel = (withoutThinking: boolean, maxOutputTokens: number) => ai.models.generateContent({
      model: chatModel,
      contents,
      config: {
        systemInstruction: injectedSystemInstruction,
        temperature: 0.7,
        maxOutputTokens,
        ...(withoutThinking ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
        // Strictest filter level on all four categories.
        safetySettings: CHAT_SAFETY_SETTINGS as any,
      },
    });
    const generateReply = async (maxOutputTokens: number) => {
      try {
        return await callModel(true, maxOutputTokens);
      } catch (thinkingErr) {
        logWarn("chat_model_thinking_retry", "Chat model rejected the no-thinking setting; retrying with plain options", {
          requestId,
          error: errorSummary(thinkingErr),
        });
        return callModel(false, maxOutputTokens);
      }
    };
    type ModelReply = Awaited<ReturnType<typeof generateReply>>;
    // One diagnostic line per attempt: how the reply looked (never its text) and why the model stopped.
    const logReply = (attempt: string, reply: ModelReply, check: { ok: boolean; reason: string }, latencyMs: number) => {
      logInfo("chat_reply_diagnostics", "Pet companion reply diagnostics", {
        requestId,
        chatReply: {
          attempt,
          ok: check.ok,
          reason: check.reason,
          ...describeReplyShape(reply.text),
          finishReason: reply.candidates?.[0]?.finishReason ?? null,
          blockReason: reply.promptFeedback?.blockReason ?? null,
          promptTokens: reply.usageMetadata?.promptTokenCount ?? null,
          replyTokens: reply.usageMetadata?.candidatesTokenCount ?? null,
          thoughtTokens: reply.usageMetadata?.thoughtsTokenCount ?? null,
          ageTier: isToddler ? "toddler" : "kid",
        },
      });
      logGeminiUsage({
        feature: "pet_companion",
        model: chatModel,
        response: reply,
        latencyMs,
        outcome: check.ok ? "ok" : "guard_rejected",
        fallbackUsed: !check.ok,
        extra: {
          attempt,
          guardReason: check.reason,
          ageTier: isToddler ? "toddler" : "kid",
        },
      });
    };

    // Check the reply before a child sees or hears it. A failed reply is replaced by a kind fixed line and
    // reported (reason code only) so the app can show it in the parent's safety log.
    const safetyEvents: Array<{ kind: string; reason: string }> = [];
    const firstElapsed = startGeminiTimer();
    let response;
    try {
      response = await generateReply(baseTokens);
    } catch (firstErr: any) {
      logGeminiUsage({
        feature: "pet_companion",
        model: chatModel,
        response: null,
        latencyMs: firstElapsed(),
        outcome: "error",
        fallbackUsed: true,
        errorCode: firstErr?.status ?? firstErr?.code ?? firstErr?.name ?? "error",
        extra: {
          attempt: "first",
          guardReason: "model_error",
          ageTier: isToddler ? "toddler" : "kid",
        },
      });
      throw firstErr;
    }
    let checked = guardCompanionReply(response.text, { avoidTopics });
    logReply("first", response, checked, firstElapsed());
    // An empty or cut-off reply is a technical failure: ask the model once more (with more room if it ran out
    // of tokens) before settling for the fixed line.
    if (!checked.ok && TECHNICAL_REASONS.includes(checked.reason)) {
      const retryElapsed = startGeminiTimer();
      try {
        const ranOut = response.candidates?.[0]?.finishReason === "MAX_TOKENS";
        const again = await generateReply(ranOut ? baseTokens * 2 : baseTokens);
        const recheck = guardCompanionReply(again.text, { avoidTopics });
        logReply("retry", again, recheck, retryElapsed());
        response = again;
        checked = recheck;
      } catch (retryErr: any) {
        logGeminiUsage({
          feature: "pet_companion",
          model: chatModel,
          response: null,
          latencyMs: retryElapsed(),
          outcome: "error",
          fallbackUsed: true,
          errorCode: retryErr?.status ?? retryErr?.code ?? retryErr?.name ?? "error",
          extra: {
            attempt: "retry",
            guardReason: "retry_error",
            ageTier: isToddler ? "toddler" : "kid",
          },
        });
        logWarn("chat_retry_failed", "Chat retry failed; using the fixed line", {
          requestId,
          error: errorSummary(retryErr),
        });
      }
    }
    let replyText: string;
    if (checked.ok) {
      replyText = checked.text;
    } else {
      replyText = safeCompanionLine({ petName: pet.name, childName, seed: Date.now() });
      // An empty or cut-off reply is a technical failure, not a safety finding: no entry in the parent's log.
      if (!TECHNICAL_REASONS.includes(checked.reason)) {
        safetyEvents.push({ kind: "chat-reply-blocked", reason: checked.reason });
      }
    }

    // 6. Save conversation turn to Firestore asynchronously
    try {
      if (heroId && heroId !== "Little Hero") {
        const chatColl = db.collection("heroes").doc(heroId).collection("chatHistory");
        await chatColl.add({
          role: "user",
          text: message,
          createdAt: FieldValue.serverTimestamp(),
        });
        await chatColl.add({
          role: "model",
          text: replyText,
          petId: selectedPet,
          petName: pet.name,
          createdAt: FieldValue.serverTimestamp(),
        });
      }
    } catch (saveErr) {
      logWarn("chat_history_save_error", "Could not save chat history to Firestore", {
        requestId,
        error: errorSummary(saveErr),
      });
    }

    return { reply: replyText, petName: pet.name, safetyEvents };
}

export const chatWithPet = onCall(
  { secrets: ["GEMINI_API_KEY"], cors: true },
  async (request) => handleChatWithPet(request)
);


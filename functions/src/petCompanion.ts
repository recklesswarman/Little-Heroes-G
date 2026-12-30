// Pet Companion Cloud Function powered by Google Gemini SDK (@google/genai)

import { onCall, HttpsError } from "firebase-functions/v2/https";
import { GoogleGenAI } from "@google/genai";
import { getApps, initializeApp } from "firebase-admin/app";
import { DocumentReference, FieldValue, getFirestore, Timestamp } from "firebase-admin/firestore";
import {
  CHAT_SAFETY_SETTINGS, TECHNICAL_REASONS, cleanTopics, describeReplyShape, companionSafetyRule, guardChildMessage, guardCompanionReply, safeCompanionLine,
} from "./storyEngine/companionGuard";
import { resolvePetPersona } from "./petPersonas";
import { GEMMA_MODEL, gemmaClientOrOff, kidsAiSecrets, kidsUseGemma } from "./kidsAi";
import { errorSummary, extractRequestIdFromHeaders, getActiveTraceContext, logInfo, logSecurityEvent, logWarn, runCallableWithTrace } from "./logging";
import { logGeminiUsage, startGeminiTimer } from "./storyEngine/geminiUsage";
import { sanitizeFocusHabits, sanitizeInterests } from "./heroPersonalization";
import { normalizeHouseholdCode, validateHeroId } from "./heroValidators";

export { normalizeHouseholdCode, validateHeroId };

if (!getApps().length) {
  initializeApp();
}

export interface CustomPetData {
  name?: string;
  archetype?: string;
  backstory?: string;
  assignedHabit?: string;
  customVoiceLines?: string[];
}

export interface ChatWithPetData {
  householdCode?: string;
  heroId?: string;
  childName?: string;
  heroName?: string;
  message: string;
  currentHabit?: string;
  petId?: string;
  customPet?: CustomPetData;
  ageTier?: string;
  childAge?: number;
  clientHour?: number;
  clientMinute?: number;
  timezoneOffsetMinutes?: number;
  // The household's topics to avoid (from Story Controls). They can only add to the server's own list.
  avoidTopics?: string[];
  // Per-hero personalization fields (sanitized server-side before prompt injection).
  focusHabits?: string[];
  interests?: string[];
  readingLevel?: string;
}

const BEDTIME_CURFEW_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const BEDTIME_WAKE_MINUTES = 6 * 60; // 6:00 AM wake cutoff (matches client Screen Time curfew)

function isBedtimeActive(
  rules: { bedtimeCurfew?: unknown; bedtimeHour?: unknown },
  hour: number,
  minute: number
): boolean {
  let curfewMinutes: number | null = null;
  if (typeof rules.bedtimeCurfew === "string") {
    const trimmed = rules.bedtimeCurfew.trim();
    if (trimmed === "") return false;
    if (BEDTIME_CURFEW_RE.test(trimmed)) {
      const [ch, cm] = trimmed.split(":").map(Number);
      curfewMinutes = ch * 60 + cm;
    }
  }
  if (curfewMinutes === null) {
    const fallbackHour =
      typeof rules.bedtimeHour === "number" &&
      Number.isInteger(rules.bedtimeHour) &&
      rules.bedtimeHour >= 0 &&
      rules.bedtimeHour <= 23
        ? rules.bedtimeHour
        : 20;
    curfewMinutes = fallbackHour * 60;
  }
  const currentMinutes = hour * 60 + minute;
  return curfewMinutes >= BEDTIME_WAKE_MINUTES
    ? (currentMinutes >= curfewMinutes || currentMinutes < BEDTIME_WAKE_MINUTES)
    : (currentMinutes >= curfewMinutes && currentMinutes < BEDTIME_WAKE_MINUTES);
}

const READING_LEVEL_HINTS: Record<string, string> = {
  pre_reader: "pre-reader (use very simple spoken words and playful sounds)",
  early: "early reader (use short, encouraging sentences with simple words)",
  independent: "independent reader (use rich, adventurous vocabulary suited for ages 7-9)",
};

export function resolveAgeTier(ageTier?: unknown, childAge?: unknown): "toddler" | "kid" {
  if (typeof ageTier === "string") {
    const normalized = ageTier.trim().toLowerCase();
    if (normalized === "kid") return "kid";
    if (normalized === "toddler") return "toddler";
  }
  if (childAge !== undefined && childAge !== null && childAge !== "") {
    const numericAge = Number(childAge);
    if (Number.isFinite(numericAge)) {
      return numericAge >= 5 ? "kid" : "toddler";
    }
  }
  return "toddler";
}

export interface ChatWithPetDeps {
  db?: ReturnType<typeof getFirestore>;
  createAI?: () => { models: { generateContent: (...args: any[]) => Promise<any> } };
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

// The day the daily chat-turn limit counts, on the server's clock (Cloud Functions run in UTC),
// the same day the limit used before. Never the client's hour or offset: those could move a child
// into a fresh day.
export function dailyTurnsDayKey(nowMs: number): string {
  const d = new Date(nowMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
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
  const requestId =
    getActiveTraceContext()?.requestId ||
    extractRequestIdFromHeaders(request.rawRequest?.headers as Record<string, unknown> | undefined);
  const uid = request.auth?.uid;
  if (!request.auth || !uid) {
    logSecurityEvent({
      event: "auth_unauthenticated",
      errorCode: "unauthenticated",
      functionName: "chatWithPet",
      reason: "missing_auth",
      requestId,
    });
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
    customPet,
    ageTier,
    childAge,
    clientHour,
    clientMinute,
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
  const heroId = validateHeroId(rawHeroId, { allowDefaultSentinel: true });

  const db = deps.db || getFirestore();
  const householdRef = db.collection("households").doc(householdCode);

  const isTrackedHero = Boolean(heroId && heroId !== "Little Hero");
  let settingsErr: unknown = null;
  const settingsPromise = isTrackedHero
    ? db
        .collection("heroes")
        .doc(heroId)
        .collection("settings")
        .doc("aiCompanion")
        .get()
        .catch((err) => {
          settingsErr = err;
          return null;
        })
    : Promise.resolve(null);

  const [memberSnap, householdHeroSnap, settingsDoc] = await Promise.all([
    householdRef.collection("members").doc(uid).get(),
    householdRef.collection("heroes").doc(heroId).get(),
    settingsPromise,
  ]);
  if (!memberSnap.exists) {
    logSecurityEvent({
      event: "auth_denied",
      errorCode: "permission-denied",
      functionName: "chatWithPet",
      reason: "not_household_member",
      householdCode,
      uid,
      requestId,
    });
    throw new HttpsError("permission-denied", "Caller is not a household member.");
  }

  let ownsHero = householdHeroSnap.exists;
  if (!ownsHero) {
    const legacyHeroRef = db.collection("heroes").doc(heroId);
    const [householdSnap, legacyHeroSnap] = await Promise.all([
      typeof db.getAll === "function"
        ? db.getAll(householdRef, {
            fieldMask: ["heroes", "heroesMap", "stateSnapshot.heroes", "stateSnapshot.heroesMap"],
          }).then(([snap]) => snap)
        : householdRef.get(),
      legacyHeroRef.get(),
    ]);
    const householdData = householdSnap?.exists ? (householdSnap.data() as Record<string, unknown>) : undefined;
    ownsHero = householdHasHero(householdData, heroId) ||
      Boolean(legacyHeroSnap.exists && legacyHeroSnap.data()?.parentUid === uid);
  }
  if (!ownsHero) {
    logSecurityEvent({
      event: "auth_denied",
      errorCode: "permission-denied",
      functionName: "chatWithPet",
      reason: "hero_not_in_household",
      householdCode,
      uid,
      requestId,
    });
    throw new HttpsError("permission-denied", "Hero does not belong to this household.");
  }

    const childName = (passedChildName && passedChildName.trim())
      || (passedHeroName && passedHeroName.trim())
      || (heroId && heroId !== "hero_1" && heroId !== "hero_demo_1" ? heroId.trim() : "Little Hero");

    // 1. Multi-Pet Character Persona Engine (canonical 24-pet catalog + legacy aliases + sanitized custom pets)
    const pet = resolvePetPersona(petId, customPet);
    const canonicalPetId = pet.id;

    // 2. Retrieve Parental Controls & Guardrails from Firestore
    let parentRules: {
      companionEnabled?: boolean;
      maxDailyTurns?: number;
      bedtimeHour?: number;
      bedtimeCurfew?: string;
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

    if (settingsErr) {
      logWarn("parent_rules_lookup_error", "Parent rules retrieval notice", {
        requestId,
        error: errorSummary(settingsErr),
      });
    } else if (settingsDoc?.exists) {
      parentRules = { ...parentRules, ...(settingsDoc.data() as any) };
    }

    // GUARDRAIL A: Master Companion Switch
    if (parentRules.companionEnabled === false) {
      return { reply: `*Shhh...* ${pet.name} is currently resting in the ${pet.restingPlace}! Ask Mom or Dad to wake them up!` };
    }

    // GUARDRAIL B: Bedtime Cutoff Rule (minute-precision per-child curfew with household bedtimeHour fallback)
    const hasClientHour =
      typeof clientHour === "number" && Number.isInteger(clientHour) && clientHour >= 0 && clientHour <= 23;
    const hasClientMinute =
      typeof clientMinute === "number" && Number.isInteger(clientMinute) && clientMinute >= 0 && clientMinute <= 59;
    const hasValidOffset = typeof timezoneOffsetMinutes === "number" && Number.isFinite(timezoneOffsetMinutes);
    const fallbackDate = hasValidOffset ? new Date(Date.now() - timezoneOffsetMinutes * 60000) : new Date();
    const currentHour =
      hasClientHour && clientHour !== undefined ? clientHour
      : (hasValidOffset ? fallbackDate.getUTCHours() : fallbackDate.getHours());
    const currentMinute = hasClientMinute
      ? clientMinute
      : (hasClientHour ? 0 : (hasValidOffset ? fallbackDate.getUTCMinutes() : fallbackDate.getMinutes()));
    if (isBedtimeActive(parentRules, currentHour, currentMinute)) {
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

    let reservedTurnRef: DocumentReference | null = null;

    // GUARDRAIL D & Conversational Memory: reserve today's chat turn and fetch recent history in parallel.
    // The turn is reserved in a transaction on heroes/{heroId}/dailyUsage/{day} (server-only, like all
    // of heroes/**), so concurrent calls cannot all slip under the limit: each one reads and bumps the
    // counter atomically. If the model call then fails, the turn is given back.
    const contents: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> = [];
    if (isTrackedHero) {
      const chatColl = db.collection("heroes").doc(heroId).collection("chatHistory");
      const configuredTurns = Number(parentRules.maxDailyTurns ?? 30);
      const maxDailyTurns = Number.isFinite(configuredTurns) ? configuredTurns : 30;
      const usageRef = db.collection("heroes").doc(heroId).collection("dailyUsage").doc(dailyTurnsDayKey(Date.now()));

      const dailyTurnsPromise: Promise<"capped" | "reserved" | "unchecked"> = maxDailyTurns < 999
        ? Promise.resolve().then(() => db.runTransaction(async (tx) => {
            const usageSnap = await tx.get(usageRef);
            const used = usageSnap.exists ? Number(usageSnap.data()?.userTurns) || 0 : 0;
            if (used >= maxDailyTurns) return "capped" as const;
            tx.set(usageRef, { userTurns: used + 1, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
            return "reserved" as const;
          })).catch((turnsErr) => {
            logWarn("chat_turns_lookup_error", "Turns lookup notice", {
              requestId,
              error: errorSummary(turnsErr),
            });
            return "unchecked" as const;
          })
        : Promise.resolve("unchecked" as const);

      const historyPromise = chatColl
        .where("petId", "==", canonicalPetId)
        .orderBy("createdAt", "desc")
        .limit(4)
        .get()
        .then((historySnap) =>
          historySnap.docs.reverse().map((doc) => ({
            role: doc.data().role as "user" | "model",
            parts: [{ text: (doc.data().text || "") as string }],
          }))
        )
        .catch((histErr) => {
          logWarn("chat_history_lookup_error", "Chat history lookup notice", {
            requestId,
            error: errorSummary(histErr),
          });
          return [] as Array<{ role: "user" | "model"; parts: Array<{ text: string }> }>;
        });

      const [turnStatus, historyTurns] = await Promise.all([dailyTurnsPromise, historyPromise]);
      if (turnStatus === "reserved") reservedTurnRef = usageRef;
      if (turnStatus === "capped") {
        return {
          reply: "*Happy wave!* We had so much fun chatting today! Let's rest our screens now and go play in the real world, Little Hero!"
        };
      }
      contents.push(...historyTurns);
    }

    // 3. Dynamic Persona System Instruction
    const effectiveAgeTier = resolveAgeTier(ageTier, childAge);
    const isToddler = effectiveAgeTier === "toddler";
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
    const resolvedFocusHabits = sanitizeFocusHabits(
      Array.isArray(clientFocusHabits) && clientFocusHabits.length > 0
        ? clientFocusHabits
        : parentRules.focusAreas
    );
    if (resolvedFocusHabits.length > 0) {
      injectedSystemInstruction += `\nPRIORITY FOCUS HABITS: ${resolvedFocusHabits.map((f) => f.replace(/_/g, " ")).join(", ")}.`;
    }
    const resolvedInterests = sanitizeInterests(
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

    // 4. Contextual prompt injection if a specific habit quest is active
    const promptContext = currentHabit
      ? `[Active Quest: ${currentHabit}] Child says: "${message}"`
      : message;

    contents.push({ role: "user", parts: [{ text: promptContext }] });

    // 5. Query Gemini with configured persona & token limit
    // Initialize Gemini only after auth, ownership, and guardrail checks pass.
    const useGemma = kidsUseGemma();
    const ai = deps.createAI
      ? deps.createAI()
      : useGemma ? gemmaClientOrOff() : new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    if (useGemma && canonicalPetId === "1") injectedSystemInstruction += "\nYou are Rex, a friendly little dinosaur.";
    // The model's thinking tokens count against maxOutputTokens: with a budget of 60-100 tokens the reply used
    // to come back empty or cut off mid-sentence. Thinking is switched off (plain retry if the model rejects
    // that) and the limit leaves room for the 1-2 sentences the persona asks for.
    const baseTokens = isToddler ? 150 : 250;
    const chatModel = useGemma ? GEMMA_MODEL : "gemini-3.8-flash";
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
      // Gemma has no thinking to switch off, and a second try would only spend the day's texts.
      if (useGemma) return callModel(false, maxOutputTokens);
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
    let response: ModelReply;
    try {
      response = await generateReply(baseTokens);
    } catch (modelErr: any) {
      logGeminiUsage({
        feature: "pet_companion",
        model: chatModel,
        response: null,
        latencyMs: firstElapsed(),
        outcome: "error",
        fallbackUsed: true,
        errorCode: modelErr?.status ?? modelErr?.code ?? modelErr?.name ?? "error",
        extra: {
          attempt: "first",
          guardReason: "model_error",
          ageTier: isToddler ? "toddler" : "kid",
        },
      });
      // No reply reached the child: give the reserved turn back so a failed call does not use one up.
      const turnRef = reservedTurnRef as DocumentReference | null;
      if (turnRef) {
        await db.runTransaction(async (tx) => {
          const usageSnap = await tx.get(turnRef);
          const used = usageSnap.exists ? Number(usageSnap.data()?.userTurns) || 0 : 0;
          if (used > 0) tx.set(turnRef, { userTurns: used - 1, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        }).catch((refundErr) => {
          logWarn("chat_turn_refund_error", "Could not give back the reserved chat turn", {
            requestId,
            error: errorSummary(refundErr),
          });
        });
      }
      // Gemma resting (the day's texts used up, or out of reach): the child gets a kind line, not an error.
      if (useGemma) {
        return { reply: safeCompanionLine({ petName: pet.name, childName, seed: Date.now() }), petName: pet.name, safetyEvents };
      }
      throw modelErr;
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

    // 6. Save conversation turn to Firestore in a single batch with monotonic timestamps
    try {
      if (isTrackedHero) {
        const chatColl = db.collection("heroes").doc(heroId).collection("chatHistory");
        const nowMs = Date.now();
        const batch = db.batch();
        batch.set(chatColl.doc(), {
          role: "user",
          text: message,
          petId: canonicalPetId,
          createdAt: Timestamp.fromMillis(nowMs),
        });
        batch.set(chatColl.doc(), {
          role: "model",
          text: replyText,
          petId: canonicalPetId,
          petName: pet.name,
          createdAt: Timestamp.fromMillis(nowMs + 1),
        });
        await batch.commit();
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
  { secrets: kidsAiSecrets(), cors: true },
  async (request) => runCallableWithTrace(request, (_traceCtx, cleanData) => handleChatWithPet({
    ...request,
    data: cleanData,
  }), "chatWithPet")
);


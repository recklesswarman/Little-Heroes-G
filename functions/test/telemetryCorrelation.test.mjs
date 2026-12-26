import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const loggerMod = require("firebase-functions/logger");
const {
  createStoryLogger,
  runWithTraceContext,
  SERVICE_NAME,
} = require("../lib/logging.js");
const {
  logGeminiUsage,
  getDefaultGeminiUsageLogFn,
} = require("../lib/storyEngine/geminiUsage.js");
const { makeGeminiGenerate } = require("../lib/storyEngine/gemini.js");
const { checkPictureWithGemini } = require("../lib/storyEngine/pictureQualityCheck.js");

async function captureFunctionsLogs(fn) {
  const entries = [];
  const origInfo = loggerMod.info;
  const origWarn = loggerMod.warn;
  const origError = loggerMod.error;
  loggerMod.info = (msg, payload) => entries.push({ level: "INFO", msg, payload });
  loggerMod.warn = (msg, payload) => entries.push({ level: "WARNING", msg, payload });
  loggerMod.error = (msg, payload) => entries.push({ level: "ERROR", msg, payload });
  try {
    await fn();
  } finally {
    loggerMod.info = origInfo;
    loggerMod.warn = origWarn;
    loggerMod.error = origError;
  }
  return entries;
}

describe("Cloud Functions default telemetry sink and storyLogger correlation", () => {
  const sampleCtx = {
    traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
    spanId: "00f067aa0ba902b7",
    traceFlags: "01",
    traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    requestId: "req-fn-telemetry-1",
    gcpTrace: "projects/little-heroes-quest-8842/traces/4bf92f3577b34da6a3ce929d0e0e4736",
  };

  it("registers default geminiUsage sink that inherits AsyncLocalStorage trace context on success and error paths with redaction", async () => {
    assert.equal(typeof getDefaultGeminiUsageLogFn(), "function");

    const entries = await captureFunctionsLogs(() => {
      runWithTraceContext(sampleCtx, () => {
        logGeminiUsage({
          feature: "subagent_micro_quests",
          model: "gemini-3.7-flash",
          response: {
            usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 25, totalTokenCount: 65 },
            candidates: [{ finishReason: "STOP" }],
          },
          latencyMs: 52,
          outcome: "ok",
          extra: { prompt: "hidden-prompt", householdCode: "HERO-1234" },
        });
        logGeminiUsage({
          feature: "pet_companion",
          model: "gemini-3.7-flash",
          response: null,
          latencyMs: 91,
          outcome: "error",
          fallbackUsed: true,
          errorCode: "503",
          extra: { apiKey: "secret-key" },
        });
      });
    });

    assert.equal(entries.length, 2);
    const [okLog, errLog] = entries;

    assert.equal(okLog.level, "INFO");
    assert.equal(okLog.payload.service, SERVICE_NAME);
    assert.equal(okLog.payload.event, "gemini_usage");
    assert.equal(okLog.payload.feature, "subagent_micro_quests");
    assert.equal(okLog.payload.requestId, sampleCtx.requestId);
    assert.equal(okLog.payload.traceId, sampleCtx.traceId);
    assert.equal(okLog.payload.spanId, sampleCtx.spanId);
    assert.equal(okLog.payload["logging.googleapis.com/trace"], sampleCtx.gcpTrace);
    assert.equal(okLog.payload.prompt, "[REDACTED]");
    assert.match(okLog.payload.householdCode, /^hh_[0-9a-f]{10}$/);

    assert.equal(errLog.level, "WARNING");
    assert.equal(errLog.payload.service, SERVICE_NAME);
    assert.equal(errLog.payload.event, "gemini_usage");
    assert.equal(errLog.payload.feature, "pet_companion");
    assert.equal(errLog.payload.requestId, sampleCtx.requestId);
    assert.equal(errLog.payload.traceId, sampleCtx.traceId);
    assert.equal(errLog.payload.spanId, sampleCtx.spanId);
    assert.equal(errLog.payload["logging.googleapis.com/trace"], sampleCtx.gcpTrace);
    assert.equal(errLog.payload.errorCode, "503");
    assert.equal(errLog.payload.apiKey, "[REDACTED]");
  });

  it("createStoryLogger exposes info/warn/error and correlates voiceApi bedtime-story and picture-check telemetry", async () => {
    const storyLogger = createStoryLogger(sampleCtx.requestId);
    assert.equal(typeof storyLogger.info, "function");
    assert.equal(typeof storyLogger.warn, "function");
    assert.equal(typeof storyLogger.error, "function");

    const consoleCalls = [];
    const origConsoleLog = console.log;
    console.log = (...args) => consoleCalls.push(args.join(" "));

    try {
      const entries = await captureFunctionsLogs(async () => {
        await runWithTraceContext(sampleCtx, async () => {
          const generateOk = makeGeminiGenerate(
            {
              models: {
                generateContent: async () => ({
                  text: "Once upon a starlit hill...",
                  usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 80, totalTokenCount: 180 },
                  candidates: [{ finishReason: "STOP" }],
                }),
              },
            },
            { model: "gemini-3.7-flash", feature: "bedtime_story", logger: storyLogger }
          );
          await generateOk("Tell a story", { json: false });

          const generateErr = makeGeminiGenerate(
            {
              models: {
                generateContent: async () => {
                  const err = new Error("upstream unavailable");
                  err.status = 503;
                  throw err;
                },
              },
            },
            { model: "gemini-3.7-flash", feature: "bedtime_story", logger: storyLogger }
          );
          await assert.rejects(() => generateErr("Tell a story", { json: false }));

          const tinyPng = "data:image/png;base64," + Buffer.from("img").toString("base64");
          await checkPictureWithGemini(
            {
              models: {
                generateContent: async () => ({
                  text: "{\"characters\":2,\"standingFacingViewer\":false,\"hasLettering\":false,\"hasPinkOrPurple\":false,\"petColour\":\"green\",\"hasAnimal\":true}",
                  usageMetadata: { promptTokenCount: 60, candidatesTokenCount: 20, totalTokenCount: 80 },
                  candidates: [{ finishReason: "STOP" }],
                }),
              },
            },
            tinyPng,
            { logger: storyLogger }
          );
        });
      });

      assert.equal(consoleCalls.length, 0, "voiceApi bedtime-story and picture-check must not fall back to console.log");
      const usageEntries = entries.filter((e) => e.payload?.event === "gemini_usage");
      assert.ok(usageEntries.length >= 3, "expected usage entries for bedtime_story ok, error, and picture_pose_check");

      for (const entry of usageEntries) {
        assert.equal(entry.payload.service, SERVICE_NAME);
        assert.equal(entry.payload.requestId, sampleCtx.requestId);
        assert.equal(entry.payload.traceId, sampleCtx.traceId);
        assert.equal(entry.payload.spanId, sampleCtx.spanId);
        assert.equal(entry.payload["logging.googleapis.com/trace"], sampleCtx.gcpTrace);
      }

      assert.ok(usageEntries.some((e) => e.payload.feature === "bedtime_story" && e.payload.outcome === "ok"));
      assert.ok(usageEntries.some((e) => e.payload.feature === "bedtime_story" && e.payload.outcome === "error"));
      assert.ok(usageEntries.some((e) => e.payload.feature === "picture_pose_check" && e.payload.outcome === "ok"));
    } finally {
      console.log = origConsoleLog;
    }
  });
});

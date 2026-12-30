// KIDS_TEXT_AI=gemma in the functions: off unless set, and never another model when Gemma can't answer.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { kidsUseGemma, kidsAiSecrets, gemmaClient, gemmaClientOrOff } = require("../lib/kidsAi.js");

test("off unless set, and the Worker's secret is only asked for then", () => {
  assert.equal(kidsUseGemma({}), false);
  assert.deepEqual(kidsAiSecrets({}), ["GEMINI_API_KEY"]);
  assert.equal(kidsUseGemma({ KIDS_TEXT_AI: " Gemma " }), true);
  assert.deepEqual(kidsAiSecrets({ KIDS_TEXT_AI: "gemma" }), ["GEMINI_API_KEY", "TEXT_API_SECRET"]);
});

test("without the secret every call says text is off", async () => {
  delete process.env.TEXT_API_SECRET;
  assert.equal(gemmaClient(), null);
  await assert.rejects(gemmaClientOrOff().models.generateContent({ contents: "hi" }), { status: 503 });
});


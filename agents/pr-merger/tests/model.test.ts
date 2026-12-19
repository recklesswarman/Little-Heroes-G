import assert from "node:assert/strict";
import { shouldFallbackToGemini } from "../agent/lib/model.ts";

// HTTP status codes from Vercel AI Gateway
assert.equal(shouldFallbackToGemini({ statusCode: 402 }), true);
assert.equal(shouldFallbackToGemini({ statusCode: 403 }), true);
assert.equal(shouldFallbackToGemini({ statusCode: 429 }), true);
assert.equal(shouldFallbackToGemini({ statusCode: 500 }), false);
assert.equal(shouldFallbackToGemini({ statusCode: 400 }), false);

// Nested cause status codes
assert.equal(shouldFallbackToGemini({ cause: { statusCode: 403 } }), true);
assert.equal(shouldFallbackToGemini({ cause: { statusCode: 402 } }), true);

// Message/body patterns from Vercel AI Gateway free-credit gate
assert.equal(
  shouldFallbackToGemini(
    new Error(
      "To use free AI Gateway credit, add a credit card in the Vercel dashboard (customer_verification_required).",
    ),
  ),
  true,
);
assert.equal(
  shouldFallbackToGemini({
    cause: { responseBody: '{"error":{"type":"insufficient_quota"}}' },
  }),
  true,
);
assert.equal(
  shouldFallbackToGemini(new Error("Invalid JSON in tool argument")),
  false,
);

console.log("PASS: all Gemini fallback assertions succeeded.");

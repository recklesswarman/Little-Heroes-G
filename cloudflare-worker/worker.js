/**
 * Cloudflare Workers AI - Free Image Generation API
 * Based on saurav-z/free-image-generation-api with production CORS & multi-model support
 *
 * Generates 3D Pixar / Claymation storybook illustrations using Cloudflare's free Workers AI
 * (Up to 100,000 requests/day).
 *
 * Text: POST /text runs Gemma 4 for our own servers, which send the TEXT_API_SECRET secret. It has its own daily stop.
 *
 * Access control for pictures: there is NO shared secret. A key sent from a browser is public, so instead
 * POST requests must come from an allowed Origin (ALLOWED_ORIGINS, comma-separated, exact match)
 * and are rate limited per IP (RATE_LIMITER binding, see wrangler.toml). An Origin header can be
 * forged by non-browser clients, so this limits casual abuse; the free-tier quota is the ceiling.
 *
 * Models: this Worker keeps an ordered chain of active models: FLUX.1 schnell, then FLUX.2 klein
 * 4B and 9B drawing from the prompt alone. Phoenix is not a fallback: it costs many times more of
 * the daily allowance per picture and is only used when explicitly requested. The requested model
 * goes first, then the rest of the chain, and the response says which model made the picture. If
 * every model fails, the error lists what each one said, so a failing model is visible at once
 * instead of being hidden behind the last fallback.
 *
 * Prompts: every active model reads long text, so all receive `prompt`, the detailed description.
 *
 * Same characters on every page: when the request carries `referenceImages` (up to 2 small
 * JPEG/PNG data URIs, normally the story's first picture), FLUX.2 [klein] 4B draws the new scene
 * with those pictures as references, so the hero and companion keep the same face, outfit and
 * style from page to page. If klein fails, the normal text-only chain runs as before.
 */

const DEFAULT_ALLOWED_ORIGINS = [
  "https://recklesswarman.github.io",
  "https://little-heroes-quest-8842.web.app",
  "https://little-heroes-quest-8842.firebaseapp.com",
  "https://littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app",
  "http://localhost:3000"
];

const FLUX = "@cf/black-forest-labs/flux-1-schnell";
const FLUX2_KLEIN = "@cf/black-forest-labs/flux-2-klein-4b";
const FLUX2_KLEIN_9B = "@cf/black-forest-labs/flux-2-klein-9b"; // higher quality; used for "Change it" edits
const PHOENIX = "@cf/leonardo/phoenix-1.0"; // best at pictures that contain words

// Order of preference when the requested model is unavailable.
const MODEL_CHAIN = [FLUX, FLUX2_KLEIN, FLUX2_KLEIN_9B];

const ALLOWED_MODELS = [...new Set([...MODEL_CHAIN, PHOENIX])];

export const FEATURES = ["reference-images", "edit", "item", "cutout", "phoenix", "no-fallback"];

const MAX_REFERENCE_IMAGES = 2;
const MAX_ITEM_REFERENCES = 4; // what klein takes
const MAX_REFERENCE_BYTES = 400 * 1024; // each; the client sends ~40-80 KB, 512 px or smaller
const KLEIN_WIDTH = 1024;
const KLEIN_HEIGHT = 768;
const ITEM_SIDE = 1024; // an item is drawn square; smaller costs the same
const MAX_EDIT_BYTES = 2 * 1024 * 1024; // picture to edit / cut out
// Largest request body read: a 2 MB picture to edit is about 2.7 MB as base64, plus the prompt. Anything bigger is
// refused before it is read into memory.
const MAX_BODY_BYTES = 3.5 * 1024 * 1024; // not exported: every named export of a Worker entry module must be a function or class

function ignoreExpectedError(reason, error) {
  void reason;
  void error;
}

/**
 * The request's JSON body, read with a size cap: { body } or { tooLarge: true }. A declared Content-Length over the cap
 * is refused without reading; a body sent without one is read in chunks and abandoned as soon as it goes over. A body
 * that is not JSON gives {} (as before).
 */
export async function readJsonBody(request, maxBytes = MAX_BODY_BYTES) {
  const declared = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declared) && declared > maxBytes) return { tooLarge: true };
  if (!request.body) return { body: {} };
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try { await reader.cancel(); } catch (err) { ignoreExpectedError("request body stream already closed or cancelled", err); }
      return { tooLarge: true };
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) { bytes.set(c, offset); offset += c.byteLength; }
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    return { body: parsed && typeof parsed === "object" ? parsed : {} };
  } catch {
    return { body: {} };
  }
}

const WORKER_SERVICE_NAME = "little-heroes-image-worker";
const SEVERITY_BY_LEVEL = { debug: "DEBUG", log: "INFO", info: "INFO", warn: "WARNING", error: "ERROR" };
const W3C_TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
const REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
const ZERO_TRACE_ID = "0".repeat(32);
const ZERO_SPAN_ID = "0".repeat(16);

function randomHex(byteCount) {
  const buf = new Uint8Array(byteCount);
  globalThis.crypto.getRandomValues(buf);
  let out = "";
  for (let i = 0; i < buf.length; i++) out += buf[i].toString(16).padStart(2, "0");
  return out;
}

/** Validates incoming W3C traceparent and X-Request-Id, generating fresh valid IDs when absent or invalid. */
export function parseWorkerTraceContext(request) {
  const rawTp = (request.headers.get("traceparent") || "").trim();
  const rawReqId = (request.headers.get("X-Request-Id") || request.headers.get("CF-Ray") || "").trim();

  let traceId;
  let spanId;
  let traceparent;
  const m = W3C_TRACEPARENT_RE.exec(rawTp);
  if (m && m[1] !== ZERO_TRACE_ID && m[2] !== ZERO_SPAN_ID) {
    traceId = m[1];
    spanId = m[2];
    traceparent = rawTp;
  } else {
    traceId = randomHex(16);
    spanId = randomHex(8);
    traceparent = `00-${traceId}-${spanId}-01`;
  }

  const requestId = REQUEST_ID_RE.test(rawReqId)
    ? rawReqId
    : (typeof globalThis.crypto.randomUUID === "function" ? globalThis.crypto.randomUUID() : randomHex(16));

  return { traceId, spanId, traceparent, requestId };
}

/** One structured log line (Workers Logs indexes the JSON fields): logEvent("warn", "model_failed", { model, message }). */
export function logEvent(level, event, fields = {}) {
  const severity = SEVERITY_BY_LEVEL[level] || "INFO";
  const safeFields = fields && typeof fields === "object" ? fields : {};
  const entry = {
    severity,
    message: typeof safeFields.message === "string" && safeFields.message ? safeFields.message : String(event || "log"),
    service: WORKER_SERVICE_NAME,
    event: String(event || "log"),
    requestId: safeFields.requestId !== undefined ? safeFields.requestId : null,
    status: safeFields.status !== undefined ? safeFields.status : null,
    latencyMs: safeFields.latencyMs !== undefined ? safeFields.latencyMs : null,
    ...safeFields
  };
  entry.severity = severity;
  entry.service = WORKER_SERVICE_NAME;
  entry.event = String(event || "log");
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}
const CUTOUT_SIZE = 512;

/** One picture (data URI) to edit or cut out, as { bytes, type }, or null if it is missing or too big. */
export function parseEditImage(raw) {
  const m = typeof raw === "string" ? /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(raw) : null;
  if (!m) return null;
  let bin;
  try { bin = atob(m[2]); } catch { return null; }
  if (bin.length < 500 || bin.length > MAX_EDIT_BYTES) return null;
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, type: m[1] };
}

/** Prompt for "Change it": change only what was asked, keep the rest of the picture. */
export function buildEditPrompt(instruction) {
  return `Edit this picture: ${String(instruction).trim()}. Keep the same object, framing, plain background and soft 3D clay toy style.`.slice(0, FLUX_PROMPT_CHARS);
}

/** Phoenix takes JSON (prompt, guidance, steps, size, negative prompt). */
export function buildPhoenixInput({ prompt, seed, negative_prompt }) {
  return {
    prompt: String(prompt).slice(0, FLUX_PROMPT_CHARS),
    guidance: 2.5,
    seed,
    width: 1024,
    height: 768,
    num_steps: 25,
    negative_prompt
  };
}

/**
 * Cut the subject out of its background (transparent WebP) with the Images binding.
 * Never throws: on any problem the original picture comes back with cutout:false.
 */
export async function cutoutBytes(env, bytes, traceFields = {}) {
  try {
    if (!env || !env.IMAGES || typeof env.IMAGES.input !== "function") return { bytes, cutout: false };
    const stream = new Response(bytes).body;
    const out = await env.IMAGES.input(stream)
      .transform({ segment: "foreground", width: CUTOUT_SIZE, height: CUTOUT_SIZE, fit: "contain" })
      .output({ format: "image/webp" });
    const res = out.response();
    const result = new Uint8Array(await res.arrayBuffer());
    if (result.byteLength < 200) return { bytes, cutout: false };
    return { bytes: result, cutout: true };
  } catch (err) {
    const ctx = typeof traceFields === "string" ? { requestId: traceFields } : (traceFields && typeof traceFields === "object" ? traceFields : {});
    logEvent("warn", "cutout_failed", { ...ctx, message: String(err && err.message ? err.message : err).slice(0, 200) });
    return { bytes, cutout: false };
  }
}

/** Valid reference pictures from the request as { bytes, type }; anything else is dropped. */
export function parseReferenceImages(raw, max = MAX_REFERENCE_IMAGES) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw.slice(0, 8)) {
    if (out.length >= max) break;
    const m = typeof item === "string" ? /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(item) : null;
    if (!m) continue;
    let bin;
    try { bin = atob(m[2]); } catch { continue; }
    if (bin.length < 500 || bin.length > MAX_REFERENCE_BYTES) continue;
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    out.push({ bytes, type: m[1] });
  }
  return out;
}

/** The prompt klein gets: keep everyone from the reference picture(s), draw the new scene. */
export function buildReferencePrompt(prompt, count) {
  const refs = count > 1 ? "images 0 and 1" : "image 0";
  return `Keep the exact same hero child and companion characters from ${refs}: same face, hair, skin tone, outfit, colours and soft 3D clay storybook art style. Draw them in this new scene: ${String(prompt)}`.slice(0, FLUX_PROMPT_CHARS);
}

/** Multipart input for FLUX.2 klein with reference pictures. */
export async function buildKleinInput({ prompt, seed, references, raw = false, width = KLEIN_WIDTH, height = KLEIN_HEIGHT }) {
  const form = new FormData();
  form.append("prompt", raw ? String(prompt).slice(0, FLUX_PROMPT_CHARS) : buildReferencePrompt(prompt, references.length));
  references.forEach((ref, i) => form.append(`input_image_${i}`, new Blob([ref.bytes], { type: ref.type }), `ref${i}.${ref.type === "image/png" ? "png" : "jpg"}`));
  form.append("width", String(width));
  form.append("height", String(height));
  if (Number.isFinite(seed)) form.append("seed", String(Math.min(Math.abs(Math.floor(seed)), 2147483646)));
  // Passing the FormData through a Response serialises it and sets the boundary header.
  const packed = new Response(form);
  return { multipart: { body: packed.body, contentType: packed.headers.get("content-type") } };
}

const MAX_PROMPT_CHARS = 4000;
const FLUX_PROMPT_CHARS = 2000; // flux-1-schnell accepts up to 2048
const FLUX_STEPS = 6; // schnell is distilled for 1-8 steps; 6 is a good detail/speed balance
const DAILY_IMAGE_LIMIT = 100;
const DAILY_QUOTA_WARN_THRESHOLDS = [70, 90];

// The firm daily cap. On the Workers Paid plan Cloudflare no longer stops at the free allowance, and an Origin header
// can be forged, so this is what keeps a bill small: 500 klein-4B pictures a day are at most about $0.75 above the free part.
// One unit is one picture of about 100 neurons; the bigger models cost many times more.
// https://developers.cloudflare.com/workers-ai/platform/pricing/
const DAILY_SPEND_CAP = 500;
const MODEL_COST = { [PHOENIX]: 24, [FLUX2_KLEIN_9B]: 14 };

export class DailyCapError extends Error {}

// Text (POST /text): Gemma 4, for our own servers only. An Origin header can be forged, which is too weak for open
// prompts, so the caller sends the TEXT_API_SECRET secret. Without that secret on the Worker the route is off.
const TEXT_MODEL = "@cf/google/gemma-4-26b-a4b-it";
// The firm daily stop for all texts together, apart from the pictures' cap: 45,000 neurons are about $0.50.
const DAILY_TEXT_NEURONS = 45000;
const TEXT_DEFAULT_TOKENS = 800;
const TEXT_MAX_TOKENS = 5000; // a whole bedtime story; thinking is off, so all of it is answer
const TEXT_MAX_MESSAGES = 60;
// Neurons per million tokens, for the estimate booked before the model runs.
const TEXT_INPUT_NEURONS = 9091;
const TEXT_OUTPUT_NEURONS = 27273;
const TEXT_PICTURE_TOKENS = 1200; // generous for one picture

/** Compares two strings in a time that does not tell how much of them matched. */
async function sameSecret(given, expected) {
  const digest = async (s) => new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  let differences = 0;
  for (let i = 0; i < a.length; i++) differences |= a[i] ^ b[i];
  return differences === 0;
}

/** The request for the model, or { error }. Pictures are taken only as base64 data URIs: the Worker fetches nothing. */
export function buildTextInput(body) {
  const { messages, tools, temperature } = body;
  if (!Array.isArray(messages) || !messages.length || messages.length > TEXT_MAX_MESSAGES) return { error: `messages must be a list of 1 to ${TEXT_MAX_MESSAGES}` };
  let chars = 0;
  let pictures = 0;
  for (const message of messages) {
    if (!message || typeof message !== "object" || !["system", "user", "assistant", "tool"].includes(message.role)) return { error: "every message needs a role" };
    const parts = Array.isArray(message.content) ? message.content : [{ type: "text", text: message.content ?? "" }];
    for (const part of parts) {
      if (part?.type === "text" && typeof part.text === "string") chars += part.text.length;
      else if (part?.type === "image_url" && /^data:image\/(jpeg|png|webp);base64,/i.test(part.image_url?.url || "")) pictures += 1;
      else return { error: "content must be text, or a picture as a base64 data URI" };
    }
    if (message.tool_calls) chars += JSON.stringify(message.tool_calls).length;
  }
  if (tools !== undefined && !Array.isArray(tools)) return { error: "tools must be a list" };
  if (tools) chars += JSON.stringify(tools).length;
  const asked = Math.floor(Number(body.max_completion_tokens));
  const maxTokens = asked > 0 ? Math.min(asked, TEXT_MAX_TOKENS) : TEXT_DEFAULT_TOKENS;
  const tokensIn = Math.ceil(chars / 3) + pictures * TEXT_PICTURE_TOKENS;
  return {
    estimate: Math.ceil((tokensIn * TEXT_INPUT_NEURONS + maxTokens * TEXT_OUTPUT_NEURONS) / 1e6),
    input: {
      messages,
      max_completion_tokens: maxTokens,
      temperature: Number.isFinite(temperature) ? Math.min(2, Math.max(0, temperature)) : 0.7,
      chat_template_kwargs: { enable_thinking: false },
      ...(tools?.length ? { tools } : {}),
      ...(body.response_format?.type === "json_object" ? { response_format: { type: "json_object" } } : {})
    }
  };
}

/** What the answer cost, as Cloudflare says, or from its token counts. Null when it says neither. */
function neuronsUsed(result) {
  const usage = result?.usage;
  if (Number.isFinite(usage?.neurons)) return usage.neurons;
  if (!Number.isFinite(usage?.prompt_tokens) || !Number.isFinite(usage?.completion_tokens)) return null;
  return (usage.prompt_tokens * TEXT_INPUT_NEURONS + usage.completion_tokens * TEXT_OUTPUT_NEURONS) / 1e6;
}

/** Adds to today's text neurons. With a `cap`, only if it fits. Null when the counter can't answer. */
async function countNeurons(env, date, neurons, cap) {
  const counter = env.DAILY_IMAGE_COUNTER;
  if (!counter || typeof counter.idFromName !== "function") return null;
  try {
    const resp = await counter.get(counter.idFromName(date)).fetch("https://daily-counter.internal/neurons", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date, neurons, cap })
    });
    return resp.ok ? await resp.json() : null;
  } catch (err) {
    logEvent("warn", "text_cap_unreadable", { message: String(err && err.message ? err.message : err).slice(0, 200) });
    return null;
  }
}

/** POST /text. The most it can cost is booked first and corrected after; a failed try stays booked. */
async function handleText(request, env, respond) {
  const secret = typeof env.TEXT_API_SECRET === "string" ? env.TEXT_API_SECRET.trim() : "";
  if (!secret) return respond(json({ error: "Text is not set up." }, 503), "text_not_set_up");
  const given = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!(await sameSecret(given, secret))) return respond(json({ error: "Unauthorized" }, 401), "text_unauthorized");
  const read = await readJsonBody(request);
  if (read.tooLarge) return respond(json({ error: "Request body is too large" }, 413), "request_too_large");
  const asked = buildTextInput(read.body);
  if (asked.error) return respond(json({ error: asked.error }, 400), "invalid_text_request");

  const date = utcDateKey();
  const configured = Math.floor(Number(env.DAILY_TEXT_NEURONS));
  const booked = await countNeurons(env, date, asked.estimate, configured > 0 ? configured : DAILY_TEXT_NEURONS);
  if (!booked) return respond(json({ error: "Text is not available." }, 503), "text_cap_unreadable");
  if (!booked.ok) {
    return respond(json({ error: "No more texts today. Please try again tomorrow." }, 429, {
      "Retry-After": String(Math.ceil((86_400_000 - (Date.now() % 86_400_000)) / 1000))
    }), "text_daily_cap_reached");
  }
  let result;
  try {
    result = await env.AI.run(TEXT_MODEL, asked.input);
  } catch (err) {
    return respond(json({ error: "Failed to write the text" }, 502), "text_failed", {
      message: String(err && err.message ? err.message : err).slice(0, 300)
    });
  }
  const neurons = neuronsUsed(result);
  if (neurons !== null) await countNeurons(env, date, neurons - asked.estimate);
  return respond(json({ result }, 200, { "Cache-Control": "no-store" }), "text_written", { neurons: neurons ?? asked.estimate });
}

/**
 * Runs a model only after its cost is booked for today. Every try is booked, failed ones too. A counter that can't
 * answer refuses as well: better no picture than a bill without a limit.
 */
async function runModel(env, model, input) {
  const counter = env.DAILY_IMAGE_COUNTER;
  if (counter && typeof counter.idFromName === "function") {
    const now = Date.now();
    const date = utcDateKey(now);
    const configured = Math.floor(Number(env.DAILY_SPEND_CAP));
    let booked = null;
    try {
      const resp = await counter.get(counter.idFromName(date)).fetch("https://daily-counter.internal/book", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date, now, cost: MODEL_COST[model] || 1, cap: configured > 0 ? configured : DAILY_SPEND_CAP })
      });
      if (resp.ok) booked = await resp.json();
    } catch (err) {
      logEvent("warn", "daily_cap_unreadable", { message: String(err && err.message ? err.message : err).slice(0, 200) });
    }
    if (!booked || booked.ok !== true) throw new DailyCapError(booked ? "daily cap reached" : "daily cap unreadable");
  }
  return env.AI.run(model, input);
}
const WORKER_ALERT_COOLDOWN_MS = 15 * 60 * 1000;

function utcDateKey(nowMs = Date.now()) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function resolveDailyLimit(env) {
  const configured = Number(env && env.DAILY_IMAGE_LIMIT);
  return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : DAILY_IMAGE_LIMIT;
}

function crossedThreshold(prevCount, count, limit) {
  let crossed = null;
  for (const pct of DAILY_QUOTA_WARN_THRESHOLDS) {
    const target = Math.ceil((limit * pct) / 100);
    if (prevCount < target && count >= target) crossed = pct;
  }
  return crossed;
}

function highestReachedThreshold(count, limit) {
  let reached = null;
  for (const pct of DAILY_QUOTA_WARN_THRESHOLDS) {
    const target = Math.ceil((limit * pct) / 100);
    if (count >= target) reached = pct;
  }
  return reached;
}

/**
 * Durable Object that atomically tracks daily UTC image generation count, confirmed alert
 * delivery, and per-threshold attempt cooldowns so repeated bursts cannot flood operator
 * notifications while failed deliveries are still retried.
 */
export class DailyImageCounter {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request) {
    const trace = parseWorkerTraceContext(request);
    try {
      const read = request.method === "POST" ? await readJsonBody(request, 4096) : { body: {} };
      if (read.tooLarge) return json({ error: "Request body is too large" }, 413);
      const body = read.body || {};
      const now = Number.isFinite(Number(body.now)) ? Number(body.now) : Date.now();
      const date = typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
        ? body.date
        : utcDateKey(now);

      const url = new URL(request.url);
      if (url.pathname === "/mark-alerted") {
        const threshold = Number(body.threshold);
        if (!DAILY_QUOTA_WARN_THRESHOLDS.includes(threshold)) {
          return json({ error: "Invalid threshold" }, 400);
        }
        const alertedKey = `alerted:${date}:${threshold}`;
        await this.state.storage.put(alertedKey, now);
        return json({ ok: true, date, threshold, alertedAt: now }, 200);
      }

      if (url.pathname === "/book") {
        const cost = Math.max(1, Math.floor(Number(body.cost)) || 1);
        const cap = Math.floor(Number(body.cap)) || DAILY_SPEND_CAP;
        const spent = Number((await this.state.storage.get(`spent:${date}`)) || 0);
        const ok = spent + cost <= cap;
        if (ok) await this.state.storage.put(`spent:${date}`, spent + cost);
        return json({ ok, spent: ok ? spent + cost : spent, cap }, 200);
      }

      if (url.pathname === "/neurons") {
        const neurons = Number(body.neurons) || 0;
        const cap = Number(body.cap) || 0;
        const spent = Number((await this.state.storage.get(`neurons:${date}`)) || 0);
        const ok = !cap || spent + neurons <= cap;
        const total = ok ? Math.max(0, spent + neurons) : spent;
        if (ok) await this.state.storage.put(`neurons:${date}`, total);
        return json({ ok, spent: total }, 200);
      }

      const limit = Number.isFinite(Number(body.limit)) && Number(body.limit) > 0
        ? Math.floor(Number(body.limit))
        : DAILY_IMAGE_LIMIT;

      const countKey = `count:${date}`;
      const prevCount = Number((await this.state.storage.get(countKey)) || 0);
      const count = prevCount + 1;
      await this.state.storage.put(countKey, count);

      const remaining = Math.max(0, limit - count);
      const pct = Math.floor((count * 100) / limit);
      const warningThreshold = crossedThreshold(prevCount, count, limit);
      const reachedThreshold = highestReachedThreshold(count, limit);
      let shouldAlert = false;
      let alertThreshold = null;

      if (reachedThreshold !== null) {
        const alertedKey = `alerted:${date}:${reachedThreshold}`;
        const alertedAt = Number((await this.state.storage.get(alertedKey)) || 0);
        if (!alertedAt) {
          const alertKey = `alert:${date}:${reachedThreshold}`;
          const lastAlertAt = Number((await this.state.storage.get(alertKey)) || 0);
          if (!lastAlertAt || now - lastAlertAt >= WORKER_ALERT_COOLDOWN_MS) {
            shouldAlert = true;
            alertThreshold = reachedThreshold;
            await this.state.storage.put(alertKey, now);
          }
        }
      }

      return json({ date, count, limit, remaining, pct, warningThreshold, alertThreshold, shouldAlert }, 200);
    } catch (err) {
      logEvent("warn", "daily_counter_do_failed", {
        requestId: trace.requestId,
        traceId: trace.traceId,
        spanId: trace.spanId,
        message: String(err && err.message ? err.message : err).slice(0, 200)
      });
      return json({ error: "Failed to update daily image counter" }, 500);
    }
  }
}

/**
 * Increment the daily UTC image counter binding (Durable Object or KV-like store) and log
 * threshold warnings at 70% and 90% of the daily free allowance. Never throws.
 */
export async function recordDailyImageUsage(env, { model = "unknown", route = "/", now = Date.now(), traceContext = null } = {}) {
  const traceFields = traceContext && typeof traceContext === "object"
    ? {
        ...(traceContext.requestId ? { requestId: traceContext.requestId } : {}),
        ...(traceContext.traceId ? { traceId: traceContext.traceId } : {}),
        ...(traceContext.spanId ? { spanId: traceContext.spanId } : {})
      }
    : {};
  try {
    if (!env || !env.DAILY_IMAGE_COUNTER) return null;
    const date = utcDateKey(now);
    const limit = resolveDailyLimit(env);
    let usage = null;

    if (typeof env.DAILY_IMAGE_COUNTER.idFromName === "function" && typeof env.DAILY_IMAGE_COUNTER.get === "function") {
      const id = env.DAILY_IMAGE_COUNTER.idFromName(date);
      const stub = env.DAILY_IMAGE_COUNTER.get(id);
      const doHeaders = { "Content-Type": "application/json" };
      if (traceContext && typeof traceContext === "object") {
        if (traceContext.traceparent) doHeaders.traceparent = traceContext.traceparent;
        if (traceContext.requestId) doHeaders["X-Request-Id"] = traceContext.requestId;
      }
      const resp = await stub.fetch("https://daily-counter.internal/increment", {
        method: "POST",
        headers: doHeaders,
        body: JSON.stringify({ date, limit, now })
      });
      if (resp && resp.ok) {
        usage = await resp.json();
      }
    } else if (typeof env.DAILY_IMAGE_COUNTER.get === "function" && typeof env.DAILY_IMAGE_COUNTER.put === "function") {
      const countKey = `daily-images:${date}`;
      const prevCount = Number((await env.DAILY_IMAGE_COUNTER.get(countKey)) || 0);
      const count = prevCount + 1;
      await env.DAILY_IMAGE_COUNTER.put(countKey, String(count), { expirationTtl: 172800 });
      const remaining = Math.max(0, limit - count);
      const pct = Math.floor((count * 100) / limit);
      const warningThreshold = crossedThreshold(prevCount, count, limit);
      const reachedThreshold = highestReachedThreshold(count, limit);
      let shouldAlert = false;
      let alertThreshold = null;
      if (reachedThreshold !== null) {
        const alertedKey = `daily-images-alerted:${date}:${reachedThreshold}`;
        const alertedAt = Number((await env.DAILY_IMAGE_COUNTER.get(alertedKey)) || 0);
        if (!alertedAt) {
          const alertKey = `daily-images-alert:${date}:${reachedThreshold}`;
          const lastAlertAt = Number((await env.DAILY_IMAGE_COUNTER.get(alertKey)) || 0);
          if (!lastAlertAt || now - lastAlertAt >= WORKER_ALERT_COOLDOWN_MS) {
            shouldAlert = true;
            alertThreshold = reachedThreshold;
            await env.DAILY_IMAGE_COUNTER.put(alertKey, String(now), { expirationTtl: 172800 });
          }
        }
      }
      usage = { date, count, limit, remaining, pct, warningThreshold, alertThreshold, shouldAlert };
    }

    if (!usage) return null;
    if (usage.warningThreshold !== null && usage.warningThreshold !== undefined) {
      logEvent("warn", "daily_image_quota_warning", {
        ...traceFields,
        thresholdPct: usage.warningThreshold,
        dailyCount: usage.count,
        dailyLimit: usage.limit,
        dailyRemaining: usage.remaining,
        utcDate: usage.date,
        model,
        route
      });
    }
    return usage;
  } catch (err) {
    logEvent("warn", "daily_counter_failed", {
      ...traceFields,
      message: String(err && err.message ? err.message : err).slice(0, 200)
    });
    return null;
  }
}

/**
 * Persist confirmed delivery of a daily quota threshold alert in the Durable Object or KV store.
 * Called only after dispatchWorkerQuotaAlert succeeds. Never throws.
 */
export async function markDailyQuotaAlertDelivered(env, usage, { now = Date.now(), traceContext = null } = {}) {
  const traceFields = traceContext && typeof traceContext === "object"
    ? {
        ...(traceContext.requestId ? { requestId: traceContext.requestId } : {}),
        ...(traceContext.traceId ? { traceId: traceContext.traceId } : {}),
        ...(traceContext.spanId ? { spanId: traceContext.spanId } : {})
      }
    : {};
  const threshold = Number(usage?.alertThreshold ?? usage?.warningThreshold);
  const date = typeof usage?.date === "string" ? usage.date : "";
  try {
    if (!env || !env.DAILY_IMAGE_COUNTER || !date || !DAILY_QUOTA_WARN_THRESHOLDS.includes(threshold)) {
      return false;
    }
    if (typeof env.DAILY_IMAGE_COUNTER.idFromName === "function" && typeof env.DAILY_IMAGE_COUNTER.get === "function") {
      const id = env.DAILY_IMAGE_COUNTER.idFromName(date);
      const stub = env.DAILY_IMAGE_COUNTER.get(id);
      const doHeaders = { "Content-Type": "application/json" };
      if (traceContext && typeof traceContext === "object") {
        if (traceContext.traceparent) doHeaders.traceparent = traceContext.traceparent;
        if (traceContext.requestId) doHeaders["X-Request-Id"] = traceContext.requestId;
      }
      const resp = await stub.fetch("https://daily-counter.internal/mark-alerted", {
        method: "POST",
        headers: doHeaders,
        body: JSON.stringify({ date, threshold, now })
      });
      return Boolean(resp && resp.ok);
    }
    if (typeof env.DAILY_IMAGE_COUNTER.get === "function" && typeof env.DAILY_IMAGE_COUNTER.put === "function") {
      const alertedKey = `daily-images-alerted:${date}:${threshold}`;
      await env.DAILY_IMAGE_COUNTER.put(alertedKey, String(now), { expirationTtl: 172800 });
      return true;
    }
    return false;
  } catch (err) {
    logEvent("warn", "daily_counter_alert_mark_failed", {
      ...traceFields,
      thresholdPct: Number.isFinite(threshold) ? threshold : null,
      utcDate: date || null,
      message: String(err && err.message ? err.message : err).slice(0, 200)
    });
    return false;
  }
}

/**
 * Send a non-blocking, whitelisted operator alert when daily image burn crosses 70% or 90%.
 * Never throws and never includes prompt, token, or image data.
 */
export async function dispatchWorkerQuotaAlert(env, usage, { fetchImpl = globalThis.fetch, traceFields = {} } = {}) {
  const ctx = traceFields && typeof traceFields === "object" ? traceFields : {};
  const thresholdPct = usage?.alertThreshold ?? usage?.warningThreshold ?? null;
  const baseLogFields = {
    requestId: ctx.requestId ?? null,
    traceId: ctx.traceId ?? null,
    spanId: ctx.spanId ?? null,
    thresholdPct,
    utcDate: usage?.date || null
  };
  try {
    if (!env || !usage || !usage.shouldAlert || typeof fetchImpl !== "function") return false;
    const summary = `${usage.count}/${usage.limit} daily images (${thresholdPct}%)`;
    const alertApiUrl = typeof env.ALERT_API_URL === "string" ? env.ALERT_API_URL.trim() : "";
    if (alertApiUrl) {
      if (!/^https:\/\//i.test(alertApiUrl)) {
        logEvent("warn", "quota_alert_failed", {
          ...baseLogFields,
          target: "alert_api",
          status: null,
          message: "ALERT_API_URL must use https://"
        });
      } else {
        try {
          // /api/notify requires auth: ALERT_API_TOKEN must match the server's NTFY_OPS_INGEST_TOKEN.
          const apiHeaders = { "Content-Type": "application/json" };
          const alertApiToken = typeof env.ALERT_API_TOKEN === "string" ? env.ALERT_API_TOKEN.trim() : "";
          if (alertApiToken) apiHeaders.Authorization = `Bearer ${alertApiToken}`;
          const resp = await fetchImpl(alertApiUrl, {
            method: "POST",
            headers: apiHeaders,
            body: JSON.stringify({
              kind: "ai_quota_warning",
              kidName: "Cloudflare Worker",
              title: summary
            })
          });
          if (resp && resp.ok) return true;
          logEvent("warn", "quota_alert_failed", {
            ...baseLogFields,
            target: "alert_api",
            status: resp && typeof resp.status === "number" ? resp.status : null,
            message: `ALERT_API_URL rejected quota alert with HTTP ${resp && resp.status !== undefined ? resp.status : "unknown"}`
          });
        } catch (apiErr) {
          logEvent("warn", "quota_alert_failed", {
            ...baseLogFields,
            target: "alert_api",
            status: null,
            message: String(apiErr && apiErr.message ? apiErr.message : apiErr).slice(0, 300)
          });
        }
        // Rejected or failed (e.g. missing/invalid ALERT_API_TOKEN or network error): fall through to direct ntfy ops.
      }
    }
    let ntfyUrl = typeof env.NTFY_URL === "string" ? env.NTFY_URL.trim() : "";
    while (ntfyUrl.endsWith("/")) {
      ntfyUrl = ntfyUrl.slice(0, -1);
    }
    if (!ntfyUrl || !/^https:\/\//i.test(ntfyUrl)) {
      logEvent("warn", "quota_alert_failed", {
        ...baseLogFields,
        target: "ntfy",
        status: null,
        message: !ntfyUrl ? "NTFY_URL is not configured for quota alert delivery" : "NTFY_URL must use https://"
      });
      return false;
    }
    const familyTopic = String(env.NTFY_TOPIC || "little-heroes").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64) || "little-heroes";
    const configuredOps = env.NTFY_OPS_TOPIC !== undefined ? String(env.NTFY_OPS_TOPIC).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64) : "";
    const topic = configuredOps || "little-heroes-ops";
    // Operational alerts must never publish to the family topic.
    if (topic === "little-heroes" || topic === familyTopic) {
      logEvent("warn", "quota_alert_failed", {
        ...baseLogFields,
        target: "ntfy",
        status: null,
        message: "Refusing to publish quota alert to family topic"
      });
      return false;
    }
    const headers = {
      Title: "AI daily quota warning",
      Tags: "warning,robot",
      Priority: "4",
      "Content-Type": "text/plain; charset=utf-8"
    };
    const token = env.NTFY_OPS_TOKEN || env.NTFY_TOKEN;
    if (token) headers.Authorization = `Bearer ${String(token)}`;
    const resp = await fetchImpl(`${ntfyUrl}/${topic}`, {
      method: "POST",
      headers,
      body: `Cloudflare Worker reached ${summary} on ${usage.date} UTC.`
    });
    if (resp && resp.ok) return true;
    logEvent("warn", "quota_alert_failed", {
      ...baseLogFields,
      target: "ntfy",
      status: resp && typeof resp.status === "number" ? resp.status : null,
      message: `Direct ntfy rejected quota alert with HTTP ${resp && resp.status !== undefined ? resp.status : "unknown"}`
    });
    return false;
  } catch (err) {
    logEvent("warn", "quota_alert_failed", {
      ...baseLogFields,
      target: "ntfy",
      status: null,
      message: String(err && err.message ? err.message : err).slice(0, 300)
    });
    return false;
  }
}

async function dispatchAndMarkQuotaAlert(env, dailyUsage, { traceFields = {}, traceContext = null } = {}) {
  const delivered = await dispatchWorkerQuotaAlert(env, dailyUsage, { traceFields });
  if (delivered) {
    await markDailyQuotaAlertDelivered(env, dailyUsage, { traceContext });
  }
  return delivered;
}

function quotaHeaders(dailyUsage) {
  if (!dailyUsage) return {};
  return {
    "X-Daily-Image-Limit": String(dailyUsage.limit),
    "X-Daily-Image-Count": String(dailyUsage.count),
    "X-Daily-Image-Remaining": String(dailyUsage.remaining)
  };
}

function shouldSyncQuota(request, url) {
  return url.searchParams.get("syncQuota") === "1" || (request.headers.get("X-Quota-Sync") || "").trim() === "1";
}

function scheduleBackgroundTask(ctx, promise) {
  if (ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(promise);
  } else {
    promise.catch((err) => {
      logEvent("warn", "background_task_failed", {
        message: String(err && err.message ? err.message : err).slice(0, 300)
      });
    });
  }
}

async function trackDailyQuotaInBackground(env, { model, route, traceFields, traceContext = null }) {
  try {
    const dailyUsage = await recordDailyImageUsage(env, { model, route, traceContext });
    if (!dailyUsage) return null;
    logEvent("log", "daily_image_quota_recorded", {
      ...traceFields,
      model,
      route,
      dailyCount: dailyUsage.count,
      dailyLimit: dailyUsage.limit,
      dailyRemaining: dailyUsage.remaining,
      utcDate: dailyUsage.date
    });
    if (dailyUsage.shouldAlert) {
      await dispatchAndMarkQuotaAlert(env, dailyUsage, { traceFields, traceContext });
    }
    return dailyUsage;
  } catch (err) {
    logEvent("warn", "daily_quota_background_failed", {
      ...traceFields,
      message: String(err && err.message ? err.message : err).slice(0, 300)
    });
    return null;
  }
}

async function resolveOrScheduleDailyQuota(env, ctx, { model, route, traceFields, traceContext = null, syncQuota }) {
  if (!env || !env.DAILY_IMAGE_COUNTER) return null;
  if (syncQuota) {
    const dailyUsage = await recordDailyImageUsage(env, { model, route, traceContext });
    if (dailyUsage && dailyUsage.shouldAlert) {
      scheduleBackgroundTask(ctx, dispatchAndMarkQuotaAlert(env, dailyUsage, { traceFields, traceContext }));
    }
    return dailyUsage;
  }
  scheduleBackgroundTask(ctx, trackDailyQuotaInBackground(env, { model, route, traceFields, traceContext }));
  return null;
}

function getAllowedOrigins(env) {
  const configured = typeof env.ALLOWED_ORIGINS === "string"
    ? env.ALLOWED_ORIGINS.split(",").map(o => o.trim()).filter(Boolean)
    : [];
  return configured.length > 0 ? configured : DEFAULT_ALLOWED_ORIGINS;
}

/** Requested model first, then every other model of the chain, no repeats. */
export function buildModelOrder(requested) {
  return [requested, ...MODEL_CHAIN.filter(m => m !== requested)];
}

/**
 * Input each model understands. FLUX.1 takes the prompt and steps (no negative prompt or seed); FLUX.2 klein takes
 * multipart form data (here with no reference picture: drawn from the prompt alone); Phoenix takes JSON with a seed
 * and negative prompt.
 */
export async function buildModelInput(model, { prompt, seed, negative_prompt, width, height }) {
  if (model === PHOENIX) return buildPhoenixInput({ prompt, seed, negative_prompt });
  if (model === FLUX2_KLEIN || model === FLUX2_KLEIN_9B) return buildKleinInput({ prompt, seed, references: [], raw: true, width, height });
  return { prompt: String(prompt).slice(0, FLUX_PROMPT_CHARS), steps: FLUX_STEPS };
}

function base64ToBytes(base64) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** Normalise what a model returned (binary stream, or JSON with base64) into JPEG/PNG bytes. */
export async function resultToBytes(result) {
  if (result && typeof result === "object" && typeof result.image === "string") {
    return base64ToBytes(result.image);
  }
  return new Uint8Array(await new Response(result).arrayBuffer());
}

function sniffMime(bytes) {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x52 && bytes[1] === 0x49) return "image/webp";
  return "image/jpeg";
}

function isBase64Descriptor(value) {
  return Boolean(value && typeof value === "object" && typeof value.base64 === "string");
}

function base64DecodedByteLength(base64) {
  const len = base64.length;
  if (len === 0) return 0;
  if (len % 4 === 1) throw new Error("model returned invalid base64");
  let padding = 0;
  if (base64.endsWith("==")) padding = 2;
  else if (base64.endsWith("=")) padding = 1;
  return Math.floor((len * 3) / 4) - padding;
}

function sniffMimeFromBase64(base64) {
  const headerBin = atob(base64.slice(0, 4));
  const headerBytes = new Uint8Array(headerBin.length);
  for (let i = 0; i < headerBin.length; i++) headerBytes[i] = headerBin.charCodeAt(i);
  return sniffMime(headerBytes);
}

/**
 * Keep FLUX base64 strings intact in O(1) when returning JSON without cutout,
 * avoiding a full-image decode and re-encode round-trip.
 */
async function normalizeModelResult(result, allowBase64Passthrough) {
  if (allowBase64Passthrough && result && typeof result === "object" && typeof result.image === "string") {
    let base64 = result.image;
    if (base64.length > 0 && (/\s/.test(base64[0]) || /\s/.test(base64[base64.length - 1]))) {
      base64 = base64.trim();
    }
    const byteLength = base64DecodedByteLength(base64);
    if (byteLength < 1000) {
      return { base64, byteLength, mimeType: "image/jpeg" };
    }
    return { base64, byteLength, mimeType: sniffMimeFromBase64(base64) };
  }
  return resultToBytes(result);
}

function maskClientIp(ip) {
  const raw = String(ip || "").trim();
  if (!raw || raw.toLowerCase() === "unknown") return "unknown";
  if (raw.includes(".")) {
    const parts = raw.split(".");
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.x.x`;
  }
  if (raw.includes(":")) {
    const parts = raw.split(":");
    return `${parts.slice(0, 3).join(":")}::masked`;
  }
  return "masked";
}

export default {
  async fetch(request, env, ctx) {
    const startMs = Date.now();
    const trace = parseWorkerTraceContext(request);
    const traceFields = { traceId: trace.traceId, spanId: trace.spanId, requestId: trace.requestId };
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    const originAllowed = !!origin && getAllowedOrigins(env).includes(origin);

    // CORS headers are only ever granted to an allowed origin (never "*").
    const corsHeaders = {
      "Vary": "Origin",
      "X-Request-Id": trace.requestId,
      "traceparent": trace.traceparent,
      ...(originAllowed ? {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, X-Requested-With, traceparent, tracestate, X-Request-Id",
        "Access-Control-Expose-Headers": "X-Image-Model, X-Request-Id, traceparent, X-Daily-Image-Limit, X-Daily-Image-Count, X-Daily-Image-Remaining",
        "Access-Control-Max-Age": "86400"
      } : {})
    };

    const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";

    const securityFields = (statusCode, reason, extra = {}) => ({
      timestamp: new Date().toISOString(),
      category: "security",
      route: url.pathname,
      statusCode,
      origin: origin || null,
      callerIpMasked: maskClientIp(clientIp),
      reason,
      ...extra
    });

    const respond = (response, eventName, extra = {}) => {
      const status = response.status;
      const latencyMs = Date.now() - startMs;
      const level = status >= 500 ? "error" : status >= 400 ? "warn" : "log";
      logEvent(level, eventName, {
        ...traceFields,
        status,
        latencyMs,
        method: request.method,
        path: url.pathname,
        ...extra
      });
      return response;
    };

    // Handle CORS preflight
    if (request.method === "OPTIONS") {
      if (!originAllowed) {
        return respond(
          new Response(null, { status: 403, headers: corsHeaders }),
          "origin_blocked",
          securityFields(403, origin ? "disallowed_origin" : "missing_origin")
        );
      }
      return respond(new Response(null, { status: 204, headers: corsHeaders }), "cors_preflight");
    }

    // Health check endpoint
    if (request.method === "GET" && (url.pathname === "/health" || url.pathname === "/")) {
      const aiReady = Boolean(env && env.AI && typeof env.AI.run === "function");
      const rateLimiterReady = Boolean(env && env.RATE_LIMITER && typeof env.RATE_LIMITER.limit === "function");
      const dailyImageCounterReady = Boolean(
        env &&
        env.DAILY_IMAGE_COUNTER &&
        (
          (typeof env.DAILY_IMAGE_COUNTER.idFromName === "function" && typeof env.DAILY_IMAGE_COUNTER.get === "function") ||
          (typeof env.DAILY_IMAGE_COUNTER.get === "function" && typeof env.DAILY_IMAGE_COUNTER.put === "function")
        )
      );
      const checks = {
        AI: aiReady,
        RATE_LIMITER: rateLimiterReady,
        DAILY_IMAGE_COUNTER: dailyImageCounterReady
      };
      const ready = aiReady && rateLimiterReady && dailyImageCounterReady;
      return respond(json({
        status: ready ? "ok" : "degraded",
        service: "little-heroes-free-image-api",
        checks,
        models: MODEL_CHAIN,
        referenceModel: FLUX2_KLEIN,
        features: FEATURES.filter(f => f !== "cutout" || !!(env && env.IMAGES))
      }, ready ? 200 : 503, corsHeaders), "health_check");
    }

    // Text for our own servers: no CORS, and a secret instead of the Origin list.
    if (request.method === "POST" && url.pathname === "/text") {
      return handleText(request, env || {}, respond);
    }

    // Only allow POST requests to / or /generate
    if (request.method !== "POST" || (url.pathname !== "/" && url.pathname !== "/generate" && url.pathname !== "/cutout")) {
      return respond(json({ error: "Method not allowed. Use POST / , POST /generate or POST /cutout" }, 405, corsHeaders), "method_not_allowed");
    }

    // Origin allow-list (replaces the old shared API key)
    if (!originAllowed) {
      return respond(
        json({ error: "Forbidden. Origin not allowed." }, 403, corsHeaders),
        "origin_blocked",
        securityFields(403, origin ? "disallowed_origin" : "missing_origin")
      );
    }

    try {
      // Per-IP rate limit (skipped if the binding is not configured)
      if (env && env.RATE_LIMITER && typeof env.RATE_LIMITER.limit === "function") {
        const { success } = await env.RATE_LIMITER.limit({ key: clientIp });
        if (!success) {
          return respond(json({ error: "Too many requests. Please slow down." }, 429, {
            ...corsHeaders,
            "Retry-After": "60"
          }), "rate_limited", securityFields(429, "worker_rate_limit", {
            model: request.headers.get("X-Image-Model") || null
          }));
        }
      }

      // Stand-alone background removal: POST /cutout { image: "data:image/...;base64,..." }
      if (url.pathname === "/cutout") {
        const cutRead = await readJsonBody(request);
        if (cutRead.tooLarge) return respond(json({ error: "Request body is too large" }, 413, corsHeaders), "request_too_large");
        const cutBody = cutRead.body;
        const img = parseEditImage(cutBody.image);
        if (!img) return respond(json({ error: "image must be a PNG/JPEG/WebP data URI of at most 2 MB" }, 400, corsHeaders), "invalid_cutout_image");
        const cut = await cutoutBytes(env, img.bytes, traceFields);
        const cutMime = cut.cutout ? "image/webp" : img.type;
        return respond(json({
          success: true,
          cutout: cut.cutout,
          mimeType: cutMime,
          dataUri: `data:${cutMime};base64,${arrayBufferToBase64(cut.bytes)}`
        }, 200, corsHeaders), "image_cutout", { cutout: cut.cutout, bytes: cut.bytes.byteLength });
      }

      const read = await readJsonBody(request);
      if (read.tooLarge) return respond(json({ error: "Request body is too large" }, 413, corsHeaders), "request_too_large");
      const body = read.body;
      const prompt = body.prompt;
      const requestedModel = body.model || MODEL_CHAIN[0];
      const format = body.format || "image"; // "image" | "base64" | "json"
      const seed = body.seed !== undefined && body.seed !== null
        ? Number(body.seed)
        : ((globalThis.crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff) || 1);
      const negative_prompt = body.negative_prompt || "pink, purple, magenta, violet, neon pink, scary, dark, deformed, blurry";

      if (!prompt || typeof prompt !== "string") {
        return respond(json({ error: "Prompt is required and must be a string" }, 400, corsHeaders), "invalid_prompt");
      }

      if (prompt.length > MAX_PROMPT_CHARS) {
        return respond(json({ error: `Prompt is too long (max ${MAX_PROMPT_CHARS} characters)` }, 400, corsHeaders), "prompt_too_long");
      }

      if (typeof requestedModel !== "string" || !ALLOWED_MODELS.includes(requestedModel)) {
        return respond(json({ error: "Unsupported model", allowed: ALLOWED_MODELS }, 400, corsHeaders), "unsupported_model");
      }

      if (!env.AI) {
        return respond(json({
          error: "Cloudflare Workers AI binding is missing.",
          hint: "Ensure your wrangler.toml or Cloudflare dashboard has the AI binding configured under `[ai] binding = 'AI'`."
        }, 500, corsHeaders), "ai_binding_missing");
      }

      // Try the requested model, then the rest of the chain; remember every failure.
      const attempts = [];
      let bytes = null;
      let usedModel = "";

      const wantCutout = body.cutout === true;
      // `fallback: false` (reward studio): only the requested model, never the others in the chain, and drawn square.
      const onlyRequested = body.fallback === false;
      const kleinSize = onlyRequested ? { width: ITEM_SIDE, height: ITEM_SIDE } : {};
      const allowBase64Passthrough = !wantCutout && format !== "image" && format !== "binary";
      const syncQuota = shouldSyncQuota(request, url);
      const finish = async (outPayload, model, extra = {}) => {
        let finalBytes = outPayload;
        let cutDone = false;
        if (wantCutout) {
          const rawBytes = isBase64Descriptor(outPayload) ? base64ToBytes(outPayload.base64) : outPayload;
          ({ bytes: finalBytes, cutout: cutDone } = await cutoutBytes(env, rawBytes, traceFields));
        }
        const mimeType = cutDone
          ? "image/webp"
          : (isBase64Descriptor(finalBytes) ? finalBytes.mimeType : sniffMime(finalBytes));
        return { finalBytes, cutDone, mimeType, model, extra };
      };

      // "Change it": edit an existing picture. Never falls back to plain text-to-image,
      // because that would throw away the picture the child just made.
      // "item": a shop item in the style of up to 4 approved pictures, with the prompt as it is. No fallback either:
      // the other models can't see the style.
      if (body.mode === "edit" || body.mode === "item") {
        const mode = body.mode;
        const isItem = mode === "item";
        const source = isItem ? null : parseEditImage(body.image);
        const itemReferences = isItem ? parseReferenceImages(body.referenceImages, MAX_ITEM_REFERENCES) : [];
        if (isItem && !itemReferences.length) {
          return respond(json({ error: "Item mode needs referenceImages: 1 to 4 PNG/JPEG/WebP data URIs of at most 400 KB, under 512 x 512" }, 400, corsHeaders), "invalid_item_references", { mode });
        }
        if (!isItem && !source) {
          return respond(json({ error: "Edit mode needs image: a PNG/JPEG/WebP data URI of at most 2 MB" }, 400, corsHeaders), "invalid_edit_image", { mode: "edit" });
        }
        const editModels = !isItem && body.quality === "high" ? [FLUX2_KLEIN_9B, FLUX2_KLEIN] : [FLUX2_KLEIN];
        for (const model of editModels) {
          try {
            const result = await runModel(env, model, await buildKleinInput(isItem
              ? { prompt, seed, references: itemReferences, raw: true, width: ITEM_SIDE, height: ITEM_SIDE }
              : { prompt: buildEditPrompt(prompt), seed, references: [source], raw: true }));
            const out = await normalizeModelResult(result, allowBase64Passthrough);
            if (out.byteLength < 1000) throw new Error(`model returned only ${out.byteLength} bytes`);
            bytes = out;
            usedModel = model;
            break;
          } catch (editErr) {
            if (editErr instanceof DailyCapError) throw editErr;
            const message = String(editErr && editErr.message ? editErr.message : editErr).slice(0, 300);
            logEvent("warn", isItem ? "item_failed" : "edit_failed", { ...traceFields, model, message });
            attempts.push({ model, error: message });
          }
        }
        if (!bytes) {
          return respond(json({
            error: isItem ? "Failed to draw the item" : "Failed to edit image",
            details: attempts.map(a => `${a.model}: ${a.error}`).join(" | "),
            attempts
          }, 502, corsHeaders), isItem ? "image_item_failed" : "image_edit_failed", { mode, failedModels: attempts.length });
        }
        const done = await finish(bytes, usedModel);
        const dailyUsage = await resolveOrScheduleDailyQuota(env, ctx, {
          model: usedModel,
          route: url.pathname,
          traceFields,
          traceContext: trace,
          syncQuota
        });
        return respond(imageResponse(done.finalBytes, done.mimeType, format, {
          model: usedModel, cutout: wantCutout ? done.cutDone : undefined, edited: isItem ? undefined : true, usedReferences: isItem ? itemReferences.length : undefined, prompt, seed, attempts
        }, { ...corsHeaders, ...quotaHeaders(dailyUsage) }), isItem ? "image_item" : "image_edited", {
          mode,
          edited: !isItem,
          model: usedModel,
          failedModels: attempts.length,
          cutout: wantCutout ? done.cutDone : false,
          bytes: done.finalBytes.byteLength,
          ...(dailyUsage ? {
            dailyCount: dailyUsage.count,
            dailyLimit: dailyUsage.limit,
            dailyRemaining: dailyUsage.remaining,
            utcDate: dailyUsage.date
          } : {})
        });
      }

      // Reference pictures first: same characters on every page (FLUX.2 klein).
      const references = parseReferenceImages(body.referenceImages);
      if (references.length) {
        try {
          const result = await runModel(env, FLUX2_KLEIN, await buildKleinInput({ prompt, seed, references, ...kleinSize }));
          const out = await normalizeModelResult(result, allowBase64Passthrough);
          if (out.byteLength < 1000) throw new Error(`model returned only ${out.byteLength} bytes`);
          bytes = out;
          usedModel = FLUX2_KLEIN;
        } catch (kleinErr) {
          if (kleinErr instanceof DailyCapError) throw kleinErr;
          const message = String(kleinErr && kleinErr.message ? kleinErr.message : kleinErr).slice(0, 300);
          logEvent("warn", "model_failed", { ...traceFields, model: FLUX2_KLEIN, withReferences: true, message });
          attempts.push({ model: FLUX2_KLEIN, error: message });
        }
      }

      // The requested model goes first. Only when klein 4B has just failed with the references does the chain start
      // at its own first model instead of trying klein again straight away.
      const firstModel = attempts.length && requestedModel === FLUX2_KLEIN ? MODEL_CHAIN[0] : requestedModel;
      const order = onlyRequested
        ? (attempts.some(a => a.model === requestedModel) ? [] : [requestedModel])
        : buildModelOrder(firstModel);
      for (const model of bytes ? [] : order) {
        try {
          const result = await runModel(env, model, await buildModelInput(model, { prompt, seed, negative_prompt, ...kleinSize }));
          const out = await normalizeModelResult(result, allowBase64Passthrough);
          if (out.byteLength < 1000) throw new Error(`model returned only ${out.byteLength} bytes`);
          bytes = out;
          usedModel = model;
          break;
        } catch (aiErr) {
          if (aiErr instanceof DailyCapError) throw aiErr;
          const message = String(aiErr && aiErr.message ? aiErr.message : aiErr).slice(0, 300);
          logEvent("warn", "model_failed", { ...traceFields, model, message });
          attempts.push({ model, error: message });
        }
      }

      if (!bytes) {
        return respond(json({
          error: "Failed to generate image",
          details: attempts.map(a => `${a.model}: ${a.error}`).join(" | "),
          attempts
        }, 502, corsHeaders), "image_generation_failed", { mode: "generate", failedModels: attempts.length });
      }

      const done = await finish(bytes, usedModel);
      const dailyUsage = await resolveOrScheduleDailyQuota(env, ctx, {
        model: usedModel,
        route: url.pathname,
        traceFields,
        traceContext: trace,
        syncQuota
      });
      return respond(imageResponse(done.finalBytes, done.mimeType, format, {
        model: usedModel,
        cutout: wantCutout ? done.cutDone : undefined,
        attempts,
        usedReferences: usedModel === FLUX2_KLEIN ? references.length : 0,
        prompt,
        seed
      }, { ...corsHeaders, ...quotaHeaders(dailyUsage) }), "image_generated", {
        mode: "generate",
        model: usedModel,
        references: usedModel === FLUX2_KLEIN ? references.length : 0,
        failedModels: attempts.length,
        cutout: wantCutout ? done.cutDone : false,
        bytes: done.finalBytes.byteLength,
        ...(dailyUsage ? {
          dailyCount: dailyUsage.count,
          dailyLimit: dailyUsage.limit,
          dailyRemaining: dailyUsage.remaining,
          utcDate: dailyUsage.date
        } : {})
      });

    } catch (err) {
      if (err instanceof DailyCapError) {
        return respond(json({ error: "No more pictures today. Please try again tomorrow." }, 429, {
          ...corsHeaders,
          "Retry-After": String(Math.ceil((86_400_000 - (Date.now() % 86_400_000)) / 1000))
        }), "daily_cap_reached", { message: err.message });
      }
      // The details go to the logs, not to the caller.
      return respond(json({ error: "Failed to generate image" }, 500, corsHeaders), "request_failed", {
        message: String(err && err.message ? err.message : err).slice(0, 300)
      });
    }
  }
};

/** Raw image or JSON data-URI response, depending on the requested format. */
function imageResponse(payload, mimeType, format, info, corsHeaders) {
  const resolvedMime = mimeType || (isBase64Descriptor(payload) ? payload.mimeType : sniffMime(payload));
  if (format === "image" || format === "binary") {
    const rawBytes = isBase64Descriptor(payload) ? base64ToBytes(payload.base64) : payload;
    return new Response(rawBytes, {
      status: 200,
      headers: {
        "Content-Type": resolvedMime,
        "X-Image-Model": info.model,
        "Cache-Control": "public, max-age=604800, immutable",
        ...corsHeaders
      }
    });
  }
  const base64 = isBase64Descriptor(payload) ? payload.base64 : arrayBufferToBase64(payload);
  return json({
    success: true,
    dataUri: `data:${resolvedMime};base64,${base64}`,
    mimeType: resolvedMime,
    model: info.model,
    fallbackFrom: info.attempts && info.attempts.length ? info.attempts : undefined,
    usedReferences: info.usedReferences,
    cutout: info.cutout,
    edited: info.edited,
    prompt: String(info.prompt).slice(0, 600),
    seed: info.seed
  }, 200, corsHeaders);
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...headers
    }
  });
}

function arrayBufferToBase64(bytes) {
  let binary = "";
  const len = bytes.byteLength;
  // Chunked: String.fromCharCode(...bigArray) overflows the stack on a full-size picture.
  for (let i = 0; i < len; i += 8192) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + 8192, len)));
  }
  return btoa(binary);
}

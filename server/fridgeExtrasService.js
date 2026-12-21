// Fridge extras (shared/fridgeExtras.js): NASA's space picture, one "On this day" fact and
// today's sunset, fetched once a day and cached. Public data only, so GET /api/fridge/extras
// answers any device (the Pi's fridge gets the same thing inside /api/fridge/snapshot).
//
//   NASA_API_KEY        free key from api.nasa.gov (DEMO_KEY is used until one is set)
//   GEMINI_API_KEY      retells the history fact for kids (without it a strict word filter picks one)
//   WEATHER_LAT / LON   where the sunset is (default: Worcester, same as the weather card)
//   FRIDGE_EXTRAS_DISABLED=true   turn it all off
import { apodUrl, parseApod, onThisDayUrl, pickOnThisDay, ON_THIS_DAY_PROMPT, cleanKidFact, plainKidFact, sunUrl, parseSun } from '../shared/fridgeExtras.js';
import { dayKey, DEFAULT_TIME_ZONE } from '../shared/familyInsights.js';
import { ensureGeminiClient } from './geminiService.js';
import { logGeminiUsage, startGeminiTimer } from '../shared/storyEngine/geminiUsage.js';
import { weatherPlaceFromEnv } from './weatherService.js';
import { logger } from './logger.js';
import { tracedFetch } from './tracedFetch.js';

const FAIL_RETRY_MS = 30 * 60 * 1000;
const FACT_MODEL = 'gemini-3.1-flash-lite';

async function getJson(fetchImpl, url, timeoutMs = 10000, target = '') {
  const res = await tracedFetch(
    url,
    { headers: { Accept: 'application/json', 'User-Agent': 'little-heroes-family-fridge' } },
    { fetchImpl, timeoutMs, target }
  );
  if (!res.ok) throw new Error(`${new URL(url).hostname} returned ${res.status}`);
  return res.json();
}

export async function geminiKidFact(events, { getClient = ensureGeminiClient, env = process.env } = {}) {
  if (!(env.GEMINI_API_KEY || env.VITE_GEMINI_API_KEY)) return null;
  const ai = await getClient();
  if (!ai?.models?.generateContent || !events.length) return null;
  const list = events.map((e) => `${e.year}: ${e.text}`).join('\n');
  const elapsed = startGeminiTimer();
  try {
    const response = await ai.models.generateContent({
      model: FACT_MODEL,
      contents: list,
      config: { systemInstruction: ON_THIS_DAY_PROMPT, maxOutputTokens: 80, temperature: 0.4 }
    });
    const fact = cleanKidFact(response?.text);
    logGeminiUsage({
      feature: 'fridge_extras',
      model: FACT_MODEL,
      response,
      latencyMs: elapsed(),
      outcome: fact ? 'ok' : 'fallback_plain',
      fallbackUsed: !fact
    });
    return fact;
  } catch (err) {
    logGeminiUsage({
      feature: 'fridge_extras',
      model: FACT_MODEL,
      response: null,
      latencyMs: elapsed(),
      outcome: 'error',
      fallbackUsed: true,
      errorCode: err?.status ?? err?.code ?? err?.name ?? 'error'
    });
    throw err;
  }
}

export function createFridgeExtrasService({ env = process.env, fetchImpl = globalThis.fetch, now = () => Date.now(), kidFact = geminiKidFact } = {}) {
  // One slot per extra: { day, value, failedAt }
  const slots = { space: {}, history: {}, sun: {} };
  const inFlight = { space: null, history: null, sun: null };

  async function daily(name, today, load) {
    const slot = slots[name];
    if (slot.day === today && slot.value) return slot.value;
    if (slot.day === today && slot.failedAt && now() - slot.failedAt < FAIL_RETRY_MS) return slot.stale || null;
    if (inFlight[name] && inFlight[name].day === today) return inFlight[name].promise;
    // Start the body after a tick, so even a fetch that throws at once finds `promise` set when `finally` runs.
    const promise = Promise.resolve().then(async () => {
      try {
        const value = await load();
        slots[name] = { day: today, value, stale: value || slot.stale || null };
        return value;
      } catch (err) {
        logger.warn(`Fridge ${name} unavailable`, { event: 'fridge_extras_unavailable', slot: name, error: String(err?.message || err).slice(0, 300) });
        slots[name] = { day: today, value: null, failedAt: now(), stale: slot.value || slot.stale || null };
        return slots[name].stale;
      } finally {
        if (inFlight[name]?.promise === promise) inFlight[name] = null;
      }
    });
    inFlight[name] = { day: today, promise };
    return promise;
  }

  /** { space, history, sun } for today; any of them may be null. Never throws. */
  async function get() {
    if (env.FRIDGE_EXTRAS_DISABLED === 'true' || typeof fetchImpl !== 'function') return { space: null, history: null, sun: null };
    const timeZone = env.CALENDAR_TIME_ZONE || env.REPORT_TIME_ZONE || DEFAULT_TIME_ZONE;
    const today = dayKey(now(), timeZone);
    const [, mm, dd] = today.split('-');
    const [space, history, sun] = await Promise.all([
      daily('space', today, async () => parseApod(await getJson(fetchImpl, apodUrl(env.NASA_API_KEY || 'DEMO_KEY'), 10000, 'nasa:apod'))),
      daily('history', today, async () => {
        const events = pickOnThisDay(await getJson(fetchImpl, onThisDayUrl(mm, dd), 10000, 'wikipedia:onthisday'));
        let fact = null;
        try { fact = cleanKidFact(await kidFact(events)); } catch { fact = null; }
        const pick = events[0];
        const text = fact || plainKidFact(pick);
        return text ? { text, source: 'Wikipedia', link: pick?.link || '' } : null;
      }),
      daily('sun', today, async () => {
        const { lat, lon } = weatherPlaceFromEnv(env);
        return parseSun(await getJson(fetchImpl, sunUrl(lat, lon, today, timeZone), 10000, 'sunrise-sunset:sun'));
      })
    ]);
    return { space, history, sun };
  }

  async function handleExtrasRequest(req, res) {
    res.setHeader('Cache-Control', 'public, max-age=900');
    return res.json(await get());
  }

  return { get, handleExtrasRequest };
}

export const fridgeExtrasService = createFridgeExtrasService();

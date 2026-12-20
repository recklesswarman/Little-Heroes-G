import { timingSafeEqual } from 'node:crypto';
import { tracedFetch } from './tracedFetch.js';
import { getClientIp, logSecurityEvent, shouldLogSecurityEvent } from './securityLogger.js';
import { logger as defaultLogger } from './logger.js';

// Rex's everyday offline voice on the family Raspberry Pi (/api/local/*).
//
//   PIPER_URL / PIPER_TTS_URL       Piper HTTP server, POST /synthesize -> WAV
//   WHISPER_CPP_URL / WHISPER_URL   whisper.cpp server, POST /inference -> {text}
//
// Shares PIPER_URL / WHISPER_CPP_URL with the voice lab (server/voiceLabService.js).
// When neither is set (Firebase, GitHub Pages) the routes answer 503 and the client
// keeps using the browser's Web Speech API. Parent alerts live in server/ntfyService.js.

const TTS_MAX_CHARS = 600;
const STT_MAX_BYTES = 5 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 30000;
// Recording formats browsers produce, mapped to the file extension whisper/ffmpeg expects.
const STT_CONTENT_TYPES = Object.freeze({
  'audio/webm': 'webm', 'video/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'mp4',
  'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav',
  'application/octet-stream': 'webm'
});

function trimSlash(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

export function getLocalAiConfig(env = process.env) {
  const piperUrl = trimSlash(env.PIPER_TTS_URL || env.PIPER_URL);
  // Moonshine (scripts/pi/voice-extras): fast speech-to-text for the Read-Along reading check.
  // On by default on the Pi (where Piper is set up); MOONSHINE_URL=off turns it off.
  const moonshine = env.MOONSHINE_URL === 'off' ? '' : trimSlash(env.MOONSHINE_URL || (piperUrl ? 'http://127.0.0.1:5010' : ''));
  return {
    piperUrl,
    whisperUrl: trimSlash(env.WHISPER_URL || env.WHISPER_CPP_URL),
    moonshineUrl: /^https?:\/\//i.test(moonshine) ? moonshine : ''
  };
}

// The timer covers reading the body too (`read`), so a stalled upstream can't hang a request.
async function fetchWithTimeout(url, init = {}, timeoutMs = UPSTREAM_TIMEOUT_MS, fetchImpl = globalThis.fetch, read = null) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await tracedFetch(url, { ...init, signal: controller.signal }, { fetchImpl, logErrorBody: false });
    if (!read) return res;
    return { res, data: res.ok ? await read(res) : null };
  } finally {
    clearTimeout(timer);
  }
}

// These routes reach services on the family Pi, so only answer devices on the home
// network or the family Tailscale network. Uses the TCP peer address, never
// X-Forwarded-For, so it can't be spoofed with a header.
export function isFamilyNetworkAddress(address) {
  const ip = String(address || '').replace(/^::ffff:/i, '').trim();
  if (!ip) return false;
  if (ip === '::1' || ip.startsWith('127.')) return true;
  if (/^10\./.test(ip) || /^192\.168\./.test(ip)) return true;
  const m = ip.match(/^(\d+)\.(\d+)\./);
  if (m) {
    const a = Number(m[1]); const b = Number(m[2]);
    if (a === 172 && b >= 16 && b <= 31) return true;   // private
    if (a === 100 && b >= 64 && b <= 127) return true;  // Tailscale CGNAT range
    if (a === 169 && b === 254) return true;            // link-local
    return false;
  }
  const lower = ip.toLowerCase();
  return lower.startsWith('fd') || lower.startsWith('fc') || lower.startsWith('fe80:'); // ULA (incl. Tailscale) / link-local
}

// A request is from the family network when its TCP peer is a home/Tailscale address
// and it did not arrive through a public tunnel or proxy (Cloudflare Tunnel connects
// from 127.0.0.1 but always adds CF-Connecting-IP).
// Requests that came through a proxy (Cloudflare Tunnel, Tailscale Funnel/Serve) reach
// us from 127.0.0.1 but carry forwarding headers, so they never count as the family LAN.
function arrivedThroughProxy(headers) {
  return Boolean(headers['cf-connecting-ip'] || headers['cf-ray'] || headers['x-forwarded-for']
    || headers['tailscale-funnel-request'] || headers['forwarded']);
}

export function isFamilyNetworkRequest(req) {
  const headers = req.headers || {};
  if (arrivedThroughProxy(headers)) return false;
  return isFamilyNetworkAddress(req.socket?.remoteAddress ?? req.connection?.remoteAddress);
}

// App Hosting relays Rex's voice to the Pi through Tailscale Funnel with this shared
// secret (LOCAL_AI_RELAY_TOKEN on the Pi = PI_RELAY_TOKEN secret on App Hosting).
export function hasValidRelayToken(req, env = process.env) {
  const expected = String(env.LOCAL_AI_RELAY_TOKEN || '');
  if (expected.length < 24) return false;
  const header = req.headers?.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const given = Buffer.from(header.slice(7));
  const want = Buffer.from(expected);
  return given.length === want.length && timingSafeEqual(given, want);
}

function isAllowedCaller(req, env) {
  return env.LOCAL_AI_ALLOW_ANY_NETWORK === 'true' || isFamilyNetworkRequest(req) || hasValidRelayToken(req, env);
}

/** Family network, or App Hosting with the relay token (also used by server/storyAudioService.js). */
export function isAllowedLocalCaller(req, env = process.env) {
  return isAllowedCaller(req, env);
}

function rejectOutsideFamilyNetwork(req, res, env) {
  if (isAllowedCaller(req, env)) return false;
  const ip = getClientIp(req);
  if (shouldLogSecurityEvent(`local_ai|off_family_network|${ip}`)) {
    logSecurityEvent({
      service: 'local-ai',
      event: 'local_ai_access_rejected',
      route: req?.originalUrl || req?.url || '/api/local',
      method: req?.method || 'POST',
      statusCode: 403,
      ip,
      reason: 'off_family_network'
    });
  }
  res.status(403).json({ error: 'Local Pi services are only available on the family network', fallback: 'web-speech' });
  return true;
}

async function probe(url, init, fetchImpl, { logger = defaultLogger, service = 'unknown' } = {}) {
  if (!url) return false;
  try {
    const res = await fetchWithTimeout(url, init, 2500, fetchImpl);
    if (res.status >= 500) {
      logger.warn('Local AI health probe failed', {
        event: 'local_ai_probe_failed',
        service,
        status: res.status
      });
      return false;
    }
    return true;
  } catch (err) {
    logger.warn('Local AI health probe threw error', {
      event: 'local_ai_probe_failed',
      service,
      errorMessage: err instanceof Error ? err.message : String(err)
    });
    return false;
  }
}

async function probeVoiceExtras(baseUrl, fetchImpl, { logger = defaultLogger } = {}) {
  if (!baseUrl) {
    return { reachable: false, kokoro: false, moonshine: false, health: null };
  }
  try {
    const res = await fetchWithTimeout(`${baseUrl}/health`, { method: 'GET' }, 2500, fetchImpl);
    if (!res.ok || res.status >= 500) {
      logger.warn('Local AI health probe failed', {
        event: 'local_ai_probe_failed',
        service: 'voice_extras',
        status: res.status
      });
      return { reachable: false, kokoro: false, moonshine: false, health: null };
    }
    const data = typeof res.json === 'function' ? await res.json().catch(() => null) : null;
    const health = data && typeof data === 'object' ? data : null;
    return {
      reachable: true,
      kokoro: Boolean(health?.kokoro),
      moonshine: Boolean(health?.moonshine),
      health
    };
  } catch (err) {
    logger.warn('Local AI health probe threw error', {
      event: 'local_ai_probe_failed',
      service: 'voice_extras',
      errorMessage: err instanceof Error ? err.message : String(err)
    });
    return { reachable: false, kokoro: false, moonshine: false, health: null };
  }
}

function resolveKokoroUrl(env, piperUrl) {
  const onPi = Boolean(piperUrl || env.KOKORO_URL);
  const raw = env.KOKORO_URL === 'off' ? '' : trimSlash(env.KOKORO_URL || (onPi ? 'http://127.0.0.1:5010' : ''));
  return /^https?:\/\//i.test(raw) ? raw : '';
}

/** Builds the Express handlers. `fetchImpl`, `env`, `logger`, and `getStoryAudioStatus` are injectable for tests. */
export function createLocalAiHandlers({
  env = process.env,
  fetchImpl = globalThis.fetch,
  logger = defaultLogger,
  getStoryAudioStatus = null
} = {}) {
  const cfg = () => getLocalAiConfig(env);

  async function handleStatus(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (!isAllowedCaller(req, env)) {
      return res.status(403).json({
        tts: false,
        stt: false,
        error: 'Local Pi services are only available on the family network'
      });
    }
    const { piperUrl, whisperUrl, moonshineUrl } = cfg();
    const kokoroUrl = resolveKokoroUrl(env, piperUrl);
    const voiceExtrasUrl = moonshineUrl || kokoroUrl;

    const [tts, stt, extras] = await Promise.all([
      probe(piperUrl && `${piperUrl}/voices`, { method: 'GET' }, fetchImpl, { logger, service: 'piper' }),
      probe(whisperUrl && `${whisperUrl}/`, { method: 'GET' }, fetchImpl, { logger, service: 'whisper' }),
      probeVoiceExtras(voiceExtrasUrl, fetchImpl, { logger })
    ]);

    const storyAudio = typeof getStoryAudioStatus === 'function'
      ? getStoryAudioStatus()
      : {
          configured: Boolean(kokoroUrl),
          queueDepth: 0,
          pendingCount: 0,
          failedCount: 0,
          oldestQueuedMs: 0,
          running: false,
          recentRenderMs: null
        };

    const configuredCount = (piperUrl ? 1 : 0) + (whisperUrl ? 1 : 0) + (voiceExtrasUrl ? 1 : 0);
    const healthyCount = (tts ? 1 : 0) + (stt ? 1 : 0) + ((extras.kokoro || extras.moonshine) ? 1 : 0);
    const httpStatus = (configuredCount === 0 || healthyCount === 0) ? 503 : 200;

    const voiceExtras = {
      configured: Boolean(voiceExtrasUrl),
      reachable: extras.reachable
    };
    if (extras.health) {
      if (typeof extras.health.ffmpeg === 'boolean') voiceExtras.ffmpeg = extras.health.ffmpeg;
      if (extras.health.modelsLoaded && typeof extras.health.modelsLoaded === 'object') {
        voiceExtras.modelsLoaded = extras.health.modelsLoaded;
      }
      if (Number.isFinite(Number(extras.health.consecutiveErrors))) {
        voiceExtras.consecutiveErrors = Number(extras.health.consecutiveErrors);
      }
      if (extras.health.lockWaitMs !== undefined) {
        voiceExtras.lockWaitMs = extras.health.lockWaitMs;
      }
    }

    return res.status(httpStatus).json({
      tts,
      stt,
      kokoro: extras.kokoro,
      moonshine: extras.moonshine,
      piper: { configured: Boolean(piperUrl), ok: tts },
      whisper: { configured: Boolean(whisperUrl), ok: stt },
      voiceExtras,
      storyAudio
    });
  }

  async function handleTts(req, res) {
    if (rejectOutsideFamilyNetwork(req, res, env)) return;
    const { piperUrl } = cfg();
    if (!piperUrl) return res.status(503).json({ error: 'Local voice is not configured', fallback: 'web-speech' });
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) return res.status(400).json({ error: 'text is required' });
    if (text.length > TTS_MAX_CHARS) return res.status(413).json({ error: `text must be ${TTS_MAX_CHARS} characters or fewer` });

    const payload = { text };
    if (typeof req.body?.voice === 'string' && /^[A-Za-z0-9_.-]{1,80}$/.test(req.body.voice)) payload.voice = req.body.voice;
    const lengthScale = Number(req.body?.length_scale);
    if (Number.isFinite(lengthScale) && lengthScale >= 0.5 && lengthScale <= 2) payload.length_scale = lengthScale;

    try {
      const { res: upstream, data } = await fetchWithTimeout(`${piperUrl}/synthesize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }, UPSTREAM_TIMEOUT_MS, fetchImpl, (r) => r.arrayBuffer());
      if (!upstream.ok) {
        logger.warn('Local TTS upstream returned non-OK status; falling back to web-speech', {
          event: 'local_tts_fallback',
          service: 'piper',
          fallback: 'web-speech',
          status: upstream.status,
          reason: 'upstream_status'
        });
        return res.status(502).json({ error: `Piper returned ${upstream.status}`, fallback: 'web-speech' });
      }
      const audio = Buffer.from(data);
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Cache-Control', 'no-store');
      return res.send(audio);
    } catch (err) {
      logger.warn('Local TTS upstream request failed; falling back to web-speech', {
        event: 'local_tts_fallback',
        service: 'piper',
        fallback: 'web-speech',
        reason: 'request_error',
        errorMessage: err instanceof Error ? err.message : String(err)
      });
      return res.status(502).json({ error: 'Local voice is unavailable', fallback: 'web-speech' });
    }
  }

  /** Moonshine transcript, or null when it is off or fails (then Whisper takes over). */
  async function moonshine(body, contentType) {
    const { moonshineUrl } = cfg();
    if (!moonshineUrl) return null;
    try {
      const { res: upstream, data } = await fetchWithTimeout(`${moonshineUrl}/moonshine`, {
        method: 'POST', headers: { 'Content-Type': contentType }, body
      }, 20000, fetchImpl, (r) => r.json().catch(() => ({})));
      if (!upstream.ok) {
        logger.warn('Moonshine STT returned non-OK status', {
          event: 'local_stt_moonshine_failed',
          service: 'moonshine',
          status: upstream.status,
          reason: 'upstream_status'
        });
        return null;
      }
      if (typeof data?.text !== 'string') {
        logger.warn('Moonshine STT returned invalid payload', {
          event: 'local_stt_moonshine_failed',
          service: 'moonshine',
          status: upstream.status,
          reason: 'invalid_payload'
        });
        return null;
      }
      return data.text.replace(/\s+/g, ' ').trim();
    } catch (err) {
      logger.warn('Moonshine STT request failed', {
        event: 'local_stt_moonshine_failed',
        service: 'moonshine',
        reason: 'request_error',
        errorMessage: err instanceof Error ? err.message : String(err)
      });
      return null;
    }
  }

  // Read-Along reading check: Moonshine first (fast on the Pi), Whisper if it is not there.
  async function handleSttFast(req, res) {
    return handleStt(req, res, { fast: true });
  }

  async function handleStt(req, res, { fast = false } = {}) {
    if (rejectOutsideFamilyNetwork(req, res, env)) return;
    const { whisperUrl, moonshineUrl } = cfg();
    if (!whisperUrl && !(fast && moonshineUrl)) return res.status(503).json({ error: 'Local speech recognition is not configured', fallback: 'web-speech' });
    const body = req.body;
    // Explicit string/array guards (CodeQL type-confusion): only a raw Buffer is accepted.
    if (typeof body === 'string' || Array.isArray(body) || !Buffer.isBuffer(body) || body.length === 0) return res.status(400).json({ error: 'Send the recorded audio as the request body' });
    if (body.length > STT_MAX_BYTES) return res.status(413).json({ error: 'Recording is too long' });

    const rawType = req.headers?.['content-type'];
    const requested = typeof rawType === 'string' ? rawType.split(';')[0].trim().toLowerCase() : '';
    const contentType = Object.hasOwn(STT_CONTENT_TYPES, requested) ? requested : 'audio/webm';
    const ext = STT_CONTENT_TYPES[contentType];
    if (fast) {
      const quick = await moonshine(body, contentType);
      if (quick !== null) return res.json({ text: quick, engine: 'moonshine' });
      if (!whisperUrl) {
        logger.warn('Moonshine STT unavailable and Whisper is not configured; falling back to web-speech', {
          event: 'local_stt_fallback',
          from: 'moonshine',
          to: 'web-speech',
          reason: 'whisper_unconfigured'
        });
        return res.status(502).json({ error: 'Local speech recognition is unavailable', fallback: 'web-speech' });
      }
      logger.warn('Moonshine STT unavailable; falling back to Whisper', {
        event: 'local_stt_fallback',
        from: 'moonshine',
        to: 'whisper',
        reason: moonshineUrl ? 'moonshine_unavailable' : 'moonshine_unconfigured'
      });
    }
    const form = new FormData();
    form.append('file', new Blob([body], { type: contentType }), `speech.${ext}`);
    form.append('response_format', 'json');
    form.append('temperature', '0.0');

    try {
      const { res: upstream, data } = await fetchWithTimeout(`${whisperUrl}/inference`, { method: 'POST', body: form },
        UPSTREAM_TIMEOUT_MS, fetchImpl, (r) => r.json().catch(() => ({})));
      if (!upstream.ok) {
        logger.warn('Whisper STT returned non-OK status; falling back to web-speech', {
          event: 'local_stt_fallback',
          from: 'whisper',
          to: 'web-speech',
          status: upstream.status,
          reason: 'upstream_status'
        });
        return res.status(502).json({ error: `Whisper returned ${upstream.status}`, fallback: 'web-speech' });
      }
      const text = String(data?.text || '').replace(/\s+/g, ' ').trim();
      return res.json({ text });
    } catch (err) {
      logger.warn('Whisper STT request failed; falling back to web-speech', {
        event: 'local_stt_fallback',
        from: 'whisper',
        to: 'web-speech',
        reason: 'request_error',
        errorMessage: err instanceof Error ? err.message : String(err)
      });
      return res.status(502).json({ error: 'Local speech recognition is unavailable', fallback: 'web-speech' });
    }
  }


  return { handleStatus, handleTts, handleStt, handleSttFast, STT_MAX_BYTES };
}

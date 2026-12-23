import 'dotenv/config';
import express from 'express';
import compression from 'compression';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { getRequestIp, resolveTrustProxyHops } from './server/requestRateLimit.js';
import { createRateLimitHandler } from './server/securityLogger.js';
import { createLocalAiHandlers } from './server/localAiService.js';
import { createApiCors } from './server/corsPolicy.js';
import { createPiRelayHandlers, getPiRelayConfig, RELAY_MAX_AUDIO_BYTES } from './server/piRelayService.js';
import { createRequireHouseholdMemberMiddleware } from './server/householdMemberAuth.js';
import { handleTelemetryErrorRequest, MAX_TELEMETRY_BYTES } from './server/telemetryService.js';
import { handleRumTelemetryRequest, handleRumHealthRequest, MAX_RUM_BYTES } from './server/rumTelemetryService.js';
import { createRexRelay } from './server/rexAgyRelay.js';
import { netGuardService } from './server/netGuardService.js';
import { mountMealsRoutes } from './server/mealsService.js';
import { mountPhet } from './server/phetService.js';
import { createStoryAudioService } from './server/storyAudioService.js';
import { handleVoiceSttRequest, handleVoiceTtsRequest, handleVoiceStatusRequest, MAX_AUDIO_BYTES } from './server/voiceLabService.js';
import { createReadinessHandler, createErrorMiddleware, registerProcessHandlers } from './server/serverHealth.js';
import { logger, ignoreExpectedError, traceMiddleware } from './server/logger.js';
import { runUpgradeWithTraceContext } from './server/traceContext.js';

const lazyModule = (modulePath) => {
  let promise = null;
  return () => {
    // A failed import must not stay cached, or one transient error breaks the route until restart.
    if (!promise) promise = import(modulePath).catch((err) => { promise = null; throw err; });
    return promise;
  };
};

const lazyHandler = (modulePath, exportName) => {
  const load = lazyModule(modulePath);
  return async (req, res, next) => {
    try {
      const mod = await load();
      return await mod[exportName](req, res, next);
    } catch (err) {
      if (typeof next === 'function') return next(err);
      if (!res.headersSent) res.status(500).json({ error: 'Internal server error' });
    }
  };
};

const lazyMethod = (modulePath, exportName, methodName) => {
  const load = lazyModule(modulePath);
  return async (req, res, next) => {
    try {
      const mod = await load();
      return await mod[exportName][methodName](req, res, next);
    } catch (err) {
      if (typeof next === 'function') return next(err);
      if (!res.headersSent) res.status(500).json({ error: 'Internal server error' });
    }
  };
};

const loadGeminiService = lazyModule('./server/geminiService.js');
const handleChatRequest = lazyHandler('./server/geminiService.js', 'handleChatRequest');
const handleBedtimeStoryRequest = lazyHandler('./server/geminiService.js', 'handleBedtimeStoryRequest');
const handlePictureCheckRequest = lazyHandler('./server/geminiService.js', 'handlePictureCheckRequest');
const handleLiveTicketRequest = lazyHandler('./server/geminiService.js', 'handleLiveTicketRequest');
const requireImageAuth = lazyHandler('./server/imageGenService.js', 'requireImageAuth');
const handleStoryIllustrationRequest = lazyHandler('./server/imageGenService.js', 'handleStoryIllustrationRequest');
const handleDictionaryRequest = lazyHandler('./server/dictionaryService.js', 'handleDictionaryRequest');
const handlePhonicsRequest = lazyHandler('./server/phonicsService.js', 'handlePhonicsRequest');
const handleStoryWeaverBooksRequest = lazyHandler('./server/storyweaverService.js', 'handleStoryWeaverBooksRequest');
const handleNotifyRequest = lazyHandler('./server/ntfyService.js', 'handleNotifyRequest');
const handleRexAgentRequest = lazyHandler('./server/rexAgentService.js', 'handleRexAgentRequest');
const handleWeeklyReportRequest = lazyHandler('./server/weeklyReportService.js', 'handleWeeklyReportRequest');
const handleFridgeSnapshot = lazyHandler('./server/fridgeService.js', 'handleFridgeSnapshot');
const calendarService = {
  handlePlanRequest: lazyMethod('./server/calendarService.js', 'calendarService', 'handlePlanRequest'),
  handleLocalRelayRequest: lazyMethod('./server/calendarService.js', 'calendarService', 'handleLocalRelayRequest')
};
const fridgeExtrasService = {
  handleExtrasRequest: lazyMethod('./server/fridgeExtrasService.js', 'fridgeExtrasService', 'handleExtrasRequest')
};
const loadStreamTelemetryService = lazyModule('./server/streamTelemetryService.js');
const streamTelemetryService = {
  handleIngest: lazyMethod('./server/streamTelemetryService.js', 'streamTelemetryService', 'handleIngest'),
  handleHealth: lazyMethod('./server/streamTelemetryService.js', 'streamTelemetryService', 'handleHealth'),
  stop: () => {
    return loadStreamTelemetryService()
      .then(async (mod) => {
        await mod.streamTelemetryService.stop();
        return mod.streamTelemetryService.flush();
      })
      .catch((err) => {
        logger.warn('Stream telemetry shutdown flush failed', {
          event: 'stream_telemetry_shutdown_flush_failed',
          service: 'server',
          op: 'streamTelemetryStop',
          error: err
        });
      });
  }
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const trustProxyHops = resolveTrustProxyHops();
app.set('trust proxy', trustProxyHops > 0 ? trustProxyHops : false);
const PORT = process.env.PORT || 3000;

// gzip/brotli for text responses: the app script (about 5.5 MB) goes over the wire as about 1.5 MB. The default
// filter skips responses that are already compressed (images, audio) and anything a client asks not to compress.
app.use(compression());
// Unified W3C Trace Context + X-Request-Id + JSON completion logging middleware (AsyncLocalStorage)
// mounted once before CORS, /api/rex, and express.json().
app.use(traceMiddleware());
const staticRequestLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 600,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getRequestIp(req)),
  handler: createRateLimitHandler('staticRequestLimiter', { getIp: getRequestIp })
});

// Cross-origin access for the family's static sites only (see server/corsPolicy.js).
app.use('/api', createApiCors());

// First-party client error telemetry beacon (server/telemetryService.js): allowlisted fields
// only, 8 KB cap, per-network rate limit, logged to this server's structured log and nowhere
// else. Mounted before express.json({ limit: '2mb' }) so payloads over 8 KB get 413.
const telemetryLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getRequestIp(req)),
  handler: createRateLimitHandler('telemetryLimiter', { getIp: getRequestIp })
});
const telemetryBodyParser = express.text({
  type: ['application/json', 'text/plain'],
  limit: MAX_TELEMETRY_BYTES
});
app.post(
  '/api/telemetry/errors',
  telemetryLimiter,
  telemetryBodyParser,
  (err, req, res, next) => {
    if (!err) return next();
    const status = err.status || err.statusCode || 400;
    if (status === 413 || err.type === 'entity.too.large') {
      return res.status(413).json({ ok: false, error: 'Telemetry payload exceeds 8 KB limit.' });
    }
    return res.status(400).json({ ok: false, error: 'Invalid telemetry payload.' });
  },
  handleTelemetryErrorRequest
);

// First-party RUM & Web Vitals beacon (server/rumTelemetryService.js): allowlisted metrics
// and PWA/boot lifecycle events only, 8 KB cap, per-IP rate limit, structured client_rum logs.
// Mounted before express.json({ limit: '2mb' }) so payloads over 8 KB receive HTTP 413.
const rumTelemetryLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getRequestIp(req)),
  handler: createRateLimitHandler('rumTelemetryLimiter', { getIp: getRequestIp })
});
const rumBodyParser = express.text({
  type: ['application/json', 'text/plain'],
  limit: MAX_RUM_BYTES
});
app.post(
  '/api/telemetry/rum',
  rumTelemetryLimiter,
  rumBodyParser,
  (err, req, res, next) => {
    if (!err) return next();
    const status = err.status || err.statusCode || 400;
    if (status === 413 || err.type === 'entity.too.large') {
      return res.status(413).json({ ok: false, error: 'RUM payload exceeds 8 KB limit.' });
    }
    return res.status(400).json({ ok: false, error: 'Invalid RUM payload.' });
  },
  handleRumTelemetryRequest
);
app.get('/api/health/rum', rumTelemetryLimiter, handleRumHealthRequest);

// AI hero agent routes (/api/rex/chat, audio, battle-coach, quest-guide, parent-report,
// proactive) relay to the AGY Cloud Run service (server/rexAgyRelay.js). Mounted before
// express.json() so audio uploads pass through as-is; other /api/rex paths fall through.
const rexLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getRequestIp(req)),
  handler: createRateLimitHandler('rexLimiter', { getIp: getRequestIp })
});
app.use('/api/rex', rexLimiter, createRexRelay());

app.use(express.json({ limit: '2mb' }));

// Fast liveness probe. Cloud Run (and so App Hosting) answers /healthz itself with
// a 404 before the request reaches this app, so external checks of the hosted site
// use /api/health/live; /healthz stays for the Pi and local runs.
const sendLivenessOk = (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.status(200).type('text/plain').send('OK');
};
app.get('/healthz', sendLivenessOk);
app.get('/api/health/live', sendLivenessOk);

// Readiness probe verifying critical dependencies and non-critical integrations
app.get('/readyz', createReadinessHandler({ netGuardService }));

// Stream lifecycle telemetry & live health endpoints (server/streamTelemetryService.js)
const streamTelemetryLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getRequestIp(req)),
  handler: createRateLimitHandler('streamTelemetryLimiter', { getIp: getRequestIp })
});
app.post('/api/telemetry/streams', streamTelemetryLimiter, streamTelemetryService.handleIngest);
app.get('/api/health/streams', streamTelemetryLimiter, streamTelemetryService.handleHealth);

// Gemini API Endpoints
app.post('/api/gemini/chat', handleChatRequest);
app.post('/api/gemini/bedtime-story', handleBedtimeStoryRequest);
app.post('/api/gemini/picture-check', handlePictureCheckRequest);
app.post('/api/gemini/live-ticket', handleLiveTicketRequest);
// Rex with Gemini function calling over the kid's app snapshot (server/rexAgentService.js)
app.post('/api/rex/agent', handleRexAgentRequest);

// Voice narration is handled on the client via the Web Speech API in src/services/voiceService.js.

// Bedtime storybook illustration endpoint (Cloudflare Workers AI free image generator)
app.post('/api/story/illustration', requireImageAuth, handleStoryIllustrationRequest);
// Parent Studio AI image generation endpoint (same handler as story illustrations). Requires
// a verified Firebase ID token via requireImageAuth so unauthenticated callers cannot exhaust
// Cloudflare Workers AI quota; Parent Studio itself stays behind the Parent Portal PIN screen.
app.post('/api/ai/image', requireImageAuth, handleStoryIllustrationRequest);

// StoryWeaver picture-book search proxy (CC BY 4.0 books, attribution kept in the view)
app.get('/api/storyweaver/books', handleStoryWeaverBooksRequest);

// Tap-a-word meanings for stories (kid-filtered, cached; see server/dictionaryService.js)
app.get('/api/dictionary/define', handleDictionaryRequest);
// Tap-a-word "sound it out": CMU Pronouncing Dictionary -> kid sounds (server/phonicsService.js)
app.get('/api/phonics/word', handlePhonicsRequest);

// Parent alerts via the Pi's ntfy server (NTFY_URL / NTFY_TOPIC, see server/ntfyService.js)
app.post('/api/notify', handleNotifyRequest);
// Parent Portal "Send weekly report now" (the Sunday one runs on the Pi: scripts/pi/weekly-report.mjs)
app.post('/api/report/weekly', handleWeeklyReportRequest);

// Offline voice on the family Pi: Piper text-to-speech + whisper.cpp speech-to-text.
//  - On the Pi itself (PIPER_URL / WHISPER_CPP_URL) the routes call the Pi services directly.
//  - On a hosted server with PI_RELAY_URL + PI_RELAY_TOKEN (Firebase App Hosting), the same
//    routes relay to the Pi over Tailscale Funnel; the token stays on the server.
//  - Otherwise they answer 503 and the client keeps using the browser's Web Speech voice.
const voiceLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getRequestIp(req)),
  handler: createRateLimitHandler('voiceLimiter', { getIp: getRequestIp })
});
const rawAudio = (limit) => express.raw({ type: ['audio/*', 'video/webm', 'application/octet-stream'], limit });

if (getPiRelayConfig()) {
  const relay = createPiRelayHandlers({ logger });
  const requirePiRelayAuth = createRequireHouseholdMemberMiddleware({
    eventPrefix: 'pi_relay_auth',
    serviceName: 'Pi voice relay'
  });
  app.get('/api/voice/status', voiceLimiter, requirePiRelayAuth, relay.handleVoiceStatus);
  app.post('/api/voice/stt', voiceLimiter, requirePiRelayAuth, rawAudio(RELAY_MAX_AUDIO_BYTES), relay.handleVoiceStt);
  app.post('/api/voice/tts', voiceLimiter, requirePiRelayAuth, relay.handleVoiceTts);
  app.get('/api/local/status', voiceLimiter, requirePiRelayAuth, relay.handleLocalStatus);
  app.post('/api/local/tts', voiceLimiter, requirePiRelayAuth, relay.handleLocalTts);
  app.post('/api/local/stt', voiceLimiter, requirePiRelayAuth, rawAudio(RELAY_MAX_AUDIO_BYTES), relay.handleLocalStt);
  app.post('/api/local/stt-fast', voiceLimiter, requirePiRelayAuth, rawAudio(RELAY_MAX_AUDIO_BYTES), relay.handleLocalSttFast);
  app.post('/api/local/story-audio', voiceLimiter, requirePiRelayAuth, relay.handleStoryAudio);
  app.post('/api/local/story-audio/batch', voiceLimiter, requirePiRelayAuth, relay.handleStoryAudioBatch);
  app.get('/api/local/story-audio/:id.wav', voiceLimiter, requirePiRelayAuth, relay.handleStoryAudioFile);
} else {
  // Voice lab page (server/voiceLabService.js)
  app.get('/api/voice/status', voiceLimiter, handleVoiceStatusRequest);
  app.post('/api/voice/stt', voiceLimiter, express.raw({ type: ['audio/wav', 'audio/x-wav', 'application/octet-stream'], limit: MAX_AUDIO_BYTES }), handleVoiceSttRequest);
  app.post('/api/voice/tts', voiceLimiter, handleVoiceTtsRequest);
  // Kokoro bedtime story audio, read ahead of time on the Pi (server/storyAudioService.js)
  const storyAudio = createStoryAudioService({ logger });
  // Rex's everyday voice (server/localAiService.js): family network, or the relay token from App Hosting
  const localAi = createLocalAiHandlers({ logger, getStoryAudioStatus: () => storyAudio.getStatus() });
  app.get('/api/local/status', voiceLimiter, localAi.handleStatus);
  app.post('/api/local/tts', voiceLimiter, localAi.handleTts);
  app.post('/api/local/stt', voiceLimiter, rawAudio(localAi.STT_MAX_BYTES), localAi.handleStt);
  app.post('/api/local/stt-fast', voiceLimiter, rawAudio(localAi.STT_MAX_BYTES), localAi.handleSttFast);
  app.post('/api/local/story-audio', voiceLimiter, storyAudio.handleRequest);
  app.post('/api/local/story-audio/batch', voiceLimiter, storyAudio.handleBatchRequest);
  app.get('/api/local/story-audio/:id.wav', voiceLimiter, storyAudio.handleAudio);
}

// Family Google Calendar -> tonight's "get ready" chores (server/calendarService.js). On the Pi
// it reads GOOGLE_CALENDAR_ICS_URL; elsewhere it relays to the Pi. /api/local/calendar is the
// Pi end of that relay (same Tailscale Funnel path as Rex's voice).
app.post('/api/calendar/plan', voiceLimiter, calendarService.handlePlanRequest);
app.post('/api/local/calendar', voiceLimiter, calendarService.handleLocalRelayRequest);
// Fridge Display data for the Pi's kiosk screen (server/fridgeService.js, family network only)
app.get('/api/fridge/snapshot', voiceLimiter, handleFridgeSnapshot);
// Space picture, On this day fact and sunset for the fridge (public data, any device)
app.get('/api/fridge/extras', voiceLimiter, fridgeExtrasService.handleExtrasRequest);
// School breakfast/lunch menus (public) and the Meal Planner API for linked apps
// (server/mealsService.js, docs/meal-planner-api.md; needs MEALS_API_TOKEN + HOUSEHOLD_CODES).
mountMealsRoutes(app, express, { limiter: voiceLimiter });
// Kids' tablet internet through the Pi's Pi-hole: YouTube Restricted / SafeSearch and bedtime off
// (server/netGuardService.js). On the Pi it talks to Pi-hole; elsewhere it relays to the Pi.
// /api/local/netguard is the Pi end of that relay (same Tailscale Funnel path as Rex's voice).
app.post('/api/netguard', voiceLimiter, netGuardService.handleRequest);
app.post('/api/local/netguard', voiceLimiter, netGuardService.handleRequest);
netGuardService.start();
// Math Lab: the Pi's offline copies of the PhET math sims (scripts/pi/phet-sims.mjs).
mountPhet(app);

const distPath = path.join(__dirname, 'dist');

app.use(staticRequestLimiter);

// Route any nested /assets requests to dist/assets (handles relative path requests from deep URLs)
app.use((req, res, next) => {
  const assetsIdx = req.path.indexOf('/assets/');
  if (assetsIdx > 0) {
    // Resolve against dist/assets and refuse anything that climbs out of it ("../" in a raw
    // request path would otherwise let path.join reach files like the Pi's env file).
    const assetsRoot = path.join(distPath, 'assets');
    const target = path.resolve(distPath, '.' + req.path.substring(assetsIdx));
    if (!target.startsWith(assetsRoot + path.sep)) {
      return res.status(404).json({ error: 'Asset not found' });
    }
    return res.sendFile(target, (err) => {
      if (err) {
        res.status(404).json({ error: 'Asset not found' });
      }
    });
  }
  next();
});

// Optional Phase 6 one-link redirect (used on the family Pi when APP_REDIRECT_URL is set):
// Redirects non-localhost browser requests to the canonical Firebase App Hosting URL while
// keeping /api/*, /healthz, /phet/*, and localhost Playwright screen checks serving locally.
let APP_REDIRECT_ORIGIN = '';
try {
  const rawRedirect = (process.env.APP_REDIRECT_URL || '').trim();
  if (rawRedirect) {
    const parsed = new URL(rawRedirect);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      APP_REDIRECT_ORIGIN = parsed.origin;
    }
  }
} catch {
  APP_REDIRECT_ORIGIN = '';
}
if (APP_REDIRECT_ORIGIN) {
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const p = req.path || '/';
    if (p === '/healthz' || p === '/readyz' || p.startsWith('/api/') || p.startsWith('/phet/')) return next();
    const host = String(req.headers.host || '').split(':')[0].toLowerCase();
    if (host === '127.0.0.1' || host === 'localhost' || host === '::1') return next();
    const qs = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
    const safePath = '/' + p.replace(/^\/+/, '');
    const cleanPath = (safePath === '/index.html' || safePath === '/404.html') ? '/' : safePath;
    const dest = new URL(cleanPath + qs, APP_REDIRECT_ORIGIN);
    if (dest.origin !== APP_REDIRECT_ORIGIN) {
      return res.redirect(302, APP_REDIRECT_ORIGIN + '/');
    }
    return res.redirect(302, dest.href);
  });
}

// Serve static build in production with cache headers
app.use(express.static(distPath, {
  maxAge: '1h',
  setHeaders: (res, filePath) => {
    if (filePath.includes(path.sep + 'assets' + path.sep)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (path.basename(filePath) === 'sw.js') {
      // The vite-plugin-pwa service worker must never be HTTP-cached, or updates stall.
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    } else if (filePath.endsWith('.html') || filePath.endsWith('.json')) {
      // HTML and JSON revalidate on every navigation via ETag (allows 304 and bfcache without serving stale HTML).
      res.setHeader('Cache-Control', 'public, no-cache');
    }
  }
}));

// Prevent SPA fallback from serving index.html for missing static assets or stale chunks
app.use(['/assets', '/images', '/icons', '/audio', '/hazards', '/bosses', '/pets'], (req, res) => {
  res.status(404).json({ error: 'Asset not found' });
});

app.use((req, res) => {
  res.setHeader('Cache-Control', 'public, no-cache');
  res.sendFile(path.join(distPath, 'index.html'));
});

app.use(createErrorMiddleware({ logger }));

const server = http.createServer(app);
server.on('upgrade', (request, socket, head) => {
  runUpgradeWithTraceContext(request, () => {
    let pathname;
    try {
      pathname = new URL(request.url, `http://${request.headers.host || 'localhost'}`).pathname;
    } catch (urlErr) {
      try {
        logger.warn('WebSocket upgrade rejected (400 malformed_upgrade_url)', {
          component: 'gemini_live_ws',
          event: 'ws_upgrade_rejected',
          status: 400,
          reason: 'malformed_upgrade_url',
          method: request?.method || 'GET',
          error: String(urlErr?.message || urlErr).slice(0, 160)
        });
      } catch (logErr) {
        ignoreExpectedError('best-effort upgrade rejection log must never block socket rejection', logErr);
      }
      try { socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); } catch (writeErr) { ignoreExpectedError('upgrade socket may already be closed before the rejection is written', writeErr); }
      try { socket.destroy(); } catch (destroyErr) { ignoreExpectedError('upgrade socket may already be destroyed', destroyErr); }
      return;
    }
    if (pathname !== '/api/gemini/live' && pathname !== '/live') return;
    loadGeminiService()
      .then((mod) => mod.handleGeminiLiveUpgrade(request, socket, head, { trustProxyHops }))
      .catch((err) => {
        try {
          logger.warn('Gemini Live upgrade error', { event: 'gemini_live_upgrade_error', status: 503, error: String(err?.message || err).slice(0, 300) });
        } catch (logErr) {
          ignoreExpectedError('best-effort upgrade error log must never block socket destroy', logErr);
        }
        try { socket.destroy(); } catch (destroyErr) { ignoreExpectedError('upgrade socket may already be destroyed', destroyErr); }
      });
  });
});

registerProcessHandlers({
  server,
  onShutdown: () => {
    netGuardService.stop();
    return streamTelemetryService.stop();
  },
  logger
});

server.listen(PORT, '0.0.0.0', () => {
  logger.info(`Production server running on port ${PORT}`, { event: 'server_started', port: Number(PORT) || PORT });
});

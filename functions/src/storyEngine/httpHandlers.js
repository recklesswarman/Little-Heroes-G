// Shared HTTP handlers for bedtime story generation and picture checks.
// Used by both the App Hosting Express server (server/geminiService.js) and
// Firebase Cloud Functions (functions/src/voiceApi.ts via scripts/sync-story-engine.mjs).
import { cleanName, matchesAvoidTopic } from './safety.js';
import {
  buildRequest,
  buildProceduralOptions,
  offlineChapter,
  generateBedtimeChapter,
  generateBedtimeStory
} from './engine.js';
import { makeGeminiGenerate } from './gemini.js';
import { checkPictureWithGemini } from './pictureQualityCheck.js';
import { emitStoryWarning } from './log.js';
import {
  isRateLimited as defaultIsRateLimited,
  getRequestIp as defaultGetRequestIp
} from './requestRateLimit.js';
import {
  BEDTIME_MORALS,
  getBedtimeRealm,
  generateProceduralBedtimeStory,
  generateFullBedtimeStory
} from './bedtimeCatalog.js';

function emitStoryError(logger, event, message, fields = {}) {
  if (logger && typeof logger.error === 'function') {
    logger.error(message, { event, ...fields });
    return;
  }
  if (typeof process !== 'undefined' && process.stderr && typeof process.stderr.write === 'function') {
    const entry = {
      severity: 'ERROR',
      message: String(message || event),
      service: 'story-engine',
      event,
      requestId: null,
      status: null,
      latencyMs: null,
      ...fields
    };
    process.stderr.write(`${JSON.stringify(entry)}\n`);
  }
}

/**
 * What to send when the story route itself failed: an offline chapter for the child who asked (their
 * name, realm, moral and parent controls), never a canned story for someone else. Last resort is the
 * full offline story with the child's cleaned name.
 */
export async function offlineBedtimeResponse(rawBody, deps = {}) {
  const body = rawBody && typeof rawBody === 'object' ? rawBody : {};
  const heroName = cleanName(body.heroName, 'Little Hero');
  const petName = cleanName(body.petName, 'Rex');
  const realm = getBedtimeRealm(body.realmId || 'space');
  const moral = BEDTIME_MORALS.find((m) => m.id === body.moralId) || BEDTIME_MORALS[0];
  const runChapter = typeof deps?.generateChapter === 'function' ? deps.generateChapter : generateBedtimeChapter;
  const log = deps?.logger || null;
  try {
    const request = buildRequest(body, { realm, moral });
    const proceduralOpts = buildProceduralOptions(request);
    const baseSeed = Date.now();
    const asked = body.actNumber !== undefined ? Number(body.actNumber) - 1 : Number(body.chapterIndex);
    const idx = Number.isInteger(asked) && asked >= 0 && asked <= 3 ? asked : 0;
    const out = await runChapter({
      generate: null,
      request,
      chapterIndex: idx,
      bible: body.storyBible || null,
      previousSummaries: body.previousChapters,
      proceduralChapter: (i, attempt = 0) => generateProceduralBedtimeStory(
        realm.id,
        moral.id,
        request.heroName,
        petName,
        request.customWish,
        i,
        request.userChoices,
        baseSeed + attempt * 9973,
        proceduralOpts
      ),
      logger: log
    });
    return {
      success: true,
      storyId: `story_${Date.now()}`,
      theme: moral.id,
      realm: realm.id,
      realmId: realm.id,
      realmName: realm.name,
      moralId: moral.id,
      heroName: request.heroName,
      petName,
      seed: baseSeed,
      ...out.chapter,
      storyBible: out.bible,
      generationSource: 'procedural',
      generationIssues: out.issues,
      ledgerCheck: out.ledgerCheck,
      researchUsed: out.researchUsed,
      safetyEvents: out.safetyEvents
    };
  } catch (err) {
    emitStoryWarning(
      log,
      'bedtime_story_offline_fallback_error',
      'Bedtime offline chapter generation failed; falling back to full bedtime story',
      {
        realmId: realm.id,
        moralId: moral.id,
        errorMessage: err instanceof Error ? err.message : String(err)
      }
    );
    const fallbackRequest = buildRequest(body, { realm, moral });
    const fallbackOpts = buildProceduralOptions(fallbackRequest);
    const fallbackSeed = Date.now();
    const fullStory = generateFullBedtimeStory(
      realm.id,
      moral.id,
      fallbackRequest.heroName || heroName,
      petName,
      fallbackRequest.customWish,
      fallbackRequest.userChoices,
      fallbackSeed,
      fallbackOpts
    );
    const safeChapters = [0, 1, 2, 3].map((i) => offlineChapter(
      (idx, attempt = 0) => (attempt === 0 && fullStory.chapters[idx]
        ? fullStory.chapters[idx]
        : generateProceduralBedtimeStory(
          realm.id,
          moral.id,
          fallbackRequest.heroName || heroName,
          petName,
          fallbackRequest.customWish,
          idx,
          fallbackRequest.userChoices,
          fallbackSeed + attempt * 9973,
          fallbackOpts
        )),
      i,
      fallbackRequest
    ));
    const safeTitle = matchesAvoidTopic(fullStory.title, fallbackRequest.avoidTopics)
      ? `${fallbackRequest.heroName || heroName}'s Quiet Bedtime Story`
      : fullStory.title;
    return {
      ...fullStory,
      title: safeTitle,
      chapters: safeChapters
    };
  }
}

export function createOfflineBedtimeResponse({ getLogger } = {}) {
  return async function boundOfflineBedtimeResponse(rawBody, deps = {}) {
    const logger = deps?.logger ?? (typeof getLogger === 'function' ? getLogger() : null);
    return offlineBedtimeResponse(rawBody, { ...deps, logger });
  };
}

/**
 * Factory for POST /api/gemini/picture-check { image: <data URI> } -> { verdict, reason }.
 * A vision model checks one story picture (characters standing in a row facing the viewer?
 * lettering painted in?). `verdict` is null whenever there is nothing to say.
 */
export function createPictureCheckHandler(adapters = {}) {
  const {
    getClient,
    getModel,
    getLogger,
    verifyMember,
    isRateLimited = defaultIsRateLimited,
    getRequestIp = defaultGetRequestIp
  } = adapters;

  return async function handlePictureCheckRequest(req, res, options = {}) {
    const log = typeof getLogger === 'function' ? getLogger(req) : null;
    const memberVerifier = typeof options?.verifyMember === 'function' ? options.verifyMember : verifyMember;
    let rateLimitSubject;
    if (typeof memberVerifier === 'function') {
      const auth = await memberVerifier(req, options);
      if (!auth?.ok || !auth?.uid) {
        return res.status(auth?.status || 401).json({
          error: auth?.error || 'Authentication required',
          verdict: null
        });
      }
      rateLimitSubject = auth.uid;
    } else {
      rateLimitSubject = getRequestIp(req);
    }
    try {
      if (isRateLimited(`picture-check:${rateLimitSubject}`, 90, 60_000)) {
        return res.status(429).json({ error: 'Too many requests, please slow down.', verdict: null });
      }
      const aiClient = typeof getClient === 'function' ? await getClient(req) : null;
      if (!aiClient) {
        return res.json({ verdict: null, reason: 'no-key' });
      }
      const model = typeof getModel === 'function' ? getModel(req) : undefined;
      const result = await checkPictureWithGemini(aiClient, req.body?.image, { model, logger: log });
      return res.json(result);
    } catch (error) {
      emitStoryWarning(log, 'picture_check_error', 'Picture check error', {
        error: String(error?.message || error).slice(0, 300)
      });
      return res.json({ verdict: null, reason: 'error' });
    }
  };
}

/**
 * Factory for POST /api/gemini/bedtime-story.
 * Generates a single chapter or full 4-chapter bedtime story with procedural fallback
 * and offline error recovery.
 */
export function createBedtimeStoryHandler(adapters = {}) {
  const {
    getClient,
    getModel,
    getLogger,
    verifyMember,
    offlineResponse = offlineBedtimeResponse,
    isRateLimited = defaultIsRateLimited,
    getRequestIp = defaultGetRequestIp
  } = adapters;

  return async function handleBedtimeStoryRequest(req, res, options = {}) {
    const log = typeof getLogger === 'function' ? getLogger(req) : null;
    const memberVerifier = typeof options?.verifyMember === 'function' ? options.verifyMember : verifyMember;
    let rateLimitSubject;
    if (typeof memberVerifier === 'function') {
      const auth = await memberVerifier(req, options);
      if (!auth?.ok || !auth?.uid) {
        return res.status(auth?.status || 401).json({
          error: auth?.error || 'Authentication required'
        });
      }
      rateLimitSubject = auth.uid;
    } else {
      rateLimitSubject = getRequestIp(req);
    }
    try {
      if (isRateLimited(`bedtime:${rateLimitSubject}`, 20, 60_000)) {
        return res.status(429).json({ error: 'Too many requests, please slow down.' });
      }

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const {
        realmId = 'space',
        moralId = 'brave_dark',
        chapterIndex,
        actNumber,
        recentTitles = [],
        recentArchetypes = []
      } = body;

      const realm = getBedtimeRealm(realmId);
      const moral = BEDTIME_MORALS.find((m) => m.id === moralId) || BEDTIME_MORALS[0];
      const request = buildRequest(body, { realm, moral });
      const petName = cleanName(body.petName, 'Rex');

      const aiClient = typeof getClient === 'function' ? await getClient(req, body) : null;
      const model = typeof getModel === 'function' ? getModel(req, body) : undefined;
      const generate = aiClient
        ? makeGeminiGenerate(aiClient, { model, logger: log })
        : null;

      const proceduralOpts = buildProceduralOptions(request);
      const baseSeed = Date.now();
      const proceduralChapter = (idx, attempt = 0) => generateProceduralBedtimeStory(
        realm.id,
        moral.id,
        request.heroName,
        petName,
        request.customWish,
        idx,
        request.userChoices,
        baseSeed + attempt * 9973,
        proceduralOpts
      );

      const envelope = {
        success: true,
        storyId: `story_${Date.now()}`,
        theme: moral.id,
        realm: realm.id,
        realmId: realm.id,
        realmName: realm.name,
        moralId: moral.id,
        heroName: request.heroName,
        petName,
        seed: Date.now()
      };

      const reqIdx = actNumber !== undefined
        ? Number(actNumber) - 1
        : (chapterIndex !== undefined ? Number(chapterIndex) : undefined);

      const common = {
        generate,
        request,
        recentTitles: Array.isArray(recentTitles) ? recentTitles : [],
        recentArchetypes: Array.isArray(recentArchetypes) ? recentArchetypes : [],
        proceduralChapter,
        logger: log
      };

      if (reqIdx !== undefined && Number.isInteger(reqIdx) && reqIdx >= 0 && reqIdx <= 3) {
        const out = await generateBedtimeChapter({
          ...common,
          chapterIndex: reqIdx,
          bible: body.storyBible || null,
          previousSummaries: body.previousChapters
        });
        if (out.source === 'procedural') {
          emitStoryWarning(log, 'bedtime_chapter_procedural_fallback', 'Bedtime chapter used procedural fallback', {
            reason: generate ? 'generation_fallback' : 'no_api_key',
            realmId: realm.id,
            moralId: moral.id,
            chapterIndex: reqIdx,
            issues: out.issues
          });
        }
        return res.json({
          ...envelope,
          ...out.chapter,
          storyBible: out.bible,
          generationSource: out.source,
          generationIssues: out.issues,
          ledgerCheck: out.ledgerCheck,
          researchUsed: out.researchUsed,
          safetyEvents: out.safetyEvents
        });
      }

      const story = await generateBedtimeStory(common);
      const proceduralChapters = Array.isArray(story.sources)
        ? story.sources.filter((source) => source === 'procedural').length
        : 0;
      if (proceduralChapters > 0) {
        emitStoryWarning(log, 'bedtime_full_story_procedural_fallback', 'Bedtime full story used procedural fallback', {
          reason: generate ? 'generation_fallback' : 'no_api_key',
          realmId: realm.id,
          moralId: moral.id,
          proceduralChapters,
          totalChapters: Array.isArray(story.sources) ? story.sources.length : 0,
          sources: story.sources
        });
      }
      return res.json({
        ...envelope,
        title: story.bible.title,
        archetypeId: story.bible.archetypeId,
        storyBible: story.bible,
        generationSources: story.sources,
        ledgerCheck: story.ledgerCheck,
        researchUsed: story.researchUsed,
        safetyEvents: story.safetyEvents,
        chapters: story.chapters
      });
    } catch (error) {
      emitStoryError(log, 'bedtime_story_error', 'Server Bedtime Story error', {
        error: String(error?.message || error).slice(0, 300)
      });
      return res.json(await offlineResponse(req.body, { logger: log }));
    }
  };
}

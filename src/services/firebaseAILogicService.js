import { secureRandomInteger } from '../utils/secureRandom.js';
import { app, isFirebaseAvailable, isNodeOfflineMode } from '../config/firebase.js';
import { generate3DIcon } from '../utils/graphicsGenerator.js';
import { THREE_D_ASSETS, getThreeDAssetsByCategory, matchBestThreeDAsset } from '../data/threeDAssetCatalog.js';
import { getHouseholdAuthHeaders, serverApiUrl, tracedFetch } from './serverApi.js';
import { safeIconName } from '../data/materialIconSubset.js';
import { reportError } from './telemetryService.js';
import { CHAT_SAFETY_SETTINGS, companionSafetyRule, cleanTopics } from '../../shared/storyEngine/companionGuard.js';
import { householdAvoidTopics } from './companionSafety.js';
import { guardStudioField, sanitizeStudioItem } from './studioSafety.js';
import { resolveUnifiedPet } from '../state/petProfileResolver.js';
import { getCompanionCopy } from '../utils/userCopy.js';

const READING_LEVEL_GUIDANCE = {
  pre_reader: 'Pre-reader (ages 3-5): use very short, simple, playful words and upbeat 5-8 word sentences.',
  early: 'Early reader (ages 5-7): use clear, friendly everyday words and short cheerful sentences.',
  independent: 'Independent reader (ages 7-9): use vivid, imaginative adventure words and energetic sentences.'
};

/**
 * Shared prompt context helper for all Parent Studio 3D generators and image-to-3D.
 * Resolves active companion metadata, target child reading level & interests, and household avoidTopics.
 */
export function buildStudioPromptContext(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const resolvedPet = (opts.pet && typeof opts.pet === 'object' ? opts.pet : null)
    || (opts.petId !== undefined && opts.petId !== null && opts.petId !== '' ? resolveUnifiedPet(opts.petId) : null);
  const companion = getCompanionCopy(resolvedPet);

  const rawLevel = typeof opts.readingLevel === 'string' ? opts.readingLevel.trim().toLowerCase() : '';
  const readingLevel = READING_LEVEL_GUIDANCE[rawLevel] ? rawLevel : 'early';
  const readingGuidance = READING_LEVEL_GUIDANCE[readingLevel];

  const interests = Array.isArray(opts.interests)
    ? opts.interests.map((item) => String(item || '').replace(/\s+/g, ' ').trim().slice(0, 30)).filter(Boolean).slice(0, 5)
    : [];

  const avoidTopics = cleanTopics(opts.avoidTopics, householdAvoidTopics());
  const childName = typeof opts.childName === 'string' && opts.childName.trim()
    ? opts.childName.trim().slice(0, 30)
    : 'Little Hero';
  const heroId = opts.heroId || (opts.targetChildProfile && opts.targetChildProfile !== 'all' ? opts.targetChildProfile : null);

  const petDetails = [
    resolvedPet?.archetype ? `type: ${resolvedPet.archetype}` : '',
    resolvedPet?.element ? `element: ${resolvedPet.element}` : '',
    resolvedPet?.title ? `title: ${resolvedPet.title}` : ''
  ].filter(Boolean).join(', ');

  const lines = [
    `Active Companion: ${companion.fullName} (short name: ${companion.shortName}${petDetails ? `; ${petDetails}` : ''}). Write companion reactions and voice lines in ${companion.shortName}'s own voice and persona.`,
    `Target Child Reading Level: ${readingGuidance}`,
    interests.length ? `Child Interests: ${interests.join(', ')}. Weave these interests in naturally when helpful.` : '',
    companionSafetyRule({ avoidTopics })
  ].filter(Boolean);

  return {
    pet: resolvedPet,
    companion,
    readingLevel,
    interests,
    childName,
    heroId,
    avoidTopics,
    promptContext: lines.join('\n')
  };
}

class FirebaseAILogicService {
  constructor() {
    this.ai = null;
    this.model = null;
    this.isAiReady = false;
    this.init();
  }

  async init() {
    // Firebase AI Logic has no emulator: under Node tests it would call live Vertex AI.
    if (!isFirebaseAvailable || !app || isNodeOfflineMode) {
      console.log("Firebase AI Logic running in intelligent local offline mode");
      return;
    }

    try {
      const { getAI, getGenerativeModel, GoogleAIBackend } = await import('firebase/ai');
      this.ai = getAI(app, { backend: new GoogleAIBackend() });
      this._getGenerativeModel = getGenerativeModel;
      this.model = getGenerativeModel(this.ai, {
        model: "gemini-2.5-flash-lite",
        generationConfig: {
          temperature: 0.7,
          topP: 0.95
        },
        safetySettings: CHAT_SAFETY_SETTINGS
      });
      this.isAiReady = true;
      console.log("🔥 Firebase AI Logic (Gemini API) initialized successfully!");
    } catch (e) {
      console.warn("Firebase AI Logic fallback to client generator:", e.message);
    }
  }

  /**
   * A model for bedtime stories (the shared story engine runs in the browser through it when the
   * server route is unreachable). Same model family as the server engine; override per build with
   * VITE_FIREBASE_STORY_MODEL. Safety filters are set to the strictest level. null when AI is not ready.
   */
  getStoryModel() {
    if (!this.isAiReady || !this.ai || typeof this._getGenerativeModel !== 'function') return null;
    if (!this._storyModel) {
      try {
        const name = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_STORY_MODEL) || 'gemini-3.7-flash';
        this._storyModel = this._getGenerativeModel(this.ai, {
          model: name,
          generationConfig: { temperature: 0.8 },
          safetySettings: CHAT_SAFETY_SETTINGS
        });
      } catch (e) {
        console.warn('Story model unavailable in the browser:', e?.message || e);
        return null;
      }
    }
    return this._storyModel;
  }

  /**
   * Calls the app's own free Cloudflare Workers AI image generator directly from the browser
   * (same worker + no-API-key pattern as bedtimeIllustrationService). Returns a data: URI, or
   * null on failure/timeout so callers fall back to the procedural generate3DIcon() vector art.
   */
  /** What the image Worker can do right now (['edit','cutout',...]); [] when it is old or unreachable. Cached. */
  async getImageFeatures() {
    if (this._imageFeatures) return this._imageFeatures;
    const apiUrl = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_IMAGE_GEN_API_URL) ||
                   'https://little-heroes-free-image-api.recklesswarman.workers.dev';
    try {
      const res = await tracedFetch(`${apiUrl.replace(/\/$/, '')}/health`, { signal: AbortSignal.timeout(6000) });
      const data = res.ok ? await res.json() : null;
      this._imageFeatures = Array.isArray(data?.features) ? data.features : [];
    } catch {
      return []; // not cached: try again next time
    }
    return this._imageFeatures;
  }

  /** "Change it": edit an existing picture with words. Returns a data URI or null. */
  async editPicture({ image, instruction, quality = 'high', cutout = false, seed } = {}) {
    const text = String(instruction || '').trim().slice(0, 300);
    if (!text || !image) return null;
    return this.generateCloudflareImage({ prompt: text, mode: 'edit', image, quality, cutout, seed });
  }

  /** Remove the background of a picture (transparent WebP). Returns { image, cutout } or null. */
  async cutoutPicture(image) {
    if (!image) return null;
    const apiUrl = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_IMAGE_GEN_API_URL) ||
                   'https://little-heroes-free-image-api.recklesswarman.workers.dev';
    try {
      const res = await tracedFetch(`${apiUrl.replace(/\/$/, '')}/cutout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image }),
        signal: AbortSignal.timeout(25000)
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data?.dataUri ? { image: data.dataUri, cutout: data.cutout === true } : null;
    } catch {
      return null;
    }
  }

  async generateCloudflareImage({ prompt, seed, negative_prompt, referenceImages, model, mode, image, quality, cutout } = {}) {
    if (!prompt) return null;
    const editing = mode === 'edit' && typeof image === 'string' && /^data:image\/(jpeg|png|webp);base64,/i.test(image);
    const refs = Array.isArray(referenceImages)
      ? referenceImages.filter((r) => typeof r === 'string' && /^data:image\/(jpeg|png|webp);base64,/i.test(r)).slice(0, 2)
      : [];
    const usedSeed = seed ?? secureRandomInteger(0, 2147483646);
    const negative = negative_prompt || 'pink, purple, magenta, violet, neon pink, scary, dark, deformed, blurry, text, watermark';
    const apiUrl = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_IMAGE_GEN_API_URL) ||
                   'https://little-heroes-free-image-api.recklesswarman.workers.dev';

    // 1. Straight to the Cloudflare Worker (works on every site whose origin the Worker allows).
    try {
      const cleanUrl = apiUrl.endsWith('/') ? apiUrl : `${apiUrl}/`;
      const body = {
        prompt,
        seed: usedSeed,
        negative_prompt: negative,
        format: 'base64'
      };
      if (model) body.model = model;
      if (refs.length) body.referenceImages = refs;
      if (editing) {
        body.mode = 'edit';
        body.image = image;
        if (quality) body.quality = quality;
      }
      if (cutout === true) body.cutout = true;
      const res = await tracedFetch(cleanUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        // Reference pictures take FLUX.2 klein a little longer.
        signal: AbortSignal.timeout(editing ? 45000 : refs.length ? 36000 : 20000)
      });
      if (res.ok) {
        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          const data = await res.json();
          const direct = data.dataUri || data.imageUrl || null;
          if (direct) return direct;
        } else if (typeof btoa !== 'undefined') {
          const arrayBuffer = await res.arrayBuffer();
          let binary = '';
          const bytes = new Uint8Array(arrayBuffer);
          for (let i = 0; i < bytes.byteLength; i += 8192) {
            binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + 8192, bytes.byteLength)));
          }
          return `data:${contentType || 'image/jpeg'};base64,${btoa(binary)}`;
        }
      }
    } catch (err) {
      console.warn('Cloudflare Workers AI image generation note:', err.message);
    }

    // An edit has no stand-in: a fresh picture would replace the one the child made.
    if (editing) return null;

    // 2. Through the app's own server (the Pi, whose origin the Worker does not allow, and any blocked origin).
    try {
      const authHeaders = await getHouseholdAuthHeaders();
      const res = await tracedFetch(serverApiUrl('/api/story/illustration'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          // A fresh session per picture so the server never answers a re-roll from its cache.
          sessionId: `studio-${usedSeed}`,
          prompt,
          seed: usedSeed,
          negative_prompt: negative,
          ...(refs.length ? { referenceImages: refs } : {}),
          format: 'base64'
        }),
        signal: AbortSignal.timeout(refs.length ? 40000 : 24000)
      });
      if (res.ok) {
        const data = await res.json();
        const url = data && !data.isFallback ? String(data.imageUrl || '') : '';
        if (/^data:image\/(jpeg|png|webp);base64,/i.test(url)) return url;
      }
    } catch (err) {
      console.warn('Studio image proxy note:', err.message);
    }
    return null;
  }

  /**
   * Resolves the artwork for a Parent Portal AI-generated item: tries the free in-house
   * Cloudflare image generator first, falling back to the procedural vector icon if it is
   * unavailable, rate-limited, or fails.
   */
  async resolveItemGraphic({ iconPrompt, icon, colorTheme, label, referenceImages, seed }) {
    try { this._phaseHandler?.('painting'); } catch (err) { reportError(err, { service: 'firebaseAILogicService', op: 'phaseHandler.painting', severity: 'warning' }); }
    const image = await this.generateCloudflareImage({
      prompt: iconPrompt,
      referenceImages: referenceImages || this._activeRefs || undefined,
      seed
    });
    return image || generate3DIcon(icon, colorTheme, (label || '').slice(0, 12));
  }

  /**
   * Generates a fully-rigged 3D Pet Gear item with bone socket, procedural mesh archetype,
   * elemental aura VFX, gameplay stat bonuses, and companion voice reactions.
   */
  async generate3DPetGear(options = {}, maybePetId, maybeSocket, maybeNotes) {
    let opts;
    if (typeof options === 'string') {
      opts = {
        promptText: options,
        petId: maybePetId || 'rex',
        socket: maybeSocket || 'back',
        notes: maybeNotes || ''
      };
    } else {
      opts = options || {};
    }
    const ctx = buildStudioPromptContext(opts);
    const { promptText = '', theme = 'cyber', socket = 'back', defaultPrice = 200 } = opts;
    const validSockets = ['head', 'back', 'chest', 'feet'];
    const targetSocket = validSockets.includes(socket) ? socket : 'back';

    // Default Fallback Configurations per Theme & Socket
    const themeArchetypes = {
      head: {
        cyber: { archetype: 'visor', icon: 'smart_toy', color: '#06b6d4', accent: '#3b82f6', aura: 'electric' },
        fire: { archetype: 'tiara', icon: 'local_fire_department', color: '#f97316', accent: '#ef4444', aura: 'fire' },
        space: { archetype: 'goggles', icon: 'explore', color: '#3b82f6', accent: '#6366f1', aura: 'cosmic' },
        royal: { archetype: 'crown', icon: 'crown', color: '#f59e0b', accent: '#fbbf24', aura: 'stardust' },
        ocean: { archetype: 'cowl', icon: 'water', color: '#06b6d4', accent: '#0284c7', aura: 'wind' },
        rainbow: { archetype: 'crown', icon: 'auto_awesome', color: '#ec4899', accent: '#a855f7', aura: 'stardust' }
      },
      back: {
        cyber: { archetype: 'jetpack', icon: 'rocket_launch', color: '#3b82f6', accent: '#06b6d4', aura: 'electric' },
        fire: { archetype: 'wings', icon: 'flight', color: '#ef4444', accent: '#f97316', aura: 'fire' },
        space: { archetype: 'cloak', icon: 'bedtime', color: '#4f46e5', accent: '#818cf8', aura: 'cosmic' },
        royal: { archetype: 'cape', icon: 'shield', color: '#f59e0b', accent: '#d97706', aura: 'stardust' },
        ocean: { archetype: 'wings', icon: 'flight', color: '#0ea5e9', accent: '#38bdf8', aura: 'wind' },
        rainbow: { archetype: 'cape', icon: 'shield', color: '#ec4899', accent: '#f43f5e', aura: 'stardust' }
      },
      chest: {
        cyber: { archetype: 'harness', icon: 'diamond', color: '#06b6d4', accent: '#10b981', aura: 'electric' },
        fire: { archetype: 'collar', icon: 'local_fire_department', color: '#f97316', accent: '#ef4444', aura: 'fire' },
        space: { archetype: 'crest_plate', icon: 'shield', color: '#6366f1', accent: '#818cf8', aura: 'cosmic' },
        royal: { archetype: 'crest_plate', icon: 'shield', color: '#fbbf24', accent: '#f59e0b', aura: 'stardust' },
        ocean: { archetype: 'collar', icon: 'water_drop', color: '#0284c7', accent: '#38bdf8', aura: 'wind' },
        rainbow: { archetype: 'harness', icon: 'favorite', color: '#ec4899', accent: '#fb7185', aura: 'stardust' }
      },
      feet: {
        cyber: { archetype: 'speed_boots', icon: 'sprint', color: '#10b981', accent: '#06b6d4', aura: 'electric' },
        fire: { archetype: 'lava_greaves', icon: 'volcano', color: '#ef4444', accent: '#f97316', aura: 'fire' },
        space: { archetype: 'speed_boots', icon: 'rocket', color: '#3b82f6', accent: '#6366f1', aura: 'cosmic' },
        royal: { archetype: 'starlight_bands', icon: 'stars', color: '#fbbf24', accent: '#f59e0b', aura: 'stardust' },
        ocean: { archetype: 'speed_boots', icon: 'surfing', color: '#0ea5e9', accent: '#38bdf8', aura: 'wind' },
        rainbow: { archetype: 'starlight_bands', icon: 'auto_awesome', color: '#ec4899', accent: '#a855f7', aura: 'stardust' }
      }
    };

    const activeThemeKey = (theme || 'cyber').toLowerCase();
    const defaults = themeArchetypes[targetSocket]?.[activeThemeKey] || themeArchetypes[targetSocket]?.cyber || {
      archetype: targetSocket === 'back' ? 'cape' : targetSocket === 'head' ? 'crown' : targetSocket === 'chest' ? 'collar' : 'speed_boots',
      icon: 'shield',
      color: '#ef4444',
      accent: '#f59e0b',
      aura: 'stardust'
    };

    let name = promptText.trim() || `${capitalize(activeThemeKey)} Hero ${capitalize(targetSocket)}`;
    let desc = `Legendary 3D superhero gear radiating pure hero power across daily quests!`;
    let meshArchetype = defaults.archetype;
    let primaryColor = defaults.color;
    let secondaryColor = defaults.accent;
    let aura = defaults.aura;
    let statBonusType = targetSocket === 'feet' ? 'speed_boost' : targetSocket === 'chest' ? 'defense_boost' : targetSocket === 'head' ? 'damage_boost' : 'xp_boost';
    let statBonusPercent = 25;
    let costCoins = parseInt(defaultPrice) || 200;
    let icon = defaults.icon;
    let petVoiceLine = `Woohoo! ${ctx.companion.shortName} loves this awesome ${name}! Super hero power!`;

    // Attempt Gemini AI Structured Generation
    if (this.isAiReady && this.model) {
      try {
        const aiPrompt = `You are a legendary 3D superhero pet gear designer for a kids (ages 3-9) adventure app called "Little Hero Adventures".
The parent wants to craft custom wearable 3D pet gear for the child's active companion: ${ctx.companion.fullName}.
${ctx.promptContext}

Parent Idea / Prompt: "${promptText || activeThemeKey}"
Theme: "${activeThemeKey}"
Target Socket: "${targetSocket}" (Must be one of: head, back, chest, feet)

Generate a creative, epic, and encouraging gear item. Return ONLY a valid JSON object (no markdown, no code fences):
{
  "name": "Catchy Heroic Name (Max 4 words, e.g. Starlight Sonic Wings)",
  "desc": "Kid-friendly lore description (1-2 sentences)",
  "meshArchetype": "${targetSocket === 'head' ? 'cowl, crown, goggles, tiara, or visor' : targetSocket === 'back' ? 'cape, wings, jetpack, or cloak' : targetSocket === 'chest' ? 'collar, crest_plate, or harness' : 'speed_boots, starlight_bands, or lava_greaves'}",
  "primaryColor": "Hex color code e.g. #3b82f6",
  "secondaryColor": "Hex accent code e.g. #f59e0b",
  "aura": "none, stardust, fire, electric, cosmic, or wind",
  "statBonusType": "damage_boost, xp_boost, speed_boost, coin_boost, or defense_boost",
  "statBonusPercent": 25,
  "costCoins": ${costCoins},
  "icon": "Material symbol name (e.g. masks, crown, shield, flight, rocket_launch, sprint, diamond, local_fire_department, sports_martial_arts, stars)",
  "petVoiceLine": "Short joyful voice line (max 12 words) ${ctx.companion.shortName} exclaims when equipping this gear!"
}`;

        const result = await this.model.generateContent(aiPrompt);
        const text = result.response.text().replace(/```json/g, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(text);

        if (parsed.name) name = parsed.name;
        if (parsed.desc) desc = parsed.desc;
        if (parsed.meshArchetype) meshArchetype = parsed.meshArchetype;
        if (parsed.primaryColor && parsed.primaryColor.startsWith('#')) primaryColor = parsed.primaryColor;
        if (parsed.secondaryColor && parsed.secondaryColor.startsWith('#')) secondaryColor = parsed.secondaryColor;
        if (parsed.aura) aura = parsed.aura;
        if (parsed.statBonusType) statBonusType = parsed.statBonusType;
        if (parsed.statBonusPercent) statBonusPercent = Math.min(50, Math.max(10, parseInt(parsed.statBonusPercent) || 25));
        if (parsed.costCoins) costCoins = Math.max(25, parseInt(parsed.costCoins) || costCoins);
        // The model may name any icon; only the ones in the downloaded icon font can be shown.
        if (parsed.icon) icon = safeIconName(parsed.icon, icon);
        if (parsed.petVoiceLine) petVoiceLine = parsed.petVoiceLine;
      } catch (err) {
        console.warn("AI 3D Gear generation fallback:", err.message);
      }
    }

    const uniqueId = `ai_gear_${Date.now()}`;
    const graphicDataUrl = await this.resolveItemGraphic({
      iconPrompt: buildIconPrompt('pet gear', name, desc, `A ${meshArchetype} worn by a companion pet, colors ${primaryColor} and ${secondaryColor}.`),
      icon,
      colorTheme: getThemeColorName(primaryColor),
      label: name
    });
    const statBonusLabel = `+${statBonusPercent}% ${formatStatBonusName(statBonusType)}`;

    return sanitizeStudioItem({
      id: uniqueId,
      name,
      title: name,
      desc,
      socket: targetSocket,
      targetPetSocket: targetSocket,
      meshArchetype,
      defaultColor: primaryColor,
      primaryColor,
      secondaryColor,
      accentColor: secondaryColor,
      aura,
      auraEffect: aura,
      statBonusType,
      statBonusPercent,
      statBonusLabel,
      costCoins,
      coinPrice: costCoins,
      icon,
      image: graphicDataUrl,
      petVoiceLine,
      companionReaction: petVoiceLine,
      hasClothPhysics: (meshArchetype === 'cape' || meshArchetype === 'cloak'),
      modelUrl: opts.modelUrl || 'https://modelviewer.dev/shared-assets/models/Astronaut.glb',
      threeDAssetId: opts.threeDAssetId || '',
      deliveryMethod: opts.deliveryMethod || 'instant_gift',
      targetChildProfile: opts.targetChildProfile || 'all',
      bountyRequirement: opts.bountyRequirement || null,
      isParentCrafted: true,
      isCustomAI: true,
      createdAt: new Date().toISOString()
    }, {
      category: 'gear',
      petName: ctx.companion.shortName,
      childName: ctx.childName,
      heroId: ctx.heroId,
      avoidTopics: ctx.avoidTopics
    });
  }

  /**
   * Generates interactive 3D Hero HQ Furniture with room comfort buffs & pet interactions.
   */
  async generate3DHeroHQFurniture(options = {}) {
    const ctx = buildStudioPromptContext(options);
    const { promptText = '', theme = 'space', placementZone = 'bedroom', defaultPrice = 180 } = options;
    const themeDefaults = {
      space: { type: 'bed', name: 'Cosmic Pod Capsule Bed', desc: 'Zero-gravity sleeping pod glowing with starlight LED strips.', icon: 'bed', color: '#4f46e5', accent: '#818cf8', splineUrl: 'https://prod.spline.design/cyber-bed/scene.splinecode' },
      cyber: { type: 'desk', name: 'Holo-Tech Tactical Desk', desc: 'Floating cyberpunk workstation with holographic chore radar.', icon: 'desk', color: '#06b6d4', accent: '#3b82f6', splineUrl: 'https://prod.spline.design/holo-desk/scene.splinecode' },
      royal: { type: 'chair', name: 'Golden Champion Throne', desc: 'Ornate cushioned throne celebrating hero accomplishments.', icon: 'chair', color: '#f59e0b', accent: '#fbbf24', splineUrl: 'https://prod.spline.design/champion-chair/scene.splinecode' },
      dragon: { type: 'light', name: 'Dragon Hearth Lamp', desc: 'Radiates warm cozy light that wards off nighttime fears.', icon: 'light', color: '#ef4444', accent: '#f97316', splineUrl: '' }
    };

    const def = themeDefaults[theme] || themeDefaults.space;
    let name = promptText.trim() || def.name;
    let desc = def.desc;
    let furnitureType = options.furnitureType || def.type;
    let primaryColor = def.color;
    let accentColor = def.accent;
    let splineUrl = options.splineUrl || def.splineUrl;
    let comfortBuffPercent = 25;
    let petInteraction = furnitureType === 'bed' ? 'sleep' : furnitureType === 'chair' ? 'sit' : furnitureType === 'desk' ? 'study' : 'admire';
    let petVoiceLine = furnitureType === 'bed'
      ? `Ahhh, ${ctx.companion.shortName} loves this soft cloud bed! Time for bedtime stories!`
      : furnitureType === 'chair'
      ? `Look at ${ctx.companion.shortName} on this hero throne! Ready for our next mission!`
      : `Beep boop! ${ctx.companion.shortName} is studying our hero map for tomorrow's chores!`;
    let costCoins = parseInt(defaultPrice) || 180;
    let icon = def.icon;

    if (this.isAiReady && this.model) {
      try {
        const aiPrompt = `You are an imaginative 3D furniture designer for a kids (ages 3-9) adventure room called "Hero HQ".
${ctx.promptContext}
Parent Idea: "${promptText || theme}"
Room Zone: "${placementZone}"
Generate a whimsical, comforting 3D furniture piece. Return ONLY valid JSON:
{
  "name": "Catchy Heroic Name (Max 4 words)",
  "desc": "Whimsical description (1-2 sentences)",
  "furnitureType": "bed, desk, chair, display, or light",
  "comfortBuffPercent": 25,
  "costCoins": ${costCoins},
  "icon": "bed, desk, chair, emoji_events, or light",
  "petInteraction": "sleep, sit, study, or admire",
  "petVoiceLine": "Joyful spoken line (max 12 words) ${ctx.companion.shortName} exclaims when resting on this furniture!"
}`;
        const result = await this.model.generateContent(aiPrompt);
        const text = result.response.text().replace(/```json/g, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(text);
        if (parsed.name) name = parsed.name;
        if (parsed.desc) desc = parsed.desc;
        if (parsed.furnitureType) furnitureType = parsed.furnitureType;
        if (parsed.comfortBuffPercent) comfortBuffPercent = Math.min(50, Math.max(10, parseInt(parsed.comfortBuffPercent) || 25));
        if (parsed.costCoins) costCoins = Math.max(50, parseInt(parsed.costCoins) || costCoins);
        // The model may name any icon; only the ones in the downloaded icon font can be shown.
        if (parsed.icon) icon = safeIconName(parsed.icon, icon);
        if (parsed.petInteraction) petInteraction = parsed.petInteraction;
        if (parsed.petVoiceLine) petVoiceLine = parsed.petVoiceLine;
      } catch (err) {
        console.warn("AI Furniture generation fallback:", err.message);
      }
    }

    const uniqueId = `ai_furn_${Date.now()}`;
    const graphicDataUrl = await this.resolveItemGraphic({
      iconPrompt: buildIconPrompt('furniture', name, desc, `A ${furnitureType} for a kid's hero headquarters bedroom.`),
      icon,
      colorTheme: getThemeColorName(primaryColor),
      label: name
    });

    return sanitizeStudioItem({
      id: uniqueId,
      name,
      title: name,
      desc,
      category: 'furniture',
      slot: furnitureType,
      furnitureType,
      placementZone,
      primaryColor,
      accentColor,
      splineUrl,
      comfort: comfortBuffPercent,
      comfortBuffPercent,
      comfortBuffLabel: `+${comfortBuffPercent}% HQ Room Comfort & Focus`,
      modelUrl: options.modelUrl || 'https://modelviewer.dev/shared-assets/models/Astronaut.glb',
      threeDAssetId: options.threeDAssetId || '',
      deliveryMethod: options.deliveryMethod || 'instant_gift',
      targetChildProfile: options.targetChildProfile || 'all',
      bountyRequirement: options.bountyRequirement || null,
      costCoins,
      coinPrice: costCoins,
      icon,
      image: graphicDataUrl,
      petInteraction,
      petVoiceLine,
      companionReaction: petVoiceLine,
      isParentCrafted: true,
      isCustomAI: true,
      createdAt: new Date().toISOString()
    }, {
      category: 'furniture',
      petName: ctx.companion.shortName,
      childName: ctx.childName,
      heroId: ctx.heroId,
      avoidTopics: ctx.avoidTopics
    });
  }

  /**
   * Generates interactive 3D Pet Pen Playground Toys that refill pet Joy, Hunger, or Energy.
   */
  async generate3DPetPenToy(options = {}) {
    const ctx = buildStudioPromptContext(options);
    const { promptText = '', theme = 'space', statRefillType = 'joy', defaultPrice = 120 } = options;
    const toyDefaults = {
      trampoline: { name: 'Rocket Bouncy Trampoline', desc: 'Launches pets into high-flying flips with starry sparkles!', icon: 'sports_gymnastics', anim: 'bounce', color: '#10b981', accent: '#06b6d4', splineUrl: 'https://prod.spline.design/trampoline/scene.splinecode' },
      bowl: { name: 'Never-Ending Magic Feast Bowl', desc: 'Delicious organic berry crunch that fills empty pet tummies!', icon: 'restaurant', anim: 'eat', color: '#f59e0b', accent: '#ef4444', splineUrl: 'https://prod.spline.design/food-bowl/scene.splinecode' },
      laser: { name: 'Starlight Laser Chaser Tower', desc: 'Whimsical rotating beam that keeps energetic pets darting around!', icon: 'flare', anim: 'chase', color: '#ec4899', accent: '#a855f7', splineUrl: 'https://prod.spline.design/laser-tower/scene.splinecode' },
      scratcher: { name: 'Crystal Agility Spire', desc: 'Climbing pillar for testing claws, agility, and heroic stretches!', icon: 'pets', anim: 'scratch', color: '#3b82f6', accent: '#6366f1', splineUrl: 'https://prod.spline.design/agility-spire/scene.splinecode' }
    };

    const targetType = options.toyType || (statRefillType === 'hunger' ? 'bowl' : statRefillType === 'energy' ? 'trampoline' : 'laser');
    const def = toyDefaults[targetType] || toyDefaults.trampoline;
    let name = promptText.trim() || def.name;
    let desc = def.desc;
    let toyType = targetType;
    let primaryColor = def.color;
    let accentColor = def.accent;
    let splineUrl = options.splineUrl || def.splineUrl;
    let refillTarget = statRefillType || 'joy';
    let statRefillAmount = 25;
    let petAnimation = def.anim;
    let petVoiceLine = refillTarget === 'hunger'
      ? `Yum yum in ${ctx.companion.possessive} tummy! That was delicious and healthy!`
      : refillTarget === 'energy'
      ? `Boing! High into the sky! ${ctx.companion.shortName} feels so fast and energized!`
      : `Wheeeeee! ${ctx.companion.shortName} thinks chasing magic sparkles is the best game ever!`;
    let costCoins = parseInt(defaultPrice) || 120;
    let icon = def.icon;

    if (this.isAiReady && this.model) {
      try {
        const aiPrompt = `You are a pet toy designer for a kids adventure app.
${ctx.promptContext}
Parent Idea: "${promptText || theme}"
Stat Refill: "${refillTarget}"
Generate an exciting 3D pet playground toy. Return ONLY valid JSON:
{
  "name": "Catchy Heroic Toy Name (Max 4 words)",
  "desc": "Fun action description (1-2 sentences)",
  "toyType": "trampoline, bowl, laser, or scratcher",
  "statRefillAmount": 30,
  "costCoins": ${costCoins},
  "icon": "sports_gymnastics, restaurant, flare, or pets",
  "petAnimation": "bounce, eat, chase, or scratch",
  "petVoiceLine": "Exuberant voice line (max 12 words) ${ctx.companion.shortName} exclaims when playing!"
}`;
        const result = await this.model.generateContent(aiPrompt);
        const text = result.response.text().replace(/```json/g, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(text);
        if (parsed.name) name = parsed.name;
        if (parsed.desc) desc = parsed.desc;
        if (parsed.toyType) toyType = parsed.toyType;
        if (parsed.statRefillAmount) statRefillAmount = Math.min(50, Math.max(15, parseInt(parsed.statRefillAmount) || 25));
        if (parsed.costCoins) costCoins = Math.max(40, parseInt(parsed.costCoins) || costCoins);
        // The model may name any icon; only the ones in the downloaded icon font can be shown.
        if (parsed.icon) icon = safeIconName(parsed.icon, icon);
        if (parsed.petAnimation) petAnimation = parsed.petAnimation;
        if (parsed.petVoiceLine) petVoiceLine = parsed.petVoiceLine;
      } catch (err) {
        console.warn("AI Toy generation fallback:", err.message);
      }
    }

    const uniqueId = `ai_toy_${Date.now()}`;
    const graphicDataUrl = await this.resolveItemGraphic({
      iconPrompt: buildIconPrompt('pet toy', name, desc, `A ${toyType} playground toy for pets.`),
      icon,
      colorTheme: getThemeColorName(primaryColor),
      label: name
    });

    return sanitizeStudioItem({
      id: uniqueId,
      name,
      title: name,
      desc,
      category: 'toy',
      toyType,
      statRefillTarget: refillTarget,
      statRefillType: refillTarget,
      statRefillAmount,
      statRefillLabel: `+${statRefillAmount}% Pet ${capitalize(refillTarget)} Refill`,
      modelUrl: options.modelUrl || 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Models/master/2.0/Duck/glTF-Binary/Duck.glb',
      threeDAssetId: options.threeDAssetId || '',
      deliveryMethod: options.deliveryMethod || 'instant_gift',
      targetChildProfile: options.targetChildProfile || 'all',
      bountyRequirement: options.bountyRequirement || null,
      primaryColor,
      accentColor,
      splineUrl,
      costCoins,
      coinPrice: costCoins,
      icon,
      image: graphicDataUrl,
      petAnimation,
      cheerVoiceLine: petVoiceLine,
      petVoiceLine,
      companionReaction: petVoiceLine,
      isParentCrafted: true,
      isCustomAI: true,
      createdAt: new Date().toISOString()
    }, {
      category: 'toy',
      petName: ctx.companion.shortName,
      childName: ctx.childName,
      heroId: ctx.heroId,
      avoidTopics: ctx.avoidTopics
    });
  }

  /**
   * Generates custom limited-use pet food/snack packs, purchasable in the
   * Shop and consumed one-at-a-time by feedPetTreat. Mirrors the toy
   * generator's shape/pattern (single custom-items array, no cross-catalog
   * mutation needed).
   */
  async generate3DPetFood(options = {}) {
    const ctx = buildStudioPromptContext(options);
    const { promptText = '', theme = 'orchard', defaultPrice = 20 } = options;
    const foodDefaults = {
      orchard: { name: 'Golden Orchard Fruit Basket', desc: 'Sun-ripened fruit picked fresh from the Sanctuary orchard trees!', icon: 'nutrition', emoji: '🍎', color: '#e74c3c', accent: '#f1c40f' },
      cosmic: { name: 'Starlight Cosmic Berries', desc: 'Sparkling stardust berries bursting with joyful energy!', icon: 'auto_awesome', emoji: '🍓', color: '#0284c7', accent: '#38bdf8' },
      jungle: { name: 'Jungle Honeycomb Feast', desc: 'Sweet wild honeycomb cluster gathered from the tallest trees!', icon: 'hive', emoji: '🍯', color: '#f39c12', accent: '#e67e22' },
      ocean: { name: 'Tidepool Kelp Crunch', desc: 'Crispy sea-kissed kelp snacks bursting with ocean minerals!', icon: 'water', emoji: '🌊', color: '#0ea5e9', accent: '#06b6d4' }
    };

    const def = foodDefaults[theme] || foodDefaults.orchard;
    let name = promptText.trim() || def.name;
    let desc = def.desc;
    let emoji = def.emoji;
    let primaryColor = def.color;
    let hungerFill = 35;
    let energyFill = 20;
    let joyBoost = 20;
    let quantityPerPurchase = 3;
    let costCoins = parseInt(defaultPrice) || 20;
    let icon = def.icon;
    let petVoiceLine = options.voiceLine || options.petVoiceLine || `Yummy! Munch munch! ${ctx.companion.shortName} loves these tasty treats!`;

    if (this.isAiReady && this.model) {
      try {
        const aiPrompt = `You are a whimsical pet food & snack designer for a kids (ages 3-9) adventure app.
${ctx.promptContext}
Parent Idea: "${promptText || theme}"
Generate a fun, healthy-sounding pet snack pack for ${ctx.companion.fullName}. Return ONLY valid JSON (no markdown, no code fences):
{
  "name": "Catchy Snack Name (Max 4 words)",
  "desc": "Fun kid-friendly description (1-2 sentences)",
  "emoji": "A single food emoji",
  "hungerFill": 35,
  "energyFill": 20,
  "joyBoost": 20,
  "quantityPerPurchase": 3,
  "costCoins": ${costCoins},
  "icon": "Material symbol name (e.g. nutrition, restaurant, hive, water)",
  "petVoiceLine": "Short joyful voice line (max 12 words) ${ctx.companion.shortName} exclaims when munching this treat!"
}`;
        const result = await this.model.generateContent(aiPrompt);
        const text = result.response.text().replace(/```json/g, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(text);
        if (parsed.name) name = parsed.name;
        if (parsed.desc) desc = parsed.desc;
        if (parsed.emoji) emoji = parsed.emoji;
        if (parsed.hungerFill) hungerFill = Math.min(60, Math.max(10, parseInt(parsed.hungerFill) || hungerFill));
        if (parsed.energyFill) energyFill = Math.min(50, Math.max(5, parseInt(parsed.energyFill) || energyFill));
        if (parsed.joyBoost) joyBoost = Math.min(50, Math.max(5, parseInt(parsed.joyBoost) || joyBoost));
        if (parsed.quantityPerPurchase) quantityPerPurchase = Math.min(10, Math.max(1, parseInt(parsed.quantityPerPurchase) || quantityPerPurchase));
        if (parsed.costCoins) costCoins = Math.max(5, parseInt(parsed.costCoins) || costCoins);
        // The model may name any icon; only the ones in the downloaded icon font can be shown.
        if (parsed.icon) icon = safeIconName(parsed.icon, icon);
        if (parsed.petVoiceLine) petVoiceLine = parsed.petVoiceLine;
      } catch (err) {
        console.warn("AI Pet Food generation fallback:", err.message);
      }
    }

    const uniqueId = `ai_food_${Date.now()}`;
    const graphicDataUrl = await this.resolveItemGraphic({
      iconPrompt: buildIconPrompt('pet food snack', name, desc),
      icon,
      colorTheme: getThemeColorName(primaryColor),
      label: name
    });

    return sanitizeStudioItem({
      id: uniqueId,
      name,
      title: name,
      desc,
      category: 'Snacks',
      emoji,
      color: primaryColor,
      hunger: hungerFill,
      hungerFill,
      energyFill,
      joyBoost,
      xpBoost: 20,
      quantityPerPurchase,
      quantity: quantityPerPurchase,
      usageType: quantityPerPurchase > 1 ? 'multi_use' : 'single_use',
      maxServings: quantityPerPurchase,
      servingsRemaining: quantityPerPurchase,
      voiceLine: petVoiceLine,
      petVoiceLine,
      companionReaction: petVoiceLine,
      costCoins,
      coinPrice: costCoins,
      icon,
      image: graphicDataUrl,
      deliveryMethod: options.deliveryMethod || 'instant_gift',
      targetChildProfile: options.targetChildProfile || 'all',
      bountyRequirement: options.bountyRequirement || null,
      isParentCrafted: true,
      isCustomAI: true,
      createdAt: new Date().toISOString()
    }, {
      category: 'food',
      petName: ctx.companion.shortName,
      childName: ctx.childName,
      heroId: ctx.heroId,
      avoidTopics: ctx.avoidTopics
    });
  }

  /**
   * Generates custom AR Quest & Hygiene Bosses for chore battles.
   */
  async generate3DARBoss(options = {}) {
    const ctx = buildStudioPromptContext(options);
    const { promptText = '', theme = 'dental', routineDomain = 'dental', defaultHp = 250 } = options;
    const bossDefaults = {
      dental: { name: 'Giga Tartar Titan', desc: 'A crystalline sugar-armored colossus threatening gleaming white teeth!', icon: 'coronavirus', domain: 'dental', color: '#06b6d4', taunt: 'Mwahaha! My sugar shield will never crack!', rally: 'Power up your toothbrush bristles! We can break his sugar armor!' },
      chores: { name: 'Chaos Mess Goblin', desc: 'A mischievous critter that scatters socks and blocks the bedroom floor!', icon: 'delete_sweep', domain: 'chores', color: '#f59e0b', taunt: 'Hehehe! Your room will stay a disaster zone forever!', rally: 'Grab your laundry basket! Tidy heroes always win!' },
      nutrition: { name: 'Broccoli Whine Beast', desc: 'A grumpy veggie phantom that tries to swap green crunch for candy!', icon: 'eco', domain: 'nutrition', color: '#10b981', taunt: 'You will never finish your crispy green veggies!', rally: 'Take a brave super bite! Healthy heroes get ultimate power!' },
      bedtime: { name: 'Slumber Delay Phantom', desc: 'A sneaky nighttime cloud that casts snooze-delay spells past bedtime!', icon: 'bedtime', domain: 'bedtime', color: '#6366f1', taunt: 'One more game! One more story! You cannot sleep!', rally: 'Slip into pajamas! Super heroes recharge with peaceful sleep!' }
    };

    const def = bossDefaults[routineDomain] || bossDefaults.dental;
    let name = promptText.trim() || def.name;
    let desc = def.desc;
    let domain = routineDomain || def.domain;
    let hp = parseInt(options.hp) || defaultHp;
    let rewardCoins = 60;
    let rewardXp = 120;
    let attackName = domain === 'dental' ? 'Sticky Sugar Wave' : domain === 'chores' ? 'Dust Bunny Storm' : domain === 'nutrition' ? 'Sour Candy Mist' : 'Midnight Yawn';
    let villainIntroVoice = def.taunt;
    let companionRallyVoice = `${ctx.companion.shortName} says: ${def.rally}`;
    let primaryColor = def.color;
    let icon = def.icon;
    let splineUrl = options.splineUrl || (domain === 'dental' ? 'https://prod.spline.design/plaque-monster/scene.splinecode' : '');

    if (this.isAiReady && this.model) {
      try {
        const aiPrompt = `You are a boss designer for a kids (ages 3-9) daily habit AR adventure game.
${ctx.promptContext}
Parent Idea: "${promptText || theme}"
Routine Domain: "${domain}"
Generate a fun, cartoonish villain boss for kids to defeat. Return ONLY valid JSON:
{
  "name": "Catchy Boss Name (Max 4 words)",
  "desc": "Playful villain description (1-2 sentences)",
  "hp": ${hp},
  "rewardCoins": 60,
  "rewardXp": 120,
  "attackName": "Funny harmless attack move (e.g. Toothpaste Bubble Blast)",
  "villainIntroVoice": "Funny harmless villain taunt (max 12 words)!",
  "companionRallyVoice": "Inspiring hero cheer by ${ctx.companion.shortName} (max 12 words)!"
}`;
        const result = await this.model.generateContent(aiPrompt);
        const text = result.response.text().replace(/```json/g, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(text);
        if (parsed.name) name = parsed.name;
        if (parsed.desc) desc = parsed.desc;
        if (parsed.hp) hp = Math.min(600, Math.max(100, parseInt(parsed.hp) || hp));
        if (parsed.rewardCoins) rewardCoins = Math.min(200, Math.max(30, parseInt(parsed.rewardCoins) || 60));
        if (parsed.rewardXp) rewardXp = Math.min(400, Math.max(50, parseInt(parsed.rewardXp) || 120));
        if (parsed.attackName) attackName = parsed.attackName;
        if (parsed.villainIntroVoice) villainIntroVoice = parsed.villainIntroVoice;
        if (parsed.companionRallyVoice) companionRallyVoice = parsed.companionRallyVoice;
      } catch (err) {
        console.warn("AI Boss generation fallback:", err.message);
      }
    }

    const uniqueId = `ai_boss_${Date.now()}`;
    const graphicDataUrl = await this.resolveItemGraphic({
      iconPrompt: buildIconPrompt('villain boss character', name, desc, `A cartoonish, harmless-looking villain for a kids' AR chore battle game, domain: ${domain}.`),
      icon,
      colorTheme: getThemeColorName(primaryColor),
      label: name
    });

    return sanitizeStudioItem({
      id: uniqueId,
      name,
      title: name,
      desc,
      category: 'boss',
      domain,
      routineDomain: domain,
      hp,
      maxHp: hp,
      rewardCoins,
      rewardXp,
      attackName,
      taunt: villainIntroVoice,
      villainIntroVoice,
      rallyCall: companionRallyVoice,
      companionRallyVoice,
      primaryColor,
      splineUrl,
      icon,
      image: graphicDataUrl,
      avatar: graphicDataUrl,
      isParentCrafted: true,
      isCustomAI: true,
      createdAt: new Date().toISOString()
    }, {
      category: 'boss',
      petName: ctx.companion.shortName,
      childName: ctx.childName,
      heroId: ctx.heroId,
      avoidTopics: ctx.avoidTopics
    });
  }

  /**
   * Generates custom AR Combat Weapons for hero battles.
   */
  async generate3DWeapon(options = {}) {
    const ctx = buildStudioPromptContext(options);
    const { promptText = '', theme = 'laser_sword', defaultPrice = 60 } = options;
    const weaponDefaults = {
      laser_sword: { name: 'Star-Plasma Saber', desc: 'Crackling energy blade forged from pure starlight to defeat plaque titans!', icon: 'swords', color: '#06b6d4', accent: '#3b82f6', splineUrl: 'https://prod.spline.design/J3y4v4k5l6m7n8o9/scene.splinecode', modelUrl: 'https://modelviewer.dev/shared-assets/models/Astronaut.glb' },
      blaster: { name: 'Turbo Hydro Blaster', desc: 'Rapid stream water blaster dissolving tartar villains in AR battles!', icon: 'water_drop', color: '#0284c7', accent: '#00d2d3', splineUrl: 'https://prod.spline.design/qE2M7oP9a1b2c3d4/scene.splinecode', modelUrl: 'https://modelviewer.dev/shared-assets/models/RobotExpressive.glb' },
      hammer: { name: 'Meteor Shockwave Hammer', desc: 'Heavy kinetic smasher that sends tooth decay gremlins flying!', icon: 'hardware', color: '#f59e0b', accent: '#ef4444', splineUrl: 'https://prod.spline.design/T5u6v7w8x9y0z1a2/scene.splinecode', modelUrl: 'https://modelviewer.dev/shared-assets/models/NeilArmstrong.glb' },
      shield_blaster: { name: 'Aegis Spark Cannon', desc: 'Defensive energy barrier with high-powered counter-strike beam!', icon: 'shield', color: '#10b981', accent: '#06b6d4', splineUrl: 'https://prod.spline.design/K9l0m1n2o3p4q5r6/scene.splinecode', modelUrl: 'https://modelviewer.dev/shared-assets/models/Astronaut.glb' }
    };

    const def = weaponDefaults[theme] || weaponDefaults.laser_sword;
    let name = promptText.trim() || def.name;
    let desc = def.desc;
    let primaryColor = def.color;
    let statBonusType = 'damage_boost';
    let statBonusPercent = 25;
    let costCoins = parseInt(defaultPrice) || 60;
    let petVoiceLine = `Let us team up, hero! ${ctx.companion.shortName} is ready to blast the plaque villains together!`;
    let splineUrl = options.splineUrl || def.splineUrl;
    let modelUrl = options.modelUrl || def.modelUrl;

    if (this.isAiReady && this.model) {
      try {
        const aiPrompt = `You are an imaginative kid's adventure game gear designer for "Little Heroes Adventures".
${ctx.promptContext}
Parent Idea: "${promptText || theme}"
Rules: STRICTLY NO pink or purple colors (allowed: cyan, emerald green, royal blue, amber gold, flame orange).
Generate an equippable AR battle blaster or saber for kids (ages 3-9). Return ONLY valid JSON:
{
  "name": "Catchy Battle Gear Name (Max 4 words)",
  "desc": "Exciting, kid-friendly backstory (1 sentence)",
  "statBonusPercent": 25,
  "petVoiceLine": "Spoken battle cheer by ${ctx.companion.fullName} (max 12 words)!"
}`;
        const result = await this.model.generateContent(aiPrompt);
        const text = result.response.text().replaceAll("```json", "").replaceAll("```", "").trim();
        const parsed = JSON.parse(text);
        if (parsed.name) name = parsed.name;
        if (parsed.desc) desc = parsed.desc;
        if (parsed.statBonusPercent) statBonusPercent = Math.min(50, Math.max(10, parsed.statBonusPercent));
        if (parsed.petVoiceLine) petVoiceLine = parsed.petVoiceLine;
      } catch (err) {
        console.warn("AI Weapon generation fallback:", err.message);
      }
    }

    const uniqueId = `ai_weapon_${Date.now()}`;
    const graphicDataUrl = await this.resolveItemGraphic({
      iconPrompt: buildIconPrompt('AR battle weapon', name, desc),
      icon: def.icon,
      colorTheme: getThemeColorName(primaryColor),
      label: name
    });

    return sanitizeStudioItem({
      id: uniqueId,
      name,
      title: name,
      desc,
      category: 'Weapons',
      costCoins,
      coinPrice: costCoins,
      statBonusType,
      statBonusPercent,
      statBonusLabel: `+${statBonusPercent}% AR Battle Damage`,
      petVoiceLine,
      voiceLine: petVoiceLine,
      companionReaction: petVoiceLine,
      splineUrl,
      modelUrl,
      icon: def.icon,
      image: graphicDataUrl,
      primaryColor,
      isParentCrafted: true,
      isCustomAI: true
    }, {
      category: 'weapon',
      petName: ctx.companion.shortName,
      childName: ctx.childName,
      heroId: ctx.heroId,
      avoidTopics: ctx.avoidTopics
    });
  }

  /**
   * Unified Category Generator Dispatcher
   */
  
  /**
   * Generates a living 3D Pet Companion with procedural archetype, custom colors,
   * habit synergy, voice reaction lines, and delivers as a Magic Egg or instant companion.
   */
  async generate3DPetCompanion(options = {}) {
    const ctx = buildStudioPromptContext(options);
    const { promptText = "", habitSynergy = "dental", deliveryMethod = "magic_egg", defaultPrice = 250 } = options;
    const requestedArchetype = options.archetype || options.meshArchetype || "dragon";

    const archetypeDefaults = {
      dino: { name: "Terra Hatchling", archetype: "dino", color: "#2ecc71", accent: "#f39c12", icon: "pets", desc: "A curious dino with armored emerald plates who loves exploring!", perk: "Tough Scales: +15% chore streak bonus", cheer: "Roaaar! Great job brushing teeth!", sleep: "Yaaawn! Dino dreams time!" },
      dragon: { name: "Ember Drake", archetype: "dragon", color: "#f39c12", accent: "#00d2d3", icon: "flight", desc: "A friendly miniature drake with shimmering cyan wingtips!", perk: "Starlight Lift: +25% Pet Expedition Fuel", cheer: "Whoosh! Sparkling clean smiles power up my flames!", sleep: "Curling my tail into a warm sleep ball..." },
      beast: { name: "Barnaby Pup", archetype: "beast", color: "#ffb961", accent: "#2ecc71", icon: "pets", desc: "A bouncy, fluffy forest companion with super soft ears!", perk: "Joyful Paws: +20% Joy refill from treats", cheer: "Yip yip hurray! You did it!", sleep: "Zzz... chasing dream butterflies..." },
      aquatic: { name: "Hydro Turtle", archetype: "aquatic", color: "#00d2d3", accent: "#2ecc71", icon: "water", desc: "A peaceful lagoon navigator with a glowing coral shell!", perk: "Pearly Gleam: +20% hygiene duration after baths", cheer: "Splash splash! Sparkling like the ocean!", sleep: "Floating gently in warm lagoon bubbles..." },
      robot: { name: "Byte Bot", archetype: "robot", color: "#48dbfb", accent: "#f39c12", icon: "smart_toy", desc: "A loyal mecha companion with expressive digital LED eyes!", perk: "Overclock Battery: +30% Assist Colosseum damage", cheer: "Beep boop! Habit mission 100% complete!", sleep: "Powering down into energy-saving recharge mode..." },
      mystic: { name: "Stella Fawn", archetype: "mystic", color: "#2ecc71", accent: "#ffb961", icon: "auto_awesome", desc: "A celestial creature crowned with floating starlight horns!", perk: "Cosmic Resonance: Generates +1 Starlight Spark daily", cheer: "The stars shine brightest when you shine!", sleep: "Resting under the starlight constellation canopy..." }
    };

    const chosenArch = archetypeDefaults[requestedArchetype] ? requestedArchetype : "dragon";
    const def = archetypeDefaults[chosenArch];

    let name = promptText.trim() || def.name;
    let desc = def.desc;
    let primaryColor = def.color;
    let accentColor = def.accent;
    let icon = def.icon;
    let perk = def.perk;
    let cheerVoice = def.cheer;
    let sleepVoice = def.sleep;
    let costCoins = parseInt(defaultPrice) || 250;

    if (this.isAiReady && this.model) {
      try {
        const aiPrompt = `You are an imaginative creature designer for a kids (ages 3-9) adventure app called "Little Heroes".
${ctx.promptContext}
Parent Idea: "${promptText || chosenArch}"
Creature Archetype: "${chosenArch}"
Routine Synergy: "${habitSynergy}"
Rules: STRICTLY NO pink or purple colors (allowed: emerald green, solar orange, amber gold, cyan blue, teal slate).
Generate a cute 3D companion pet. Return ONLY valid JSON:
{
  "name": "Catchy Heroic Pet Name (Max 3 words)",
  "desc": "Loving, kid-friendly backstory (1-2 sentences)",
  "primaryColor": "#2ecc71 or #f39c12 or #00d2d3 or #ffb961 or #48dbfb",
  "accentColor": "#f39c12 or #2ecc71 or #00d2d3 or #ffb961",
  "archetype": "${chosenArch}",
  "habitSynergyLabel": "Friendly habit perk (e.g. +20% Toothbrushing Boost)",
  "cheerVoiceLine": "Excited, encouraging cheer (max 10 words)!",
  "sleepVoiceLine": "Cozy sleepy murmur (max 8 words)!"
}`;
        const result = await this.model.generateContent(aiPrompt);
        const text = result.response.text().replaceAll("```json", "").replaceAll("```", "").trim();
        const parsed = JSON.parse(text);
        if (parsed.name) name = parsed.name;
        if (parsed.desc) desc = parsed.desc;
        if (parsed.primaryColor && !parsed.primaryColor.includes("ec4899") && !parsed.primaryColor.includes("a855f7")) primaryColor = parsed.primaryColor;
        if (parsed.accentColor) accentColor = parsed.accentColor;
        if (parsed.habitSynergyLabel) perk = parsed.habitSynergyLabel;
        if (parsed.cheerVoiceLine) cheerVoice = parsed.cheerVoiceLine;
        if (parsed.sleepVoiceLine) sleepVoice = parsed.sleepVoiceLine;
      } catch (err) {
        console.warn("AI Pet Companion generation fallback:", err.message);
      }
    }

    const uniqueId = `ai_pet_${Date.now()}`;
    const graphicDataUrl = await this.resolveItemGraphic({
      iconPrompt: buildIconPrompt('companion pet creature', name, desc, `Archetype: ${chosenArch}.`),
      icon,
      colorTheme: getThemeColorName(primaryColor),
      label: name
    });

    return sanitizeStudioItem({
      id: uniqueId,
      name,
      title: name,
      desc,
      category: "pet",
      archetype: chosenArch,
      stage: 1,
      maxStage: 4,
      level: 1,
      xp: 0,
      bondLevel: 1,
      bondXp: 0,
      color: primaryColor,
      accentColor: accentColor,
      eyeColor: "#ffffff",
      habitSynergy,
      habitSynergyLabel: perk,
      cheerVoiceLine: cheerVoice,
      sleepVoiceLine: sleepVoice,
      companionReaction: cheerVoice,
      splineUrl: options.splineUrl || undefined,
      modelUrl: options.modelUrl || undefined,
      costCoins,
      coinPrice: costCoins,
      icon,
      image: graphicDataUrl,
      avatar: graphicDataUrl,
      isParentCrafted: true,
      isCustomAI: true,
      unhatched: deliveryMethod === "magic_egg",
      deliveryMethod,
      bountyRequirement: options.bountyRequirement || null,
      targetChildProfile: options.targetChildProfile || "all",
      createdAt: new Date().toISOString()
    }, {
      category: 'pet',
      petName: ctx.companion.shortName,
      childName: ctx.childName,
      heroId: ctx.heroId,
      avoidTopics: ctx.avoidTopics
    });
  }

  /**
   * Multimodal Gemini 2.5 Vision: Generates 3D content from child drawing / photo upload
   */
  async generate3DContentFromImage(options = {}) {
    const ctx = buildStudioPromptContext(options);
    const { fileOrBase64, mimeType = 'image/jpeg', category = 'gear', promptText = '' } = options;
    let conceptPrompt = promptText || 'Heroic creation inspired by child drawing';
    let detectedTheme = 'space';
    let safeVisionVoiceLine = options.petVoiceLine;

    if (this.isAiReady && this.model && fileOrBase64) {
      try {
        let base64Data = fileOrBase64;
        if (typeof fileOrBase64 === 'string' && fileOrBase64.includes(',')) {
          base64Data = fileOrBase64.split(',')[1];
        }

        const visionPrompt = `You are an imaginative kid's adventure designer analyzing a child's drawing or toy photo.
${ctx.promptContext}
Category: "${category}".
Describe what this drawing/photo represents in 1 enthusiastic sentence suitable for the child's reading level.
Return ONLY valid JSON:
{
  "name": "Catchy Heroic Name (Max 4 words)",
  "concept": "Enthusiastic 1-sentence description of the creature/object",
  "theme": "space, cyber, royal, dragon, ocean, or rainbow",
  "archetypeOrSlot": "visor, wings, jetpack, bed, desk, trampoline, or dragon",
  "voiceLine": "What ${ctx.companion.shortName} says to cheer on the child (max 12 words)!"
}`;

        const imagePart = {
          inlineData: {
            data: base64Data,
            mimeType: mimeType || 'image/jpeg'
          }
        };

        const res = await this.model.generateContent([visionPrompt, imagePart]);
        const txt = res.response.text().replace(/```json/g, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(txt);
        if (parsed.name) {
          conceptPrompt = guardStudioField(parsed.name, {
            allowShort: true,
            maxLength: 80,
            fallback: 'Starlight Imagination Masterpiece',
            petName: ctx.companion.shortName,
            childName: ctx.childName,
            heroId: ctx.heroId,
            avoidTopics: ctx.avoidTopics
          }).text;
        }
        if (parsed.theme) detectedTheme = parsed.theme;
        if (parsed.voiceLine) {
          safeVisionVoiceLine = guardStudioField(parsed.voiceLine, {
            allowShort: false,
            maxLength: 240,
            petName: ctx.companion.shortName,
            childName: ctx.childName,
            heroId: ctx.heroId,
            avoidTopics: ctx.avoidTopics
          }).text;
        }
      } catch (err) {
        console.warn("Multimodal AI Vision fallback:", err.message);
        conceptPrompt = promptText || "Starlight Imagination Masterpiece";
      }
    } else {
      conceptPrompt = promptText || "Color-Splashed Heroic Artifact";
    }

    // Now generate the full 3D content with matching asset
    return this.generate3DContent({
      ...options,
      ...(safeVisionVoiceLine ? { petVoiceLine: safeVisionVoiceLine } : {}),
      promptText: conceptPrompt,
      theme: detectedTheme,
      category
    });
  }

  async generate3DContent(options = {}) {
    // Lets the Studio show "Writing the idea..." then "Painting the picture..." (one generation at a time).
    this._phaseHandler = typeof options.onPhase === 'function' ? options.onPhase : null;
    this._activeRefs = Array.isArray(options.referenceImages) ? options.referenceImages : null;
    try {
      return await this._generate3DContentInner(options);
    } finally {
      this._phaseHandler = null;
      this._activeRefs = null;
    }
  }

  async _generate3DContentInner(options = {}) {
    const category = options.category || 'gear';
    const matched3DAsset = matchBestThreeDAsset(options.promptText || '', category);
    if (matched3DAsset && !options.modelUrl && !options.threeDAssetId) {
      options.threeDAssetId = matched3DAsset.id;
      options.modelUrl = matched3DAsset.modelUrl;
      if (!options.splineUrl) options.splineUrl = matched3DAsset.splineUrl;
      if (!options.meshArchetype && matched3DAsset.archetype) options.meshArchetype = matched3DAsset.archetype;
      if (!options.furnitureType && matched3DAsset.furnType) options.furnitureType = matched3DAsset.furnType;
      if (!options.domain && matched3DAsset.domain) options.domain = matched3DAsset.domain;
      if (!options.archetype && matched3DAsset.archetype) options.archetype = matched3DAsset.archetype;
    }
    if (category === 'furniture') {
      return this.generate3DHeroHQFurniture(options);
    } else if (category === 'toy') {
      return this.generate3DPetPenToy(options);
    } else if (category === 'boss') {
      return this.generate3DARBoss(options);
    } else if (category === 'pet') {
      return this.generate3DPetCompanion(options);
    } else if (category === 'food') {
      return this.generate3DPetFood(options);
    } else if (category === 'weapon') {
      return this.generate3DWeapon(options);
    } else {
      return this.generate3DPetGear(options);
    }
  }
}

export const SPLINE_3D_PRESETS = {
  weapon: [
    { id: 'spline_plasma_saber', name: 'Star-Plasma Saber 3D', url: 'https://prod.spline.design/J3y4v4k5l6m7n8o9/scene.splinecode', splineUrl: 'https://prod.spline.design/J3y4v4k5l6m7n8o9/scene.splinecode', icon: 'swords', category: 'weapon' },
    { id: 'spline_hydro_blaster', name: 'Turbo Hydro Blaster 3D', url: 'https://prod.spline.design/qE2M7oP9a1b2c3d4/scene.splinecode', splineUrl: 'https://prod.spline.design/qE2M7oP9a1b2c3d4/scene.splinecode', icon: 'water_drop', category: 'weapon' },
    { id: 'spline_meteor_hammer', name: 'Meteor Shockwave Hammer 3D', url: 'https://prod.spline.design/T5u6v7w8x9y0z1a2/scene.splinecode', splineUrl: 'https://prod.spline.design/T5u6v7w8x9y0z1a2/scene.splinecode', icon: 'hardware', category: 'weapon' },
    { id: 'spline_aegis_cannon', name: 'Aegis Spark Cannon 3D', url: 'https://prod.spline.design/K9l0m1n2o3p4q5r6/scene.splinecode', splineUrl: 'https://prod.spline.design/K9l0m1n2o3p4q5r6/scene.splinecode', icon: 'shield', category: 'weapon' }
  ],
  food: [
    { id: 'spline_stardust_apple', name: 'Stardust Golden Apple 3D', url: 'https://prod.spline.design/fruit-apple/scene.splinecode', splineUrl: 'https://prod.spline.design/fruit-apple/scene.splinecode', icon: 'nutrition', category: 'food' },
    { id: 'spline_honeycomb_cluster', name: 'Wild Jungle Honeycomb 3D', url: 'https://prod.spline.design/honeycomb/scene.splinecode', splineUrl: 'https://prod.spline.design/honeycomb/scene.splinecode', icon: 'hive', category: 'food' },
    { id: 'spline_kelp_crisps', name: 'Tidepool Sea Kelp 3D', url: 'https://prod.spline.design/sea-kelp/scene.splinecode', splineUrl: 'https://prod.spline.design/sea-kelp/scene.splinecode', icon: 'water', category: 'food' }
  ],
  pet: [
    { id: 'spline_pet_dragon', name: 'Baby Ember Drake 3D', url: 'https://prod.spline.design/pet-dragon/scene.splinecode', splineUrl: 'https://prod.spline.design/pet-dragon/scene.splinecode', icon: 'flight', category: 'pet', archetype: 'dragon' },
    { id: 'spline_pet_dino', name: 'Tiny Rex Brawler 3D', url: 'https://prod.spline.design/pet-dino/scene.splinecode', splineUrl: 'https://prod.spline.design/pet-dino/scene.splinecode', icon: 'pets', category: 'pet', archetype: 'dino' },
    { id: 'spline_pet_cyber', name: 'Cyber Rover Bot 3D', url: 'https://prod.spline.design/pet-cyber/scene.splinecode', splineUrl: 'https://prod.spline.design/pet-cyber/scene.splinecode', icon: 'smart_toy', category: 'pet', archetype: 'robot' },
    { id: 'spline_pet_aquatic', name: 'Coral Lagoon Turtle 3D', url: 'https://prod.spline.design/pet-turtle/scene.splinecode', splineUrl: 'https://prod.spline.design/pet-turtle/scene.splinecode', icon: 'water', category: 'pet', archetype: 'aquatic' }
  ],
  gear: [
    { id: 'spline_neon_visor', name: 'Cyber Neon Visor 3D', url: 'https://prod.spline.design/kZDDjO5HuC9GJUM2/scene.splinecode', splineUrl: 'https://prod.spline.design/kZDDjO5HuC9GJUM2/scene.splinecode', icon: 'smart_toy', category: 'gear' },
    { id: 'spline_aero_wings', name: 'Meteor Thruster Wings 3D', url: 'https://prod.spline.design/6Wq1Q7YGyM-iab9i/scene.splinecode', splineUrl: 'https://prod.spline.design/6Wq1Q7YGyM-iab9i/scene.splinecode', icon: 'flight', category: 'gear' },
    { id: 'spline_golden_crown', name: 'Royal Hero Crown 3D', url: 'https://prod.spline.design/otb9wU4rQ2i4zX8m/scene.splinecode', splineUrl: 'https://prod.spline.design/otb9wU4rQ2i4zX8m/scene.splinecode', icon: 'crown', category: 'gear' }
  ],
  furniture: [
    { id: 'spline_cyber_bed', name: 'Cosmic Pod Bed 3D', url: 'https://prod.spline.design/cyber-bed/scene.splinecode', splineUrl: 'https://prod.spline.design/cyber-bed/scene.splinecode', icon: 'bed', category: 'furniture' },
    { id: 'spline_hero_desk', name: 'Tactical Holo-Desk 3D', url: 'https://prod.spline.design/holo-desk/scene.splinecode', splineUrl: 'https://prod.spline.design/holo-desk/scene.splinecode', icon: 'desk', category: 'furniture' },
    { id: 'spline_gold_throne', name: 'Victory Champion Chair 3D', url: 'https://prod.spline.design/champion-chair/scene.splinecode', splineUrl: 'https://prod.spline.design/champion-chair/scene.splinecode', icon: 'chair', category: 'furniture' },
    { id: 'spline_trophy_pedestal', name: 'Starlight Trophy Pedestal 3D', url: 'https://prod.spline.design/trophy-pedestal/scene.splinecode', splineUrl: 'https://prod.spline.design/trophy-pedestal/scene.splinecode', icon: 'emoji_events', category: 'furniture' }
  ],
  toy: [
    { id: 'spline_rocket_trampoline', name: 'Rocket Bouncy Trampoline 3D', url: 'https://prod.spline.design/trampoline/scene.splinecode', splineUrl: 'https://prod.spline.design/trampoline/scene.splinecode', icon: 'sports_gymnastics', category: 'toy' },
    { id: 'spline_magic_food_bowl', name: 'Never-Ending Feast Bowl 3D', url: 'https://prod.spline.design/food-bowl/scene.splinecode', splineUrl: 'https://prod.spline.design/food-bowl/scene.splinecode', icon: 'restaurant', category: 'toy' },
    { id: 'spline_laser_tower', name: 'Starlight Laser Chaser 3D', url: 'https://prod.spline.design/laser-tower/scene.splinecode', splineUrl: 'https://prod.spline.design/laser-tower/scene.splinecode', icon: 'flare', category: 'toy' },
    { id: 'spline_scratch_spire', name: 'Crystal Agility Spire 3D', url: 'https://prod.spline.design/agility-spire/scene.splinecode', splineUrl: 'https://prod.spline.design/agility-spire/scene.splinecode', icon: 'pets', category: 'toy' }
  ],
  boss: [
    { id: 'spline_plaque_monster', name: 'Giga Plaque Titan 3D', url: 'https://prod.spline.design/plaque-monster/scene.splinecode', splineUrl: 'https://prod.spline.design/plaque-monster/scene.splinecode', icon: 'coronavirus', category: 'boss' },
    { id: 'spline_mess_gremlin', name: 'Messy Sock Goblin 3D', url: 'https://prod.spline.design/messy-goblin/scene.splinecode', splineUrl: 'https://prod.spline.design/messy-goblin/scene.splinecode', icon: 'delete_sweep', category: 'boss' },
    { id: 'spline_sugar_imp', name: 'Sugar Crunch Demon 3D', url: 'https://prod.spline.design/sugar-imp/scene.splinecode', splineUrl: 'https://prod.spline.design/sugar-imp/scene.splinecode', icon: 'cookie', category: 'boss' },
    { id: 'spline_slumber_shadow', name: 'Bedtime Delay Phantom 3D', url: 'https://prod.spline.design/bedtime-phantom/scene.splinecode', splineUrl: 'https://prod.spline.design/bedtime-phantom/scene.splinecode', icon: 'bedtime', category: 'boss' }
  ]
};

function formatStatBonusName(type) {
  switch (type) {
    case 'damage_boost': return 'AR Boss Damage';
    case 'coin_boost': return 'Habit Coins';
    case 'xp_boost': return 'Quest XP';
    case 'speed_boost': return 'Runway & Habit Speed';
    case 'defense_boost': return 'Pet Defense & Vitality';
    default: return 'Hero Power';
  }
}

function capitalize(str) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

/** Builds the prompt sent to the free Cloudflare image generator for a Parent Portal AI item icon. */
function buildIconPrompt(category, name, desc, extra = '') {
  return `Single ${category} prop for a kids' game: ${name}. ${desc} ${extra} Centered, whole object in frame, isometric three-quarter view, chunky rounded toy shapes, soft 3D clay render, soft studio light, plain light-grey background, no people, no text, no watermark, bright friendly colours (strictly no pink or purple).`
    .replace(/\s+/g, ' ')
    .trim();
}

function getThemeColorName(hex) {
  if (!hex) return 'green';
  const h = hex.toLowerCase();
  if (h.includes('ef') || h.includes('e7') || h.includes('f4')) return 'orange';
  if (h.includes('3b') || h.includes('02') || h.includes('0e')) return 'blue';
  if (h.includes('f5') || h.includes('fb') || h.includes('f1')) return 'yellow';
  if (h.includes('10') || h.includes('2e') || h.includes('14')) return 'green';
  return 'teal';
}

export const firebaseAI = new FirebaseAILogicService();


export { THREE_D_ASSETS, getThreeDAssetsByCategory, matchBestThreeDAsset };

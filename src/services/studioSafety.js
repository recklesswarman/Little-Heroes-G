// Parent Studio child-safety sanitization helpers.
// Kept in a dedicated module so Parent Studio and 3D generator safety tables stay off the
// initial app-shared critical path while still reusing companionGuard and companionSafety.

import { store, registerStudioItemSanitizer } from '../state/store.js';
import { guardCompanionReply, safeCompanionLine, cleanTopics, TECHNICAL_REASONS } from '../../shared/storyEngine/companionGuard.js';
import { householdAvoidTopics } from './companionSafety.js';
import { reportError } from './telemetryService.js';
import { getCompanionCopy } from '../utils/userCopy.js';

function logStudioSafetyEvent(kind, reason, heroId) {
  try {
    store.logStorySafetyEvent({ kind, reason, heroId });
  } catch (err) {
    reportError(err, { service: 'studioSafety', op: 'logStorySafetyEvent' });
  }
}

/**
 * Check a single Parent Studio text field (title, description, taunt, rally, or voice line).
 * Allows short 1-to-4 word titles without trailing sentence punctuation when `allowShort: true`
 * while still blocking household avoidTopics, unsafe terms, links, and prompt-injection text.
 * Records only reason codes (never raw blocked words or parent prompts).
 */
export function guardStudioField(text, { fallback = '', allowShort = false, maxLength = 240, petName, childName, heroId, avoidTopics } = {}) {
  const mergedTopics = cleanTopics(householdAvoidTopics(), avoidTopics);
  const check = guardCompanionReply(text, { avoidTopics: mergedTopics, allowShort, maxLength });
  if (check.ok) return { text: check.text, blocked: false, reason: '' };
  if (!TECHNICAL_REASONS.includes(check.reason)) logStudioSafetyEvent('chat-reply-blocked', check.reason, heroId);
  const safeFallback = typeof fallback === 'string' && fallback.trim()
    ? fallback.trim()
    : safeCompanionLine({ petName, childName, seed: Date.now() });
  return { text: safeFallback, blocked: true, reason: check.reason };
}

const STUDIO_CATEGORY_DEFAULTS = {
  gear: {
    name: 'Hero Pet Gear',
    desc: 'Sparkling superhero gear crafted for daily adventures!',
    voice: (pet) => `Woohoo! ${pet} loves this sparkling new gear!`
  },
  weapon: {
    name: 'Hero Battle Saber',
    desc: 'A bright starlight saber crafted for daily toothbrush battles!',
    voice: (pet) => `Let us team up, hero! ${pet} is ready for battle!`
  },
  furniture: {
    name: 'Hero HQ Furniture',
    desc: 'Cozy headquarters furniture crafted for peaceful hero rest!',
    voice: (pet) => `Ahhh, ${pet} loves how cozy this Hero HQ spot feels!`
  },
  toy: {
    name: 'Pet Pen Toy',
    desc: 'A playful sanctuary toy crafted for joyful companion games!',
    voice: (pet) => `Wheee! ${pet} loves playing with this awesome toy!`
  },
  food: {
    name: 'Hero Pet Snack',
    desc: 'A yummy, healthy treat crafted to keep companions happy and energized!',
    voice: (pet) => `Yummy! Munch munch! ${pet} loves these tasty treats!`
  },
  boss: {
    name: 'Custom Quest Boss',
    desc: 'A silly, playful cartoon challenger for daily habit battles!',
    taunt: 'Hehehe! You will never finish your daily hero mission!',
    rally: (pet) => `You have got this, hero! ${pet} is cheering right beside you!`,
    attack: 'Bubble Pop Swirl'
  },
  pet: {
    name: 'Hero Companion',
    desc: 'A loyal, friendly companion crafted with love for daily adventures!',
    voice: (pet) => `Woohoo! ${pet} is so excited to cheer you on today!`,
    sleep: (pet) => `Zzz... ${pet} is having cozy, peaceful dreams...`
  }
};

function normalizeStudioCategory(category, item) {
  const raw = String(category || item?.category || '').toLowerCase().trim();
  if (raw === 'weapons' || raw === 'weapon') return 'weapon';
  if (raw === 'snacks' || raw === 'snack' || raw === 'food') return 'food';
  if (raw === 'pet toys' || raw === 'toys' || raw === 'toy') return 'toy';
  if (raw === 'furniture') return 'furniture';
  if (raw === 'boss') return 'boss';
  if (raw === 'pet') return 'pet';
  return 'gear';
}

/**
 * Sanitizes all child-facing text fields on a Parent Studio item (generated, merged, or parent-edited)
 * against household avoidTopics and companionGuard before saving or publishing.
 */
export function sanitizeStudioItem(item, { category, petName, childName, heroId, avoidTopics } = {}) {
  if (!item || typeof item !== 'object') return item;
  const cat = normalizeStudioCategory(category, item);
  const defs = STUDIO_CATEGORY_DEFAULTS[cat] || STUDIO_CATEGORY_DEFAULTS.gear;
  const state = store.getState?.() || {};
  const targetId = item.targetChildProfile && item.targetChildProfile !== 'all'
    ? item.targetChildProfile
    : state.selectedHero?.id;
  const resolvedHero = (state.heroes || []).find(h => h && String(h.id) === String(targetId)) || state.selectedHero || null;
  const activeCompanion = getCompanionCopy(store.getActivePet?.());
  const rawPetName = String(petName || activeCompanion.shortName || 'Your pet').trim() || 'Your pet';
  const mergedTopics = cleanTopics(householdAvoidTopics(), avoidTopics);
  const petNameCheck = guardCompanionReply(rawPetName, { avoidTopics: mergedTopics, allowShort: true, maxLength: 40 });
  const safePetName = petNameCheck.ok ? petNameCheck.text : 'Your pet';
  const safeChildName = String(childName || resolvedHero?.name || 'Little Hero').trim() || 'Little Hero';
  const safeHeroId = heroId ?? resolvedHero?.id ?? null;
  const baseCtx = { petName: safePetName, childName: safeChildName, heroId: safeHeroId, avoidTopics: mergedTopics };

  const out = { ...item };

  // 1. Short titles (1-to-4 words allowed without trailing punctuation)
  const titleFallback = defs.name;
  if (typeof out.name === 'string' && out.name.trim()) {
    out.name = guardStudioField(out.name, { ...baseCtx, allowShort: true, maxLength: 80, fallback: titleFallback }).text;
  }
  if (typeof out.title === 'string' && out.title.trim()) {
    out.title = guardStudioField(out.title, { ...baseCtx, allowShort: true, maxLength: 80, fallback: out.name || titleFallback }).text;
  }
  if (typeof out.attackName === 'string' && out.attackName.trim()) {
    out.attackName = guardStudioField(out.attackName, { ...baseCtx, allowShort: true, maxLength: 60, fallback: defs.attack || 'Sparkle Swirl' }).text;
  }
  if (typeof out.shieldName === 'string' && out.shieldName.trim()) {
    out.shieldName = guardStudioField(out.shieldName, { ...baseCtx, allowShort: true, maxLength: 60, fallback: 'Sugar Shield' }).text;
  }

  // 2. Descriptions & lore (allowShort: true so brief parent notes pass unless unsafe/blocked)
  for (const field of ['desc', 'description', 'backstory']) {
    if (typeof out[field] === 'string' && out[field].trim()) {
      out[field] = guardStudioField(out[field], { ...baseCtx, allowShort: true, maxLength: 260, fallback: defs.desc }).text;
    }
  }
  for (const field of ['habitSynergyLabel', 'habitBonus']) {
    if (typeof out[field] === 'string' && out[field].trim()) {
      out[field] = guardStudioField(out[field], { ...baseCtx, allowShort: true, maxLength: 120, fallback: '+20% Daily Hero Boost' }).text;
    }
  }

  // 3. Spoken companion voice lines, taunts, rallies, and sleep lines
  const defaultVoice = typeof defs.voice === 'function'
    ? defs.voice(safePetName)
    : safeCompanionLine({ petName: safePetName, childName: safeChildName, seed: 0 });
  const defaultRally = typeof defs.rally === 'function' ? defs.rally(safePetName) : defaultVoice;
  const defaultSleep = typeof defs.sleep === 'function' ? defs.sleep(safePetName) : `Zzz... ${safePetName} is resting peacefully...`;
  const defaultTaunt = defs.taunt || 'Hehehe! Try your best on your daily hero quest!';

  for (const field of ['petVoiceLine', 'companionReaction', 'cheerVoiceLine', 'voiceLine']) {
    if (typeof out[field] === 'string' && out[field].trim()) {
      out[field] = guardStudioField(out[field], { ...baseCtx, allowShort: false, maxLength: 240, fallback: defaultVoice }).text;
    }
  }
  if (typeof out.sleepVoiceLine === 'string' && out.sleepVoiceLine.trim()) {
    out.sleepVoiceLine = guardStudioField(out.sleepVoiceLine, { ...baseCtx, allowShort: false, maxLength: 240, fallback: defaultSleep }).text;
  }
  for (const field of ['taunt', 'villainIntroVoice']) {
    if (typeof out[field] === 'string' && out[field].trim()) {
      out[field] = guardStudioField(out[field], { ...baseCtx, allowShort: false, maxLength: 240, fallback: defaultTaunt }).text;
    }
  }
  for (const field of ['rallyCall', 'companionRallyVoice']) {
    if (typeof out[field] === 'string' && out[field].trim()) {
      out[field] = guardStudioField(out[field], { ...baseCtx, allowShort: false, maxLength: 240, fallback: defaultRally }).text;
    }
  }
  if (Array.isArray(out.customVoiceLines)) {
    out.customVoiceLines = out.customVoiceLines.map((line, idx) => {
      if (typeof line !== 'string' || !line.trim()) return line;
      const fallback = idx === 1 ? defaultSleep : defaultVoice;
      return guardStudioField(line, { ...baseCtx, allowShort: false, maxLength: 240, fallback }).text;
    });
  }

  return out;
}

registerStudioItemSanitizer(sanitizeStudioItem);

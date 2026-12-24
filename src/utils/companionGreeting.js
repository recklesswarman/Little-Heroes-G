import { DEFAULT_COMPANION_NAME, getCompanionCopy } from './userCopy.js';
import { resolveBuiltInPetGreeting } from '../../shared/petGreetings.js';

/**
 * Resolves a friendly spoken greeting for any built-in companion (via shared/petGreetings.js)
 * or custom Parent Studio pet (falling back to a friendly default built from getCompanionCopy).
 * Kept in a dedicated lazy-only module so cold-boot paths never pull greeting tables or
 * server persona prompts into the entry bundle.
 * @param {object | string | number | null | undefined} petOrId
 * @param {object | null | undefined} [customPet]
 * @returns {string}
 */
export function getCompanionGreeting(petOrId = null, customPet = null) {
  const petObj = (petOrId && typeof petOrId === 'object')
    ? petOrId
    : (customPet && typeof customPet === 'object' ? customPet : null);
  const rawId = (petOrId && typeof petOrId === 'object') ? petOrId.id : petOrId;

  if (petObj?.isCustom) {
    const directGreeting = typeof petObj.greeting === 'string' ? petObj.greeting.trim() : '';
    if (directGreeting) return directGreeting;
    const customLine = Array.isArray(petObj.customVoiceLines)
      ? petObj.customVoiceLines.find((line) => typeof line === 'string' && line.trim())
      : '';
    if (customLine) return customLine.trim();
    const companion = getCompanionCopy(petObj);
    return `Hi Little Hero! I'm ${companion.shortName}! Let's go on an adventure!`;
  }

  if (rawId !== undefined && rawId !== null && String(rawId).trim() !== '') {
    const builtInGreeting = resolveBuiltInPetGreeting(rawId);
    if (builtInGreeting) {
      return builtInGreeting;
    }
  }

  const companion = getCompanionCopy(petObj);
  if (companion.shortName === DEFAULT_COMPANION_NAME) {
    return "Hi Little Hero! Let's go on an adventure!";
  }
  return `Hi Little Hero! I'm ${companion.shortName}! Let's go on an adventure!`;
}
